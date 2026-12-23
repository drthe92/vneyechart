/**
 * binocular_balance.js — Cân bằng cầu hai mắt (Binocular Spherical Balance)
 *
 * Module id: 'binocular-balance'
 *
 * 3 phương pháp lâm sàng trong 1 giao diện gọn:
 *  1) Phân tách lăng kính (Prism-Dissociated — mặc định, chuẩn vàng):
 *     1 hàng 5 chữ Sloan ở giữa, cỡ hiệu chuẩn getOptotypeSize(logmar, calib).
 *  2) Che luân phiên / Humphriss: 1 hàng 5 chữ Sloan, đảo chữ bằng Space.
 *  3) Phân tách Anaglyph Đỏ–Xanh (dự phòng):
 *     2 hàng Sloan trên nền trắng #FFFFFF, màu nhân (multiply) giống Schober;
 *     hàng trên đỏ (mắt trái kính Xanh thấy), hàng dưới lục lam (mắt phải kính Đỏ thấy).
 *
 * HUD chuẩn Khuôn A dọc: HUD trên 1 hàng chỉ đọc → Stage trắng → HUD dưới 2 dòng.
 * Không tự gắn phím S: nhường hoàn toàn cho setupUnifiedSaveShortcut() ở main.js.
 * Không fake-save: chưa mở phiên khám → giữ nguyên số đo, toast cảnh báo.
 */

import { getOptotypeSize } from '../js/calibration.js';
import { SLOAN } from './optotype_paths.js';
import { loadOptotype } from './drthe_optotype_loader.js';
import {
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  renderVtHudTop,
  renderVtHudBottom,
  VT_DOCS_HREF,
  isEditableKeyboardTarget,
} from '../js/ui_helpers.js';

// ================================================================
//  Hằng số lâm sàng
// ================================================================

export const BBAL_ID = 'binocular-balance';
export const BBAL_DISTANCE_GROUP = 'FAR';
export const BBAL_DEFAULT_METHOD = 'prism';
export const BBAL_DEFAULT_LOGMAR = 0.2;
export const BBAL_BLUR_D = 0.75;
export const BBAL_CORRECTION_STEP = 0.25;
export const BBAL_CORRECTION_MIN = -3;
export const BBAL_CORRECTION_MAX = 3;
export const BBAL_LETTER_COUNT = 5;
export const BBAL_LETTER_GAP_RATIO = 0.5;
export const BBAL_DEFAULT_LETTERS = Object.freeze(['H', 'V', 'Z', 'D', 'S']);
// 10 ký tự Sloan chuẩn (C D H K N O R S V Z)
export const BBAL_SLOAN_KEYS = Object.freeze(['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z']);

export const BBAL_LOGMAR_LEVELS = Object.freeze([
  Object.freeze({ label: '20/40', logmar: 0.3 }),
  Object.freeze({ label: '20/30', logmar: 0.2 }),
  Object.freeze({ label: '20/25', logmar: 0.1 }),
]);

export const BBAL_METHODS = Object.freeze([
  Object.freeze({
    id: 'prism',
    label: 'Lăng kính',
    fullLabel: 'Phân tách lăng kính (Prism-Dissociated)',
    note: 'Đặt 3Δ BU (OD) / 3Δ BD (OS) + làm mờ +0.75 D hai mắt → so sánh hàng dưới (OD) và hàng trên (OS).',
  }),
  Object.freeze({
    id: 'alternate',
    label: 'Luân phiên',
    fullLabel: 'Che luân phiên / Humphriss',
    note: 'Che luân phiên từng mắt để so sánh độ rõ; bấm Đảo chữ (Space) sau mỗi lần đổi mắt.',
  }),
  Object.freeze({
    id: 'anaglyph',
    label: 'Anaglyph',
    fullLabel: 'Phân tách Anaglyph Đỏ–Xanh (dự phòng)',
    note: 'Hàng trên đỏ (mắt trái kính Xanh) / hàng dưới lục lam (mắt phải kính Đỏ) trên nền trắng nhân màu. Ưu tiên phân tách lăng kính khi có phoropter vì sắc sai đỏ–xanh có thể lệch ±0.25 D.',
  }),
]);

export const BBAL_RESPONSES = Object.freeze([
  Object.freeze({
    id: 'od',
    buttonLabel: 'OD rõ hơn',
    label: 'Mắt phải (OD) rõ hơn',
  }),
  Object.freeze({
    id: 'equal',
    buttonLabel: '⚖️ Bằng nhau',
    label: 'Hai mắt rõ bằng nhau',
  }),
  Object.freeze({
    id: 'os',
    buttonLabel: 'OS rõ hơn',
    label: 'Mắt trái (OS) rõ hơn',
  }),
]);

