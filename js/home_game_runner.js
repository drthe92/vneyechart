/**
 * home_game_runner.js — Khởi chạy trực tiếp 13 module M1–M13 cho cổng tại nhà
 * (G3 Đợt 2).
 *
 * - KHÔNG dùng `currentPatientId`, KHÔNG phụ thuộc Remote, KHÔNG sửa game physics.
 * - Nạp lazy đúng class game theo moduleId, gọi `new GameClass()` +
 *   `game.start(prescribedConfig)` trong `#workspace-therapeutic`.
 * - Cung cấp adapter `getTherapyMaxLevel` / `setTherapyMaxLevel` / `getWeakEye`
 *   lưu theo planId (`vt.home.level.<planId>.<mKey>`) và tôn trọng giới hạn
 *   level trong đơn bác sĩ (`level`, `allowAutoLevelUp`, `maxLevelAllowed`).
 * - Kiểm soát trần `maxDailyMinutes` (local + synced logs), hộp thoại xác nhận
 *   an toàn cho M7/M9/M10/M12 lần đầu mỗi ngày, nhắc nghỉ 20-20-20 giữa các bài,
 *   check-in triệu chứng 1 chạm sau mỗi phiên và ghi log vào Outbox.
 */

import {
  MODULE_ID_SET,
  PHOTOSENSITIVE_SET,
  MODULE_IDS,
  buildLogId,
  randomBase32,
  sanitizeHomePayload,
  validateLogDoc,
  toMillis,
  HOME_LOG_MAX_BYTES,
  DEFAULT_MAX_DAILY_MINUTES,
  HARD_MAX_DAILY_MINUTES,
} from './home_therapy_protocol.js';
import { localDayKey } from './home_adherence.js';
import { getModuleMeta } from './home_prescription_catalog.js';

export const LEVEL_STORAGE_PREFIX = 'vt.home.level.';
export const STOP_DAY_PREFIX = 'vt.home.stopday.';
export const SAFETY_CONFIRM_PREFIX = 'vt.home.safety.';
export const DEFAULT_BREAK_REMINDER_MS = 20000;

export const MODULE_LOADERS = Object.freeze({
  M1: () => import('../modules/anti_suppression_catch.js'),
  M2: () => import('../modules/shape_alignment.js'),
  M3: () => import('../modules/vergence_tracker_game.js'),
  M4: () => import('../modules/saccadic_tracking_game.js'),
  M5: () => import('../modules/rds_therapy_game.js'),
  M6: () => import('../modules/divergence_therapy_game.js'),
  M7: () => import('../modules/cam_visual_stimulator_game.js'),
  M8: () => import('../modules/anti_crowding_game.js'),
  M9: () => import('../modules/red_cone_stimulator_game.js'),
  M10: () => import('../modules/okn_stimulation_game.js'),
  M11: () => import('../modules/gabor_perceptual_learning_game.js'),
  M12: () => import('../modules/dichoptic_pursuit_game.js'),
  M13: () => import('../modules/convergence_therapy_game.js'),
});

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (e) { /* ignore */ }
  return null;
}

function clampInt(value, min, max, fallback) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function currentScreenFp() {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio
    ? Number(window.devicePixelRatio.toFixed(2))
    : 1;
  const w = (typeof screen !== 'undefined' && screen.width) ? screen.width : 0;
  const h = (typeof screen !== 'undefined' && screen.height) ? screen.height : 0;
  return `${w}x${h}@${dpr}`;
}

function logTs(log) {
  if (!log || typeof log !== 'object') return 0;
  if (typeof log.clientTimestampMs === 'number' && Number.isFinite(log.clientTimestampMs)) {
    return log.clientTimestampMs;
  }
  return toMillis(log.timestamp) || toMillis(log.createdAt);
}

export function getLevelStorageKey(planId, moduleKey) {
  return `${LEVEL_STORAGE_PREFIX}${planId}.${String(moduleKey || '').toUpperCase()}`;
}

export function getStopDayStorageKey(planId) {
  return `${STOP_DAY_PREFIX}${planId}`;
}

export function getSafetyConfirmStorageKey(planId, moduleId, dayKey) {
  return `${SAFETY_CONFIRM_PREFIX}${planId}.${moduleId}.${dayKey}`;
}

export function getMaxDailyMinutes(accessDoc) {
  const raw = accessDoc && accessDoc.schedule ? Number(accessDoc.schedule.maxDailyMinutes) : NaN;
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_MAX_DAILY_MINUTES;
  return Math.min(HARD_MAX_DAILY_MINUTES, Math.max(5, raw));
}

