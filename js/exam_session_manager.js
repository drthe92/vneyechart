/**
 * Exam Session Manager Module
 * Quản lý phiên khám cho ứng dụng nhãn khoa
 * Tác giả: ZooCode AI
 * Phiên bản: 1.0.0
 */

(function() {
    'use strict';

    // LocalStorage key for clinic settings
    const CLINIC_SETTINGS_KEY = 'vision_clinic_settings';

    // LocalStorage key for exam history (EMR History Viewer)
    const EMR_HISTORY_KEY = 'vision_emr_history_v1';

    // LocalStorage key for anaglyph color calibration
    const CALIBRATION_KEY = 'vision_color_calibration';

    // Global calibrated colors (default: soft Red and Cyan for anaglyph)
    window.__anaglyphColors = { red: '#FF4D4D', cyan: '#4DFFFF' };

    // Available test names for manual entry datalist (đồng bộ 27 test hiện hành
    // + tên test_type thực tế + vài tên cũ để báo cáo/EMR cũ vẫn gợi ý đúng).
    const TEST_NAMES_LIST = [
        'ETDRS Distance VA',
        'Snellen Chart',
        'LogMAR Distance VA',
        'Number Chart',
        'Landolt C',
        'HOTV Letters',
        'Tumbling E',
        'Sloan Letters',
        'Lea Symbols Circle',
        'Lea Symbols Heart',
        'Lea Symbols House',
        'Lea Symbols Square',
        'Near LogMAR',
        'Near Lea Symbols',
        'Near N-Point',
        'Auckland LogMAR',
        'Auto Distance VA',
        'Auto Near VA',
        'Auto BCVA (Crowding Eval)',
        'Auto Contrast E',
        'Auto Stereo Random Dot',
        'Astigmatism Dial (Rule of 30)',
        'JCC (Jackson Cross Cylinder)',
        'Astigmatism (JCC Simulation)',
        'Worth 4 Dot',
        'Worth 4 Dot (Xa)',
        'Worth 4 Dot (Gần)',
        'Accommodation & Flipper ±2.00D',
        'Duochrome (Red-Green)',
        'Ishihara Color Test',
        'HRR Color Vision (Screening)',
        'Farnsworth D-15',
        'Pelli-Robson Contrast',
        'Retina Pelli-Robson',
        'Retina Amsler',
        'Amsler Grid (Macular Mapping)',
        'Red Desaturation (Bão hoà màu đỏ)',
        'Neuro OKN',
        'Neuro OKN (Rung giật nhãn cầu quang động)',
        'Schober Heterophoria',
        'Schober_Heterophoria',
        'Dynamic Fusional Vergence',
        'Dynamic Fusional Vergence Manual',
        'Dynamic Fixation Stability',
        'Preferential_Looking_Heidi',
        'Preferential Looking Heidi',
        'Maddox Grid',
        'Crosstalk 3D',
        'Tóm tắt Khúc xạ & Hai mắt',
        'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)',
        'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)'
    ];

    // Manual Entry Modal elements reference
    let manualEntryModal = null;


    // Global exam state
    window.__currentExam = null;

    // DOM Elements (will be initialized)
    let examContainer = null;
    let startExamBtn = null;
    let examStatusText = null;
    let endExamBtn = null;
    let startExamModal = null;
    let endExamModal = null;
    let reportModal = null;
    let printContainer = null;
    let toastContainer = null;

    // ================================================================
    //  Multi-Tenant (Đợt 2): phòng khám / khách / 2 đồng ý
    // ================================================================
    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const GUEST_TRIAL_PREFIX = 'vt.guest.trial.v1.';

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

    function getGuestTrialRaw(key) {
        const ts = window.TenantStorage;
        if (ts && typeof ts.getGuestTrial === 'function') {
            try { return ts.getGuestTrial(key); } catch (e) { /* fallback */ }
        }
        try {
            const ss = (typeof sessionStorage !== 'undefined') ? sessionStorage : window.sessionStorage;
            return ss ? ss.getItem(GUEST_TRIAL_PREFIX + key) : null;
        } catch (e) { return null; }
    }

    function getEmrItem(key) {
        if (isGuestMode()) return getGuestTrialRaw(key);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.getItem === 'function') {
            return window.TenantStorage.getItem(key);
        }
        try {
            if (typeof window.SettingsStore !== 'undefined') return window.SettingsStore.get(key);
            return localStorage.getItem(key);
        } catch (e) { return null; }
    }

    function resolveConsentsForCurrentExam(exam) {
        const ex = exam || window.__currentExam;
        if (ex && ex.consents && typeof ex.consents === 'object') return ex.consents;
        if (isClinicModeNow()) {
            const cm = window.ConsentManager;
            if (cm && typeof cm.getClinicDefaults === 'function') {
                try { return cm.getClinicDefaults(getActiveClinicId()); } catch (e) { /* ignore */ }
            }
            return { cloudEmr: false, researchDeid: false, version: '1.0' };
        }
        if (!hasTenantLayer()) {
            // Legacy standalone: giữ hành vi cũ (không có TenantAuth trong unit test cũ).
            return { cloudEmr: true, researchDeid: false, version: '1.0' };
        }
        return { cloudEmr: false, researchDeid: false, version: '1.0' };
    }

    function canCloudSyncExam(exam) {
        if (isGuestMode()) return false;
        if (!hasTenantLayer()) return true;
        if (!isClinicModeNow()) return false;
        const cid = getActiveClinicId();
        if (!isValidClinicId(cid)) return false;
        const consents = resolveConsentsForCurrentExam(exam);
        return !!(consents && consents.cloudEmr === true);
    }

    function updateConsentCloudNote() {
        const note = document.getElementById('consent-cloud-emr-note');
        const cloudCb = document.getElementById('consent-cloud-emr');
        if (!note) return;
        if (isGuestMode()) {
            note.textContent = 'Chế độ Khách: không lưu hồ sơ bệnh nhân thật lên cloud hay Kho bệnh án.';
        } else if (cloudCb && cloudCb.checked) {
            note.textContent = 'Sẽ đồng bộ hồ sơ và phiên đo lên Firestore theo mã phòng khám đang đăng nhập.';
        } else {
            note.textContent = 'Chỉ lưu trên máy (chưa bật đồng bộ online).';
        }
    }

    function getClinicConsentDefaults() {
        const cid = getActiveClinicId();
        const cm = window.ConsentManager;
        if (cid && cm && typeof cm.getClinicDefaults === 'function') {
            try {
                const d = cm.getClinicDefaults(cid) || {};
                return { cloudEmr: d.cloudEmr === true, researchDeid: d.researchDeid === true };
            } catch (e) { /* ignore */ }
        }
        return { cloudEmr: false, researchDeid: false };
    }

    /** Đưa mặc định đồng ý của phòng khám vào 2 checkbox khi mở modal. */
    function syncConsentCheckboxesFromDefaults(resetTouched) {
        const cloudCb = document.getElementById('consent-cloud-emr');
        const researchCb = document.getElementById('consent-research-deid');
        if (!cloudCb && !researchCb) return;
        if (!hasTenantLayer() || !isClinicModeNow()) {
            if (resetTouched) {
                if (cloudCb && cloudCb.dataset) delete cloudCb.dataset.touched;
                if (researchCb && researchCb.dataset) delete researchCb.dataset.touched;
            }
            return;
        }
        const defs = getClinicConsentDefaults();
        if (cloudCb) {
            if (resetTouched && cloudCb.dataset) delete cloudCb.dataset.touched;
            if (cloudCb.dataset && cloudCb.dataset.touched !== '1') cloudCb.checked = defs.cloudEmr;
        }
        if (researchCb) {
            if (resetTouched && researchCb.dataset) delete researchCb.dataset.touched;
            if (researchCb.dataset && researchCb.dataset.touched !== '1') researchCb.checked = defs.researchDeid;
        }
    }

    function markConsentTouched(el) {
        if (!el) return;
        if (el.dataset) el.dataset.touched = '1';
        updateConsentCloudNote();
    }

    function updateStartExamTenantUI() {
        const badge = document.getElementById('start-exam-tenant-badge');
        const loginBtn = document.getElementById('start-exam-login-btn');
        const cloudCb = document.getElementById('consent-cloud-emr');
        const researchCb = document.getElementById('consent-research-deid');
        const submitBtn = startExamModal
            ? startExamModal.querySelector('.submit-btn')
            : document.querySelector('#start-exam-form .submit-btn');
        if (!hasTenantLayer()) {
            if (badge) badge.textContent = '';
            if (loginBtn) loginBtn.hidden = true;
            if (cloudCb) cloudCb.disabled = false;
            if (researchCb) researchCb.disabled = false;
            updateConsentCloudNote();
            return;
        }
        const ta = window.TenantAuth;
        const mode = (typeof ta.getMode === 'function') ? ta.getMode() : (isClinicModeNow() ? 'clinic' : 'guest');
        const cid = getActiveClinicId();
        if (mode === 'clinic' && cid) {
            if (badge) badge.textContent = 'Phòng khám: ' + cid;
            if (loginBtn) loginBtn.hidden = true;
            if (cloudCb) cloudCb.disabled = false;
            if (researchCb) researchCb.disabled = false;
            if (submitBtn) submitBtn.textContent = 'Bắt đầu khám';
        } else if (mode === 'unclaimed') {
            if (badge) badge.textContent = 'Tài khoản chưa được cấp quyền phòng khám (khóa lưu EMR cloud)';
            if (loginBtn) loginBtn.hidden = false;
            if (cloudCb) { cloudCb.disabled = true; cloudCb.checked = false; }
            if (researchCb) researchCb.disabled = true;
            if (submitBtn) submitBtn.textContent = 'Bắt đầu phiên thử (Khách)';
        } else {
            if (badge) badge.textContent = 'Chế độ Khách (không lưu EMR)';
            if (loginBtn) loginBtn.hidden = false;
            if (cloudCb) { cloudCb.disabled = true; cloudCb.checked = false; }
            if (researchCb) { researchCb.disabled = true; researchCb.checked = false; }
            if (submitBtn) submitBtn.textContent = 'Bắt đầu phiên thử (Khách)';
        }
        updateConsentCloudNote();
    }

    // ================================================================
    //  LUỒNG PHIÊN KHÁM (B8 P10 — thân code ở js/exam_session_flow.js)
    // ================================================================
    // Mở phiên online/offline + Outbox B4, persist/restore EMR, startExam,
    // reset/fullscreen/prefill đã chuyển sang module mới. Tên nội bộ và chữ ký
    // toàn cục cũ (window.hasPendingFirestoreWrites, window.flushPendingPatientSync,
    // window.examSessionManager.*) giữ nguyên; wrapper dưới đây chỉ chuyển tiếp,
    // đồng thời cấp helper/DOM của module chủ qua create().

    /** Helper/DOM của module chủ → exam_session_flow.js (gọi trong createUI). */
    function createExamSessionFlow() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.create !== 'function') {
            console.warn('[ExamSessionFlow] exam_session_flow.js chưa tải');
            return;
        }
        window.ExamSessionFlow.create({
            showModal: showModal,
            hideModal: hideModal,
            showToast: showToast,
            saveToHistory: saveToHistory,
            updateComboBanner: updateComboBanner,
            compactHistory: _compactEmrHistory,
            vacuumSessions: _vacuumEmrSessions,
            // Getter (không phải giá trị): tham chiếu DOM do createUI() gán.
            getStartExamBtn: () => startExamBtn,
            getExamStatusText: () => examStatusText,
            getStartExamModal: () => startExamModal
        });
    }

    /** Chuẩn hóa chuỗi tìm kiếm không dấu (History Viewer dùng chung). */
    function normalizeString(str) {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.normalizeString !== 'function') {
            console.warn('[ExamSessionFlow] exam_session_flow.js chưa tải');
            return '';
        }
        return window.ExamSessionFlow.normalizeString(str);
    }

    /** NetworkMonitor là nguồn sự thật; fallback navigator.onLine. */
    function isWanOnline() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.isWanOnline !== 'function') {
            return navigator.onLine !== false;
        }
        return window.ExamSessionFlow.isWanOnline();
    }

    /** Dịch mã lỗi Firebase sang tiếng Việt (toast khi ghi Sessions thất bại). */
    function firebaseErrorMessage(err) {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.firebaseErrorMessage !== 'function') {
            return 'Không gửi được dữ liệu lên máy chủ. Dữ liệu vẫn còn trên máy này.';
        }
        return window.ExamSessionFlow.firebaseErrorMessage(err);
    }

    /** Dialog an toàn: showGlobalDialog nếu có, fallback alert nếu chưa load xong. */
    function showGlobalDialogSafe(message, options) {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.showGlobalDialogSafe !== 'function') return;
        window.ExamSessionFlow.showGlobalDialogSafe(message, options);
    }

    /** Ghi EMR chống mất dữ liệu (hết quota → dọn rồi thử lại 1 lần). */
    function persistEmrPayload(key, payload, loud) {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.persistEmrPayload !== 'function') {
            console.warn('[ExamSessionFlow] exam_session_flow.js chưa tải');
            return false;
        }
        return window.ExamSessionFlow.persistEmrPayload(key, payload, loud);
    }

    /** Auto-save phiên khám đang mở vào localStorage. */
    function saveSession() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.saveSession !== 'function') return;
        window.ExamSessionFlow.saveSession();
    }

    /** Khôi phục phiên khám từ localStorage khi tải lại trang. */
    function restoreSession() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.restoreSession !== 'function') return;
        window.ExamSessionFlow.restoreSession();
    }

    /** Cập nhật UI trạng thái "đang khám" (navbar). */
    function updateExamUI() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.updateExamUI !== 'function') return;
        window.ExamSessionFlow.updateExamUI();
    }

    /** Đóng phiên: lưu lịch sử trước, rồi xóa phiên + thoát fullscreen. */
    function resetSession() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.resetSession !== 'function') return;
        window.ExamSessionFlow.resetSession();
    }

    /** Submit form "Bắt đầu khám" (bind trong createStartExamModal). */
    function handleSessionStart(event) {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.handleSessionStart !== 'function') return;
        return window.ExamSessionFlow.handleSessionStart(event);
    }

    /** Điền sẵn Năm sinh của người bệnh ở lần khám trước. */
    function prefillStartExamModal() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.prefillStartExamModal !== 'function') return;
        window.ExamSessionFlow.prefillStartExamModal();
    }

    /** Đẩy hồ sơ tạo khi offline (lưới an toàn khi Outbox chưa sẵn sàng). */
    function flushPendingPatientSync() {
        if (!window.ExamSessionFlow || typeof window.ExamSessionFlow.flushPendingPatientSync !== 'function') return;
        return window.ExamSessionFlow.flushPendingPatientSync();
    }

    function init() {
        // Tự phục hồi cấu hình nếu localStorage bị trình duyệt xóa (đóng/khởi động lại)
        if (typeof window.SettingsStore !== 'undefined') {
            window.SettingsStore.heal();
        }
        loadColorCalibration();
        createUI();
        try {
            if (window.TenantAuth && typeof window.TenantAuth.subscribe === 'function' && !window.__tenantStartExamSubscribed) {
                window.__tenantStartExamSubscribed = true;
                window.TenantAuth.subscribe(function onTenantChange() {
                    try { updateStartExamTenantUI(); } catch (e) { /* ignore */ }
                });
            }
            updateStartExamTenantUI();
        } catch (e) { /* ignore */ }
        bindEvents();
        setupVisionTestListener();
        setupGlobalHotkey();
        // [CẢI THIỆN DỌN DỮ LIỆU CŨ] Nén EMR History phình (snapshot cũ merged) + vacuum
        // emr_patient_sessions (records therapy > 90 ngày → summary) để bền dung lượng
        _compactEmrHistory();
        _vacuumEmrSessions();
        restoreSession();

        // [B4] Khởi động Outbox IndexedDB: migrate hàng đợi localStorage cũ,
        // tự flush, và nối sự kiện mạng để xả ngay khi có mạng lại.
        try {
            if (window.OfflineSyncQueue && typeof window.OfflineSyncQueue.init === 'function') {
                window.OfflineSyncQueue.init();
            }
        } catch (e) { /* ignore */ }
        try {
            window.addEventListener('network:online', () => {
                try {
                    if (window.OfflineSyncQueue && typeof window.OfflineSyncQueue.flush === 'function') {
                        window.OfflineSyncQueue.flush();
                    }
                } catch (x) { /* ignore */ }
            });
        } catch (e) { /* ignore */ }

        // [BƯỚC 4+] Đẩy hồ sơ tạo khi offline + tự thử lại mỗi khi có mạng.
        // (Legacy localStorage; OfflineSyncQueue.init() đã migrate khóa cũ nên
        // lời gọi này chỉ còn là lưới an toàn nếu module Outbox không tải được.)
        try { flushPendingPatientSync(); } catch (e) { /* ignore */ }
        try {
            window.addEventListener('online', () => { flushPendingPatientSync(); });
            // DevTools gạt Offline đôi khi không nổ event 'online' → xả thêm khi tab hiện lại.
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) flushPendingPatientSync();
            });
        } catch (e) { /* ignore */ }

        // Combo Test Banner: render ngay khi khởi động (nếu đã có bệnh nhân)
        if (document.getElementById('amblyopia-combo-banner')) {
            updateComboBanner();
        }
    }

    /**
     * Load color calibration from localStorage and apply to CSS variables
     */
    function loadColorCalibration() {
        try {
            const data = (typeof window.SettingsStore !== 'undefined')
                ? window.SettingsStore.get(CALIBRATION_KEY)
                : localStorage.getItem(CALIBRATION_KEY);
            if (data) {
                const calibrated = JSON.parse(data);
                if (calibrated.red) {
                    window.__anaglyphColors.red = calibrated.red;
                }
                if (calibrated.cyan) {
                    window.__anaglyphColors.cyan = calibrated.cyan;
                }
            }
        } catch (e) {
            console.error('[ColorCalibration] Failed to load calibration:', e);
        }

        // Apply to CSS custom properties
        document.documentElement.style.setProperty('--calibrated-red', window.__anaglyphColors.red);
        document.documentElement.style.setProperty('--calibrated-cyan', window.__anaglyphColors.cyan);
    }

    // Create all UI elements
    function createUI() {
        // Create exam container in navbar
        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader) {
            console.error('Navbar header not found');
            return;
        }

        // Create exam session container
        examContainer = document.createElement('div');
        examContainer.id = 'exam-session-container';
        examContainer.className = 'exam-session-container';

        // Start Exam Button
        startExamBtn = document.createElement('button');
        startExamBtn.id = 'start-exam-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js (updateMenuFocus)
        startExamBtn.className = 'exam-btn start-exam-btn nav-btn vt-btn vt-btn--primary';
        startExamBtn.innerHTML = 'Bắt đầu khám';
        examContainer.appendChild(startExamBtn);

        // Exam status (hidden by default)
        const statusContainer = document.createElement('div');
        statusContainer.id = 'exam-status-container';
        statusContainer.className = 'exam-status-container';
        statusContainer.style.display = 'none';

        examStatusText = document.createElement('span');
        examStatusText.id = 'exam-status-text';
        examStatusText.className = 'exam-status-text';
        statusContainer.appendChild(examStatusText);

        endExamBtn = document.createElement('button');
        endExamBtn.id = 'end-exam-btn';
        // nav-btn: nút này thay thế start-exam-btn khi phiên khám đang chạy,
        // cũng cần tham gia điều hướng bàn phím 2D
        endExamBtn.className = 'exam-btn end-exam-btn nav-btn vt-btn vt-btn--danger';
        endExamBtn.innerHTML = 'Kết thúc khám';
        endExamBtn.setAttribute('title', 'Kết thúc khám');
        statusContainer.appendChild(endExamBtn);

        examContainer.appendChild(statusContainer);

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình (về phía cuối header).
        // Neo vào #sidebar-title để giữ đúng thứ tự: khám → cài đặt → lịch sử → biểu đồ.
        navbarHeader.insertBefore(examContainer, navbarHeader.querySelector('#sidebar-title'));

        // G3 Đợt 1: nút Tập tại nhà (trước #sidebar-title, tham gia điều hướng 2D).
        createHomeTherapyButton();

        // Create Start Exam Modal
        createStartExamModal();

        // Create End Exam Modal
        createEndExamModal();

        // Create Report Modal
        createReportModal();

        // Create Print Container
        createPrintContainer();

        // Create Toast Container
        createToastContainer();

        // Create Manual Entry Modal
        createManualEntryModal();

        // Create Clinical Interpretation module (defensive - wrapped in try/catch)
        try {
            createClinicalInterpretation();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Clinical Interpretation module:', e);
        }

        // Create Clinic Settings UI (defensive - wrapped in try/catch)
        try {
            createClinicSettingsUI();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Clinic Settings UI:', e);
        }

        // Create Clinical Report module (defensive - wrapped in try/catch)
        try {
            createClinicalReport();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Clinical Report module:', e);
        }

        // Create History Viewer UI (defensive - wrapped in try/catch)
        try {
            createHistoryViewerUI();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create History Viewer UI:', e);
        }

        // Create EMR Record Builder module (B8 P9 - defensive)
        try {
            createEmrRecordBuilder();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create EMR Record Builder module:', e);
        }

        // Create Combo Banner module (defensive - wrapped in try/catch)
        try {
            createComboBannerModule();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Combo Banner module:', e);
        }

        // Wire luồng phiên khám (B8 P10 - defensive): cấp helper/DOM của module
        // chủ cho exam_session_flow.js trước khi init() gọi restoreSession().
        try {
            createExamSessionFlow();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Exam Session Flow module:', e);
        }
    }


    // G3 Đợt 1: nút "Tập tại nhà" trên header phòng khám + hook mở modal kê đơn.
    function createHomeTherapyButton() {
        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader || document.getElementById('home-therapy-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'home-therapy-btn';
        btn.type = 'button';
        btn.className = 'nav-btn vt-btn';
        btn.setAttribute('aria-label', 'Tập tại nhà');
        btn.setAttribute('title', 'Tập tại nhà có giám sát (kê đơn / theo dõi)');
        btn.dataset.nav = 'home-therapy';
        btn.dataset.test = 'home-therapy-btn';
        btn.innerHTML = `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                <path d="M3 10.5L12 3l9 7.5"></path>
                <path d="M5 9.5V21h14V9.5"></path>
                <path d="M9.5 21v-6h5v6"></path>
            </svg>
            <span class="home-badge" id="home-therapy-badge" hidden aria-live="polite"></span>`;
        btn.addEventListener('click', openHomeTherapyPrescribe);
        const titleEl = navbarHeader.querySelector('#sidebar-title');
        navbarHeader.insertBefore(btn, titleEl);
    }

    function openHomeTherapyPrescribe() {
        const patientId = getEmrItem('currentPatientId') || '';
        const launch = (api) => {
            const fn = api && (api.openHomePrescribeModal || api.open);
            if (typeof fn === 'function') {
                fn({ patientId });
            } else {
                console.warn('[Home] Không tìm thấy API modal kê đơn Tập tại nhà.');
            }
        };
        if (window.HomePrescribeUI) {
            launch(window.HomePrescribeUI);
            return;
        }
        // Nạp động để không ảnh hưởng boot phòng khám.
        try {
            const url = new URL('js/home_prescribe_ui.js', document.baseURI).href;
            import(url)
                .then((mod) => launch(mod))
                .catch((err) => {
                    console.error('[Home] Không tải được home_prescribe_ui.js:', err);
                    showToast('Không tải được giao diện Tập tại nhà.');
                });
        } catch (err) {
            console.error('[Home] Lỗi nạp động home_prescribe_ui.js:', err);
        }
    }
    window.openHomeTherapyPrescribe = openHomeTherapyPrescribe;

    // Create Start Exam Modal
    function createStartExamModal() {
        startExamModal = document.createElement('div');
        startExamModal.id = 'start-exam-modal';
        startExamModal.className = 'exam-modal';
        startExamModal.innerHTML = `
            <div class="exam-modal-content">
                <div class="exam-modal-header">
                    <h3>Bắt đầu phiên khám</h3>
                    <button class="exam-modal-close">&times;</button>
                </div>
                <div class="exam-modal-body">
                    <form id="start-exam-form" novalidate>
                        <div id="start-exam-tenant-badge" data-test="start-exam-tenant-badge" style="margin-bottom:10px;padding:8px 10px;border-radius:6px;background:rgba(255,255,255,0.06);font-size:0.9rem;"></div>
                        <div class="form-group">
                            <label for="patient-name">Họ và Tên:</label>
                            <input type="text" id="patient-name" name="patient-name" placeholder="VD: Nguyễn Văn B" autofocus>
                        </div>
                        <div class="form-group">
                            <label for="input_phone">Số điện thoại:</label>
                            <input type="text" id="input_phone" name="input_phone" placeholder="Nhập số điện thoại" style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #ccc; box-sizing: border-box;">
                        </div>
                        <div class="form-group">
                            <label for="patient-yob">Năm sinh:</label>
                            <input type="number" id="patient-yob" name="patient-yob" min="1900" max="2099" placeholder="VD: 1990">
                        </div>
                        <div class="form-group" style="margin-top: 10px;">
                            <label for="input_protocol">Phác đồ điều trị:</label>
                            <select id="input_protocol" style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid #ccc; box-sizing: border-box;">
                                <option value="exam" selected>Test thị giác</option>
                                <option value="amblyopia">Nhược thị</option>
                                <option value="strabismus_postop">Hậu phẫu Lác (Không bịt mắt)</option>
                            </select>
                        </div>
                        <div class="form-group checkbox-group">
                            <label>
                                <input type="checkbox" id="anonymous-check">
                                <span>Khám ẩn danh</span>
                            </label>
                        </div>
                        <div class="form-group consent-group" style="margin-top:12px;">
                            <label style="display:flex;align-items:flex-start;gap:8px;">
                                <input type="checkbox" id="consent-cloud-emr" data-test="consent-cloud-emr">
                                <span>Lưu hồ sơ bệnh nhân trực tuyến (Cloud EMR Sync)</span>
                            </label>
                            <label style="display:flex;align-items:flex-start;gap:8px;margin-top:6px;">
                                <input type="checkbox" id="consent-research-deid" data-test="consent-research-deid">
                                <span>Chia sẻ dữ liệu ẩn danh cho nghiên cứu khoa học (tùy chọn, độc lập)</span>
                            </label>
                            <div id="consent-cloud-emr-note" style="font-size:0.8rem;opacity:0.85;margin-top:4px;">Chỉ lưu trên máy (chưa bật đồng bộ online).</div>
                            <button type="button" id="start-exam-login-btn" data-test="start-exam-login-btn" class="vt-btn vt-btn--secondary" style="margin-top:6px;display:none;">Đăng nhập phòng khám để lưu EMR</button>
                        </div>
                        <div class="form-actions">
                            <button type="submit" class="exam-btn submit-btn">Bắt đầu khám</button>
                            <button type="button" class="exam-btn cancel-btn">Hủy</button>
                        </div>
                    </form>
                </div>
            </div>
        `;
        document.body.appendChild(startExamModal);

        // Put modal in Safe Zone - protect Tab, Space keys from global hotkey conflict
        allowTypingInModal(startExamModal);

        // Bind modal events
        const closeBtn = startExamModal.querySelector('.exam-modal-close');
        const cancelBtn = startExamModal.querySelector('.cancel-btn');
        const form = startExamModal.querySelector('#start-exam-form');
        const anonymousCheck = startExamModal.querySelector('#anonymous-check');
        const nameInput = startExamModal.querySelector('#patient-name');
        const phoneInput = startExamModal.querySelector('#input_phone');
        const yobInput = startExamModal.querySelector('#patient-yob');
        const submitBtn = startExamModal.querySelector('.submit-btn');
        const cloudConsentCheck = startExamModal.querySelector('#consent-cloud-emr');
        const researchConsentCheck = startExamModal.querySelector('#consent-research-deid');
        const loginBtn = startExamModal.querySelector('#start-exam-login-btn');

        closeBtn.addEventListener('click', () => hideModal(startExamModal));
        cancelBtn.addEventListener('click', () => hideModal(startExamModal));

        if (cloudConsentCheck) cloudConsentCheck.addEventListener('change', () => markConsentTouched(cloudConsentCheck));
        if (researchConsentCheck) researchConsentCheck.addEventListener('change', () => markConsentTouched(researchConsentCheck));
        if (loginBtn) {
            loginBtn.addEventListener('click', function() {
                hideModal(startExamModal);
                if (window.TenantAuthUI && typeof window.TenantAuthUI.open === 'function') {
                    window.TenantAuthUI.open();
                }
            });
        }

        // Anonymous checkbox logic: disable patient-yob when checked
        anonymousCheck.addEventListener('change', function() {
            if (this.checked) {
                nameInput.value = 'Ẩn danh';
                yobInput.value = '';
                nameInput.disabled = true;
                yobInput.disabled = true;
            } else {
                nameInput.value = '';
                yobInput.value = '';
                nameInput.disabled = false;
                yobInput.disabled = false;
            }
        });

        form.addEventListener('submit', handleSessionStart);

        // Close on backdrop click
        startExamModal.addEventListener('click', function(e) {
            if (e.target === startExamModal) {
                hideModal(startExamModal);
            }
        });

        syncConsentCheckboxesFromDefaults(true);
        updateStartExamTenantUI();
    }

    // Create End Exam Modal
    function createEndExamModal() {
        endExamModal = document.createElement('div');
        endExamModal.id = 'end-exam-modal';
        endExamModal.className = 'exam-modal';
        endExamModal.setAttribute('role', 'dialog');
        endExamModal.setAttribute('aria-modal', 'true');
        endExamModal.innerHTML = `
            <div class="exam-modal-content">
                <div class="exam-modal-header">
                    <h3>Kết thúc phiên khám</h3>
                    <button class="exam-modal-close">&times;</button>
                </div>
                <div class="exam-modal-body">
                    <p>Bạn muốn thực hiện hành động nào?</p>
                    <div class="form-actions">
                        <button type="button" class="exam-btn print-btn vt-btn vt-btn--primary" id="print-report-btn">In Hồ Sơ</button>
                        <button type="button" class="exam-btn export-pdf-btn vt-btn vt-btn--secondary" id="btn-export-pdf">Xuất PDF</button>
                        <button type="button" class="exam-btn view-btn vt-btn vt-btn--secondary" id="view-results-btn">Chỉ xem kết quả</button>
                        <button type="button" class="exam-btn rsum-shortcut-btn vt-btn vt-btn--secondary" id="end-exam-rsum-btn" data-test="end-exam-rsum-btn" title="Mở biểu mẫu Tóm tắt Khúc xạ & Hai mắt (EMR)">📝 Tóm tắt Khúc xạ</button>
                        <button type="button" class="exam-btn cancel-btn vt-btn vt-btn--ghost">Hủy</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(endExamModal);

        // Bind events
        const closeBtn = endExamModal.querySelector('.exam-modal-close');
        const cancelBtn = endExamModal.querySelector('.cancel-btn');
        const printBtn = endExamModal.querySelector('#print-report-btn');
        const exportPdfBtn = endExamModal.querySelector('#btn-export-pdf');
        const viewBtn = endExamModal.querySelector('#view-results-btn');
        const rsumBtn = endExamModal.querySelector('#end-exam-rsum-btn');

        closeBtn.addEventListener('click', () => hideModal(endExamModal));
        cancelBtn.addEventListener('click', () => hideModal(endExamModal));

        printBtn.addEventListener('click', function() {
            hideModal(endExamModal);
            printReport();
        });

        exportPdfBtn.addEventListener('click', function() {
            hideModal(endExamModal);
            exportPDF();
        });

        viewBtn.addEventListener('click', function() {
            hideModal(endExamModal);
            showReportModal();
        });

        if (rsumBtn) {
            rsumBtn.addEventListener('click', function() {
                hideModal(endExamModal);
                const menuItem = document.querySelector('.menu-item[data-test="emr-refraction-summary"]');
                if (menuItem && typeof menuItem.click === 'function') menuItem.click();
            });
        }

        // Close on backdrop click
        endExamModal.addEventListener('click', function(e) {
            if (e.target === endExamModal) {
                hideModal(endExamModal);
            }
        });
    }

    /**
     * [ĐÃ VÔ HIỆU HÓA] Trước đây hàm này nạp khối tổng hợp Thị lực Nhìn Xa / Nhìn Gần
     * (màu xanh) vào Modal Kết thúc khám. Theo yêu cầu mới, kết quả thị lực Xa/Gần
     * được đưa về định dạng bảng tiêu chuẩn (.results-table) trong Báo cáo EMR,
     * không còn khối UI ngoại lệ. Giữ lại hàm để tránh lỗi tham chiếu ngược.
     */
    function populateEndExamVisionSummary() {
        /* no-op: UI ngoại lệ đã bị gỡ bỏ */
        return;
    }

    // Create Report Modal
    function createReportModal() {
        reportModal = document.createElement('div');
        reportModal.id = 'report-modal';
        reportModal.className = 'exam-modal';
        reportModal.setAttribute('role', 'dialog');
        reportModal.setAttribute('aria-modal', 'true');
        reportModal.innerHTML = `
            <div class="exam-modal-content report-modal-content">
                <div class="exam-modal-header">
                    <h3>Kết quả phiên khám</h3>
                    <button class="exam-modal-close">&times;</button>
                </div>
                <div class="exam-modal-body">
                    <div id="report-content"></div>
                    <div class="form-actions">
                        <button type="button" class="exam-btn reset-btn" id="reset-session-btn">Đóng và Reset Phiên</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(reportModal);

        // Bind events
        const closeBtn = reportModal.querySelector('.exam-modal-close');
        const resetBtn = reportModal.querySelector('#reset-session-btn');

        closeBtn.addEventListener('click', function() {
            hideModal(reportModal);
            resetSession();
        });

        resetBtn.addEventListener('click', function() {
            hideModal(reportModal);
            resetSession();
        });

        // Close on backdrop click
        reportModal.addEventListener('click', function(e) {
            if (e.target === reportModal) {
                hideModal(reportModal);
                resetSession();
            }
        });
    }

    // Create Print Container
    function createPrintContainer() {
        printContainer = document.createElement('div');
        printContainer.id = 'print-report-container';
        printContainer.className = 'print-report-container';
        printContainer.style.display = 'none';
        document.body.appendChild(printContainer);
    }

    // ===== CLINICAL INTERPRETATION (B8 P6 — thân code ở js/clinical_interpretation.js) =====
    // Giữ nguyên tên nội bộ + chữ ký công khai; hai hàm thuần và toàn bộ ngưỡng/
    // câu chữ nhận định nằm ở module mới. escapeHtml của module này được truyền
    // vào create() để HTML báo cáo y hệt bản gốc.
    function createClinicalInterpretation() {
        if (!window.ClinicalInterpretation || typeof window.ClinicalInterpretation.create !== 'function') {
            console.warn('[ClinicalInterpretation] clinical_interpretation.js chưa tải');
            return;
        }
        window.ClinicalInterpretation.create({ escapeHtml: escapeHtml });
    }

    function formatClinicalMetrics(metrics) {
        if (!window.ClinicalInterpretation || typeof window.ClinicalInterpretation.formatClinicalMetrics !== 'function') {
            console.warn('[ClinicalInterpretation] clinical_interpretation.js chưa tải');
            return 'N/A';
        }
        return window.ClinicalInterpretation.formatClinicalMetrics(metrics);
    }

    function getClinicalInterpretation(result) {
        if (!window.ClinicalInterpretation || typeof window.ClinicalInterpretation.getClinicalInterpretation !== 'function') {
            console.warn('[ClinicalInterpretation] clinical_interpretation.js chưa tải');
            return '—';
        }
        return window.ClinicalInterpretation.getClinicalInterpretation(result);
    }

    /**
     * Global function to refresh all active test views with new anaglyph colors.
     * Called after saveClinicSettings() updates window.__anaglyphColors.
     * Chỉ gọi hook thật của module đang có (không còn tham chiếu biến toàn
     * cục cũ không tồn tại).
     */
    window.refreshTestViews = function() {
        // Dynamic Vergence: cập nhật màu 2 lớp anaglyph theo cài đặt mới.
        const dvMod = (typeof window.__getTestModule === 'function')
            ? window.__getTestModule('dynamic-vergence') : null;
        if (dvMod && typeof dvMod.refreshColors === 'function') {
            dvMod.refreshColors();
        }

        // Module đang mở có hook refreshColors riêng → dùng luôn.
        const state = window.__state;
        const currentId = state && state.currentTest;
        if (currentId && currentId !== 'dynamic-vergence' && typeof window.__getTestModule === 'function') {
            const mod = window.__getTestModule(currentId);
            if (mod && typeof mod.refreshColors === 'function') {
                mod.refreshColors();
            }
        }
    };

    // ===== CLINICAL REPORT (B8 P5 — thân code ở js/clinical_report.js) =====
    // Giữ nguyên tên nội bộ + chữ ký công khai; HTML báo cáo Phần I, modal xem
    // kết quả, in và xuất PDF nằm ở module mới. Helper modal/toast, reset phiên
    // và nhận định lâm sàng của module này được truyền vào create().
    function createClinicalReport() {
        if (!window.ClinicalReport || typeof window.ClinicalReport.create !== 'function') {
            console.warn('[ClinicalReport] clinical_report.js chưa tải');
            return;
        }
        window.ClinicalReport.create({
            reportModal: reportModal,
            printContainer: printContainer,
            showModal: showModal,
            hideModal: hideModal,
            showToast: showToast,
            resetSession: resetSession,
            escapeHtml: escapeHtml,
            getClinicalInterpretation: getClinicalInterpretation,
            formatClinicalMetrics: formatClinicalMetrics,
            generateClinicHeaderHTML: generateClinicHeaderHTML,
            tsMs: _tsMs
        });
    }

    function generateReportHTML(isPrintMode, examData = null) {
        if (!window.ClinicalReport || typeof window.ClinicalReport.generateReportHTML !== 'function') {
            console.warn('[ClinicalReport] clinical_report.js chưa tải');
            return '';
        }
        return window.ClinicalReport.generateReportHTML(isPrintMode, examData);
    }

    function showReportModal(examData = null, isFromHistory = false) {
        if (!window.ClinicalReport || typeof window.ClinicalReport.showReportModal !== 'function') {
            console.warn('[ClinicalReport] clinical_report.js chưa tải');
            return;
        }
        window.ClinicalReport.showReportModal(examData, isFromHistory);
    }

    function printReport() {
        if (!window.ClinicalReport || typeof window.ClinicalReport.printReport !== 'function') {
            console.warn('[ClinicalReport] clinical_report.js chưa tải');
            return;
        }
        window.ClinicalReport.printReport();
    }

    function exportPDF(examData = null) {
        if (!window.ClinicalReport || typeof window.ClinicalReport.exportPDF !== 'function') {
            console.warn('[ClinicalReport] clinical_report.js chưa tải');
            return;
        }
        window.ClinicalReport.exportPDF(examData);
    }

    // Create Toast Container
    function createToastContainer() {
        toastContainer = document.createElement('div');
        toastContainer.id = 'toast-container';
        toastContainer.className = 'toast-container';
        // A11y: công bố nội dung toast cho screen reader
        toastContainer.setAttribute('aria-live', 'polite');
        toastContainer.setAttribute('role', 'status');
        document.body.appendChild(toastContainer);
    }

    // Create Manual Entry Modal
    function createManualEntryModal() {
        // Build datalist options from TEST_NAMES_LIST
        const datalistOptions = TEST_NAMES_LIST.map(name => `<option value="${name}">`).join('\n            ');

        manualEntryModal = document.createElement('div');
        manualEntryModal.id = 'manual-entry-modal';
        manualEntryModal.className = 'exam-modal';
        manualEntryModal.setAttribute('role', 'dialog');
        manualEntryModal.setAttribute('aria-modal', 'true');
        manualEntryModal.innerHTML = `
            <div class="exam-modal-content manual-entry-modal-content">
                <div class="exam-modal-header">
                    <h3>Ghi Nhận Kết Quả Lâm Sàng</h3>
                    <button class="exam-modal-close" type="button" tabindex="0">&times;</button>
                </div>
                <div class="exam-modal-body">
                    <form id="manual-entry-form" class="manual-entry-form" novalidate>
                        <div class="form-row">
                            <div class="form-col">
                                <div class="form-group">
                                    <label for="manual-test-name">Tên bài test / Khám chức năng:</label>
                                    <input type="text" id="manual-test-name" list="test-names-list" placeholder="Nhập hoặc chọn tên bài test..." required autocomplete="off" tabindex="0">
                                    <datalist id="test-names-list">
                                        ${datalistOptions}
                                    </datalist>
                                </div>
                            </div>
                            <div class="form-col">
                                <div class="form-group">
                                    <label>Kết quả / Thông số:</label>
                                    <div class="result-input-group">
                                        <div class="result-input-row">
                                            <span class="eye-label">Mắt phải (OD):</span>
                                            <textarea id="manual-result-od" rows="1" placeholder="VD: 20/20, PLANO..." maxlength="200" tabindex="0"></textarea>
                                        </div>
                                        <div class="result-input-row">
                                            <span class="eye-label">Mắt trái (OS):</span>
                                            <textarea id="manual-result-os" rows="1" placeholder="VD: 20/25, -0.50D..." maxlength="200" tabindex="0"></textarea>
                                        </div>
                                        <div class="result-input-row">
                                            <span class="eye-label">Khác:</span>
                                            <textarea id="manual-result-other" rows="1" placeholder="Ghi chú thêm (tự do)..." maxlength="500" tabindex="0"></textarea>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="form-actions">
                            <button type="submit" class="exam-btn submit-btn-gradient" tabindex="0">Lưu & Ghi nhận</button>
                            <button type="button" class="exam-btn cancel-btn" id="manual-entry-cancel" tabindex="0">Hủy</button>
                        </div>
                    </form>
                </div>
            </div>
        `;
        document.body.appendChild(manualEntryModal);

        // Bind modal events
        const closeBtn = manualEntryModal.querySelector('.exam-modal-close');
        const cancelBtn = manualEntryModal.querySelector('#manual-entry-cancel');
        const form = manualEntryModal.querySelector('#manual-entry-form');

        closeBtn.addEventListener('click', () => hideModal(manualEntryModal));
        cancelBtn.addEventListener('click', () => {
            hideModal(manualEntryModal);
            resetManualEntryForm();
        });

        form.addEventListener('submit', handleManualEntrySubmit);

        // Close on backdrop click (only when clicking the overlay, not content)
        manualEntryModal.addEventListener('click', function(e) {
            if (e.target === manualEntryModal) {
                hideModal(manualEntryModal);
                resetManualEntryForm();
            }
        });

        // Protect form inputs from global hotkey listeners
        allowTypingInModal(manualEntryModal);
    }

    // Handle FAB click event
    function handleManualSaveFabClick() {
        if (!window.__currentExam) {
            showToast('Vui lòng bấm \'Bắt đầu khám\' trước khi lưu kết quả');
            return;
        }

        // Try to auto-detect module and save
        const autoSaved = tryAutoDetectAndSave();
        if (!autoSaved) {
            // The shared modal utility handles focus after opening.
            showModal(manualEntryModal);
        }
    }

    // Try to auto-detect current module and trigger its internal save.
    // Chỉ gọi hook thật (module registry); đã xóa các nhánh chết trỏ tới
    // biến toàn cục cũ không tồn tại.
    function tryAutoDetectAndSave() {
        // Check for Dynamic Vergence (module thật: #dv-sidebar + saveResults)
        const dvSidebar = document.getElementById('dv-sidebar');
        if (dvSidebar && dvSidebar.isConnected) {
            const dvMod = (typeof window.__getTestModule === 'function')
                ? window.__getTestModule('dynamic-vergence') : null;
            if (dvMod && typeof dvMod.saveResults === 'function') {
                return dvMod.saveResults() === true;
            }
        }

        // Fallback: module đang active có saveResults() (vd JCC).
        const state = window.__state;
        const currentId = state && state.currentTest;
        if (currentId && typeof window.__getTestModule === 'function') {
            const mod = window.__getTestModule(currentId);
            if (mod && typeof mod.saveResults === 'function') {
                return mod.saveResults() === true;
            }
        }

        // No matching module detected
        return false;
    }

    // Handle manual entry form submit
    function handleManualEntrySubmit(e) {
        e.preventDefault();

        const testNameInput = document.getElementById('manual-test-name');
        const resultOD = document.getElementById('manual-result-od');
        const resultOS = document.getElementById('manual-result-os');
        const resultOther = document.getElementById('manual-result-other');

        const testNameValue = testNameInput.value.trim();
        const odValue = resultOD.value.trim();
        const osValue = resultOS.value.trim();
        const otherValue = resultOther.value.trim();

        // Validate: at least one right-side input must be filled
        if (!odValue && !osValue && !otherValue) {
            showToast('Vui lòng điền ít nhất một trường kết quả (Mắt phải, Mắt trái, hoặc Khác)');
            return;
        }

        // Build clinical_metrics object
        const clinicalMetrics = {};
        if (odValue) clinicalMetrics['OD (Mắt phải)'] = odValue;
        if (osValue) clinicalMetrics['OS (Mắt trái)'] = osValue;
        if (otherValue) clinicalMetrics['Khác'] = otherValue;

        // Create payload
        const payload = {
            test_type: testNameValue,
            is_manual_entry: true,
            clinical_metrics: clinicalMetrics
        };

        // Dispatch visionTestCompleted event
        const event = new CustomEvent('visionTestCompleted', {
            detail: payload,
            bubbles: true
        });
        document.dispatchEvent(event);

        // Close modal
        hideModal(manualEntryModal);

        // Show toast notification
        showToast(`Đã lưu kết quả ${testNameValue}`);

        // Play beep sound if available
        if (typeof playBeepSound === 'function') {
            playBeepSound();
        }

        // Reset form
        resetManualEntryForm();
    }

    // Reset manual entry form fields
    function resetManualEntryForm() {
        const testNameInput = document.getElementById('manual-test-name');
        const resultOD = document.getElementById('manual-result-od');
        const resultOS = document.getElementById('manual-result-os');
        const resultOther = document.getElementById('manual-result-other');

        if (testNameInput) testNameInput.value = '';
        if (resultOD) resultOD.value = '';
        if (resultOS) resultOS.value = '';
        if (resultOther) resultOther.value = '';
    }

    // Bind event listeners
    function bindEvents() {
        if (startExamBtn) {
            startExamBtn.addEventListener('click', (e) => {
                e.preventDefault();
                prefillStartExamModal();
                syncConsentCheckboxesFromDefaults(true);
                updateStartExamTenantUI();
                showModal(startExamModal);
            });
        }

            if (endExamBtn) {
                endExamBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    // [ĐÃ GỠ] Không còn nạp khối Summary Thị lực Xa/Gần (UI ngoại lệ)
                    showModal(endExamModal);
                });
            }
    }

    // Setup vision test completed listener
    function setupVisionTestListener() {
        window.addEventListener('visionTestCompleted', function(event) {
            if (!window.__currentExam) {
                // Không lưu âm thầm: báo rõ cho KTV (module đã giữ số đo để lưu lại).
                showToast('Chưa mở phiên khám — kết quả chưa được lưu. Hãy bấm "Bắt đầu khám" rồi lưu lại.');
                return;
            }

            const testResult = event.detail || {};
            testResult.timestamp = Date.now();
            testResult.test_type = testResult.test_type || 'Unknown Test';

            window.__currentExam.results.push(testResult);

            // Auto-save session after adding new result
            saveSession();

            // [P#2 - PUSH NGAY] Lưu từng kết quả thị lực Xa/Gần ngay khi hoàn thành,
            // ghi ĐỒNG THỜI vào emr_patient_sessions (local) và Firebase Sessions,
            // để Dashboard cập nhật ngay cả khi chưa kết thúc phiên khám.
            // Chỉ bỏ qua nếu test này ĐANG nằm trong hàng đợi Combo (window.__comboQueue)
            // — lúc đó persistComboRecord sẽ gộp toàn bộ vào một bản ghi aggregate,
            // tránh trùng điểm. Các bài chạy lẻ (kể cả khi queue Combo tồn tại lưu)
            // vẫn được lưu đầy đủ, không bao giờ mất dữ liệu.
            // NHÁNH RIÊNG: khám sắc giác D-15 không đi qua Combo Nhược Thị.
            const _isColorVision = !!(_colorVisionTypeToTestIdMap()[testResult.test_type]
                && testResult.color_vision_payload);
            const _inComboQueue = !_isColorVision && Array.isArray(window.__comboQueue) &&
                window.__comboQueue.includes(_visionTypeToTestIdMap()[testResult.test_type]);
            if (_isColorVision) {
                const cvr = _captureColorVisionRecord(testResult);
                if (cvr && typeof window.examSessionManager.addTherapyRecord === 'function') {
                    window.examSessionManager.addTherapyRecord(cvr);
                } else {
                    // D-15 thiếu payload cấu trúc → vẫn không rơi khỏi Firebase.
                    _b7SyncDiagnosticResult(testResult);
                }
            } else if (!_inComboQueue) {
                const vr = _captureSingleVisionRecord(testResult);
                if (vr && typeof window.examSessionManager.addTherapyRecord === 'function') {
                    window.examSessionManager.addTherapyRecord(vr);
                } else {
                    // [B7] Bài chưa có đường addTherapyRecord → Outbox B4.
                    _b7SyncDiagnosticResult(testResult);
                }
            }

            // Show toast notification
            showToast(`Đã lưu kết quả ${testResult.test_type}`);
        });
    }

    // ===== GLOBAL HOTKEY FOR MANUAL SAVE =====
    let _boundGlobalHotkey = null;

    /**
     * Setup global keyboard shortcut (Ctrl+Space or F2) to trigger manual save.
     * Uses capture phase to intercept before other modules consume the key.
     */
    function setupGlobalHotkey() {
        _boundGlobalHotkey = function(e) {
            // Only react to keydown (not repeat/hold)
            if (e.repeat) return;

            const isCtrlSpace = e.ctrlKey && (e.key === ' ' || e.code === 'Space');
            const isF2 = e.key === 'F2' || e.code === 'F2';

            if (isCtrlSpace || isF2) {
                e.preventDefault();
                e.stopPropagation();

                if (!window.__currentExam) {
                    showToast('Vui lòng bấm \'Bắt đầu khám\' trước khi lưu kết quả');
                    return;
                }

                // Call FAB handler which auto-detects or opens modal
                handleManualSaveFabClick();
            }
        };

        // Use capture phase to intercept BEFORE UniversalInput (controller.js) consumes Enter
        document.addEventListener('keydown', _boundGlobalHotkey, true);
    }

    /**
     * Cleanup global hotkey listener.
     */
    function cleanupGlobalHotkey() {
        if (_boundGlobalHotkey) {
            document.removeEventListener('keydown', _boundGlobalHotkey, true);
            _boundGlobalHotkey = null;
        }
    }

    // ================================================================
    //  EMR RECORD BUILDER + B7 CAPTURE/SYNC + NÉN HISTORY
    //  (B8 P9 — thân code ở js/emr_record_builder.js; tên + chữ ký giữ nguyên)
    // ================================================================
    // Builder bản ghi EMR (thị lực/D-15/B7), saveToHistory, nén + vacuum
    // history đã chuyển sang module mới. Helper của module chủ
    // (persistEmrPayload, isWanOnline, _tsMs, khóa lịch sử, tên Combo) được
    // truyền vào create() để hành vi y hệt bản gốc.
    function createEmrRecordBuilder() {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.create !== 'function') {
            console.warn('[EMRRecordBuilder] emr_record_builder.js chưa tải');
            return;
        }
        window.EmrRecordBuilder.create({
            emrHistoryKey: EMR_HISTORY_KEY,
            comboGameName: COMBO_GAME_NAME,
            tsMs: _tsMs,
            isWanOnline: isWanOnline,
            persistEmrPayload: persistEmrPayload
        });
    }

    /** Map test_type → test_id (một nguồn sự thật ở emr_record_builder.js). */
    function _visionTypeToTestIdMap() {
        return (window.EmrRecordBuilder && window.EmrRecordBuilder.VISION_TYPE_TO_TEST_ID) || {};
    }

    function _colorVisionTypeToTestIdMap() {
        return (window.EmrRecordBuilder && window.EmrRecordBuilder.COLOR_VISION_TYPE_TO_TEST_ID) || {};
    }

    /**
     * Builder therapy-record thị lực / sắc giác D-15 — chuyển tiếp sang module
     * mới; trả null khi bài không thuộc nhóm (y hệt bản gốc).
     */
    function _captureColorVisionRecord(r) {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.captureColorVisionRecord !== 'function') {
            console.warn('[EMRRecordBuilder] emr_record_builder.js chưa tải');
            return null;
        }
        return window.EmrRecordBuilder.captureColorVisionRecord(r);
    }

    function _captureSingleVisionRecord(r) {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.captureSingleVisionRecord !== 'function') {
            console.warn('[EMRRecordBuilder] emr_record_builder.js chưa tải');
            return null;
        }
        return window.EmrRecordBuilder.captureSingleVisionRecord(r);
    }

    /** [B7] Đẩy 1 kết quả chẩn đoán chưa đồng bộ qua Outbox B4. */
    function _b7SyncDiagnosticResult(r) {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.syncDiagnosticResult !== 'function') {
            console.warn('[EMRRecordBuilder] emr_record_builder.js chưa tải');
            return false;
        }
        return window.EmrRecordBuilder.syncDiagnosticResult(r);
    }

    /** Lưu phiên khám vào lịch sử EMR (snapshot theo phiên + chống mất quota). */
    function saveToHistory(exam) {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.saveToHistory !== 'function') {
            console.error('[EMRRecordBuilder] emr_record_builder.js chưa tải — KHÔNG lưu lịch sử.');
            return false;
        }
        return window.EmrRecordBuilder.saveToHistory(exam);
    }

    /** Nén vision_emr_history_v1 (bản ghi trước cơ chế snapshot). */
    function _compactEmrHistory() {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.compactHistory !== 'function') return;
        window.EmrRecordBuilder.compactHistory();
    }

    /** Vacuum emr_patient_sessions (therapy > 90 ngày → summary), 1 lần/24h. */
    function _vacuumEmrSessions() {
        if (!window.EmrRecordBuilder || typeof window.EmrRecordBuilder.vacuumSessions !== 'function') return 0;
        return window.EmrRecordBuilder.vacuumSessions();
    }

    // ===== QUẢN LÝ FOCUS MODAL (Accessibility) =====
    // Phần tử được focus trước khi modal mở — khôi phục khi modal đóng.
    let _lastFocusBeforeModal = null;

    /**
     * Tìm phần tử focus đầu tiên BÊN TRONG modal đang mở.
     * Ưu tiên: [autofocus] → input/select/textarea → button/liên kết → chính modal.
     * @param {HTMLElement} modal
     * @returns {HTMLElement|null}
     */
    function getFirstFocusable(modal) {
        if (!modal || typeof modal.querySelectorAll !== 'function') return null;
        const selector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const list = Array.from(modal.querySelectorAll(selector));
        if (!list.length) return null;
        const auto = list.find(el => el.hasAttribute && el.hasAttribute('autofocus'));
        if (auto) return auto;
        const input = list.find(el => el.tagName && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName.toUpperCase()));
        return input || list[0];
    }

    // Show modal
    function showModal(modal) {
        if (!modal) return;

        // Lưu lại nút/ô vừa được focus (nút vừa bấm) để khôi phục sau khi đóng
        _lastFocusBeforeModal = document.activeElement || null;

        modal.style.display = 'flex';
        if (typeof window.enhanceModalUX === 'function') {
            window.enhanceModalUX(modal);
        }

        // Focus vào phần tử đầu tiên BÊN TRONG modal (không còn hút về
        // #patient-name ẩn của Modal Bắt đầu khám như trước đây)
        setTimeout(() => {
            const target = getFirstFocusable(modal);
            if (target) {
                target.focus();
            } else {
                // Fallback: cho phép focus vào chính modal
                modal.setAttribute('tabindex', '-1');
                modal.focus();
            }
        }, 300);
    }

    // Hide modal
    function hideModal(modal) {
        if (!modal) return;
        modal.style.display = 'none';

        // Khôi phục focus về phần tử đã focus trước khi modal mở
        const prev = _lastFocusBeforeModal;
        _lastFocusBeforeModal = null;
        if (prev && typeof document.contains === 'function' && document.contains(prev)) {
            setTimeout(() => {
                try { prev.focus(); } catch (e) { /* ignore */ }
            }, 0);
        }
    }

    // Show toast notification — delegate về window.showGlobalToast DUY NHẤT (main.js)
    function showToast(message) {
        if (typeof window.showGlobalToast === 'function') {
            window.showGlobalToast(message, 'info');
            return;
        }
        // Fallback cũ (độc lập — chỉ chạy khi main.js chưa tải)
        if (!toastContainer) return;

        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        toast.textContent = message;
        toastContainer.appendChild(toast);

        // Trigger animation
        setTimeout(() => {
            toast.classList.add('show');
        }, 10);

        // Remove after 2 seconds
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                if (toast.parentNode) {
                    toast.parentNode.removeChild(toast);
                }
            }, 300);
        }, 2000);
    }


    // ===== EMR HISTORY VIEWER (B8 P3 — thân code ở js/emr_history_viewer.js) =====
    // Chỉ đọc localStorage qua EMR_HISTORY_KEY; helper modal/toast/báo cáo/PDF
    // vẫn thuộc module này và được truyền vào để hành vi y hệt bản gốc.
    function createHistoryViewerUI() {
        if (!window.EMRHistoryViewer || typeof window.EMRHistoryViewer.create !== 'function') {
            console.warn('[EMRHistory] emr_history_viewer.js chưa tải');
            return;
        }
        window.EMRHistoryViewer.create({
            historyKey: EMR_HISTORY_KEY,
            normalizeString: normalizeString,
            showModal: showModal,
            hideModal: hideModal,
            showToast: showToast,
            showReportModal: showReportModal,
            exportPDF: exportPDF,
            allowTypingInModal: allowTypingInModal
        });
    }

    /**
     * Build CSV text from exam history (tách khỏi download để kiểm thử được).
     * @param {Array} history
     * @returns {string}
     */
    function buildHistoryCSV(history) {
        return window.EMRHistoryViewer.buildCSV(history);
    }

    // ===== HELPER: Safe Zone for Modal Input =====

    /**
     * Protect modal form inputs from global hotkey listeners.
     * Uses capture phase to stop propagation BEFORE global listeners receive the event.
     * Also protects Tab/Shift+Tab navigation and Enter key on buttons.
     * @param {HTMLElement} modalElement - The modal container element
     */
    function allowTypingInModal(modalElement) {
        if (!modalElement) return;

        // Track IME composition state for inputs inside the modal
        let isComposing = false;

        const stopGlobalHotkeys = (e) => {
            // Allow Escape to bubble up so main.js can close the modal
            if (e.key === 'Escape') return;

            // Allow Backspace to bubble up ONLY when not inside an input/textarea
            // This lets users delete text inside inputs without triggering global hotkeys
            if (e.key === 'Backspace') {
                const tagName = e.target.tagName.toUpperCase();
                if (tagName === 'INPUT' || tagName === 'TEXTAREA') {
                    // Stop propagation for Backspace inside input/textarea to prevent
                    // global hotkeys from firing, but do NOT return (let it bubble for deletion)
                    e.stopPropagation();
                    return;
                }
                // Backspace outside input/textarea: allow normal bubbling
                return;
            }

            const tagName = e.target.tagName.toUpperCase();
            // If user is typing in Input, Textarea, Select, or Button
            if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || tagName === 'BUTTON') {
                // Stop propagation outward - NEVER preventDefault() to preserve native behavior
                e.stopPropagation();
            }
        };

        // Handle IME composition start/end to block global hotkeys during Vietnamese typing
        const handleCompositionStart = (e) => {
            isComposing = true;
            e.stopPropagation();
        };

        const handleCompositionEnd = (e) => {
            isComposing = false;
            e.stopPropagation();
        };

        modalElement.addEventListener('keydown', stopGlobalHotkeys, true);
        modalElement.addEventListener('keyup', stopGlobalHotkeys, true);
        modalElement.addEventListener('keypress', stopGlobalHotkeys, true);

        // Listen for composition events on the modal and all its children
        modalElement.addEventListener('compositionstart', handleCompositionStart, true);
        modalElement.addEventListener('compositionend', handleCompositionEnd, true);
    }

    // ===== CLINIC SETTINGS (B8 P4 — thân code ở js/clinic_settings.js) =====
    // Giữ nguyên tên nội bộ + chữ ký công khai; DOM modal, khóa localStorage,
    // hiệu chuẩn màu và header báo cáo nằm ở module mới. Helper modal/toast của
    // module này được truyền vào create() để hành vi y hệt bản gốc.
    function createClinicSettingsUI() {
        if (!window.ClinicSettings || typeof window.ClinicSettings.create !== 'function') {
            console.warn('[ClinicSettings] clinic_settings.js chưa tải');
            return;
        }
        window.ClinicSettings.create({
            clinicSettingsKey: CLINIC_SETTINGS_KEY,
            calibrationKey: CALIBRATION_KEY,
            hideModal: hideModal,
            showToast: showToast,
            allowTypingInModal: allowTypingInModal,
            showGlobalDialogSafe: showGlobalDialogSafe
        });
    }

    function openClinicSettingsModal() {
        if (!window.ClinicSettings || typeof window.ClinicSettings.openModal !== 'function') {
            console.warn('[ClinicSettings] clinic_settings.js chưa tải');
            return;
        }
        window.ClinicSettings.openModal();
    }

    function loadClinicSettings() {
        if (!window.ClinicSettings || typeof window.ClinicSettings.loadSettings !== 'function') {
            return null;
        }
        return window.ClinicSettings.loadSettings();
    }

    function generateClinicHeaderHTML() {
        if (!window.ClinicSettings || typeof window.ClinicSettings.generateHeaderHTML !== 'function') {
            return '';
        }
        return window.ClinicSettings.generateHeaderHTML();
    }

    function escapeHtml(value) {
        if (window.ClinicSettings && typeof window.ClinicSettings.escapeHtml === 'function') {
            return window.ClinicSettings.escapeHtml(value);
        }
        // Dự phòng khi clinic_settings.js chưa tải — giữ nguyên hành vi gốc.
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // ================================================================
    //  Combo Test Banner — Chuỗi 4 bài test định kỳ (Nhược thị)
    //  (B8 P8 — thân code ở js/combo_banner.js; tên + chữ ký giữ nguyên)
    // ================================================================
    const COMBO_GAME_NAME = 'Combo Đánh Giá Nhược Thị';

    /**
     * Truyền hằng số của module chủ sang combo_banner.js. Gọi trong createUI()
     * nên luôn chạy trước lần updateComboBanner() đầu tiên của init().
     */
    function createComboBannerModule() {
        if (!window.ComboBanner || typeof window.ComboBanner.create !== 'function') {
            console.warn('[ComboBanner] combo_banner.js chưa tải');
            return;
        }
        const opts = { comboGameName: COMBO_GAME_NAME };
        // Tiền tố B7 nằm ở emr_record_builder.js (một nguồn sự thật); chỉ truyền
        // khi có thật để mặc định của combo_banner.js vẫn đúng.
        const b7Prefix = window.EmrRecordBuilder && window.EmrRecordBuilder.B7_GAME_PREFIX;
        if (typeof b7Prefix === 'string') opts.b7GamePrefix = b7Prefix;
        window.ComboBanner.create(opts);
    }

    /**
     * Cập nhật Notification Banner Combo Test định kỳ (Nhược thị).
     * @returns {void}
     */
    function updateComboBanner() {
        if (!window.ComboBanner || typeof window.ComboBanner.update !== 'function') {
            console.warn('[ComboBanner] combo_banner.js chưa tải');
            return;
        }
        window.ComboBanner.update();
    }

    /**
     * [CẢI THIỆN] Ép timestamp (ms number | chuỗi ISO) → epoch ms.
     * Trả NaN nếu không phân tích được (bản ghi hỏng).
     * (Ở lại module chủ: dùng chung cho nén EMR, gộp phiên và báo cáo.)
     */
    function _tsMs(ts) {
        if (ts == null || ts === '') return NaN;
        const n = (typeof ts === 'number') ? ts : new Date(ts).getTime();
        return isNaN(n) ? NaN : n;
    }


    // ================================================================
    //  [TỬ HUYẾT 4] Sanitize chỉ số EMR + [B4] Id bản ghi duy nhất
    //  (B8 P9 — thân code ở js/emr_record_builder.js; tên + chữ ký giữ nguyên)
    // ================================================================
    // emr_record_builder.js được nạp TRƯỚC file này (index.html + precache)
    // nên hai hàm dưới luôn có thật; fallback chỉ để không ném lỗi nếu thiếu.
    function _sanitizeNumericMetrics(input) {
        if (window.EmrRecordBuilder && typeof window.EmrRecordBuilder.sanitizeNumericMetrics === 'function') {
            return window.EmrRecordBuilder.sanitizeNumericMetrics(input);
        }
        return input;
    }

    function _ensureUniqueRecordId(record, nowMs) {
        if (window.EmrRecordBuilder && typeof window.EmrRecordBuilder.ensureUniqueRecordId === 'function') {
            return window.EmrRecordBuilder.ensureUniqueRecordId(record, nowMs);
        }
        return record;
    }

    // ================================================================
    //  Public API — Expose ExamSessionManager methods globally
    // ================================================================
    window.examSessionManager = {
        /**
         * Add a therapy record to the current exam session — Hard-Write mode
         * Directly syncs this.currentExam into emr_patient_sessions localStorage
         * @param {Object} record - The therapy record object to add
         * @returns {boolean} True if successful, false otherwise
         */
        addTherapyRecord(record) {
            // [FIX MẤT DỮ LIỆU KHI TẬP NGOÀI GIỜ KHÁM] Nếu chưa có phiên khám đang mở
            // (vd: vừa "Kết thúc khám" nhưng bệnh nhân vẫn tập tiếp trên máy) → TỰ
            // ĐỘNG mở phiên "luyện tập" cho bệnh nhân đang đăng nhập thay vì bỏ rơi
            // record (trước đây trả false + alert → mất toàn bộ kết quả tập).
            if (!window.__currentExam || !window.__currentExam.patientId) {
                const pid = getEmrItem('currentPatientId');
                // Chưa đăng nhập bệnh nhân: không phải lỗi hệ thống — caller hiển thị
                // cảnh báo cho người dùng; tránh ghi console.error gây nhiễu/audit đỏ.
                if (!pid) return false;
                const pName = getEmrItem('currentPatientName') || 'Bệnh nhân';
                const pYob = getEmrItem('currentPatientYob') || 'N/A';
                const pAge = pYob && pYob !== 'N/A' && !isNaN(parseInt(pYob))
                    ? (new Date().getFullYear() - parseInt(pYob))
                    : 'N/A';
                let prevResults = [];
                let prevTherapyRecords = [];
                try {
                    const prevSessions = JSON.parse(getEmrItem('emr_patient_sessions') || '[]');
                    if (Array.isArray(prevSessions)) {
                        const prevEntry = prevSessions.find(s => s && s.patientId === pid);
                        if (prevEntry) {
                            if (Array.isArray(prevEntry.results)) prevResults = prevEntry.results;
                            if (Array.isArray(prevEntry.therapy_records)) prevTherapyRecords = prevEntry.therapy_records;
                        }
                    }
                } catch (e) { /* bỏ qua */ }
                window.__currentExam = {
                    patientName: pName,
                    patientYOB: pYob,
                    patientAge: pAge,
                    patientId: pid,
                    clinicId: getActiveClinicId(),
                    consents: resolveConsentsForCurrentExam(null),
                    isGuestTrial: isGuestMode(),
                    guestTrial: isGuestMode(),
                    startTime: Date.now(),
                    results: prevResults.slice(),
                    therapy_records: prevTherapyRecords.slice()
                };
                try { updateExamUI(); } catch (e) { /* không chặn lưu */ }
            }

            // [TỬ HUYẾT 4] Ép kiểu an toàn: đảm bảo mọi chỉ số (Thị lực, Lăng kính,
            // Thời gian...) được lưu dưới dạng Number; chuỗi số ("0.8") → 0.8,
            // object lồng nhau được clone an toàn (không bao giờ thành "[object Object]")
            // khi JSON.stringify. Tránh hỏng cấu trúc EMR lưu vào localStorage/Firebase.
            const safeRecord = _sanitizeNumericMetrics(record) || record;

            // [MỤC 4] Ghi updatedAt (epoch ms) cho MỌI bản ghi — không ghi đè
            // timestamp gốc của bài test (giữ giá trị lâm sàng), chỉ bổ sung
            // thời điểm CẬP NHẬT để debug + xử lý conflict + vacuum sau này.
            const _nowMs = Date.now();
            if (safeRecord && typeof safeRecord === 'object') {
                // [B4] Id duy nhất → docId Sessions xác định, 2 lần đo cùng ms
                // vẫn sinh 2 document riêng (không ghi đè nhau).
                _ensureUniqueRecordId(safeRecord, _nowMs);
                safeRecord.updatedAt = _nowMs;
            }

            // 1. Cập nhật vào RAM hiện tại
            if (!window.__currentExam.therapy_records) {
                window.__currentExam.therapy_records = [];
            }
            window.__currentExam.therapy_records.push(safeRecord);

            // [MỤC 4] Cập nhật updatedAt của PHIÊN khám khi có bản ghi mới
            if (window.__currentExam && typeof window.__currentExam === 'object') {
                window.__currentExam.updatedAt = _nowMs;
            }
            
            // 2. ÉP GHI CỨNG VÀO LOCALSTORAGE (Hard-Write) — CHẾ ĐỘ MERGE:
            // KHÔNG BAO GIỜ ghi đè entry của bệnh nhân bằng toàn bộ __currentExam
            // (phiên mới có therapy_records/results rỗng → XÓA SẠCH lịch sử cũ
            // và banner/biểu đồ/level tụt về 0). Hợp nhất dữ liệu cũ + mới.
            try {
                // Lấy toàn bộ Database hiện có (namespace clinicId / guest session / legacy)
                let sessions = JSON.parse(getEmrItem('emr_patient_sessions') || '[]') || [];
                if (!Array.isArray(sessions)) sessions = [];
                
                const pid = window.__currentExam.patientId;
                let idx = sessions.findIndex(s => s && s.patientId === pid);
                
                if (idx === -1) {
                    // Chưa có entry (chỉ tập mà không khám) — tạo mới từ RAM
                    sessions.push(JSON.parse(JSON.stringify(window.__currentExam)));
                } else {
                    const entry = sessions[idx];
                    if (!Array.isArray(entry.results)) entry.results = [];
                    if (!Array.isArray(entry.therapy_records)) entry.therapy_records = [];
                    
                    // Hợp nhất results (dedup theo test_type + timestamp)
                    const seenResults = new Set();
                    entry.results.forEach(r => {
                        if (r && r.timestamp != null) seenResults.add(r.test_type + '|' + r.timestamp);
                    });
                    (Array.isArray(window.__currentExam.results) ? window.__currentExam.results : []).forEach(r => {
                        if (!r || r.timestamp == null) return;
                        const k = r.test_type + '|' + r.timestamp;
                        if (!seenResults.has(k)) {
                            seenResults.add(k);
                            entry.results.push(r);
                        }
                    });
                    
                    // Hợp nhất therapy_records (dedup theo id, fallback gameName + timestamp)
                    const seenRecs = new Set();
                    entry.therapy_records.forEach(t => {
                        if (!t) return;
                        seenRecs.add(t.id || (t.gameName + '|' + t.timestamp));
                    });
                    (Array.isArray(window.__currentExam.therapy_records) ? window.__currentExam.therapy_records : []).forEach(t => {
                        if (!t) return;
                        const k = t.id || (t.gameName + '|' + t.timestamp);
                        if (!seenRecs.has(k)) {
                            seenRecs.add(k);
                            entry.therapy_records.push(t);
                        }
                    });
                    
                    // Đồng bộ ngược RAM với entry GỘP — report/banner/dashboard
                    // luôn thấy toàn bộ lịch sử bệnh nhân, không chỉ phiên hiện tại
                    window.__currentExam.results = entry.results;
                    window.__currentExam.therapy_records = entry.therapy_records;
                    sessions[idx] = entry;
                }
                
                 // Đóng gói và lưu lại
                 // [BƯỚC 4] Ghi qua helper chống mất dữ liệu (hết quota → báo to).
                 const sessionsPayload = JSON.stringify(sessions);
                 persistEmrPayload('emr_patient_sessions', sessionsPayload, false);
                 
                 // BẮT ĐẦU: ĐỒNG BỘ LÊN FIREBASE
                 // [MULTI-TENANT] Chỉ đẩy cloud khi đã đăng nhập phòng khám,
                 // consents.cloudEmr === true (khách / tắt cloudEmr → 0 Outbox, 0 Firestore).
                 const currentPatientId = getEmrItem("currentPatientId");
                 const examConsents = resolveConsentsForCurrentExam(window.__currentExam);
                 const clinicId = getActiveClinicId();
                 const cloudAllowed = canCloudSyncExam(window.__currentExam);
                 if (currentPatientId && cloudAllowed) {
                     try {
                         const queue = window.OfflineSyncQueue;
                         if (queue && typeof queue.enqueueSession === 'function') {
                             const enqueue = queue.enqueueSession(currentPatientId, safeRecord, {
                                 clinicId: clinicId,
                                 consents: examConsents,
                             });
                             if (isWanOnline() && typeof queue.flush === 'function') {
                                 Promise.resolve(enqueue)
                                     .then(() => queue.flush())
                                     .catch(() => { /* flush tự retry sau */ });
                             }
                         } else if (window.db) {
                             // Fallback hiếm: module Outbox chưa tải được (cache cũ).
                             const sessionsRef = window.db.collection("Patients").doc(currentPatientId).collection("Sessions");
                             const clinicalMetrics = (safeRecord.metrics && safeRecord.metrics.customData)
                                 ? safeRecord.metrics.customData
                                 : (safeRecord.metrics || {});
                             const payload = {
                                 id: safeRecord.id || null,
                                 clinicId: clinicId,
                                 consents: examConsents,
                                 gameName: safeRecord.gameName || "Unknown Module",
                                 test_id: safeRecord.test_id || null,
                                 durationSeconds: safeRecord.durationSeconds || 0,
                                 metrics: _sanitizeNumericMetrics(clinicalMetrics) || {},
                                 timestamp: firebase.firestore.FieldValue.serverTimestamp(),
                                 updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                             };
                             window.__pendingFirestoreWrites = (window.__pendingFirestoreWrites || 0) + 1;
                             const __decPendingSync = () => { window.__pendingFirestoreWrites = Math.max(0, (window.__pendingFirestoreWrites || 1) - 1); };
                             sessionsRef.add(payload)
                                 .then(__decPendingSync)
                                 .catch(err => {
                                     __decPendingSync();
                                     console.error("[Firebase Sync] Lỗi ghi dữ liệu:", err);
                                     try { showToast('⚠️ ' + firebaseErrorMessage(err)); } catch (x) { /* ignore */ }
                                 });
                         }

                         // [TẢI 1 LẦN] Vừa ghi Session mới → hủy cache chung để
                         // lần đọc kế tiếp (dashboard refresh, level sync, banner)
                         // lấy đúng dữ liệu MỚI, không phải snapshot cũ trong 60s.
                         if (typeof window.invalidatePatientSessionsCache === 'function') {
                             window.invalidatePatientSessionsCache(currentPatientId);
                         }

                     } catch (error) {
                         console.error("[Offline Sync] Lỗi khởi tạo đồng bộ:", error);
                     }
                 }
                 // KẾT THÚC: ĐỒNG BỘ LÊN FIREBASE

                  // Cập nhật Combo Banner ngay sau khi có phiên tập mới
                  updateComboBanner();

                  // [P#2] Nếu Dashboard đang mở, làm mới biểu đồ ngay để điểm thị lực
                  // Xa/Gần lẻ (Auto Distance/Near VA...) hiện lên lập tức mà không cần
                  // đóng/mở lại tab Tiến triển.
                  try {
                      const dashModal = (typeof document !== 'undefined')
                          ? document.getElementById('progress-dashboard-modal') : null;
                      if (dashModal && dashModal.style.display === 'block'
                          && typeof window.openDashboard === 'function') {
                          window.openDashboard();
                      }
                  } catch (_e) { /* không ảnh hưởng lưu trữ */ }

                  return true;
            } catch (err) {
                console.error('[Manager] Loi khi ghi cung vao Database:', err);
                return false;
            }
        },

        /**
         * Get the current exam data
         * @returns {Object|null} Current exam object or null
         */
        getCurrentExam() {
            return window.__currentExam;
        },

        /**
         * Read-only: dựng HTML báo cáo (dùng cho kiểm thử / tích hợp ngoài).
         */
        generateReportHTML: (isPrintMode = false, examData = null) =>
            generateReportHTML(isPrintMode, examData),

        /**
         * Read-only: dựng nội dung CSV từ lịch sử (không tải file).
         */
        buildHistoryCSV: (history) => buildHistoryCSV(Array.isArray(history) ? history : []),

        /**
         * Nhận định lâm sàng tham chiếu (read-only) cho một kết quả test.
         * Dùng cho báo cáo/PDF và kiểm thử; không ghi dữ liệu.
         */
        getClinicalInterpretation(result) {
            return getClinicalInterpretation(result);
        },

        /**
         * Cập nhật Notification Banner Combo Test định kỳ (Nhược thị).
         */
        updateComboBanner() {
            updateComboBanner();
        }
    };

    // Alias global cho Combo Banner (dùng từ main.js / module khác)
    window.updateComboBanner = updateComboBanner;

    // ================================================================
    //  [CẢI THIỆN MULTI-TAB] Đồng bộ dữ liệu giữa các tab
    //  Sự kiện 'storage' chỉ bắn ở các tab KHÔNG phải tab ghi → tab này làm
    //  mới RAM từ store dùng chung, để lần ghi SAU của tab này MERGE VÀO dữ
    //  liệu mới nhất thay vì ghi đè last-writer-wins (mất cập nhật tab kia).
    // ================================================================
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('storage', (e) => {
            try {
                const cid = getActiveClinicId();
                const scopedSessionsKey = cid ? ('vt.emr.' + cid + '.sessions.v1') : null;
                if (e.key === 'emr_patient_sessions' || (scopedSessionsKey && e.key === scopedSessionsKey)) {
                    if (!window.__currentExam || !window.__currentExam.patientId) return;
                    const next = JSON.parse(e.newValue || '[]');
                    const entry = (Array.isArray(next) ? next : [])
                        .find(s => s && s.patientId === window.__currentExam.patientId);
                    if (entry) {
                        if (Array.isArray(entry.results)) window.__currentExam.results = entry.results;
                        if (Array.isArray(entry.therapy_records)) window.__currentExam.therapy_records = entry.therapy_records;
                        // Cập nhật banner + dashboard (nếu đang mở) ngay
                        updateComboBanner();
                        try {
                            const dashModal = document.getElementById('progress-dashboard-modal');
                            if (dashModal && dashModal.style.display === 'block'
                                && typeof window.openDashboard === 'function') {
                                window.openDashboard();
                            }
                        } catch (_e2) { /* bỏ qua */ }
                    }
                } else if (e.key && (/^vision-therapy-.*-max-level$/.test(e.key) || /^vt\.emr\.[^.]+\.levels\./.test(e.key))) {
                    // Tab khác vừa mở khóa level / sync Firebase → làm mới level-wrap
                    if (typeof window.refreshTherapyLevelUI === 'function') {
                        window.refreshTherapyLevelUI();
                    }
                }
            } catch (err) { /* bỏ qua */ }
        });
    }

    // ================================================================
    //  GLOBAL CLINICAL RESULT MODAL — Bắt sự kiện kết thúc bài tập
    //  Thay thế alert() thô ráp bằng Modal báo cáo tập trung (Dark theme)
    // ================================================================
    document.addEventListener('therapy_session_completed', (e) => {
        if (!e || !e.detail) return;

        // Chống hiển thị trùng lặp khi cùng một phiên phát nhiều event
        const modal = document.getElementById('global-result-modal');
        if (!modal || modal.style.display === 'flex') return;

        // FORMAT ĐẦU RA Y KHOA DỰA TRÊN MODULE ID
        let clinicalText = "";
        const detail = e.detail;
        const gId = detail.gameId || "";

        if (gId === 'M6' || (detail.gameName && detail.gameName.includes('M6'))) {
            const diopter = detail.metrics && detail.metrics.finalDivergenceDiopter !== undefined ? detail.metrics.finalDivergenceDiopter : detail.score;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? null;
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const unlocked = detail.metrics?.nextLevelUnlocked ?? detail.metrics?.customData?.nextLevelUnlocked ?? false;
            const graduated = detail.metrics?.graduated ?? detail.metrics?.customData?.graduated ?? false;
            const mode = detail.metrics?.mode ?? detail.metrics?.customData?.mode ?? 'level';
            let evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần giữ hợp thị ở mức đích 20 giây)</span>';
            // Tốt nghiệp đã có dòng dùng chung bên dưới — không lặp.
            if (!graduated && passed && unlocked) evalPass += ` — <span style="color: #fbbf24; font-weight: bold;">Đã mở khóa Level ${(parseInt(level, 10) || 1) + 1}!</span>`;
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Dự trữ Hợp thị Phân kỳ (NFV): <strong style="color: #fff;">${diopter} &Delta;</strong> (${evalPass})<br>
                    ${mode === 'level' ? 'Level đã chinh phục: <strong style="color: #22d3ee;">Level ' + level + '</strong>' : 'Cấu hình nâng cao (bác sĩ chỉ định Δ)'}
                </div>
            `;
        } else if (gId === 'M13' || (detail.gameName && detail.gameName.includes('M13'))) {
            const diopter = detail.metrics && detail.metrics.finalConvergenceDiopter !== undefined ? detail.metrics.finalConvergenceDiopter : detail.score;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? null;
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const unlocked = detail.metrics?.nextLevelUnlocked ?? detail.metrics?.customData?.nextLevelUnlocked ?? false;
            const graduated = detail.metrics?.graduated ?? detail.metrics?.customData?.graduated ?? false;
            const mode = detail.metrics?.mode ?? detail.metrics?.customData?.mode ?? 'level';
            let evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần giữ hợp thị ở mức đích 20 giây)</span>';
            // Tốt nghiệp đã có dòng dùng chung bên dưới — không lặp.
            if (!graduated && passed && unlocked) evalPass += ` — <span style="color: #fbbf24; font-weight: bold;">Đã mở khóa Level ${(parseInt(level, 10) || 1) + 1}!</span>`;
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Dự trữ Hợp thị Hội tụ (PFV): <strong style="color: #fff;">${diopter} &Delta;</strong> (${evalPass})<br>
                    ${mode === 'level' ? 'Level đã chinh phục: <strong style="color: #22d3ee;">Level ' + level + '</strong>' : 'Cấu hình nâng cao (bác sĩ chỉ định Δ)'}
                </div>
            `;
        } else if (gId === 'M3' || (detail.gameName && detail.gameName.includes('M3'))) {
            // Rút xuất 2 chỉ số từ payload của M3
            // LƯU Ý: main.js dispatch đã unwrap customData sẵn, nên detail.metrics là chính customData
            // (đọc an toàn cả 2 cấu trúc: phẳng lẫn lồng, fallback về 0 nếu thiếu)
            const avgBO = detail.metrics?.avgBaseOut ?? detail.metrics?.customData?.avgBaseOut ?? 0;
            const avgBI = detail.metrics?.avgBaseIn ?? detail.metrics?.customData?.avgBaseIn ?? 0;

            // Đánh giá dựa trên tiêu chuẩn lâm sàng
            const evalBO = avgBO >= 15 ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>' : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT</span>';
            const evalBI = avgBI >= 8 ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>' : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT</span>';

            // Hiển thị cả 2 chỉ số lên Global Modal
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Dự trữ Hội tụ (PFV): <strong style="color: #fff;">${avgBO} &Delta;</strong> (${evalBO})<br>
                    Dự trữ Phân kỳ (NFV): <strong style="color: #fff;">${avgBI} &Delta;</strong> (${evalBI})
                </div>
            `;
        } else if (gId === 'M4' || (detail.gameName && detail.gameName.includes('M4'))) {
            // PassCondition động theo Chặng: dùng đúng logic của game (bang 1: chỉ cần acc, bang cuối: touch<chuột)
            const latency = detail.metrics?.avgLatencyMs ?? detail.metrics?.customData?.avgLatencyMs ?? 0;
            const accuracy = detail.metrics?.accuracy ?? detail.metrics?.customData?.accuracy ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const isTouch = navigator.maxTouchPoints > 0;
            const lvlNum = parseInt(level, 10) || 1;
            let isPassed = false;
            if (lvlNum <= 3) {
                isPassed = accuracy > 90;
            } else if (lvlNum <= 6) {
                isPassed = accuracy > 85 && latency > 0 && latency <= 1500;
            } else if (lvlNum <= 9) {
                isPassed = accuracy > 85 && latency > 0 && latency <= 1000;
            } else {
                const t = isTouch ? 600 : 800;
                isPassed = accuracy > 90 && latency > 0 && latency <= t;
            }
            const evalPass = isPassed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Chính xác: <strong style="color: #fff;">${accuracy.toFixed(1)}%</strong> | Độ trễ: <strong style="color: #fff;">${latency} ms</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M12' || (detail.gameName && detail.gameName.includes('M12'))) {
            // M12: Bám đuôi phân thị — hiển thị Tỷ lệ hoàn thành + Level đã chinh phục
            const completion = detail.metrics?.completionRate ?? detail.metrics?.customData?.completionRate ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const evalPass = completion > 85
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần > 85%)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Tỷ lệ hoàn thành: <strong style="color: #fff;">${completion.toFixed(1)}%</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M9' || (detail.gameName && detail.gameName.includes('M9'))) {
            // M9: RED-Cone — Chính xác + Phản xạ + Level (tiêu chí: >85% VÀ <1200ms)
            const accuracy = detail.metrics?.accuracy ?? detail.metrics?.customData?.accuracy ?? 0;
            const rt = detail.metrics?.avgReactionTimeMs ?? detail.metrics?.customData?.avgReactionTimeMs ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const evalPass = (accuracy > 85 && rt > 0 && rt < 1200)
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần > 85% & < 1200ms)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Chính xác: <strong style="color: #fff;">${accuracy.toFixed(1)}%</strong> | Phản xạ: <strong style="color: #fff;">${rt} ms</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M2' || (detail.gameName && detail.gameName.includes('M2'))) {
            // M2: Khớp khung — chuỗi khớp liên tiếp + Level (qua màn: 5 lần liên tiếp)
            const streak = detail.metrics?.streak ?? detail.metrics?.customData?.streak ?? 0;
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần 5 lần liên tiếp)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Chuỗi khớp: <strong style="color: #fff;">${streak}/5 liên tiếp</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M7' || (detail.gameName && detail.gameName.includes('M7'))) {
            // M7: CAM Stimulator — độ chính xác + phản xạ + Level đã chinh phục
            const accuracy = detail.metrics?.accuracyRate ?? detail.metrics?.customData?.accuracyRate ?? 0;
            const rt = detail.metrics?.avgReactionTimeMs ?? detail.metrics?.customData?.avgReactionTimeMs ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần ≥ 85% & phản xạ theo Level)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Chính xác: <strong style="color: #fff;">${accuracy.toFixed(1)}%</strong> | Phản xạ: <strong style="color: #fff;">${rt.toFixed(0)} ms</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M8' || (detail.gameName && detail.gameName.includes('M8'))) {
            // M8: Khử chen chúc — độ chính xác + khoảng cách hẹp + Level đã chinh phục
            const accuracy = detail.metrics?.accuracy ?? detail.metrics?.customData?.accuracy ?? 0;
            const minSpacing = detail.metrics?.minimumSpacingReached ?? detail.metrics?.customData?.minimumSpacingReached ?? 'N/A';
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần ≥ 85% & đạt khoảng cách Level)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Chính xác: <strong style="color: #fff;">${accuracy.toFixed(1)}%</strong> | Khoảng cách hẹp nhất: <strong style="color: #fff;">${minSpacing}</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M5' || (detail.gameName && detail.gameName.includes('M5'))) {
            // M5: RDS Therapy — ngưỡng stereopsis + Level đã chinh phục
            const finalArcsec = detail.metrics?.finalArcsec ?? detail.metrics?.customData?.finalArcsec ?? 0;
            const bestArcsec = detail.metrics?.bestArcsec ?? detail.metrics?.customData?.bestArcsec ?? null;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần ≥ 10 Hits & chinh phục Đích Level)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Ngưỡng thị giác nổi: <strong style="color: #fff;">${finalArcsec} arcsec</strong>${bestArcsec !== null ? ` | Tốt nhất: <strong style="color: #fff;">${bestArcsec} arcsec</strong>` : ''} (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M11' || (detail.gameName && detail.gameName.includes('M11'))) {
            // M11: Gabor — ngưỡng tương phản hội tụ + Level đã chinh phục
            const logCS = detail.metrics?.finalLogCS ?? detail.metrics?.customData?.finalLogCS ?? 0;
            const revs = detail.metrics?.reversals ?? detail.metrics?.customData?.reversals ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed ?? false;
            const contrastPct = (Math.pow(10, -logCS) * 100).toFixed(1);
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần hội tụ theo Level)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Ngưỡng tương phản: <strong style="color: #fff;">${logCS.toFixed(2)} LogCS (${contrastPct}%)</strong> | Đảo chiều: <strong style="color: #fff;">${revs}</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M10' || (detail.gameName && detail.gameName.includes('M10'))) {
            // M10: OKN — độ chính xác + Level đã chinh phục (BẮT BUỘC TRƯỚC M1 vì 'M10' chứa 'M1')
            const accuracy = detail.metrics?.accuracy ?? detail.metrics?.customData?.accuracy ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const evalPass = accuracy >= 80
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần ≥ 80%)</span>';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Độ chính xác: <strong style="color: #fff;">${accuracy.toFixed(1)}%</strong> (${evalPass})<br>
                    Level đã chinh phục: <strong style="color: #22d3ee;">Level ${level}</strong>
                </div>
            `;
        } else if (gId === 'M1' || (detail.gameName && detail.gameName.includes('M1'))) {
            // M1: Hứng hạt — ĐẠT duy nhất theo tỷ lệ trúng >= 80%.
            const cRatio = detail.metrics?.finalAlpha ?? detail.metrics?.customData?.finalAlpha;
            const hits = detail.metrics?.hits ?? detail.metrics?.customData?.hits ?? 0;
            const misses = detail.metrics?.misses ?? detail.metrics?.customData?.misses ?? 0;
            const level = detail.metrics?.level ?? detail.metrics?.customData?.level ?? '-';
            const unlocked = detail.metrics?.nextLevelUnlocked ?? detail.metrics?.customData?.nextLevelUnlocked ?? false;
            const graduated = detail.metrics?.graduated ?? detail.metrics?.customData?.graduated ?? false;
            const passApi = (typeof window !== 'undefined') ? window.__therapyPassCriterion : null;
            const rawRate = detail.metrics?.completionRate ?? detail.metrics?.customData?.completionRate;
            const completion = (rawRate !== undefined && rawRate !== null)
                ? Number(rawRate)
                : (passApi ? passApi.computeCompletionRate(hits, misses) : 0);
            const passed = detail.metrics?.passed ?? detail.metrics?.customData?.passed
                ?? (passApi ? passApi.isCatchPassed(completion) : completion >= 80);
            const evalPass = passed
                ? '<span style="color: #00e676; font-weight: bold;">ĐẠT</span>'
                : '<span style="color: #f87171; font-weight: bold;">CHƯA ĐẠT (cần ≥ 80%)</span>';
            // Tốt nghiệp đã có dòng dùng chung bên dưới (graduationLine) — không lặp.
            const unlockLine = (!graduated && passed && unlocked)
                ? `<br><span style="color:#fbbf24;font-weight:bold;">Đã mở khóa Level ${(parseInt(level, 10) || 1) + 1}!</span>`
                : '';
            clinicalText = `
                <div style="font-size: 15px; line-height: 1.8; text-align: left; padding: 0 10px;">
                    Tỷ lệ hứng trúng: <strong style="color: #fff;">${completion.toFixed(1)}%</strong> (${evalPass})<br>
                    Hứng trúng/trượt: <strong style="color: #fff;">${hits} / ${misses}</strong><br>
                    Ngưỡng tương phản dung hợp (C-Ratio): <strong style="color: #fff;">${cRatio !== undefined && cRatio !== null ? (Number(cRatio) * 100).toFixed(0) + '%' : 'N/A'}</strong><br>
                    Level đã chơi: <strong style="color: #22d3ee;">Level ${level}</strong>${unlockLine}
                </div>
            `;
        } else {
            clinicalText = `Kết quả / Ngưỡng đạt được: <strong style="color: #00e676; font-size: 18px;">${detail.score}</strong>`;
        }

        // [TỐT NGHIỆP L10] Dòng thông báo tốt nghiệp dùng chung — hiển thị khi
        // bệnh nhân vượt qua Level 10 ở bất kỳ module gamify nào (đồng bộ M4).
        const graduatedFlag = detail.metrics?.graduated ?? detail.metrics?.customData?.graduated ?? false;
        const graduationLine = graduatedFlag
            ? '<div style="margin-top: 6px; padding: 6px 10px; border-radius: 6px; background: rgba(250,204,21,0.15); border: 1px solid #facc15; text-align: center;">🏆 <strong style="color: #facc15;">TỐT NGHIỆP — Đã chinh phục toàn bộ 10 Level!</strong></div>'
            : '';

        // Chèn dòng tốt nghiệp vào cuối clinicalText của các module có level
        if (graduationLine) {
            clinicalText += graduationLine;
        }

        // HIỂN THỊ MODAL GLOBAL
        document.getElementById('res-modal-name').innerText = detail.gameName || gId;
        document.getElementById('res-modal-duration').innerText = detail.duration + " giây";
        document.getElementById('res-modal-score').innerHTML = clinicalText;

        // Thoát Fullscreen nếu đang bật để Modal không bị che khuất
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        }

        modal.style.display = 'flex';
        if (typeof window.enhanceModalUX === 'function') {
            window.enhanceModalUX(modal);
        }
    });

})();
