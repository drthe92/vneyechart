/* offline_sync_queue.js — IndexedDB Outbox cho mọi lệnh GHI EMR lên Firestore
 * (PWA plan §2.1–§2.4, bước B4).
 *
 * Vì sao có module này:
 *  - `enablePersistence()` của Firestore compat 9.23.0 không cho biết còn bao
 *    nhiêu mutation đang chờ → không thể hiện đúng "Chờ đồng bộ: N" sau reboot.
 *  - Ghi thẳng `sessionsRef.add(payload)` + `serverTimestamp()` làm sai giờ đo
 *    lâm sàng và có thể sinh bản ghi trùng khi retry.
 *  - Nếu Auth ẩn danh chưa sẵn sàng lúc có mạng lại, mutation của SDK bị
 *    `permission-denied` và rớt vĩnh viễn.
 *
 * Outbox này là NGUỒN SỰ THẬT DUY NHẤT cho hàng đợi ghi:
 *  - `patient_upsert` (priority 1) luôn đẩy trước `session_create` (priority 2).
 *  - `docId` xác định (deterministic) + kiểm tra `snap.exists` khi gặp
 *    `permission-denied` → idempotent, không bao giờ sinh bản ghi trùng (rules
 *    cấm update/delete trên Sessions).
 *  - `timestamp` = `Timestamp.fromMillis(clientTimestampMs)` → giữ đúng giờ đo.
 *  - `updatedAt` dựng lúc flush (serverTimestamp) — không lưu bản sao trùng
 *    clientTimestampMs trong outbox.
 *  - Chỉ xóa item khỏi IndexedDB sau khi Firestore xác nhận (plan §2.4).
 *
 * Bảo mật PHI: item lưu `patientId` + `payload` hồ sơ/kết quả (đúng schema
 * Firestore hiện có), KHÔNG log ra console, KHÔNG đưa vào URL/Cache Storage.
 *
 * Lưu ý serialize: IndexedDB structured-clone không giữ được class Timestamp
 * của Firestore và sentinel FieldValue. Vì vậy payload lưu trong outbox dùng
 * số ms cho `timestamp`; lúc flush mới dựng lại thành
 * `Timestamp.fromMillis(...)` và thêm `updatedAt` bằng `FieldValue.serverTimestamp()`.
 */
