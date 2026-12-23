/**
 * fcc_near_grid.js — FCC Grid gần 40 cm (Lưới chữ thập Fused Cross Cylinder ±0.50 D)
 *
 * Module id: 'near-fcc-grid'
 *
 * Lưới quang học SVG thuần, bất biến ngang = dọc:
 *  - 5×5 đường (mặc định) hoặc 3×3 đường.
 *  - Chiều dài vạch 30 mm tại 40 cm (góc thị giác ≈ 4.3°).
 *  - Bề dày nét vật lý 0.60 mm.
 *  - Bước lưới tâm–tâm 6.0 mm (5×5) hoặc 10.0 mm (3×3).
 *  - Cả bề dày nét và tọa độ lưới được làm tròn về CÙNG một số nguyên pixel
 *    cho thanh ngang và thanh dọc, vẽ bằng <rect shape-rendering="crispEdges">
 *    → độ đậm/sắc nét hai chiều bằng nhau 100% từng pixel, không lệch
 *      sub-pixel do chống răng cưa.
 *
 * HUD chuẩn Khuôn A dọc: HUD trên 1 hàng chỉ đọc → Stage trắng/dịu sáng →
 * HUD dưới 2 dòng thao tác + hint + nút lưu + docs + banner chưa mở phiên.
 * Không tự gắn phím S: nhường hoàn toàn cho setupUnifiedSaveShortcut() ở main.js.
 * Không fake-save: chưa mở phiên khám → giữ nguyên số đo, toast cảnh báo.
 */

import { getValidPxPerMm } from '../js/calibration.js';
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
//  Hằng số lâm sàng / hình học lưới FCC
// ================================================================

export const FCC_ID = 'near-fcc-grid';
export const FCC_TEST_DISTANCE_M = 0.4;
export const FCC_LINE_LENGTH_MM = 30;
export const FCC_STROKE_MM = 0.6;
export const FCC_REFERENCE_DISTANCE_M = 0.4;

export const FCC_GRID_TYPES = Object.freeze([
  Object.freeze({ id: '5x5', label: '5×5', lines: 5, stepMm: 6.0 }),
  Object.freeze({ id: '3x3', label: '3×3', lines: 3, stepMm: 10.0 }),
]);

export const FCC_BACKGROUNDS = Object.freeze([
  Object.freeze({ id: 'white', label: 'Trắng', hex: '#FFFFFF' }),
  Object.freeze({ id: 'dim', label: 'Dịu sáng', hex: '#D9D9D9' }),
]);

export const FCC_RESPONSES = Object.freeze([
  Object.freeze({
    id: 'horizontal',
    buttonLabel: '═ Ngang rõ hơn',
    label: 'Ngang rõ hơn',
  }),
  Object.freeze({
    id: 'equal',
    buttonLabel: '╬ Bằng nhau',
    label: 'Ngang – Dọc rõ bằng nhau',
  }),
  Object.freeze({
    id: 'vertical',
    buttonLabel: '║ Dọc rõ hơn',
    label: 'Dọc rõ hơn',
  }),
]);

export const FCC_POWER_MIN = -2;
export const FCC_POWER_MAX = 4;
export const FCC_POWER_STEP = 0.25;
export const FCC_DEFAULT_POWER_D = 1.0;

const FALLBACK_PPI = 96;
const FALLBACK_DIAGONAL_INCH = 24;

// ================================================================
//  Helpers thuần (UI + test + Remote dùng chung)
// ================================================================

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

/** Định dạng công suất có dấu cố định 2 chữ số thập phân: '+1.00 D'. */
export function formatSignedDiopter(value) {
  const n = Number(value) || 0;
  const sign = n >= 0 ? '+' : '-';
  return `${sign}${Math.abs(n).toFixed(2)} D`;
}

/** Chuẩn hóa loại lưới ('5x5' | '3x3'). */
export function normalizeFccGridType(gridType) {
  const key = String(gridType == null ? '' : gridType).trim().toLowerCase().replace(/×/g, 'x');
  if (key === '3x3' || key === '3') return '3x3';
  return '5x5';
}

