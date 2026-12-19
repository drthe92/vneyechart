/**
 * MaddoxGridModule — Module đo tiếp tuyến (Tangent Scale) cho thử nghiệm Que Maddox
 * 
 * Quy trình khám khép kín: Lobby -> Khám Xa (6m) -> Khám Gần (40cm) -> Tính AC/A
 * Vẽ điểm sáng trung tâm và lưới tọa độ lăng kính (Prism Diopter Grid) trên Canvas.
 * Bệnh nhân nhìn qua que Maddox và báo vị trí vạch sáng cắt ngang các con số
 * để đo độ lác (strabismus).
 * 
 * Sử dụng:
 *   const calibration = JSON.parse(localStorage.getItem('calibration'));
 *   const module = new MaddoxGridModule(calibration);
 *   module.start();
 *   // ...
 *   module.stop();
 */

const MADDOX_INTERACTIVE_SELECTOR = [
    'input', 'textarea', 'select', 'button', 'option', 'a[href]', 'summary',
    '[contenteditable=""]', '[contenteditable="true"]',
    '[role="button"]', '[role="textbox"]', '[role="combobox"]', '[role="slider"]',
    '[role="spinbutton"]', '[role="switch"]', '[role="checkbox"]', '[role="radio"]',
    '[role="menuitem"]', '[role="option"]'
].join(', ');

const MADDOX_MODAL_SELECTOR = [
    '.exam-modal', '.modal-optimized', '.global-dialog-overlay', '.cc-modal-overlay',
    '.calib-modal-overlay', '.remote-modal-overlay', '.okn-warning-overlay',
    '.vt-dialog-overlay', '#global-result-modal', 'dialog[open]', '[aria-modal="true"]'
].join(', ');

/** Trả về nhãn hiển thị khoảng cách hiện tại (mm → m/cm). */
function getMaddoxDistanceLabels(mm) {
    const value = Number(mm) || 0;
    const isFar = value >= 1000;
    const meters = Math.round((value / 1000) * 10) / 10;
    const cm = Math.round(value / 10);
    return {
        isFar,
        short: isFar ? `Xa ${meters}m` : `Gần ${cm}cm`,
        state: isFar ? `Đang đo: XA ${meters}m` : `Đang đo: GẦN ${cm}cm`,
    };
}

/** Phần tử tương tác (ô nhập / nút / control) không nhận Space đổi chế độ. */
function isMaddoxInteractiveTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
        tag === 'BUTTON' || tag === 'OPTION' || tag === 'SUMMARY') {
        return true;
    }
    if (el.isContentEditable) return true;
    if (typeof el.closest === 'function') {
        try { return !!el.closest(MADDOX_INTERACTIVE_SELECTOR); } catch (e) { /* ignore */ }
    }
    return false;
}

class MaddoxGridModule {
    /**
     * Constructor — MaddoxGridModule
     *
     * Optical Calibration Contract (2026-08-17 Audit):
     *   calibration.pixelsPerMm  — Physical PPM from CreditCardCalibration
     *   calibration.viewingDistanceM — Default exam distance in meters
     *
     * Prism Diopter Formula:
     *   1 PD = 10mm × D(meters) at distance D
     *   1_PD_Pixel = 10 × D × PPM
     */
    constructor(calibrationData) {
        this.canvas = null;
        this.ctx = null;
        
        // Normalize calibration input: support both old (viewingDistanceCm)
        // and new (viewingDistanceM) formats for backward compatibility.
        const raw = calibrationData || {};
        const ppm = raw.pixelsPerMm || 3.78;
        const distM = raw.viewingDistanceM || (raw.viewingDistanceCm ? raw.viewingDistanceCm / 100 : 4);
        
        this.calibration = {
            pixelsPerMm: ppm,
            viewingDistanceM: distM
        };
        
        this.isRunning = false;
        this._animationFrameId = null;
        
        // ================================================================
        // INTERNAL STATE: Class-level properties for authoritative mode tracking
        // Using 'this.' ensures click handler always reads current state
        // ================================================================
        this.isFarMode = true;   // Default: Far vision mode (4m)
        this._hdValue = null;    // Far phoria (H_d) — Xa
        this._hnValue = null;    // Near phoria (H_n) — Gần
        
        // Layout components
        this.wrapper = null;
        this.sidebar = null;
        this.hud = null;
        
        // Current exam distance in MILLIMETERS (used by UI dropdowns)
        // Default: 4m far vision exam
        this.currentDistance = 4000; // mm (= 4m)
    }

    start() {
        if (this.isRunning) return;
        this.isRunning = true;
        this._buildLayout();
        this._bindEvents();
        
        // Task 3 Fix: Ẩn nút "Lưu Kết Quả" toàn cục của Zone 2 để tránh chồng chéo
        // với nút "LƯU KẾT QUẢ" trong HUD của Maddox Grid
        const globalSaveBtn = document.getElementById('btn-save-result');
        if (globalSaveBtn) {
            globalSaveBtn.style.display = 'none';
        }
        
        // Kích hoạt render lần đầu
        setTimeout(() => { this.resize(); }, 100);

        // Auto-focus ô IPD ngay khi module mở (dùng polling helper an toàn)
        this._startPollingFocus('maddox-ipd', '[MaddoxGrid] Đã auto-focus vào ô IPD', '[MaddoxGrid] Lỗi: Không tìm thấy ô IPD');

        this._renderLoop();
    }

