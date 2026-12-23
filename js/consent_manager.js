/**
 * consent_manager.js — Hai đồng ý tách riêng (Multi-Tenant, Đợt 2).
 *
 * Mô hình (ADR-MT-04):
 *  - Đồng ý 1 — Lưu hồ sơ bệnh nhân trực tuyến (Cloud EMR Sync):
 *      `consents.cloudEmr` (boolean, mặc định false), `cloudEmrAt`, `version`.
 *  - Đồng ý 2 — Chia sẻ dữ liệu ẩn danh cho nghiên cứu khoa học:
 *      `consents.researchDeid` (boolean, mặc định false), `researchDeidAt`, `version`.
 *  - Hai cờ hoàn toàn độc lập; không bao giờ mặc định bật.
 *  - Trong giai đoạn này client chỉ lưu cờ đồng ý, KHÔNG tự gửi dữ liệu
 *    nghiên cứu đi đâu.
 *
 * Mức phòng khám: thiết lập mặc định ban đầu (vẫn mặc định false lần đầu),
 * lưu theo namespace `vt.consent.<clinicId>.defaults.v1`.
 * Mức từng hồ sơ: resolveForPatient(clinicId, overrides) ghi đè mặc định.
 *
 * Classic script (IIFE), expose `window.ConsentManager` (và module.exports khi test Node).
 */
