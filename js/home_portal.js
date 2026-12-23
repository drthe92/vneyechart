/**
 * home_portal.js — Entry point cổng bệnh nhân `/home.html` (G3 Đợt 2).
 *
 * - Đọc link `#p=<planId>&k=<patientSecret>` (chỉ fragment) hoặc credential
 *   đã lưu `vt.home.cred.v1`; bí mật không bao giờ đưa vào query/cookie.
 * - Tải Access doc từ HomePlans qua home_firestore_client; offline-first dùng
 *   cache local; khóa giao diện khi revoked/expired (permission-denied).
 * - Cổng cứng hiệu chuẩn 3 bước (home_calibration_wizard) trước khi lộ danh
 *   mục bài tập; chỉ hiển thị đúng các bài có trong `plan.items`.
 * - Logs đi qua IndexedDB Outbox riêng (`vt_home_sync_db_v1`); hiển thị
 *   "Chờ đồng bộ: N"; tự đồng bộ khi có mạng; xuất lịch nhắc `.ics`.
 * - Không import remote_*.js / exam_session_*.js; không chứa PHI.
 */

import {
  parseHomeHash,
  deriveAccessId,
  toMillis,
  isPlanExpired,
  validateAccessDoc,
  PLAN_ID_RE,
  SECRET_RE,
} from './home_therapy_protocol.js';
import { getHomeFirestoreClient } from './home_firestore_client.js';
import { HomeSyncQueue, formatSyncStatus, isPermissionDeniedError } from './home_sync_queue.js';
import {
  computeAdherenceStats,
  classifyAlert,
  generateIcsCalendar,
  localDayKey,
  ALERT_LABELS,
} from './home_adherence.js';
import {
  HomeCalibrationWizard,
  needsHomeCalibration,
  ensureCalibrationEnvironment,
  getPlanDistanceCm,
  hasAnaglyphItems,
  hasPhotosensitiveItems,
} from './home_calibration_wizard.js';
import {
  HomeGameRunner,
  computeTodaySeconds,
  getMaxDailyMinutes,
  isDailyLimitReached,
  hasStopSymptomOnDay,
} from './home_game_runner.js';
import { getModuleMeta } from './home_prescription_catalog.js';

export const HOME_CRED_KEY = 'vt.home.cred.v1';
export const HOME_ACCESS_CACHE_PREFIX = 'vt.home.access.';
export const HOME_LOGS_CACHE_PREFIX = 'vt.home.logs.';

const LOCK_MESSAGE = 'Liên kết tập tại nhà đã hết hiệu lực — vui lòng liên hệ phòng khám.';

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (e) { /* ignore */ }
  return null;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDate(ms) {
  const t = toMillis(ms);
  if (!(t > 0)) return '—';
  const d = new Date(t);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function logTimestampMs(log) {
  if (!log || typeof log !== 'object') return 0;
  if (typeof log.clientTimestampMs === 'number' && Number.isFinite(log.clientTimestampMs)) {
    return log.clientTimestampMs;
  }
  return toMillis(log.timestamp) || toMillis(log.createdAt);
}

function normalizeAccessForCache(access) {
  const clone = { ...access };
  ['createdAt', 'updatedAt', 'expiresAt'].forEach((k) => {
    if (clone[k] != null) clone[k] = toMillis(clone[k]);
  });
  return clone;
}

function normalizeLogForCache(log) {
  const clone = { ...log };
  const ts = logTimestampMs(log);
  if (ts > 0) {
    clone.clientTimestampMs = ts;
    clone.timestamp = ts;
    if (clone.createdAt != null) clone.createdAt = toMillis(clone.createdAt) || ts;
  }
  return clone;
}

function alertTone(level) {
  if (level === 'CRITICAL_SAFETY' || level === 'DROPOUT_ALERT') return 'danger';
  if (level === 'MISSED_WARN') return 'warning';
  return 'info';
}

function readCredentialFromStorage(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(HOME_CRED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!PLAN_ID_RE.test(String(parsed.planId || ''))) return null;
    if (!SECRET_RE.test(String(parsed.patientSecret || ''))) return null;
    return { planId: parsed.planId, patientSecret: parsed.patientSecret };
  } catch (e) {
    return null;
  }
}