    stop(userInitiated = false) {
        this.isRunning = false;
        
        // Task 3 Fix: Hiển thị lại nút "Lưu Kết Quả" toàn cục khi đóng Maddox Grid
        const globalSaveBtn = document.getElementById('btn-save-result');
        if (globalSaveBtn) {
            globalSaveBtn.style.display = '';
        }
        
        // Dọn dẹp global key listener
        if (this._globalKeyHandler) {
            window.removeEventListener('keydown', this._globalKeyHandler);
            this._globalKeyHandler = null;
        }
        if (this._spaceKeyHandler) {
            window.removeEventListener('keydown', this._spaceKeyHandler, true);
            this._spaceKeyHandler = null;
        }
        
        if (this.wrapper && this.wrapper.parentNode) {
            this.wrapper.parentNode.removeChild(this.wrapper);
        }
        window.removeEventListener('resize', this._resizeBound);
        if (this._animationFrameId) {
            cancelAnimationFrame(this._animationFrameId);
            this._animationFrameId = null;
        }
        
        // [FIX] Trước đây gọi window.loadTest('dashboard') — hàm không tồn tại
        // và 'dashboard' cũng không phải module hợp lệ → đóng Maddox để lại
        // màn hình trống. Phát event để main.js quay về bài test trước đó.
        if (userInitiated) {
            try {
                document.dispatchEvent(new CustomEvent('maddox:closed'));
            } catch (e) { /* ignore */ }
        }
    }

    resize() {
        if (!this.canvas || !this.wrapper) return;
        const container = this.canvas.parentElement;
        this.canvas.width = container.clientWidth;
        this.canvas.height = container.clientHeight;
    }

    _renderLoop() {
        if (!this.isRunning) return;
        this.render();
        this._animationFrameId = requestAnimationFrame(() => this._renderLoop());
    }

