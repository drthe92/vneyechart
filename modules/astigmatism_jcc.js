/**
 * astigmatism_jcc.js — Mô phỏng Trụ chéo Jackson (JCC) qua WebGL
 *
 * Bản chất quang học: Áp dụng Convolution Filter có hướng trên GPU
 * để mô phỏng sự giãn nở của khoảng Sturm trên võng mạc.
 *
 * Điều khiển:
 * - Chuột: Click trực tiếp vào Canvas để lật kính (Option 1 / Option 2). Dùng nút trên HUD để chỉnh trục ±5°.
 * - Bàn phím: [1] / [2] để lật kính, [Left] / [Right] xoay trục, [Up] / [Down] tăng/giảm công suất.
 */

import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

class JCCRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    this.ctx2d = null;
    this.is2D = false;
    this.disabled = false;

    // Biến số Lâm sàng
    this.baseAxis = 90; // Trục cơ sở ban đầu (độ)
    this.isOption2 = false; // Trạng thái lật kính (1 hoặc 2)
    this.blurPower = 2.0; // Biên độ nhòe (tương đương công suất JCC)
    this.optotypeSize = 150; // Kích thước thị tiêu mô phỏng
    // Callback sang module vỏ (cập nhật HUD/session, đánh dấu thay đổi).
    this.onStateChange = null;
    this.onUserChange = null;

    if (!this.gl) {
      // FALLBACK CANVAS 2D — Kiosk/Android Box tắt WebGL vẫn phải mô phỏng JCC.
      this.ctx2d = canvas.getContext('2d');
      this.is2D = !!this.ctx2d;
      if (!this.is2D) {
        this.disabled = true;
        if (typeof window.showGlobalDialog === 'function') {
          window.showGlobalDialog('Thiết bị không hỗ trợ WebGL lẫn Canvas 2D. Không thể mô phỏng JCC.', { title: 'JCC Simulation', type: 'error' });
        } else {
          alert('Thiết bị không hỗ trợ WebGL lẫn Canvas 2D. Không thể mô phỏng JCC.');
        }
        return;
      }
      console.warn('[JCC] WebGL không khả dụng — chuyển sang Canvas 2D fallback.');
      this._create2DTarget();
    } else {
      this._initWebGL();
      this._createOptotypeTexture();
    }

    this._boundKeydown = this._onKeydown.bind(this);
    this._boundCanvasClick = this._onCanvasClick.bind(this);
    this._boundResize = this._onResize.bind(this);
  }

  _initWebGL() {
    const gl = this.gl;

    const vsSource = `
      attribute vec2 a_position;
      attribute vec2 a_texCoord;
      varying vec2 v_texCoord;
      void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
        v_texCoord = a_texCoord;
      }
    `;

    const fsSource = `
      precision mediump float;
      uniform sampler2D u_image;
      uniform vec2 u_resolution;
      uniform float u_angle;
      uniform float u_blur_amount;
      varying vec2 v_texCoord;

      void main() {
        float rad = u_angle * 3.14159265359 / 180.0;
        vec2 dir = vec2(cos(rad), sin(rad));

        vec4 sum = vec4(0.0);
        float totalSamples = 31.0;

        for(float i = -15.0; i <= 15.0; i++) {
          vec2 offset = dir * (i * u_blur_amount) / u_resolution;
          sum += texture2D(u_image, v_texCoord + offset);
        }

        gl_FragColor = sum / totalSamples;
      }
    `;

    this.program = this._createProgram(vsSource, fsSource);
    gl.useProgram(this.program);

    const posBuffer = gl.createBuffer();
    this.posBuffer = posBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1,-1, 0,1,   1,-1, 1,1,   -1,1, 0,0,
      -1,1,  0,0,   1,-1, 1,1,   1,1,  1,0
    ]), gl.STATIC_DRAW);

    const positionLoc = gl.getAttribLocation(this.program, "a_position");
    const texCoordLoc = gl.getAttribLocation(this.program, "a_texCoord");

    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(texCoordLoc);
    gl.vertexAttribPointer(texCoordLoc, 2, gl.FLOAT, false, 16, 8);

    this.uLocs = {
      resolution: gl.getUniformLocation(this.program, "u_resolution"),
      angle: gl.getUniformLocation(this.program, "u_angle"),
      blurAmount: gl.getUniformLocation(this.program, "u_blur_amount")
    };
  }

  _createProgram(vsSource, fsSource) {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    this.vs = vs;
    gl.shaderSource(vs, vsSource);
    gl.compileShader(vs);

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    this.fs = fs;
    gl.shaderSource(fs, fsSource);
    gl.compileShader(fs);

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    return prog;
  }

  _createOptotypeTexture() {
    const gl = this.gl;
    const offCanvas = document.createElement('canvas');
    offCanvas.width = 512;
    offCanvas.height = 512;
    const ctx = offCanvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(256, 256, this.optotypeSize, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(256, 256, this.optotypeSize * 0.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillRect(256, 256 - this.optotypeSize*0.2, this.optotypeSize + 10, this.optotypeSize*0.4);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  /**
   * Tạo ảnh mục tiêu 256×256 cho fallback 2D (vòng + thanh ngang).
   * Đây là "texture" nguồn để convolution có hướng.
   * @private
   */
  _create2DTarget() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const s = size / 512; // cùng tỉ lệ với texture WebGL gốc

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, this.optotypeSize * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, this.optotypeSize * 0.6 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillRect(
      size / 2,
      size / 2 - this.optotypeSize * 0.2 * s,
      (this.optotypeSize + 10) * s,
      this.optotypeSize * 0.4 * s
    );

    this._targetCanvas2D = c;
    this._blurCanvas2D = document.createElement('canvas');
    this._blurCanvas2D.width = size;
    this._blurCanvas2D.height = size;
  }

  /**
   * Convolution có hướng trên CPU (31 mẫu, giống shader WebGL).
   * Chỉ chạy lại khi thông số thay đổi (không chạy mỗi frame) nên chi phí
   * 256×256×31 vẫn chấp nhận được trên Android Box.
   * @private
   */
  _rebuildBlurredTarget2D() {
    if (!this._targetCanvas2D || !this._blurCanvas2D) return;
    const size = this._targetCanvas2D.width;
    const srcCtx = this._targetCanvas2D.getContext('2d');
    const dstCtx = this._blurCanvas2D.getContext('2d');
    const src = srcCtx.getImageData(0, 0, size, size).data;
    const dst = dstCtx.createImageData(size, size);

    const axisOffset = this.isOption2 ? -45 : 45;
    const rad = (this.baseAxis + axisOffset) * Math.PI / 180;
    const dirX = Math.cos(rad);
    const dirY = Math.sin(rad);
    const step = this.blurPower * (size / 512);
    const N = 31;
    const half = 15;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let r = 0, g = 0, b = 0;
        for (let i = -half; i <= half; i++) {
          const sx = Math.round(x + dirX * i * step);
          const sy = Math.round(y + dirY * i * step);
          const cx = sx < 0 ? 0 : (sx >= size ? size - 1 : sx);
          const cy = sy < 0 ? 0 : (sy >= size ? size - 1 : sy);
          const idx = (cy * size + cx) * 4;
          r += src[idx];
          g += src[idx + 1];
          b += src[idx + 2];
        }
        const o = (y * size + x) * 4;
        dst.data[o] = r / N;
        dst.data[o + 1] = g / N;
        dst.data[o + 2] = b / N;
        dst.data[o + 3] = 255;
      }
    }
    dstCtx.putImageData(dst, 0, 0);
  }

  /**
   * Vẽ fallback 2D: ảnh đã convolution, scale vừa canvas.
   * @private
   */
  _render2DFrame() {
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!ctx || !w || !h || !this._blurCanvas2D) return;

    this._rebuildBlurredTarget2D();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    const targetSize = Math.min(w, h) * 0.72;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this._blurCanvas2D,
      (w - targetSize) / 2,
      (h - targetSize) / 2,
      targetSize,
      targetSize
    );
  }

  start() {
    if (this.disabled) return;
    this._resizeCanvas();
    document.addEventListener('keydown', this._boundKeydown);
    this.canvas.addEventListener('click', this._boundCanvasClick);
    window.addEventListener('resize', this._boundResize);
    this.renderFrame();
  }

  stop() {
    document.removeEventListener('keydown', this._boundKeydown);
    this.canvas.removeEventListener('click', this._boundCanvasClick);
    window.removeEventListener('resize', this._boundResize);
  }

  _onResize() {
    this._resizeCanvas();
    requestAnimationFrame(() => this.renderFrame());
  }

  _resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, rect.width * dpr);
    this.canvas.height = Math.max(1, rect.height * dpr);
    if (this.gl) {
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  renderFrame() {
    if (this.disabled) return;

    if (this.is2D) {
      this._render2DFrame();
      this._updateHUD();
      return;
    }

    const gl = this.gl;
    gl.clearColor(1.0, 1.0, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Tinh chỉnh Trục (Axis Refinement): Trục nhòe (âm) chéo 45 độ so với trục cơ sở
    // isOption2 = false (Option 1): Nhòe ở +45 độ (Ngược chiều kim đồng hồ)
    // isOption2 = true  (Option 2): Nhòe ở -45 độ (Cùng chiều kim đồng hồ)
    const axisOffset = this.isOption2 ? -45 : 45;
    const currentAngle = this.baseAxis + axisOffset;

    gl.uniform2f(this.uLocs.resolution, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uLocs.angle, currentAngle);
    gl.uniform1f(this.uLocs.blurAmount, this.blurPower * (window.devicePixelRatio || 1));

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this._updateHUD();
  }

  /** Báo cho module biết người dùng vừa đổi thông số (cần reset trạng thái đã lưu). */
  _notifyUserChange() {
    if (typeof this.onUserChange === 'function') {
      try { this.onUserChange(); } catch (e) { /* ignore */ }
    }
  }

  /** Báo cho module cập nhật trạng thái HUD/banner/nút lưu. */
  _notifyStateChange() {
    if (typeof this.onStateChange === 'function') {
      try { this.onStateChange(); } catch (e) { /* ignore */ }
    }
  }

  /** Có modal/dialog/sidebar đang mở chặn phím tắt bài test không? */
  _isKeyBlocked() {
    try {
      const sidebar = document.getElementById('sidebar');
      if (sidebar && !sidebar.classList.contains('sidebar-hidden')) return true;
      const overlays = document.querySelectorAll(
        '.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, .remote-modal-overlay, .vt-dialog-overlay, .okn-warning-overlay, .custom-modal'
      );
      for (const el of overlays) {
        const cs = window.getComputedStyle(el);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' &&
            el.getBoundingClientRect().width > 0) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  _updateHUD() {
    const optionEl = document.getElementById('jcc-option-value');
    if (optionEl) optionEl.textContent = this.isOption2 ? '2' : '1';
    const powerEl = document.getElementById('jcc-power-value');
    if (powerEl) powerEl.textContent = this.blurPower.toFixed(1);
    const axisEl = document.getElementById('jcc-axis-value');
    if (axisEl) axisEl.textContent = `${this.baseAxis}°`;
    const root = document.getElementById('jcc-root');
    if (root) root.dataset.option = this.isOption2 ? '2' : '1';
    const flipBtn = document.getElementById('jcc-btn-flip');
    if (flipBtn) flipBtn.setAttribute('aria-pressed', this.isOption2 ? 'true' : 'false');
    this._notifyStateChange();
  }

  _onCanvasClick() {
    this.isOption2 = !this.isOption2;
    this._notifyUserChange();
    requestAnimationFrame(() => this.renderFrame());
  }

  _onKeydown(e) {
    // Chặn phím khi sidebar/modal đang mở (tránh đổi kính sau lưng menu).
    if (this._isKeyBlocked()) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;

    let updated = false;
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        e.stopImmediatePropagation();
        document.dispatchEvent(new CustomEvent('app:back'));
        return;
      case '1':
        this.isOption2 = false;
        updated = true;
        break;
      case '2':
        this.isOption2 = true;
        updated = true;
        break;
      case 'ArrowLeft':
        this.baseAxis = (this.baseAxis - 5 + 180) % 180;
        updated = true;
        break;
      case 'ArrowRight':
        this.baseAxis = (this.baseAxis + 5) % 180;
        updated = true;
        break;
      case 'ArrowUp':
        this.blurPower = Math.min(10.0, this.blurPower + 0.5);
        updated = true;
        break;
      case 'ArrowDown':
        this.blurPower = Math.max(0.0, this.blurPower - 0.5);
        updated = true;
        break;
    }

    if (updated) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this._notifyUserChange();
      requestAnimationFrame(() => this.renderFrame());
    }
  }
}

const jccModule = {
  id: 'jcc-simulation',
  label: 'Mô phỏng JCC (Trụ chéo Jackson)',
  customControls: true,
  steps: ['jcc'],
  _renderer: null,
  _selectedEye: 'OD',
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,

  render(idx) {
    const board = document.getElementById('display-board');
    if (!board) return;

    // Cleanup previous renderer if exists
    if (this._renderer) {
      this.cleanup();
    }
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }

    this._saved = false;
    this._saveAttempted = false;
    if (this._selectedEye !== 'OD' && this._selectedEye !== 'OS') this._selectedEye = 'OD';

    board.innerHTML = `
      <div id="jcc-root" class="vt-shell vt-shell--split jcc-shell" data-test="jcc-root">
        <div id="jcc-stage" class="vt-stage jcc-stage" data-test="jcc-stage">
          <canvas id="jcc-canvas" class="jcc-canvas" title="Click để lật kính"></canvas>
        </div>

        <aside id="jcc-sidebar" class="vt-sidepanel jcc-panel" aria-label="Bảng điều khiển JCC">
          <h1 class="vt-hud__title jcc-title">Mô phỏng JCC (Trụ chéo Jackson)</h1>
          <p class="jcc-hint">Click vùng đo hoặc phím [1]/[2] để lật kính · ←/→ xoay trục · ↑/↓ công suất.</p>

          <div class="jcc-metrics vt-hud--top" role="group" aria-label="Thông số JCC">
            <div class="jcc-metric">
              <span class="jcc-metric__label">Lựa chọn</span>
              <strong id="jcc-option-value" class="jcc-metric__value" data-test="jcc-option-value">1</strong>
            </div>
            <div class="jcc-metric">
              <span class="jcc-metric__label">Công suất</span>
              <strong id="jcc-power-value" class="jcc-metric__value" data-test="jcc-power-value">2.0</strong>
            </div>
            <div class="jcc-metric">
              <span class="jcc-metric__label">Trục cơ sở</span>
              <strong id="jcc-axis-value" class="jcc-metric__value" data-test="jcc-axis-value">90°</strong>
            </div>
          </div>

          <div class="jcc-eye-wrap">
            <span class="jcc-group__label">Mắt đo</span>
            <div class="vt-segmented jcc-eye" role="group" aria-label="Chọn mắt đo">
              <button type="button" class="jcc-eye-btn" data-eye="OD" aria-pressed="${this._selectedEye === 'OD' ? 'true' : 'false'}">OD</button>
              <button type="button" class="jcc-eye-btn" data-eye="OS" aria-pressed="${this._selectedEye === 'OS' ? 'true' : 'false'}">OS</button>
            </div>
          </div>

          <div class="jcc-group">
            <span class="jcc-group__label">Công suất mô phỏng</span>
            <div class="jcc-control-row">
              <button id="jcc-btn-power-minus" type="button" class="vt-btn vt-btn--secondary"
                data-test="jcc-power-minus" aria-label="Giảm công suất">−</button>
              <span class="jcc-value">0.5 bước</span>
              <button id="jcc-btn-power-plus" type="button" class="vt-btn vt-btn--secondary"
                data-test="jcc-power-plus" aria-label="Tăng công suất">+</button>
            </div>
          </div>

          <div class="jcc-group">
            <span class="jcc-group__label">Tinh chỉnh trục</span>
            <div class="jcc-control-row">
              <button id="jcc-btn-axis-plus" type="button" class="vt-btn vt-btn--secondary jcc-axis-btn jcc-axis-btn--plus"
                data-test="jcc-axis-plus" title="Bệnh nhân chọn 1 → xoay +5°">+5° ↺ (Chọn 1)</button>
              <button id="jcc-btn-axis-minus" type="button" class="vt-btn vt-btn--secondary jcc-axis-btn jcc-axis-btn--minus"
                data-test="jcc-axis-minus" title="Bệnh nhân chọn 2 → xoay -5°">-5° ↻ (Chọn 2)</button>
            </div>
          </div>

          <button id="jcc-btn-flip" type="button" class="vt-btn vt-btn--primary jcc-flip-btn"
            data-test="jcc-flip" aria-pressed="false">Lật kính (1 / 2)</button>

          <div class="jcc-banner">
            ${renderNoSessionBanner({
              bannerId: 'jcc-no-session',
              startButtonId: 'jcc-start-exam-btn',
              startButtonTestId: 'jcc-start-exam-btn',
              hidden: !!window.__currentExam,
            })}
          </div>
          <p id="jcc-status" class="jcc-status" role="status"></p>

          <div class="jcc-actions vt-hud-bottom">
            <div class="vt-hud-bottom__actions">
              <button id="jcc-save-btn" type="button" class="vt-btn vt-btn--save" data-test="jcc-save-btn">
                <span data-vt-save-label>Lưu kết quả</span>
              </button>
              ${renderVtDocsLink({ href: VT_DOCS_HREF.jcc, testId: 'jcc-doc-link' })}
            </div>
            <div class="vt-hud-bottom__foot">
              <p class="vt-hud-bottom__hint">Click/[1]/[2] lật kính · S lưu kết quả</p>
            </div>
          </div>
        </aside>
      </div>
    `;

    const canvas = board.querySelector('#jcc-canvas');
    this._renderer = new JCCRenderer(canvas);
    this._renderer.onStateChange = () => this._updateSessionUI();
    this._renderer.onUserChange = () => {
      this._saved = false;
      this._saveAttempted = false;
      this._updateSessionUI();
    };

    const r = this._renderer;
    const flipBtn = document.getElementById('jcc-btn-flip');
    if (flipBtn) {
      flipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        r.isOption2 = !r.isOption2;
        r._notifyUserChange();
        requestAnimationFrame(() => r.renderFrame());
      });
    }
    const axisPlus = document.getElementById('jcc-btn-axis-plus');
    if (axisPlus) {
      axisPlus.addEventListener('click', (e) => {
        e.stopPropagation();
        r.baseAxis = (r.baseAxis + 5) % 180;
        r._notifyUserChange();
        requestAnimationFrame(() => r.renderFrame());
      });
    }
    const axisMinus = document.getElementById('jcc-btn-axis-minus');
    if (axisMinus) {
      axisMinus.addEventListener('click', (e) => {
        e.stopPropagation();
        r.baseAxis = (r.baseAxis - 5 + 180) % 180;
        r._notifyUserChange();
        requestAnimationFrame(() => r.renderFrame());
      });
    }
    const powerMinus = document.getElementById('jcc-btn-power-minus');
    if (powerMinus) {
      powerMinus.addEventListener('click', (e) => {
        e.stopPropagation();
        r.blurPower = Math.max(0.0, r.blurPower - 0.5);
        r._notifyUserChange();
        requestAnimationFrame(() => r.renderFrame());
      });
    }
    const powerPlus = document.getElementById('jcc-btn-power-plus');
    if (powerPlus) {
      powerPlus.addEventListener('click', (e) => {
        e.stopPropagation();
        r.blurPower = Math.min(10.0, r.blurPower + 0.5);
        r._notifyUserChange();
        requestAnimationFrame(() => r.renderFrame());
      });
    }

    board.querySelectorAll('.jcc-eye-btn').forEach((btn) => {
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

    const saveBtn = document.getElementById('jcc-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult());

    const startBtn = document.getElementById('jcc-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._renderer.start();
    this._updateSessionUI();
  },

  _updateSessionUI() {
    const hasSession = !!window.__currentExam;
    const eye = this._selectedEye;

    document.querySelectorAll('.jcc-eye-btn').forEach((btn) => {
      const active = btn.dataset.eye === eye;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const banner = document.getElementById('jcc-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('jcc-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu kết quả',
        blockedLabel: 'Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = document.getElementById('jcc-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = `Đã lưu kết quả JCC mắt ${eye} vào hồ sơ phiên khám.`;
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả JCC chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Mắt ${eye} — bấm “Lưu kết quả” để ghi vào hồ sơ.`;
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _saveResult() {
    const r = this._renderer;
    if (!r) return;
    const eye = this._selectedEye === 'OS' ? 'OS' : 'OD';

    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._saved = false;
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả JCC chưa được lưu.', 'warning');
      }
      return;
    }

    const payload = {
      testId: this.id,
      test_type: 'JCC (Jackson Cross Cylinder)',
      eye_tested: eye,
      clinical_metrics: {
        'Mắt': eye,
        'Lựa chọn': r.isOption2 ? '2' : '1',
        'Trục cơ sở': `${r.baseAxis}°`,
        'Công suất mô phỏng': Number(r.blurPower.toFixed(1)),
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSessionUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu kết quả JCC mắt ${eye} vào bệnh án.`, 'success');
    }
  },

  saveResults() {
    this._saveResult();
    return this._saved === true;
  },

  cleanup() {
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    if (this._renderer) {
      this._renderer.stop();
      const gl = this._renderer.gl;

      if (gl) {
        // Detach and delete shaders
        gl.detachShader(this._renderer.program, this._renderer.vs);
        gl.detachShader(this._renderer.program, this._renderer.fs);
        gl.deleteShader(this._renderer.vs);
        gl.deleteShader(this._renderer.fs);

        // Delete buffer
        gl.deleteBuffer(this._renderer.posBuffer);

        // Delete program and texture
        gl.deleteProgram(this._renderer.program);
        gl.deleteTexture(this._renderer.texture);
      }

      this._renderer = null;
    }
    this._saved = false;
    this._saveAttempted = false;
    this._selectedEye = 'OD';
  }
};

export default jccModule;
export { jccModule };
