/**
 * retina_ishihara.js — Sàng lọc Sắc giác Giả đồng màu (kiểu Ishihara) v2
 * =======================================================================
 *
 * id: 'retina-ishihara', label: 'Ishihara Test'
 *
 * Đợt 1: chấm điểm + EMR + offline + preset 14/24.
 * Đợt 2 (hoãn): preset Nhi khoa + bảng Tritan.
 *
 * Không gọi universalInput.suspend() toàn cục — giữ tương thích phím/remote.
 */

import {
  ISHIHARA_PLATES_BY_ID,
  ISHIHARA_PRESETS,
  ISHIHARA_DEFAULT_PRESET,
  ISHIHARA_EYE_LABELS,
  ISHIHARA_DISCLAIMER,
  scoreIshiharaSession,
  assessIshiharaAsymmetry,
} from './ishihara_plates.js';
import { getValidPxPerMm } from '../js/calibration.js';
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

const ASSET_BASE = 'generated/ishihara_color_test/';
const DOC_URL = '/docs/ishihara_clinical_guide.html';

const VIEW_SLIDER = 'slider';
const VIEW_GRID = 'grid';

const TYPE_LABELS = {
  demo: 'Bảng mẫu',
  transformation: 'Chuyển dạng',
  vanishing: 'Biến mất',
  hidden: 'Số ẩn',
  diagnostic: 'Phân loại',
  tracing: 'Đường nối',
};

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isCorrectMark(mark) {
  return mark === 'correct' || mark === 'both';
}

