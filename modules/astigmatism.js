/**
 * astigmatism.js — Mặt số đồng hồ loạn thị (Astigmatism Sunburst Dial).
 *
 * Phiên bản đã hiệu chỉnh chuẩn quang học:
 * - Bề dày vạch tỷ lệ thuận với kích thước Canvas (mô phỏng góc thị giác 20/40 - 20/50).
 * - Tâm rỗng, ngăn ngừa nhòe trung tâm do cầu sai (spherical aberration).
 * - Font chữ số tối ưu hiển thị ở khoảng cách xa.
 * - Cụm 36 vạch hướng tâm tĩnh, không xoay. Maddox Indicator xoay để chỉ trục loạn thị.
 * - Tích hợp chế độ Duochrome (Đỏ-Xanh) với phím D.
 */

import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

/** Số vạch trên mặt đồng hồ (36 vạch × 10° = 360°). */
const NUM_LINES = 36;
const ANGLE_STEP = 360 / NUM_LINES; 

/** Các bước góc xoay từ 0° đến 179° (bước nhảy 1°). */
const ROTATION_STEPS = Array.from({ length: 180 }, (_, i) => i);

/** Tỷ lệ bán kính vùng trống ở tâm. Cần đủ lớn để tách biệt các vạch hướng tâm. */
const CENTER_RADIUS_RATIO = 0.08; 

/** Khoảng cách lề cho chữ số (tỷ lệ % so với bán kính). */
const NUMBER_MARGIN_RATIO = 0.12;

/** Tỷ lệ độ dày vạch so với bán kính. Chuẩn ~1.5% - 2.0% để tương đương nét chữ 20/40 ở khoảng cách khám 6m. */
const LINE_WIDTH_RATIO = 0.018; 

// ================================================================
//  Helpers
// ================================================================

/**
 * Vẽ mặt số đồng hồ loạn thị lên canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width     Logical width
 * @param {number} height    Logical height
 * @param {number} dpr       Device pixel ratio
 * @param {number} rotation  Góc xoay (độ)
 * @param {boolean} isDuochrome  Có sử dụng nền Duochrome hay không
 * @param {number|null} highlightHour  Giờ của vạch đậm nhất (null = chưa chọn)
 * @param {boolean} showMaddox  Chỉ vẽ khối V Maddox khi bác sĩ đã chọn trục
 */
