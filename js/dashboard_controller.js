let chartInstances = [];
let dayDetailChart = null;
let dynamicSeries = {};

/**
 * Đọc khóa EMR/Home cục bộ đúng phạm vi: phòng khám → namespace clinicId,
 * khách → phiên thử tạm (sessionStorage), không TenantAuth → legacy standalone.
 */
function _readScopedEmrItem(key) {
    try {
        const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
        const hasTenant = !!(ta && (
            typeof ta.getActiveClinicId === 'function' ||
            typeof ta.isClinicMode === 'function'
        ));
        if (hasTenant) {
            const ts = window.TenantStorage;
            const isClinic = (typeof ta.isClinicMode === 'function')
                ? !!ta.isClinicMode()
                : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
            if (isClinic) {
                if (ts && typeof ts.getItem === 'function') {
                    const v = ts.getItem(key);
                    return v == null ? null : v;
                }
                return null;
            }
            if (ts && typeof ts.getGuestTrial === 'function') {
                const v = ts.getGuestTrial(key);
                return v == null ? null : v;
            }
            return null;
        }
        if (typeof window !== 'undefined' && window.SettingsStore &&
            typeof window.SettingsStore.get === 'function') {
            return window.SettingsStore.get(key);
        }
        return localStorage.getItem(key);
    } catch (e) { return null; }
}

/**
 * [MULTI-TENANT Đợt 3] Chỉ cho phép đọc Firestore EMR khi đã đăng nhập phòng
 * khám hợp lệ (claim clinicId) VÀ hồ sơ/phiên có đồng ý cloudEmr === true.
 * Khách / tài khoản chưa cấp claim / tắt cloudEmr → 0 truy vấn Firestore.
 * Legacy standalone (không có TenantAuth) giữ hành vi cũ cho unit test.
 */
function _getTenantCloudEmrGate() {
    try {
        const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
        const hasTenant = !!(ta && (
            typeof ta.getActiveClinicId === 'function' ||
            typeof ta.isClinicMode === 'function'
        ));
        if (!hasTenant) return { hasTenant: false, allowed: true, clinicId: null };
        const isClinic = (typeof ta.isClinicMode === 'function')
            ? !!ta.isClinicMode()
            : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
        if (!isClinic) return { hasTenant: true, allowed: false, clinicId: null };
        const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
        if (typeof cid !== 'string' || !/^[a-z0-9][a-z0-9_-]{3,31}$/.test(cid)) {
            return { hasTenant: true, allowed: false, clinicId: null };
        }
        let cloudEmr = false;
        const exam = (typeof window !== 'undefined') ? window.__currentExam : null;
        if (exam && exam.consents && typeof exam.consents === 'object' &&
            (!exam.clinicId || exam.clinicId === cid)) {
            cloudEmr = exam.consents.cloudEmr === true;
        } else {
            const cm = (typeof window !== 'undefined') ? window.ConsentManager : null;
            if (cm && typeof cm.getClinicDefaults === 'function') {
                const d = cm.getClinicDefaults(cid);
                cloudEmr = !!(d && d.cloudEmr === true);
            }
        }
        return { hasTenant: true, allowed: cloudEmr, clinicId: cid };
    } catch (e) {
        return { hasTenant: true, allowed: false, clinicId: null };
    }
}

// Nhãn hiển thị thân thiện cho các chỉ số lâm sàng (Metric Key -> Tiếng Việt)
const METRIC_LABELS = {
    finalDivergenceDiopter: 'Dự trữ Hợp thị Phân kỳ NFV (Δ)',
    finalConvergenceDiopter: 'Dự trữ Hợp thị Hội tụ PFV (Δ)',
    maxDiopter: 'Mức Diop tối đa (Δ)',
    targetDiopter: 'Mục tiêu Diop (Δ)',
    totalStrikes: 'Số lần vỡ hình',
    finalAlpha: 'Ngưỡng tương phản (C-Ratio)',
    visualAngleDeg: 'Góc thị giác (độ)',
    avgBaseOut: 'Hội tụ BO (Δ)',
    avgBaseIn: 'Phân kỳ BI (Δ)',
    avgLatencyMs: 'Phản xạ (ms)',
    finalArcsec: 'Stereoacuity (Arcsec)',
    accuracyRate: 'Tỷ lệ chính xác (%)',
    avgReactionTimeMs: 'Phản xạ trung bình (ms)',
    accuracy: 'Chính xác (%)',
    trackingAccuracy: 'Chính xác bám đuôi (%)',
    finalLogCS: 'LogCS',
    level: 'Level đạt được',
    completionRate: 'Tỷ lệ hoàn thành (%)',
    'C-index': 'C-index D-15',
    'S-index': 'S-index D-15',
    'Đường cắt lớn': 'Major crossings D-15'
};

// Tên hiển thị cho từng Module
const MODULE_LABELS = {
    1: 'M1 - Hứng hạt (Anti-suppression)',
    2: 'M2 - Khớp khung (Flat Fusion)',
    3: 'M3 - Vận nhãn (Vergence Tracker)',
    4: 'M4 - Vận nhãn nhanh (Saccadic)',
    5: 'M5 - Thị giác nổi (RDS)',
    6: 'M6 - Tập Phân Kỳ (Divergence)',
    7: 'M7 - Kích thích CAM (Monocular)',
    8: 'M8 - Khử chen chúc (Anti-Crowding)',
    9: 'M9 - Kích thích nón hoàng điểm (RED-Cone)',
    10: 'M10 - Kích thích phản xạ OKN',
    11: 'M11 - Học tri giác Gabor',
    12: 'M12 - Bám đuôi phân thị (Smooth Pursuit)',
    13: 'M13 - Tập Hội Tụ (Convergence)'
};

// Cấu hình layout biểu đồ theo từng Module
// - 'prism': Biểu đồ đường đa mảng — PFV (Base-Out) & NFV (Base-In) cùng trục Diopter
// - 'level': Biểu đồ kết hợp — Cột Level (trục 1) + Đường Tỷ lệ hoàn thành % (trục 2)
// - 'score': Biểu đồ Điểm số kèm Tooltip chi tiết (Thời lượng, Số lần vỡ hình...)
const MODULE_GROUPS = {
    3: { type: 'prism', series: [
        { key: 'avgBaseOut', label: 'PFV - Hội tụ (Base-Out)' },
        { key: 'avgBaseIn', label: 'NFV - Phân kỳ (Base-In)' }
    ]},
    6: { type: 'prism', series: [
        { key: 'finalDivergenceDiopter', label: 'NFV - Phân kỳ (Base-In)' },
        { key: 'maxDiopter', label: 'Mức Diop tối đa' }
    ]},
    13: { type: 'prism', series: [
        { key: 'finalConvergenceDiopter', label: 'PFV - Hội tụ (Base-Out)' },
        { key: 'maxDiopter', label: 'Mức Diop tối đa' }
    ]},
    12: {
        type: 'level',
        bar: { key: 'level', label: 'Level đạt được' },
        line: { key: 'completionRate', label: 'Tỷ lệ hoàn thành (%)' }
    },
    1: { type: 'score', primary: 'finalAlpha', label: 'Ngưỡng tương phản dung hợp (C-Ratio)' },
    2: { type: 'score', primary: 'visualAngleDeg', label: 'Góc thị giác (độ)' },
    4: { type: 'score', primary: 'avgLatencyMs', label: 'Thời gian phản xạ (ms)' },
    5: { type: 'score', primary: 'finalArcsec', label: 'Stereoacuity (Arcsec)' },
    7: { type: 'score', primary: 'accuracyRate', label: 'Tỷ lệ chính xác (%)' },
    8: { type: 'score', primary: 'accuracy', label: 'Chính xác (%)' },
    9: { type: 'score', primary: 'accuracy', label: 'Chính xác (%)' },
    10: { type: 'score', primary: 'avgReactionTimeMs', label: 'Phản xạ trung bình (ms)' },
    11: { type: 'score', primary: 'finalLogCS', label: 'LogCS' },
    // Combo Đánh Giá Nhược Thị — biểu đồ đa trục 3 Y (Thị lực / Tương phản / Hình nổi)
    'Combo Đánh Giá Nhược Thị': { type: 'combo' },
    // Khám sắc giác D-15 — nhóm riêng, vẽ C-index theo thời gian.
    // Không rơi vào nhánh generic (viewport/px_per_mm...).
    'Khám sắc giác D-15': { type: 'score', primary: 'C-index', label: 'C-index (D-15)' }
};

const CHART_COLORS = ['#00e676', '#ff7043', '#4da6ff', '#fbbf24', '#c084fc', '#22d3ee'];

// G3 Đợt 3: bộ lọc nguồn dữ liệu (Tất cả / Phòng khám / Tại nhà)
let dashboardSourceFilter = 'all';

function _isHomeRecord(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.source === 'home') return true;
    const cd = rec.metrics && rec.metrics.customData;
    return !!(cd && cd.source === 'home');
}

function _getSourceFilter() {
    const sel = document.getElementById('dashboard-source-filter');
    const v = sel ? sel.value : dashboardSourceFilter;
    return (v === 'clinic' || v === 'home') ? v : 'all';
}

function _ensureDashboardControls() {
    if (typeof document === 'undefined') return;
    const moduleSelect = document.getElementById('dashboard-module-select');
    if (moduleSelect && !document.getElementById('dashboard-source-filter')) {
        const label = document.createElement('label');
        label.textContent = 'Nguồn: ';
        const sel = document.createElement('select');
        sel.id = 'dashboard-source-filter';
        sel.dataset.test = 'dashboard-source-filter';
        sel.style.cssText = 'padding:5px;border-radius:4px;';
        sel.innerHTML = '<option value="all">Tất cả</option>'
            + '<option value="clinic">Phòng khám</option>'
            + '<option value="home">Tại nhà</option>';
        sel.value = dashboardSourceFilter;
        sel.onchange = () => {
            dashboardSourceFilter = sel.value || 'all';
            buildModuleDropdown();
            window.renderDashboard();
        };
        label.appendChild(sel);
        const wrap = moduleSelect.closest('label') || moduleSelect;
        if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(label, wrap.nextSibling);
    }
    const charts = document.getElementById('dashboard-charts');
    if (charts && !document.getElementById('dashboard-kpi-strip')) {
        const strip = document.createElement('div');
        strip.id = 'dashboard-kpi-strip';
        strip.dataset.test = 'dashboard-kpi-strip';
        strip.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:0 0 16px;';
        charts.parentNode.insertBefore(strip, charts);
    }
}