export function computeTodaySeconds(logs, now = Date.now()) {
  const list = Array.isArray(logs) ? logs : [];
  const today = localDayKey(now);
  let seconds = 0;
  for (const log of list) {
    if (!log || typeof log !== 'object') continue;
    const ts = logTs(log);
    if (!(ts > 0) || localDayKey(ts) !== today) continue;
    const dur = Number(log.durationSeconds);
    if (Number.isFinite(dur) && dur > 0) seconds += dur;
  }
  return Math.round(seconds);
}

export function isDailyLimitReached(accessDoc, logs, now = Date.now()) {
  const maxMin = getMaxDailyMinutes(accessDoc);
  return computeTodaySeconds(logs, now) >= maxMin * 60;
}

export function hasStopSymptomOnDay(logs, dayKey) {
  const list = Array.isArray(logs) ? logs : [];
  return list.some((log) => {
    if (!log || typeof log !== 'object') return false;
    if (!log.symptom || log.symptom.level !== 'stop') return false;
    const ts = logTs(log);
    return ts > 0 && localDayKey(ts) === dayKey;
  });
}

/**
 * Adapter cấp level / mắt nhược thị lưu riêng theo planId (không đụng key phòng khám).
 */
export function createPlanAdapters({ planId, accessDoc, storage } = {}) {
  const st = storage !== undefined ? storage : defaultStorage();
  const mem = new Map();
  const getItem = (key) => {
    try {
      if (st && typeof st.getItem === 'function') {
        const v = st.getItem(key);
        if (v != null) return v;
      }
    } catch (e) { /* ignore */ }
    return mem.has(key) ? mem.get(key) : null;
  };
  const setItem = (key, value) => {
    mem.set(key, String(value));
    try {
      if (st && typeof st.setItem === 'function') st.setItem(key, String(value));
    } catch (e) { /* ignore */ }
  };
  const itemsByModule = new Map();
  const items = accessDoc && Array.isArray(accessDoc.items) ? accessDoc.items : [];
  items.forEach((it) => {
    if (it && it.moduleId && !itemsByModule.has(it.moduleId)) itemsByModule.set(it.moduleId, it);
  });

  const itemFor = (moduleKey) => itemsByModule.get(String(moduleKey || '').toUpperCase()) || null;

  const maxAllowedFor = (moduleKey) => {
    const item = itemFor(moduleKey);
    const params = item && item.params && typeof item.params === 'object' ? item.params : {};
    return clampInt(params.maxLevelAllowed, 1, 10, 5);
  };

  const startLevelFor = (moduleKey) => {
    const item = itemFor(moduleKey);
    const params = item && item.params && typeof item.params === 'object' ? item.params : {};
    const start = clampInt(params.level, 1, 10, 1);
    return Math.min(start, maxAllowedFor(moduleKey));
  };

  const getTherapyMaxLevel = (moduleKey, fallback = 1, excludeLegacy = false) => {
    const key = String(moduleKey || '').toUpperCase();
    const raw = getItem(getLevelStorageKey(planId, key));
    const stored = parseInt(raw || '', 10);
    const maxAllowed = maxAllowedFor(key);
    if (!Number.isFinite(stored) || stored < 1) {
      const start = startLevelFor(key);
      if (start > 0) return Math.max(1, Math.min(maxAllowed, start));
      return clampInt(fallback, 1, 10, 1);
    }
    return Math.max(1, Math.min(maxAllowed, stored));
  };

  const setTherapyMaxLevel = (moduleKey, level) => {
    const key = String(moduleKey || '').toUpperCase();
    const item = itemFor(key);
    const params = item && item.params && typeof item.params === 'object' ? item.params : {};
    const maxAllowed = maxAllowedFor(key);
    let lvl = clampInt(level, 1, 10, 1);
    if (params.allowAutoLevelUp === false) {
      lvl = Math.min(lvl, startLevelFor(key));
    }
    lvl = Math.max(1, Math.min(maxAllowed, lvl));
    const storageKey = getLevelStorageKey(planId, key);
    const current = parseInt(getItem(storageKey) || '', 10);
    const next = Number.isFinite(current) && current > 0 ? Math.max(current, lvl) : lvl;
    const finalVal = Math.max(1, Math.min(maxAllowed, next));
    setItem(storageKey, String(finalVal));
    return finalVal;
  };

  const getWeakEye = () => {
    const eye = accessDoc && accessDoc.optical && accessDoc.optical.weakEye;
    return eye === 'L' ? 'L' : 'R';
  };

  return {
    planId,
    getTherapyMaxLevel,
    setTherapyMaxLevel,
    getWeakEye,
    getItemForModule: itemFor,
  };
}