function writeCredentialToStorage(storage, cred) {
  if (!storage) return;
  try {
    storage.setItem(HOME_CRED_KEY, JSON.stringify({
      planId: cred.planId,
      patientSecret: cred.patientSecret,
    }));
  } catch (e) { /* ignore */ }
}

/** Sinh nội dung .ics nhắc lịch tập (thuần, dùng cho test). */
export function generateHomeIcs(accessDoc, planId, accessId, now = Date.now()) {
  const doc = accessDoc || {};
  const alias = doc.displayAlias ? ` — ${doc.displayAlias}` : '';
  const descParts = [];
  if (doc.clinicName) descParts.push(doc.clinicName);
  if (doc.optical && doc.optical.eyeModeInstruction) descParts.push(doc.optical.eyeModeInstruction);
  return generateIcsCalendar({
    planId,
    accessId,
    title: `Nhắc tập tại nhà${alias}`,
    description: descParts.join(' · ') || undefined,
    schedule: doc.schedule,
    now,
  });
}

export class HomePortal {
  constructor(opts = {}) {
    this._opts = opts;
    this.doc = opts.document || (typeof document !== 'undefined' ? document : null);
    this.win = opts.window || (typeof window !== 'undefined' ? window : null);
    this.storage = opts.storage !== undefined ? opts.storage : defaultStorage();
    this.location = opts.location || (this.win && this.win.location ? this.win.location : null);
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this._client = opts.client || null;
    this._providedQueue = opts.syncQueue || null;
    this._indexedDB = opts.indexedDB;
    this.viewHash = opts.hash;
    this.root = null;
    this.state = 'loading';
    this.accessDoc = null;
    this.logs = [];
    this.pendingCount = 0;
    this.runner = null;
    this.syncQueue = null;
    this._busy = false;
    this._notice = '';
    this._noticeTone = 'info';
    this._eventsBound = false;
    this._onlineBound = false;
    this._noticeTone = 'info';
  }

  _getClient() {
    if (!this._client) this._client = getHomeFirestoreClient();
    return this._client;
  }

  _isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  _accessCacheKey() {
    return `${HOME_ACCESS_CACHE_PREFIX}${this.planId}.${this.accessId}.v1`;
  }

  _logsCacheKey() {
    return `${HOME_LOGS_CACHE_PREFIX}${this.planId}.${this.accessId}.v1`;
  }