function drawDial(ctx, width, height, dpr, rotation, isDuochrome, highlightHour = null, showMaddox = false) {
  const cx = (width * dpr) / 2;
  const cy = (height * dpr) / 2;
  // Bán kính hữu dụng chừa lề
  const radius = Math.min(cx, cy) * 0.95; 
  
  // Tính toán bề dày nét vẽ chuẩn quang học (tỷ lệ với bán kính)
  const lineWidth = Math.max(1, Math.round(radius * LINE_WIDTH_RATIO));

  // ---- Nền ----
  if (isDuochrome) {
    // Chế độ Duochrome: nửa trái Đỏ, nửa phải Xanh
    const fullWidth = width * dpr;
    // Nửa trái - Đỏ
    ctx.fillStyle = '#FF0000';
    ctx.fillRect(0, 0, fullWidth / 2, height * dpr);
    // Nửa phải - Xanh
    ctx.fillStyle = '#00FF00';
    ctx.fillRect(fullWidth / 2, 0, fullWidth / 2, height * dpr);
  } else {
    // Nền trắng (tương phản tối đa)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width * dpr, height * dpr);
  }

  // ---- Vạch lan toả (CỐ ĐỊNH - KHÔNG XOAY) ----
  // Cấu hình nét vẽ đen, đầu vạch vuông góc (butt) để sắc nét
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'butt';

  const innerR = radius * CENTER_RADIUS_RATIO;
  const outerR = radius * (1 - NUMBER_MARGIN_RATIO - 0.05);

  ctx.beginPath();
  for (let i = 0; i < NUM_LINES; i++) {
    const angle = (i * ANGLE_STEP * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    const x1 = cx + innerR * cos;
    const y1 = cy + innerR * sin;
    const x2 = cx + outerR * cos;
    const y2 = cy + outerR * sin;

    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();

  // ---- Vòng tròn trung tâm (đường viền định tâm) ----
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = Math.max(1, lineWidth * 0.6); // Mảnh hơn vạch chính một chút
  ctx.stroke();

  // ---- Số 1–12 (Không xoay, giữ cố định như mặt đồng hồ) ----
  ctx.fillStyle = '#000000';
  // Đảm bảo font chữ đủ lớn để nhận diện rõ ở xa
  const fontSize = Math.max(14, Math.round(radius * 0.15));
  ctx.font = `bold ${fontSize}px 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const numRadius = radius * (1 - NUMBER_MARGIN_RATIO / 2);

  for (let hour = 1; hour <= 12; hour++) {
    // 12h = -90° (Top), 3h = 0° (Right)
    const angle = ((hour * 30 - 90) * Math.PI) / 180;
    const nx = cx + numRadius * Math.cos(angle);
    const ny = cy + numRadius * Math.sin(angle);
    ctx.fillText(String(hour), nx, ny);
  }

  // ---- Highlight vạch đậm nhất (theo giờ đã chọn) ----
  if (highlightHour !== null && !isNaN(highlightHour)) {
    const hAngle = (highlightHour * 30 - 90) * Math.PI / 180;
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 86, 179, 0.55)';
    ctx.lineWidth = Math.max(4, lineWidth * 3);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(cx + innerR * Math.cos(hAngle), cy + innerR * Math.sin(hAngle));
    ctx.lineTo(cx + outerR * Math.cos(hAngle), cy + outerR * Math.sin(hAngle));
    ctx.moveTo(cx - innerR * Math.cos(hAngle), cy - innerR * Math.sin(hAngle));
    ctx.lineTo(cx - outerR * Math.cos(hAngle), cy - outerR * Math.sin(hAngle));
    ctx.stroke();
    ctx.restore();
  }

  // ---- Maddox Indicator (XOAY theo trục loạn thị) ----
  // Mặc định sạch: chưa chọn trục thì không vẽ khối V (tránh hiểu nhầm 0°).
  if (showMaddox) {
    drawMaddoxIndicator(ctx, cx, cy, radius, rotation, lineWidth);
  }
}

/**
 * Vẽ Maddox Indicator (khối V) để chỉ trục loạn thị.
 * Sử dụng nét vẽ đậm gấp đôi và xoay theo góc rotation.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx        Tâm X
 * @param {number} cy        Tâm Y
 * @param {number} radius    Bán kính mặt đồng hồ
 * @param {number} rotation  Góc xoay (độ)
 * @param {number} baseLineWidth  Độ dày nét vẽ cơ bản
 */
function drawMaddoxIndicator(ctx, cx, cy, radius, rotation, baseLineWidth) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotation * Math.PI) / 180);

  // Nét vẽ đậm gấp đôi
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = baseLineWidth * 2;
  ctx.lineCap = 'butt';

  const innerR = radius * CENTER_RADIUS_RATIO;
  const outerR = radius * (1 - NUMBER_MARGIN_RATIO - 0.05);

  // Vẽ khối V (2 vạch cắt nhau một góc 60°)
  // Góc mở 60°, mỗi vạch lệch ±30° so với trục chính
  const halfAngle = 30 * Math.PI / 180;
  
  ctx.beginPath();
  
  // Vạch bên trái của V (góc -30°)
  const leftAngle = -halfAngle;
  const leftCos = Math.cos(leftAngle);
  const leftSin = Math.sin(leftAngle);
  ctx.moveTo(innerR * leftCos, innerR * leftSin);
  ctx.lineTo(outerR * leftCos, outerR * leftSin);
  
  // Vạch bên phải của V (góc +30°)
  const rightAngle = halfAngle;
  const rightCos = Math.cos(rightAngle);
  const rightSin = Math.sin(rightAngle);
  ctx.moveTo(innerR * rightCos, innerR * rightSin);
  ctx.lineTo(outerR * rightCos, outerR * rightSin);
  
  ctx.stroke();

  ctx.restore();
}

// ================================================================
//  Astigmatism Module
// ================================================================

const astigmatism = {
  id: 'astigmatism',
  label: 'Trục loạn thị',
  customControls: true,
  steps: ROTATION_STEPS,
  _canvas: null,
  _isDuochrome: false,
  _keyHandler: null,
  _clickHandler: null,
  _resizeHandler: null,
  _resizeTimer: null,
  _sessionStartedHandler: null,
  _currentIndex: 0,
  _selectedAxis: null,   // Trục trụ âm theo Rule of 30 (0–180°)
  _selectedHour: null,   // Giờ của vạch đậm nhất (0.5–6, bước 0.5h)
  _selectedEye: 'OD',
  _saved: false,
  _saveAttempted: false,

  render(index) {
    this._bindHandlers();
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }

    this._currentIndex = Math.max(0, Math.min(ROTATION_STEPS.length - 1, Number(index) || 0));
    // Ưu tiên trục đã chọn bằng click/arrow; nếu chưa chọn thì dùng index.
    const rotation = this._selectedAxis !== null ? this._selectedAxis : ROTATION_STEPS[this._currentIndex];
    const dpr = window.devicePixelRatio || 1;

    const board = document.getElementById('display-board');
    if (!board) return;

    let canvas = this._canvas;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'astig-canvas';
      this._canvas = canvas;
    }

    board.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'astig-root vt-shell vt-shell--split astig-shell';
    const stage = document.createElement('div');
    stage.className = 'astig-stage';
    stage.setAttribute('data-test', 'astig-stage');
    stage.appendChild(canvas);
    root.appendChild(stage);
    board.appendChild(root);

    if (!this._clickAttached && this._clickHandler) {
      canvas.addEventListener('click', this._clickHandler);
      this._clickAttached = true;
    }

    // Đồng hồ luôn là hình vuông (tròn không co giãn) ở desktop lẫn 390×844.
    const rect = stage.getBoundingClientRect();
    const side = Math.max(1, Math.floor(Math.min(rect.width, rect.height)));
    const logicalW = side;
    const logicalH = side;

    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    drawDial(ctx, logicalW, logicalH, dpr, rotation, this._isDuochrome, this._selectedHour, this._selectedAxis !== null);

    this._renderInfo(root, rotation);
    this._updateSessionUI();
  },

  /** Gắn handler bàn phím/click/resize một lần. */
  _bindHandlers() {
    if (!this._keyHandler) {
      this._keyHandler = (e) => {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          document.dispatchEvent(new CustomEvent('app:back'));
          return;
        }
        if (e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._isDuochrome = !this._isDuochrome;
          this._saved = false;
          this._saveAttempted = false;
          this.render(this._currentIndex);
          return;
        }
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._resetAll();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopImmediatePropagation();
          const delta = e.shiftKey ? 5 : 15;
          const base = this._selectedAxis !== null ? this._selectedAxis : ROTATION_STEPS[this._currentIndex];
          let axis = (base + (e.key === 'ArrowRight' ? delta : -delta) + 180) % 180;
          if (axis === 0) axis = 180;
          this._selectedAxis = axis;
          this._selectedHour = axis === 180 ? 6 : axis / 30;
          this._currentIndex = axis % 180;
          this._saved = false;
          this._saveAttempted = false;
          this.render(this._currentIndex);
        }
      };
      document.addEventListener('keydown', this._keyHandler, true);
    }

    if (!this._clickHandler) {
      this._clickHandler = (e) => {
        const canvas = this._canvas;
        if (!canvas) return;
        const r = canvas.getBoundingClientRect();
        // Mirror Mode: canvas bị lật ngang bằng CSS scaleX(-1) → đảo dấu dx để click đúng trục
        const mirrorRow = typeof document !== 'undefined' ? document.getElementById('workspace-diagnostic') : null;
        const mirrorOn = (mirrorRow && mirrorRow.getAttribute('data-mirror-applied') === 'true')
          || !!(window.__displayManager && window.__displayManager.isMirrorEnabled && window.__displayManager.isMirrorEnabled());
        const dx = (mirrorOn ? -1 : 1) * (e.clientX - r.left - r.width / 2);
        const dy = e.clientY - r.top - r.height / 2;
        if (Math.hypot(dx, dy) < Math.min(r.width, r.height) * 0.08) return;

        // 0° = 12 giờ, tăng theo chiều kim đồng hồ. Bước nửa giờ = 15°.
        const angle = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
        let h = Math.round(angle / 15) * 0.5;
        if (h >= 12) h -= 12;
        if (h === 0) h = 6; // vạch 12h–6h: giờ nhỏ hơn là 6
        const lineHour = h > 6 ? h - 6 : h;
        let axis = (lineHour * 30) % 180;
        if (axis === 0) axis = 180;

        this._selectedHour = lineHour;
        this._selectedAxis = axis;
        this._currentIndex = axis % 180;
        this._saved = false;
        this._saveAttempted = false;
        this.render(this._currentIndex);
      };
    }

    if (!this._resizeHandler) {
      this._resizeHandler = () => {
        if (!this._canvas || !this._canvas.isConnected) return;
        if (this._resizeTimer) clearTimeout(this._resizeTimer);
        this._resizeTimer = setTimeout(() => {
          this._resizeTimer = null;
          if (this._canvas && this._canvas.isConnected) this.render(this._currentIndex);
        }, 80);
      };
      window.addEventListener('resize', this._resizeHandler);
    }

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
  },

  _formatHour(h) {
    const whole = Math.floor(h);
    return h % 1 === 0 ? `${whole}h` : `${whole}h30`;
  },

  /** Đặt lại đồng hồ về trạng thái ban đầu: không trục, không V, nền trắng. */
  _resetAll() {
    this._selectedAxis = null;
    this._selectedHour = null;
    this._currentIndex = 0;
    this._isDuochrome = false;
    this._saved = false;
    this._saveAttempted = false;
    this.render(0);
  },

  _renderInfo(root, rotation) {
    const info = document.createElement('aside');
    info.className = 'astig-info vt-sidepanel astig-panel';
    info.setAttribute('aria-label', 'Bảng điều khiển Trục loạn thị');

    const hasSelection = this._selectedAxis !== null && this._selectedHour !== null;
    let selectionText = 'Nhấp trực tiếp vào vạch đậm nhất trên mặt đồng hồ (bước 0,5 giờ) hoặc dùng ← → để tinh chỉnh.';
    // Chưa chọn trục: ẩn dòng "Maddox V: 0°" để không gợi ý sai là đã có trục.
    let maddoxLine = 'Nhấn [D] để bật/tắt nền Đỏ-Xanh · [R] đặt lại · [S] lưu · [ESC] thoát';
    if (hasSelection) {
      const h2 = this._selectedHour + 6;
      selectionText = `Vạch đậm nhất: <strong>${this._formatHour(this._selectedHour)}–${this._formatHour(h2)}</strong> · Trục trụ âm (Rule of 30): <strong>${this._selectedAxis}°</strong>`;
      maddoxLine = `Maddox V: ${rotation}° · Nhấn [D] để bật/tắt nền Đỏ-Xanh · [R] đặt lại · [S] lưu · [ESC] thoát`;
    }

    info.innerHTML = `
      <header class="astig-head vt-hud--top">
        <h1 class="vt-hud__title astig-title">Trục loạn thị</h1>
        <span class="vt-hud__chip">
          <span class="vt-hud__label">Mắt</span>
          <strong class="vt-hud__value" id="astig-eye-label">${this._selectedEye}</strong>
        </span>
      </header>
      <div class="astig-info__top">
        <div class="astig-info__text">
          <span class="astig-info__selection">${selectionText}</span><br>
          <span class="astig-info__meta">${maddoxLine}</span>
        </div>
        <div class="astig-controls">
          <div class="vt-segmented astig-eye" role="group" aria-label="Chọn mắt đo">
            <button type="button" class="astig-eye-btn" data-eye="OD" aria-pressed="${this._selectedEye === 'OD' ? 'true' : 'false'}">OD</button>
            <button type="button" class="astig-eye-btn" data-eye="OS" aria-pressed="${this._selectedEye === 'OS' ? 'true' : 'false'}">OS</button>
          </div>
          <button id="astig-duo-btn" type="button" class="vt-btn vt-btn--secondary astig-duo-btn"
            aria-pressed="${this._isDuochrome ? 'true' : 'false'}" title="Bật/tắt nền Đỏ-Xanh (phím D)">Nền Đỏ–Xanh</button>
        </div>
      </div>
      <div class="astig-banner">
        ${renderNoSessionBanner({
          bannerId: 'astig-no-session',
          startButtonId: 'astig-start-exam-btn',
          startButtonTestId: 'astig-start-exam-btn',
          hidden: !!window.__currentExam,
        })}
      </div>
      <p id="astig-status" class="astig-status" role="status"></p>
      <div class="astig-actions vt-hud-bottom">
        <div class="vt-hud-bottom__actions">
          <button id="astig-reset-btn" type="button" class="vt-btn vt-btn--secondary" title="Đặt lại đồng hồ về trạng thái ban đầu (phím R)">↺ Đặt lại</button>
          <button id="astig-save-btn" type="button" class="vt-btn vt-btn--save" ${hasSelection ? '' : 'disabled'}>
            <span data-vt-save-label>Lưu vào bệnh án</span>
          </button>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.astigmatism, testId: 'astig-doc-link' })}
        </div>
        <div class="vt-hud-bottom__foot">
          <p class="vt-hud-bottom__hint">Nhấp vạch đậm nhất · ← → tinh chỉnh · S lưu kết quả</p>
        </div>
      </div>
    `;
    root.appendChild(info);

    const resetBtn = info.querySelector('#astig-reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', () => this._resetAll());

    const saveBtn = info.querySelector('#astig-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult(rotation));

    const duoBtn = info.querySelector('#astig-duo-btn');
    if (duoBtn) {
      duoBtn.addEventListener('click', () => {
        this._isDuochrome = !this._isDuochrome;
        this._saved = false;
        this._saveAttempted = false;
        this.render(this._currentIndex);
      });
    }

    info.querySelectorAll('.astig-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eye = btn.dataset.eye === 'OS' ? 'OS' : 'OD';
        if (eye !== this._selectedEye) {
          this._selectedEye = eye;
          this._saved = false;
          this._saveAttempted = false;
        }
        this._updateSessionUI();
      });
    });

    const startBtn = info.querySelector('#astig-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }
  },

  _saveResult(rotation) {
    const hasSelection = this._selectedAxis !== null && this._selectedHour !== null;
    if (!hasSelection) return;

    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Trục loạn thị chưa được lưu.', 'warning');
      }
      return;
    }

    const h2 = this._selectedHour + 6;
    const payload = {
      testId: this.id,
      test_type: 'Astigmatism Dial (Rule of 30)',
      eye_tested: this._selectedEye,
      clinical_metrics: {
        'Mắt': this._selectedEye,
        'Vạch đậm nhất': `${this._formatHour(this._selectedHour)}–${this._formatHour(h2)}`,
        'Trục trụ âm dự kiến': `${this._selectedAxis}°`,
        'Phương pháp': 'Rule of 30 (giờ × 30°)',
        'Maddox V': `${rotation}°`,
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSessionUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu trục trụ âm ${this._selectedAxis}° vào bệnh án.`, 'success');
    }
  },

  _updateSessionUI() {
    const hasSession = !!window.__currentExam;
    const hasSelection = this._selectedAxis !== null && this._selectedHour !== null;

    document.querySelectorAll('.astig-eye-btn').forEach((btn) => {
      const active = btn.dataset.eye === this._selectedEye;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    });
    const eyeLabel = document.getElementById('astig-eye-label');
    if (eyeLabel) eyeLabel.textContent = this._selectedEye;

    const duoBtn = document.getElementById('astig-duo-btn');
    if (duoBtn) {
      duoBtn.setAttribute('aria-pressed', this._isDuochrome ? 'true' : 'false');
      duoBtn.classList.toggle('is-active', this._isDuochrome);
    }

    const banner = document.getElementById('astig-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('astig-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu vào bệnh án',
        blockedLabel: 'Lưu vào bệnh án',
        savedLabel: 'Đã lưu ✓',
        disabled: !hasSelection || this._saved,
      });
    }

    const status = document.getElementById('astig-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else if (!hasSelection) {
        status.removeAttribute('data-tone');
        status.textContent = 'Chọn vạch đậm nhất trên mặt đồng hồ để bật nút lưu.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Đã chọn mắt ${this._selectedEye} — bấm “Lưu vào bệnh án” để ghi vào hồ sơ.`;
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  cleanup() {
    // Rời bài là dọn sạch trạng thái: vào lại không còn trục/giờ/nền cũ.
    this._selectedAxis = null;
    this._selectedHour = null;
    this._currentIndex = 0;
    this._isDuochrome = false;
    this._selectedEye = 'OD';
    this._saved = false;
    this._saveAttempted = false;

    if (this._resizeTimer) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = null;
    }
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }

    const canvas = this._canvas;
    if (canvas && this._clickHandler) canvas.removeEventListener('click', this._clickHandler);
    this._clickAttached = false;
    if (canvas) canvas.remove();
    this._canvas = null;

    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler, true);
      this._keyHandler = null;
    }
    // Không để DOM/link docs của bài cũ sót lại khi chuyển sang bài khác.
    const board = document.getElementById('display-board');
    if (board) board.innerHTML = '';
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },

  destroy() {
    this.cleanup();
  },
};

export default astigmatism;
export { ROTATION_STEPS, astigmatism, drawDial };