// ================================================================
//  Helpers thuần (UI + test + Remote dùng chung)
// ================================================================

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function svgNum(value) {
  return String(round2(value));
}

/** Định dạng công suất có dấu cố định 2 chữ số thập phân: '+0.25 D'. */
export function formatSignedDiopter(value) {
  const n = Number(value) || 0;
  const sign = n >= 0 ? '+' : '-';
  return `${sign}${Math.abs(n).toFixed(2)} D`;
}

/** Chuẩn hóa phương pháp: 'prism' | 'alternate' | 'anaglyph'. */
export function normalizeBbalMethod(method) {
  const key = String(method == null ? '' : method).trim().toLowerCase();
  if (key === 'alternate' || key === 'alternating' || key === 'humphriss' || key === 'flip') return 'alternate';
  if (key === 'anaglyph' || key === 'red-cyan' || key === 'redcyan') return 'anaglyph';
  return 'prism';
}

export function getBbalMethodInfo(method) {
  const id = normalizeBbalMethod(method);
  return BBAL_METHODS.find((m) => m.id === id) || BBAL_METHODS[0];
}

export function getBbalLogmarLevel(logmarOrLabel) {
  const asLabel = BBAL_LOGMAR_LEVELS.find((l) => l.label === String(logmarOrLabel));
  if (asLabel) return asLabel;
  const n = Number(logmarOrLabel);
  const exact = BBAL_LOGMAR_LEVELS.find((l) => Math.abs(l.logmar - n) < 0.0001);
  return exact || BBAL_LOGMAR_LEVELS.find((l) => l.logmar === BBAL_DEFAULT_LOGMAR);
}

export function getBbalResponseInfo(responseId) {
  const id = String(responseId == null ? '' : responseId).trim().toLowerCase();
  if (id === 'right') return BBAL_RESPONSES[0];
  if (id === 'left') return BBAL_RESPONSES[2];
  return BBAL_RESPONSES.find((r) => r.id === id) || null;
}

/** Gợi ý lâm sàng ngắn theo phản hồi cân bằng cầu. */
export function getBbalClinicalHint(responseId) {
  const info = getBbalResponseInfo(responseId);
  if (!info) return 'Chọn phản hồi để xem gợi ý lâm sàng';
  if (info.id === 'od') return 'OD rõ hơn → thêm +0.25 D vào OD rồi kiểm tra lại';
  if (info.id === 'os') return 'OS rõ hơn → thêm +0.25 D vào OS rồi kiểm tra lại';
  return 'Hai mắt rõ bằng nhau → đã cân bằng cầu hai mắt';
}

function resolveCalib(calib) {
  if (calib && Number.isFinite(Number(calib.distanceM)) && Number.isFinite(Number(calib.ppi))) {
    return { distanceM: Number(calib.distanceM), ppi: Number(calib.ppi) };
  }
  if (typeof window !== 'undefined' && window.__calibrator) {
    const cal = window.__calibrator;
    const ppi = Number(cal.ppi);
    const distanceM = Number(cal.distanceM);
    if (Number.isFinite(ppi) && ppi > 0 && Number.isFinite(distanceM) && distanceM > 0) {
      return { distanceM, ppi };
    }
  }
  // Node / chưa hiệu chuẩn: ước lượng ổn định (trình duyệt dùng calibrator thật).
  if (typeof window === 'undefined') {
    return { distanceM: 4, ppi: 96 };
  }
  return null;
}

/**
 * Kích thước 1 chữ Sloan 5' (px) tại LogMAR đang chọn.
 * Dùng đúng getOptotypeSize(logmar, calib) — không sửa công thức calibration.js.
 */
export function getBbalOptotypeSize(logmar, calib = null) {
  return getOptotypeSize(Number(logmar), resolveCalib(calib));
}

/** Màu anaglyph hiệu chuẩn (chỉ đọc window.__anaglyphColors, không sửa crosstalk.js). */
export function getBbalAnaglyphColors() {
  const colors = (typeof window !== 'undefined' && window.__anaglyphColors) || {};
  return {
    red: colors.red || '#FF4D4D',
    cyan: colors.cyan || '#4DFFFF',
  };
}

// Cache path Sloan đã tải qua loadOptotype('sloan', ch) (cùng tài sản ETDRS/Snellen).
const _loadedGlyphs = {};
let _glyphLoadPromise = null;

function getGlyphSource(letter) {
  const ch = String(letter || '').toUpperCase();
  if (_loadedGlyphs[ch]) return { path: _loadedGlyphs[ch], viewBoxSize: 500 };
  const fallback = SLOAN[ch] || SLOAN.H || '';
  return { path: fallback, viewBoxSize: 5 };
}

