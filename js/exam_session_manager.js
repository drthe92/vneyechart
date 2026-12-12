/**
 * Exam Session Manager Module
 * Quản lý phiên khám cho ứng dụng nhãn khoa
 * Tác giả: ZooCode AI
 * Phiên bản: 1.0.0
 */

(function() {
    'use strict';

    // LocalStorage key for auto-save
    const SESSION_STORAGE_KEY = 'vision_therapy_active_session';

    // LocalStorage key for clinic settings
    const CLINIC_SETTINGS_KEY = 'vision_clinic_settings';

    // LocalStorage key for exam history (EMR History Viewer)
    const EMR_HISTORY_KEY = 'vision_emr_history_v1';

    // LocalStorage key for anaglyph color calibration
    const CALIBRATION_KEY = 'vision_color_calibration';

    // Global calibrated colors (default: soft Red and Cyan for anaglyph)
    window.__anaglyphColors = { red: '#FF4D4D', cyan: '#4DFFFF' };

    // Color calibration palettes - 8 shades from dark to light
    const CALIBRATION_PALETTES = {
        red: ['#FF4D4D', '#FF6666', '#FF8080', '#FF9999', '#FFB3B3', '#FFCCCC', '#FFE0E0', '#FFF0F0'],
        cyan: ['#4DFFFF', '#66FFFF', '#80FFFF', '#99FFFF', '#B3FFFF', '#CCFFFF', '#E0FFFF', '#F0FFFF']
    };

    // Available test names for manual entry datalist
    const TEST_NAMES_LIST = [
        'Schober Heterophoria',
        'Dynamic Fusional Vergence',
        'Dynamic Fixation Stability',
        'Preferential Looking Heidi',
        'LogMAR Distance VA',
        'ETDRS Distance VA',
        'Snellen Chart',
        'Number Chart',
        'Landolt C',
        'HOTV Letters',
        'Tumbling E',
        'Sloan Letters',
        'Lea Symbols Circle',
        'Lea Symbols Heart',
        'Lea Symbols House',
        'Lea Symbols Square',
        'Ishihara Color Test',
        'HRR Color Vision (Screening)',
        'Pelli-Robson Contrast',
        'Duochrome Test',
        'JCC (Jackson Cross Cylinder)',
        'Astigmatism (JCC Simulation)',
        'Worth 4 Dot',
        'Crosstalk 3D',
        'Red Desaturation',
        'Retina Amsler',
        'Neuro OKN',
        'Near LogMAR',
        'Near Lea Symbols',
        'Near N-Point',
        'Auckland LogMAR'
    ];

    // Manual Entry Modal elements reference
    let manualEntryModal = null;

    // Clinic Settings Modal element reference
    let clinicSettingsModal = null;

    // History Modal element reference
    let historyModal = null;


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
    function buildPatientId(phone, name, yob) {
        const phonePart = (phone || 'UNKNOWN').trim();
        const namePart = normalizeString(name || '');
        const yobPart = (yob || 'NOYOB').trim();
        return `${phonePart}_${namePart}_${yobPart}`;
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
        try {
            const queue = window.OfflineSyncQueue;
            if (queue && typeof queue.enqueuePatient === 'function') {
                queue.enqueuePatient(patientId, profile);
                return;
            }
        } catch (e) { /* ignore */ }
        queuePendingPatientSync(patientId, profile);
    }

    /**
     * Ghi nhận bệnh nhân đang khám + đồng bộ level rồi mở phiên khám.
     * Tách ra để nhánh online/offline/cache dùng chung một hành vi.
     */
    function startExamForPatient(patientId, nameInput, yearInput, protocolInput) {
        if (typeof window.SettingsStore !== 'undefined') {
            window.SettingsStore.set("currentPatientId", patientId);
            window.SettingsStore.set("currentPatientName", nameInput);
            window.SettingsStore.set("currentPatientYob", yearInput);
            window.SettingsStore.set("currentProtocol", protocolInput);
        } else {
            localStorage.setItem("currentPatientId", patientId);
            localStorage.setItem("currentPatientName", nameInput);
            localStorage.setItem("currentPatientYob", yearInput);
            localStorage.setItem("currentProtocol", protocolInput);
        }
        if (typeof window.migrateTherapyLevelsToPatient === 'function') {
            // [FIX LEVEL] Chuyển khóa level toàn cục cũ → khóa riêng theo bệnh nhân
            window.migrateTherapyLevelsToPatient(patientId);
        }
        // [CẢI THIỆN SPLASH + HIỆU NĂNG] Đồng bộ level M1..M12 bằng 1 lần chạy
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
        hideModal(startExamModal);
        const formEl = document.getElementById("start-exam-form");
        if (formEl) formEl.reset();
        const nmEl = document.getElementById("patient-name");
        const ybEl = document.getElementById("patient-yob");
        if (nmEl) nmEl.disabled = false;
        if (ybEl) ybEl.disabled = false;
        startExam(nameInput, yearInput, patientId);
    }

    /** Mở phiên khám offline: hồ sơ vào Outbox, phiên chạy ngay trên máy. */
    function startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput) {
        enqueuePatientForSync(patientId, {
            phone: phoneInput,
            patientName: nameInput,
            yob: yearInput,
            examTimestamp: Date.now(),
            status: "Active",
            protocol: protocolInput
        });
        startExamForPatient(patientId, nameInput, yearInput, protocolInput);
        try {
            showToast('📴 Đang offline — phiên khám lưu trên máy, hồ sơ sẽ tự đồng bộ khi có mạng.');
        } catch (x) { /* ignore */ }
    }

    async function handleSessionStart(event) {
        event.preventDefault();

        let phone = document.getElementById("input_phone") ? document.getElementById("input_phone").value.trim() : "";
        let name = document.getElementById("patient-name") ? document.getElementById("patient-name").value.trim() : "";
        let yob = document.getElementById("patient-yob") ? document.getElementById("patient-yob").value.trim() : "";
        const protocolInput = document.getElementById("input_protocol") ? document.getElementById("input_protocol").value : "exam";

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

        const patientId = buildPatientId(phoneInput, nameInput, yearInput);

        const patientRef = db.collection("Patients").doc(patientId);

        // [B4] Offline-first: khi đã biết mất WAN thì KHÔNG chờ get() mạng
        // (Firestore persistence treo vô hạn). Đọc cache 1.5s → có hồ sơ thì
        // mở bình thường, không có thì mở phiên offline + xếp hồ sơ vào Outbox.
        if (!isWanOnline()) {
            const cachedDoc = await readPatientDocFromCache(patientRef, 1500);
            if (cachedDoc && cachedDoc.exists) {
                startExamForPatient(patientId, nameInput, yearInput, protocolInput);
            } else {
                startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput);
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
                startOfflineExamSession(patientId, phoneInput, nameInput, yearInput, protocolInput);
                return;
            }
        }

        try {
            if (doc.exists) {
                startExamForPatient(patientId, nameInput, yearInput, protocolInput);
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
        const patientId = buildPatientId(phoneInput, nameInput, yearInput);
        const patientRef = db.collection("Patients").doc(patientId);
        const dataToSave = {
            phone: phoneInput,
            patientName: nameInput,
            yob: yearInput,
            examTimestamp: Date.now(),
            status: "Active",
            protocol: protocolInput
        };

        // [B4] Offline: không chờ mạng, đưa hồ sơ vào Outbox rồi mở phiên ngay.
        if (!isWanOnline()) {
            enqueuePatientForSync(patientId, dataToSave);
            startExamForPatient(patientId, nameInput, yearInput, protocolInput);
            try { showToast('📴 Đang offline — hồ sơ xếp hàng, tự đồng bộ khi có mạng.'); } catch (x) { /* ignore */ }
            return;
        }

        try {
            // [B4] set() timeout 4s: mạng chập chờn → chuyển sang Outbox thay vì treo.
            await withPromiseTimeout(patientRef.set(dataToSave), 4000, 'timeout');
            startExamForPatient(patientId, nameInput, yearInput, protocolInput);
        } catch (error) {
            // Mất mạng/timeout: KHÔNG chặn bác sĩ — xếp Outbox + mở phiên ngay.
            if (!isAuthOrPermissionError(error)) {
                enqueuePatientForSync(patientId, dataToSave);
                startExamForPatient(patientId, nameInput, yearInput, protocolInput);
                try { showToast('📴 Chưa gửi được hồ sơ lên máy chủ — đã xếp hàng đồng bộ.'); } catch (x) { /* ignore */ }
                return;
            }
            console.error("Lỗi tạo hồ sơ:", error);
            showGlobalDialogSafe(firebaseErrorMessage(error), { title: 'Lỗi kết nối', type: 'error' });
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
            try { if (typeof _compactEmrHistory === 'function') _compactEmrHistory(); } catch (x) { /* ignore */ }
            try { if (typeof _vacuumEmrSessions === 'function') _vacuumEmrSessions(); } catch (x) { /* ignore */ }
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

    /** Khóa hàng đợi hồ sơ tạo khi offline, chờ có mạng đẩy lên Firestore. */
    const PENDING_PATIENT_SYNC_KEY = 'vision_pending_patient_sync';

    /** Xếp hồ sơ vào hàng chờ (dedupe theo patientId, best-effort). */
    function queuePendingPatientSync(patientId, profile) {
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

    function init() {
        // Tự phục hồi cấu hình nếu localStorage bị trình duyệt xóa (đóng/khởi động lại)
        if (typeof window.SettingsStore !== 'undefined') {
            window.SettingsStore.heal();
        }
        loadColorCalibration();
        createUI();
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
        statusContainer.appendChild(endExamBtn);

        examContainer.appendChild(statusContainer);

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình (về phía cuối header).
        // Neo vào #sidebar-title để giữ đúng thứ tự: khám → cài đặt → lịch sử → biểu đồ.
        navbarHeader.insertBefore(examContainer, navbarHeader.querySelector('#sidebar-title'));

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

        // Create Clinic Settings UI (defensive - wrapped in try/catch)
        try {
            createClinicSettingsUI();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create Clinic Settings UI:', e);
        }

        // Create History Viewer UI (defensive - wrapped in try/catch)
        try {
            createHistoryViewerUI();
        } catch (e) {
            console.error('[ExamSessionManager] Failed to create History Viewer UI:', e);
        }
    }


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

        closeBtn.addEventListener('click', () => hideModal(startExamModal));
        cancelBtn.addEventListener('click', () => hideModal(startExamModal));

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

    /**
     * Helper: Safely parse clinical_metrics object to readable string
     * @param {object|string|null} metrics
     * @returns {string}
     */
    function formatClinicalMetrics(metrics) {
        if (!metrics || metrics === 'N/A') return 'N/A';
        if (typeof metrics === 'object') {
            return Object.entries(metrics)
                .map(([key, value]) => {
                    // Blur = null (mốc "Không có Nhòe") hiển thị X thay vì ô trống.
                    const display = (value === null && /blur/i.test(String(key))) ? 'X' : value;
                    return `${escapeHtml(key)}: ${escapeHtml(display)}`;
                })
                .join('<br>');
        }
        return escapeHtml(metrics);
    }

    /**
     * Nhận định lâm sàng tham chiếu cho từng bài test (dùng cho báo cáo/PDF).
     * Không thay thế chẩn đoán của bác sĩ; chỉ là mốc tham chiếu tự động.
     * @param {{test_type:string, clinical_metrics:object|string}} result
     * @returns {string}
     */
    function getClinicalInterpretation(result) {
        if (!result) return '—';
        const type = String(result.test_type || '').toLowerCase();
        const metrics = result.clinical_metrics;
        if (!metrics || typeof metrics !== 'object') return '—';

        const find = (needles) => {
            const list = Array.isArray(needles) ? needles : [needles];
            for (const [k, v] of Object.entries(metrics)) {
                const lk = String(k).toLowerCase();
                if (list.some((n) => lk.includes(String(n).toLowerCase()))) return v;
            }
            return null;
        };
        const num = (v) => {
            if (v === null || v === undefined) return null;
            const n = parseFloat(String(v).replace(',', '.'));
            return isNaN(n) ? null : n;
        };

        // HRR-Style (Sàng lọc sắc giác hình học) — đặt TRƯỚC nhánh D-15 để
        // không bị regex 'sắc giác' chung bắt nhầm.
        if (/hrr|sắc giác hrr/.test(type)) {
            const od = String(find(['od', 'mắt phải']) || '');
            const os = String(find(['os', 'mắt trái']) || '');
            const asym = String(find(['bất đối xứng', 'asymmetry']) || '');
            const rel = String(find(['độ tin cậy', 'reliability']) || '').toLowerCase();
            const both = `${od} ${os}`;

            let out;
            if (/có|yes|⚠️/i.test(asym)) {
                out = '⚠️ Bất đối xứng sắc giác giữa 2 mắt — gợi ý bệnh lý võng mạc / thần kinh thị giác mắc phải; ' +
                    'cần kiểm tra RAPD, Red Desaturation, Amsler và OCT.';
                const bits = [];
                if (od) bits.push(`OD: ${od}`);
                if (os) bits.push(`OS: ${os}`);
                if (bits.length) out += ` (${bits.join(' · ')})`;
            } else if (/nghi|bất thường|protan|deutan|tritan|hỗn hợp|không phân loại/i.test(both)) {
                out = '⚠️ Nghi bất thường sắc giác trên bản HRR-Style — cần đối chiếu lâm sàng và làm Farnsworth D-15.';
                const bits = [];
                if (od) bits.push(`OD: ${od}`);
                if (os) bits.push(`OS: ${os}`);
                if (bits.length) out += ` (${bits.join(' · ')})`;
            } else {
                out = 'Sàng lọc HRR-Style trong giới hạn bình thường (demo hợp lệ, 6/6 bảng sàng lọc).';
            }
            if (/low|thấp/.test(rel)) {
                out += ' (Độ tin cậy hiển thị thấp — cần kiểm tra lại dưới điều kiện chuẩn)';
            }
            return out;
        }

        // Farnsworth–Munsell D-15 (khám sắc giác định lượng)
        if (/farnsworth|d-15|d15|sắc giác/.test(type)) {
            const cls = String(find(['phân loại', 'classification']) || '').toLowerCase();
            const c = num(find(['c-index']));
            const s = num(find(['s-index']));
            const major = num(find(['đường cắt', 'major crossings']));
            const rel = String(find(['độ tin cậy', 'reliability']) || '').toLowerCase();

            let out = 'D-15 trong giới hạn bình thường / không ghi nhận rối loạn rõ';
            if (/protan/.test(cls)) out = 'Rối loạn sắc giác trục Protan (đỏ)';
            else if (/deutan/.test(cls)) out = 'Rối loạn sắc giác trục Deutan (lục)';
            else if (/tritan/.test(cls)) out = 'Rối loạn sắc giác trục Tritan (xanh–vàng)';
            else if (/nonspecific|mixed|không đặc hiệu|hỗn hợp/.test(cls)) {
                out = 'Rối loạn sắc giác không đặc hiệu / hỗn hợp — cần đối chiếu lâm sàng';
            }

            const bits = [];
            if (c !== null) bits.push(`C-index ${c.toFixed(2)}`);
            if (s !== null) bits.push(`S-index ${s.toFixed(2)}`);
            if (major !== null) bits.push(`${major} major crossing${major === 1 ? '' : 's'}`);
            if (bits.length) out += ` (${bits.join(', ')})`;
            if (rel && rel !== 'high') out += ' — độ tin cậy chưa cao, diễn giải thận trọng';
            return out;
        }

        // Ishihara / sàng lọc sắc giác giả đồng màu (Đỏ–Lục)
        if (/ishihara|sắc giác/.test(type)) {
            const demo = String(find(['bảng mẫu', 'demo']) || '');
            const score = String(find(['điểm sàng lọc']) || '').trim();
            const axis = String(find(['phân loại trục']) || '').trim();
            const nhan = String(find(['nhận định']) || '').trim();

            if (/không đạt|sai bảng mẫu|⚠️/i.test(demo) || /sai bảng mẫu/i.test(nhan)) {
                return '⚠️ Không đạt bảng mẫu (12) — cần kiểm tra lại hợp tác/thị lực; kết quả sàng lọc không đáng tin cậy';
            }
            if (/bất đối xứng/i.test(nhan)) {
                const detail = score ? `${score} bảng sàng lọc đúng` : '';
                const axisText = axis || 'Rối loạn Đỏ–Lục (chưa phân định rõ trục)';
                return `⚠️ ${detail ? detail + ' · ' : ''}${axisText} · Bất đối xứng OD/OS — ` +
                    'cần kiểm tra RAPD, Red Desaturation và OCT';
            }
            if (/bất thường/i.test(nhan)) {
                const detail = score ? `${score} bảng sàng lọc đúng` : '';
                const axisText = axis || 'Rối loạn Đỏ–Lục (chưa phân định rõ trục)';
                return `⚠️ ${detail ? detail + ' · ' : ''}${axisText} — cần khám chuyên sâu / Anomaloscope`;
            }
            // Kiểm tra "bình thường" TRƯỚC "giới hạn": câu bình thường có chứa
            // cụm "trong giới hạn sàng lọc" nên nếu đảo thứ tự sẽ bị phân loại nhầm.
            if (/bình thường/i.test(nhan)) {
                return `✅ Sắc giác Đỏ–Lục trong giới hạn sàng lọc (${score || '—'}) — tham chiếu, không loại trừ trục Tritan`;
            }
            if (/giới hạn/i.test(nhan)) {
                return `Giới hạn (${score || '—'}) — theo dõi / khám lại bằng bộ 24 bảng`;
            }
            if (/chưa chấm đủ/i.test(nhan)) {
                return `Chưa chấm đủ bảng sàng lọc (${score || '—'}) — chưa thể kết luận`;
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Auto BCVA (Crowding Eval): metric dạng
        // "Phase 1: [0.30] LogMAR | Phase 2: [≤ 0.10] LogMAR | Crowding: DƯƠNG TÍNH"
        if (/crowding|auto bcva/.test(type)) {
            const rows = Object.entries(metrics).map(([k, v]) => {
                const s = String(v);
                const st = s.match(/Crowding:\s*(DƯƠNG TÍNH|ÂM TÍNH)/i);
                const p1 = s.match(/Phase\s*1\s*[:=]\s*\[?\s*([^\]|]+)/i);
                return {
                    eye: String(k),
                    status: st ? st[1].toUpperCase() : '',
                    p1: p1 ? p1[1].trim() : '',
                };
            });
            const detail = (list) => list
                .map((r) => `${r.eye}${r.p1 ? ` (P1 ${r.p1})` : ''}`)
                .join('; ');
            const positive = rows.filter((r) => r.status.includes('DƯƠNG'));
            const negative = rows.filter((r) => r.status.includes('ÂM'));
            if (positive.length) return `Có hiệu ứng đám đông (Crowding +): ${detail(positive)}`;
            if (negative.length) return `Không có hiệu ứng đám đông (Crowding −): ${detail(negative)}`;
            return 'Chưa đủ dữ liệu để nhận định Crowding';
        }

        // Thị lực (ETDRS, Snellen, LogMAR, Auto VA, Near VA...)
        if (/etdrs|snellen|logmar|visual acuity|auto distance va|auto near va|near lea|hotv|numbers|tumbling|landolt|auckland|lea/.test(type)) {
            const logmar = num(find(['logmar', 'thị lực logmar']));
            if (logmar !== null) {
                if (logmar <= 0.1) return 'Thị lực tốt (LogMAR ≤ 0.10)';
                if (logmar <= 0.3) return 'Trong giới hạn bình thường (LogMAR ≤ 0.30)';
                if (logmar <= 0.5) return 'Giảm nhẹ (LogMAR 0.30–0.50)';
                return 'Giảm thị lực (LogMAR > 0.50) — cần đánh giá thêm';
            }
            const decimal = num(find(['hệ thập phân', 'decimal']));
            if (decimal !== null) {
                if (decimal >= 0.8) return 'Trong giới hạn bình thường (≥ 0.8 thập phân)';
                if (decimal >= 0.5) return 'Giảm nhẹ (0.5–0.8 thập phân)';
                return 'Giảm thị lực (< 0.5 thập phân) — cần đánh giá thêm';
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Auto Contrast E: metric dạng "OD (Mắt phải): 1.50 LogCS (~3.2%)"
        if (/auto contrast/.test(type)) {
            const vals = Object.values(metrics).map((v) => String(v));
            const logcsVals = vals.map((v) => {
                const m = v.match(/([0-9]+(?:\.[0-9]+)?)\s*LogCS/i);
                return m ? parseFloat(m[1]) : null;
            }).filter((v) => v !== null);
            if (logcsVals.length) {
                const min = Math.min(...logcsVals);
                if (min < 1.50) return `⚠️ Suy giảm độ nhạy tương phản (LogCS thấp nhất ${min.toFixed(2)} < 1.50)`;
                if (min < 1.80) return `Giới hạn dưới bình thường (LogCS thấp nhất ${min.toFixed(2)})`;
                return `Độ nhạy tương phản bình thường (LogCS thấp nhất ${min.toFixed(2)})`;
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Pelli-Robson / độ nhạy tương phản
        if (/pelli|contrast/.test(type)) {
            const logcs = num(find(['logcs']));
            if (logcs !== null) {
                if (logcs >= 1.80) return 'Độ nhạy tương phản bình thường (LogCS ≥ 1.80)';
                if (logcs >= 1.65) return 'Giới hạn dưới bình thường (LogCS 1.65–1.79)';
                if (logcs < 1.50) return '⚠️ Suy giảm độ nhạy tương phản (LogCS < 1.50)';
                return 'Dưới ngưỡng tham chiếu — theo dõi';
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Stereo / RDS
        if (/stereo|rds|random dot|thị giác nổi/.test(type) && !/worth/.test(type)) {
            const arcsec = num(find(['arcsec', 'stereoacuity', 'giây cung']));
            if (arcsec !== null) {
                if (arcsec <= 40) return `Stereoacuity bình thường (≤ 40 arcsec)`;
                if (arcsec <= 100) return `Stereoacuity giảm nhẹ (${arcsec} arcsec)`;
                return `⚠️ Stereoacuity giảm (${arcsec} arcsec) — cần đánh giá thêm`;
            }
            const v = String(find(['kết quả', 'arcsec']) || '');
            if (v) return `Kết quả: ${v}`;
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Worth 4 Dot
        if (/worth/.test(type)) {
            const v = String(find(['kết quả', 'result']) || '').toLowerCase();
            if (v.includes('hợp thị')) return 'Hợp thị bình thường (4 hình)';
            if (v.includes('song thị')) return '⚠️ Song thị — cần đánh giá hợp thị';
            if (v.includes('ức chế')) return '⚠️ Có ức chế một mắt — cần đánh giá thêm';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Red desaturation
        if (/red desat|bão hoà/.test(type)) {
            // Format mới: cảm nhận OD/OS + mắt xỉn hơn + delta.
            const od = num(find(['cảm nhận mắt phải', 'cảm nhận od']));
            const os = num(find(['cảm nhận mắt trái', 'cảm nhận os']));
            const weaker = String(find(['mắt nhìn xỉn']) || '').trim();
            let delta = num(find(['chênh lệch od/os', 'chênh lệch']));

            // Tương thích format cũ: key 'OD (Mắt phải)' / 'OS (Mắt trái)'.
            const odLegacy = num(find(['od (mắt phải)']));
            const osLegacy = num(find(['os (mắt trái)']));
            const odValue = od !== null ? od : odLegacy;
            const osValue = os !== null ? os : osLegacy;
            if (delta === null && odValue !== null && osValue !== null) {
                delta = Math.abs(odValue - osValue);
            }

            if (odValue === null || osValue === null || delta === null) {
                return 'Chưa đủ dữ liệu để nhận định';
            }

            if (delta === 0) {
                return `Hai mắt cảm nhận bão hòa đỏ cân bằng (OD ${odValue}%, OS ${osValue}%)`;
            }

            const weakLabel = weaker || (odValue < osValue ? 'Mắt Phải (OD)' : 'Mắt Trái (OS)');
            if (delta < 15) {
                return `Chênh lệch nhẹ ${delta}% tại ${weakLabel} (OD ${odValue}%, OS ${osValue}%) — trong giới hạn theo dõi`;
            }
            const weakValue = odValue < osValue ? odValue : osValue;
            const otherValue = odValue < osValue ? osValue : odValue;
            return `⚠️ ${weakLabel} suy giảm bão hòa màu đỏ ${delta}% (chỉ đạt ${weakValue}% so với ${otherValue}%) — nghi ngờ tổn thương dẫn truyền dây thần kinh thị giác (Optic Neuropathy), khuyến nghị kiểm tra RAPD (Marcus Gunn)`;
        }

        // Neuro OKN
        if (/okn|rung giật nhãn cầu/.test(type)) {
            const outcome = String(find(['đáp ứng & kết luận', 'kết luận lâm sàng', 'đáp ứng']) || '').trim();
            const acuity = String(find(['thị lực quy đổi']) || '').trim();
            if (!outcome || /chưa chọn|chưa chấm/i.test(outcome)) return 'Chưa đủ dữ liệu để nhận định';
            const explicitlyNormal = /không có dấu hiệu parinaud|đối xứng 2 chiều|đối xứng 2 bên|bình thường/i.test(outcome);
            const abnormal = !explicitlyNormal && /không có|mất|dương tính|coma|parinaud|giảm|bất đối xứng|kẹt/i.test(outcome);
            const prefix = abnormal ? '⚠️ ' : '✅ ';
            return `${prefix}${outcome}${acuity ? ` · Thị lực quy đổi: ${acuity}` : ''}`;
        }

        // Duochrome
        if (/duochrome/.test(type)) {
            const v = String(find(['kết quả']) || '').toLowerCase();
            if (v.includes('bằng nhau')) return 'Cân bằng cầu tối ưu';
            if (v.includes('đỏ')) return 'Cần thêm −0.25 D (đỏ rõ hơn)';
            if (v.includes('xanh')) return 'Cần thêm +0.25 D (xanh rõ hơn)';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Amsler
        if (/amsler/.test(type)) {
            const distort = num(find(['số ô méo', 'méo hình'])) || 0;
            const scotoma = num(find(['số ô ám', 'ám điểm'])) || 0;
            if (distort + scotoma === 0) return 'Không ghi nhận vùng méo hình/ám điểm';
            return `⚠️ Có ${distort} ô méo hình và ${scotoma} ô ám điểm — cần đánh giá hoàng điểm`;
        }

        // Hợp thị động (Dynamic Fusional Vergence) tại 40 cm — BI/BO.
        // Tham chiếu Morgan (1944) / Scheiman & Wick: BI 13/21/13, BO 17/21/11;
        // ngưỡng CITT cho PFV: BO Blur/Break < 15Δ; Sheard: dự trữ ≥ 2 × phoria.
        if (/dynamic_fusional_vergence|dynamic fusional|hợp thị động/.test(type)) {
            const numLoose = (v) => {
                if (v === null || v === undefined) return null;
                const match = String(v).match(/-?\d+(?:[.,]\d+)?/);
                return match ? parseFloat(match[0].replace(',', '.')) : null;
            };
            const isCapped = (v) => /^\s*>/.test(String(v == null ? '' : v));
            const dirRaw = String(find(['hướng đo', 'direction']) || result.direction || '').toUpperCase();
            const dir = dirRaw.includes('BO') ? 'BO' : (dirRaw.includes('BI') ? 'BI' : '');
            const blurRaw = find(['blur', 'nhòe']);
            const breakRaw = find(['break', 'vỡ', 'tách']);
            const recoveryRaw = find(['recovery', 'phục hồi']);
            const blur = numLoose(blurRaw);
            const brk = numLoose(breakRaw);
            const rec = numLoose(recoveryRaw);
            const blurIsX = blurRaw !== null && blurRaw !== undefined &&
                String(blurRaw).trim().toUpperCase() === 'X';

            if (brk === null && rec === null) return 'Chưa đủ dữ liệu để nhận định (thiếu Break/Recovery)';

            const dirLabel = dir === 'BO' ? 'BO (PFV — quy tụ)'
                : (dir === 'BI' ? 'BI (NFV — phân kỳ)' : 'Hợp thị động');
            const blurText = (blurIsX || blur === null) ? 'X' : `${blur}`;
            const head = `${dirLabel}: ${blurText}/${brk !== null ? brk : '—'}/${rec !== null ? rec : '—'}Δ`;
            const notes = [];
            let abnormal = false;

            if (dir === 'BO') {
                const reserve = blur !== null ? blur : brk;
                if (reserve !== null && reserve < 15) {
                    abnormal = true;
                    notes.push(`dự trữ quy tụ ${blur !== null ? 'Blur' : 'Break'} < 15Δ — gợi ý giảm PFV (đối chiếu CITT/Sheard)`);
                }
            } else if (dir === 'BI') {
                if (brk !== null && brk < 13) {
                    abnormal = true;
                    notes.push('Break < 13Δ — dưới ngưỡng tham chiếu NFV (Scheiman & Wick)');
                } else if (brk !== null && brk < 17) {
                    notes.push('Break 13–16Δ — giới hạn dưới ±1 SD Morgan (17–25Δ), theo dõi');
                }
            }

            if (rec !== null) {
                const lowRec = dir === 'BO' ? 7 : 8;
                const wideGap = brk !== null && (brk - rec) > 10;
                const lowRatio = brk !== null && brk > 0 && rec < brk / 2;
                if (rec < lowRec || wideGap || lowRatio) {
                    abnormal = true;
                    notes.push('phục hồi kém (Rec thấp hoặc Break−Rec > 10Δ)');
                }
            }

            const phoria = numLoose(find(['phoria', 'lác ẩn', 'esophoria', 'exophoria']));
            const reserveForSheard = blur !== null ? blur : brk;
            if (phoria !== null && reserveForSheard !== null) {
                if (reserveForSheard < 2 * Math.abs(phoria)) {
                    abnormal = true;
                    notes.push(`không đạt Sheard (dự trữ ${reserveForSheard}Δ < 2 × phoria ${Math.abs(phoria)}Δ)`);
                } else {
                    notes.push(`đạt Sheard (dự trữ ${reserveForSheard}Δ ≥ 2 × phoria ${Math.abs(phoria)}Δ)`);
                }
            } else {
                notes.push('Sheard: cần phoria gần (Schober/cover test) để đối chiếu');
            }

            // Biên độ tổng Break = BI Break + BO Break (nếu phiên hiện tại có hướng kia).
            try {
                const all = Array.isArray(window.__currentExam?.results) ? window.__currentExam.results : [];
                const other = all.find((r) => {
                    if (!r || r === result) return false;
                    if (!/dynamic_fusional_vergence|dynamic fusional|hợp thị động/i.test(String(r.test_type || ''))) return false;
                    const otherDir = String(
                        (r.clinical_metrics && (r.clinical_metrics['Hướng đo'] || r.clinical_metrics['direction'])) ||
                        r.direction || ''
                    ).toUpperCase();
                    return dir && otherDir.includes(dir === 'BO' ? 'BI' : 'BO');
                });
                const otherBreak = other ? numLoose(other.clinical_metrics && other.clinical_metrics.break) : null;
                if (otherBreak !== null && brk !== null) {
                    const total = otherBreak + brk;
                    if (total < 30) notes.push(`biên độ tổng Break ${total}Δ < 30Δ — gợi ý hẹp`);
                    else if (total < 35) notes.push(`biên độ tổng Break ${total}Δ (30–34Δ) — giới hạn dưới`);
                    else notes.push(`biên độ tổng Break ${total}Δ`);
                }
            } catch (e) { /* không chặn báo cáo */ }

            // Ghi chú khi giá trị đã chạm trần hình học "> XΔ" (không kết luận thấp giả).
            if (isCapped(blurRaw) || isCapped(breakRaw) || isCapped(recoveryRaw)) {
                notes.push('giá trị "> XΔ" là giới hạn màn hình, không phải giá trị lâm sàng đầy đủ');
            }

            return `${abnormal ? '⚠️ ' : '✅ '}${head}${notes.length ? ' — ' + notes.join('; ') : ''}`;
        }

        // Schober heterophoria
        if (/schober/.test(type)) {
            const vals = Object.entries(metrics)
                .filter(([k]) => /prism|horizontal|vertical|lệch/.test(String(k).toLowerCase()))
                .map(([, v]) => num(v))
                .filter((v) => v !== null);
            if (vals.length === 0) return 'Chưa đủ dữ liệu để nhận định';
            const max = Math.max(...vals.map((v) => Math.abs(v)));
            if (max < 1) return 'Không có lệch đáng kể (< 1Δ)';
            return `⚠️ Lệch ${max.toFixed(2)}Δ — cần đánh giá lác ẩn`;
        }

        // Accommodation
        if (/accommodation|điều tiết/.test(type)) {
            const assessments = Object.entries(metrics)
                .filter(([k]) => /đánh giá|nhận định/.test(String(k).toLowerCase()))
                .map(([, v]) => String(v));
            if (assessments.some((v) => /thiểu năng/i.test(v))) return '⚠️ Thiểu năng điều tiết — cần đánh giá thêm';
            if (assessments.some((v) => /dưới ngưỡng/i.test(v))) return 'Dưới ngưỡng tham chiếu — theo dõi';
            if (assessments.length) return 'Trong giới hạn tham chiếu';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Maddox AC/A
        if (/maddox|ac\/a/.test(type)) {
            // acaInterpretation phải được ưu tiên trước acaRatio (cùng chứa 'aca').
            const interp = String(find(['acainterpretation', 'aca interpretation']) || '');
            const ratio = num(find(['acaratio', 'aca ratio']));
            if (/thấp/i.test(interp) || (ratio !== null && ratio < 3)) return '⚠️ AC/A thấp (< 3:1) — gợi ý thiểu năng hội tụ';
            if (/cao/i.test(interp) || (ratio !== null && ratio > 6)) return '⚠️ AC/A cao (> 6:1) — gợi ý hội tụ quá mức';
            if (/bình thường/i.test(interp) || (ratio !== null && ratio >= 3 && ratio <= 5)) return 'AC/A trong giới hạn bình thường (3–5:1)';
            if (ratio !== null) return 'AC/A giới hạn trên (5–6:1) — theo dõi';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Astigmatism axis
        if (/astigmatism|loạn thị/.test(type)) {
            const axis = find(['trục trụ âm', 'axis']);
            if (axis) return `Trục trụ âm dự kiến: ${axis}`;
            return 'Chưa đủ dữ liệu để nhận định';
        }

        return '—';
    }

    /**
     * Global function to refresh all active test views with new anaglyph colors.
     * Called after saveClinicSettings() updates window.__anaglyphColors.
     */
    window.refreshTestViews = function() {
        // Schober Test: check if canvas is visible on DOM
        const schoberCanvas = document.getElementById('schober-canvas');
        if (schoberCanvas && schoberCanvas.offsetParent !== null && typeof SchoberTestRender === 'function') {
            SchoberTestRender();
        }

        // Worth 4 Dot: check if SVG container is visible
        const worthSvg = document.querySelector('.worth4dot-svg');
        if (worthSvg && typeof Worth4DotRender === 'function') {
            Worth4DotRender();
        }

        // Stereo Anaglyph: check if canvas is visible
        const stereoCanvas = document.getElementById('stereo-canvas');
        if (stereoCanvas && stereoCanvas.offsetParent !== null && typeof StereoAnaglyphRefresh === 'function') {
            StereoAnaglyphRefresh();
        }

        // Dynamic Vergence: cập nhật màu 2 lớp anaglyph theo cài đặt mới.
        const dvSidebar = document.getElementById('dv-sidebar');
        if (dvSidebar) {
            const dvMod = (typeof window.__getTestModule === 'function')
                ? window.__getTestModule('dynamic-vergence') : null;
            if (dvMod && typeof dvMod.refreshColors === 'function') {
                dvMod.refreshColors();
            }
        }

        // Dynamic Fixation: check if fixation container exists
        const dfContainer = document.getElementById('dynamic-fixation-container');
        if (dfContainer && dfContainer.offsetParent !== null && typeof DynamicFixationRefresh === 'function') {
            DynamicFixationRefresh();
        }
    };

    /**
     * Helper: Generate report HTML for both Modal View and Print
     * @param {boolean} isPrintMode - true for print layout, false for modal layout
     * @returns {string}
     */
    /**
     * Helper: Generate report HTML for both Modal View and Print
     * @param {boolean} isPrintMode - true for print layout, false for modal layout
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     * @returns {string}
     */
    /**
     * Badge cảnh báo "Chưa hiệu chuẩn màn hình" trên báo cáo (modal + PDF).
     * Hiện khi: chưa có pxPerMm, hoặc đang ở chế độ demo (bỏ qua hiệu chỉnh),
     * hoặc màn hình hiện tại khác lúc hiệu chuẩn.
     * @returns {string} HTML (rỗng nếu đã hiệu chuẩn đúng)
     */
    function generateUncalibratedBadge() {
        try {
            const isDemo = sessionStorage.getItem('vision-demo-uncalibrated') === '1';
            const valid = (typeof window.isCalibrationValid === 'function')
                ? window.isCalibrationValid()
                : (parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm') || '0') > 0);
            if (valid && !isDemo) return '';
            const why = isDemo
                ? 'Đang xem demo (bỏ qua hiệu chuẩn trong phiên này)'
                : 'Màn hình chưa được hiệu chuẩn thẻ tín dụng';
            return `
                <div style="background:#fef3c7; border:2px solid #f59e0b; color:#92400e; border-radius:8px;
                            padding:10px 14px; margin:12px 0; font-size:13px; font-weight:600; text-align:center;">
                    ⚠️ ${why} — Kết quả đo có thể KHÔNG chính xác về mặt lâm sàng.
                </div>
            `;
        } catch (e) {
            return '';
        }
    }

    function generateReportHTML(isPrintMode, examData = null) {
        const exam = examData || window.__currentExam;
        const startDate = new Date(exam.startTime);
        
        let formattedDate, formattedTime;
        if (isPrintMode) {
            formattedDate = startDate.toLocaleDateString('vi-VN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
        } else {
            formattedDate = startDate.toLocaleDateString('vi-VN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
            formattedTime = startDate.toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit'
            });
        }

        // Build patient info rows (supports both old format with patientYOB and legacy format without)
        // [XSS] Mọi chuỗi nhập tay (họ tên, năm sinh) được escape trước khi chèn vào HTML
        const patientYOB = exam.patientYOB || 'N/A';
        const patientAge = exam.patientAge || 'N/A';
        const safePatientName = escapeHtml(exam.patientName);
        const safePatientYOB = escapeHtml(patientYOB);
        const safePatientAge = escapeHtml(patientAge);
        const ageSuffix = (patientYOB !== 'N/A' && patientAge !== 'N/A')
            ? ` (${safePatientAge} tuổi)`
            : '';
        let patientInfoRows = '';

        if (isPrintMode) {
            patientInfoRows = `
                <tr><td class="label">Họ và tên:</td><td>${safePatientName}</td></tr>
                <tr><td class="label">Năm sinh:</td><td>${safePatientYOB}${ageSuffix}</td></tr>
                <tr><td class="label">Ngày khám:</td><td>${formattedDate}</td></tr>
            `;
        } else {
            patientInfoRows = `
                <tr><td class="label">Họ và tên:</td><td>${safePatientName}</td></tr>
                <tr><td class="label">Năm sinh:</td><td>${safePatientYOB}${ageSuffix}</td></tr>
                <tr><td class="label">Ngày khám:</td><td>${formattedDate} ${formattedTime || ''}</td></tr>
            `;
        }

        let html = '';

        if (isPrintMode) {
            // Print mode HTML structure
            html += `<div class="print-report">`;

            // Inject clinic header if settings exist
            const clinicHeader = generateClinicHeaderHTML();
            if (clinicHeader) {
                html += clinicHeader;
            }

            html += `
                <div class="print-header">
                    <h1>PHÒNG KHÁM NHÃN KHOA</h1>
                    <h2>BÁO CÁO KẾT QUẢ KHÁM MẮT</h2>
                </div>
                ${generateUncalibratedBadge()}
                <div class="print-patient-info">
                    <h3>THÔNG TIN BỆNH NHÂN</h3>
                    <table class="print-table">
                        ${patientInfoRows}
                    </table>
                </div>
                <div class="print-results">
                    <!-- PHẦN I: KHÁM & CHẨN ĐOÁN -->
                    <h3 style="font-size: 18px; font-weight: bold; color: #1e293b; margin-bottom: 15px; padding-bottom: 8px; border-bottom: 2px solid #10b981;">PHẦN I: KHÁM & CHẨN ĐOÁN</h3>
            `;
        } else {
            // Modal view HTML structure
            // Inject clinic header if settings exist
            const clinicHeader = generateClinicHeaderHTML();
            if (clinicHeader) {
                html += `<div class="clinic-report-header-wrapper">${clinicHeader}</div>`;
            }

            html += `
                <div class="report-patient-info">
                    <h4>Thông tin bệnh nhân</h4>
                    <table class="report-table">
                        ${patientInfoRows}
                    </table>
                </div>
                ${generateUncalibratedBadge()}
                <div class="report-results">
                    <!-- PHẦN I: KHÁM & CHẨN ĐOÁN -->
                    <h4 style="font-size: 16px; font-weight: bold; color: #1e293b; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #10b981;">PHẦN I: KHÁM & CHẨN ĐOÁN</h4>
            `;
        }

        // [CẢI THIỆN] Chỉ hiển thị PHIÊN HIỆN TẠI trên báo cáo: exam trong RAM đã
        // hydrate TOÀN BỘ lịch sử bệnh nhân từ emr_patient_sessions — nếu không
        // lọc, báo cáo (modal / in / PDF) sẽ trùng lặp kết quả các phiên trước.
        // Áp dụng cho mọi nguồn (currentExam, history) khi có startTime hợp lệ.
        const reportStartTs = Number(exam.startTime) || 0;
        const _inCurrentSession = (r) => {
            if (!r || r.timestamp == null || !reportStartTs) return true;
            const ts = _tsMs(r.timestamp);
            return !isNaN(ts) && ts >= reportStartTs;
        };

        // [FIX] Guard legacy: phiên khám cũ có thể không có mảng results
        const examResults = (Array.isArray(exam.results) ? exam.results : []).filter(_inCurrentSession);
        const reportTherapyRecords = (Array.isArray(exam.therapy_records) ? exam.therapy_records : []).filter(_inCurrentSession);

        // [P#4] Sắp xếp kết quả theo thứ tự lâm sàng chuẩn để Báo cáo EMR liền mạch:
        // 1) Thị lực Nhìn Xa → 2) Nhìn Gần → 3) Tương phản → 4) Hình nổi → 5) còn lại
        const CLINICAL_ORDER = {
            'Auto Distance VA': 1, 'Auto BCVA (Crowding Eval)': 1, 'Tumbling E': 1,
            'LogMAR Distance VA': 1, 'ETDRS Distance VA': 1, 'Snellen Chart': 1,
            'Auto Near VA': 2, 'Near LogMAR': 2, 'Near Lea Symbols': 2,
            'Auto Contrast E': 3, 'Retina Pelli-Robson': 3, 'Retina Contrast': 3,
            'Auto Stereo Random Dot': 4, 'Worth 4 Dot': 4,
            'HRR Color Vision (Screening)': 5,
        };
        const _clinicalRank = (r) => (r && CLINICAL_ORDER[r.test_type] != null) ? CLINICAL_ORDER[r.test_type] : 5;
        const orderedResults = examResults.slice().sort((a, b) => _clinicalRank(a) - _clinicalRank(b));

        if (orderedResults.length === 0) {
            html += '<p>Chưa có kết quả bài test nào.</p>';
        } else {
            if (isPrintMode) {
                html += `
                    <table class="print-table results-table">
                        <thead>
                            <tr><th>STT</th><th>Tên bài test</th><th>Kết quả lâm sàng</th><th>Nhận định Lâm sàng Tham chiếu</th></tr>
                        </thead>
                        <tbody>
                `;
            } else {
                html += `
                    <table class="report-table results-table">
                        <thead>
                            <tr><th>STT</th><th>Tên bài test</th><th>Kết quả lâm sàng</th><th>Nhận định Lâm sàng Tham chiếu</th><th>Thời gian</th></tr>
                        </thead>
                        <tbody>
                `;
            }

            orderedResults.forEach((result, index) => {
                const resultTime = new Date(result.timestamp);
                const timeStr = resultTime.toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit'
                });
                const metricsStr = formatClinicalMetrics(result.clinical_metrics);
                const safeTestType = escapeHtml(result.test_type);
                const interpretation = escapeHtml(getClinicalInterpretation(result));

                if (isPrintMode) {
                    html += `
                        <tr>
                            <td>${index + 1}</td>
                            <td>${safeTestType}</td>
                            <td>${metricsStr}</td>
                            <td>${interpretation}</td>
                        </tr>
                    `;
                } else {
                    html += `
                        <tr>
                            <td>${index + 1}</td>
                            <td>${safeTestType}</td>
                            <td>${metricsStr}</td>
                            <td>${interpretation}</td>
                            <td>${timeStr}</td>
                        </tr>
                    `;
                }
            });

            html += '</tbody></table>';
        }

        // ================================================================
        //  UNIFIED REPORT: Add PART I header & PART II Therapy Section
        //  Position: After results table, before footer
        // ================================================================
        
        if (isPrintMode) {
            html += `
                </div>
                <!-- PHẦN I: KHÁM & CHẨN ĐOÁN - Header already added above results table -->
                
                <!-- PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY) -->
                <div class="therapy-report-section" style="margin-top: 30px; page-break-inside: avoid;">
                    <h3 style="font-size: 18px; font-weight: bold; color: #1e293b; margin-bottom: 15px; padding-bottom: 8px; border-bottom: 2px solid #3b82f6;">PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY)</h3>
                    ${window.generateTherapyReportHTML ? window.generateTherapyReportHTML(exam.patientId || '', reportTherapyRecords) : '<p style="font-style: italic; color: #64748b;">Không có dữ liệu huấn luyện.</p>'}
                </div>
                
                <div class="print-footer">
                    <p>--- HẾT ---</p>
                    <p><em>Báo cáo được tạo tự động bởi Hệ thống Khám Mắt</em></p>
                </div>
            </div>
            `;
        } else {
            html += `
                </div>
                <!-- PHẦN I: KHÁM & CHẨN ĐOÁN - Header already added above results table -->
                
                <!-- PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY) -->
                <div class="therapy-report-section" style="margin-top: 30px;">
                    <h4 style="font-size: 16px; font-weight: bold; color: #1e293b; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #3b82f6;">PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY)</h4>
                    ${window.generateTherapyReportHTML ? window.generateTherapyReportHTML(exam.patientId || '', reportTherapyRecords) : '<p style="font-style: italic; color: #64748b;">Không có dữ liệu huấn luyện.</p>'}
                </div>
            </div>
            `;
        }

        return html;
    }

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
            const savedData = localStorage.getItem(SESSION_STORAGE_KEY);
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
                }
            }

            // [CẢI THIỆN SPLASH + HIỆU NĂNG] Đồng bộ level M1..M12 bằng 1 lần chạy
            // (1 truy vấn Firebase; __levelSyncPending cho Lobby hiện "đang đồng bộ")
            if (typeof window.syncAllTherapyLevels === 'function') {
                window.syncAllTherapyLevels(localStorage.getItem('currentPatientId'));
            } else if (typeof window.syncM12ProgressFromFirebase === 'function') {
                if (localStorage.getItem('currentPatientId')) {
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M12');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M1');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M2');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M5');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M7');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M8');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M9');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M10');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M11');
                    window.syncM12ProgressFromFirebase(localStorage.getItem('currentPatientId'), 'M4');
                }
            }
        } catch (e) {
            console.error('[ExamSessionManager] Failed to restore session:', e);
            localStorage.removeItem(SESSION_STORAGE_KEY);
        }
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

    // Try to auto-detect current module and trigger its internal save
    function tryAutoDetectAndSave() {
        // Check for Schober test canvas
        const schoberCanvas = document.getElementById('schober-canvas');
        if (schoberCanvas && schoberCanvas.offsetParent !== null) {
            // Trigger SchoberTest save if available
            if (window.SchoberTest && window.SchoberTest.prototype?.saveResults) {
                window.SchoberTest.prototype.saveResults.call(window.SchoberInstance);
                return true;
            }
        }

        // Check for Dynamic Vergence (module thật: #dv-sidebar + saveResults)
        const dvSidebar = document.getElementById('dv-sidebar');
        if (dvSidebar && dvSidebar.isConnected) {
            const dvMod = (typeof window.__getTestModule === 'function')
                ? window.__getTestModule('dynamic-vergence') : null;
            if (dvMod && typeof dvMod.saveResults === 'function') {
                return dvMod.saveResults() === true;
            }
        }

        // Check for Dynamic Fixation
        const dfContainer = document.getElementById('dynamic-fixation-container');
        if (dfContainer && dfContainer.offsetParent !== null) {
            if (window.DynamicFixation && window.DynamicFixation.prototype?.saveResults) {
                window.DynamicFixation.prototype.saveResults.call(window.DynamicFixationInstance);
                return true;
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
            const _isColorVision = !!(COLOR_VISION_TYPE_TO_TEST_ID[testResult.test_type]
                && testResult.color_vision_payload);
            const _inComboQueue = !_isColorVision && Array.isArray(window.__comboQueue) &&
                window.__comboQueue.includes(VISION_TYPE_TO_TEST_ID[testResult.test_type]);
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

    // Start exam
    function startExam(patientName, patientYOB, patientId) {
        // Calculate age from Year of Birth
        const age = patientYOB && !isNaN(parseInt(patientYOB))
            ? (new Date().getFullYear() - parseInt(patientYOB))
            : 'N/A';

        // patientId chuẩn theo format phone_name_yob (KHÔNG chứa timestamp):
        // cùng một bệnh nhân nhập trùng SĐT + Tên + Năm sinh luôn quy về cùng một ID,
        // tránh phân mảnh hồ sơ EMR. Timestamp chỉ được lưu ở thuộc tính riêng startTime.
        const canonicalPatientId = patientId
            || localStorage.getItem('currentPatientId')
            || buildPatientId('UNKNOWN', patientName || '', patientYOB || '');

        // [FIX MẤT DỮ LIỆU] Mở phiên khám mới cho bệnh nhân ĐÃ có lịch sử:
        // phục hồi toàn bộ therapy_records + results từ emr_patient_sessions
        // (append-only store). Trước đây startExam tạo phiên "sạch", và lần
        // addTherapyRecord đầu tiên GHI ĐÈ entry cũ → mất toàn bộ tiến trình
        // tập/khám các phiên trước (banner Combo, biểu đồ, level đều tụt về 0).
        let prevResults = [];
        let prevTherapyRecords = [];
        try {
            const prevSessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
            if (Array.isArray(prevSessions)) {
                const prevEntry = prevSessions.find(s => s && s.patientId === canonicalPatientId);
                if (prevEntry) {
                    if (Array.isArray(prevEntry.results)) prevResults = prevEntry.results;
                    if (Array.isArray(prevEntry.therapy_records)) prevTherapyRecords = prevEntry.therapy_records;
                }
            }
        } catch (e) { /* dữ liệu hỏng — chấp nhận phiên mới sạch */ }

        window.__currentExam = {
            patientName: patientName,
            patientYOB: patientYOB || 'N/A',
            patientAge: age,
            patientId: canonicalPatientId,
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
    }

    // Update exam UI
    function updateExamUI() {
        if (!window.__currentExam) return;

        const statusContainer = document.getElementById('exam-status-container');
        if (statusContainer) {
            statusContainer.style.display = 'flex';
        }

        if (startExamBtn) {
            startExamBtn.style.display = 'none';
        }

        if (examStatusText) {
            const exam = window.__currentExam;
            examStatusText.innerHTML = `👤 ${exam.patientName} - SN: ${exam.patientYOB || 'N/A'} (Đang khám)`;
        }
    }

    /**
     * Show report in modal view ("Chỉ xem kết quả")
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     * @param {boolean} isFromHistory - True if viewing from history (prevents saveToHistory on close)
     */
    function showReportModal(examData = null, isFromHistory = false) {
        const exam = examData || window.__currentExam;
        if (!exam) return;

        // Temporarily replace current exam for rendering
        const originalExam = window.__currentExam;
        window.__currentExam = exam;

        const reportContent = document.getElementById('report-content');
        if (!reportContent) {
            window.__currentExam = originalExam;
            return;
        }

        // Generate and inject report HTML using shared helper
        reportContent.innerHTML = generateReportHTML(false, exam);

        // Get the reset button and remove old listeners before adding new ones
        const resetBtn = document.getElementById('reset-session-btn');
        if (resetBtn) {
            // Clone and replace to remove all event listeners
            const newResetBtn = resetBtn.cloneNode(true);
            resetBtn.parentNode.replaceChild(newResetBtn, resetBtn);

            if (isFromHistory === true) {
                // History mode: Just close modal, NO resetSession
                newResetBtn.textContent = 'Đóng';
                newResetBtn.addEventListener('click', function() {
                    hideModal(reportModal);
                    // Restore original exam state
                    window.__currentExam = originalExam;
                });
            } else {
                // Normal mode: Close and reset session
                newResetBtn.textContent = 'Đóng & Hoàn Tất Khám';
                newResetBtn.addEventListener('click', function() {
                    hideModal(reportModal);
                    resetSession();
                });
            }
        }

        showModal(reportModal);
    }

    /**
     * Print report ("In Hồ Sơ")
     * Creates div, appends to body, waits 300ms for repaint, then calls window.print()
     * Uses window.onafterprint to cleanup and reset session
     */
    function printReport() {
        if (!window.__currentExam) return;

        // Generate report HTML using shared helper
        const reportHTML = generateReportHTML(true);

        // Create/Update print container and append to body
        printContainer.innerHTML = reportHTML;
        printContainer.style.display = 'block';
        document.body.appendChild(printContainer);

        // Wait 300ms for browser to repaint DOM before printing
        setTimeout(() => {
            window.print();
        }, 300);
    }

    // Hook afterprint để dọn dẹp sau khi hộp thoại in đóng.
    // Dùng addEventListener thay vì gán window.onafterprint (tránh ghi đè handler khác).
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const _handleAfterPrint = function() {
            // Remove print container from DOM
            if (printContainer && printContainer.parentNode) {
                printContainer.parentNode.removeChild(printContainer);
            }
            // Reset session after print completes
            resetSession();
        };
        if (window.__examAfterPrintBound !== true) {
            window.__examAfterPrintBound = true;
            window.addEventListener('afterprint', _handleAfterPrint);
        }
    }

    /**
     * Export report as PDF file using html2pdf.js
     * Creates a temporary element, renders it to PDF, and triggers download
     */
    /**
     * Export report as PDF file using html2pdf.js
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     */
    function exportPDF(examData = null) {
        const exam = examData || window.__currentExam;
        if (!exam) return;

        // Check if html2pdf library is loaded
        if (typeof html2pdf === 'undefined') {
            console.error('[ExamSessionManager] html2pdf library not loaded');
            showToast('Lỗi: Thư viện xuất PDF chưa được tải');
            return;
        }

        // Generate report HTML using shared helper (print mode)
        const element = document.createElement('div');
        element.className = 'print-report-container';
        element.innerHTML = generateReportHTML(true, exam);

        // [FIX] PDF trắng tinh: html2canvas (bundle html2pdf 0.10.1) đo sai chiều
        // cao = 0 khi phần tử được chụp có position: fixed/absolute. Phải giữ phần
        // tử ở flow tĩnh (position: static) với height:auto để chụp TRỌN nội dung
        // (kể cả báo cáo nhiều trang), rồi đặt nó vào wrapper off-screen để không
        // hiện flash khi đang render.
        // [FIX] Header/tên phòng khám bị cụt phía phải: html2pdf giới hạn chiều rộng
        // chụp đúng bằng vùng in được (A4 210mm − 2×margin 10mm = 190mm ≈ 719px);
        // phần tử rộng hơn (794px) sẽ bị CẮT BỎ phần thừa bên phải (chữ canh phải
        // như tên phòng khám/bác sĩ mất trước tiên). Nên đặt đúng width 190mm.
        element.style.cssText = 'position: static; width: 190mm; height: auto; overflow: visible; ' +
            'padding: 24px; margin: 0; color: #000; background: #fff; ' +
            'font-family: "Times New Roman", serif; box-sizing: border-box;';
        const printWrapper = document.createElement('div');
        printWrapper.style.cssText = 'position: absolute; top: 0; left: -9999px; width: 190mm; pointer-events: none;';
        printWrapper.appendChild(element);
        document.body.appendChild(printWrapper);

        // Create safe filename from patient name and date
        const date = new Date(exam.startTime);
        const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
        const safeName = exam.patientName
            .replace(/[^a-z0-9A-Z_À-ỹ]/gi, '_')
            .replace(/\s+/g, '_');
        const filename = `Kham_Mat_${safeName}_${dateStr}.pdf`;

        // PDF configuration
        const opt = {
            margin:       10,
            filename:     filename,
            image:        { type: 'jpeg', quality: 0.98 },
            html2canvas:  { scale: 2, useCORS: true, letterRendering: true },
            jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        // Show loading toast
        showToast('Đang tạo file PDF...');

        // Generate and save PDF
        html2pdf().set(opt).from(element).save().then(() => {
            showToast('Đã tải xuống file PDF thành công');
        }).catch((err) => {
            console.error('[ExamSessionManager] PDF export failed:', err);
            showToast('Lỗi: Không thể tạo file PDF');
        }).finally(() => {
            // Dọn DOM sau khi xong (kể cả lỗi) — chống rò rỉ phần tử
            if (printWrapper.parentNode) {
                printWrapper.parentNode.removeChild(printWrapper);
            }
        });
    }

    /**
     * [P#2] Trích OD/OS (Decimal) từ clinical_metrics của 1 kết quả thị lực.
     * Quét key chứa OD / MẮT PHẢI (và OS / MẮT TRÁI, OU / HAI MẮT).
     */
    function _extractODOS(metrics) {
        let od = null, os = null;
        // Auto BCVA (Crowding Eval) lưu dạng "Phase 1: [0.30] LogMAR | ...":
        // parseFloat thẳng sẽ ra NaN — đọc riêng giá trị Phase 1 (thị lực có
        // crowding), vẫn tương thích ngược với metric số/chuỗi cũ.
        const parseMetric = (v) => {
            if (typeof v === 'number') return isFinite(v) ? v : null;
            if (v == null) return null;
            const s = String(v);
            const m = s.match(/Phase\s*1\s*[:=]\s*\[?\s*(>?\s*-?\d+(?:\.\d+)?)/i);
            if (m) {
                const n = parseFloat(m[1].replace(/[^0-9.-]/g, ''));
                if (!isNaN(n)) return m[1].trim().startsWith('>') ? Math.max(n, 1) : n;
            }
            const n = parseFloat(s);
            return isNaN(n) ? null : n;
        };
        for (const [k, v] of Object.entries(metrics || {})) {
            const ku = String(k).toUpperCase();
            const num = parseMetric(v);
            if (num === null) continue;
            if (ku.includes('OD') || ku.includes('MẮT PHẢI')) od = num;
            else if (ku.includes('OS') || ku.includes('MẮT TRÁI')) os = num;
            else if (ku.includes('OU') || ku.includes('HAI MẮT') || ku.includes('CẢ HAI') || ku.includes('CẢ 2 MẮT')) { od = num; os = num; }
        }
        return { od, os };
    }

    /**
     * [P#2] Xây dựng các bản ghi thị lực (Xa/Gần) từ exam.results thành therapy-record
     * chuẩn, để có thể đẩy qua addTherapyRecord (ghi ĐỒNG THỜI vào emr_patient_sessions
     * local VÀ Firebase Sessions — hoạt động cả khi offline).
     * Gộp vào nhóm "Combo Đánh Giá Nhược Thị", truyền clinical_metrics thô (OD/OS)
     * để _captureVisionMetricsByTestId bắt theo test_id và ánh xạ vào trục y-va.
     */
    const VISION_TYPE_TO_TEST_ID = {
        'Auto Distance VA': 'far-vision-auto-distance-va',
        'Auto Near VA': 'near-vision-auto-near-va',
        'Auto BCVA (Crowding Eval)': 'far-vision-auto-bcva-crowding',
        'Auto Contrast E': 'retina-auto-contrast-e',
        'Auto Stereo Random Dot': 'binocular-auto-stereo-random-dot',
        'Tumbling E': 'far-vision-tumbling-e',
        'Near LogMAR': 'near-vision-logmar',
        'ETDRS Distance VA': 'far-vision-etdrs'
    };

    /**
     * NHÁNH RIÊNG cho khám sắc giác (D-15). TUYỆT ĐỐI không nhét vào
     * VISION_TYPE_TO_TEST_ID — nếu nhét sẽ bị ép thành 'Combo Đánh Giá
     * Nhược Thị' và cắt sạch arranged_sequence/C-index/pretest_context.
     */
    const COLOR_VISION_TYPE_TO_TEST_ID = {
        'Farnsworth D-15': 'color-vision-d15'
    };

    function _normalizeD15Sequence(seq) {
        return Array.isArray(seq) ? seq.map((capId) => String(capId)) : [];
    }

    /**
     * Tạo therapy-record cho một lần đo D-15, giữ đầy đủ payload có cấu trúc.
     * @param {Object} r kết quả visionTestCompleted
     * @returns {Object|null}
     */
    function _captureColorVisionRecord(r) {
        if (!r || !COLOR_VISION_TYPE_TO_TEST_ID[r.test_type]) return null;
        const payload = r.color_vision_payload;
        if (!payload || !payload.d15_result) return null;
        const d = payload.d15_result || {};
        const pre = payload.pretest_context || {};
        const eye = payload.eye || 'OD';
        const ts = r.timestamp || Date.now();
        const customData = {
            'Mắt': eye,
            'Phân loại': d.classification,
            'C-index': d.c_index,
            'S-index': d.s_index,
            'Đường cắt lớn': d.major_crossings_count,
            'Góc trục': d.confusion_angle_deg,
            'Lỗi bước': d.step_error_score,
            'Độ tin cậy': pre.reliability_level,
            color_vision_payload: payload,
            d15_result: { ...d, arranged_sequence: _normalizeD15Sequence(d.arranged_sequence) },
            pretest_context: pre,
            screening_result: payload.screening_result || { performed: false },
        };
        return {
            id: 'vision-color-vision-d15-' + eye + '-' + ts,
            timestamp: ts,
            gameName: 'Khám sắc giác D-15',
            test_id: 'color-vision-d15',
            test_type: 'Farnsworth D-15',
            category: 'diagnostic_color',
            durationSeconds: Math.round((Number(d.duration_ms) || 0) / 1000),
            clinical_metrics: r.clinical_metrics || {},
            metrics: { customData },
            opticalSettings: {
                correction_used: payload.correction_used,
                viewing_distance_cm: pre.viewing_distance_cm,
            },
        };
    }

    /**
     * Trả về therapy-record thị lực (Xa/Gần) cho MỘT kết quả khám lâm sàng,
     * hoặc null nếu test_type không phải thị lực hoặc thiếu OD/OS.
     * Dùng chung cho push ngay (visionTestCompleted) và saveToHistory (P#2).
     */
    function _captureSingleVisionRecord(r) {
        if (!r || !r.test_type || !VISION_TYPE_TO_TEST_ID[r.test_type]) return null;
        const { od, os } = _extractODOS(r.clinical_metrics);
        if (od === null && os === null) return null;
        return {
            id: 'vision-' + VISION_TYPE_TO_TEST_ID[r.test_type] + '-' + (r.timestamp || Date.now()),
            timestamp: r.timestamp || Date.now(),
            gameName: 'Combo Đánh Giá Nhược Thị',
            test_id: VISION_TYPE_TO_TEST_ID[r.test_type],
            durationSeconds: 0,
            metrics: { customData: { 'OD (Mắt phải)': od, 'OS (Mắt trái)': os } },
            opticalSettings: {}
        };
    }

    function _buildVisionTherapyRecords(results) {
        const out = [];
        (Array.isArray(results) ? results : []).forEach(r => {
            const vr = _captureSingleVisionRecord(r);
            if (vr) out.push(vr);
        });
        return out;
    }

    // ================================================================
    //  [B7] Đồng bộ TOÀN BỘ exam.results lên Firestore qua Outbox B4
    // ================================================================
    // Đường ghi kết quả khám duy nhất: setupVisionTestListener() đẩy mỗi kết
    // quả vào window.__currentExam.results. Trước B7 chỉ 8 testId menu đi qua
    // addTherapyRecord (VISION_TYPE_TO_TEST_ID + COLOR_VISION_TYPE_TO_TEST_ID);
    // 16 bài còn lại phát visionTestCompleted nhưng chỉ nằm trong
    // vision_emr_history_v1, 4 bảng thị lực chỉ lưu qua "Nhập tay".
    // B7 chỉ enqueue đúng các bài CHƯA đồng bộ → mỗi lần đo đúng 1 document,
    // schema payload giữ nguyên Sessions hiện hành (id/gameName/test_id/
    // durationSeconds/metrics/opticalSettings/timestamp/updatedAt).
    const B7_MENU_TEST_IDS = Object.freeze([
        'far-vision-etdrs',
        'far-vision-snellen',
        'far-vision-unified',
        'near-vision-logmar',
        'near-vision-npoint',
        'astigmatism',
        'binocular',
        'binocular-stereo',
        'accommodation',
        'jcc-simulation',
        'dynamic-vergence',
        'retina-amsler',
        'retina-ishihara',
        'retina-hrr',
        'color-vision-d15',
        'retina-pelli-robson',
        'neuro-red-desat',
        'neuro-okn',
        'neuro-duochrome',
        'schober-heterophoria',
        'maddox-grid',
        'dynamic-fixation',
        'hiding-heidi',
        'far-vision-auto-distance-va',
        'near-vision-auto-near-va',
        'far-vision-auto-bcva-crowding',
        'retina-auto-contrast-e',
        'binocular-auto-stereo-random-dot'
    ]);

    /** test_type của module → testId menu (16 bài chưa từng lên Firestore). */
    const B7_DIAGNOSTIC_TYPE_TARGETS = {
        'Ishihara Color Test': { test_id: 'retina-ishihara', label: 'Ishihara' },
        'HRR Color Vision (Screening)': { test_id: 'retina-hrr', label: 'HRR' },
        'Amsler Grid (Macular Mapping)': { test_id: 'retina-amsler', label: 'Amsler' },
        'Astigmatism Dial (Rule of 30)': { test_id: 'astigmatism', label: 'Trục loạn thị' },
        'Worth 4 Dot': { test_id: 'binocular', label: 'Worth 4 Dot' },
        'Stereo Anaglyph': { test_id: 'binocular-stereo', label: 'Stereo Anaglyph' },
        'Accommodation & Flipper ±2.00D': { test_id: 'accommodation', label: 'Điều tiết' },
        'Dynamic_Fusional_Vergence': { test_id: 'dynamic-vergence', label: 'Biên độ hợp thị động' },
        'Dynamic Fusional Vergence': { test_id: 'dynamic-vergence', label: 'Biên độ hợp thị động' },
        'Retina Pelli-Robson': { test_id: 'retina-pelli-robson', label: 'Pelli-Robson' },
        'Red Desaturation (Bão hoà màu đỏ)': { test_id: 'neuro-red-desat', label: 'Bão hoà màu đỏ' },
        'Neuro OKN (Rung giật nhãn cầu quang động)': { test_id: 'neuro-okn', label: 'OKN' },
        'Duochrome (Red-Green)': { test_id: 'neuro-duochrome', label: 'Duochrome' },
        'Schober_Heterophoria': { test_id: 'schober-heterophoria', label: 'Schober' },
        'Preferential_Looking_Heidi': { test_id: 'hiding-heidi', label: 'Heidi' }
    };

    /** Module chỉ gửi `testId` (không có test_type) → vẫn phải đồng bộ. */
    const B7_MODULE_ID_TARGETS = {
        'maddox-grid': { test_id: 'maddox-grid', label: 'Maddox' },
        'dynamic-fixation': { test_id: 'dynamic-fixation', label: 'Định thị nhi khoa' }
    };

    /** Bảng thị lực không tự phát visionTestCompleted → map tên "Nhập tay". */
    const B7_MANUAL_NAME_TARGETS = {
        'Snellen Chart': { test_id: 'far-vision-snellen', label: 'Snellen' },
        'LogMAR Distance VA': { test_id: 'far-vision-etdrs', label: 'LogMAR' },
        'Number Chart': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Landolt C': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'HOTV Letters': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Sloan Letters': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Lea Symbols Circle': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Lea Symbols Heart': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Lea Symbols House': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Lea Symbols Square': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Auckland LogMAR': { test_id: 'far-vision-unified', label: 'Bảng thị lực xa' },
        'Near N-Point': { test_id: 'near-vision-npoint', label: 'N-Point' },
        'Near Lea Symbols': { test_id: 'near-vision-logmar', label: 'Bảng thị lực gần' },
        'JCC (Jackson Cross Cylinder)': { test_id: 'jcc-simulation', label: 'JCC' },
        'Astigmatism (JCC Simulation)': { test_id: 'jcc-simulation', label: 'JCC' },
        'Schober Heterophoria': { test_id: 'schober-heterophoria', label: 'Schober' },
        'Dynamic Fusional Vergence Manual': { test_id: 'dynamic-vergence', label: 'Biên độ hợp thị động' },
        'Dynamic Fixation Stability': { test_id: 'dynamic-fixation', label: 'Định thị nhi khoa' },
        'Preferential Looking Heidi': { test_id: 'hiding-heidi', label: 'Heidi' },
        'Pelli-Robson Contrast': { test_id: 'retina-pelli-robson', label: 'Pelli-Robson' },
        'Duochrome Test': { test_id: 'neuro-duochrome', label: 'Duochrome' },
        'Red Desaturation': { test_id: 'neuro-red-desat', label: 'Bão hoà màu đỏ' },
        'Retina Amsler': { test_id: 'retina-amsler', label: 'Amsler' },
        'Neuro OKN': { test_id: 'neuro-okn', label: 'OKN' },
        'Crosstalk 3D': { test_id: 'binocular-stereo', label: 'Stereo Anaglyph' }
    };

    /** test_type đã có đường addTherapyRecord — dùng khi record không đủ OD/OS. */
    const B7_SYNCED_TYPE_TARGETS = {};
    Object.keys(VISION_TYPE_TO_TEST_ID).forEach((type) => {
        B7_SYNCED_TYPE_TARGETS[type] = {
            test_id: VISION_TYPE_TO_TEST_ID[type],
            label: type
        };
    });
    Object.keys(COLOR_VISION_TYPE_TO_TEST_ID).forEach((type) => {
        B7_SYNCED_TYPE_TARGETS[type] = {
            test_id: COLOR_VISION_TYPE_TO_TEST_ID[type],
            label: 'D-15'
        };
    });

    const B7_GAME_PREFIX = 'Khám chẩn đoán - ';

    function _b7Slug(text) {
        const ascii = String(text || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'D');
        return ascii.replace(/[^A-Za-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'khac';
    }

    /** Xác định testId đích cho 1 kết quả exam.results. */
    function _b7ResolveTarget(r) {
        if (!r || typeof r !== 'object') return null;
        const type = r.test_type == null ? '' : String(r.test_type).trim();
        const moduleId = r.testId == null ? '' : String(r.testId).trim();
        if (type && B7_DIAGNOSTIC_TYPE_TARGETS[type]) return B7_DIAGNOSTIC_TYPE_TARGETS[type];
        if (moduleId && B7_MODULE_ID_TARGETS[moduleId]) return B7_MODULE_ID_TARGETS[moduleId];
        if (type && B7_SYNCED_TYPE_TARGETS[type]) return B7_SYNCED_TYPE_TARGETS[type];
        if (type && B7_MANUAL_NAME_TARGETS[type]) return B7_MANUAL_NAME_TARGETS[type];
        // Kết quả nhập tay tự do: vẫn đồng bộ, test_id suy ra từ tên bài.
        const label = (type && type !== 'Unknown Test')
            ? type
            : (moduleId || 'Khác');
        return { test_id: 'manual-' + _b7Slug(label), label: label.slice(0, 80) };
    }

    /** Chỉ số lâm sàng của kết quả → metrics.customData (schema Sessions). */
    function _b7BuildMetrics(r) {
        const source = (r && r.clinical_metrics && typeof r.clinical_metrics === 'object')
            ? r.clinical_metrics
            : ((r && r.metrics && typeof r.metrics === 'object') ? r.metrics : {});
        const out = {};
        Object.keys(source).forEach((k) => { out[k] = source[k]; });
        if (Object.keys(out).length === 0 && r && r.summary && typeof r.summary === 'object') {
            Object.keys(r.summary).forEach((k) => { out['Tổng hợp ' + k] = r.summary[k]; });
        }
        if (r && r.grades && typeof r.grades === 'object') {
            Object.keys(r.grades).forEach((k) => {
                out['Định thị ' + k] = r.grades[k] ? 'PASS' : 'FAIL';
            });
        }
        return _sanitizeNumericMetrics(out);
    }

    /**
     * Therapy-record cho 1 kết quả CHƯA đồng bộ. `id` xác định theo testId +
     * giờ đo; `_ensureUniqueRecordId` thêm hậu tố nếu 2 lần đo rơi cùng 1 ms →
     * docId khác nhau, không ghi đè.
     */
    function _b7CaptureDiagnosticRecord(r) {
        const target = _b7ResolveTarget(r);
        if (!target) return null;
        const ts = Number(r.timestamp);
        const tsSafe = (isFinite(ts) && ts > 0) ? ts : Date.now();
        const durationMs = Number(r.duration_ms) || Number(r.durationMs)
            || Number(r.hrr_data && r.hrr_data.duration_ms) || 0;
        return {
            id: 'diag-' + target.test_id + '-' + tsSafe,
            timestamp: tsSafe,
            gameName: B7_GAME_PREFIX + target.label,
            test_id: target.test_id,
            durationSeconds: Math.max(0, Math.round(durationMs / 1000)),
            metrics: { customData: _b7BuildMetrics(r) },
            opticalSettings: {}
        };
    }

    // Maddox phát cùng 1 detail lên CẢ window và document → chặn enqueue lần 2.
    const _b7HandledDetails = new WeakSet();

    /**
     * Đẩy 1 kết quả chẩn đoán chưa đồng bộ qua OfflineSyncQueue.
     * Chỉ chạy khi có phiên bệnh nhân (đúng quy tắc addTherapyRecord hiện tại);
     * không bệnh nhân → giữ nguyên hành vi local như trước B7.
     */
    function _b7SyncDiagnosticResult(r) {
        if (!r || typeof r !== 'object') return false;
        const exam = window.__currentExam;
        const pid = (exam && exam.patientId) ? String(exam.patientId) : '';
        if (!pid) return false;
        if (_b7HandledDetails.has(r)) return false;
        const queue = window.OfflineSyncQueue;
        if (!queue || typeof queue.enqueueSession !== 'function') return false;
        _b7HandledDetails.add(r);
        const record = _b7CaptureDiagnosticRecord(r);
        if (!record) return false;
        _ensureUniqueRecordId(record, record.timestamp);
        try {
            Promise.resolve(queue.enqueueSession(pid, record))
                .then(() => {
                    if (isWanOnline() && typeof queue.flush === 'function') queue.flush();
                })
                .catch(() => { /* Outbox tự retry, không chặn UI */ });
            return true;
        } catch (e) {
            return false;
        }
    }

    // Bảng phủ 28 testId menu — nguồn sự thật cho test B7 và chống rơi bài.
    const _b7TherapyIds = new Set(
        Object.values(VISION_TYPE_TO_TEST_ID).concat(Object.values(COLOR_VISION_TYPE_TO_TEST_ID))
    );
    const _b7DiagnosticIds = new Set(
        Object.values(B7_DIAGNOSTIC_TYPE_TARGETS).map(t => t.test_id)
            .concat(Object.values(B7_MODULE_ID_TARGETS).map(t => t.test_id))
    );
    const _b7ManualIds = new Set(
        Object.values(B7_MANUAL_NAME_TARGETS).map(t => t.test_id)
    );
    const _b7Routes = {};
    B7_MENU_TEST_IDS.forEach((id) => {
        _b7Routes[id] = _b7TherapyIds.has(id)
            ? 'therapy'
            : (_b7DiagnosticIds.has(id) ? 'diagnostic' : (_b7ManualIds.has(id) ? 'manual' : 'missing'));
    });
    window.__b7SyncRegistry = {
        menuTestIds: B7_MENU_TEST_IDS.slice(),
        routes: Object.assign({}, _b7Routes),
        therapyTestIds: Array.from(_b7TherapyIds),
        diagnosticTestIds: Array.from(_b7DiagnosticIds),
        manualTestIds: Array.from(_b7ManualIds),
        gamePrefix: B7_GAME_PREFIX.trim()
    };

    /**
     * Save current exam to local EMR history
     * Now includes therapy_records — saves if either clinical tests OR therapy data exist
     */
    function saveToHistory(exam) {
        // Safety check: only save if we have valid exam data
        const hasTests = exam && exam.results && exam.results.length > 0;
        const hasTherapy = exam && exam.therapy_records && exam.therapy_records.length > 0;

        if (!hasTests && !hasTherapy) {
            console.warn('[ExamSessionManager] Chon luu vao lich su: Phiem khom trong (khong co lam sang hoac thuan luyen).');
            return true;
        }

        try {
            let history = localStorage.getItem(EMR_HISTORY_KEY);
            history = history ? JSON.parse(history) : [];

            // [CẢI THIỆN] Lưu SNAPSHOT THEO PHIÊN thay vì toàn bộ exam đã merge:
            // exam hiện chứa TOÀN BỘ lịch sử bệnh nhân (hydration từ store) — nếu
            // lưu nguyên trạng, mỗi lần "Kết thúc khám" là một bản sao khổng lồ
            // phình nhanh localStorage (giới hạn ~5MB) và báo cáo lịch sử hiển thị
            // trùng lặp. Chỉ giữ bản ghi phát sinh TRONG phiên khám này.
            const startTs = Number(exam.startTime) || 0;
            const _inSessionSafe = (r) => {
                if (!r || r.timestamp == null || !startTs) return false;
                const ts = _tsMs(r.timestamp);
                return !isNaN(ts) && ts >= startTs;
            };
            const sessionResults = (Array.isArray(exam.results) ? exam.results : [])
                .filter(_inSessionSafe);
            const sessionTherapy = (Array.isArray(exam.therapy_records) ? exam.therapy_records : [])
                .filter(_inSessionSafe);

            // Add to beginning of array
            history.unshift({ ...exam, results: sessionResults, therapy_records: sessionTherapy, viewedAt: null });

            // Memory protection: remove oldest if > 200 items
            if (history.length > 200) {
                history.pop();
            }

            const payload = JSON.stringify(history);
            // [BƯỚC 4] Ghi qua helper chống mất dữ liệu (hết quota → báo to).
            if (!persistEmrPayload(EMR_HISTORY_KEY, payload, true)) return false;

            // [P#2] Đồng bộ kết quả thị lực lẻ (ngoài Combo) vào store EMR + Firebase
            // để vẽ biểu đồ — định tuyến qua addTherapyRecord (ghi CẢ local
            // emr_patient_sessions LẪN Firebase Sessions, hoạt động cả khi offline).
            // Nếu đã có bản tổng hợp Combo thì bỏ qua để tránh điểm trùng lặp.
            // `already` lấy từ TOÀN BỘ therapy_records đã lưu (không chỉ phiên này)
            // để không đẩy lại record thị lực đã push ngay lúc visionTestCompleted
            // → tránh tạo doc Firebase trùng id.
            const hasCombo = Array.isArray(exam.therapy_records) &&
                exam.therapy_records.some(t => t.test_id === 'combo-amblyopia-assessment');
            if (!hasCombo && window.examSessionManager &&
                typeof window.examSessionManager.addTherapyRecord === 'function') {
                let storedAll = [];
                try {
                    const stored = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
                    const entry = (Array.isArray(stored) ? stored : [])
                        .find(s => s && s.patientId === exam.patientId);
                    if (entry && Array.isArray(entry.therapy_records)) storedAll = entry.therapy_records;
                } catch (e) { /* bỏ qua */ }
                const already = new Set(
                    storedAll.map(t => t && t.id).filter(Boolean)
                );
                _buildVisionTherapyRecords(sessionResults).forEach(vr => {
                    if (!already.has(vr.id)) {
                        window.examSessionManager.addTherapyRecord(vr);
                    }
                });
            }
            return true;
        } catch (e) {
            console.error('[ExamSessionManager] Failed to save to history:', e);
            return false;
        }
    }

    /**
     * [CẢI THIỆN DỌN DỮ LIỆU CŨ] Nén vision_emr_history_v1 (1 lần): các entry
     * được lưu TRƯỚC khi có mechanism snapshot-theo-phiên chứa TOÀN BỘ trạng
     * thái merged (results/therapy_records của mọi phiên) → phình localStorage
     * và là một trong các nguyên nhân trình duyệt tự xóa storage.
     * Giữ lại bản ghi thuộc đúng phiên (timestamp >= startTime); bản ghi
     * không phân tích được timestamp giữ nguyên (an toàn).
     */
    function _compactEmrHistory() {
        try {
            const raw = localStorage.getItem(EMR_HISTORY_KEY);
            if (!raw) return;
            let history = JSON.parse(raw);
            if (!Array.isArray(history) || history.length === 0) return;

            let changed = false;
            const out = history.map(h => {
                if (!h || !h.startTime) return h;
                const startTs = Number(h.startTime) || 0;
                if (!startTs) return h;
                const compacted = { ...h };

                const keep = (list) => Array.isArray(list)
                    ? list.filter(r => {
                        const ts = _tsMs(r && r.timestamp);
                        return isNaN(ts) || ts >= startTs;
                    })
                    : list;

                const nr = keep(compacted.results);
                const nt = keep(compacted.therapy_records);
                if (Array.isArray(compacted.results) && nr.length !== compacted.results.length) {
                    compacted.results = nr;
                    changed = true;
                }
                if (Array.isArray(compacted.therapy_records) && nt.length !== compacted.therapy_records.length) {
                    compacted.therapy_records = nt;
                    changed = true;
                }
                return compacted;
            });

            if (changed) {
                const payload = JSON.stringify(out);
                if (typeof window.SettingsStore !== 'undefined') {
                    window.SettingsStore.set(EMR_HISTORY_KEY, payload);
                } else {
                    localStorage.setItem(EMR_HISTORY_KEY, payload);
                }
                console.info('[ExamSessionManager] Đã nén EMR History cũ (giảm dung lượng).');
            }
        } catch (e) {
            /* dữ liệu hỏng — bỏ qua */
        }
    }

    /**
     * [MỤC 3] VACUUM `emr_patient_sessions` — bảo trì dung lượng dài hạn.
     * Mỗi entry bệnh nhân tích lũy therapy_records vô hạn; sau 1-2 năm khám
     * chữa có thể chạm giới hạn localStorage ~5MB (nguy cơ mất dữ liệu khi
     * trình duyệt tự dọn storage).
     *
     * Cơ chế (THẬN TRỌNG, KHÔNG mất dữ liệu):
     * - Với therapy_records: giữ NGUYÊN bản ghi ≤ QUÔ_90_ngày (relative `now -
     *   window`); bản ghi CŨ hơn (có timestamp hợp lệ) được gộp thành 1 SUMMARY
     *   MỖI TUẦN: { gameName, count, lastTimestamp, firstTimestamp,
     *               summary: { metricKey: avg || max }, metricAvgKeys: [...] }.
     *   `hasBaseline: true` (combo) / các bản ghi có `updatedAt` gần đây luôn giữ.
     * - KHÔNG XÓA results (khám lâm sàng) — chỉ gom therapy.
     * - Mọi bản ghi VẪN còn trên Firebase (Sessions) → dashboard merge lại đầy
     *   đủ khi online; offline vẫn hiển thị điểm tổng hợp (avg) cho biểu đồ.
     * - Chạy tối đa 1 lần / 24h / thiết bị (localStorage guard key).
     * @returns {number} số bản ghi đã gộp (0 = không làm gì)
     */
    function _vacuumEmrSessions() {
        const VACUUM_KEY = 'vision_therapy_vacuum_last_run';
        try {
            // Chạy tối đa 1 lần / 24h
            const lastRun = parseInt(localStorage.getItem(VACUUM_KEY) || '0', 10) || 0;
            if (Date.now() - lastRun < 24 * 3600 * 1000) return 0;

            const raw = localStorage.getItem('emr_patient_sessions');
            if (!raw) return 0;
            let sessions = JSON.parse(raw);
            if (!Array.isArray(sessions)) return 0;

            const RETENTION_MS = 90 * 24 * 3600 * 1000;   // 90 ngày
            const now = Date.now();
            let totalCompacted = 0;

            const summarizeWeek = (gameName, recs) => {
                if (!recs || recs.length === 0) return null;
                const sum = {};
                const numericKeys = [];
                const lastTs = Math.max(...recs.map(r => _tsMs(r.timestamp)));
                const firstTs = Math.min(...recs.map(r => _tsMs(r.timestamp)));
                for (const r of recs) {
                    const m = (r.metrics && r.metrics.customData && typeof r.metrics.customData === 'object')
                        ? r.metrics.customData
                        : (r.metrics && typeof r.metrics === 'object' ? r.metrics : {});
                    for (const [k, v] of Object.entries(m)) {
                        const n = Number(v);
                        if (!isNaN(n)) {
                            sum[k] = (sum[k] || 0) + n;
                            if (numericKeys.indexOf(k) === -1) numericKeys.push(k);
                        }
                    }
                }
                const avg = {};
                for (const k of numericKeys) avg[k] = sum[k] / recs.length;
                return {
                    gameName: gameName,
                    count: recs.length,
                    firstTimestamp: firstTs,
                    lastTimestamp: lastTs,
                    summary: avg,
                    metricAvgKeys: numericKeys,
                    // Đánh dấu là bản ghi TỔNG HỢP — dashboard/các luồng khác
                    // bỏ qua khi tính ngày tập riêng lẻ (vẫn đếm ngày qua lastTimestamp)
                    isSummary: true
                };
            };

            for (let i = 0; i < sessions.length; i++) {
                const s = sessions[i];
                if (!s || !Array.isArray(s.therapy_records)) continue;
                const records = s.therapy_records;
                if (records.length === 0) continue;

                const fresh = [];
                const stale = [];   // records cũ > 90 ngày (theo timestamp + updatedAt)
                const keepsBaseline = [];

                for (const r of records) {
                    if (!r) continue;
                    // Luôn giữ combo baseline (mốc chốt chuỗi 4 bài)
                    if (r.gameName === COMBO_GAME_NAME || r.hasBaseline === true) {
                        keepsBaseline.push(r);
                        continue;
                    }
                    // Thời điểm "tuổi" = max(timestamp, updatedAt)
                    const ts = _tsMs(r.timestamp);
                    const updated = _tsMs(r.updatedAt);
                    const ageRef = (isNaN(updated) ? 0 : updated) > (isNaN(ts) ? 0 : ts)
                        ? updated : ts;
                    if (isNaN(ageRef)) { keepsBaseline.push(r); continue; }   // không xác định → giữ
                    if (now - ageRef > RETENTION_MS) stale.push(r);
                    else fresh.push(r);
                }

                if (stale.length === 0) continue;

                // Gom stale theo TUẦN (theo timestamp): 1 summary / game / tuần
                const buckets = new Map();  // key: game|weekStart
                for (const r of stale) {
                    const ts = _tsMs(r.timestamp);
                    const weekStart = Math.floor((isNaN(ts) ? now : ts) / (7 * 24 * 3600 * 1000));
                    const k = (r.gameName || 'Bài tập') + '|' + weekStart;
                    if (!buckets.has(k)) buckets.set(k, []);
                    buckets.get(k).push(r);
                }
                const summaries = [];
                for (const recs of buckets.values()) {
                    const sm = summarizeWeek(recs[0].gameName || 'Bài tập', recs);
                    if (sm) summaries.push(sm);
                }

                totalCompacted += stale.length;
                // Sắp xếp giữ thứ tự thời gian: fresh + summaries chèn theo thời gian
                s.therapy_records = [
                    ...keepsBaseline,
                    ...fresh,
                    ...summaries
                ].sort((a, b) => {
                    const ta = _tsMs(a.timestamp || a.lastTimestamp);
                    const tb = _tsMs(b.timestamp || b.lastTimestamp);
                    return (isNaN(ta) ? 0 : ta) - (isNaN(tb) ? 0 : tb);
                });
                // [MỤC 4] Đánh dấu entry đã được vacuum
                s.vacuumedAt = now;
            }

            if (totalCompacted > 0) {
                const payload = JSON.stringify(sessions);
                if (typeof window.SettingsStore !== 'undefined') {
                    window.SettingsStore.set('emr_patient_sessions', payload);
                } else {
                    localStorage.setItem('emr_patient_sessions', payload);
                }
                localStorage.setItem(VACUUM_KEY, String(now));
                console.info(`[ExamSessionManager] Vacuum hoàn tất: gộp ${totalCompacted} bản ghi cũ (>90 ngày) thành summary.`);
            } else {
                // Vẫn đánh dấu đã chạy để không thử lại liên tục
                localStorage.setItem(VACUUM_KEY, String(now));
            }
            return totalCompacted;
        } catch (e) {
            console.warn('[ExamSessionManager] Vacuum EMR sessions lỗi (bỏ qua):', e);
            return 0;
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

        // Remove saved session from localStorage
        try {
            if (typeof window.SettingsStore !== 'undefined') {
                window.SettingsStore.remove(SESSION_STORAGE_KEY);
            } else {
                localStorage.removeItem(SESSION_STORAGE_KEY);
            }
        } catch (e) {
            console.warn('Failed to remove session from localStorage:', e);
        }

        // Reset UI
        const statusContainer = document.getElementById('exam-status-container');
        if (statusContainer) {
            statusContainer.style.display = 'none';
        }

        if (startExamBtn) {
            startExamBtn.style.display = 'inline-block';
        }

        if (examStatusText) {
            examStatusText.innerHTML = '';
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
        if (!startExamModal) return;
        const yobEl = startExamModal.querySelector('#patient-yob');
        if (!yobEl || yobEl.disabled) return;
        const savedYob = localStorage.getItem('currentPatientYob');
        if (savedYob && !yobEl.value) {
            yobEl.value = savedYob;
        }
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


    // ===== EMR HISTORY VIEWER MODULE =====

    /**
     * Format timestamp to Vietnamese date string (dd/mm/yyyy HH:MM)
     * @param {number} timestamp - Unix timestamp in milliseconds
     * @returns {string}
     */
    function formatHistoryDate(timestamp) {
        const date = new Date(timestamp);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${day}/${month}/${year} ${hours}:${minutes}`;
    }

    /**
     * Create History Viewer UI (Button + Modal)
     */
    function createHistoryViewerUI() {
        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader) {
            console.warn('[EMRHistory] Navbar header not found');
            return;
        }

        const historyBtn = document.createElement('button');
        historyBtn.id = 'history-viewer-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js (updateMenuFocus)
        historyBtn.className = 'exam-btn history-btn nav-btn vt-btn';
        historyBtn.setAttribute('title', 'Kho bệnh án');
        historyBtn.innerHTML = '\uD83D\uDDC2\uFE0F';

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình; neo vào #sidebar-title
        // để nút Lịch sử đứng sau cụm khám + cài đặt hiện có.
        navbarHeader.insertBefore(historyBtn, navbarHeader.querySelector('#sidebar-title'));

        historyBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            openHistoryModal();
        });

        historyModal = document.createElement('div');
        historyModal.id = 'history-modal';
        historyModal.className = 'exam-modal';

        const modalContent = document.createElement('div');
        modalContent.className = 'exam-modal-content history-modal-content';
        modalContent.style.maxWidth = '900px';
        modalContent.style.width = '94%';

        const modalHeader = document.createElement('div');
        modalHeader.className = 'exam-modal-header';
        const headerH3 = document.createElement('h3');
        headerH3.textContent = '\uD83D\uDCCB Kho Bệnh Án';
        const headerClose = document.createElement('button');
        headerClose.className = 'exam-modal-close';
        headerClose.type = 'button';
        headerClose.innerHTML = '&times;';
        modalHeader.appendChild(headerH3);
        modalHeader.appendChild(headerClose);

        const modalBody = document.createElement('div');
        modalBody.className = 'exam-modal-body history-modal-body';

        // Create search container with export button wrapper
        const searchWrapper = document.createElement('div');
        searchWrapper.className = 'search-export-wrapper';
        searchWrapper.style.cssText = 'display: flex; gap: 10px; align-items: center; margin-bottom: 8px;';

        const searchContainer = document.createElement('div');
        searchContainer.className = 'history-search-container';
        searchContainer.style.cssText = 'flex: 1;';

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.id = 'history-search';
        searchInput.placeholder = '\uD83D\uDD0D Tìm tên bệnh nhân...';
        searchInput.addEventListener('input', function() {
            renderHistoryTable(this.value.trim());
        });
        searchContainer.appendChild(searchInput);

        // Export CSV Button
        const exportCsvBtn = document.createElement('button');
        exportCsvBtn.id = 'btn-export-csv';
        exportCsvBtn.className = 'exam-btn export-csv-btn';
        exportCsvBtn.textContent = '\uD83D\uDCCA Xuất Excel';
        exportCsvBtn.setAttribute('title', 'Xuất dữ liệu lịch sử ra file CSV (Excel)');
        exportCsvBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            exportHistoryToCSV();
        });

        searchWrapper.appendChild(searchContainer);
        searchWrapper.appendChild(exportCsvBtn);

        const resultsCount = document.createElement('div');
        resultsCount.id = 'history-results-count';
        resultsCount.style.cssText = 'font-size: 13px; color: var(--gray-500); margin-top: 8px; font-weight: 500;';
        searchWrapper.appendChild(resultsCount);

        // Record count info (current/200)
        const recordCountInfo = document.createElement('div');
        recordCountInfo.id = 'history-record-count-info';
        recordCountInfo.style.cssText = 'font-size: 12px; color: var(--gray-400); margin-top: 4px; font-style: italic;';
        searchWrapper.appendChild(recordCountInfo);

        const tableContainer = document.createElement('div');
        tableContainer.id = 'history-table-container';
        tableContainer.className = 'history-table-container';
        tableContainer.style.cssText = 'margin-top: 16px; border: 1px solid var(--gray-200); border-radius: var(--radius-md); overflow: auto; max-height: 500px; box-shadow: var(--shadow-sm);';

        const table = document.createElement('table');
        table.id = 'history-table';
        table.className = 'history-table';
        table.style.cssText = 'width: 100%; border-collapse: collapse; font-size: 13.5px;';

        const thead = document.createElement('thead');
        thead.style.cssText = 'position: sticky; top: 0; z-index: 10;';
        const theadRow = document.createElement('tr');
        theadRow.style.cssText = 'background: linear-gradient(180deg, var(--exam-primary) 0%, #1d4ed8 100%);';
        ['Ngày khám', 'Bệnh nhân', 'Năm sinh', 'Thao tác'].forEach(text => {
            const th = document.createElement('th');
            th.textContent = text;
            th.style.cssText = 'padding: 12px 14px; text-align: left; font-weight: 600; font-size: 12.5px; letter-spacing: 0.04em; text-transform: uppercase; color: white; border: none;';
            if (text === 'Thao tác') {
                th.style.textAlign = 'center';
                th.style.width = '140px';
            }
            theadRow.appendChild(th);
        });
        thead.appendChild(theadRow);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        tbody.id = 'history-tbody';
        tbody.style.cssText = 'background: white;';
        table.appendChild(tbody);
        tableContainer.appendChild(table);

        const emptyState = document.createElement('div');
        emptyState.id = 'history-empty-state';
        emptyState.style.cssText = 'text-align: center; padding: 40px 20px; color: var(--gray-400); font-style: italic; display: none;';
        emptyState.textContent = 'Chưa có bệnh án nào trong lịch sử.';

        const formActions = document.createElement('div');
        formActions.className = 'form-actions';
        formActions.style.marginTop = '20px';

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'exam-btn cancel-btn';
        closeBtn.textContent = 'Đóng';
        closeBtn.addEventListener('click', function() {
            hideModal(historyModal);
        });
        formActions.appendChild(closeBtn);

        modalBody.appendChild(searchWrapper);
        modalBody.appendChild(tableContainer);
        modalBody.appendChild(emptyState);
        modalBody.appendChild(formActions);

        modalContent.appendChild(modalHeader);
        modalContent.appendChild(modalBody);
        historyModal.appendChild(modalContent);

        headerClose.addEventListener('click', function() {
            hideModal(historyModal);
        });

        historyModal.addEventListener('click', function(e) {
            if (e.target === historyModal) {
                hideModal(historyModal);
            }
        });

        document.body.appendChild(historyModal);
        allowTypingInModal(historyModal);
        renderHistoryTable();
    }

    /**
     * Open History Modal and render table
     */
    function openHistoryModal() {
        renderHistoryTable();
        showModal(historyModal);
    }

    /**
     * Render history table with optional search filter
     * @param {string} searchTerm - Optional search term
     */
    function renderHistoryTable(searchTerm = '') {
        try {
            let history = localStorage.getItem(EMR_HISTORY_KEY);
            history = history ? JSON.parse(history) : [];

            const tbody = document.getElementById('history-tbody');
            const emptyState = document.getElementById('history-empty-state');
            const resultsCount = document.getElementById('history-results-count');

            if (!tbody) return;

            let filtered = history;
            if (searchTerm) {
                // Tìm không dấu: "nguyen van a" khớp "Nguyễn Văn A".
                const term = normalizeString(searchTerm);
                filtered = history.filter(exam => {
                    const haystack = normalizeString(
                        [exam.patientName, exam.patientYOB, exam.patientId].filter(Boolean).join(' ')
                    );
                    return haystack.includes(term);
                });
            }

            if (resultsCount) {
                resultsCount.textContent = filtered.length === history.length
                    ? `Hiển thị tất cả: ${history.length} bệnh án`
                    : `Tìm thấy: ${filtered.length} / ${history.length} bệnh án`;
            }

            // Update record count info (current/200)
            const recordCountInfo = document.getElementById('history-record-count-info');
            if (recordCountInfo) {
                recordCountInfo.textContent = 'Đang hiển thị: ' + history.length + '/200 bản ghi';
            }

            tbody.innerHTML = '';

            if (filtered.length === 0) {
                if (emptyState) {
                    emptyState.style.display = 'block';
                    emptyState.textContent = searchTerm
                        ? `Không tìm thấy bệnh án nào phù hợp với "${searchTerm}"`
                        : 'Chưa có bệnh án nào trong lịch sử.';
                }
                return;
            }

            if (emptyState) {
                emptyState.style.display = 'none';
            }

            filtered.forEach((exam, index) => {
                const tr = document.createElement('tr');
                tr.style.cssText = 'transition: background var(--transition-fast);';
                tr.addEventListener('mouseenter', function() {
                    this.style.background = 'var(--primary-light)';
                });
                tr.addEventListener('mouseleave', function() {
                    this.style.background = index % 2 === 0 ? 'white' : 'var(--gray-50)';
                });

                const tdDate = document.createElement('td');
                tdDate.textContent = formatHistoryDate(exam.startTime);
                tdDate.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-600); white-space: nowrap;';
                tr.appendChild(tdDate);

                const tdName = document.createElement('td');
                tdName.textContent = exam.patientName || 'N/A';
                tdName.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-800); font-weight: 600;';
                tr.appendChild(tdName);

                const tdYOB = document.createElement('td');
                const yob = exam.patientYOB || 'N/A';
                const age = exam.patientAge || 'N/A';
                // Display "1990 (36 tuổi)" format if both available, otherwise just show what we have
                if (yob !== 'N/A' && age !== 'N/A') {
                    tdYOB.textContent = `${yob} (${age} tuổi)`;
                } else {
                    tdYOB.textContent = yob;
                }
                tdYOB.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-600);';
                tr.appendChild(tdYOB);

                const tdActions = document.createElement('td');
                tdActions.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); text-align: center; white-space: nowrap;';

                const actionsWrapper = document.createElement('div');
                actionsWrapper.style.cssText = 'display: flex; gap: 8px; justify-content: center;';

                const viewBtn = document.createElement('button');
                viewBtn.className = 'history-action-btn view-history-btn';
                viewBtn.innerHTML = '\uD83D\uDC41\uFE0F Xem';
                viewBtn.setAttribute('title', 'Xem chi tiết');
                viewBtn.style.cssText = 'padding: 6px 12px; border: 1px solid var(--gray-300); border-radius: var(--radius-sm); background: white; color: var(--gray-700); font-size: 12px; font-weight: 600; cursor: pointer; transition: all var(--transition-fast); font-family: inherit;';
                viewBtn.addEventListener('mouseenter', function() {
                    this.style.background = 'var(--primary-light)';
                    this.style.borderColor = 'var(--exam-primary)';
                    this.style.color = 'var(--exam-primary)';
                });
                viewBtn.addEventListener('mouseleave', function() {
                    this.style.background = 'white';
                    this.style.borderColor = 'var(--gray-300)';
                    this.style.color = 'var(--gray-700)';
                });
                viewBtn.addEventListener('click', function() {
                    hideModal(historyModal);
                    showReportModal(exam, true);
                });
                actionsWrapper.appendChild(viewBtn);

                const pdfBtn = document.createElement('button');
                pdfBtn.className = 'history-action-btn pdf-history-btn';
                pdfBtn.innerHTML = '\uD83D\uDCC4 PDF';
                pdfBtn.setAttribute('title', 'Xuất PDF');
                pdfBtn.style.cssText = 'padding: 6px 12px; border: 1px solid var(--gray-300); border-radius: var(--radius-sm); background: white; color: var(--gray-700); font-size: 12px; font-weight: 600; cursor: pointer; transition: all var(--transition-fast); font-family: inherit;';
                pdfBtn.addEventListener('mouseenter', function() {
                    this.style.background = 'var(--teal-light)';
                    this.style.borderColor = 'var(--exam-teal)';
                    this.style.color = 'var(--exam-teal)';
                });
                pdfBtn.addEventListener('mouseleave', function() {
                    this.style.background = 'white';
                    this.style.borderColor = 'var(--gray-300)';
                    this.style.color = 'var(--gray-700)';
                });
                pdfBtn.addEventListener('click', function() {
                    exportPDF(exam);
                });
                actionsWrapper.appendChild(pdfBtn);

                tdActions.appendChild(actionsWrapper);
                tr.appendChild(tdActions);
                tbody.appendChild(tr);
            });
        } catch (e) {
            console.error('[EMRHistory] Failed to render history table:', e);
            showToast('Lỗi: Không thể tải danh sách bệnh án');
        }
    }


    // ===== EXPORT CSV FUNCTION =====
    /**
     * Build CSV text from exam history (tách khỏi download để kiểm thử được).
     * @param {Array} history
     * @returns {string}
     */
    function buildHistoryCSV(history) {
        // Initialize CSV content with UTF-8 BOM and header row
        var csvContent = "\uFEFF" + "Ngày Khám,Tên Bệnh Nhân,Năm sinh (Tuổi),Kết Quả Lâm Sàng\n";

        // Helper to escape cell values for CSV safety
        function escapeCell(value) {
            if (value === null || value === undefined) {
                return '';
            }
            var str = String(value);
            if (str.indexOf(',') !== -1 || str.indexOf('"') !== -1 || str.indexOf('\n') !== -1) {
                return '"' + str.replace(/"/g, '""') + '"';
            }
            return str;
        }

        // Process each exam record
        var i, exam, result, idx, testName, metrics, resultParts, clinicalResults, formattedDate, patientName, patientAge, row;

        for (i = 0; i < history.length; i++) {
            exam = history[i];

            // Format date
            formattedDate = formatHistoryDate(exam.startTime);

            // Patient info
            patientName = exam.patientName || 'N/A';
            const patientYOB = exam.patientYOB || 'N/A';
            const patientAgeValue = exam.patientAge || 'N/A';
            // Combine YOB and age for display: "1990 (36 tuổi)"
            patientAge = (patientYOB !== 'N/A' && patientAgeValue !== 'N/A')
                ? patientYOB + ' (' + patientAgeValue + ' tuổi)'
                : patientYOB;

            // Flatten clinical results
            clinicalResults = 'N/A';
            if (exam.results && exam.results.length > 0) {
                resultParts = [];
                for (idx = 0; idx < exam.results.length; idx++) {
                    result = exam.results[idx];
                    testName = result.test_type || ('Test ' + (idx + 1));
                    metrics = result.clinical_metrics || {};

                    if (typeof metrics === 'object' && Object.keys(metrics).length > 0) {
                        var metricEntries = Object.entries(metrics);
                        var metricsStr = '';
                        var m;
                        for (m = 0; m < metricEntries.length; m++) {
                            if (m > 0) metricsStr += ', ';
                            var metricValue = metricEntries[m][1];
                            // Blur = null (Không có Nhòe) hiển thị X thay vì "null".
                            if (metricValue === null && /blur/i.test(String(metricEntries[m][0]))) {
                                metricValue = 'X';
                            }
                            metricsStr += metricEntries[m][0] + ': ' + metricValue;
                        }
                        resultParts.push('[' + testName + '] ' + metricsStr);
                    } else if (typeof metrics === 'string' && metrics !== 'N/A') {
                        resultParts.push('[' + testName + '] ' + metrics);
                    } else {
                        resultParts.push('[' + testName + ']');
                    }
                }
                clinicalResults = resultParts.join(' | ');
            }

            // Build CSV row
            row = [
                escapeCell(formattedDate),
                escapeCell(patientName),
                escapeCell(patientAge),
                escapeCell(clinicalResults)
            ].join(',');

            csvContent += row + '\n';
        }

        return csvContent;
    }

    /**
     * Export exam history to CSV file with UTF-8 BOM for Excel compatibility
     */
    function exportHistoryToCSV() {
        try {
            var history = localStorage.getItem(EMR_HISTORY_KEY);
            history = history ? JSON.parse(history) : [];

            if (!history || history.length === 0) {
                showToast('Không có dữ liệu để xuất');
                return;
            }

            var csvContent = buildHistoryCSV(history);

            // Create Blob with UTF-8 encoding
            var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

            // Create hidden anchor for download
            var link = document.createElement('a');
            var url = URL.createObjectURL(blob);
            var now = new Date();
            var dateStr = now.getFullYear() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');
            var filename = 'Thong_Ke_Kham_Mat_' + dateStr + '.csv';

            link.href = url;
            link.download = filename;
            link.style.display = 'none';

            // Append, click, cleanup
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            showToast('Đã tải xuống file Excel (' + history.length + ' bản ghi)');
        } catch (e) {
            console.error('[ExamSessionManager] CSV export failed:', e);
            showToast('Lỗi: Không thể tạo file CSV');
        }
    }
    // ===== END EXPORT CSV FUNCTION =====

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

    // ===== CLINIC SETTINGS MODULE =====

    /**
     * Helper: Compress image file using canvas to avoid LocalStorage overflow
     * @param {File} file - Image file from input
     * @param {number} maxWidth - Maximum width in pixels
     * @param {number} quality - JPEG quality (0-1)
     * @param {Function} callback - callback(compressedBase64String)
     */
    function compressImage(file, maxWidth, quality, callback) {
        try {
            const reader = new FileReader();
            reader.onload = function(e) {
                const img = new Image();
                img.onload = function() {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;

                    // Scale down to maxWidth
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }

                    canvas.width = width;
                    canvas.height = height;

                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);

                    // Export as compressed JPEG
                    const compressedDataUrl = canvas.toDataURL('image/jpeg', quality || 0.8);
                    callback(compressedDataUrl);
                };
                img.onerror = function() {
                    console.error('[ClinicSettings] Failed to load image for compression');
                    callback(null);
                };
                img.src = e.target.result;
            };
            reader.onerror = function() {
                console.error('[ClinicSettings] Failed to read file');
                callback(null);
            };
            reader.readAsDataURL(file);
        } catch (err) {
            console.error('[ClinicSettings] Compression error:', err);
            callback(null);
        }
    }

    /**
     * Load clinic settings from localStorage
     * @returns {Object|null} Settings object or null
     */
    function loadClinicSettings() {
        try {
            const data = (typeof window.SettingsStore !== 'undefined')
                ? window.SettingsStore.get(CLINIC_SETTINGS_KEY)
                : localStorage.getItem(CLINIC_SETTINGS_KEY);
            if (data) {
                return JSON.parse(data);
            }
        } catch (e) {
            console.error('[ClinicSettings] Failed to load settings:', e);
        }
        return null;
    }

    /**
     * Save clinic settings to localStorage
     */
    function saveClinicSettings() {
        try {
            const settingsForm = document.getElementById('clinic-settings-form');
            if (!settingsForm) return;

            const clinicName = settingsForm.querySelector('#clinic-name').value.trim();
            const doctorName = settingsForm.querySelector('#doctor-name').value.trim();
            const address = settingsForm.querySelector('#address').value.trim();
            const logoData = settingsForm.querySelector('#logo-base64').value;

            const settings = {
                clinicName: clinicName,
                doctorName: doctorName,
                address: address,
                logo: logoData || ''
            };

            // Save calibration colors from active swatches
            const selectedRed = document.querySelector('.palette-row.red .color-swatch.active')?.dataset.color || '#FF4D4D';
            const selectedCyan = document.querySelector('.palette-row.cyan .color-swatch.active')?.dataset.color || '#4DFFFF';

            window.__anaglyphColors = { red: selectedRed, cyan: selectedCyan };
            if (typeof window.SettingsStore !== 'undefined') {
                window.SettingsStore.set(CALIBRATION_KEY, JSON.stringify(window.__anaglyphColors));
            } else {
                localStorage.setItem(CALIBRATION_KEY, JSON.stringify(window.__anaglyphColors));
            }

            document.documentElement.style.setProperty('--calibrated-red', selectedRed);
            document.documentElement.style.setProperty('--calibrated-cyan', selectedCyan);
            if (typeof window.loadAnaglyphColors === 'function') window.loadAnaglyphColors();

            if (typeof window.SettingsStore !== 'undefined') {
                window.SettingsStore.set(CLINIC_SETTINGS_KEY, JSON.stringify(settings));
            } else {
                localStorage.setItem(CLINIC_SETTINGS_KEY, JSON.stringify(settings));
            }
            hideModal(clinicSettingsModal);
            showToast('Đã lưu cài đặt phòng khám');

            // Refresh all test views with new anaglyph colors
            if (typeof refreshTestViews === 'function') {
                refreshTestViews();
            }
        } catch (e) {
            console.error('[ClinicSettings] Failed to save settings:', e);
            showToast('Lỗi: Không thể lưu cài đặt');
        }
    }

    /**
     * Create Calibration Section (Red/Cyan color palettes for anaglyph filter calibration)
     * Returns a DOM element to be appended into the clinic settings form.
     */
    function createCalibrationSection() {
        const section = document.createElement('div');
        section.className = 'calibration-section';
        section.style.cssText = 'margin-top: 20px; padding-top: 15px; border-top: 1px solid var(--gray-200);';

        const calTitle = document.createElement('h4');
        calTitle.style.cssText = 'margin: 0 0 5px 0; font-size: 14px; color: var(--gray-800); font-weight: 700;';
        calTitle.textContent = 'Hiệu chuẩn màng lọc khử xuyên âm (Khuyên dùng)';
        section.appendChild(calTitle);

        const calDesc = document.createElement('p');
        calDesc.style.cssText = 'font-size: 12px; color: var(--gray-500); margin: 0 0 15px 0;';
        calDesc.textContent = 'Chọn ô màu biến mất hoàn toàn khi nhìn qua kính lọc tương ứng.';
        section.appendChild(calDesc);

        // Helper function to create palette rows
        const createPalette = (type, titleStr, colorArray) => {
            const wrapper = document.createElement('div');
            const label = document.createElement('span');
            label.style.cssText = 'font-size: 13px; color: var(--gray-600); font-weight: 600; min-width: 60px;';
            label.textContent = titleStr;

            const row = document.createElement('div');
            row.className = `palette-row ${type}`;
            row.style.cssText = 'display: flex; gap: 10px; margin-bottom: 15px; align-items: center;';

            colorArray.forEach(color => {
                const swatch = document.createElement('div');
                swatch.className = 'color-swatch';
                swatch.dataset.color = color;
                swatch.dataset.type = type;
                swatch.style.cssText = 'width: 40px; height: 40px; border-radius: 4px; cursor: pointer; transition: transform 0.2s, border 0.2s, box-shadow 0.2s; border: 1px solid #ccc; background-color: ' + color + ';';

                swatch.addEventListener('click', () => {
                    row.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
                    swatch.classList.add('active');
                });
                row.appendChild(swatch);
            });

            const rowWrapper = document.createElement('div');
            rowWrapper.style.cssText = 'display: flex; align-items: center;';
            rowWrapper.appendChild(label);
            rowWrapper.appendChild(row);

            wrapper.appendChild(rowWrapper);
            section.appendChild(wrapper);
        };

        createPalette('red', 'Đỏ:', CALIBRATION_PALETTES.red);
        createPalette('cyan', 'Lục Lam:', CALIBRATION_PALETTES.cyan);

        return section;
    }

    /**
     * Create Clinic Settings Modal and Settings Button
     */
    function createClinicSettingsUI() {
        // --- Create Settings Button (⚙️) ---
        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader) {
            console.warn('[ClinicSettings] Navbar header not found');
            return;
        }

        const settingsBtn = document.createElement('button');
        settingsBtn.id = 'clinic-settings-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js (updateMenuFocus)
        settingsBtn.className = 'exam-btn settings-btn nav-btn vt-btn';
        settingsBtn.setAttribute('title', 'Cài đặt phòng khám');
        settingsBtn.innerHTML = '⚙️';

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình; neo vào #sidebar-title
        // để nút Cài đặt phòng khám đứng sau cụm khám hiện có.
        navbarHeader.insertBefore(settingsBtn, navbarHeader.querySelector('#sidebar-title'));

        // Note: Settings button click is now handled by Global Event Delegation (see bottom of file)

        // --- Create Clinic Settings Modal ---
        clinicSettingsModal = document.createElement('div');
        clinicSettingsModal.id = 'clinic-settings-modal';
        clinicSettingsModal.className = 'exam-modal';

        const modalContent = document.createElement('div');
        modalContent.className = 'exam-modal-content clinic-settings-modal-content';

        // Header
        const modalHeader = document.createElement('div');
        modalHeader.className = 'exam-modal-header';
        const headerH3 = document.createElement('h3');
        headerH3.textContent = 'Cài đặt Phòng khám';
        const headerClose = document.createElement('button');
        headerClose.className = 'exam-modal-close';
        headerClose.type = 'button';
        headerClose.innerHTML = '&times;';
        modalHeader.appendChild(headerH3);
        modalHeader.appendChild(headerClose);

        // Body
        const modalBody = document.createElement('div');
        modalBody.className = 'exam-modal-body';

        const form = document.createElement('form');
        form.id = 'clinic-settings-form';

        // Clinic Name Input
        const group1 = document.createElement('div');
        group1.className = 'form-group';
        const label1 = document.createElement('label');
        label1.setAttribute('for', 'clinic-name');
        label1.textContent = 'Tên phòng khám / Cơ sở y tế:';
        const input1 = document.createElement('input');
        input1.type = 'text';
        input1.id = 'clinic-name';
        input1.name = 'clinic-name';
        input1.placeholder = 'VD: Phòng Khám Mắt Quốc Tế';
        group1.appendChild(label1);
        group1.appendChild(input1);

        // Doctor Name Input
        const group2 = document.createElement('div');
        group2.className = 'form-group';
        const label2 = document.createElement('label');
        label2.setAttribute('for', 'doctor-name');
        label2.textContent = 'Tên Bác sĩ / Kỹ thuật viên:';
        const input2 = document.createElement('input');
        input2.type = 'text';
        input2.id = 'doctor-name';
        input2.name = 'doctor-name';
        input2.placeholder = 'VD: BS. Nguyễn Văn A';
        group2.appendChild(label2);
        group2.appendChild(input2);

        // Address Input
        const group3 = document.createElement('div');
        group3.className = 'form-group';
        const label3 = document.createElement('label');
        label3.setAttribute('for', 'address');
        label3.textContent = 'Địa chỉ:';
        const input3 = document.createElement('input');
        input3.type = 'text';
        input3.id = 'address';
        input3.name = 'address';
        input3.placeholder = 'VD: 123 Đường Lê Lợi, Quận 1, TP.HCM';
        group3.appendChild(label3);
        group3.appendChild(input3);

        // Logo Upload Input
        const group4 = document.createElement('div');
        group4.className = 'form-group';
        const label4 = document.createElement('label');
        label4.setAttribute('for', 'logo-upload');
        label4.textContent = 'Upload Logo (PNG/JPEG):';
        const input4 = document.createElement('input');
        input4.type = 'file';
        input4.id = 'logo-upload';
        input4.name = 'logo-upload';
        input4.accept = 'image/png, image/jpeg';
        group4.appendChild(label4);
        group4.appendChild(input4);

        // Hidden input for base64 logo data
        const logoBase64Input = document.createElement('input');
        logoBase64Input.type = 'hidden';
        logoBase64Input.id = 'logo-base64';
        logoBase64Input.name = 'logo-base64';
        group4.appendChild(logoBase64Input);

        // Logo Preview
        const previewGroup = document.createElement('div');
        previewGroup.className = 'logo-preview-group';
        const previewLabel = document.createElement('span');
        previewLabel.className = 'logo-preview-label';
        previewLabel.textContent = 'Xem trước logo:';
        const previewImg = document.createElement('img');
        previewImg.id = 'logo-preview';
        previewImg.className = 'logo-preview';
        previewImg.alt = 'Logo preview';
        previewImg.style.display = 'none';
        previewGroup.appendChild(previewLabel);
        previewGroup.appendChild(previewImg);

        // Form Actions
        const formActions = document.createElement('div');
        formActions.className = 'form-actions';

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'exam-btn save-settings-btn';
        saveBtn.textContent = 'Lưu Cài Đặt';
        saveBtn.addEventListener('click', saveClinicSettings);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'exam-btn cancel-btn';
        cancelBtn.textContent = 'Hủy';
        cancelBtn.addEventListener('click', function() {
            hideModal(clinicSettingsModal);
        });

        formActions.appendChild(saveBtn);
        formActions.appendChild(cancelBtn);

        // Assemble form
        form.appendChild(group1);
        form.appendChild(group2);
        form.appendChild(group3);
        form.appendChild(group4);
        form.appendChild(previewGroup);
        form.appendChild(createCalibrationSection());
        form.appendChild(formActions);

        // Handle logo file upload with compression
        input4.addEventListener('change', function(e) {
            const file = e.target.files[0];
            if (!file) return;

            // Validate file type
            if (!['image/png', 'image/jpeg'].includes(file.type)) {
                showToast('Chỉ chấp nhận file PNG hoặc JPEG');
                e.target.value = '';
                return;
            }

            // Validate file size (max 5MB before compression)
            if (file.size > 5 * 1024 * 1024) {
                showToast('File quá lớn. Tối đa 5MB');
                e.target.value = '';
                return;
            }

            // Compress and set base64
            compressImage(file, 300, 0.8, function(compressedDataUrl) {
                if (compressedDataUrl) {
                    logoBase64Input.value = compressedDataUrl;
                    previewImg.src = compressedDataUrl;
                    previewImg.style.display = 'block';
                    showToast('Đã nén và xem trước logo thành công');
                } else {
                    showToast('Lỗi: Không thể xử lý hình ảnh');
                    e.target.value = '';
                }
            });
        });

        // Close button handler
        headerClose.addEventListener('click', function() {
            hideModal(clinicSettingsModal);
        });

        // Backdrop click handler
        clinicSettingsModal.addEventListener('click', function(e) {
            if (e.target === clinicSettingsModal) {
                hideModal(clinicSettingsModal);
            }
        });

        // Assemble modal
        modalContent.appendChild(modalHeader);
        modalContent.appendChild(modalBody);
        modalBody.appendChild(form);

        clinicSettingsModal.appendChild(modalContent);

        // Append modal to body
        document.body.appendChild(clinicSettingsModal);

        // Protect form inputs from global hotkey listeners
        allowTypingInModal(clinicSettingsModal);
    }

function openClinicSettingsModal() {
    // 1. Tìm modal trong DOM
    let modal = document.getElementById('clinic-settings-modal') || document.querySelector('.clinic-settings-modal');

    // --- Helper: Render / cập nhật 3 nút Chế độ hiển thị (Tương phản/Độ chói) ---
    // Trạng thái active lấy từ window.__displayManager.currentPreset.
    // Click → window.__displayManager.applyPreset(key) + cập nhật style nút đang chọn.
    // Hỗ trợ CẢ HAI biến thể modal:
    //   1. Modal DOM do createClinicSettingsUI() tạo sẵn (class 'exam-modal')
    //   2. Modal HTML-string do chính hàm này khởi tạo (class 'custom-modal')
    const renderDisplayPresetButtons = () => {
        const dm = window.__displayManager;
        if (!dm || typeof dm.applyPreset !== 'function') return;

        let row = modal.querySelector('#display-preset-row');

        // Nếu modal chưa có section này (vd: modal DOM tạo sẵn lúc init)
        // → chèn Section mới vào trong <form>, ngay TRƯỚC khối .form-actions
        // (nút Lưu/Hủy) để đảm bảo thứ tự: Inputs → Hiệu chuẩn → Chế độ hiển thị → Lưu/Hủy.
        if (!row) {
            const section = document.createElement('div');
            section.className = 'display-preset-section';
            section.style.cssText = 'margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;';
            section.innerHTML = `
                <h3 style="margin-bottom: 5px; font-size: 15px;">Chế độ hiển thị (Tương phản/Độ chói)</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn chế độ hiển thị phù hợp. Thay đổi được áp dụng ngay lập tức cho toàn bộ ứng dụng.</p>`;
            row = document.createElement('div');
            row.id = 'display-preset-row';
            row.style.cssText = 'display: flex; gap: 8px; flex-wrap: wrap;';
            section.appendChild(row);

            const form = modal.querySelector('#clinic-settings-form');
            const formActions = form && form.querySelector('.form-actions');

            if (form && formActions) {
                // Biến thể modal DOM (createClinicSettingsUI): chèn trước nút Lưu/Hủy
                form.insertBefore(section, formActions);
            } else if (form) {
                // Dự phòng: không tìm thấy .form-actions thì đặt cuối form
                form.appendChild(section);
            } else {
                // Biến thể modal HTML-string (custom-modal): giữ hành vi cũ
                const container =
                    modal.querySelector('.exam-modal-body') ||
                    modal.querySelector('.modal-content') ||
                    modal;
                container.appendChild(section);
            }
        }

        const presets = typeof dm.getPresets === 'function' ? dm.getPresets() : {};
        row.innerHTML = '';
        Object.values(presets).forEach((preset) => {
            const isActive = dm.currentPreset === preset.key;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.preset = preset.key;
            btn.textContent = `${preset.label} (${preset.description})`;
            const applyBtnStyle = (selected) => {
                btn.style.padding = '8px 12px';
                btn.style.borderRadius = '6px';
                btn.style.cursor = 'pointer';
                btn.style.fontSize = '13px';
                btn.style.border = selected ? '2px solid #2563eb' : '1px solid #ccc';
                btn.style.background = selected ? '#dbeafe' : '#fff';
                btn.style.color = selected ? '#1e40af' : '#333';
                btn.style.fontWeight = selected ? '700' : '400';
            };
            applyBtnStyle(isActive);
            btn.addEventListener('click', () => {
                dm.applyPreset(preset.key);
                // Cập nhật lại trạng thái active của toàn bộ nút trong nhóm
                row.querySelectorAll('button').forEach((b) => {
                    const sel = b.dataset.preset === dm.currentPreset;
                    b.style.border = sel ? '2px solid #2563eb' : '1px solid #ccc';
                    b.style.background = sel ? '#dbeafe' : '#fff';
                    b.style.color = sel ? '#1e40af' : '#333';
                    b.style.fontWeight = sel ? '700' : '400';
                });
            });
            row.appendChild(btn);
        });
    };

    // 2. NẾU CHƯA CÓ, TỰ ĐỘNG TẠO MỚI TOÀN BỘ DOM CHO MODAL CÀI ĐẶT
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'clinic-settings-modal';
        modal.className = 'custom-modal';
        modal.style.cssText = 'display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:9999; align-items:center; justify-content:center;';

        const modalContent = document.createElement('div');
        modalContent.className = 'modal-content custom-modal-content';
        modalContent.style.cssText = 'background:#fff; padding:25px; border-radius:12px; width:500px; max-width:90%; box-shadow:0 4px 20px rgba(0,0,0,0.2); max-height:90vh; overflow-y:auto; text-align:left;';

        modalContent.innerHTML = `
            <h2 style="margin-top:0; font-size:20px; color:#111; margin-bottom:15px;">Cấu hình Phòng khám</h2>
            <form id="clinic-settings-form">
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Tên phòng khám</label>
                    <input type="text" id="clinic-name" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Bác sĩ phụ trách</label>
                    <input type="text" id="doctor-name" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Địa chỉ</label>
                    <input type="text" id="address" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Logo (Base64 hoặc URL)</label>
                    <input type="text" id="logo-base64" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                    
                    <!-- THÊM KHUNG PREVIEW NÀY VÀO DƯỚI INPUT -->
                    <div id="logo-preview-container" style="margin-top:8px; display:none; align-items:center;">
                        <img id="logo-preview" src="" alt="Logo Preview" style="max-height:50px; max-width:150px; object-fit:contain; border:1px solid #ddd; border-radius:4px; padding:2px;" />
                    </div>
                </div>
            </form>
            
            <div class="calibration-section" style="margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;">
                <h3 style="margin-bottom: 5px; font-size: 15px;">Hiệu chuẩn màng lọc khử xuyên âm</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn ô màu biến mất hoàn toàn khi nhìn qua kính lọc tương ứng.</p>
                
                <h4 style="margin: 5px 0; font-size: 13px;">Kính Đỏ (Mắt Phải)</h4>
                <div class="palette-row red" style="display: flex; gap: 8px; margin-bottom: 10px;"></div>
                
                <h4 style="margin: 5px 0; font-size: 13px;">Kính Xanh/Lục Lam (Mắt Trái)</h4>
                <div class="palette-row cyan" style="display: flex; gap: 8px; margin-bottom: 15px;"></div>
            </div>

            <!-- Section: Chế độ hiển thị (Tương phản/Độ chói) -->
            <div class="display-preset-section" style="margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;">
                <h3 style="margin-bottom: 5px; font-size: 15px;">Chế độ hiển thị (Tương phản/Độ chói)</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn chế độ hiển thị phù hợp. Thay đổi được áp dụng ngay lập tức cho toàn bộ ứng dụng.</p>
                <div id="display-preset-row" style="display: flex; gap: 8px; flex-wrap: wrap;"></div>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px;">
                <button type="button" id="close-settings-btn" class="cancel-btn" style="padding: 8px 16px; background:#e5e7eb; border:none; border-radius:4px; cursor:pointer;">Hủy</button>
                <button type="button" id="save-settings-btn" style="padding: 8px 16px; background:#2563eb; color:#fff; border:none; border-radius:4px; cursor:pointer;">Lưu cấu hình</button>
            </div>
        `;

        modal.appendChild(modalContent);
        document.body.appendChild(modal);

        // Sinh palette màu tự động
        const renderPalettes = (type, colorArray, containerClass) => {
            const container = modal.querySelector(`.${containerClass}`);
            if (!container) return;
            colorArray.forEach(color => {
                const swatch = document.createElement('div');
                swatch.className = 'color-swatch';
                swatch.style.cssText = `width:32px; height:32px; background-color:${color}; border-radius:4px; cursor:pointer; border:1px solid #ccc; transition:transform 0.2s;`;
                swatch.dataset.color = color;
                swatch.dataset.type = type;
                swatch.addEventListener('click', () => {
                    container.querySelectorAll('.color-swatch').forEach(s => {
                        s.classList.remove('active');
                        s.style.border = '1px solid #ccc';
                        s.style.transform = 'none';
                    });
                    swatch.classList.add('active');
                    swatch.style.border = '3px solid #000';
                    swatch.style.transform = 'scale(1.1)';
                });
                container.appendChild(swatch);
            });
        };

        if (typeof CALIBRATION_PALETTES !== 'undefined') {
            renderPalettes('red', CALIBRATION_PALETTES.red, 'palette-row.red');
            renderPalettes('cyan', CALIBRATION_PALETTES.cyan, 'palette-row.cyan');
        }

        // Render 3 nút Chế độ hiển thị (Tương phản/Độ chói)
        renderDisplayPresetButtons();

        // Gắn event Đóng / Lưu
        modal.querySelector('#close-settings-btn').addEventListener('click', () => { modal.style.display = 'none'; });
        modal.querySelector('#save-settings-btn').addEventListener('click', () => {
            const form = document.getElementById('clinic-settings-form');
            if (form) {
                const settings = {
                    clinicName: form.querySelector('#clinic-name')?.value || '',
                    doctorName: form.querySelector('#doctor-name')?.value || '',
                    address: form.querySelector('#address')?.value || '',
                    logo: form.querySelector('#logo-base64')?.value || ''
                };
                if (typeof saveClinicSettings === 'function') {
                    // Dùng hàm save gốc nếu có
                    saveClinicSettings(settings);
                } else {
                    const payload = JSON.stringify(settings);
                    if (typeof window.SettingsStore !== 'undefined') {
                        window.SettingsStore.set('vision_clinic_settings', payload);
                    } else {
                        localStorage.setItem('vision_clinic_settings', payload);
                    }
                }
            }
            // Lưu màu
            const selectedRed = modal.querySelector('.palette-row.red .color-swatch.active')?.dataset.color || '#FF4D4D';
            const selectedCyan = modal.querySelector('.palette-row.cyan .color-swatch.active')?.dataset.color || '#4DFFFF';
            window.__anaglyphColors = { red: selectedRed, cyan: selectedCyan };
            if (typeof CALIBRATION_KEY !== 'undefined') {
                const colorPayload = JSON.stringify(window.__anaglyphColors);
                if (typeof window.SettingsStore !== 'undefined') {
                    window.SettingsStore.set(CALIBRATION_KEY, colorPayload);
                } else {
                    localStorage.setItem(CALIBRATION_KEY, colorPayload);
                }
            }
            document.documentElement.style.setProperty('--calibrated-red', selectedRed);
            document.documentElement.style.setProperty('--calibrated-cyan', selectedCyan);
            if (typeof window.loadAnaglyphColors === 'function') window.loadAnaglyphColors();
            
            modal.style.display = 'none';
            showGlobalDialogSafe('Đã lưu cấu hình thành công!', { title: 'Thành công', type: 'success' });
        });

        // Bảo vệ phím gõ
        if (typeof allowTypingInModal === 'function') {
            allowTypingInModal(modal);
        }
    }

    // 3. Ép hiển thị
    modal.style.display = 'flex';
    if (typeof window.enhanceModalUX === 'function') {
        window.enhanceModalUX(modal);
    }
    // Làm mới trạng thái active của các nút Chế độ hiển thị theo preset hiện tại
    renderDisplayPresetButtons();

    // 4. Điền dữ liệu cũ vào form
    const settings = typeof loadClinicSettings === 'function' ? loadClinicSettings() : JSON.parse(localStorage.getItem('vision_clinic_settings') || '{}');
    const form = document.getElementById('clinic-settings-form');
    if (form && settings) {
        if (form.querySelector('#clinic-name')) form.querySelector('#clinic-name').value = settings.clinicName || settings.name || '';
        if (form.querySelector('#doctor-name')) form.querySelector('#doctor-name').value = settings.doctorName || settings.doctor || '';
        if (form.querySelector('#address')) form.querySelector('#address').value = settings.address || '';
        
        const logoVal = settings.logo || settings.logoBase64 || '';
        if (form.querySelector('#logo-base64')) {
            form.querySelector('#logo-base64').value = logoVal;
        }

        const previewImg = document.getElementById('logo-preview');
        const previewContainer = document.getElementById('logo-preview-container');
        if (previewImg && previewContainer) {
            if (logoVal) {
                previewImg.src = logoVal;
                previewContainer.style.display = 'flex';
            } else {
                previewContainer.style.display = 'none';
            }
        }
    }

    // 5. Tô sáng màu active hiện tại
    setTimeout(function() {
        const activeRed = window.__anaglyphColors?.red || '#FF4D4D';
        const activeCyan = window.__anaglyphColors?.cyan || '#4DFFFF';

        modal.querySelectorAll('.palette-row.red .color-swatch').forEach(s => {
            const isActive = s.dataset.color === activeRed;
            s.classList.toggle('active', isActive);
            s.style.border = isActive ? '3px solid #000' : '1px solid #ccc';
            s.style.transform = isActive ? 'scale(1.1)' : 'none';
        });
        modal.querySelectorAll('.palette-row.cyan .color-swatch').forEach(s => {
            const isActive = s.dataset.color === activeCyan;
            s.classList.toggle('active', isActive);
            s.style.border = isActive ? '3px solid #000' : '1px solid #ccc';
            s.style.transform = isActive ? 'scale(1.1)' : 'none';
        });
    }, 50);
}

// ===== GLOBAL EVENT DELEGATION FOR SETTINGS BUTTON =====
document.addEventListener('click', function(e) {
    // Kiểm tra xem có bấm vào nút Settings không (dựa vào class .settings-btn hoặc icon bánh răng)
    if (e.target.closest('.settings-btn') || e.target.closest('.fa-cog')) {
        e.preventDefault();
        e.stopPropagation();
        openClinicSettingsModal();
    }
});

    /**
     * Generate clinic header HTML for report
     * @returns {string} Header HTML or empty string
     */
    function generateClinicHeaderHTML() {
        const settings = loadClinicSettings();
        if (!settings || (!settings.clinicName && !settings.doctorName)) {
            return '';
        }

        let html = '<div class="clinic-report-header">';
        html += '<div class="clinic-header-left">';
        if (settings.logo) {
            html += `<img src="${escapeHtml(settings.logo)}" alt="Logo" class="clinic-logo-img">`;
        }
        html += '</div>';
        html += '<div class="clinic-header-right">';
        if (settings.clinicName) {
            html += `<div class="clinic-name">${escapeHtml(settings.clinicName)}</div>`;
        }
        if (settings.address) {
            html += `<div class="clinic-address">${escapeHtml(settings.address)}</div>`;
        }
        if (settings.doctorName) {
            html += `<div class="clinic-doctor">${escapeHtml(settings.doctorName)}</div>`;
        }
        html += '</div>';
        html += '</div>';

        return html;
    }

    /**
     * Escape HTML entities để chống XSS khi chèn dữ liệu nhập tay (Manual Entry),
     * tên bài test, thông tin bệnh nhân và cài đặt phòng khám vào báo cáo (innerHTML).
     * Dùng thay thế chuỗi thuần — không phụ thuộc DOM, an toàn cho cả chế độ Print.
     * @param {*} value
     * @returns {string}
     */
    function escapeHtml(value) {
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
    // ================================================================
    const COMBO_GAME_NAME = 'Combo Đánh Giá Nhược Thị';
    const COMBO_TARGET_DAYS = 10;

    /**
     * [B7] Kết quả chẩn đoán (Ishihara/HRR/Amsler/Maddox...) KHÔNG phải buổi
     * tập M-game → không được cộng vào "ngày tập" của Combo Banner. Chỉ lọc
     * đúng tiền tố B7, giữ nguyên hành vi cũ với mọi bản ghi khác.
     */
    function _isB7DiagnosticGameName(gName) {
        return String(gName || '').indexOf(B7_GAME_PREFIX) === 0;
    }

    // Cache JSON.parse của 'emr_patient_sessions': chỉ parse lại khi raw string
    // trong localStorage thay đổi — tránh parse toàn bộ DB mỗi lần gọi banner.
    let _emrSessionsCache = { raw: null, data: null };

    function getEmrPatientSessions() {
        let raw = null;
        try {
            raw = localStorage.getItem('emr_patient_sessions');
        } catch (e) {
            return [];
        }
        if (_emrSessionsCache.raw === raw && _emrSessionsCache.data) {
            return _emrSessionsCache.data;
        }
        let data = [];
        try {
            data = JSON.parse(raw || '[]');
        } catch (e) {
            data = [];
        }
        _emrSessionsCache = { raw, data };
        return data;
    }

    /**
     * Lấy ngày (YYYY-MM-DD) từ timestamp (ms) hoặc chuỗi ISO.
     */
    function dayKey(timestamp) {
        if (!timestamp) return null;
        const d = new Date(timestamp);
        if (isNaN(d.getTime())) return null;
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /**
     * [CẢI THIỆN] Ép timestamp (ms number | chuỗi ISO) → epoch ms.
     * Trả NaN nếu không phân tích được (bản ghi hỏng).
     */
    function _tsMs(ts) {
        if (ts == null || ts === '') return NaN;
        const n = (typeof ts === 'number') ? ts : new Date(ts).getTime();
        return isNaN(n) ? NaN : n;
    }

    /**
     * Quét EMR của currentPatientId:
     * - Chốt chặng = ngày hoàn thành "Auto Stereo Random Dot" gần nhất.
     * - X = số ngày duy nhất có therapy_records kể từ chốt chặng đến nay.
     * Render banner theo 3 trạng thái BA.
     */
    function updateComboBanner() {
        // Đảm bảo banner luôn nằm trong #menu-therapeutic (chỉ hiển thị ở Luyện tập).
        // #menu-therapeutic tự ẩn/hiện theo Workspace nên không cần event listener riêng.
        const therapeuticMenu = document.getElementById('menu-therapeutic');
        let banner = document.getElementById('amblyopia-combo-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'amblyopia-combo-banner';
            banner.style.cssText = 'display:none; margin:10px 10px 0; padding:12px; border-radius:10px; background:linear-gradient(135deg,#1e3a5f,#0d2137); border:1px solid #4da6ff; color:#fff; font-size:13px; line-height:1.55; box-sizing:border-box;';
            banner.innerHTML = `
                <div id="amblyopia-combo-banner-text" style="font-weight:600;"></div>
                <div id="amblyopia-combo-banner-sub" style="color:#bcd3ee; margin-top:4px;"></div>
                <button id="amblyopia-combo-start-btn" style="display:none; margin-top:10px; width:100%; padding:10px 16px; font-size:14px; font-weight:700; cursor:pointer; border:none; border-radius:8px; background:linear-gradient(135deg,#4da6ff,#2f7fd0); color:#fff;">▶ Bắt đầu Combo</button>`;
        }
        if (therapeuticMenu && banner.parentElement !== therapeuticMenu) {
            therapeuticMenu.prepend(banner);
        }

        const textEl = document.getElementById('amblyopia-combo-banner-text');
        const subEl = document.getElementById('amblyopia-combo-banner-sub');
        const btn = document.getElementById('amblyopia-combo-start-btn');
        if (!textEl || !subEl || !btn) return;

        // Guard Clause: chưa đăng nhập bệnh nhân hoặc chưa mở phiên khám → ẩn banner
        const patientId = localStorage.getItem('currentPatientId');
        if (!patientId || !window.__currentExam) {
            banner.style.display = 'none';
            return;
        }

        // Bước 1: Tính trạng thái banner từ dữ liệu local (emr_patient_sessions)
        const localPool = _buildComboPool(patientId, getEmrPatientSessions());
        const localState = _computeComboBannerState([localPool]);

        // [FIX "TOGGLE LẠI MỜI TEST"] Khi local CHƯA có mốc combo (rỗng hoặc
        // mới đổi máy), KHÔNG render trạng thái "mời" ngay — vì Firebase có thể
        // còn lịch sử (F5 đọc được "ngày X/10" trong khi toggle không). Phải
        // chờ `_syncComboBannerFromFirebase` (async) trả về rồi mới render.
        if (localState.lastTestTime === null || localState.comboTestTypesFound.size < 4) {
            // Nếu không có Firebase (offline / lỗi) thì vẫn hiện trạng thái local
            if (!window.db) {
                renderComboBannerState(localState);
                return;
            }
            // Có Firebase → để sync (async) render; KHÔNG hiện "mời" tạm thời.
            _syncComboBannerFromFirebase(patientId, localState);
            return;
        }

        renderComboBannerState(localState);
    }

    // ============================================================
    //  Combo Banner — [CẢI THIỆN #1] Firebase Fallback
    // ============================================================

    // Ánh xạ test_id (payload Firebase Sessions) → tên bài test thuộc chuỗi Combo
    const COMBO_TEST_ID_TO_TYPE = {
        'far-vision-auto-distance-va': 'Auto Distance VA',
        'near-vision-auto-near-va': 'Auto Near VA',
        'retina-auto-contrast-e': 'Auto Contrast E',
        'binocular-auto-stereo-random-dot': 'Auto Stereo Random Dot'
    };

    // Cache truy vấn Firebase: tối đa 1 lần / 60 giây / bệnh nhân
    let _comboFbSyncCache = { pid: null, ts: 0 };

    /**
     * Gom toàn bộ dữ liệu của bệnh nhân (therapy_records + results) thành pool
     * để tính trạng thái banner — dùng chung cho nguồn local và Firebase.
     */
    function _buildComboPool(patientId, patientSessions) {
        const pool = { records: [], results: [] };
        for (const s of patientSessions) {
            if (!s || s.patientId !== patientId) continue;
            if (Array.isArray(s.therapy_records)) pool.records.push(...s.therapy_records);
            if (Array.isArray(s.results)) pool.results.push(...s.results);
        }
        return pool;
    }

    /**
     * Tính trạng thái banner (thuần túy) từ 1 hoặc nhiều pool dữ liệu.
     * Hợp nhiều nguồn bằng phép UNION: lastTestTime = max, ngày tập = hợp các
     * ngày, baseline = OR — đúng cả khi 1 nguồn đã bị xóa mất dữ liệu.
     * @param {Array<{records:Array,results:Array}>} pools
     */
    function _computeComboBannerState(pools) {
        const COMBO_TEST_TYPE_NAMES = [
            'Auto Distance VA',
            'Auto Near VA',
            'Auto Contrast E',
            'Auto Stereo Random Dot'
        ];
        const allRecords = [];
        const allResults = [];
        for (const p of pools || []) {
            if (!p) continue;
            if (Array.isArray(p.records)) allRecords.push(...p.records);
            if (Array.isArray(p.results)) allResults.push(...p.results);
        }

        const hasComboBaseline = allRecords.some(rec => rec && (
            rec.gameName === COMBO_GAME_NAME || rec.hasBaseline === true
        ));

        const comboTestTypesFound = new Set();
        for (const r of allResults) {
            if (r && COMBO_TEST_TYPE_NAMES.includes(r.test_type)) {
                comboTestTypesFound.add(r.test_type);
            }
        }

        let lastTestTime = null;
        for (const rec of allRecords) {
            if (!rec || rec.gameName !== COMBO_GAME_NAME || !rec.timestamp) continue;
            const ts = Number(rec.timestamp);
            if (!isNaN(ts) && (lastTestTime === null || ts > lastTestTime)) {
                lastTestTime = ts;
            }
        }

        // Đếm ngày tập duy nhất từ các game huấn luyện (M-game) sau mốc chốt
        const uniqueDays = new Set();
        for (const rec of allRecords) {
            if (!rec || !rec.timestamp) continue;
            const ts = Number(rec.timestamp);
            if (isNaN(ts)) continue;
            if (lastTestTime !== null && ts <= lastTestTime) continue;

            const gName = String(rec.gameName || '');
            if (_isB7DiagnosticGameName(gName)) continue;
            if (!(gName.includes('M') || /M\d+:/.test(gName))) continue;

            const key = dayKey(ts);
            if (key) uniqueDays.add(key);
        }

        return {
            hasComboBaseline: hasComboBaseline,
            comboTestTypesFound: comboTestTypesFound,
            lastTestTime: lastTestTime,
            trainedDays: uniqueDays.size
        };
    }

    /**
     * Render banner theo 3 trạng thái (dùng chung cho kết quả local & Firebase).
     */
    function renderComboBannerState(state) {
        const banner = document.getElementById('amblyopia-combo-banner');
        const textEl = banner ? document.getElementById('amblyopia-combo-banner-text') : null;
        const subEl = banner ? document.getElementById('amblyopia-combo-banner-sub') : null;
        const btn = banner ? document.getElementById('amblyopia-combo-start-btn') : null;
        if (!banner || !textEl || !subEl || !btn) return;

        // Guard Clause: chưa đăng nhập bệnh nhân hoặc chưa mở phiên khám → ẩn banner
        const patientId = localStorage.getItem('currentPatientId');
        if (!patientId || !window.__currentExam) {
            banner.style.display = 'none';
            return;
        }

        // [FIX REGRESSION] Chỉ ẨN banner khi bệnh nhân đã hoàn thành đánh giá
        // theo cách KHÔNG có mốc chốt (≥4 bài test chạy lẻ ngoài Combo, chưa bao
        // giờ có record tổng hợp). Nếu ĐÃ có record Combo (lastTestTime) thì
        // PHẢI hiện trạng thái 2/3 (đếm ngày tập / đề nghị làm lại sau 10 ngày) —
        // trước đây hasComboBaseline ẩn vĩnh viễn → banner không bao giờ mời
        // bệnh nhân làm lại chuỗi 4 bài sau thời gian tập luyện.
        if (state.lastTestTime === null && state.comboTestTypesFound.size >= 4) {
            banner.style.display = 'none';
            return;
        }

        // [FIX BUG "TEST RỒI VẪN ĐỀ NGHỊ"] Nếu bệnh nhân ĐÃ có đủ 4 bài test lẻ
        // (chạy rời rạc theo phiên khám, không qua nút Combo) → coi như ĐÃ đánh
        // giá; KHÔNG hiện lời mời lần đầu nữa. Chỉ khi có mốc chốt (lastTestTime)
        // mới đề nghị làm lại sau 10 ngày luyện tập.
        if (state.comboTestTypesFound.size >= 4 && state.hasComboBaseline === false && !state.lastTestTime) {
            banner.style.display = 'none';
            return;
        }

        banner.style.display = 'block';
        btn.style.display = 'none';

        // Trạng thái 1: chưa từng làm Combo → mời thực hiện lần đầu, KHÔNG đếm ngày
        if (state.lastTestTime === null) {
            textEl.textContent = '🧩 Đề nghị thực hiện chuỗi 4 bài test để có số liệu theo dõi tiến trình điều trị.';
            subEl.textContent = 'Chưa có mốc đánh giá. Sau khi hoàn thành lần đầu, hệ thống sẽ theo dõi 10 ngày tập luyện.';
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.cursor = 'pointer';
            btn.style.display = 'block';
            return;
        }

        const trainedDays = state.trainedDays;
        if (trainedDays < COMBO_TARGET_DAYS) {
            // Trạng thái 2: Đang trong 10 ngày tập
            const remaining = COMBO_TARGET_DAYS - trainedDays;
            textEl.textContent = `📅 Bạn đang ở ngày ${trainedDays}/${COMBO_TARGET_DAYS} tập luyện.`;
            subEl.textContent = `Đánh giá lại sau ${remaining} phiên nữa để đạt đủ mốc ${COMBO_TARGET_DAYS} ngày.`;
        } else {
            // Trạng thái 3: Đủ 10 ngày tập
            textEl.textContent = `✅ Người bệnh đã có ${trainedDays} ngày tham gia luyện tập. Đề nghị thực hiện lại chuỗi 4 bài test.`;
            subEl.textContent = 'Chuỗi 4 bài: Distance VA → Near VA → Contrast → Stereo Random Dot.';
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.cursor = 'pointer';
            btn.style.display = 'block';
        }
    }

    /**
     * [CẢI THIỆN #1] Fallback Firebase cho Combo Banner.
     * Khi localStorage mất dữ liệu (đổi máy / xóa lịch sử trình duyệt) nhưng
     * Firebase vẫn còn Session → khôi phục trạng thái banner từ Firebase:
     * - Phát hiện mốc Combo gần nhất (record "Combo Đánh Giá Nhược Thị")
     * - Đếm ngày tập M-game (cộng gộp union ngày với local)
     * Throttle 60s/bệnh nhân để tránh query lặp sau mỗi lần lưu bài tập.
     */
    async function _syncComboBannerFromFirebase(pid, fallbackLocalState = null) {
        try {
            if (!pid || !window.db) {
                // Không có Firebase → giữ trạng thái local (nếu có fallback)
                if (fallbackLocalState) renderComboBannerState(fallbackLocalState);
                return;
            }
            const now = Date.now();
            if (_comboFbSyncCache.pid === pid && now - _comboFbSyncCache.ts < 60000) {
                // Trong 60s gần nhất: nếu đã cache và cache đó CÓ kết quả (đã từng
                // render Firebase) thì không làm gì. Nếu cache chỉ là lần đầu (local
                // mời) mà chưa từng render từ Firebase → render lại cùng fallback.
                // Đơn giản: tôn trọng cache — bỏ qua (tránh query lặp).
                return;
            }
            _comboFbSyncCache = { pid: pid, ts: now };

            // [TẢI 1 LẦN] Dùng cache truy vấn Sessions dùng chung (60s) —
            // không query riêng nữa → level sync + banner + dashboard chỉ tốn
            // ĐÚNG 1 lượt đọc Firebase / 60s / bệnh nhân.
            const snapshot = (typeof window.getPatientSessionsCached === 'function')
                ? await window.getPatientSessionsCached(pid)
                : await window.db.collection("Patients")
                    .doc(pid)
                    .collection("Sessions")
                    .get();

            const fbPool = { records: [], results: [] };
            snapshot.forEach(doc => {
                const d = doc.data();
                if (!d) return;

                let ts = null;
                if (d.timestamp) {
                    ts = (typeof d.timestamp.toDate === 'function')
                        ? d.timestamp.toDate().getTime()
                        : new Date(d.timestamp).getTime();
                }
                if (!ts || isNaN(ts)) return;

                const gName = String(d.gameName || '');
                // Chỉ cần bản ghi có ảnh hưởng banner: Combo aggregate hoặc M-game
                // (bỏ kết quả chẩn đoán B7 — không phải buổi tập).
                if (gName === COMBO_GAME_NAME ||
                    (!_isB7DiagnosticGameName(gName) && (gName.includes('M') || /M\d+:/.test(gName)))) {
                    fbPool.records.push({ gameName: gName, timestamp: ts });
                }
                // Nhận diện 4 bài test chuỗi Combo qua test_id
                const mappedType = COMBO_TEST_ID_TO_TYPE[d.test_id];
                if (mappedType) fbPool.results.push({ test_type: mappedType });
            });

            if (fbPool.records.length === 0 && fbPool.results.length === 0) {
                // Firebase rỗng → render trạng thái local (mời) 
                if (fallbackLocalState) renderComboBannerState(fallbackLocalState);
                return;
            }

            // Gộp union với pool local (đọc LẠI tại thời điểm response để không
            // mất bản ghi vừa lưu trong lúc chờ mạng) → trạng thái đầy đủ nhất
            const localPool = _buildComboPool(pid, getEmrPatientSessions());
            const merged = _computeComboBannerState([localPool, fbPool]);
            renderComboBannerState(merged);
        } catch (err) {
            console.warn('[Combo Banner] Không lấy được dữ liệu Firebase (giữ trạng thái local):', err);
            if (fallbackLocalState) renderComboBannerState(fallbackLocalState);
        }
    }

    // ================================================================
    //  [TỬ HUYẾT 4] Sanitize chỉ số EMR → Number an toàn
    // ================================================================

    /**
     * Đệ quy ép kiểu/an toàn hóa cấu trúc chỉ số EMR trước khi lưu.
     * - Chuỗi chỉ chứa số ("0.8", "120") → Number (tránh lưu sai kiểu String).
     * - Object/Array lồng nhau → clone sâu (JSON.stringify không bao giờ sinh
     *   chuỗi "[object Object]" vì ta không dùng phép cộng chuỗi).
     * - Giá trị khác (tên bài test, ISO timestamp...) → giữ nguyên.
     * @param {*} input
     * @returns {*}
     */
    function _sanitizeNumericMetrics(input) {
        if (input === null || input === undefined) return input;
        if (typeof input !== 'object') {
            if (typeof input === 'string') {
                const t = input.trim();
                if (t !== '') {
                    const n = Number(t);
                    if (isFinite(n) && !isNaN(n)) return n;
                }
            }
            return input;
        }        if (input instanceof Date) return input;
        const out = Array.isArray(input) ? [] : {};
        for (const key of Object.keys(input)) {
            out[key] = _sanitizeNumericMetrics(input[key]);
        }
        return out;
    }

    // ================================================================
    //  [B4] Id bản ghi duy nhất → docId Outbox xác định, không ghi đè nhau
    // ================================================================
    const _usedRecordIds = new Set();

    /**
     * Bảo đảm mỗi lần đo có `id` riêng: thiếu id → 'rec-<ms>-<rand4>';
     * trùng id (2 lần lưu trong cùng 1 ms) → thêm counter + rand4.
     * Không đổi bất kỳ trường lâm sàng nào.
     */
    function _ensureUniqueRecordId(record, nowMs) {
        if (!record || typeof record !== 'object') return record;
        const hasId = record.id != null && String(record.id).trim() !== '';
        let id = hasId
            ? String(record.id)
            : ('rec-' + nowMs + '-' + Math.random().toString(36).slice(2, 6));
        if (_usedRecordIds.has(id)) {
            id = id + '-' + nowMs.toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        }
        _usedRecordIds.add(id);
        if (_usedRecordIds.size > 5000) _usedRecordIds.clear();
        record.id = id;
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
                const pid = localStorage.getItem('currentPatientId');
                if (!pid) {
                    console.error('[Manager] Khong co phien kham de luu ket qua Huấn luyen.');
                    return false;
                }
                const pName = localStorage.getItem('currentPatientName') || 'Bệnh nhân';
                const pYob = localStorage.getItem('currentPatientYob') || 'N/A';
                const pAge = pYob && pYob !== 'N/A' && !isNaN(parseInt(pYob))
                    ? (new Date().getFullYear() - parseInt(pYob))
                    : 'N/A';
                let prevResults = [];
                let prevTherapyRecords = [];
                try {
                    const prevSessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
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
                // Lấy toàn bộ Database hiện có
                let sessions = JSON.parse(localStorage.getItem('emr_patient_sessions')) || [];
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
                 // [B4] Mọi lệnh ghi Sessions đi qua IndexedDB Outbox: bền qua
                 // reboot, giữ đúng giờ đo (Timestamp.fromMillis), docId xác
                 // định chống trùng, chỉ xả sau khi Auth sẵn sàng.
                 const currentPatientId = localStorage.getItem("currentPatientId");
                 if (currentPatientId) {
                     try {
                         const queue = window.OfflineSyncQueue;
                         if (queue && typeof queue.enqueueSession === 'function') {
                             const enqueue = queue.enqueueSession(currentPatientId, safeRecord);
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
                                 gameName: safeRecord.gameName || "Unknown Module",
                                 test_id: safeRecord.test_id || null,
                                 durationSeconds: safeRecord.durationSeconds || 0,
                                 metrics: _sanitizeNumericMetrics(clinicalMetrics) || {},
                                 opticalSettings: safeRecord.opticalSettings || {},
                                 timestamp: firebase.firestore.FieldValue.serverTimestamp(),
                                 updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                                 device_userAgent: navigator.userAgent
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
                if (e.key === 'emr_patient_sessions') {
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
                } else if (e.key && /^vision-therapy-.*-max-level$/.test(e.key)) {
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
