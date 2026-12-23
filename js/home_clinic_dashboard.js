/**
 * home_clinic_dashboard.js — Tab "Theo dõi tập tại nhà" + badge cảnh báo
 * trên nút #home-therapy-btn (G3 Đợt 3).
 *
 * - Đọc danh mục đơn cục bộ (HomePlanStore) + logs HomePlans (cache 60s).
 * - Tính tuân thủ/cảnh báo bằng home_adherence.js (hàm thuần).
 * - Sắp xếp CRITICAL_SAFETY → DROPOUT_ALERT → MISSED_WARN → REVIEW_DUE → ON_TRACK.
 * - Nút: Đồng bộ EMR (home_emr_bridge), Sao chép tin nhắc phụ huynh,
 *   Mở biểu đồ, Đánh dấu đã liên hệ (lưu cục bộ máy phòng khám).
 */

import {
  computeAdherenceStats,
  classifyAlert,
  buildReminderMessage,
  ALERT_LEVELS,
  ALERT_LABELS,
  ALERT_PRIORITY,
} from './home_adherence.js';
import { getHomePlanStore } from './home_plan_store.js';
import { getHomeFirestoreClient } from './home_firestore_client.js';
import { getModuleMeta } from './home_prescription_catalog.js';
import { toMillis } from './home_therapy_protocol.js';
import { syncHomePlanLogsToEmr } from './home_emr_bridge.js';

export const CONTACTS_STORAGE_KEY = 'vt.home.clinic.contacts.v1';
export const LOG_CACHE_TTL_MS = 60 * 1000;

const logCache = new Map(); // planId -> { ts, logs, accessDoc, error }
const contactsMem = new Map();
let summariesCache = null;
let summariesCacheTs = 0;
const viewState = { filter: 'all' };
let renderToken = 0;
let hostOptions = {};

