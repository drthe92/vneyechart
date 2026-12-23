/**
 * home_firestore_client.js — Lớp đọc/ghi collection HomePlans (G3 Đợt 1).
 *
 * - Tách khỏi EMR/Outbox (không sửa js/offline_sync_queue.js).
 * - Transport injectable (factory createHomeFirestoreClient({ transport })) để
 *   test bằng mock in-memory, không chạm Firebase thật.
 * - Mọi write đi qua sanitizeHomePayload() + validate schema của
 *   home_therapy_protocol.js; bí mật (patientSecret) KHÔNG bao giờ gửi lên
 *   Firestore (chỉ accessId/clinicProof dẫn xuất).
 * - Timeout chống treo khi mất WAN + retry anonymous auth.
 */

import {
  sanitizeHomePayload,
  validatePlanDoc,
  validateAccessDoc,
  DEFAULT_PLAN_TTL_MS,
  MAX_PLAN_TTL_MS,
} from './home_therapy_protocol.js';

export const HOME_PLANS_COLLECTION = 'HomePlans';
export const DEFAULT_TIMEOUT_MS = 8000;
export const DEFAULT_AUTH_RETRIES = 2;

export class HomeFirestoreError extends Error {
  constructor(message, code = 'HOME_FIRESTORE_ERROR', cause) {
    super(message);
    this.name = 'HomeFirestoreError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

export function planPath(planId) {
  return `${HOME_PLANS_COLLECTION}/${planId}`;
}

export function accessPath(planId, accessId) {
  return `${HOME_PLANS_COLLECTION}/${planId}/access/${accessId}`;
}

export function logPath(planId, accessId, logId) {
  return `${HOME_PLANS_COLLECTION}/${planId}/access/${accessId}/logs/${logId}`;
}

function timeoutPromise(ms, label) {
  let timer = null;
  const p = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new HomeFirestoreError(`Hết thời gian chờ ${label || 'Firestore'} (${ms}ms)`, 'timeout'));
    }, ms);
  });
  // Tránh giữ event loop Node khi chạy test.
  if (p && typeof p.finally === 'function') {
    p.catch(() => {});
  }
  return {
    promise: p,
    cancel() { if (timer) clearTimeout(timer); },
  };
}