function _fmtSymptomLevel(level) {
    if (level === 'stop') return '⚠️ Cần dừng (nhìn đôi/đau đầu/chóng mặt)';
    if (level === 'mild') return '😐 Hơi mỏi mắt';
    if (level === 'none') return '😊 Thoải mái';
    return '';
}

function _sourceLabel(source) {
    return source === 'home' ? '🏠 Tại nhà' : '🏥 Phòng khám';
}

function _collectLocalHomeRecords(patientId) {
    const out = [];
    const seen = new Set();
    const collectFrom = (arr) => {
        if (!Array.isArray(arr)) return;
        arr.forEach((rec) => {
            if (!_isHomeRecord(rec)) return;
            const key = rec.id || ((rec.gameName || '') + '|' + rec.timestamp);
            if (seen.has(key)) return;
            seen.add(key);
            out.push(rec);
        });
    };
    try {
        const sessions = JSON.parse(_readScopedEmrItem('emr_patient_sessions') || '[]');
        if (Array.isArray(sessions)) {
            sessions.forEach((entry) => {
                if (entry && entry.patientId === patientId) collectFrom(entry.therapy_records);
            });
        }
    } catch (e) { /* ignore */ }
    try {
        const history = JSON.parse(_readScopedEmrItem('vision_emr_history_v1') || '[]');
        if (Array.isArray(history)) {
            history.forEach((entry) => {
                if (entry && entry.patientId === patientId) collectFrom(entry.therapy_records);
            });
        }
    } catch (e) { /* ignore */ }
    return out;
}

function _computeTrainingStreak(activeDayKeys, now) {
    const set = new Set(Array.isArray(activeDayKeys) ? activeDayKeys : []);
    const pad2 = (n) => String(n).padStart(2, '0');
    const keyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const cursor = new Date(now);
    cursor.setHours(12, 0, 0, 0);
    if (!set.has(keyOf(cursor))) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (set.has(keyOf(cursor))) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
}

let _kpiRenderSeq = 0;
async function _renderAdherenceKpi() {
    const strip = document.getElementById('dashboard-kpi-strip');
    if (!strip) return;
    const patientId = _readScopedEmrItem('currentPatientId');
    if (!patientId) { strip.innerHTML = ''; return; }
    const seq = ++_kpiRenderSeq;
    let mod = null;
    try {
        const url = new URL('js/home_adherence.js', document.baseURI).href;
        mod = await import(url);
    } catch (e) { mod = null; }
    if (seq !== _kpiRenderSeq) return;
    if (!mod) { strip.innerHTML = ''; return; }

    const records = _collectLocalHomeRecords(patientId);
    let plan = null;
    try {
        const plans = JSON.parse(_readScopedEmrItem('vt.home.clinic.plans.v1') || '[]');
        if (Array.isArray(plans)) plan = plans.find((p) => p && p.patientId === patientId) || null;
    } catch (e) { /* ignore */ }
    if (!plan && !records.length) {
        strip.innerHTML = `<div style="grid-column:1/-1;padding:10px 12px;border-radius:8px;background:rgba(148,163,184,0.12);border:1px solid #334155;color:#cbd5e1;font-size:0.9em;">🏠 Chưa có dữ liệu tập tại nhà cho bệnh nhân này.</div>`;
        return;
    }
    const accessDoc = (plan && plan.accessDoc) || {};
    const firstTs = records.reduce((min, r) => {
        const ms = (typeof r.timestamp === 'number') ? r.timestamp : new Date(r.timestamp).getTime();
        return Number.isFinite(ms) && ms > 0 && (min === 0 || ms < min) ? ms : min;
    }, 0);
    const doc = {
        schedule: accessDoc.schedule || { ...mod.DEFAULT_SCHEDULE },
        createdAt: accessDoc.createdAt || firstTs || Date.now(),
        reviewDate: accessDoc.reviewDate || ''
    };
    const logs = records.map((r) => {
        const cd = (r.metrics && r.metrics.customData) || {};
        const ts = (typeof r.timestamp === 'number') ? r.timestamp : new Date(r.timestamp).getTime();
        return {
            logId: r.id || '',
            clientTimestampMs: Number.isFinite(ts) ? ts : 0,
            durationSeconds: Number(r.durationSeconds) || 0,
            interrupted: r.interrupted === true || cd.interrupted === true,
            symptom: { level: cd.symptomLevel || 'none' }
        };
    });
    const now = Date.now();
    const stats = mod.computeAdherenceStats(doc, logs, now);
    const alert = mod.classifyAlert(stats, doc, now);
    const streak = _computeTrainingStreak(stats.activeDayKeys, now);
    const symText = stats.hasRecentStop ? 'Cần dừng tập'
        : (stats.consecutiveMild >= 2 ? 'Mỏi mắt liên tiếp' : 'Không có');
    const alertTone = stats.hasRecentStop ? '#f87171'
        : (alert.level === 'ON_TRACK' ? '#34d399'
        : (alert.level === 'CRITICAL_SAFETY' || alert.level === 'DROPOUT_ALERT') ? '#f87171'
        : (alert.level === 'MISSED_WARN' ? '#fbbf24' : '#60a5fa'));
    const card = (label, value, sub, tone) => `<div style="padding:10px 12px;border-radius:8px;background:#111827;border:1px solid #334155;">
        <div style="font-size:0.75em;color:#94a3b8;text-transform:uppercase;letter-spacing:0.02em;">${label}</div>
        <div style="font-size:1.15em;font-weight:700;color:${tone || '#f1f5f9'};margin-top:2px;">${value}</div>
        ${sub ? `<div style="font-size:0.78em;color:#94a3b8;margin-top:2px;">${sub}</div>` : ''}
    </div>`;
    strip.innerHTML = [
        card('Buổi/tuần (7 ngày)', `${stats.activeDays7}/${stats.schedule.sessionsPerWeek}`, `${records.length} phiên tại nhà`),
        card('Đạt mục tiêu tuân thủ', `${stats.adherence7dPct}%`, stats.gapDays ? `Cách ${stats.gapDays} ngày` : 'Có tập hôm nay'),
        card('Chuỗi ngày tập', `${streak} ngày`, `Mục tiêu ${stats.schedule.targetSessionMinutes} phút/buổi`),
        card('Cảnh báo triệu chứng', symText, (mod.ALERT_LABELS && mod.ALERT_LABELS[alert.level]) || alert.level, alertTone)
    ].join('');
}

window.addEventListener('DOMContentLoaded', () => {
    _ensureDashboardControls();
    // 1. Định vị các nút chuẩn sẵn có trên giao diện
    const ccBtn = document.getElementById('cc-calib-btn');
    const fullscreenBtn = document.getElementById('fullscreen-btn');

    // 2. Tạo nút Biểu đồ (Top Menu Icon) nếu chưa có
    let topBtn = document.getElementById('top-dashboard-btn');
    if (!topBtn) {
        topBtn = document.createElement('button');
        topBtn.id = 'top-dashboard-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js
        // (getMenuItems lọc .menu-item, .nav-btn) — nếu thiếu, icon này không
        // thể chọn được bằng 4 phím mũi tên trên topmenu.
        topBtn.className = 'header-tool-btn nav-btn vt-btn';
        topBtn.title = 'Biểu đồ Tiến triển';
        topBtn.setAttribute('aria-label', 'Biểu đồ tiến triển');
        topBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>';

        topBtn.onclick = () => {
            if (!_readScopedEmrItem("currentPatientId")) {
                if (typeof window.showGlobalDialog === 'function') {
                    window.showGlobalDialog("Vui lòng 'Bắt đầu khám' (Đăng nhập) để có thể tải dữ liệu biểu đồ.", { title: 'Chưa đăng nhập', type: 'warning' });
                } else {
                    alert("Vui lòng 'Bắt đầu khám' (Đăng nhập) để có thể tải dữ liệu biểu đồ.");
                }
                return;
            }
            window.openDashboard();
        };
    }

    // 3. Sắp xếp đúng trật tự: Hiệu chuẩn thẻ tín dụng -> Toàn màn hình -> Cụm phòng khám & Biểu đồ.
    //    Nút Biểu đồ nằm CUỐI cụm chức năng phòng khám (sau khám/cài đặt/lịch sử),
    //    neo vào #sidebar-title để không nhảy lên trước cụm.
    const navbarHeader = document.getElementById('sidebar-header');
    if (navbarHeader) {
        navbarHeader.insertBefore(topBtn, navbarHeader.querySelector('#sidebar-title'));
    }

    // 3b. Nút Documents — mở trang chính của Docs, đặt NGAY SAU nút Biểu đồ.
    //     Mang class .nav-btn để tham gia điều hướng bàn phím 2D như các icon khác.
    let docsBtn = document.getElementById('docs-btn');
    if (!docsBtn) {
        docsBtn = document.createElement('button');
        docsBtn.id = 'docs-btn';
        docsBtn.className = 'header-tool-btn nav-btn vt-btn';
        docsBtn.title = 'Tài liệu hướng dẫn (Docs)';
        docsBtn.setAttribute('aria-label', 'Tài liệu hướng dẫn (Docs)');
        docsBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="14" y2="17"></line></svg>';
        docsBtn.onclick = () => {
            window.open('/docs/index.html', '_blank', 'noopener');
        };
    }
    if (navbarHeader) {
        navbarHeader.insertBefore(docsBtn, navbarHeader.querySelector('#sidebar-title'));
    }

    // Modal chi tiết phiên trong ngày: nút Đóng + click ra ngoài nền
    const ddClose = document.getElementById('day-detail-close');
    if (ddClose) ddClose.onclick = _closeDayDetailModal;
    const ddModal = document.getElementById('day-detail-modal');
    if (ddModal) {
        ddModal.addEventListener('click', (e) => {
            if (e.target === ddModal) _closeDayDetailModal();
        });
    }
});

window.openDashboard = async function() {
    document.getElementById('progress-dashboard-modal').style.display = 'block';
    _ensureDashboardControls();
    await fetchFirebaseData();
    buildModuleDropdown();
    window.renderDashboard();
    _renderAdherenceKpi();
};

window.closeDashboard = function() {
    document.getElementById('progress-dashboard-modal').style.display = 'none';
    _closeDayDetailModal();
};

