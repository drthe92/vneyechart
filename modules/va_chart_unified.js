/**
 * va_chart_unified.js — Bảng thị lực thủ công hợp nhất (Xa / Gần)
 * ================================================================
 *
 * Một engine duy nhất, tham số hoá 3 trục:
 *   - distanceMode: 'FAR' (Xa, 4 m) | 'NEAR' (Gần, 40 cm)
 *   - optotype    : Sloan | Số 0–9 | LEA | HOTV | Chữ E | Vòng C | Auckland
 *   - layoutMode  : pyramid (Snellen 2 phần) | row (1 hàng LogMAR)
 *                   | full (toàn bảng 40 cm) | single (1 ký tự + Crowding bars)
 *
 * Hai instance xuất ra giữ nguyên testId gốc để không gãy EMR / Dashboard /
 * Remote / smoke test:
 *   - farVaChart  : id 'far-vision-snellen'  (thay 7 mục menu Xa cũ)
 *   - nearVaChart : id 'near-vision-logmar'  (thay 2 mục menu Gần cũ)
 *
 * Nguyên tắc kích thước:
 *   - Xa  : getOptotypeSize(logmar, calib) theo distanceM đang active.
 *   - Gần : bảng PHYSICAL_HEIGHT_MM chuẩn 40 cm, scale tuyến tính theo
 *           getActiveNearDistanceM() (giữ nguyên công thức cũ).
 *   - Mọi <svg> hiển thị optotype đều có width/height pixel TUYỆT ĐỐI
 *     (không chỉ viewBox + max-width) để bảo toàn kích thước hiệu chuẩn.
 *   - Không đổi màu sắc / công thức hiệu chuẩn của các module cũ.
 */

import { getOptotypeSize, getActiveNearDistanceM } from '../js/calibration.js';
import { loadOptotype, DR_THE_VIEWBOX } from './drthe_optotype_loader.js';
import {
  SLOAN, NUMBER_PATHS, LEA, HOTV, LANDOLT_C, TUMBLING_E,
} from './optotype_paths.js';

// ================================================================
//  Constants
// ================================================================

/** LogMAR Xa: 1.0 → -0.3 (14 mức, chuẩn LogMAR/ETDRS). */
const FAR_LOGMAR = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3];

/** LogMAR Gần: 1.0 → -0.2 (13 mức, thẻ 40 cm). */
const NEAR_LOGMAR = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2];

/** Chiều cao vật lý ký tự (mm) ở 40 cm — giữ nguyên bảng cũ. */
const NEAR_HEIGHT_MM = {
  1.0: 5.818,
  0.9: 4.621,
  0.8: 3.671,
  0.7: 2.916,
  0.6: 2.316,
  0.5: 1.840,
  0.4: 1.461,
  0.3: 1.161,
  0.2: 0.922,
  0.1: 0.733,
  0.0: 0.582,
  [-0.1]: 0.462,
  [-0.2]: 0.367,
};

const NEAR_REFERENCE_M = 0.4;

/** Snellen pyramid: 20/200 → 20/10, chia 2 phần (giữ nguyên bảng cũ). */
const SNELLEN_ROWS = [
  { snellen: '20/200', logmar: 1.00, count: 1, decimal: '0.10' },
  { snellen: '20/100', logmar: 0.70, count: 2, decimal: '0.20' },
  { snellen: '20/70', logmar: 0.54, count: 3, decimal: '0.29' },
  { snellen: '20/50', logmar: 0.40, count: 4, decimal: '0.40' },
  { snellen: '20/40', logmar: 0.30, count: 5, decimal: '0.50', marker: 'red' },
  { snellen: '20/32', logmar: 0.204, count: 5, decimal: '0.625' },
  { snellen: '20/25', logmar: 0.097, count: 5, decimal: '0.80' },
  { snellen: '20/20', logmar: 0.00, count: 5, decimal: '1.00', marker: 'blue' },
  { snellen: '20/16', logmar: -0.097, count: 5, decimal: '1.25' },
  { snellen: '20/13', logmar: -0.187, count: 5, decimal: '1.54' },
  { snellen: '20/10', logmar: -0.301, count: 5, decimal: '2.00' },
];
const SNELLEN_PARTS = [SNELLEN_ROWS.slice(0, 5), SNELLEN_ROWS.slice(5)];

const PYRAMID_W = 1000;
const PYRAMID_LABEL_X = 20;
const PYRAMID_DECIMAL_X = 980;
const MARKER_LEN = 36;
const MARKER_INNER = 70;
const MARKER_W = 4;

const ORIENTATIONS = ['right', 'left', 'up', 'down'];
const ROTATION_ANGLE = { right: 0, left: 180, up: 270, down: 90 };

const AUCKLAND_DIR = 'generated/drthe_optotype/Auckland/';
const AUCKLAND_SYMBOLS = [
  'butterfly', 'car', 'duck', 'flower', 'heart',
  'house', 'moon', 'rabbit', 'rocket', 'tree',
];

const DISPLAY_MODE = {
  PYRAMID: 'pyramid',
  ROW: 'row',
  FULL: 'full',
  SINGLE: 'single',
};

// ================================================================
//  Optotype registry
// ================================================================

const OPTO = {
  sloan: {
    label: 'Chữ (Sloan)', short: 'Chữ (Sloan)',
    pool: Object.keys(SLOAN), perRow: 5, gapFar: 1, gapNear: 1, pyramid: true,
  },
  numbers: {
    label: 'Số (0–9)', short: 'Số 0–9',
    pool: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
    perRow: 5, gapFar: 1, gapNear: 1, pyramid: true,
  },
  lea: {
    label: 'LEA', short: 'LEA',
    pool: Object.keys(LEA), perRow: 4, gapFar: 1, gapNear: 1, pyramid: true,
  },
  hotv: {
    label: 'HOTV', short: 'HOTV',
    pool: Object.keys(HOTV), perRow: 4, gapFar: 1, gapNear: 1, pyramid: true,
  },
  'tumbling-e': {
    label: 'Chữ E', short: 'Chữ E',
    pool: ['E'], perRow: 5, gapFar: 1, gapNear: 1, pyramid: false,
  },
  'landolt-c': {
    label: 'Vòng C', short: 'Vòng C',
    pool: ['C'], perRow: 5, gapFar: 1, gapNear: 1, pyramid: false,
  },
  auckland: {
    label: 'Auckland', short: 'Auckland',
    pool: [...AUCKLAND_SYMBOLS], perRow: 5, gapFar: 1, gapNear: 1, pyramid: false,
  },
};