(function initConsentManagerModule(root) {
    'use strict';

    const CONSENT_VERSION = '1.0';
    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const HISTORY_LIMIT = 200;

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        if (typeof globalThis !== 'undefined') return globalThis;
        return root || {};
    }

    function getStorage() {
        try {
            const r = getRoot();
            if (r && r.localStorage) return r.localStorage;
            if (typeof localStorage !== 'undefined') return localStorage;
        } catch (e) { /* ignore */ }
        return null;
    }

    function getActiveClinicId() {
        const r = getRoot();
        const ta = r && r.TenantAuth;
        if (ta && typeof ta.getActiveClinicId === 'function') {
            try {
                const cid = ta.getActiveClinicId();
                return isValidClinicId(cid) ? cid : null;
            } catch (e) { /* ignore */ }
        }
        const ts = r && r.TenantStorage;
        if (ts && typeof ts.resolveClinicId === 'function') {
            try {
                const cid = ts.resolveClinicId();
                return isValidClinicId(cid) ? cid : null;
            } catch (e) { /* ignore */ }
        }
        return null;
    }

    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function resolveClinicId(clinicId) {
        if (clinicId === undefined) return getActiveClinicId();
        return isValidClinicId(clinicId) ? clinicId : null;
    }

    function defaultsKey(clinicId) {
        return 'vt.consent.' + clinicId + '.defaults.v1';
    }

    function historyKey(clinicId) {
        return 'vt.consent.' + clinicId + '.history.v1';
    }

    function normalizeTimestamp(value) {
        if (value == null || value === '') return null;
        if (typeof value === 'number' && isFinite(value) && value > 0) return value;
        if (typeof value === 'string') {
            const n = Number(value);
            if (isFinite(n) && n > 0) return n;
            const parsed = Date.parse(value);
            if (isFinite(parsed)) return parsed;
        }
        if (typeof value === 'object') {
            if (typeof value.toMillis === 'function') {
                try {
                    const ms = value.toMillis();
                    if (isFinite(ms) && ms > 0) return ms;
                } catch (e) { /* ignore */ }
            }
            if (typeof value.seconds === 'number') {
                const ms = value.seconds * 1000;
                if (isFinite(ms) && ms > 0) return ms;
            }
        }
        return null;
    }

    /** Chuẩn hóa về đúng schema consents; mọi giá trị lạ mặc định TẮT. */
    function normalizeConsents(raw) {
        const src = (raw && typeof raw === 'object') ? raw : {};
        const cloudEmr = src.cloudEmr === true;
        const researchDeid = src.researchDeid === true;
        return {
            cloudEmr: cloudEmr,
            cloudEmrAt: normalizeTimestamp(src.cloudEmrAt),
            researchDeid: researchDeid,
            researchDeidAt: normalizeTimestamp(src.researchDeidAt),
            version: (typeof src.version === 'string' && src.version.trim())
                ? src.version.trim()
                : CONSENT_VERSION,
        };
    }

    function defaultConsents() {
        return normalizeConsents({ cloudEmr: false, researchDeid: false });
    }

    /**
     * Kiểm tra schema consents. Trả `{valid, errors}` — không tự sửa dữ liệu.
     */
    function validateConsents(raw) {
        const errors = [];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return { valid: false, errors: ['CONSENTS_NOT_OBJECT'] };
        }
        if (typeof raw.cloudEmr !== 'boolean') errors.push('CLOUD_EMR_NOT_BOOLEAN');
        if (typeof raw.researchDeid !== 'boolean') errors.push('RESEARCH_DEID_NOT_BOOLEAN');
        if (typeof raw.version !== 'string' || !raw.version.trim()) errors.push('INVALID_VERSION');
        if (raw.cloudEmrAt != null && normalizeTimestamp(raw.cloudEmrAt) == null) {
            errors.push('INVALID_CLOUD_EMR_AT');
        }
        if (raw.researchDeidAt != null && normalizeTimestamp(raw.researchDeidAt) == null) {
            errors.push('INVALID_RESEARCH_DEID_AT');
        }
        if (raw.cloudEmr === true && raw.cloudEmrAt == null) errors.push('MISSING_CLOUD_EMR_AT');
        if (raw.researchDeid === true && raw.researchDeidAt == null) errors.push('MISSING_RESEARCH_DEID_AT');
        return { valid: errors.length === 0, errors: errors };
    }

    function isCloudEmrEnabled(consents) {
        return !!(consents && consents.cloudEmr === true);
    }

    function isResearchDeidEnabled(consents) {
        return !!(consents && consents.researchDeid === true);
    }

    /** Chỉ được đồng bộ cloud khi đã đăng nhập phòng khám hợp lệ VÀ cloudEmr === true. */
    function canSyncCloudEmr(consents, clinicId) {
        const cid = resolveClinicId(clinicId);
        return !!cid && isCloudEmrEnabled(consents);
    }

    function applyPatch(base, patch, now) {
        const next = normalizeConsents(base);
        const src = (patch && typeof patch === 'object') ? patch : {};
        const ts = normalizeTimestamp(now) || Date.now();
        ['cloudEmr', 'researchDeid'].forEach(function applyKey(key) {
            if (!Object.prototype.hasOwnProperty.call(src, key)) return;
            const atKey = key + 'At';
            const val = src[key] === true;
            const explicitAt = normalizeTimestamp(src[atKey]);
            if (next[key] !== val) {
                next[key] = val;
                next[atKey] = explicitAt || ts;
            } else if (explicitAt) {
                next[atKey] = explicitAt;
            } else if (val && !next[atKey]) {
                next[atKey] = ts;
            }
        });
        if (typeof src.version === 'string' && src.version.trim()) {
            next.version = src.version.trim();
        } else {
            next.version = CONSENT_VERSION;
        }
        return next;
    }

    function appendHistory(clinicId, entry) {
        const cid = resolveClinicId(clinicId);
        const ls = getStorage();
        if (!cid || !ls) return false;
        let list = [];
        try {
            const raw = ls.getItem(historyKey(cid));
            const parsed = raw ? JSON.parse(raw) : [];
            list = Array.isArray(parsed) ? parsed : [];
        } catch (e) { list = []; }
        list.push(entry);
        if (list.length > HISTORY_LIMIT) list = list.slice(list.length - HISTORY_LIMIT);
        try {
            ls.setItem(historyKey(cid), JSON.stringify(list));
            return true;
        } catch (e) {
            return false;
        }
    }

    function getHistory(clinicId) {
        const cid = resolveClinicId(clinicId);
        const ls = getStorage();
        if (!cid || !ls) return [];
        try {
            const raw = ls.getItem(historyKey(cid));
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function makeHistoryEntry(prev, next, options) {
        const opts = options || {};
        const changes = {};
        if (prev.cloudEmr !== next.cloudEmr) {
            changes.cloudEmr = { from: prev.cloudEmr, to: next.cloudEmr };
        }
        if (prev.researchDeid !== next.researchDeid) {
            changes.researchDeid = { from: prev.researchDeid, to: next.researchDeid };
        }
        return {
            at: normalizeTimestamp(opts.now) || Date.now(),
            clinicId: resolveClinicId(opts.clinicId) || null,
            source: opts.source || 'patient',
            version: next.version,
            changes: changes,
            cloudEmr: next.cloudEmr,
            researchDeid: next.researchDeid,
        };
    }

    /**
     * Cập nhật 1 cờ đồng ý, giữ nguyên cờ còn lại và ghi lịch sử nếu có clinicId.
     */
    function updateConsent(consents, key, value, options) {
        if (key !== 'cloudEmr' && key !== 'researchDeid') {
            return normalizeConsents(consents);
        }
        const opts = options || {};
        const prev = normalizeConsents(consents);
        const patch = {};
        patch[key] = value === true;
        const next = applyPatch(prev, patch, opts.now);
        if (prev[key] !== next[key] && opts.clinicId && opts.recordHistory !== false) {
            appendHistory(opts.clinicId, makeHistoryEntry(prev, next, opts));
        }
        return next;
    }

    function setConsents(consents, patch, options) {
        const opts = options || {};
        const prev = normalizeConsents(consents);
        const next = applyPatch(prev, patch, opts.now);
        const changed = prev.cloudEmr !== next.cloudEmr || prev.researchDeid !== next.researchDeid;
        if (changed && opts.clinicId && opts.recordHistory !== false) {
            appendHistory(opts.clinicId, makeHistoryEntry(prev, next, opts));
        }
        return next;
    }

    /** Mặc định đồng ý cấp phòng khám (lần đầu luôn TẮT). */
    function getClinicDefaults(clinicId) {
        const cid = resolveClinicId(clinicId);
        const ls = getStorage();
        if (!cid || !ls) return defaultConsents();
        try {
            const raw = ls.getItem(defaultsKey(cid));
            if (!raw) return defaultConsents();
            return normalizeConsents(JSON.parse(raw));
        } catch (e) {
            return defaultConsents();
        }
    }

    function setClinicDefaults(clinicId, patch, options) {
        const cid = resolveClinicId(clinicId);
        if (!cid) return { ok: false, code: 'INVALID_CLINIC_ID', consents: defaultConsents() };
        const ls = getStorage();
        if (!ls) return { ok: false, code: 'STORAGE_UNAVAILABLE', consents: defaultConsents() };
        const opts = options || {};
        const prev = getClinicDefaults(cid);
        const next = applyPatch(prev, patch, opts.now);
        try {
            ls.setItem(defaultsKey(cid), JSON.stringify(next));
        } catch (e) {
            return { ok: false, code: 'STORAGE_WRITE_FAILED', consents: prev };
        }
        const changed = prev.cloudEmr !== next.cloudEmr || prev.researchDeid !== next.researchDeid;
        if (changed && opts.recordHistory !== false) {
            appendHistory(cid, makeHistoryEntry(prev, next, {
                clinicId: cid,
                source: 'clinic_defaults',
                now: opts.now,
            }));
        }
        return { ok: true, consents: next };
    }

    /**
     * Đồng ý của 1 hồ sơ bệnh nhân: mặc định phòng khám + ghi đè tường minh.
     * Không có clinicId hợp lệ (khách) → luôn TẮT cả 2 cờ.
     */
    function resolveForPatient(clinicId, overrides, options) {
        const cid = resolveClinicId(clinicId);
        const opts = options || {};
        if (!cid) return defaultConsents();
        const base = getClinicDefaults(cid);
        const src = (overrides && typeof overrides === 'object') ? overrides : {};
        const patch = {};
        if (Object.prototype.hasOwnProperty.call(src, 'cloudEmr')) {
            patch.cloudEmr = src.cloudEmr === true;
            if (src.cloudEmrAt != null) patch.cloudEmrAt = src.cloudEmrAt;
        }
        if (Object.prototype.hasOwnProperty.call(src, 'researchDeid')) {
            patch.researchDeid = src.researchDeid === true;
            if (src.researchDeidAt != null) patch.researchDeidAt = src.researchDeidAt;
        }
        if (typeof src.version === 'string' && src.version.trim()) patch.version = src.version.trim();
        const next = applyPatch(base, patch, opts.now);
        if (opts.recordHistory !== false) {
            const changed = base.cloudEmr !== next.cloudEmr || base.researchDeid !== next.researchDeid;
            if (changed) {
                appendHistory(cid, makeHistoryEntry(base, next, {
                    clinicId: cid,
                    source: opts.source || 'patient',
                    now: opts.now,
                }));
            }
        }
        return next;
    }

    /** Payload sạch đưa vào Firestore `Patients` (đúng schema Rules). */
    function buildFirestoreConsents(consents) {
        const c = normalizeConsents(consents);
        return {
            cloudEmr: c.cloudEmr === true,
            cloudEmrAt: c.cloudEmrAt,
            researchDeid: c.researchDeid === true,
            researchDeidAt: c.researchDeidAt,
            version: c.version || CONSENT_VERSION,
        };
    }

    const ConsentManager = {
        CONSENT_VERSION: CONSENT_VERSION,
        isValidClinicId: isValidClinicId,
        normalizeConsents: normalizeConsents,
        defaultConsents: defaultConsents,
        validateConsents: validateConsents,
        isCloudEmrEnabled: isCloudEmrEnabled,
        isResearchDeidEnabled: isResearchDeidEnabled,
        canSyncCloudEmr: canSyncCloudEmr,
        updateConsent: updateConsent,
        setConsents: setConsents,
        getClinicDefaults: getClinicDefaults,
        setClinicDefaults: setClinicDefaults,
        resolveForPatient: resolveForPatient,
        getHistory: getHistory,
        makeHistoryEntry: makeHistoryEntry,
        buildFirestoreConsents: buildFirestoreConsents,
    };

    if (root) root.ConsentManager = ConsentManager;
    if (typeof window !== 'undefined' && window !== root) window.ConsentManager = ConsentManager;
    if (typeof module !== 'undefined' && module.exports) module.exports = ConsentManager;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
