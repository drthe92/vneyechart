/**
 * neuro_okn.js — Optokinetic Nystagmus (OKN) Test
 * =================================================
 * Module id: 'neuro-okn'
 *
 * Nâng cấp lâm sàng:
 * - 5 chế độ khám: nhũ nhi, bất đối xứng Mũi–Thái dương, vờ mù, Cogan/COMA, Parinaud.
 * - Khóa tần số thời gian f_t = f_s × v trong khoảng an toàn (≤ 12 Hz; mục tiêu 6 Hz).
 * - Quy đổi cpd → MAR / Snellen / LogMAR theo chuẩn grating acuity.
 * - Khoảng cách khám mặc định 50 cm (40–100 cm).
 * - Nhãn chiều giải phẫu T→N / N→T tự động theo mắt OD/OS.
 * - Lưu kết quả vào EMR + mở tài liệu y khoa ngay trong app.
 * - WebGL, fallback Canvas 2D khi thiếu WebGL.
 */

import { getActiveNearDistanceM } from '../js/calibration.js';

// ================================================================
//  Constants
// ================================================================

const DIRECTIONS = {
  LEFT_TO_RIGHT: { id: 'LTR', label: 'Trái → Phải', glVal: 0 },
  RIGHT_TO_LEFT: { id: 'RTL', label: 'Phải → Trái', glVal: 1 },
  UP:            { id: 'UP',  label: 'Dưới → Lên', glVal: 2 },
  DOWN:          { id: 'DOWN', label: 'Trên → Xuống', glVal: 3 },
};
const DIRECTION_KEYS = Object.keys(DIRECTIONS);

const OKN_DEFAULT_DISTANCE_CM = 50;
const OKN_MIN_DISTANCE_CM = 40;
const OKN_MAX_DISTANCE_CM = 100;
const TARGET_TEMPORAL_HZ = 6.0;
const MAX_TEMPORAL_HZ = 12.0;
const CPD_MIN = 0.5;
const CPD_MAX = 40.0;
const VEL_MIN = 0.3;
const VEL_MAX = 20.0;

const INFANT_PRESETS = [
  { cpd: 0.5, vel: 10.0, label: '0.5 cpd · Đếm ngón tay / làm quen', note: '≥ 20/1200 · f_t 5 Hz' },
  { cpd: 1.5, vel: 4.0,  label: '1.5 cpd · Sơ sinh 0–1 tháng', note: '≈ 20/400 (6/120) · f_t 6 Hz' },
  { cpd: 2.0, vel: 3.0,  label: '2.0 cpd · 2–3 tháng', note: '≈ 20/300 (6/90) · f_t 6 Hz' },
  { cpd: 3.0, vel: 2.0,  label: '3.0 cpd · 6 tháng', note: '≈ 20/200 (6/60) · f_t 6 Hz' },
  { cpd: 6.0, vel: 1.0,  label: '6.0 cpd · 9 tháng', note: '≈ 20/100 (6/30) · f_t 6 Hz' },
  { cpd: 10.0, vel: 0.6, label: '10.0 cpd · 12 tháng', note: '≈ 20/60 (6/18) · f_t 6 Hz' },
  { cpd: 15.0, vel: 0.4, label: '15.0 cpd · 18–24 tháng', note: '≈ 20/40 (6/12) · f_t 6 Hz' },
];

const MALINGERING_PRESETS = [
  { cpd: 1.0, vel: 6.0, label: '1.0 cpd (≈ 20/600)', note: 'f_t 6 Hz' },
  { cpd: 3.0, vel: 2.0, label: '3.0 cpd (≈ 20/200)', note: 'f_t 6 Hz' },
  { cpd: 6.0, vel: 1.0, label: '6.0 cpd (≈ 20/100)', note: 'f_t 6 Hz' },
];

const CLINICAL_MODES = {
  infant: {
    label: 'Đo thị lực khách quan trẻ nhũ nhi (0–24 tháng)',
    short: 'Nhũ nhi',
    cpd: 1.5,
    vel: 4.0,
    eye: 'OU',
    direction: 'LTR',
    help: 'Chọn mốc cpd tương ứng lứa tuổi. Hệ thống tự đặt vận tốc để f_t ≈ 6 Hz. Bé nhìn dải sọc; nếu có OKN, thị lực quy đổi đạt mốc đang chọn.',
    presets: INFANT_PRESETS,
    outcomes: [
      'Có OKN — thị lực quy đổi đạt mức đã chọn',
      'Không có OKN — giảm/mất thị lực tương ứng',
      'OKN không đều/không đối xứng — cần đánh giá thêm',
    ],
  },
  asymmetry: {
    label: 'Khám bất đối xứng Mũi – Thái dương (Ciancia / Nhược thị)',
    short: 'Bất đối xứng',
    cpd: 0.5,
    vel: 12.0,
    eye: 'OD',
    direction: 'RTL',
    help: 'Khám đơn nhãn: che mắt còn lại. So sánh pha nhanh của OKN khi sọc chạy T→N và N→T. Bất đối xứng N→T kéo dài sau 6 tháng gợi ý lác trong bẩm sinh / nhược thị sớm.',
    presets: [],
    outcomes: [
      'Đối xứng 2 chiều (Bình thường)',
      'Giảm/Mất chiều Mũi → Thái dương (Dương tính bất đối xứng Nasotemporal — gợi ý Lác trong bẩm sinh / Nhược thị sớm)',
    ],
  },
  malingering: {
    label: 'Kiểm tra vờ mù / Mù chức năng',
    short: 'Vờ mù',
    cpd: 1.0,
    vel: 6.0,
    eye: 'OU',
    direction: 'LTR',
    help: 'OKN là phản xạ không tự chủ. Nếu có OKN, đường dẫn truyền tới V1 còn nguyên vẹn; thị lực thực tế đạt tối thiểu mức quy đổi của cpd đang dùng.',
    presets: MALINGERING_PRESETS,
    outcomes: [
      'Có phản xạ OKN (+) — đường dẫn truyền V1 còn nguyên vẹn (gợi ý giảm thị lực chức năng / vờ mù)',
      'Không có phản xạ OKN (−)',
    ],
  },
  cogan: {
    label: 'Định khu Thùy Đỉnh (Cogan) & Mất vận nhãn COMA',
    short: 'Cogan / COMA',
    cpd: 0.5,
    vel: 12.0,
    eye: 'OU',
    direction: 'LTR',
    help: 'Khám hai mắt, so sánh OKN khi sọc chạy sang phải và sang trái. Giảm OKN về phía bán cầu tổn thương gợi ý Cogan (+); mất pha nhanh, mắt kẹt ở góc hốc mắt gợi ý COMA.',
    presets: [],
    outcomes: [
      'Đối xứng 2 bên',
      'Giảm OKN khi sọc chạy sang Phải (gợi ý tổn thương thùy đỉnh Phải — Cogan +)',
      'Giảm OKN khi sọc chạy sang Trái (gợi ý tổn thương thùy đỉnh Trái — Cogan +)',
      'Mất pha nhanh, mắt kẹt ở góc hốc mắt (gợi ý COMA)',
    ],
  },
  parinaud: {
    label: 'Hội chứng Parinaud (Trung não lưng)',
    short: 'Parinaud',
    cpd: 0.5,
    vel: 10.0,
    eye: 'OU',
    direction: 'DOWN',
    help: 'Dùng sọc chạy từ trên xuống dưới để kích thích pha nhanh giật ngược lên, bộc lộ rung giật quy tụ – rút nhãn cầu.',
    presets: [],
    outcomes: [
      'Có rung giật quy tụ – rút nhãn cầu (Parinaud +)',
      'Không có dấu hiệu Parinaud',
    ],
  },
};