    /**
     * Xây dựng vỏ giao diện: canvas lưới đo phủ kín + panel điều khiển nổi
     * góc dưới-phải (không đổi kích thước/độ phân giải canvas).
     */
    _buildLayout() {
        // 1. Wrapper tràn viền đen tuyệt đối
        this.wrapper = document.createElement('div');
        // z-index: 40 — đủ cao để che nội dung display-board, nhưng thấp hơn sidebar menu
        // để menu có thể trượt lên đè trên nền đen của Maddox khi mở (~).
        this.wrapper.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: #000000; z-index: 40; overflow: hidden;';
        
        // 2. Canvas trải rộng 100% không gian
        // z-index: 10 — thấp hơn wrapper, pointer-events: auto chỉ trên canvas để bắt click vẽ lưới
        this.canvas = document.createElement('canvas');
        this.canvas.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 10; pointer-events: auto;';
        this.wrapper.appendChild(this.canvas);

        // HUD khoảng cách hiện tại (ngoài sidebar, vẫn hiện khi bảng ẩn).
        this.hud = document.createElement('div');
        this.hud.id = 'maddox-distance-hud';
        this.hud.className = 'mdx-hud';
        this.hud.setAttribute('data-test', 'maddox-distance-hud');
        this.hud.setAttribute('role', 'status');
        this.hud.setAttribute('aria-live', 'polite');
        this.wrapper.appendChild(this.hud);
        
        // 3. Panel điều khiển (Khuôn B tối — phòng khám tối, không chói)
        //    Chỉ là vỏ giao diện: canvas/lưới đo phía trên giữ nguyên.
        this.sidebar = document.createElement('aside');
        this.sidebar.id = 'maddox-panel';
        this.sidebar.className = 'mdx-panel';
        this.sidebar.setAttribute('aria-label', 'Bảng điều khiển Maddox');
        this.sidebar.setAttribute('data-test', 'maddox-panel');
        // Ẩn mặc định để không che lưới; nút hiện/ẩn nằm nổi góc dưới-phải.
        this.sidebar.hidden = true;
        this.sidebar.setAttribute('aria-hidden', 'true');
        this.sidebar.style.display = 'none';
        this.sidebar.style.bottom = '76px';

        this.sidebar.innerHTML = `
            <header class="mdx-head vt-hud--top">
                <h2 class="mdx-title">Maddox Grid</h2>
                <button type="button" id="btn-close-maddox" class="vt-btn vt-btn--ghost mdx-close"
                        aria-label="Đóng Maddox (ESC)">✕ ĐÓNG (ESC)</button>
            </header>
            <div class="mdx-statusbar">
                <p class="mdx-state" id="maddox-mode-state" data-test="maddox-mode-state">Đang đo: XA 4m</p>
            </div>
            <p class="mdx-hint">Bệnh nhân nhìn qua que Maddox, báo vạch sáng cắt số nào. Chạm lên lưới để ghi độ lác.</p>

            <section class="mdx-section">
                <h3 class="mdx-section__label">Khoảng cách khám</h3>
                <div class="mdx-row">
                    <select id="sel-far-dist" class="mdx-select" tabindex="2" aria-label="Khoảng cách nhìn xa">
                        <option value="400" selected>Xa (4m)</option>
                        <option value="500">Xa (5m)</option>
                        <option value="600">Xa (6m)</option>
                        <option value="300">Xa (3m)</option>
                    </select>
                    <button type="button" id="btn-mode-far" class="vt-btn mdx-mode-btn" tabindex="2" aria-pressed="true">Lưới xa</button>
                </div>
                <div class="mdx-row">
                    <select id="sel-near-dist" class="mdx-select" tabindex="4" aria-label="Khoảng cách nhìn gần">
                        <option value="40">Gần (40cm)</option>
                        <option value="30">Gần (30cm)</option>
                        <option value="50">Gần (50cm)</option>
                        <option value="60">Gần (60cm)</option>
                    </select>
                    <button type="button" id="btn-mode-near" class="vt-btn mdx-mode-btn" tabindex="4" aria-pressed="false">Lưới gần</button>
                </div>
            </section>

            <section class="mdx-section">
                <h3 class="mdx-section__label">Số đo</h3>
                <div class="mdx-grid3">
                    <label class="mdx-field">
                        <span class="mdx-field__label">IPD (mm)</span>
                        <input type="number" id="maddox-ipd" class="mdx-input" tabindex="1">
                    </label>
                    <label class="mdx-field">
                        <span class="mdx-field__label">H<sub>d</sub> xa (Δ)</span>
                        <input type="number" step="0.5" id="maddox-hd" class="mdx-input" tabindex="3">
                    </label>
                    <label class="mdx-field">
                        <span class="mdx-field__label">H<sub>n</sub> gần (Δ)</span>
                        <input type="number" step="0.5" id="maddox-hn" class="mdx-input" tabindex="5">
                    </label>
                </div>
                <p class="mdx-sign">Eso (+), Exo (−)</p>
            </section>

            <section class="mdx-section">
                <h3 class="mdx-section__label">AC/A</h3>
                <p class="mdx-formula">AC/A = IPD(cm) + (H<sub>n</sub> − H<sub>d</sub>)/ΔD<br>ΔD = 1/gần − 1/xa</p>
                <div class="mdx-result">
                    <span class="mdx-result__label">Kết quả</span>
                    <span id="maddox-aca-result" class="mdx-result__value">--</span>
                </div>
                <p id="maddox-aca-interp" class="mdx-interp" hidden></p>
            </section>

            <div class="mdx-actions vt-hud-bottom">
                <div class="vt-hud-bottom__actions">
                    <button type="button" id="btn-submit-maddox" class="vt-btn vt-btn--save" tabindex="6">LƯU KẾT QUẢ</button>
                    <a class="vt-btn vt-btn--ghost vt-hud-bottom__docs mdx-doc-link" href="/docs/maddox_grid.html"
                       target="_blank" rel="noopener" data-test="maddox-doc-link">📖 Hướng dẫn</a>
                </div>
                <p class="mdx-status" id="maddox-status" role="status" aria-live="polite"></p>
                <div class="vt-hud-bottom__foot">
                    <p class="vt-hud-bottom__hint">S lưu kết quả · ESC đóng bài</p>
                </div>
                <p class="mdx-kbd">ESC: đóng bài</p>
            </div>
        `;

        this.wrapper.appendChild(this.sidebar);

        // Nút hiện/ẩn bảng nổi góc dưới-phải, ngoài sidebar để khi ẩn
        // không còn khối nào che lưới đo.
        this.panelToggle = document.createElement('button');
        this.panelToggle.type = 'button';
        this.panelToggle.id = 'btn-toggle-maddox-panel';
        this.panelToggle.className = 'vt-btn vt-btn--ghost mdx-toggle';
        this.panelToggle.setAttribute('data-test', 'maddox-panel-toggle');
        this.panelToggle.setAttribute('aria-controls', 'maddox-panel');
        this.panelToggle.setAttribute('aria-expanded', 'false');
        this.panelToggle.textContent = 'Hiện bảng';
        this.panelToggle.style.cssText = 'position: absolute; right: 16px; bottom: 16px; z-index: var(--z-hud, 20); min-height: 44px; background: var(--vt-dark-surface, #1e293b); border-color: var(--vt-dark-border, #334155); color: var(--vt-dark-text, #f1f5f9); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);';
        this.wrapper.appendChild(this.panelToggle);

        // Phải tìm trong sidebar vừa dựng (chưa gắn vào document nên
        // getElementById không thấy).
        const closeBtn = this.sidebar.querySelector('#btn-close-maddox');
        if (closeBtn) closeBtn.onclick = () => this.stop(true);

        this.panelToggle.onclick = () => this._setPanelVisible(!!this.sidebar.hidden);
        this._setPanelVisible(false);

        const parent = document.getElementById('display-board') || document.body;
        parent.appendChild(this.wrapper);
        
        this.ctx = this.canvas.getContext('2d');
        this._applyModeUI();
        this._bindEvents();
        
        setTimeout(() => { this.resize(); }, 100);
    }