// Tương thích ngược với các lời gọi renderChart() cũ
window.renderChart = function() {
    window.renderDashboard();
};

/**
 * Giá trị Decimal tối thiểu dùng cho các kết quả thị lực cực thấp định tính
 * (Bóng bàn tay / Đếm ngón tay / dưới ngưỡng đo) — đủ nhỏ để vẽ sát đáy trục
 * Thị lực Decimal nhưng KHÔNG phải 0 (tránh hiểu lầm là mù tuyệt đối) và không
 * bao giờ là NaN (tránh crash biểu đồ).
 */
const LOW_VA_DECIMAL = 0.05;

/**
 * Ép kiểu giá trị EMR sang số thập phân (type casting) trước khi đẩy vào Chart.js.
 * Xử lý đặc thù chuỗi lâm sàng Việt Nam để biểu đồ KHÔNG bao giờ văng lỗi NaN:
 * - number        → giữ nguyên (nếu hữu hạn)
 * - '1.0 (10/10)' → 1.0  (lấy số đầu tiên)
 * - '< 1/10' / '< 0.1' → 0.05 (dưới ngưỡng đo lường, giữ điểm hiển thị cực thấp)
 * - 'Bóng bàn tay' / 'Đếm ngón tay' (CF/HM) → 0.05 (Decimal an toàn)
 * - 'Có (100 giây cung)' → 100 ; 'Không đạt (Trượt 800 arcsec)' → 800
 * - '> 1.0' → 1.0 (trần Thị lực Decimal, thị lực tốt nhất)
 * - 'N/A' / rỗng / không thể parse → null (bỏ điểm, Chart.js tạo gap)
 */
function _coerceNumeric(val) {
    if (typeof val === 'number') return isFinite(val) ? val : null;
    if (typeof val !== 'string') return null;
    const s = String(val).trim();
    if (!s) return null;
    const upper = s.toUpperCase();

    // Không có giá trị → bỏ qua điểm
    if (upper === 'N/A' || upper === 'NA') return null;

    // Chuỗi lâm sàng định tính Việt Nam (thị lực cực thấp) → Decimal an toàn
    if (/BÓNG BÀN TAY|ĐẾM NGÓN TAY|COUNTING FINGERS|HAND MOVEMENT|\bCF\b|\bHM\b/.test(upper)) {
        return LOW_VA_DECIMAL;
    }

    // Trượt/Thất bại thang đo (thị lực/stereo) → 800 (ngưỡng tệ nhất của arcsec)
    if (upper.includes('TRƯỢT')) return 800;

    // Stereopsis (giây cung)
    if (s.includes('giây cung')) {
        const m = s.match(/(\d+)\s*giây cung/);
        return m ? parseInt(m[1], 10) : 800;
    }

    // Dưới ngưỡng đo lường ('< 1/10', '< 0.1') → Decimal cực thấp an toàn
    if (s.startsWith('<')) return LOW_VA_DECIMAL;
    // Trên ngưỡng đo lường ('> 1.0') → trần Decimal (thị lực tốt nhất)
    if (s.startsWith('>')) {
        const m = s.match(/-?\d+(\.\d+)?/);
        return m ? Math.min(1.0, parseFloat(m[0])) : 1.0;
    }

    const m = s.match(/-?\d+(\.\d+)?/);
    if (!m) return null;
    const n = parseFloat(m[0]);
    return isFinite(n) ? n : null;
}


/**
 * Thêm 1 điểm dữ liệu vào dynamicSeries.
 * @param {string} gName - tên game/module
 * @param {string} metricKey - khóa chỉ số lâm sàng
 * @param {number} num - giá trị đã ép kiểu số
 * @param {number} dateMs - timestamp (ms)
 * @param {number} durationSec - thời lượng phiên (giây)
 * @param {Object} fullSessionMetrics - toàn bộ chỉ số của phiên (cho tooltip)
 */
function _appendPoint(gName, metricKey, num, dateMs, durationSec, fullSessionMetrics, meta) {
    const seriesKey = `${gName}_${metricKey}`;
    if (!dynamicSeries[seriesKey]) {
        const mNo = _moduleNumberFromGameName(gName);
        dynamicSeries[seriesKey] = {
            gameName: gName,
            metricKey: metricKey,
            groupKey: mNo !== null ? String(mNo) : gName,
            groupLabel: mNo !== null ? (MODULE_LABELS[mNo] || `Module ${mNo}`) : gName,
            labels: [],
            dataPoints: [],
            timestamps: [],
            durations: [],
            sessionMetrics: [],
            sources: [],
            symptomLevels: [],
            rawSessions: []
        };
    }
    const s = dynamicSeries[seriesKey];
    if (!Array.isArray(s.sources)) s.sources = [];
    if (!Array.isArray(s.symptomLevels)) s.symptomLevels = [];
    s.labels.push(new Date(dateMs).toLocaleDateString('vi-VN'));
    s.dataPoints.push(num);
    s.timestamps.push(dateMs);
    s.durations.push(durationSec);
    s.sessionMetrics.push({ ...fullSessionMetrics });
    s.sources.push(meta && meta.source === 'home' ? 'home' : 'clinic');
    s.symptomLevels.push(meta && meta.symptomLevel ? meta.symptomLevel : '');
}

/**
 * [P#1] Giữ lại các series có ≥ 1 phiên.
 * Trước đây hàm này xóa mọi series < 2 phiên → bệnh nhân hoàn thành Combo LẦN ĐẦU
 * (1 phiên) không thấy điểm nào trên biểu đồ (sai DoD "thấy điểm theo phiên vừa lưu").
 * Giờ chỉ xóa series RỖNG (0 điểm). Với 1 điểm, Chart.js vẫn vẽ được điểm nút
 * (marker) dù chưa tạo được đường nối.
 */
function _pruneShortSeries() {
    for (const key in dynamicSeries) {
        if (dynamicSeries[key].dataPoints.length < 1) {
            delete dynamicSeries[key];
        }
    }
}

/**
 * [TỰ ĐỘNG GỘP THEO NGÀY] Với mỗi chuỗi (series), gộp mọi điểm rơi vào CÙNG
 * MỘT ngày lịch (theo múi giờ local) thành ĐÚNG 1 điểm = trung bình cộng của
 * các lần đo trong ngày đó. Áp dụng CHO TẤT CẢ biểu đồ (Combo / Score / Prism /
 * Level...), không phân biệt nguồn local hay Firebase.
 * - Giữ timestamp đại diện = thời điểm đo đầu tiên trong ngày (để định vị trục X).
 * - Giữ NGUYÊN các phiên gốc trong ngày (rawSessions) — mỗi phần tử chứa
 *   { ts, value, duration, metrics } của TỪNG phiên — để tooltip liệt kê từng
 *   phiên và modal chi tiết vẽ biểu đồ theo phiên khi click vào điểm.
 * - Đếm số lần đo để có thể mở rộng tooltip ("trung bình của N lần").
 */