const ishiharaTest = {
  id: 'retina-ishihara',
  label: 'Ishihara Test',
  customControls: false,

  // ----- Trạng thái -----
  _viewMode: VIEW_SLIDER,
  _presetId: ISHIHARA_DEFAULT_PRESET,
  _selectedEye: 'OD',
  _hints: false,
  _autoAdvance: true,
  _marksByEye: { OD: {}, OS: {}, OU: {} },
  _eyeResults: {},
  _savedKeys: new Set(),
  _order: null,
  _orderPreset: null,
  _renderToken: 0,
  _keydownHandler: null,
  _autoTimer: null,
  _tickTimer: null,
  _plateStartedAt: 0,
  _pid: null,
  _pxPerMm: 0,
  _unloadHandler: null,
  _resizeHandler: null,
  _saveWarning: '',

  // ============================================================
  //  Dữ liệu / preset
  // ============================================================

  /** Danh sách id của preset hiện tại (dùng cho main.js navigation). */
  get steps() {
    return this._currentPlates().map((p) => p.id);
  },

  _preset() {
    return ISHIHARA_PRESETS[this._presetId] || ISHIHARA_PRESETS[ISHIHARA_DEFAULT_PRESET];
  },

  _resetOrder() {
    this._order = this._preset().plateIds.slice();
    this._orderPreset = this._presetId;
  },

  _currentPlates() {
    if (!this._order || this._orderPreset !== this._presetId) this._resetOrder();
    return this._order.map((id) => ISHIHARA_PLATES_BY_ID[id]).filter(Boolean);
  },

  _currentIndex() {
    const st = window.__state;
    const n = this._currentPlates().length;
    const raw = st && Number.isFinite(Number(st.stepIndex)) ? Number(st.stepIndex) : 0;
    return clamp(raw, 0, Math.max(0, n - 1));
  },

  _currentPlate() {
    return this._currentPlates()[this._currentIndex()] || null;
  },

  _marks() {
    if (!this._marksByEye[this._selectedEye]) this._marksByEye[this._selectedEye] = {};
    return this._marksByEye[this._selectedEye];
  },

  _saveKey() {
    return `${this._selectedEye}|${this._presetId}`;
  },

  _isSavedForCurrent() {
    return this._savedKeys.has(this._saveKey());
  },

  // ============================================================
  //  Lifecycle
  // ============================================================

  render(index) {
    const token = ++this._renderToken;
    this._clearAutoTimer();
    this._clearTickTimer();

    const pid = (typeof localStorage !== 'undefined' && localStorage.getItem('currentPatientId')) || 'anonymous';
    if (this._pid !== pid) {
      this._pid = pid;
      this._marksByEye = { OD: {}, OS: {}, OU: {} };
      this._eyeResults = {};
      this._savedKeys = new Set();
      this._order = null;
      this._orderPreset = null;
      this._saveWarning = '';
    }

    const plates = this._currentPlates();
    if (!plates.length) return;

    const st = window.__state;
    const idx = clamp(Number.isFinite(Number(index)) ? Number(index) : 0, 0, plates.length - 1);
    if (st) {
      st.stepIndex = idx;
      st.steps = plates.map((p) => p.id);
    }

    this._pxPerMm = getValidPxPerMm() || 0;

    const board = document.getElementById('display-board');
    if (!board) return;
    board.innerHTML = this._buildHTML(idx);
    this._wire(token);
    this._wireImageErrors(token);
    if (this._viewMode === VIEW_SLIDER) this._startPlateTimer(token);
  },

  cleanup() {
    this._renderToken++;
    this._clearAutoTimer();
    this._clearTickTimer();
    if (this._keydownHandler) {
      document.removeEventListener('keydown', this._keydownHandler, true);
      this._keydownHandler = null;
    }
    if (this._unloadHandler) {
      window.removeEventListener('beforeunload', this._unloadHandler);
      this._unloadHandler = null;
    }
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
    this._plateStartedAt = 0;
  },

  randomize() {
    const plates = this._currentPlates();
    if (!plates.length) return;
    const ids = plates.map((p) => p.id);
    let first = ids[0];
    const demo = plates.find((p) => p.type === 'demo');
    if (demo) first = demo.id;
    const rest = ids.filter((id) => id !== first);
    shuffleInPlace(rest);
    this._order = [first, ...rest];
    this._orderPreset = this._presetId;
    const st = window.__state;
    const idx = st ? clamp(Number(st.stepIndex) || 0, 0, this._order.length - 1) : 0;
    if (st) {
      st.steps = this._order.slice();
      st.stepIndex = idx;
    }
    this.render(idx);
  },

  // ============================================================
  //  HTML
  // ============================================================

  _buildHTML(index) {
    const plates = this._currentPlates();
    const plate = plates[index];
    const rootClass = `ishihara-root is-${this._viewMode}`;

    return `
      <div class="${rootClass}" data-test="ishihara-root"
           data-view="${this._viewMode}" data-hints="${this._hints ? 'shown' : 'hidden'}"
           data-preset="${esc(this._presetId)}" data-eye="${esc(this._selectedEye)}">
        ${this._toolbarHTML(index, plates.length)}
        <div class="ishihara-stage" data-test="ishihara-stage">
          ${this._viewMode === VIEW_SLIDER ? this._sliderHTML(index, plate, plates.length) : this._gridHTML()}
        </div>
        <div class="ishihara-visual-warning">
          Đo ở ~75 cm · Tắt Night Shift / Lọc ánh sáng xanh · Mỗi bảng ≤ 3 giây
        </div>
        <div id="ishihara-score-panel" class="ishihara-score-panel vt-hud-bottom" data-test="ishihara-score-panel">
          <div class="ishihara-controls-row" data-test="ishihara-controls">
            ${this._controlsHTML()}
          </div>
          <div id="ishihara-score-body">
            ${this._scorePanelHTML()}
          </div>
        </div>
      </div>`;
  },

  /** HUD trên chuẩn (Pre-B9 B1): 1 hàng ngang màu nhạt, chỉ thông tin. */
  _toolbarHTML(index = 0, total = 1) {
    const preset = ISHIHARA_PRESETS[this._presetId] || ISHIHARA_PRESETS[ISHIHARA_DEFAULT_PRESET];
    return `
      <div class="ishihara-toolbar vt-hud vt-hud--top" data-test="ishihara-toolbar"
        role="group" aria-label="Thông số Ishihara">
        <div class="ishihara-toolbar-title vt-hud__title">
          <strong>Sàng lọc Sắc giác Giả đồng màu</strong>
          <span>(kiểu Ishihara)</span>
        </div>
        <span class="vt-hud__chip">
          <span class="vt-hud__label">Gói</span>
          <strong class="vt-hud__value" id="ishihara-preset-label">${esc(preset.label)}</strong>
        </span>
        <span class="vt-hud__chip">
          <span class="vt-hud__label">Mắt</span>
          <strong class="vt-hud__value" id="ishihara-eye-label">${esc(this._selectedEye)}</strong>
        </span>
        <span class="vt-hud__chip">
          <span class="vt-hud__label">Bảng</span>
          <strong class="vt-hud__value" id="ishihara-plate-label">${Math.min(index + 1, total)}/${total}</strong>
        </span>
      </div>`;
  },

  /** HUD dưới: điều khiển gọn + chấm điểm + link docs (persist khi chấm). */
  _controlsHTML() {
    const presetOptions = Object.values(ISHIHARA_PRESETS).map((p) =>
      `<option value="${esc(p.id)}"${p.id === this._presetId ? ' selected' : ''}>${esc(p.label)}</option>`
    ).join('');

    const eyeButtons = ['OD', 'OS', 'OU'].map((eye) =>
      `<button type="button" class="ishihara-eye-btn" data-eye="${eye}"
        aria-pressed="${this._selectedEye === eye ? 'true' : 'false'}">${eye}</button>`
    ).join('');

    return `
        <label class="ishihara-field" for="ishihara-preset">Gói
          <select id="ishihara-preset" class="vt-select" data-test="ishihara-preset">${presetOptions}</select>
        </label>
        <div class="ishihara-eye-group vt-segmented" role="group" aria-label="Chọn mắt đo">${eyeButtons}</div>
        <button type="button" class="ishihara-tool-btn" id="ishihara-view-toggle"
          data-test="ishihara-view-toggle">${this._viewMode === VIEW_SLIDER ? 'Lưới' : 'Từng bảng'}</button>
        <button type="button" class="ishihara-tool-btn" id="ishihara-hints-toggle"
          data-test="ishihara-hints-toggle" data-hints="${this._hints ? 'shown' : 'hidden'}"
          aria-pressed="${this._hints ? 'true' : 'false'}">👁 ${this._hints ? 'Ẩn gợi ý' : 'Hiện gợi ý'}</button>
        ${renderVtDocsLink({
          href: VT_DOCS_HREF.ishihara || DOC_URL,
          label: '📖 Tài liệu',
          testId: 'ishihara-doc-link',
          className: 'ishihara-tool-btn',
        })}
        <a class="ishihara-tool-btn" href="#" data-test="ishihara-d15-link"
          title="Chuyển sang Farnsworth–Munsell D-15">Mở D-15 →</a>`;
  },

  _discPx() {
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1200;
    const max = Math.min(vh * 0.62, vw * 0.88, 560);
    const fallback = Math.min(vh * 0.60, vw * 0.88, 480);
    const preferred = this._pxPerMm > 0 ? 100 * this._pxPerMm : fallback;
    return Math.round(clamp(preferred, 240, Math.max(240, max)));
  },

  _sliderHTML(index, plate, total) {
    const px = this._discPx();
    return `
      <div class="ishihara-slider" data-test="ishihara-slider">
        <figure class="ishihara-figure ishihara-slider-figure" data-plate-id="${esc(plate.id)}">
          <img src="${ASSET_BASE}${esc(plate.file)}" alt="Bảng ${plate.plateNo}"
               class="ishihara-img ishihara-slider-img" data-test="ishihara-slider-img"
               width="${px}" height="${px}" loading="eager" decoding="async"
               style="width:${px}px;height:${px}px;max-width:none;max-height:none;">
          <figcaption class="ishihara-caption">Bảng ${plate.plateNo}</figcaption>
        </figure>
        <div class="ishihara-slider-nav">
          <button type="button" class="ishihara-nav-btn" id="ishiharaPrevBtn"
            ${index === 0 ? 'disabled' : ''}>← Trước</button>
          <span class="ishihara-counter" data-test="ishihara-counter">${index + 1} / ${total}</span>
          <button type="button" class="ishihara-nav-btn" id="ishiharaNextBtn"
            ${index === total - 1 ? 'disabled' : ''}>Sau →</button>
        </div>
      </div>`;
  },

  _gridHTML() {
    const plates = this._currentPlates();
    const marks = this._marks();
    const figures = plates.map((p) => {
      const mark = marks[p.id];
      const status = !mark ? 'is-unmarked' : (isCorrectMark(mark) ? 'is-correct' : 'is-wrong');
      return `
        <figure class="ishihara-figure ${status}" data-plate-id="${esc(p.id)}"
          tabindex="0" role="button" aria-label="Bảng ${p.plateNo}">
          <img src="${ASSET_BASE}${esc(p.file)}" alt="Bảng ${p.plateNo}"
               class="ishihara-img" loading="eager" decoding="async">
          <figcaption class="ishihara-caption">Bảng ${p.plateNo}</figcaption>
        </figure>`;
    }).join('');
    return `<div class="ishihara-grid" data-test="ishihara-grid">${figures}</div>`;
  },

  _optionHintLabel(plate, option) {
    const code = option.code;
    if (plate.type === 'diagnostic') {
      if (code === 'both') return `${plate.normal} (Đủ 2 số)`;
      if (code === 'protan') return `${plate.protan} (Protan)`;
      if (code === 'deutan') return `${plate.deutan} (Deutan)`;
      return option.hintLabel || option.label;
    }
    if (plate.type === 'hidden') {
      if (code === 'correct') return 'Không thấy số (Đúng)';
      if (code === 'rg') return `Đọc được ${plate.rgDeficient} (nghi Đỏ-Lục)`;
      return option.hintLabel || option.label;
    }
    if (plate.type === 'tracing') return option.hintLabel || option.label;
    if (code === 'correct') return `${plate.normal} (Đúng)`;
    if (code === 'rg' && plate.rgDeficient && plate.rgDeficient !== 'none' && plate.rgDeficient !== plate.normal) {
      return `${plate.rgDeficient} (Nhầm Đỏ-Lục)`;
    }
    return option.hintLabel || option.label;
  },

  _scorePanelHTML() {
    const plate = this._currentPlate();
    if (!plate) return '';
    const marks = this._marks();
    const result = scoreIshiharaSession({ presetId: this._presetId, marks });
    const markedCount = this._currentPlates().filter((p) => marks[p.id] != null).length;
    const total = this._currentPlates().length;
    const pct = total ? Math.round((markedCount / total) * 100) : 0;
    const mark = marks[plate.id];

    const options = plate.options.map((o, i) => {
      const label = this._hints ? this._optionHintLabel(plate, o) : o.label;
      const active = mark === o.code ? ' is-active' : '';
      return `<button type="button" class="ishihara-score-btn${active}" data-code="${esc(o.code)}"
        data-test="ishihara-score-${esc(o.code)}" aria-pressed="${mark === o.code ? 'true' : 'false'}">
        <span class="ishihara-key">[${i + 1}]</span> ${esc(label)}</button>`;
    }).join('');

    const saved = this._isSavedForCurrent();
    const noExam = typeof window !== 'undefined' && !window.__currentExam;
    const asym = this._asymmetry();
    const demoWarning = result.demoWarning;
    const wrongRows = (result.wrongPlates || []).map((w) =>
      `<tr><td>Bảng ${esc(w.plateNo)}</td><td>${esc(w.label)}</td></tr>`
    ).join('');
    const savedResultHtml = saved ? `
      <section class="ishihara-saved-result" data-test="ishihara-saved-result" aria-label="Kết quả đã lưu">
        <div class="ishihara-saved-result__head">
          <strong>Kết quả đã lưu · ${esc(ISHIHARA_EYE_LABELS[this._selectedEye] || this._selectedEye)}</strong>
          <span class="vt-hud__badge" data-test="ishihara-saved-classification">${esc(result.classificationLabel)}</span>
        </div>
        <div class="ishihara-saved-result__grid">
          <div class="ishihara-saved-result__cell">
            <span class="vt-hud__label">Điểm sàng lọc</span>
            <strong data-test="ishihara-saved-score">${result.screenCorrect}/${result.screenTotal}</strong>
          </div>
          <div class="ishihara-saved-result__cell">
            <span class="vt-hud__label">Phân loại</span>
            <strong data-test="ishihara-saved-class">${esc(result.classificationLabel)}</strong>
          </div>
          <div class="ishihara-saved-result__cell">
            <span class="vt-hud__label">Trục gợi ý</span>
            <strong data-test="ishihara-saved-axis">${esc(result.axisLabel)}</strong>
          </div>
        </div>
        <div class="ishihara-saved-result__wrong">
          <span class="vt-hud__label">Bảng sai</span>
          <table class="ishihara-wrong-table" data-test="ishihara-saved-wrong-table">
            <thead><tr><th>Bảng</th><th>Ghi nhận</th></tr></thead>
            <tbody>${wrongRows || '<tr><td colspan="2">Không có bảng sai</td></tr>'}</tbody>
          </table>
        </div>
      </section>` : '';

    return `
      <div class="ishihara-score-head">
        <div class="ishihara-progress" data-test="ishihara-progress">
          Đã chấm: <strong>${markedCount}/${total}</strong>
          · Đúng sàng lọc: <strong data-test="ishihara-screen-score">${result.screenCorrect}/${result.screenTotal}</strong>
        </div>
        <div class="ishihara-timer" id="ishihara-timer" data-test="ishihara-timer">0.0 s</div>
      </div>
      <div class="ishihara-progressbar"><span style="width:${pct}%"></span></div>
      <div class="ishihara-score-actions">${options}</div>
      <div class="ishihara-score-meta">
        <label class="ishihara-auto-label">
          <input type="checkbox" id="ishihara-auto-advance" ${this._autoAdvance ? 'checked' : ''}>
          Tự chuyển bảng sau 250 ms
        </label>
        <button type="button" class="vt-btn vt-btn--save ishihara-save-btn" id="ishihara-save-btn"
          data-test="ishihara-save-btn" ${saved ? 'disabled' : ''}><span data-vt-save-label>${saved ? 'Đã lưu ✓' : '💾 Lưu kết quả'}</span></button>
      </div>
      ${noExam ? `
        <div class="ishihara-no-session" id="ishihara-no-session" data-test="ishihara-no-session">
          ${renderNoSessionBanner({
            message: 'Chưa mở phiên khám — kết quả chưa được lưu.',
            startButtonId: 'ishihara-start-exam-btn',
            startButtonTestId: 'ishihara-start-exam',
          })}
        </div>` : ''}
      ${this._saveWarning ? `
        <div class="vt-banner vt-banner--warning ishihara-save-warning" id="ishihara-save-warning"
          data-test="ishihara-save-warning" role="alert">${esc(this._saveWarning)}</div>` : ''}
      <div class="ishihara-demo-warning" id="ishihara-demo-warning" ${demoWarning ? '' : 'hidden'}>
        ${esc(demoWarning)}
      </div>
      <div class="ishihara-asymmetry-warning" id="ishihara-asymmetry-warning" ${asym ? '' : 'hidden'}>
        ${esc(asym ? asym.warning : '')}
      </div>
      ${savedResultHtml}
      <div class="ishihara-score-note">
        ${esc(result.complete ? result.classificationLabel : `Chấm đủ ${result.screenTotal} bảng sàng lọc để phân loại.`)}
        · ${esc(ISHIHARA_DISCLAIMER)}
      </div>`;
  },

  // ============================================================
  //  Wiring
  // ============================================================

  _wire(token) {
    const root = document.querySelector('[data-test="ishihara-root"]');
    if (!root) return;

    // Toolbar
    document.getElementById('ishihara-preset')?.addEventListener('change', (e) => {
      const next = e.target.value;
      if (!ISHIHARA_PRESETS[next] || next === this._presetId) return;
      this._presetId = next;
      this._saveWarning = '';
      this._resetOrder();
      const st = window.__state;
      if (st) {
        st.steps = this.steps;
        st.stepIndex = 0;
      }
      this.render(0);
    });

    root.querySelectorAll('.ishihara-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eye = btn.dataset.eye;
        if (!ISHIHARA_EYE_LABELS[eye] || eye === this._selectedEye) return;
        this._selectedEye = eye;
        this._saveWarning = '';
        // Không reset marks của mắt khác; mỗi mắt có bộ điểm riêng.
        this._refreshUI();
      });
    });

    document.getElementById('ishihara-view-toggle')?.addEventListener('click', () => {
      const idx = this._currentIndex();
      this._viewMode = this._viewMode === VIEW_SLIDER ? VIEW_GRID : VIEW_SLIDER;
      this.render(idx);
    });

    document.getElementById('ishihara-hints-toggle')?.addEventListener('click', () => this._toggleHints());

    root.querySelector('[data-test="ishihara-d15-link"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelector('[data-test="color-vision-d15"]')?.click();
    });

    // Slider nav
    document.getElementById('ishiharaPrevBtn')?.addEventListener('click', () => this._go(-1));
    document.getElementById('ishiharaNextBtn')?.addEventListener('click', () => this._go(1));

    // Grid: click đĩa → mở đúng đĩa ở Slider
    const grid = root.querySelector('[data-test="ishihara-grid"]');
    if (grid) {
      grid.addEventListener('click', (e) => {
        const fig = e.target.closest('.ishihara-figure[data-plate-id]');
        if (!fig) return;
        const idx = this._currentPlates().findIndex((p) => p.id === fig.dataset.plateId);
        if (idx < 0) return;
        const st = window.__state;
        if (st) st.stepIndex = idx;
        this._viewMode = VIEW_SLIDER;
        this.render(idx);
      });
    }

    this._wireScorePanel();

    // Phím tắt chấm nhanh (listener riêng, capture để không bị UniversalInput nuốt)
    if (!this._keydownHandler) {
      this._keydownHandler = (e) => this._onKeyDown(e);
      document.addEventListener('keydown', this._keydownHandler, true);
    }

    // Cập nhật đường kính đĩa khi đổi kích thước cửa sổ / xoay màn hình.
    if (!this._resizeHandler) {
      this._resizeHandler = () => this._onResize();
      window.addEventListener('resize', this._resizeHandler, { passive: true });
    }

    // Dọn timer khi rời trang (an toàn nếu cleanup không được gọi)
    if (!this._unloadHandler) {
      this._unloadHandler = () => this.cleanup();
      window.addEventListener('beforeunload', this._unloadHandler, { once: true });
    }

    void token;
  },

  _wireScorePanel() {
    const panel = document.getElementById('ishihara-score-panel');
    if (!panel) return;

    panel.querySelectorAll('.ishihara-score-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.blur();
        this._setMark(btn.dataset.code);
      });
    });

    document.getElementById('ishihara-save-btn')?.addEventListener('click', () => {
      this._saveToEmr();
    });

    document.getElementById('ishihara-start-exam-btn')?.addEventListener('click', () => {
      document.getElementById('start-exam-btn')?.click();
    });

    document.getElementById('ishihara-auto-advance')?.addEventListener('change', (e) => {
      this._autoAdvance = !!e.target.checked;
    });

    const saveBtn = document.getElementById('ishihara-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._isSavedForCurrent() ? 'saved' : 'idle', {
        idleLabel: '💾 Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
      });
    }
  },

  _onResize() {
    if (typeof window === 'undefined' || window.__state?.currentTest !== this.id) return;
    if (this._viewMode !== VIEW_SLIDER) return;
    const px = this._discPx();
    const img = document.querySelector('[data-test="ishihara-slider-img"]');
    if (!img) return;
    img.style.width = `${px}px`;
    img.style.height = `${px}px`;
    img.setAttribute('width', String(px));
    img.setAttribute('height', String(px));
  },

  _hasOpenModal() {
    const sel = '.exam-modal, .modal-optimized, .global-dialog-overlay, .cc-modal-overlay, ' +
      '.calib-modal-overlay, .remote-modal-overlay, .okn-warning-overlay, .vt-dialog-overlay, .custom-modal';
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      if (!el || el.hidden) continue;
      if (el.getClientRects().length === 0) continue;
      const cs = getComputedStyle(el);
      // Không loại theo opacity: modal vừa mở có animation fadeIn bắt đầu
      // từ opacity 0 nhưng vẫn đang hiển thị và phải chặn phím tắt.
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      return true;
    }
    return false;
  },

  _wireImageErrors(token) {
    document.querySelectorAll('img.ishihara-img').forEach((img) => {
      const showError = () => {
        if (token !== this._renderToken) return;
        const fig = img.closest('.ishihara-figure');
        if (!fig || fig.querySelector('.ishihara-img-error-note')) return;
        img.setAttribute('aria-hidden', 'true');
        img.style.display = 'none';
        const note = document.createElement('div');
        note.className = 'ishihara-img-error-note';
        note.dataset.test = 'ishihara-img-error';
        note.textContent = '⚠️ Không tải được hình';
        note.title = img.getAttribute('src') || '';
        fig.insertBefore(note, fig.firstChild);
      };
      img.addEventListener('error', showError, { once: true });
      if (img.complete && img.naturalWidth === 0) showError();
    });
  },

  // ============================================================
  //  Điều khiển / chấm điểm
  // ============================================================

  _go(delta) {
    const plates = this._currentPlates();
    const idx = clamp(this._currentIndex() + delta, 0, plates.length - 1);
    const st = window.__state;
    if (st) st.stepIndex = idx;
    this.render(idx);
  },

  _setMark(code) {
    const plate = this._currentPlate();
    if (!plate) return;
    if (!plate.options.some((o) => o.code === code)) return;
    const marks = this._marks();
    marks[plate.id] = code;
    this._saveWarning = '';
    this._savedKeys.delete(this._saveKey());
    this._refreshUI();
    this._updateGridStatus();

    if (this._autoAdvance && this._viewMode === VIEW_SLIDER) {
      const plates = this._currentPlates();
      const idx = this._currentIndex();
      if (idx < plates.length - 1) {
        this._clearAutoTimer();
        const token = this._renderToken;
        this._autoTimer = setTimeout(() => {
          if (token !== this._renderToken) return;
          if (window.__state?.currentTest !== this.id) return;
          this._go(1);
        }, 250);
      }
    }
  },

  _toggleHints() {
    this._hints = !this._hints;
    const root = document.querySelector('[data-test="ishihara-root"]');
    if (root) root.dataset.hints = this._hints ? 'shown' : 'hidden';
    const btn = document.getElementById('ishihara-hints-toggle');
    if (btn) {
      btn.dataset.hints = this._hints ? 'shown' : 'hidden';
      btn.setAttribute('aria-pressed', this._hints ? 'true' : 'false');
      btn.textContent = `👁 ${this._hints ? 'Ẩn gợi ý' : 'Hiện gợi ý'}`;
    }
    this._refreshPanel();
  },

  _onKeyDown(e) {
    if (typeof window === 'undefined' || window.__state?.currentTest !== this.id) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    // Không chấm/lưu khi đang mở modal (bắt đầu khám, cài đặt, remote...).
    // Phải rà TẤT CẢ modal: querySelector có thể trả modal ẩn đầu tiên.
    if (this._hasOpenModal()) return;

    const key = String(e.key || '').toLowerCase();
    if (key === 'h') {
      e.preventDefault();
      e.stopPropagation();
      this._toggleHints();
      return;
    }
    // Phím S lưu do handler thống nhất của main.js đảm nhiệm (tránh bắn đúp).
    if (key === '1' || key === '2' || key === '3' || key === '4') {
      const plate = this._currentPlate();
      if (!plate) return;
      const opt = plate.options[parseInt(key, 10) - 1];
      if (!opt) return;
      e.preventDefault();
      e.stopPropagation();
      this._setMark(opt.code);
    }
  },

  _refreshUI() {
    this._refreshToolbar();
    this._refreshPanel();
    this._updateGridStatus();
  },

  _refreshToolbar() {
    document.querySelectorAll('.ishihara-eye-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.eye === this._selectedEye ? 'true' : 'false');
    });
    const root = document.querySelector('[data-test="ishihara-root"]');
    if (root) root.dataset.eye = this._selectedEye;
    const sel = document.getElementById('ishihara-preset');
    if (sel) sel.value = this._presetId;
    const presetLabel = document.getElementById('ishihara-preset-label');
    if (presetLabel) {
      const preset = ISHIHARA_PRESETS[this._presetId] || ISHIHARA_PRESETS[ISHIHARA_DEFAULT_PRESET];
      presetLabel.textContent = preset.label;
    }
    const eyeLabel = document.getElementById('ishihara-eye-label');
    if (eyeLabel) eyeLabel.textContent = this._selectedEye;
    const plateLabel = document.getElementById('ishihara-plate-label');
    if (plateLabel) {
      const plates = this._currentPlates();
      plateLabel.textContent = `${Math.min(this._currentIndex() + 1, plates.length)}/${plates.length}`;
    }
    const hints = document.getElementById('ishihara-hints-toggle');
    if (hints) {
      hints.dataset.hints = this._hints ? 'shown' : 'hidden';
      hints.setAttribute('aria-pressed', this._hints ? 'true' : 'false');
      hints.textContent = `👁 ${this._hints ? 'Ẩn gợi ý' : 'Hiện gợi ý'}`;
    }
  },

  _refreshPanel() {
    const panel = document.getElementById('ishihara-score-panel');
    if (!panel) return;
    const body = document.getElementById('ishihara-score-body') || panel;
    body.innerHTML = this._scorePanelHTML();
    this._wireScorePanel();
    const timer = document.getElementById('ishihara-timer');
    if (timer && this._viewMode === VIEW_SLIDER) this._updateTimerLabel();
  },

  _updateGridStatus() {
    const grid = document.querySelector('[data-test="ishihara-grid"]');
    if (!grid) return;
    const marks = this._marks();
    grid.querySelectorAll('.ishihara-figure[data-plate-id]').forEach((fig) => {
      const mark = marks[fig.dataset.plateId];
      fig.classList.remove('is-correct', 'is-wrong', 'is-unmarked');
      fig.classList.add(!mark ? 'is-unmarked' : (isCorrectMark(mark) ? 'is-correct' : 'is-wrong'));
    });
  },

  _asymmetry() {
    const od = this._eyeResults.OD;
    const os = this._eyeResults.OS;
    return assessIshiharaAsymmetry(od, os);
  },

  // ============================================================
  //  Timer
  // ============================================================

  _clearAutoTimer() {
    if (this._autoTimer) {
      clearTimeout(this._autoTimer);
      this._autoTimer = null;
    }
  },

  _clearTickTimer() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
  },

  _startPlateTimer(token) {
    this._clearTickTimer();
    this._plateStartedAt = Date.now();
    this._updateTimerLabel();
    this._tickTimer = setInterval(() => {
      if (token !== this._renderToken) return;
      this._updateTimerLabel();
    }, 200);
  },

  _updateTimerLabel() {
    const el = document.getElementById('ishihara-timer');
    if (!el) return;
    const sec = Math.max(0, (Date.now() - this._plateStartedAt) / 1000);
    el.textContent = `${sec.toFixed(1)} s`;
    el.classList.toggle('is-over', sec > 3);
  },

  // ============================================================
  //  EMR
  // ============================================================

  _saveToEmr() {
    if (!window.__currentExam) {
      const box = document.getElementById('ishihara-no-session');
      if (box) {
        box.hidden = false;
        box.classList.add('is-attention');
        box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }
    if (this._isSavedForCurrent()) return;

    const plate = this._currentPlate();
    if (!plate) return;
    const marks = this._marks();
    const result = scoreIshiharaSession({ presetId: this._presetId, marks });
    if (!result.complete) {
      // Chưa chấm đủ: vẫn cho lưu nhưng cảnh báo rõ — không giả bình thường.
      this._saveWarning = `⚠️ Chưa chấm đủ bảng: ${result.screenAnswered}/${result.screenTotal} bảng sàng lọc. Kết quả sẽ được ghi nhận là "chưa chấm đủ".`;
    } else {
      this._saveWarning = '';
    }

    const currentSummary = {
      eye: this._selectedEye,
      presetId: this._presetId,
      screenCorrect: result.screenCorrect,
      screenTotal: result.screenTotal,
      classification: result.classification,
      classificationLabel: result.classificationLabel,
      axis: result.axis,
      axisLabel: result.axisLabel,
      demoOk: result.demoOk,
    };
    const prospectiveOD = this._selectedEye === 'OD' ? currentSummary : this._eyeResults.OD;
    const prospectiveOS = this._selectedEye === 'OS' ? currentSummary : this._eyeResults.OS;
    const asym = assessIshiharaAsymmetry(prospectiveOD, prospectiveOS);
    const summaryText = asym ? `${result.summary} ${asym.warning}` : result.summary;

    const metrics = {
      'Mắt đo': ISHIHARA_EYE_LABELS[this._selectedEye] || this._selectedEye,
      'Bộ bảng': result.presetLabel,
      'Bảng mẫu (Demo 12)': result.demoOk ? 'Đạt' : '⚠️ Không đạt',
      'Điểm sàng lọc': `${result.screenCorrect}/${result.screenTotal}`,
      'Phân loại trục (gợi ý)': result.axisLabel,
      'Các bảng sai': result.wrongText,
      'Nhận định': summaryText,
      'Lưu ý': 'Sàng lọc trên màn hình — không thay thế sách in chuẩn / Anomaloscope',
    };

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        test_type: 'Ishihara Color Test',
        eye: this._selectedEye,
        clinical_metrics: metrics,
      },
      bubbles: true,
    }));

    this._savedKeys.add(this._saveKey());
    this._eyeResults[this._selectedEye] = {
      ...currentSummary,
      presetLabel: result.presetLabel,
      savedAt: Date.now(),
    };

    this._refreshPanel();
  },
};

export default ishiharaTest;
export { ishiharaTest };