const FAR_OPTOTYPES = ['sloan', 'numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland'];
const NEAR_OPTOTYPES = ['sloan', 'numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland'];

// ================================================================
//  Small helpers
// ================================================================

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Lấy n phần tử, lặp vòng nếu pool nhỏ hơn n (LEA/HOTV chỉ có 4). */
function pickN(pool, n) {
  const bag = shuffle([...pool]);
  const out = [];
  for (let i = 0; i < n; i++) out.push(bag[i % bag.length]);
  return out;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/** Số thực gọn cho thuộc tính SVG. */
function num(v) {
  return Number(v.toFixed(2));
}

function isRotatingOptotype(key) {
  return key === 'tumbling-e' || key === 'landolt-c';
}

function snellenFromLogmar(logmar) {
  return Math.round(20 * Math.pow(10, logmar));
}

// ================================================================
//  Auckland loader (giữ nguyên loader stroke-only cũ)
// ================================================================

const _aucklandCache = {};

async function loadAuckland(name) {
  if (_aucklandCache[name]) return _aucklandCache[name];
  try {
    const res = await fetch(`${AUCKLAND_DIR}${name}.svg`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const vbMatch = text.match(/viewBox="([^"]+)"/i);
    const viewBox = vbMatch ? vbMatch[1] : '0 0 41.14 41.14';
    const dMatch = text.match(/<path\b[^>]*\bd="([^"]*)"[^>]*>/i);
    const d = dMatch ? dMatch[1] : '';
    const swMatch = text.match(/stroke-width:\s*([\d.]+)px/i);
    const strokeWidth = swMatch ? parseFloat(swMatch[1]) : 5;
    const data = { viewBox, d, strokeWidth };
    _aucklandCache[name] = data;
    return data;
  } catch (e) {
    _aucklandCache[name] = null;
    return null;
  }
}

function viewBoxWidth(viewBox) {
  const parts = String(viewBox || '').trim().split(/\s+/);
  const w = parseFloat(parts[2]);
  return Number.isFinite(w) && w > 0 ? w : 500;
}

// ================================================================
//  Glyph metadata (SVG nguồn + hệ toạ độ)
// ================================================================

/**
 * Trả về { viewBox, inner, base, fill } cho một ký tự.
 * - Sloan/Numbers Xa: lấy path drthe 500×500 (fallback 5×5 của Sloan / số 7 đoạn).
 * - Các bộ còn lại: path 5×5 trong optotype_paths.js.
 * - Auckland: <path stroke> + viewBox gốc.
 */
function glyphMeta(isFar, optKey, key) {
  if (optKey === 'sloan') {
    if (isFar) {
      const path = _glyphCache[`sloan/${key}`];
      if (path) return { viewBox: DR_THE_VIEWBOX, inner: path, base: 500 };
    }
    return { viewBox: '0 0 5 5', inner: SLOAN[key], base: 5 };
  }
  if (optKey === 'numbers') {
    if (isFar) {
      const path = _glyphCache[`numbers/${key}`];
      if (path) return { viewBox: DR_THE_VIEWBOX, inner: path, base: 500 };
    }
    return { viewBox: '0 0 500 500', inner: NUMBER_PATHS[key], base: 500 };
  }
  if (optKey === 'lea') return { viewBox: '0 0 5 5', inner: LEA[key], base: 5 };
  if (optKey === 'hotv') return { viewBox: '0 0 5 5', inner: HOTV[key], base: 5 };
  if (optKey === 'tumbling-e') return { viewBox: '0 0 5 5', inner: TUMBLING_E, base: 5 };
  if (optKey === 'landolt-c') return { viewBox: '0 0 5 5', inner: LANDOLT_C, base: 5 };
  if (optKey === 'auckland') {
    const a = _aucklandCache[key];
    if (a && a.d) {
      const inner = `<path d="${a.d}" fill="none" stroke="#000000" stroke-width="${a.strokeWidth}" stroke-linejoin="round" stroke-linecap="round" stroke-miterlimit="10"/>`;
      return { viewBox: a.viewBox, inner, base: viewBoxWidth(a.viewBox) };
    }
    // Asset lỗi: vẫn giữ một hình để không mất hàng đo.
    return { viewBox: '0 0 5 5', inner: LEA.circle, base: 5 };
  }
  return { viewBox: '0 0 5 5', inner: '', base: 5 };
}

/** Bọc phép xoay quanh tâm ô optotype (chỉ E / C). */
function rotateInner(inner, optKey, orientation, base) {
  if (!isRotatingOptotype(optKey)) return inner;
  const angle = ROTATION_ANGLE[orientation] || 0;
  const c = base / 2;
  return `<g transform="rotate(${angle}, ${c}, ${c})">${inner}</g>`;
}

/**
 * SVG đứng riêng (dùng cho hàng flex / chế độ 1 hàng).
 * width/height là pixel tuyệt đối — KHÔNG dùng transform scale bên ngoài.
 */
function standaloneSvg(meta, pxSize, optKey, orientation) {
  const c = orientation || ORIENTATIONS[0];
  const inner = rotateInner(meta.inner, optKey, c, meta.base);
  return `<svg class="va-glyph-svg va-optotype-glyph" viewBox="${meta.viewBox}" width="${num(pxSize)}" height="${num(pxSize)}" xmlns="http://www.w3.org/2000/svg" style="flex:0 0 auto;display:block;">${inner}</svg>`;
}

// Cache path drthe dùng cho Sloan / Numbers nhìn xa.
const _glyphCache = {};

// ================================================================
//  Engine factory
// ================================================================

/**
 * @param {Object} config
 * @param {'FAR'|'NEAR'} config.distance
 * @param {string} config.id
 * @param {string} config.label
 * @param {string[]} config.optotypes
 * @param {string} config.defaultOptotype
 * @param {string} config.defaultLayout
 * @param {string[]} [config.aliases]
 * @returns {Object} module
 */