function _dayKeyOf(dateMs) {
    const d = new Date(dateMs);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function _aggregateByDay() {
    if (!dynamicSeries) return;
    for (const key in dynamicSeries) {
        const s = dynamicSeries[key];
        if (!s || !Array.isArray(s.dataPoints) || s.dataPoints.length === 0) continue;

        const buckets = new Map(); // dayKey -> { sum, count, ts, sm, durSum, raw: [] }
        const pointSources = Array.isArray(s.sources) ? s.sources.slice() : [];
        const pointSymptoms = Array.isArray(s.symptomLevels) ? s.symptomLevels.slice() : [];
        for (let i = 0; i < s.dataPoints.length; i++) {
            const dk = _dayKeyOf(s.timestamps[i]);
            if (!buckets.has(dk)) {
                buckets.set(dk, {
                    sum: 0, count: 0,
                    ts: s.timestamps[i],
                    sm: s.sessionMetrics[i],
                    // durSum khởi tạo = 0 (nếu gán = durations[i] thì phiên đầu
                    // bị cộng ĐÔI ở dòng b.durSum += bên dưới — sai thời lượng TB)
                    durSum: 0,
                    raw: []
                });
            }
            const b = buckets.get(dk);
            b.sum += s.dataPoints[i];
            b.count += 1;
            b.durSum += (s.durations[i] || 0);
            b.raw.push({
                ts: s.timestamps[i],
                value: s.dataPoints[i],
                duration: s.durations[i] || 0,
                metrics: s.sessionMetrics[i] || {},
                source: pointSources[i] === 'home' ? 'home' : 'clinic',
                symptomLevel: pointSymptoms[i] || ''
            });
        }

        const ordered = Array.from(buckets.values())
            .sort((a, b) => a.ts - b.ts);

        const labels = [], dataPoints = [], timestamps = [], durations = [], sessionMetrics = [], rawSessions = [];
        for (const b of ordered) {
            const avg = b.count > 0 ? b.sum / b.count : b.sum;
            labels.push(new Date(b.ts).toLocaleDateString('vi-VN'));
            dataPoints.push(avg);
            timestamps.push(b.ts);
            durations.push(b.count > 0 ? b.durSum / b.count : 0);
            sessionMetrics.push(b.sm);
            // Phiên trong ngày sắp theo thời gian thực tế (sớm → muộn)
            rawSessions.push(b.raw.slice().sort((x, y) => x.ts - y.ts));
        }

        s.labels = labels;
        s.dataPoints = dataPoints;
        s.timestamps = timestamps;
        s.durations = durations;
        s.sessionMetrics = sessionMetrics;
        s.rawSessions = rawSessions;
        delete s.sources;
        delete s.symptomLevels;
    }
}

/** Lọc series theo nguồn (Tất cả / Phòng khám / Tại nhà) từ rawSessions. */
function _filterSeriesBySource(series, sourceFilter) {
    if (!sourceFilter || sourceFilter === 'all') return series;
    if (!series || !Array.isArray(series.rawSessions)) return series;
    const out = {
        gameName: series.gameName,
        metricKey: series.metricKey,
        groupKey: series.groupKey,
        groupLabel: series.groupLabel,
        labels: [],
        dataPoints: [],
        timestamps: [],
        durations: [],
        sessionMetrics: [],
        rawSessions: []
    };
    for (let i = 0; i < series.rawSessions.length; i++) {
        const dayRaw = series.rawSessions[i] || [];
        const kept = dayRaw.filter((r) => (r.source || 'clinic') === sourceFilter);
        if (!kept.length) continue;
        const avg = kept.reduce((acc, r) => acc + r.value, 0) / kept.length;
        const durSum = kept.reduce((acc, r) => acc + (r.duration || 0), 0);
        out.labels.push(series.labels[i]);
        out.dataPoints.push(avg);
        out.timestamps.push(series.timestamps[i]);
        out.durations.push(durSum / kept.length);
        out.sessionMetrics.push(series.sessionMetrics[i] || {});
        out.rawSessions.push(kept.slice().sort((x, y) => x.ts - y.ts));
    }
    return out;
}

/**
 * Ánh xạ test_id của 2 bài test thị lực (Nhìn Xa / Nhìn Gần) sang key chuỗi
 * trên trục Y Thị lực Decimal (y-va) của biểu đồ Combo.
 * - Xa  → distance_OD / distance_OS
 * - Gần → near_OD   / near_OS
 */
const VISION_TEST_ID_TO_METRIC = {
    'far-vision-tumbling-e':       { od: 'distance_OD',  os: 'distance_OS' },
    'far-vision-auto-distance-va': { od: 'distance_OD',  os: 'distance_OS' },
    // ETDRS lưu LogMAR trong key OD/OS; trục y-va dùng Decimal → đổi khi vẽ.
    'far-vision-etdrs':            { od: 'distance_OD',  os: 'distance_OS', logmar: true },
    'near-vision-logmar':          { od: 'near_OD',      os: 'near_OS' },
    'near-vision-auto-near-va':    { od: 'near_OD',      os: 'near_OS' }
};

/**
 * Trích xuất chỉ số thị lực (Decimal) từ 1 bản ghi có test_id thuộc nhóm thị lực
 * Xa/Gần, sau đó đẩy vào đúng Data Set của Chart.js (trục Y trái - Thị lực Decimal).
 * Gộp chung vào nhóm "Combo Đánh Giá Nhược Thị" để khớp với _renderComboChart.
 * @param {Object} rec - bản ghi (therapy_record / Firebase Session)
 * @param {number} dateMs
 * @param {number} durationSec
 * @param {Object} sessionMetrics - chỉ số đã ép kiểu của phiên (cho tooltip)
 */
function _captureVisionMetricsByTestId(rec, dateMs, durationSec, sessionMetrics, meta) {
    if (!rec) return;
    const tid = rec.test_id;
    const map = tid && VISION_TEST_GROUPS_VISION(tid);
    if (!map) return; // Không phải bài test thị lực Xa/Gần → bỏ qua

    const cm = rec.clinical_metrics
        || (rec.metrics && rec.metrics.customData)
        || rec.metrics
        || {};
    let od = _coerceNumeric(
        cm['OD (Mắt phải)'] ?? cm['OD (Thị lực nhìn gần mắt phải)'] ?? cm.OD
    );
    let os = _coerceNumeric(
        cm['OS (Mắt trái)'] ?? cm['OS (Thị lực nhìn gần mắt trái)'] ?? cm.OS
    );
    // ETDRS: bản ghi giữ LogMAR gốc, biểu đồ dùng Decimal = 10^(−LogMAR).
    if (map.logmar) {
        const toDecimal = (v) => (v === null ? null : Math.pow(10, -v));
        od = toDecimal(od);
        os = toDecimal(os);
    }
    const groupName = 'Combo Đánh Giá Nhược Thị';
    if (od !== null) _appendPoint(groupName, map.od, od, dateMs, durationSec, sessionMetrics, meta);
    if (os !== null) _appendPoint(groupName, map.os, os, dateMs, durationSec, sessionMetrics, meta);
    // Xoá key thô (OD/OS) khỏi sessionMetrics để vòng lặp chung không tạo series thừa
    ['OD (Mắt phải)', 'OS (Mắt trái)', 'OD (Thị lực nhìn gần mắt phải)', 'OS (Thị lực nhìn gần mắt trái)', 'OD', 'OS']
        .forEach(k => { delete sessionMetrics[k]; });
    // ETDRS còn các chỉ số phụ (LogMAR gốc, số chữ, khoảng cách...) — không vẽ
    // thành series generic, chỉ dùng 2 series Decimal ở trên.
    if (tid === 'far-vision-etdrs') {
        ['Thị lực LogMAR', 'Hệ thập phân', 'Số chữ đúng', 'Dòng dừng', 'Mắt đo', 'Tình trạng kính', 'Khoảng cách (m)', 'Lưu ý hiển thị']
            .forEach(k => { delete sessionMetrics[k]; });
    }
}

function VISION_TEST_GROUPS_VISION(tid) {
    return VISION_TEST_ID_TO_METRIC[tid] || null;
}


// [CẢI THIỆN #3] Ánh xạ test_type của kết quả khám lâm sàng (trong EMR History)
// → test_id chuẩn để _captureVisionMetricsByTestId vẽ được điểm Thị lực Xa/Gần.
const HISTORY_TEST_TYPE_TO_ID = {
    'Auto Distance VA': 'far-vision-auto-distance-va',
    'Auto Near VA': 'near-vision-auto-near-va',
    'Tumbling E': 'far-vision-tumbling-e',
    'ETDRS Distance VA': 'far-vision-etdrs',
    'Near LogMAR': 'near-vision-logmar'
};

/**
 * [CẢI THIỆN #3] Ép 1 kết quả khám lâm sàng (exam.results trong EMR History)
 * thành bản ghi thị lực để vẽ biểu đồ Combo. Dedup theo khóa 'vision-<tid>-<ts>'
 * khớp đúng id therapy-record thị lực ('vision-<test_id>-<timestamp>') — nếu
 * cùng lần đo đã có therapy record thì bỏ qua để không vẽ điểm trùng.
 */
function _ingestHistoryResult(r, seenVisionKeys) {
    if (!r || !r.test_type || !r.timestamp) return;
    const tid = HISTORY_TEST_TYPE_TO_ID[r.test_type];
    if (!tid) return;

    const dateMs = typeof r.timestamp === 'number'
        ? r.timestamp
        : new Date(r.timestamp).getTime();
    if (isNaN(dateMs)) return;

    const visionKey = 'vision-' + tid + '-' + dateMs;
    if (seenVisionKeys.has(visionKey)) return;
    seenVisionKeys.add(visionKey);

    const rec = {
        test_id: tid,
        clinical_metrics: (r.clinical_metrics && typeof r.clinical_metrics === 'object') ? r.clinical_metrics : {}
    };
    const sessionMetrics = {};
    for (const [key, val] of Object.entries(rec.clinical_metrics)) {
        const num = _coerceNumeric(val);
        if (num !== null) sessionMetrics[key] = num;
    }
    if (Object.keys(sessionMetrics).length === 0) return;

    _captureVisionMetricsByTestId(rec, dateMs, 0, sessionMetrics, { source: 'clinic', symptomLevel: '' });
}

/**
 * Ép 1 therapy_record (local hoặc EMR History) vào biểu đồ.
 * Dedup nội bộ theo id (ưu tiên) hoặc gameName+timestamp cho bản ghi không id.
 * @param {Object} rec
 * @param {Map} localTimestampsBySeries - ghi nhận timestamp theo series (chống trùng Firebase)
 * @param {Set} localIds - id bản ghi local (dedup với Firebase)
 * @param {Set} seenRecordKeys - dedup giữa emr_patient_sessions và vision_emr_history_v1
 * @param {Set} seenVisionKeys - dedup điểm thị lực Xa/Gần giữa therapy-record và results
 */
function _ingestLocalTherapyRecord(rec, localTimestampsBySeries, localIds, seenRecordKeys, seenVisionKeys) {
    if (!rec) return;

    // [VACUUM] Bản ghi TỔNG HỢP (isSummary) — không có timestamp, thay bằng lastTimestamp
    const isSummary = rec.isSummary === true;
    const tsRaw = (isSummary ? rec.lastTimestamp : rec.timestamp);
    if (tsRaw == null) return;

    // Dedup giữa 2 cửa sổ lưu trữ local (sessions & history có thể chứa cùng record)
    const recKey = rec.id || ((rec.gameName || '') + '|' + tsRaw);
    if (seenRecordKeys.has(recKey)) return;
    seenRecordKeys.add(recKey);

    const dateMs = typeof tsRaw === 'number'
        ? tsRaw
        : new Date(tsRaw).getTime();
    if (isNaN(dateMs)) return;

    // [P#3] Ghi nhận id bản ghi local để dedup chính xác với Firebase (không
    // phụ thuộc vào chênh lệch đồng hồ server/local).
    if (localIds && rec.id) localIds.add(rec.id);
    // [CẢI THIỆN #3] Ghi nhận khóa thị lực để results khác không vẽ điểm trùng
    if (rec.id && String(rec.id).indexOf('vision-') === 0) seenVisionKeys.add(rec.id);

    const gName = rec.gameName || 'Bài tập';
    const durationSec = Number(rec.durationSeconds) || 0;

    // Bản ghi local lưu metrics dạng { customData: {...} } — bóc lớp customData.
    // Với SUMMARY: dùng trực tiếp rec.summary (đã là object avg các chỉ số).
    const rawMetrics = isSummary
        ? (rec.summary && typeof rec.summary === 'object' ? rec.summary : {})
        : ((rec.metrics && typeof rec.metrics === 'object') ? rec.metrics : {});
    const metricSource = (rawMetrics.customData && typeof rawMetrics.customData === 'object')
        ? rawMetrics.customData
        : rawMetrics;

    const sessionMetrics = {};
    for (const [key, val] of Object.entries(metricSource)) {
        const num = _coerceNumeric(val);
        if (num !== null) sessionMetrics[key] = num;
    }

    // G3: nguồn dữ liệu + triệu chứng của phiên tại nhà (nếu có)
    const localCd = (metricSource && typeof metricSource === 'object' && typeof metricSource.symptomLevel === 'string')
        ? metricSource.symptomLevel
        : ((rec.metrics && rec.metrics.customData && typeof rec.metrics.customData.symptomLevel === 'string')
            ? rec.metrics.customData.symptomLevel : '');
    const pointMeta = { source: _isHomeRecord(rec) ? 'home' : 'clinic', symptomLevel: localCd };

    // Capture chỉ số thị lực Xa/Gần theo test_id → trục Y Decimal (y-va)
    _captureVisionMetricsByTestId(rec, dateMs, durationSec, sessionMetrics, pointMeta);

    for (const [key, num] of Object.entries(sessionMetrics)) {
        const seriesKey = `${gName}_${key}`;
        if (!localTimestampsBySeries.has(seriesKey)) {
            localTimestampsBySeries.set(seriesKey, []);
        }
        localTimestampsBySeries.get(seriesKey).push(dateMs);
        _appendPoint(gName, key, num, dateMs, durationSec, sessionMetrics, pointMeta);
    }
}

/**
 * PWA OFFline-FIRST: đọc EMR từ localStorage (emr_patient_sessions) trước.
 * - Lọc session thuộc currentPatientId.
 * - Ghi nhận timestamp local theo từng series để chống trùng lặp khi merge Firebase.
 * - [CẢI THIỆN #3] Bổ sung nguồn vision_emr_history_v1 (snapshot khi kết thúc
 *   phiên khám) — không bỏ sót điểm dữ liệu chỉ nằm trong lịch sử phiên.
 */
function _loadLocalEmr(patientId, localTimestampsBySeries, localIds) {
    let sessions = [];
    try {
        sessions = JSON.parse(_readScopedEmrItem('emr_patient_sessions') || '[]');
    } catch (e) {
        sessions = [];
    }

    const seenRecordKeys = new Set();
    const seenVisionKeys = new Set();

    for (const s of sessions) {
        if (!s || s.patientId !== patientId) continue;
        const records = Array.isArray(s.therapy_records) ? s.therapy_records : [];
        for (const rec of records) {
            _ingestLocalTherapyRecord(rec, localTimestampsBySeries, localIds, seenRecordKeys, seenVisionKeys);
        }
    }

    // [CẢI THIỆN #3] Hydrate thêm từ EMR History (lưu khi "Kết thúc khám").
    // Trước đây dashboard chỉ đọc emr_patient_sessions — các bản ghi chỉ nằm
    // trong history (phiên cũ trước Hard-Write / backup) bị bỏ sót trên biểu đồ.
    try {
        const history = JSON.parse(_readScopedEmrItem('vision_emr_history_v1') || '[]');
        if (Array.isArray(history)) {
            for (const h of history) {
                if (!h || h.patientId !== patientId) continue;

                if (Array.isArray(h.therapy_records)) {
                    for (const rec of h.therapy_records) {
                        _ingestLocalTherapyRecord(rec, localTimestampsBySeries, localIds, seenRecordKeys, seenVisionKeys);
                    }
                }

                // Kết quả khám lâm sàng (results) chưa có therapy-record tương ứng
                // (phiên khám cũ) → ép thành bản ghi thị lực để vẽ điểm Xa/Gần
                if (Array.isArray(h.results)) {
                    for (const r of h.results) {
                        _ingestHistoryResult(r, seenVisionKeys);
                    }
                }
            }
        }
    } catch (e) {
        console.warn('[Dashboard] Không đọc được EMR History:', e);
    }
}

/**
 * Online thật (WAN): ưu tiên NetworkMonitor (navigator.onLine vẫn = true khi
 * router còn bật nhưng đường Internet đứt).
 */
function _isWanOnline() {
    if (typeof window !== 'undefined' && window.NetworkMonitor &&
        typeof window.NetworkMonitor.isOnline === 'function') {
        try { return window.NetworkMonitor.isOnline() !== false; } catch (e) { /* ignore */ }
    }
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Đua promise với timeout → reject để dashboard không chờ Firestore quá lâu. */
function _raceTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(label || 'timeout')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

/** Đọc Sessions từ cache Firestore cục bộ — không phát sinh lượt đọc mạng. */
function _readSessionsFromCache(patientId) {
    return window.db.collection("Patients").doc(patientId)
        .collection("Sessions").get({ source: 'cache' });
}

/**
 * Nhãn cảnh báo ngay trong #progress-dashboard-modal để bác sĩ không nhầm
 * dữ liệu trên máy là dữ liệu server mới nhất.
 */
function _setDashboardOfflineNote(visible) {
    const modal = document.getElementById('progress-dashboard-modal');
    if (!modal) return;
    const existing = document.getElementById('dashboard-offline-note');
    if (!visible) {
        if (existing) existing.remove();
        return;
    }
    const el = existing || document.createElement('div');
    el.id = 'dashboard-offline-note';
    el.dataset.test = 'dashboard-offline-note';
    el.setAttribute('role', 'status');
    el.style.cssText = [
        'margin:0 0 14px', 'padding:10px 12px', 'border-radius:8px',
        'background:rgba(251,191,36,0.12)', 'border:1px solid #fbbf24',
        'color:#fcd34d', 'font-size:0.95em', 'line-height:1.45',
    ].join(';');
    el.textContent = 'Đang ngoại tuyến — dữ liệu lưu trên máy / bản cache gần nhất';
    if (!existing) modal.insertBefore(el, modal.firstChild);
}

async function fetchFirebaseData() {
    const patientId = _readScopedEmrItem("currentPatientId");
    if (!patientId) return;

    const offline = !_isWanOnline();
    _setDashboardOfflineNote(offline);

    dynamicSeries = {};
    const localTimestampsBySeries = new Map();
    const localIds = new Set();

    // 1. LOCAL-FIRST: nạp dữ liệu lưu trên máy — hoạt động cả khi mất mạng
    _loadLocalEmr(patientId, localTimestampsBySeries, localIds);

    // 2. FIREBASE: chỉ đọc khi đã đăng nhập phòng khám & cloudEmr === true.
    // Khách / tắt cloudEmr → chỉ hiển thị dữ liệu cục bộ, 0 truy vấn Firestore.
    const tenantGate = _getTenantCloudEmrGate();
    if (!window.db || !tenantGate.allowed) {
        _aggregateByDay();
        _pruneShortSeries();
        return;
    }

    try {
        // [TẢI 1 LẦN] Dùng cache truy vấn Sessions dùng chung (60s) thay vì
        // đọc lại TOÀN BỘ collection mỗi lần mở dashboard. Không cần orderBy:
        // _aggregateByDay() tự sắp xếp theo timestamp. Sau mỗi lần app lưu
        // Session, cache bị hủy (invalidatePatientSessionsCache) nên dashboard
        // vẫn thấy dữ liệu mới nhất ngay lập tức.
        // Offline: đọc cache Firestore cục bộ với timeout 2.5s — không chờ
        // timeout mạng dài, biểu đồ vẫn vẽ ngay từ dữ liệu máy + cache.
        const snapshot = offline
            ? await _raceTimeout(_readSessionsFromCache(patientId), 2500, 'dashboard-cache-timeout')
            : ((typeof window.getPatientSessionsCached === 'function')
                ? await window.getPatientSessionsCached(patientId)
                : await window.db.collection("Patients")
                    .doc(patientId)
                    .collection("Sessions")
                    .orderBy("timestamp", "asc")
                    .get());

        snapshot.forEach(doc => {
            const data = doc.data();
            if (!data.timestamp) return;

            // [P#3] Bỏ qua bản ghi đã có trên local (cùng id) — chống trùng lặp
            // bất kể chênh lệch đồng hồ server/local (khắc phục lệch >5s).
            if (data.id && localIds.has(data.id)) return;

            const dateMs = data.timestamp.toDate
                ? data.timestamp.toDate().getTime()
                : new Date(data.timestamp).getTime();
            if (isNaN(dateMs)) return;

            const gName = data.gameName || "Bài tập";
            const durationSec = Number(data.durationSeconds) || 0;
            const metricSource = (data.metrics && typeof data.metrics === 'object') ? data.metrics : {};
            const fbSource = (data.source === 'home' || metricSource.source === 'home') ? 'home' : 'clinic';
            const fbSymptom = typeof metricSource.symptomLevel === 'string' ? metricSource.symptomLevel : '';
            const fbMeta = { source: fbSource, symptomLevel: fbSymptom };

            const sessionMetrics = {};
            for (const [key, val] of Object.entries(metricSource)) {
                const num = _coerceNumeric(val);
                if (num === null) continue;

                // Chống trùng: bỏ qua điểm đã có ở local (cùng series, lệch ≤ 5 giây)
                const seriesKey = `${gName}_${key}`;
                const localTs = localTimestampsBySeries.get(seriesKey) || [];
                if (localTs.some(t => Math.abs(t - dateMs) <= 5000)) continue;

                sessionMetrics[key] = num;
            }

            // Capture chỉ số thị lực Xa/Gần theo test_id → trục Y Decimal (y-va)
            _captureVisionMetricsByTestId(data, dateMs, durationSec, sessionMetrics, fbMeta);

            for (const [key, num] of Object.entries(sessionMetrics)) {
                _appendPoint(gName, key, num, dateMs, durationSec, sessionMetrics, fbMeta);
            }
        });
    } catch (error) {
        // Offline / mất mạng → vẫn vẽ biểu đồ từ dữ liệu local
        console.warn("[Dashboard] Firebase không khả dụng — hiển thị dữ liệu lưu trên máy:", error);
        if (typeof window.showGlobalToast === 'function') {
            window.showGlobalToast('Đang hiển thị dữ liệu lưu trên máy (Offline)', 'info');
        }
    }

    _aggregateByDay();
    _pruneShortSeries();
}

/**
 * Đếm TỔNG số phiên tập của 1 series (sau khi gộp theo ngày, mỗi điểm là
 * trung bình của nhiều phiên — đếm qua rawSessions thay vì dataPoints).
 */
function _countSessions(s) {
    if (!s || !Array.isArray(s.rawSessions) || s.rawSessions.length === 0) {
        return s && Array.isArray(s.dataPoints) ? s.dataPoints.length : 0;
    }
    return s.rawSessions.reduce((acc, raw) => acc + (Array.isArray(raw) ? raw.length : 0), 0);
}

function buildModuleDropdown() {
    const select = document.getElementById('dashboard-module-select');
    if (!select) return;
    select.innerHTML = '';

    const modules = {};
    const srcFilter = _getSourceFilter();
    Object.values(dynamicSeries).forEach(rawSeries => {
        const s = _filterSeriesBySource(rawSeries, srcFilter);
        if (!s || !s.timestamps || s.timestamps.length === 0) return;
        if (!modules[s.groupKey]) {
            modules[s.groupKey] = { label: s.groupLabel, sessions: 0, days: 0 };
        }
        const m = modules[s.groupKey];
        // Nhiều series cùng 1 module (mỗi chỉ số 1 series) — mỗi phiên đóng góp
        // 1 điểm cho TỪNG series nên dùng max để không đếm trùng.
        m.sessions = Math.max(m.sessions, _countSessions(s));
        m.days = Math.max(m.days, s.dataPoints.length);
    });

    const keys = Object.keys(modules);
    if (keys.length === 0) {
        const opt = document.createElement('option');
        opt.text = "Chưa có bài tập nào đạt đủ ≥ 2 phiên để vẽ biểu đồ.";
        opt.value = "";
        select.appendChild(opt);
        return;
    }

    // Modules M1..M13 xếp theo số, bài tập không thuộc Module xếp cuối
    keys.sort((a, b) => {
        const na = parseInt(a, 10), nb = parseInt(b, 10);
        const sa = isNaN(na) ? 999 : na;
        const sb = isNaN(nb) ? 999 : nb;
        return sa - sb;
    });

    keys.forEach(k => {
        const opt = document.createElement('option');
        opt.value = k;
        // "N phiên · M ngày tập": trong 1 ngày có thể có nhiều phiên nên
        // hiển thị rõ cả 2 con số thay vì gộp nhầm thành 1.
        opt.text = `${modules[k].label} (${modules[k].sessions} phiên · ${modules[k].days} ngày tập)`;
        select.appendChild(opt);
    });
}

// ================================================================
//  RENDER BIỂU ĐỒ THEO MODULE
// ================================================================

/**
 * [P#6] Chọn module có nhiều dữ liệu nhất để tự động hiển thị biểu đồ khi người
 * dùng chưa chọn module nào. Ưu tiên nhóm "Combo Đánh Giá Nhược Thị" (đánh giá
 * tổng hợp) nếu có dữ liệu, ngược lại lấy group có nhiều điểm nhất.
 * @returns {string|null}
 */
function _pickModuleWithMostData() {
    if (!dynamicSeries || Object.keys(dynamicSeries).length === 0) return null;
    const byGroup = {};
    for (const s of Object.values(dynamicSeries)) {
        byGroup[s.groupKey] = (byGroup[s.groupKey] || 0) + _countSessions(s);
    }
    if (byGroup['Combo Đánh Giá Nhược Thị'] && byGroup['Combo Đánh Giá Nhược Thị'] > 0) {
        return 'Combo Đánh Giá Nhược Thị';
    }
    let bestKey = null, bestCount = -1;
    for (const [k, v] of Object.entries(byGroup)) {
        if (v > bestCount) { bestCount = v; bestKey = k; }
    }
    return bestCount > 0 ? bestKey : null;
}

window.renderDashboard = function(moduleKey) {
    _ensureDashboardControls();
    const container = document.getElementById('dashboard-charts');
    if (!container) return;

    _destroyCharts();
    _closeDayDetailModal();
    container.innerHTML = '';

    const moduleId = moduleKey || _getSelectedModuleId();
    if (!moduleId) {
        // [P#6] Tự động chọn module có dữ liệu để bác sĩ không nhìn thấy
        // màn hình "Chưa có dữ liệu" dù thực tế đã có phiên khám.
        const best = _pickModuleWithMostData();
        if (best) {
            // Đồng bộ giá trị dropdown (nếu có) để nhất quán UI
            const select = document.getElementById('dashboard-module-select');
            if (select) select.value = best;
            return window.renderDashboard(best);
        }
        _showEmpty('Chưa có dữ liệu. Vui lòng hoàn thành ít nhất 1 phiên tập của một bài tập để xem biểu đồ tiến triển.');
        return;
    }

    const { fromMs, toMs } = _getDateRange();
    const cfg = MODULE_GROUPS[moduleId] || { type: 'score', primary: null };
    const srcFilter = _getSourceFilter();

    const seriesList = Object.values(dynamicSeries)
        .filter(s => s.groupKey === moduleId)
        .map(s => _filterSeriesByRange(_filterSeriesBySource(s, srcFilter), fromMs, toMs))
        .filter(s => s.dataPoints.length > 0);

    if (seriesList.length === 0) {
        _showEmpty('Không có dữ liệu cho module này trong khoảng thời gian đã chọn.');
        return;
    }

    const groupLabel = seriesList[0].groupLabel || moduleId;

    if (cfg.type === 'prism') {
        _renderPrismChart(cfg, seriesList, groupLabel);
    } else if (cfg.type === 'level') {
        _renderLevelChart(cfg, seriesList, groupLabel);
    } else if (cfg.type === 'combo') {
        _renderComboChart(cfg, seriesList, groupLabel);
    } else {
        _renderScoreChart(cfg, seriesList, groupLabel);
    }

    if (chartInstances.length === 0) {
        _showEmpty('Không có dữ liệu cho module này trong khoảng thời gian đã chọn.');
    }
};

function _renderPrismChart(cfg, seriesList, groupLabel) {
    const canvas = _createChartCard(`${groupLabel} — Dự trữ Hợp thị (Prism Diopter Δ)`);

    const usable = cfg.series
        .map(seriesDef => ({ seriesDef, series: seriesList.find(s => s.metricKey === seriesDef.key) }))
        .filter(x => x.series);
    if (usable.length === 0) {
        canvas.remove();
        _showEmpty(`${groupLabel}: Chưa đủ dữ liệu chỉ số Lăng kính (PFV/NFV) để vẽ biểu đồ.`);
        return;
    }

    const { labels, aligned, timestamps: tsSorted } = _buildTimeline(usable.map(x => x.series));

    const datasets = usable.map((x, i) => ({
        label: `${x.seriesDef.label}`,
        data: aligned[i],
        borderColor: CHART_COLORS[i % CHART_COLORS.length],
        backgroundColor: CHART_COLORS[i % CHART_COLORS.length] + '22',
        borderWidth: 3,
        pointRadius: 6,
        pointBackgroundColor: "#fff",
        pointBorderColor: CHART_COLORS[i % CHART_COLORS.length],
        pointBorderWidth: 2,
        tension: 0.3,
        spanGaps: false
    }));

    const chart = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: { labels, datasets },
        options: _baseOptions('Prism Diopter (Δ)', true)
    });
    chartInstances.push(chart);
    _attachDayDetail(chart, usable.map(x => x.series), tsSorted, (s, i) => usable[i].seriesDef.label);
}

