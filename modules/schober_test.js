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
import '../js/binocular_distance_model.js';
import {
  confirmDestructiveAction,
  isEditableKeyboardTarget,
  hasOpenModalOrMenu,
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

function getDistanceModel() {
  if (typeof window !== 'undefined' && window.BinocularDistanceModel) return window.BinocularDistanceModel;
  return (typeof globalThis !== 'undefined' && globalThis.BinocularDistanceModel) || null;
}

function formatDistanceM(value, fallback) {
  const n = Number(value);
  const d = Number.isFinite(n) && n > 0 ? n : fallback;
  return String(Number.isInteger(d) ? d : d);
}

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

/** Nguồn sự thật duy nhất cho mirror Generic View của Schober. */
export function buildSchoberMirrorState(mod) {
  const m = mod || {};
  const num = (v, fallback = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fallback; };
  const metric = (k, v) => ({ k: String(k), v: v === null || v === undefined || v === '' ? '—' : String(v) });
  const action = (name, label, extra) => Object.assign({ name, label }, extra || {});
  const saveInfo = (supported, enabled, saved, label) => ({
    supported: supported !== false, enabled: enabled !== false, saved: !!saved, label: label || 'Lưu kết quả',
  });
  const prismOf = (offsetPx) => {
    try {
      if (typeof m._calcPrismDiopter === 'function') return num(m._calcPrismDiopter(offsetPx));
    } catch (e) { /* ignore */ }
    return 0;
  };
  const locked = !!m._isLocked;
  const active = !!m._testActive;
  const fixing = m._isInverted ? 'OD' : 'OS';
  const deviating = m._isInverted ? 'OS' : 'OD';
  const prismH = prismOf(num(m._offsetX));
  const prismV = prismOf(num(m._offsetY));
  const mode = m._distanceMode === 'far' ? 'far' : 'near';
  let distM = mode === 'far' ? 4 : 0.4;
  if (typeof m._getDistanceM === 'function') {
    try {
      const d = Number(m._getDistanceM());
      if (Number.isFinite(d) && d > 0) distM = d;
    } catch (e) { /* giữ fallback xác định */ }
  }
  let capText = '—';
  if (mode === 'far' && typeof m._getViewportLimits === 'function') {
    try {
      const lim = m._getViewportLimits();
      const cap = Math.max(num(lim && lim.maxPrismH), num(lim && lim.maxPrismV));
      capText = `±${cap.toFixed(1)}Δ`;
    } catch (e) { capText = '—'; }
  }
  const metrics = [
    metric('Cự ly', `${mode === 'far' ? 'Xa' : 'Gần'} ${distM} m`),
    metric('Mắt định thị', fixing),
    metric('Mắt đo lác', deviating),
    metric('Lệch ngang', `${Math.abs(prismH).toFixed(2)}Δ`),
    metric('Lệch đứng', `${Math.abs(prismV).toFixed(2)}Δ`),
    metric('Offset X', `${num(m._offsetX)} px`),
    metric('Offset Y', `${num(m._offsetY)} px`),
  ];
  if (mode === 'far') metrics.splice(1, 0, metric('Trần màn hình', capText));
  return {
    view: 'generic', testId: m.id || 'schober-heterophoria', label: m.label || '',
    phase: locked ? 'Đã chốt' : (active ? 'Đang đo (ẩn HUD)' : 'Chờ bắt đầu'),
    summary: locked
      ? `Đã chốt · Ngang ${Math.abs(prismH).toFixed(2)}Δ · Đứng ${Math.abs(prismV).toFixed(2)}Δ`
      : (active
        ? `Đang đo · Offset (${num(m._offsetX)}, ${num(m._offsetY)}) px`
        : 'Bấm Bắt đầu đo để ẩn HUD, dùng D-Pad đưa chữ thập về tâm vòng tròn.'),
    metrics,
    dpad: { mode: 'schober', okLabel: locked ? 'Đã chốt' : (active ? 'Chốt' : 'Bắt đầu') },
    choices: [
      { id: 'near', label: 'Gần', active: mode === 'near', action: 'set_distance_mode', value: 'near' },
      { id: 'far', label: 'Xa', active: mode === 'far', action: 'set_distance_mode', value: 'far' },
    ],
    actions: [
      action('toggle_test', active ? 'Kết thúc đo' : 'Bắt đầu đo (ẩn HUD)', { tone: 'primary' }),
      action('flip_eye', 'Đảo mắt định thị', { tone: 'secondary' }),
      action('reset', '↺ Đặt lại', { tone: 'secondary' }),
      ...(mode === 'far'
        ? [
          action('move_left_half', '← 0.5Δ', { tone: 'secondary' }),
          action('move_right_half', '→ 0.5Δ', { tone: 'secondary' }),
          action('move_up_half', '↑ 0.5Δ', { tone: 'secondary' }),
          action('move_down_half', '↓ 0.5Δ', { tone: 'secondary' }),
        ]
        : [
          action('move_left5', '← 5px', { tone: 'secondary' }),
          action('move_right5', '→ 5px', { tone: 'secondary' }),
          action('move_up5', '↑ 5px', { tone: 'secondary' }),
          action('move_down5', '↓ 5px', { tone: 'secondary' }),
        ]),
    ],
    save: saveInfo(true, !locked && !m._savedToSession, !!m._savedToSession, 'Chốt & Lưu kết quả'),
    note: 'D-Pad dịch chữ thập 0.25Δ (Xa) hoặc 1px (Gần) · OK = chốt/khóa kết quả.',
  };
}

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
  _distanceMode: 'near', // Mặc định Gần 0.4 m (bảo toàn tương thích ngược)
  _capNotice: null,
  _confirmOpen: false,

  _boundKeydown: null,
  _boundResize: null,
  _boundWarnKeydown: null,
  _sessionStartedHandler: null,

  getDistanceGroup() {
    return this._distanceMode === 'far' ? 'FAR' : 'NEAR';
  },

  getMirrorState() {
    return buildSchoberMirrorState(this);
  },

  _getNearM() {
    const cal = window.__calibrator;
    return (cal && Number(cal.distanceNearM) > 0) ? Number(cal.distanceNearM) : 0.4;
  },

  _getFarM() {
    const cal = window.__calibrator;
    return (cal && Number(cal.distanceFarM) > 0) ? Number(cal.distanceFarM) : 4;
  },

  /** Cự ly khám đang áp dụng (m). Không đổi công thức quy đổi px→Δ. */
  _getDistanceM() {
    const cal = window.__calibrator;
    const active = (cal && Number(cal.distanceM) > 0) ? Number(cal.distanceM) : null;
    if (this._distanceMode === 'far') {
      if (active !== null && active >= 1) return active;
      return this._getFarM();
    }
    if (active !== null && active < 1) return active;
    return this._getNearM();
  },

  _getViewportLimits() {
    const model = getDistanceModel();
    const distanceM = this._getDistanceM();
    const pxPerMm = getValidPxPerMm();
    if (!model || typeof model.getSchoberViewportLimits !== 'function') {
      return {
        maxOffsetX: 0, maxOffsetY: 0, maxPrismH: 0, maxPrismV: 0,
      };
    }
    return model.getSchoberViewportLimits({
      canvasWidth: this._canvasWidth,
      canvasHeight: this._canvasHeight,
      distanceM,
      pxPerMm,
    });
  },

  _initDOM() {
    const board = document.getElementById('display-board');
    board.innerHTML = '';
    board.style.backgroundColor = BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    const distanceM = this._getDistanceM();
    const nearM = formatDistanceM(this._getNearM(), 0.4);
    const farM = formatDistanceM(this._getFarM(), 4);
    const isFar = this._distanceMode === 'far';
    const limits = this._getViewportLimits();
    const capText = Math.max(limits.maxPrismH || 0, limits.maxPrismV || 0).toFixed(1);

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
          <div class="sch-mode-seg vt-segmented" role="group" aria-label="Cự ly khám">
            <button type="button" class="vt-btn vt-btn--secondary" data-test="schober-mode-near"
              aria-pressed="${!isFar ? 'true' : 'false'}">Gần (${nearM}m)</button>
            <button type="button" class="vt-btn vt-btn--secondary" data-test="schober-mode-far"
              aria-pressed="${isFar ? 'true' : 'false'}">Xa (${farM}m)</button>
          </div>
          <span class="vt-hud__chip sch-distance" data-test="schober-distance">
            <span class="vt-hud__label">K/cách:</span>
            <span class="vt-hud__value" id="schober-distance-value">${formatDistanceM(distanceM, 0.4)}m</span>
          </span>
          <span class="vt-hud__chip sch-cap-chip" data-test="schober-cap-chip"${isFar ? '' : ' hidden'}>
            Trần màn hình: ±${capText}Δ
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

        <p class="sch-kbd sch-shortcut-hint" id="schober-shortcut-hint" data-test="schober-shortcut-hint">
          ${this._shortcutHintHtml()}
        </p>
      </aside>
    `;

    board.appendChild(root);

    this._resolveCanvasRefs();
    this._wire();
    this._resizeCanvas();
    this._updateSessionUI();
  },

  _shortcutHintHtml() {
    if (this._distanceMode === 'far') {
      return '<kbd>↑↓←→</kbd> ±0.25Δ · <kbd>Shift+Mũi tên</kbd> ±1Δ · <kbd>D</kbd> đổi Xa/Gần';
    }
    return '<kbd>↑↓←→</kbd> ±1px · <kbd>Shift+Mũi tên</kbd> ±10px · <kbd>D</kbd> đổi Xa/Gần';
  },

  _updateModeUI() {
    const root = document.getElementById('schober-root');
    if (!root) return;

    const isFar = this._distanceMode === 'far';
    const nearBtn = root.querySelector('[data-test="schober-mode-near"]');
    const farBtn = root.querySelector('[data-test="schober-mode-far"]');
    if (nearBtn) nearBtn.setAttribute('aria-pressed', isFar ? 'false' : 'true');
    if (farBtn) farBtn.setAttribute('aria-pressed', isFar ? 'true' : 'false');

    const distanceEl = document.getElementById('schober-distance-value');
    if (distanceEl) distanceEl.textContent = `${formatDistanceM(this._getDistanceM(), 0.4)}m`;

    const capChip = root.querySelector('[data-test="schober-cap-chip"]');
    if (capChip) {
      const limits = this._getViewportLimits();
      const capText = Math.max(limits.maxPrismH || 0, limits.maxPrismV || 0).toFixed(1);
      capChip.textContent = `Trần màn hình: ±${capText}Δ`;
      capChip.hidden = !isFar;
    }

    const hint = document.getElementById('schober-shortcut-hint');
    if (hint) hint.innerHTML = this._shortcutHintHtml();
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

    const nearBtn = document.querySelector('[data-test="schober-mode-near"]');
    if (nearBtn) nearBtn.addEventListener('click', () => this._requestDistanceModeChange('near'));
    const farBtn = document.querySelector('[data-test="schober-mode-far"]');
    if (farBtn) farBtn.addEventListener('click', () => this._requestDistanceModeChange('far'));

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

    // Kẹp chữ thập trong phạm vi vùng vẽ (đặc biệt cự ly xa).
    const limits = this._getViewportLimits();
    if (limits.maxOffsetX > 0 || limits.maxOffsetY > 0) {
      this._offsetX = Math.max(-limits.maxOffsetX, Math.min(limits.maxOffsetX, this._offsetX));
      this._offsetY = Math.max(-limits.maxOffsetY, Math.min(limits.maxOffsetY, this._offsetY));
    }

    this._updateModeUI();
    this._draw();
  },

  /** Dịch chữ thập theo bước chuẩn của lõi dùng chung + kẹp biên. */
  _nudge(dx, dy, options = {}) {
    const model = getDistanceModel();
    if (!model || typeof model.nudgeSchoberOffset !== 'function') return null;
    const pxPerMm = getValidPxPerMm();
    const distanceM = this._getDistanceM();
    const count = Math.max(1, Math.min(20, Number(options.count) || 1));
    let result = null;
    for (let i = 0; i < count; i++) {
      result = model.nudgeSchoberOffset({
        offsetX: this._offsetX,
        offsetY: this._offsetY,
        dx,
        dy,
        distanceM,
        pxPerMm,
        canvasWidth: this._canvasWidth,
        canvasHeight: this._canvasHeight,
        shift: options.shift === true || options.shiftKey === true,
        alt: options.alt === true || options.altKey === true,
      });
      this._offsetX = result.offsetX;
      this._offsetY = result.offsetY;
      if (result.hitCap) break;
    }

    if (result && result.hitCap) {
      const cap = Math.max(result.maxPrismH || 0, result.maxPrismV || 0);
      this._capNotice = `Đã chạm trần màn hình ±${cap.toFixed(1)}Δ — giảm cự ly xa xuống 3 m hoặc dùng Maddox/lăng kính rời.`;
    } else {
      this._capNotice = null;
    }

    this._draw();
    this._updateSessionUI();
    return result;
  },

  _setDistanceMode(mode, options = {}) {
    const target = mode === 'far' ? 'far' : 'near';
    if (target === this._distanceMode) return true;
    if (options && options.skipConfirm === true) {
      this._applyDistanceMode(target);
      return true;
    }
    this._requestDistanceModeChange(target);
    return false;
  },

  _requestDistanceModeChange(mode) {
    const target = mode === 'far' ? 'far' : 'near';
    if (target === this._distanceMode || this._confirmOpen) return;

    const dirty = !this._isLocked && (this._offsetX !== 0 || this._offsetY !== 0);
    if (!dirty) {
      this._applyDistanceMode(target);
      return;
    }

    const nextLabel = target === 'far' ? 'Xa' : 'Gần';
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: `Đổi cự ly sang ${nextLabel}?`,
      message: `Đang có kết quả đo dở ở cự ly ${this._distanceMode === 'far' ? 'Xa' : 'Gần'}. Đổi cự ly sẽ xóa tọa độ hiện tại và đưa chữ thập về tâm.`,
      confirmLabel: 'Đổi cự ly & xóa kết quả dở',
      cancelLabel: 'Giữ lại',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) this._applyDistanceMode(target);
    });
  },

  _applyDistanceMode(mode) {
    if (this._testActive) this._endTest(false);
    this._distanceMode = mode === 'far' ? 'far' : 'near';
    this._offsetX = 0;
    this._offsetY = 0;
    this._isLocked = false;
    this._savedToSession = false;
    this._capNotice = null;

    const btnStart = document.getElementById('btn-start-test');
    if (btnStart) btnStart.hidden = false;
    const btnReset = document.getElementById('schober-reset-btn');
    if (btnReset) btnReset.hidden = true;

    if (typeof window.__applyDistanceGroup === 'function') window.__applyDistanceGroup(this.id);
    if (typeof window.updateDistanceIndicator === 'function') window.updateDistanceIndicator();

    this._resizeCanvas();
    this._updateSessionUI();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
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
    this._updateModeUI();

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
        status.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.' + (this._capNotice ? ` ${this._capNotice}` : '');
      } else {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám”, rồi “Đặt lại tọa độ” và lưu lại.';
      }
    } else if (this._testActive) {
      status.removeAttribute('data-tone');
      status.textContent = 'Đang đo — dùng phím mũi tên, Enter để chốt, Esc để thoát.';
    } else if (this._capNotice) {
      status.setAttribute('data-tone', 'warning');
      status.textContent = this._capNotice;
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

    const distanceM = this._getDistanceM();
    const pxPerMm = getValidPxPerMm();
    const limits = this._getViewportLimits();
    const hitX = limits.maxOffsetX > 0 && Math.abs(Math.abs(this._offsetX) - limits.maxOffsetX) < 0.5;
    const hitY = limits.maxOffsetY > 0 && Math.abs(Math.abs(this._offsetY) - limits.maxOffsetY) < 0.5;
    const hitCap = hitX || hitY || !!this._capNotice;

    const model = getDistanceModel();
    let payload;
    if (model && typeof model.buildSchoberPayload === 'function') {
      payload = model.buildSchoberPayload({
        distanceMode: this._distanceMode,
        distanceM,
        pxPerMm,
        offsetX: this._offsetX,
        offsetY: this._offsetY,
        isInverted: this._isInverted,
        maxPrismH: limits.maxPrismH,
        maxPrismV: limits.maxPrismV,
        hitCap,
      });
    } else {
      const prismH = this._calcPrismDiopter(this._offsetX);
      const prismV = this._calcPrismDiopter(this._offsetY);
      const devEyeName = this._isInverted ? 'OS' : 'OD';
      payload = {
        test_type: 'Schober_Heterophoria',
        distance_mode: this._distanceMode,
        fixing_eye: this._isInverted ? 'OD' : 'OS',
        deviating_eye: devEyeName,
        clinical_metrics: {
          'Chế độ cự ly': this._distanceMode === 'far' ? 'Nhìn xa' : 'Nhìn gần',
          'Khoảng cách (m)': distanceM,
          horizontal_prism: parseFloat(prismH.toFixed(2)),
          vertical_prism: parseFloat(prismV.toFixed(2)),
        },
      };
    }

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
    this._capNotice = null;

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
    const key = String(e.key || '');
    const isD = key === 'd' || key === 'D';
    if (this._isLocked && key !== 'Escape' && !isD) return;

    if (isD) {
      if (isEditableKeyboardTarget(e.target) || hasOpenModalOrMenu()) return;
      e.preventDefault();
      this._requestDistanceModeChange(this._distanceMode === 'far' ? 'near' : 'far');
      return;
    }

    if (this._testActive) {
      let updated = false;
      switch (key) {
        case 'ArrowUp': e.preventDefault(); this._nudge(0, -1, { shift: e.shiftKey, alt: e.altKey }); updated = true; break;
        case 'ArrowDown': e.preventDefault(); this._nudge(0, 1, { shift: e.shiftKey, alt: e.altKey }); updated = true; break;
        case 'ArrowLeft': e.preventDefault(); this._nudge(-1, 0, { shift: e.shiftKey, alt: e.altKey }); updated = true; break;
        case 'ArrowRight': e.preventDefault(); this._nudge(1, 0, { shift: e.shiftKey, alt: e.altKey }); updated = true; break;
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
      if (updated && !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) this._draw();
    } else {
      if (key === ' ') {
        e.preventDefault();
        this._flipFixingEye();
        this._draw();
      } else if (key === 'Enter') {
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
      if (distanceEl) distanceEl.textContent = `${formatDistanceM(this._getDistanceM(), 0.4)}m`;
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
    this._distanceMode = 'near';
    this._capNotice = null;
    this._confirmOpen = false;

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
