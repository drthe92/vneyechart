/**
 * aniseikonia_cyclotorsion.js — Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)
 *
 * Module id: 'binocular-aniseikonia-cyclotorsion'
 * Chuẩn Khuôn B: Stage quang học (canvas nền trắng, multiply) trái +
 * sidepanel điều khiển phải, tự xếp dọc ≤ 900px.
 *
 *  - Tab 1 Aniseikonia (%): 2 nửa bán nguyệt đối xứng OD (Lục lam) / OS (Đỏ),
 *    3 phương đo Tổng thể / Dọc 90° / Ngang 180°, chấm định thị tâm tuỳ chọn,
 *    bước 0.5% (Shift 2.0%, Alt 0.25%), phạm vi ±25%.
 *  - Tab 2 Cyclotorsion (°): Double Maddox Rod anaglyph, 2 vạch song song tách
 *    nhẹ hoặc giao cắt tâm, trục ngang 0° / dọc 90°, xoay OD hoặc OS,
 *    bước 0.5° (Shift 2.0°, Alt 0.25°), phạm vi ±25°.
 *  - Chế độ ẩn bảng (H/Enter/Esc) để chặn hợp thị/cyclofusion ngoại vi.
 *  - Cự ly Gần (0.4 m) mặc định | Xa (cal.distanceFarM); D đổi cự ly.
 *  - Lưu 1 hoặc cả 2 phần vào EMR, chặn fake-save khi chưa mở phiên.
 *  - Không tự nghe phím S (nhường setupUnifiedSaveShortcut ở main.js).
 */

import { getValidPxPerMm } from '../js/calibration.js';
import '../js/aniseikonia_cyclotorsion_model.js';
import {
  confirmDestructiveAction,
  isEditableKeyboardTarget,
  hasOpenModalOrMenu,
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

export const AC_ID = 'binocular-aniseikonia-cyclotorsion';
export const AC_LABEL = 'Aniseikonia · Xoay trục';
export const AC_TITLE = 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)';
export const AC_SAVE_LABEL = 'Lưu kết quả (S)';

const BG_COLOR = '#FFFFFF';
const CHROME_SELECTOR = '#menu-toggle-btn, #distance-indicator';
const NEAR_FALLBACK_M = 0.4;
const FAR_FALLBACK_M = 4;

const AC_TABS = Object.freeze([
  Object.freeze({ id: 'aniseikonia', label: 'Aniseikonia (%)' }),
  Object.freeze({ id: 'cyclotorsion', label: 'Xoay trục (°)' }),
]);

function getModel() {
  const m = (typeof globalThis !== 'undefined' ? globalThis.AniseikoniaCyclotorsionModel : null) ||
    (typeof window !== 'undefined' ? window.AniseikoniaCyclotorsionModel : null);
  if (!m) throw new Error('[aniseikonia_cyclotorsion] AniseikoniaCyclotorsionModel chưa được nạp');
  return m;
}

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDistanceM(value, fallback) {
  const n = Number(value);
  const d = Number.isFinite(n) && n > 0 ? n : fallback;
  return String(d);
}

/** Getter động: đọc màu anaglyph đã hiệu chuẩn mỗi lần vẽ. */
function getTargetRightEyeColor() {
  return (typeof window !== 'undefined' && window.__anaglyphColors?.cyan) || '#4DFFFF';
}

/** Getter động: đọc màu anaglyph đã hiệu chuẩn mỗi lần vẽ. */
function getTargetLeftEyeColor() {
  return (typeof window !== 'undefined' && window.__anaglyphColors?.red) || '#FF4D4D';
}

function byId(id) {
  return (typeof document !== 'undefined' && typeof document.getElementById === 'function')
    ? document.getElementById(id)
    : null;
}

/** Chặn phím đã xử lý ở capture window — tránh listener sót từ bài trước ăn phím. */
function stopClaimedKey(e) {
  if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  else if (typeof e.stopPropagation === 'function') e.stopPropagation();
}

function publishMirror() {
  try {
    if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
      window.__remotePublishMirror();
    }
  } catch (_err) { /* Remote tuỳ chọn */ }
}