export function installPlanAdapters(planId, accessDoc, opts = {}) {
  const adapters = createPlanAdapters({ planId, accessDoc, storage: opts.storage });
  if (typeof window !== 'undefined') {
    window.getTherapyMaxLevel = adapters.getTherapyMaxLevel;
    window.setTherapyMaxLevel = adapters.setTherapyMaxLevel;
    window.getWeakEye = adapters.getWeakEye;
  }
  return adapters;
}

function extractOutcome(detail, item) {
  const rawMetrics = detail && detail.metrics && typeof detail.metrics === 'object' ? detail.metrics : {};
  const customData = rawMetrics.customData && typeof rawMetrics.customData === 'object'
    ? rawMetrics.customData : {};
  const durationSeconds = Math.max(0, Math.round((Number(detail && detail.durationMs) || 0) / 1000));
  const interrupted = rawMetrics.interrupted === true || customData.interrupted === true;
  let level = Number(rawMetrics.level);
  if (!Number.isFinite(level)) level = Number(customData.level);
  if (!Number.isFinite(level)) level = Number(item && item.params && item.params.level);
  if (!Number.isFinite(level)) level = 1;
  level = Math.max(1, Math.min(10, Math.round(level)));

  let passed = false;
  if (typeof customData.passed === 'boolean') passed = customData.passed;
  else if (typeof customData.isPassed === 'boolean') passed = customData.isPassed;
  else if (typeof rawMetrics.passed === 'boolean') passed = rawMetrics.passed;
  else if (Number.isFinite(Number(rawMetrics.completionRate))) {
    passed = Number(rawMetrics.completionRate) >= 80;
  } else if (Number.isFinite(Number(customData.completionRate))) {
    passed = Number(customData.completionRate) >= 80;
  }
  return {
    durationSeconds,
    rawMetrics,
    customData,
    interrupted,
    passed,
    level,
  };
}

function sanitizeMetricsForLog(rawMetrics, fallbackLevel) {
  const base = rawMetrics && typeof rawMetrics === 'object' ? rawMetrics : {};
  try {
    return sanitizeHomePayload(base, { maxBytes: Math.max(1024, HOME_LOG_MAX_BYTES - 1200) });
  } catch (e) {
    const cd = base.customData && typeof base.customData === 'object' ? base.customData : {};
    try {
      return sanitizeHomePayload({
        level: base.level,
        score: base.score,
        hits: base.hits,
        misses: base.misses,
        customData: cd,
      }, { maxBytes: 2048 });
    } catch (e2) {
      return { level: fallbackLevel || 1 };
    }
  }
}

/**
 * Dựng log doc thuần (chưa chuyển Timestamp server) cho Outbox.
 */
export function buildHomeLogRecord({
  accessDoc,
  planId,
  item,
  detail,
  outcome,
  symptom,
  now = Date.now(),
  storage,
} = {}) {
  const st = storage !== undefined ? storage : defaultStorage();
  const moduleId = item && item.moduleId;
  const meta = getModuleMeta(moduleId);
  const gameName = String((detail && detail.gameName) || (meta && meta.name) || moduleId || '')
    .slice(0, 200);
  const metrics = sanitizeMetricsForLog(outcome && outcome.rawMetrics, outcome && outcome.level);
  const symptomClean = {
    level: symptom && ['none', 'mild', 'stop'].includes(symptom.level) ? symptom.level : 'none',
    flags: symptom && Array.isArray(symptom.flags)
      ? symptom.flags.filter((f) => ['eye_strain', 'headache', 'diplopia', 'dizziness'].includes(f))
      : [],
  };
  let pxPerMm = 0;
  let viewingDistanceCm = 0;
  let screenFp = '';
  try {
    if (st) {
      const px = parseFloat(st.getItem('vision-therapy-cc-pxpermm') || '');
      if (Number.isFinite(px) && px > 0) pxPerMm = Number(px.toFixed(3));
      const nearM = parseFloat(st.getItem('vision_distance_near_m') || '');
      if (Number.isFinite(nearM) && nearM > 0) viewingDistanceCm = Math.round(nearM * 1000) / 10;
      screenFp = st.getItem('vision-therapy-cc-fingerprint') || '';
    }
  } catch (e) { /* ignore */ }
  if (!viewingDistanceCm && accessDoc && accessDoc.optical && Number(accessDoc.optical.distanceNearCm) > 0) {
    viewingDistanceCm = Number(accessDoc.optical.distanceNearCm);
  }
  if (!screenFp) screenFp = currentScreenFp();

  const logId = buildLogId(moduleId, now, randomBase32(4).toLowerCase());
  const raw = {
    logId,
    planId,
    moduleId,
    gameName,
    durationSeconds: outcome ? outcome.durationSeconds : 0,
    level: outcome ? outcome.level : 1,
    passed: !!(outcome && outcome.passed),
    interrupted: !!(outcome && outcome.interrupted),
    metrics,
    calibration: {
      pxPerMm,
      viewingDistanceCm,
      screenFp,
    },
    symptom: symptomClean,
    clientTimestampMs: now,
    timestamp: now,
    createdAt: now,
  };
  let clean;
  try {
    clean = sanitizeHomePayload(raw, { maxBytes: HOME_LOG_MAX_BYTES });
  } catch (e) {
    // Nếu metrics quá lớn: rút gọn tối đa còn cấu trúc tối thiểu.
    raw.metrics = { level: raw.level, passed: raw.passed };
    clean = sanitizeHomePayload(raw, { maxBytes: HOME_LOG_MAX_BYTES });
  }
  const check = validateLogDoc(clean, now);
  if (!check.ok) {
    const err = new Error(`Log tại nhà không hợp lệ: ${check.errors.join('; ')}`);
    err.code = 'invalid_log';
    err.errors = check.errors;
    throw err;
  }
  return clean;
}