async function withTimeout(promise, ms, label) {
  if (!(ms > 0)) return promise;
  const t = timeoutPromise(ms, label);
  try {
    return await Promise.race([Promise.resolve(promise), t.promise]);
  } finally {
    t.cancel();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Transport mặc định dùng Firebase compat đã nạp sẵn ở index.html. */
export function createFirebaseTransport() {
  const getDb = () => {
    if (typeof window === 'undefined') throw new HomeFirestoreError('Không có môi trường trình duyệt', 'no_window');
    if (window.db) return window.db;
    if (window.firebase && typeof window.firebase.firestore === 'function') {
      window.db = window.firebase.firestore();
      return window.db;
    }
    throw new HomeFirestoreError('Firebase Firestore chưa sẵn sàng', 'no_firestore');
  };

  return {
    async getDoc(path) {
      const snap = await getDb().doc(path).get();
      if (!snap || !snap.exists) return null;
      return { id: snap.id, ...(snap.data() || {}) };
    },
    async setDoc(path, data) {
      await getDb().doc(path).set(data);
      return true;
    },
    async updateDoc(path, data) {
      await getDb().doc(path).update(data);
      return true;
    },
    async listLogs(planId, accessId, limit = 60) {
      const snap = await getDb()
        .collection(`${planPath(planId)}/access/${accessId}/logs`)
        .orderBy('timestamp', 'desc')
        .limit(limit)
        .get();
      if (!snap || !snap.docs) return [];
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    },
    toTimestamp(ms) {
      const fb = (typeof window !== 'undefined') ? window.firebase : null;
      if (fb && fb.firestore && fb.firestore.Timestamp
        && typeof fb.firestore.Timestamp.fromMillis === 'function') {
        return fb.firestore.Timestamp.fromMillis(ms);
      }
      return ms;
    },
    serverTimestamp() {
      const fb = (typeof window !== 'undefined') ? window.firebase : null;
      if (fb && fb.firestore && fb.firestore.FieldValue) {
        return fb.firestore.FieldValue.serverTimestamp();
      }
      return Date.now();
    },
  };
}

const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;

function getTenantAuthInfo() {
  try {
    const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
    const hasTenant = !!(ta && (
      typeof ta.getActiveClinicId === 'function' ||
      typeof ta.isClinicMode === 'function'
    ));
    if (!hasTenant) return { hasTenant: false, isClinic: false, clinicId: null };
    const isClinic = (typeof ta.isClinicMode === 'function')
      ? !!ta.isClinicMode()
      : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
    const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
    return {
      hasTenant: true,
      isClinic: isClinic && typeof cid === 'string' && CLINIC_ID_RE.test(cid),
      clinicId: (typeof cid === 'string' && CLINIC_ID_RE.test(cid)) ? cid : null,
    };
  } catch (e) {
    return { hasTenant: true, isClinic: false, clinicId: null };
  }
}

/**
 * Xác thực phòng khám cho thao tác ghi HomePlans.
 * Khách / thiếu claim clinicId → reject `clinic_auth_required`, không gọi transport.
 */
async function defaultClinicAuthProvider() {
  const ta = getTenantAuthInfo();
  if (ta.hasTenant) {
    if (!ta.isClinic || !ta.clinicId) {
      throw new HomeFirestoreError(
        'Chế độ Khách không thể kê đơn cloud — cần đăng nhập phòng khám.',
        'clinic_auth_required'
      );
    }
    if (typeof window !== 'undefined' && typeof window.__ensureClinicAuth === 'function') {
      const res = await window.__ensureClinicAuth();
      const cid = (res && typeof res === 'object' && res.clinicId) ? res.clinicId : ta.clinicId;
      if (typeof cid !== 'string' || !CLINIC_ID_RE.test(cid)) {
        throw new HomeFirestoreError('Tài khoản chưa được cấp clinicId hợp lệ.', 'clinic_auth_required');
      }
      let uid = (res && res.uid) ? res.uid : '';
      // Giữ UID phiên hiện tại (cùng user thật); stub test có thể trả UID riêng qua __ensureFirebaseAuth.
      if (typeof window.__ensureFirebaseAuth === 'function') {
        try {
          const legacyUid = await window.__ensureFirebaseAuth();
          if (typeof legacyUid === 'string' && legacyUid) uid = legacyUid;
        } catch (e) { /* fallback uid từ __ensureClinicAuth */ }
      }
      if (!uid) uid = await defaultAuthProvider();
      return { uid, clinicId: cid };
    }
    const uid = await defaultAuthProvider();
    return { uid, clinicId: ta.clinicId };
  }
  // Legacy standalone (unit test không nạp TenantAuth).
  const uid = await defaultAuthProvider();
  return { uid, clinicId: null };
}

async function defaultAuthProvider() {
  if (typeof window !== 'undefined') {
    if (typeof window.__ensureFirebaseAuth === 'function') {
      return window.__ensureFirebaseAuth();
    }
    const fb = window.firebase;
    if (fb && typeof fb.auth === 'function') {
      const auth = fb.auth();
      if (auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
      const cred = await auth.signInAnonymously();
      const uid = cred && cred.user && cred.user.uid;
      if (!uid) throw new HomeFirestoreError('Không lấy được UID ẩn danh', 'unauthenticated');
      return uid;
    }
  }
  throw new HomeFirestoreError('Firebase Auth chưa sẵn sàng', 'no_auth');
}

export class HomeFirestoreClient {
  /**
   * @param {Object} [opts]
   * @param {Object} [opts.transport] transport injectable (mặc định Firebase compat)
   * @param {Function} [opts.authProvider] async () => uid
   * @param {number} [opts.timeoutMs=8000]
   * @param {number} [opts.authRetries=2]
   * @param {number} [opts.retryDelayMs=250]
   * @param {Function} [opts.now=Date.now]
   */
  constructor(opts = {}) {
    this.transport = opts.transport || createFirebaseTransport();
    this.authProvider = opts.authProvider || defaultAuthProvider;
    this.clinicId = (typeof opts.clinicId === 'string' && CLINIC_ID_RE.test(opts.clinicId))
      ? opts.clinicId : null;
    if (typeof opts.clinicAuthProvider === 'function') {
      this.clinicAuthProvider = opts.clinicAuthProvider;
    } else if (typeof opts.authProvider === 'function') {
      this.clinicAuthProvider = async () => {
        const ta = getTenantAuthInfo();
        if (ta.hasTenant && (!ta.isClinic || !ta.clinicId)) {
          throw new HomeFirestoreError(
            'Chế độ Khách không thể kê đơn cloud — cần đăng nhập phòng khám.',
            'clinic_auth_required'
          );
        }
        const uid = await opts.authProvider();
        return { uid, clinicId: this.clinicId || (ta.hasTenant ? ta.clinicId : null) };
      };
    } else {
      this.clinicAuthProvider = defaultClinicAuthProvider;
    }
    this.timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
    this.authRetries = Number.isInteger(opts.authRetries) ? Math.max(0, opts.authRetries) : DEFAULT_AUTH_RETRIES;
    this.retryDelayMs = Number.isFinite(opts.retryDelayMs) ? Math.max(0, opts.retryDelayMs) : 250;
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this._uid = null;
  }

  /** Đảm bảo anonymous auth, có retry + timeout. */
  async ensureAuth(force = false) {
    if (!force && this._uid) return this._uid;
    let lastErr = null;
    for (let attempt = 0; attempt <= this.authRetries; attempt++) {
      try {
        const uid = await withTimeout(
          Promise.resolve().then(() => this.authProvider()),
          this.timeoutMs,
          'xác thực ẩn danh'
        );
        if (!uid || typeof uid !== 'string') {
          throw new HomeFirestoreError('UID không hợp lệ', 'unauthenticated');
        }
        this._uid = uid;
        return uid;
      } catch (err) {
        lastErr = err;
        if (attempt < this.authRetries) {
          await sleep(this.retryDelayMs * (attempt + 1));
        }
      }
    }
    if (lastErr instanceof HomeFirestoreError) throw lastErr;
    throw new HomeFirestoreError(
      `Không thể xác thực ẩn danh: ${lastErr && lastErr.message ? lastErr.message : lastErr}`,
      'auth_failed',
      lastErr
    );
  }

  /** Xác thực phòng khám + trả `{uid, clinicId}`; khách bị chặn trước khi gọi transport. */
  async ensureClinicAuth() {
    let result;
    try {
      result = await withTimeout(
        Promise.resolve().then(() => this.clinicAuthProvider()),
        this.timeoutMs,
        'xác thực phòng khám'
      );
    } catch (err) {
      if (err instanceof HomeFirestoreError) throw err;
      throw new HomeFirestoreError(
        `Không xác thực được phòng khám: ${err && err.message ? err.message : err}`,
        (err && err.code) || 'clinic_auth_required',
        err
      );
    }
    let uid = '';
    let clinicId = null;
    if (typeof result === 'string') {
      uid = result;
      clinicId = this.clinicId || getTenantAuthInfo().clinicId;
    } else if (result && typeof result === 'object') {
      uid = typeof result.uid === 'string' ? result.uid : '';
      clinicId = (typeof result.clinicId === 'string' && CLINIC_ID_RE.test(result.clinicId))
        ? result.clinicId : (this.clinicId || getTenantAuthInfo().clinicId);
    }
    if (!uid || typeof uid !== 'string') {
      throw new HomeFirestoreError('UID phòng khám không hợp lệ', 'unauthenticated');
    }
    if (this.clinicId && clinicId && this.clinicId !== clinicId) {
      throw new HomeFirestoreError('clinicId không khớp phiên đăng nhập', 'clinic_mismatch');
    }
    return { uid, clinicId: clinicId || this.clinicId || null };
  }

  _resolveWriteClinicId(explicitClinicId, authClinicId) {
    const explicit = (typeof explicitClinicId === 'string' && CLINIC_ID_RE.test(explicitClinicId))
      ? explicitClinicId : null;
    if (explicit && authClinicId && explicit !== authClinicId) {
      throw new HomeFirestoreError('clinicId không khớp phiên đăng nhập', 'clinic_mismatch');
    }
    return explicit || authClinicId || null;
  }

  _toTs(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) {
      throw new HomeFirestoreError('Mốc thời gian không hợp lệ', 'invalid_timestamp');
    }
    if (this.transport && typeof this.transport.toTimestamp === 'function') {
      return this.transport.toTimestamp(value);
    }
    return value;
  }

  _convertTimestamps(doc, keys) {
    const out = { ...doc };
    keys.forEach((key) => {
      if (out[key] != null) out[key] = this._toTs(out[key]);
    });
    return out;
  }

  _assertValidPlan(doc) {
    const check = validatePlanDoc(doc, this.now());
    if (!check.ok) {
      throw new HomeFirestoreError(`Plan không hợp lệ: ${check.errors.join('; ')}`, 'validation_failed');
    }
  }

  _assertValidAccess(doc) {
    const check = validateAccessDoc(doc, this.now());
    if (!check.ok) {
      throw new HomeFirestoreError(`Access không hợp lệ: ${check.errors.join('; ')}`, 'validation_failed');
    }
  }

  _call(method, ...args) {
    const fn = this.transport && this.transport[method];
    if (typeof fn !== 'function') {
      return Promise.reject(new HomeFirestoreError(`Transport thiếu ${method}`, 'no_transport_method'));
    }
    return withTimeout(Promise.resolve().then(() => fn.apply(this.transport, args)), this.timeoutMs, method);
  }

  // ------------------------------------------------------------------
  //  Ghi phía phòng khám
  // ------------------------------------------------------------------
  /**
   * Tạo đơn mới: root HomePlans/{planId} rồi access/{accessId}.
   * @param {Object} input
   * @param {string} input.planId
   * @param {string} input.accessId
   * @param {string} input.clinicProof
   * @param {Object} input.access access draft (expiresAt/createdAt/updatedAt dạng ms)
   * @param {number} [input.keyVersion=1]
   * @param {number} [input.expiresAtMs]
   * @returns {Promise<{uid:string, planId:string, accessId:string}>}
   */
  async createPlan(input) {
    const auth = await this.ensureClinicAuth();
    const uid = auth.uid;
    const clinicId = this._resolveWriteClinicId(input && input.clinicId, auth.clinicId);
    const now = this.now();
    const keyVersion = Number.isInteger(input.keyVersion) && input.keyVersion >= 1 ? input.keyVersion : 1;
    const expiresAtMs = Number(input.expiresAtMs || (input.access && input.access.expiresAt) || (now + DEFAULT_PLAN_TTL_MS));
    if (expiresAtMs <= now || expiresAtMs > now + MAX_PLAN_TTL_MS) {
      throw new HomeFirestoreError('expiresAt phải > hiện tại và <= 180 ngày', 'invalid_expiry');
    }
    const rootData = {
      clinicUid: uid,
      clinicProof: input.clinicProof,
      activeAccessId: input.accessId,
      keyVersion,
      revoked: false,
      expiresAt: expiresAtMs,
      createdAt: now,
      updatedAt: now,
    };
    if (clinicId) rootData.clinicId = clinicId;
    const rootDraft = sanitizeHomePayload(rootData);
    const accessData = {
      ...input.access,
      planId: input.planId,
      clinicUid: uid,
      keyVersion,
      status: 'active',
      createdAt: input.access.createdAt || now,
      updatedAt: now,
      expiresAt: expiresAtMs,
    };
    if (clinicId) accessData.clinicId = clinicId;
    const accessDraft = sanitizeHomePayload(accessData);
    this._assertValidPlan(rootDraft);
    this._assertValidAccess(accessDraft);

    const rootPayload = this._convertTimestamps(rootDraft, ['expiresAt', 'createdAt', 'updatedAt']);
    const accessPayload = this._convertTimestamps(accessDraft, ['createdAt', 'updatedAt', 'expiresAt']);
    await this._call('setDoc', planPath(input.planId), rootPayload);
    await this._call('setDoc', accessPath(input.planId, input.accessId), accessPayload);
    return { uid, clinicId, planId: input.planId, accessId: input.accessId };
  }

  /**
   * Cập nhật access hiện tại + metadata root (updatedAt/expiresAt).
   */
  async updatePlanAccess({ planId, accessId, access, expiresAtMs, clinicId: explicitClinicId }) {
    const auth = await this.ensureClinicAuth();
    const uid = auth.uid;
    const clinicId = this._resolveWriteClinicId(explicitClinicId, auth.clinicId);
    const now = this.now();
    const expMs = Number(expiresAtMs || (access && access.expiresAt) || now);
    const accessData = {
      ...access,
      planId,
      clinicUid: uid,
      updatedAt: now,
      expiresAt: expMs,
    };
    if (clinicId) accessData.clinicId = clinicId;
    const accessDraft = sanitizeHomePayload(accessData);
    this._assertValidAccess(accessDraft);
    const accessPayload = this._convertTimestamps(accessDraft, ['createdAt', 'updatedAt', 'expiresAt']);
    const rootData = {
      updatedAt: now,
      expiresAt: expMs,
    };
    if (clinicId) rootData.clinicId = clinicId;
    const rootPatch = sanitizeHomePayload(rootData);
    const rootPayload = this._convertTimestamps(rootPatch, ['updatedAt', 'expiresAt']);
    await this._call('updateDoc', accessPath(planId, accessId), accessPayload);
    await this._call('updateDoc', planPath(planId), rootPayload);
    return { uid, clinicId, planId, accessId };
  }

  /** Thu hồi link: root.revoked = true + access.status = 'revoked'. */
  async revokePlan({ planId, accessId, clinicId: explicitClinicId }) {
    const auth = await this.ensureClinicAuth();
    const clinicId = this._resolveWriteClinicId(explicitClinicId, auth.clinicId);
    const now = this.now();
    const updatedAt = this._toTs(now);
    const rootPatch = { revoked: true, updatedAt };
    if (clinicId) rootPatch.clinicId = clinicId;
    await this._call('updateDoc', planPath(planId), rootPatch);
    if (accessId) {
      const accessPatch = { status: 'revoked', updatedAt };
      if (clinicId) accessPatch.clinicId = clinicId;
      await this._call('updateDoc', accessPath(planId, accessId), accessPatch);
    }
    return { planId, accessId, clinicId, revoked: true };
  }

  /**
   * Xoay khóa: tạo access mới (bản sao đơn), cập nhật root.activeAccessId/
   * keyVersion, rồi đánh dấu access cũ status = 'revoked'.
   */
  async rotateKey({ planId, oldAccessId, newAccessId, keyVersion, access, expiresAtMs, clinicId: explicitClinicId }) {
    const auth = await this.ensureClinicAuth();
    const uid = auth.uid;
    const clinicId = this._resolveWriteClinicId(explicitClinicId, auth.clinicId);
    const now = this.now();
    const nextVersion = Number.isInteger(keyVersion) && keyVersion >= 1 ? keyVersion : 2;
    const expMs = Number(expiresAtMs || (access && access.expiresAt) || now);
    const newAccessData = {
      ...access,
      planId,
      clinicUid: uid,
      keyVersion: nextVersion,
      status: 'active',
      updatedAt: now,
      expiresAt: expMs,
    };
    if (clinicId) newAccessData.clinicId = clinicId;
    const newAccessDraft = sanitizeHomePayload(newAccessData);
    this._assertValidAccess(newAccessDraft);
    const newAccessPayload = this._convertTimestamps(newAccessDraft, ['createdAt', 'updatedAt', 'expiresAt']);
    const rootData = {
      activeAccessId: newAccessId,
      keyVersion: nextVersion,
      revoked: false,
      updatedAt: now,
      expiresAt: expMs,
    };
    if (clinicId) rootData.clinicId = clinicId;
    const rootPatch = sanitizeHomePayload(rootData);
    const rootPayload = this._convertTimestamps(rootPatch, ['updatedAt', 'expiresAt']);

    await this._call('setDoc', accessPath(planId, newAccessId), newAccessPayload);
    await this._call('updateDoc', planPath(planId), rootPayload);
    if (oldAccessId && oldAccessId !== newAccessId) {
      const oldPatch = {
        status: 'revoked',
        updatedAt: this._toTs(now),
      };
      if (clinicId) oldPatch.clinicId = clinicId;
      await this._call('updateDoc', accessPath(planId, oldAccessId), oldPatch);
    }
    return { uid, clinicId, planId, activeAccessId: newAccessId, keyVersion: nextVersion };
  }

  // ------------------------------------------------------------------
  //  Đọc
  // ------------------------------------------------------------------
  /** Bệnh nhân/phòng khám đọc access doc; trả null nếu không tồn tại. */
  async getAccess({ planId, accessId }) {
    await this.ensureAuth();
    const data = await this._call('getDoc', accessPath(planId, accessId));
    return data || null;
  }

  /** Phòng khám đọc root doc. */
  async getPlan({ planId }) {
    await this.ensureAuth();
    const data = await this._call('getDoc', planPath(planId));
    return data || null;
  }

  /** Đọc log mới nhất của một access (dùng cho dashboard Đợt 3). */
  async listLogs({ planId, accessId, limit = 60 }) {
    await this.ensureAuth();
    const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 60)));
    const rows = await this._call('listLogs', planId, accessId, safeLimit);
    return Array.isArray(rows) ? rows : [];
  }
}

/** Factory tiện dụng cho test (transport/auth mock). */
export function createHomeFirestoreClient(opts = {}) {
  return new HomeFirestoreClient(opts);
}

let defaultClient = null;

export function resetHomeFirestoreClient() {
  defaultClient = null;
}

export function getHomeFirestoreClient() {
  const injected = (typeof window !== 'undefined') ? window.__homeFirestoreTransport : null;
  if (injected && (!defaultClient || defaultClient.transport !== injected)) {
    defaultClient = new HomeFirestoreClient({ transport: injected });
  }
  if (!defaultClient) defaultClient = new HomeFirestoreClient();
  return defaultClient;
}

export default HomeFirestoreClient;