function _renderLevelChart(cfg, seriesList, groupLabel) {
    const canvas = _createChartCard(`${groupLabel} — Level & Tỷ lệ hoàn thành`);

    const barSeries = seriesList.find(s => s.metricKey === cfg.bar.key);
    const lineSeries = seriesList.find(s => s.metricKey === cfg.line.key);
    const present = [barSeries, lineSeries].filter(Boolean);
    if (present.length === 0) {
        canvas.remove();
        _showEmpty(`${groupLabel}: Chưa đủ dữ liệu Level / Tỷ lệ hoàn thành để vẽ biểu đồ.`);
        return;
    }

    const { labels, aligned, timestamps: tsSorted } = _buildTimeline(present);
    const datasets = [];
    let idx = 0;

    if (barSeries) {
        datasets.push({
            type: 'bar',
            label: `${cfg.bar.label}`,
            data: aligned[idx++],
            yAxisID: 'y',
            backgroundColor: 'rgba(34, 211, 238, 0.6)',
            borderColor: '#22d3ee',
            borderWidth: 1,
            order: 2
        });
    }
    if (lineSeries) {
        datasets.push({
            type: 'line',
            label: `${cfg.line.label}`,
            data: aligned[idx++],
            yAxisID: 'y1',
            borderColor: '#fbbf24',
            backgroundColor: 'rgba(251, 191, 36, 0.12)',
            borderWidth: 3,
            pointRadius: 5,
            pointBackgroundColor: '#fff',
            pointBorderColor: '#fbbf24',
            pointBorderWidth: 2,
            tension: 0.3
        });
    }

    const chart = new Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: { labels, datasets },
        options: _levelOptions()
    });
    chartInstances.push(chart);
    _attachDayDetail(chart, present, tsSorted,
        (s) => (s.metricKey === cfg.bar.key ? cfg.bar.label : cfg.line.label));
}