    /**
     * Hiện/ẩn vỏ sidebar. Không đụng canvas/lưới/công thức.
     */
    _setPanelVisible(visible) {
        if (!this.sidebar) return;
        this.sidebar.hidden = !visible;
        this.sidebar.style.display = visible ? '' : 'none';
        this.sidebar.setAttribute('aria-hidden', String(!visible));
        if (this.panelToggle) {
            this.panelToggle.textContent = visible ? 'Ẩn bảng' : 'Hiện bảng';
            this.panelToggle.setAttribute('aria-expanded', String(visible));
            this.panelToggle.setAttribute(
                'aria-label',
                visible ? 'Ẩn bảng điều khiển Maddox' : 'Hiện bảng điều khiển Maddox'
            );
        }
        if (!visible && document.activeElement && this.sidebar.contains(document.activeElement) && this.panelToggle) {
            this.panelToggle.focus();
        }
    }

    /**
     * Đồng bộ trạng thái hiển thị của chế độ đo (chỉ vỏ giao diện).
     * KHÔNG đọc/ghi isFarMode hay currentDistance — hai biến đó vẫn do
     * handler nút bấm quyết định như trước.
     */
    _applyModeUI() {
        const farBtn = document.getElementById('btn-mode-far');
        const nearBtn = document.getElementById('btn-mode-near');
        if (farBtn) farBtn.setAttribute('aria-pressed', String(this.isFarMode));
        if (nearBtn) nearBtn.setAttribute('aria-pressed', String(!this.isFarMode));

        const labels = getMaddoxDistanceLabels(this.currentDistance);
        const stateEl = document.getElementById('maddox-mode-state');
        if (stateEl) stateEl.textContent = labels.state;
        const hudEl = this.hud || document.getElementById('maddox-distance-hud');
        if (hudEl) {
            hudEl.textContent = `Khoảng cách: ${labels.short} · Space đổi xa/gần`;
            hudEl.setAttribute('data-mode', labels.isFar ? 'far' : 'near');
        }
    }

    /** Chuyển nhanh xa/gần bằng Space (không mở sidebar, không chạm lưới/công thức). */
    _toggleModeByKey() {
        if (this.isFarMode) {
            const nearSel = document.getElementById('sel-near-dist');
            const nearCm = parseInt(nearSel?.value, 10) || 40;
            this.isFarMode = false;
            this.currentDistance = nearCm * 10;
        } else {
            const farSel = document.getElementById('sel-far-dist');
            const farCm = parseInt(farSel?.value, 10) || 400;
            this.isFarMode = true;
            this.currentDistance = farCm * 10;
        }
        this._applyModeUI();
        this.render();
    }