export function getFccGridInfo(gridType) {
  const id = normalizeFccGridType(gridType);
  return FCC_GRID_TYPES.find((g) => g.id === id) || FCC_GRID_TYPES[0];
}

/** Chuẩn hóa nền: nhận id ('white'|'dim') hoặc mã hex. */
export function getFccBackgroundInfo(background) {
  const raw = String(background == null ? '' : background).trim();
  if (raw.toUpperCase() === '#D9D9D9' || raw.toLowerCase() === 'dim') return FCC_BACKGROUNDS[1];
  if (raw.toUpperCase() === '#FFFFFF' || raw.toLowerCase() === 'white') return FCC_BACKGROUNDS[0];
  return FCC_BACKGROUNDS[0];
}

export function getFccResponseInfo(responseId) {
  const id = String(responseId == null ? '' : responseId).trim().toLowerCase();
  return FCC_RESPONSES.find((r) => r.id === id) || null;
}

/** Gợi ý lâm sàng ngắn theo phản hồi lưới. */
export function getFccClinicalHint(responseId) {
  const id = String(responseId == null ? '' : responseId).trim().toLowerCase();
  if (id === 'horizontal') {
    return 'Ngang rõ hơn → Lag điều tiết, thử thêm +0.25 D';
  }
  if (id === 'vertical') {
    return 'Dọc rõ hơn → Quá cộng (lead), thử giảm +0.25 D';
  }
  if (id === 'equal') {
    return 'Hai chiều rõ bằng nhau → Đã trung hòa FCC, chốt Add hiện tại';
  }
  return 'Chọn phản hồi lưới để xem gợi ý lâm sàng';
}

/** Ước lượng px/mm dự phòng khi chưa hiệu chuẩn thẻ (chỉ demo). */
export function estimateFccPxPerMm() {
  try {
    if (typeof window !== 'undefined' && window.screen) {
      const w = Number(window.screen.width);
      const h = Number(window.screen.height);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        const diagPx = Math.sqrt(w * w + h * h);
        const ppi = diagPx / FALLBACK_DIAGONAL_INCH;
        if (Number.isFinite(ppi) && ppi > 0) return ppi / 25.4;
      }
    }
  } catch (_err) { /* ignore */ }
  return FALLBACK_PPI / 25.4;
}

/**
 * Đọc px/mm hợp lệ từ hệ thống hiệu chuẩn; chưa hiệu chuẩn → ước lượng PPI.
 * @param {number} [pxPerMmOverride]  Chỉ dùng cho test / Remote / caller nội bộ.
 * @returns {{ pxPerMm: number, calibrated: boolean }}
 */
export function resolveFccCalibration(pxPerMmOverride = null) {
  if (Number.isFinite(Number(pxPerMmOverride)) && Number(pxPerMmOverride) > 0) {
    return { pxPerMm: Number(pxPerMmOverride), calibrated: true };
  }
  let pxPerMm = 0;
  try {
    pxPerMm = Number(getValidPxPerMm());
  } catch (_err) {
    pxPerMm = 0;
  }
  if (Number.isFinite(pxPerMm) && pxPerMm > 0) {
    return { pxPerMm, calibrated: true };
  }
  return { pxPerMm: estimateFccPxPerMm(), calibrated: false };
}

/**
 * Bề dày nét (px) dùng CHUNG cho cả thanh ngang và thanh dọc.
 * @param {number} pxPerMm
 * @returns {number} số nguyên px ≥ 2
 */
export function getFccStrokePx(pxPerMm) {
  const ratio = Number(pxPerMm) > 0 ? Number(pxPerMm) : FALLBACK_PPI / 25.4;
  return Math.max(2, Math.round(FCC_STROKE_MM * ratio));
}

/**
 * Tính toàn bộ metric pixel của lưới FCC (ngang = dọc tuyệt đối).
 * @param {Object} [options]
 * @param {'5x5'|'3x3'} [options.gridType='5x5']
 * @param {number} [options.pxPerMm]
 * @param {boolean} [options.calibrated=true]
 * @returns {Object}
 */
