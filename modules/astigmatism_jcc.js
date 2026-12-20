/**
 * astigmatism_jcc.js — JCC (Jackson Cross Cylinder) · Khúc xạ loạn thị
 *
 * Gộp 2 chế độ trong 1 bài (giữ testId 'jcc-simulation' để không vỡ EMR/deep-link):
 *  1) Mục tiêu thật (mặc định): mục tiêu SVG sắc nét đúng cỡ góc thị giác
 *     (Dot Cluster 19 chấm / Honeycomb 7 lục giác / Chữ O Sloan) theo
 *     getOptotypeSize(logmar, calib) — dùng thao tác JCC thật ±0.25 D trụ,
 *     xoay trục ±5° (Shift ±1°) và nhắc bù cầu tương đương SE.
 *  2) Mô phỏng đào tạo: giữ nguyên WebGL/2D nhòe có hướng, lật kính 1/2,
 *     chỉnh trục ±5°, chỉnh nhòe ±0.5.
 *
 * HUD chuẩn Khuôn A dọc: HUD trên 1 hàng chỉ đọc → Stage trắng → HUD dưới.
 * Không tự gắn phím S: nhường hoàn toàn cho setupUnifiedSaveShortcut() ở main.js.
 * Không fake-save: chưa mở phiên khám → giữ nguyên số đo, toast cảnh báo.
 */

import { getOptotypeSize } from '../js/calibration.js';
import { SLOAN } from './optotype_paths.js';
import {
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  renderVtHudTop,
  renderVtHudBottom,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

// ================================================================
//  Hằng số lâm sàng / hình học mục tiêu thật
// ================================================================

const JCC_DEFAULT_SNELLEN = '20/40';
const JCC_DEFAULT_LOGMAR = 0.3;
const JCC_DEFAULT_AXIS = 90;
const JCC_DEFAULT_CYL = -0.5;
const JCC_CYL_MIN = -10;
const JCC_CYL_MAX = 10;
const JCC_CYL_STEP = 0.25;
const JCC_AXIS_STEP = 5;
const JCC_AXIS_FINE_STEP = 1;
const JCC_DOT_DIAMETER_RATIO = 0.35;
const JCC_DOT_SPACING_RATIO = 0.95;
const JCC_HEX_CIRCUMDIAMETER_RATIO = 1.2;

export const JCC_LOGMAR_LEVELS = Object.freeze([
  Object.freeze({ label: '20/50', logmar: 0.4 }),
  Object.freeze({ label: '20/40', logmar: 0.3 }),
  Object.freeze({ label: '20/30', logmar: 0.2 }),
]);

export const JCC_TARGET_TYPES = Object.freeze([
  Object.freeze({ id: 'dots', label: 'Chấm tròn', fullLabel: 'Chấm tròn (Dot Cluster)' }),
  Object.freeze({ id: 'honeycomb', label: 'Tổ ong', fullLabel: 'Tổ ong (Honeycomb)' }),
  Object.freeze({ id: 'sloanO', label: 'Chữ O', fullLabel: 'Chữ O Sloan' }),
]);

export const JCC_SE_BASELINE_CYL = JCC_DEFAULT_CYL;

function round2(v) {
  return Math.round(Number(v) * 100) / 100;
}

function svgNum(v) {
  return String(round2(v));
}

/** Định dạng công suất kính: '-0.75 D', '+0.25 D', '0.00 D'. */
export function formatDiopter(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) < 0.0001) return '0.00 D';
  const sign = n > 0 ? '+' : '-';
  return `${sign}${Math.abs(n).toFixed(2)} D`;
}

/** Định dạng có dấu (+/-) kể cả 0.00 D. */
export function formatSignedDiopter(value) {
  const n = Number(value) || 0;
  const sign = n >= 0 ? '+' : '-';
  return `${sign}${Math.abs(n).toFixed(2)} D`;
}

/**
 * Quy tắc tương đương cầu (SE): mỗi ±0.50 D trụ âm đổi → bù ∓0.25 DS.
 * Trả chuỗi nhắc khi mức thay đổi tích lũy so với mốc -0.50 D đạt ≥ 0.50 D.
 */
export function computeJccSeNote(cylPower, baseline = JCC_SE_BASELINE_CYL) {
  const delta = round2(Number(cylPower) - Number(baseline));
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.499) return '';
  const comp = round2(-delta / 2);
  return `Đã đổi ${formatDiopter(delta).replace(' D', ' DC')} → nhớ bù ${formatDiopter(comp).replace(' D', ' DS')}`;
}

export function getJccLogmarLevel(logmarOrLabel) {
  const asLabel = JCC_LOGMAR_LEVELS.find((l) => l.label === String(logmarOrLabel));
  if (asLabel) return asLabel;
  const n = Number(logmarOrLabel);
  const exact = JCC_LOGMAR_LEVELS.find((l) => Math.abs(l.logmar - n) < 0.0001);
  return exact || JCC_LOGMAR_LEVELS.find((l) => l.logmar === JCC_DEFAULT_LOGMAR);
}

export function getJccTargetInfo(targetId) {
  return JCC_TARGET_TYPES.find((t) => t.id === targetId) || JCC_TARGET_TYPES[0];
}

