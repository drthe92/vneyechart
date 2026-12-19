/**
 * schober_test.js — Schober Test for Heterophoria (Latent Strabismus)
 *
 * Thuật toán: Nền Trắng - Trừ Màu (Subtractive Color)
 * - Nền: Trắng (#FFFFFF) để tương thích màn hình phổ thông.
 * - Cô lập thị giác: ẩn toàn bộ khung điều khiển khi đo (chống định thị ngoại vi).
 * - Kính Đỏ (Mắt Phải) nhìn mục tiêu Lục lam (#66FFFF).
 * - Kính Xanh (Mắt Trái) nhìn mục tiêu Đỏ (#FF6666).
 *
 * Tính toán Lăng kính (Prism Diopter):
 * Δ = Displacement (cm) / Distance (m)
 *
 * Module id = 'schober-heterophoria'
 *
 * Wave 3 / Bước 2 — vỏ giao diện theo ngôn ngữ thiết kế Đợt 0–2 (Khuôn B):
 * stage quang học (canvas) + sidepanel điều khiển, nút ≥ 44×44 px, trạng thái
 * bằng chữ. BẤT BIẾN: màu anaglyph (window.__anaglyphColors), hình học vòng
 * tròn/chữ thập, công thức px→Δ, payload `visionTestCompleted` (test_type /
 * clinical_metrics) và giao thức Remote KHÔNG đổi.
 */

import { getValidPxPerMm } from '../js/calibration.js';
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

/**
 * Dynamic color getters for anaglyph tests.
 * Uses window.__anaglyphColors if available, falls back to clinical defaults.
 */
function getTargetRightEyeColor() {
    return (window.__anaglyphColors?.cyan || '#4DFFFF');
}

function getTargetLeftEyeColor() {
    return (window.__anaglyphColors?.red || '#FF4D4D');
}

const BG_COLOR = '#FFFFFF';

const CROSSHAIR_SIZE = 30;
const MOVEMENT_STEP = 1; // Độ phân giải dịch chuyển (1px)

/** Nhãn nút lưu (giữ nguyên nghĩa: chốt kết quả + phát payload EMR). */
const SAVE_LABEL = 'Lưu & gửi kết quả';

/** Chrome ngoài module bị ẩn khi đo: tránh định thị ngoại vi và bấm nhầm. */
const CHROME_SELECTOR = '#menu-toggle-btn, #distance-indicator';

// ================================================================
//  Schober Test Module
// ================================================================