    /** Có modal đang mở thật sự (bỏ qua node ẩn). */
    _hasVisibleModal() {
        if (typeof document === 'undefined' || !document.querySelectorAll) return false;
        const nodes = document.querySelectorAll(MADDOX_MODAL_SELECTOR);
        for (const el of nodes) {
            if (!el || el.hidden) continue;
            if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') continue;
            let style = null;
            try {
                style = (typeof window !== 'undefined' && window.getComputedStyle)
                    ? window.getComputedStyle(el)
                    : null;
            } catch (e) { /* ignore */ }
            if (!style || (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0')) {
                return true;
            }
        }
        return false;
    }

    /** Space có bị chặn bởi focus nhập liệu/modal/nút/menu không. */
    _shouldIgnoreSpaceEvent(e) {
        if (!this.isRunning || !e) return true;
        if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return true;
        const isSpace = e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar';
        if (!isSpace) return true;

        const sidebarMenu = document.getElementById('sidebar');
        if (sidebarMenu && sidebarMenu.classList &&
            !sidebarMenu.classList.contains('sidebar-hidden')) {
            return true;
        }
        const menuClosed = !!(sidebarMenu && sidebarMenu.classList &&
            sidebarMenu.classList.contains('sidebar-hidden'));
        const inClosedMenu = (el) => !!(menuClosed && el && typeof el.closest === 'function' &&
            el.closest('#sidebar'));

        const target = e.target;
        if (!inClosedMenu(target) && isMaddoxInteractiveTarget(target)) return true;
        const active = document.activeElement;
        if (active && active !== target && !inClosedMenu(active) && isMaddoxInteractiveTarget(active)) {
            return true;
        }
        if (this._hasVisibleModal()) return true;
        return false;
    }

    /** Xử lý phím Space: chỉ đổi xa/gần khi không bị chặn. */
    _handleSpaceKey(e) {
        if (this._shouldIgnoreSpaceEvent(e)) return false;
        e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        this._toggleModeByKey();
        return true;
    }

    /**
     * TASK 8 FIX: Bulletproof Auto-Focus với Polling Mechanism
     * Lặp truy vấn DOM mỗi 100ms để đảm bảo element tồn tại thật sự rồi mới focus.
     *
     * @param {string} targetId - ID của thẻ input cần focus (maddox-hd hoặc maddox-hn)
     * @param {string} successLog - Message log khi focus thành công
     * @param {string} errorLog - Message log khi timeout không tìm thấy element
     * @private
     */
    _startPollingFocus(targetId, successLog, errorLog) {
        let attempts = 0;
        const maxAttempts = 10; // Timeout sau 1 giây (10 * 100ms)
        const pollInterval = 100;

        const tryFocus = setInterval(() => {
            attempts++;
            const targetInput = document.getElementById(targetId);

            if (targetInput) {
                clearInterval(tryFocus);
                // Sidebar ẩn mặc định: không focus ô nằm trong panel ẩn,
                // và không báo lỗi vì ô vẫn tồn tại trong DOM.
                const panelHidden = !!(this.sidebar && this.sidebar.hidden);
                const inputHidden = targetInput.offsetParent === null;
                if (!panelHidden && !inputHidden) {
                    window.requestAnimationFrame(() => {
                        if (this.isRunning) targetInput.focus();
                    });
                }
                return;
            }

            if (attempts >= maxAttempts) {
                clearInterval(tryFocus);
                console.error(errorLog);
            }
        }, pollInterval);
    }

    /**
     * Quản lý sự kiện: click canvas, chuyển mode, submit form
     */
    _bindEvents() {
        // KEYBOARD ISOLATION (Task 2 Fix):
        // Chỉ chặn stopPropagation cho các phím INPUT thực sự trong sidebar
        // (Tab navigation, Enter submit, số nhập IPD/Hd/Hn).
        // KHÔNG chặn các phím hệ thống: ~, ESC, H, P, R, Tab (để UniversalInput xử lý).
        this.sidebar.addEventListener('keydown', (e) => {
            const systemKeys = ['Escape', '~', '`', 'Tab', 'Home', 'ContextMenu', 'h', 'H', 'p', 'P', 'r', 'R'];
            if (systemKeys.includes(e.key)) {
                // Không gọi stopPropagation — để sự kiện lọt lên UniversalInput
                return;
            }
            // Chỉ ngăn input field keys (số, enter, arrow) lọt ra ngoài
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
                e.stopPropagation();
            }
        });
        
        // Phím tắt toàn cục (chỉ ESC)
        this._globalKeyHandler = (e) => {
            // Bỏ qua các event do code tự phát ra (tránh lặp vô hạn)
            if (!e.isTrusted) return;

            if (e.key === 'Escape' && this.isRunning) {
                // ESC là thao tác của người dùng: đóng đúng luồng như nút ĐÓNG
                // để main.js quay về bài trước (trước đây để màn hình trống).
                this.stop(true);
            }
            // KHÔNG xử lý Tab ở đây — để UniversalInput (controller.js) quản lý
        };
        window.addEventListener('keydown', this._globalKeyHandler);

        // Space đổi xa/gần ở capture phase (trước UniversalInput SHUFFLE).
        // Chỉ xử lý khi không focus input/modal/nút và menu đóng.
        if (!this._spaceKeyHandler) {
            this._spaceKeyHandler = (e) => { this._handleSpaceKey(e); };
            window.addEventListener('keydown', this._spaceKeyHandler, true);
        }
        
        // Xử lý Click trên Canvas để ghi nhận độ lác
        // SỬ DỤNG this.isFarMode (class-level) thay vì local closure variable
        // để đảm bảo click handler luôn đọc trạng thái MỚI NHẤT
        this._clickHandler = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const clickY = e.clientY - rect.top;
            
            const cx = this.canvas.width / 2;
            
            // ================================================================
            // OPTICAL FORMULA (Audit Fix 2026-08-17):
            // 1 PD = 10mm × D(meters) at distance D
            // Pixel conversion: 1_PD_Pixel = 10 × D × PPM
            //
            // this.currentDistance is stored in MILLIMETERS.
            // distMeters = currentDistance / 1000
            // 1_PD_Pixel = 10 × (currentDistance/1000) × PPM
            //            = (currentDistance/100) × PPM
            // ================================================================
            const distMeters = this.currentDistance / 1000;
            const ppm = this.calibration.pixelsPerMm || 3.78;
            const pixelsPerPrism = 10 * distMeters * ppm;
            
            const dx = clickX - cx;
            // Nội suy (Quy ước: Lệch phải -> Đó là Eso (+), Mắt Phải đặt Maddox)
            const prismValue = Math.round((dx / pixelsPerPrism) * 2) / 2;
            
            // RẼ NHÁNH RÕ RÀNG: Sử dụng class-level this.isFarMode
            if (this.isFarMode) {
                // CHỈ xử lý cho Lưới Xa — KHÔNG ảnh hưởng H_n
                const hdInput = document.getElementById('maddox-hd');
                if (hdInput) hdInput.value = prismValue;
                this._hdValue = prismValue;
            } else {
                // CHỈ xử lý cho Lưới Gần — KHÔNG ảnh hưởng H_d
                const hnInput = document.getElementById('maddox-hn');
                if (hnInput) hnInput.value = prismValue;
                this._hnValue = prismValue;
            }
            this._showClickFeedback(clickX, clickY, prismValue);
        };
        this.canvas.addEventListener('click', this._clickHandler);
        
        // Bind resize handler để remove later
        this._resizeBound = this.resize.bind(this);
        window.addEventListener('resize', this._resizeBound);