function resolveCalib(calib) {
  if (calib && Number.isFinite(Number(calib.distanceM)) && Number.isFinite(Number(calib.ppi))) {
    return calib;
  }
  if (typeof window !== 'undefined' && window.__calibrator) {
    const cal = window.__calibrator;
    const ppi = Number(cal.ppi);
    const distanceM = Number(cal.distanceM);
    if (Number.isFinite(ppi) && ppi > 0 && Number.isFinite(distanceM) && distanceM > 0) {
      return { distanceM, ppi };
    }
  }
  // Node / chưa hiệu chuẩn: ước lượng ôn định (trình duyệt vẫn dùng calibrator thật).
  if (typeof window === 'undefined') {
    return { distanceM: 4, ppi: 96 };
  }
  return null;
}

/**
 * Kích thước 1 chữ Sloan 5' (đơn vị px) tại LogMAR đang chọn.
 * 1 MAR = d / 5. Không sửa công thức của calibration.js.
 */
export function getJccOptotypeSize(logmar, calib = null) {
  return getOptotypeSize(Number(logmar), resolveCalib(calib));
}

function hexRingPoints(spacing) {
  const pts = [{ x: 0, y: 0 }];
  for (let k = 0; k < 6; k++) {
    const a = (k * 60) * Math.PI / 180;
    pts.push({ x: Math.cos(a) * spacing, y: Math.sin(a) * spacing });
  }
  for (let k = 0; k < 6; k++) {
    const a = (k * 60) * Math.PI / 180;
    pts.push({ x: Math.cos(a) * 2 * spacing, y: Math.sin(a) * 2 * spacing });
  }
  const midR = Math.sqrt(3) * spacing;
  for (let k = 0; k < 6; k++) {
    const a = (k * 60 + 30) * Math.PI / 180;
    pts.push({ x: Math.cos(a) * midR, y: Math.sin(a) * midR });
  }
  return pts;
}

function regularHexPoints(cx, cy, radius) {
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = (-90 + k * 60) * Math.PI / 180;
    pts.push(`${svgNum(cx + Math.cos(a) * radius)},${svgNum(cy + Math.sin(a) * radius)}`);
  }
  return pts.join(' ');
}

/**
 * Dựng SVG mục tiêu JCC thật sắc nét (kích thước pixel tuyệt đối).
 * @param {Object} options
 * @param {'dots'|'honeycomb'|'sloanO'} [options.targetType='dots']
 * @param {number} [options.logmar=0.3]
 * @param {{distanceM:number,ppi:number}} [options.calib]
 * @returns {{ svg: string, d: number, width: number, height: number, targetType: string }}
 */
export function buildJccTargetSvg(options = {}) {
  const targetType = options.targetType || 'dots';
  const logmar = Number.isFinite(Number(options.logmar)) ? Number(options.logmar) : JCC_DEFAULT_LOGMAR;
  const d = Math.max(1, getJccOptotypeSize(logmar, options.calib || null));

  if (targetType === 'sloanO') {
    const size = round2(d);
    const path = SLOAN.O || '';
    const svg = `<svg class="jcc-svg jcc-svg--sloan-o" data-target="sloanO" data-optotype-px="${svgNum(d)}" width="${size}" height="${size}" viewBox="0 0 5 5" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Chữ O Sloan 20/40 LogMAR ${logmar}">${path}</svg>`;
    return { svg, d, width: size, height: size, targetType };
  }

  if (targetType === 'honeycomb') {
    const circumDiameter = JCC_HEX_CIRCUMDIAMETER_RATIO * d;
    const circumRadius = circumDiameter / 2;
    const strokeWidth = d / 5;
    const neighborRadius = Math.sqrt(3) * circumRadius;
    const margin = 0.35 * d;
    const extent = neighborRadius + circumRadius + strokeWidth / 2 + margin;
    const size = Math.ceil(extent * 2);
    const cx = size / 2;
    const cy = size / 2;
    const centers = [[cx, cy]];
    for (let k = 0; k < 6; k++) {
      const a = (k * 60) * Math.PI / 180;
      centers.push([
        cx + Math.cos(a) * neighborRadius,
        cy + Math.sin(a) * neighborRadius,
      ]);
    }
    const polys = centers.map(([x, y]) =>
      `<polygon points="${regularHexPoints(x, y, circumRadius)}" fill="none" stroke="#000000" stroke-width="${svgNum(strokeWidth)}" stroke-linejoin="miter"/>`
    ).join('');
    const svg = `<svg class="jcc-svg jcc-svg--honeycomb" data-target="honeycomb" data-optotype-px="${svgNum(d)}" data-stroke-width="${svgNum(strokeWidth)}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Tổ ong Honeycomb">${polys}</svg>`;
    return { svg, d, width: size, height: size, targetType };
  }

  // Dot Cluster mặc định: 19 chấm tròn đen lục giác đồng tâm (1 tâm + 6 + 12).
  const dotDiameter = JCC_DOT_DIAMETER_RATIO * d;
  const dotRadius = dotDiameter / 2;
  const spacing = JCC_DOT_SPACING_RATIO * d;
  const margin = 0.35 * d;
  const extent = 2 * spacing + dotRadius + margin;
  const size = Math.ceil(extent * 2);
  const cx = size / 2;
  const cy = size / 2;
  const points = hexRingPoints(spacing);
  const circles = points.map((p) =>
    `<circle cx="${svgNum(cx + p.x)}" cy="${svgNum(cy + p.y)}" r="${svgNum(dotRadius)}" fill="#000000"/>`
  ).join('');
  const svg = `<svg class="jcc-svg jcc-svg--dots" data-target="dots" data-optotype-px="${svgNum(d)}" data-dot-diameter="${svgNum(dotDiameter)}" data-dot-spacing="${svgNum(spacing)}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cụm 19 chấm tròn Dot Cluster">${circles}</svg>`;
  return { svg, d, width: size, height: size, targetType };
}