const MODE_KEYS = Object.keys(CLINICAL_MODES);

// ================================================================
//  Optics / clinical helpers
// ================================================================

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * PPD = số pixel vật lý trên 1 độ góc nhìn.
 * Tương đương 2 × D(m) × 1000 × pxPerMm × tan(0.5°).
 */
function calculatePPD(distanceM, ppi) {
  if (!ppi || ppi <= 0) return 96.0;
  const MM_PER_INCH = 25.4;
  const pxPerMm = ppi / MM_PER_INCH;
  const oneDegMm = distanceM * 1000.0 * Math.tan(Math.PI / 180.0);
  return oneDegMm * pxPerMm;
}

function getStripeWidth(ppd, cpd) {
  if (cpd <= 0 || ppd <= 0) return 20;
  return ppd / (2.0 * cpd);
}

/** 1 cycle = 2 × MAR; MAR = 30 / f_s (arcmin). */
function getAcuityFromCpd(cpd) {
  const fs = clamp(parseFloat(cpd) || CPD_MIN, CPD_MIN, CPD_MAX);
  const mar = 30 / fs;
  const snellenFtDen = 20 * mar;
  const snellenMDen = 6 * mar;
  const logmar = Math.log10(mar);
  return {
    cpd: fs,
    mar,
    snellenFt: `20/${Math.round(snellenFtDen)}`,
    snellenM: `6/${Math.round(snellenMDen)}`,
    logmar,
    text: `≈ ${`20/${Math.round(snellenFtDen)}`} (${`6/${Math.round(snellenMDen)}`} · LogMAR ${logmar.toFixed(2)})`,
  };
}

function getTemporalHz(cpd, angVel) {
  return (parseFloat(cpd) || 0) * (parseFloat(angVel) || 0);
}

function directionLabelFor(mode, eye, dirKey) {
  if (mode === 'asymmetry' && (eye === 'OD' || eye === 'OS')) {
    if (dirKey === 'RTL') return eye === 'OD' ? 'Thái dương → Mũi (T→N)' : 'Mũi → Thái dương (N→T)';
    if (dirKey === 'LTR') return eye === 'OD' ? 'Mũi → Thái dương (N→T)' : 'Thái dương → Mũi (T→N)';
  }
  return DIRECTIONS[dirKey]?.label || '';
}

// ================================================================
//  Warning Dialog
// ================================================================

function showWarningDialog(onConfirm) {
  document.querySelectorAll('.okn-warning-overlay').forEach((el) => el.remove());
  const overlay = document.createElement('div');
  overlay.className = 'okn-warning-overlay';
  const box = document.createElement('div');
  box.className = 'okn-warning-box';
  box.innerHTML = `
    <div class="okn-warning-title">⚠ CẢNH BÁO AN TOÀN LÂM SÀNG</div>
    <div class="okn-warning-body">
      <p class="okn-warning-danger">Chống chỉ định tuyệt đối:</p>
      <p>Khởi chạy test OKN trên bệnh nhân có tiền sử</p>
      <p class="okn-warning-danger"><strong>ĐỘNG KINH NHẠY CẢM ÁNH SÁNG</strong></p>
      <p class="okn-warning-sub">(Photosensitive epilepsy)</p>
      <p class="okn-warning-sub">Hệ thống đã giới hạn f_t ≤ 12 Hz; vẫn cần theo dõi lâm sàng.</p>
    </div>
    <div class="okn-warning-check-row">
      <input type="checkbox" id="okn-warning-check" />
      <label for="okn-warning-check">Tôi đã đọc và hiểu cảnh báo trên.</label>
    </div>
    <div class="okn-warning-actions">
      <button class="okn-warning-btn okn-warning-btn-confirm" disabled>Xác nhận & Bắt đầu</button>
      <button class="okn-warning-btn okn-warning-btn-cancel">Huỷ</button>
    </div>
  `;
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  const check = box.querySelector('#okn-warning-check');
  const confirmBtn = box.querySelector('.okn-warning-btn-confirm');
  const cancelBtn = box.querySelector('.okn-warning-btn-cancel');
  check.addEventListener('change', () => { confirmBtn.disabled = !check.checked; });
  confirmBtn.addEventListener('click', () => { if (!check.checked) return; overlay.remove(); onConfirm(); });
  cancelBtn.addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
}

// ================================================================
//  OKN Renderer (WebGL + Canvas 2D fallback)
// ================================================================

class WebGLOKNRenderer {
  constructor(canvas, hudElement) {
    this.canvas = canvas;
    this.hud = hudElement;
    this.gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    this.ctx2d = null;
    this.disabled = false;

    this.cpd = 2.0;
    this.angVelDeg = 20.0;
    this.direction = 0;
    this._currentDirKey = 'LEFT_TO_RIGHT';
    this.distanceM = null;
    this.ppi = 96;
    this._ppd = 96.0;
    this._temporalHz = 0;
    this.eye = 'OU';
    this.mode = 'infant';
    this.autoLock = true;
    this.onExit = null;
    this.onParamsChange = null;

    this.running = false;
    this.paused = false;
    this._animId = null;
    this._startTime = 0;
    this._pauseTime = 0;
    this._totalPausedDuration = 0;

    if (!this.gl) {
      this.ctx2d = canvas.getContext('2d');
      if (!this.ctx2d) {
        this.disabled = true;
        if (typeof window.showGlobalDialog === 'function') {
          window.showGlobalDialog('Thiết bị không hỗ trợ WebGL lẫn Canvas 2D. Không thể chạy OKN Test.', { title: 'OKN Test', type: 'error' });
        } else {
          alert('Thiết bị không hỗ trợ WebGL lẫn Canvas 2D. Không thể chạy OKN Test.');
        }
        return;
      }
      console.warn('[OKN] WebGL không khả dụng — chuyển sang Canvas 2D fallback.');
    } else {
      this._initWebGL();
    }
    this._boundKeydown = this._onKeydown.bind(this);
    this._boundResize = this._resizeCanvas.bind(this);
  }