        // Nút chuyển chế độ Xa — cập nhật class-level this.isFarMode
        document.getElementById('btn-mode-far').onclick = () => {
            this.isFarMode = true;
            // Dropdown value is in cm (600 = 6m), convert to mm internally
            this.currentDistance = parseInt(document.getElementById('sel-far-dist').value) * 10;
            
            this._applyModeUI();
            
            this.render();
            
            // TASK 8 FIX: Bulletproof Auto-Focus với Polling Mechanism
            // Thay vì setTimeout mù quáng, polling kiểm tra DOM tồn tại thật sự rồi mới focus
            this._startPollingFocus('maddox-hd', '[MaddoxGrid] Đã ép focus thành công vào ô H_d (Xa)', '[MaddoxGrid] LỖI: Không tìm thấy ID maddox-hd để focus!');
        };
        
        // Nút chuyển chế độ Gần — cập nhật class-level this.isFarMode
        document.getElementById('btn-mode-near').onclick = () => {
            this.isFarMode = false;
            // Dropdown value is in cm (40 = 40cm), convert to mm internally
            this.currentDistance = parseInt(document.getElementById('sel-near-dist').value) * 10;
            
            this._applyModeUI();
            
            this.render();
            
            // TASK 8 FIX: Bulletproof Auto-Focus với Polling Mechanism
            this._startPollingFocus('maddox-hn', '[MaddoxGrid] Đã ép focus thành công vào ô H_n (Gần)', '[MaddoxGrid] LỖI: Không tìm thấy ID maddox-hn để focus!');
        };
        
