/**
 * retina_amsler.js — Amsler Grid Module
 * ========================================
 *
 * Standalone module for Amsler Grid test.
 * id: 'retina-amsler'
 */

// ================================================================
//  Amsler Grid Module
// ================================================================

const amslerGrid = {
  id: 'retina-amsler',
  label: 'Amsler Grid',
  steps: [0],

  /** Whether we are in dark‑mode (black bg, white lines). */
  _darkMode: true,
  _keyHandler: null,
  _wheelHandler: null,
  _marks: [],              // [{x,y,type:'distortion'|'scotoma'}] theo ô 0–19
  _markMode: 'distortion', // 'distortion' | 'scotoma' | 'erase'
  _painting: false,
  _lastCellKey: null,

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    // Clean up old handlers
    this.destroy();

    board.innerHTML = `
      <div class="amsler-wrapper">
        <div class="amsler-toolbar" style="flex-wrap:wrap;justify-content:center;">
          <span class="amsler-mode-label">${this._darkMode ? 'Nền đen / Kẻ trắng' : 'Nền trắng / Kẻ đen'}</span>
          <button class="amsler-toggle-btn" id="amslerToggleBtn" title="Chuyển đổi tương phản">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <path d="M12 2v20M2 12h20"/>
            </svg>
            Chuyển đổi
          </button>

          <span style="width:1px;height:24px;background:#cbd5e1;"></span>
          <span style="font-size:0.78rem;font-weight:700;color:#475569;">Đánh dấu:</span>
          <button class="amsler-toggle-btn amsler-mark-btn" data-mode="distortion" title="Tô vàng vùng méo hình / sóng lượn">🟨 Méo hình</button>
          <button class="amsler-toggle-btn amsler-mark-btn" data-mode="scotoma" title="Tô đỏ vùng ám điểm / mất lưới">🟥 Ám điểm</button>
          <button class="amsler-toggle-btn amsler-mark-btn" data-mode="erase" title="Xoá ô đã đánh dấu">🧽 Tẩy</button>
          <button class="amsler-toggle-btn" id="amslerSaveBtn" title="Lưu tọa độ vùng tổn thương vào bệnh án" style="background:#15803d;color:#fff;border-color:#15803d;font-weight:700;">💾 Lưu vùng</button>
          <button class="amsler-toggle-btn" id="amslerClearBtn" title="Xoá tất cả đánh dấu">↺ Xoá</button>
          <span class="amsler-hint">(Phím cách / Con lăn: đổi nền)</span>
        </div>
        <div class="amsler-canvas-wrapper">
          <canvas id="amslerCanvas" class="amsler-canvas"></canvas>
        </div>
      </div>
    `;

    this._drawGrid();
    this._wireEvents();
  },

  _drawGrid() {
    const canvas = document.getElementById('amslerCanvas');
    if (!canvas) return;

    const container = canvas.parentElement;
    const size = Math.min(container.clientWidth, container.clientHeight, 600);

    // Barrier 2: Device Pixel Ratio — back the canvas with device pixels
    // so lines stay crisp on Retina / 4K (otherwise the browser upscales a
    // 1× CSS-px buffer and the grid looks blurry).
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width  = size + 'px';
    canvas.style.height = size + 'px';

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

  _drawMarks(ctx, size, cells) {
    if (!this._marks || this._marks.length === 0) return;
    const cell = size / cells;
    ctx.save();
    this._marks.forEach((m) => {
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
    document.getElementById('amslerClearBtn')?.addEventListener('click', () => {
      this._marks = [];
      this._drawGrid();
    });

    document.querySelectorAll('.amsler-mark-btn').forEach((btn) => {
      this._syncMarkButton(btn);
      btn.addEventListener('click', () => {
        this._markMode = btn.dataset.mode || 'distortion';
        document.querySelectorAll('.amsler-mark-btn').forEach((b) => this._syncMarkButton(b));
      });
    });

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

        if (this._markMode === 'erase') {
          this._marks = this._marks.filter((m) => !(m.x === cell.x && m.y === cell.y));
        } else {
          const existing = this._marks.find((m) => m.x === cell.x && m.y === cell.y);
          if (existing) existing.type = this._markMode;
          else this._marks.push({ x: cell.x, y: cell.y, type: this._markMode });
        }
        this._drawGrid();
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

  _syncMarkButton(btn) {
    const active = btn.dataset.mode === this._markMode;
    btn.style.background = active ? '#1d4ed8' : '#fff';
    btn.style.color = active ? '#fff' : '#333';
    btn.style.borderColor = active ? '#1d4ed8' : '#ccc';
  },

  _saveMarks() {
    const distortion = this._marks.filter((m) => m.type === 'distortion');
    const scotoma = this._marks.filter((m) => m.type === 'scotoma');
    if (this._marks.length === 0) {
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa có ô nào được đánh dấu trên lưới Amsler.', 'warning');
      }
      return;
    }
    const fmt = (arr) => arr.map((m) => `(${m.x},${m.y})`).join(' ');
    const payload = {
      test_type: 'Amsler Grid (Macular Mapping)',
      clinical_metrics: {
        'Nền lưới': this._darkMode ? 'Đen/trắng' : 'Trắng/đen',
        'Số ô méo hình': distortion.length,
        'Số ô ám điểm': scotoma.length,
        'Tọa độ méo hình (ô 0–19)': fmt(distortion) || '—',
        'Tọa độ ám điểm (ô 0–19)': fmt(scotoma) || '—',
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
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

  /**
   * Ensure cleanup is called when module is destroyed
   */
  destroy() {
    this.cleanup();
    // Force remove any keyboard handlers that might be attached to document
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
  },
};

export default amslerGrid;
export { amslerGrid };