function colorizeGlyphPath(path, color) {
  const hex = String(color || '#000000');
  if (hex.toUpperCase() === '#000000') return path;
  return String(path || '').replace(/#000000/gi, hex);
}

export function normalizeBbalLetters(input) {
  let raw = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === 'string') raw = input.split('');
  const valid = raw
    .map((ch) => String(ch || '').trim().toUpperCase())
    .filter((ch) => BBAL_SLOAN_KEYS.includes(ch));
  const out = valid.slice(0, BBAL_LETTER_COUNT);
  while (out.length < BBAL_LETTER_COUNT) {
    out.push(BBAL_DEFAULT_LETTERS[out.length] || BBAL_SLOAN_KEYS[out.length % BBAL_SLOAN_KEYS.length]);
  }
  return out;
}

function shuffleLetters(letters) {
  const arr = normalizeBbalLetters(letters);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Dựng 1 hàng 5 chữ Sloan SVG kích thước pixel tuyệt đối theo getOptotypeSize.
 *
 * @param {Object} [options]
 * @param {string[]|string} [options.letters]
 * @param {number} [options.logmar=0.2]
 * @param {{distanceM:number,ppi:number}} [options.calib]
 * @param {string} [options.color='#000000']
 * @param {'single'|'top'|'bottom'} [options.row='single']
 * @param {string} [options.eye]
 * @param {boolean} [options.multiply=false]
 * @returns {{ svg: string, d: number, width: number, height: number, letters: string[], color: string, row: string, eye: string }}
 */
export function buildSloanRowSvg(options = {}) {
  const method = options.method ? getBbalMethodInfo(options.method) : null;
  const logmar = Number.isFinite(Number(options.logmar)) ? Number(options.logmar) : BBAL_DEFAULT_LOGMAR;
  const level = getBbalLogmarLevel(logmar);
  const letters = normalizeBbalLetters(options.letters);
  const color = String(options.color || '#000000');
  const row = options.row || 'single';
  const eye = options.eye || '';
  const multiply = options.multiply === true;
  const d = Math.max(1, getBbalOptotypeSize(logmar, options.calib || null));
  const gap = BBAL_LETTER_GAP_RATIO * d;
  const rowWidth = d * letters.length + gap * (letters.length - 1);
  const width = round2(rowWidth);
  const height = round2(d);

  const glyphs = letters.map((ch, i) => {
    const src = getGlyphSource(ch);
    const scale = d / src.viewBoxSize;
    const x = i * (d + gap);
    const colored = colorizeGlyphPath(src.path, color);
    return `<g class="bbal-glyph" data-letter="${ch}" data-index="${i}" ` +
      `transform="translate(${svgNum(x)},0) scale(${svgNum(scale)})">${colored}</g>`;
  }).join('');

  const classes = ['bbal-svg', 'bbal-row-svg', `bbal-row-svg--${row}`];
  if (method) classes.push(`bbal-row-svg--${method.id}`);
  if (multiply) classes.push('bbal-row-svg--multiply');
  const multiplyStyle = multiply ? ' style="mix-blend-mode: multiply"' : '';
  const aria = row === 'top'
    ? `Hàng trên chữ Sloan màu đỏ cỡ ${level.label}`
    : (row === 'bottom'
      ? `Hàng dưới chữ Sloan màu lục lam cỡ ${level.label}`
      : `Hàng 5 chữ Sloan cỡ ${level.label}`);

  const svg =
    `<svg class="${classes.join(' ')}" data-test="bbal-row-${row}" data-row="${row}" ` +
    `data-eye="${eye}" data-color="${color}" data-multiply="${multiply ? 'true' : 'false'}" ` +
    `data-optotype-px="${svgNum(d)}" data-logmar="${level.logmar}" ` +
    `data-letter-count="${letters.length}" data-letters="${letters.join('')}" ` +
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${aria}"${multiplyStyle}>` +
    glyphs + '</svg>';

  return { svg, d, width, height, letters, color, row, eye, multiply, logmar: level.logmar, levelLabel: level.label };
}

// Alias tên khác cho Remote / test / caller nội bộ.
export const buildBbalRowSvg = buildSloanRowSvg;
export const buildBinocularBalanceRowSvg = buildSloanRowSvg;
export const getBinocularBalanceOptotypeSize = getBbalOptotypeSize;
export const getBinocularBalanceAnaglyphColors = getBbalAnaglyphColors;

/**
 * Dựng toàn bộ nội dung quang học của stage theo phương pháp.
 *
 * @param {Object} [options]
 * @param {'prism'|'alternate'|'anaglyph'} [options.method='prism']
 * @param {string[]|string} [options.letters]
 * @param {number} [options.logmar=0.2]
 * @param {{distanceM:number,ppi:number}} [options.calib]
 * @returns {{ svg: string, rows: Object[], d: number, method: string, methodInfo: Object, level: Object, letters: string[] }}
 */
export function buildBbalStageSvg(options = {}) {
  const methodInfo = getBbalMethodInfo(options.method || BBAL_DEFAULT_METHOD);
  const logmar = Number.isFinite(Number(options.logmar)) ? Number(options.logmar) : BBAL_DEFAULT_LOGMAR;
  const level = getBbalLogmarLevel(logmar);
  const letters = normalizeBbalLetters(options.letters);
  const d = Math.max(1, getBbalOptotypeSize(level.logmar, options.calib || null));

  let rows;
  if (methodInfo.id === 'anaglyph') {
    const colors = getBbalAnaglyphColors();
    const top = buildSloanRowSvg({
      letters, logmar: level.logmar, calib: options.calib,
      color: colors.red, row: 'top', eye: 'OS', multiply: true,
    });
    const bottom = buildSloanRowSvg({
      letters, logmar: level.logmar, calib: options.calib,
      color: colors.cyan, row: 'bottom', eye: 'OD', multiply: true,
    });
    rows = [top, bottom];
  } else {
    const row = buildSloanRowSvg({
      letters, logmar: level.logmar, calib: options.calib,
      color: '#000000', row: 'single', eye: 'OU', multiply: false,
    });
    rows = [row];
  }

  const gapPx = methodInfo.id === 'anaglyph' ? round2(2.5 * d) : 0;
  const gapStyle = gapPx > 0 ? ` style="gap:${svgNum(gapPx)}px"` : '';
  const svg =
    `<div class="bbal-rows bbal-rows--${methodInfo.id}" data-method="${methodInfo.id}" ` +
    `data-test="bbal-rows" data-optotype-px="${svgNum(d)}"${gapStyle}>` +
    rows.map((r) => r.svg).join('') + '</div>';

  return {
    svg,
    rows,
    d,
    method: methodInfo.id,
    methodInfo,
    level,
    letters,
  };
}

function clampDelta(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  return Math.max(BBAL_CORRECTION_MIN, Math.min(BBAL_CORRECTION_MAX, rounded));
}

// ================================================================
//  Module
// ================================================================

const binocularBalanceModule = {
  id: BBAL_ID,
  label: 'Cân bằng cầu 2 mắt',
  customControls: true,
  steps: ['binocular-balance'],
  _method: BBAL_DEFAULT_METHOD,
  _logmar: BBAL_DEFAULT_LOGMAR,
  _response: null,
  _deltaOd: 0,
  _deltaOs: 0,
  _letters: BBAL_DEFAULT_LETTERS.slice(),
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,
  _boundKeydown: null,

  // ---------- Helpers ----------
  _getCalib() {
    return resolveCalib(null);
  },
  _getDistanceM() {
    if (typeof window !== 'undefined' && window.__calibrator) {
      const d = parseFloat(window.__calibrator.distanceM);
      if (Number.isFinite(d) && d > 0) return d;
    }
    return 4;
  },
  _getMethod() { return getBbalMethodInfo(this._method); },
  _getLevel() { return getBbalLogmarLevel(this._logmar); },
  _getResponseInfo() { return getBbalResponseInfo(this._response); },
  _getResponseLabel() {
    const info = this._getResponseInfo();
    return info ? info.label : 'Chưa chọn';
  },
  _getClinicalHint() { return getBbalClinicalHint(this._response); },
  _getLetters() { return normalizeBbalLetters(this._letters); },
  _getMethodLabel() { return this._getMethod().fullLabel; },
  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
  },
  _isKeyBlocked() {
    try {
      if (typeof document === 'undefined') return false;
      const sidebar = typeof document.getElementById === 'function'
        ? document.getElementById('sidebar')
        : null;
      if (sidebar && sidebar.classList && !sidebar.classList.contains('sidebar-hidden')) return true;
      const overlays = typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll(
          '.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, ' +
          '.remote-modal-overlay, .vt-dialog-overlay, .okn-warning-overlay, .custom-modal'
        )
        : [];
      for (const el of overlays) {
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          const cs = window.getComputedStyle(el);
          if (cs.display !== 'none' && cs.visibility !== 'hidden' &&
              el.getBoundingClientRect && el.getBoundingClientRect().width > 0) return true;
        }
      }
    } catch (_err) { /* ignore */ }
    return false;
  },

  // ---------- Mutators (dùng chung cho UI + Remote + test) ----------
  _setMethod(method) {
    const info = getBbalMethodInfo(method);
    if (info.id === this._method) return;
    this._method = info.id;
    this._markDirty();
    this._refreshView();
  },
  _setLogmar(logmar) {
    const level = getBbalLogmarLevel(logmar);
    if (level.logmar === this._logmar) return;
    this._logmar = level.logmar;
    this._markDirty();
    this._refreshView();
  },
  _setResponse(responseId) {
    const info = getBbalResponseInfo(responseId);
    const next = info ? info.id : null;
    if (next === this._response) return;
    this._response = next;
    this._markDirty();
    this._refreshView();
  },
  _nudgeDelta(eye, delta) {
    const isOd = String(eye || '').toUpperCase() !== 'OS';
    const d = Number(delta) || 0;
    if (isOd) {
      const next = clampDelta(this._deltaOd + d);
      if (next === this._deltaOd) return;
      this._deltaOd = next;
    } else {
      const next = clampDelta(this._deltaOs + d);
      if (next === this._deltaOs) return;
      this._deltaOs = next;
    }
    this._markDirty();
    this._refreshView();
  },
  _nudgeOd(delta) { this._nudgeDelta('OD', delta); },
  _nudgeOs(delta) { this._nudgeDelta('OS', delta); },
  _setDeltaOd(value) {
    const next = clampDelta(value);
    if (next === this._deltaOd) return;
    this._deltaOd = next;
    this._markDirty();
    this._refreshView();
  },
  _setDeltaOs(value) {
    const next = clampDelta(value);
    if (next === this._deltaOs) return;
    this._deltaOs = next;
    this._markDirty();
    this._refreshView();
  },
  _setDelta(eye, value) {
    if (String(eye || '').toUpperCase() === 'OS') this._setDeltaOs(value);
    else this._setDeltaOd(value);
  },
  _resetDelta(eye) { this._setDelta(eye, 0); },
  _shuffleLetters() {
    this._letters = shuffleLetters(this._letters);
    this._markDirty();
    this._refreshView();
  },
  _setLetters(letters) {
    this._letters = normalizeBbalLetters(letters);
    this._markDirty();
    this._refreshView();
  },

  // ---------- Render ----------
  _hudTopHtml() {
    const method = this._getMethod();
    const level = this._getLevel();
    return renderVtHudTop({
      id: 'bbal-hud',
      testId: 'bbal-hud',
      className: 'bbal-hud',
      title: 'Cân bằng cầu hai mắt',
      titleTag: 'h1',
      titleClass: 'bbal-hud__title',
      items: [
        { label: 'PP', value: method.label, id: 'bbal-hud-method', test: 'bbal-hud-method' },
        { label: 'Cỡ', value: level.label, id: 'bbal-hud-level', test: 'bbal-hud-level' },
        { label: 'Làm mờ', value: formatSignedDiopter(BBAL_BLUR_D), id: 'bbal-hud-blur', test: 'bbal-hud-blur' },
        {
          label: 'Bù cầu',
          value: `OD ${formatSignedDiopter(this._deltaOd)} / OS ${formatSignedDiopter(this._deltaOs)}`,
          id: 'bbal-hud-correction',
          test: 'bbal-hud-correction',
        },
        { label: 'Trạng thái', value: this._getResponseLabel(), id: 'bbal-hud-response', test: 'bbal-hud-response' },
      ],
      ariaLabel: 'Thông số Cân bằng cầu hai mắt',
    });
  },

  _stageHtml() {
    const calib = this._getCalib();
    const built = buildBbalStageSvg({
      method: this._method,
      letters: this._letters,
      logmar: this._logmar,
      calib,
    });
    return built.svg;
  },

  _hudBottomHtml() {
    const method = this._getMethod();
    const level = this._getLevel();
    const activeResponse = this._response;

    const methodBtns = `
      <div class="vt-segmented bbal-seg" role="group" aria-label="Phương pháp cân bằng cầu">
        ${BBAL_METHODS.map((m) => `<button type="button" class="bbal-method-btn vt-btn ${method.id === m.id ? 'is-active' : ''}" data-bbal-action="method" data-method="${m.id}" data-test="bbal-method-${m.id}" aria-pressed="${method.id === m.id ? 'true' : 'false'}">${m.label}</button>`).join('')}
      </div>`;

    const levelBtns = `
      <div class="vt-segmented bbal-seg" role="group" aria-label="Cỡ thị tiêu">
        ${BBAL_LOGMAR_LEVELS.map((l) => `<button type="button" class="bbal-logmar-btn vt-btn ${Math.abs(level.logmar - l.logmar) < 0.0001 ? 'is-active' : ''}" data-bbal-action="logmar" data-logmar="${l.logmar}" data-test="bbal-logmar-${l.label.replace('/', '-')}" aria-pressed="${Math.abs(level.logmar - l.logmar) < 0.0001 ? 'true' : 'false'}">${l.label}</button>`).join('')}
      </div>`;

    const shuffleBtn = `
      <button type="button" id="bbal-shuffle-btn" class="vt-btn vt-btn--secondary bbal-shuffle-btn" data-bbal-action="shuffle" data-test="bbal-shuffle-btn" title="Đảo chữ (Space)">🔀 Đảo chữ</button>`;

    const responseBtns = `
      <div class="vt-segmented bbal-seg bbal-response-seg" role="group" aria-label="Phản hồi cân bằng cầu">
        ${BBAL_RESPONSES.map((r) => `<button type="button" class="bbal-response-btn vt-btn ${activeResponse === r.id ? 'is-active' : ''}" data-bbal-action="response" data-response="${r.id}" data-test="bbal-response-${r.id}" aria-pressed="${activeResponse === r.id ? 'true' : 'false'}">${r.buttonLabel}</button>`).join('')}
      </div>`;

    const correctionGroup = (eye, value) => {
      const key = eye.toLowerCase();
      return `
      <div class="bbal-inline-group" role="group" aria-label="Bù cầu ${eye}" data-test="bbal-${key}-controls">
        <span class="bbal-inline-label">${eye}</span>
        <button type="button" id="bbal-${key}-minus" class="vt-btn vt-btn--secondary bbal-icon-btn" data-bbal-action="${key}-minus" data-test="bbal-${key}-minus" aria-label="Giảm cầu ${eye} 0.25 D">−0.25</button>
        <button type="button" id="bbal-${key}-zero" class="vt-btn vt-btn--secondary bbal-icon-btn bbal-zero-btn" data-bbal-action="${key}-zero" data-test="bbal-${key}-zero" aria-label="Đặt lại cầu ${eye} về 0.00 D">+0.00</button>
        <button type="button" id="bbal-${key}-plus" class="vt-btn vt-btn--secondary bbal-icon-btn" data-bbal-action="${key}-plus" data-test="bbal-${key}-plus" aria-label="Tăng cầu ${eye} 0.25 D">+0.25</button>
        <strong id="bbal-${key}-value" class="bbal-value" data-test="bbal-${key}-value">${formatSignedDiopter(value)}</strong>
      </div>`;
    };

    const hintText = this._getClinicalHint();
    const hintBadge = `<span id="bbal-clinical-hint" class="bbal-hint" data-test="bbal-clinical-hint">${hintText}</span>`;

    const actionsHtml = `
      <div class="bbal-row bbal-row--primary" data-test="bbal-row-primary">
        ${methodBtns}${levelBtns}${shuffleBtn}${responseBtns}
      </div>
      <div class="bbal-row bbal-row--secondary" data-test="bbal-row-secondary">
        ${correctionGroup('OD', this._deltaOd)}
        ${correctionGroup('OS', this._deltaOs)}
        ${hintBadge}
        <span class="bbal-spacer"></span>
        <button type="button" id="bbal-save-btn" class="vt-btn vt-btn--save bbal-save-btn" data-test="bbal-save-btn">
          <span data-vt-save-label>Lưu kết quả (S)</span>
        </button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.binocularBalance, id: 'bbal-doc-link', testId: 'bbal-doc-link' })}
      </div>`;

    const bannerHtml = renderNoSessionBanner({
      bannerId: 'bbal-no-session',
      startButtonId: 'bbal-start-exam-btn',
      startButtonTestId: 'bbal-start-exam-btn',
      hidden: typeof window !== 'undefined' && !!window.__currentExam,
    });

    return renderVtHudBottom({
      id: 'bbal-controls',
      testId: 'bbal-controls',
      className: 'bbal-controls',
      actionsClassName: 'bbal-actions',
      actionsHtml,
      hint: '1/2/3 phản hồi · Space đảo chữ · S lưu · Esc thoát',
      bannerHtml,
      extraHtml: `<p id="bbal-method-note" class="bbal-method-note" data-test="bbal-method-note">${method.note}</p>` +
        '<p id="bbal-status" class="bbal-status" role="status"></p>',
      ariaLabel: 'Thao tác Cân bằng cầu hai mắt',
    });
  },

  render() {
    if (typeof document === 'undefined') return;
    const board = typeof document.getElementById === 'function'
      ? document.getElementById('display-board')
      : null;
    if (!board) return;

    this._saved = false;
    this._saveAttempted = false;
    this._method = getBbalMethodInfo(this._method).id;
    this._logmar = getBbalLogmarLevel(this._logmar).logmar;
    if (!getBbalResponseInfo(this._response)) this._response = null;
    this._deltaOd = clampDelta(this._deltaOd);
    this._deltaOs = clampDelta(this._deltaOs);
    this._letters = normalizeBbalLetters(this._letters);

    board.innerHTML = `
      <div id="bbal-root" class="vt-shell vt-shell--vertical bbal-shell" data-test="bbal-root">
        ${this._hudTopHtml()}
        <div id="bbal-stage" class="vt-stage bbal-stage" data-test="bbal-stage" data-method="${this._method}" style="background:#FFFFFF">
          ${this._stageHtml()}
        </div>
        ${this._hudBottomHtml()}
      </div>`;

    this._bindDom();

    if (!this._boundKeydown && typeof document.addEventListener === 'function') {
      this._boundKeydown = (e) => this._onKeydown(e);
      document.addEventListener('keydown', this._boundKeydown);
    }
    if (!this._sessionStartedHandler && typeof document.addEventListener === 'function') {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._refreshView();
    this._loadSloanGlyphs();
  },

  _bindDom() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('bbal-root')
      : null;
    if (!root) return;
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('click', (e) => {
        const target = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('[data-bbal-action]')
          : null;
        if (!target) return;
        const action = target.dataset.bbalAction;
        switch (action) {
          case 'method': this._setMethod(target.dataset.method); break;
          case 'logmar': this._setLogmar(Number(target.dataset.logmar)); break;
          case 'response': this._setResponse(target.dataset.response); break;
          case 'shuffle': this._shuffleLetters(); break;
          case 'od-minus': this._nudgeOd(-BBAL_CORRECTION_STEP); break;
          case 'od-zero': this._resetDelta('OD'); break;
          case 'od-plus': this._nudgeOd(BBAL_CORRECTION_STEP); break;
          case 'os-minus': this._nudgeOs(-BBAL_CORRECTION_STEP); break;
          case 'os-zero': this._resetDelta('OS'); break;
          case 'os-plus': this._nudgeOs(BBAL_CORRECTION_STEP); break;
          default: break;
        }
      });
    }
    const saveBtn = typeof document.getElementById === 'function' ? document.getElementById('bbal-save-btn') : null;
    if (saveBtn && typeof saveBtn.addEventListener === 'function') {
      saveBtn.addEventListener('click', () => this._saveResult());
    }
    const startBtn = typeof document.getElementById === 'function' ? document.getElementById('bbal-start-exam-btn') : null;
    if (startBtn && typeof startBtn.addEventListener === 'function') {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn && typeof btn.click === 'function') btn.click();
      });
    }
  },

  async _loadSloanGlyphs() {
    if (_glyphLoadPromise) {
      try { await _glyphLoadPromise; } catch (_err) { /* ignore */ }
      return;
    }
    const missing = BBAL_SLOAN_KEYS.filter((ch) => !_loadedGlyphs[ch]);
    if (!missing.length) return;
    _glyphLoadPromise = (async () => {
      const results = await Promise.all(missing.map(async (ch) => {
        try {
          return [ch, await loadOptotype('sloan', ch)];
        } catch (_err) {
          return [ch, ''];
        }
      }));
      let changed = false;
      for (const [ch, path] of results) {
        if (path) {
          _loadedGlyphs[ch] = path;
          changed = true;
        }
      }
      if (changed && typeof document !== 'undefined' &&
          typeof document.getElementById === 'function' && document.getElementById('bbal-root')) {
        this._refreshView();
      }
    })();
    try { await _glyphLoadPromise; } catch (_err) { /* ignore */ }
    _glyphLoadPromise = null;
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('bbal-root')
      : null;
    if (!root) return;

    const method = this._getMethod();
    const level = this._getLevel();
    const responseLabel = this._getResponseLabel();
    const setText = (id, text) => {
      const el = typeof document.getElementById === 'function' ? document.getElementById(id) : null;
      if (el) el.textContent = text;
    };

    setText('bbal-hud-method', method.label);
    setText('bbal-hud-level', level.label);
    setText('bbal-hud-blur', formatSignedDiopter(BBAL_BLUR_D));
    setText('bbal-hud-correction', `OD ${formatSignedDiopter(this._deltaOd)} / OS ${formatSignedDiopter(this._deltaOs)}`);
    setText('bbal-hud-response', responseLabel);
    setText('bbal-od-value', formatSignedDiopter(this._deltaOd));
    setText('bbal-os-value', formatSignedDiopter(this._deltaOs));
    setText('bbal-clinical-hint', this._getClinicalHint());
    setText('bbal-method-note', method.note);

    root.dataset.method = method.id;
    root.dataset.logmar = String(level.logmar);
    root.dataset.response = this._response || '';
    root.dataset.letters = this._getLetters().join('');

    const stage = typeof document.getElementById === 'function' ? document.getElementById('bbal-stage') : null;
    if (stage) {
      stage.dataset.method = method.id;
      stage.innerHTML = this._stageHtml();
    }

    const setActive = (selector, isActive) => {
      if (typeof document.querySelectorAll !== 'function') return;
      document.querySelectorAll(selector).forEach((el) => {
        const active = !!isActive(el);
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    };
    setActive('.bbal-method-btn', (el) => el.dataset.method === method.id);
    setActive('.bbal-logmar-btn', (el) => Number(el.dataset.logmar) === level.logmar);
    setActive('.bbal-response-btn', (el) => el.dataset.response === this._response);

    const saveBtn = typeof document.getElementById === 'function' ? document.getElementById('bbal-save-btn') : null;
    const saveState = this._saved ? 'saved' : ((typeof window !== 'undefined' && window.__currentExam) ? 'idle' : 'blocked');
    if (saveBtn) {
      setSaveButtonState(saveBtn, saveState, {
        idleLabel: 'Lưu kết quả (S)',
        blockedLabel: 'Lưu kết quả (S)',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    this._updateSessionUI();
  },

  _updateSessionUI() {
    if (typeof document === 'undefined') return;
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = typeof document.getElementById === 'function' ? document.getElementById('bbal-no-session') : null;
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = typeof document.getElementById === 'function' ? document.getElementById('bbal-save-btn') : null;
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu kết quả (S)',
        blockedLabel: 'Lưu kết quả (S)',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = typeof document.getElementById === 'function' ? document.getElementById('bbal-status') : null;
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả Cân bằng cầu hai mắt vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả Cân bằng cầu chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = 'Bấm “Lưu kết quả (S)” để ghi kết quả Cân bằng cầu vào hồ sơ.';
      }
    }
  },

  // ---------- Keyboard (không nhận phím S — global đảm nhiệm) ----------
  _onKeydown(e) {
    if (!e || this._isKeyBlocked()) return;
    if (isEditableKeyboardTarget(e.target)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      document.dispatchEvent(new CustomEvent('app:back'));
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    let handled = false;
    switch (e.key) {
      case '1': this._setResponse('od'); handled = true; break;
      case '2': this._setResponse('equal'); handled = true; break;
      case '3': this._setResponse('os'); handled = true; break;
      case ' ':
      case 'Spacebar':
        this._shuffleLetters();
        handled = true;
        break;
      default: break;
    }
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },

  // ---------- EMR save (thật, chặn fake-save) ----------
  buildEmrPayload() {
    const method = this._getMethod();
    const level = this._getLevel();
    return {
      testId: this.id,
      test_type: 'Binocular Spherical Balance',
      eye_tested: 'OU',
      clinical_metrics: {
        'Phương pháp': method.fullLabel,
        'Cỡ thị tiêu': level.label,
        'Khoảng cách (m)': this._getDistanceM(),
        'Kết quả': this._getResponseLabel(),
        'Chỉnh cầu OD (D)': formatSignedDiopter(this._deltaOd),
        'Chỉnh cầu OS (D)': formatSignedDiopter(this._deltaOs),
        'Gợi ý lâm sàng': this._getClinicalHint(),
      },
    };
  },

  _saveResult() {
    if (typeof window === 'undefined' || !window.__currentExam) {
      this._saveAttempted = true;
      this._saved = false;
      this._updateSessionUI();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Cân bằng cầu chưa được lưu.', 'warning');
      }
      return false;
    }

    const payload = this.buildEmrPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSessionUI();
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu kết quả Cân bằng cầu hai mắt (OU) vào bệnh án.', 'success');
    }
    return true;
  },

  saveResults() {
    const ok = this._saveResult();
    return ok === true && this._saved === true;
  },

  cleanup() {
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      if (this._sessionStartedHandler) {
        document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      }
      if (this._boundKeydown) {
        document.removeEventListener('keydown', this._boundKeydown);
      }
    }
    this._sessionStartedHandler = null;
    this._boundKeydown = null;
    this._method = BBAL_DEFAULT_METHOD;
    this._logmar = BBAL_DEFAULT_LOGMAR;
    this._response = null;
    this._deltaOd = 0;
    this._deltaOs = 0;
    this._letters = BBAL_DEFAULT_LETTERS.slice();
    this._saved = false;
    this._saveAttempted = false;
  },
};

export default binocularBalanceModule;
export { binocularBalanceModule };
