/**
 * Combo Banner — Chuỗi 4 bài test định kỳ (Nhược thị) + Firebase fallback
 * (B8 P8, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script.
 * Pool/state banner, 3 trạng thái render, map test_id và fallback Firestore
 * (throttle 60s/bệnh nhân, đọc qua getPatientSessionsCached) giữ y hệt bản gốc;
 * dữ liệu local vẫn đọc từ khóa localStorage 'emr_patient_sessions' nên hành vi
 * đồng bộ đa tab không đổi. Hằng số của module chủ (tên Combo, tiền tố B7) được
 * truyền vào qua create().
 *
 * API nội bộ: window.ComboBanner (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // Hằng số của module chủ: create() ghi đè bằng giá trị thật để chỉ còn
    // một nguồn sự thật; giá trị dự phòng trùng khớp bản gốc.
    let COMBO_GAME_NAME = 'Combo Đánh Giá Nhược Thị';
    let B7_GAME_PREFIX = 'Khám chẩn đoán - ';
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
    // hoặc phạm vi phòng khám/khách thay đổi — tránh parse toàn bộ DB mỗi lần gọi banner.
    let _emrSessionsCache = { scope: null, raw: null, data: null };
    let _comboTenantUnsub = null;

    function _isValidClinicId(value) {
        return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{3,31}$/.test(value);
    }

    function _getTenantScope() {
        try {
            const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
            const hasTenant = !!(ta && (
                typeof ta.getActiveClinicId === 'function' ||
                typeof ta.isClinicMode === 'function'
            ));
            if (!hasTenant) return { hasTenant: false, isClinic: false, clinicId: null, isGuest: false };
            const isClinic = (typeof ta.isClinicMode === 'function')
                ? !!ta.isClinicMode()
                : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
            const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
            if (isClinic && _isValidClinicId(cid)) {
                return { hasTenant: true, isClinic: true, clinicId: cid, isGuest: false };
            }
            return { hasTenant: true, isClinic: false, clinicId: null, isGuest: true };
        } catch (e) {
            return { hasTenant: true, isClinic: false, clinicId: null, isGuest: true };
        }
    }

    function _cloudEmrAllowed(scope) {
        if (!scope || !scope.hasTenant) return true; // legacy standalone
        if (!scope.isClinic || !scope.clinicId) return false;
        try {
            const exam = window.__currentExam;
            if (exam && exam.consents && typeof exam.consents === 'object' &&
                (!exam.clinicId || exam.clinicId === scope.clinicId)) {
                return exam.consents.cloudEmr === true;
            }
            const cm = window.ConsentManager;
            if (cm && typeof cm.getClinicDefaults === 'function') {
                const d = cm.getClinicDefaults(scope.clinicId);
                return !!(d && d.cloudEmr === true);
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function _readScopedItem(key) {
        const scope = _getTenantScope();
        try {
            if (scope.hasTenant) {
                const ts = window.TenantStorage;
                if (scope.isClinic) {
                    return (ts && typeof ts.getItem === 'function') ? ts.getItem(key) : null;
                }
                return (ts && typeof ts.getGuestTrial === 'function') ? ts.getGuestTrial(key) : null;
            }
            return localStorage.getItem(key);
        } catch (e) { return null; }
    }

    function _readCurrentPatientId() {
        return _readScopedItem('currentPatientId');
    }

    function getEmrPatientSessions() {
        const scope = _getTenantScope();
        const scopeKey = scope.hasTenant ? (scope.clinicId || 'guest') : 'legacy';
        let raw = null;
        try {
            raw = _readScopedItem('emr_patient_sessions');
        } catch (e) {
            return [];
        }
        if (_emrSessionsCache.scope === scopeKey && _emrSessionsCache.raw === raw && _emrSessionsCache.data) {
            return _emrSessionsCache.data;
        }
        let data = [];
        try {
            data = JSON.parse(raw || '[]');
        } catch (e) {
            data = [];
        }
        _emrSessionsCache = { scope: scopeKey, raw, data };
        return data;
    }

    function _resetComboBannerState() {
        _emrSessionsCache = { scope: null, raw: null, data: null };
        _comboFbSyncCache = { pid: null, ts: 0, clinicId: null };
        try {
            const banner = document.getElementById('amblyopia-combo-banner');
            if (banner) banner.style.display = 'none';
        } catch (e) { /* ignore */ }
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
        const patientId = _readCurrentPatientId();
        if (!patientId || !window.__currentExam) {
            banner.style.display = 'none';
            return;
        }

        // Bước 1: Tính trạng thái banner từ dữ liệu local (namespace theo clinicId)
        const localPool = _buildComboPool(patientId, getEmrPatientSessions());
        const localState = _computeComboBannerState([localPool]);

        // [FIX "TOGGLE LẠI MỜI TEST"] Khi local CHƯA có mốc combo (rỗng hoặc
        // mới đổi máy), KHÔNG render trạng thái "mời" ngay — vì Firebase có thể
        // còn lịch sử (F5 đọc được "ngày X/10" trong khi toggle không). Phải
        // chờ `_syncComboBannerFromFirebase` (async) trả về rồi mới render.
        if (localState.lastTestTime === null || localState.comboTestTypesFound.size < 4) {
            // Chỉ fallback Firestore khi đã đăng nhập phòng khám & cloudEmr === true.
            // Khách / tắt cloudEmr / offline → hiện trạng thái local ngay.
            const scope = _getTenantScope();
            if (!window.db || !_cloudEmrAllowed(scope)) {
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
        const patientId = _readCurrentPatientId();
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
            const scope = _getTenantScope();
            if (!pid || !window.db || !_cloudEmrAllowed(scope)) {
                // Không có Firebase / khách / tắt cloudEmr → giữ trạng thái local
                if (fallbackLocalState) renderComboBannerState(fallbackLocalState);
                return;
            }
            const now = Date.now();
            const scopeClinic = scope.hasTenant ? (scope.clinicId || 'guest') : 'legacy';
            if (_comboFbSyncCache.pid === pid && _comboFbSyncCache.clinicId === scopeClinic &&
                now - _comboFbSyncCache.ts < 60000) {
                // Trong 60s gần nhất: nếu đã cache và cache đó CÓ kết quả (đã từng
                // render Firebase) thì không làm gì. Nếu cache chỉ là lần đầu (local
                // mời) mà chưa từng render từ Firebase → render lại cùng fallback.
                // Đơn giản: tôn trọng cache — bỏ qua (tránh query lặp).
                return;
            }
            _comboFbSyncCache = { pid: pid, ts: now, clinicId: scopeClinic };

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

    /**
     * API nội bộ cho module chủ. `window.updateComboBanner` vẫn do module chủ
     * gán như trước — không đổi public API.
     */
    window.ComboBanner = {
        /**
         * Nhận hằng số của module chủ (một nguồn sự thật duy nhất).
         * @param {{comboGameName?: string, b7GamePrefix?: string}} [options]
         */
        create(options) {
            const opts = options || {};
            if (typeof opts.comboGameName === 'string' && opts.comboGameName) {
                COMBO_GAME_NAME = opts.comboGameName;
            }
            if (typeof opts.b7GamePrefix === 'string') {
                B7_GAME_PREFIX = opts.b7GamePrefix;
            }
        },

        /** Cập nhật banner (dùng chung cho mọi điểm gọi trong app). */
        update() {
            updateComboBanner();
        },

        /** Hủy cache RAM khi đăng xuất / đổi phòng khám (ADR-MT-05). */
        reset() {
            _resetComboBannerState();
        }
    };

    // Đổi phòng khám / đăng xuất → hủy cache banner, không dùng dữ liệu clinic A.
    try {
        const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
        if (ta && typeof ta.subscribe === 'function') {
            _comboTenantUnsub = ta.subscribe(function onTenantChange() {
                _resetComboBannerState();
            });
        }
    } catch (e) { /* ignore */ }
})();
