/**
 * tenant_auth.js — Trạng thái phiên phòng khám (Multi-Tenant, Đợt 1).
 *
 * - Chỉ coi là "phiên phòng khám" khi tài khoản Firebase Auth đã đăng nhập
 *   (không anonymous) và ID token có custom claim `clinicId` hợp lệ
 *   `^[a-z0-9][a-z0-9_-]{3,31}$`.
 * - Không tự đăng nhập ẩn danh; không fallback anonymous cho EMR.
 * - Tài khoản thiếu/sai claim → mode `unclaimed` (khóa lưu EMR cloud).
 * - Đăng xuất: cảnh báo Outbox còn pending, xóa state RAM, signOut →
 *   terminate() → clearPersistence() → (tuỳ chọn) reload sạch trang.
 *
 * Classic script (IIFE), expose `window.TenantAuth` (và module.exports khi test Node).
 */
(function initTenantAuth(root) {
    'use strict';

    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const MODE_GUEST = 'guest';
    const MODE_CLINIC = 'clinic';
    const MODE_UNCLAIMED = 'unclaimed';

    let authRef = null;
    let listenersAttached = false;
    let claimSeq = 0;
    const listeners = new Set();

    let state = makeState({
        mode: MODE_GUEST,
        clinicId: null,
        betaCohort: null,
        uid: null,
        email: null,
        isAnonymous: true,
        claimError: null,
    });

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        if (typeof globalThis !== 'undefined') return globalThis;
        return root || {};
    }

    function getFirebase() {
        const r = getRoot();
        return r.firebase || null;
    }

    function getAuth() {
        if (authRef) return authRef;
        const fb = getFirebase();
        if (fb && typeof fb.auth === 'function') {
            try { return fb.auth(); } catch (e) { return null; }
        }
        return null;
    }

    function makeState(partial) {
        return Object.assign({
            mode: MODE_GUEST,
            clinicId: null,
            betaCohort: null,
            uid: null,
            email: null,
            isAnonymous: true,
            claimError: null,
            updatedAt: Date.now(),
        }, partial || {});
    }

    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    /**
     * Kiểm tra claims của ID token. Không bao giờ gán mặc định Mắt Cầu Vồng.
     * @param {Object|null} claims
     * @returns {{valid: boolean, clinicId: string|null, betaCohort: string|null, error: string|null}}
     */
    function parseClinicClaims(claims) {
        const c = (claims && typeof claims === 'object') ? claims : {};
        const raw = c.clinicId;
        if (!isValidClinicId(raw)) {
            return {
                valid: false,
                clinicId: null,
                betaCohort: null,
                error: raw == null || raw === '' ? 'MISSING_CLINIC_CLAIM' : 'INVALID_CLINIC_ID',
            };
        }
        const betaCohort = typeof c.betaCohort === 'string' && c.betaCohort.trim()
            ? c.betaCohort.trim()
            : null;
        return { valid: true, clinicId: raw, betaCohort: betaCohort, error: null };
    }

    /**
     * Suy ra trạng thái thuần từ user + token claims (dùng cả trong test).
     */
    function deriveState(user, claims) {
        if (!user) {
            return makeState({ mode: MODE_GUEST, isAnonymous: true });
        }
        if (user.isAnonymous) {
            return makeState({
                mode: MODE_GUEST,
                uid: user.uid || null,
                isAnonymous: true,
            });
        }
        const parsed = parseClinicClaims(claims);
        if (!parsed.valid) {
            return makeState({
                mode: MODE_UNCLAIMED,
                uid: user.uid || null,
                email: user.email || null,
                isAnonymous: false,
                claimError: parsed.error,
            });
        }
        return makeState({
            mode: MODE_CLINIC,
            clinicId: parsed.clinicId,
            betaCohort: parsed.betaCohort,
            uid: user.uid || null,
            email: user.email || null,
            isAnonymous: false,
            claimError: null,
        });
    }

    function getState() {
        return Object.assign({}, state);
    }

    function getActiveClinicId() {
        return state.mode === MODE_CLINIC ? state.clinicId : null;
    }

    function getMode() {
        return state.mode;
    }

    function isClinicMode() {
        return state.mode === MODE_CLINIC && isValidClinicId(state.clinicId);
    }

    function isGuestMode() {
        return state.mode === MODE_GUEST;
    }

    function canUseCloudEmr() {
        return isClinicMode();
    }

    function setState(next) {
        state = makeState(Object.assign({}, next, { updatedAt: Date.now() }));
        emit();
        return getState();
    }

    function emit() {
        listeners.forEach(function notify(fn) {
            try { fn(getState()); } catch (e) { /* listener lỗi không phá auth */ }
        });
    }

    function subscribe(listener) {
        if (typeof listener !== 'function') return function noop() {};
        listeners.add(listener);
        return function unsubscribe() { listeners.delete(listener); };
    }

    function makeAuthError(code, message) {
        const err = new Error(message || code);
        err.code = code;
        return err;
    }

    function withTimeout(promise, ms, label) {
        const limit = (typeof ms === 'number' && ms > 0) ? ms : 8000;
        let timer = null;
        const timeout = new Promise(function timeoutPromise(_resolve, reject) {
            timer = setTimeout(function onTimeout() {
                reject(makeAuthError('timeout', label || 'AUTH_TIMEOUT'));
            }, limit);
        });
        return Promise.race([promise, timeout]).finally(function clear() {
            if (timer) clearTimeout(timer);
        });
    }

    /**
     * Áp ID token của user vào state (dùng chung cho listener / signIn /
     * ensureClinicAuth). Không fallback anonymous cho user không phải anonymous.
     * @param {Object|null} user
     * @param {{forceRefresh?: boolean, claims?: Object}} [options]
     */
    async function applyUser(user, options) {
        const opts = options || {};
        const seq = ++claimSeq;
        if (!user) {
            if (seq === claimSeq) setState({ mode: MODE_GUEST, isAnonymous: true });
            return { ok: true, state: getState() };
        }
        if (user.isAnonymous) {
            if (seq === claimSeq) {
                setState({
                    mode: MODE_GUEST,
                    uid: user.uid || null,
                    isAnonymous: true,
                });
            }
            return { ok: true, state: getState() };
        }
        let claims = opts.claims;
        if (!claims) {
            try {
                const tokenResult = await user.getIdTokenResult(!!opts.forceRefresh);
                claims = (tokenResult && tokenResult.claims) || {};
            } catch (err) {
                if (seq === claimSeq) {
                    setState({
                        mode: MODE_UNCLAIMED,
                        uid: user.uid || null,
                        email: user.email || null,
                        isAnonymous: false,
                        claimError: 'CLAIM_FETCH_FAILED',
                    });
                }
                return {
                    ok: false,
                    code: 'CLAIM_FETCH_FAILED',
                    error: err,
                    state: getState(),
                };
            }
        }
        if (seq !== claimSeq) return { ok: true, state: getState(), stale: true };
        const derived = deriveState(user, claims);
        setState(derived);
        if (derived.mode !== MODE_CLINIC) {
            return { ok: false, code: derived.claimError || 'MISSING_CLINIC_CLAIM', state: getState() };
        }
        return { ok: true, state: getState() };
    }

    function attachListeners(auth) {
        if (!auth || listenersAttached) return;
        listenersAttached = true;
        try {
            const handler = function onAuthUser(user) {
                applyUser(user, { forceRefresh: false }).catch(function ignore() {});
            };
            if (typeof auth.onIdTokenChanged === 'function') {
                auth.onIdTokenChanged(handler);
            } else if (typeof auth.onAuthStateChanged === 'function') {
                auth.onAuthStateChanged(handler);
            }
        } catch (e) { /* auth listener không bắt buộc để module hoạt động */ }
    }

    /**
     * Gắn auth hiện tại (tự động gọi khi trang tải nếu Firebase sẵn sàng).
     * @param {{auth?: Object, force?: boolean}} [options]
     */
    function init(options) {
        const opts = options || {};
        if (opts.auth) {
            if (authRef !== opts.auth) {
                authRef = opts.auth;
                listenersAttached = false;
            }
        }
        const auth = getAuth();
        if (!auth) return Promise.resolve(getState());
        if (listenersAttached && !opts.force && !opts.auth) {
            return Promise.resolve(getState());
        }
        attachListeners(auth);
        if (auth.currentUser) return applyUser(auth.currentUser, { forceRefresh: false });
        return Promise.resolve(setState({ mode: MODE_GUEST, isAnonymous: true }));
    }

    /**
     * Đăng nhập Email/Password (beta kín, không có đăng ký công khai).
     * @returns {Promise<{ok: boolean, code?: string, message?: string, state?: Object}>}
     */
    async function signIn(email, password) {
        const auth = getAuth();
        if (!auth || typeof auth.signInWithEmailAndPassword !== 'function') {
            return { ok: false, code: 'AUTH_UNAVAILABLE', message: 'Firebase Auth chưa sẵn sàng.' };
        }
        if (isClinicMode()) {
            return { ok: false, code: 'ALREADY_SIGNED_IN', message: 'Cần đăng xuất phòng khám hiện tại trước.' };
        }
        const mail = typeof email === 'string' ? email.trim() : '';
        const pass = typeof password === 'string' ? password : '';
        if (!mail || !pass) {
            return { ok: false, code: 'INVALID_INPUT', message: 'Vui lòng nhập email và mật khẩu.' };
        }
        init({ auth: auth });
        try {
            const cred = await auth.signInWithEmailAndPassword(mail, pass);
            const user = (cred && cred.user) ? cred.user : auth.currentUser;
            const result = await applyUser(user, { forceRefresh: true });
            if (!result.ok) {
                return { ok: false, code: result.code || 'MISSING_CLINIC_CLAIM', state: getState() };
            }
            return { ok: true, state: getState() };
        } catch (err) {
            return {
                ok: false,
                code: (err && err.code) || 'AUTH_ERROR',
                message: (err && err.message) || 'Không đăng nhập được.',
                state: getState(),
            };
        }
    }

    async function countPendingOutbox(clinicId) {
        if (!clinicId) return 0;
        const r = getRoot();
        const q = r.OfflineSyncQueue;
        if (!q) return 0;
        try {
            if (typeof q.countPendingForClinic === 'function') {
                const n = await q.countPendingForClinic(clinicId);
                return Number(n) > 0 ? Number(n) : 0;
            }
            if (typeof q.getStatus === 'function') {
                const st = q.getStatus();
                if (st && st.pendingByClinic && typeof st.pendingByClinic[clinicId] === 'number') {
                    return st.pendingByClinic[clinicId];
                }
                if (st && Number(st.pendingCount) > 0) {
                    return Number(st.pendingCount);
                }
            }
        } catch (e) { /* không để lỗi Outbox chặn đăng xuất */ }
        return 0;
    }

    function clearRamState() {
        const r = getRoot();
        try { r.__currentExam = null; } catch (e) { /* ignore */ }
        try {
            if (typeof r.invalidatePatientSessionsCache === 'function') {
                r.invalidatePatientSessionsCache(null);
            }
        } catch (e) { /* ignore */ }
        try {
            if (r.ComboBanner && typeof r.ComboBanner.reset === 'function') {
                r.ComboBanner.reset();
            }
        } catch (e) { /* ignore */ }
        try {
            r.__tenantSessionEpoch = (Number(r.__tenantSessionEpoch) || 0) + 1;
            r.__tenantRamClearedAt = Date.now();
        } catch (e) { /* ignore */ }
    }

    async function clearFirestorePersistence() {
        const r = getRoot();
        const fb = getFirebase();
        try {
            if (r.db && typeof r.db.terminate === 'function') {
                await r.db.terminate();
            }
        } catch (e) { /* ignore */ }
        try {
            const clear = fb && fb.firestore && fb.firestore.clearPersistence;
            if (typeof clear === 'function') await clear();
        } catch (e) { /* ignore */ }
        // Nếu trang không reload (test / reload:false) → tạo lại client để app
        // tiếp tục dùng được; khi reload thật thì trang mới sẽ khởi tạo lại.
        try {
            if (fb && typeof fb.firestore === 'function' && r.document) {
                r.db = fb.firestore();
                if (r.db && typeof r.db.enablePersistence === 'function') {
                    const p = r.db.enablePersistence({ synchronizeTabs: true });
                    if (p && typeof p.catch === 'function') p.catch(function ignore() {});
                }
            }
        } catch (e) { /* ignore */ }
    }

    /**
     * Đăng xuất an toàn. Nếu Outbox còn item pending của phòng khám hiện tại
     * và chưa truyền `force:true`, trả về `PENDING_OUTBOX` để UI cảnh báo.
     * @param {{force?: boolean, reload?: boolean}} [options]
     */
    async function signOut(options) {
        const opts = options || {};
        const cid = state.clinicId;
        const pending = await countPendingOutbox(cid);
        if (pending > 0 && !opts.force) {
            return {
                ok: false,
                code: 'PENDING_OUTBOX',
                pendingCount: pending,
                clinicId: cid,
            };
        }
        clearRamState();
        const auth = getAuth();
        try {
            if (auth && typeof auth.signOut === 'function') await auth.signOut();
        } catch (e) { /* vẫn dọn persistence + state */ }
        await clearFirestorePersistence();
        claimSeq += 1;
        setState({ mode: MODE_GUEST, isAnonymous: true });

        const r = getRoot();
        const shouldReload = opts.reload !== false &&
            r && r.location && typeof r.location.reload === 'function' &&
            typeof r.document !== 'undefined';
        if (shouldReload) {
            try { r.location.reload(); } catch (e) { /* ignore */ }
        }
        return { ok: true, reloaded: !!shouldReload, state: getState() };
    }

    /**
     * Dùng cho Outbox EMR/cloud: chỉ chấp nhận user đã đăng nhập có claim
     * `clinicId` hợp lệ; TUYỆT ĐỐI không gọi signInAnonymously.
     * @param {number} [timeoutMs=8000]
     * @returns {Promise<{uid: string, clinicId: string, betaCohort: string|null, email: string|null}>}
     */
    function ensureClinicAuth(timeoutMs) {
        const auth = getAuth();
        const current = auth ? auth.currentUser : null;
        if (!current || current.isAnonymous) {
            const err = makeAuthError('clinic_auth_required', 'Cần đăng nhập phòng khám có claim clinicId.');
            return Promise.reject(err);
        }
        const work = (async function check() {
            let tokenResult;
            try {
                tokenResult = await current.getIdTokenResult(true);
            } catch (e) {
                throw makeAuthError('CLAIM_FETCH_FAILED', 'Không lấy được ID token.');
            }
            const claims = (tokenResult && tokenResult.claims) || {};
            const parsed = parseClinicClaims(claims);
            if (!parsed.valid) {
                ++claimSeq;
                setState({
                    mode: MODE_UNCLAIMED,
                    uid: current.uid || null,
                    email: current.email || null,
                    isAnonymous: false,
                    claimError: parsed.error || 'MISSING_CLINIC_CLAIM',
                });
                throw makeAuthError('missing_clinic_claim', 'Tài khoản chưa được cấp clinicId hợp lệ.');
            }
            ++claimSeq;
            setState({
                mode: MODE_CLINIC,
                clinicId: parsed.clinicId,
                betaCohort: parsed.betaCohort,
                uid: current.uid || null,
                email: current.email || null,
                isAnonymous: false,
                claimError: null,
            });
            return {
                uid: current.uid,
                clinicId: parsed.clinicId,
                betaCohort: parsed.betaCohort,
                email: current.email || null,
            };
        })();
        return withTimeout(work, timeoutMs, 'AUTH_TIMEOUT');
    }

    const TenantAuth = {
        CLINIC_ID_RE: CLINIC_ID_RE,
        MODE_GUEST: MODE_GUEST,
        MODE_CLINIC: MODE_CLINIC,
        MODE_UNCLAIMED: MODE_UNCLAIMED,
        isValidClinicId: isValidClinicId,
        parseClinicClaims: parseClinicClaims,
        deriveState: deriveState,
        getState: getState,
        getActiveClinicId: getActiveClinicId,
        getMode: getMode,
        isClinicMode: isClinicMode,
        isGuestMode: isGuestMode,
        canUseCloudEmr: canUseCloudEmr,
        subscribe: subscribe,
        init: init,
        applyUser: applyUser,
        signIn: signIn,
        signOut: signOut,
        ensureClinicAuth: ensureClinicAuth,
        _clearRamState: clearRamState,
        _countPendingOutbox: countPendingOutbox,
    };

    if (root) root.TenantAuth = TenantAuth;
    if (typeof window !== 'undefined' && window !== root) window.TenantAuth = TenantAuth;
    if (typeof module !== 'undefined' && module.exports) module.exports = TenantAuth;

    // Tự gắn listener nếu Firebase đã nạp (không gọi mạng, không đăng nhập ẩn danh).
    try {
        const fb = getFirebase();
        if (root !== null && fb && typeof fb.auth === 'function') {
            init();
        }
    } catch (e) { /* ignore */ }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
