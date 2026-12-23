/**
 * home_emr_bridge.js — Đồng bộ log Tập tại nhà (HomePlans) vào EMR phòng khám.
 * G3 Đợt 3.
 *
 * - Chỉ đọc HomePlans/{planId}/access/{accessId}/logs (kể cả access cũ đã xoay khóa).
 * - Map log → therapyRecord với id = logId (tất định) → gọi
 *   window.examSessionManager.addTherapyRecord() idempotent, không trùng.
 * - KHÔNG sửa schema Patients/Sessions hay offline_sync_queue.js.
 */

import { getHomePlanStore } from './home_plan_store.js';
import { getHomeFirestoreClient } from './home_firestore_client.js';
import { toMillis } from './home_therapy_protocol.js';

export const HOME_PLAN_ID_FIELD = 'homePlanId';
const DEFAULT_LIST_LIMIT = 60;
const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;

function getTenantInfo() {
  try {
    if (typeof window === 'undefined') return { hasTenant: false, isClinic: true, clinicId: null };
    const ta = window.TenantAuth;
    const hasTenant = !!(ta && (
      typeof ta.getActiveClinicId === 'function' ||
      typeof ta.isClinicMode === 'function'
    ));
    if (!hasTenant) return { hasTenant: false, isClinic: true, clinicId: null };
    const isClinic = (typeof ta.isClinicMode === 'function')
      ? !!ta.isClinicMode()
      : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
    const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
    const valid = isClinic && typeof cid === 'string' && CLINIC_ID_RE.test(cid);
    return { hasTenant: true, isClinic: valid, clinicId: valid ? cid : null };
  } catch (e) {
    return { hasTenant: true, isClinic: false, clinicId: null };
  }
}

function getActiveClinicId() {
  const info = getTenantInfo();
  return info.isClinic && info.clinicId ? info.clinicId : null;
}

function isCloudEmrAllowedForClinic(clinicId) {
  const info = getTenantInfo();
  if (!info.hasTenant) return true; // legacy standalone
  if (!info.isClinic || !clinicId) return false;
  try {
    const exam = (typeof window !== 'undefined') ? window.__currentExam : null;
    if (exam && exam.consents && typeof exam.consents === 'object' &&
      (!exam.clinicId || exam.clinicId === clinicId)) {
      return exam.consents.cloudEmr === true;
    }
    const cm = (typeof window !== 'undefined') ? window.ConsentManager : null;
    if (cm && typeof cm.getClinicDefaults === 'function') {
      const d = cm.getClinicDefaults(clinicId);
      return !!(d && d.cloudEmr === true);
    }
  } catch (e) { /* ignore */ }
  return false;
}

function readScopedEmrItem(key, explicitStorage) {
  if (explicitStorage !== undefined) {
    try {
      return explicitStorage ? explicitStorage.getItem(key) : null;
    } catch (e) { return null; }
  }
  try {
    if (typeof window !== 'undefined') {
      const info = getTenantInfo();
      if (info.hasTenant) {
        const ts = window.TenantStorage;
        if (info.isClinic) {
          return (ts && typeof ts.getItem === 'function') ? ts.getItem(key) : null;
        }
        return (ts && typeof ts.getGuestTrial === 'function') ? ts.getGuestTrial(key) : null;
      }
    }
  } catch (e) { /* fallback */ }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage.getItem(key);
  } catch (e) { /* Safari private / Node */ }
  return null;
}

function getStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (e) { /* Safari private / Node */ }
  return null;
}