const aniseikoniaCyclotorsionModule = {
  id: AC_ID,
  label: AC_LABEL,
  title: AC_TITLE,
  customControls: true,
  steps: [AC_ID],

  _state: getModel().emptyAniseikoniaCyclotorsion(),
  _tab: 'aniseikonia',
  _distanceMode: 'near',
  _panelHidden: false,
  _saved: false,
  _saveAttempted: false,
  _statusMessage: '',
  _statusTone: '',
  _confirmOpen: false,
  _sessionKey: null,

  _canvas: null,
  _ctx: null,
  _canvasWidth: 0,
  _canvasHeight: 0,
  _centerX: 0,
  _centerY: 0,

  _boundKeydown: null,
  _boundResize: null,
  _sessionStartedHandler: null,
  _sessionEndedHandler: null,

  // ---------- Model state helpers ----------
  _getState() {
    const m = getModel();
    if (!this._state || typeof this._state !== 'object') {
      this._state = m.emptyAniseikoniaCyclotorsion({ distanceMode: this._distanceMode });
    }
    return this._state;
  },

  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._statusTone = '';
  },

  _defaultState() {
    const s = getModel().emptyAniseikoniaCyclotorsion({ distanceMode: this._distanceMode });
    return s;
  },

  _resetAllState() {
    this._state = this._defaultState();
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._statusTone = '';
  },

  // ---------- Distance ----------
  getDistanceGroup() {
    return this._distanceMode === 'far' ? 'FAR' : 'NEAR';
  },

  _getNearM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    return (cal && Number(cal.distanceNearM) > 0) ? Number(cal.distanceNearM) : NEAR_FALLBACK_M;
  },

  _getFarM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    return (cal && Number(cal.distanceFarM) > 0) ? Number(cal.distanceFarM) : FAR_FALLBACK_M;
  },

  _getDistanceM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    const active = (cal && Number(cal.distanceM) > 0) ? Number(cal.distanceM) : null;
    if (this._distanceMode === 'far') {
      if (active !== null && active >= 1) return active;
      return this._getFarM();
    }
    if (active !== null && active < 1) return active;
    return this._getNearM();
  },

  _hasPendingMeasurements() {
    return !this._saved && getModel().hasAnyData(this._getState());
  },

  _setDistanceMode(mode, options = {}) {
    const target = mode === 'far' ? 'far' : 'near';
    if (target === this._distanceMode) return true;
    if (options && options.skipConfirm === true) {
      this._applyDistanceMode(target);
      return true;
    }
    if (!this._hasPendingMeasurements()) {
      this._applyDistanceMode(target);
      return true;
    }
    if (this._confirmOpen) return false;
    const nextLabel = target === 'far' ? 'Xa' : 'Gần';
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: `Đổi cự ly sang ${nextLabel}?`,
      message: `Đang có số đo dở ở cự ly ${this._distanceMode === 'far' ? 'Xa' : 'Gần'}. ` +
        'Đổi cự ly sẽ xóa cả 2 phần Aniseikonia và Xoay trục hiện tại.',
      confirmLabel: 'Đổi cự ly & xóa số đo',
      cancelLabel: 'Giữ lại',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) this._applyDistanceMode(target);
    });
    return false;
  },

  _requestDistanceModeChange(mode) {
    this._setDistanceMode(mode, { skipConfirm: false });
  },

  _applyDistanceMode(mode) {
    this._distanceMode = mode === 'far' ? 'far' : 'near';
    this._panelHidden = false;
    this._resetAllState();
    this._state.distanceMode = this._distanceMode;
    if (typeof window !== 'undefined' && typeof window.__applyDistanceGroup === 'function') {
      window.__applyDistanceGroup(this.id);
    }
    if (typeof window !== 'undefined' && typeof window.updateDistanceIndicator === 'function') {
      window.updateDistanceIndicator();
    }
    const root = byId('ac-root');
    if (root) root.classList.remove('is-testing');
    this._setChromeHidden(false);
    this._resizeCanvas();
    this._refreshView();
    publishMirror();
  },

  // ---------- Session sync / hydrate ----------
  _sessionKeyOf(exam) {
    if (!exam || typeof exam !== 'object') return '';
    return `${exam.patientId || ''}|${exam.startTime || ''}`;
  },

  _syncSession(force = false) {
    const exam = (typeof window !== 'undefined' && window.__currentExam) ? window.__currentExam : null;
    const key = this._sessionKeyOf(exam);
    if (!force && key === this._sessionKey) return false;
    this._sessionKey = key;
    this._resetAllState();
    if (exam) {
      const hydrated = getModel().hydrateAniseikoniaCyclotorsionFromExam(exam);
      if (hydrated) {
        this._state = hydrated;
        this._distanceMode = hydrated.distanceMode === 'far' ? 'far' : 'near';
        this._saved = true;
      }
    }
    return true;
  },

  // ---------- Mutators (UI + Remote + test) ----------
  _setTab(tab) {
    const raw = String(tab == null ? '' : tab).trim().toLowerCase();
    let next = 'aniseikonia';
    if (raw === 'cyclotorsion' || raw === 'cyclo' || raw === 'xoay trục' || raw === 'xoay truc' || raw === '2') {
      next = 'cyclotorsion';
    }
    if (next === this._tab) {
      this._refreshView();
      return true;
    }
    this._tab = next;
    this._statusMessage = '';
    this._statusTone = '';
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _toggleTab() {
    return this._setTab(this._tab === 'aniseikonia' ? 'cyclotorsion' : 'aniseikonia');
  },

  _setMeridian(meridian) {
    const m = getModel();
    const next = m.normalizeMeridian(meridian);
    const part = this._getState().aniseikonia;
    if (part.meridian === next) return true;
    part.meridian = next;
    if (part.recorded) {
      part.recorded = false;
      this._markDirty();
    }
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _setAniseikoniaValue(value) {
    const m = getModel();
    const part = this._getState().aniseikonia;
    const next = m.clampAniseikonia(value);
    if (part.valuePercent === next) return true;
    part.valuePercent = next;
    if (part.recorded) part.recorded = false;
    this._markDirty();
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _adjustAniseikonia(delta) {
    const part = this._getState().aniseikonia;
    return this._setAniseikoniaValue(part.valuePercent + Number(delta || 0));
  },

  _toggleFixationDot(force) {
    const part = this._getState().aniseikonia;
    const next = typeof force === 'boolean' ? force : !part.fixationDot;
    if (part.fixationDot === next) return true;
    part.fixationDot = next;
    // Chấm định thị chỉ là tuỳ chọn hiển thị, không xóa trạng thái đã ghi.
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _resetAniseikonia() {
    const m = getModel();
    const dot = this._getState().aniseikonia.fixationDot;
    const mer = this._getState().aniseikonia.meridian;
    this._state.aniseikonia = m.emptyAniseikoniaPart();
    this._state.aniseikonia.fixationDot = dot;
    this._state.aniseikonia.meridian = mer;
    this._markDirty();
    this._statusMessage = 'Đã đặt lại Aniseikonia về 0%.';
    this._statusTone = '';
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _setCycloEye(eye) {
    const m = getModel();
    const part = this._getState().cyclotorsion;
    const next = m.normalizeCycloEye(eye);
    if (part.testedEye === next) return true;
    part.testedEye = next;
    if (part.recorded) part.recorded = false;
    this._markDirty();
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _toggleCycloEye() {
    const part = this._getState().cyclotorsion;
    return this._setCycloEye(part.testedEye === 'OD' ? 'OS' : 'OD');
  },

  _setCycloLayout(layout) {
    const m = getModel();
    const part = this._getState().cyclotorsion;
    const next = m.normalizeCycloLayout(layout);
    if (part.layout === next) return true;
    part.layout = next;
    if (part.recorded) part.recorded = false;
    this._markDirty();
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _setCycloAxis(axis) {
    const m = getModel();
    const part = this._getState().cyclotorsion;
    const next = m.normalizeCycloAxis(axis);
    if (part.axis === next) return true;
    part.axis = next;
    if (part.recorded) part.recorded = false;
    this._markDirty();
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _setCyclotorsionAngle(value) {
    const m = getModel();
    const part = this._getState().cyclotorsion;
    const next = m.clampCyclotorsion(value);
    if (part.angleDeg === next) return true;
    part.angleDeg = next;
    if (part.recorded) part.recorded = false;
    this._markDirty();
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _adjustCyclotorsion(delta) {
    const part = this._getState().cyclotorsion;
    return this._setCyclotorsionAngle(part.angleDeg + Number(delta || 0));
  },

  _resetCyclotorsion() {
    const m = getModel();
    const prev = this._getState().cyclotorsion;
    this._state.cyclotorsion = m.emptyCyclotorsionPart();
    this._state.cyclotorsion.testedEye = prev.testedEye;
    this._state.cyclotorsion.layout = prev.layout;
    this._state.cyclotorsion.axis = prev.axis;
    this._markDirty();
    this._statusMessage = 'Đã đặt lại Xoay trục về 0°.';
    this._statusTone = '';
    this._draw();
    this._refreshView();
    publishMirror();
    return true;
  },

  _resetCurrentPart() {
    return this._tab === 'aniseikonia' ? this._resetAniseikonia() : this._resetCyclotorsion();
  },

  _step(direction, options = {}) {
    const m = getModel();
    const sign = Number(direction) < 0 ? -1 : 1;
    if (this._tab === 'aniseikonia') {
      const cur = this._getState().aniseikonia.valuePercent;
      const next = m.nudgeAniseikonia(cur, sign, options);
      return this._setAniseikoniaValue(next);
    }
    const cur = this._getState().cyclotorsion.angleDeg;
    const next = m.nudgeCyclotorsion(cur, sign, options);
    return this._setCyclotorsionAngle(next);
  },

  _flipReferenceEye() {
    if (this._tab === 'cyclotorsion') {
      return this._toggleCycloEye();
    }
    // Aniseikonia: đảo vai trò OD ↔ OS tương đương đổi dấu δ.
    const cur = this._getState().aniseikonia.valuePercent;
    return this._setAniseikoniaValue(cur === 0 ? 0 : -cur);
  },

  _recordCurrentPart() {
    const s = this._getState();
    if (this._tab === 'aniseikonia') {
      s.aniseikonia.recorded = true;
      this._saved = false;
      this._saveAttempted = false;
      this._statusMessage = `Đã ghi nhận Aniseikonia (${getModel().describeAniseikonia(s.aniseikonia.valuePercent).metricLabel}).`;
      this._statusTone = 'success';
      this._refreshView();
      publishMirror();
      return true;
    }
    s.cyclotorsion.recorded = true;
    this._saved = false;
    this._saveAttempted = false;
    const c = getModel().describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
    this._statusMessage = `Đã ghi nhận Xoay trục (${c.metricLabel}).`;
    this._statusTone = 'success';
    this._refreshView();
    publishMirror();
    return true;
  },

  _commitPart() {
    return this._recordCurrentPart();
  },

  _resetPart() {
    return this._resetCurrentPart();
  },

  // ---------- Ẩn/hiện bảng (chống hợp thị ngoại vi) ----------
  _setChromeHidden(hidden) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll(CHROME_SELECTOR).forEach((el) => {
      if (hidden) {
        if (el.dataset.acOldDisplay === undefined) {
          el.dataset.acOldDisplay = el.style.display || '';
        }
        el.style.display = 'none';
        el.setAttribute('data-ac-chrome-hidden', 'true');
      } else if (el.dataset.acOldDisplay !== undefined) {
        el.style.display = el.dataset.acOldDisplay;
        delete el.dataset.acOldDisplay;
        el.removeAttribute('data-ac-chrome-hidden');
      }
    });
  },

  _setPanelHidden(hidden) {
    this._panelHidden = !!hidden;
    const root = byId('ac-root');
    if (root) root.classList.toggle('is-testing', this._panelHidden);
    this._setChromeHidden(this._panelHidden);
    const showBtn = byId('ac-show-panel');
    if (showBtn) showBtn.hidden = !this._panelHidden;
    const stage = byId('ac-stage');
    if (stage) stage.style.cursor = this._panelHidden ? 'none' : 'default';
    this._resizeCanvas();
    this._refreshView();
    publishMirror();
    return this._panelHidden;
  },

  _togglePanelHidden() {
    return this._setPanelHidden(!this._panelHidden);
  },

  // ---------- DOM ----------
  _tabButtonHtml(tab) {
    const active = this._tab === tab.id;
    return `<button type="button" id="ac-tab-${esc(tab.id)}" ` +
      `class="vt-btn vt-btn--secondary ac-tab-btn${active ? ' is-active' : ''}" ` +
      `data-ac-action="tab" data-tab="${esc(tab.id)}" data-test="ac-tab-${esc(tab.id)}" ` +
      `aria-pressed="${active ? 'true' : 'false'}">${esc(tab.label)}</button>`;
  },

  _meridianButtonsHtml() {
    const m = getModel();
    const cur = this._getState().aniseikonia.meridian;
    return m.MERIDIANS.map((item) => {
      const active = item.id === cur;
      return `<button type="button" class="vt-btn vt-btn--secondary ac-seg-btn${active ? ' is-active' : ''}" ` +
        `data-ac-action="meridian" data-meridian="${esc(item.id)}" ` +
        `data-test="ac-meridian-${esc(item.id)}" aria-pressed="${active ? 'true' : 'false'}">` +
        `${esc(item.shortLabel)}</button>`;
    }).join('');
  },

  _cycloEyeButtonsHtml() {
    const m = getModel();
    const cur = this._getState().cyclotorsion.testedEye;
    return m.CYCLOTORSION_EYES.map((item) => {
      const active = item.id === cur;
      return `<button type="button" class="vt-btn vt-btn--secondary ac-seg-btn${active ? ' is-active' : ''}" ` +
        `data-ac-action="cyclo-eye" data-eye="${esc(item.id)}" ` +
        `data-test="ac-cyclo-eye-${esc(item.id)}" aria-pressed="${active ? 'true' : 'false'}">` +
        `${esc(item.label)}</button>`;
    }).join('');
  },

  _cycloLayoutButtonsHtml() {
    const m = getModel();
    const cur = this._getState().cyclotorsion.layout;
    return m.CYCLO_LAYOUTS.map((item) => {
      const active = item.id === cur;
      return `<button type="button" class="vt-btn vt-btn--secondary ac-seg-btn${active ? ' is-active' : ''}" ` +
        `data-ac-action="cyclo-layout" data-layout="${esc(item.id)}" ` +
        `data-test="ac-cyclo-layout-${esc(item.id)}" aria-pressed="${active ? 'true' : 'false'}">` +
        `${esc(item.label)}</button>`;
    }).join('');
  },

  _cycloAxisButtonsHtml() {
    const m = getModel();
    const cur = this._getState().cyclotorsion.axis;
    return m.CYCLO_AXES.map((item) => {
      const active = item.id === cur;
      return `<button type="button" class="vt-btn vt-btn--secondary ac-seg-btn${active ? ' is-active' : ''}" ` +
        `data-ac-action="cyclo-axis" data-axis="${esc(item.id)}" ` +
        `data-test="ac-cyclo-axis-${esc(item.id)}" aria-pressed="${active ? 'true' : 'false'}">` +
        `${esc(item.label)}</button>`;
    }).join('');
  },

  _initDOM() {
    const board = byId('display-board');
    if (!board) return;
    const nearM = formatDistanceM(this._getNearM(), NEAR_FALLBACK_M);
    const farM = formatDistanceM(this._getFarM(), FAR_FALLBACK_M);
    const isFar = this._distanceMode === 'far';
    const distanceM = this._getDistanceM();

    board.innerHTML = '';
    board.style.backgroundColor = BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    const root = document.createElement('div');
    root.id = 'ac-root';
    root.className = 'vt-shell vt-shell--split ac-shell ac-root';
    root.setAttribute('data-test', 'ac-root');
    root.innerHTML = `
      <div id="ac-stage" class="vt-stage ac-stage" data-test="ac-stage">
        <canvas id="ac-canvas" class="ac-canvas" data-test="ac-canvas" aria-label="Vùng thị tiêu Aniseikonia và Xoay trục"></canvas>
        <button type="button" id="ac-show-panel" class="vt-btn vt-btn--secondary ac-show-panel"
          data-ac-action="show-panel" data-test="ac-show-panel" hidden>Hiện bảng (H)</button>
      </div>

      <aside id="ac-sidebar" class="vt-sidepanel ac-panel" aria-label="Bảng điều khiển Aniseikonia và Xoay trục">
        <header class="ac-head vt-hud--top">
          <h1 class="vt-hud__title ac-title">${esc(AC_LABEL)}</h1>
          <div class="ac-tab-seg vt-segmented" role="group" aria-label="Chọn tab đo">
            ${AC_TABS.map((t) => this._tabButtonHtml(t)).join('')}
          </div>
          <div class="ac-mode-seg vt-segmented" role="group" aria-label="Cự ly khám">
            <button type="button" class="vt-btn vt-btn--secondary ac-seg-btn" data-ac-action="mode-near"
              data-test="ac-mode-near" aria-pressed="${!isFar ? 'true' : 'false'}">Gần (${esc(nearM)}m)</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-seg-btn" data-ac-action="mode-far"
              data-test="ac-mode-far" aria-pressed="${isFar ? 'true' : 'false'}">Xa (${esc(farM)}m)</button>
          </div>
          <span class="vt-hud__chip ac-distance" data-test="ac-distance">
            <span class="vt-hud__label">K/cách:</span>
            <span class="vt-hud__value" id="ac-distance-value">${esc(formatDistanceM(distanceM, NEAR_FALLBACK_M))}m</span>
          </span>
          <p class="ac-designation">
            Đeo kính <strong>ĐỎ mắt PHẢI (OD)</strong> · <strong>XANH mắt TRÁI (OS)</strong>
          </p>
        </header>

        <p class="ac-instruction">
          Bấm <strong>“Bắt đầu test”</strong> hoặc <kbd>H</kbd> để ẩn bảng (tránh hợp thị/cyclofusion ngoại vi).
          Dùng phím mũi tên chỉnh, <kbd>Space</kbd> đảo OD ↔ OS, <kbd>Enter</kbd> ghi nhận, <kbd>Esc</kbd> hiện bảng.
        </p>

        <section id="ac-panel-aniseikonia" class="ac-panel-block" data-ac-panel="aniseikonia" data-test="ac-panel-aniseikonia">
          <div class="ac-field">
            <span class="ac-field__label">Phương đo</span>
            <div class="vt-segmented ac-seg" role="group" aria-label="Phương đo Aniseikonia">
              ${this._meridianButtonsHtml()}
            </div>
          </div>
          <div class="ac-readout">
            <span class="ac-big-value" id="ac-aniseikonia-value" data-test="ac-aniseikonia-value">0.0%</span>
            <span class="ac-desc" id="ac-aniseikonia-desc" data-test="ac-aniseikonia-desc">Cân bằng kích thước ảnh</span>
            <span class="ac-class" id="ac-aniseikonia-class" data-test="ac-aniseikonia-class">✅ Bình thường</span>
            <span class="ac-note" id="ac-aniseikonia-note" data-test="ac-aniseikonia-note"></span>
          </div>
          <div class="ac-step-row" role="group" aria-label="Điều chỉnh Aniseikonia">
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-an" data-delta="-2"
              data-test="ac-an-minus-2">−2%</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-an" data-delta="-0.5"
              data-test="ac-an-minus-05">−0.5%</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-an" data-delta="0.5"
              data-test="ac-an-plus-05">+0.5%</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-an" data-delta="2"
              data-test="ac-an-plus-2">+2%</button>
          </div>
          <label class="ac-toggle" for="ac-fixation-dot">
            <input type="checkbox" id="ac-fixation-dot" data-test="ac-fixation-dot" checked>
            <span>Chấm định thị tâm</span>
          </label>
          <div class="ac-part-actions">
            <button type="button" class="vt-btn vt-btn--secondary" data-ac-action="reset-an"
              data-test="ac-an-reset">Đặt lại 0%</button>
            <button type="button" class="vt-btn vt-btn--primary" data-ac-action="record-an"
              data-test="ac-an-record" id="ac-an-record-btn">Ghi nhận phần này</button>
          </div>
        </section>

        <section id="ac-panel-cyclotorsion" class="ac-panel-block" data-ac-panel="cyclotorsion"
          data-test="ac-panel-cyclotorsion" hidden>
          <div class="ac-field">
            <span class="ac-field__label">Mắt xoay</span>
            <div class="vt-segmented ac-seg" role="group" aria-label="Chọn mắt xoay">
              ${this._cycloEyeButtonsHtml()}
            </div>
          </div>
          <div class="ac-field">
            <span class="ac-field__label">Kiểu hiển thị</span>
            <div class="vt-segmented ac-seg" role="group" aria-label="Kiểu hiển thị 2 vạch">
              ${this._cycloLayoutButtonsHtml()}
            </div>
          </div>
          <div class="ac-field">
            <span class="ac-field__label">Trục gốc</span>
            <div class="vt-segmented ac-seg" role="group" aria-label="Trục gốc">
              ${this._cycloAxisButtonsHtml()}
            </div>
          </div>
          <div class="ac-readout">
            <span class="ac-big-value" id="ac-cyclo-value" data-test="ac-cyclo-value">0.0°</span>
            <span class="ac-desc" id="ac-cyclo-dir" data-test="ac-cyclo-dir">Không xoay</span>
            <span class="ac-class" id="ac-cyclo-class" data-test="ac-cyclo-class">✅ Không có xoay trục đáng kể</span>
            <span class="ac-note" id="ac-cyclo-note" data-test="ac-cyclo-note"></span>
          </div>
          <div class="ac-step-row" role="group" aria-label="Điều chỉnh Xoay trục">
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-cyclo" data-delta="-2"
              data-test="ac-cy-minus-2">−2°</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-cyclo" data-delta="-0.5"
              data-test="ac-cy-minus-05">−0.5°</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-cyclo" data-delta="0.5"
              data-test="ac-cy-plus-05">+0.5°</button>
            <button type="button" class="vt-btn vt-btn--secondary ac-step-btn" data-ac-action="step-cyclo" data-delta="2"
              data-test="ac-cy-plus-2">+2°</button>
          </div>
          <div class="ac-part-actions">
            <button type="button" class="vt-btn vt-btn--secondary" data-ac-action="reset-cy"
              data-test="ac-cy-reset">Đặt lại 0°</button>
            <button type="button" class="vt-btn vt-btn--primary" data-ac-action="record-cy"
              data-test="ac-cy-record" id="ac-cy-record-btn">Ghi nhận phần này</button>
          </div>
        </section>

        <div class="ac-pills" aria-label="Trạng thái ghi nhận 2 phần">
          <span class="ac-pill" id="ac-summary-aniseikonia" data-test="ac-summary-aniseikonia">Aniseikonia: Chưa đo</span>
          <span class="ac-pill" id="ac-summary-cyclotorsion" data-test="ac-summary-cyclotorsion">Xoay trục: Chưa đo</span>
        </div>

        ${renderNoSessionBanner({
          bannerId: 'ac-no-session',
          startButtonId: 'ac-start-exam-btn',
          startButtonTestId: 'ac-start-exam-btn',
          hidden: !!(typeof window !== 'undefined' && window.__currentExam),
        })}

        <div class="ac-actions vt-hud-bottom">
          <div class="vt-hud-bottom__actions ac-actions-row">
            <button type="button" id="ac-start-btn" class="vt-btn vt-btn--primary"
              data-ac-action="start-test" data-test="ac-start-btn">👁️ Bắt đầu test (ẩn bảng)</button>
            <button type="button" id="ac-save-btn" class="vt-btn vt-btn--save"
              data-ac-action="save" data-test="ac-save-btn">
              <span data-vt-save-label>${esc(AC_SAVE_LABEL)}</span>
            </button>
            <button type="button" id="ac-reset-all-btn" class="vt-btn vt-btn--secondary"
              data-ac-action="reset-all" data-test="ac-reset-all-btn">Đặt lại tất cả</button>
            ${renderVtDocsLink({
              href: VT_DOCS_HREF.aniseikoniaCyclotorsion,
              id: 'ac-doc-link',
              testId: 'ac-doc-link',
            })}
          </div>
          <div class="vt-hud-bottom__foot">
            <p class="vt-hud-bottom__hint" id="ac-shortcut-hint" data-test="ac-shortcut-hint"></p>
          </div>
        </div>

        <p id="ac-status" class="ac-status" role="status" data-test="ac-status"></p>
      </aside>
    `;
    board.appendChild(root);
    this._resolveCanvasRefs();
    this._wire();
    this._resizeCanvas();
    this._refreshView();
  },

  _resolveCanvasRefs() {
    this._canvas = byId('ac-canvas');
    this._ctx = this._canvas && typeof this._canvas.getContext === 'function'
      ? this._canvas.getContext('2d')
      : null;
  },

  _wire() {
    const root = byId('ac-root');
    if (!root || typeof root.addEventListener !== 'function') return;

    root.addEventListener('click', (e) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-ac-action], [data-vt-action="start-exam"]')
        : null;
      if (!target) return;
      const action = target.dataset.acAction ||
        (target.dataset.vtAction === 'start-exam' ? 'start-exam' : '');
      switch (action) {
        case 'tab': this._setTab(target.dataset.tab); break;
        case 'mode-near': this._requestDistanceModeChange('near'); break;
        case 'mode-far': this._requestDistanceModeChange('far'); break;
        case 'meridian': this._setMeridian(target.dataset.meridian); break;
        case 'step-an': this._adjustAniseikonia(Number(target.dataset.delta)); break;
        case 'reset-an': this._resetAniseikonia(); break;
        case 'record-an': this._recordCurrentPart(); break;
        case 'cyclo-eye': this._setCycloEye(target.dataset.eye); break;
        case 'cyclo-layout': this._setCycloLayout(target.dataset.layout); break;
        case 'cyclo-axis': this._setCycloAxis(target.dataset.axis); break;
        case 'step-cyclo': this._adjustCyclotorsion(Number(target.dataset.delta)); break;
        case 'reset-cy': this._resetCyclotorsion(); break;
        case 'record-cy': this._recordCurrentPart(); break;
        case 'start-test': this._setPanelHidden(true); break;
        case 'show-panel':
        case 'hide-panel': this._setPanelHidden(action === 'hide-panel'); break;
        case 'reset-all': this._requestResetAll(); break;
        case 'save': this._saveResult(); break;
        case 'start-exam': {
          const btn = byId('start-exam-btn');
          if (btn && typeof btn.click === 'function') btn.click();
          break;
        }
        default: break;
      }
    });

    const fixDot = byId('ac-fixation-dot');
    if (fixDot) {
      fixDot.addEventListener('change', () => this._toggleFixationDot(!!fixDot.checked));
    }
  },

  _requestResetAll() {
    if (getModel().hasAnyData(this._getState())) {
      confirmDestructiveAction({
        title: 'Đặt lại Aniseikonia & Xoay trục',
        message: 'Xóa toàn bộ số đo Aniseikonia và Xoay trục hiện tại?',
        confirmLabel: 'Đặt lại tất cả',
        cancelLabel: 'Hủy',
        type: 'warning',
      }).then((ok) => {
        if (ok) {
          this._resetAllState();
          this._statusMessage = 'Đã đặt lại tất cả về 0.';
          this._draw();
          this._refreshView();
          publishMirror();
        }
      });
    } else {
      this._resetAllState();
      this._statusMessage = 'Đã đặt lại tất cả về 0.';
      this._draw();
      this._refreshView();
      publishMirror();
    }
  },

  // ---------- Canvas ----------
  _resizeCanvas() {
    const container = byId('ac-stage');
    if (!container || !this._canvas || !this._ctx) return;
    const rect = container.getBoundingClientRect();
    const cssW = Math.max(0, rect.width);
    const cssH = Math.max(0, rect.height);
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1;

    this._canvas.width = Math.max(0, Math.round(cssW * dpr));
    this._canvas.height = Math.max(0, Math.round(cssH * dpr));
    this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._canvasWidth = cssW;
    this._canvasHeight = cssH;
    this._centerX = cssW / 2;
    this._centerY = cssH / 2;
    this._draw();
  },

  _draw() {
    if (!this._ctx) return;
    const ctx = this._ctx;
    const w = this._canvasWidth;
    const h = this._canvasHeight;
    if (!(w > 0) || !(h > 0)) return;
    const m = getModel();
    const s = this._getState();
    const cx = this._centerX;
    const cy = this._centerY;
    const pxPerMm = getValidPxPerMm();
    const distanceM = this._getDistanceM();

    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, w, h);

    // Trừ màu nền trắng: vùng giao cắt tạo xám đậm kiểm chứng chồng khít.
    ctx.globalCompositeOperation = 'multiply';

    if (this._tab === 'aniseikonia') {
      const geom = m.getAniseikoniaGeometry(s.aniseikonia.valuePercent, {
        distanceM,
        pxPerMm,
        stageW: w,
        stageH: h,
        meridian: s.aniseikonia.meridian,
      });
      const gap = geom.gapPx;
      const cyTarget = cy;
      // OD — nửa bán nguyệt bên phải (Lục lam, kính Đỏ).
      const odCx = cx + gap / 2;
      const odRx = Math.max(1, geom.odWidth / 2);
      const odRy = Math.max(1, geom.odHeight / 2);
      ctx.fillStyle = getTargetRightEyeColor();
      ctx.beginPath();
      ctx.ellipse(odCx, cyTarget, odRx, odRy, 0, -Math.PI / 2, Math.PI / 2, false);
      ctx.closePath();
      ctx.fill();

      // OS — nửa bán nguyệt bên trái (Đỏ, kính Xanh).
      const osCx = cx - gap / 2;
      const osRx = Math.max(1, geom.osWidth / 2);
      const osRy = Math.max(1, geom.osHeight / 2);
      ctx.fillStyle = getTargetLeftEyeColor();
      ctx.beginPath();
      ctx.ellipse(osCx, cyTarget, osRx, osRy, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
      ctx.closePath();
      ctx.fill();

      ctx.globalCompositeOperation = 'source-over';

      if (s.aniseikonia.fixationDot) {
        ctx.fillStyle = '#000000';
        ctx.beginPath();
        ctx.arc(cx, cy, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const cyState = s.cyclotorsion;
      const minDim = Math.min(w, h);
      const halfLen = Math.max(40, minDim * 0.24);
      const lineWidth = Math.max(3, Math.min(6, minDim * 0.008));
      const baseAngle = cyState.axis === 'vertical' ? Math.PI / 2 : 0;
      const sepPx = m.getCyclotorsionSeparationPx({ distanceM, pxPerMm });
      const offsetMag = cyState.layout === 'cross' ? 0 : sepPx / 2;
      const offsetX = -Math.sin(baseAngle) * offsetMag;
      const offsetY = Math.cos(baseAngle) * offsetMag;

      ['OD', 'OS'].forEach((eye) => {
        const sign = eye === 'OD' ? -1 : 1;
        const tx = cx + offsetX * sign;
        const ty = cy + offsetY * sign;
        const angleDeg = (baseAngle * 180) / Math.PI + (eye === cyState.testedEye ? cyState.angleDeg : 0);
        const angleRad = (angleDeg * Math.PI) / 180;

        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(angleRad);
        ctx.strokeStyle = eye === 'OD' ? getTargetRightEyeColor() : getTargetLeftEyeColor();
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-halfLen, 0);
        ctx.lineTo(halfLen, 0);
        ctx.stroke();
        ctx.restore();
      });

      ctx.globalCompositeOperation = 'source-over';
    }

    this._updateHUD();
  },

  _shortcutHintText() {
    if (this._tab === 'aniseikonia') {
      return '<kbd>←→↑↓</kbd> ±0.5% · <kbd>Shift</kbd> ±2% · <kbd>Alt</kbd> ±0.25% · ' +
        '<kbd>Tab/1/2</kbd> đổi tab · <kbd>Space</kbd> đảo OD↔OS · <kbd>H</kbd> ẩn/hiện bảng · <kbd>D</kbd> Gần/Xa';
    }
    return '<kbd>←→</kbd> ±0.5° · <kbd>Shift</kbd> ±2° · <kbd>Alt</kbd> ±0.25° · ' +
      '<kbd>Space</kbd> đảo mắt xoay · <kbd>Enter</kbd> ghi nhận · <kbd>H</kbd> ẩn/hiện bảng · <kbd>D</kbd> Gần/Xa';
  },

  _updateHUD() {
    this._refreshView();
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = byId('ac-root');
    if (!root) return;

    this._syncSession();

    const m = getModel();
    const s = this._getState();
    const setText = (id, text) => {
      const el = byId(id);
      if (el) el.textContent = text;
    };
    const setClassState = (el, active) => {
      if (!el) return;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
    };

    // Header / mode / tabs
    const isFar = this._distanceMode === 'far';
    setClassState(root.querySelector('[data-test="ac-mode-near"]'), !isFar);
    setClassState(root.querySelector('[data-test="ac-mode-far"]'), isFar);
    setText('ac-distance-value', `${formatDistanceM(this._getDistanceM(), NEAR_FALLBACK_M)}m`);

    root.querySelectorAll('.ac-tab-btn').forEach((btn) => {
      const active = btn.dataset.tab === this._tab;
      setClassState(btn, active);
    });
    root.querySelectorAll('[data-ac-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.acPanel !== this._tab;
    });

    // Fixed buttons
    const showBtn = byId('ac-show-panel');
    if (showBtn) showBtn.hidden = !this._panelHidden;
    root.classList.toggle('is-testing', this._panelHidden);

    // Panel 1 — Aniseikonia
    const an = s.aniseikonia;
    const anDesc = m.describeAniseikonia(an.valuePercent);
    const signedPct = an.valuePercent > 0
      ? `+${an.valuePercent.toFixed(1)}%`
      : (an.valuePercent < 0 ? `−${Math.abs(an.valuePercent).toFixed(1)}%` : '0.0%');
    setText('ac-aniseikonia-value', signedPct);
    const anDescEl = byId('ac-aniseikonia-desc');
    if (anDescEl) {
      const text = anDesc.direction === 'balanced'
        ? 'Cân bằng kích thước ảnh (< 1.0%)'
        : anDesc.shortDescription;
      anDescEl.textContent = text;
      anDescEl.setAttribute('data-direction', anDesc.direction);
    }
    const anClassEl = byId('ac-aniseikonia-class');
    if (anClassEl) {
      anClassEl.textContent = anDesc.label;
      anClassEl.setAttribute('data-tone', anDesc.tone);
    }
    setText('ac-aniseikonia-note', anDesc.note);
    const fixDot = byId('ac-fixation-dot');
    if (fixDot) fixDot.checked = !!an.fixationDot;
    root.querySelectorAll('[data-ac-action="meridian"]').forEach((btn) => {
      setClassState(btn, btn.dataset.meridian === an.meridian);
    });
    const anRecordBtn = byId('ac-an-record-btn');
    if (anRecordBtn) anRecordBtn.textContent = an.recorded ? 'Đã ghi ✓' : 'Ghi nhận phần này';

    // Panel 2 — Cyclotorsion
    const cy = s.cyclotorsion;
    const cyDesc = m.describeCyclotorsion(cy.testedEye, cy.angleDeg);
    const signedDeg = cy.angleDeg > 0
      ? `+${cy.angleDeg.toFixed(1)}°`
      : (cy.angleDeg < 0 ? `−${Math.abs(cy.angleDeg).toFixed(1)}°` : '0.0°');
    setText('ac-cyclo-value', signedDeg);
    const cyDirEl = byId('ac-cyclo-dir');
    if (cyDirEl) {
      cyDirEl.textContent = cyDesc.shortLabel;
      cyDirEl.setAttribute('data-direction', cyDesc.code);
    }
    const cyClassEl = byId('ac-cyclo-class');
    if (cyClassEl) {
      cyClassEl.textContent = cyDesc.label;
      cyClassEl.setAttribute('data-tone', cyDesc.tone);
    }
    setText('ac-cyclo-note', cyDesc.qualifier ? `${cyDesc.qualifier} · ${cyDesc.note}` : cyDesc.note);
    root.querySelectorAll('[data-ac-action="cyclo-eye"]').forEach((btn) => {
      setClassState(btn, btn.dataset.eye === cy.testedEye);
    });
    root.querySelectorAll('[data-ac-action="cyclo-layout"]').forEach((btn) => {
      setClassState(btn, btn.dataset.layout === cy.layout);
    });
    root.querySelectorAll('[data-ac-action="cyclo-axis"]').forEach((btn) => {
      setClassState(btn, btn.dataset.axis === cy.axis);
    });
    const cyRecordBtn = byId('ac-cy-record-btn');
    if (cyRecordBtn) cyRecordBtn.textContent = cy.recorded ? 'Đã ghi ✓' : 'Ghi nhận phần này';

    // Pills 2 phần
    const st = m.getPartStatus(s);
    const pillAn = byId('ac-summary-aniseikonia');
    if (pillAn) {
      pillAn.textContent = `Aniseikonia: ${st.aniseikonia}`;
      pillAn.classList.toggle('is-saved', an.recorded);
    }
    const pillCy = byId('ac-summary-cyclotorsion');
    if (pillCy) {
      pillCy.textContent = `Xoay trục: ${st.cyclotorsion}`;
      pillCy.classList.toggle('is-saved', cy.recorded);
    }

    // Session banner / save button
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = byId('ac-no-session');
    if (banner) banner.hidden = hasSession || this._saved;
    const saveBtn = byId('ac-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: AC_SAVE_LABEL,
        blockedLabel: AC_SAVE_LABEL,
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    // Status + hint
    const hintEl = byId('ac-shortcut-hint');
    if (hintEl) hintEl.innerHTML = this._shortcutHintText();

    const status = byId('ac-status');
    if (status) {
      let text = '';
      let tone = this._statusTone || '';
      if (this._statusMessage) {
        text = this._statusMessage;
      } else if (this._panelHidden) {
        text = 'Đang đo — dùng phím mũi tên chỉnh, Enter ghi nhận & hiện bảng, H/Esc hiện bảng.';
        tone = '';
      } else if (!hasSession) {
        text = 'Chưa mở phiên khám — chưa thể lưu vào EMR.';
        tone = 'warning';
      } else if (!m.hasRecordedData(s)) {
        text = 'Chỉnh thị tiêu rồi bấm “Ghi nhận phần này” (hoặc Enter) trước khi lưu.';
        tone = '';
      } else {
        text = m.hasRecordedData(s)
          ? `Sẵn sàng lưu: Aniseikonia ${st.aniseikonia} · Xoay trục ${st.cyclotorsion}.`
          : '';
      }
      status.textContent = text;
      if (tone) status.setAttribute('data-tone', tone);
      else status.removeAttribute('data-tone');
    }
  },

  // ---------- EMR save (chặn fake-save) ----------
  buildEmrPayload() {
    const m = getModel();
    this._getState().distanceMode = this._distanceMode;
    this._state = m.normalizeAniseikoniaCyclotorsion(this._getState());
    return m.buildAniseikoniaCyclotorsionEmrPayload(this._state, {
      distanceM: this._getDistanceM(),
    });
  },

  _saveResult() {
    const m = getModel();
    const s = this._getState();
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;

    if (!hasSession) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa mở phiên khám — số đo vẫn giữ nguyên trên biểu mẫu.';
      this._statusTone = 'warning';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — Aniseikonia & Xoay trục chưa được lưu.', 'warning');
      }
      return false;
    }

    if (!m.hasRecordedData(s)) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa ghi nhận phần nào — chỉnh thị tiêu rồi bấm “Ghi nhận phần này”.';
      this._statusTone = 'warning';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa có phần nào được ghi nhận để lưu.', 'warning');
      }
      return false;
    }

    const validation = m.validateAniseikoniaCyclotorsion(s);
    if (!validation.valid) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = '⚠️ ' + validation.errors[0];
      this._statusTone = 'warning';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast(validation.errors[0], 'warning');
      }
      return false;
    }

    const payload = this.buildEmrPayload();
    this._state = m.normalizeAniseikoniaCyclotorsion(payload.aniseikonia_cyclotorsion_payload);
    const Ctor = typeof CustomEvent !== 'undefined'
      ? CustomEvent
      : (typeof window !== 'undefined' ? window.CustomEvent : null);
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && Ctor) {
      document.dispatchEvent(new Ctor('visionTestCompleted', { detail: payload, bubbles: true }));
    }

    this._saved = true;
    this._saveAttempted = false;
    this._statusMessage = 'Đã lưu Aniseikonia & Xoay trục (Kính Đỏ–Xanh) vào hồ sơ phiên khám.';
    this._statusTone = 'success';
    this._refreshView();
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu Aniseikonia & Xoay trục (OU) vào bệnh án.', 'success');
    }
    publishMirror();
    return true;
  },

  saveResults() {
    const ok = this._saveResult();
    return ok === true && this._saved === true;
  },

  // ---------- Mirror / Remote generic view ----------
  getMirrorState() {
    if (typeof window !== 'undefined') {
      const adapter = window.__remoteAdapters && typeof window.__remoteAdapters.getAdapter === 'function'
        ? window.__remoteAdapters.getAdapter(this.id)
        : null;
      if (adapter && typeof adapter.getMirrorState === 'function') {
        try { return adapter.getMirrorState(this); } catch (_err) { /* fallback dưới */ }
      }
    }
    const m = getModel();
    const s = this._getState();
    const an = m.describeAniseikonia(s.aniseikonia.valuePercent);
    const cy = m.describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
    const st = m.getPartStatus(s);
    const distM = this._getDistanceM();
    const modeLabel = this._distanceMode === 'far' ? 'Xa' : 'Gần';
    return {
      view: 'generic',
      testId: this.id,
      label: this.label,
      phase: this._tab === 'aniseikonia' ? 'Aniseikonia (%)' : 'Xoay trục (°)',
      summary: this._tab === 'aniseikonia'
        ? `${an.metricLabel} · ${an.label}`
        : `${cy.metricLabel} · ${cy.label}`,
      metrics: [
        { k: 'Cự ly', v: `${modeLabel} ${distM} m` },
        { k: 'Chế độ đang mở', v: this._tab === 'aniseikonia' ? 'Aniseikonia (%)' : 'Xoay trục (°)' },
        {
          k: 'Giá trị hiện tại',
          v: this._tab === 'aniseikonia'
            ? `${s.aniseikonia.valuePercent.toFixed(1)}% · ${an.label}`
            : `${s.cyclotorsion.angleDeg.toFixed(1)}° · ${cy.label}`,
        },
        { k: 'Aniseikonia', v: st.aniseikonia },
        { k: 'Xoay trục', v: st.cyclotorsion },
        { k: 'Bảng điều khiển', v: this._panelHidden ? 'Đang ẩn' : 'Hiện' },
      ],
      choices: this._tab === 'aniseikonia'
        ? [
          { id: 'aniseikonia', label: 'Aniseikonia (%)', active: true, action: 'set_tab', value: 'aniseikonia' },
          { id: 'cyclotorsion', label: 'Xoay trục (°)', active: false, action: 'set_tab', value: 'cyclotorsion' },
          ...m.MERIDIANS.map((item) => ({
            id: item.id,
            label: item.shortLabel,
            active: s.aniseikonia.meridian === item.id,
            action: 'set_meridian', // adapter sẽ map sang lệnh whitelist
            value: item.id,
          })),
        ]
        : [
          { id: 'aniseikonia', label: 'Aniseikonia (%)', active: false, action: 'set_tab', value: 'aniseikonia' },
          { id: 'cyclotorsion', label: 'Xoay trục (°)', active: true, action: 'set_tab', value: 'cyclotorsion' },
          ...m.CYCLOTORSION_EYES.map((item) => ({
            id: item.id,
            label: item.id,
            active: s.cyclotorsion.testedEye === item.id,
            action: 'shuffle_eye',
            value: item.id,
          })),
        ],
      actions: [
        { name: 'set_dist_near', label: 'Gần', active: this._distanceMode === 'near', tone: 'secondary' },
        { name: 'set_dist_far', label: 'Xa', active: this._distanceMode === 'far', tone: 'secondary' },
        { name: 'toggle_hide_panel', label: this._panelHidden ? 'Hiện bảng' : 'Ẩn bảng', tone: 'secondary' },
        { name: 'set_cyclo_layout', label: 'Kiểu vạch', active: s.cyclotorsion.layout === 'cross', tone: 'secondary' },
        { name: 'set_cyclo_axis', label: 'Trục gốc', active: s.cyclotorsion.axis === 'vertical', tone: 'secondary' },
        { name: 'commit_part', label: 'Ghi nhận phần này', tone: 'primary' },
        { name: 'reset_part', label: 'Đặt lại phần này', tone: 'secondary' },
      ],
      save: { supported: true, enabled: true, saved: this._saved, label: AC_SAVE_LABEL },
      note: 'Kính ĐỎ mắt PHẢI (OD) · XANH mắt TRÁI (OS).',
    };
  },

  // ---------- Keyboard ----------
  _isInteractiveTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = String(target.tagName || '').toUpperCase();
    return tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' ||
      tag === 'SELECT' || tag === 'TEXTAREA';
  },

  _onKeydown(e) {
    if (!e) return;
    if (!byId('ac-root')) return;
    if (hasOpenModalOrMenu()) return;
    if (isEditableKeyboardTarget(e.target)) return;

    const key = String(e.key || '');
    const isD = key === 'd' || key === 'D';

    if (isD && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      stopClaimedKey(e);
      this._requestDistanceModeChange(this._distanceMode === 'far' ? 'near' : 'far');
      return;
    }

    if (key === 'Escape') {
      if (this._panelHidden) {
        e.preventDefault();
        stopClaimedKey(e);
        this._setPanelHidden(false);
      } else {
        e.preventDefault();
        stopClaimedKey(e);
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' &&
            typeof CustomEvent !== 'undefined') {
          document.dispatchEvent(new CustomEvent('app:back'));
        }
      }
      return;
    }

    if (key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      stopClaimedKey(e);
      this._toggleTab();
      return;
    }
    if (key === '1' || key === '2') {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._setTab(key === '1' ? 'aniseikonia' : 'cyclotorsion');
      return;
    }
    if (key === 'h' || key === 'H') {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._togglePanelHidden();
      return;
    }
    if (key === ' ') {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target && e.target.tagName ? String(e.target.tagName).toUpperCase() : '';
      if (tag === 'BUTTON' || tag === 'A') return;
      e.preventDefault();
      stopClaimedKey(e);
      this._flipReferenceEye();
      return;
    }
    if (key === 'Enter') {
      const tag = e.target && e.target.tagName ? String(e.target.tagName).toUpperCase() : '';
      if (tag === 'BUTTON' || tag === 'A') return;
      e.preventDefault();
      stopClaimedKey(e);
      this._recordCurrentPart();
      if (this._panelHidden) this._setPanelHidden(false);
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
      if (this._tab === 'cyclotorsion' && (key === 'ArrowUp' || key === 'ArrowDown')) return;
      e.preventDefault();
      stopClaimedKey(e);
      const positive = key === 'ArrowRight' || key === 'ArrowUp';
      const options = {
        shift: e.shiftKey === true,
        alt: e.altKey === true,
      };
      this._step(positive ? 1 : -1, options);
      return;
    }
    // Phím S do setupUnifiedSaveShortcut() ở main.js xử lý — không nghe tại đây.
  },

  render() {
    if (typeof document === 'undefined') return;
    const board = byId('display-board');
    if (!board) return;

    // Bài dùng bộ phím riêng (Esc ẩn/hiện bảng, Space đảo mắt, Tab đổi tab):
    // tạm ngưng UniversalInput để Esc không kích app:back khi đang ẩn bảng.
    try { window.universalInput?.suspend(); } catch (_err) { /* ignore */ }

    this._syncSession();

    if (!this._boundKeydown) {
      this._boundKeydown = this._onKeydown.bind(this);
      window.addEventListener('keydown', this._boundKeydown, true);
    }
    if (!this._boundResize) {
      this._boundResize = this._resizeCanvas.bind(this);
      window.addEventListener('resize', this._boundResize);
    }
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => {
        this._panelHidden = false;
        this._setChromeHidden(false);
        this._syncSession(true);
        this._resizeCanvas();
        this._refreshView();
        publishMirror();
      };
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
    if (!this._sessionEndedHandler) {
      this._sessionEndedHandler = () => {
        this._sessionKey = null;
        this._resetAllState();
        this._draw();
        this._refreshView();
        publishMirror();
      };
      document.addEventListener('exam:session-ended', this._sessionEndedHandler);
    }

    if (byId('ac-root')) {
      this._resolveCanvasRefs();
      this._resizeCanvas();
      this._refreshView();
      return;
    }

    this._initDOM();
  },

  cleanup() {
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      if (this._boundKeydown) window.removeEventListener('keydown', this._boundKeydown, true);
      if (this._sessionStartedHandler) {
        document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      }
      if (this._sessionEndedHandler) {
        document.removeEventListener('exam:session-ended', this._sessionEndedHandler);
      }
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
    }
    this._boundKeydown = null;
    this._boundResize = null;
    this._sessionStartedHandler = null;
    this._sessionEndedHandler = null;
    this._sessionKey = null;

    this._setChromeHidden(false);
    const root = byId('ac-root');
    if (root) root.classList.remove('is-testing');

    this._canvas = null;
    this._ctx = null;
    this._tab = 'aniseikonia';
    this._distanceMode = 'near';
    this._panelHidden = false;
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._statusTone = '';
    this._confirmOpen = false;
    this._state = getModel().emptyAniseikoniaCyclotorsion();

    const board = byId('display-board');
    if (board) {
      board.innerHTML = '';
      board.style.backgroundColor = '';
      board.style.position = '';
      board.style.overflow = '';
    }
    try { window.universalInput?.resume(); } catch (_err) { /* ignore */ }
  },
};

export default aniseikoniaCyclotorsionModule;
export { aniseikoniaCyclotorsionModule };