function _renderScoreChart(cfg, seriesList, groupLabel) {
    let primary = seriesList.find(s => s.metricKey === cfg.primary);
    if (!primary) primary = seriesList[0];

    const metricLabel = (cfg.primary && METRIC_LABELS[cfg.primary])
        ? (METRIC_LABELS[cfg.primary])
        : (METRIC_LABELS[primary.metricKey] || primary.metricKey);

    const canvas = _createChartCard(`${groupLabel} — Điểm số: ${metricLabel}`);

    const { labels, aligned, timestamps: tsSorted } = _buildTimeline([primary]);
    const data = aligned[0];

    // Metadata theo từng mốc thời gian để hiển thị Tooltip chi tiết
    const metaByTs = new Map();
    primary.timestamps.forEach((t, i) => {
        metaByTs.set(t, { duration: primary.durations[i] || 0, metrics: primary.sessionMetrics[i] || {} });
    });
    const meta = primary.timestamps.map((t, i) => {
        const m = metaByTs.get(t) || null;
        return { idx: i, ...m };
    });

    const dataset = {
        label: metricLabel,
        data: data,
        borderColor: CHART_COLORS[0],
        backgroundColor: CHART_COLORS[0] + '22',
        borderWidth: 3,
        pointRadius: 6,
        pointBackgroundColor: '#fff',
        pointBorderColor: CHART_COLORS[0],
        pointBorderWidth: 2,
        tension: 0.3
    };

    const options = _baseOptions(null, true);
    const scoreAfterBody = (items) => {
        if (!items.length) return [];
        const metaItem = meta[items[0].dataIndex];
        if (!metaItem) return [];
        const lines = [];
        const m = metaItem.metrics || {};
        if (metaItem.duration > 0) {
            lines.push(`Thời lượng: ${_fmtDuration(metaItem.duration)}`);
        }
        if (typeof m.totalStrikes === 'number') {
            lines.push(`Số lần vỡ hình: ${m.totalStrikes}`);
        }
        const others = [];
        for (const [k, v] of Object.entries(m)) {
            if (k === primary.metricKey || typeof v !== 'number') continue;
            others.push(`${METRIC_LABELS[k] || k}: ${_fmtNum(v)}`);
        }
        if (others.length > 0) lines.push(...others.slice(0, 8));
        return lines;
    };
    options.plugins.tooltip.callbacks = {
        title: (items) => items.length ? items[0].label : '',
        label: (item) => {
            const v = item.parsed.y;
            if (v === null || v === undefined) return '';
            return ` ${metricLabel}: ${_fmtNum(v)}`;
        },
        afterBody: scoreAfterBody
    };

    const chart = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: { labels, datasets: [dataset] },
        options: options
    });
    chartInstances.push(chart);
    _attachDayDetail(chart, [primary], tsSorted, () => metricLabel, null, scoreAfterBody);
}