export class HomeGameRunner {
  constructor(opts = {}) {
    this.accessDoc = opts.accessDoc || opts.access || {};
    this.planId = opts.planId || this.accessDoc.planId || '';
    this.accessId = opts.accessId || '';
    this.syncQueue = opts.syncQueue || null;
    this.client = opts.client || null;
    this.getLogs = typeof opts.getLogs === 'function' ? opts.getLogs : () => [];
    this.onLogsChanged = typeof opts.onLogsChanged === 'function' ? opts.onLogsChanged : null;
    this.onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;
    this.doc = opts.document || (typeof document !== 'undefined' ? document : null);
    this.win = opts.window || (typeof window !== 'undefined' ? window : null);
    this.storage = opts.storage !== undefined ? opts.storage : defaultStorage();
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.loaders = opts.loaders || MODULE_LOADERS;
    this.breakMs = Number.isFinite(opts.breakMs) ? Math.max(0, opts.breakMs) : DEFAULT_BREAK_REMINDER_MS;
    this.confirmSafety = typeof opts.confirmSafety === 'function' ? opts.confirmSafety : null;
    this.checkIn = typeof opts.checkIn === 'function' ? opts.checkIn : null;

    this._adapters = null;
    this._currentGame = null;
    this._sessionEndDetail = null;
    this._preGameBodyNodes = null;
    this.completedSessions = [];
    this._lastModuleId = '';
    this._accumulated = new Map();
    this._lastFlushPromise = null;
  }

  emitState(evt) {
    if (typeof this.onStateChange === 'function') {
      try { this.onStateChange(evt); } catch (e) { /* ignore */ }
    }
  }

  installAdapters() {
    this._adapters = createPlanAdapters({
      planId: this.planId,
      accessDoc: this.accessDoc,
      storage: this.storage,
    });
    if (this.win) {
      this.win.getTherapyMaxLevel = this._adapters.getTherapyMaxLevel;
      this.win.setTherapyMaxLevel = this._adapters.setTherapyMaxLevel;
      this.win.getWeakEye = this._adapters.getWeakEye;
      this.win.closeTherapyModule = () => this.closeCurrentGame();
      if (!this.win.__currentExam || !this.win.__currentExam.home) {
        this.win.__currentExam = {
          home: true,
          planId: this.planId,
          results: [],
          therapy_records: [],
        };
      }
    }
    return this._adapters;
  }

  getItemProgress(itemOrId) {
    const item = typeof itemOrId === 'string'
      ? (this.accessDoc.items || []).find((it) => it && (it.itemId === itemOrId || it.moduleId === itemOrId))
      : itemOrId;
    const key = item ? (item.itemId || item.moduleId) : String(itemOrId || '');
    const targetSeconds = item ? Math.max(1, Number(item.targetDurationMin) || 1) * 60 : 0;
    const accumulatedSeconds = this._accumulated.get(key) || 0;
    return {
      itemId: key,
      accumulatedSeconds,
      targetSeconds,
      remainingSeconds: Math.max(0, targetSeconds - accumulatedSeconds),
      targetReached: targetSeconds > 0 && accumulatedSeconds >= targetSeconds,
    };
  }

  recordAccumulated(item, seconds) {
    const key = item ? (item.itemId || item.moduleId) : '';
    if (!key) return;
    const cur = this._accumulated.get(key) || 0;
    this._accumulated.set(key, cur + Math.max(0, Number(seconds) || 0));
  }