  _readJson(key) {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  _writeJson(key, value) {
    if (!this.storage) return;
    try { this.storage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore quota */ }
  }

  _readCredential() {
    return readCredentialFromStorage(this.storage);
  }

  _setNotice(text, tone = 'info') {
    this._notice = String(text || '');
    this._noticeTone = tone;
  }

  _ensureQueue() {
    if (this.syncQueue) return this.syncQueue;
    if (this._providedQueue) {
      this.syncQueue = this._providedQueue;
    } else {
      this.syncQueue = new HomeSyncQueue({
        client: this._opts.client || null,
        getClient: () => this._getClient(),
        indexedDB: this._indexedDB,
        storage: this.storage,
        now: () => this.now(),
        onStatusChange: (detail) => this._onQueueStatus(detail),
      });
    }
    this.syncQueue.onStatusChange = (detail) => this._onQueueStatus(detail);
    return this.syncQueue;
  }

  _onQueueStatus(detail) {
    if (!detail) return;
    this.pendingCount = Math.max(0, Number(detail.pendingCount) || 0);
    this._updateSyncStatusDom();
  }

  _updateSyncStatusDom() {
    if (!this.doc) return;
    const el = this.doc.getElementById('home-sync-status');
    if (el) {
      el.textContent = formatSyncStatus(this.pendingCount);
      el.setAttribute('data-pending-count', String(this.pendingCount));
    }
  }

  async init() {
    if (!this.doc) return this;
    this.root = this.doc.getElementById('home-app');
    if (!this.root) return this;
    if (!this._eventsBound) {
      this.root.addEventListener('click', (e) => this._handleClick(e));
      this._eventsBound = true;
    }
    this._renderLoading('Đang tải đơn tập tại nhà…');
    try {
      await this._bootstrap();
    } catch (err) {
      this.state = 'error';
      this._errorMessage = err && err.message ? err.message : String(err);
      this._renderError(this._errorMessage);
    }
    return this;
  }

  async _bootstrap() {
    const hash = this.viewHash !== undefined
      ? this.viewHash
      : (this.location && this.location.hash ? this.location.hash : '');
    const hashCred = parseHomeHash(hash);
    let cred = hashCred;
    if (hashCred) {
      writeCredentialToStorage(this.storage, hashCred);
    } else {
      cred = this._readCredential();
    }
    if (!cred) {
      this.state = 'no-link';
      this._renderNoLink();
      return;
    }
    this.credential = cred;
    this.planId = cred.planId;
    this.patientSecret = cred.patientSecret;
    this.accessId = deriveAccessId(this.planId, this.patientSecret);

    try { ensureCalibrationEnvironment(); } catch (e) { /* ignore */ }

    this._renderLoading('Đang kiểm tra liên kết…');
    const accessResult = await this._loadAccess();
    if (accessResult.locked) {
      this.state = 'locked';
      this._lockMessage = LOCK_MESSAGE;
      this._renderLocked();
      return;
    }
    if (accessResult.error) {
      this.state = 'error';
      this._errorMessage = accessResult.error && accessResult.error.message
        ? accessResult.error.message
        : 'Không tải được đơn tập tại nhà.';
      this._renderError(this._errorMessage);
      return;
    }
    this.accessDoc = accessResult.access;
    this.fromCache = !!accessResult.fromCache;

    // Cổng cứng hiệu chuẩn thiết bị (bước 1 thẻ 85.6mm → bước 2 cự ly → bước 3 kính).
    if (needsHomeCalibration(this.accessDoc, { storage: this.storage })) {
      this.state = 'calibration';
      this._renderLoading('Cần hiệu chuẩn thiết bị tại nhà trước khi tập…');
      const wizard = new HomeCalibrationWizard({
        accessDoc: this.accessDoc,
        planId: this.planId,
        storage: this.storage,
        document: this.doc,
        window: this.win,
      });
      const ok = await wizard.show();
      if (!ok || needsHomeCalibration(this.accessDoc, { storage: this.storage })) {
        this.state = 'error';
        this._errorMessage = 'Chưa hoàn tất hiệu chuẩn thiết bị tại nhà.';
        this._renderError(this._errorMessage);
        return;
      }
    }

    this._ensureQueue();
    await this._refreshLogsAndStatus();
    if (this.state === 'locked') return;

    this.runner = new HomeGameRunner({
      accessDoc: this.accessDoc,
      planId: this.planId,
      accessId: this.accessId,
      syncQueue: this.syncQueue,
      client: this._getClient(),
      getLogs: () => this.logs,
      onLogsChanged: (log) => this._onNewLog(log),
      onStateChange: (evt) => this._onRunnerState(evt),
      document: this.doc,
      window: this.win,
      storage: this.storage,
      now: () => this.now(),
    });
    this.runner.installAdapters();

    if (!this._onlineBound && this.win && typeof this.win.addEventListener === 'function') {
      this._onlineBound = true;
      this.win.addEventListener('online', () => {
        if (this.state !== 'ready') return;
        this._refreshLogsAndStatus()
          .then(() => { if (!this._busy && this.state === 'ready') this._render(); })
          .catch(() => {});
      });
    }

    this.state = 'ready';
    this._render();
  }

  async _loadAccess() {
    const cachedRaw = this._readJson(this._accessCacheKey());
    const cached = cachedRaw && typeof cachedRaw === 'object' ? cachedRaw : null;
    if (this._isOffline()) {
      if (cached) return this._decideAccess(cached, true);
      return { error: new Error('Thiết bị đang ngoại tuyến và chưa có đơn lưu cục bộ.') };
    }
    try {
      const remote = await this._getClient().getAccess({ planId: this.planId, accessId: this.accessId });
      if (!remote) return { locked: true, reason: 'not_found' };
      const normalized = normalizeAccessForCache(remote);
      this._writeJson(this._accessCacheKey(), normalized);
      return this._decideAccess(remote, false);
    } catch (err) {
      if (isPermissionDeniedError(err)) return { locked: true, reason: 'revoked' };
      if (cached) return this._decideAccess(cached, true);
      return { error: err };
    }
  }

  _decideAccess(access, fromCache) {
    if (!access || typeof access !== 'object') {
      return { error: new Error('Dữ liệu đơn tập không hợp lệ.') };
    }
    if (access.status === 'revoked' || access.revoked === true) {
      return { locked: true, reason: 'revoked' };
    }
    if (isPlanExpired(access.expiresAt, this.now())) {
      return { locked: true, reason: 'expired' };
    }
    const check = validateAccessDoc(access, this.now());
    if (!check.ok) {
      return { error: new Error(check.errors[0] || 'Đơn tập tại nhà không hợp lệ.') };
    }
    return { access, fromCache: !!fromCache };
  }

  _normalizeLog(log) {
    return normalizeLogForCache(log);
  }

  _mergeLogs(baseList, addList) {
    const map = new Map();
    const add = (log) => {
      if (!log || typeof log !== 'object') return;
      const id = log.logId || log.id;
      if (!id) return;
      const normalized = this._normalizeLog(log);
      if (!map.has(id)) map.set(id, normalized);
    };
    (Array.isArray(baseList) ? baseList : []).forEach(add);
    (Array.isArray(addList) ? addList : []).forEach(add);
    return Array.from(map.values()).sort((a, b) => logTimestampMs(b) - logTimestampMs(a));
  }

  async _refreshLogsAndStatus() {
    this._ensureQueue();
    const cacheKey = this._logsCacheKey();
    const cached = this._readJson(cacheKey);
    let logs = this._mergeLogs(Array.isArray(cached) ? cached : [], []);

    let pending = [];
    try { pending = await this.syncQueue.listPending(); } catch (e) { pending = []; }
    const pendingLogs = (Array.isArray(pending) ? pending : [])
      .filter((rec) => rec && rec.planId === this.planId
        && (!rec.accessId || rec.accessId === this.accessId))
      .map((rec) => rec.log);
    logs = this._mergeLogs(logs, pendingLogs);

    if (!this._isOffline()) {
      try { await this.syncQueue.flush(); } catch (e) { /* giữ hàng đợi */ }
      try {
        const remoteLogs = await this._getClient().listLogs({
          planId: this.planId,
          accessId: this.accessId,
          limit: 60,
        });
        logs = this._mergeLogs(logs, remoteLogs);
      } catch (e) {
        if (isPermissionDeniedError(e)) {
          // Liên kết có thể vừa bị thu hồi/xoay khóa trong lúc tải logs.
          this.state = 'locked';
          this._lockMessage = LOCK_MESSAGE;
          this._renderLocked();
          return;
        }
      }
    }

    this.logs = logs;
    this._writeJson(cacheKey, this.logs.slice(0, 200));
    try { this.pendingCount = await this.syncQueue.countPending(); } catch (e) { this.pendingCount = 0; }
    this._updateSyncStatusDom();
  }

  _onNewLog(log) {
    if (!log) return;
    this.logs = this._mergeLogs(this.logs, [log]);
    this._writeJson(this._logsCacheKey(), this.logs.slice(0, 200));
  }

  _onRunnerState() {
    // Chỉ cập nhật số liệu; portal tự render sau khi runItem hoàn tất.
  }

  // ------------------------------------------------------------------
  //  Rendering
  // ------------------------------------------------------------------
  _renderLoading(message) {
    if (!this.root) return;
    this.root.innerHTML = `
      <div class="home-portal__card" data-test="home-loading">
        <h1 class="home-portal__title">Tập tại nhà có giám sát</h1>
        <p class="home-portal__subtitle">${escapeHtml(message || 'Đang tải…')}</p>
      </div>`;
  }

  _renderNoLink(message) {
    if (!this.root) return;
    this.root.innerHTML = `
      <div class="home-portal__card" data-test="home-no-link">
        <p class="home-portal__eyebrow">Tập tại nhà có giám sát</p>
        <h1 class="home-portal__title">Mở liên kết từ phòng khám</h1>
        <p class="home-portal__subtitle">
          ${escapeHtml(message || 'Hãy mở liên kết tập tại nhà do phòng khám cung cấp (dạng /home.html#p=...&k=...).')}
        </p>
      </div>`;
  }

  _renderLocked() {
    if (!this.root) return;
    this.root.innerHTML = `
      <div class="home-portal__card home-portal__card--locked" data-test="home-locked">
        <p class="home-portal__eyebrow">Tập tại nhà có giám sát</p>
        <h1 class="home-portal__title">🔒 Liên kết đã hết hiệu lực</h1>
        <div class="home-alert home-alert--danger">${escapeHtml(this._lockMessage || LOCK_MESSAGE)}</div>
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--danger-ghost" data-test="home-logout-btn">Thoát thiết bị</button>
        </div>
      </div>`;
  }

  _renderError(message) {
    if (!this.root) return;
    this.root.innerHTML = `
      <div class="home-portal__card" data-test="home-error">
        <p class="home-portal__eyebrow">Tập tại nhà có giám sát</p>
        <h1 class="home-portal__title">Chưa thể vào cổng tập</h1>
        <div class="home-alert home-alert--warning">${escapeHtml(message || 'Đã xảy ra lỗi.')}</div>
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-retry-btn">Thử lại</button>
          <button type="button" class="vt-btn vt-btn--danger-ghost" data-test="home-logout-btn">Thoát thiết bị</button>
        </div>
      </div>`;
  }

  _render() {
    if (!this.root || !this.accessDoc) return;
    if (this.state === 'locked') { this._renderLocked(); return; }
    const access = this.accessDoc;
    const now = this.now();
    const schedule = access.schedule && typeof access.schedule === 'object'
      ? access.schedule : {};
    const stats = computeAdherenceStats(access, this.logs, now);
    const alert = classifyAlert(stats, access, now);
    const dayKey = localDayKey(now);
    const stopLocked = (this.runner && this.runner.isSymptomStoppedToday(now))
      || hasStopSymptomOnDay(this.logs, dayKey);
    const maxDailyMinutes = getMaxDailyMinutes(access);
    const todaySeconds = computeTodaySeconds(this.logs, now);
    const dailyReached = isDailyLimitReached(access, this.logs, now);
    const items = Array.isArray(access.items) ? access.items.slice() : [];
    items.sort((a, b) => (Number(a && a.order) || 0) - (Number(b && b.order) || 0));

    const itemsHtml = items.map((item) => {
      const meta = getModuleMeta(item && item.moduleId) || {
        moduleId: item && item.moduleId,
        name: String((item && item.moduleId) || ''),
        icon: '🎯',
        photosensitive: false,
        mandatoryWarning: '',
      };
      const prog = this.runner
        ? this.runner.getItemProgress(item)
        : {
          accumulatedSeconds: 0,
          targetSeconds: Math.max(1, Number(item && item.targetDurationMin) || 1) * 60,
          remainingSeconds: Math.max(1, Number(item && item.targetDurationMin) || 1) * 60,
          targetReached: false,
        };
      const disabled = this._busy || stopLocked || dailyReached;
      const durMin = Number(item && item.targetDurationMin) || meta.defaultDurationMin || 5;
      let btnLabel = `Tập ngay · ${durMin} phút`;
      if (prog.accumulatedSeconds > 0 && !prog.targetReached) {
        btnLabel = `Tập tiếp · còn ${Math.max(1, Math.ceil(prog.remainingSeconds / 60))} phút`;
      } else if (prog.targetReached) {
        btnLabel = 'Đã đạt mục tiêu · tập thêm';
      }
      const moduleId = String((item && item.moduleId) || '');
      return `
        <article class="home-item-card" data-module-id="${escapeHtml(moduleId)}">
          <div class="home-item-card__head">
            <span class="home-item-card__icon" aria-hidden="true">${escapeHtml(meta.icon || '🎯')}</span>
            <div class="home-item-card__title-wrap">
              <h3>${escapeHtml(meta.name || moduleId)}</h3>
              <div class="home-chips">
                <span class="home-chip">${escapeHtml(moduleId)}</span>
                <span class="home-chip">${escapeHtml(durMin)} phút</span>
                ${meta.photosensitive ? '<span class="home-chip home-chip--warning">Nhạy sáng</span>' : ''}
              </div>
            </div>
          </div>
          ${item && item.note ? `<p class="home-item-card__note">📝 ${escapeHtml(item.note)}</p>` : ''}
          <p class="home-warning-text">${escapeHtml(meta.mandatoryWarning || '')}</p>
          <button type="button" class="vt-btn vt-btn--primary home-start-item"
            id="home-start-${escapeHtml(moduleId)}"
            data-test="home-start-${escapeHtml(moduleId)}"
            data-home-item-start="1"
            data-item-id="${escapeHtml((item && item.itemId) || '')}"
            data-module-id="${escapeHtml(moduleId)}"
            ${disabled ? 'disabled' : ''}>${escapeHtml(btnLabel)}</button>
        </article>`;
    }).join('');

    const activeSet = new Set(stats.activeDayKeys || []);
    let heatCells = '';
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = localDayKey(d.getTime());
      const active = activeSet.has(key);
      heatCells += `<div class="home-heatmap__cell${active ? ' is-active' : ''}"
        data-day="${key}" title="${key}${active ? ' · có tập' : ' · chưa tập'}"
        aria-label="${key} ${active ? 'có tập' : 'chưa tập'}">${d.getDate()}</div>`;
    }

    const alertLabel = ALERT_LABELS[alert.level] || alert.level;
    const alertReasons = Array.isArray(alert.reasons) && alert.reasons.length
      ? ` — ${alert.reasons.join('; ')}` : '';
    const eyeInstruction = access.optical && access.optical.eyeModeInstruction
      ? access.optical.eyeModeInstruction
      : 'Thực hiện đúng tư thế và khoảng cách ghi trong đơn.';
    const weakEye = access.optical && access.optical.weakEye === 'L' ? 'Trái' : 'Phải';
    const distanceCm = getPlanDistanceCm(access);
    const hasPhotoItems = hasPhotosensitiveItems(access);
    const pendingText = formatSyncStatus(this.pendingCount || 0);

    this.root.innerHTML = `
      <header class="home-portal__card home-portal__header">
        <div class="home-portal__topline">
          <div>
            <p class="home-portal__eyebrow">Tập tại nhà có giám sát</p>
            <h1 class="home-portal__title">${escapeHtml(access.clinicName || 'Phòng khám')}</h1>
            <p class="home-portal__subtitle">
              ${escapeHtml(access.displayAlias || '')}${access.doctorLabel ? ` · ${escapeHtml(access.doctorLabel)}` : ''}
            </p>
          </div>
          <span class="home-chip home-chip--success" data-test="home-status-chip">Đang hoạt động</span>
        </div>
        <div class="home-portal__meta">
          <span id="home-sync-status" data-test="home-sync-status" data-pending-count="${this.pendingCount || 0}">${escapeHtml(pendingText)}</span>
          <span>Hạn liên kết: ${escapeHtml(formatDate(access.expiresAt))}</span>
          ${this.fromCache ? '<span class="home-chip">Dữ liệu đã lưu trên thiết bị</span>' : ''}
        </div>
      </header>

      ${this._notice ? `<div class="home-alert home-alert--${escapeHtml(this._noticeTone)}" data-test="home-notice">${escapeHtml(this._notice)}</div>` : ''}
      ${stopLocked ? `<div class="home-alert home-alert--danger" data-test="home-symptom-lock">
        Hôm nay đã ghi nhận triệu chứng cần dừng (nhìn đôi / đau đầu / chóng mặt). Bé hãy nghỉ tập phần còn lại hôm nay và liên hệ phòng khám.
      </div>` : ''}
      ${dailyReached ? `<div class="home-alert home-alert--warning" data-test="home-daily-limit">
        Đã đạt trần thời lượng hôm nay (${escapeHtml(maxDailyMinutes)} phút). Hãy nghỉ mắt và quay lại ngày mai.
      </div>` : ''}
      <div class="home-alert home-alert--${alertTone(alert.level)}" data-test="home-alert-level" data-alert-level="${escapeHtml(alert.level)}">
        <span>${escapeHtml(alertLabel)}${escapeHtml(alertReasons)}</span>
      </div>

      <section class="home-portal__card">
        <h2 class="home-section-title">Hướng dẫn trước khi tập</h2>
        <p class="home-instruction">${escapeHtml(eyeInstruction)}</p>
        <p class="home-calib-text">
          Khoảng cách ngồi: <strong>${escapeHtml(distanceCm)} cm</strong> ·
          Mắt nhược thị: <strong>${escapeHtml(weakEye)}</strong> ·
          Đã tập hôm nay: <strong>${Math.round(todaySeconds / 60 * 10) / 10}/${escapeHtml(maxDailyMinutes)} phút</strong>
        </p>
        ${hasPhotoItems ? `<p class="home-warning-text">⚠️ Đơn có bài nhạy sáng (M7/M9/M10/M12): mỗi ngày lần đầu vào bài sẽ hỏi xác nhận an toàn của phụ huynh.</p>` : ''}
        ${hasAnaglyphItems(access) ? '<p class="home-calib-text">Bài phân thị: đeo kính Phải Đỏ – Trái Xanh đúng chiều.</p>' : ''}
      </section>

      <section class="home-portal__card" data-test="home-plan-items">
        <h2 class="home-section-title">Hôm nay tập gì</h2>
        <p class="home-portal__subtitle">Chỉ hiển thị các bài có trong đơn của bác sĩ.</p>
        <div class="home-item-list">${itemsHtml || '<div class="home-empty">Đơn chưa có bài tập.</div>'}</div>
      </section>

      <section class="home-portal__card" data-test="home-progress">
        <h2 class="home-section-title">Tiến độ tuần &amp; 14 ngày</h2>
        <div class="home-progress-grid">
          <div>
            <div class="home-kpi"><strong>${escapeHtml(stats.adherence7dPct)}%</strong><span>tuân thủ 7 ngày</span></div>
            <div class="home-progress"><span style="width:${Math.max(0, Math.min(100, stats.adherence7dPct))}%"></span></div>
          </div>
          <div class="home-kpi"><strong>${escapeHtml(stats.activeDays7)}/${escapeHtml(schedule.sessionsPerWeek || 5)}</strong><span>buổi/tuần</span></div>
          <div class="home-kpi"><strong>${escapeHtml(stats.gapDays)}</strong><span>ngày từ buổi gần nhất</span></div>
        </div>
        <div class="home-heatmap" data-test="home-heatmap" aria-label="Bản đồ nhiệt 14 ngày">${heatCells}</div>
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--secondary" data-test="home-ics-btn">
            📅 Thêm lịch nhắc vào điện thoại (.ics)
          </button>
        </div>
      </section>

      <section class="home-portal__card home-portal__footer">
        <button type="button" class="vt-btn vt-btn--danger-ghost" data-test="home-logout-btn">Thoát thiết bị</button>
      </section>`;
    this._updateSyncStatusDom();
  }

