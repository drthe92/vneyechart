/**
 * worth4dot.js — Worth 4 Dot (W4D) Binocular Fusion Test Module.
 *
 * Thuật toán: Nền Trắng - Trừ Màu (Subtractive Color)
 * - Nền: Trắng (#FFFFFF)
 * - Mục tiêu mắt Đỏ: Lục lam (#66FFFF) -> Kính đỏ thấy Đen, kính xanh thấy tàng hình.
 * - Mục tiêu mắt Xanh: Đỏ (#FF6666) -> Kính xanh thấy Đen, kính đỏ thấy tàng hình.
 * - Mục tiêu chung (Cả 2 mắt): Đen (#000000) -> Cả hai kính đều thấy Đen.
 *
 * Module id = 'binocular' (thay thế default).
 *
 * BẤT BIẾN: màu anaglyph (window.__anaglyphColors), hình học 4 điểm
 * (SPACING_STEPS × bán kính 0.35, tâm 500/500, 4 hình Trên–Trái–Phải–Dưới),
 * payload EMR (`visionTestCompleted`: test_type / clinical_metrics) và
 * giao thức Remote KHÔNG đổi. Giao diện dùng Khuôn B (.vt-shell--split) của
 * ngôn ngữ thiết kế Đợt 0–2: stage quang học + sidepanel điều khiển.
 */

import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

/**
 * Dynamic color getters for anaglyph tests.
 * Uses window.__anaglyphColors if available, falls back to clinical defaults.
 */
function getTargetRedEyeColor() {
    return (window.__anaglyphColors?.cyan || '#4DFFFF');
}

function getTargetGreenEyeColor() {
    return (window.__anaglyphColors?.red || '#FF4D4D');
}

const TARGET_BOTH_EYES = '#000000'; // Black

const SPACING_STEPS = [400, 360, 320, 280, 240, 200, 160, 120, 80, 40];

const CX = 500;
const CY = 500;

/**
 * 4 lựa chọn ghi nhận kết quả — GIỮ NGUYÊN chuỗi (payload EMR dùng làm giá trị
 * `clinical_metrics['Kết quả']`, báo cáo/CSV đọc lại theo đúng chuỗi này).
 */
const RESULT_OPTIONS = [
  'Hợp thị (4 hình)',
  'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)',
  'Ức chế Mắt Trái (OS) – 2 hình (mất 2 hình bên)',
  'Song thị (5 hình)',
];

// ================================================================
//  Worth 4 Dot Module
// ================================================================