// ================================================================
//  JCCRenderer — chỉ dùng cho chế độ Mô phỏng đào tạo (WebGL/2D)
// ================================================================

class JCCRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    this.ctx2d = null;
    this.is2D = false;
    this.disabled = false;
    this._destroyed = false;
    this._rafId = 0;

    // Biến số mô phỏng — module là nguồn sự thật, renderer chỉ vẽ.
    this.baseAxis = JCC_DEFAULT_AXIS;
    this.isOption2 = false;
    this.blurPower = 2.0;
    this.optotypeSize = 150;

    this.onStateChange = null;
    this.onUserChange = null;

    if (!this.gl) {
      this.ctx2d = canvas.getContext('2d');
      this.is2D = !!this.ctx2d;
      if (!this.is2D) {
        this.disabled = true;
        if (typeof window !== 'undefined' && typeof window.showGlobalDialog === 'function') {
          window.showGlobalDialog('Thiết bị không hỗ trợ WebGL lẫn Canvas 2D. Không thể mô phỏng JCC.', { title: 'JCC Simulation', type: 'error' });
        }
        return;
      }
      console.warn('[JCC] WebGL không khả dụng — chuyển sang Canvas 2D fallback.');
      this._create2DTarget();
    } else {
      this._initWebGL();
      this._createOptotypeTexture();
    }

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

    const positionLoc = gl.getAttribLocation(this.program, 'a_position');
    const texCoordLoc = gl.getAttribLocation(this.program, 'a_texCoord');
    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(texCoordLoc);
    gl.vertexAttribPointer(texCoordLoc, 2, gl.FLOAT, false, 16, 8);

    this.uLocs = {
      resolution: gl.getUniformLocation(this.program, 'u_resolution'),
      angle: gl.getUniformLocation(this.program, 'u_angle'),
      blurAmount: gl.getUniformLocation(this.program, 'u_blur_amount'),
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
    ctx.fillRect(256, 256 - this.optotypeSize * 0.2, this.optotypeSize + 10, this.optotypeSize * 0.4);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  _create2DTarget() {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const s = size / 512;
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
    ctx.fillRect(size / 2, size / 2 - this.optotypeSize * 0.2 * s, (this.optotypeSize + 10) * s, this.optotypeSize * 0.4 * s);
    this._targetCanvas2D = c;
    this._blurCanvas2D = document.createElement('canvas');
    this._blurCanvas2D.width = size;
    this._blurCanvas2D.height = size;
  }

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
    ctx.drawImage(this._blurCanvas2D, (w - targetSize) / 2, (h - targetSize) / 2, targetSize, targetSize);
  }

  start() {
    if (this.disabled) return;
    this._resizeCanvas();
    this.canvas.addEventListener('click', this._boundCanvasClick);
    window.addEventListener('resize', this._boundResize);
    this.renderFrame();
  }

  stop() {
    if (this.canvas) this.canvas.removeEventListener('click', this._boundCanvasClick);
    window.removeEventListener('resize', this._boundResize);
  }

  _onResize() {
    if (this._destroyed || this.disabled) return;
    this._resizeCanvas();
    this._scheduleRender();
  }

  _scheduleRender() {
    if (this._destroyed || this.disabled) return;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      if (this._destroyed || this.disabled) return;
      this.renderFrame();
    });
  }

  _resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, rect.width * dpr);
    this.canvas.height = Math.max(1, rect.height * dpr);
    if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  renderFrame() {
    if (this.disabled || this._destroyed) return;
    if (this.is2D) {
      this._render2DFrame();
      return;
    }
    const gl = this.gl;
    gl.clearColor(1.0, 1.0, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const axisOffset = this.isOption2 ? -45 : 45;
    const currentAngle = this.baseAxis + axisOffset;
    gl.uniform2f(this.uLocs.resolution, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uLocs.angle, currentAngle);
    gl.uniform1f(this.uLocs.blurAmount, this.blurPower * (window.devicePixelRatio || 1));
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  _notifyUserChange() {
    if (typeof this.onUserChange === 'function') {
      try { this.onUserChange(); } catch (e) { /* ignore */ }
    }
  }

  _onCanvasClick() {
    if (this._destroyed || this.disabled) return;
    this.isOption2 = !this.isOption2;
    this._notifyUserChange();
    this._scheduleRender();
  }

  _destroy() {
    this._destroyed = true;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this.stop();
    const gl = this.gl;
    if (gl) {
      try {
        if (this.program && this.vs) gl.detachShader(this.program, this.vs);
        if (this.program && this.fs) gl.detachShader(this.program, this.fs);
        if (this.vs) gl.deleteShader(this.vs);
        if (this.fs) gl.deleteShader(this.fs);
        if (this.posBuffer) gl.deleteBuffer(this.posBuffer);
        if (this.program) gl.deleteProgram(this.program);
        if (this.texture) gl.deleteTexture(this.texture);
      } catch (e) { /* ignore context loss */ }
    }
  }
}

// ================================================================
//  Module
// ================================================================

const jccModule = {
  id: 'jcc-simulation',
  label: 'JCC · Khúc xạ loạn thị',
  customControls: true,
  steps: ['jcc'],
  _renderer: null,
  _rendererRafId: 0,
  _selectedEye: 'OD',
  _mode: 'real',
  _targetType: 'dots',
  _logmar: JCC_DEFAULT_LOGMAR,
  _step: 'axis',
  _axis: JCC_DEFAULT_AXIS,
  _cylPower: JCC_DEFAULT_CYL,
  _blurPower: 2.0,
  _isOption2: false,
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,
  _boundKeydown: null,
  _boundResize: null,

  // ---------- Helpers ----------
  _isSim() { return this._mode === 'sim'; },
  _isReal() { return this._mode !== 'sim'; },
  _getCalib() {
    if (typeof window === 'undefined' || !window.__calibrator) return null;
    const cal = window.__calibrator;
    if (Number.isFinite(Number(cal.ppi)) && Number(cal.ppi) > 0 &&
        Number.isFinite(Number(cal.distanceM)) && Number(cal.distanceM) > 0) {
      return { distanceM: Number(cal.distanceM), ppi: Number(cal.ppi) };
    }
    return null;
  },
  _getDistanceM() {
    if (typeof window !== 'undefined' && window.__calibrator) {
      const d = parseFloat(window.__calibrator.distanceM);
      if (Number.isFinite(d) && d > 0) return d;
    }
    return 4;
  },
  _getLevel() { return getJccLogmarLevel(this._logmar); },
  _getTarget() { return getJccTargetInfo(this._targetType); },
  _seNote() { return computeJccSeNote(this._cylPower); },
  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
  },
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
  },

  // ---------- Mutators (dùng chung cho UI + Remote + test) ----------
  _setMode(mode) {
    const next = mode === 'sim' ? 'sim' : 'real';
    if (next === this._mode) return;
    this._mode = next;
    this._markDirty();
    if (typeof document !== 'undefined' && document.getElementById('jcc-root')) {
      this.render(0);
    }
  },
  _setTargetType(targetId) {
    const info = getJccTargetInfo(targetId);
    if (info.id === this._targetType) return;
    this._targetType = info.id;
    this._markDirty();
    this._refreshView();
  },
  _setLogmar(logmar) {
    const level = getJccLogmarLevel(logmar);
    if (level.logmar === this._logmar) return;
    this._logmar = level.logmar;
    this._markDirty();
    this._refreshView();
  },
  _setEye(eye) {
    const next = eye === 'OS' ? 'OS' : 'OD';
    if (next === this._selectedEye) return;
    this._selectedEye = next;
    this._markDirty();
    this._refreshView();
  },
  _setStep(step) {
    const next = step === 'power' ? 'power' : 'axis';
    if (next === this._step) return;
    this._step = next;
    this._refreshView();
  },
  _nudgeAxis(delta) {
    const d = Number(delta) || 0;
    this._axis = ((Number(this._axis) + d) % 180 + 180) % 180;
    this._markDirty();
    this._refreshView();
  },
  _nudgeCyl(delta) {
    const d = Number(delta) || 0;
    const next = Math.max(JCC_CYL_MIN, Math.min(JCC_CYL_MAX, round2(this._cylPower + d)));
    if (next === this._cylPower) return;
    this._cylPower = next;
    this._markDirty();
    this._refreshView();
  },
  _nudgeBlur(delta) {
    const d = Number(delta) || 0;
    const next = Math.max(0, Math.min(10, round2(this._blurPower + d)));
    if (next === this._blurPower) return;
    this._blurPower = next;
    this._markDirty();
    this._refreshView();
  },
  _setOption(option) {
    const next = String(option) === '2';
    if (next === this._isOption2) return;
    this._isOption2 = next;
    this._markDirty();
    this._refreshView();
  },
  _toggleLens() { this._setOption(this._isOption2 ? '1' : '2'); },

  _scheduleRendererFrame() {
    if (!this._renderer || this._rendererRafId) return;
    this._rendererRafId = requestAnimationFrame(() => {
      this._rendererRafId = 0;
      const r = this._renderer;
      if (!r || typeof r.renderFrame !== 'function') return;
      r.renderFrame();
    });
  },

  _cancelRendererFrame() {
    if (this._rendererRafId) {
      cancelAnimationFrame(this._rendererRafId);
      this._rendererRafId = 0;
    }
  },

  _syncRenderer() {
    const r = this._renderer;
    if (!r) return;
    r.baseAxis = this._axis;
    r.isOption2 = this._isOption2;
    r.blurPower = this._blurPower;
    this._scheduleRendererFrame();
  },

  // ---------- Render ----------
  _hudTopHtml() {
    const eye = this._selectedEye;
    const isReal = this._isReal();
    const level = this._getLevel();
    const target = this._getTarget();
    return renderVtHudTop({
      id: 'jcc-hud',
      testId: 'jcc-hud',
      className: 'jcc-hud',
      title: 'JCC · Khúc xạ loạn thị',
      titleTag: 'h1',
      titleClass: 'jcc-hud__title',
      items: [
        { label: 'Chế độ', value: isReal ? 'Mục tiêu thật' : 'Mô phỏng đào tạo', id: 'jcc-hud-mode', test: 'jcc-hud-mode' },
        { label: 'Mắt', value: eye, id: 'jcc-hud-eye', test: 'jcc-hud-eye' },
        { label: 'Mục tiêu', value: isReal ? `${target.label} · ${level.label}` : `Mô phỏng nhòe · ${level.label}`, id: 'jcc-hud-target', test: 'jcc-hud-target' },
        { label: 'Bước', value: isReal ? (this._step === 'axis' ? '1. Trục' : '2. Công suất') : `Lật kính: Mặt ${this._isOption2 ? 2 : 1}`, id: 'jcc-hud-step', test: 'jcc-hud-step' },
        { label: 'Trục/Trụ', value: isReal
          ? `Trục: ${this._axis}° · Trụ: ${formatDiopter(this._cylPower)}`
          : `Trục: ${this._axis}° · Nhòe: ${this._blurPower.toFixed(1)}`, id: 'jcc-hud-axis', test: 'jcc-hud-axis' },
      ],
      ariaLabel: 'Thông số JCC',
    });
  },

  _stageHtml() {
    if (this._isReal()) {
      const built = buildJccTargetSvg({
        targetType: this._targetType,
        logmar: this._logmar,
        calib: this._getCalib(),
      });
      return `
        <p id="jcc-size-warning" class="jcc-size-warning" role="status" data-test="jcc-size-warning" hidden>Mục tiêu rộng hơn khung hiển thị — dùng mức 20/50 hoặc tăng khoảng cách xem.</p>
        <div id="jcc-target" class="jcc-target" data-test="jcc-target">${built.svg}</div>`;
    }
    return `
      <p id="jcc-size-warning" class="jcc-size-warning" role="status" data-test="jcc-size-warning" hidden></p>
      <canvas id="jcc-canvas" class="jcc-canvas" data-test="jcc-canvas" title="Click để lật kính"></canvas>`;
  },

  _hudBottomHtml() {
    const isReal = this._isReal();
    const eye = this._selectedEye;
    const level = this._getLevel();
    const btn = (action, label, extra = '', attrs = '') => `
      <button type="button" class="vt-btn vt-btn--secondary jcc-chip-btn" data-jcc-action="${action}" data-test="jcc-${action}" ${attrs} ${extra}>${label}</button>`;

    const modeBtns = `
      <div class="vt-segmented jcc-seg" role="group" aria-label="Chế độ JCC">
        <button type="button" class="jcc-mode-btn vt-btn ${isReal ? 'is-active' : ''}" data-jcc-action="mode" data-mode="real" data-test="jcc-mode-real" aria-pressed="${isReal ? 'true' : 'false'}">Mục tiêu thật</button>
        <button type="button" class="jcc-mode-btn vt-btn ${!isReal ? 'is-active' : ''}" data-jcc-action="mode" data-mode="sim" data-test="jcc-mode-sim" aria-pressed="${!isReal ? 'true' : 'false'}">Mô phỏng</button>
      </div>`;

    const targetBtns = `
      <div class="vt-segmented jcc-seg" role="group" aria-label="Loại mục tiêu" ${isReal ? '' : 'hidden'} data-jcc-show="real">
        ${JCC_TARGET_TYPES.map((t) => `<button type="button" class="jcc-target-btn vt-btn ${this._targetType === t.id ? 'is-active' : ''}" data-jcc-action="target" data-target="${t.id}" data-test="jcc-target-${t.id}" aria-pressed="${this._targetType === t.id ? 'true' : 'false'}">${t.label}</button>`).join('')}
      </div>`;

    const levelBtns = `
      <div class="vt-segmented jcc-seg" role="group" aria-label="Cỡ thị tiêu" data-test="jcc-levels">
        ${JCC_LOGMAR_LEVELS.map((l) => `<button type="button" class="jcc-logmar-btn vt-btn ${Math.abs(this._logmar - l.logmar) < 0.0001 ? 'is-active' : ''}" data-jcc-action="logmar" data-logmar="${l.logmar}" data-test="jcc-logmar-${l.label.replace('/', '-')}" aria-pressed="${Math.abs(this._logmar - l.logmar) < 0.0001 ? 'true' : 'false'}">${l.label}</button>`).join('')}
      </div>`;

    const eyeBtns = `
      <div class="vt-segmented jcc-seg" role="group" aria-label="Chọn mắt đo">
        ${['OD', 'OS'].map((e) => `<button type="button" class="jcc-eye-btn vt-btn ${eye === e ? 'is-active' : ''}" data-jcc-action="eye" data-eye="${e}" data-test="jcc-eye-${e}" aria-pressed="${eye === e ? 'true' : 'false'}">${e}</button>`).join('')}
      </div>`;

    const stepBtns = `
      <div class="vt-segmented jcc-seg" role="group" aria-label="Bước JCC" ${isReal ? '' : 'hidden'} data-jcc-show="real">
        <button type="button" class="jcc-step-btn vt-btn ${this._step === 'axis' ? 'is-active' : ''}" data-jcc-action="step" data-step="axis" data-test="jcc-step-axis" aria-pressed="${this._step === 'axis' ? 'true' : 'false'}">Bước 1: Trục</button>
        <button type="button" class="jcc-step-btn vt-btn ${this._step === 'power' ? 'is-active' : ''}" data-jcc-action="step" data-step="power" data-test="jcc-step-power" aria-pressed="${this._step === 'power' ? 'true' : 'false'}">Bước 2: Công suất</button>
      </div>`;

    const axisCtrl = `
      <div class="jcc-inline-group" role="group" aria-label="Tinh chỉnh trục" data-test="jcc-axis-controls">
        <span class="jcc-inline-label">Trục</span>
        <button type="button" id="jcc-btn-axis-minus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="axis-minus" data-test="jcc-axis-minus" title="Xoay −5° (giữ Shift: −1°)" aria-label="Giảm trục 5 độ">−${JCC_AXIS_STEP}°</button>
        <strong id="jcc-axis-value" class="jcc-value" data-test="jcc-axis-value">${this._axis}°</strong>
        <button type="button" id="jcc-btn-axis-plus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="axis-plus" data-test="jcc-axis-plus" title="Xoay +5° (giữ Shift: +1°)" aria-label="Tăng trục 5 độ">+${JCC_AXIS_STEP}°</button>
      </div>`;

    const cylCtrl = `
      <div class="jcc-inline-group" role="group" aria-label="Tinh chỉnh công suất trụ" data-jcc-show="real" ${isReal ? '' : 'hidden'} data-test="jcc-cyl-controls">
        <span class="jcc-inline-label">Trụ</span>
        <button type="button" id="jcc-cyl-minus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="cyl-minus" data-test="jcc-cyl-minus" aria-label="Giảm trụ 0.25 D">−0.25</button>
        <strong id="jcc-cyl-value" class="jcc-value" data-test="jcc-cyl-value">${formatDiopter(this._cylPower)}</strong>
        <button type="button" id="jcc-cyl-plus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="cyl-plus" data-test="jcc-cyl-plus" aria-label="Tăng trụ 0.25 D">+0.25</button>
      </div>`;

    const seNote = computeJccSeNote(this._cylPower);
    const seBadge = `<span id="jcc-se-note" class="jcc-se-note" data-test="jcc-se-note" ${seNote ? '' : 'hidden'}>${seNote}</span>`;

    const simControls = `
      <div class="jcc-inline-group" data-jcc-show="sim" ${isReal ? 'hidden' : ''} role="group" aria-label="Điều khiển mô phỏng">
        <button type="button" id="jcc-btn-flip" class="vt-btn vt-btn--primary jcc-flip-btn" data-jcc-action="flip" data-test="jcc-flip" aria-pressed="${this._isOption2 ? 'true' : 'false'}">Lật kính (Mặt ${this._isOption2 ? 2 : 1})</button>
        <button type="button" id="jcc-btn-power-minus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="blur-minus" data-test="jcc-blur-minus" aria-label="Giảm nhòe 0.5">−0.5</button>
        <strong id="jcc-power-value" class="jcc-value" data-test="jcc-power-value">${this._blurPower.toFixed(1)}</strong>
        <button type="button" id="jcc-btn-power-plus" class="vt-btn vt-btn--secondary jcc-icon-btn" data-jcc-action="blur-plus" data-test="jcc-blur-plus" aria-label="Tăng nhòe 0.5">+0.5</button>
      </div>`;

    const actionsHtml = `
      <div class="jcc-row jcc-row--primary" data-test="jcc-row-primary">
        ${modeBtns}${targetBtns}${levelBtns}${eyeBtns}
      </div>
      <div class="jcc-row jcc-row--secondary" data-test="jcc-row-secondary">
        ${stepBtns}${axisCtrl}${cylCtrl}${seBadge}${simControls}
        <span class="jcc-spacer"></span>
        <button type="button" id="jcc-save-btn" class="vt-btn vt-btn--save jcc-save-btn" data-test="jcc-save-btn">
          <span data-vt-save-label>Lưu kết quả (S)</span>
        </button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.jcc, id: 'jcc-doc-link', testId: 'jcc-doc-link' })}
      </div>`;

    const bannerHtml = renderNoSessionBanner({
      bannerId: 'jcc-no-session',
      startButtonId: 'jcc-start-exam-btn',
      startButtonTestId: 'jcc-start-exam-btn',
      hidden: !!window.__currentExam,
    });

    const hint = isReal
      ? '←/→ trục ±5° (Shift ±1°) · ↑/↓ trụ ±0.25 D · S lưu'
      : 'Click/[1]/[2] lật kính · ←/→ trục ±5° · ↑/↓ nhòe ±0.5 · S lưu';

    return renderVtHudBottom({
      id: 'jcc-controls',
      testId: 'jcc-controls',
      className: 'jcc-controls',
      actionsClassName: 'jcc-actions',
      actionsHtml,
      hint,
      bannerHtml,
      extraHtml: `<p id="jcc-status" class="jcc-status" role="status"></p>`,
      ariaLabel: 'Thao tác JCC',
    });
  },

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    this._destroyRenderer();
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }

    this._saved = false;
    this._saveAttempted = false;
    if (this._selectedEye !== 'OD' && this._selectedEye !== 'OS') this._selectedEye = 'OD';
    if (this._mode !== 'sim') this._mode = 'real';
    if (!getJccLogmarLevel(this._logmar)) this._logmar = JCC_DEFAULT_LOGMAR;
    this._targetType = getJccTargetInfo(this._targetType).id;

    board.innerHTML = `
      <div id="jcc-root" class="vt-shell vt-shell--vertical jcc-shell" data-test="jcc-root" data-mode="${this._mode}">
        ${this._hudTopHtml()}
        <div id="jcc-stage" class="vt-stage jcc-stage" data-test="jcc-stage">
          ${this._stageHtml()}
        </div>
        ${this._hudBottomHtml()}
      </div>`;

    this._bindDom();

    if (this._isSim()) {
      const canvas = board.querySelector('#jcc-canvas');
      if (canvas) {
        this._renderer = new JCCRenderer(canvas);
        this._renderer.onUserChange = () => {
          if (this._renderer) this._isOption2 = !!this._renderer.isOption2;
          this._markDirty();
          this._refreshView();
          this._scheduleRendererFrame();
        };
        this._syncRenderer();
        this._renderer.start();
      }
    }

    if (!this._boundKeydown) {
      this._boundKeydown = (e) => this._onKeydown(e);
      document.addEventListener('keydown', this._boundKeydown);
    }
    if (!this._boundResize) {
      this._boundResize = () => this._updateOverflowWarning();
      window.addEventListener('resize', this._boundResize);
    }
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._refreshView();
  },

  _bindDom() {
    const root = document.getElementById('jcc-root');
    if (!root) return;
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('click', (e) => {
        const target = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('[data-jcc-action]')
          : null;
        if (!target) return;
        const action = target.dataset.jccAction;
        const shift = !!e.shiftKey;
        switch (action) {
          case 'mode': this._setMode(target.dataset.mode); break;
          case 'target': this._setTargetType(target.dataset.target); break;
          case 'logmar': this._setLogmar(Number(target.dataset.logmar)); break;
          case 'eye': this._setEye(target.dataset.eye); break;
          case 'step': this._setStep(target.dataset.step); break;
          case 'axis-minus': this._nudgeAxis(-(shift ? JCC_AXIS_FINE_STEP : JCC_AXIS_STEP)); break;
          case 'axis-plus': this._nudgeAxis(shift ? JCC_AXIS_FINE_STEP : JCC_AXIS_STEP); break;
          case 'cyl-minus': this._nudgeCyl(-JCC_CYL_STEP); break;
          case 'cyl-plus': this._nudgeCyl(JCC_CYL_STEP); break;
          case 'blur-minus': this._nudgeBlur(-0.5); break;
          case 'blur-plus': this._nudgeBlur(0.5); break;
          case 'flip': this._toggleLens(); break;
          default: break;
        }
      });
    }
    const saveBtn = document.getElementById('jcc-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult());
    const startBtn = document.getElementById('jcc-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = document.getElementById('jcc-root');
    if (!root) return;
    const isReal = this._isReal();
    const eye = this._selectedEye;
    const level = this._getLevel();
    const target = this._getTarget();
    root.dataset.mode = this._mode;
    root.dataset.target = this._targetType;

    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('jcc-hud-mode', isReal ? 'Mục tiêu thật' : 'Mô phỏng đào tạo');
    setText('jcc-hud-eye', eye);
    setText('jcc-hud-target', isReal ? `${target.label} · ${level.label}` : `Mô phỏng nhòe · ${level.label}`);
    setText('jcc-hud-step', isReal
      ? (this._step === 'axis' ? '1. Trục' : '2. Công suất')
      : `Lật kính: Mặt ${this._isOption2 ? 2 : 1}`);
    setText('jcc-hud-axis', isReal
      ? `Trục: ${this._axis}° · Trụ: ${formatDiopter(this._cylPower)}`
      : `Trục: ${this._axis}° · Nhòe: ${this._blurPower.toFixed(1)}`);
    setText('jcc-axis-value', `${this._axis}°`);
    setText('jcc-cyl-value', formatDiopter(this._cylPower));
    setText('jcc-power-value', this._blurPower.toFixed(1));

    const seNote = computeJccSeNote(this._cylPower);
    const seEl = document.getElementById('jcc-se-note');
    if (seEl) {
      seEl.textContent = seNote;
      seEl.hidden = !seNote;
    }

    const flipBtn = document.getElementById('jcc-btn-flip');
    if (flipBtn) {
      flipBtn.setAttribute('aria-pressed', this._isOption2 ? 'true' : 'false');
      flipBtn.textContent = `Lật kính (Mặt ${this._isOption2 ? 2 : 1})`;
    }

    // Toggle active states
    const setActive = (sel, active) => {
      document.querySelectorAll(sel).forEach((el) => {
        el.classList.toggle('is-active', active(el));
        el.setAttribute('aria-pressed', active(el) ? 'true' : 'false');
      });
    };
    setActive('.jcc-mode-btn', (el) => (el.dataset.mode === 'sim' ? !isReal : isReal));
    setActive('.jcc-target-btn', (el) => el.dataset.target === this._targetType);
    setActive('.jcc-logmar-btn', (el) => Math.abs(Number(el.dataset.logmar) - this._logmar) < 0.0001);
    setActive('.jcc-eye-btn', (el) => el.dataset.eye === eye);
    setActive('.jcc-step-btn', (el) => el.dataset.step === this._step);

    // Show/hide groups theo chế độ
    document.querySelectorAll('[data-jcc-show]').forEach((el) => {
      const show = el.getAttribute('data-jcc-show');
      el.hidden = (show === 'real' && !isReal) || (show === 'sim' && isReal);
    });

    // Target SVG real (kích thước theo calibration hiện tại)
    if (isReal) {
      const targetEl = document.getElementById('jcc-target');
      if (targetEl) {
        const built = buildJccTargetSvg({
          targetType: this._targetType,
          logmar: this._logmar,
          calib: this._getCalib(),
        });
        targetEl.innerHTML = built.svg;
      }
    } else {
      this._syncRenderer();
      this._scheduleRendererFrame();
    }

    this._updateSessionUI();
    this._updateOverflowWarning();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* ignore */ }
  },

  _updateOverflowWarning() {
    if (typeof document === 'undefined') return;
    const warning = document.getElementById('jcc-size-warning');
    const target = document.getElementById('jcc-target');
    if (!warning || !target) { if (warning) warning.hidden = true; return; }
    const svg = target.querySelector('svg');
    if (!svg) { warning.hidden = true; return; }
    const stage = document.getElementById('jcc-stage');
    const available = stage ? Math.max(0, stage.clientWidth - 24) : 0;
    const needed = svg.getBoundingClientRect ? svg.getBoundingClientRect().width : Number(svg.getAttribute('width')) || 0;
    warning.hidden = !(available > 0 && needed > available + 1);
  },

  _updateSessionUI() {
    const hasSession = !!window.__currentExam;
    const eye = this._selectedEye;

    const banner = document.getElementById('jcc-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('jcc-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu kết quả (S)',
        blockedLabel: 'Lưu kết quả (S)',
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
        status.textContent = `Mắt ${eye} — bấm “Lưu kết quả (S)” để ghi vào hồ sơ.`;
      }
    }
  },

  // ---------- Keyboard (không nhận phím S — global đảm nhiệm) ----------
  _onKeydown(e) {
    if (this._isKeyBlocked()) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      document.dispatchEvent(new CustomEvent('app:back'));
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    let handled = false;
    if (this._isSim()) {
      switch (e.key) {
        case '1': this._setOption('1'); handled = true; break;
        case '2': this._setOption('2'); handled = true; break;
        case 'ArrowLeft': this._nudgeAxis(-JCC_AXIS_STEP); handled = true; break;
        case 'ArrowRight': this._nudgeAxis(JCC_AXIS_STEP); handled = true; break;
        case 'ArrowUp': this._nudgeBlur(0.5); handled = true; break;
        case 'ArrowDown': this._nudgeBlur(-0.5); handled = true; break;
        default: break;
      }
    } else {
      const fine = !!e.shiftKey;
      switch (e.key) {
        case 'ArrowLeft': this._nudgeAxis(-(fine ? JCC_AXIS_FINE_STEP : JCC_AXIS_STEP)); handled = true; break;
        case 'ArrowRight': this._nudgeAxis(fine ? JCC_AXIS_FINE_STEP : JCC_AXIS_STEP); handled = true; break;
        case 'ArrowUp': this._nudgeCyl(JCC_CYL_STEP); handled = true; break;
        case 'ArrowDown': this._nudgeCyl(-JCC_CYL_STEP); handled = true; break;
        default: break;
      }
    }
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },

  // ---------- EMR save (thật, chặn fake-save) ----------
  buildEmrPayload() {
    const eye = this._selectedEye === 'OS' ? 'OS' : 'OD';
    const mode = this._isReal() ? 'real' : 'sim';
    const target = this._getTarget();
    const level = this._getLevel();
    return {
      testId: this.id,
      test_type: 'JCC (Jackson Cross Cylinder)',
      eye_tested: eye,
      clinical_metrics: {
        'Chế độ': mode === 'real' ? 'Mục tiêu JCC thật' : 'Mô phỏng đào tạo',
        'Mắt': eye,
        'Mục tiêu': target.fullLabel,
        'Cỡ thị tiêu': level.label,
        'Khoảng cách (m)': this._getDistanceM(),
        'Trục trụ âm cuối': `${this._axis}°`,
        'Công suất trụ cuối (DC)': formatDiopter(this._cylPower),
        'Nhắc bù cầu SE': computeJccSeNote(this._cylPower),
      },
    };
  },

  _saveResult() {
    const eye = this._selectedEye === 'OS' ? 'OS' : 'OD';

    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._saved = false;
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả JCC chưa được lưu.', 'warning');
      }
      return false;
    }

    const payload = this.buildEmrPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSessionUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu kết quả JCC mắt ${eye} vào bệnh án.`, 'success');
    }
    return true;
  },

  saveResults() {
    const ok = this._saveResult();
    return ok === true && this._saved === true;
  },

  _destroyRenderer() {
    this._cancelRendererFrame();
    if (this._renderer) {
      if (typeof this._renderer._destroy === 'function') this._renderer._destroy();
      else if (typeof this._renderer.stop === 'function') this._renderer.stop();
      this._renderer = null;
    }
  },

  cleanup() {
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
    if (this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
      this._boundResize = null;
    }
    this._destroyRenderer();
    this._saved = false;
    this._saveAttempted = false;
    this._selectedEye = 'OD';
    this._mode = 'real';
    this._targetType = 'dots';
    this._logmar = JCC_DEFAULT_LOGMAR;
    this._step = 'axis';
    this._axis = JCC_DEFAULT_AXIS;
    this._cylPower = JCC_DEFAULT_CYL;
    this._blurPower = 2.0;
    this._isOption2 = false;
  },
};

export default jccModule;
export { jccModule };
