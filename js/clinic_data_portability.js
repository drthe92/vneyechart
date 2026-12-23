/**
 * clinic_data_portability.js — Xuất / Xoá dữ liệu theo phòng khám (Đợt 3).
 *
 * ADR-MT-06:
 *  - Xuất JSON đầy đủ: gộp bản ghi cục bộ namespace clinicId + Firestore
 *    Patients (where clinicId == ...) + Sessions (phân trang 50 hồ sơ/lô).
 *  - Xuất CSV/Excel: chỉ hồ sơ thuộc clinicId đang đăng nhập.
 *  - Xoá cục bộ: chỉ khóa localStorage + Outbox của clinicId hiện tại; giữ
 *    nguyên hiệu chuẩn phần cứng màn hình (ADR-MT-05).
 *  - Xoá cloud: tạo yêu cầu append-only ClinicRequests (clinic_erasure);
 *    client không tự xoá cứng bệnh án.
 *  - Mọi thao tác xoá yêu cầu nhập lại đúng clinicId để xác nhận.
 *
 * Classic script (IIFE), expose window.ClinicDataPortability (và module.exports).
 */
(function initClinicDataPortability(root) {
    'use strict';

    const SCHEMA_VERSION = 1;
    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const EXPORT_WARNING = 'TỆP NÀY CHỨA THÔNG TIN Y TẾ (PHI) — chỉ lưu trữ nội bộ phòng khám, '
        + 'không gửi qua email/chat công khai. Hãy mã hoá hoặc lưu nơi an toàn và xoá khi không cần.';
    const DEFAULT_BATCH_SIZE = 50;

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        if (typeof globalThis !== 'undefined') return globalThis;
        return root || {};
    }

    function makeError(code, message) {
        const err = new Error(message || code);
        err.code = code;
        return err;
    }

    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function getActiveClinicId() {
        try {
            const r = getRoot();
            const ta = r.TenantAuth;
            if (ta && typeof ta.getActiveClinicId === 'function') {
                const cid = ta.getActiveClinicId();
                return isValidClinicId(cid) ? cid : null;
            }
            if (ta && typeof ta.isClinicMode === 'function' && ta.isClinicMode()) {
                const st = typeof ta.getState === 'function' ? ta.getState() : null;
                return st && isValidClinicId(st.clinicId) ? st.clinicId : null;
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function hasTenantLayer() {
        try {
            const ta = getRoot().TenantAuth;
            return !!(ta && (
                typeof ta.getActiveClinicId === 'function' ||
                typeof ta.isClinicMode === 'function'
            ));
        } catch (e) { return false; }
    }

    function isTenantClinicMode() {
        try {
            const ta = getRoot().TenantAuth;
            if (!ta) return false;
            if (typeof ta.isClinicMode === 'function') return !!ta.isClinicMode();
            return !!getActiveClinicId();
        } catch (e) { return false; }
    }

    function resolveClinicId(explicit) {
        if (explicit !== undefined && explicit !== null) {
            return isValidClinicId(explicit) ? explicit : null;
        }
        return getActiveClinicId();
    }

    function getLocalStorage() {
        try {
            const r = getRoot();
            if (r && r.localStorage) return r.localStorage;
            if (typeof localStorage !== 'undefined') return localStorage;
        } catch (e) { /* ignore */ }
        return null;
    }

    function getTenantStorage() {
        try {
            const r = getRoot();
            return r.TenantStorage || null;
        } catch (e) { return null; }
    }

    function safeParse(raw, fallback) {
        if (raw == null || raw === '') return fallback;
        try {
            const v = JSON.parse(raw);
            return v == null ? fallback : v;
        } catch (e) { return fallback; }
    }

    function scopedLocalGet(cid, kind, legacyKey, opts) {
        const o = opts || {};
        try {
            if (o.localStorage) {
                const map = {
                    sessions: 'vt.emr.' + cid + '.sessions.v1',
                    history: 'vt.emr.' + cid + '.history.v1',
                    active: 'vt.emr.' + cid + '.active_session.v1',
                    plans: 'vt.home.' + cid + '.plans.v1',
                    contacts: 'vt.home.' + cid + '.contacts.v1'
                };
                return o.localStorage.getItem(map[kind]);
            }
            const ts = o.tenantStorage || getTenantStorage();
            if (ts && typeof ts.getItem === 'function' && legacyKey) {
                return ts.getItem(legacyKey, cid);
            }
        } catch (e) { /* fallback raw */ }
        const ls = o.localStorage || getLocalStorage();
        if (!ls) return null;
        const map = {
            sessions: 'vt.emr.' + cid + '.sessions.v1',
            history: 'vt.emr.' + cid + '.history.v1',
            active: 'vt.emr.' + cid + '.active_session.v1',
            plans: 'vt.home.' + cid + '.plans.v1',
            contacts: 'vt.home.' + cid + '.contacts.v1'
        };
        try { return ls.getItem(map[kind]); } catch (e) { return null; }
    }

    /** Dữ liệu cục bộ thuộc đúng namespace clinicId (không chạm clinic khác/legacy). */
    function getLocalClinicData(clinicId, opts) {
        const o = opts || {};
        const cid = resolveClinicId(clinicId);
        if (!cid) throw makeError('clinic_auth_required', 'Cần clinicId hợp lệ.');
        const sessionsRaw = scopedLocalGet(cid, 'sessions', 'emr_patient_sessions', o);
        const historyRaw = scopedLocalGet(cid, 'history', 'vision_emr_history_v1', o);
        const activeRaw = scopedLocalGet(cid, 'active', 'vision_therapy_active_session', o);
        const plansRaw = scopedLocalGet(cid, 'plans', 'vt.home.clinic.plans.v1', o);
        const contactsRaw = scopedLocalGet(cid, 'contacts', 'vt.home.clinic.contacts.v1', o);
        const levels = {};
        const ls = o.localStorage || getLocalStorage();
        const prefix = 'vt.emr.' + cid + '.levels.';
        if (ls) {
            try {
                for (let i = 0; i < ls.length; i += 1) {
                    const k = ls.key(i);
                    if (k && k.indexOf(prefix) === 0) levels[k] = ls.getItem(k);
                }
            } catch (e) { /* ignore */ }
        }
        const sessions = safeParse(sessionsRaw, []);
        const history = safeParse(historyRaw, []);
        const plans = safeParse(plansRaw, []);
        return {
            clinicId: cid,
            sessions: Array.isArray(sessions) ? sessions : [],
            history: Array.isArray(history) ? history : [],
            activeSession: safeParse(activeRaw, null),
            homePlans: Array.isArray(plans) ? plans : [],
            contacts: safeParse(contactsRaw, {}),
            levels: levels,
        };
    }

    function isRecordForClinic(rec, cid) {
        if (!rec || typeof rec !== 'object') return false;
        if (isValidClinicId(rec.clinicId)) return rec.clinicId === cid;
        if (typeof rec.patientId === 'string') {
            const m = /^([a-z0-9][a-z0-9_-]{3,31})__/.exec(rec.patientId);
            if (m) return m[1] === cid;
        }
        // Bản ghi nằm trong namespace scoped của clinicId (không có trường clinicId).
        return true;
    }

    async function fetchPatientSessions(db, patientId, clinicId) {
        const out = [];
        try {
            const snap = await db.collection('Patients').doc(patientId).collection('Sessions').get();
            const docs = Array.isArray(snap && snap.docs) ? snap.docs : (Array.isArray(snap) ? snap : []);
            docs.forEach(function pushDoc(doc) {
                const data = doc && typeof doc.data === 'function' ? (doc.data() || {}) : (doc || {});
                if (data.clinicId && data.clinicId !== clinicId) return;
                out.push(Object.assign({ id: doc && doc.id ? doc.id : data.id || undefined }, data));
            });
        } catch (e) { /* session lỗi không làm hỏng cả export */ }
        return out;
    }

    /**
     * Truy vấn Firestore Patients where clinicId == cid, phân trang batch 50.
     */
    async function fetchFirestoreClinicData(clinicId, opts) {
        const o = opts || {};
        const db = o.db || getRoot().db || null;
        const batchSize = Math.max(1, Math.floor(Number(o.batchSize) || DEFAULT_BATCH_SIZE));
        const onProgress = typeof o.onProgress === 'function' ? o.onProgress : null;
        if (!db || typeof db.collection !== 'function') {
            return { patients: [], skipped: true, reason: 'no_firestore', loaded: 0 };
        }
        const patients = [];
        let cursor = null;
        let pages = 0;
        let loaded = 0;
        try {
            const base = db.collection('Patients').where('clinicId', '==', clinicId);
            for (;;) {
                let query = (typeof base.limit === 'function') ? base.limit(batchSize) : base;
                if (cursor && typeof query.startAfter === 'function') query = query.startAfter(cursor);
                const snap = await query.get();
                const docs = Array.isArray(snap && snap.docs) ? snap.docs : (Array.isArray(snap) ? snap : []);
                for (const doc of docs) {
                    const data = doc && typeof doc.data === 'function' ? (doc.data() || {}) : (doc || {});
                    if (data.clinicId && data.clinicId !== clinicId) continue;
                    const pid = doc && doc.id ? doc.id : (data.patientId || '');
                    const sessions = pid ? await fetchPatientSessions(db, pid, clinicId) : [];
                    patients.push(Object.assign({}, data, { patientId: pid, sessions: sessions }));
                    loaded += 1;
                    if (onProgress) {
                        try { onProgress({ stage: 'patients', loaded: loaded, batch: pages + 1 }); } catch (e) { /* ignore */ }
                    }
                }
                pages += 1;
                if (docs.length < batchSize) break;
                if (typeof base.limit !== 'function' || typeof query.startAfter !== 'function') break;
                cursor = docs[docs.length - 1];
                if (pages >= 500) break;
            }
        } catch (e) {
            return { patients: patients, skipped: false, error: e, loaded: loaded };
        }
        return { patients: patients, skipped: false, loaded: loaded };
    }

    function mergeLocalIntoPatients(patients, local, cid) {
        const byId = new Map();
        (patients || []).forEach(function addServer(p) {
            if (!p || !p.patientId) return;
            if (p.clinicId && p.clinicId !== cid) return;
            const entry = Object.assign({}, p);
            entry.sessions = Array.isArray(p.sessions) ? p.sessions.slice() : [];
            byId.set(p.patientId, entry);
        });
        const ensure = function ensure(pid) {
            if (!byId.has(pid)) {
                byId.set(pid, {
                    patientId: pid,
                    clinicId: cid,
                    source: 'local',
                    sessions: [],
                });
            }
            return byId.get(pid);
        };
        const seenSessionIds = new Set();
        byId.forEach(function collectIds(p) {
            (p.sessions || []).forEach(function collect(s) {
                if (s && s.id) seenSessionIds.add(String(s.id));
            });
        });

        (local.sessions || []).forEach(function addLocalSession(entry, idx) {
            if (!isRecordForClinic(entry, cid)) return;
            const pid = entry && entry.patientId ? String(entry.patientId) : ('local_' + idx);
            const p = ensure(pid);
            const records = Array.isArray(entry.therapy_records)
                ? entry.therapy_records
                : (Array.isArray(entry.sessions) ? entry.sessions : []);
            records.forEach(function addRec(rec) {
                if (!rec || typeof rec !== 'object') return;
                const key = rec.id ? String(rec.id) : ('local_' + idx + '_' + (rec.timestamp || Math.random()));
                if (rec.id && seenSessionIds.has(String(rec.id))) return;
                if (rec.id) seenSessionIds.add(String(rec.id));
                p.sessions.push(Object.assign({ _origin: 'local' }, rec));
            });
            p.localEmr = entry;
        });

        (local.history || []).forEach(function addHistory(entry) {
            if (!isRecordForClinic(entry, cid)) return;
            const pid = entry && entry.patientId ? String(entry.patientId) : null;
            if (!pid) return;
            const p = ensure(pid);
            if (!Array.isArray(p.examHistory)) p.examHistory = [];
            p.examHistory.push(entry);
            if (entry.patientName && !p.patientName) p.patientName = entry.patientName;
            if (entry.patientYOB && !p.yob) p.yob = entry.patientYOB;
            if (entry.patientYOB && !p.patientYOB) p.patientYOB = entry.patientYOB;
        });

        const out = [];
        byId.forEach(function push(p) {
            p.clinicId = cid;
            out.push(p);
        });
        return out;
    }

    function formatYmd(ms) {
        const d = new Date(ms);
        const p = function pad(n) { return String(n).padStart(2, '0'); };
        return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate());
    }

    /**
     * Xuất JSON đầy đủ theo phòng khám (gộp local + Firestore cùng clinicId).
     */
    async function buildClinicExport(opts) {
        const o = opts || {};
        const cid = resolveClinicId(o.clinicId);
        if (!cid) throw makeError('clinic_auth_required', 'Chưa đăng nhập phòng khám có clinicId hợp lệ.');
        const nowMs = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now();
        const local = getLocalClinicData(cid, o);
        const server = await fetchFirestoreClinicData(cid, o);
        const patients = mergeLocalIntoPatients(server.patients, local, cid);
        const homePlans = (local.homePlans || []).filter(function onlyClinic(rec) {
            if (!rec || typeof rec !== 'object') return false;
            if (isValidClinicId(rec.clinicId) && rec.clinicId !== cid) return false;
            if (rec.patientId) {
                const m = /^([a-z0-9][a-z0-9_-]{3,31})__/.exec(String(rec.patientId));
                if (m && m[1] !== cid) return false;
            }
            return true;
        }).map(function stamp(rec) {
            return Object.assign({ clinicId: cid }, rec);
        });
        return {
            schemaVersion: SCHEMA_VERSION,
            clinicId: cid,
            exportedAt: new Date(nowMs).toISOString(),
            warning: EXPORT_WARNING,
            patients: patients,
            homePlans: homePlans,
        };
    }

    function csvEscapeCell(value) {
        if (value === null || value === undefined) return '';
        const str = String(value);
        if (str.indexOf(',') !== -1 || str.indexOf('"') !== -1 || str.indexOf('\n') !== -1) {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
    }

    function fallbackHistoryCSV(history) {
        const header = 'Ngày Khám,Tên Bệnh Nhân,Năm sinh (Tuổi),Kết Quả Lâm Sàng\n';
        const rows = (history || []).map(function row(exam) {
            const date = exam && (exam.startTime || exam.timestamp)
                ? new Date(exam.startTime || exam.timestamp).toLocaleString('vi-VN')
                : 'N/A';
            const yob = (exam && exam.patientYOB) || 'N/A';
            const age = (exam && exam.patientAge) || 'N/A';
            const results = exam && Array.isArray(exam.results)
                ? exam.results.map(function fmt(r) {
                    const name = (r && r.test_type) || 'Test';
                    const m = r && r.clinical_metrics ? JSON.stringify(r.clinical_metrics) : '';
                    return '[' + name + ']' + (m ? ' ' + m : '');
                }).join(' | ')
                : 'N/A';
            return [
                csvEscapeCell(date),
                csvEscapeCell((exam && exam.patientName) || 'N/A'),
                csvEscapeCell(yob + ' (' + age + ')'),
                csvEscapeCell(results),
            ].join(',');
        });
        return '\uFEFF' + header + rows.join('\n') + (rows.length ? '\n' : '');
    }

    /** Xuất CSV/Excel: chỉ lịch sử thuộc clinicId đang đăng nhập. */
    function buildClinicCSV(opts) {
        const o = opts || {};
        const cid = resolveClinicId(o.clinicId);
        if (!cid) throw makeError('clinic_auth_required', 'Chưa đăng nhập phòng khám có clinicId hợp lệ.');
        const local = getLocalClinicData(cid, o);
        const history = (local.history || []).filter(function onlyClinic(rec) {
            return isRecordForClinic(rec, cid);
        });
        const viewer = getRoot().EMRHistoryViewer;
        if (viewer && typeof viewer.buildCSV === 'function') {
            try { return viewer.buildCSV(history); } catch (e) { /* fallback */ }
        }
        return fallbackHistoryCSV(history);
    }

    function downloadTextFile(filename, content, mime) {
        const r = getRoot();
        if (!r || !r.document || typeof Blob === 'undefined' || !r.URL || typeof r.URL.createObjectURL !== 'function') {
            return false;
        }
        try {
            const blob = new Blob([content], { type: (mime || 'text/plain') + ';charset=utf-8' });
            const url = r.URL.createObjectURL(blob);
            const a = r.document.createElement('a');
            a.href = url;
            a.download = filename;
            r.document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function revoke() { try { r.URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 1000);
            return true;
        } catch (e) {
            return false;
        }
    }

    async function exportClinicJSON(opts) {
        const o = opts || {};
        const payload = await buildClinicExport(o);
        const filename = 'emr_' + payload.clinicId + '_' + formatYmd(Date.parse(payload.exportedAt)) + '.json';
        if (o.download !== false) {
            downloadTextFile(filename, JSON.stringify(payload, null, 2), 'application/json');
        }
        return Object.assign({ filename: filename }, payload);
    }

    function exportClinicCSV(opts) {
        const o = opts || {};
        const cid = resolveClinicId(o.clinicId);
        if (!cid) throw makeError('clinic_auth_required', 'Chưa đăng nhập phòng khám có clinicId hợp lệ.');
        const csv = buildClinicCSV(o);
        const filename = 'emr_' + cid + '_' + formatYmd(Date.now()) + '.csv';
        if (o.download !== false) {
            downloadTextFile(filename, csv, 'text/csv');
        }
        return { filename: filename, csv: csv };
    }

    async function clearFirestorePersistenceSafe(opts) {
        const o = opts || {};
        const r = getRoot();
        const fb = o.firebase || r.firebase || null;
        const db = o.db || r.db || null;
        let cleared = false;
        try {
            if (db && typeof db.terminate === 'function') {
                await db.terminate();
                cleared = true;
            }
        } catch (e) { /* ignore */ }
        try {
            const clear = fb && fb.firestore && fb.firestore.clearPersistence;
            if (typeof clear === 'function') {
                await clear();
                cleared = true;
            }
        } catch (e) { /* ignore */ }
        try {
            if (fb && typeof fb.firestore === 'function' && r.document && !o.noRecreate) {
                r.db = fb.firestore();
                if (r.db && typeof r.db.enablePersistence === 'function') {
                    const p = r.db.enablePersistence({ synchronizeTabs: true });
                    if (p && typeof p.catch === 'function') p.catch(function ignore() {});
                }
            }
        } catch (e) { /* ignore */ }
        return cleared;
    }

    /**
     * Xoá dữ liệu cục bộ của đúng clinicId hiện tại (localStorage + Outbox +
     * cache Firestore persistence). Giữ nguyên hiệu chuẩn phần cứng màn hình.
     */
    async function eraseClinicLocal(opts) {
        const o = opts || {};
        const cid = resolveClinicId(o.clinicId);
        if (!cid) return { ok: false, code: 'clinic_auth_required' };
        if (o.confirmClinicId !== cid) {
            return { ok: false, code: 'confirm_mismatch', clinicId: cid };
        }
        const ls = o.localStorage || getLocalStorage();
        const prefixes = [
            'vt.emr.' + cid + '.',
            'vt.home.' + cid + '.',
            'vt.consent.' + cid + '.',
        ];
        let removedKeys = 0;
        if (ls) {
            const toRemove = [];
            try {
                for (let i = 0; i < ls.length; i += 1) {
                    const k = ls.key(i);
                    if (!k) continue;
                    if (prefixes.some(function pref(p) { return k.indexOf(p) === 0; })) toRemove.push(k);
                }
                toRemove.forEach(function rm(k) {
                    try { ls.removeItem(k); removedKeys += 1; } catch (e) { /* ignore */ }
                });
            } catch (e) { /* ignore */ }
        }
        let removedOutbox = 0;
        const r = getRoot();
        const queue = o.offlineSyncQueue || r.OfflineSyncQueue || null;
        if (queue && typeof queue.removeItemsForClinic === 'function') {
            try {
                const n = await queue.removeItemsForClinic(cid);
                removedOutbox = Number(n) > 0 ? Number(n) : 0;
            } catch (e) { removedOutbox = 0; }
        }
        let persistenceCleared = false;
        if (o.clearPersistence !== false) {
            persistenceCleared = await clearFirestorePersistenceSafe(o);
        }
        if (o.clearRam !== false && r.TenantAuth && typeof r.TenantAuth._clearRamState === 'function') {
            try { r.TenantAuth._clearRamState(); } catch (e) { /* ignore */ }
        }
        return {
            ok: true,
            clinicId: cid,
            removedKeys: removedKeys,
            removedOutbox: removedOutbox,
            persistenceCleared: persistenceCleared,
        };
    }

    /**
     * Gửi yêu cầu xoá dữ liệu cloud (append-only ClinicRequests). Cần nhập lại
     * đúng clinicId; không tự xoá Patients/Sessions từ client.
     */
    async function requestCloudErasure(opts) {
        const o = opts || {};
        const cid = resolveClinicId(o.clinicId);
        if (!cid) return { ok: false, code: 'clinic_auth_required' };
        if (o.confirmClinicId !== cid) {
            return { ok: false, code: 'confirm_mismatch', clinicId: cid };
        }
        const r = getRoot();
        if (hasTenantLayer() && !isTenantClinicMode()) {
            return { ok: false, code: 'clinic_auth_required', clinicId: cid };
        }
        if (typeof r.__ensureClinicAuth === 'function') {
            try {
                const auth = await r.__ensureClinicAuth();
                if (auth && auth.clinicId && auth.clinicId !== cid) {
                    return { ok: false, code: 'clinic_mismatch', clinicId: cid };
                }
            } catch (err) {
                return { ok: false, code: (err && err.code) || 'clinic_auth_required', clinicId: cid };
            }
        }
        const db = o.db || r.db || null;
        if (!db || typeof db.collection !== 'function') {
            return { ok: false, code: 'no_firestore', clinicId: cid };
        }
        const fb = o.firebase || r.firebase || null;
        let requestedAt = Date.now();
        try {
            if (fb && fb.firestore && fb.firestore.FieldValue &&
                typeof fb.firestore.FieldValue.serverTimestamp === 'function') {
                requestedAt = fb.firestore.FieldValue.serverTimestamp();
            }
        } catch (e) { /* fallback ms */ }
        const payload = {
            clinicId: cid,
            type: 'clinic_erasure',
            status: 'requested',
            requestedAt: requestedAt,
            schemaVersion: SCHEMA_VERSION,
        };
        try {
            const col = db.collection('ClinicRequests');
            let ref = null;
            if (typeof col.add === 'function') {
                ref = await col.add(payload);
            } else if (typeof col.doc === 'function') {
                ref = col.doc();
                await ref.set(payload);
            } else {
                return { ok: false, code: 'no_firestore', clinicId: cid };
            }
            return {
                ok: true,
                clinicId: cid,
                requestId: (ref && ref.id) ? ref.id : '',
                payload: payload,
            };
        } catch (err) {
            return {
                ok: false,
                code: (err && err.code) || 'request_failed',
                message: (err && err.message) || String(err),
                clinicId: cid,
            };
        }
    }

    const api = {
        SCHEMA_VERSION: SCHEMA_VERSION,
        EXPORT_WARNING: EXPORT_WARNING,
        isValidClinicId: isValidClinicId,
        getActiveClinicId: getActiveClinicId,
        getLocalClinicData: getLocalClinicData,
        fetchFirestoreClinicData: fetchFirestoreClinicData,
        buildClinicExport: buildClinicExport,
        buildClinicCSV: buildClinicCSV,
        exportClinicJSON: exportClinicJSON,
        exportClinicCSV: exportClinicCSV,
        eraseClinicLocal: eraseClinicLocal,
        requestCloudErasure: requestCloudErasure,
        clearFirestorePersistenceSafe: clearFirestorePersistenceSafe,
        // Alias ngắn gọn cho UI/test
        buildExport: buildClinicExport,
        exportJSON: exportClinicJSON,
        exportCSV: exportClinicCSV,
        eraseLocal: eraseClinicLocal,
        requestCloudErase: requestCloudErasure,
        downloadTextFile: downloadTextFile,
    };

    if (root) root.ClinicDataPortability = api;
    if (typeof window !== 'undefined' && window !== root) window.ClinicDataPortability = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