  _initWebGL() {
    const gl = this.gl;
    const vsSource = `
      attribute vec2 a_position;
      void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
    `;
    const fsSource = `
      precision mediump float;
      uniform float u_ppd;
      uniform float u_cpd;
      uniform float u_velPxPerSec;
      uniform float u_time;
      uniform int u_direction;
      void main() {
        float safe_cpd = max(0.1, u_cpd);
        float stripeWidth = max(1.0, u_ppd / (2.0 * safe_cpd));
        float offset = u_time * u_velPxPerSec;
        float pos = 0.0;
        if (u_direction == 0) pos = gl_FragCoord.x - offset;
        else if (u_direction == 1) pos = gl_FragCoord.x + offset;
        else if (u_direction == 2) pos = gl_FragCoord.y - offset;
        else pos = gl_FragCoord.y + offset;
        float color = step(stripeWidth, mod(pos, stripeWidth * 2.0));
        gl_FragColor = vec4(color, color, color, 1.0);
      }
    `;
    this.program = this._createProgram(vsSource, fsSource);
    gl.useProgram(this.program);
    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1,
    ]), gl.STATIC_DRAW);
    const positionLocation = gl.getAttribLocation(this.program, 'a_position');
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
    this.uLocs = {
      ppd: gl.getUniformLocation(this.program, 'u_ppd'),
      cpd: gl.getUniformLocation(this.program, 'u_cpd'),
      velPxPerSec: gl.getUniformLocation(this.program, 'u_velPxPerSec'),
      time: gl.getUniformLocation(this.program, 'u_time'),
      direction: gl.getUniformLocation(this.program, 'u_direction'),
    };
  }

  _createProgram(vsSource, fsSource) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    return program;
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }

  /**
   * Cập nhật thông số + khóa an toàn f_t ≤ 12 Hz.
   * @param {{cpd?:number, angVel?:number, direction?:string}} params
   */
  setParams(params = {}) {
    if (params.cpd != null) {
      this.cpd = clamp(parseFloat(params.cpd), CPD_MIN, CPD_MAX);
      if (this.autoLock && params.angVel == null) {
        this.angVelDeg = clamp(TARGET_TEMPORAL_HZ / this.cpd, VEL_MIN, VEL_MAX);
      }
    }
    if (params.angVel != null) {
      this.angVelDeg = clamp(parseFloat(params.angVel), VEL_MIN, VEL_MAX);
    }
    if (params.direction != null) {
      const key = DIRECTIONS[params.direction] ? params.direction : 'LEFT_TO_RIGHT';
      this.direction = DIRECTIONS[key].glVal;
      this._currentDirKey = key;
    }

    // Trần an toàn tuyệt đối: f_t = f_s × v ≤ 12 Hz.
    const maxVel = MAX_TEMPORAL_HZ / this.cpd;
    if (this.angVelDeg > maxVel) this.angVelDeg = Math.max(VEL_MIN, maxVel);
    this._temporalHz = getTemporalHz(this.cpd, this.angVelDeg);

    this._updateHUD();
    if (typeof this.onParamsChange === 'function') {
      this.onParamsChange({
        cpd: this.cpd,
        angVel: this.angVelDeg,
        direction: this._currentDirKey,
        temporalHz: this._temporalHz,
      });
    }
  }

  _directionLabel() {
    return directionLabelFor(this.mode, this.eye, this._currentDirKey);
  }

  start() {
    if (this.running || this.disabled) return;
    this.running = true;
    this.paused = false;
    this._ppd = calculatePPD(this.distanceM, this.ppi);
    this._resizeCanvas();
    document.addEventListener('keydown', this._boundKeydown);
    window.addEventListener('resize', this._boundResize);
    this._startTime = performance.now();
    this._totalPausedDuration = 0;
    this.hud.style.display = 'block';
    this._updateHUD();
    this._animId = requestAnimationFrame(this._loop.bind(this));
  }

  stop() {
    this.running = false;
    if (this._animId) {
      cancelAnimationFrame(this._animId);
      this._animId = null;
    }
    document.removeEventListener('keydown', this._boundKeydown);
    window.removeEventListener('resize', this._boundResize);
    if (this.hud) this.hud.style.display = 'none';
  }

  togglePause() {
    if (!this.paused) {
      this._pauseTime = performance.now();
      this.paused = true;
    } else {
      this._totalPausedDuration += (performance.now() - this._pauseTime);
      this.paused = false;
    }
    this._updateHUD();
  }

  _resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.canvas.width = Math.max(1, rect.width);
    this.canvas.height = Math.max(1, rect.height);
    if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  _loop(timestamp) {
    if (!this.running) return;
    this._animId = requestAnimationFrame(this._loop.bind(this));
    if (this.paused) return;
    const activeTime = (timestamp - this._startTime - this._totalPausedDuration) / 1000.0;
    const velPxPerSec = this._ppd * this.angVelDeg;
    if (this.ctx2d) {
      this._drawCanvas2D(activeTime, velPxPerSec);
      return;
    }
    const gl = this.gl;
    gl.uniform1f(this.uLocs.ppd, this._ppd);
    gl.uniform1f(this.uLocs.cpd, this.cpd);
    gl.uniform1f(this.uLocs.velPxPerSec, velPxPerSec);
    gl.uniform1f(this.uLocs.time, activeTime);
    gl.uniform1i(this.uLocs.direction, this.direction);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  _drawCanvas2D(activeTime, velPxPerSec) {
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!ctx || !w || !h) return;
    const sw = Math.max(1, this._ppd / (2.0 * Math.max(0.1, this.cpd)));
    const period = sw * 2;
    const phase = ((activeTime * velPxPerSec) % period + period) % period;
    const mod = (v, m) => ((v % m) + m) % m;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#FFFFFF';
    const horizontal = this.direction === 0 || this.direction === 1;
    const movingPositive = this.direction === 0 || this.direction === 3;
    const start = mod(sw + (movingPositive ? phase : -phase), period);
    if (horizontal) {
      for (let x = start - period; x < w; x += period) ctx.fillRect(x, 0, sw, h);
    } else {
      for (let y = start - period; y < h; y += period) ctx.fillRect(0, y, w, sw);
    }
  }

  _updateHUD() {
    if (!this.hud) return;
    const status = this.paused ? ' <span style="color:#fbbf24;">[TẠM DỪNG]</span>' : '';
    const ft = this._temporalHz || getTemporalHz(this.cpd, this.angVelDeg);
    const ftColor = ft > 10 ? '#f87171' : (ft > 6 ? '#fbbf24' : '#34d399');
    const sw = (this._ppd / (2.0 * this.cpd)).toFixed(2);
    const modeLabel = CLINICAL_MODES[this.mode]?.short || this.mode;
    this.hud.innerHTML = `
      <div style="font-size:18px;color:#FFE;font-weight:bold;margin-bottom:8px;">OKN${status} — ${modeLabel} · ${this.eye}</div>
      <div style="font-size:14px;color:#e2e8f0;">${this._directionLabel()}</div>
      <div style="font-size:14px;color:#CCC;margin-top:4px;">f_s: ${this.cpd.toFixed(1)} cpd · v: ${this.angVelDeg.toFixed(1)} °/s</div>
      <div style="font-size:14px;color:${ftColor};font-weight:700;">f_t: ${ft.toFixed(1)} Hz</div>
      <div style="font-size:13px;color:#CCC;">Stripe: ${sw} px · PPD: ${this._ppd.toFixed(1)}</div>
      <div style="font-size:13px;color:#CCC;margin-bottom:10px;">Distance: ${(this.distanceM * 100).toFixed(0)} cm · ${this.ctx2d ? 'Canvas 2D' : 'WebGL'}</div>
      <div style="font-size:11px;color:#94a3b8;">[ESC] Thoát &nbsp; [SPACE] Pause &nbsp; [←→] Hướng &nbsp; [↑↓] Vận tốc &nbsp; [+/-] cpd</div>
    `;
  }

  _onKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (typeof this.onExit === 'function') this.onExit();
      else this.stop();
      return;
    }
    if (e.key === ' ') {
      this.togglePause();
      e.preventDefault();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const key = e.key === 'ArrowLeft' ? 'RIGHT_TO_LEFT' : 'LEFT_TO_RIGHT';
      this.setParams({ direction: key });
      e.preventDefault();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const step = e.shiftKey ? 0.1 : 1.0;
      this.setParams({ angVel: this.angVelDeg + (e.key === 'ArrowUp' ? step : -step) });
      e.preventDefault();
      return;
    }
    if (e.key === '+' || e.key === '=') {
      this.setParams({ cpd: this.cpd + 0.5 });
      e.preventDefault();
    } else if (e.key === '-') {
      this.setParams({ cpd: this.cpd - 0.5 });
      e.preventDefault();
    }
  }
}