const worth4dot = {
  id: 'binocular',
  label: 'Worth 4 Dot test',
  steps: SPACING_STEPS,

  _isInverted: false,
  _flickerTimer: null,
  _flickerPhase: 0,
  _boundKeydown: null,

  // Ghi kết quả 2 bước: chọn đáp án → bấm "Lưu kết quả".
  _selectedRes: null,
  _selectedSnapshot: null,
  _saved: false,
  _saveAttempted: false,

  _lastIndex: null,
  _sessionStartedHandler: null,

  render(index) {
    if (!this._boundKeydown) {
      this._boundKeydown = this._onKeydown.bind(this);
      document.addEventListener('keydown', this._boundKeydown);
    }

    const spacing = SPACING_STEPS[index];
    if (spacing === undefined) return;

    // Đổi bước mô phỏng = đổi vật tiêu → bỏ lựa chọn cũ (không lưu nhầm
    // kết quả của khoảng cách trước).
    if (this._lastIndex !== null && this._lastIndex !== index) {
      this._clearSelection();
    }
    this._lastIndex = index;

    const currentRadius = spacing * 0.35;

    const showRedWhite = this._flickerPhase === 0 || this._flickerPhase === 1;
    const showGreen = this._flickerPhase === 0 || this._flickerPhase === 2;

    const topOpacity = showRedWhite ? 1 : 0;
    const bottomOpacity = showRedWhite ? 1 : 0;
    const sideOpacity = showGreen ? 1 : 0;

    const drawShape = (type, cx, cy, r, fill, opacity) => {
      const style = `fill="${fill}" opacity="${opacity}" transition="opacity 0.1s ease-in-out"`;
      switch (type) {
        case 'circle':
          return `<circle cx="${cx}" cy="${cy}" r="${r}" ${style} />`;
        case 'square':
          const s = r * 1.8;
          return `<rect x="${cx - s/2}" y="${cy - s/2}" width="${s}" height="${s}" ${style} />`;
        case 'triangle':
          const h = r * Math.sqrt(3);
          return `<polygon points="${cx},${cy - r} ${cx - r},${cy + h/2} ${cx + r},${cy + h/2}" ${style} />`;
        case 'cross':
          const t = r * 0.4;
          return `<path d="M${cx - r},${cy - t} h${r - t} v-${r - t} h${t * 2} v${r - t} h${r - t} v${t * 2} h-${r - t} v${r - t} h-${t * 2} v-${r - t} h-${r - t} z" ${style} />`;
      }
    };

    const topShape = this._isInverted ? 'triangle' : 'square';
    const topFill = this._isInverted ? TARGET_BOTH_EYES : getTargetRedEyeColor();

    const bottomShape = this._isInverted ? 'square' : 'triangle';
    const bottomFill = this._isInverted ? getTargetRedEyeColor() : TARGET_BOTH_EYES;

    const shapesSVG = [
      drawShape(topShape, CX, CY - spacing, currentRadius, topFill, topOpacity),
      drawShape('circle', CX - spacing, CY, currentRadius, getTargetGreenEyeColor(), sideOpacity),
      drawShape('cross', CX + spacing, CY, currentRadius, getTargetGreenEyeColor(), sideOpacity),
      drawShape(bottomShape, CX, CY + spacing, currentRadius, bottomFill, bottomOpacity)
    ].join('');

    const svg = `
      <svg class="worth4dot-svg" viewBox="0 0 1000 1000" xmlns="http://www.w3.org/2000/svg" style="width: 100%; height: 100%; display: block;">
        ${shapesSVG}
      </svg>
    `;

    const visualAngle = (2 * Math.atan(spacing / 1000) * 180 / Math.PI).toFixed(1);

    const board = document.getElementById('display-board');
    if (!board) return;

    board.style.background = '#FFFFFF';
    board.innerHTML = this._shellHtml(svg, index, spacing, visualAngle);

    this._wire(spacing, visualAngle);
    this._updateSaveUI();
  },

  /** Khuôn B: stage quang học (SVG 4 điểm) + sidepanel điều khiển. */
  _shellHtml(svg, index, spacing, visualAngle) {
    const flickerOn = !!this._flickerTimer;
    const resultBtn = (value) => {
      const pressed = this._selectedRes === value ? 'true' : 'false';
      return `<button type="button" class="vt-btn vt-btn--secondary w4d-res-btn"`
        + ` data-res="${value}" aria-pressed="${pressed}">${value}</button>`;
    };

    return `
      <div id="worth4dot-root" class="vt-shell vt-shell--split w4d-shell" data-test="worth4dot-root">
        <div class="vt-stage w4d-stage" data-test="worth4dot-stage">
          ${svg}
        </div>

        <aside class="vt-sidepanel w4d-panel" aria-label="Bảng điều khiển Worth 4 Dot">
          <header class="w4d-panel__head vt-hud--top">
            <h1 class="vt-hud__title w4d-title">Worth 4 Dot test</h1>
            <span id="worth4dot-flicker-state" class="vt-hud__badge w4d-flicker-state"
              data-test="worth4dot-flicker-state">${flickerOn ? 'Nhấp nháy: Bật' : 'Nhấp nháy: Tắt'}</span>
          </header>

          <div class="w4d-metrics" role="group" aria-label="Thông số mô phỏng">
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Khoảng cách</span>
              <span class="vt-hud__value" data-test="worth4dot-spacing">${spacing}</span>
            </span>
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Bước</span>
              <span class="vt-hud__value">${index + 1}/${SPACING_STEPS.length}</span>
            </span>
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Góc thị giác</span>
              <span class="vt-hud__value" data-test="worth4dot-angle">${visualAngle}°</span>
            </span>
          </div>

          <p class="w4d-instruction">
            <strong>Chỉ định:</strong> mắt phải đeo kính Đỏ, mắt trái đeo kính Xanh.
            Báo cáo <strong>số lượng</strong> khối đen nhìn thấy.
            <span class="w4d-legend">Trên = OD · Hai bên = OS · Dưới = cả 2 mắt</span>
          </p>

          <section class="w4d-results" aria-label="Ghi nhận kết quả">
            <h2 class="w4d-section-label">Ghi nhận kết quả</h2>
            ${RESULT_OPTIONS.map(resultBtn).join('')}
          </section>

          ${renderNoSessionBanner({
            bannerId: 'worth4dot-no-session',
            startButtonId: 'worth4dot-start-exam-btn',
            startButtonTestId: 'worth4dot-start-exam-btn',
            hidden: !!window.__currentExam,
          })}

          <div class="w4d-actions vt-hud-bottom">
            <div class="vt-hud-bottom__actions">
              <button type="button" id="worth4dot-flicker-btn" class="vt-btn vt-btn--secondary w4d-flicker-btn"
                data-test="worth4dot-flicker-btn" aria-pressed="${flickerOn ? 'true' : 'false'}">
                ${flickerOn ? 'Đang nhấp nháy — Tắt' : 'Nhấp nháy luân phiên'}
              </button>
              <button type="button" id="worth4dot-save-btn" class="vt-btn vt-btn--save w4d-save-btn"
                data-test="worth4dot-save-btn" disabled>
                <span data-vt-save-label>Lưu kết quả</span>
              </button>
              ${renderVtDocsLink({ href: VT_DOCS_HREF.worth4dot, testId: 'w4d-doc-link' })}
            </div>
            <div class="vt-hud-bottom__foot">
              <p class="vt-hud-bottom__hint">Chọn 1 đáp án · S lưu kết quả</p>
            </div>
          </div>

          <p id="worth4dot-status" class="w4d-status" role="status" data-test="worth4dot-status"></p>

          <p class="w4d-kbd">
            <kbd>Space</kbd> đảo kênh Đỏ/Chung · <kbd>F</kbd> bật/tắt nhấp nháy
          </p>
        </aside>
      </div>`;
  },

  _wire(spacing, visualAngle) {
    const root = document.getElementById('worth4dot-root');
    if (!root) return;

    const flickerBtn = document.getElementById('worth4dot-flicker-btn');
    if (flickerBtn) {
      flickerBtn.addEventListener('click', () => {
        this.toggleFlicker();
      });
    }

    // Bước 1 của ghi kết quả: chỉ CHỌN đáp án, chưa ghi hồ sơ.
    root.querySelectorAll('.w4d-res-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.dataset.res) return;
        this._selectedRes = btn.dataset.res;
        this._selectedSnapshot = { spacing, visualAngle };
        this._saved = false;
        this._saveAttempted = false;
        this._updateSaveUI();
      });
    });

    // Bước 2: xác nhận mới phát sự kiện EMR.
    const saveBtn = document.getElementById('worth4dot-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult());

    const startBtn = document.getElementById('worth4dot-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    // Ẩn banner "chưa mở phiên" ngay khi phiên khám bắt đầu.
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSaveUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
  },

  /** Đồng bộ lựa chọn, trạng thái nút Lưu, banner phiên khám, dòng trạng thái. */
  _updateSaveUI() {
    const root = document.getElementById('worth4dot-root');
    if (!root) return;

    const selected = this._selectedRes;
    root.querySelectorAll('.w4d-res-btn').forEach((btn) => {
      const active = btn.dataset.res === selected;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const hasSession = !!window.__currentExam;
    const saveBtn = document.getElementById('worth4dot-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle', {
        idleLabel: 'Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: !selected || this._saved,
      });
    }

    const banner = document.getElementById('worth4dot-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const status = document.getElementById('worth4dot-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else if (!selected) {
        status.removeAttribute('data-tone');
        status.textContent = 'Chọn 1 đáp án, sau đó bấm “Lưu kết quả”.';
      } else if (this._saveAttempted && !hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Đã chọn: ${selected} — bấm “Lưu kết quả” để ghi vào hồ sơ.`;
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _clearSelection() {
    this._selectedRes = null;
    this._selectedSnapshot = null;
    this._saved = false;
    this._saveAttempted = false;
  },

  /**
   * Bước 2 — xác nhận lưu. Payload giữ nguyên từng trường so với bản 1 chạm:
   * test_type 'Worth 4 Dot' + 4 khoá clinical_metrics.
   */
  _saveResult() {
    const result = this._selectedRes;
    if (!result) return;

    // Số đo tại thời điểm chọn đáp án (đổi bước/kênh sẽ xoá lựa chọn).
    const snap = this._selectedSnapshot
      || { spacing: SPACING_STEPS[this._lastIndex], visualAngle: null };
    const spacing = snap.spacing;
    const visualAngle = snap.visualAngle
      || (2 * Math.atan(spacing / 1000) * 180 / Math.PI).toFixed(1);

    const payload = {
      test_type: 'Worth 4 Dot',
      clinical_metrics: {
        'Kết quả': result,
        'Khoảng cách': spacing,
        'Góc thị giác': visualAngle + '°',
        'Đảo kênh': this._isInverted ? 'Có' : 'Không'
      }
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));

    // Không báo "đã lưu" khi chưa có phiên khám (examSessionManager cũng đã
    // cảnh báo và không ghi). Người dùng mở phiên rồi bấm Lưu lại.
    this._saveAttempted = true;
    this._saved = !!window.__currentExam;
    this._updateSaveUI();
  },

  randomize() {
    this._isInverted = !this._isInverted;
    // Đảo kênh đổi vai trò 4 hình (Trên/Dưới) → không giữ đáp án đã chọn.
    this._clearSelection();

    const event = new CustomEvent('worth4dot:inverted', {
      detail: { isInverted: this._isInverted }
    });
    window.dispatchEvent(event);

    const state = window.__state;
    if (state && typeof state.stepIndex === 'number') {
      this.render(state.stepIndex);
    }
  },

  toggleFlicker() {
    if (this._flickerTimer) {
      clearInterval(this._flickerTimer);
      this._flickerTimer = null;
      this._flickerPhase = 0;
      const state = window.__state;
      if (state && typeof state.stepIndex === 'number') {
        this.render(state.stepIndex);
      }
    } else {
      this._flickerPhase = 1;
      this._flickerTimer = setInterval(() => {
        this._flickerPhase = this._flickerPhase === 1 ? 2 : 1;
        const state = window.__state;
        if (state && typeof state.stepIndex === 'number') {
          this.render(state.stepIndex);
        }
      }, 500);
    }
  },

  _onKeydown(e) {
    if (e.key.toLowerCase() === 'f') {
      this.toggleFlicker();
    }
  },

  cleanup() {
    if (this._flickerTimer) {
      clearInterval(this._flickerTimer);
      this._flickerTimer = null;
    }
    this._flickerPhase = 0;

    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }

    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }

    this._clearSelection();
    this._lastIndex = null;
  },
};

export default worth4dot;
export { SPACING_STEPS, worth4dot };
