/**
 * EMR Record Builder — builder bản ghi EMR + B7 capture/sync + nén history
 * (B8 P9, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — phải nạp TRƯỚC
 * exam_session_manager.js (index.html) để `window.__b7SyncRegistry` có mặt
 * ngay khi script chủ chạy, đúng thứ tự như bản gốc.
 *
 * Nội dung: map test_type → test_id, _extractODOS, builder therapy-record
 * thị lực + sắc giác D-15, toàn bộ bảng B7 + _b7SyncDiagnosticResult (đẩy qua
 * Outbox B4), _sanitizeNumericMetrics + _ensureUniqueRecordId, saveToHistory,
 * _compactEmrHistory, _vacuumEmrSessions.
 *
 * Bất biến giữ y bản gốc: payload EMR từng trường (schema, docId
 * diag-<testId>-<clientTs>, timestamp = thời điểm đo, chống trùng WeakSet,
 * thứ tự patient trước session, FIFO Outbox), hành vi nén/vacuum + quota,
 * khóa localStorage. Helper của module chủ (persistEmrPayload, isWanOnline,
 * _tsMs, khóa lịch sử, tên Combo) được truyền vào qua create(); giá trị dự
 * phòng bên dưới trùng khớp bản gốc để module vẫn an toàn khi chưa create().
 *
 * API nội bộ: window.EmrRecordBuilder (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // Khóa localStorage lịch sử EMR — create() ghi đè bằng hằng thật.
    let EMR_HISTORY_KEY = 'vision_emr_history_v1';

    // Tên Combo của module chủ (một nguồn sự thật) — vacuum dùng để giữ baseline.
    let COMBO_GAME_NAME = 'Combo Đánh Giá Nhược Thị';

    // ================================================================
    //  Multi-Tenant (Đợt 2): đọc/ghi EMR theo namespace clinicId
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

    function setGuestTrialRaw(key, value) {
        const ts = window.TenantStorage;
        if (ts && typeof ts.setGuestTrial === 'function') {
            try { return ts.setGuestTrial(key, value); } catch (e) { /* fallback */ }
        }
        try {
            const ss = (typeof sessionStorage !== 'undefined') ? sessionStorage : window.sessionStorage;
            if (!ss) return false;
            ss.setItem(GUEST_TRIAL_PREFIX + key, String(value));
            return true;
        } catch (e) { return false; }
    }

    function readEmrKey(key) {
        if (isGuestMode()) return getGuestTrialRaw(key);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.getItem === 'function') {
            return window.TenantStorage.getItem(key);
        }
        try {
            if (typeof window.SettingsStore !== 'undefined') return window.SettingsStore.get(key);
            return localStorage.getItem(key);
        } catch (e) { return null; }
    }

    function writeEmrKey(key, payload) {
        if (isGuestMode()) return setGuestTrialRaw(key, payload);
        if (hasTenantLayer() && window.TenantStorage && typeof window.TenantStorage.setItem === 'function') {
            return window.TenantStorage.setItem(key, payload) === true;
        }
        try {
            if (typeof window.SettingsStore !== 'undefined') {
                return window.SettingsStore.set(key, payload) !== false;
            }
            localStorage.setItem(key, payload);
            return true;
        } catch (e) { return false; }
    }

    function resolveConsentsForSync() {
        const exam = window.__currentExam;
        if (exam && exam.consents && typeof exam.consents === 'object') return exam.consents;
        const cm = window.ConsentManager;
        if (isClinicModeNow() && cm && typeof cm.getClinicDefaults === 'function') {
            try { return cm.getClinicDefaults(getActiveClinicId()); } catch (e) { /* ignore */ }
        }
        return null;
    }

    /**
     * [CẢI THIỆN] Ép timestamp (ms number | chuỗi ISO) → epoch ms.
     * Trả NaN nếu không phân tích được (bản ghi hỏng).
     * (create() ghi đè bằng _tsMs của module chủ — cùng một nguồn sự thật.)
     */
    let _tsMs = function (ts) {
        if (ts == null || ts === '') return NaN;
        const n = (typeof ts === 'number') ? ts : new Date(ts).getTime();
        return isNaN(n) ? NaN : n;
    };

    /** NetworkMonitor là nguồn sự thật; fallback navigator.onLine (create() ghi đè). */
    let isWanOnline = function () {
        try {
            const nm = window.NetworkMonitor;
            if (nm && typeof nm.isOnline === 'function') return !!nm.isOnline();
        } catch (e) { /* ignore */ }
        return navigator.onLine !== false;
    };

    /**
     * Ghi EMR chống mất dữ liệu do module chủ cấp (xử lý quota + báo to).
     * Dự phòng trả false để saveToHistory KHÔNG xóa phiên khi chưa sẵn sàng.
     */
    let persistEmrPayload = function (key) {
        console.error('[EMRRecordBuilder] persistEmrPayload chưa được cấp (create()) — không ghi ' + key);
        return false;
    };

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
            metrics: { customData: { 'OD (Mắt phải)': od, 'OS (Mắt trái)': os } }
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
    // durationSeconds/metrics/timestamp/updatedAt).
    const B7_MENU_TEST_IDS = Object.freeze([
        'far-vision-etdrs',
        'far-vision-snellen',
        'far-vision-unified',
        'near-vision-logmar',
        'near-vision-npoint',
        'near-fcc-grid',
        'astigmatism',
        'binocular',
        'accommodation',
        'jcc-simulation',
        'binocular-balance',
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
        'binocular-auto-stereo-random-dot',
        'emr-refraction-summary',
        'binocular-near-assessment',
        'binocular-aniseikonia-cyclotorsion',
        'binocular-oculomotor-dem'
    ]);

    /** test_type của module → testId menu (16 bài chưa từng lên Firestore). */
    const B7_DIAGNOSTIC_TYPE_TARGETS = {
        'Ishihara Color Test': { test_id: 'retina-ishihara', label: 'Ishihara' },
        'HRR Color Vision (Screening)': { test_id: 'retina-hrr', label: 'HRR' },
        'Amsler Grid (Macular Mapping)': { test_id: 'retina-amsler', label: 'Amsler' },
        'Astigmatism Dial (Rule of 30)': { test_id: 'astigmatism', label: 'Trục loạn thị' },
        'JCC (Jackson Cross Cylinder)': { test_id: 'jcc-simulation', label: 'JCC' },
        'FCC Near Cross Cylinder (40cm)': { test_id: 'near-fcc-grid', label: 'FCC gần 40cm' },
        'Binocular Spherical Balance': { test_id: 'binocular-balance', label: 'Cân bằng cầu hai mắt' },
        'Worth 4 Dot': { test_id: 'binocular', label: 'Worth 4 Dot' },
        'Worth 4 Dot (Xa)': { test_id: 'binocular', label: 'Worth 4 Dot (Xa)' },
        'Worth 4 Dot (Gần)': { test_id: 'binocular', label: 'Worth 4 Dot (Gần)' },
        'Stereo Anaglyph': { test_id: 'binocular-stereo', label: 'Stereo Anaglyph' },
        'Accommodation & Flipper ±2.00D': { test_id: 'accommodation', label: 'Điều tiết' },
        'Dynamic_Fusional_Vergence': { test_id: 'dynamic-vergence', label: 'Biên độ hợp thị động' },
        'Dynamic Fusional Vergence': { test_id: 'dynamic-vergence', label: 'Biên độ hợp thị động' },
        'Retina Pelli-Robson': { test_id: 'retina-pelli-robson', label: 'Pelli-Robson' },
        'Red Desaturation (Bão hoà màu đỏ)': { test_id: 'neuro-red-desat', label: 'Bão hoà màu đỏ' },
        'Neuro OKN (Rung giật nhãn cầu quang động)': { test_id: 'neuro-okn', label: 'OKN' },
        'Duochrome (Red-Green)': { test_id: 'neuro-duochrome', label: 'Duochrome' },
        'Schober_Heterophoria': { test_id: 'schober-heterophoria', label: 'Schober' },
        'Preferential_Looking_Heidi': { test_id: 'hiding-heidi', label: 'Heidi' },
        'Tóm tắt Khúc xạ & Hai mắt': { test_id: 'emr-refraction-summary', label: 'Tóm tắt Khúc xạ & Hai mắt' },
        'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)': { test_id: 'binocular-near-assessment', label: 'CISS · NPC · NRA/PRA' },
        'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)': { test_id: 'binocular-aniseikonia-cyclotorsion', label: 'Aniseikonia · Xoay trục' },
        'Vận nhãn đọc số kiểu DEM (DEM-Style)': { test_id: 'binocular-oculomotor-dem', label: 'Vận nhãn đọc số (DEM)' }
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
        // A6: bảo toàn nguyên payload cấu trúc (schemaVersion 1) — không cho
        // _sanitizeNumericMetrics ép chuỗi số trong ghi chú/VA hay đổi enum.
        const rsumPayload = (r && r.refraction_summary_payload && typeof r.refraction_summary_payload === 'object')
            ? r.refraction_summary_payload
            : null;
        // A2: bảo toàn nguyên payload cấu trúc Khám Hai mắt & Điều tiết Gần
        // (CISS · NPC · NRA/PRA) — _sanitizeNumericMetrics không ép kiểu/đổi dấu.
        const bnearPayload = (r && r.binocular_near_payload && typeof r.binocular_near_payload === 'object')
            ? r.binocular_near_payload
            : null;
        // A4: bảo toàn nguyên payload cấu trúc Aniseikonia & Cyclotorsion (schemaVersion 1).
        const acPayload = (r && r.aniseikonia_cyclotorsion_payload && typeof r.aniseikonia_cyclotorsion_payload === 'object')
            ? r.aniseikonia_cyclotorsion_payload
            : null;
        // A5: bảo toàn nguyên payload cấu trúc Vận nhãn đọc số DEM (schemaVersion 1).
        const demPayload = (r && r.dem_oculomotor_payload && typeof r.dem_oculomotor_payload === 'object')
            ? r.dem_oculomotor_payload
            : null;
        const sanitized = _sanitizeNumericMetrics(out);
        if (rsumPayload) {
            try {
                sanitized.refraction_summary_payload = JSON.parse(JSON.stringify(rsumPayload));
            } catch (e) {
                sanitized.refraction_summary_payload = rsumPayload;
            }
        }
        if (bnearPayload) {
            try {
                sanitized.binocular_near_payload = JSON.parse(JSON.stringify(bnearPayload));
            } catch (e) {
                sanitized.binocular_near_payload = bnearPayload;
            }
        }
        if (acPayload) {
            try {
                sanitized.aniseikonia_cyclotorsion_payload = JSON.parse(JSON.stringify(acPayload));
            } catch (e) {
                sanitized.aniseikonia_cyclotorsion_payload = acPayload;
            }
        }
        if (demPayload) {
            try {
                sanitized.dem_oculomotor_payload = JSON.parse(JSON.stringify(demPayload));
            } catch (e) {
                sanitized.dem_oculomotor_payload = demPayload;
            }
        }
        return sanitized;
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
            metrics: { customData: _b7BuildMetrics(r) }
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
        if (isGuestMode()) return false;
        let clinicId = null;
        let consents = null;
        if (hasTenantLayer()) {
            if (!isClinicModeNow()) return false;
            clinicId = (exam && isValidClinicId(exam.clinicId)) ? exam.clinicId : getActiveClinicId();
            if (!isValidClinicId(clinicId)) return false;
            consents = resolveConsentsForSync();
            if (!consents || consents.cloudEmr !== true) return false;
        }
        const queue = window.OfflineSyncQueue;
        if (!queue || typeof queue.enqueueSession !== 'function') return false;
        _b7HandledDetails.add(r);
        const record = _b7CaptureDiagnosticRecord(r);
        if (!record) return false;
        _ensureUniqueRecordId(record, record.timestamp);
        try {
            const legacyConsents = hasTenantLayer() ? null : resolveConsentsForSync();
            const enqueue = hasTenantLayer()
                ? queue.enqueueSession(pid, record, { clinicId: clinicId, consents: consents })
                : (legacyConsents
                    ? queue.enqueueSession(pid, record, { consents: legacyConsents })
                    : queue.enqueueSession(pid, record));
            Promise.resolve(enqueue)
                .then(() => {
                    if (isWanOnline() && typeof queue.flush === 'function') queue.flush();
                })
                .catch(() => { /* Outbox tự retry, không chặn UI */ });
            return true;
        } catch (e) {
            return false;
        }
    }

    // Bảng phủ 27 testId menu — nguồn sự thật cho test B7 và chống rơi bài.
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
            let history = readEmrKey(EMR_HISTORY_KEY);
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
                    const stored = JSON.parse(readEmrKey('emr_patient_sessions') || '[]');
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
            const raw = readEmrKey(EMR_HISTORY_KEY);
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
                if (typeof persistEmrPayload === 'function' &&
                    persistEmrPayload(EMR_HISTORY_KEY, payload, false)) {
                    // đã ghi qua tenant-aware helper (quota-safe)
                } else if (!writeEmrKey(EMR_HISTORY_KEY, payload)) {
                    return;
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
        // Khách: không lưu EMR lâu dài → bỏ qua bảo trì.
        if (isGuestMode()) return 0;
        const vacuumKey = (hasTenantLayer() && isClinicModeNow())
            ? ('vt.emr.' + getActiveClinicId() + '.vacuum_last_run.v1')
            : 'vision_therapy_vacuum_last_run';
        try {
            // Chạy tối đa 1 lần / 24h
            const lastRun = parseInt(localStorage.getItem(vacuumKey) || '0', 10) || 0;
            if (Date.now() - lastRun < 24 * 3600 * 1000) return 0;

            const raw = readEmrKey('emr_patient_sessions');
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
                writeEmrKey('emr_patient_sessions', payload);
                localStorage.setItem(vacuumKey, String(now));
                console.info(`[ExamSessionManager] Vacuum hoàn tất: gộp ${totalCompacted} bản ghi cũ (>90 ngày) thành summary.`);
            } else {
                // Vẫn đánh dấu đã chạy để không thử lại liên tục
                localStorage.setItem(vacuumKey, String(now));
            }
            return totalCompacted;
        } catch (e) {
            console.warn('[ExamSessionManager] Vacuum EMR sessions lỗi (bỏ qua):', e);
            return 0;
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
    //  API nội bộ cho module chủ — tên nội bộ + chữ ký cũ giữ nguyên
    // ================================================================
    window.EmrRecordBuilder = {
        /**
         * Nhận hằng số + helper của module chủ (một nguồn sự thật duy nhất).
         * @param {{emrHistoryKey?: string, comboGameName?: string,
         *          tsMs?: Function, isWanOnline?: Function,
         *          persistEmrPayload?: Function}} [options]
         */
        create(options) {
            const opts = options || {};
            if (typeof opts.emrHistoryKey === 'string' && opts.emrHistoryKey) {
                EMR_HISTORY_KEY = opts.emrHistoryKey;
            }
            if (typeof opts.comboGameName === 'string' && opts.comboGameName) {
                COMBO_GAME_NAME = opts.comboGameName;
            }
            if (typeof opts.tsMs === 'function') _tsMs = opts.tsMs;
            if (typeof opts.isWanOnline === 'function') isWanOnline = opts.isWanOnline;
            if (typeof opts.persistEmrPayload === 'function') persistEmrPayload = opts.persistEmrPayload;
        },

        // Map dùng chung với module chủ (định tuyến Combo + banner).
        VISION_TYPE_TO_TEST_ID: VISION_TYPE_TO_TEST_ID,
        COLOR_VISION_TYPE_TO_TEST_ID: COLOR_VISION_TYPE_TO_TEST_ID,
        B7_GAME_PREFIX: B7_GAME_PREFIX,

        sanitizeNumericMetrics: _sanitizeNumericMetrics,
        ensureUniqueRecordId: _ensureUniqueRecordId,
        captureColorVisionRecord: _captureColorVisionRecord,
        captureSingleVisionRecord: _captureSingleVisionRecord,
        buildVisionTherapyRecords: _buildVisionTherapyRecords,
        syncDiagnosticResult: _b7SyncDiagnosticResult,
        saveToHistory: saveToHistory,
        compactHistory: _compactEmrHistory,
        vacuumSessions: _vacuumEmrSessions
    };
})();