  // ------------------------------------------------------------------
  //  Trần thời lượng & khóa an toàn theo ngày
  // ------------------------------------------------------------------
  isSymptomStoppedToday(now = this.now()) {
    const dayKey = localDayKey(now);
    try {
      if (this.storage && this.storage.getItem(getStopDayStorageKey(this.planId)) === dayKey) return true;
    } catch (e) { /* ignore */ }
    try {
      const logs = this.getLogs();
      if (Array.isArray(logs) && hasStopSymptomOnDay(logs, dayKey)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  setSymptomStoppedToday(now = this.now()) {
    try {
      if (this.storage) this.storage.setItem(getStopDayStorageKey(this.planId), localDayKey(now));
    } catch (e) { /* ignore */ }
  }

  hasSafetyConfirmToday(moduleId, now = this.now()) {
    try {
      if (!this.storage) return false;
      return this.storage.getItem(getSafetyConfirmStorageKey(this.planId, moduleId, localDayKey(now))) === '1';
    } catch (e) {
      return false;
    }
  }

  markSafetyConfirmed(moduleId, now = this.now()) {
    try {
      if (this.storage) {
        this.storage.setItem(getSafetyConfirmStorageKey(this.planId, moduleId, localDayKey(now)), '1');
      }
    } catch (e) { /* ignore */ }
  }

  closeCurrentGame() {
    if (this._currentGame && typeof this._currentGame.stop === 'function') {
      try { this._currentGame.stop(); } catch (e) { /* ignore */ }
    }
  }

  // ------------------------------------------------------------------
  //  UI helpers (modal thuần DOM, dùng class trong css/home_therapy.css)
  // ------------------------------------------------------------------
  _uiRoot() {
    if (!this.doc) return null;
    return this.doc.getElementById('home-overlays') || this.doc.body;
  }

  _createDialog(className, html, testId) {
    if (!this.doc) return null;
    const overlay = this.doc.createElement('div');
    overlay.className = `home-dialog-overlay ${className || ''}`.trim();
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    if (testId) overlay.setAttribute('data-test', testId);
    overlay.innerHTML = `<div class="home-dialog-card">${html}</div>`;
    const root = this._uiRoot();
    if (!root) return null;
    root.appendChild(overlay);
    return overlay;
  }

  _showSafetyConfirm(item) {
    if (!this.doc) return Promise.resolve(false);
    const meta = getModuleMeta(item && item.moduleId);
    const name = meta ? meta.name : String((item && item.moduleId) || '');
    const warning = meta && meta.mandatoryWarning
      ? meta.mandatoryWarning
      : 'Bài tập có ánh sáng/hoạt ảnh nhạy sáng — chống chỉ định với tiền sử động kinh nhạy sáng.';
    return new Promise((resolve) => {
      const html = `
        <p class="home-calib-kicker">Xác nhận an toàn của phụ huynh</p>
        <h2 class="home-dialog-title">⚠️ ${escapeHtml(name)}</h2>
        <div class="home-alert home-alert--danger">
          Cảnh báo động kinh nhạy sáng: ánh sáng nhấp nháy / sọc chuyển động có thể gây co giật
          ở người có tiền sử nhạy cảm. Chỉ bắt đầu sau khi bác sĩ đã sàng lọc và phụ huynh xác nhận.
        </div>
        <p class="home-calib-text">${escapeHtml(warning)}</p>
        <label class="home-field home-field--checkbox" for="home-safety-confirm-check">
          <input type="checkbox" id="home-safety-confirm-check" data-test="home-safety-confirm-check">
          <span>Tôi xác nhận đã kiểm tra cảnh báo động kinh nhạy sáng và trẻ đủ an toàn để tập bài này.</span>
        </label>
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--secondary" data-test="home-safety-confirm-cancel">Hủy</button>
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-safety-confirm-start" disabled>Bắt đầu bài tập</button>
        </div>`;
      const overlay = this._createDialog('home-safety-dialog', html, 'home-safety-confirm');
      if (!overlay) { resolve(false); return; }
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        overlay.remove();
        resolve(val);
      };
      const checkbox = overlay.querySelector('[data-test="home-safety-confirm-check"]');
      const startBtn = overlay.querySelector('[data-test="home-safety-confirm-start"]');
      const cancelBtn = overlay.querySelector('[data-test="home-safety-confirm-cancel"]');
      if (checkbox) checkbox.addEventListener('change', () => {
        if (startBtn) startBtn.disabled = !checkbox.checked;
      });
      if (startBtn) startBtn.addEventListener('click', () => {
        if (checkbox && checkbox.checked) finish(true);
      });
      if (cancelBtn) cancelBtn.addEventListener('click', () => finish(false));
      overlay.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
    });
  }

  _showSymptomCheckIn() {
    if (!this.doc) return Promise.resolve({ level: 'none', flags: [] });
    return new Promise((resolve) => {
      const html = `
        <p class="home-calib-kicker">Kiểm tra sau phiên tập</p>
        <h2 class="home-dialog-title">Con cảm thấy thế nào sau buổi tập?</h2>
        <p class="home-calib-text">Chọn 1 mục phù hợp nhất để chúng tôi ghi nhận an toàn và điều chỉnh buổi sau.</p>
        <div class="home-symptom-options">
          <button type="button" class="home-symptom-btn home-symptom-btn--ok" data-test="home-symptom-none" data-symptom-level="none">
            😊 Thoải mái
          </button>
          <button type="button" class="home-symptom-btn home-symptom-btn--mild" data-test="home-symptom-mild" data-symptom-level="mild">
            😐 Hơi mỏi mắt
          </button>
          <button type="button" class="home-symptom-btn home-symptom-btn--stop" data-test="home-symptom-stop" data-symptom-level="stop">
            ⚠️ Nhìn đôi / Đau đầu / Chóng mặt
          </button>
        </div>
        <div class="home-symptom-flags" data-role="symptom-flags">
          <span class="home-symptom-flags__label">Nếu chọn mục cảnh báo, đánh dấu triệu chứng gặp phải:</span>
          <label><input type="checkbox" data-symptom-flag="diplopia"> Nhìn đôi</label>
          <label><input type="checkbox" data-symptom-flag="headache"> Đau đầu</label>
          <label><input type="checkbox" data-symptom-flag="dizziness"> Chóng mặt</label>
        </div>`;
      const overlay = this._createDialog('home-symptom-dialog', html, 'home-symptom-checkin');
      if (!overlay) { resolve({ level: 'none', flags: [] }); return; }
      let done = false;
      const finish = (level) => {
        if (done) return;
        done = true;
        let flags = [];
        if (level === 'mild') {
          flags = ['eye_strain'];
        } else if (level === 'stop') {
          overlay.querySelectorAll('[data-symptom-flag]').forEach((cb) => {
            if (cb.checked) flags.push(cb.getAttribute('data-symptom-flag'));
          });
        }
        overlay.remove();
        resolve({ level, flags });
      };
      overlay.querySelectorAll('[data-symptom-level]').forEach((btn) => {
        btn.addEventListener('click', () => finish(btn.getAttribute('data-symptom-level')));
      });
    });
  }

  _showBreakReminder() {
    if (!this.doc) return Promise.resolve(true);
    return new Promise((resolve) => {
      const html = `
        <p class="home-calib-kicker">Quy tắc 20-20-20</p>
        <h2 class="home-dialog-title">Nhắc nghỉ mắt 20 giây</h2>
        <p class="home-calib-text">
          Hãy nhìn ra xa khoảng <strong>6 m (20 feet)</strong> trong 20 giây trước khi tập bài tiếp theo.
        </p>
        <div class="home-break-countdown" data-test="home-break-countdown" aria-live="polite">20 giây</div>
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-break-skip">Bỏ qua nhắc nghỉ</button>
        </div>`;
      const overlay = this._createDialog('home-break-dialog', html, 'home-break-reminder');
      if (!overlay) { resolve(true); return; }
      let done = false;
      let timer = null;
      const remainingMs = this.breakMs;
      const startAt = Date.now();
      const cleanup = () => {
        if (timer) clearInterval(timer);
        timer = null;
        overlay.remove();
      };
      const finish = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve(true);
      };
      const countEl = overlay.querySelector('[data-test="home-break-countdown"]');
      const update = () => {
        const left = Math.max(0, Math.ceil((remainingMs - (Date.now() - startAt)) / 1000));
        if (countEl) countEl.textContent = `${left} giây`;
        if (left <= 0) finish();
      };
      update();
      if (!done && remainingMs > 0) timer = setInterval(update, 250);
      const skipBtn = overlay.querySelector('[data-test="home-break-skip"]');
      if (skipBtn) skipBtn.addEventListener('click', finish);
    });
  }

  // ------------------------------------------------------------------
  //  Chạy game
  // ------------------------------------------------------------------
  _ensureStage() {
    if (!this.doc) throw new Error('Không có DOM để khởi chạy bài tập');
    const stage = this.doc.getElementById('home-game-stage');
    const workspace = this.doc.getElementById('workspace-therapeutic');
    if (!stage || !workspace) throw new Error('Thiếu vùng #workspace-therapeutic');
    workspace.innerHTML = '';
    stage.hidden = false;
    stage.classList.add('is-active');
    return { stage, workspace };
  }

  _resetStage() {
    if (!this.doc) return;
    const stage = this.doc.getElementById('home-game-stage');
    const workspace = this.doc.getElementById('workspace-therapeutic');
    if (workspace) workspace.innerHTML = '';
    if (stage) {
      stage.classList.remove('is-active');
      stage.hidden = true;
    }
  }

  _removeGameOverlays() {
    if (!this.doc || !this.doc.body) return;
    const known = new Set([
      'shape-alignment-end-overlay',
      'm6-result-prompt',
      'm13-result-prompt',
      'global-result-modal',
    ]);
    const pre = this._preGameBodyNodes || new Set();
    for (const el of Array.from(this.doc.body.children)) {
      if (pre.has(el)) continue;
      if (el.getAttribute && el.getAttribute('data-home-keep') === '1') continue;
      if (el.classList && (el.classList.contains('home-dialog-overlay')
        || el.classList.contains('home-calib-overlay')
        || el.classList.contains('home-game-stage') || el.id === 'home-overlays')) continue;
      if (el.id && known.has(el.id)) { el.remove(); continue; }
      const style = el.style;
      if (style && style.position === 'fixed') el.remove();
    }
  }

  _buildGameConfig(item) {
    const params = item && item.params && typeof item.params === 'object' ? { ...item.params } : {};
    const weakEyeParam = params.weakEye;
    const weakEye = weakEyeParam === 'L' ? 'L'
      : (weakEyeParam === 'R' ? 'R'
        : (this.accessDoc && this.accessDoc.optical && this.accessDoc.optical.weakEye === 'L' ? 'L' : 'R'));
    const config = { ...params, weakEye };
    ['level', 'maxLevelAllowed', 'fellowContrast', 'startDiopter', 'targetDiopter',
      'durationMs', 'rotationSpeed', 'stripeWidth'].forEach((k) => {
      if (config[k] != null && config[k] !== '' && Number.isFinite(Number(config[k]))) {
        config[k] = Number(config[k]);
      }
    });
    if (item && item.moduleId === 'M7' && config.durationMs == null) {
      const targetMin = Number(item.targetDurationMin) > 0 ? Number(item.targetDurationMin) : 5;
      config.durationMs = Math.min(300000, Math.max(60000, Math.round(targetMin * 60000)));
    }
    if (config.level == null) {
      const adapters = this._adapters || this.installAdapters();
      config.level = adapters.getTherapyMaxLevel(item && item.moduleId, 1);
    }
    return config;
  }

  async _runSingleGame(item) {
    if (!this.doc || !this.win) throw new Error('Không có môi trường trình duyệt');
    const moduleId = item && item.moduleId;
    const loader = this.loaders && this.loaders[moduleId];
    if (typeof loader !== 'function') throw new Error(`Không tìm thấy module ${moduleId}`);
    this.installAdapters();
    const { workspace } = this._ensureStage();
    workspace.innerHTML = '';
    this._preGameBodyNodes = new Set(Array.from(this.doc.body.children));
    this._sessionEndDetail = null;

    const mod = await loader();
    const GameClass = mod && (mod.default || mod[Object.keys(mod)[0]]);
    if (typeof GameClass !== 'function') throw new Error(`Module ${moduleId} không export class game`);

    let settleResolve;
    let settled = false;
    const sessionPromise = new Promise((resolve) => {
      settleResolve = resolve;
    });
    const onSessionEnd = (e) => {
      if (settled) return;
      settled = true;
      const raw = (e && e.detail) || {};
      let metricsClone = {};
      try {
        metricsClone = JSON.parse(JSON.stringify(raw.metrics || {}));
      } catch (err) {
        metricsClone = { ...(raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {}) };
      }
      const detail = {
        gameName: raw.gameName || '',
        durationMs: Number(raw.durationMs) || 0,
        timestamp: raw.timestamp || null,
        metrics: metricsClone,
      };
      this._sessionEndDetail = detail;
      settleResolve(detail);
    };
    this._activeSessionListener = onSessionEnd;
    this.doc.addEventListener('onTherapeuticSessionEnd', onSessionEnd);

    try {
      this._currentGame = new GameClass();
      const config = this._buildGameConfig(item);
      const maybePromise = this._currentGame.start(config);
      if (maybePromise && typeof maybePromise.then === 'function') await maybePromise;
    } catch (err) {
      if (this._activeSessionListener && this.doc) {
        try { this.doc.removeEventListener('onTherapeuticSessionEnd', this._activeSessionListener); } catch (e) { /* ignore */ }
        this._activeSessionListener = null;
      }
      if (!settled) settled = true;
      this._cleanupAfterGame();
      if (!err.code && err.message === 'CALIBRATION_REQUIRED') err.code = 'CALIBRATION_REQUIRED';
      throw err;
    }

    try {
      const detail = await sessionPromise;
      // Cho overlay kết quả của game kịp được chèn (nếu có) rồi dọn ngay.
      await new Promise((resolve) => setTimeout(resolve, 0));
      this._cleanupAfterGame();
      return detail;
    } catch (err) {
      this._cleanupAfterGame();
      throw err;
    }
  }

  _cleanupAfterGame() {
    if (this._currentGame && typeof this._currentGame.stop === 'function') {
      try { this._currentGame.stop(); } catch (e) { /* ignore */ }
    }
    this._currentGame = null;
    // remove dangling session listener if any
    if (this._activeSessionListener && this.doc) {
      try { this.doc.removeEventListener('onTherapeuticSessionEnd', this._activeSessionListener); } catch (e) { /* ignore */ }
      this._activeSessionListener = null;
    }
    this._removeGameOverlays();
    this._preGameBodyNodes = null;
    this._resetStage();
  }

  async runItem(item, opts = {}) {
    if (!item || !MODULE_ID_SET.has(item.moduleId)) throw new Error('Bài tập không hợp lệ');
    if (this._currentGame) return { blocked: 'busy' };
    this.installAdapters();
    const moduleId = item.moduleId;
    const now = this.now();
    const logs = await Promise.resolve(this.getLogs());
    const logList = Array.isArray(logs) ? logs : [];
    const dayKey = localDayKey(now);

    if (this.isSymptomStoppedToday(now) || hasStopSymptomOnDay(logList, dayKey)) {
      return { blocked: 'symptom_stop' };
    }
    if (isDailyLimitReached(this.accessDoc, logList, now)) {
      return {
        blocked: 'daily_limit',
        maxDailyMinutes: getMaxDailyMinutes(this.accessDoc),
        todaySeconds: computeTodaySeconds(logList, now),
      };
    }

    if (PHOTOSENSITIVE_SET.has(moduleId)) {
      const safety = this.accessDoc && this.accessDoc.safety ? this.accessDoc.safety : {};
      if (safety.photosensitiveCleared === false) {
        return { blocked: 'photosensitive_uncleared' };
      }
      if (!this.hasSafetyConfirmToday(moduleId, now)) {
        const ok = this.confirmSafety
          ? await this.confirmSafety(item)
          : await this._showSafetyConfirm(item);
        if (!ok) return { cancelled: true, reason: 'safety' };
        this.markSafetyConfirmed(moduleId, now);
      }
    }

    if (!opts.skipBreak && this._lastModuleId && this._lastModuleId !== moduleId
      && this.completedSessions.length > 0) {
      const ok = await this._showBreakReminder();
      if (!ok) return { cancelled: true, reason: 'break' };
    }

    if (typeof opts.beforeStart === 'function') {
      try { await opts.beforeStart(item); } catch (e) { /* ignore */ }
    }

    let detail;
    try {
      detail = await this._runSingleGame(item);
    } catch (err) {
      if (err && err.code === 'CALIBRATION_REQUIRED') {
        return { blocked: 'calibration_required', error: err };
      }
      throw err;
    }

    const outcome = extractOutcome(detail, item);
    const symptom = this.checkIn
      ? await this.checkIn({ item, detail, outcome })
      : await this._showSymptomCheckIn();
    const symptomClean = {
      level: symptom && ['none', 'mild', 'stop'].includes(symptom.level) ? symptom.level : 'none',
      flags: Array.isArray(symptom && symptom.flags) ? symptom.flags : [],
    };
    const endNow = this.now();
    const log = buildHomeLogRecord({
      accessDoc: this.accessDoc,
      planId: this.planId,
      item,
      detail,
      outcome,
      symptom: symptomClean,
      now: endNow,
      storage: this.storage,
    });

    if (this.syncQueue && typeof this.syncQueue.enqueue === 'function') {
      await this.syncQueue.enqueue({
        planId: this.planId,
        accessId: this.accessId,
        log,
      });
      if (typeof this.syncQueue.flush === 'function') {
        this._lastFlushPromise = Promise.resolve().then(() => this.syncQueue.flush()).catch(() => {});
      }
    }

    this.recordAccumulated(item, outcome.durationSeconds);
    this._lastModuleId = moduleId;
    this.completedSessions.push(log);
    if (symptomClean.level === 'stop') this.setSymptomStoppedToday(endNow);

    if (typeof this.onLogsChanged === 'function') {
      try { this.onLogsChanged(log, { symptom: symptomClean, outcome }); } catch (e) { /* ignore */ }
    }
    const result = {
      log,
      symptom: symptomClean,
      interrupted: outcome.interrupted,
      passed: outcome.passed,
      level: outcome.level,
      durationSeconds: outcome.durationSeconds,
      metrics: outcome.rawMetrics,
      progress: this.getItemProgress(item),
    };
    this.emitState({ type: 'session-logged', ...result });
    return result;
  }
}

export default HomeGameRunner;