  // ------------------------------------------------------------------
  //  Events / actions
  // ------------------------------------------------------------------
  _handleClick(e) {
    const target = e.target && typeof e.target.closest === 'function'
      ? e.target.closest('button, a')
      : null;
    if (!target) return;
    const testId = target.getAttribute('data-test') || '';
    if (testId === 'home-logout-btn') {
      e.preventDefault();
      this._logout();
      return;
    }
    if (testId === 'home-retry-btn') {
      e.preventDefault();
      this.state = 'loading';
      this._renderLoading('Đang thử lại…');
      this._bootstrap().catch((err) => {
        this.state = 'error';
        this._renderError(err && err.message ? err.message : String(err));
      });
      return;
    }
    if (testId === 'home-ics-btn') {
      e.preventDefault();
      this._downloadIcs();
      return;
    }
    if (target.hasAttribute && target.hasAttribute('data-home-item-start')) {
      e.preventDefault();
      if (target.disabled || this._busy) return;
      const itemId = target.getAttribute('data-item-id') || '';
      const moduleId = target.getAttribute('data-module-id') || '';
      const items = this.accessDoc && Array.isArray(this.accessDoc.items) ? this.accessDoc.items : [];
      const item = items.find((it) => it && ((itemId && it.itemId === itemId) || it.moduleId === moduleId));
      if (item) this._startItem(item);
    }
  }