(function initOfflineSyncQueueModule() {
    'use strict';

    const DB_NAME = 'vt_sync_db_v1';
    const DB_VERSION = 1;
    const STORE = 'outbox';
    const LEGACY_PATIENT_KEY = 'vision_pending_patient_sync';
    const FLUSH_LOCK_NAME = 'vt_offline_sync_flush';
    const RETRY_TIMER_MS = 60000;      // timer định kỳ khi còn item tới hạn
    const AUTH_RETRY_MS = 30000;       // thử lại auth sớm khi Auth lỗi mạng
    const PATIENT_GET_TIMEOUT_MS = 8000;
    const PATIENT_SET_TIMEOUT_MS = 8000;
    const SESSION_SET_TIMEOUT_MS = 10000;
    const SESSION_GET_TIMEOUT_MS = 8000;
    const AUTH_TIMEOUT_MS = 8000;
    const BACKOFF_BASE_MS = 3000;
    const BACKOFF_MAX_MS = 300000;
    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const CONSENT_VERSION = '1.0';

    let dbPromise = null;
    let initPromise = null;
    let activeFlush = null;
    let flushQueued = false;
    let flushQueuedRetry = false;
    let inMemoryLock = false;
    let retryTimer = null;
    let lastSyncedAt = null;
    let lastStatus = {
        pendingCount: 0,
        failedCount: 0,
        syncing: false,
        syncingDone: 0,
        syncingTotal: 0,
        lastSyncedAt: null,
    };

    // ------------------------------------------------------------
    // Tiện ích chung
    // ------------------------------------------------------------
    function nowMs() {
        return Date.now();
    }

    function toMs(value) {
        if (typeof value === 'number' && isFinite(value)) return value;
        if (typeof value === 'string' && value.trim() !== '') {
            const n = Number(value);
            if (isFinite(n) && n > 0) return n;
            const parsed = Date.parse(value);
            if (isFinite(parsed)) return parsed;
        }
        if (value && typeof value.toMillis === 'function') {
            try { return value.toMillis(); } catch (e) { /* ignore */ }
        }
        if (value && typeof value.seconds === 'number') return value.seconds * 1000;
        return 0;
    }

    function sanitizeDocId(rawId, fallbackMs) {
        const base = rawId == null ? '' : String(rawId).trim();
        const safe = base.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
        if (safe) return safe;
        const ts = toMs(fallbackMs) || nowMs();
        return ('rec-' + ts + '-' + Math.random().toString(36).slice(2, 6)).slice(0, 120);
    }

    function clonePlain(value) {
        if (value == null) return value;
        try { return JSON.parse(JSON.stringify(value)); } catch (e) { return {}; }
    }

    // ------------------------------------------------------------
    // Multi-Tenant: clinicId + consents (ADR-MT-02/04/05)
    // ------------------------------------------------------------
    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function getActiveClinicId() {
        try {
            const ta = window.TenantAuth;
            if (ta && typeof ta.getActiveClinicId === 'function') {
                const cid = ta.getActiveClinicId();
                return isValidClinicId(cid) ? cid : null;
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function normalizeConsents(raw) {
        const cm = window.ConsentManager;
        if (cm && typeof cm.normalizeConsents === 'function') {
            try { return cm.normalizeConsents(raw); } catch (e) { /* fallback */ }
        }
        const src = (raw && typeof raw === 'object') ? raw : {};
        const toMsSafe = (v) => {
            if (typeof v === 'number' && isFinite(v) && v > 0) return v;
            if (v && typeof v.toMillis === 'function') {
                try { return v.toMillis(); } catch (e) { /* ignore */ }
            }
            if (v && typeof v.seconds === 'number') return v.seconds * 1000;
            return null;
        };
        return {
            cloudEmr: src.cloudEmr === true,
            cloudEmrAt: toMsSafe(src.cloudEmrAt),
            researchDeid: src.researchDeid === true,
            researchDeidAt: toMsSafe(src.researchDeidAt),
            version: (typeof src.version === 'string' && src.version.trim())
                ? src.version.trim()
                : CONSENT_VERSION,
        };
    }

    function hasTenantLayer() {
        return !!(window.TenantAuth && (
            typeof window.TenantAuth.getActiveClinicId === 'function' ||
            typeof window.TenantAuth.isClinicMode === 'function'
        ));
    }

    /**
     * Đồng ý hiệu lực khi caller cũ không truyền `consents`: đọc đồng ý của
     * phiên hiện tại (nếu cùng phòng khám) hoặc mặc định phòng khám từ
     * ConsentManager. Mặc định luôn TẮT nếu không có đồng ý hợp lệ.
     */
    function resolveEffectiveConsents(src, active) {
        if (src.consents !== undefined) {
            return normalizeConsents(src.consents);
        }
        const exam = window.__currentExam;
        if (exam && exam.consents && typeof exam.consents === 'object') {
            const examCid = exam.clinicId || null;
            if (!examCid || !active || examCid === active) {
                return normalizeConsents(exam.consents);
            }
        }
        const cm = window.ConsentManager;
        if (active && cm && typeof cm.getClinicDefaults === 'function') {
            try { return normalizeConsents(cm.getClinicDefaults(active)); } catch (e) { /* ignore */ }
        }
        return normalizeConsents(null);
    }

    /**
     * Chỉ cho ghi Outbox khi đã đăng nhập phòng khám hợp lệ, clinicId khớp
     * phiên hiện tại, và hồ sơ/phiên có consents.cloudEmr === true.
     * Khách / tắt cloudEmr → null (0 item vào Outbox).
     * Legacy standalone (không có TenantAuth) chỉ chạy khi đồng ý tường minh
     * được truyền/phiên hiện tại xác nhận; production luôn có TenantAuth nên
     * không đi nhánh này.
     */
    function resolveWriteContext(source) {
        const src = (source && typeof source === 'object') ? source : {};
        if (!hasTenantLayer()) {
            const requestedLegacy = src.clinicId;
            if (requestedLegacy != null && requestedLegacy !== '') return null;
            const legacyConsents = resolveEffectiveConsents(src, null);
            if (legacyConsents.cloudEmr !== true) return null;
            return { clinicId: null, consents: legacyConsents };
        }
        const active = getActiveClinicId();
        if (!isValidClinicId(active)) return null;
        const requested = src.clinicId;
        if (requested != null && requested !== '' && requested !== active) return null;
        const consents = resolveEffectiveConsents(src, active);
        if (consents.cloudEmr !== true) return null;
        return { clinicId: active, consents: consents };
    }

    function filterItemsForClinic(items, clinicId) {
        const cid = (clinicId === undefined) ? getActiveClinicId() : clinicId;
        const list = Array.isArray(items) ? items : [];
        if (!isValidClinicId(cid)) return [];
        return list.filter((it) => it && it.clinicId === cid);
    }

    function filterItemsForScope(items, clinicId) {
        const list = Array.isArray(items) ? items : [];
        if (!hasTenantLayer()) return list.filter((it) => it && !it.clinicId);
        return filterItemsForClinic(list, clinicId);
    }

    function isOnline() {
        try {
            const nm = window.NetworkMonitor;
            if (nm && typeof nm.isOnline === 'function') {
                return !!nm.isOnline() && navigator.onLine !== false;
            }
        } catch (e) { /* ignore */ }
        return navigator.onLine !== false;
    }

    function showToast(message, type, options) {
        try {
            if (typeof window.showGlobalToast === 'function') {
                window.showGlobalToast(message, type || 'info', options || {});
            }
        } catch (e) { /* toast không được phá luồng đồng bộ */ }
    }

    /** Dựng Timestamp Firestore từ số ms; fallback ms khi SDK không sẵn sàng. */
    function toTimestampValue(ms) {
        try {
            const fb = window.firebase;
            if (fb && fb.firestore && fb.firestore.Timestamp &&
                typeof fb.firestore.Timestamp.fromMillis === 'function') {
                return fb.firestore.Timestamp.fromMillis(ms);
            }
        } catch (e) { /* ignore */ }
        return ms;
    }

    /** Dựng FieldValue.serverTimestamp(); fallback ms khi SDK không sẵn sàng. */
    function serverTimestampValue() {
        try {
            const fb = window.firebase;
            if (fb && fb.firestore && fb.firestore.FieldValue &&
                typeof fb.firestore.FieldValue.serverTimestamp === 'function') {
                return fb.firestore.FieldValue.serverTimestamp();
            }
        } catch (e) { /* ignore */ }
        return nowMs();
    }

    function withTimeout(promise, ms, code) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                const err = new Error('TIMEOUT ' + ms + 'ms');
                err.code = code || 'timeout';
                reject(err);
            }, ms);
            Promise.resolve(promise).then(
                (value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve(value);
                },
                (err) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    reject(err);
                }
            );
        });
    }

    function errorCode(err) {
        return String((err && (err.code || err.message)) || 'unknown');
    }

    function isPermissionDenied(err) {
        return /permission-denied|PERMISSION_DENIED/.test(errorCode(err));
    }

    function isAuthError(err) {
        return /unauthenticated|UNAUTHENTICATED|auth\//.test(errorCode(err));
    }

    function isNetworkError(err) {
        const code = errorCode(err);
        if (/permission-denied|unauthenticated|invalid-argument|not-found|already-exists|out-of-range/i.test(code)) {
            return false;
        }
        return /unavailable|deadline-exceeded|cancelled|aborted|network-request-failed|timeout|TIMEOUT|failed-precondition|internal|resource-exhausted|offline|network|failed to fetch/i.test(code);
    }

    // ------------------------------------------------------------
    // IndexedDB (store `outbox`, keyPath `opId`)
    // ------------------------------------------------------------
    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (err) {
                reject(err);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(STORE)) {
                    const store = db.createObjectStore(STORE, { keyPath: 'opId' });
                    store.createIndex('byStatus', 'status', { unique: false });
                    store.createIndex('byPriority', 'priority', { unique: false });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IDB_OPEN_FAILED'));
            request.onblocked = () => reject(new Error('IDB_BLOCKED'));
        });
        dbPromise.catch(() => { dbPromise = null; });
        return dbPromise;
    }

    function readAllItems() {
        return openDb().then((db) => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => reject(req.error || new Error('IDB_READ_FAILED'));
        }));
    }

    function readItem(opId) {
        return openDb().then((db) => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).get(opId);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error || new Error('IDB_READ_FAILED'));
        }));
    }

    function writeItem(item) {
        return openDb().then((db) => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put(item);
            tx.oncomplete = () => resolve(item);
            tx.onerror = () => reject(tx.error || new Error('IDB_WRITE_FAILED'));
            tx.onabort = () => reject(tx.error || new Error('IDB_WRITE_ABORTED'));
        }));
    }

    function removeItem(opId) {
        return openDb().then((db) => new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).delete(opId);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error('IDB_DELETE_FAILED'));
            tx.onabort = () => reject(tx.error || new Error('IDB_DELETE_ABORTED'));
        }));
    }

    // ------------------------------------------------------------
    // Item builders (cấu trúc đúng plan §2.2)
    // ------------------------------------------------------------
    function normalizePatientPayload(profile, context) {
        const p = (profile && typeof profile === 'object') ? profile : {};
        const ctx = context || resolveWriteContext(p);
        const clinicId = ctx ? ctx.clinicId : (isValidClinicId(p.clinicId) ? p.clinicId : null);
        const consents = ctx ? ctx.consents : normalizeConsents(p.consents);
        const phone = String(p.phone == null ? '' : p.phone).trim().slice(0, 20) || 'UNKNOWN';
        const patientName = String(p.patientName == null ? '' : p.patientName).trim().slice(0, 100) || 'Bệnh nhân';
        const yob = String(p.yob == null ? '' : p.yob).trim().slice(0, 10) || 'NOYOB';
        const payload = {
            phone: phone,
            patientName: patientName,
            yob: yob,
            examTimestamp: Number(p.examTimestamp) || nowMs(),
            status: p.status ? String(p.status) : 'Active',
            protocol: p.protocol ? String(p.protocol) : 'exam',
        };
        if (clinicId) {
            payload.clinicId = clinicId;
            payload.consents = consents;
        }
        return payload;
    }

    function buildSessionItem(patientId, record, context) {
        const rec = (record && typeof record === 'object') ? record : {};
        const ctx = context || resolveWriteContext(rec);
        const clinicId = ctx ? ctx.clinicId : (isValidClinicId(rec.clinicId) ? rec.clinicId : null);
        const consents = ctx ? ctx.consents : normalizeConsents(rec.consents);
        const clientTs = toMs(rec.timestamp) || nowMs();
        const docId = sanitizeDocId(rec.id, clientTs);
        const clinicalMetrics = (rec.metrics && rec.metrics.customData)
            ? rec.metrics.customData
            : (rec.metrics || {});
        const payload = {
            id: rec.id == null ? null : String(rec.id),
            gameName: rec.gameName ? String(rec.gameName) : 'Unknown Module',
            test_id: rec.test_id == null ? null : String(rec.test_id),
            durationSeconds: Number(rec.durationSeconds) || 0,
            metrics: clonePlain(clinicalMetrics) || {},
            // Số ms trong IndexedDB; flush dựng lại thành Timestamp.fromMillis().
            timestamp: clientTs,
        };
        if (clinicId) {
            payload.clinicId = clinicId;
            payload.consents = consents;
        }
        return {
            opId: clinicId
                ? ('session:' + clinicId + ':' + patientId + ':' + docId)
                : ('session:' + patientId + ':' + docId),
            kind: 'session_create',
            priority: 2,
            clinicId: clinicId,
            consents: consents,
            patientId: patientId,
            docId: docId,
            payload: payload,
            clientTimestampMs: clientTs,
            createdAt: nowMs(),
            status: 'pending',
            attempts: 0,
            nextRetryAt: 0,
            lastErrorCode: null,
        };
    }

    // ------------------------------------------------------------
    // Phát trạng thái cho pill (network_monitor.js lắng nghe)
    // ------------------------------------------------------------
    function computeStats(items, extras, clinicId) {
        const cid = (clinicId === undefined) ? getActiveClinicId() : clinicId;
        const list = filterItemsForScope(items, cid);
        let pendingCount = 0;
        let failedCount = 0;
        for (let i = 0; i < list.length; i += 1) {
            const st = list[i] && list[i].status;
            if (st === 'failed_perm') failedCount += 1;
            else pendingCount += 1; // pending + syncing (kể cả item sót do tab crash)
        }
        const base = Object.assign({}, lastStatus, {
            pendingCount: pendingCount,
            failedCount: failedCount,
            lastSyncedAt: lastSyncedAt,
        }, extras || {});
        lastStatus = base;
        return base;
    }

    function emitStatus(stats) {
        const detail = stats || lastStatus;
        try {
            window.dispatchEvent(new CustomEvent('sync:status-changed', { detail: detail }));
        } catch (e) { /* ignore */ }
        try {
            document.dispatchEvent(new CustomEvent('sync:status-changed', { detail: detail }));
        } catch (e) { /* ignore */ }
    }

    function refreshStatus(extras) {
        return readAllItems()
            .then((items) => {
                const stats = computeStats(items, extras);
                emitStatus(stats);
                return stats;
            })
            .catch(() => lastStatus);
    }

    // ------------------------------------------------------------
    // Retry/backoff
    // ------------------------------------------------------------
    function backoffDelay(attempts) {
        const n = Math.max(0, Number(attempts) || 0);
        const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, n));
        return base + Math.floor(Math.random() * 1001);
    }

    function scheduleRetry() {
        if (retryTimer) return;
        retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!isOnline()) {
                scheduleRetry();
                return;
            }
            readAllItems()
                .then((items) => {
                    const now = nowMs();
                    const pending = filterItemsForScope(items, getActiveClinicId())
                        .filter((it) => it && it.status !== 'failed_perm');
                    const due = pending.some((it) => (Number(it.nextRetryAt) || 0) <= now);
                    if (due) {
                        flush();
                    } else if (pending.length > 0) {
                        scheduleRetry();
                    }
                })
                .catch(() => scheduleRetry());
        }, RETRY_TIMER_MS);
    }

    // ------------------------------------------------------------
    // Xử lý lỗi từng item
    // ------------------------------------------------------------
    function markPendingRetry(item, err) {
        const attempts = (Number(item.attempts) || 0) + 1;
        const next = Object.assign({}, item, {
            status: 'pending',
            attempts: attempts,
            nextRetryAt: nowMs() + backoffDelay(attempts),
            lastErrorCode: errorCode(err),
        });
        try {
            const nm = window.NetworkMonitor;
            if (nm && typeof nm.reportFirestoreFailure === 'function') nm.reportFirestoreFailure(err);
        } catch (e) { /* ignore */ }
        return writeItem(next).then(() => next);
    }

    function markFailedPerm(item, err) {
        const next = Object.assign({}, item, {
            status: 'failed_perm',
            attempts: (Number(item.attempts) || 0) + 1,
            nextRetryAt: 0,
            lastErrorCode: errorCode(err),
        });
        return writeItem(next).then(() => next);
    }

    // ------------------------------------------------------------
    // Auth — CHỈ chấp nhận phiên phòng khám có claim clinicId, tuyệt đối
    // không fallback anonymous cho Outbox EMR.
    // ------------------------------------------------------------
    function ensureAuth() {
        if (!hasTenantLayer()) {
            // Legacy standalone: giữ đường __ensureFirebaseAuth như trước,
            // không dùng cho EMR cloud multi-tenant.
            if (typeof window.__ensureFirebaseAuth !== 'function') return Promise.resolve(true);
            return withTimeout(window.__ensureFirebaseAuth(AUTH_TIMEOUT_MS), AUTH_TIMEOUT_MS + 500, 'auth-timeout')
                .then(() => true)
                .catch(() => false);
        }
        if (typeof window.__ensureClinicAuth !== 'function') return Promise.resolve(null);
        return withTimeout(window.__ensureClinicAuth(AUTH_TIMEOUT_MS), AUTH_TIMEOUT_MS + 500, 'auth-timeout')
            .then((res) => {
                const cid = (res && typeof res === 'object') ? res.clinicId : res;
                return isValidClinicId(cid) ? cid : null;
            })
            .catch(() => null);
    }

    // ------------------------------------------------------------
    // Flush một item
    // ------------------------------------------------------------
    function materializeSessionPayload(item) {
        const payload = Object.assign({}, item.payload || {});
        if (item.clinicId) {
            payload.clinicId = item.clinicId;
            if (!payload.consents && item.consents) payload.consents = item.consents;
        }
        payload.timestamp = toTimestampValue(item.clientTimestampMs || toMs(payload.timestamp));
        payload.updatedAt = serverTimestampValue();
        return payload;
    }

    function pushPatient(item) {
        const db = window.db;
        if (!db) {
            const err = new Error('NO_DB');
            err.code = 'unavailable';
            return Promise.reject(err);
        }
        const ref = db.collection('Patients').doc(item.patientId);
        const payload = Object.assign({}, item.payload || {});
        if (item.clinicId) {
            payload.clinicId = item.clinicId;
            if (!payload.consents && item.consents) payload.consents = item.consents;
        }
        return withTimeout(ref.get({ source: 'server' }), PATIENT_GET_TIMEOUT_MS, 'timeout')
            .then((snap) => {
                if (snap && snap.exists) return 'exists';
                return withTimeout(ref.set(payload), PATIENT_SET_TIMEOUT_MS, 'timeout')
                    .then(() => 'created');
            });
    }

    function pushSession(item) {
        const db = window.db;
        if (!db) {
            const err = new Error('NO_DB');
            err.code = 'unavailable';
            return Promise.reject(err);
        }
        const ref = db.collection('Patients').doc(item.patientId)
            .collection('Sessions').doc(item.docId);
        return withTimeout(ref.set(materializeSessionPayload(item)), SESSION_SET_TIMEOUT_MS, 'timeout')
            .then(() => 'created');
    }

    /**
     * Kiểm tra bản ghi đã tồn tại trên server chưa (dùng khi gặp permission-denied).
     * Rules cấm update Sessions → `set` đè lên doc đã có bị denied, nghĩa là
     * bản ghi đã từng được tạo thành công.
     */
    function serverDocExists(item) {
        const db = window.db;
        if (!db) return Promise.resolve(false);
        const ref = db.collection('Patients').doc(item.patientId)
            .collection('Sessions').doc(item.docId);
        return withTimeout(ref.get({ source: 'server' }), SESSION_GET_TIMEOUT_MS, 'timeout')
            .then((snap) => !!(snap && snap.exists))
            .catch(() => false);
    }

    function processItem(item) {
        if (item.kind === 'patient_upsert') {
            return pushPatient(item)
                .then(() => ({ ok: true }))
                .catch((err) => ({ ok: false, err: err, perm: isPermissionDenied(err) }));
        }
        return pushSession(item)
            .then(() => ({ ok: true }))
            .catch((err) => {
                if (!isPermissionDenied(err)) return { ok: false, err: err, perm: false };
                // permission-denied: phân biệt "đã có trên server" vs "sai rules".
                return serverDocExists(item).then((exists) => {
                    if (exists) return { ok: true, alreadyOnServer: true };
                    return { ok: false, err: err, perm: true };
                });
            });
    }

    // ------------------------------------------------------------
    // Flush
    // ------------------------------------------------------------
    function doFlush(retryFailed) {
        if (!isOnline()) {
            return refreshStatus({ syncing: false }).then(() => ({ skipped: 'offline' }));
        }
        return ensureAuth().then((authResult) => {
            const legacy = !hasTenantLayer();
            const clinicId = legacy ? null : authResult;
            if (!legacy && !isValidClinicId(clinicId)) {
                // Khách / chưa có claim clinicId: tuyệt đối không xả Outbox EMR.
                lastStatus = Object.assign({}, lastStatus, {
                    syncing: false,
                    pendingCount: 0,
                    failedCount: 0,
                });
                emitStatus(lastStatus);
                if (getActiveClinicId()) setTimeout(() => { if (isOnline()) flush(); }, AUTH_RETRY_MS);
                return { skipped: 'clinic-auth' };
            }
            if (legacy && authResult !== true) {
                return { skipped: 'auth' };
            }
            return readAllItems().then((all) => {
                const now = nowMs();
                const work = [];
                const resets = [];
                // Chỉ xả item thuộc phòng khám đang đăng nhập; item của phòng
                // khám khác (hoặc item legacy thiếu clinicId) giữ nguyên an toàn.
                all.forEach((item) => {
                    if (!item) return;
                    if (legacy ? !!item.clinicId : item.clinicId !== clinicId) return;
                    if (item.status === 'failed_perm') {
                        if (retryFailed) {
                            resets.push(writeItem(Object.assign({}, item, {
                                status: 'pending',
                                nextRetryAt: 0,
                                lastErrorCode: null,
                            })));
                            work.push(Object.assign({}, item, { status: 'pending', nextRetryAt: 0 }));
                        }
                        return;
                    }
                    if ((Number(item.nextRetryAt) || 0) > now) return;
                    work.push(item);
                });

                if (work.length === 0) {
                    return Promise.all(resets)
                        .then(() => refreshStatus({ syncing: false, syncingDone: 0, syncingTotal: 0 }))
                        .then(() => ({ synced: 0, failed: 0, skipped: 'empty' }));
                }

                // Chờ ghi trạng thái "Thử lại" xong rồi mới đẩy, tránh race
                // (reset ghi đè lên item vừa xóa thành công).
                return Promise.all(resets).then(() => {
                work.sort((a, b) => {
                    const pa = Number(a.priority) || 99;
                    const pb = Number(b.priority) || 99;
                    if (pa !== pb) return pa - pb;
                    return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
                });

                const total = work.length;
                let done = 0;
                let synced = 0;
                let failed = 0;
                let aborted = false;

                lastStatus = computeStats(all, {
                    syncing: true,
                    syncingDone: 0,
                    syncingTotal: total,
                }, clinicId);
                emitStatus(lastStatus);

                const loop = (index) => {
                    if (index >= work.length) return Promise.resolve();
                    const item = work[index];
                    return processItem(item)
                        .then((result) => {
                            done += 1;
                            if (result.ok) {
                                synced += 1;
                                return removeItem(item.opId)
                                    .then(() => {
                                        if (item.kind === 'session_create') {
                                            try {
                                                if (typeof window.invalidatePatientSessionsCache === 'function') {
                                                    window.invalidatePatientSessionsCache(item.patientId);
                                                }
                                            } catch (e) { /* ignore */ }
                                        }
                                    })
                                    .catch(() => { /* xóa lỗi: lần sau snap.exists sẽ dọn */ });
                            }
                            if (result.perm) {
                                failed += 1;
                                return markFailedPerm(item, result.err).catch(() => {});
                            }
                            if (isAuthError(result.err)) {
                                aborted = true;
                                lastStatus = Object.assign({}, lastStatus, {
                                    syncing: false,
                                    syncingDone: done,
                                    syncingTotal: total,
                                });
                                emitStatus(lastStatus);
                                setTimeout(() => { if (isOnline()) flush(); }, AUTH_RETRY_MS);
                                return Promise.resolve();
                            }
                            if (!isNetworkError(result.err)) {
                                failed += 1;
                                return markFailedPerm(item, result.err).catch(() => {});
                            }
                            aborted = true;
                            return markPendingRetry(item, result.err)
                                .then(() => {
                                    lastStatus = computeStats(all, {
                                        syncing: false,
                                        syncingDone: done,
                                        syncingTotal: total,
                                    }, clinicId);
                                    emitStatus(lastStatus);
                                })
                                .catch(() => {});
                        })
                        .then(() => {
                            lastStatus = Object.assign({}, lastStatus, {
                                syncing: !aborted && index + 1 < work.length,
                                syncingDone: done,
                                syncingTotal: total,
                            });
                            emitStatus(lastStatus);
                            if (aborted) return null;
                            return loop(index + 1);
                        });
                };

                return loop(0).then(() => readAllItems().then((remaining) => {
                    const stats = computeStats(remaining, {
                        syncing: false,
                        syncingDone: 0,
                        syncingTotal: 0,
                    }, clinicId);
                    if (synced > 0) {
                        lastSyncedAt = nowMs();
                        stats.lastSyncedAt = lastSyncedAt;
                        lastStatus = stats;
                        showToast('✅ Đã đồng bộ ' + synced + ' kết quả lên máy chủ', 'success', { duration: 3500 });
                    }
                    emitStatus(stats);
                    if (stats.pendingCount > 0 && !aborted) scheduleRetry();
                    else if (aborted) scheduleRetry();
                    return { synced: synced, failed: failed, pending: stats.pendingCount, skipped: null };
                }));
                });
            });
        });
    }

    /**
     * @param {{retryFailed?: boolean}} [options] truyền `retryFailed: true` khi
     *        người dùng bấm "Thử lại" (đưa item failed_perm về pending).
     */
    function flush(options) {
        const retryFailed = !!(options && options.retryFailed);
        if (activeFlush) {
            // Có bản ghi vừa được enqueue trong lúc flush đang chạy → hẹn một
            // lượt flush nữa ngay sau khi lượt hiện tại xong (không bỏ rơi item).
            flushQueued = true;
            if (retryFailed) flushQueuedRetry = true;
            return activeFlush;
        }

        const runner = () => Promise.resolve()
            .then(() => init())
            .then(() => doFlush(retryFailed))
            .catch((err) => ({ error: errorCode(err) }));

        let promise;
        if (typeof navigator !== 'undefined' && navigator.locks &&
            typeof navigator.locks.request === 'function') {
            promise = navigator.locks.request(FLUSH_LOCK_NAME, { ifAvailable: true }, (lock) => {
                if (!lock) return { skipped: 'locked' };
                return runner();
            }).catch(() => ({ skipped: 'lock-error' }));
        } else {
            if (inMemoryLock) return Promise.resolve({ skipped: 'locked' });
            inMemoryLock = true;
            promise = runner().finally(() => { inMemoryLock = false; });
        }

        activeFlush = promise.then((result) => {
            activeFlush = null;
            if (flushQueued) {
                const again = flushQueuedRetry;
                flushQueued = false;
                flushQueuedRetry = false;
                flush(again ? { retryFailed: true } : undefined);
            }
            return result;
        }, (err) => {
            activeFlush = null;
            flushQueued = false;
            flushQueuedRetry = false;
            throw err;
        });
        return activeFlush;
    }

    // ------------------------------------------------------------
    // Enqueue
    // ------------------------------------------------------------
    function enqueuePatient(patientId, profile) {
        const pid = String(patientId || '').trim();
        if (!pid) return Promise.resolve(null);
        const ctx = resolveWriteContext(profile);
        if (!ctx) return Promise.resolve(null);
        return init().then(() => {
            const opId = ctx.clinicId ? ('patient:' + ctx.clinicId + ':' + pid) : ('patient:' + pid);
            return readItem(opId).then((existing) => {
                // Dedupe: 1 bệnh nhân chỉ giữ đúng 1 lệnh tạo hồ sơ.
                if (existing) return existing;
                const payload = normalizePatientPayload(profile, ctx);
                const item = {
                    opId: opId,
                    kind: 'patient_upsert',
                    priority: 1,
                    clinicId: ctx.clinicId,
                    consents: ctx.consents,
                    patientId: pid,
                    docId: pid,
                    payload: payload,
                    clientTimestampMs: payload.examTimestamp,
                    createdAt: nowMs(),
                    status: 'pending',
                    attempts: 0,
                    nextRetryAt: 0,
                    lastErrorCode: null,
                };
                return writeItem(item)
                    .then(() => refreshStatus())
                    .then(() => item)
                    .catch(() => null);
            });
        }).catch(() => null);
    }

    function enqueueSession(patientId, record, options) {
        const pid = String(patientId || '').trim();
        if (!pid) return Promise.resolve(null);
        const rec = (record && typeof record === 'object') ? record : {};
        const opts = (options && typeof options === 'object') ? options : {};
        const ctxSource = {};
        if (opts.clinicId !== undefined) ctxSource.clinicId = opts.clinicId;
        else if (rec.clinicId !== undefined) ctxSource.clinicId = rec.clinicId;
        if (opts.consents !== undefined) ctxSource.consents = opts.consents;
        else if (rec.consents !== undefined) ctxSource.consents = rec.consents;
        const ctx = resolveWriteContext(ctxSource);
        if (!ctx) return Promise.resolve(null);
        return init().then(() => {
            const item = buildSessionItem(pid, rec, ctx);
            return writeItem(item)
                .then(() => refreshStatus())
                .then(() => item)
                .catch(() => null);
        }).catch(() => null);
    }

    // ------------------------------------------------------------
    // Đọc trạng thái cho UI
    // ------------------------------------------------------------
    function getStats() {
        return readAllItems()
            .then((items) => computeStats(items, { syncing: !!activeFlush }))
            .catch(() => Object.assign({}, lastStatus));
    }

    function getCachedStats() {
        return Object.assign({}, lastStatus);
    }

    function getStatus() {
        return Object.assign({}, lastStatus);
    }

    /** Số item chưa đồng bộ còn lại của đúng 1 phòng khám (dùng khi đăng xuất). */
    function countPendingForClinic(clinicId) {
        if (!isValidClinicId(clinicId)) return Promise.resolve(0);
        return readAllItems()
            .then((items) => filterItemsForClinic(items, clinicId).length)
            .catch(() => 0);
    }

    /** Xóa item Outbox của đúng 1 phòng khám (dùng cho Erase Clinic Data). */
    function removeItemsForClinic(clinicId) {
        if (!isValidClinicId(clinicId)) return Promise.resolve(0);
        return readAllItems().then((items) => {
            const mine = filterItemsForClinic(items, clinicId);
            return Promise.all(mine.map((it) => removeItem(it.opId).catch(() => false)))
                .then(() => refreshStatus().then(() => mine.length));
        }).catch(() => 0);
    }

    /**
     * Danh sách item cho hộp thoại pill. Chỉ trả mã bài test/tên bài + trạng
     * thái — KHÔNG trả họ tên/SĐT (không đưa PHI lên UI/log).
     * Chỉ hiển thị item của phòng khám đang đăng nhập.
     */
    function getPendingItems() {
        return readAllItems()
            .then((items) => filterItemsForScope(items, getActiveClinicId())
                .slice()
                .sort((a, b) => {
                    const pa = Number(a.priority) || 99;
                    const pb = Number(b.priority) || 99;
                    if (pa !== pb) return pa - pb;
                    return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
                })
                .map((it) => ({
                    opId: it.opId,
                    kind: it.kind,
                    clinicId: it.clinicId,
                    status: it.status,
                    gameName: it.kind === 'patient_upsert'
                        ? 'Hồ sơ bệnh nhân'
                        : ((it.payload && it.payload.gameName) || 'Kết quả đo'),
                    test_id: it.payload ? it.payload.test_id : null,
                    createdAt: it.createdAt,
                    attempts: it.attempts,
                    nextRetryAt: it.nextRetryAt,
                    lastErrorCode: it.lastErrorCode,
                })))
            .catch(() => []);
    }

    // ------------------------------------------------------------
    // Migration: localStorage `vision_pending_patient_sync` → outbox
    // ------------------------------------------------------------
    function migrateLegacyPendingPatients() {
        // [MULTI-TENANT] Hàng đợi legacy không có clinicId/consents nên KHÔNG
        // tự gán vào phòng khám đang đăng nhập và KHÔNG tự đẩy lên cloud.
        // Giữ nguyên khóa cũ để người dùng xuất/sao lưu cục bộ.
        return Promise.resolve(0);
    }

    // ------------------------------------------------------------
    // Attach sự kiện flush tự động
    // ------------------------------------------------------------
    let triggersBound = false;
    function bindTriggers() {
        if (triggersBound) return;
        triggersBound = true;
        try {
            window.addEventListener('network:online', () => { flush(); });
        } catch (e) { /* ignore */ }
        try {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && isOnline()) flush();
            });
        } catch (e) { /* ignore */ }
        try {
            window.addEventListener('online', () => { if (isOnline()) flush(); });
        } catch (e) { /* ignore */ }
        scheduleRetry();
    }

    // ------------------------------------------------------------
    // init()
    // ------------------------------------------------------------
    function init() {
        if (initPromise) return initPromise;
        initPromise = openDb()
            .then(() => {
                // Item 'syncing' sót lại do tab crash → trả về pending.
                return readAllItems().then((items) => {
                    const resets = items
                        .filter((it) => it && it.status === 'syncing')
                        .map((it) => writeItem(Object.assign({}, it, { status: 'pending', nextRetryAt: 0 })));
                    return Promise.all(resets);
                });
            })
            .then(() => migrateLegacyPendingPatients())
            .then(() => {
                bindTriggers();
                return refreshStatus();
            })
            .then(() => {
                if (isOnline()) flush();
                return true;
            })
            .catch(() => {
                initPromise = null;
                return false;
            });
        return initPromise;
    }

    window.OfflineSyncQueue = {
        init: init,
        enqueuePatient: enqueuePatient,
        enqueueSession: enqueueSession,
        flush: flush,
        getStats: getStats,
        getCachedStats: getCachedStats,
        getStatus: getStatus,
        getPendingItems: getPendingItems,
        countPendingForClinic: countPendingForClinic,
        removeItemsForClinic: removeItemsForClinic,
    };
})();