function createVaChart(config) {
  const isFar = config.distance === 'FAR';
  const LOGMAR = isFar ? FAR_LOGMAR : NEAR_LOGMAR;
  const OPTOTYPES = config.optotypes;
  const DEFAULT_LAYOUT = config.defaultLayout;
  const DEFAULT_OPTOTYPE = config.defaultOptotype;

  const mod = {
    id: config.id,
    label: config.label,
    aliases: config.aliases || [],
    distanceMode: config.distance,
    steps: [...LOGMAR],

    _optotype: DEFAULT_OPTOTYPE,
    _layout: DEFAULT_LAYOUT,
    _rows: [],
    _levelIndex: 0,
    _partIndex: 0,
    _stepIndex: 0,
    _crowdingBars: true,
    _rotation: ORIENTATIONS[0],
    _renderToken: 0,
    _renderPromise: null,
    _mirrorActive: false,
    // Mắt / kính cho Remote (bảng hợp nhất chưa có bộ chọn trên Host).
    _eye: 'OD',
    _lens: 'UCVA',

    // ------------------------------------------------------------
    //  Trạng thái / điều hướng
    // ------------------------------------------------------------

    _isActive() {
      const st = window.__state;
      if (!st) return true;
      return st.currentTest === this.id || this.aliases.includes(st.currentTest);
    },

    _syncSteps(nextSteps) {
      this.steps.length = 0;
      this.steps.push(...nextSteps);
      if (window.__state && this._isActive()) window.__state.steps = this.steps;
    },

    _setStep(index) {
      this._stepIndex = index;
      if (window.__state && this._isActive()) window.__state.stepIndex = index;
    },

    _currentStep() {
      if (window.__state && this._isActive()) return window.__state.stepIndex;
      return this._stepIndex;
    },

    _layoutsFor(optKey) {
      const spec = OPTO[optKey];
      if (isFar) {
        if (spec.pyramid) return [DISPLAY_MODE.PYRAMID, DISPLAY_MODE.ROW, DISPLAY_MODE.SINGLE];
        return [DISPLAY_MODE.ROW, DISPLAY_MODE.SINGLE];
      }
      return [DISPLAY_MODE.FULL, DISPLAY_MODE.ROW, DISPLAY_MODE.SINGLE];
    },

    /** Layout dự phòng khi đổi optotype mà layout hiện tại không hỗ trợ. */
    _fallbackLayout(optKey, requested) {
      if (isFar) {
        // E / C mặc định mở ở chế độ 1 ký tự; Auckland mặc định 1 hàng.
        if (isRotatingOptotype(optKey)) return DISPLAY_MODE.SINGLE;
        if (optKey === 'auckland') return DISPLAY_MODE.ROW;
      }
      const list = this._layoutsFor(optKey);
      if (list.includes(requested)) return requested;
      return isFar ? DISPLAY_MODE.ROW : DISPLAY_MODE.FULL;
    },

    // ------------------------------------------------------------
    //  Sinh bộ ký tự
    // ------------------------------------------------------------

    _generateRows() {
      const spec = OPTO[this._optotype];
      // Luôn sinh 5 ký tự/hàng để dùng được cả pyramid (tối đa 5/hàng);
      // row/full sẽ cắt còn perRow khi hiển thị.
      this._rows = LOGMAR.map(() => pickN(spec.pool, 5));
    },

    _rotationFor(key) {
      if (!isRotatingOptotype(key)) return null;
      return shuffle([...ORIENTATIONS])[0];
    },

    /** Ký tự của hàng hiện tại (row/single). */
    _currentKeys() {
      const spec = OPTO[this._optotype];
      const row = this._rows[this._levelIndex] || pickN(spec.pool, 5);
      return row.slice(0, spec.perRow);
    },

    // ------------------------------------------------------------
    //  Kích thước
    // ------------------------------------------------------------

    _pxSize(logmar) {
      if (isFar) {
        const cal = window.__calibrator;
        const calib = cal && cal.ppi > 0 ? { distanceM: cal.distanceM, ppi: cal.ppi } : null;
        return getOptotypeSize(logmar, calib);
      }
      const distanceM = getActiveNearDistanceM();
      const heightMm = NEAR_HEIGHT_MM[logmar] * (distanceM / NEAR_REFERENCE_M);
      const cal = window.__calibrator;
      let ppi;
      if (cal && cal.ppi > 0) {
        ppi = cal.ppi;
      } else {
        const diag = Math.sqrt(window.screen.width ** 2 + window.screen.height ** 2);
        ppi = diag / 24;
      }
      return (heightMm / 25.4) * ppi;
    },

    // ------------------------------------------------------------
    //  Tải asset cần thiết trước khi dựng HTML
    // ------------------------------------------------------------

    async _ensureAssets(keys, optKey) {
      if (isFar && optKey === 'sloan') {
        await Promise.all(keys.map(async (k) => {
          if (_glyphCache[`sloan/${k}`] === undefined) {
            _glyphCache[`sloan/${k}`] = await loadOptotype('sloan', k);
          }
        }));
      } else if (isFar && optKey === 'numbers') {
        await Promise.all(keys.map(async (k) => {
          if (_glyphCache[`numbers/${k}`] === undefined) {
            _glyphCache[`numbers/${k}`] = await loadOptotype('numbers', k);
          }
        }));
      } else if (optKey === 'auckland') {
        await Promise.all(keys.map((k) => loadAuckland(k)));
      }
    },

    _keysForView() {
      const spec = OPTO[this._optotype];
      if (this._layout === DISPLAY_MODE.PYRAMID) {
        const rows = SNELLEN_PARTS[this._partIndex] || SNELLEN_PARTS[0];
        const keys = [];
        rows.forEach((row, i) => {
          const all = this._rows[this._partIndex === 0 ? i : i + 5] || [];
          keys.push(...all.slice(0, row.count));
        });
        return [...new Set(keys)];
      }
      if (this._layout === DISPLAY_MODE.FULL) {
        const keys = [];
        this._rows.forEach((row) => keys.push(...row.slice(0, spec.perRow)));
        return [...new Set(keys)];
      }
      return [...new Set(this._currentKeys())];
    },

    // ------------------------------------------------------------
    //  Dựng hàng / bảng
    // ------------------------------------------------------------

    _gapFactor() {
      const spec = OPTO[this._optotype];
      return isFar ? spec.gapFar : spec.gapNear;
    },

    _fitCount(count, pxSize, gap) {
      const board = document.getElementById('display-board');
      const avail = Math.max(180, (board && board.clientWidth ? board.clientWidth : window.innerWidth) - 48);
      let n = count;
      while (n > 1 && n * pxSize + (n - 1) * gap > avail) n--;
      return n;
    },

    _buildRow(keys, pxSize) {
      const spec = OPTO[this._optotype];
      const gap = pxSize * this._gapFactor();
      const n = this._fitCount(Math.min(keys.length, spec.perRow), pxSize, gap);
      const chosen = keys.slice(0, n);
      const glyphs = chosen.map((k) => {
        const orientation = isRotatingOptotype(this._optotype) ? this._rotationFor(this._optotype) : null;
        return standaloneSvg(glyphMeta(isFar, this._optotype, k), pxSize, this._optotype, orientation);
      }).join('');
      return `<div class="va-chart-row" data-count="${n}" style="display:flex;flex-direction:row;flex-wrap:nowrap;justify-content:center;align-items:center;gap:${num(gap)}px;max-width:100%;overflow:hidden;">${glyphs}</div>`;
    },

    _buildPyramid() {
      const rows = SNELLEN_PARTS[this._partIndex] || SNELLEN_PARTS[0];
      const rowSizes = rows.map((r) => ({
        ...r,
        px: this._pxSize(r.logmar),
      }));

      let vbH = 0;
      for (let i = 0; i < rowSizes.length; i++) {
        const px = rowSizes[i].px;
        vbH += px + (i < rowSizes.length - 1 ? rowSizes[i + 1].px * 0.5 : px * 0.5);
      }
      vbH = Math.max(vbH, 400);

      const parts = [];
      parts.push(`<svg class="va-chart-pyramid" viewBox="0 0 ${PYRAMID_W} ${num(vbH)}" width="${PYRAMID_W}" height="${num(vbH)}" xmlns="http://www.w3.org/2000/svg" style="max-width:100%;height:auto;">`);

      let yCursor = 0;
      for (let i = 0; i < rowSizes.length; i++) {
        const { px, snellen, decimal, count, marker } = rowSizes[i];
        const gap = (i < rowSizes.length - 1) ? rowSizes[i + 1].px * 0.5 : px * 0.5;

        if (marker) {
          const my = yCursor + px * 0.5;
          const color = marker === 'red' ? '#e53935' : '#1e88e5';
          parts.push(`<line x1="${PYRAMID_LABEL_X - MARKER_LEN}" y1="${num(my)}" x2="${PYRAMID_LABEL_X + MARKER_INNER}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
          parts.push(`<line x1="${PYRAMID_DECIMAL_X - MARKER_INNER}" y1="${num(my)}" x2="${PYRAMID_DECIMAL_X + MARKER_LEN}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
        }

        const labelSize = Math.max(px * 0.3, 12);
        parts.push(`<text x="${PYRAMID_LABEL_X}" y="${num(yCursor + px * 0.5)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" dominant-baseline="middle">${snellen}</text>`);
        parts.push(`<text x="${PYRAMID_DECIMAL_X}" y="${num(yCursor + px * 0.5)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" text-anchor="end" dominant-baseline="middle">${decimal}</text>`);

        const spacing = px * 2;
        const totalW = count * spacing - px;
        const startX = (PYRAMID_W - totalW) / 2;
        const rowKeys = (this._rows[this._partIndex === 0 ? i : i + 5] || []).slice(0, count);

        for (let j = 0; j < count; j++) {
          const key = rowKeys[j] || rowKeys[0];
          if (!key) continue;
          const meta = glyphMeta(isFar, this._optotype, key);
          const scale = px / meta.base;
          const lx = startX + j * spacing;
          const inner = rotateInner(meta.inner, this._optotype, ORIENTATIONS[0], meta.base);
          parts.push(`<g class="va-optotype-glyph" transform="translate(${num(lx)}, ${num(yCursor)}) scale(${num(scale)})">${inner}</g>`);
        }
        yCursor += px + gap;
      }
      parts.push('</svg>');
      return parts.join('');
    },

    _buildNearFull() {
      const spec = OPTO[this._optotype];
      const gapFactor = this._gapFactor();
      const rowPxSizes = NEAR_LOGMAR.map((logmar) => this._pxSize(logmar));
      const rowWidths = rowPxSizes.map((px) => {
        const n = spec.perRow;
        const gap = px * gapFactor;
        return n * px + (n - 1) * gap;
      });

      const rowY = [];
      let currentY = 0;
      for (let i = 0; i < NEAR_LOGMAR.length; i++) {
        rowY.push(currentY);
        currentY += i < NEAR_LOGMAR.length - 1
          ? rowPxSizes[i] + rowPxSizes[i + 1]
          : rowPxSizes[i];
      }

      const svgWidth = Math.max(...rowWidths);
      const totalHeight = currentY + rowPxSizes[rowPxSizes.length - 1] * 0.5;
      const parts = [];
      parts.push(`<svg class="va-chart-full" viewBox="0 0 ${num(svgWidth)} ${num(totalHeight)}" width="${num(svgWidth)}" height="${num(totalHeight)}" xmlns="http://www.w3.org/2000/svg" style="max-width:100%;height:auto;">`);

      for (let i = 0; i < NEAR_LOGMAR.length; i++) {
        const px = rowPxSizes[i];
        const y = rowY[i];
        const gap = px * gapFactor;
        const n = spec.perRow;
        const rowWidth = n * px + (n - 1) * gap;
        const xOffset = (svgWidth - rowWidth) / 2;
        const isHighlighted = i === this._levelIndex;
        const isDimmed = this._levelIndex >= 0 && !isHighlighted;
        const rowKeys = (this._rows[i] || []).slice(0, n);

        parts.push(`<g opacity="${isDimmed ? 0.2 : 1.0}">`);
        rowKeys.forEach((key, li) => {
          const meta = glyphMeta(false, this._optotype, key);
          const scale = px / meta.base;
          const x = xOffset + li * (px + gap);
          const inner = rotateInner(meta.inner, this._optotype, this._rotationFor(this._optotype), meta.base);
          parts.push(`<g class="va-optotype-glyph" transform="translate(${num(x)}, ${num(y)}) scale(${num(scale)})">${inner}</g>`);
        });

        if (isHighlighted) {
          parts.push(`<rect x="${num(xOffset - px * 0.2)}" y="${num(y - px * 0.2)}" width="${num(rowWidth + px * 0.4)}" height="${num(px + px * 0.4)}" fill="none" stroke="#4a90d9" stroke-width="${num(px / 20)}" rx="${num(px / 10)}" stroke-dasharray="${num(px / 5)},${num(px / 5)}"/>`);
        }

        const fontSize = rowPxSizes[0] * 0.35;
        parts.push(`<text x="${num(svgWidth - 4)}" y="${num(y + px * 0.7)}" text-anchor="end" font-family="monospace" font-size="${num(fontSize)}" fill="${isDimmed ? '#ccc' : '#aaa'}">${NEAR_LOGMAR[i].toFixed(1)}</text>`);
        parts.push('</g>');

        if (i < NEAR_LOGMAR.length - 1) {
          const sepY = y + px + rowPxSizes[i + 1] / 2;
          parts.push(`<line x1="${num(svgWidth * 0.05)}" y1="${num(sepY)}" x2="${num(svgWidth * 0.95)}" y2="${num(sepY)}" stroke="#eee" stroke-width="0.5" stroke-dasharray="4,4"/>`);
        }
      }
      parts.push('</svg>');
      return parts.join('');
    },

    _buildSingle() {
      const logmar = LOGMAR[this._levelIndex];
      const pxSize = this._pxSize(logmar);
      const showBars = this._crowdingBars;
      // PEDIG ATS / Flom: gap edge-to-edge 0.5H (2.5 MAR), thanh dày 0.2H,
      // dài 1.0H. Margin 0.8H đủ chứa thanh ngoài cùng (0.5H + 0.2H).
      const margin = showBars ? pxSize * 0.8 : pxSize * 0.3;
      const viewSize = pxSize + margin * 2;
      const key = (this._rows[this._levelIndex] || [])[0] || OPTO[this._optotype].pool[0];
      const meta = glyphMeta(isFar, this._optotype, key);
      const scale = pxSize / meta.base;
      const orientation = isRotatingOptotype(this._optotype) ? this._rotation : ORIENTATIONS[0];

      const parts = [];
      parts.push(`<svg class="va-chart-single" viewBox="0 0 ${num(viewSize)} ${num(viewSize)}" width="${num(viewSize)}" height="${num(viewSize)}" xmlns="http://www.w3.org/2000/svg" style="max-width:100%;height:auto;">`);

      if (showBars) {
        const barThickness = pxSize * 0.2;
        const gap = pxSize * 0.5;
        const barLength = pxSize * 1.0;
        // Ký tự đặt tại (margin, margin) — góc trên-trái vùng nội dung.
        // Top/bottom nằm ngang; left/right là thanh DỌC song song cạnh chữ.
        const cx = margin;
        const cy = margin;
        parts.push(`<rect class="va-crowding-bar" data-bar="top" x="${num(cx + (pxSize - barLength) / 2)}" y="${num(cy - gap - barThickness)}" width="${num(barLength)}" height="${num(barThickness)}" fill="#000"/>`);
        parts.push(`<rect class="va-crowding-bar" data-bar="bottom" x="${num(cx + (pxSize - barLength) / 2)}" y="${num(cy + pxSize + gap)}" width="${num(barLength)}" height="${num(barThickness)}" fill="#000"/>`);
        parts.push(`<rect class="va-crowding-bar" data-bar="left" x="${num(cx - gap - barThickness)}" y="${num(cy + (pxSize - barLength) / 2)}" width="${num(barThickness)}" height="${num(barLength)}" fill="#000"/>`);
        parts.push(`<rect class="va-crowding-bar" data-bar="right" x="${num(cx + pxSize + gap)}" y="${num(cy + (pxSize - barLength) / 2)}" width="${num(barThickness)}" height="${num(barLength)}" fill="#000"/>`);
      }

      const inner = rotateInner(meta.inner, this._optotype, orientation, meta.base);
      parts.push(`<g class="va-optotype-glyph" transform="translate(${num(margin)}, ${num(margin)}) scale(${num(scale)})">${inner}</g>`);
      parts.push('</svg>');
      return parts.join('');
    },

    // ------------------------------------------------------------
    //  Info + toolbar
    // ------------------------------------------------------------

    _modeLabel() {
      if (this._layout === DISPLAY_MODE.PYRAMID) return 'Snellen 2 phần';
      if (this._layout === DISPLAY_MODE.ROW) return 'Cô lập hàng';
      if (this._layout === DISPLAY_MODE.FULL) return 'Toàn bảng';
      return 'Cô lập ký tự';
    },

    /**
     * HUD kết quả kiểu ETDRS: thanh cố định ở DÒNG TRÊN CÙNG, không phải thẻ
     * nổi dưới chữ. Chart nằm trong vùng flex riêng nên HUD không bao giờ đè
     * lên optotype, ở mọi kiểu hiển thị/viewport.
     */
    _buildInfoPanel() {
      const logmar = LOGMAR[this._levelIndex];
      const denom = snellenFromLogmar(logmar);
      const decimal = Math.pow(10, -logmar);
      const distanceM = isFar
        ? (window.__calibrator && window.__calibrator.distanceM) || 4
        : getActiveNearDistanceM();
      const distanceLabel = isFar ? `${num(distanceM)} m` : `${Math.round(distanceM * 100)} cm`;
      const spec = OPTO[this._optotype];
      const item = (label, value, test) => `
        <div class="va-hud-item">
          <span class="va-hud-label">${label}</span>
          <strong class="va-hud-value"${test ? ` data-test="${test}"` : ''}>${value}</strong>
        </div>`;
      return `
        <div class="va-chart-hud" data-test="va-chart-hud" role="status" aria-label="Thông số bảng thị lực">
          <div class="va-hud-group va-hud-primary">
            ${item('LogMAR', logmar.toFixed(1), 'va-hud-logmar')}
            ${item('Snellen', `20/${denom}`, 'va-hud-snellen')}
            ${item('Thập phân', decimal.toFixed(2), 'va-hud-decimal')}
            ${item('Hàng', `${this._levelIndex + 1}/${LOGMAR.length}`, 'va-hud-row')}
          </div>
          <span class="va-hud-sep" aria-hidden="true"></span>
          <div class="va-hud-group va-hud-meta">
            ${item('Khoảng cách', distanceLabel, 'va-hud-distance')}
            ${item('Bộ thị tiêu', spec.label, 'va-hud-optotype')}
            ${item('Kiểu', this._modeLabel(), 'va-hud-mode')}
          </div>
        </div>
      `;
    },

    _layoutLabel(layout) {
      if (layout === DISPLAY_MODE.PYRAMID) return 'Snellen';
      if (layout === DISPLAY_MODE.ROW) return '1 hàng';
      if (layout === DISPLAY_MODE.FULL) return 'Toàn bảng';
      return '1 chữ (+Bars)';
    },

    _buildToolbar() {
      const layoutLabels = { pyramid: 'Snellen', row: '1 hàng', full: 'Toàn bảng', single: isFar ? '1 chữ (+Bars)' : '1 ký tự' };
      const layouts = [isFar ? DISPLAY_MODE.PYRAMID : DISPLAY_MODE.FULL, DISPLAY_MODE.ROW, DISPLAY_MODE.SINGLE];
      const supported = this._layoutsFor(this._optotype);

      const optButtons = OPTOTYPES.map((key) => `
        <button type="button" class="va-toolbar-btn${key === this._optotype ? ' is-active' : ''}"
          data-action="opt-${key}" aria-pressed="${key === this._optotype}" title="${OPTO[key].label} · Đổi bộ ký tự (O)">
          ${OPTO[key].short}
        </button>
      `).join('');

      const layoutButtons = layouts.map((layout) => {
        const enabled = supported.includes(layout);
        return `
          <button type="button" class="va-toolbar-btn${layout === this._layout ? ' is-active' : ''}"
            data-action="layout-${layout}" aria-pressed="${layout === this._layout}" ${enabled ? '' : 'disabled'} title="${layoutLabels[layout]}">
            ${layoutLabels[layout]}
          </button>
        `;
      }).join('');

      const barsButton = this._layout === DISPLAY_MODE.SINGLE ? `
        <button type="button" class="va-toolbar-btn${this._crowdingBars ? ' is-active' : ''}"
          data-action="toggle-bars" aria-pressed="${this._crowdingBars}" title="Bật/tắt Crowding bars">
          ${this._crowdingBars ? '■' : '□'} Crowding bars
        </button>
      ` : '';

      return `
        <div class="va-chart-toolbar"
          data-test="va-chart-toolbar" data-optotype="${this._optotype}" data-layout="${this._layout}" role="toolbar" aria-label="Chọn bộ thị tiêu và kiểu hiển thị">
          <div class="va-toolbar-group">${optButtons}</div>
          <span class="va-toolbar-sep" aria-hidden="true"></span>
          <div class="va-toolbar-group">${layoutButtons}</div>
          ${barsButton ? `<div class="va-toolbar-group">${barsButton}</div>` : ''}
          <span class="va-toolbar-sep" aria-hidden="true"></span>
          <button type="button" class="va-toolbar-btn" data-action="prev" title="Mức trước (◀)">◀</button>
          <button type="button" class="va-toolbar-btn" data-action="shuffle" title="Đảo ký tự (Phím cách)">🔀 Đảo</button>
          <button type="button" class="va-toolbar-btn" data-action="next" title="Mức sau (▶)">▶</button>
        </div>
      `;
    },

    // ------------------------------------------------------------
    //  Render
    // ------------------------------------------------------------

    async render(index) {
      const p = this._renderNow(index);
      // Theo dõi promise để RemoteHost chờ render xong trước khi publish mirror
      // (giống ETDRS), tránh đẩy mirror rỗng ngay sau NEXT/SET_OPTOTYPE.
      const tracked = p.catch(() => {}).then(() => {
        if (this._renderPromise === tracked) this._renderPromise = null;
      });
      this._renderPromise = tracked;
      return p;
    },

    /** RemoteHost dùng để chờ render xong trước khi force-publish mirror. */
    whenSettled() {
      return this._renderPromise || Promise.resolve();
    },

    async _renderNow(index) {
      const token = ++this._renderToken;
      const step = clamp(Number(index) || 0, 0, this.steps.length - 1);
      this._stepIndex = step;

      if (isFar && this._layout === DISPLAY_MODE.PYRAMID) {
        this._partIndex = clamp(step, 0, SNELLEN_PARTS.length - 1);
        this._levelIndex = this._partIndex === 0 ? FAR_LOGMAR.indexOf(0.3) : FAR_LOGMAR.indexOf(0.2);
      } else {
        this._levelIndex = clamp(step, 0, LOGMAR.length - 1);
      }

      // Xoay lại hướng cho E / C ở chế độ 1 ký tự (giữ hành vi cũ).
      if (isRotatingOptotype(this._optotype)) {
        this._rotation = shuffle([...ORIENTATIONS])[0];
      }

      if (!this._rows.length) this._generateRows();

      const keys = this._keysForView();
      await this._ensureAssets(keys, this._optotype);
      if (token !== this._renderToken) return;

      let chartHtml = '';
      if (this._layout === DISPLAY_MODE.PYRAMID) {
        chartHtml = this._buildPyramid();
      } else if (this._layout === DISPLAY_MODE.FULL) {
        chartHtml = this._buildNearFull();
      } else if (this._layout === DISPLAY_MODE.ROW) {
        chartHtml = this._buildRow(this._currentKeys(), this._pxSize(LOGMAR[this._levelIndex]));
      } else {
        chartHtml = this._buildSingle();
      }

      const board = document.getElementById('display-board');
      if (!board) return;

      board.classList.add('va-chart-active');
      board.innerHTML = `
        <div class="va-chart-root">
          ${this._buildInfoPanel()}
          <div class="va-chart-stage" data-test="va-chart-stage">${chartHtml}</div>
          ${this._buildToolbar()}
        </div>`;

      this._wireToolbar();
      // Mỗi thay đổi rời rạc (đổi dòng / bộ ký tự / layout / đảo chữ) đều
      // render lại qua đây → đẩy mirror ngay sau khi DOM đã dựng xong.
      this._mirrorActive = true;
      this._notifyMirror();
    },

    /**
     * Gắn sự kiện toolbar bằng event delegation trên #display-board (một lần
     * cho mỗi instance). Nút có thể bị render lại trong lúc click; delegation
     * giữ cho nút "Snellen" luôn hoạt động, kể cả khi đang ở chế độ 1 chữ.
     * Blur nút sau khi bấm + chặn Space kích lại nút để phím cách luôn đảo chữ.
     */
    _wireToolbar() {
      const board = document.getElementById('display-board');
      if (!board) return;

      // Vùng bảng: bấm nền trống không được chuyển dòng (UniversalInput nghe
      // mousedown ở document). Click trên ký tự PHẢI nổi lên document để
      // UniversalInput dịch trái→NEXT, phải→PREV, giữa→SHUFFLE — chặn mọi
      // mousedown ở stage từng làm chuột chết trên toàn bảng (hồi quy dcd9472).
      const stage = board.querySelector('.va-chart-stage');
      if (stage && !stage.dataset.vaNoAdvance) {
        stage.dataset.vaNoAdvance = '1';
        stage.addEventListener('mousedown', (e) => {
          const t = e.target;
          const onGlyph = !!(t && typeof t.closest === 'function' && t.closest('.va-optotype-glyph'));
          if (!onGlyph) e.stopPropagation();
        });
      }

      if (this._delegatesBound) return;
      this._delegatesBound = true;

      board.addEventListener('click', (e) => {
        if (!this._isActive()) return;
        const btn = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('.va-toolbar-btn[data-action]')
          : null;
        if (!btn || btn.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        btn.blur();
        const action = btn.dataset.action || '';

        if (action === 'shuffle') {
          this.randomize();
          return;
        }
        if (action === 'prev' || action === 'next') {
          const delta = action === 'next' ? 1 : -1;
          const next = clamp(this._currentStep() + delta, 0, this.steps.length - 1);
          this._setStep(next);
          this.render(next);
          return;
        }
        if (action === 'toggle-bars') {
          this._crowdingBars = !this._crowdingBars;
          this.render(this._currentStep());
          return;
        }
        if (action.startsWith('opt-')) {
          const key = action.slice(4);
          if (!OPTO[key] || !OPTOTYPES.includes(key)) return;
          this._optotype = key;
          this._layout = this._fallbackLayout(key, this._layout);
          this._syncLayoutSteps();
          this._generateRows();
          this.render(this._currentStep());
          return;
        }
        if (action.startsWith('layout-')) {
          const layout = action.slice(7);
          if (!this._layoutsFor(this._optotype).includes(layout)) return;
          this._layout = layout;
          this._syncLayoutSteps();
          this._generateRows();
          this.render(this._currentStep());
        }
      });

      // Phím O: đổi bộ ký tự (giữ nguyên mức LogMAR + kiểu hiển thị nếu hỗ trợ).
      if (!this._keyHandlerBound) {
        this._keyHandlerBound = true;
        document.addEventListener('keydown', (e) => {
          if (!this._isActive()) return;
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          const t = e.target;
          if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
          if (e.key !== 'o' && e.key !== 'O') return;
          e.preventDefault();
          this._cycleOptotype();
        });
      }

      // Space khi focus còn trên nút toolbar: đảo chữ thay vì kích lại nút.
      board.addEventListener('keydown', (e) => {
        if (!this._isActive()) return;
        if (e.key !== ' ' && e.key !== 'Spacebar') return;
        const t = e.target;
        if (!t || typeof t.closest !== 'function' || !t.closest('.va-chart-toolbar')) return;
        e.preventDefault();
        e.stopPropagation();
        if (typeof t.blur === 'function') t.blur();
        this.randomize();
      });
    },

    /** Đồng bộ độ dài steps + stepIndex khi đổi layout. */
    _syncLayoutSteps() {
      const level = this._levelIndex;
      let nextStep;
      if (isFar && this._layout === DISPLAY_MODE.PYRAMID) {
        this._syncSteps([0, 1]);
        // Nửa trên: 20/200 → 20/40 (LogMAR 1.0 … 0.3). Nửa dưới: 20/32 → 20/10.
        nextStep = level <= FAR_LOGMAR.indexOf(0.3) ? 0 : 1;
      } else {
        this._syncSteps([...LOGMAR]);
        nextStep = clamp(level, 0, LOGMAR.length - 1);
      }
      this._setStep(nextStep);
    },

    /** Đảo ký tự, giữ nguyên mức hiện tại. */
    randomize() {
      this._generateRows();
      return this.render(this._currentStep());
    },

    /** Áp một bộ ký tự cụ thể, giữ mức LogMAR/layout nếu hỗ trợ. */
    _applyOptotype(key) {
      if (!OPTO[key] || !OPTOTYPES.includes(key)) return null;
      this._optotype = key;
      this._layout = this._fallbackLayout(key, this._layout);
      this._syncLayoutSteps();
      this._generateRows();
      return this.render(this._currentStep());
    },

    /** Chuyển sang bộ ký tự kế tiếp (cùng thứ tự nút toolbar), giữ mức LogMAR. */
    _cycleOptotype() {
      const idx = OPTOTYPES.indexOf(this._optotype);
      const key = OPTOTYPES[(idx + 1) % OPTOTYPES.length];
      return this._applyOptotype(key);
    },

    /** Tìm bộ ký tự theo key / nhãn / tên rút gọn (Remote gửi tên cụ thể). */
    _resolveOptotype(value) {
      if (value === undefined || value === null || value === '') return null;
      const raw = String(value).trim();
      if (!raw) return null;
      if (OPTOTYPES.includes(raw)) return raw;
      const lower = raw.toLowerCase();
      return OPTOTYPES.find((key) => {
        if (key.toLowerCase() === lower) return true;
        const spec = OPTO[key];
        return spec && (spec.label.toLowerCase() === lower || spec.short.toLowerCase() === lower);
      }) || null;
    },

    // ------------------------------------------------------------
    //  Remote v2.1.x — mirror & lệnh từ điện thoại (không PHI)
    // ------------------------------------------------------------

    /** Trạng thái công khai cho Remote — KHÔNG chứa PHI, < 2KB. */
    getMirrorState() {
      const logmar = LOGMAR[this._levelIndex];
      const spec = OPTO[this._optotype] || OPTO[DEFAULT_OPTOTYPE];
      const step = this._currentStep();
      return {
        testId: this.id,
        label: this.label,
        vaGroup: isFar ? 'far' : 'near',
        vaGroupLabel: isFar ? 'Xa' : 'Gần',
        optotype: this._optotype,
        optotypeLabel: spec.label,
        layout: this._layout,
        layoutLabel: this._layoutLabel(this._layout),
        rowIndex: step,
        rowTotal: this.steps.length,
        rowLogmar: logmar === undefined ? null : logmar,
        levelIndex: this._levelIndex,
        levelTotal: LOGMAR.length,
        eye: this._eye,
        lens: this._lens,
      };
    },

    /**
     * Thực thi lệnh Remote cho bảng hợp nhất.
     * @param {{type:string, payload?:Object}} cmd
     * @returns {{ok:boolean, message?:string}}
     */
    handleRemoteCommand(cmd) {
      const type = cmd && cmd.type;
      const payload = (cmd && cmd.payload) || {};

      switch (type) {
        case 'NEXT':
        case 'PREV': {
          const delta = type === 'NEXT' ? 1 : -1;
          const cur = this._currentStep();
          const next = clamp(cur + delta, 0, this.steps.length - 1);
          if (next === cur) {
            return { ok: false, message: type === 'NEXT' ? 'Đã ở dòng cuối' : 'Đã ở dòng đầu' };
          }
          this._setStep(next);
          this.render(next);
          return { ok: true, message: `Dòng ${next + 1}/${this.steps.length}` };
        }
        case 'SHUFFLE':
          this.randomize();
          return { ok: true, message: 'Đã đảo ký tự' };
        case 'SET_OPTOTYPE': {
          const requested = this._resolveOptotype(payload.optotype);
          const key = requested || OPTOTYPES[(OPTOTYPES.indexOf(this._optotype) + 1) % OPTOTYPES.length];
          if (!OPTO[key]) return { ok: false, message: 'Bộ ký tự không hợp lệ' };
          this._applyOptotype(key);
          return { ok: true, message: `Bộ ký tự: ${OPTO[key].label}` };
        }
        case 'SET_EYE': {
          const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
          if (!eye) return { ok: false, message: 'Mắt không hợp lệ' };
          this._eye = eye;
          this._notifyMirror();
          return { ok: true, message: `Đã đổi mắt ${eye}` };
        }
        case 'SET_LENS': {
          const lens = ['UCVA', 'BCVA', 'Kính lỗ'].includes(payload.lens) ? payload.lens : null;
          if (!lens) return { ok: false, message: 'Tình trạng kính không hợp lệ' };
          this._lens = lens;
          this._notifyMirror();
          return { ok: true, message: `Đã đổi kính ${lens}` };
        }
        default:
          return { ok: false, message: 'Lệnh không hỗ trợ' };
      }
    },

    /** Đẩy mirror sang Host nếu Remote đang bật và bảng còn là bài đang mở. */
    _notifyMirror() {
      if (!this._mirrorActive || !this._isActive()) return;
      try {
        if (typeof window !== 'undefined' && window.__remoteHost &&
            typeof window.__remoteHost.publishMirror === 'function') {
          window.__remoteHost.publishMirror(this.getMirrorState());
        }
      } catch (e) { /* Remote là tuỳ chọn — không được phá luồng khám */ }
    },

    /** Reset trạng thái khi sang phiên mới. */
    reset() {
      this._optotype = DEFAULT_OPTOTYPE;
      this._layout = DEFAULT_LAYOUT;
      this._crowdingBars = true;
      this._levelIndex = 0;
      this._partIndex = 0;
      this._eye = 'OD';
      this._lens = 'UCVA';
      this._generateRows();
      this._syncLayoutSteps();
    },

    cleanup() {
      this._renderToken++;
      // Rời bảng → ngừng đẩy mirror của bảng (Host sẽ publish mirror bài mới).
      this._mirrorActive = false;
      const board = document.getElementById('display-board');
      if (board) board.classList.remove('va-chart-active');
    },
  };

  mod._generateRows();
  return mod;
}

// ================================================================
//  Instances
// ================================================================

const farVaChart = createVaChart({
  distance: 'FAR',
  id: 'far-vision-snellen',
  label: 'Bảng thị lực xa',
  optotypes: FAR_OPTOTYPES,
  defaultOptotype: 'sloan',
  defaultLayout: DISPLAY_MODE.ROW,
  aliases: [
    'far-vision-numbers',
    'far-vision-lea',
    'far-vision-landolt',
    'far-vision-tumbling-e',
    'far-vision-hotv',
    'far-vision-auckland',
  ],
});

const nearVaChart = createVaChart({
  distance: 'NEAR',
  id: 'near-vision-logmar',
  label: 'Bảng thị lực gần',
  optotypes: NEAR_OPTOTYPES,
  defaultOptotype: 'sloan',
  defaultLayout: DISPLAY_MODE.FULL,
  aliases: ['near-vision-lea'],
});

export default farVaChart;
export {
  farVaChart,
  nearVaChart,
  createVaChart,
  OPTO,
  FAR_LOGMAR,
  NEAR_LOGMAR,
  NEAR_HEIGHT_MM,
  DISPLAY_MODE,
  SNELLEN_ROWS,
};