/**
 * Biểu đồ đa trục 3 Y cho Combo Đánh Giá Nhược Thị — 7 đường:
 * - y-va     (Trái):     Thị lực Thập phân (Xa + Gần, OD/OS), min 0, max 1.0
 * - y-cs     (Phải):     Tương phản %, min 0, max 100, reverse (đồ thị đi lên khi % giảm)
 * - y-stereo (Phải ngoài): Arcsec, min 40, max 800, reverse
 * Quy ước: OD nét liền, OS nét đứt (borderDash). Tooltip quy đổi kép Decimal↔LogMAR, %↔LogCS.
 */
function _renderComboChart(cfg, seriesList, groupLabel) {
    // Tách Combo Đánh Giá Nhược Thị thành 3 biểu đồ rời (Xa / Gần / Tương phản & Hình nổi)
    // để dễ quan sát. Mỗi tiêu chí dùng spanGaps:true → đường NỐI XUYÊN SUỐT các ngày
    // (khắc phục lỗi điểm ngày khác nhau không được nối do lệch trục thời gian chung).
    const makeVaAxes = () => ({
        'y-va': {
            position: 'left', min: 0, max: 1.0,
            title: { display: true, text: 'Thị lực (Decimal)', color: CHART_COLORS[0] },
            grid: { color: 'rgba(255, 255, 255, 0.06)' },
            ticks: { color: CHART_COLORS[0] }
        },
        x: { grid: { display: false }, ticks: { color: '#cbd5e1' } }
    });

    const groups = [
        {
            title: `${groupLabel} — Thị lực Xa (Decimal)`,
            axes: makeVaAxes(),
            defs: [
                { key: 'distance_OD', kind: 'va', axis: 'y-va', color: '#00e676', dash: [],     label: 'Thị lực Xa OD (Decimal)' },
                { key: 'distance_OS', kind: 'va', axis: 'y-va', color: '#00e676', dash: [5, 5], label: 'Thị lực Xa OS (Decimal)' }
            ]
        },
        {
            title: `${groupLabel} — Thị lực Gần (Decimal)`,
            axes: makeVaAxes(),
            defs: [
                { key: 'near_OD', kind: 'va', axis: 'y-va', color: '#4da6ff', dash: [],     label: 'Thị lực Gần OD (Decimal)' },
                { key: 'near_OS', kind: 'va', axis: 'y-va', color: '#4da6ff', dash: [5, 5], label: 'Thị lực Gần OS (Decimal)' }
            ]
        },
        {
            title: `${groupLabel} — Tương phản & Hình nổi`,
            axes: {
                'y-cs': {
                    position: 'left', min: 0, max: 100, reverse: true,
                    title: { display: true, text: 'Tương phản (%)', color: '#ff7043' },
                    grid: { color: 'rgba(255, 255, 255, 0.06)' },
                    ticks: { color: '#ff7043', callback: (v) => v + '%' }
                },
                'y-stereo': {
                    position: 'right', min: 40, max: 800, reverse: true, offset: true,
                    title: { display: true, text: 'Hình nổi (Arcsec)', color: '#fbbf24' },
                    grid: { drawOnChartArea: false },
                    ticks: { color: '#fbbf24' }
                },
                x: { grid: { display: false }, ticks: { color: '#cbd5e1' } }
            },
            defs: [
                { key: 'contrast_OD', kind: 'cs', axis: 'y-cs', color: '#ff7043', dash: [],     label: 'Tương phản OD (%)' },
                { key: 'contrast_OS', kind: 'cs', axis: 'y-cs', color: '#ff7043', dash: [5, 5], label: 'Tương phản OS (%)' },
                { key: 'stereo', kind: 'stereo', axis: 'y-stereo', color: '#fbbf24', dash: [],  label: 'Hình nổi (Arcsec)' }
            ]
        }
    ];

    const tooltipCallbacks = {
        title: (items) => items.length ? items[0].label : '',
        label: (item) => {
            const ds = item.chart.data.datasets[item.datasetIndex];
            const v = item.parsed.y;
            if (v === null || v === undefined) return '';
            if (ds.kind === 'va') {
                if (v <= 0) return ` ${ds.label}: < 0.1 ( > 1.0 LogMAR )`;
                const logmar = -Math.log10(v);
                return ` ${ds.label}: ${v.toFixed(1)} (${logmar.toFixed(2)} LogMAR)`;
            }
            if (ds.kind === 'cs') {
                if (v <= 0) return ` ${ds.label}: 0% ( N/A LogCS )`;
                const logcs = -Math.log10(v / 100);
                return ` ${ds.label}: ${v.toFixed(1)}% (${logcs.toFixed(2)} LogCS)`;
            }
            return ` ${ds.label}: ${Math.round(v)} arcsec`;
        }
    };

    let rendered = 0;
    for (const g of groups) {
        const usable = g.defs
            .map(d => ({ def: d, series: seriesList.find(s => s.metricKey === d.key) }))
            .filter(x => x.series);
        if (usable.length === 0) continue;

        const canvas = _createChartCard(g.title);
        const { labels, aligned, timestamps: tsSorted } = _buildTimeline(usable.map(x => x.series));

        const datasets = usable.map((x, i) => {
            let data = aligned[i];
            // CS: dữ liệu gốc là LogCS → map sang % (đường đi lên khi % giảm nhờ reverse)
            if (x.def.kind === 'cs') {
                data = data.map(v => (v === null ? null : Math.round(100 * Math.pow(10, -v) * 10) / 10));
            }
            return {
                kind: x.def.kind,
                label: x.def.label,
                data: data,
                yAxisID: x.def.axis,
                borderColor: x.def.color,
                backgroundColor: x.def.color + '22',
                borderWidth: 3,
                borderDash: x.def.dash,
                pointRadius: 6,
                pointBackgroundColor: '#fff',
                pointBorderColor: x.def.color,
                pointBorderWidth: 2,
                pointBorderDash: x.def.dash,
                tension: 0.3,
                spanGaps: true
            };
        });

        const chart = new Chart(canvas.getContext('2d'), {
            type: 'line',
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: g.axes,
                plugins: {
                    legend: { labels: { color: 'white', font: { size: 13 } } },
                    tooltip: {
                        backgroundColor: '#0f172a',
                        titleColor: '#e2e8f0',
                        bodyColor: '#cbd5e1',
                        borderColor: '#334155',
                        borderWidth: 1,
                        padding: 10,
                        callbacks: tooltipCallbacks
                    }
                }
            }
        });
        chartInstances.push(chart);
        _attachDayDetail(chart, usable.map(x => x.series), tsSorted,
            (s, i) => usable[i].def.label,
            (v, s) => (s.metricKey === 'contrast_OD' || s.metricKey === 'contrast_OS')
                ? Math.round(100 * Math.pow(10, -v) * 10) / 10
                : v);
        rendered++;
    }

    if (rendered === 0) {
        _showEmpty('Combo Đánh Giá Nhược Thị: Chưa đủ dữ liệu chỉ số để vẽ biểu đồ.');
    }
}

// ================================================================
//  HELPERS
// ================================================================

function _baseOptions(yTitle, beginAtZero) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
            y: {
                beginAtZero: beginAtZero,
                title: yTitle ? { display: true, text: yTitle, color: '#94a3b8' } : undefined,
                grid: { color: 'rgba(255, 255, 255, 0.06)' },
                ticks: { color: '#cbd5e1' }
            },
            x: {
                grid: { display: false },
                ticks: { color: '#cbd5e1' }
            }
        },
        plugins: {
            legend: { labels: { color: 'white', font: { size: 13 } } },
            tooltip: {
                backgroundColor: '#0f172a',
                titleColor: '#e2e8f0',
                bodyColor: '#cbd5e1',
                borderColor: '#334155',
                borderWidth: 1,
                padding: 10
            }
        }
    };
}

function _levelOptions() {
    const base = _baseOptions(null, false);
    return {
        ...base,
        scales: {
            x: base.scales.x,
            y: {
                position: 'left',
                beginAtZero: true,
                ticks: { stepSize: 1, color: '#22d3ee' },
                grid: { color: 'rgba(255, 255, 255, 0.06)' },
                title: { display: true, text: 'Level đạt được', color: '#22d3ee' }
            },
            y1: {
                position: 'right',
                beginAtZero: true,
                max: 100,
                grid: { drawOnChartArea: false },
                ticks: { color: '#fbbf24', callback: (v) => v + '%' },
                title: { display: true, text: 'Tỷ lệ hoàn thành (%)', color: '#fbbf24' }
            }
        }
    };
}

function _createChartCard(title) {
    const container = document.getElementById('dashboard-charts');
    const card = document.createElement('div');
    card.className = 'dashboard-chart-card';
    card.innerHTML = `<h4>${title}</h4><div class="chart-box"><canvas></canvas></div>`;
    container.appendChild(card);
    return card.querySelector('canvas');
}

function _showEmpty(message) {
    const container = document.getElementById('dashboard-charts');
    if (!container) return;
    const p = document.createElement('p');
    p.className = 'dashboard-empty';
    p.textContent = message;
    container.appendChild(p);
}

function _destroyCharts() {
    chartInstances.forEach(c => {
        try { c.destroy(); } catch (e) { /* noop */ }
    });
    chartInstances = [];
}

function _getSelectedModuleId() {
    const select = document.getElementById('dashboard-module-select');
    return select ? select.value : '';
}

function _getDateRange() {
    const fromEl = document.getElementById('dashboard-date-from');
    const toEl = document.getElementById('dashboard-date-to');
    let fromMs = null;
    let toMs = null;
    if (fromEl && fromEl.value) {
        const d = new Date(fromEl.value + 'T00:00:00');
        if (!isNaN(d.getTime())) fromMs = d.getTime();
    }
    if (toEl && toEl.value) {
        const d = new Date(toEl.value + 'T23:59:59.999');
        if (!isNaN(d.getTime())) toMs = d.getTime();
    }
    return { fromMs, toMs };
}

