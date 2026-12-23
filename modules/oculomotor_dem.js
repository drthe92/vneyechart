/**
 * oculomotor_dem.js — Vận nhãn đọc số kiểu DEM (DEM-Style)
 *
 * Module id: 'binocular-oculomotor-dem'
 * Khuôn B: Stage bảng số trắng sạch + sidepanel điều khiển.
 *
 *  - 4 thẻ: Mẫu (1×10) → Dọc A (2×20) → Dọc B (2×20) → Ngang C (16×5).
 *  - Bấm giờ performance.now(), ghi 4 loại lỗi S/O/A/T + hoàn tác LIFO.
 *  - 3 cờ hành vi, nhóm tuổi tham chiếu (ngưỡng nội bộ chưa kiểm định).
 *  - Ẩn bảng (H/Esc), đổi bộ số thuật toán (SHUFFLE), lưu EMR (nhường phím S
 *    cho setupUnifiedSaveShortcut toàn cục).
 *  - Không sửa token/z-index; không ghi dữ liệu khi chưa mở phiên khám.
 */

import { getValidPxPerMm } from '../js/calibration.js';
import '../js/oculomotor_dem_model.js';
import {
  confirmDestructiveAction,
  isEditableKeyboardTarget,
  hasOpenModalOrMenu,
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

export const DEM_ID = 'binocular-oculomotor-dem';
export const DEM_LABEL = 'Vận nhãn đọc số (DEM)';
export const DEM_TITLE = 'Vận nhãn đọc số kiểu DEM (DEM-Style)';
export const DEM_SAVE_LABEL = 'Lưu kết quả (S)';

const BG_COLOR = '#FFFFFF';
const CHROME_SELECTOR = '#menu-toggle-btn, #distance-indicator';
const DOCS_HREF_FALLBACK = '/docs/oculomotor_dem.html';
const DISTANCE_M = 0.4;

const CARD_SEQUENCE = Object.freeze(['pretest', 'a', 'b', 'c']);
const SCORED_CARDS = Object.freeze(['a', 'b', 'c']);
const ERROR_TYPES = Object.freeze(['s', 'o', 'a', 't']);

function getModel() {
  const m = (typeof globalThis !== 'undefined' ? globalThis.OculomotorDemModel : null) ||
    (typeof window !== 'undefined' ? window.OculomotorDemModel : null);
  if (!m) throw new Error('[oculomotor_dem] OculomotorDemModel chưa được nạp');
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

function byId(id) {
  return (typeof document !== 'undefined' && typeof document.getElementById === 'function')
    ? document.getElementById(id)
    : null;
}

function getDoc() {
  if (typeof document !== 'undefined') return document;
  if (typeof globalThis !== 'undefined' && globalThis.document) return globalThis.document;
  return null;
}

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

function showToast(message, tone) {
  try {
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(message, tone || 'info');
    }
  } catch (_err) { /* ignore */ }
}

function docsHref() {
  return (VT_DOCS_HREF && VT_DOCS_HREF.oculomotorDem) || DOCS_HREF_FALLBACK;
}

const oculomotorDemModule = {
  id: DEM_ID,
  label: DEM_LABEL,
  title: DEM_TITLE,
  customControls: true,
  steps: [DEM_ID],

  _state: getModel().emptyDemState(),
  _matrix: null,
  _card: 'pretest',
  _panelHidden: false,
  _saved: false,
  _saveAttempted: false,
  _statusMessage: '',
  _statusTone: '',
  _sessionKey: null,
  _errorHistory: { a: [], b: [], c: [] },
  _timer: { running: false, startedAt: 0, displaySec: 0 },
  _rafId: null,
  _tickInterval: null,
  _confirmOpen: false,

  _boundKeydown: null,
  _boundResize: null,
  _sessionStartedHandler: null,
  _sessionEndedHandler: null,
  _rootClickHandler: null,
  _rootChangeHandler: null,

  // ---------- Model / state helpers ----------
  _getState() {
    const m = getModel();
    if (!this._state || typeof this._state !== 'object') {
      this._state = m.emptyDemState();
    }
    return this._state;
  },

  _getMatrix() {
    const m = getModel();
    const s = this._getState();
    if (!this._matrix || this._matrix.seed !== s.seed) {
      this._matrix = m.generateMatrix(s.seed);
    }
    return this._matrix;
  },

  _cardState(cardId) {
    const id = cardId || this._card;
    if (!SCORED_CARDS.includes(id)) return null;
    return this._getState().cards[id];
  },

  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._statusTone = '';
  },

  _now() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  },

  _defaultState(options = {}) {
    const m = getModel();
    const opts = (options && typeof options === 'object') ? options : {};
    const pxPerMm = getValidPxPerMm();
    const prev = this._state || {};
    return m.emptyDemState({
      seed: opts.seed != null ? opts.seed : (prev.seed != null ? prev.seed : undefined),
      fontScale: opts.fontScale != null ? opts.fontScale : (prev.fontScale || 'normal'),
      ageBand: opts.ageBand != null ? opts.ageBand : (prev.ageBand || 'none'),
      calibratedPxPerMm: Number(pxPerMm) > 0 ? pxPerMm : null,
    });
  },

  _resetAllState(options = {}) {
    const m = getModel();
    const opts = (options && typeof options === 'object') ? options : {};
    this._stopTicking();
    this._timer = { running: false, startedAt: 0, displaySec: 0 };
    const prevSeed = this._state && this._state.seed;
    const nextSeed = opts.newSeed ? m.generateSeed(prevSeed) : prevSeed;
    this._state = this._defaultState({
      seed: nextSeed,
      fontScale: opts.keepFontScale === false ? 'normal' : undefined,
      ageBand: opts.ageBand,
    });
    this._errorHistory = { a: [], b: [], c: [] };
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = opts.statusMessage || '';
    this._statusTone = opts.statusTone || '';
    this._card = 'pretest';
    this._panelHidden = false;
    this._confirmOpen = false;
    this._matrix = m.generateMatrix(this._state.seed);
    this._setChromeHidden(false);
  },

  // ---------- Session sync / isolation ----------
  _sessionKeyOf(exam) {
    if (!exam || typeof exam !== 'object') return '';
    return `${exam.patientId || ''}|${exam.startTime || ''}`;
  },

  _syncSession(force = false) {
    const exam = (typeof window !== 'undefined' && window.__currentExam) ? window.__currentExam : null;
    const key = this._sessionKeyOf(exam);
    if (!force && key === this._sessionKey) return false;
    this._sessionKey = key;
    const m = getModel();
    const ageBand = exam ? m.inferAgeBand(exam.patientAge) : 'none';
    this._resetAllState({ newSeed: true, ageBand });
    if (exam && Number(exam.patientAge) >= 6) {
      this._statusMessage = `Đã mở phiên khám — gợi ý nhóm tuổi ${m.getAgeBandLabel(ageBand)}.`;
      this._statusTone = '';
    }
    return true;
  },

  // ---------- Timer ----------
  _startTicking() {
    this._stopTicking();
    const tick = () => {
      if (!this._timer.running) return;
      this._timer.displaySec = this._elapsedSec();
      this._updateTimerDisplay();
      if (typeof requestAnimationFrame === 'function') {
        this._rafId = requestAnimationFrame(tick);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(tick);
    } else if (typeof setInterval === 'function') {
      this._tickInterval = setInterval(() => {
        if (!this._timer.running) return;
        this._timer.displaySec = this._elapsedSec();
        this._updateTimerDisplay();
      }, 100);
    }
  },

  _stopTicking() {
    if (this._rafId != null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    if (this._tickInterval != null && typeof clearInterval === 'function') {
      clearInterval(this._tickInterval);
    }
    this._rafId = null;
    this._tickInterval = null;
  },

  _elapsedSec() {
    if (!this._timer.running) return this._timer.displaySec || 0;
    const m = getModel();
    const ms = Math.max(0, this._now() - this._timer.startedAt);
    return m.round1(ms / 1000);
  },

  _startTimer() {
    if (this._timer.running) return true;
    if (this._card === 'pretest') {
      this._setCard('a');
      return true;
    }
    const card = this._cardState();
    if (!card) return false;
    if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
      const tag = String(document.activeElement.tagName || '').toUpperCase();
      if (tag === 'BUTTON') document.activeElement.blur();
    }
    this._timer.running = true;
    this._timer.startedAt = this._now();
    this._timer.displaySec = 0;
    this._statusMessage = `Đang đo ${getModel().getCardLabel(this._card)}...`;
    this._statusTone = '';
    this._startTicking();
    this._refreshView();
    publishMirror();
    return true;
  },

  _stopTimer() {
    if (!this._timer.running) return false;
    const m = getModel();
    const elapsedMs = Math.max(0, this._now() - this._timer.startedAt);
    const sec = m.round1(elapsedMs / 1000);
    this._stopTicking();
    this._timer.running = false;
    this._timer.displaySec = sec;
    const card = this._cardState();
    if (card) {
      card.rawSec = sec;
      card.recorded = true;
    }
    this._markDirty();
    this._statusMessage = `Đã chốt ${m.getCardLabel(this._card)}: ${sec.toFixed(1)} s.`;
    this._statusTone = 'success';
    this._refreshView();
    publishMirror();
    return true;
  },

  _toggleTimer() {
    if (this._timer.running) return this._stopTimer();
    return this._startTimer();
  },

  _updateTimerDisplay() {
    const m = getModel();
    let sec = 0;
    if (this._timer.running) sec = this._timer.displaySec || 0;
    else if (this._card !== 'pretest') {
      const card = this._cardState();
      sec = card ? (card.rawSec || 0) : 0;
    }
    const text = `${sec.toFixed(1).padStart(4, '0')} s`;
    const timerEl = byId('dem-timer');
    if (timerEl) timerEl.textContent = text;
    const stateEl = byId('dem-timer-state');
    if (stateEl) {
      const card = this._cardState();
      let state = 'Sẵn sàng';
      if (this._card === 'pretest') state = 'Mẫu thử (không tính giờ)';
      else if (this._timer.running) state = 'Đang chạy';
      else if (card && card.recorded) state = 'Đã chốt';
      stateEl.textContent = state;
    }
    const barTimer = byId('dem-bar-timer');
    if (barTimer) barTimer.textContent = text;
    const barCard = byId('dem-bar-card');
    if (barCard) barCard.textContent = m.getCardLabel(this._card);
    if (this._timer.running) {
      const input = byId('dem-manual-time');
      if (input) input.value = sec.toFixed(1);
    }
  },

  // ---------- Card / errors / behaviors ----------
  _setCard(cardId, options = {}) {
    const m = getModel();
    const next = m.normalizeCardId(cardId);
    const opts = (options && typeof options === 'object') ? options : {};
    if (this._timer.running) {
      if (!opts.silent) {
        this._statusMessage = 'Đồng hồ đang chạy — dừng giờ trước khi đổi thẻ.';
        this._statusTone = 'warning';
        showToast('Đang chạy giờ — hãy dừng đồng hồ trước khi đổi thẻ.', 'warning');
        this._refreshView();
      }
      return false;
    }
    if (next === this._card) {
      this._refreshView();
      return true;
    }
    this._card = next;
    this._statusMessage = `Đang ở ${m.getCardLabel(next)}.`;
    this._statusTone = '';
    this._renderStage();
    this._refreshView();
    publishMirror();
    return true;
  },

  _stepCard(direction) {
    if (this._timer.running) {
      showToast('Đang chạy giờ — dừng đồng hồ trước khi chuyển thẻ.', 'warning');
      return false;
    }
    const idx = CARD_SEQUENCE.indexOf(this._card);
    const delta = Number(direction) < 0 ? -1 : 1;
    const nextIdx = (idx + delta + CARD_SEQUENCE.length) % CARD_SEQUENCE.length;
    return this._setCard(CARD_SEQUENCE[nextIdx]);
  },

  _addError(type) {
    const m = getModel();
    const errType = m.normalizeErrorType(type);
    if (!errType) return false;
    if (this._card === 'pretest') {
      this._statusMessage = 'Thẻ Mẫu không tính lỗi — chuyển sang Dọc A/B hoặc Ngang C.';
      this._statusTone = 'warning';
      this._refreshView();
      return false;
    }
    const card = this._cardState();
    if (!card) return false;
    card.errors[errType] = Math.max(0, (Number(card.errors[errType]) || 0) + 1);
    this._errorHistory[this._card].push(errType);
    this._markDirty();
    this._statusMessage = `+1 ${m.getErrorLabelKey(errType)} tại ${m.getCardLabel(this._card)}.`;
    this._statusTone = '';
    this._refreshView();
    publishMirror();
    return true;
  },

  _undoError() {
    if (this._card === 'pretest') return false;
    const stack = this._errorHistory[this._card];
    if (!stack || !stack.length) {
      this._statusMessage = 'Không có lỗi nào để hoàn tác trên thẻ này.';
      this._statusTone = '';
      this._refreshView();
      return false;
    }
    const m = getModel();
    const errType = stack.pop();
    const card = this._cardState();
    if (card) card.errors[errType] = Math.max(0, (Number(card.errors[errType]) || 0) - 1);
    this._markDirty();
    this._statusMessage = `Đã hoàn tác ${m.getErrorLabelKey(errType)}.`;
    this._statusTone = '';
    this._refreshView();
    publishMirror();
    return true;
  },

  _setManualTime(value) {
    if (this._timer.running) return false;
    if (this._card === 'pretest') return false;
    const card = this._cardState();
    if (!card) return false;
    const m = getModel();
    const n = Number(String(value == null ? '' : value).replace(',', '.'));
    if (!Number.isFinite(n)) {
      this._refreshView();
      return false;
    }
    const sec = m.round1(Math.max(0, Math.min(999.9, n)));
    card.rawSec = sec;
    card.recorded = sec > 0;
    this._markDirty();
    this._statusMessage = `Đã nhập thời gian ${m.getCardLabel(this._card)}: ${sec.toFixed(1)} s.`;
    this._statusTone = '';
    this._refreshView();
    publishMirror();
    return true;
  },

  _adjustManualTime(delta) {
    if (this._timer.running) return false;
    if (this._card === 'pretest') return false;
    const card = this._cardState();
    if (!card) return false;
    const next = Math.max(0, (Number(card.rawSec) || 0) + Number(delta || 0));
    return this._setManualTime(next);
  },

  _hasCardData(cardId) {
    const m = getModel();
    const card = this._cardState(cardId);
    return !!(card && m.cardHasData(card));
  },

  _clearCard(cardId) {
    const m = getModel();
    const card = this._cardState(cardId);
    if (!card) return;
    const next = m.emptyCardState();
    card.recorded = next.recorded;
    card.rawSec = next.rawSec;
    card.errors = next.errors;
    this._errorHistory[cardId] = [];
  },

  _resetCard(skipConfirm = false) {
    if (this._card === 'pretest') return false;
    const cardId = this._card;
    const apply = () => {
      this._stopTicking();
      this._timer = { running: false, startedAt: 0, displaySec: 0 };
      this._clearCard(cardId);
      this._markDirty();
      this._statusMessage = `Đã đo lại thẻ ${getModel().getCardLabel(cardId)}.`;
      this._statusTone = '';
      this._refreshView();
      publishMirror();
      return true;
    };
    if (skipConfirm || !this._hasCardData(cardId)) return apply();
    if (this._confirmOpen) return false;
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: `Đo lại ${getModel().getCardLabel(cardId)}?`,
      message: 'Thời gian và lỗi đã ghi trên thẻ này sẽ bị xóa.',
      confirmLabel: 'Đo lại thẻ này',
      cancelLabel: 'Hủy',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) apply();
    });
    return false;
  },

  _resetAll() {
    const apply = () => {
      this._resetAllState({ statusMessage: 'Đã đặt lại cả bài.', statusTone: '' });
      this._renderStage();
      this._refreshView();
      publishMirror();
      return true;
    };
    const m = getModel();
    if (!m.hasAnyData(this._getState())) return apply();
    if (this._confirmOpen) return false;
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: 'Đặt lại cả bài Vận nhãn đọc số?',
      message: 'Toàn bộ thời gian, lỗi và quan sát hành vi hiện tại sẽ bị xóa.',
      confirmLabel: 'Đặt lại cả bài',
      cancelLabel: 'Hủy',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) apply();
    });
    return false;
  },

  _setAgeBand(value) {
    const m = getModel();
    const next = m.normalizeAgeBand(value);
    const s = this._getState();
    if (s.ageBand === next) return true;
    s.ageBand = next;
    this._markDirty();
    this._statusMessage = `Nhóm tuổi tham chiếu: ${m.getAgeBandLabel(next)}.`;
    this._statusTone = '';
    this._refreshView();
    publishMirror();
    return true;
  },

  _setBehavior(key, value) {
    const s = this._getState();
    if (!(key in s.behaviors)) return false;
    const next = typeof value === 'boolean' ? value : !!value;
    if (s.behaviors[key] === next) return true;
    s.behaviors[key] = next;
    this._markDirty();
    this._refreshView();
    publishMirror();
    return true;
  },

  _toggleBehavior(key) {
    const s = this._getState();
    if (!(key in s.behaviors)) return false;
    return this._setBehavior(key, !s.behaviors[key]);
  },

  // ---------- Seed / font scale ----------
  _applyShuffle() {
    const m = getModel();
    const oldSeed = this._getState().seed;
    const nextSeed = m.generateSeed(oldSeed);
    const fontScale = this._state.fontScale;
    const ageBand = this._state.ageBand;
    const behaviors = Object.assign({}, this._state.behaviors);
    this._stopTicking();
    this._timer = { running: false, startedAt: 0, displaySec: 0 };
    this._state = m.emptyDemState({
      seed: nextSeed,
      fontScale,
      ageBand,
      calibratedPxPerMm: this._state.calibratedPxPerMm,
    });
    this._state.behaviors = behaviors;
    this._matrix = m.generateMatrix(nextSeed);
    this._errorHistory = { a: [], b: [], c: [] };
    this._card = 'pretest';
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = `Đã đổi bộ số mới #${nextSeed}.`;
    this._statusTone = 'success';
    this._renderStage();
    this._refreshView();
    publishMirror();
    return nextSeed;
  },

  _shuffleSeed(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const m = getModel();
    const pending = !this._saved && m.hasAnyData(this._getState());
    if (opts.skipConfirm === true || !pending) {
      return this._applyShuffle();
    }
    if (this._confirmOpen) return false;
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: 'Đổi bộ số mới?',
      message: 'Đang có số đo dở chưa lưu. Đổi bộ số sẽ xóa thời gian và lỗi của cả 3 thẻ.',
      confirmLabel: 'Đổi bộ số & xóa số đo',
      cancelLabel: 'Hủy',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) this._applyShuffle();
    });
    return false;
  },

  _setFontScale(value) {
    const m = getModel();
    const next = m.normalizeFontScale(value);
    const s = this._getState();
    if (s.fontScale === next) return true;
    s.fontScale = next;
    this._markDirty();
    this._statusMessage = `Cỡ chữ: ${m.getFontScaleLabel(next)}.`;
    this._statusTone = '';
    this._applyDigitSize();
    this._refreshView();
    publishMirror();
    return true;
  },

  _toggleFontScale() {
    const cur = this._getState().fontScale;
    return this._setFontScale(cur === 'large' ? 'normal' : 'large');
  },

  // ---------- Hide panel ----------
  _setChromeHidden(hidden) {
    const doc = getDoc();
    if (!doc || typeof doc.querySelectorAll !== 'function') return;
    doc.querySelectorAll(CHROME_SELECTOR).forEach((el) => {
      if (hidden) {
        if (el.dataset.demOldDisplay === undefined) {
          el.dataset.demOldDisplay = el.style.display || '';
        }
        el.style.display = 'none';
        el.setAttribute('data-dem-chrome-hidden', 'true');
      } else if (el.dataset.demOldDisplay !== undefined) {
        el.style.display = el.dataset.demOldDisplay;
        delete el.dataset.demOldDisplay;
        el.removeAttribute('data-dem-chrome-hidden');
      }
    });
  },

  _setPanelHidden(hidden) {
    this._panelHidden = !!hidden;
    const root = byId('dem-root');
    if (root) root.classList.toggle('is-testing', this._panelHidden);
    this._setChromeHidden(this._panelHidden);
    const showBtn = byId('dem-show-panel');
    if (showBtn) showBtn.hidden = !this._panelHidden;
    const bar = byId('dem-testing-bar');
    if (bar) bar.hidden = !this._panelHidden;
    this._refreshView();
    publishMirror();
    return this._panelHidden;
  },

  _togglePanelHidden() {
    return this._setPanelHidden(!this._panelHidden);
  },

  // ---------- Stage rendering ----------
  _renderStage() {
    const container = byId('dem-card-container');
    if (!container) return;
    const m = getModel();
    const matrix = this._getMatrix();
    const card = this._card;
    let html = '';
    if (card === 'pretest') {
      const digits = matrix.pretest.digits;
      html = `<div class="dem-paper dem-paper--pretest" data-test="dem-card-pretest" data-card="pretest">` +
        `<span class="dem-card-label">THẺ MẪU · 10 SỐ</span>` +
        `<div class="dem-guide-row" aria-hidden="true"><span>→</span></div>` +
        `<div class="dem-ptest">` +
        digits.map((d) => `<span class="dem-digit" data-test="dem-digit">${d}</span>`).join('') +
        `</div></div>`;
    } else if (card === 'a' || card === 'b') {
      const cardDef = card === 'a' ? matrix.verticalA : matrix.verticalB;
      const label = card === 'a' ? 'THẺ A · DỌC (40 số)' : 'THẺ B · DỌC (40 số)';
      const colsHtml = cardDef.columns.map((col, ci) => (
        `<div class="dem-vcol" data-test="dem-vcol" data-col="${ci}">` +
        col.map((d) => `<span class="dem-digit" data-test="dem-digit">${d}</span>`).join('') +
        `</div>`
      )).join('');
      html = `<div class="dem-paper dem-paper--vertical" data-test="dem-card-${card}" data-card="${card}">` +
        `<span class="dem-card-label">${label}</span>` +
        `<div class="dem-vgrid" data-test="dem-vgrid">${colsHtml}</div></div>`;
    } else if (card === 'c') {
      const rowsData = matrix.horizontalC.rowData;
      const rowsHtml = rowsData.map((row, ri) => {
        const cells = row.digits.map((d, ci) => {
          const cls = `dem-digit dem-digit--pos${ci === 0 ? ' dem-digit--first' : (ci === 4 ? ' dem-digit--last' : '')}`;
          return `<span class="${cls}" data-test="dem-digit" style="left:${row.positions[ci]}%">${d}</span>`;
        }).join('');
        return `<div class="dem-hrow" data-test="dem-hrow" data-row="${ri}" ` +
          `data-gaps="${esc(row.gaps.join(','))}">${cells}</div>`;
      }).join('');
      html = `<div class="dem-paper dem-paper--horizontal" data-test="dem-card-c" data-card="c">` +
        `<span class="dem-card-label">THẺ C · NGANG (80 số)</span>` +
        `<div class="dem-hgrid" data-test="dem-hgrid">${rowsHtml}</div></div>`;
    }
    container.innerHTML = html;
    this._applyDigitSize();
    this._updateTimerDisplay();
    const mLabel = m.getCardLabel(card);
    const stage = byId('dem-stage');
    if (stage) stage.setAttribute('aria-label', `Bảng số Vận nhãn đọc số — ${mLabel}`);
  },

  _applyDigitSize() {
    if (typeof document === 'undefined') return;
    const root = byId('dem-root');
    const stage = byId('dem-stage');
    if (!root || !stage) return;
    const m = getModel();
    const pxPerMmValid = getValidPxPerMm();
    const s = this._getState();
    s.calibratedPxPerMm = Number(pxPerMmValid) > 0 ? Number(pxPerMmValid) : null;
    const rect = typeof stage.getBoundingClientRect === 'function'
      ? stage.getBoundingClientRect()
      : { width: 0, height: 0 };
    const size = m.getDigitSizePx({
      fontScale: s.fontScale,
      pxPerMm: Number(pxPerMmValid) > 0 ? Number(pxPerMmValid) : m.FALLBACK_PX_PER_MM,
      stageW: rect.width,
      stageH: rect.height,
      cardId: this._card,
    });
    root.style.setProperty('--dem-digit-size', `${size.toFixed(2)}px`);
  },

  // ---------- DOM init / wiring ----------
  _cardButtonsHtml() {
    const m = getModel();
    return CARD_SEQUENCE.map((id) => {
      const label = m.getCardLabel(id);
      return `<button type="button" class="vt-btn vt-btn--secondary dem-seg-btn" ` +
        `data-dem-action="card" data-card="${id}" data-test="dem-card-btn-${id}" ` +
        `aria-pressed="${id === this._card ? 'true' : 'false'}">${esc(label)}</button>`;
    }).join('');
  },

  _ageOptionsHtml() {
    const m = getModel();
    const cur = this._getState().ageBand;
    return m.AGE_BANDS.map((b) => (
      `<option value="${esc(b.id)}"${b.id === cur ? ' selected' : ''}>${esc(b.label)}</option>`
    )).join('');
  },

  _initDOM() {
    const board = byId('display-board');
    if (!board) return;
    const m = getModel();
    const s = this._getState();
    const docHref = docsHref();

    board.innerHTML = '';
    board.style.backgroundColor = BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    const root = document.createElement('div');
    root.id = 'dem-root';
    root.className = 'vt-shell vt-shell--split dem-shell dem-root';
    root.setAttribute('data-test', 'dem-root');
    root.innerHTML = `
      <div id="dem-stage" class="vt-stage dem-stage" data-test="dem-stage">
        <div id="dem-card-container" class="dem-card-container" data-test="dem-card-container"></div>
        <div id="dem-testing-bar" class="dem-testing-bar" data-test="dem-testing-bar" hidden>
          <span id="dem-bar-card">${esc(m.getCardLabel(this._card))}</span>
          <span aria-hidden="true">·</span>
          <span id="dem-bar-timer">00.0 s</span>
        </div>
        <button type="button" id="dem-show-panel" class="vt-btn vt-btn--secondary dem-show-panel"
          data-dem-action="show-panel" data-test="dem-show-panel" hidden>Hiện bảng (Esc)</button>
      </div>

      <aside id="dem-sidebar" class="vt-sidepanel dem-panel" aria-label="Bảng điều khiển Vận nhãn đọc số (DEM)">
        <header class="dem-head vt-hud--top">
          <h1 class="vt-hud__title dem-title">${esc(DEM_LABEL)}</h1>
          <span class="vt-hud__chip dem-distance" data-test="dem-distance">Gần ${DISTANCE_M} m</span>
          <span id="dem-seed" class="dem-seed" data-test="dem-seed">#${esc(s.seed)}</span>
          <button type="button" class="vt-btn vt-btn--secondary dem-shuffle-btn"
            data-dem-action="shuffle" data-test="dem-shuffle-btn">Đổi bộ số</button>
          <p class="dem-disclaimer" data-test="dem-disclaimer">
            ${esc(m.DISCLAIMER)} ${esc(m.THRESHOLD_NOTE)}
          </p>
        </header>

        <div class="dem-card-seg vt-segmented" role="group" aria-label="Chọn thẻ đọc số">
          ${this._cardButtonsHtml()}
        </div>

        <section class="dem-block dem-timer-block" aria-label="Đồng hồ bấm giờ">
          <div class="dem-timer-line">
            <span class="dem-timer-value" id="dem-timer" data-test="dem-timer">00.0 s</span>
            <span class="dem-timer-state" id="dem-timer-state" data-test="dem-timer-state">Sẵn sàng</span>
          </div>
          <div class="dem-btn-row">
            <button type="button" id="dem-start-stop" class="vt-btn vt-btn--primary"
              data-dem-action="start-stop" data-test="dem-start-stop">▶ Bắt đầu (Space)</button>
            <button type="button" id="dem-reset-card" class="vt-btn vt-btn--secondary"
              data-dem-action="reset-card" data-test="dem-reset-card">↺ Đo lại thẻ này</button>
          </div>
          <div class="dem-time-edit">
            <label class="dem-time-label" for="dem-manual-time">Thời gian thủ công (s)</label>
            <div class="dem-time-controls">
              <button type="button" class="vt-btn vt-btn--secondary dem-time-btn"
                data-dem-action="time-minus" data-test="dem-time-minus">−0.1</button>
              <input type="number" id="dem-manual-time" class="dem-manual-input" data-test="dem-manual-time"
                min="0" max="999.9" step="0.1" value="0.0" inputmode="decimal">
              <button type="button" class="vt-btn vt-btn--secondary dem-time-btn"
                data-dem-action="time-plus" data-test="dem-time-plus">+0.1</button>
            </div>
          </div>
        </section>

        <section class="dem-block dem-errors-block" aria-label="Ghi lỗi đọc số">
          <h2 class="dem-block-title">Ghi lỗi (Q / W / E / R · Z hoàn tác)</h2>
          <div class="dem-errors-grid">
            <button type="button" class="vt-btn vt-btn--secondary dem-err-btn" data-dem-action="err"
              data-err-type="s" data-test="dem-err-s">Sai (S): 0</button>
            <button type="button" class="vt-btn vt-btn--secondary dem-err-btn" data-dem-action="err"
              data-err-type="o" data-test="dem-err-o">Sót (O): 0</button>
            <button type="button" class="vt-btn vt-btn--secondary dem-err-btn" data-dem-action="err"
              data-err-type="a" data-test="dem-err-a">Thêm (A): 0</button>
            <button type="button" class="vt-btn vt-btn--secondary dem-err-btn" data-dem-action="err"
              data-err-type="t" data-test="dem-err-t">Đảo (T): 0</button>
          </div>
          <button type="button" class="vt-btn vt-btn--secondary dem-undo-btn" data-dem-action="undo-err"
            data-test="dem-undo-err">↩ Hoàn tác lỗi</button>
          <p class="dem-formula-hint" id="dem-formula-hint" data-test="dem-formula-hint"></p>
        </section>

        <section class="dem-block dem-observe-block" aria-label="Nhóm tuổi và quan sát hành vi">
          <label class="dem-field" for="dem-age-band">
            <span class="dem-field-label">Nhóm tuổi tham chiếu</span>
            <select id="dem-age-band" class="dem-select" data-test="dem-age-band">
              ${this._ageOptionsHtml()}
            </select>
          </label>
          <div class="dem-behaviors">
            <label class="dem-toggle" for="dem-behavior-head">
              <input type="checkbox" id="dem-behavior-head" data-dem-behavior="headMovement"
                data-test="dem-behavior-head">
              <span>Lắc đầu</span>
            </label>
            <label class="dem-toggle" for="dem-behavior-finger">
              <input type="checkbox" id="dem-behavior-finger" data-dem-behavior="fingerPointing"
                data-test="dem-behavior-finger">
              <span>Dùng ngón tay dò</span>
            </label>
            <label class="dem-toggle" for="dem-behavior-line">
              <input type="checkbox" id="dem-behavior-line" data-dem-behavior="lineLoss"
                data-test="dem-behavior-line">
              <span>Mất dòng</span>
            </label>
          </div>
        </section>

        <section class="dem-summary" aria-label="Tóm tắt kết quả">
          <p class="dem-summary-row" id="dem-summary-v" data-test="dem-summary-v"></p>
          <p class="dem-summary-row" id="dem-summary-h" data-test="dem-summary-h"></p>
          <p class="dem-summary-row" id="dem-summary-ratio" data-test="dem-summary-ratio"></p>
          <p class="dem-summary-row" id="dem-summary-errors" data-test="dem-summary-errors"></p>
          <span class="dem-classification" id="dem-classification" data-test="dem-classification"></span>
        </section>

        ${renderNoSessionBanner({
          bannerId: 'dem-no-session',
          startButtonId: 'dem-start-exam-btn',
          startButtonTestId: 'dem-start-exam-btn',
          message: 'Chưa mở phiên khám — kết quả chưa được lưu vào EMR.',
          hidden: !!(typeof window !== 'undefined' && window.__currentExam),
        })}

        <div class="dem-actions vt-hud-bottom">
          <div class="vt-hud-bottom__actions dem-actions-row">
            <button type="button" class="vt-btn vt-btn--secondary" data-dem-action="hide-panel"
              data-test="dem-hide-panel">👁️ Ẩn bảng (H)</button>
            <button type="button" class="vt-btn vt-btn--secondary" data-dem-action="toggle-font"
              data-test="dem-font-toggle">Cỡ chữ: Chuẩn (~2.4 mm)</button>
            <button type="button" id="dem-save-btn" class="vt-btn vt-btn--save"
              data-dem-action="save" data-test="dem-save-btn">
              <span data-vt-save-label>${esc(DEM_SAVE_LABEL)}</span>
            </button>
            <button type="button" id="dem-reset-all-btn" class="vt-btn vt-btn--secondary"
              data-dem-action="reset-all" data-test="dem-reset-all-btn">Đặt lại cả bài</button>
            ${renderVtDocsLink({
              href: docHref,
              id: 'dem-doc-link',
              testId: 'dem-doc-link',
            })}
          </div>
          <div class="vt-hud-bottom__foot">
            <p class="vt-hud-bottom__hint" id="dem-shortcut-hint" data-test="dem-shortcut-hint"></p>
          </div>
        </div>

        <p id="dem-status" class="dem-status" role="status" data-test="dem-status"></p>
      </aside>
    `;
    board.appendChild(root);
    this._wire();
    this._renderStage();
    this._refreshView();
  },

  _wire() {
    const root = byId('dem-root');
    if (!root || typeof root.addEventListener !== 'function') return;
    this._rootClickHandler = (e) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-dem-action], [data-vt-action="start-exam"]')
        : null;
      if (!target) return;
      const action = target.dataset.demAction ||
        (target.dataset.vtAction === 'start-exam' ? 'start-exam' : '');
      switch (action) {
        case 'card': this._setCard(target.dataset.card); break;
        case 'start-stop': this._toggleTimer(); break;
        case 'reset-card': this._resetCard(false); break;
        case 'time-minus': this._adjustManualTime(-0.1); break;
        case 'time-plus': this._adjustManualTime(0.1); break;
        case 'err': this._addError(target.dataset.errType); break;
        case 'undo-err': this._undoError(); break;
        case 'shuffle': this._shuffleSeed(); break;
        case 'hide-panel': this._setPanelHidden(true); break;
        case 'show-panel': this._setPanelHidden(false); break;
        case 'toggle-font': this._toggleFontScale(); break;
        case 'reset-all': this._resetAll(); break;
        case 'save': this._saveResult(); break;
        case 'start-exam': {
          const btn = byId('start-exam-btn');
          if (btn && typeof btn.click === 'function') btn.click();
          break;
        }
        default: break;
      }
    };
    this._rootChangeHandler = (e) => {
      const t = e.target;
      if (!t) return;
      if (t.id === 'dem-age-band') {
        this._setAgeBand(t.value);
        return;
      }
      if (t.id === 'dem-manual-time') {
        this._setManualTime(t.value);
        return;
      }
      if (t.dataset && t.dataset.demBehavior) {
        this._setBehavior(t.dataset.demBehavior, !!t.checked);
      }
    };
    root.addEventListener('click', this._rootClickHandler);
    root.addEventListener('change', this._rootChangeHandler);
  },

  // ---------- Refresh UI ----------
  _shortcutHintText() {
    return '<kbd>Space</kbd> bắt đầu/dừng · <kbd>1–4</kbd> chọn thẻ · <kbd>Q/W/E/R</kbd> lỗi S/O/A/T · ' +
      '<kbd>Z</kbd> hoàn tác · <kbd>H</kbd> ẩn/hiện bảng · <kbd>Esc</kbd> hiện bảng/dừng giờ · <kbd>S</kbd> lưu';
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = byId('dem-root');
    if (!root) return;
    this._syncSession();

    const m = getModel();
    const s = this._getState();
    const computed = m.computeDemScores(s);
    const classification = m.classifyFromComputed(s, computed);
    const setText = (id, text) => {
      const el = byId(id);
      if (el) el.textContent = text;
    };
    const setClassState = (el, active) => {
      if (!el) return;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
    };

    root.classList.toggle('is-testing', this._panelHidden);
    const showBtn = byId('dem-show-panel');
    if (showBtn) showBtn.hidden = !this._panelHidden;
    const bar = byId('dem-testing-bar');
    if (bar) bar.hidden = !this._panelHidden;

    setText('dem-seed', `#${s.seed}`);
    const fontBtn = root.querySelector('[data-test="dem-font-toggle"]');
    if (fontBtn) {
      fontBtn.textContent = `Cỡ chữ: ${m.getFontScaleLabel(s.fontScale)}`;
    }

    root.querySelectorAll('[data-dem-action="card"]').forEach((btn) => {
      const id = btn.dataset.card;
      const active = id === this._card;
      const card = id === 'pretest' ? null : s.cards[id];
      btn.textContent = `${m.getCardLabel(id)}${card && card.recorded ? ' ✓' : ''}`;
      setClassState(btn, active);
    });

    const currentCard = this._card === 'pretest' ? null : this._cardState();
    const startBtn = byId('dem-start-stop');
    if (startBtn) {
      startBtn.textContent = this._timer.running
        ? '⏹ Dừng & Chốt (Space)'
        : (this._card === 'pretest' ? '▶ Sang Thẻ A (Space)' : '▶ Bắt đầu (Space)');
      startBtn.disabled = false;
    }
    const manualInput = byId('dem-manual-time');
    if (manualInput) {
      manualInput.disabled = this._timer.running || this._card === 'pretest';
      if (!this._timer.running) {
        manualInput.value = currentCard ? (currentCard.rawSec || 0).toFixed(1) : '0.0';
      }
    }
    root.querySelectorAll('[data-dem-action="time-minus"], [data-dem-action="time-plus"]').forEach((btn) => {
      btn.disabled = this._timer.running || this._card === 'pretest';
    });

    const errCounts = currentCard ? currentCard.errors : m.emptyErrors();
    ERROR_TYPES.forEach((t) => {
      const btn = root.querySelector(`[data-test="dem-err-${t}"]`);
      if (btn) {
        btn.textContent = `${m.getErrorLabelKey(t)}: ${Number(errCounts[t]) || 0}`;
      }
    });
    const undoBtn = root.querySelector('[data-test="dem-undo-err"]');
    if (undoBtn) {
      undoBtn.disabled = this._card === 'pretest' || !this._errorHistory[this._card]?.length;
    }
    const formulaEl = byId('dem-formula-hint');
    if (formulaEl) {
      if (this._card === 'a' || this._card === 'b') {
        formulaEl.textContent = 'Hiệu chỉnh thẻ này: V_adj (Dọc A+B)';
      } else if (this._card === 'c') {
        formulaEl.textContent = 'Hiệu chỉnh thẻ này: H_adj (Ngang C)';
      } else {
        formulaEl.textContent = 'Thẻ Mẫu: kiểm tra nhận diện số 1–9, không tính điểm.';
      }
    }

    const ageSelect = byId('dem-age-band');
    if (ageSelect) ageSelect.value = s.ageBand;
    root.querySelectorAll('[data-dem-behavior]').forEach((cb) => {
      const key = cb.dataset.demBehavior;
      cb.checked = !!s.behaviors[key];
    });

    setText('dem-summary-v', computed.vRaw != null
      ? `Dọc (A+B): ${computed.vRaw.toFixed(1)} s → ${computed.vAdj != null ? computed.vAdj.toFixed(1) + ' s' : 'Không hợp lệ'}`
      : 'Dọc (A+B): Chưa đủ 2 thẻ');
    setText('dem-summary-h', computed.hRaw != null
      ? `Ngang (C): ${computed.hRaw.toFixed(1)} s → ${computed.hAdj != null ? computed.hAdj.toFixed(1) + ' s' : 'Không hợp lệ'}`
      : 'Ngang (C): Chưa đo');
    setText('dem-summary-ratio', `Tỷ lệ H/V: ${computed.ratio != null ? computed.ratio.toFixed(2) : 'Chưa đủ 3 thẻ'}`);
    const et = computed.errorTotals.total;
    setText('dem-summary-errors', `Tổng lỗi: ${computed.errorsTotal} (S${et.s} · O${et.o} · A${et.a} · T${et.t})`);
    const classEl = byId('dem-classification');
    if (classEl) {
      classEl.textContent = classification.label;
      classEl.setAttribute('data-code', classification.code);
      classEl.setAttribute('data-test', 'dem-classification');
    }

    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = byId('dem-no-session');
    if (banner) banner.hidden = hasSession || this._saved;
    const saveBtn = byId('dem-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: DEM_SAVE_LABEL,
        blockedLabel: DEM_SAVE_LABEL,
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const hintEl = byId('dem-shortcut-hint');
    if (hintEl) hintEl.innerHTML = this._shortcutHintText();

    const status = byId('dem-status');
    if (status) {
      let text = '';
      let tone = this._statusTone || '';
      if (this._statusMessage) {
        text = this._statusMessage;
      } else if (this._panelHidden) {
        text = 'Đang ẩn bảng — dùng phím chức năng hoặc Remote để điều khiển; Esc để hiện bảng.';
      } else if (!hasSession) {
        text = 'Chưa mở phiên khám — kết quả chưa được lưu vào EMR.';
        tone = 'warning';
      } else if (!m.hasAnyData(s)) {
        text = 'Chọn thẻ, bấm Bắt đầu (Space) khi bệnh nhân bắt đầu đọc.';
      } else {
        text = m.hasCompleteData(s)
          ? 'Đủ 3 thẻ — kiểm tra phân loại tham chiếu rồi lưu kết quả.'
          : 'Đang đo một phần — có thể lưu, ghi rõ “Chưa đủ 3 thẻ để tính Ratio”.';
      }
      status.textContent = text;
      if (tone) status.setAttribute('data-tone', tone);
      else status.removeAttribute('data-tone');
    }

    this._updateTimerDisplay();
    this._applyDigitSize();
  },

  // ---------- EMR save (chặn fake-save) ----------
  buildEmrPayload() {
    const m = getModel();
    const pxPerMm = getValidPxPerMm();
    const s = this._getState();
    s.calibratedPxPerMm = Number(pxPerMm) > 0 ? Number(pxPerMm) : null;
    return m.buildDemEmrPayload(s, { timestamp: Date.now() });
  },

  _saveResult() {
    const m = getModel();
    const s = this._getState();
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;

    if (!hasSession) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa mở phiên khám — kết quả chưa được lưu, số đo vẫn giữ nguyên.';
      this._statusTone = 'warning';
      this._refreshView();
      showToast('Chưa mở phiên khám — Vận nhãn đọc số (DEM) chưa được lưu.', 'warning');
      return false;
    }
    if (!m.hasAnyData(s)) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa có số đo nào để lưu — hãy đo ít nhất một thẻ A/B/C.';
      this._statusTone = 'warning';
      this._refreshView();
      showToast('Chưa có số đo để lưu.', 'warning');
      return false;
    }

    const payload = this.buildEmrPayload();
    const Ctor = typeof CustomEvent !== 'undefined'
      ? CustomEvent
      : (typeof window !== 'undefined' ? window.CustomEvent : null);
    const doc = getDoc();
    if (doc && typeof doc.dispatchEvent === 'function' && Ctor) {
      doc.dispatchEvent(new Ctor('visionTestCompleted', { detail: payload, bubbles: true }));
    }

    this._saved = true;
    this._saveAttempted = false;
    this._statusMessage = 'Đã lưu Vận nhãn đọc số kiểu DEM (DEM-Style) vào hồ sơ phiên khám.';
    this._statusTone = 'success';
    this._refreshView();
    showToast('Đã lưu Vận nhãn đọc số (DEM-Style) (OU) vào bệnh án.', 'success');
    publishMirror();
    return true;
  },

  saveResults() {
    const ok = this._saveResult();
    return ok === true && this._saved === true;
  },

  // ---------- Distance ----------
  getDistanceGroup() {
    return 'NEAR';
  },

  _getDistanceM() {
    return DISTANCE_M;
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
    const computed = m.computeDemScores(s);
    const cls = m.classifyFromComputed(s, computed);
    const cardLabel = m.getCardLabel(this._card);
    const card = this._cardState();
    const timerState = this._card === 'pretest'
      ? 'Mẫu thử'
      : (this._timer.running ? 'Đang chạy' : (card && card.recorded ? 'Đã chốt' : 'Sẵn sàng'));
    const cardErrors = card ? card.errors : m.emptyErrors();
    const timerSec = this._timer.running ? this._timer.displaySec : (card ? card.rawSec : 0);
    const summary = computed.vAdj != null || computed.hAdj != null
      ? `V_adj: ${computed.vAdj != null ? computed.vAdj.toFixed(1) : '—'} s · ` +
        `H_adj: ${computed.hAdj != null ? computed.hAdj.toFixed(1) : '—'} s · ` +
        `Tỷ lệ: ${computed.ratio != null ? computed.ratio.toFixed(2) : '—'} · Lỗi: ${computed.errorsTotal}`
      : `${cardLabel} · ${timerState}`;
    return {
      view: 'generic',
      testId: this.id,
      label: this.label,
      phase: `${cardLabel} · ${timerState}`,
      summary,
      metrics: [
        { k: 'Cự ly', v: `${DISTANCE_M} m` },
        { k: 'Thẻ hiện tại', v: cardLabel },
        { k: 'Thời gian thẻ (giây)', v: Number(timerSec || 0).toFixed(1) },
        { k: 'Lỗi thẻ (S/O/A/T)', v: `S${cardErrors.s} O${cardErrors.o} A${cardErrors.a} T${cardErrors.t}` },
        { k: 'V_adj', v: computed.vAdj != null ? `${computed.vAdj.toFixed(1)} s` : '—' },
        { k: 'H_adj', v: computed.hAdj != null ? `${computed.hAdj.toFixed(1)} s` : '—' },
        { k: 'Tỷ lệ H/V', v: computed.ratio != null ? computed.ratio.toFixed(2) : '—' },
        { k: 'Phân loại tham chiếu', v: cls.label },
        { k: 'Mã bộ số', v: `#${s.seed}` },
      ],
      choices: CARD_SEQUENCE.map((id) => ({
        id: `card_${id}`,
        label: m.getCardLabel(id),
        active: this._card === id,
        action: 'set_card',
        value: id,
      })),
      nav: {
        prev: { command: 'PREV', label: 'Thẻ trước', disabled: this._timer.running },
        next: { command: 'NEXT', label: 'Thẻ sau', disabled: this._timer.running },
      },
      shuffle: { command: 'SHUFFLE', label: 'Đổi bộ số' },
      actions: [
        {
          name: 'toggle_timer',
          label: this._timer.running ? '⏹ Dừng & Chốt' : '▶ Bắt đầu',
          tone: this._timer.running ? 'danger' : 'primary',
        },
        { name: 'err_s', label: '+Sai (S)', tone: 'secondary' },
        { name: 'err_o', label: '+Sót (O)', tone: 'secondary' },
        { name: 'err_a', label: '+Thêm (A)', tone: 'secondary' },
        { name: 'err_t', label: '+Đảo (T)', tone: 'secondary' },
        { name: 'undo_err', label: '↩ Hoàn tác lỗi', tone: 'secondary' },
        { name: 'toggle_hide_panel', label: this._panelHidden ? 'Hiện bảng' : 'Ẩn bảng', tone: 'secondary' },
        { name: 'toggle_font_scale', label: `Cỡ chữ: ${m.getFontScaleLabel(s.fontScale)}`, tone: 'secondary' },
        { name: 'reset_card', label: '↺ Đo lại thẻ này', tone: 'secondary' },
      ],
      save: {
        supported: true,
        enabled: !this._saved && m.hasAnyData(s),
        saved: !!this._saved,
        label: DEM_SAVE_LABEL,
      },
      note: 'Cự ly 40 cm · DEM-Style sinh thuật toán · Zero-PHI.',
    };
  },

  // ---------- Keyboard ----------
  _isButtonOrLinkTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = String(target.tagName || '').toUpperCase();
    return tag === 'BUTTON' || tag === 'A';
  },

  _onKeydown(e) {
    if (!e) return;
    if (!byId('dem-root')) return;
    if (hasOpenModalOrMenu()) return;
    if (isEditableKeyboardTarget(e.target)) return;

    const key = String(e.key || '');
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;

    if (key === 'Escape') {
      if (this._panelHidden) {
        e.preventDefault();
        stopClaimedKey(e);
        this._setPanelHidden(false);
      } else if (this._timer.running) {
        e.preventDefault();
        stopClaimedKey(e);
        this._stopTimer();
      }
      // Bình thường: nhường app:back cho handler toàn app.
      return;
    }

    if (key === 'h' || key === 'H') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._togglePanelHidden();
      return;
    }

    if (key === ' ' || key === 'Spacebar' || key === 'Enter') {
      if (!plain) return;
      if (this._isButtonOrLinkTarget(e.target)) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._toggleTimer();
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._stepCard(key === 'ArrowRight' ? 1 : -1);
      return;
    }

    if (key === '1' || key === '2' || key === '3' || key === '4') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      const map = { '1': 'pretest', '2': 'a', '3': 'b', '4': 'c' };
      this._setCard(map[key]);
      return;
    }

    if (key === 'q' || key === 'Q') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._addError('s');
      return;
    }
    if (key === 'w' || key === 'W') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._addError('o');
      return;
    }
    if (key === 'e' || key === 'E') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._addError('a');
      return;
    }
    if (key === 'r' || key === 'R') {
      if (!plain) return;
      e.preventDefault();
      stopClaimedKey(e);
      this._addError('t');
      return;
    }
    if (key === 'z' || key === 'Z' || key === 'Backspace') {
      if (!plain) return;
      if (this._isButtonOrLinkTarget(e.target) && key === 'Backspace') return;
      e.preventDefault();
      stopClaimedKey(e);
      this._undoError();
      return;
    }
    // Lưu ý: phím lưu EMR toàn cục do setupUnifiedSaveShortcut() ở main.js xử lý.
  },

  render() {
    if (typeof document === 'undefined') return;
    const board = byId('display-board');
    if (!board) return;

    try { window.universalInput?.suspend(); } catch (_err) { /* ignore */ }

    this._syncSession();

    if (!this._boundKeydown) {
      this._boundKeydown = this._onKeydown.bind(this);
      window.addEventListener('keydown', this._boundKeydown, true);
    }
    if (!this._boundResize) {
      this._boundResize = () => {
        this._applyDigitSize();
      };
      window.addEventListener('resize', this._boundResize);
    }
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => {
        this._sessionKey = null;
        this._syncSession(true);
        this._renderStage();
        this._refreshView();
        publishMirror();
      };
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
    if (!this._sessionEndedHandler) {
      this._sessionEndedHandler = () => {
        this._sessionKey = null;
        this._resetAllState({ newSeed: true, ageBand: 'none' });
        this._renderStage();
        this._refreshView();
        publishMirror();
      };
      document.addEventListener('exam:session-ended', this._sessionEndedHandler);
    }

    if (byId('dem-root')) {
      this._renderStage();
      this._refreshView();
      return;
    }

    this._initDOM();
  },

  cleanup() {
    const doc = getDoc();
    if (this._boundKeydown && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._boundKeydown, true);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
    }
    if (doc && typeof doc.removeEventListener === 'function') {
      if (this._sessionStartedHandler) {
        doc.removeEventListener('exam:session-started', this._sessionStartedHandler);
      }
      if (this._sessionEndedHandler) {
        doc.removeEventListener('exam:session-ended', this._sessionEndedHandler);
      }
    }
    const root = byId('dem-root');
    if (root && typeof root.removeEventListener === 'function') {
      if (this._rootClickHandler) root.removeEventListener('click', this._rootClickHandler);
      if (this._rootChangeHandler) root.removeEventListener('change', this._rootChangeHandler);
    }
    this._stopTicking();
    this._boundKeydown = null;
    this._boundResize = null;
    this._sessionStartedHandler = null;
    this._sessionEndedHandler = null;
    this._rootClickHandler = null;
    this._rootChangeHandler = null;
    this._sessionKey = null;

    this._setChromeHidden(false);
    if (root) root.classList.remove('is-testing');

    this._timer = { running: false, startedAt: 0, displaySec: 0 };
    this._card = 'pretest';
    this._panelHidden = false;
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._statusTone = '';
    this._confirmOpen = false;
    this._errorHistory = { a: [], b: [], c: [] };
    const prevFont = this._state && this._state.fontScale;
    this._state = getModel().emptyDemState({ fontScale: prevFont || 'normal' });
    this._matrix = null;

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

export default oculomotorDemModule;
export { oculomotorDemModule };
