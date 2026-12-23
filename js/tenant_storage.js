/**
 * tenant_storage.js — Namespace hóa localStorage theo `clinicId` (Đợt 1).
 *
 * Nguyên tắc:
 * - Mọi khóa EMR/PHI cục bộ phải nằm dưới namespace của phòng khám đang
 *   đăng nhập: `vt.emr.<clinicId>.*` / `vt.home.<clinicId>.*`.
 * - Không có clinicId hợp lệ (khách / chưa đăng nhập) → từ chối đọc/ghi EMR
 *   (trả null/false), không tự gán về Mắt Cầu Vồng.
 * - Dữ liệu legacy chưa có clinicId chỉ được đánh dấu `unassigned_legacy` để
 *   xem/xuất sao lưu cục bộ; KHÔNG tự chuyển vào namespace phòng khám và
 *   KHÔNG tự đẩy lên cloud.
 * - Thông số phần cứng màn hình (calibration) không phân tách theo clinic.
 */
(function initTenantStorageModule(root) {
    'use strict';

    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const LEVEL_KEY_RE = /^vision-therapy-(.+)-(M\d+)-max-level$/;
    const LEGACY_META_KEY = 'vt.emr.unassigned_legacy.v1';
    const GUEST_TRIAL_PREFIX = 'vt.guest.trial.v1.';

    /** Khóa legacy (không clinicId) → hàm sinh khóa đã namespace. */
    const SCOPED_KEY_BUILDERS = {
        emr_patient_sessions: function (c) { return 'vt.emr.' + c + '.sessions.v1'; },
        vision_emr_history_v1: function (c) { return 'vt.emr.' + c + '.history.v1'; },
        vision_therapy_active_session: function (c) { return 'vt.emr.' + c + '.active_session.v1'; },
        currentPatientId: function (c) { return 'vt.emr.' + c + '.current_patient_id.v1'; },
        currentPatientName: function (c) { return 'vt.emr.' + c + '.current_patient_name.v1'; },
        currentPatientYob: function (c) { return 'vt.emr.' + c + '.current_patient_yob.v1'; },
        currentProtocol: function (c) { return 'vt.emr.' + c + '.current_protocol.v1'; },
        'vt.home.clinic.plans.v1': function (c) { return 'vt.home.' + c + '.plans.v1'; },
        'vt.home.clinic.contacts.v1': function (c) { return 'vt.home.' + c + '.contacts.v1'; },
    };

    const LEGACY_EMR_KEYS = Object.keys(SCOPED_KEY_BUILDERS);

    /** Khóa phần cứng/cấu hình không phân tách theo clinicId. */
    const UNSCOPED_KEYS = [
        'vision-therapy-cc-pxpermm',
        'vision_distance_far_m',
        'vision_distance_near_m',
        'vision-therapy-display-preset',
        'vision-therapy-mirror-mode',
        'vision_color_calibration',
        'vision_clinic_settings',
    ];

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        if (typeof globalThis !== 'undefined') return globalThis;
        return root || {};
    }

    function getLocalStorage() {
        try {
            const r = getRoot();
            if (r && r.localStorage) return r.localStorage;
            if (typeof localStorage !== 'undefined') return localStorage;
        } catch (e) { /* ignore */ }
        return null;
    }

    function getSessionStorage() {
        try {
            const r = getRoot();
            if (r && r.sessionStorage) return r.sessionStorage;
            if (typeof sessionStorage !== 'undefined') return sessionStorage;
        } catch (e) { /* ignore */ }
        return null;
    }

    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function resolveClinicId(clinicId) {
        if (clinicId === undefined) {
            const r = getRoot();
            const ta = r.TenantAuth;
            if (ta && typeof ta.getActiveClinicId === 'function') {
                return ta.getActiveClinicId();
            }
            return null;
        }
        return isValidClinicId(clinicId) ? clinicId : null;
    }

    /**
     * Đổi khóa legacy → khóa namespace theo clinicId.
     * @param {string} legacyKey
     * @param {string} [clinicId] - bỏ trống = lấy phòng khám đang đăng nhập
     * @returns {string|null} null nếu khách/khóa không thuộc EMR
     */
    function clinicKey(legacyKey, clinicId) {
        if (typeof legacyKey !== 'string' || !legacyKey) return null;
        const cid = resolveClinicId(clinicId);
        if (!cid) return null;
        const builder = SCOPED_KEY_BUILDERS[legacyKey];
        if (builder) return builder(cid);
        const m = legacyKey.match(LEVEL_KEY_RE);
        if (m) return 'vt.emr.' + cid + '.levels.' + m[1] + '.' + m[2];
        return null;
    }

    function isLegacyEmrKey(key) {
        return typeof key === 'string' &&
            (Object.prototype.hasOwnProperty.call(SCOPED_KEY_BUILDERS, key) || LEVEL_KEY_RE.test(key));
    }

    function isUnscopedKey(key) {
        return typeof key === 'string' && UNSCOPED_KEYS.indexOf(key) !== -1;
    }

    function getItem(legacyKey, clinicId) {
        const scoped = clinicKey(legacyKey, clinicId);
        if (!scoped) return null;
        const ls = getLocalStorage();
        if (!ls) return null;
        try { return ls.getItem(scoped); } catch (e) { return null; }
    }

    function setItem(legacyKey, value, clinicId) {
        const scoped = clinicKey(legacyKey, clinicId);
        if (!scoped) return false;
        const ls = getLocalStorage();
        if (!ls) return false;
        try {
            ls.setItem(scoped, value);
            return true;
        } catch (e) {
            return false;
        }
    }

    function removeItem(legacyKey, clinicId) {
        const scoped = clinicKey(legacyKey, clinicId);
        if (!scoped) return false;
        const ls = getLocalStorage();
        if (!ls) return false;
        try { ls.removeItem(scoped); return true; } catch (e) { return false; }
    }

    function getJSON(legacyKey, clinicId, fallback) {
        const raw = getItem(legacyKey, clinicId);
        if (raw == null) return fallback;
        try { return JSON.parse(raw); } catch (e) { return fallback; }
    }

    function setJSON(legacyKey, value, clinicId) {
        try {
            return setItem(legacyKey, JSON.stringify(value), clinicId);
        } catch (e) {
            return false;
        }
    }

    /** Quét các khóa hiện có của một phòng khám (EMR + Home). */
    function listClinicKeys(clinicId) {
        const cid = resolveClinicId(clinicId);
        const ls = getLocalStorage();
        if (!cid || !ls) return [];
        const prefixEmr = 'vt.emr.' + cid + '.';
        const prefixHome = 'vt.home.' + cid + '.';
        const out = [];
        try {
            for (let i = 0; i < ls.length; i += 1) {
                const k = ls.key(i);
                if (k && (k.indexOf(prefixEmr) === 0 || k.indexOf(prefixHome) === 0)) out.push(k);
            }
        } catch (e) { /* ignore */ }
        return out.sort();
    }

    /**
     * Xóa toàn bộ dữ liệu localStorage của một phòng khám (không chạm hiệu
     * chuẩn phần cứng, không chạm dữ liệu phòng khám khác, không chạm legacy).
     */
    function eraseClinicLocalData(clinicId) {
        const cid = resolveClinicId(clinicId);
        const ls = getLocalStorage();
        if (!cid || !ls) return 0;
        const keys = listClinicKeys(cid);
        let removed = 0;
        keys.forEach(function (k) {
            try { ls.removeItem(k); removed += 1; } catch (e) { /* ignore */ }
        });
        return removed;
    }

    // ---------- Dữ liệu legacy chưa gán phòng khám ----------
    function findLegacyKeys() {
        const ls = getLocalStorage();
        if (!ls) return [];
        const found = [];
        try {
            for (let i = 0; i < ls.length; i += 1) {
                const k = ls.key(i);
                if (k && isLegacyEmrKey(k)) found.push(k);
            }
        } catch (e) { /* ignore */ }
        return found.sort();
    }

    /**
     * Gắn nhãn `unassigned_legacy` cho dữ liệu cũ (chỉ ghi metadata khóa,
     * không ghi giá trị PHI, không gán vào phòng khám nào).
     */
    function markLegacyData() {
        const keys = findLegacyKeys();
        if (!keys.length) return null;
        const ls = getLocalStorage();
        if (!ls) return null;
        let existing = null;
        try {
            const raw = ls.getItem(LEGACY_META_KEY);
            existing = raw ? JSON.parse(raw) : null;
        } catch (e) { existing = null; }
        const meta = {
            schemaVersion: 1,
            status: 'unassigned_legacy',
            keys: keys,
            detectedAt: (existing && existing.detectedAt) || Date.now(),
            updatedAt: Date.now(),
            assignToClinic: false,
        };
        try { ls.setItem(LEGACY_META_KEY, JSON.stringify(meta)); } catch (e) { /* ignore */ }
        return meta;
    }

    function getLegacyMeta() {
        const ls = getLocalStorage();
        if (!ls) return null;
        try {
            const raw = ls.getItem(LEGACY_META_KEY);
            if (!raw) return null;
            const meta = JSON.parse(raw);
            if (!meta || meta.status !== 'unassigned_legacy') return null;
            return meta;
        } catch (e) {
            return null;
        }
    }

    /**
     * Snapshot chỉ-đọc để xem/xuất sao lưu dữ liệu legacy.
     * Tuyệt đối không trả về dữ liệu đã gán cho phòng khám đang đăng nhập.
     */
    function getUnassignedLegacyData(options) {
        const opts = options || {};
        if (opts.mark !== false) markLegacyData();
        const ls = getLocalStorage();
        const meta = getLegacyMeta();
        const keys = findLegacyKeys();
        const data = {};
        if (ls) {
            keys.forEach(function (k) {
                try { data[k] = ls.getItem(k); } catch (e) { /* ignore */ }
            });
        }
        return {
            schemaVersion: 1,
            status: 'unassigned_legacy',
            detectedAt: (meta && meta.detectedAt) || null,
            keys: keys,
            data: data,
            exportOnly: true,
            assignToClinic: false,
        };
    }

    function readLegacyUnassigned(legacyKey) {
        if (!isLegacyEmrKey(legacyKey)) return null;
        const ls = getLocalStorage();
        if (!ls) return null;
        try {
            const value = ls.getItem(legacyKey);
            if (value == null) return null;
            return { status: 'unassigned_legacy', key: legacyKey, value: value };
        } catch (e) {
            return null;
        }
    }

    // ---------- Phiên thử tạm của Khách (sessionStorage) ----------
    function setGuestTrial(key, value) {
        const ss = getSessionStorage();
        if (!ss || typeof key !== 'string' || !key) return false;
        try {
            ss.setItem(GUEST_TRIAL_PREFIX + key, String(value));
            return true;
        } catch (e) {
            return false;
        }
    }

    function getGuestTrial(key) {
        const ss = getSessionStorage();
        if (!ss || typeof key !== 'string' || !key) return null;
        try { return ss.getItem(GUEST_TRIAL_PREFIX + key); } catch (e) { return null; }
    }

    function clearGuestTrial() {
        const ss = getSessionStorage();
        if (!ss) return 0;
        const remove = [];
        try {
            for (let i = 0; i < ss.length; i += 1) {
                const k = ss.key(i);
                if (k && k.indexOf(GUEST_TRIAL_PREFIX) === 0) remove.push(k);
            }
            remove.forEach(function (k) { try { ss.removeItem(k); } catch (e) { /* ignore */ } });
        } catch (e) { return 0; }
        return remove.length;
    }

    const TenantStorage = {
        LEGACY_META_KEY: LEGACY_META_KEY,
        GUEST_TRIAL_PREFIX: GUEST_TRIAL_PREFIX,
        LEGACY_EMR_KEYS: LEGACY_EMR_KEYS.slice(),
        UNSCOPED_KEYS: UNSCOPED_KEYS.slice(),
        isValidClinicId: isValidClinicId,
        resolveClinicId: resolveClinicId,
        clinicKey: clinicKey,
        isLegacyEmrKey: isLegacyEmrKey,
        isUnscopedKey: isUnscopedKey,
        getItem: getItem,
        setItem: setItem,
        removeItem: removeItem,
        getJSON: getJSON,
        setJSON: setJSON,
        listClinicKeys: listClinicKeys,
        eraseClinicLocalData: eraseClinicLocalData,
        markLegacyData: markLegacyData,
        getLegacyMeta: getLegacyMeta,
        getUnassignedLegacyData: getUnassignedLegacyData,
        readLegacyUnassigned: readLegacyUnassigned,
        setGuestTrial: setGuestTrial,
        getGuestTrial: getGuestTrial,
        clearGuestTrial: clearGuestTrial,
    };

    if (root) root.TenantStorage = TenantStorage;
    if (typeof window !== 'undefined' && window !== root) window.TenantStorage = TenantStorage;
    if (typeof module !== 'undefined' && module.exports) module.exports = TenantStorage;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