function isOnline(opts = {}) {
  if (typeof opts.isOnline === 'function') {
    try { return !!opts.isOnline(); } catch (e) { return false; }
  }
  if (typeof window !== 'undefined' && window.NetworkMonitor
    && typeof window.NetworkMonitor.isOnline === 'function') {
    try { return window.NetworkMonitor.isOnline() !== false; } catch (e) { /* ignore */ }
  }
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function timeoutPromise(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout:${label || ms}`)), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function logTimestamp(log) {
  if (!log || typeof log !== 'object') return 0;
  if (typeof log.clientTimestampMs === 'number' && Number.isFinite(log.clientTimestampMs)) {
    return log.clientTimestampMs;
  }
  return toMillis(log.timestamp) || toMillis(log.createdAt) || 0;
}

function logIdOf(log) {
  if (!log || typeof log !== 'object') return '';
  return String(log.logId || log.id || '').trim();
}

/**
 * Map 1 log HomePlans → therapyRecord chuẩn EMR (thuần, không phụ thuộc DOM).
 * Giữ nguyên mọi chỉ số gốc của M1–M13 trong metrics.customData và bổ sung
 * source/homePlanId/symptomLevel. id = logId để idempotent 100%.
 */
export function mapHomeLogToTherapyRecord(log, opts = {}) {
  if (!log || typeof log !== 'object') return null;
  const logId = logIdOf(log);
  if (!logId) return null;
  const planId = String(opts.planId || log.planId || '');
  const moduleId = String(log.moduleId || opts.moduleId || '');
  const rawMetrics = (log.metrics && typeof log.metrics === 'object' && !Array.isArray(log.metrics))
    ? log.metrics
    : {};
  const customData = { ...rawMetrics };
  if (customData.level === undefined && log.level != null) customData.level = log.level;
  if (customData.passed === undefined && log.passed != null) customData.passed = log.passed;
  if (customData.hits === undefined && log.hits != null) customData.hits = log.hits;
  if (customData.misses === undefined && log.misses != null) customData.misses = log.misses;
  const symptomLevel = (log.symptom && typeof log.symptom === 'object' && log.symptom.level)
    ? log.symptom.level : 'none';
  customData.source = 'home';
  customData.homePlanId = planId;
  customData.symptomLevel = symptomLevel;

  const metrics = {
    customData,
    source: 'home',
    homePlanId: planId,
    symptomLevel,
  };
  if (moduleId) metrics.moduleId = moduleId;
  if (log.level != null) metrics.level = log.level;
  if (log.passed != null) metrics.passed = !!log.passed;
  metrics.interrupted = log.interrupted === true;

  const record = {
    id: logId,
    timestamp: logTimestamp(log) || Date.now(),
    gameName: String(log.gameName || moduleId || 'Bài tập tại nhà'),
    durationSeconds: Math.max(0, Math.round(Number(log.durationSeconds) || 0)),
    source: 'home',
    interrupted: log.interrupted === true,
    metrics,
  };
  if (moduleId) record.gameId = moduleId;
  return record;
}

/** Đọc danh sách id therapy_record đã có trong EMR local của bệnh nhân. */
export function readExistingTherapyRecordIds(patientId, opts = {}) {
  const ids = new Set();
  if (!patientId) return ids;
  try {
    const raw = readScopedEmrItem('emr_patient_sessions', opts.storage);
    const sessions = JSON.parse(raw || '[]');
    if (Array.isArray(sessions)) {
      sessions.forEach((entry) => {
        if (!entry || entry.patientId !== patientId) return;
        if (Array.isArray(entry.therapy_records)) {
          entry.therapy_records.forEach((rec) => {
            if (rec && rec.id) ids.add(String(rec.id));
          });
        }
      });
    }
  } catch (e) { /* dữ liệu hỏng — coi như chưa có */ }
  try {
    if (typeof window !== 'undefined' && window.__currentExam
      && window.__currentExam.patientId === patientId
      && Array.isArray(window.__currentExam.therapy_records)) {
      window.__currentExam.therapy_records.forEach((rec) => {
        if (rec && rec.id) ids.add(String(rec.id));
      });
    }
  } catch (e) { /* ignore */ }
  return ids;
}

function collectAccessIds(planRecord, fallbackAccessId) {
  const list = [];
  if (planRecord) {
    if (Array.isArray(planRecord.accessIds)) list.push(...planRecord.accessIds);
    if (planRecord.activeAccessId) list.push(planRecord.activeAccessId);
  }
  if (fallbackAccessId) list.push(fallbackAccessId);
  return Array.from(new Set(list.filter((id) => typeof id === 'string' && id.length === 32)));
}

/**
 * Đồng bộ log của 1 plan vào EMR bệnh nhân (idempotent theo logId).
 * @param {Object} opts
 * @param {string} [opts.planId]
 * @param {string} opts.patientId
 * @param {Object} [opts.store] HomePlanStore
 * @param {Object} [opts.client] HomeFirestoreClient
 * @param {Function} [opts.addRecord] mặc định window.examSessionManager.addTherapyRecord
 * @param {string[]} [opts.accessIds] ghi đè danh sách accessId
 * @param {Storage} [opts.storage]
 * @param {number} [opts.limit=60]
 * @param {number} [opts.now]
 */
export async function syncHomePlanLogsToEmr(opts = {}) {
  const store = opts.store || getHomePlanStore();
  const client = opts.client || getHomeFirestoreClient();
  const patientId = String(opts.patientId || '');
  const tenantInfo = getTenantInfo();
  if (tenantInfo.hasTenant) {
    if (!tenantInfo.isClinic || !tenantInfo.clinicId ||
        !isCloudEmrAllowedForClinic(tenantInfo.clinicId)) {
      return {
        ok: false, error: 'cloud_emr_disabled', patientId,
        added: 0, skipped: 0, failed: 0, totalLogs: 0,
      };
    }
  }
  let planRecord = null;
  if (opts.planId) planRecord = store.getPlan(opts.planId);
  if (!planRecord && patientId) planRecord = store.getPlanByPatientId(patientId);
  const planId = String(opts.planId || (planRecord && planRecord.planId) || '');
  if (!planId) {
    return { ok: false, error: 'no_plan', added: 0, skipped: 0, failed: 0, totalLogs: 0 };
  }
  if (!patientId) {
    return { ok: false, error: 'no_patient', planId, added: 0, skipped: 0, failed: 0, totalLogs: 0 };
  }

  const addRecord = opts.addRecord || (typeof window !== 'undefined'
    && window.examSessionManager
    && typeof window.examSessionManager.addTherapyRecord === 'function'
    ? (rec) => window.examSessionManager.addTherapyRecord(rec)
    : null);
  if (typeof addRecord !== 'function') {
    return { ok: false, error: 'no_exam_session_manager', planId, added: 0, skipped: 0, failed: 0, totalLogs: 0 };
  }

  // Không ghi nhầm log sang bệnh nhân khác đang mở phiên.
  const currentPid = (() => {
    try {
      if (typeof window !== 'undefined' && window.__currentExam && window.__currentExam.patientId) {
        return String(window.__currentExam.patientId);
      }
      return String(readScopedEmrItem('currentPatientId', opts.storage) || '');
    } catch (e) { return ''; }
  })();
  if (currentPid && currentPid !== patientId) {
    return {
      ok: false, error: 'not_current_patient', planId, patientId,
      added: 0, skipped: 0, failed: 0, totalLogs: 0,
    };
  }

  let accessIds = Array.isArray(opts.accessIds) ? opts.accessIds.slice() : collectAccessIds(planRecord);
  if (!accessIds.length) {
    try {
      const root = await client.getPlan({ planId });
      if (root && root.activeAccessId) accessIds = [root.activeAccessId];
    } catch (e) { /* để dưới trả lỗi */ }
  }
  if (!accessIds.length) {
    return { ok: false, error: 'no_access_id', planId, patientId, added: 0, skipped: 0, failed: 0, totalLogs: 0 };
  }

  const limit = Math.min(200, Math.max(1, Math.floor(Number(opts.limit) || DEFAULT_LIST_LIMIT)));
  const logsById = new Map();
  const errors = [];
  for (const accessId of accessIds) {
    try {
      const rows = await client.listLogs({ planId, accessId, limit });
      (Array.isArray(rows) ? rows : []).forEach((row) => {
        const id = logIdOf(row);
        if (id && !logsById.has(id)) logsById.set(id, row);
      });
    } catch (err) {
      errors.push({ accessId, message: err && err.message ? err.message : String(err) });
    }
  }

  const logs = Array.from(logsById.values())
    .sort((a, b) => (logTimestamp(a) - logTimestamp(b)) || logIdOf(a).localeCompare(logIdOf(b)));

  const existingIds = readExistingTherapyRecordIds(patientId, opts);
  let added = 0;
  let skipped = 0;
  let failed = 0;
  for (const log of logs) {
    const id = logIdOf(log);
    if (!id) continue;
    if (existingIds.has(id)) {
      skipped += 1;
      continue;
    }
    const mapped = mapHomeLogToTherapyRecord(log, { planId });
    if (!mapped) {
      failed += 1;
      continue;
    }
    // Đánh dấu trước khi gọi để tránh trùng nếu addRecord ném lỗi giữa chừng.
    try {
      const ok = await addRecord(mapped);
      if (ok === false) {
        failed += 1;
      } else {
        existingIds.add(id);
        added += 1;
      }
    } catch (e) {
      failed += 1;
    }
  }

  return {
    ok: errors.length === 0 || added > 0 || skipped > 0,
    planId,
    patientId,
    accessIds,
    totalLogs: logs.length,
    added,
    skipped,
    failed,
    errors,
  };
}

/**
 * Tìm đơn Tập tại nhà gắn với bệnh nhân: ưu tiên HomePlanStore local, fallback
 * đọc trường homePlanId (không nhạy cảm) trên Patients/{patientId}.
 */
export async function resolvePlanForPatient(patientId, opts = {}) {
  if (!patientId) return null;
  const store = opts.store || getHomePlanStore();
  const rec = store.getPlanByPatientId(patientId);
  if (rec) return rec;
  const tenantInfo = getTenantInfo();
  let activeClinicId = null;
  if (tenantInfo.hasTenant) {
    if (!tenantInfo.isClinic || !tenantInfo.clinicId ||
        !isCloudEmrAllowedForClinic(tenantInfo.clinicId)) {
      return null;
    }
    activeClinicId = tenantInfo.clinicId;
  }
  const db = opts.db || (typeof window !== 'undefined' ? window.db : null);
  if (!db) return null;
  try {
    const snap = await timeoutPromise(
      db.collection('Patients').doc(patientId).get(),
      Number(opts.timeoutMs) || 4000,
      'resolveHomePlan'
    );
    if (!snap || !snap.exists) return null;
    const data = typeof snap.data === 'function' ? snap.data() : snap;
    // Không đọc hồ sơ thiếu clinicId hoặc thuộc phòng khám khác.
    if (activeClinicId && (!data || data.clinicId !== activeClinicId)) return null;
    const planId = data && data[HOME_PLAN_ID_FIELD];
    if (!planId) return null;
    const byPlan = store.getPlan(String(planId));
    if (byPlan) return byPlan;
    return { planId: String(planId), patientId, activeAccessId: '', accessIds: [] };
  } catch (e) {
    return null;
  }
}

/**
 * Hook nền khi mở phiên khám bệnh nhân có liên kết homePlanId và đang online.
 * Không bao giờ ném lỗi để không chặn mở phiên khám.
 */
export async function syncIfLinked(patientId, opts = {}) {
  try {
    if (!patientId) return { ok: false, skipped: true, reason: 'no_patient' };
    if (!isOnline(opts)) return { ok: false, skipped: true, reason: 'offline' };
    const store = opts.store || getHomePlanStore();
    const planRecord = await resolvePlanForPatient(patientId, { ...opts, store });
    if (!planRecord || !planRecord.planId) {
      return { ok: false, skipped: true, reason: 'no_plan' };
    }
    return await syncHomePlanLogsToEmr({
      ...opts,
      store,
      planId: planRecord.planId,
      patientId,
    });
  } catch (err) {
    return {
      ok: false,
      skipped: true,
      reason: 'error',
      error: err && err.message ? err.message : String(err),
    };
  }
}

export default {
  mapHomeLogToTherapyRecord,
  readExistingTherapyRecordIds,
  syncHomePlanLogsToEmr,
  resolvePlanForPatient,
  syncIfLinked,
};