function _filterSeriesByRange(series, fromMs, toMs) {
    const filtered = {
        gameName: series.gameName,
        metricKey: series.metricKey,
        groupKey: series.groupKey,
        groupLabel: series.groupLabel,
        labels: [],
        dataPoints: [],
        timestamps: [],
        durations: [],
        sessionMetrics: [],
        rawSessions: []
    };
    for (let i = 0; i < series.timestamps.length; i++) {
        const t = series.timestamps[i];
        if (fromMs !== null && t < fromMs) continue;
        if (toMs !== null && t > toMs) continue;
        filtered.labels.push(series.labels[i]);
        filtered.dataPoints.push(series.dataPoints[i]);
        filtered.timestamps.push(t);
        filtered.durations.push(series.durations[i] || 0);
        filtered.sessionMetrics.push(series.sessionMetrics[i] || {});
        filtered.rawSessions.push((series.rawSessions && series.rawSessions[i]) || []);
    }
    return filtered;
}

function _buildTimeline(seriesList) {
    const tsSet = new Set();
    seriesList.forEach(s => s.timestamps.forEach(t => tsSet.add(t)));
    const sorted = Array.from(tsSet).sort((a, b) => a - b);
    const labels = sorted.map(t => new Date(t).toLocaleDateString('vi-VN'));
    const aligned = seriesList.map(s => {
        const map = new Map();
        s.timestamps.forEach((t, i) => map.set(t, s.dataPoints[i]));
        return sorted.map(t => (map.has(t) ? map.get(t) : null));
    });
    return { labels, aligned, timestamps: sorted };
}

function _moduleNumberFromGameName(gName) {
    const m = String(gName || '').match(/M(\d+)/);
    return m ? parseInt(m[1], 10) : null;
}

function _fmtNum(v) {
    if (typeof v !== 'number') return v;
    if (Number.isInteger(v)) return String(v);
    return v.toFixed(2);
}

function _fmtDuration(sec) {
    sec = Math.round(sec || 0);
    if (sec <= 0) return '';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m} phút ${s}s` : `${s}s`;
}

function _fmtTime(ts) {
    return new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * [CHI TIẾT THEO PHIÊN TRONG NGÀY] Gắn vào 1 biểu đồ Chart.js:
 * 1. Hover (tooltip): giữ nguyên dòng chi tiết hiện có, bổ sung liệt kê từng
 *    phiên trong ngày (điểm đang hiển thị là TRUNG BÌNH của các phiên đó).
 * 2. Click vào điểm sáng: mở modal chi tiết ngày — danh sách đầy đủ từng phiên
 *    (giờ, giá trị, thời lượng, chỉ số phụ) + biểu đồ mini theo phiên nếu
 *    ngày đó có ≥ 2 phiên.
 * @param {Chart} chart - biểu đồ Chart.js đã tạo
 * @param {Array} seriesList - danh sách series theo ĐÚNG thứ tự dataset của chart
 * @param {Array<number>} tsSorted - trục X chung (timestamps đã sắp xếp)
 * @param {Function} [labelOf] - (series, datasetIndex) => nhãn hiển thị của chỉ số
 * @param {Function} [transform] - (value, series) => giá trị hiển thị (vd LogCS→%)
 * @param {Function} [baseAfterBody] - afterBody có sẵn của chart (giữ nguyên + bổ sung sau)
 */
function _attachDayDetail(chart, seriesList, tsSorted, labelOf, transform, baseAfterBody) {
    const tr = transform || ((v) => v);

    // rawSessions theo từng dataset (index = dataIndex trên trục X chung)
    const rawBySeries = seriesList.map(s => {
        const m = new Map();
        (s.timestamps || []).forEach((t, i) => m.set(t, (s.rawSessions && s.rawSessions[i]) || []));
        return m;
    });

    // Clone callbacks: nhiều sub-chart (vd Combo) có thể dùng chung object
    // callbacks → nếu gán thẳng sẽ ghi đè/xích chồng lẫn nhau.
    const tooltip = (chart.options.plugins && chart.options.plugins.tooltip) || {};
    tooltip.callbacks = Object.assign({}, tooltip.callbacks || {});
    tooltip.callbacks.afterBody = (items) => {
        const base = baseAfterBody ? (baseAfterBody(items) || []) : [];
        if (!items || !items.length) return base;
        const it = items[0];
        const series = seriesList[it.datasetIndex];
        const raw = (rawBySeries[it.datasetIndex] || new Map()).get(tsSorted[it.dataIndex]) || [];
        if (raw.length === 0 || !series) return base;
        const lines = base.slice();
        if (raw.length === 1) {
            lines.push(`Phiên duy nhất lúc ${_fmtTime(raw[0].ts)}: ${_fmtNum(tr(raw[0].value, series))}`);
        } else {
            lines.push(`Gồm ${raw.length} phiên trong ngày (điểm = trung bình):`);
            const shown = raw.slice(0, 5);
            for (const r of shown) {
                lines.push(`  ${_fmtTime(r.ts)} → ${_fmtNum(tr(r.value, series))}`);
            }
            if (raw.length > shown.length) {
                lines.push(`  … và ${raw.length - shown.length} phiên khác`);
            }
            lines.push('Click vào điểm để xem biểu đồ chi tiết theo phiên.');
        }
        return lines;
    };

    chart.options.onClick = (evt, elements) => {
        if (!elements || elements.length === 0) return;
        const it = elements[0];
        const series = seriesList[it.datasetIndex];
        if (!series) return;
        // Chart.js v4: active elements (options.onClick) dùng thuộc tính 'index'
        // (tooltip mới có 'dataIndex') — đọc cả 2 để chắc chắn khớp trục X.
        const di = (it.dataIndex !== undefined && it.dataIndex !== null) ? it.dataIndex : it.index;
        const raw = (rawBySeries[it.datasetIndex] || new Map()).get(tsSorted[di]) || [];
        if (raw.length === 0) return;
        const label = labelOf ? labelOf(series, it.datasetIndex) : (METRIC_LABELS[series.metricKey] || series.metricKey);
        const transformed = raw.map(r => ({ ...r, value: tr(r.value, series) }));
        _openDayDetailModal(series, transformed, label);
    };
}

function _openDayDetailModal(series, rawSessions, metricLabel) {
    const modal = document.getElementById('day-detail-modal');
    if (!modal) return;

    const label = metricLabel || (METRIC_LABELS[series.metricKey] || series.metricKey);
    const dateLabel = new Date(rawSessions[0].ts).toLocaleDateString('vi-VN');
    const titleEl = document.getElementById('day-detail-title');
    if (titleEl) titleEl.textContent = `${series.gameName} — ${label} — ${dateLabel}`;

    const values = rawSessions.map(r => r.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;

    let html = `<div class="day-detail-summary">`;
    html += `<span><b>${rawSessions.length} phiên</b> trong ngày</span>`;
    html += `<span>Trung bình: <b>${_fmtNum(avg)}</b></span>`;
    html += `<span>Cao nhất: <b>${_fmtNum(max)}</b></span>`;
    html += `<span>Thấp nhất: <b>${_fmtNum(min)}</b></span>`;
    html += `</div>`;

    // Biểu đồ chi tiết chỉ vẽ khi ngày đó có ≥ 2 phiên tập
    if (rawSessions.length >= 2) {
        html += `<div class="day-detail-chart-box"><canvas id="day-detail-chart-canvas"></canvas></div>`;
    }

    html += `<div class="day-detail-list">`;
    rawSessions.forEach((r, i) => {
        const m = r.metrics || {};
        const extra = [];
        if (r.duration > 0) extra.push(`Thời lượng: ${_fmtDuration(r.duration)}`);
        if (typeof m.totalStrikes === 'number') extra.push(`Số lần vỡ hình: ${m.totalStrikes}`);
        const symText = _fmtSymptomLevel(r.symptomLevel);
        if (symText) extra.push(`Triệu chứng: ${symText}`);
        const others = [];
        for (const [k, v] of Object.entries(m)) {
            if (k === series.metricKey || typeof v !== 'number') continue;
            others.push(`${METRIC_LABELS[k] || k}: ${_fmtNum(v)}`);
        }
        extra.push(...others.slice(0, 8));
        html += `<div class="day-detail-row">`;
        html += `<div class="day-detail-row-head">`;
        html += `<span class="day-detail-idx">Phiên ${i + 1}</span>`;
        html += `<span class="day-detail-source" data-test="day-detail-source">${_sourceLabel(r.source)}</span>`;
        html += `<span class="day-detail-time">${_fmtTime(r.ts)}</span>`;
        html += `<span class="day-detail-value"><b>${_fmtNum(r.value)}</b></span>`;
        html += `</div>`;
        if (extra.length) html += `<div class="day-detail-extra">${extra.join(' · ')}</div>`;
        html += `</div>`;
    });
    html += `</div>`;

    const body = document.getElementById('day-detail-body');
    if (body) body.innerHTML = html;
    modal.style.display = 'flex';

    if (rawSessions.length >= 2) {
        const canvas = document.getElementById('day-detail-chart-canvas');
        if (canvas && typeof Chart !== 'undefined') {
            if (dayDetailChart) {
                try { dayDetailChart.destroy(); } catch (e) { /* noop */ }
            }
            dayDetailChart = new Chart(canvas.getContext('2d'), {
                type: 'line',
                data: {
                    labels: rawSessions.map(r => _fmtTime(r.ts)),
                    datasets: [{
                        label: label,
                        data: values,
                        borderColor: CHART_COLORS[0],
                        backgroundColor: CHART_COLORS[0] + '22',
                        borderWidth: 3,
                        pointRadius: 6,
                        pointBackgroundColor: '#fff',
                        pointBorderColor: CHART_COLORS[0],
                        pointBorderWidth: 2,
                        tension: 0.3
                    }]
                },
                options: _baseOptions(label, true)
            });
        }
    }
}

function _closeDayDetailModal() {
    const modal = document.getElementById('day-detail-modal');
    if (modal) modal.style.display = 'none';
    if (dayDetailChart) {
        try { dayDetailChart.destroy(); } catch (e) { /* noop */ }
        dayDetailChart = null;
    }
}