  async _ensureCalibratedForAction() {
    if (!needsHomeCalibration(this.accessDoc, { storage: this.storage })) return true;
    const wizard = new HomeCalibrationWizard({
      accessDoc: this.accessDoc,
      planId: this.planId,
      storage: this.storage,
      document: this.doc,
      window: this.win,
    });
    const ok = await wizard.show();
    return !!ok && !needsHomeCalibration(this.accessDoc, { storage: this.storage });
  }

  async _startItem(item) {
    if (this._busy || this.state !== 'ready' || !item) return;
    this._busy = true;
    this._setNotice('');
    this._render();
    try {
      const calibrated = await this._ensureCalibratedForAction();
      if (!calibrated) {
        this._setNotice('Cần hoàn tất hiệu chuẩn thiết bị trước khi tập.', 'warning');
        return;
      }
      if (!this.runner) return;
      this.runner.getLogs = () => this.logs;
      const result = await this.runner.runItem(item);
      const meta = getModuleMeta(item.moduleId);
      const name = meta ? (meta.shortName || meta.name) : item.moduleId;
      if (!result) return;
      if (result.blocked === 'daily_limit') {
        this._setNotice(`Đã đạt trần thời lượng hôm nay (${result.maxDailyMinutes} phút). Hãy nghỉ mắt và quay lại ngày mai.`, 'warning');
      } else if (result.blocked === 'symptom_stop') {
        this._setNotice('Hôm nay đã có dấu hiệu cần dừng tập. Hãy nghỉ phần còn lại trong ngày và liên hệ phòng khám.', 'danger');
      } else if (result.blocked === 'photosensitive_uncleared') {
        this._setNotice('Đơn chưa được bác sĩ xác nhận sàng lọc động kinh nhạy sáng — không thể vào bài này.', 'danger');
      } else if (result.blocked === 'calibration_required') {
        this._busy = false;
        const ok = await this._ensureCalibratedForAction();
        if (ok) this._setNotice('Đã hiệu chuẩn xong — hãy bấm Tập ngay lại.', 'success');
        else this._setNotice('Cần hoàn tất hiệu chuẩn thiết bị trước khi tập.', 'warning');
      } else if (result.cancelled) {
        // Người dùng hủy xác nhận an toàn — không ghi log.
      } else if (result.log) {
        const prog = result.progress || this.runner.getItemProgress(item);
        if (result.symptom.level === 'mild') {
          this._setNotice('Bé hơi mỏi mắt — hãy cho bé nghỉ 5–10 phút trước khi tập tiếp. Đã ghi nhận buổi tập.', 'warning');
        } else if (result.symptom.level === 'stop') {
          this._setNotice('Đã ghi nhận triệu chứng cần dừng (nhìn đôi/đau đầu/chóng mặt). Khóa tập phần còn lại hôm nay — hãy liên hệ phòng khám.', 'danger');
        } else if (result.interrupted) {
          this._setNotice(`Đã ghi nhận phiên ${name} dừng sớm (gián đoạn).`, 'info');
        } else if (!prog.targetReached) {
          const remMin = Math.max(1, Math.ceil(prog.remainingSeconds / 60));
          this._setNotice(`Đã lưu buổi ${name}. Còn khoảng ${remMin} phút mục tiêu của bài này hôm nay — có thể bấm tập tiếp khi bé sẵn sàng.`, 'success');
        } else {
          this._setNotice(`Đã lưu buổi ${name}. Đã đạt mục tiêu thời lượng của bài hôm nay.`, 'success');
        }
      }
    } catch (err) {
      this._setNotice(`Không thể hoàn tất buổi tập: ${err && err.message ? err.message : err}`, 'danger');
    } finally {
      this._busy = false;
      if (this.state === 'ready') this._render();
    }
  }