function getStorage(storage) {
  if (storage !== undefined) return storage;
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
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const d = new Date(n);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatDateTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const d = new Date(n);
  return `${formatDate(n)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function toast(message, type = 'info') {
  if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
    try { window.showGlobalToast(message, type); return; } catch (e) { /* ignore */ }
  }
  // eslint-disable-next-line no-console
  console.info(`[Home] ${message}`);
}

function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

function loadContacts(storage) {
  const st = getStorage(storage);
  const out = {};
  try {
    const raw = st ? st.getItem(CONTACTS_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.keys(parsed).forEach((k) => {
          const v = Number(parsed[k]);
          if (Number.isFinite(v) && v > 0) out[k] = v;
        });
      }
    }
  } catch (e) { /* hỏng → rỗng */ }
  contactsMem.forEach((v, k) => { if (!out[k] || v > out[k]) out[k] = v; });
  return out;
}

function saveContact(planId, ts, storage) {
  contactsMem.set(planId, ts);
  const st = getStorage(storage);
  const current = loadContacts(storage);
  current[planId] = ts;
  try { if (st) st.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(current)); } catch (e) { /* ignore */ }
  return current;
}

function resolveNow(opts) {
  if (opts && typeof opts.now === 'function') return opts.now();
  const n = Number(opts && opts.now);
  return Number.isFinite(n) && n > 0 ? n : Date.now();
}

function isActivePlan(rec, now) {
  if (!rec || rec.revoked) return false;
  const exp = toMillis(rec.expiresAt);
  if (exp > 0 && exp <= now) return false;
  return true;
}

function collectAccessIds(rec) {
  const ids = [];
  if (rec) {
    if (Array.isArray(rec.accessIds)) ids.push(...rec.accessIds);
    if (rec.activeAccessId) ids.push(rec.activeAccessId);
  }
  return Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length === 32)));
}

function normalizeLogs(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byId = new Map();
  list.forEach((row) => {
    if (!row || typeof row !== 'object') return;
    const id = row.logId || row.id;
    if (!id) return;
    const ts = (typeof row.clientTimestampMs === 'number' && Number.isFinite(row.clientTimestampMs))
      ? row.clientTimestampMs : toMillis(row.timestamp);
    if (!(ts > 0)) return;
    if (!byId.has(id)) byId.set(id, { ...row, logId: id, clientTimestampMs: ts });
  });
  return Array.from(byId.values()).sort((a, b) => b.clientTimestampMs - a.clientTimestampMs);
}

async function fetchPlanLogs(rec, opts = {}) {
  const planId = rec.planId;
  const now = resolveNow(opts);
  const cached = logCache.get(planId);
  if (!opts.force && cached && (now - cached.ts) < LOG_CACHE_TTL_MS) return cached;

  const client = opts.client || getHomeFirestoreClient();
  const accessIds = collectAccessIds(rec);
  const rows = [];
  const errors = [];
  let accessDoc = rec.accessDoc || null;

  for (const accessId of accessIds) {
    try {
      const list = await client.listLogs({ planId, accessId, limit: 60 });
      if (Array.isArray(list)) rows.push(...list);
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err));
    }
  }
  if (!accessDoc && rec.activeAccessId) {
    try {
      const remote = await client.getAccess({ planId, accessId: rec.activeAccessId });
      if (remote) accessDoc = remote;
    } catch (e) { /* dùng metadata cục bộ */ }
  }

  const logs = normalizeLogs(rows);
  const entry = {
    ts: now,
    logs: logs.length ? logs : (cached && !opts.force ? cached.logs : []),
    accessDoc: accessDoc || (cached ? cached.accessDoc : null),
    error: errors.length ? errors[0] : '',
  };
  logCache.set(planId, entry);
  return entry;
}

/**
 * Tổng hợp trạng thái tuân thủ cho toàn bộ đơn đang có trên máy phòng khám.
 */
export async function getHomePlanSummaries(opts = {}) {
  const now = resolveNow(opts);
  if (!opts.force && summariesCache && (now - summariesCacheTs) < LOG_CACHE_TTL_MS) {
    return summariesCache;
  }
  const store = opts.store || getHomePlanStore();
  const plans = store.listPlans();
  const contacts = loadContacts(opts.storage);
  const summaries = await Promise.all(plans.map(async (rec) => {
    const active = isActivePlan(rec, now);
    let logs = [];
    let accessDoc = rec.accessDoc || null;
    let fetchError = '';
    if (active) {
      const fetched = await fetchPlanLogs(rec, opts);
      logs = fetched.logs;
      accessDoc = fetched.accessDoc || accessDoc;
      fetchError = fetched.error || '';
    }
    const doc = {
      ...(accessDoc || {}),
      displayAlias: rec.displayAlias || (accessDoc && accessDoc.displayAlias) || '—',
      schedule: (accessDoc && accessDoc.schedule) || {
        sessionsPerWeek: 5,
        targetSessionMinutes: 15,
        maxDailyMinutes: 30,
        warnGapDays: 3,
        alertGapDays: 7,
      },
      createdAt: (accessDoc && accessDoc.createdAt) || rec.createdAt,
      reviewDate: (accessDoc && accessDoc.reviewDate) || rec.reviewDate || '',
    };
    if (!isActivePlan(rec, now)) {
      const expired = !rec.revoked && toMillis(rec.expiresAt) > 0 && toMillis(rec.expiresAt) <= now;
      return {
        rec, doc, logs, stats: null, fetchError: '',
        active: false,
        alert: {
          level: 'INACTIVE',
          label: rec.revoked ? 'Đã thu hồi' : (expired ? 'Hết hạn' : 'Ngưng'),
          priority: 5,
          reasons: [rec.revoked ? 'Link đã bị thu hồi' : 'Link đã hết hạn'],
        },
        contactedAt: contacts[rec.planId] || 0,
        lastSessionMs: 0,
      };
    }
    const stats = computeAdherenceStats(doc, logs, now);
    const alert = classifyAlert(stats, doc, now);
    const lastSessionMs = logs.reduce((mx, l) => Math.max(mx, l.clientTimestampMs || 0), 0);
    return {
      rec, doc, logs, stats, alert, active: true, fetchError,
      contactedAt: contacts[rec.planId] || 0,
      lastSessionMs,
    };
  }));

  summaries.sort((a, b) => {
    const pa = a.alert ? a.alert.priority : 5;
    const pb = b.alert ? b.alert.priority : 5;
    if (pa !== pb) return pa - pb;
    const ga = a.stats ? a.stats.gapDays : -1;
    const gb = b.stats ? b.stats.gapDays : -1;
    return gb - ga;
  });
  summariesCache = summaries;
  summariesCacheTs = now;
  return summaries;
}

/** Reset cache (dùng cho test). */
export function resetHomeClinicDashboardCache() {
  logCache.clear();
  contactsMem.clear();
  summariesCache = null;
  summariesCacheTs = 0;
}

/**
 * Cập nhật badge số cảnh báo Đỏ/Vàng trên nút #home-therapy-btn.
 * Đếm CRITICAL_SAFETY + DROPOUT_ALERT + MISSED_WARN của các đơn đang hoạt động.
 */
export async function refreshHomeTherapyBadge(opts = {}) {
  try {
    const summaries = await getHomePlanSummaries(opts);
    const alertCount = summaries.filter((s) => s.active && s.alert
      && [ALERT_LEVELS.CRITICAL_SAFETY, ALERT_LEVELS.DROPOUT_ALERT, ALERT_LEVELS.MISSED_WARN]
        .includes(s.alert.level)).length;
    if (typeof document !== 'undefined') {
      const badge = document.getElementById('home-therapy-badge');
      if (badge) {
        badge.textContent = alertCount > 0 ? String(alertCount) : '';
        badge.hidden = alertCount === 0;
        badge.setAttribute('data-count', String(alertCount));
        badge.setAttribute('aria-label', alertCount > 0
          ? `${alertCount} cảnh báo tập tại nhà cần chú ý` : '');
        badge.title = alertCount > 0
          ? `${alertCount} bệnh nhân có cảnh báo (khẩn an toàn / bỏ tập / nguy cơ bỏ tập)`
          : '';
      }
    }
    return alertCount;
  } catch (e) {
    return 0;
  }
}

function alertChipClass(level) {
  if (level === ALERT_LEVELS.CRITICAL_SAFETY || level === ALERT_LEVELS.DROPOUT_ALERT) return 'home-chip--danger';
  if (level === ALERT_LEVELS.MISSED_WARN || level === ALERT_LEVELS.REVIEW_DUE) return 'home-chip--warning';
  if (level === ALERT_LEVELS.ON_TRACK) return 'home-chip--success';
  return '';
}

function filterMatches(summary, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'DROPOUT_ALERT') return summary.alert.level === ALERT_LEVELS.DROPOUT_ALERT;
  if (filter === 'MISSED_WARN') return summary.alert.level === ALERT_LEVELS.MISSED_WARN;
  return summary.alert.level === filter;
}

function itemNamesText(rec, doc) {
  const items = Array.isArray(doc && doc.items) ? doc.items : [];
  if (!items.length) return '—';
  return items.map((it) => {
    const meta = getModuleMeta(it.moduleId);
    return meta ? `${it.moduleId} ${meta.shortName || meta.name}` : String(it.moduleId || '—');
  }).join(', ');
}

function renderToolbar() {
  const levels = [
    { key: 'all', label: 'Tất cả' },
    { key: 'CRITICAL_SAFETY', label: 'Khẩn an toàn' },
    { key: 'DROPOUT_ALERT', label: 'Bỏ tập ≥7 ngày' },
    { key: 'MISSED_WARN', label: 'Trễ ≥3 ngày' },
    { key: 'REVIEW_DUE', label: 'Đến hẹn tái khám' },
    { key: 'ON_TRACK', label: 'Đạt tiến độ' },
  ];
  return `<div class="home-monitor-toolbar" role="group" aria-label="Lọc theo mức cảnh báo">
    ${levels.map((l) => `<button type="button" class="home-chip home-filter-btn ${viewState.filter === l.key ? 'is-active' : ''}"
      data-home-monitor-filter="${l.key}" aria-pressed="${viewState.filter === l.key ? 'true' : 'false'}">${escapeHtml(l.label)}</button>`).join('')}
  </div>`;
}

function renderSummaryRows(summaries) {
  const filtered = summaries.filter((s) => filterMatches(s, viewState.filter));
  if (!filtered.length) {
    return `<div class="home-empty">Không có bệnh nhân nào ở mức cảnh báo này.</div>`;
  }
  const rows = filtered.map((s) => {
    const rec = s.rec;
    const stats = s.stats;
    const alert = s.alert;
    const pct = stats ? `${stats.adherence7dPct}%` : '—';
    const gap = stats ? `${stats.gapDays} ngày` : '—';
    const lastSession = s.lastSessionMs ? formatDateTime(s.lastSessionMs) : (s.active ? 'Chưa có phiên' : '—');
    const episode = stats ? `${stats.activeDays7}/${stats.schedule.sessionsPerWeek} ngày/tuần` : '—';
    const reasons = alert.reasons && alert.reasons.length
      ? `<div class="home-link-meta">${escapeHtml(alert.reasons.join(' · '))}</div>` : '';
    const offlineNote = s.fetchError
      ? `<div class="home-link-meta">⚠️ Chưa tải được log mới: ${escapeHtml(s.fetchError)}</div>` : '';
    const symptomNote = stats && stats.hasRecentStop
      ? `<div class="home-link-meta">⚠️ Có triệu chứng cần dừng trong 14 ngày</div>` : '';
    const contactText = s.contactedAt
      ? `<span class="home-chip home-chip--success">Đã liên hệ ${escapeHtml(formatDateTime(s.contactedAt))}</span>`
      : '';
    const disabledSync = !rec.patientId || !s.active ? 'disabled' : '';
    return `<tr data-test="home-monitor-row" data-plan-id="${escapeHtml(rec.planId)}" data-alert-level="${escapeHtml(alert.level)}">
      <td>
        <strong>${escapeHtml(rec.displayAlias || s.doc.displayAlias || '—')}</strong><br>
        <span class="home-link-meta">${escapeHtml(rec.planId)} · Khóa v${escapeHtml(rec.keyVersion || 1)} · Hạn ${escapeHtml(formatDate(rec.expiresAt))}</span>
      </td>
      <td>${escapeHtml(itemNamesText(rec, s.doc))}</td>
      <td><strong>${escapeHtml(pct)}</strong><br><span class="home-link-meta">${escapeHtml(episode)}</span></td>
      <td>${escapeHtml(gap)}<br><span class="home-link-meta">Gần nhất: ${escapeHtml(lastSession)}</span></td>
      <td>
        <span class="home-chip ${alertChipClass(alert.level)}">${escapeHtml(alert.label || ALERT_LABELS[alert.level] || alert.level)}</span>
        ${reasons}${symptomNote}${offlineNote}
      </td>
      <td>${contactText}</td>
      <td>
        <div class="home-monitor-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-home-monitor-action="sync-emr"
            data-plan-id="${escapeHtml(rec.planId)}" data-test="home-monitor-sync-emr" ${disabledSync}
            title="${rec.patientId ? 'Đồng bộ log vào hồ sơ bệnh nhân' : 'Đơn chưa liên kết hồ sơ bệnh nhân'}">Đồng bộ vào EMR</button>
          <button type="button" class="vt-btn vt-btn--secondary" data-home-monitor-action="copy-reminder"
            data-plan-id="${escapeHtml(rec.planId)}" data-test="home-monitor-copy-reminder">Sao chép tin nhắc phụ huynh</button>
          <button type="button" class="vt-btn vt-btn--secondary" data-home-monitor-action="open-chart"
            data-plan-id="${escapeHtml(rec.planId)}" data-test="home-monitor-open-chart" ${rec.patientId ? '' : 'disabled'}>Mở biểu đồ</button>
          <button type="button" class="vt-btn vt-btn--secondary" data-home-monitor-action="mark-contacted"
            data-plan-id="${escapeHtml(rec.planId)}" data-test="home-monitor-mark-contacted">${s.contactedAt ? 'Cập nhật đã liên hệ' : 'Đánh dấu đã liên hệ'}</button>
          <button type="button" class="vt-btn vt-btn--secondary" data-home-edit-plan="${escapeHtml(rec.planId)}">Sửa đơn</button>
        </div>
      </td>
    </tr>`;
  }).join('');
  return `<div class="home-table-wrap">
    <table class="home-table">
      <thead><tr>
        <th>Bệnh nhi (mã hiển thị)</th><th>Bài kê</th><th>Tuân thủ 7 ngày</th>
        <th>Giãn cách / Phiên gần nhất</th><th>Cảnh báo</th><th>Liên hệ</th><th>Thao tác</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function renderIntoHost(host, summaries, loading = false) {
  if (!host) return;
  const activeCount = summaries.filter((s) => s.active).length;
  const alerts = summaries.filter((s) => s.active && s.alert
    && [ALERT_LEVELS.CRITICAL_SAFETY, ALERT_LEVELS.DROPOUT_ALERT, ALERT_LEVELS.MISSED_WARN]
      .includes(s.alert.level)).length;
  host.innerHTML = `
    <div class="home-alert home-alert--info">
      ${loading ? 'Đang tải dữ liệu tuân thủ từ HomePlans…' : `Đang theo dõi <strong>${activeCount}</strong> đơn hoạt động · <strong>${alerts}</strong> cảnh báo Đỏ/Vàng. Dữ liệu log được cache 60 giây.`}
    </div>
    ${!loading && summaries.length ? renderToolbar() : ''}
    ${loading ? '<div class="home-empty">Đang tải…</div>' : (summaries.length ? renderSummaryRows(summaries) : '<div class="home-empty">Chưa có đơn tập tại nhà nào trên máy này. Hãy kê đơn ở tab bên cạnh.</div>')}
  `;
}

async function handleHostClick(e, host, summaries) {
  const filterBtn = e.target.closest('[data-home-monitor-filter]');
  if (filterBtn) {
    viewState.filter = filterBtn.getAttribute('data-home-monitor-filter') || 'all';
    renderIntoHost(host, summaries);
    return;
  }
  const actionBtn = e.target.closest('[data-home-monitor-action]');
  if (!actionBtn) return;
  const action = actionBtn.getAttribute('data-home-monitor-action');
  const planId = actionBtn.getAttribute('data-plan-id');
  const summary = summaries.find((s) => s.rec.planId === planId);
  if (!summary) return;

  if (action === 'copy-reminder') {
    const msg = buildReminderMessage(summary.doc, summary.stats, summary.alert.level, resolveNow(hostOptions));
    const ok = await copyText(msg);
    toast(ok ? 'Đã sao chép tin nhắn nhắc phụ huynh' : 'Không thể sao chép tự động — hãy thử lại.', ok ? 'success' : 'warning');
    return;
  }
  if (action === 'mark-contacted') {
    const ts = resolveNow(hostOptions);
    saveContact(planId, ts, hostOptions.storage);
    summary.contactedAt = ts;
    if (summariesCache) {
      const cached = summariesCache.find((s) => s.rec.planId === planId);
      if (cached) cached.contactedAt = ts;
    }
    renderIntoHost(host, summaries);
    toast('Đã đánh dấu liên hệ phụ huynh', 'success');
    return;
  }
  if (action === 'open-chart') {
    const rec = summary.rec;
    if (!rec.patientId) {
      toast('Đơn chưa liên kết hồ sơ bệnh nhân trên máy này.', 'warning');
      return;
    }
    if (typeof hostOptions.onOpenChart === 'function') {
      hostOptions.onOpenChart(rec, summary);
      return;
    }
    try { localStorage.setItem('currentPatientId', rec.patientId); } catch (err) { /* ignore */ }
    if (typeof window !== 'undefined' && typeof window.openDashboard === 'function') {
      window.openDashboard();
    } else {
      toast('Chưa có Dashboard để mở biểu đồ.', 'warning');
    }
    return;
  }
  if (action === 'sync-emr') {
    const rec = summary.rec;
    if (!rec.patientId) {
      toast('Đơn chưa liên kết hồ sơ bệnh nhân để đồng bộ EMR.', 'warning');
      return;
    }
    actionBtn.disabled = true;
    const prevText = actionBtn.textContent;
    actionBtn.textContent = 'Đang đồng bộ…';
    try {
      const res = await syncHomePlanLogsToEmr({
        planId: rec.planId,
        patientId: rec.patientId,
        store: hostOptions.store || getHomePlanStore(),
        storage: hostOptions.storage,
        now: hostOptions.now,
      });
      if (res.ok) {
        toast(`Đã đồng bộ ${res.added} phiên mới vào EMR (bỏ qua ${res.skipped} phiên đã có).`, 'success');
      } else if (res.error === 'not_current_patient') {
        toast('Hãy mở đúng hồ sơ bệnh nhân này trên phòng khám trước khi đồng bộ EMR.', 'warning');
      } else {
        toast(`Chưa đồng bộ được vào EMR${res.error ? ` (${res.error})` : ''}.`, 'warning');
      }
    } catch (err) {
      toast(`Lỗi đồng bộ EMR: ${err && err.message ? err.message : err}`, 'error');
    } finally {
      actionBtn.disabled = false;
      actionBtn.textContent = prevText || 'Đồng bộ vào EMR';
    }
    return;
  }
}

/**
 * Render tab Theo dõi tập tại nhà vào host (#home-monitor-content).
 * @param {HTMLElement} host
 * @param {Object} [opts] { store, client, force, now, storage, onOpenChart }
 */
export async function renderHomeClinicMonitor(host, opts = {}) {
  if (!host) return;
  hostOptions = opts || {};
  const token = ++renderToken;
  host.onclick = (e) => {
    if (!summariesCache) return;
    handleHostClick(e, host, summariesCache).catch(() => {});
  };
  renderIntoHost(host, summariesCache || [], true);
  try {
    const summaries = await getHomePlanSummaries(opts);
    if (token !== renderToken) return;
    renderIntoHost(host, summaries, false);
    refreshHomeTherapyBadge(opts).catch(() => {});
  } catch (err) {
    if (token !== renderToken) return;
    host.innerHTML = `<div class="home-alert home-alert--danger">Không tải được dữ liệu theo dõi: ${escapeHtml(err && err.message ? err.message : err)}</div>`;
  }
}

export default {
  renderHomeClinicMonitor,
  refreshHomeTherapyBadge,
  getHomePlanSummaries,
  resetHomeClinicDashboardCache,
};