        // TASK 5 FIX: Đảm bảo nút "Bật Lưới Xa" và "Bật Lưới Gần" nhận phím Enter
        // e.preventDefault() ngăn trình duyệt giữ focus ở nút bấm sau khi click
        document.getElementById('btn-mode-far').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault(); // Khóa hành vi mặc định —防止 focus giật lại nút
                e.target.click();
            }
        });
        document.getElementById('btn-mode-near').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault(); // Khóa hành vi mặc định —防止 focus giật lại nút
                e.target.click();
            }
        });
        
        // Auto-update khi đổi select box
        document.getElementById('sel-far-dist').onchange = () => {
            if (this.isFarMode) document.getElementById('btn-mode-far').click();
        };
        document.getElementById('sel-near-dist').onchange = () => {
            if (!this.isFarMode) document.getElementById('btn-mode-near').click();
        };

        // ================================================================
        // TASK: ISOLATE H_d AND H_n INPUT FIELDS
        // Attach independent input listeners to prevent cross-contamination.
        // Each field updates ONLY its own internal state — no shared refs.
        // ================================================================
        const hdInput = document.getElementById('maddox-hd');
        const hnInput = document.getElementById('maddox-hn');

        // H_d (Xa/Far) — chỉ cập nhật state cho H_d
        if (hdInput) {
            hdInput.addEventListener('input', (e) => {
                // Chỉ cho phép số hợp lệ, loại bỏ ký tự lạ
                let val = e.target.value;
                // Cho phép dấu trừ, dấu thập phân, số
                if (!/^[-+]?[0-9]*\.?[0-9]*$/.test(val)) {
                    e.target.value = val.replace(/[^0-9.\-+]/g, '');
                }
                // State nội bộ riêng cho H_d — 0 là giá trị hợp lệ (không lệch).
                const hdNum = parseFloat(e.target.value);
                this._hdValue = isNaN(hdNum) ? null : hdNum;
            });
        }

        // H_n (Gần/Near) — chỉ cập nhật state cho H_n, ĐỘC LẬP với H_d
        if (hnInput) {
            hnInput.addEventListener('input', (e) => {
                // Chỉ cho phép số hợp lệ, loại bỏ ký tự lạ
                let val = e.target.value;
                // Cho phép dấu trừ, dấu thập phân, số
                if (!/^[-+]?[0-9]*\.?[0-9]*$/.test(val)) {
                    e.target.value = val.replace(/[^0-9.\-+]/g, '');
                }
                // State nội bộ riêng cho H_n — TÁCH BIỆT hoàn toàn với H_d.
                // 0 là giá trị hợp lệ (không lệch).
                const hnNum = parseFloat(e.target.value);
                this._hnValue = isNaN(hnNum) ? null : hnNum;
            });
        }

        // Nút Lưu và Tính toán AC/A
        // SỬ DỤNG internal state (this._hdValue, this._hnValue) làm nguồn chính
        // để đảm bảo H_d và H_n hoạt động ĐỘC LẬP, không bị cross-contamination
        document.getElementById('btn-submit-maddox').onclick = () => {
            const ipd_mm = parseFloat(document.getElementById('maddox-ipd').value);
            
            // Ưu tiên internal state, fallback về DOM value nếu chưa có.
            // Lưu ý: state có thể là null lúc mới mở; khi đó phải đọc DOM,
            // nếu không phép tính dùng null → 0 và bỏ qua số bác sĩ đã nhập.
            const hdState = this._hdValue;
            const hnState = this._hnValue;
            const hd = (hdState !== undefined && hdState !== null && !isNaN(hdState))
                ? hdState
                : parseFloat(document.getElementById('maddox-hd').value);
            const hn = (hnState !== undefined && hnState !== null && !isNaN(hnState))
                ? hnState
                : parseFloat(document.getElementById('maddox-hn').value);
            
            // Dropdown values: far = meters × 100 (600 = 6m), near = cm (40 = 40cm)
            const farDistMeters = parseInt(document.getElementById('sel-far-dist').value) / 100;
            const nearDistMeters = parseInt(document.getElementById('sel-near-dist').value) / 100;
            
            if (!ipd_mm || isNaN(hd) || isNaN(hn)) {
                if (typeof window.showGlobalDialog === 'function') {
                    window.showGlobalDialog("Vui lòng nhập đủ IPD, H_d và H_n", { title: 'Thiếu thông số', type: 'warning' });
                } else {
                    alert("Vui lòng nhập đủ IPD, H_d và H_n");
                }
                return;
            }
            
            // Accommodation demand in Diopters: D = 1/distance(m)
            const dFar = 1 / farDistMeters;
            const dNear = 1 / nearDistMeters;
            const deltaD = dNear - dFar;
            
            if (deltaD === 0) {
                if (typeof window.showGlobalDialog === 'function') {
                    window.showGlobalDialog("Khoảng cách xa và gần không được trùng nhau", { title: 'Cảnh báo', type: 'warning' });
                } else {
                    alert("Khoảng cách xa và gần không được trùng nhau");
                }
                return;
            }
            
            // AC/A Ratio formula:
            // AC/A = IPD(cm) + (Near Phoria - Far Phoria) / ΔDiopter
            const ipd_cm = ipd_mm / 10;
            const aca = ipd_cm + ((hn - hd) / deltaD);
            const acaRounded = Math.round(aca * 10) / 10;
            
            document.getElementById('maddox-aca-result').innerText = `${acaRounded} Δ/D`;

            // Nhãn đánh giá AC/A (ngưỡng tham chiếu 3–5 Δ/D; 5–6 giới hạn trên)
            // Nội dung nhận định giữ nguyên từng chữ; chỉ đổi cách tô màu sang data-tone.
            let acaInterp;
            let acaTone;
            if (acaRounded < 3) {
                acaInterp = 'AC/A Thấp (< 3:1) — gợi ý Thiểu năng hội tụ nếu Exo gần cao';
                acaTone = 'danger';
            } else if (acaRounded > 6) {
                acaInterp = 'AC/A Cao (> 6:1) — gợi ý Hội tụ quá mức nếu Eso gần cao';
                acaTone = 'danger';
            } else if (acaRounded > 5) {
                acaInterp = 'AC/A giới hạn trên (5–6:1) — theo dõi';
                acaTone = 'warning';
            } else {
                acaInterp = 'AC/A Bình thường (3:1 – 5:1 Δ/D)';
                acaTone = 'normal';
            }
            const interpEl = document.getElementById('maddox-aca-interp');
            if (interpEl) {
                interpEl.hidden = false;
                interpEl.dataset.tone = acaTone;
                interpEl.textContent = acaInterp;
            }
            
            // Phát sự kiện lưu tương thích EMR Core (Omni-Payload)
            // Lưu khoảng cách chuẩn hóa: farDistM (mét), nearDistCm (cm)
            const farDistCm = farDistMeters * 100;
            const nearDistCm = nearDistMeters * 100;
            
            const eventData = {
                testId: 'maddox-grid',
                id: 'maddox-grid',
                name: 'AC/A (via Maddox Heterophoria)',
                gameName: 'AC/A (via Maddox Heterophoria)',
                result: `AC/A: ${acaRounded} Δ/D`,
                clinical_metrics: {
                    acaRatio: acaRounded,
                    acaInterpretation: acaInterp,
                    ipd: ipd_mm,
                    phoriaDist: hd,
                    phoriaNear: hn,
                    farDistM: farDistMeters,
                    nearDistM: nearDistMeters,
                    farDistCm: farDistCm,
                    nearDistCm: nearDistCm
                },
                testName: 'AC/A (via Maddox Heterophoria)',
                results: {
                    phoriaDist: hd,
                    phoriaNear: hn,
                    acaRatio: acaRounded,
                    ipd: ipd_mm,
                    farDistM: farDistMeters,
                    nearDistM: nearDistMeters,
                    farDistCm,
                    nearDistCm
                }
            };
            
            // Dispatch cả window và document để tương thích chéo EMR
            window.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: eventData }));
            document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: eventData }));
            
            // Phản hồi UI: chỉ báo "đã lưu" khi thật sự có phiên khám.
            // Chưa mở phiên thì số đo vẫn nằm trên màn hình và trạng thái nói rõ
            // (không báo lưu giả); payload EMR phía trên không đổi.
            const hasExamSession = typeof window !== 'undefined' && !!window.__currentExam;
            const statusEl = document.getElementById('maddox-status');
            if (statusEl) {
                statusEl.dataset.tone = hasExamSession ? 'ok' : 'warning';
                statusEl.textContent = hasExamSession
                    ? `Đã ghi AC/A ${acaRounded} Δ/D vào hồ sơ.`
                    : 'Chưa mở phiên khám — số đo vẫn giữ trên màn hình.';
            }
            const btn = document.getElementById('btn-submit-maddox');
            if (btn && hasExamSession) {
                btn.classList.add('is-saved');
                btn.textContent = 'ĐÃ LƯU KẾT QUẢ ✓';
                setTimeout(() => {
                    btn.classList.remove('is-saved');
                    btn.textContent = 'LƯU KẾT QUẢ';
                }, 2000);
            }
        };
    }

    /**
     * Vẽ điểm sáng trung tâm và lưới tọa độ lăng kính
     */
    render() {
        if (!this.ctx || !this.canvas?.width) return;
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const cx = w / 2;
        const cy = h / 2;

        // Nền đen tuyệt đối để điểm sáng nổi bật
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, w, h);

        // ================================================================
        // OPTICAL FORMULA (Audit Fix 2026-08-17):
        // 1 Prism Diopter (PD) = Lệch 10mm ở khoảng cách 1 mét
        // Tại khoảng cách D mét: 1 PD = 10 × D (mm)
        // Quy đổi sang pixel màn hình: 1_PD_Pixel = 10 × D × PPM
        //
        // this.currentDistance lưu trong MILLIMETERS
        // distMeters = currentDistance / 1000
        // 1_PD_Pixel = 10 × (currentDistance/1000) × PPM
        // ================================================================
        const distMeters = this.currentDistance / 1000;
        const ppm = this.calibration.pixelsPerMm || 3.78;
        const pixelsPerPrism = 10 * distMeters * ppm;

        // Vẽ lưới và số (Màu đỏ sẫm để không lóa)
        ctx.strokeStyle = '#ef4444';
        ctx.fillStyle = '#ef4444';
        ctx.font = '16px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 1;

        // Trục X (Đo lác ngang) & Trục Y (Đo lác đứng)
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(w, cy);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, h);
        ctx.stroke();

        // Vạch chia độ (Tick marks) — mỗi vạch = 1 PD
        const maxPrismsX = Math.floor(cx / pixelsPerPrism);
        const maxPrismsY = Math.floor(cy / pixelsPerPrism);
        const maxPrisms = Math.max(maxPrismsX, maxPrismsY);

        for (let i = 1; i <= maxPrisms; i++) {
            const offset = i * pixelsPerPrism;

            // Vạch trục X
            if (i <= maxPrismsX) {
                ctx.beginPath();
                ctx.moveTo(cx + offset, cy - 10);
                ctx.lineTo(cx + offset, cy + 10);
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(cx - offset, cy - 10);
                ctx.lineTo(cx - offset, cy + 10);
                ctx.stroke();

                // Chỉ in số chẵn để chống rối mắt
                if (i % 2 === 0) {
                    ctx.fillText(i.toString(), cx + offset, cy + 25);
                    ctx.fillText(i.toString(), cx - offset, cy + 25);
                }
            }

            // Vạch trục Y
            if (i <= maxPrismsY) {
                ctx.beginPath();
                ctx.moveTo(cx - 10, cy + offset);
                ctx.lineTo(cx + 10, cy + offset);
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(cx - 10, cy - offset);
                ctx.lineTo(cx + 10, cy - offset);
                ctx.stroke();

                if (i % 2 === 0) {
                    ctx.fillText(i.toString(), cx + 25, cy + offset);
                    ctx.fillText(i.toString(), cx + 25, cy - offset);
                }
            }
        }

        // Hiển thị khoảng cách hiện tại (tính từ mm sang m)
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 14px Arial';
        const distDisplayM = Math.round(distMeters * 10) / 10;
        const distanceLabel = distMeters >= 1 ? `NHÌN XA (${distDisplayM}m)` : `NHÌN GẦN (${Math.round(distMeters * 100)}cm)`;
        ctx.fillText(distanceLabel, cx, 20);

        // Vẽ nguồn sáng trung tâm (Kích thước động theo khoảng cách khám)
        const isFar = distMeters >= 1; // Nội suy: Xa (>=1m) vs Gần (<1m)
        const outerRadius = isFar ? 11 : 6;
        const innerRadius = isFar ? 5 : 2;
        const blurAmount = isFar ? 30 : 12;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = blurAmount;
        ctx.fill();
        
        // Bồi thêm lớp lõi tâm điểm
        ctx.beginPath();
        ctx.arc(cx, cy, innerRadius, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
    }

    /**
     * Hiển thị visual feedback tại điểm click
     */
    _showClickFeedback(x, y, value) {
        const ctx = this.ctx;
        ctx.save();
        ctx.fillStyle = '#4ade80'; // Xanh lá báo thành công
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.font = 'bold 16px Arial';
        ctx.fillText(`${value > 0 ? '+' : ''}${value} Δ`, x, y - 15);
        ctx.restore();
        
        // Xóa feedback sau 1 giây bằng cách render lại grid
        setTimeout(() => {
            if (this.isRunning) this.render();
        }, 1000);
    }

    /**
     * Cập nhật dữ liệu hiệu chuẩn động
     */
    updateCalibration(calibrationData) {
        this.calibration = { ...this.calibration, ...calibrationData };
    }
}

// ES Module named export (for import { MaddoxGridModule } from '...')
export {
    MaddoxGridModule,
    getMaddoxDistanceLabels,
    isMaddoxInteractiveTarget,
};

// Fallback for non-ESM environments
if (typeof window !== 'undefined') {
    window.MaddoxGridModule = MaddoxGridModule;
}
