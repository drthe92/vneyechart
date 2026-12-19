/**
 * retina_amsler.js — Amsler Grid Module
 * ========================================
 *
 * Standalone module for Amsler Grid test.
 * id: 'retina-amsler'
 */

import { getValidPxPerMm } from '../js/calibration.js';
import {
  renderNoSessionBanner,
  setSaveButtonState,
  confirmDestructiveAction,
  renderVtDocsLink,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

// ================================================================
//  Amsler Grid Module
// ================================================================

const AMSLER_SIZE_MM = 100;        // Lưới Amsler chuẩn 10 cm × 10 cm
const AMSLER_DISTANCE_M = 0.33;    // Cự ly khóa 33 cm

const amslerGrid = {
  id: 'retina-amsler',
  label: 'Amsler Grid',
  steps: [0],

  /** Whether we are in dark‑mode (black bg, white lines). */
  _darkMode: true,
  _keyHandler: null,
  _wheelHandler: null,
  _marksByEye: { OD: [], OS: [] }, // [{x,y,type:'distortion'|'scotoma'}] theo ô 0–19
  _markMode: 'distortion',         // 'distortion' | 'scotoma' | 'erase'
  _painting: false,
  _lastCellKey: null,
  _selectedEye: 'OD',
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,
  _pxPerMm: 0,
  _calibrated: false,

  _getMarks() {
    if (!this._marksByEye[this._selectedEye]) this._marksByEye[this._selectedEye] = [];
    return this._marksByEye[this._selectedEye];
  },

  _sizePx() {
    if (this._calibrated && this._pxPerMm > 0) {
      return Math.round(AMSLER_SIZE_MM * this._pxPerMm);
    }
    const canvas = document.getElementById('amslerCanvas');
    const container = canvas ? canvas.parentElement : null;
    const w = container && container.clientWidth ? container.clientWidth : 480;
    const h = container && container.clientHeight ? container.clientHeight : 480;
    const fallback = Math.min(w, h, 600);
    return Math.max(240, fallback);
  },

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    // Clean up old handlers
    this.destroy();

    this._saved = false;
    this._saveAttempted = false;
    this._pxPerMm = getValidPxPerMm();
    this._calibrated = this._pxPerMm > 0;

    board.innerHTML = `
      <div class="amsler-wrapper amsler-shell">
        <div class="amsler-toolbar vt-hud-bottom vt-hud-bottom--row">
          <span class="amsler-mode-label">${this._darkMode ? 'Nền đen / Kẻ trắng' : 'Nền trắng / Kẻ đen'}</span>
          <button type="button" class="vt-btn vt-btn--secondary amsler-toggle-btn" id="amslerToggleBtn" title="Chuyển đổi tương phản">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"/>
              <path d="M12 2v20M2 12h20"/>
            </svg>
            Chuyển đổi
          </button>

          <div class="vt-segmented amsler-eye" role="group" aria-label="Chọn mắt đo">
            <button type="button" class="amsler-eye-btn" data-eye="OD" aria-pressed="${this._selectedEye === 'OD' ? 'true' : 'false'}">OD</button>
            <button type="button" class="amsler-eye-btn" data-eye="OS" aria-pressed="${this._selectedEye === 'OS' ? 'true' : 'false'}">OS</button>
          </div>

          <span class="amsler-toolbar-sep" aria-hidden="true"></span>
          <span class="amsler-mark-label">Đánh dấu:</span>
          <button type="button" class="vt-btn vt-btn--secondary amsler-toggle-btn amsler-mark-btn" data-mode="distortion" title="Tô vàng vùng méo hình / sóng lượn">🟨 Méo hình</button>
          <button type="button" class="vt-btn vt-btn--secondary amsler-toggle-btn amsler-mark-btn" data-mode="scotoma" title="Tô đỏ vùng ám điểm / mất lưới">🟥 Ám điểm</button>
          <button type="button" class="vt-btn vt-btn--secondary amsler-toggle-btn amsler-mark-btn" data-mode="erase" title="Xoá ô đã đánh dấu">🧽 Tẩy</button>
          <button type="button" class="vt-btn vt-btn--save amsler-save-btn" id="amslerSaveBtn" title="Lưu tọa độ vùng tổn thương vào bệnh án">
            <span data-vt-save-label>Lưu vùng</span>
          </button>
          <button type="button" class="vt-btn vt-btn--danger-ghost amsler-toggle-btn" id="amslerClearBtn" title="Xoá tất cả đánh dấu">↺ Xoá</button>
          <span class="amsler-hint">(Phím cách / Con lăn: đổi nền · S lưu)</span>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.amsler, testId: 'amsler-doc-link' })}
        </div>

        <div class="amsler-banner">
          ${renderNoSessionBanner({
            bannerId: 'amsler-no-session',
            startButtonId: 'amsler-start-exam-btn',
            startButtonTestId: 'amsler-start-exam-btn',
            hidden: !!window.__currentExam,
          })}
          <div id="amsler-calib-warning" class="vt-banner vt-banner--warning amsler-calib-warning"${this._calibrated ? ' hidden' : ''}>
            ⚠️ Chưa hiệu chuẩn màn hình — lưới Amsler đang dùng kích thước tạm thay vì 100 mm tại 0,33 m.
          </div>
          <p id="amsler-status" class="amsler-status" role="status"></p>
        </div>

        <div class="amsler-canvas-wrapper">
          <canvas id="amslerCanvas" class="amsler-canvas"></canvas>
        </div>
      </div>
    `;

    this._drawGrid();
    this._wireEvents();
    this._updateSaveUI();
  },

  _drawGrid() {
    const canvas = document.getElementById('amslerCanvas');
    if (!canvas) return;

    const size = this._sizePx();

    // Barrier 2: Device Pixel Ratio — back the canvas with device pixels
    // so lines stay crisp on Retina / 4K (otherwise the browser upscales a
    // 1× CSS-px buffer and the grid looks blurry).
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    this._applyCanvasSizeStyle(size);

    const ctx = canvas.getContext('2d');
    // Draw in CSS-px coordinates; the scale maps them to device pixels.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg  = this._darkMode ? '#000000' : '#FFFFFF';
    const fg  = this._darkMode ? '#FFFFFF' : '#000000';

    // Fill background
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Grid lines — 20 × 20 cells.
    // Barrier 3 (canvas sub-pixel): snap to half-pixel so a 1px stroke
    // lands on a single device row instead of straddling two (grey blur).
    const cells = 20;
    const step  = size / cells;
    ctx.strokeStyle = fg;
    ctx.lineWidth   = 1;
    ctx.beginPath();
    for (let i = 0; i <= cells; i++) {
      const pos = Math.floor(i * step) + 0.5;
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
    }
    ctx.stroke();

    // Fixation dot at centre
    const cx = size / 2;
    const cy = size / 2;
    const dotRadius = Math.max(3, size * 0.012);

    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(cx, cy, dotRadius, 0, 2 * Math.PI);
    ctx.fill();

    // Vẽ lại các ô đánh dấu (méo hình / ám điểm) — lưu theo ô 0–19.
    this._drawMarks(ctx, size, cells);
  },

  _applyCanvasSizeStyle(size) {
    let style = document.getElementById('amsler-dynamic-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'amsler-dynamic-style';
      document.head.appendChild(style);
    }
    style.textContent = `#amslerCanvas { width: ${size}px; height: ${size}px; }`;
  },

  _drawMarks(ctx, size, cells) {
    const marks = this._getMarks();
    if (!marks || marks.length === 0) return;
    const cell = size / cells;
    ctx.save();
    marks.forEach((m) => {
      if (m.x < 0 || m.y < 0 || m.x >= cells || m.y >= cells) return;
      ctx.fillStyle = m.type === 'scotoma'
        ? 'rgba(239, 68, 68, 0.45)'
        : 'rgba(234, 179, 8, 0.45)';
      ctx.fillRect(m.x * cell, m.y * cell, cell, cell);
    });
    ctx.restore();
  },

  _wireEvents() {
    document.getElementById('amslerToggleBtn')?.addEventListener('click', () => this._toggle());
    document.getElementById('amslerSaveBtn')?.addEventListener('click', () => this._saveMarks());
    document.getElementById('amslerClearBtn')?.addEventListener('click', () => this._clearMarks());

    document.querySelectorAll('.amsler-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._selectEye(btn.dataset.eye === 'OS' ? 'OS' : 'OD'));
    });

    document.querySelectorAll('.amsler-mark-btn').forEach((btn) => {
      this._syncMarkButton(btn);
      btn.addEventListener('click', () => {
        this._markMode = btn.dataset.mode || 'distortion';
        document.querySelectorAll('.amsler-mark-btn').forEach((b) => this._syncMarkButton(b));
      });
    });

    const startBtn = document.getElementById('amsler-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSaveUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    // Mouse wheel toggles on canvas
    const canvas = document.getElementById('amslerCanvas');
    if (canvas) {
      this._wheelHandler = (e) => {
        e.preventDefault();
        this._toggle();
      };
      canvas.addEventListener('wheel', this._wheelHandler, { passive: false });

      const cellFromEvent = (e) => {
        const r = canvas.getBoundingClientRect();
        const x = Math.floor((e.clientX - r.left) / (r.width / 20));
        const y = Math.floor((e.clientY - r.top) / (r.height / 20));
        if (x < 0 || y < 0 || x >= 20 || y >= 20) return null;
        return { x, y };
      };
      const paint = (e) => {
        const cell = cellFromEvent(e);
        if (!cell) return;
        const key = `${cell.x},${cell.y}`;
        if (key === this._lastCellKey) return;
        this._lastCellKey = key;

        const marks = this._getMarks();
        if (this._markMode === 'erase') {
          this._marksByEye[this._selectedEye] = marks.filter((m) => !(m.x === cell.x && m.y === cell.y));
        } else {
          const existing = marks.find((m) => m.x === cell.x && m.y === cell.y);
          if (existing) existing.type = this._markMode;
          else marks.push({ x: cell.x, y: cell.y, type: this._markMode });
        }
        this._saved = false;
        this._drawGrid();
        this._updateSaveUI();
      };
      this._pointerDownHandler = (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        this._painting = true;
        this._lastCellKey = null;
        paint(e);
        canvas.setPointerCapture?.(e.pointerId);
      };
      this._pointerMoveHandler = (e) => {
        if (!this._painting) return;
        e.preventDefault();
        paint(e);
      };
      this._pointerUpHandler = () => {
        this._painting = false;
        this._lastCellKey = null;
      };
      canvas.addEventListener('pointerdown', this._pointerDownHandler);
      canvas.addEventListener('pointermove', this._pointerMoveHandler);
      canvas.addEventListener('pointerup', this._pointerUpHandler);
      canvas.addEventListener('pointercancel', this._pointerUpHandler);
      canvas.addEventListener('pointerleave', this._pointerUpHandler);
    }

    // Barrier 2: redraw on viewport / DPR change so the grid never blurs
    // after a window resize or moving the window to another monitor.
    this._resizeHandler = () => this._drawGrid();
    window.addEventListener('resize', this._resizeHandler);
    if (window.matchMedia) {
      this._dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      this._dprQueryHandler = () => this._drawGrid();
      // Some browsers support addEventListener on MediaQueryList; fall back to addListener.
      if (this._dprQuery.addEventListener) {
        this._dprQuery.addEventListener('change', this._dprQueryHandler);
      } else if (this._dprQuery.addListener) {
        this._dprQuery.addListener(this._dprQueryHandler);
      }
    }
  },

  _selectEye(eye) {
    if (eye !== 'OD' && eye !== 'OS') return;
    if (this._selectedEye !== eye) {
      this._selectedEye = eye;
      this._saved = false;
      this._saveAttempted = false;
    }
    this._drawGrid();
    this._updateSaveUI();
  },

  _syncMarkButton(btn) {
    const active = btn.dataset.mode === this._markMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  },

  _updateSaveUI() {
    const root = document.querySelector('.amsler-shell');
    if (!root) return;

    root.querySelectorAll('.amsler-eye-btn').forEach((btn) => {
      const active = btn.dataset.eye === this._selectedEye;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const hasSession = !!window.__currentExam;
    const banner = document.getElementById('amsler-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('amslerSaveBtn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu vùng',
        blockedLabel: 'Lưu vùng',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = document.getElementById('amsler-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu vùng tổn thương Amsler vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Mắt ${this._selectedEye}: ${this._getMarks().length} ô được đánh dấu — bấm “Lưu vùng” để ghi vào hồ sơ.`;
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  async _clearMarks() {
    const ok = await confirmDestructiveAction({
      title: 'Xoá tất cả đánh dấu',
      message: 'Bạn có chắc muốn xoá toàn bộ các ô đã đánh dấu trên lưới Amsler?',
      confirmLabel: 'Xoá tất cả',
      cancelLabel: 'Huỷ',
      type: 'warning',
    });
    if (!ok) return;
    this._marksByEye[this._selectedEye] = [];
    this._saved = false;
    this._drawGrid();
    this._updateSaveUI();
  },

  _saveMarks() {
    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._saved = false;
      this._updateSaveUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Amsler chưa được lưu.', 'warning');
      }
      return;
    }

    const marks = this._getMarks();
    const distortion = marks.filter((m) => m.type === 'distortion');
    const scotoma = marks.filter((m) => m.type === 'scotoma');
    const fmt = (arr) => arr.map((m) => `(${m.x},${m.y})`).join(' ');
    const payload = {
      testId: this.id,
      test_type: 'Amsler Grid (Macular Mapping)',
      eye_tested: this._selectedEye,
      clinical_metrics: {
        'Mắt': this._selectedEye,
        'Nền lưới': this._darkMode ? 'Đen/trắng' : 'Trắng/đen',
        'Số ô méo hình': distortion.length,
        'Số ô ám điểm': scotoma.length,
        'Tọa độ méo hình (ô 0–19)': fmt(distortion) || '—',
        'Tọa độ ám điểm (ô 0–19)': fmt(scotoma) || '—',
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSaveUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu vùng tổn thương Amsler vào bệnh án.', 'success');
    }
  },

  _toggle() {
    this._darkMode = !this._darkMode;
    this.render();
  },

  cleanup() {
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    if (this._wheelHandler) {
      const canvas = document.getElementById('amslerCanvas');
      if (canvas) canvas.removeEventListener('wheel', this._wheelHandler);
      this._wheelHandler = null;
    }
    const canvas = document.getElementById('amslerCanvas');
    if (canvas) {
      if (this._pointerDownHandler) canvas.removeEventListener('pointerdown', this._pointerDownHandler);
      if (this._pointerMoveHandler) canvas.removeEventListener('pointermove', this._pointerMoveHandler);
      if (this._pointerUpHandler) {
        canvas.removeEventListener('pointerup', this._pointerUpHandler);
        canvas.removeEventListener('pointercancel', this._pointerUpHandler);
        canvas.removeEventListener('pointerleave', this._pointerUpHandler);
      }
    }
    this._pointerDownHandler = null;
    this._pointerMoveHandler = null;
    this._pointerUpHandler = null;
    this._painting = false;
    this._lastCellKey = null;
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
    if (this._dprQuery && this._dprQueryHandler) {
      if (this._dprQuery.removeEventListener) {
        this._dprQuery.removeEventListener('change', this._dprQueryHandler);
      } else if (this._dprQuery.removeListener) {
        this._dprQuery.removeListener(this._dprQueryHandler);
      }
      this._dprQuery = null;
      this._dprQueryHandler = null;
    }
    const style = document.getElementById('amsler-dynamic-style');
    if (style) style.remove();
  },

  /** @deprecated Use cleanup() instead */
  destroy() {
    this.cleanup();
  },

  randomize() {
    // Toggle dark mode - this is the SHUFFLE action for Amsler Grid
    this._darkMode = !this._darkMode;
    this.render();
  },
};

export default amslerGrid;
export { amslerGrid, AMSLER_SIZE_MM, AMSLER_DISTANCE_M };
