/**
 * Exam Session Flow — Luồng phiên khám (mở/khôi phục/đóng phiên)
 * (B8 P10, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script.
 * Toàn bộ luồng phiên nằm ở đây: mở phiên online/offline (Outbox B4), persist/
 * restore payload EMR, startExam/updateExamUI, reset/fullscreen/prefill. Hành vi
 * y hệt bản gốc: thứ tự patient trước session, đóng phiên không bị chặn khi
 * offline, khóa localStorage/payload/docId không đổi.
 *
 * Helper của module chủ (toast/modal, saveToHistory, updateComboBanner, nén
 * history, tham chiếu DOM do createUI() tạo) được truyền vào qua create().
 *
 * API nội bộ: window.ExamSessionFlow (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // LocalStorage key for auto-save
    const SESSION_STORAGE_KEY = 'vision_therapy_active_session';

    // Khóa hàng đợi hồ sơ tạo khi offline, chờ có mạng đẩy lên Firestore.
    const PENDING_PATIENT_SYNC_KEY = 'vision_pending_patient_sync';

    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const GUEST_TRIAL_PREFIX = 'vt.guest.trial.v1.';
    const CONSENT_VERSION = '1.0';

    // ================================================================
    //  Multi-Tenant (Đợt 2): phòng khám / khách / 2 đồng ý
    // ================================================================
    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function hasTenantLayer() {
        return !!(window.TenantAuth && (
            typeof window.TenantAuth.getActiveClinicId === 'function' ||
            typeof window.TenantAuth.isClinicMode === 'function'
        ));
    }

    function getActiveClinicId() {
        if (!hasTenantLayer()) return null;
        try {
            const ta = window.TenantAuth;
            if (typeof ta.getActiveClinicId === 'function') {
                const cid = ta.getActiveClinicId();
                return isValidClinicId(cid) ? cid : null;
            }
            if (typeof ta.isClinicMode === 'function' && ta.isClinicMode() && ta.getState) {
                const st = ta.getState();
                return st && isValidClinicId(st.clinicId) ? st.clinicId : null;
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function isClinicModeNow() {
        if (!hasTenantLayer()) return false;
        try {
            const ta = window.TenantAuth;
            if (typeof ta.isClinicMode === 'function') return !!ta.isClinicMode();
        } catch (e) { /* ignore */ }
        return !!getActiveClinicId();
    }

    function isGuestMode() {
        return hasTenantLayer() && !isClinicModeNow();
    }

    function isLegacyStandalone() {
        return !hasTenantLayer();
    }

    function getConsentManager() {
        return window.ConsentManager || null;
    }

    function defaultConsentsObject() {
        return {
            cloudEmr: false,
            cloudEmrAt: null,
            researchDeid: false,
            researchDeidAt: null,
            version: CONSENT_VERSION,
        };
    }

    function getClinicConsentDefaults() {
        const cm = getConsentManager();
        if (cm && typeof cm.getClinicDefaults === 'function') {
            try {
                const d = cm.getClinicDefaults(getActiveClinicId()) || defaultConsentsObject();
                return { cloudEmr: d.cloudEmr === true, researchDeid: d.researchDeid === true };
            } catch (e) { /* ignore */ }
        }
        return { cloudEmr: false, researchDeid: false };
    }

    /**
     * Đọc 2 checkbox đồng ý trong modal Bắt đầu khám (mặc định TẮT).
     * Phòng khám có mặc định ban đầu (ConsentManager) → checkbox chưa bị
     * người dùng đổi dùng mặc định đó; người dùng tick/bỏ tick tường minh
     * (dataset.touched='1') luôn thắng mặc định.
     */
    function readConsentInputs() {
        if (isGuestMode()) {
            return { cloudEmr: false, researchDeid: false, source: 'guest' };
        }
        const cloudEl = document.getElementById('consent-cloud-emr');
        const researchEl = document.getElementById('consent-research-deid');
        if (cloudEl || researchEl) {
            const cloudChecked = !!(cloudEl && cloudEl.checked);
            const researchChecked = !!(researchEl && researchEl.checked);
            if (isClinicModeNow()) {
                const defaults = getClinicConsentDefaults();
                const cloudTouched = !!(cloudEl && cloudEl.dataset && cloudEl.dataset.touched === '1');
                const researchTouched = !!(researchEl && researchEl.dataset && researchEl.dataset.touched === '1');
                return {
                    cloudEmr: cloudTouched ? cloudChecked : (cloudChecked || defaults.cloudEmr === true),
                    researchDeid: researchTouched ? researchChecked : (researchChecked || defaults.researchDeid === true),
                    source: 'patient',
                };
            }
            return {
                cloudEmr: cloudChecked,
                researchDeid: researchChecked,
                source: 'patient',
            };
        }
        if (isClinicModeNow()) {
            const d = getClinicConsentDefaults();
            return {
                cloudEmr: d.cloudEmr === true,
                researchDeid: d.researchDeid === true,
                source: 'clinic-default',
            };
        }
        // Legacy standalone (không có TenantAuth, dùng cho unit test cũ).
        if (isLegacyStandalone()) {
            return { cloudEmr: true, researchDeid: false, source: 'legacy' };
        }
        return { cloudEmr: false, researchDeid: false, source: 'default-off' };
    }

    function buildConsentsForPatient(flags) {
        const f = flags || readConsentInputs();
        const cm = getConsentManager();
        const cid = getActiveClinicId();
        if (cm && typeof cm.resolveForPatient === 'function' && cid) {
            return cm.resolveForPatient(cid, {
                cloudEmr: f.cloudEmr === true,
                researchDeid: f.researchDeid === true,
            });
        }
        const now = Date.now();
        return {
            cloudEmr: f.cloudEmr === true,
            cloudEmrAt: f.cloudEmr === true ? now : null,
            researchDeid: f.researchDeid === true,
            researchDeidAt: f.researchDeid === true ? now : null,
            version: CONSENT_VERSION,
        };
    }

    function isCloudEmrAllowed(consents) {
        if (isGuestMode()) return false;
        if (isLegacyStandalone()) return true;
        return isClinicModeNow() && !!(consents && consents.cloudEmr === true);
    }

    function resolveExamConsents(exam) {
        if (exam && exam.consents && typeof exam.consents === 'object') {
            return exam.consents;
        }
        if (isClinicModeNow()) {
            const cm = getConsentManager();
            if (cm && typeof cm.getClinicDefaults === 'function') {
                return cm.getClinicDefaults(getActiveClinicId());
            }
            return defaultConsentsObject();
        }
        return defaultConsentsObject();
    }

    // ---------- Lưu trữ tenant-aware (clinic namespace / guest session / legacy) ----------
    function getSessionStorageSafe() {
        try {
            if (typeof sessionStorage !== 'undefined' && sessionStorage) return sessionStorage;
            if (window.sessionStorage) return window.sessionStorage;
        } catch (e) { /* ignore */ }
        return null;
    }

    function getGuestTrialRaw(key) {
        const ts = window.TenantStorage;
        if (ts && typeof ts.getGuestTrial === 'function') {
            try { return ts.getGuestTrial(key); } catch (e) { /* fallback */ }
        }
        const ss = getSessionStorageSafe();
        if (!ss) return null;
        try { return ss.getItem(GUEST_TRIAL_PREFIX + key); } catch (e) { return null; }
    }

    function setGuestTrialRaw(key, value) {
        const ts = window.TenantStorage;
        if (ts && typeof ts.setGuestTrial === 'function') {
            try { return ts.setGuestTrial(key, value); } catch (e) { /* fallback */ }
        }
        const ss = getSessionStorageSafe();
        if (!ss) return false;
        try { ss.setItem(GUEST_TRIAL_PREFIX + key, String(value)); return true; } catch (e) { return false; }
    }

    function removeGuestTrialRaw(key) {
        const ss = getSessionStorageSafe();
        if (!ss) return false;
        try { ss.removeItem(GUEST_TRIAL_PREFIX + key); return true; } catch (e) { return false; }
    }

    function getStoredField(key) {
        if (isGuestMode()) return getGuestTrialRaw(key);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.getItem === 'function') {
            return window.TenantStorage.getItem(key);
        }
        if (typeof window.SettingsStore !== 'undefined') return window.SettingsStore.get(key);
        try { return localStorage.getItem(key); } catch (e) { return null; }
    }

    function setStoredField(key, value) {
        if (isGuestMode()) return setGuestTrialRaw(key, value);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.setItem === 'function') {
            return window.TenantStorage.setItem(key, value);
        }
        if (typeof window.SettingsStore !== 'undefined') {
            const ok = window.SettingsStore.set(key, value);
            return ok !== false;
        }
        try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
    }

    function removeStoredField(key) {
        if (isGuestMode()) return removeGuestTrialRaw(key);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.removeItem === 'function') {
            return window.TenantStorage.removeItem(key);
        }
        if (typeof window.SettingsStore !== 'undefined') {
            window.SettingsStore.remove(key);
            return true;
        }
        try { localStorage.removeItem(key); return true; } catch (e) { return false; }
    }

    // Helper + DOM của module chủ (exam_session_manager.js). Giá trị dự phòng
    // chỉ chạy khi create() chưa được gọi (trước DOMContentLoaded).
    let showModal = function (modal) {
        if (!modal) return;
        modal.style.display = 'flex';
    };
    let hideModal = function (modal) {
        if (!modal) return;
        modal.style.display = 'none';
    };
    let showToast = function (message) {
        if (typeof window.showGlobalToast === 'function') window.showGlobalToast(message, 'info');
    };
    let saveToHistory = function () { return false; };
    let updateComboBanner = function () {};
    let compactHistory = function () {};
    let vacuumSessions = function () { return 0; };
    let getStartExamBtn = function () { return null; };
    let getExamStatusText = function () { return null; };
    let getStartExamModal = function () { return null; };

    /**
     * Nhận helper/DOM từ module chủ. Gọi trong createUI() nên luôn chạy trước
     * lần dùng đầu tiên của luồng phiên trong init().
     * @param {Object} options
     */
    function create(options) {
        const opts = options || {};
        if (typeof opts.showModal === 'function') showModal = opts.showModal;
        if (typeof opts.hideModal === 'function') hideModal = opts.hideModal;
        if (typeof opts.showToast === 'function') showToast = opts.showToast;
        if (typeof opts.saveToHistory === 'function') saveToHistory = opts.saveToHistory;
        if (typeof opts.updateComboBanner === 'function') updateComboBanner = opts.updateComboBanner;
        if (typeof opts.compactHistory === 'function') compactHistory = opts.compactHistory;
        if (typeof opts.vacuumSessions === 'function') vacuumSessions = opts.vacuumSessions;
        if (typeof opts.getStartExamBtn === 'function') getStartExamBtn = opts.getStartExamBtn;
        if (typeof opts.getExamStatusText === 'function') getExamStatusText = opts.getExamStatusText;
        if (typeof opts.getStartExamModal === 'function') getStartExamModal = opts.getStartExamModal;
    }


    // ================================================================
    //  Firebase & Blind Authentication Helpers
    // ================================================================

    function normalizeString(str) {
        if (!str) return "";
        return str.toLowerCase()
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/g, "")
                  .replace(/đ/g, "d")
                  .replace(/\s+/g, "");
    }

    /**
     * Build canonical Patient ID theo format chuẩn: [Số điện thoại]_[Họ và Tên]_[Năm sinh]
     * KHÔNG chứa timestamp — đảm bảo cùng một bệnh nhân (trùng SĐT + Tên + Năm sinh)
     * luôn quy về cùng một định danh, tránh phân mảnh hồ sơ EMR.
     * @param {string} phone - Số điện thoại
     * @param {string} name - Họ và Tên (sẽ được sanitize)
     * @param {string} yob - Năm sinh
     * @returns {string} patientId dạng phone_name_yob
     */
    function buildPatientId(phone, name, yob, clinicId) {
        const phonePart = (phone || 'UNKNOWN').trim();
        const namePart = normalizeString(name || '');
        const yobPart = (yob || 'NOYOB').trim();
        const base = `${phonePart}_${namePart}_${yobPart}`;
        const cid = clinicId !== undefined ? clinicId : getActiveClinicId();
        if (isValidClinicId(cid)) return `${cid}__${base}`;
        return base;
    }

    function buildGuestTrialPatientId() {
        return 'guest_trial_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    }

    // ================================================================
    //  [B4] Helper offline-first cho luồng mở phiên khám
    // ================================================================

    /** NetworkMonitor là nguồn sự thật; fallback navigator.onLine. */
    function isWanOnline() {
        try {
            const nm = window.NetworkMonitor;
            if (nm && typeof nm.isOnline === 'function') return !!nm.isOnline();
        } catch (e) { /* ignore */ }
        return navigator.onLine !== false;
    }

    /** Promise.race timeout — không để Firestore treo màn hình khi mất WAN. */
    function withPromiseTimeout(promise, ms, code) {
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

    /** Đọc hồ sơ từ cache Firestore (không chạm mạng), null nếu không có. */
    function readPatientDocFromCache(patientRef, ms) {
        return withPromiseTimeout(patientRef.get({ source: 'cache' }), ms || 1500, 'cache-timeout')
            .catch(() => null);
    }

    /** Đưa hồ sơ vào Outbox (fallback: hàng đợi localStorage cũ nếu thiếu module). */
    function enqueuePatientForSync(patientId, profile) {
        if (isGuestMode()) return false;
        if (hasTenantLayer()) {
            if (!isClinicModeNow()) return false;
            const cid = getActiveClinicId();
            if (!isValidClinicId(cid)) return false;
            if (!profile || profile.clinicId !== cid) return false;
            if (!isCloudEmrAllowed(profile.consents)) return false;
        }
        try {
            const queue = window.OfflineSyncQueue;
            if (queue && typeof queue.enqueuePatient === 'function') {
                queue.enqueuePatient(patientId, profile);
                return true;
            }
        } catch (e) { /* ignore */ }
        if (isLegacyStandalone()) {
            queuePendingPatientSync(patientId, profile);
            return true;
        }
        return false;
    }

    /**
     * Ghi nhận bệnh nhân đang khám + đồng bộ level rồi mở phiên khám.
     * Tách ra để nhánh online/offline/cache dùng chung một hành vi.
     */
    function startExamForPatient(patientId, nameInput, yearInput, protocolInput, options) {
        const opts = options || {};
        const consents = opts.consents || buildConsentsForPatient(readConsentInputs());
        const guestTrial = !!opts.guestTrial || isGuestMode();
        setStoredField("currentPatientId", patientId);
        setStoredField("currentPatientName", nameInput);
        setStoredField("currentPatientYob", yearInput);
        setStoredField("currentProtocol", protocolInput);
        if (!guestTrial && typeof window.migrateTherapyLevelsToPatient === 'function') {
            // [FIX LEVEL] Chuyển khóa level toàn cục cũ → khóa riêng theo bệnh nhân
            window.migrateTherapyLevelsToPatient(patientId);
        }
        // [CẢI THIỆN SPLASH + HIỆU NĂNG] Chỉ đồng bộ level từ Firestore khi
        // phiên phòng khám đã bật cloudEmr (hoặc legacy standalone).
        if (!guestTrial && isCloudEmrAllowed(consents)) {
            if (typeof window.syncAllTherapyLevels === 'function') {
                window.syncAllTherapyLevels(patientId);
            } else if (typeof window.syncM12ProgressFromFirebase === 'function') {
                window.syncM12ProgressFromFirebase(patientId, 'M12');
                window.syncM12ProgressFromFirebase(patientId, 'M1');
                window.syncM12ProgressFromFirebase(patientId, 'M2');
                window.syncM12ProgressFromFirebase(patientId, 'M5');
                window.syncM12ProgressFromFirebase(patientId, 'M7');
                window.syncM12ProgressFromFirebase(patientId, 'M8');
                window.syncM12ProgressFromFirebase(patientId, 'M9');
                window.syncM12ProgressFromFirebase(patientId, 'M10');
                window.syncM12ProgressFromFirebase(patientId, 'M11');
                window.syncM12ProgressFromFirebase(patientId, 'M4');
            }
        }
        hideModal(getStartExamModal());
        const formEl = document.getElementById("start-exam-form");
        if (formEl) formEl.reset();
        const nmEl = document.getElementById("patient-name");
        const ybEl = document.getElementById("patient-yob");
        if (nmEl) nmEl.disabled = false;
        if (ybEl) ybEl.disabled = false;
        startExam(nameInput, yearInput, patientId, {
            consents: consents,
            clinicId: getActiveClinicId(),
            guestTrial: guestTrial,
        });
    }

    /** Mở phiên khám offline: hồ sơ vào Outbox, phiên chạy ngay trên máy. */
    function startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput, options) {
        const opts = options || {};
        const consents = opts.consents || buildConsentsForPatient(readConsentInputs());
        const profile = {
            phone: phoneInput,
            patientName: nameInput,
            yob: yearInput,
            examTimestamp: Date.now(),
            status: "Active",
            protocol: protocolInput,
        };
        if (hasTenantLayer()) {
            profile.clinicId = getActiveClinicId();
            profile.consents = consents;
        }
        enqueuePatientForSync(patientId, profile);
        startExamForPatient(patientId, nameInput, yearInput, protocolInput, {
            consents: consents,
            clinicId: getActiveClinicId(),
        });
        try {
            if (hasTenantLayer() && isClinicModeNow() && !isCloudEmrAllowed(consents)) {
                showToast('Chỉ lưu trên máy (chưa bật đồng bộ online)');
            } else {
                showToast('📴 Đang offline — phiên khám lưu trên máy, hồ sơ sẽ tự đồng bộ khi có mạng.');
            }
        } catch (x) { /* ignore */ }
    }

    /** Mở phiên lưu cục bộ trong namespace phòng khám (cloudEmr tắt). */
    function startLocalOnlyExamSession(patientId, nameInput, yearInput, protocolInput, consents) {
        startExamForPatient(patientId, nameInput, yearInput, protocolInput, {
            consents: consents,
            clinicId: getActiveClinicId(),
        });
        try { showToast('Chỉ lưu trên máy (chưa bật đồng bộ online)'); } catch (x) { /* ignore */ }
    }

    async function handleSessionStart(event) {
        event.preventDefault();

        let phone = document.getElementById("input_phone") ? document.getElementById("input_phone").value.trim() : "";
        let name = document.getElementById("patient-name") ? document.getElementById("patient-name").value.trim() : "";
        let yob = document.getElementById("patient-yob") ? document.getElementById("patient-yob").value.trim() : "";
        const protocolInput = document.getElementById("input_protocol") ? document.getElementById("input_protocol").value : "exam";

        // [MULTI-TENANT] Chế độ Khách: chỉ mở phiên thử tạm ẩn danh (RAM /
        // sessionStorage), tuyệt đối không chạm Firestore / Outbox / EMR thật.
        if (isGuestMode()) {
            const trialId = buildGuestTrialPatientId();
            const trialName = name || 'Khách';
            const trialYob = yob || 'N/A';
            startExamForPatient(trialId, trialName, trialYob, protocolInput, {
                guestTrial: true,
                consents: defaultConsentsObject(),
            });
            try { showToast('Chế độ Khách — phiên thử tạm, không lưu EMR. Đăng nhập phòng khám để lưu hồ sơ.'); } catch (x) { /* ignore */ }
            return;
        }

        // Kiểm tra trạng thái nút Khám ẩn danh
        const isAnonymous = document.getElementById("anonymous-check") ? document.getElementById("anonymous-check").checked : false;

        // Cấp giá trị mặc định nếu là khám ẩn danh để vượt qua validate
        if (isAnonymous) {
            if (!name) name = "Ẩn danh";
            if (!yob) yob = "1900";
            if (!phone) {
                // Tự động sinh một mã ngẫu nhiên 6 số làm ID tạm thời thay cho SĐT
                phone = "ANON_" + Math.floor(100000 + Math.random() * 900000).toString();
            }
        }

        // Chốt chặn cuối cùng (JS validation)
        if (!phone || !name || !yob) {
            showGlobalDialogSafe("Vui lòng nhập đầy đủ Số điện thoại, Họ và Tên, Năm sinh.", { title: 'Thiếu thông tin', type: 'warning' });
            return;
        }

        const phoneInput = phone;
        const nameInput = name;
        const yearInput = yob;

        const consentFlags = readConsentInputs();
        const consents = buildConsentsForPatient(consentFlags);
        const clinicId = getActiveClinicId();
        const patientId = buildPatientId(phoneInput, nameInput, yearInput, clinicId);

        // [MULTI-TENANT] Phòng khám đã đăng nhập nhưng TẮT cloudEmr:
        // chỉ lưu cục bộ trong namespace clinicId, 0 request Firestore.
        if (hasTenantLayer() && isClinicModeNow() && !isCloudEmrAllowed(consents)) {
            startLocalOnlyExamSession(patientId, nameInput, yearInput, protocolInput, consents);
            return;
        }

        const patientRef = db.collection("Patients").doc(patientId);
        const examOpts = { consents: consents, clinicId: clinicId };

        // [B4] Offline-first: khi đã biết mất WAN thì KHÔNG chờ get() mạng
        // (Firestore persistence treo vô hạn). Đọc cache 1.5s → có hồ sơ thì
        // mở bình thường, không có thì mở phiên offline + xếp hồ sơ vào Outbox.
        if (!isWanOnline()) {
            const cachedDoc = await readPatientDocFromCache(patientRef, 1500);
            if (cachedDoc && cachedDoc.exists) {
                startExamForPatient(patientId, nameInput, yearInput, protocolInput, examOpts);
            } else {
                startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput, examOpts);
            }
            return;
        }

        let doc = null;
        try {
            // Mạng chập chờn/WAN vừa rớt: không để KTV chờ treo màn hình.
            doc = await withPromiseTimeout(patientRef.get(), 4000, 'timeout');
        } catch (error) {
            const cachedDoc = await readPatientDocFromCache(patientRef, 1500);
            if (cachedDoc && cachedDoc.exists) {
                doc = cachedDoc;
            } else {
                // Không tới được máy chủ → khám offline ngay (đã có cảnh báo toast).
                startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput, examOpts);
                return;
            }
        }

        try {
            if (doc.exists) {
                startExamForPatient(patientId, nameInput, yearInput, protocolInput, examOpts);
            } else {
                const confirmMsg = "Hệ thống không tìm thấy hồ sơ cũ.\n\n- Nếu đây là người bệnh mới, bấm 'OK' để tạo hồ sơ.\n- Nếu gõ sai thông tin, bấm 'Hủy' để sửa lại.";
                if (typeof window.showGlobalConfirm === 'function') {
                    window.showGlobalConfirm(confirmMsg, {
                        title: 'Tạo hồ sơ mới?',
                        confirmText: 'Tạo hồ sơ',
                        onConfirm: () => createNewPatientRecord()
                    });
                } else if (confirm(confirmMsg)) {
                    await createNewPatientRecord();
                }
            }
        } catch (error) {
            console.error("Lỗi mở phiên khám:", error);
            showGlobalDialogSafe(firebaseErrorMessage(error), { title: 'Lỗi kết nối', type: 'error' });
        }
    }

    // Initialize the module
    /**
     * Tạo hồ sơ bệnh nhân mới trên Firebase + đồng bộ level + mở phiên khám.
     * Được gọi từ callback của showGlobalConfirm (thay confirm() trình duyệt).
     */
    async function createNewPatientRecord() {
        let phoneInput = document.getElementById("input_phone") ? document.getElementById("input_phone").value.trim() : "";
        let nameInput = document.getElementById("patient-name") ? document.getElementById("patient-name").value.trim() : "";
        let yearInput = document.getElementById("patient-yob") ? document.getElementById("patient-yob").value.trim() : "";
        const protocolInput = document.getElementById("input_protocol") ? document.getElementById("input_protocol").value : "exam";

        if (isGuestMode()) {
            const trialId = buildGuestTrialPatientId();
            startExamForPatient(trialId, nameInput || 'Khách', yearInput || 'N/A', protocolInput, {
                guestTrial: true,
                consents: defaultConsentsObject(),
            });
            try { showToast('Chế độ Khách — phiên thử tạm, không lưu EMR.'); } catch (x) { /* ignore */ }
            return;
        }

        // [FIX ẨN DANH] handleSessionStart đặt giá trị mặc định vào biến cục bộ
        // nhưng hàm này đọc lại DOM (ô phone/yob trống, name="Ẩn danh") nên từng
        // sinh ID rác UNKNOWN_andanh_NOYOB + payload phone rỗng → rules từ chối.
        // Áp lại đúng logic mặc định ẩn danh tại đây + chặn cứng nếu vẫn thiếu.
        const isAnonRetry = document.getElementById("anonymous-check") ? document.getElementById("anonymous-check").checked : false;
        if (isAnonRetry) {
            if (!nameInput) nameInput = "Ẩn danh";
            if (!yearInput) yearInput = "1900";
            if (!phoneInput) {
                phoneInput = "ANON_" + Math.floor(100000 + Math.random() * 900000).toString();
            }
        }
        if (!phoneInput || !nameInput || !yearInput) {
            showGlobalDialogSafe("Vui lòng nhập đầy đủ Số điện thoại, Họ và Tên, Năm sinh.", { title: 'Thiếu thông tin', type: 'warning' });
            return;
        }
        const consentFlags = readConsentInputs();
        const consents = buildConsentsForPatient(consentFlags);
        const clinicId = getActiveClinicId();
        const patientId = buildPatientId(phoneInput, nameInput, yearInput, clinicId);
        const examOpts = { consents: consents, clinicId: clinicId };

        // [MULTI-TENANT] Tắt cloudEmr → chỉ lưu cục bộ, không gọi Firestore.
        if (hasTenantLayer() && isClinicModeNow() && !isCloudEmrAllowed(consents)) {
            hideModal(getStartExamModal());
            startLocalOnlyExamSession(patientId, nameInput, yearInput, protocolInput, consents);
            return;
        }

        const patientRef = db.collection("Patients").doc(patientId);
        const dataToSave = {
            phone: phoneInput,
            patientName: nameInput,
            yob: yearInput,
            examTimestamp: Date.now(),
            status: "Active",
            protocol: protocolInput
        };
        if (hasTenantLayer()) {
            dataToSave.clinicId = clinicId;
            dataToSave.consents = consents;
        }

        // Đã xác nhận tạo hồ sơ: đóng modal Bắt đầu khám ngay để không nằm đè
        // dialog lỗi/tiến trình và tránh bấm submit lặp trong lúc chờ mạng.
        hideModal(getStartExamModal());

        // [B4] Offline: không chờ mạng, đưa hồ sơ vào Outbox rồi mở phiên ngay.
        if (!isWanOnline()) {
            enqueuePatientForSync(patientId, dataToSave);
            startExamForPatient(patientId, nameInput, yearInput, protocolInput, examOpts);
            try { showToast('📴 Đang offline — hồ sơ xếp hàng, tự đồng bộ khi có mạng.'); } catch (x) { /* ignore */ }
            return;
        }

        try {
            // [B4] set() timeout 4s: mạng chập chờn → chuyển sang Outbox thay vì treo.
            await withPromiseTimeout(patientRef.set(dataToSave), 4000, 'timeout');
            startExamForPatient(patientId, nameInput, yearInput, protocolInput, examOpts);
        } catch (error) {
            // Mất mạng/timeout: KHÔNG chặn bác sĩ — xếp Outbox + mở phiên ngay.
            if (!isAuthOrPermissionError(error)) {
                enqueuePatientForSync(patientId, dataToSave);
                startExamForPatient(patientId, nameInput, yearInput, protocolInput, examOpts);
                try { showToast('📴 Chưa gửi được hồ sơ lên máy chủ — đã xếp hàng đồng bộ.'); } catch (x) { /* ignore */ }
                return;
            }
            console.error("Lỗi tạo hồ sơ:", error);
            const reopenStartModal = () => {
                const modal = getStartExamModal();
                if (modal) showModal(modal);
            };
            const hasGlobalDialog = typeof window.showGlobalDialog === 'function';
            showGlobalDialogSafe(firebaseErrorMessage(error), {
                title: 'Lỗi kết nối',
                type: 'error',
                onClose: reopenStartModal
            });
            if (!hasGlobalDialog) reopenStartModal();
        }
    }

    /** Lỗi do quyền/schema (không phải mạng) — không nên đẩy sang Outbox. */
    function isAuthOrPermissionError(error) {
        const code = String((error && (error.code || error.message)) || '');
        return /permission-denied|unauthenticated|invalid-argument|auth\//i.test(code);
    }

    // Helper: dùng showGlobalDialog nếu có, fallback alert nếu chưa load xong
    function showGlobalDialogSafe(message, options) {
        if (typeof window.showGlobalDialog === 'function') {
            window.showGlobalDialog(message, options);
        } else {
            alert(message);
        }
    }
    // ================================================================
    //  [BƯỚC 4] Chống mất dữ liệu EMR (quota + đồng bộ Firebase)
    // ================================================================

    /** Đếm số lần ghi Firebase đang bay dở (nếu có lời gọi cũ chưa chuyển Outbox). */
    window.__pendingFirestoreWrites = window.__pendingFirestoreWrites || 0;

    /**
     * true khi còn lệnh ghi Firestore đang BAY trong giây hiện tại.
     * [B4] Bản ghi chờ đồng bộ giờ nằm an toàn trong IndexedDB Outbox (bền qua
     * reboot) nên KHÔNG tính là "đang bay" — chỉ cảnh báo khi online + có lệnh
     * ghi thực sự chưa settle. Offline thì không bao giờ chặn đóng phiên.
     */
    window.hasPendingFirestoreWrites = function() {
        if (!isWanOnline()) return false;
        return (window.__pendingFirestoreWrites || 0) > 0;
    };

    /** Nhận diện lỗi hết quota localStorage trên mọi trình duyệt. */
    function isQuotaError(e) {
        if (!e) return false;
        if (e.code === 22 || e.code === 1014) return true;
        if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
        if (typeof e.message === 'string' && /quota|storage.*full|exceed.*storage/i.test(e.message)) return true;
        return false;
    }

    /** Dịch mã lỗi Firebase thành tiếng Việt đúng bản chất (hết tin giả "mất mạng"). */
    function firebaseErrorMessage(err) {
        const code = (err && err.code) || '';
        if (code === 'permission-denied') return 'Máy chủ từ chối ghi (kiểm tra Rules). Dữ liệu vẫn còn nguyên trên máy này — báo quản trị trước khi làm tiếp.';
        if (code === 'unauthenticated' || code.indexOf('auth/') === 0) return 'Chưa đăng nhập được vào máy chủ (Anonymous auth / domain). Dữ liệu vẫn còn trên máy này.';
        if (code === 'unavailable' || code === 'deadline-exceeded' || code === 'cancelled') return 'Mất kết nối máy chủ. Dữ liệu đã lưu tạm trên máy và sẽ thử đồng bộ lại khi có mạng.';
        return 'Không gửi được dữ liệu lên máy chủ (' + (code || 'lỗi không rõ') + '). Dữ liệu vẫn còn trên máy này.';
    }

    /**
     * Ghi EMR có chống mất dữ liệu: hết quota → tự dọn (compact + vacuum)
     * rồi thử lại 1 lần; vẫn rớt thì BÁO TO cho KTV thay vì mất im lặng.
     * @param {string} key - localStorage key
     * @param {string} payload - JSON string
     * @param {boolean} loud - true: thêm dialog (dùng cho chốt phiên khám)
     * @returns {boolean} true = đã ghi chắc
     */
    function persistEmrPayload(key, payload, loud) {
        const attemptWrite = () => {
            try {
                // Khách: chỉ ghi tạm vào sessionStorage ẩn danh, không chạm localStorage EMR.
                if (isGuestMode()) {
                    return setGuestTrialRaw(key, payload) ? true : false;
                }
                // Phòng khám: bắt buộc ghi vào namespace theo clinicId.
                if (hasTenantLayer() && window.TenantStorage &&
                    typeof window.TenantStorage.setItem === 'function') {
                    return window.TenantStorage.setItem(key, payload) === true;
                }
                let ok;
                if (typeof window.SettingsStore !== 'undefined') {
                    ok = window.SettingsStore.set(key, payload);
                } else {
                    localStorage.setItem(key, payload);
                    ok = true;
                }
                return ok !== false;
            } catch (e) {
                return isQuotaError(e) ? 'quota' : false;
            }
        };
        let r = attemptWrite();
        if (r === 'quota' && !window.__emrPruning) {
            window.__emrPruning = true;
            try { if (typeof compactHistory === 'function') compactHistory(); } catch (x) { /* ignore */ }
            try { if (typeof vacuumSessions === 'function') vacuumSessions(); } catch (x) { /* ignore */ }
            window.__emrPruning = false;
            r = attemptWrite();
        }
        if (r !== true) {
            const msg = r === 'quota'
                ? '⚠️ Bộ nhớ máy ĐẦY — không lưu được dữ liệu khám. Hãy xuất PDF/CSV ngay, rồi xóa bớt lịch sử cũ.'
                : '⚠️ Không ghi được dữ liệu xuống máy (' + key + '). Hãy xuất PDF/CSV ngay để giữ kết quả.';
            try { showToast(msg); } catch (x) { /* ignore */ }
            if (loud) {
                try { showGlobalDialogSafe(msg, { title: 'Nguy cơ mất dữ liệu', type: 'error' }); } catch (x) { /* ignore */ }
            }
            return false;
        }
        return true;
    }

    /** Xếp hồ sơ vào hàng chờ (dedupe theo patientId, best-effort). */
    function queuePendingPatientSync(patientId, profile) {
        // [MULTI-TENANT] Hàng đợi legacy không có clinicId/consents → chỉ dùng
        // cho chế độ standalone cũ; phòng khám/khách hiện đại đi qua Outbox.
        if (hasTenantLayer()) return;
        try {
            const raw = localStorage.getItem(PENDING_PATIENT_SYNC_KEY);
            const list = raw ? JSON.parse(raw) : [];
            const arr = Array.isArray(list) ? list : [];
            if (!arr.some(e => e && e.patientId === patientId)) {
                arr.push({ patientId, profile, queuedAt: Date.now() });
                localStorage.setItem(PENDING_PATIENT_SYNC_KEY, JSON.stringify(arr));
            }
        } catch (e) { /* best-effort — không chặn khám */ }
    }

    /**
     * Đẩy hàng chờ lên Firestore: doc chưa có → set (đúng validate Rules:
     * phone/patientName/yob string); đã có → thôi. Rớt mạng/quyền → giữ lại.
     */
    async function flushPendingPatientSync() {
        // [MULTI-TENANT] Không tự đẩy hàng đợi legacy (thiếu clinicId/consents).
        if (hasTenantLayer()) return;
        let list;
        try {
            list = JSON.parse(localStorage.getItem(PENDING_PATIENT_SYNC_KEY) || '[]');
            if (!Array.isArray(list) || list.length === 0) return;
        } catch (e) { return; }
        if (!window.db) return;
        const rest = [];
        for (const item of list) {
            if (!item || !item.patientId) continue;
            try {
                const ref = window.db.collection('Patients').doc(item.patientId);
                const snap = await ref.get();
                if (!snap.exists && item.profile) {
                    await ref.set(item.profile);
                }
            } catch (e) {
                rest.push(item);
            }
        }
        try { localStorage.setItem(PENDING_PATIENT_SYNC_KEY, JSON.stringify(rest)); } catch (e) { /* ignore */ }
        if (rest.length < list.length) {
            try { showToast('🔄 Đã đồng bộ hồ sơ chờ lên máy chủ.'); } catch (x) { /* ignore */ }
        }
    }

    // Expose để KTV/bác sĩ gọi tay từ Console khi cần (F12 → flushPendingPatientSync()).
    window.flushPendingPatientSync = flushPendingPatientSync;
    /**
     * Save current exam session to localStorage for auto-recovery
     */
    function saveSession() {
        if (window.__currentExam) {
            try {
                const payload = JSON.stringify(window.__currentExam);
                persistEmrPayload(SESSION_STORAGE_KEY, payload, false);
            } catch (e) {
                console.warn('Failed to save session to localStorage:', e);
            }
        }
    }

    /**
     * Restore exam session from localStorage on page load/reload
     */
    function restoreSession() {
        try {
            const savedData = getStoredField(SESSION_STORAGE_KEY);
            if (savedData) {
                const exam = JSON.parse(savedData);
                if (exam && exam.patientName && exam.startTime) {
                    window.__currentExam = exam;
                    
                    // Restore UI to "in-exam" state
                    updateExamUI();
                    
                    // Show warning toast
                    showToast(`Đã khôi phục phiên khám: ${exam.patientName}`);

                    // Combo Banner: kích hoạt sau khi khôi phục session thành công
                    updateComboBanner();

                    // G3 Đợt 3: đồng bộ log Tập tại nhà vào EMR ở nền (không chặn khôi phục).
                    triggerHomeEmrSync(exam.patientId || getStoredField('currentPatientId'));
                }
            }

            // [CẢI THIỆN SPLASH + HIỆU NĂNG] Đồng bộ level M1..M12 bằng 1 lần chạy
            // (1 truy vấn Firebase; __levelSyncPending cho Lobby hiện "đang đồng bộ")
            const pid = getStoredField('currentPatientId');
            const examConsents = resolveExamConsents(window.__currentExam);
            const canSyncLevels = !isGuestMode() && isCloudEmrAllowed(examConsents);
            if (canSyncLevels) {
                if (typeof window.syncAllTherapyLevels === 'function') {
                    window.syncAllTherapyLevels(pid);
                } else if (typeof window.syncM12ProgressFromFirebase === 'function') {
                    if (pid) {
                        window.syncM12ProgressFromFirebase(pid, 'M12');
                        window.syncM12ProgressFromFirebase(pid, 'M1');
                        window.syncM12ProgressFromFirebase(pid, 'M2');
                        window.syncM12ProgressFromFirebase(pid, 'M5');
                        window.syncM12ProgressFromFirebase(pid, 'M7');
                        window.syncM12ProgressFromFirebase(pid, 'M8');
                        window.syncM12ProgressFromFirebase(pid, 'M9');
                        window.syncM12ProgressFromFirebase(pid, 'M10');
                        window.syncM12ProgressFromFirebase(pid, 'M11');
                        window.syncM12ProgressFromFirebase(pid, 'M4');
                    }
                }
            }
        } catch (e) {
            console.error('[ExamSessionManager] Failed to restore session:', e);
            removeStoredField(SESSION_STORAGE_KEY);
        }
    }

    // ================================================================
    //  G3 Đợt 3 — Đồng bộ log Tập tại nhà vào EMR ở nền khi mở phiên khám
    //  (không chặn mở phiên; im lặng nếu chưa có đơn/đang offline).
    // ================================================================
    function triggerHomeEmrSync(patientId) {
        try {
            if (!patientId || !isWanOnline()) return;
            if (isGuestMode()) return;
            if (hasTenantLayer() && isClinicModeNow()) {
                const consents = resolveExamConsents(window.__currentExam);
                if (!isCloudEmrAllowed(consents)) return;
            }
            if (window.__homeEmrSyncInFlight && window.__homeEmrSyncInFlight[patientId]) return;
            window.__homeEmrSyncInFlight = window.__homeEmrSyncInFlight || {};
            window.__homeEmrSyncInFlight[patientId] = true;
            const url = new URL('js/home_emr_bridge.js', document.baseURI).href;
            Promise.resolve()
                .then(() => import(url))
                .then((mod) => {
                    if (mod && typeof mod.syncIfLinked === 'function') {
                        return mod.syncIfLinked(patientId);
                    }
                    return null;
                })
                .catch((err) => {
                    console.warn('[HomeEMR] Không đồng bộ được log tại nhà:', err);
                })
                .finally(() => {
                    if (window.__homeEmrSyncInFlight) {
                        delete window.__homeEmrSyncInFlight[patientId];
                    }
                });
        } catch (e) { /* không bao giờ chặn mở phiên khám */ }
    }

    // Start exam
    function startExam(patientName, patientYOB, patientId, options) {
        const opts = options || {};
        // Calculate age from Year of Birth
        const age = patientYOB && !isNaN(parseInt(patientYOB))
            ? (new Date().getFullYear() - parseInt(patientYOB))
            : 'N/A';

        // patientId chuẩn theo format phone_name_yob (KHÔNG chứa timestamp):
        // cùng một bệnh nhân nhập trùng SĐT + Tên + Năm sinh luôn quy về cùng một ID,
        // tránh phân mảnh hồ sơ EMR. Timestamp chỉ được lưu ở thuộc tính riêng startTime.
        const canonicalPatientId = patientId
            || getStoredField('currentPatientId')
            || buildPatientId('UNKNOWN', patientName || '', patientYOB || '');

        // [FIX MẤT DỮ LIỆU] Mở phiên khám mới cho bệnh nhân ĐÃ có lịch sử:
        // phục hồi toàn bộ therapy_records + results từ emr_patient_sessions
        // (append-only store). Trước đây startExam tạo phiên "sạch", và lần
        // addTherapyRecord đầu tiên GHI ĐÈ entry cũ → mất toàn bộ tiến trình
        // tập/khám các phiên trước (banner Combo, biểu đồ, level đều tụt về 0).
        let prevResults = [];
        let prevTherapyRecords = [];
        try {
            const prevSessions = JSON.parse(getStoredField('emr_patient_sessions') || '[]');
            if (Array.isArray(prevSessions)) {
                const prevEntry = prevSessions.find(s => s && s.patientId === canonicalPatientId);
                if (prevEntry) {
                    if (Array.isArray(prevEntry.results)) prevResults = prevEntry.results;
                    if (Array.isArray(prevEntry.therapy_records)) prevTherapyRecords = prevEntry.therapy_records;
                }
            }
        } catch (e) { /* dữ liệu hỏng — chấp nhận phiên mới sạch */ }

        const guestTrial = !!opts.guestTrial || isGuestMode();
        const consents = opts.consents || buildConsentsForPatient(readConsentInputs());
        window.__currentExam = {
            patientName: patientName,
            patientYOB: patientYOB || 'N/A',
            patientAge: age,
            patientId: canonicalPatientId,
            clinicId: opts.clinicId !== undefined ? opts.clinicId : getActiveClinicId(),
            consents: consents,
            isGuestTrial: guestTrial,
            guestTrial: guestTrial,
            startTime: Date.now(),
            results: prevResults.slice(),
            therapy_records: prevTherapyRecords.slice()
        };

        // Auto-save session
        saveSession();

        // Update UI
        updateExamUI();

        // Remote v2.1.0: báo phiên khám mới (KHÔNG kèm PHI) để mirror cập nhật cờ.
        try {
            document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
        } catch (e) { /* ignore */ }

        // Combo Banner: kích hoạt ngay sau khi tạo phiên khám (đã có currentPatientId)
        updateComboBanner();

        // [ĐỒNG BỘ GIAO DIỆN PHÁC ĐỒ]
        // Mỗi lần người bệnh đăng nhập (đã lưu currentProtocol), render lại Lobby
        // để menu Luyện tập luôn đúng bố cục theo Phác đồ vừa chọn.
        if (typeof window.refreshTherapeuticMenu === 'function') {
            window.refreshTherapeuticMenu();
        } else if (typeof window.renderTherapeuticLobby === 'function') {
            const container = document.getElementById('menu-therapeutic');
            if (container) window.renderTherapeuticLobby(container);
        }

        // Enter fullscreen
        enterFullscreen();

        // G3 Đợt 3: tự động kéo log Tập tại nhà vào EMR (chạy nền, không chặn).
        triggerHomeEmrSync(canonicalPatientId);
    }

    // Update exam UI
    function updateExamUI() {
        if (!window.__currentExam) return;

        const startExamBtn = getStartExamBtn();
        const examStatusText = getExamStatusText();

        const statusContainer = document.getElementById('exam-status-container');
        if (statusContainer) {
            statusContainer.style.display = 'flex';
        }

        if (startExamBtn) {
            startExamBtn.style.display = 'none';
        }

        if (examStatusText) {
            const exam = window.__currentExam;
            const name = exam.patientName || 'Bệnh nhân';
            const yob = exam.patientYOB || 'N/A';
            if (exam.isGuestTrial) {
                examStatusText.textContent = `${name} · Chế độ Khách (thử tạm)`;
                if (typeof examStatusText.setAttribute === 'function') {
                    examStatusText.setAttribute('title', 'Chế độ Khách (không lưu EMR) — phiên thử tạm ẩn danh');
                }
            } else {
                examStatusText.textContent = `${name} · SN: ${yob}`;
                if (typeof examStatusText.setAttribute === 'function') {
                    examStatusText.setAttribute('title', `${name} · Năm sinh: ${yob}`);
                }
            }
        }
    }

    // Reset session
    function resetSession() {
        // Save completed exam to history BEFORE clearing
        // Now includes therapy_records — saves if either clinical tests OR therapy data exist
        const hasTests = window.__currentExam && window.__currentExam.results && window.__currentExam.results.length > 0;
        const hasTherapy = window.__currentExam && window.__currentExam.therapy_records && window.__currentExam.therapy_records.length > 0;

        if (!hasTests && !hasTherapy) {
            console.warn('[ExamSessionManager] Chon reset: Phiem kham trong (khong co lam sang hoac thuan luyen).');
        } else {
            // [BƯỚC 4] Lưu rớt (hết quota...) → GIỮ PHIÊN để KTV xuất tay,
            // tuyệt đối không xóa dữ liệu chưa được lưu.
            if (saveToHistory(window.__currentExam) === false) {
                showGlobalDialogSafe('KHÔNG lưu được lịch sử xuống máy (nghi hết bộ nhớ). Phiên khám được GIỮ LẠI — hãy xuất PDF/CSV ngay rồi mới đóng.', { title: 'Nguy cơ mất dữ liệu', type: 'error' });
                return;
            }
        }

        const doClearSession = () => {
        // Exit fullscreen
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(err => {
                console.error('Error exiting fullscreen:', err);
            });
        }

        // Clear exam data
        window.__currentExam = null;

        // Remote v2.1.0: room giữ nguyên qua nhiều bệnh nhân, chỉ cập nhật
        // mirror.hasExamSession=false (KHÔNG kèm PHI).
        try {
            document.dispatchEvent(new CustomEvent('exam:session-ended', { detail: {} }));
        } catch (e) { /* ignore */ }

        // Remove saved session from tenant-aware storage
        try {
            removeStoredField(SESSION_STORAGE_KEY);
        } catch (e) {
            console.warn('Failed to remove session from localStorage:', e);
        }

        // Reset UI
        const startExamBtn = getStartExamBtn();
        const examStatusText = getExamStatusText();
        const statusContainer = document.getElementById('exam-status-container');
        if (statusContainer) {
            statusContainer.style.display = 'none';
        }

        if (startExamBtn) {
            startExamBtn.style.display = 'inline-block';
        }

        if (examStatusText) {
            examStatusText.textContent = '';
            if (typeof examStatusText.removeAttribute === 'function') {
                examStatusText.removeAttribute('title');
            }
        }

        // Combo Banner: làm mới ngay (ẩn banner khi không còn phiên khám)
        updateComboBanner();
        }; // end doClearSession

        // [BƯỚC 4] Còn lệnh ghi đang BAY lên Firebase (online) → hỏi KTV trước
        // khi đóng, tránh tắt trình duyệt ngay làm rớt đồng bộ.
        // [B4] Khi offline, dữ liệu đã nằm an toàn trong IndexedDB Outbox +
        // localStorage → KHÔNG chặn KTV bằng modal, chỉ toast nhẹ số đang chờ.
        if (typeof window.hasPendingFirestoreWrites === 'function' && window.hasPendingFirestoreWrites()) {
            if (typeof window.showGlobalConfirm === 'function') {
                window.showGlobalConfirm('Còn bản ghi đang đồng bộ lên Firebase chưa xong. Đóng ngay có thể làm rớt đồng bộ (dữ liệu local vẫn còn).', {
                    title: 'Đồng bộ chưa xong',
                    confirmText: 'Vẫn đóng phiên',
                    cancelText: 'Chờ đồng bộ',
                    type: 'warning',
                    onConfirm: () => doClearSession()
                });
                return;
            }
        }
        if (!isWanOnline()) {
            try {
                const queue = window.OfflineSyncQueue;
                const stats = (queue && typeof queue.getCachedStats === 'function') ? queue.getCachedStats() : null;
                const pending = stats ? ((stats.pendingCount || 0) + (stats.failedCount || 0)) : 0;
                showToast('Đã lưu trên máy (chờ đồng bộ: ' + pending + ')');
            } catch (e) { /* toast lỗi không được chặn đóng phiên */ }
        }
        doClearSession();
    }

    // Enter fullscreen
    function enterFullscreen() {
        const elem = document.documentElement;
        if (elem.requestFullscreen) {
            elem.requestFullscreen().catch(err => {
                console.error('Error entering fullscreen:', err);
            });
        }
    }

    // Điền sẵn Năm sinh của người bệnh ở lần khám trước (tương tự Họ tên/SĐT)
    function prefillStartExamModal() {
        const startExamModal = getStartExamModal();
        if (!startExamModal) return;
        const yobEl = startExamModal.querySelector('#patient-yob');
        if (!yobEl || yobEl.disabled) return;
        const savedYob = getStoredField('currentPatientYob');
        if (savedYob && !yobEl.value) {
            yobEl.value = savedYob;
        }
    }

    // ================================================================
    //  API nội bộ — module chủ (exam_session_manager.js) gọi qua namespace;
    //  tên + chữ ký công khai cũ (window.hasPendingFirestoreWrites,
    //  window.flushPendingPatientSync) giữ nguyên.
    // ================================================================
    window.ExamSessionFlow = Object.freeze({
        create: create,
        normalizeString: normalizeString,
        buildPatientId: buildPatientId,
        isGuestMode: isGuestMode,
        readConsentInputs: readConsentInputs,
        isWanOnline: isWanOnline,
        withPromiseTimeout: withPromiseTimeout,
        readPatientDocFromCache: readPatientDocFromCache,
        enqueuePatientForSync: enqueuePatientForSync,
        startExamForPatient: startExamForPatient,
        startOfflineExamSession: startOfflineExamSession,
        handleSessionStart: handleSessionStart,
        createNewPatientRecord: createNewPatientRecord,
        isAuthOrPermissionError: isAuthOrPermissionError,
        showGlobalDialogSafe: showGlobalDialogSafe,
        isQuotaError: isQuotaError,
        firebaseErrorMessage: firebaseErrorMessage,
        persistEmrPayload: persistEmrPayload,
        queuePendingPatientSync: queuePendingPatientSync,
        flushPendingPatientSync: flushPendingPatientSync,
        saveSession: saveSession,
        restoreSession: restoreSession,
        startExam: startExam,
        updateExamUI: updateExamUI,
        resetSession: resetSession,
        enterFullscreen: enterFullscreen,
        prefillStartExamModal: prefillStartExamModal
    });

})();
