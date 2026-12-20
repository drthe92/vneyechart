/**
 * remote_ui.js — Giao diện điện thoại Remote v3 (mobile-first 390×844).
 *
 * - Bottom Sheet chọn bài: 27 bài Khám / 6 nhóm + "Tất cả" (remote_catalog.js).
 * - Generic View Engine: render từ mirror.generic (metrics, eyes, nav, shuffle,
 *   dpad, choices, actions, save, note) — fallback cho mọi bài chưa có view riêng.
 * - 3 view chuyên biệt: etdrs, va (bảng thị lực), m1 (Hứng hạt).
 * - OKN: bắt đầu kích thích từ Remote luôn phải xác nhận cảnh báo động kinh
 *   nhạy sáng (không bỏ qua cảnh báo an toàn).
 */

import {
  REMOTE_TEST_GROUPS, REMOTE_TEST_CATALOG, getRemoteTest,
} from './remote_catalog.js';
import {
  REMOTE_COMMANDS, ETDRS_TEST_ID, ETDRS_ROW_TOTAL, M1_TEST_ID, VA_CHART_TEST_IDS,
} from './remote_protocol.js';

const ALL_GROUP = Object.freeze({ id: 'all', label: 'Tất cả' });
const PICKER_GROUPS = Object.freeze([ALL_GROUP, ...REMOTE_TEST_GROUPS]);
const IDS = {
  prev: 'remote-prev',
  next: 'remote-next',
  shuffle: 'remote-shuffle',
  optotype: 'remote-optotype',
  layout: 'remote-layout',
  save: 'remote-save',
};