export function getFccGridMetrics(options = {}) {
  const gridInfo = getFccGridInfo(options.gridType);
  const resolved = resolveFccCalibration(options.pxPerMm);
  const pxPerMm = resolved.pxPerMm;
  const calibrated = options.calibrated == null ? resolved.calibrated : !!options.calibrated;

  const strokePx = getFccStrokePx(pxPerMm);
  const lineLengthPx = Math.max(strokePx, Math.round(FCC_LINE_LENGTH_MM * pxPerMm));
  const stepPx = Math.max(strokePx, Math.round(gridInfo.stepMm * pxPerMm));
  const linesPerAxis = gridInfo.lines;
  const gridExtentPx = (linesPerAxis - 1) * stepPx + strokePx;
  const paddingPx = Math.max(12, Math.round(2 * pxPerMm));
  const svgSize = Math.max(lineLengthPx, gridExtentPx) + paddingPx * 2;

  return {
    gridType: gridInfo.id,
    gridLabel: gridInfo.label,
    linesPerAxis,
    pxPerMm,
    calibrated,
    strokePx,
    strokeMm: strokePx / pxPerMm,
    lineLengthPx,
    lineLengthMm: lineLengthPx / pxPerMm,
    stepPx,
    stepMm: stepPx / pxPerMm,
    gridExtentPx,
    svgSize,
    lineStart: Math.floor((svgSize - lineLengthPx) / 2),
    gridStart: Math.floor((svgSize - gridExtentPx) / 2),
  };
}

/**
 * Dựng SVG lưới chữ thập FCC bằng <rect shape-rendering="crispEdges">.
 * Mỗi thanh ngang/dọc dùng cùng strokePx và tọa độ nguyên → bề dày & độ sắc nét
 * hai chiều bằng nhau 100% từng pixel.
 *
 * @param {Object} [options]
 * @param {'5x5'|'3x3'} [options.gridType='5x5']
 * @param {number} [options.pxPerMm]
 * @param {string} [options.background='#FFFFFF']  id ('white'|'dim') hoặc hex.
 * @param {boolean} [options.calibrated=true]
 * @returns {{ svg: string, metrics: Object, backgroundHex: string }}
 */
export function buildFccGridSvg(options = {}) {
  const metrics = getFccGridMetrics(options);
  const bg = getFccBackgroundInfo(options.background);
  const {
    gridType, gridLabel, linesPerAxis, pxPerMm, calibrated,
    strokePx, lineLengthPx, stepPx, svgSize, lineStart, gridStart,
  } = metrics;

  const rects = [];
  for (let j = 0; j < linesPerAxis; j++) {
    const y = gridStart + j * stepPx;
    rects.push(
      `<rect class="fcc-grid-line fcc-grid-line--h" data-orientation="h" data-line-index="${j}" ` +
      `x="${lineStart}" y="${y}" width="${lineLengthPx}" height="${strokePx}" ` +
      `fill="#000000" shape-rendering="crispEdges"/>`
    );
  }
  for (let i = 0; i < linesPerAxis; i++) {
    const x = gridStart + i * stepPx;
    rects.push(
      `<rect class="fcc-grid-line fcc-grid-line--v" data-orientation="v" data-line-index="${i}" ` +
      `x="${x}" y="${lineStart}" width="${strokePx}" height="${lineLengthPx}" ` +
      `fill="#000000" shape-rendering="crispEdges"/>`
    );
  }

  const svg =
    `<svg class="fcc-grid-svg" data-test="fcc-grid-svg" data-grid-type="${gridType}" ` +
    `data-lines="${linesPerAxis}" data-stroke-px="${strokePx}" ` +
    `data-line-length-px="${lineLengthPx}" data-step-px="${stepPx}" ` +
    `data-px-per-mm="${round2(pxPerMm)}" data-calibrated="${calibrated ? 'true' : 'false'}" ` +
    `data-background="${bg.hex}" width="${svgSize}" height="${svgSize}" ` +
    `viewBox="0 0 ${svgSize} ${svgSize}" xmlns="http://www.w3.org/2000/svg" ` +
    `role="img" aria-label="Lưới chữ thập FCC ${gridLabel} tại 40 cm">` +
    `<rect class="fcc-grid-bg" data-test="fcc-grid-bg" x="0" y="0" ` +
    `width="${svgSize}" height="${svgSize}" fill="${bg.hex}"/>` +
    rects.join('') +
    '</svg>';

  return { svg, metrics, backgroundHex: bg.hex };
}