const schoberTest = {
  id: 'schober-heterophoria',
  label: 'Schober Test (Độ lác ẩn)',
  customControls: true,
  steps: ['test'],

  _canvas: null,
  _ctx: null,

  _offsetX: 0,
  _offsetY: 0,
  _centerX: 0,
  _centerY: 0,
  _canvasWidth: 0,
  _canvasHeight: 0,

  _isLocked: false,
  _isInverted: false, // false: Mắt Trái định thị. true: Mắt Phải định thị.
  _testActive: false, // Trạng thái ẩn HUD để đo lường
  _savedToSession: false,

  _boundKeydown: null,
  _boundResize: null,
  _boundWarnKeydown: null,
  _sessionStartedHandler: null,

  /** Cự ly khám đang áp dụng (m). Không đổi công thức quy đổi px→Δ. */
  _getDistanceM() {
    const cal = window.__calibrator;
    return (cal && cal.distanceM > 0) ? cal.distanceM : 3.0;
  },

  _initDOM() {
    const board = document.getElementById('display-board');
    board.innerHTML = '';
    board.style.backgroundColor = BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    const distanceM = this._getDistanceM();

    const root = document.createElement('div');
    root.id = 'schober-root';
    root.className = 'vt-shell vt-shell--split sch-shell';
    root.setAttribute('data-test', 'schober-root');

    // --- Khuôn B: vùng đo quang học (trái) + sidepanel điều khiển (phải) ---
    root.innerHTML = `
      <div id="schober-canvas-container" class="vt-stage sch-stage" data-test="schober-stage">
        <canvas id="schober-canvas" class="sch-canvas"></canvas>
      </div>

      <aside id="schober-sidebar" class="vt-sidepanel sch-panel" aria-label="Bảng điều khiển Schober Test">
        <header class="sch-panel__head vt-hud--top">
          <h1 class="vt-hud__title sch-title">Schober Test (Lác ẩn)</h1>
          <span class="vt-hud__chip sch-distance" data-test="schober-distance">
            <span class="vt-hud__label">K/cách:</span>
            <span class="vt-hud__value" id="schober-distance-value">${distanceM}m</span>
          </span>
          <p class="sch-designation">
            Đeo kính ĐỎ mắt <strong>PHẢI</strong> · kính XANH mắt <strong>TRÁI</strong>
          </p>
        </header>

        <p class="sch-instruction">
          <strong>Quy trình:</strong> bấm “Bắt đầu test” để ẩn khung điều khiển (tránh định thị ngoại vi),
          rồi dùng phím mũi tên đưa <strong>chữ thập</strong> vào chính giữa <strong>vòng tròn</strong>.
          Bấm <kbd>Space</kbd> để đảo mắt định thị, <kbd>Enter</kbd> để chốt.
        </p>

        <div class="sch-eyes" role="group" aria-label="Vai trò hai mắt">
          <div class="sch-eye">
            <span class="sch-eye__label">Mắt định thị (Vòng tròn)</span>
            <strong id="schober-fixing-eye" class="sch-eye__value" data-test="schober-fixing-eye">MẮT TRÁI</strong>
          </div>
          <div class="sch-eye">
            <span class="sch-eye__label">Mắt đo lác (Chữ thập)</span>
            <strong id="schober-deviating-eye" class="sch-eye__value" data-test="schober-deviating-eye">MẮT PHẢI</strong>
          </div>
        </div>

        <section class="sch-results" aria-label="Kết quả đo lăng kính">
          <div class="sch-res sch-res--horizontal">
            <span class="sch-res__label">Độ lệch ngang</span>
            <span id="schober-prism-h" class="sch-res__value" data-test="schober-prism-h">0.00Δ</span>
            <span id="schober-dir-h" class="sch-res__dir sch-res__dir--normal" data-test="schober-dir-h">Chính thị</span>
          </div>
          <div class="sch-res sch-res--vertical">
            <span class="sch-res__label">Độ lệch đứng</span>
            <span id="schober-prism-v" class="sch-res__value" data-test="schober-prism-v">0.00Δ</span>
            <span id="schober-dir-v" class="sch-res__dir sch-res__dir--normal" data-test="schober-dir-v">Chính thị</span>
          </div>
        </section>

        ${renderNoSessionBanner({
          bannerId: 'schober-no-session',
          startButtonId: 'schober-start-exam-btn',
          startButtonTestId: 'schober-start-exam-btn',
          hidden: !!window.__currentExam,
        })}

        <div class="sch-actions vt-hud-bottom">
          <div class="vt-hud-bottom__actions">
            <button type="button" id="btn-start-test" class="vt-btn vt-btn--primary"
              data-test="schober-start-btn">👁️ Bắt đầu test (ẩn giao diện)</button>
            <button type="button" id="btn-toggle-inv" class="vt-btn vt-btn--secondary"
              data-test="schober-toggle-inv" aria-pressed="false">Đảo mắt định thị (Space)</button>
            <button type="button" id="schober-reset-btn" class="vt-btn vt-btn--secondary"
              data-test="schober-reset-btn" hidden>Đặt lại tọa độ</button>
            <button type="button" id="btn-lock-res" class="vt-btn vt-btn--save"
              data-test="schober-save-btn">
              <span data-vt-save-label>${SAVE_LABEL}</span>
            </button>
            ${renderVtDocsLink({ href: VT_DOCS_HREF.schober, testId: 'schober-doc-link' })}
          </div>
          <div class="vt-hud-bottom__foot">
            <p class="vt-hud-bottom__hint">Enter chốt · S lưu kết quả</p>
          </div>
        </div>

        <p id="schober-status" class="sch-status" role="status" data-test="schober-status"></p>

        <p class="sch-kbd">
          <kbd>↑ ↓ ← →</kbd> dịch chữ thập · <kbd>Space</kbd> đảo mắt · <kbd>Enter</kbd> chốt · <kbd>Esc</kbd> thoát bài
        </p>
      </aside>
    `;

    board.appendChild(root);

    this._resolveCanvasRefs();
    this._wire();
    this._resizeCanvas();
    this._updateSessionUI();
  },

  _resolveCanvasRefs() {
    this._canvas = document.getElementById('schober-canvas');
    this._ctx = this._canvas ? this._canvas.getContext('2d') : null;
  },

  _wire() {
    const startBtn = document.getElementById('btn-start-test');
    if (startBtn) startBtn.addEventListener('click', () => this._startTest());

    const lockBtn = document.getElementById('btn-lock-res');
    if (lockBtn) lockBtn.addEventListener('click', () => this._lockResult());

    const resetBtn = document.getElementById('schober-reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', () => this._resetTest());

    const invBtn = document.getElementById('btn-toggle-inv');
    if (invBtn) invBtn.addEventListener('click', () => {
      this._flipFixingEye();
      this._draw();
    });

    const startExamBtn = document.getElementById('schober-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    // Ẩn banner "chưa mở phiên" ngay khi phiên khám bắt đầu.
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
  },

  /** Ẩn/khôi phục chrome ngoài module khi đo. Ghi/khôi phục display gốc. */
  _setChromeHidden(hidden) {
    document.querySelectorAll(CHROME_SELECTOR).forEach((el) => {
      if (hidden) {
        if (el.dataset.schoberOldDisplay === undefined) {
          el.dataset.schoberOldDisplay = el.style.display || '';
        }
        el.style.display = 'none';
      } else if (el.dataset.schoberOldDisplay !== undefined) {
        el.style.display = el.dataset.schoberOldDisplay;
        delete el.dataset.schoberOldDisplay;
      }
    });
  },

  /**
   * Bắt đầu Test: ẩn sidepanel + chrome ngoài module để vùng quang học sạch.
   * @private
   */
  _startTest() {
    if (this._isLocked || this._testActive) return;
    this._testActive = true;

    const root = document.getElementById('schober-root');
    if (root) root.classList.add('is-testing');
    this._setChromeHidden(true);

    const container = document.getElementById('schober-canvas-container');
    if (container) container.style.cursor = 'none';

    this._resizeCanvas();
    this._updateSessionUI();
  },

  /**
   * Kết thúc Test: khôi phục sidepanel + chrome ngoài module.
   * @private
   */
  _endTest(saveResult = false) {
    this._testActive = false;

    const root = document.getElementById('schober-root');
    if (root) root.classList.remove('is-testing');
    this._setChromeHidden(false);

    const container = document.getElementById('schober-canvas-container');
    if (container) container.style.cursor = 'default';

    this._resizeCanvas();
    this._updateSessionUI();

    if (saveResult) this._lockResult();
  },

  _resizeCanvas() {
    const container = document.getElementById('schober-canvas-container');
    if (!container || !this._canvas || !this._ctx) return;

    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    this._canvas.width = Math.max(0, Math.round(rect.width * dpr));
    this._canvas.height = Math.max(0, Math.round(rect.height * dpr));
    this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this._canvasWidth = rect.width;
    this._canvasHeight = rect.height;
    this._centerX = rect.width / 2;
    this._centerY = rect.height / 2;

    this._draw();
  },

  _draw() {
    if (!this._ctx) return;

    const ctx = this._ctx;
    const cx = this._centerX;
    const cy = this._centerY;

    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, this._canvasWidth, this._canvasHeight);

    // Kích hoạt Subtractive Blending (Trừ màu)
    ctx.globalCompositeOperation = 'multiply';

    // Nếu _isInverted = false: Mắt Trái nhìn vòng tròn (Màu Đỏ -> Kính Xanh chặn -> Trái thấy)
    // Nếu _isInverted = true: Mắt Phải nhìn vòng tròn (Màu Cyan -> Kính Đỏ chặn -> Phải thấy)
    ctx.strokeStyle = this._isInverted ? getTargetRightEyeColor() : getTargetLeftEyeColor();
    ctx.lineWidth = 4;
    const outerR = Math.min(cx, cy) * 0.4;
    const innerR = Math.min(cx, cy) * 0.2;

    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.stroke();

    // Chữ thập dành cho Mắt đo lác
    const crossX = cx + this._offsetX;
    const crossY = cy + this._offsetY;

    ctx.strokeStyle = this._isInverted ? getTargetLeftEyeColor() : getTargetRightEyeColor();
    ctx.lineWidth = 4;

    ctx.beginPath();
    ctx.moveTo(crossX - CROSSHAIR_SIZE, crossY);
    ctx.lineTo(crossX + CROSSHAIR_SIZE, crossY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(crossX, crossY - CROSSHAIR_SIZE);
    ctx.lineTo(crossX, crossY + CROSSHAIR_SIZE);
    ctx.stroke();

    ctx.globalCompositeOperation = 'source-over';

    if (!this._testActive) this._updateHUD();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /** Đổi vai trò mắt định thị (không vẽ; caller quyết định vẽ lại). */
  _flipFixingEye() {
    this._isInverted = !this._isInverted;
    const btn = document.getElementById('btn-toggle-inv');
    if (btn) btn.setAttribute('aria-pressed', this._isInverted ? 'true' : 'false');
  },

  _updateHUD() {
    const prismH = this._calcPrismDiopter(this._offsetX);
    const prismV = this._calcPrismDiopter(this._offsetY);

    const elFixEye = document.getElementById('schober-fixing-eye');
    const elDevEye = document.getElementById('schober-deviating-eye');

    const elPrismH = document.getElementById('schober-prism-h');
    const elDirH = document.getElementById('schober-dir-h');
    const elPrismV = document.getElementById('schober-prism-v');
    const elDirV = document.getElementById('schober-dir-v');

    const invBtn = document.getElementById('btn-toggle-inv');
    if (invBtn) invBtn.setAttribute('aria-pressed', this._isInverted ? 'true' : 'false');

    if (elFixEye) elFixEye.textContent = this._isInverted ? 'MẮT PHẢI' : 'MẮT TRÁI';
    if (elDevEye) elDevEye.textContent = this._isInverted ? 'MẮT TRÁI' : 'MẮT PHẢI';

    if (elPrismH) elPrismH.textContent = `${Math.abs(prismH).toFixed(2)}Δ`;
    if (elPrismV) elPrismV.textContent = `${Math.abs(prismV).toFixed(2)}Δ`;

    // Phân tích Không gian (Projection Law)
    const devEyeName = this._isInverted ? "Mắt Trái" : "Mắt Phải";

    const setDirection = (el, text, modifier) => {
      if (!el) return;
      el.textContent = text;
      el.className = `sch-res__dir sch-res__dir--${modifier}`;
    };

    if (elDirH) {
      if (Math.abs(prismH) < 0.1) {
        setDirection(elDirH, "Chính thị", 'normal');
      } else {
        // Nếu Chữ thập (ảnh) bị lệch hướng nào, nhãn cầu đang lác hướng ngược lại.
        // Bệnh nhân di chuyển chữ thập (+) theo trục X (về bên phải) -> Nhãn cầu lác ngoài.
        const isExo = (this._offsetX > 0 && !this._isInverted) || (this._offsetX < 0 && this._isInverted);
        setDirection(elDirH, isExo ? `${devEyeName}: Lác Ngoài (Exo)` : `${devEyeName}: Lác Trong (Eso)`,
          isExo ? 'exo' : 'eso');
      }
    }

    if (elDirV) {
      if (Math.abs(prismV) < 0.1) {
        setDirection(elDirV, "Chính thị", 'normal');
      } else {
        // Tọa độ Y Canvas: đi xuống (+)
        // Bệnh nhân đẩy chữ thập lên trên (-) -> Nhãn cầu thực tế lác lên trên (Hyper).
        const isHyper = this._offsetY < 0;
        setDirection(elDirV, isHyper ? `${devEyeName}: Lác Lên (Hyper)` : `${devEyeName}: Lác Xuống (Hypo)`,
          isHyper ? 'hyper' : 'hypo');
      }
    }
  },

  _calcPrismDiopter(pixelOffset) {
    const cal = window.__calibrator;
    const pxPerMm = getValidPxPerMm();
    if (!pxPerMm) return 0;

    const distanceM = cal && cal.distanceM > 0 ? cal.distanceM : 3.0;
    const offsetMm = pixelOffset / pxPerMm;
    const offsetCm = offsetMm / 10.0;
    return offsetCm / distanceM;
  },

  /** Đồng bộ banner phiên khám, nút Lưu và dòng trạng thái (chữ, không chỉ màu). */
  _updateSessionUI() {
    const hasSession = !!window.__currentExam;

    const banner = document.getElementById('schober-no-session');
    // Banner chỉ dành cho trạng thái CHƯA chốt; sau khi chốt, dòng trạng thái
    // bên dưới đã nói rõ kết quả có vào hồ sơ hay chưa (tránh lặp thông điệp).
    if (banner) banner.hidden = hasSession || this._isLocked;

    const saveBtn = document.getElementById('btn-lock-res');
    if (saveBtn) {
      if (this._isLocked) {
        setSaveButtonState(saveBtn, 'saved', { savedLabel: 'Đã lưu ✓', disabled: true });
      } else {
        setSaveButtonState(saveBtn, 'idle', { idleLabel: SAVE_LABEL, disabled: false });
      }
    }

    const status = document.getElementById('schober-status');
    if (!status) return;

    if (this._isLocked) {
      if (this._savedToSession) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám”, rồi “Đặt lại tọa độ” và lưu lại.';
      }
    } else if (this._testActive) {
      status.removeAttribute('data-tone');
      status.textContent = 'Đang đo — dùng phím mũi tên, Enter để chốt, Esc để thoát.';
    } else if (this._offsetX === 0 && this._offsetY === 0) {
      status.removeAttribute('data-tone');
      status.textContent = 'Bấm “Bắt đầu test” để ẩn khung điều khiển và bắt đầu đo.';
    } else {
      status.removeAttribute('data-tone');
      status.textContent = 'Đã dịch chữ thập — bấm “Lưu & gửi kết quả” để chốt.';
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _lockResult() {
    if (this._isLocked) return;
    this._isLocked = true;

    const prismH = this._calcPrismDiopter(this._offsetX);
    const prismV = this._calcPrismDiopter(this._offsetY);

    const devEyeName = this._isInverted ? "OS" : "OD";

    const cal = window.__calibrator;
    const distanceM = (cal && cal.distanceM > 0) ? cal.distanceM : null;

    const payload = {
      test_type: 'Schober_Heterophoria',
      fixing_eye: this._isInverted ? 'OD' : 'OS',
      deviating_eye: devEyeName,
      clinical_metrics: {
        // Cự ly đã dùng để quy đổi offset px → prism Δ (bài đo Nhìn Gần 0.4m).
        'Khoảng cách (m)': distanceM,
        horizontal_prism: parseFloat(prismH.toFixed(2)),
        vertical_prism: parseFloat(prismV.toFixed(2)),
      }
    };

    const event = new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true });
    document.dispatchEvent(event);

    const btnStart = document.getElementById('btn-start-test');
    if (btnStart) btnStart.hidden = true;
    const btnReset = document.getElementById('schober-reset-btn');
    if (btnReset) btnReset.hidden = false;

    // Không báo "đã lưu" khi chưa có phiên khám (session manager cũng đã cảnh
    // báo và không ghi). Người dùng mở phiên rồi đặt lại và lưu lại.
    this._savedToSession = !!window.__currentExam;

    this._updateHUD();
    this._updateSessionUI();
  },

  _resetTest() {
    if (this._testActive) this._endTest(false);

    this._offsetX = 0;
    this._offsetY = 0;
    this._isLocked = false;
    this._savedToSession = false;

    const btnStart = document.getElementById('btn-start-test');
    if (btnStart) btnStart.hidden = false;
    const btnReset = document.getElementById('schober-reset-btn');
    if (btnReset) btnReset.hidden = true;

    this._resizeCanvas();
    this._updateSessionUI();
  },

  _showCalibrationWarning() {
    const board = document.getElementById('display-board');
    board.style.backgroundColor = '';
    board.innerHTML = `
      <section class="vt-intro sch-gate" data-test="schober-calib-gate">
        <h1 class="vt-intro__title">⚠️ Yêu cầu hiệu chuẩn</h1>
        <p class="vt-intro__text">
          Module Schober cần kích thước pixel (PPD) và khoảng cách khám để quy đổi
          độ dịch chuyển sang Lăng kính (Prism Diopters) chính xác.
        </p>
        <div class="vt-intro__actions">
          <button type="button" id="schober-warn-back" class="vt-btn vt-btn--secondary">← Đóng (Esc)</button>
          <button type="button" id="schober-warn-calib" class="vt-btn vt-btn--primary">▶ Hiệu chỉnh ngay</button>
        </div>
      </section>
    `;

    const backBtn = document.getElementById('schober-warn-back');
    if (backBtn) backBtn.addEventListener('click', () => document.dispatchEvent(new CustomEvent('app:back')));
    const calibBtn = document.getElementById('schober-warn-calib');
    if (calibBtn) calibBtn.addEventListener('click', () => {
      if (window.__ccCal && typeof window.__ccCal.showModal === 'function') window.__ccCal.showModal();
      else if (window.__calibrator && typeof window.__calibrator.showModal === 'function') window.__calibrator.showModal();
    });

    if (this._boundWarnKeydown) document.removeEventListener('keydown', this._boundWarnKeydown);
    this._boundWarnKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('app:back'));
      }
    };
    document.addEventListener('keydown', this._boundWarnKeydown);
  },

  _onKeydown(e) {
    if (this._isLocked && e.key !== 'Escape') return;

    if (this._testActive) {
      let updated = false;
      switch (e.key) {
        case 'ArrowUp': e.preventDefault(); this._offsetY -= MOVEMENT_STEP; updated = true; break;
        case 'ArrowDown': e.preventDefault(); this._offsetY += MOVEMENT_STEP; updated = true; break;
        case 'ArrowLeft': e.preventDefault(); this._offsetX -= MOVEMENT_STEP; updated = true; break;
        case 'ArrowRight': e.preventDefault(); this._offsetX += MOVEMENT_STEP; updated = true; break;
        case ' ':
          e.preventDefault();
          this._flipFixingEye();
          updated = true;
          break;
        case 'Enter':
          e.preventDefault();
          this._endTest(true);
          return;
        case 'Escape':
          e.preventDefault();
          this._endTest(false);
          return;
      }
      if (updated) this._draw();
    } else {
      if (e.key === ' ') {
        e.preventDefault();
        this._flipFixingEye();
        this._draw();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this._startTest();
      }
    }
  },

  render(idx) {
    if (!getValidPxPerMm()) {
      this._showCalibrationWarning();
      return;
    }

    if (!this._boundKeydown) {
      this._boundKeydown = this._onKeydown.bind(this);
      document.addEventListener('keydown', this._boundKeydown);
    }
    if (!this._boundResize) {
      this._boundResize = this._resizeCanvas.bind(this);
      window.addEventListener('resize', this._boundResize);
    }

    // Render lại (đổi cự ly khám / cài đặt màu): giữ nguyên trạng thái đo.
    if (document.getElementById('schober-root')) {
      this._resolveCanvasRefs();
      const distanceEl = document.getElementById('schober-distance-value');
      if (distanceEl) distanceEl.textContent = `${this._getDistanceM()}m`;
      this._resizeCanvas();
      this._updateSessionUI();
      return;
    }

    this._initDOM();
  },

  cleanup() {
    this._testActive = false;

    const root = document.getElementById('schober-root');
    if (root) root.classList.remove('is-testing');
    this._setChromeHidden(false);

    if (this._boundKeydown) document.removeEventListener('keydown', this._boundKeydown);
    if (this._boundWarnKeydown) document.removeEventListener('keydown', this._boundWarnKeydown);
    if (this._boundResize) window.removeEventListener('resize', this._boundResize);
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._boundKeydown = null;
    this._boundWarnKeydown = null;
    this._boundResize = null;
    this._sessionStartedHandler = null;
    this._canvas = null;
    this._ctx = null;

    this._offsetX = 0;
    this._offsetY = 0;
    this._isLocked = false;
    this._isInverted = false;
    this._savedToSession = false;

    const board = document.getElementById('display-board');
    if (board) {
      board.innerHTML = '';
      board.style.backgroundColor = '';
      board.style.position = '';
      board.style.overflow = '';
      board.style.cursor = 'default';
    }
  },
};

export default schoberTest;