// ================================================================
//  Module
// ================================================================

const neuroOknModule = {
  id: 'neuro-okn',
  label: 'OKN Test',
  steps: [0],

  _mode: 'infant',
  _cpd: 1.5,
  _velocity: 4.0,
  _eye: 'OU',
  _direction: 'LTR',
  _anatomicalDir: 'TN',
  _distanceCm: OKN_DEFAULT_DISTANCE_CM,
  _autoLock: true,
  _outcome: '',
  _renderer: null,
  _docsOverlay: null,
  _docsPausedRenderer: false,
  _statePid: null,
  _prevBoardPadding: '',
  _prevBoardOverflow: '',
  _boardPatched: false,
  _ppi: 96,

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    this._stopRenderer();
    const pid = localStorage.getItem('currentPatientId') || 'anonymous';
    if (this._statePid !== pid) {
      this._statePid = pid;
      this._mode = 'infant';
      this._applyModeDefaults('infant');
    }

    if (!this._boardPatched) {
      this._prevBoardPadding = board.style.padding;
      this._prevBoardOverflow = board.style.overflow;
      this._boardPatched = true;
    }
    board.style.padding = '0';
    board.style.overflow = 'hidden';

    const cal = window.__calibrator;
    this._ppi = (cal && cal.ppi > 0) ? cal.ppi : 96;
    // OKN chuẩn dùng 50 cm; nếu cấu hình gần hiện tại đúng 50 cm thì dùng,
    // còn không vẫn giữ mặc định 50 cm theo khuyến cáo.
    const nearM = getActiveNearDistanceM();
    if (Math.abs(nearM - 0.5) < 0.001) this._distanceCm = 50;
    else if (!this._distanceCm) this._distanceCm = OKN_DEFAULT_DISTANCE_CM;

    board.innerHTML = `
      <div class="oknx-root">
        <div class="oknx-setup" id="oknx-setup">
          <div class="oknx-top">
            <div>
              <h1>OKN Test — Rung giật nhãn cầu quang động</h1>
              <p>Chuẩn hóa cpd · f_t · khoảng cách 50 cm · 5 chế độ khám lâm sàng</p>
            </div>
            <button type="button" class="oknx-btn oknx-btn-doc" id="oknx-docs-btn">📖 Tài liệu Y khoa &amp; Phác đồ OKN</button>
          </div>

          <div class="oknx-grid">
            <section class="oknx-card">
              <h2>1) Mục đích khám</h2>
              <label class="oknx-label" for="oknx-mode">Chế độ lâm sàng</label>
              <select id="oknx-mode" class="oknx-select">
                ${MODE_KEYS.map((k) => `<option value="${k}">${CLINICAL_MODES[k].label}</option>`).join('')}
              </select>
              <p class="oknx-help" id="oknx-mode-help"></p>
              <div id="oknx-presets" class="oknx-presets"></div>
            </section>

            <section class="oknx-card">
              <h2>2) Thông số kích thích</h2>
              <div class="oknx-field-row">
                <label class="oknx-label" for="oknx-eye">Mắt khám</label>
                <select id="oknx-eye" class="oknx-select oknx-select-sm">
                  <option value="OD">OD — Mắt phải</option>
                  <option value="OS">OS — Mắt trái</option>
                  <option value="OU">OU — Hai mắt</option>
                </select>
              </div>

              <div class="oknx-field">
                <div class="oknx-field-head"><span>Tần số không gian f_s</span><strong id="oknx-cpd-val">1.5 cpd</strong></div>
                <input type="range" id="oknx-cpd" min="${CPD_MIN}" max="${CPD_MAX}" step="0.5" value="${this._cpd}">
              </div>

              <div class="oknx-field">
                <div class="oknx-field-head"><span>Vận tốc góc v</span><strong id="oknx-vel-val">4.0 °/s</strong></div>
                <input type="range" id="oknx-vel" min="${VEL_MIN}" max="${VEL_MAX}" step="0.1" value="${this._velocity}">
              </div>

              <label class="oknx-check"><input type="checkbox" id="oknx-autolock" checked> Tự động tối ưu vận tốc theo cpd (giữ f_t ≈ 6 Hz)</label>

              <div class="oknx-field-row">
                <label class="oknx-label" for="oknx-distance">Khoảng cách khám (cm)</label>
                <input type="number" id="oknx-distance" class="oknx-input" min="${OKN_MIN_DISTANCE_CM}" max="${OKN_MAX_DISTANCE_CM}" step="5" value="${this._distanceCm}">
              </div>

              <div id="oknx-dir-buttons" class="oknx-dir-buttons"></div>

              <div class="oknx-readouts">
                <div><span>f_t thực tế</span><strong id="oknx-ft">6.0 Hz</strong></div>
                <div><span>PPD · bề rộng sọc</span><strong id="oknx-stripe">—</strong></div>
                <div class="oknx-readout-acuity"><span>Thị lực quy đổi</span><strong id="oknx-acuity">≈ 20/400</strong></div>
              </div>
              <div id="oknx-pixel-warning" class="oknx-warn-inline"></div>
            </section>

            <section class="oknx-card">
              <h2>3) Đáp ứng &amp; kết luận</h2>
              <label class="oknx-label" for="oknx-outcome">Kết quả quan sát</label>
              <select id="oknx-outcome" class="oknx-select"></select>
              <p class="oknx-help">Chọn kết luận trước hoặc sau khi chạy; nút Lưu sẽ ghi kèm thông số hiện tại.</p>
              <div class="oknx-actions">
                <button type="button" class="oknx-btn oknx-btn-primary" id="oknx-start-btn">▶ Bắt đầu OKN Test</button>
                <button type="button" class="oknx-btn oknx-btn-save" id="oknx-save-btn">💾 Lưu kết quả OKN vào bệnh án</button>
              </div>
              <p class="oknx-hint">Mặc định khóa an toàn f_t ≤ 12 Hz. Nếu sọc &lt; 2 px, hãy tăng khoảng cách lên 1 m hoặc giảm cpd.</p>
            </section>
          </div>
        </div>

        <div class="oknx-stage" id="oknx-stage" style="display:none;">
          <canvas id="okn-canvas" class="okn-canvas"></canvas>
          <div id="okn-hud" style="display:none;position:absolute;top:16px;left:16px;z-index:5;background:rgba(0,0,0,0.68);padding:16px;border-radius:8px;pointer-events:none;max-width:min(520px,90vw);"></div>
          <div class="oknx-live-actions">
            <button type="button" class="oknx-btn oknx-btn-save" id="oknx-live-save">💾 Lưu kết quả</button>
            <button type="button" class="oknx-btn" id="oknx-live-stop">■ Dừng</button>
            <button type="button" class="oknx-btn" id="oknx-live-docs">📖 Tài liệu</button>
          </div>
        </div>
      </div>

      <style>
        .oknx-root { width:100%;height:100%;min-height:0;display:flex;flex-direction:column;background:#f8fafc;color:#0f172a;font-family:'Segoe UI',system-ui,sans-serif;overflow-y:auto; }
        .oknx-setup { width:100%;max-width:1280px;margin:0 auto;padding:20px 22px 28px;box-sizing:border-box; }
        .oknx-top { display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;margin-bottom:16px; }
        .oknx-top h1 { margin:0;font-size:1.45rem;color:#0056b3; }
        .oknx-top p { margin:4px 0 0;color:#64748b;font-size:0.86rem; }
        .oknx-grid { display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:16px;align-items:start; }
        .oknx-card { background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px;box-shadow:0 2px 10px rgba(0,0,0,0.03); }
        .oknx-card h2 { margin:0 0 12px;font-size:1rem;color:#0f172a; }
        .oknx-label { display:block;font-size:0.8rem;font-weight:700;color:#475569;margin:0 0 5px; }
        .oknx-select,.oknx-input { width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font-size:0.9rem;font-weight:600; }
        .oknx-select-sm { width:auto;min-width:160px; }
        .oknx-field-row { display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap; }
        .oknx-field-row .oknx-label { margin:0; }
        .oknx-field { margin-bottom:10px; }
        .oknx-field-head { display:flex;justify-content:space-between;gap:8px;font-size:0.8rem;font-weight:700;color:#475569;margin-bottom:4px; }
        .oknx-field-head strong { color:#0056b3;font-variant-numeric:tabular-nums; }
        .oknx-field input[type="range"] { width:100%;accent-color:#0056b3;cursor:pointer; }
        .oknx-check { display:flex;align-items:flex-start;gap:7px;font-size:0.78rem;color:#334155;margin:6px 0 10px;line-height:1.35;cursor:pointer; }
        .oknx-check input { margin-top:2px;accent-color:#0056b3; }
        .oknx-help { font-size:0.78rem;color:#64748b;line-height:1.45;margin:8px 0 0; }
        .oknx-hint { font-size:0.72rem;color:#94a3b8;line-height:1.4;margin:10px 0 0; }
        .oknx-presets { display:flex;flex-direction:column;gap:6px;margin-top:10px; }
        .oknx-preset { text-align:left;padding:7px 9px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;color:#334155;cursor:pointer;font-size:0.78rem;font-weight:600; }
        .oknx-preset:hover { border-color:#0056b3;background:#eff6ff; }
        .oknx-preset small { display:block;color:#64748b;font-weight:500;margin-top:2px; }
        .oknx-dir-buttons { display:flex;gap:6px;flex-wrap:wrap;margin:10px 0; }
        .oknx-dir-btn { padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-size:0.76rem;font-weight:700;cursor:pointer; }
        .oknx-dir-btn.active { background:#0056b3;border-color:#0056b3;color:#fff; }
        .oknx-readouts { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px; }
        .oknx-readouts div { background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:7px 9px;min-width:0; }
        .oknx-readouts .oknx-readout-acuity { grid-column:1 / -1; }
        .oknx-readouts span { display:block;font-size:0.7rem;color:#64748b;font-weight:700; }
        .oknx-readouts strong { display:block;font-size:0.84rem;color:#0f172a;line-height:1.35;margin-top:2px;overflow-wrap:anywhere; }
        #oknx-ft.oknx-good { color:#15803d; } #oknx-ft.oknx-mid { color:#b45309; } #oknx-ft.oknx-high { color:#b91c1c; }
        .oknx-warn-inline { margin-top:8px;padding:7px 9px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:0.75rem;font-weight:700;line-height:1.35;display:none; }
        .oknx-actions { display:flex;flex-direction:column;gap:8px;margin-top:14px; }
        .oknx-btn { padding:9px 13px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-size:0.82rem;font-weight:700;cursor:pointer; }
        .oknx-btn:hover { background:#f1f5f9; }
        .oknx-btn-primary { background:#0056b3;border-color:#0056b3;color:#fff; }
        .oknx-btn-primary:hover { background:#004494; }
        .oknx-btn-save { background:#15803d;border-color:#15803d;color:#fff; }
        .oknx-btn-save:hover { background:#166534; }
        .oknx-btn-doc { background:#eff6ff;border-color:#bfdbfe;color:#1d4ed8; }
        .oknx-stage { position:relative;flex:1;min-height:0;width:100%;height:100%;background:#000; }
        .oknx-stage .okn-canvas { display:block;position:absolute;inset:0;width:100%;height:100%; }
        .oknx-live-actions { position:absolute;top:14px;right:14px;z-index:10;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end; }
        .oknx-live-actions .oknx-btn { background:rgba(255,255,255,0.94);box-shadow:0 3px 10px rgba(0,0,0,0.2); }
        .oknx-live-actions .oknx-btn-save { background:#15803d;color:#fff; }
        @media (max-width: 760px) { .oknx-readouts { grid-template-columns:1fr; } .oknx-readouts .oknx-readout-acuity { grid-column:auto; } .oknx-top h1 { font-size:1.2rem; } }
      </style>
    `;

    this._wireControls();
    this._applyModeDefaults(this._mode, false);
    this._refreshModeUI();
    this._refreshControls();
  },

  _modeConfig() {
    return CLINICAL_MODES[this._mode] || CLINICAL_MODES.infant;
  },

  _applyModeDefaults(modeKey, refresh = true) {
    const cfg = CLINICAL_MODES[modeKey] || CLINICAL_MODES.infant;
    this._mode = CLINICAL_MODES[modeKey] ? modeKey : 'infant';
    this._cpd = cfg.cpd;
    this._velocity = cfg.vel;
    this._eye = cfg.eye;
    this._direction = cfg.direction;
    this._anatomicalDir = 'TN';
    this._outcome = '';
    if (refresh) {
      this._refreshModeUI();
      this._refreshControls();
    }
  },

  _effectiveVelocity() {
    if (this._autoLock) {
      return clamp(TARGET_TEMPORAL_HZ / this._cpd, VEL_MIN, VEL_MAX);
    }
    return clamp(this._velocity, VEL_MIN, Math.min(VEL_MAX, MAX_TEMPORAL_HZ / this._cpd));
  },

  _wireControls() {
    const modeSel = document.getElementById('oknx-mode');
    const eyeSel = document.getElementById('oknx-eye');
    const cpd = document.getElementById('oknx-cpd');
    const vel = document.getElementById('oknx-vel');
    const autolock = document.getElementById('oknx-autolock');
    const distance = document.getElementById('oknx-distance');
    const presets = document.getElementById('oknx-presets');
    const dirs = document.getElementById('oknx-dir-buttons');
    const outcome = document.getElementById('oknx-outcome');

    if (modeSel) {
      modeSel.addEventListener('change', () => {
        this._applyModeDefaults(modeSel.value);
      });
    }
    if (eyeSel) {
      eyeSel.addEventListener('change', () => {
        this._eye = eyeSel.value;
        if (this._mode === 'asymmetry') {
          if (this._eye === 'OU') this._eye = 'OD';
          this._setAnatomicalDirection(this._anatomicalDir);
        }
        this._refreshControls();
      });
    }
    if (cpd) {
      cpd.addEventListener('input', () => {
        this._cpd = clamp(parseFloat(cpd.value), CPD_MIN, CPD_MAX);
        if (this._autoLock) this._velocity = this._effectiveVelocity();
        this._clampVelocityToSafety();
        this._refreshControls();
      });
    }
    if (vel) {
      vel.addEventListener('input', () => {
        this._velocity = clamp(parseFloat(vel.value), VEL_MIN, VEL_MAX);
        this._clampVelocityToSafety();
        this._refreshControls();
      });
    }
    if (autolock) {
      autolock.addEventListener('change', () => {
        this._autoLock = autolock.checked;
        if (this._autoLock) this._velocity = this._effectiveVelocity();
        this._clampVelocityToSafety();
        this._refreshControls();
      });
    }
    if (distance) {
      distance.addEventListener('input', () => {
        this._distanceCm = clamp(parseFloat(distance.value) || OKN_DEFAULT_DISTANCE_CM, OKN_MIN_DISTANCE_CM, OKN_MAX_DISTANCE_CM);
        this._refreshControls();
      });
    }
    if (presets) {
      presets.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-cpd]');
        if (!btn) return;
        this._cpd = clamp(parseFloat(btn.dataset.cpd), CPD_MIN, CPD_MAX);
        this._velocity = clamp(parseFloat(btn.dataset.vel), VEL_MIN, VEL_MAX);
        this._clampVelocityToSafety();
        this._refreshControls();
      });
    }
    if (dirs) {
      dirs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-dir], [data-anat]');
        if (!btn) return;
        if (btn.dataset.anat) this._setAnatomicalDirection(btn.dataset.anat);
        else if (btn.dataset.dir) this._direction = btn.dataset.dir;
        this._refreshControls();
      });
    }
    if (outcome) {
      outcome.addEventListener('change', () => { this._outcome = outcome.value; });
    }

    const start = document.getElementById('oknx-start-btn');
    if (start) start.addEventListener('click', () => this._confirmStart());
    const save = document.getElementById('oknx-save-btn');
    if (save) save.addEventListener('click', () => this._saveResult());
    const docs = document.getElementById('oknx-docs-btn');
    if (docs) docs.addEventListener('click', () => this._openDocsModal());
    const liveSave = document.getElementById('oknx-live-save');
    if (liveSave) liveSave.addEventListener('click', () => this._saveResult());
    const liveStop = document.getElementById('oknx-live-stop');
    if (liveStop) liveStop.addEventListener('click', () => this._stopOKN());
    const liveDocs = document.getElementById('oknx-live-docs');
    if (liveDocs) liveDocs.addEventListener('click', () => this._openDocsModal());
  },

  _setAnatomicalDirection(anat) {
    this._anatomicalDir = anat === 'NT' ? 'NT' : 'TN';
    if (this._eye === 'OD') this._direction = this._anatomicalDir === 'TN' ? 'RTL' : 'LTR';
    else this._direction = this._anatomicalDir === 'TN' ? 'LTR' : 'RTL';
  },

  _clampVelocityToSafety() {
    const maxVel = Math.min(VEL_MAX, MAX_TEMPORAL_HZ / this._cpd);
    this._velocity = clamp(this._velocity, VEL_MIN, maxVel);
  },

  _refreshModeUI() {
    const cfg = this._modeConfig();
    const help = document.getElementById('oknx-mode-help');
    if (help) help.textContent = cfg.help;

    const presets = document.getElementById('oknx-presets');
    if (presets) {
      presets.innerHTML = (cfg.presets || []).map((p) => `
        <button type="button" class="oknx-preset" data-cpd="${p.cpd}" data-vel="${p.vel}">
          ${p.label}<small>${p.note}</small>
        </button>
      `).join('');
      presets.style.display = (cfg.presets && cfg.presets.length) ? 'flex' : 'none';
    }

    const eyeSel = document.getElementById('oknx-eye');
    if (eyeSel) eyeSel.value = this._eye;

    const outcome = document.getElementById('oknx-outcome');
    if (outcome) {
      outcome.innerHTML = '<option value="">— Chọn kết luận lâm sàng —</option>' + cfg.outcomes.map((o) => `<option value="${o}">${o}</option>`).join('');
      outcome.value = this._outcome || '';
    }

    const dirs = document.getElementById('oknx-dir-buttons');
    if (dirs) {
      if (this._mode === 'asymmetry') {
        const tnDir = this._eye === 'OD' ? 'RTL' : 'LTR';
        const ntDir = this._eye === 'OD' ? 'LTR' : 'RTL';
        const tn = directionLabelFor('asymmetry', this._eye, tnDir);
        const nt = directionLabelFor('asymmetry', this._eye, ntDir);
        dirs.innerHTML = `
          <button type="button" class="oknx-dir-btn ${this._anatomicalDir === 'TN' ? 'active' : ''}" data-anat="TN">▶ ${tn}</button>
          <button type="button" class="oknx-dir-btn ${this._anatomicalDir === 'NT' ? 'active' : ''}" data-anat="NT">◀ ${nt}</button>
        `;
      } else {
        dirs.innerHTML = DIRECTION_KEYS.map((k) => `
          <button type="button" class="oknx-dir-btn ${this._direction === DIRECTIONS[k].id ? 'active' : ''}" data-dir="${DIRECTIONS[k].id}">${DIRECTIONS[k].label}</button>
        `).join('');
      }
    }
  },

  _refreshControls() {
    const cpdEl = document.getElementById('oknx-cpd');
    const velEl = document.getElementById('oknx-vel');
    const autoEl = document.getElementById('oknx-autolock');
    const distEl = document.getElementById('oknx-distance');
    const cpdVal = document.getElementById('oknx-cpd-val');
    const velVal = document.getElementById('oknx-vel-val');
    const ftEl = document.getElementById('oknx-ft');
    const acuityEl = document.getElementById('oknx-acuity');
    const stripeEl = document.getElementById('oknx-stripe');
    const warnEl = document.getElementById('oknx-pixel-warning');
    const eyeEl = document.getElementById('oknx-eye');

    this._cpd = clamp(this._cpd, CPD_MIN, CPD_MAX);
    this._clampVelocityToSafety();
    if (cpdEl) cpdEl.value = this._cpd;
    if (velEl) velEl.value = this._velocity;
    if (autoEl) autoEl.checked = this._autoLock;
    if (distEl) distEl.value = this._distanceCm;
    if (eyeEl) eyeEl.value = this._eye;
    if (cpdVal) cpdVal.textContent = `${this._cpd.toFixed(1)} cpd`;
    if (velVal) velVal.textContent = `${this._velocity.toFixed(1)} °/s`;

    const ft = getTemporalHz(this._cpd, this._velocity);
    if (ftEl) {
      ftEl.textContent = `${ft.toFixed(1)} Hz`;
      ftEl.className = ft > 10 ? 'oknx-high' : (ft > 6 ? 'oknx-mid' : 'oknx-good');
    }
    const acuity = getAcuityFromCpd(this._cpd);
    if (acuityEl) acuityEl.textContent = acuity.text;
    const ppd = calculatePPD(this._distanceCm / 100, this._ppi);
    const sw = getStripeWidth(ppd, this._cpd);
    if (stripeEl) stripeEl.textContent = `${ppd.toFixed(1)} PPD · ${sw.toFixed(2)} px`;
    if (warnEl) {
      if (sw < 2.0) {
        warnEl.style.display = 'block';
        warnEl.textContent = `⚠️ Bề rộng sọc ${sw.toFixed(2)} px < 2 px — hãy tăng khoảng cách lên 1 m hoặc giảm cpd để tránh nhòe/aliasing.`;
      } else {
        warnEl.style.display = 'none';
        warnEl.textContent = '';
      }
    }
    this._refreshDirectionButtons();
  },

  _refreshDirectionButtons() {
    const dirs = document.getElementById('oknx-dir-buttons');
    if (!dirs) return;
    if (this._mode === 'asymmetry') {
      const tnDir = this._eye === 'OD' ? 'RTL' : 'LTR';
      const ntDir = this._eye === 'OD' ? 'LTR' : 'RTL';
      const tn = directionLabelFor('asymmetry', this._eye, tnDir);
      const nt = directionLabelFor('asymmetry', this._eye, ntDir);
      dirs.innerHTML = `
        <button type="button" class="oknx-dir-btn ${this._anatomicalDir === 'TN' ? 'active' : ''}" data-anat="TN">▶ ${tn}</button>
        <button type="button" class="oknx-dir-btn ${this._anatomicalDir === 'NT' ? 'active' : ''}" data-anat="NT">◀ ${nt}</button>
      `;
    } else {
      dirs.innerHTML = DIRECTION_KEYS.map((k) => `
        <button type="button" class="oknx-dir-btn ${this._direction === DIRECTIONS[k].id ? 'active' : ''}" data-dir="${DIRECTIONS[k].id}">${DIRECTIONS[k].label}</button>
      `).join('');
    }
  },

  _confirmStart() {
    if (this._mode === 'asymmetry' && this._eye === 'OU') {
      this._eye = 'OD';
      this._setAnatomicalDirection('TN');
      this._refreshControls();
    }
    showWarningDialog(() => this._startOKN());
  },

  _startOKN() {
    const canvas = document.getElementById('okn-canvas');
    const hud = document.getElementById('okn-hud');
    const setup = document.getElementById('oknx-setup');
    const stage = document.getElementById('oknx-stage');
    if (!canvas || !hud || !setup || !stage) return;

    setup.style.display = 'none';
    stage.style.display = 'block';
    canvas.style.display = 'block';

    const renderer = new WebGLOKNRenderer(canvas, hud);
    if (renderer.disabled) {
      setup.style.display = 'block';
      stage.style.display = 'none';
      return;
    }
    renderer.ppi = this._ppi;
    renderer.distanceM = this._distanceCm / 100;
    renderer.mode = this._mode;
    renderer.eye = this._eye;
    renderer.autoLock = this._autoLock;
    renderer.onExit = () => this._stopOKN();
    renderer.onParamsChange = (p) => {
      this._cpd = p.cpd;
      this._velocity = p.angVel;
      this._direction = p.direction;
      if (this._mode === 'asymmetry') {
        this._anatomicalDir = this._eye === 'OD'
          ? (p.direction === 'RTL' ? 'TN' : 'NT')
          : (p.direction === 'LTR' ? 'TN' : 'NT');
      }
    };
    this._renderer = renderer;
    window.__oknRenderer = renderer;
    renderer.setParams({ cpd: this._cpd, angVel: this._velocity, direction: this._direction });
    renderer.start();
  },

  _stopRenderer() {
    if (this._renderer) {
      try { this._renderer.stop(); } catch (e) { /* ignore */ }
      this._renderer = null;
    }
    window.__oknRenderer = null;
  },

  _stopOKN() {
    this._stopRenderer();
    const canvas = document.getElementById('okn-canvas');
    const setup = document.getElementById('oknx-setup');
    const stage = document.getElementById('oknx-stage');
    if (canvas) canvas.style.display = 'none';
    if (stage) stage.style.display = 'none';
    if (setup) setup.style.display = 'block';
    this._refreshControls();
  },

  _currentParams() {
    if (this._renderer) {
      return {
        cpd: this._renderer.cpd,
        angVel: this._renderer.angVelDeg,
        direction: this._renderer._currentDirKey,
        distanceM: this._renderer.distanceM,
        ppi: this._renderer.ppi,
      };
    }
    return {
      cpd: this._cpd,
      angVel: this._velocity,
      direction: this._direction,
      distanceM: this._distanceCm / 100,
      ppi: this._ppi,
    };
  },

  _saveResult() {
    if (this._mode === 'asymmetry' && this._eye === 'OU') {
      this._eye = 'OD';
      this._setAnatomicalDirection('TN');
    }
    const p = this._currentParams();
    const cfg = this._modeConfig();
    const directionLabel = directionLabelFor(this._mode, this._eye, p.direction);
    const acuity = getAcuityFromCpd(p.cpd);
    const ft = getTemporalHz(p.cpd, p.angVel);
    const outcome = this._outcome || 'Chưa chọn kết luận lâm sàng';
    const distanceCm = Math.round(p.distanceM * 100);
    const value = `${acuity.text} (${p.cpd.toFixed(1)} cpd · ${ft.toFixed(1)} Hz) — ${outcome}`;
    const metrics = {
      'Chế độ khám': cfg.label,
      'Mắt khám': this._eye,
      'Khoảng cách khám': `${distanceCm} cm`,
      'Tần số không gian (f_s)': `${p.cpd.toFixed(1)} cpd (MAR: ${acuity.mar.toFixed(1)}')`,
      'Vận tốc góc & Tần số thời gian': `${p.angVel.toFixed(1)} °/s (${ft.toFixed(1)} Hz)`,
      'Thị lực quy đổi tương đương': acuity.text,
      'Chiều kích thích': directionLabel,
      'Đáp ứng & Kết luận lâm sàng': outcome,
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        test_type: 'Neuro OKN (Rung giật nhãn cầu quang động)',
        eye: this._eye,
        value,
        clinical_metrics: metrics,
        metrics,
        is_manual_entry: false,
      },
      bubbles: true,
    }));
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu OKN: ${acuity.text} · ${ft.toFixed(1)} Hz`, 'success');
    }
    this._stopOKN();
  },

  _openDocsModal() {
    if (this._docsOverlay) return;
    // Tạm dừng kích thích khi bác sĩ đọc tài liệu để giảm phơi nhiễm ánh sáng.
    if (this._renderer && this._renderer.running && !this._renderer.paused) {
      this._renderer.togglePause();
      this._docsPausedRenderer = true;
    }
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483002;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:18px;box-sizing:border-box;';
    overlay.innerHTML = `
      <div style="width:min(1200px,96vw);height:92vh;background:#fff;border-radius:14px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.35);">
        <div style="flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc;">
          <strong style="font-size:0.95rem;color:#0f172a;">📖 Tài liệu Y khoa &amp; Phác đồ OKN</strong>
          <div style="display:flex;gap:8px;align-items:center;">
            <a href="docs/index.html" target="_blank" rel="noopener" style="padding:7px 12px;border:1px solid #e2e8f0;border-radius:7px;background:#fff;color:#475569;font-size:0.8rem;font-weight:700;text-decoration:none;">Docs Hub</a>
            <a href="docs/okn_clinical_guide.html" target="_blank" rel="noopener" style="padding:7px 12px;border:1px solid #bfdbfe;border-radius:7px;background:#eff6ff;color:#1d4ed8;font-size:0.8rem;font-weight:700;text-decoration:none;">Mở tab riêng</a>
            <button type="button" class="oknx-btn" style="background:#fff;border:1px solid #cbd5e1;border-radius:7px;padding:7px 12px;font-weight:700;cursor:pointer;">Đóng</button>
          </div>
        </div>
        <iframe src="docs/okn_clinical_guide.html" title="Tài liệu Y khoa OKN" style="flex:1;width:100%;border:0;background:#fff;"></iframe>
      </div>
    `;
    document.body.appendChild(overlay);
    this._docsOverlay = overlay;
    const close = () => this._closeDocsModal();
    overlay.querySelector('button').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    this._docsEscHandler = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    };
    document.addEventListener('keydown', this._docsEscHandler, true);
  },

  _closeDocsModal() {
    if (this._docsPausedRenderer && this._renderer && this._renderer.running && this._renderer.paused) {
      this._renderer.togglePause();
    }
    this._docsPausedRenderer = false;
    if (this._docsEscHandler) {
      document.removeEventListener('keydown', this._docsEscHandler, true);
      this._docsEscHandler = null;
    }
    if (this._docsOverlay) {
      this._docsOverlay.remove();
      this._docsOverlay = null;
    }
  },

  cleanup() {
    this._stopRenderer();
    this._closeDocsModal();
    document.querySelectorAll('.okn-warning-overlay').forEach((el) => el.remove());
    const board = document.getElementById('display-board');
    if (board) {
      board.style.padding = this._prevBoardPadding || '';
      board.style.overflow = this._prevBoardOverflow || '';
    }
    this._boardPatched = false;
  },

  randomize() {},
};

export default neuroOknModule;
export { neuroOknModule, WebGLOKNRenderer, calculatePPD, getAcuityFromCpd, getTemporalHz };