  _logout() {
    try {
      if (this.storage) {
        this.storage.removeItem(HOME_CRED_KEY);
        if (this.planId && this.accessId) {
          this.storage.removeItem(this._accessCacheKey());
          this.storage.removeItem(this._logsCacheKey());
        }
      }
    } catch (e) { /* ignore */ }
    try {
      if (this.win && this.win.history && typeof this.win.history.replaceState === 'function' && this.win.location) {
        this.win.history.replaceState(null, '', this.win.location.pathname || '/home.html');
      }
    } catch (e) { /* ignore */ }
    this.credential = null;
    this.planId = '';
    this.patientSecret = '';
    this.accessId = '';
    this.accessDoc = null;
    this.logs = [];
    this.runner = null;
    this.state = 'no-link';
    this._notice = '';
    this._renderNoLink('Đã thoát thiết bị. Hãy mở lại liên kết tập tại nhà khi cần.');
  }

  _downloadIcs() {
    if (!this.accessDoc || !this.doc) return;
    const ics = generateHomeIcs(this.accessDoc, this.planId, this.accessId, this.now());
    try {
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = this.doc.createElement('a');
      a.href = url;
      a.download = 'nhac-tap-tai-nha.ics';
      a.style.display = 'none';
      this.doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 1000);
    } catch (e) { /* ignore */ }
  }
}

export function initHomePortal(opts = {}) {
  const portal = new HomePortal(opts);
  portal.init();
  return portal;
}

export default HomePortal;

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const boot = () => {
    if (!document.getElementById('home-app')) return;
    if (window.__homePortal) return;
    window.__homePortal = initHomePortal();
    window.HomePortal = window.__homePortal;
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}