function clampPower(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return FCC_DEFAULT_POWER_D;
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  return Math.max(FCC_POWER_MIN, Math.min(FCC_POWER_MAX, rounded));
}

// ================================================================
//  Module
// ================================================================

const fccNearGridModule = {
  id: FCC_ID,
  label: 'FCC gần 40 cm',
  customControls: true,
  steps: ['fcc-near-grid'],
  _eye: 'OU',
  _gridType: '5x5',
  _background: 'white',
  _response: null,
  _powerD: FCC_DEFAULT_POWER_D,
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,
  _boundKeydown: null,

  // ---------- Helpers ----------
  _getDistanceM() {
    return FCC_TEST_DISTANCE_M;
  },
  _getCalibration() {
    return resolveFccCalibration();
  },
  _getGridInfo() {
    return getFccGridInfo(this._gridType);
  },
  _getBackgroundInfo() {
    return getFccBackgroundInfo(this._background);
  },
  _getResponseInfo() {
    return getFccResponseInfo(this._response);
  },
  _getResponseLabel() {
    const info = this._getResponseInfo();
    return info ? info.label : 'Chưa chọn';
  },
  _getClinicalHint() {
    return getFccClinicalHint(this._response);
  },
  _getGridMetrics() {
    const cal = this._getCalibration();
    return getFccGridMetrics({
      gridType: this._gridType,
      pxPerMm: cal.pxPerMm,
      calibrated: cal.calibrated,
    });
  },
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
  _setEye(eye) {
    const next = (eye === 'OD' || eye === 'OS') ? eye : 'OU';
    if (next === this._eye) return;
    this._eye = next;
    this._markDirty();
    this._refreshView();
  },
  _setGridType(gridType) {
    const next = normalizeFccGridType(gridType);
    if (next === this._gridType) return;
    this._gridType = next;
    this._markDirty();
    this._refreshView();
  },
  _setBackground(background) {
    const next = getFccBackgroundInfo(background).id;
    if (next === this._background) return;
    this._background = next;
    this._markDirty();
    this._refreshView();
  },
  _setResponse(responseId) {
    const info = getFccResponseInfo(responseId);
    const next = info ? info.id : null;
    if (next === this._response) return;
    this._response = next;
    this._markDirty();
    this._refreshView();
  },
  _nudgePower(delta) {
    const d = Number(delta) || 0;
    const next = clampPower(this._powerD + d);
    if (next === this._powerD) return;
    this._powerD = next;
    this._markDirty();
    this._refreshView();
  },
  _setPower(value) {
    const next = clampPower(value);
    if (next === this._powerD) return;
    this._powerD = next;
    this._markDirty();
    this._refreshView();
  },

  // ---------- Render ----------
  _hudTopHtml() {
    const grid = this._getGridInfo();
    const favicon = this._getResponseLabel();
    return renderVtHudTop({
      id: 'fcc-hud',
      testId: 'fcc-hud',
      className: 'fcc-hud',
      title: 'FCC gần 40 cm (Trụ chéo cố định ±0.50 D)',
      titleTag: 'h1',
      titleClass: 'fcc-hud__title',
      items: [
        { label: 'Cự ly', value: '40 cm', id: 'fcc-hud-distance', test: 'fcc-hud-distance' },
        { label: 'Mắt', value: this._eye, id: 'fcc-hud-eye', test: 'fcc-hud-eye' },
        { label: 'Lưới', value: grid.label, id: 'fcc-hud-grid', test: 'fcc-hud-grid' },
        { label: 'Cầu/Add', value: formatSignedDiopter(this._powerD), id: 'fcc-hud-power', test: 'fcc-hud-power' },
        { label: 'Phản hồi', value: favicon, id: 'fcc-hud-response', test: 'fcc-hud-response' },
      ],
      ariaLabel: 'Thông số FCC gần 40 cm',
    });
  },

  _stageHtml() {
    const cal = this._getCalibration();
    const built = buildFccGridSvg({
      gridType: this._gridType,
      pxPerMm: cal.pxPerMm,
      calibrated: cal.calibrated,
      background: this._background,
    });
    return (
      `<p id="fcc-calib-warning" class="fcc-calib-warning" role="status" ` +
      `data-test="fcc-calib-warning"${cal.calibrated ? ' hidden' : ''}>` +
      'Chưa hiệu chuẩn thẻ — kích thước lưới chỉ mang tính minh họa</p>' +
      `<div id="fcc-grid" class="fcc-grid" data-test="fcc-grid">${built.svg}</div>`
    );
  },

  _hudBottomHtml() {
    const activeResponse = this._response;

    const eyeBtns = `
      <div class="vt-segmented fcc-seg" role="group" aria-label="Chọn mắt đo">
        ${['OU', 'OD', 'OS'].map((e) => `<button type="button" class="fcc-eye-btn vt-btn ${this._eye === e ? 'is-active' : ''}" data-fcc-action="eye" data-eye="${e}" data-test="fcc-eye-${e}" aria-pressed="${this._eye === e ? 'true' : 'false'}">${e}</button>`).join('')}
      </div>`;

    const gridBtns = `
      <div class="vt-segmented fcc-seg" role="group" aria-label="Kiểu lưới">
        ${FCC_GRID_TYPES.map((g) => `<button type="button" class="fcc-grid-btn vt-btn ${this._gridType === g.id ? 'is-active' : ''}" data-fcc-action="grid" data-grid="${g.id}" data-test="fcc-grid-${g.id}" aria-pressed="${this._gridType === g.id ? 'true' : 'false'}">${g.label}</button>`).join('')}
      </div>`;

    const bgBtns = `
      <div class="vt-segmented fcc-seg" role="group" aria-label="Độ sáng nền">
        ${FCC_BACKGROUNDS.map((b) => `<button type="button" class="fcc-bg-btn vt-btn ${this._background === b.id ? 'is-active' : ''}" data-fcc-action="background" data-background="${b.id}" data-test="fcc-bg-${b.id}" aria-pressed="${this._background === b.id ? 'true' : 'false'}">${b.label}</button>`).join('')}
      </div>`;

    const responseBtns = `
      <div class="vt-segmented fcc-seg fcc-response-seg" role="group" aria-label="Phản hồi lưới">
        ${FCC_RESPONSES.map((r) => `<button type="button" class="fcc-response-btn vt-btn ${activeResponse === r.id ? 'is-active' : ''}" data-fcc-action="response" data-response="${r.id}" data-test="fcc-response-${r.id}" aria-pressed="${activeResponse === r.id ? 'true' : 'false'}">${r.buttonLabel}</button>`).join('')}
      </div>`;

    const powerCtrl = `
      <div class="fcc-inline-group" role="group" aria-label="Công suất cầu/Add" data-test="fcc-power-controls">
        <span class="fcc-inline-label">Cầu/Add</span>
        <button type="button" id="fcc-power-minus" class="vt-btn vt-btn--secondary fcc-icon-btn" data-fcc-action="power-minus" data-test="fcc-power-minus" aria-label="Giảm 0.25 D">−0.25</button>
        <strong id="fcc-power-value" class="fcc-value" data-test="fcc-power-value">${formatSignedDiopter(this._powerD)}</strong>
        <button type="button" id="fcc-power-plus" class="vt-btn vt-btn--secondary fcc-icon-btn" data-fcc-action="power-plus" data-test="fcc-power-plus" aria-label="Tăng 0.25 D">+0.25</button>
      </div>`;

    const hintText = this._getClinicalHint();
    const hintBadge = `<span id="fcc-clinical-hint" class="fcc-hint" data-test="fcc-clinical-hint">${hintText}</span>`;

    const actionsHtml = `
      <div class="fcc-row fcc-row--primary" data-test="fcc-row-primary">
        ${eyeBtns}${gridBtns}${bgBtns}${responseBtns}
      </div>
      <div class="fcc-row fcc-row--secondary" data-test="fcc-row-secondary">
        ${powerCtrl}${hintBadge}
        <span class="fcc-spacer"></span>
        <button type="button" id="fcc-save-btn" class="vt-btn vt-btn--save fcc-save-btn" data-test="fcc-save-btn">
          <span data-vt-save-label>Lưu kết quả (S)</span>
        </button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.fccNearGrid, id: 'fcc-doc-link', testId: 'fcc-doc-link' })}
      </div>`;

    const bannerHtml = renderNoSessionBanner({
      bannerId: 'fcc-no-session',
      startButtonId: 'fcc-start-exam-btn',
      startButtonTestId: 'fcc-start-exam-btn',
      hidden: typeof window !== 'undefined' && !!window.__currentExam,
    });

    return renderVtHudBottom({
      id: 'fcc-controls',
      testId: 'fcc-controls',
      className: 'fcc-controls',
      actionsClassName: 'fcc-actions',
      actionsHtml,
      hint: '1/2/3 phản hồi · ↑/↓ cầu/Add ±0.25 D · S lưu · Esc thoát',
      bannerHtml,
      extraHtml: `<p id="fcc-status" class="fcc-status" role="status"></p>`,
      ariaLabel: 'Thao tác FCC gần 40 cm',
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
    if (this._eye !== 'OU' && this._eye !== 'OD' && this._eye !== 'OS') this._eye = 'OU';
    this._gridType = normalizeFccGridType(this._gridType);
    this._background = getFccBackgroundInfo(this._background).id;
    if (!getFccResponseInfo(this._response)) this._response = null;
    this._powerD = clampPower(this._powerD);

    const cal = this._getCalibration();
    const bg = this._getBackgroundInfo();
    board.innerHTML = `
      <div id="fcc-root" class="vt-shell vt-shell--vertical fcc-shell" data-test="fcc-root">
        ${this._hudTopHtml()}
        <div id="fcc-stage" class="vt-stage fcc-stage" data-test="fcc-stage" data-background="${bg.id}" data-calibrated="${cal.calibrated ? 'true' : 'false'}" style="background:${bg.hex}">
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
    try {
      if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
        window.__remotePublishMirror();
      }
    } catch (_err) { /* Remote tuỳ chọn */ }
  },

  _bindDom() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('fcc-root')
      : null;
    if (!root) return;
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('click', (e) => {
        const target = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('[data-fcc-action]')
          : null;
        if (!target) return;
        const action = target.dataset.fccAction;
        switch (action) {
          case 'eye': this._setEye(target.dataset.eye); break;
          case 'grid': this._setGridType(target.dataset.grid); break;
          case 'background': this._setBackground(target.dataset.background); break;
          case 'response': this._setResponse(target.dataset.response); break;
          case 'power-minus': this._nudgePower(-FCC_POWER_STEP); break;
          case 'power-plus': this._nudgePower(FCC_POWER_STEP); break;
          default: break;
        }
      });
    }
    const saveBtn = document.getElementById('fcc-save-btn');
    if (saveBtn && typeof saveBtn.addEventListener === 'function') {
      saveBtn.addEventListener('click', () => this._saveResult());
    }
    const startBtn = document.getElementById('fcc-start-exam-btn');
    if (startBtn && typeof startBtn.addEventListener === 'function') {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn && typeof btn.click === 'function') btn.click();
      });
    }
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('fcc-root')
      : null;
    if (!root) return;

    const grid = this._getGridInfo();
    const responseLabel = this._getResponseLabel();
    const setText = (id, text) => {
      const el = typeof document.getElementById === 'function' ? document.getElementById(id) : null;
      if (el) el.textContent = text;
    };

    setText('fcc-hud-eye', this._eye);
    setText('fcc-hud-grid', grid.label);
    setText('fcc-hud-power', formatSignedDiopter(this._powerD));
    setText('fcc-hud-response', responseLabel);
    setText('fcc-power-value', formatSignedDiopter(this._powerD));
    setText('fcc-clinical-hint', this._getClinicalHint());

    root.dataset.eye = this._eye;
    root.dataset.gridType = this._gridType;
    root.dataset.response = this._response || '';

    const stage = document.getElementById('fcc-stage');
    if (stage) {
      const cal = this._getCalibration();
      const bg = this._getBackgroundInfo();
      stage.dataset.background = bg.id;
      stage.dataset.calibrated = cal.calibrated ? 'true' : 'false';
      stage.style.background = bg.hex;
    }

    const gridEl = document.getElementById('fcc-grid');
    if (gridEl) {
      const cal = this._getCalibration();
      const built = buildFccGridSvg({
        gridType: this._gridType,
        pxPerMm: cal.pxPerMm,
        calibrated: cal.calibrated,
        background: this._background,
      });
      gridEl.innerHTML = built.svg;
    }

    const warning = document.getElementById('fcc-calib-warning');
    if (warning) warning.hidden = !!this._getCalibration().calibrated;

    const setActive = (selector, isActive) => {
      if (typeof document.querySelectorAll !== 'function') return;
      document.querySelectorAll(selector).forEach((el) => {
        const active = !!isActive(el);
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    };
    setActive('.fcc-eye-btn', (el) => el.dataset.eye === this._eye);
    setActive('.fcc-grid-btn', (el) => el.dataset.grid === this._gridType);
    setActive('.fcc-bg-btn', (el) => el.dataset.background === this._background);
    setActive('.fcc-response-btn', (el) => el.dataset.response === this._response);

    this._updateSessionUI();
  },

  _updateSessionUI() {
    if (typeof document === 'undefined') return;
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = typeof document.getElementById === 'function' ? document.getElementById('fcc-no-session') : null;
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = typeof document.getElementById === 'function' ? document.getElementById('fcc-save-btn') : null;
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu kết quả (S)',
        blockedLabel: 'Lưu kết quả (S)',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = typeof document.getElementById === 'function' ? document.getElementById('fcc-status') : null;
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả FCC gần 40 cm vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả FCC chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = 'Bấm “Lưu kết quả (S)” để ghi kết quả FCC vào hồ sơ.';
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
      case '1': this._setResponse('horizontal'); handled = true; break;
      case '2': this._setResponse('equal'); handled = true; break;
      case '3': this._setResponse('vertical'); handled = true; break;
      case 'ArrowUp': this._nudgePower(FCC_POWER_STEP); handled = true; break;
      case 'ArrowDown': this._nudgePower(-FCC_POWER_STEP); handled = true; break;
      default: break;
    }
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },

  // ---------- EMR save (thật, chặn fake-save) ----------
  buildEmrPayload() {
    const eye = this._eye === 'OD' || this._eye === 'OS' ? this._eye : 'OU';
    return {
      testId: this.id,
      test_type: 'FCC Near Cross Cylinder (40cm)',
      eye_tested: eye,
      clinical_metrics: {
        'Mắt': eye,
        'Khoảng cách (m)': FCC_TEST_DISTANCE_M,
        'Phản hồi lưới': this._getResponseLabel(),
        'Công suất FCC / Add (D)': Number(Number(this._powerD).toFixed(2)),
        'Kiểu lưới': this._getGridInfo().label,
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
        window.showGlobalToast('Chưa mở phiên khám — kết quả FCC chưa được lưu.', 'warning');
      }
      return false;
    }

    const payload = this.buildEmrPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSessionUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu kết quả FCC gần 40 cm (${payload.eye_tested}) vào bệnh án.`, 'success');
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
    this._eye = 'OU';
    this._gridType = '5x5';
    this._background = 'white';
    this._response = null;
    this._powerD = FCC_DEFAULT_POWER_D;
    this._saved = false;
    this._saveAttempted = false;
  },
};

export default fccNearGridModule;
export { fccNearGridModule };