function el(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeTone(tone) {
  return ['default', 'primary', 'secondary', 'danger', 'success'].includes(tone)
    ? tone : 'default';
}

/** Chọn view theo testId/mirror; mọi bài lạ rơi về generic (không bao giờ trắng). */
export function classifyRemoteView(mirror) {
  const m = mirror || {};
  const testId = m.testId || '';
  if (testId === M1_TEST_ID) return 'm1';
  if (VA_CHART_TEST_IDS.includes(testId)) return 'va';
  if (testId === ETDRS_TEST_ID) return 'etdrs';
  if (m.view === 'etdrs' && Array.isArray(m.letters)) return 'etdrs';
  return 'generic';
}

/** Có phải hành động "Bắt đầu chạy OKN" (cần xác nhận cảnh báo an toàn)? */
export function isOknStartAction(mirror, action) {
  const m = mirror || {};
  if (m.testId !== 'neuro-okn' || !action) return false;
  const name = String(action.name || '').toLowerCase();
  const label = String(action.label || '').toLowerCase();
  const value = String(action.value == null ? '' : action.value).toLowerCase();
  const nonStart = /pause|resume|stop|reset|mode|eye|dir|speed|cpd|freq|save|conclusion|blank|set|toggle_step/;
  if (/^(start|run|begin|play|start_stimulus|start_test)$/.test(name)) return true;
  if (/^(start|run|begin|play)/.test(value)) return true;
  if (/bắt đầu|chạy/.test(label) && !/tạm dừng|tiếp tục|dừng|lại/.test(label)) return true;
  if (nonStart.test(name) && !/start/.test(name)) return false;
  return false;
}

export class RemoteUI {
  /**
   * @param {{onCommand?: Function, onDisconnect?: Function}} opts
   */
  constructor(opts = {}) {
    this.onCommand = typeof opts.onCommand === 'function' ? opts.onCommand : () => {};
    this.onDisconnect = typeof opts.onDisconnect === 'function' ? opts.onDisconnect : () => {};
    this._wired = false;
    this._pickerOpen = false;
    this._activeGroup = 'all';
    this._mirror = {};
    this._state = { locked: false, canSend: false, pendingSeq: 0, waitingHost: true, channel: {} };
    this._lastTestId = null;
    this._lastResultSeq = 0;
    this._pendingOknAction = null;
  }

  init() {
    if (this._wired) return this;
    this._wired = true;
    this._renderPicker();
    this._wire();
    return this;
  }

  // ================================================================
  //  Wire sự kiện (event delegation)
  // ================================================================
  _wire() {
    el('remote-close')?.addEventListener('click', () => this.onDisconnect());

    // Picker bottom sheet
    el('remote-picker-btn')?.addEventListener('click', () => this._togglePicker());
    el('remote-picker-close')?.addEventListener('click', () => this._closePicker());
    el('remote-picker-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this._closePicker();
    });
    el('remote-picker-tabs')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-group]') : null;
      if (!btn) return;
      this._activeGroup = btn.dataset.group || 'all';
      this._renderPicker();
    });
    el('remote-picker-list')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-test-id]') : null;
      if (!btn || btn.disabled) return;
      const testId = btn.dataset.testId;
      if (!testId) return;
      this._closePicker();
      this._emit(REMOTE_COMMANDS.SELECT_TEST, { testId });
    });

    // Điều hướng chung (ETDRS / VA)
    el('remote-prev')?.addEventListener('click', () => this._emit(REMOTE_COMMANDS.PREV, {}));
    el('remote-next')?.addEventListener('click', () => this._emit(REMOTE_COMMANDS.NEXT, {}));
    el('remote-shuffle')?.addEventListener('click', () => this._emit(REMOTE_COMMANDS.SHUFFLE, {}));
    el('remote-optotype')?.addEventListener('click', () => {
      const m = this._mirror || {};
      if (!VA_CHART_TEST_IDS.includes(m.testId)) return;
      this._emit(REMOTE_COMMANDS.SET_OPTOTYPE, {});
    });
    el('remote-layout')?.addEventListener('click', () => {
      this._emit(REMOTE_COMMANDS.ACTION, { action: 'toggle_layout' });
    });
    el('remote-save')?.addEventListener('click', () => {
      const m = this._mirror || {};
      if (m.correctCount === null || m.correctCount === undefined || m.saved) return;
      this._emit(REMOTE_COMMANDS.SAVE, {});
    });

    // ETDRS: chấm chữ + chấm nhanh
    el('mirror-letters')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-letter-index]') : null;
      if (!btn || btn.disabled) return;
      this._emit(REMOTE_COMMANDS.LETTER_TOGGLE, { index: Number(btn.dataset.letterIndex) });
    });
    el('quick-score')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-correct]') : null;
      if (!btn || btn.disabled) return;
      this._emit(REMOTE_COMMANDS.SCORE_SET, { correct: Number(btn.dataset.correct) });
    });

    // Mắt / kính (ETDRS + VA)
    el('eye-seg')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-eye]') : null;
      if (!btn || btn.disabled) return;
      this._emit(REMOTE_COMMANDS.SET_EYE, { eye: btn.dataset.eye });
    });
    el('lens-seg')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-lens]') : null;
      if (!btn || btn.disabled) return;
      this._emit(REMOTE_COMMANDS.SET_LENS, { lens: btn.dataset.lens });
    });

    // M1
    el('m1-pause')?.addEventListener('click', () => this._emit(REMOTE_COMMANDS.PAUSE, {}));
    el('m1-mute')?.addEventListener('click', () => this._emit(REMOTE_COMMANDS.MUTE, {}));
    el('m1-stop')?.addEventListener('click', () => {
      if (!this._state.canSend || this._state.locked) return;
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = false;
    });
    el('m1-stop-cancel')?.addEventListener('click', () => {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
    });
    el('m1-stop-confirm')?.addEventListener('click', () => {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
      this._emit(REMOTE_COMMANDS.STOP_AND_SAVE, {});
    });

    // Generic View Engine (delegation trong #generic-view)
    el('generic-view')?.addEventListener('click', (e) => this._onGenericClick(e));

    // OKN warning confirmation
    const oknCheck = el('okn-confirm-check');
    oknCheck?.addEventListener('change', () => {
      const startBtn = el('okn-confirm-start');
      if (startBtn) startBtn.disabled = !oknCheck.checked;
    });
    el('okn-confirm-cancel')?.addEventListener('click', () => this._closeOknConfirm());
    el('okn-confirm-start')?.addEventListener('click', () => this._confirmOknStart());

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (this._pickerOpen) this._closePicker();
        else if (this._pendingOknAction) this._closeOknConfirm();
      });
    }
  }

  _emit(type, payload) {
    if (this._state.locked || !this._state.canSend) return;
    this.onCommand(type, payload || {});
  }

  _onGenericClick(e) {
    if (this._state.locked || !this._state.canSend) return;
    const target = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!target || target.disabled) return;
    const m = this._mirror || {};

    if (target.dataset.genericEye) {
      this._emit(REMOTE_COMMANDS.SET_EYE, { eye: target.dataset.genericEye });
      return;
    }
    if (target.dataset.genericNav) {
      const dir = target.dataset.genericNav;
      if (dir === 'prev') this._emit(REMOTE_COMMANDS.PREV, {});
      else if (dir === 'next') this._emit(REMOTE_COMMANDS.NEXT, {});
      else if (dir === 'shuffle') this._emit(REMOTE_COMMANDS.SHUFFLE, {});
      return;
    }
    if (target.dataset.dpadDir) {
      this._emit(REMOTE_COMMANDS.DPAD, { dir: target.dataset.dpadDir });
      return;
    }
    if (target.dataset.choiceIndex != null && target.dataset.choiceIndex !== '') {
      const idx = Number(target.dataset.choiceIndex);
      const choice = Array.isArray(m.choices) ? m.choices[idx] : null;
      if (!choice) return;
      const name = choice.action ? String(choice.action) : 'choice';
      const payload = { action: name };
      const value = choice.value !== undefined && choice.value !== null ? choice.value : choice.id;
      if (value !== undefined && value !== null) payload.value = value;
      this._emit(REMOTE_COMMANDS.ACTION, payload);
      return;
    }
    if (target.dataset.actionIndex != null && target.dataset.actionIndex !== '') {
      const idx = Number(target.dataset.actionIndex);
      const action = Array.isArray(m.actions) ? m.actions[idx] : null;
      if (!action || action.disabled) return;
      if (isOknStartAction(m, action)) {
        this._openOknConfirm(action);
        return;
      }
      this._emitAction(action);
      return;
    }
    if (target.id === 'generic-save' || target.dataset.genericSave === '1') {
      const save = m.save && typeof m.save === 'object' ? m.save : {};
      if (save.saved || save.enabled === false) return;
      this._emit(REMOTE_COMMANDS.SAVE, {});
    }
  }

  _emitAction(action, extra) {
    if (!action || !action.name) return;
    const payload = { action: String(action.name) };
    if (action.value !== undefined && action.value !== null && action.value !== '') {
      payload.value = action.value;
    }
    if (extra && typeof extra === 'object') Object.assign(payload, extra);
    this._emit(REMOTE_COMMANDS.ACTION, payload);
  }

  // ================================================================
  //  OKN — xác nhận cảnh báo động kinh nhạy sáng
  // ================================================================
  _openOknConfirm(action) {
    this._pendingOknAction = action;
    const overlay = el('okn-confirm-overlay');
    const check = el('okn-confirm-check');
    const start = el('okn-confirm-start');
    if (check) check.checked = false;
    if (start) start.disabled = true;
    if (overlay) overlay.hidden = false;
  }

  _closeOknConfirm() {
    this._pendingOknAction = null;
    const overlay = el('okn-confirm-overlay');
    if (overlay) overlay.hidden = true;
  }

  _confirmOknStart() {
    const check = el('okn-confirm-check');
    if (!check || !check.checked) return;
    const action = this._pendingOknAction;
    this._closeOknConfirm();
    // Chỉ sau khi bác sĩ tích xác nhận cảnh báo động kinh nhạy sáng mới gửi
    // cờ confirmed=true; Host từ chối start nếu thiếu cờ này.
    if (action) this._emitAction(action, { confirmed: true });
  }

  // ================================================================
  //  Picker 27 bài (6 nhóm + Tất cả)
  // ================================================================
  _togglePicker() {
    if (this._pickerOpen) this._closePicker();
    else this._openPicker();
  }

  _openPicker() {
    if (this._state.locked) return;
    this._pickerOpen = true;
    const overlay = el('remote-picker-overlay');
    if (overlay) overlay.hidden = false;
    this._renderPicker();
  }

  _closePicker() {
    this._pickerOpen = false;
    const overlay = el('remote-picker-overlay');
    if (overlay) overlay.hidden = true;
  }

  _renderPicker() {
    const tabs = el('remote-picker-tabs');
    if (tabs) {
      tabs.innerHTML = PICKER_GROUPS.map((g) => {
        const active = g.id === this._activeGroup;
        return `<button type="button" class="picker-tab${active ? ' is-active' : ''}" role="tab" aria-selected="${active ? 'true' : 'false'}" data-group="${esc(g.id)}" data-test="remote-picker-tab-${esc(g.id)}">${esc(g.label)}</button>`;
      }).join('');
    }
    const list = el('remote-picker-list');
    if (!list) return;
    const items = this._activeGroup === 'all'
      ? REMOTE_TEST_CATALOG
      : REMOTE_TEST_CATALOG.filter((it) => it.group === this._activeGroup);
    const activeId = (this._mirror && this._mirror.testId) || null;
    const enabled = !this._state.locked && this._state.canSend;
    list.innerHTML = items.map((it) => {
      const active = it.id === activeId;
      return `<button type="button" class="picker-item${active ? ' is-active' : ''}" data-test-id="${esc(it.id)}" data-test="remote-picker-item-${esc(it.id)}" data-group="${esc(it.group)}" aria-pressed="${active ? 'true' : 'false'}"${enabled ? '' : ' disabled'}>
        <span class="picker-item-label">${esc(it.label)}</span>
        <span class="picker-item-group">${esc(it.groupLabel)}</span>
      </button>`;
    }).join('');
  }

  // ================================================================
  //  Render chính
  // ================================================================
  render(ctx = {}) {
    const mirror = ctx.mirror && typeof ctx.mirror === 'object' ? ctx.mirror : {};
    const channel = ctx.channel && typeof ctx.channel === 'object' ? ctx.channel : {};
    const locked = !!ctx.locked;
    const canSend = !!ctx.canSend && !locked;
    this._mirror = mirror;
    this._state = {
      locked,
      canSend,
      pendingSeq: Number(ctx.pendingSeq) || 0,
      waitingHost: !!ctx.waitingHost,
      channel,
    };

    const view = classifyRemoteView(mirror);
    const testId = mirror.testId || '';
    const isM1 = view === 'm1';
    const isVa = view === 'va';
    const isEtdrs = view === 'etdrs';
    const isGeneric = view === 'generic';
    // Giữ tương thích legacy: sảnh Huấn luyện / bài chưa hỗ trợ không điều khiển
    // ngầm ETDRS; mọi bài Khám dùng Generic View Engine (không bao giờ trắng).
    const genericSupported = isGeneric && mirror.workspace !== 'therapeutic';
    const supported = isM1 || isVa || genericSupported ||
      (isEtdrs && mirror.workspace !== 'therapeutic');

    const app = el('remote-app');
    if (app) {
      app.classList.toggle('is-m1', supported && isM1);
      app.classList.toggle('is-va', supported && isVa);
      app.classList.toggle('is-generic', supported && isGeneric);
      app.classList.toggle('is-etdrs', supported && isEtdrs);
      app.classList.toggle('is-unsupported', !supported);
      app.classList.toggle('is-locked', locked);
    }

    this._updateModuleLabel(mirror, view);
    this._updateWarningExam(mirror);
    this._updateHostBanner(ctx);

    const unsupportedBanner = el('remote-unsupported-banner');
    if (unsupportedBanner) {
      unsupportedBanner.hidden = supported;
      if (!supported) {
        unsupportedBanner.textContent = (mirror.workspace === 'therapeutic' && !testId)
          ? 'Đang ở sảnh Huấn luyện — chọn bài M1 để điều khiển từ điện thoại.'
          : 'Bài này chưa hỗ trợ Remote.';
      }
    }

    if (locked) {
      this._closePicker();
      this._closeOknConfirm();
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
    }

    if (!supported) {
      const blank = {
        ...mirror,
        rowIndex: null,
        letters: [],
        wrongIndices: [],
        correctCount: null,
        stopReached: false,
        saved: false,
      };
      this._renderEtdrs(blank, false, locked);
    } else if (isM1) this._renderM1(mirror, canSend, locked);
    else if (isVa) this._renderVa(mirror, canSend, locked);
    else if (isEtdrs) this._renderEtdrs(mirror, canSend, locked);
    else this._renderGeneric(mirror, canSend, locked);

    if (view !== 'etdrs') {
      const stopBanner = el('remote-stop-banner');
      if (stopBanner) stopBanner.hidden = true;
    }
    if (view !== 'm1') {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
    }

    this._updatePickerButton(mirror, locked);
    if (this._pickerOpen && (mirror.testId || '') !== this._lastTestId) {
      this._renderPicker();
    }
    this._lastTestId = mirror.testId || '';
    if (this._pickerOpen) this._renderPicker();

    this._renderResult(channel, ctx, locked);
  }

  _updateModuleLabel(mirror, view) {
    const labelEl = el('remote-module-label');
    if (!labelEl) return;
    const catalog = mirror.testId ? getRemoteTest(mirror.testId) : null;
    let label = mirror.label || (catalog && catalog.label) || '';
    if (!label) {
      if (view === 'm1') label = 'M1';
      else if (view === 'va') label = mirror.vaGroup === 'near' ? 'Bảng Gần' : 'Bảng Xa';
      else if (view === 'etdrs') label = 'ETDRS';
      else label = mirror.testId || 'Remote';
    }
    labelEl.textContent = label;
  }

  _updateWarningExam(mirror) {
    const warn = el('remote-warning-exam');
    if (warn) warn.hidden = !(mirror.hasExamSession === false);
  }

  _updateHostBanner(ctx) {
    const warn = el('remote-warning-host');
    if (!warn) return;
    const show = !ctx.locked && (!!ctx.waitingHost || !!ctx.hostStale);
    warn.hidden = !show;
    if (show) {
      warn.textContent = ctx.hostStale
        ? 'Màn chính đang ngoại tuyến — đang chờ kết nối lại…'
        : 'Màn chính đang ngoại tuyến — đang chờ kết nối lại…';
    }
  }

  _updatePickerButton(mirror, locked) {
    const btn = el('remote-picker-btn');
    if (!btn) return;
    btn.disabled = !!locked;
    const label = mirror.label || (mirror.testId ? (getRemoteTest(mirror.testId)?.label || mirror.testId) : '');
    btn.setAttribute('aria-label', label ? `Chọn bài test — đang mở ${label}` : 'Chọn bài test');
  }

  _renderResult(channel, ctx, locked) {
    const resultEl = el('remote-last-result');
    if (!resultEl) return;
    const ack = Number(channel && channel.lastAckSeq) || 0;
    const pending = Number(ctx.pendingSeq) || 0;
    if (pending && ack < pending && !locked) {
      resultEl.textContent = 'Đang gửi lệnh…';
      return;
    }
    const last = channel && channel.lastResult;
    if (last && Number(last.seq) > this._lastResultSeq) {
      this._lastResultSeq = Number(last.seq) || 0;
      resultEl.textContent = (last.ok ? '✓ ' : '⚠ ') + (last.message || '');
    }
  }

  // ================================================================
  //  Shared controls (ETDRS / VA)
  // ================================================================
  _updateEyeLens(mirror, canSend, locked) {
    const eye = mirror.eye || 'OD';
    const lens = mirror.lens || 'UCVA';
    const disabled = locked || !canSend;
    el('eye-seg')?.querySelectorAll('[data-eye]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.eye === eye ? 'true' : 'false');
      btn.disabled = disabled;
    });
    el('lens-seg')?.querySelectorAll('[data-lens]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.lens === lens ? 'true' : 'false');
      btn.disabled = disabled;
    });
  }

  _updateNavButtons(canSend, locked, extraDisabled = false) {
    const disabled = locked || !canSend || extraDisabled;
    [IDS.prev, IDS.next, IDS.shuffle, IDS.optotype].forEach((id) => {
      const b = el(id);
      if (b) b.disabled = disabled;
    });
  }

  // ================================================================
  //  ETDRS view
  // ================================================================
  _renderEtdrs(m, canSend, locked) {
    const total = Number(m.totalShown) || 5;
    const setText = (id, value, digits) => {
      const node = el(id);
      if (!node) return;
      node.textContent = (value == null || value === '' || Number.isNaN(Number(value)))
        ? '—' : (digits != null ? Number(value).toFixed(digits) : String(value));
    };
    setText('mirror-logmar', m.rowLogmar, 2);
    setText('mirror-provisional', m.provisionalLogmar, 2);
    const decimal = m.provisionalDecimal != null
      ? m.provisionalDecimal
      : (m.rowLogmar != null ? Math.pow(10, -m.rowLogmar) : null);
    setText('mirror-decimal', decimal, 2);
    const rowEl = el('mirror-row');
    if (rowEl) {
      const rowNo = m.rowIndex != null ? Number(m.rowIndex) + 1 : null;
      rowEl.textContent = rowNo != null
        ? `Dòng ${rowNo}/${m.rowTotal || ETDRS_ROW_TOTAL}`
        : 'Dòng —/14';
    }

    const lettersBox = el('mirror-letters');
    if (lettersBox) {
      const letters = Array.isArray(m.letters) ? m.letters.slice(0, total) : [];
      const wrong = new Set(Array.isArray(m.wrongIndices) ? m.wrongIndices.map(Number) : []);
      const cells = [];
      const count = Math.max(letters.length, 1);
      for (let i = 0; i < count; i++) {
        const letter = letters[i] || '';
        const isWrong = wrong.has(i);
        const empty = !letter;
        cells.push(`<button type="button" class="remote-letter${isWrong ? ' is-wrong' : ''}${empty ? ' is-empty' : ''}" data-letter-index="${i}" data-letter="${esc(letter)}" aria-pressed="${isWrong ? 'true' : 'false'}" ${empty || locked || !canSend ? 'disabled' : ''} aria-label="${letter ? `Chữ Sloan ${esc(letter)}` : 'Không có chữ'}${isWrong ? ' — đã chấm sai' : ''}">${esc(letter || '·')}</button>`);
      }
      lettersBox.innerHTML = cells.join('');
    }

    const quick = el('quick-score');
    if (quick) {
      quick.querySelectorAll('[data-correct]').forEach((btn) => {
        const k = Number(btn.dataset.correct);
        const active = m.correctCount !== null && m.correctCount !== undefined
          && Number(m.correctCount) === k;
        btn.classList.toggle('is-active', active);
        btn.disabled = k > total || locked || !canSend;
      });
    }

    this._updateEyeLens(m, canSend, locked);
    this._updateNavButtons(canSend, locked, false);

    const stopBanner = el('remote-stop-banner');
    if (stopBanner) stopBanner.hidden = !(m.stopReached && !m.saved);

    const saveBtn = el('remote-save');
    if (saveBtn) {
      const saved = !!m.saved;
      const canSave = m.correctCount !== null && m.correctCount !== undefined;
      saveBtn.textContent = saved ? 'Đã lưu ✓' : '💾 Lưu kết quả';
      saveBtn.disabled = saved || !canSave || locked || !canSend;
      saveBtn.classList.toggle('is-saved', saved);
    }
  }

  // ================================================================
  //  VA view (Snellen / bảng hợp nhất Xa / bảng Gần)
  // ================================================================
  _renderVa(m, canSend, locked) {
    const put = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };
    const groupLabel = m.vaGroupLabel || (m.vaGroup === 'near' ? 'Gần' : 'Xa');
    put('va-chart-name', `${m.label || 'Bảng thị lực'} · ${groupLabel}`);
    put('va-optotype', m.optotypeLabel || m.optotype || '—');
    put('va-layout', m.layoutLabel || m.layout || '—');
    const rowNo = m.rowIndex == null ? null : Number(m.rowIndex) + 1;
    put('va-row', rowNo != null ? `Dòng ${rowNo}/${m.rowTotal || 1}` : 'Dòng —');
    put('va-logmar', m.rowLogmar == null ? '—' : Number(m.rowLogmar).toFixed(2));

    const optBtn = el('remote-optotype');
    if (optBtn) {
      const name = m.optotypeLabel || m.optotype || '—';
      optBtn.textContent = `Đổi bảng · ${name}`;
      optBtn.setAttribute('aria-label', `Đổi bộ ký tự, đang dùng ${name}`);
    }
    const layoutBtn = el('remote-layout');
    if (layoutBtn) {
      const layoutName = m.layoutLabel || m.layout || '—';
      layoutBtn.textContent = `Đổi kiểu · ${layoutName}`;
      layoutBtn.setAttribute('aria-label', `Đổi kiểu hiển thị, đang dùng ${layoutName}`);
      layoutBtn.disabled = locked || !canSend;
    }

    this._updateEyeLens(m, canSend, locked);
    this._updateNavButtons(canSend, locked, false);
  }

  // ================================================================
  //  M1 view (Hứng hạt — chỉ giám sát + 3 nút)
  // ================================================================
  _renderM1(m, canSend, locked) {
    const fmtTime = (value) => {
      const n = Math.max(0, Math.floor(Number(value) || 0));
      return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    };
    const put = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };
    const num = (value) => (value == null || Number.isNaN(Number(value)) ? '—' : String(value));

    put('m1-level', num(m.level));
    put('m1-eye', m.weakEye === 'L' ? 'OS (trái)' : (m.weakEye === 'R' ? 'OD (phải)' : '—'));
    put('m1-score', `${num(m.score)}/${num(m.targetScore)}`);
    put('m1-hits', num(m.hits));
    put('m1-misses', num(m.misses));
    put('m1-rate', m.completionRate == null ? '—'
      : `${Number(m.completionRate).toFixed(1).replace(/\.0$/, '')}%`);
    put('m1-contrast', m.healthyContrastPct == null ? '—' : `${num(m.healthyContrastPct)}%`);
    put('m1-drops', `${num(m.dropsSpawned)}/${num(m.maxDrops)}`);
    put('m1-time', `${fmtTime(m.elapsedSec)} / ${fmtTime(m.maxDurationSec)}`);

    const over = !!m.gameOver;
    put('m1-state', over ? 'Đã kết thúc'
      : m.paused ? 'Tạm dừng'
        : m.countdownActive ? 'Đếm ngược' : 'Đang chơi');

    const sendable = !locked && !!canSend;
    const pauseBtn = el('m1-pause');
    if (pauseBtn) {
      pauseBtn.textContent = m.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
      pauseBtn.disabled = over || !sendable;
    }
    const muteBtn = el('m1-mute');
    if (muteBtn) {
      muteBtn.textContent = m.muted ? '🔇' : '🔊';
      muteBtn.setAttribute('aria-pressed', m.muted ? 'true' : 'false');
      muteBtn.disabled = over || !sendable;
    }
    const stopBtn = el('m1-stop');
    if (stopBtn) stopBtn.disabled = over || !sendable;

    const bar = el('m1-stop-confirm-bar');
    if (bar && (over || !sendable)) bar.hidden = true;
  }

  // ================================================================
  //  Generic View Engine (23 bài còn lại + fallback mọi bài)
  // ================================================================
  _renderGeneric(m, canSend, locked) {
    const box = el('generic-view');
    if (!box) return;
    const disabled = locked || !canSend;
    const catalog = m.testId ? getRemoteTest(m.testId) : null;
    const label = m.label || (catalog && catalog.label) || m.testId || 'Remote';
    const phase = m.phase == null ? '' : String(m.phase);

    const metrics = Array.isArray(m.metrics)
      ? m.metrics.filter((it) => it && typeof it === 'object')
      : [];
    const eyes = Array.isArray(m.eyes) ? m.eyes.map(String).filter(Boolean) : [];
    const choices = Array.isArray(m.choices) ? m.choices.filter(Boolean) : [];
    const actions = Array.isArray(m.actions) ? m.actions.filter(Boolean) : [];
    const dpad = m.dpad && typeof m.dpad === 'object' ? m.dpad : null;
    const hasNav = !!(m.nav && typeof m.nav === 'object');
    const hasShuffle = !!(m.shuffle && typeof m.shuffle === 'object');
    const save = m.save && typeof m.save === 'object' ? m.save : null;
    const fallbackNav = !hasNav && !hasShuffle && !dpad && !choices.length && !actions.length
      && !(save && save.supported) && !metrics.length;

    const html = [];

    html.push(`<div class="generic-head">
      <div class="generic-title" data-test="generic-label">${esc(label)}</div>
      ${phase ? `<span class="generic-phase" data-test="generic-phase">${esc(phase)}</span>` : ''}
    </div>`);

    if (m.summary) {
      html.push(`<p class="generic-summary" data-test="generic-summary">${esc(m.summary)}</p>`);
    } else if (fallbackNav) {
      html.push('<p class="generic-summary">Dùng Trước / Sau để chuyển bước trên màn chính.</p>');
    }

    if (metrics.length) {
      const cells = metrics.map((it) => {
        const k = it.k !== undefined ? it.k : (it.label !== undefined ? it.label : '');
        const v = it.v !== undefined ? it.v : (it.value !== undefined ? it.value : '');
        return `<div class="generic-metric"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`;
      }).join('');
      html.push(`<div class="generic-metrics" data-test="generic-metrics">${cells}</div>`);
    }

    if (eyes.length) {
      const eye = m.eye || eyes[0];
      const btns = eyes.map((e) => `<button type="button" class="generic-eye-btn" data-generic-eye="${esc(e)}" data-test="generic-eye-${esc(e)}" aria-pressed="${e === eye ? 'true' : 'false'}"${disabled ? ' disabled' : ''}>${esc(e)}</button>`).join('');
      html.push(`<div class="seg-section">
        <div class="seg-label">Mắt</div>
        <div class="segmented generic-eyes" data-test="generic-eyes">${btns}</div>
      </div>`);
    }

    const nav = hasNav ? m.nav : {};
    const prevLabel = nav.prevLabel || 'Trước';
    const nextLabel = nav.nextLabel || 'Sau';
    const canPrev = hasNav ? nav.canPrev !== false : fallbackNav;
    const canNext = hasNav ? nav.canNext !== false : fallbackNav;
    const showNav = hasNav || fallbackNav;
    const shuffleLabel = hasShuffle && m.shuffle.label ? String(m.shuffle.label) : 'Đổi chữ';
    const showShuffle = hasShuffle || fallbackNav;
    if (showNav || showShuffle) {
      html.push('<div class="generic-nav-row">');
      if (showNav) {
        html.push(`<button type="button" class="generic-btn generic-nav-btn" data-generic-nav="prev" data-test="generic-prev"${disabled || !canPrev ? ' disabled' : ''}>◀ ${esc(prevLabel)}</button>`);
      }
      if (showShuffle) {
        html.push(`<button type="button" class="generic-btn generic-nav-btn" data-generic-nav="shuffle" data-test="generic-shuffle"${disabled ? ' disabled' : ''}>🔀 ${esc(shuffleLabel)}</button>`);
      }
      if (showNav) {
        html.push(`<button type="button" class="generic-btn generic-nav-btn" data-generic-nav="next" data-test="generic-next"${disabled || !canNext ? ' disabled' : ''}>${esc(nextLabel)} ▶</button>`);
      }
      html.push('</div>');
    }

    if (dpad) {
      const mode = dpad.mode === 'schober' ? 'schober' : 'arrows';
      const okLabel = dpad.okLabel || (mode === 'schober' ? 'Chốt' : 'OK');
      const dis = disabled ? ' disabled' : '';
      html.push(`<div class="generic-dpad-wrap">
        <div class="generic-dpad" data-mode="${esc(mode)}" data-test="generic-dpad">
          <button type="button" class="dpad-btn dpad-up" data-dpad-dir="up" data-test="dpad-up" aria-label="Lên"${dis}>▲</button>
          <button type="button" class="dpad-btn dpad-left" data-dpad-dir="left" data-test="dpad-left" aria-label="Trái"${dis}>◀</button>
          <button type="button" class="dpad-btn dpad-ok" data-dpad-dir="ok" data-test="dpad-ok"${dis}>${esc(okLabel)}</button>
          <button type="button" class="dpad-btn dpad-right" data-dpad-dir="right" data-test="dpad-right" aria-label="Phải"${dis}>▶</button>
          <button type="button" class="dpad-btn dpad-down" data-dpad-dir="down" data-test="dpad-down" aria-label="Xuống"${dis}>▼</button>
        </div>
      </div>`);
    }

    if (choices.length) {
      const btns = choices.map((it, i) => {
        const id = it.id !== undefined && it.id !== null ? it.id : String(i);
        const active = !!it.active;
        const tone = safeTone(it.tone);
        const dis = disabled || it.disabled;
        return `<button type="button" class="generic-choice tone-${tone}${active ? ' is-active' : ''}" data-choice-index="${i}" data-choice-id="${esc(id)}" data-test="generic-choice-${esc(id)}" aria-pressed="${active ? 'true' : 'false'}"${dis ? ' disabled' : ''}>${esc(it.label || id)}</button>`;
      }).join('');
      html.push(`<div class="generic-choices" data-test="generic-choices">${btns}</div>`);
    }

    if (actions.length) {
      const btns = actions.map((it, i) => {
        if (!it || !it.name) return '';
        const name = String(it.name);
        const labelText = it.label || name;
        const tone = safeTone(it.tone);
        const active = !!it.active;
        const dis = disabled || !!it.disabled;
        return `<button type="button" class="generic-btn generic-action tone-${tone}${active ? ' is-active' : ''}" data-action-index="${i}" data-action-name="${esc(name)}" data-test="generic-action-${esc(name)}" aria-pressed="${active ? 'true' : 'false'}"${dis ? ' disabled' : ''}>${esc(labelText)}</button>`;
      }).join('');
      if (btns) html.push(`<div class="generic-actions" data-test="generic-actions">${btns}</div>`);
    }

    if (m.note) {
      html.push(`<div class="generic-note" data-test="generic-note">${esc(m.note)}</div>`);
    }

    if (save && save.supported) {
      const saved = !!save.saved;
      const canSave = !saved && save.enabled !== false && !disabled;
      html.push(`<button type="button" id="generic-save" class="save-btn generic-save${saved ? ' is-saved' : ''}" data-test="generic-save"${canSave ? '' : ' disabled'}>${esc(saved ? 'Đã lưu ✓' : (save.label || '💾 Lưu kết quả'))}</button>`);
    }

    box.innerHTML = html.join('');
  }
}

export function createRemoteUI(opts) {
  return new RemoteUI(opts);
}

export default RemoteUI;
