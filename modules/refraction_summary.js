/**
 * refraction_summary.js — Tóm tắt Khúc xạ & Hai mắt (EMR) — A6 Đợt 1
 *
 * Module id: 'emr-refraction-summary'
 * Chuẩn Khuôn A dọc: HUD trên 1 hàng chỉ đọc → Stage trắng 3 khối → HUD dưới 2 dòng.
 * - Khúc xạ Kính đang đeo vs Khúc xạ chủ quan (OD/OS, SE, Δ, PD, VA).
 * - Cover Test có cấu trúc Xa (4 m) / Gần (40 cm) + ký hiệu chuẩn.
 * - Mắt chủ đạo (Miles/Dolman/…).
 * - Hydrate bản ghi mới nhất đúng phiên; reset sạch khi đổi phiên/kết thúc phiên.
 * - Không tự nghe phím S (nhường setupUnifiedSaveShortcut ở main.js).
 * - Chặn fake-save khi chưa mở phiên khám.
 */

import {
  renderNoSessionBanner,
  setSaveButtonState,
  renderVtDocsLink,
  renderVtHudTop,
  renderVtHudBottom,
  VT_DOCS_HREF,
  isEditableKeyboardTarget,
  confirmDestructiveAction,
} from '../js/ui_helpers.js';
import '../js/emr_refraction_model.js';

export const RSUM_ID = 'emr-refraction-summary';
export const RSUM_TITLE = 'Tóm tắt Khúc xạ (EMR)';
export const RSUM_SAVE_LABEL = 'Lưu vào EMR (S)';

function getModel() {
  const m = typeof globalThis !== 'undefined' ? globalThis.EmrRefractionModel : null;
  if (!m) throw new Error('[refraction_summary] EmrRefractionModel chưa được nạp');
  return m;
}

// ================================================================
//  Helpers dựng HTML (thuần, không chạm DOM)
// ================================================================

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fieldId(path) {
  return 'rsum-' + String(path).replace(/[._]/g, '-');
}

function numberField(path, value, attrs = {}) {
  const {
    min, max, step, placeholder = '', extra = '', test = '', axisFor = '', prismFor = '',
  } = attrs;
  const id = fieldId(path);
  const bind = axisFor
    ? ` data-rsum-axis-for="${esc(axisFor)}"`
    : (prismFor ? ` data-rsum-prism-for="${esc(prismFor)}"` : '');
  return `<input type="number" inputmode="decimal" id="${id}" class="rsum-input" ` +
    `data-rsum-field="${esc(path)}" data-test="${esc(test || id)}"${bind} ` +
    (min !== undefined ? `min="${min}" ` : '') +
    (max !== undefined ? `max="${max}" ` : '') +
    (step !== undefined ? `step="${step}" ` : '') +
    `placeholder="${esc(placeholder)}" value="${value === null || value === undefined ? '' : esc(value)}"${extra}>`;
}

function textField(path, value, attrs = {}) {
  const { maxlength = 24, list = '', placeholder = '', test = '', extra = '' } = attrs;
  const id = fieldId(path);
  return `<input type="text" id="${id}" class="rsum-input" data-rsum-field="${esc(path)}" ` +
    `data-test="${esc(test || id)}" maxlength="${maxlength}" autocomplete="off" ` +
    (list ? `list="${esc(list)}" ` : '') +
    `placeholder="${esc(placeholder)}" value="${esc(value || '')}"${extra}>`;
}

function selectField(path, value, options, attrs = {}) {
  const { test = '', extra = '' } = attrs;
  const id = fieldId(path);
  return `<select id="${id}" class="rsum-select" data-rsum-field="${esc(path)}" ` +
    `data-test="${esc(test || id)}"${extra}>` +
    options.map((o) => {
      const optValue = o.id !== undefined ? o.id : o.value;
      const label = o.label !== undefined ? o.label : optValue;
      return `<option value="${esc(optValue)}"${String(optValue) === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('') +
    '</select>';
}

function labelRow(label, control, hint = '') {
  return `<label class="rsum-field"><span class="rsum-field__label">${esc(label)}</span>` +
    `${control}${hint ? `<span class="rsum-field__hint">${esc(hint)}</span>` : ''}</label>`;
}

function buildRefractionSubcard(m, pairKey, title, pair) {
  const eyeBlock = (eyeKey) => {
    const eye = pair[eyeKey];
    const p = `${pairKey}.${eyeKey}`;
    const labelEye = eyeKey.toUpperCase();
    return `
      <fieldset class="rsum-eye-block" data-test="rsum-${pairKey}-${eyeKey}">
        <legend>${labelEye}</legend>
        <div class="rsum-field-grid">
          ${labelRow('Cầu (D)', numberField(`${p}.sph`, eye.sph, { min: -25, max: 25, step: 0.25, placeholder: 'Plano / -1.50' }))}
          ${labelRow('Trụ (D)', numberField(`${p}.cyl`, eye.cyl, { min: -12, max: 12, step: 0.25, placeholder: '0.00 / -0.75' }))}
          ${labelRow('Trục (°)', numberField(`${p}.axis`, eye.axis, { min: 1, max: 180, step: 1, placeholder: '1–180', axisFor: p, extra: ' disabled' }))}
          ${labelRow('Add (D)', numberField(`${p}.add`, eye.add, { min: 0, max: 4, step: 0.25, placeholder: 'Nếu lão thị' }))}
          ${labelRow('VA xa', textField(`${p}.vaFar`, eye.vaFar, { list: 'rsum-va-far-list', placeholder: '20/20, ST+, 0.00 LogMAR' }))}
          ${labelRow('VA gần', textField(`${p}.vaNear`, eye.vaNear, { list: 'rsum-va-near-list', placeholder: 'N5, J1, 20/25' }))}
        </div>
      </fieldset>`;
  };
  return `
    <div class="rsum-subcard" data-test="rsum-${pairKey}-card">
      <h3 class="rsum-subcard__title">${esc(title)}</h3>
      <div class="rsum-eye-grid">
        ${eyeBlock('od')}
        ${eyeBlock('os')}
      </div>
      ${labelRow('Ghi chú (≤160 ký tự)', textField(`${pairKey}.note`, pair.note, { maxlength: m.LIMITS.refNoteLen, placeholder: 'Ghi chú kính / khúc xạ' }))}
    </div>`;
}

function buildCoverEntryCard(m, key, title) {
  const entry = m.emptyCoverTestEntry();
  const p = `cover_test.${key}`;
  return `
    <div class="rsum-subcard rsum-cover-entry" data-test="rsum-cover-${key}">
      <h3 class="rsum-subcard__title">${esc(title)}</h3>
      <div class="rsum-field-grid">
        ${labelRow('Hiệu chỉnh', selectField(`${p}.correction`, entry.correction, m.CORRECTION_OPTIONS))}
        ${labelRow('Loại lệch', selectField(`${p}.type`, entry.type, m.COVER_TYPES))}
        ${labelRow('Hướng ngang', selectField(`${p}.hDir`, entry.hDir, m.H_DIRS))}
        ${labelRow('Lăng kính ngang (Δ)', numberField(`${p}.hPrism`, entry.hPrism, { min: 0, max: 90, step: 2, placeholder: '0–90', prismFor: `${p}.h` }))}
        ${labelRow('Hướng đứng', selectField(`${p}.vDir`, entry.vDir, m.V_DIRS))}
        ${labelRow('Lăng kính đứng (Δ)', numberField(`${p}.vPrism`, entry.vPrism, { min: 0, max: 40, step: 1, placeholder: '0–40', prismFor: `${p}.v` }))}
        <div class="rsum-field rsum-conditional" data-rsum-cover-conditional="eye" data-cover-key="${key}" hidden>
          <span class="rsum-field__label">Mắt lệch</span>
          ${selectField(`${p}.eye`, entry.eye, m.COVER_EYES)}
        </div>
        <div class="rsum-field rsum-conditional" data-rsum-cover-conditional="recovery" data-cover-key="${key}" hidden>
          <span class="rsum-field__label">Hồi phục</span>
          ${selectField(`${p}.recovery`, '', [{ id: '', label: '—' }].concat(m.RECOVERY_OPTIONS))}
        </div>
      </div>
      ${labelRow('Ghi chú (≤120 ký tự)', textField(`${p}.note`, entry.note, { maxlength: m.LIMITS.coverNoteLen, placeholder: 'Ghi chú ngắn' }))}
      <p class="rsum-notation">Ký hiệu: <strong id="rsum-cover-${key}-notation" data-test="rsum-cover-${key}-notation">Chưa đo</strong></p>
    </div>`;
}

function buildStageHtml(summary, filter) {
  const m = getModel();
  const s = summary;
  const dom = s.dominant_eye;
  return `
    <section class="rsum-card" data-section="refraction" data-test="rsum-card-refraction">
      <h2 class="rsum-card__title">Khúc xạ Kính cũ vs Chủ quan</h2>
      ${buildRefractionSubcard(m, 'habitual', 'Kính đang đeo', s.habitual)}
      ${buildRefractionSubcard(m, 'subjective', 'Khúc xạ chủ quan', s.subjective)}
      <div class="rsum-derived" data-test="rsum-derived">
        <span class="rsum-derived__item">SE OD: <strong id="rsum-se-od" data-test="rsum-se-od">—</strong></span>
        <span class="rsum-derived__item">SE OS: <strong id="rsum-se-os" data-test="rsum-se-os">—</strong></span>
        <span class="rsum-derived__item">Bất đồng: <strong id="rsum-aniso" data-test="rsum-aniso">—</strong></span>
        <span class="rsum-derived__item">Δ OD: <strong id="rsum-delta-od" data-test="rsum-delta-od">—</strong></span>
        <span class="rsum-derived__item">Δ OS: <strong id="rsum-delta-os" data-test="rsum-delta-os">—</strong></span>
      </div>
      <fieldset class="rsum-pd" data-test="rsum-pd">
        <legend>Khoảng cách đồng tử (PD)</legend>
        <div class="rsum-field-grid">
          ${labelRow('Kiểu đo', selectField('pd.mode', s.pd.mode, m.PD_MODES))}
          ${labelRow('PD xa (mm)', numberField('pd.far', s.pd.far, { min: 45, max: 80, step: 0.5, placeholder: '45–80' }))}
          ${labelRow('PD gần (mm)', numberField('pd.near', s.pd.near, { min: 42, max: 78, step: 0.5, placeholder: '42–78' }))}
          ${labelRow('OD đơn mắt (mm)', numberField('pd.od', s.pd.od, { min: 22, max: 42, step: 0.5, placeholder: '22–42' }))}
          ${labelRow('OS đơn mắt (mm)', numberField('pd.os', s.pd.os, { min: 22, max: 42, step: 0.5, placeholder: '22–42' }))}
        </div>
        <p class="rsum-pd-summary">Tổng đơn mắt: <strong id="rsum-pd-total" data-test="rsum-pd-total">—</strong></p>
        <p class="rsum-pd-warn" id="rsum-pd-warn" data-test="rsum-pd-warn"></p>
      </fieldset>
    </section>

    <section class="rsum-card" data-section="cover" data-test="rsum-card-cover">
      <h2 class="rsum-card__title">Cover Test Xa/Gần</h2>
      <div class="rsum-cover-grid">
        ${buildCoverEntryCard(m, 'far', 'Nhìn xa — 4 m')}
        ${buildCoverEntryCard(m, 'near', 'Nhìn gần — 40 cm')}
      </div>
    </section>

    <section class="rsum-card" data-section="dominant" data-test="rsum-card-dominant">
      <h2 class="rsum-card__title">Mắt chủ đạo</h2>
      <div class="rsum-field-grid">
        ${labelRow('Mắt chủ đạo', selectField('dominant_eye.eye', dom.eye, m.DOMINANT_EYES))}
        ${labelRow('Phương pháp', selectField('dominant_eye.method', dom.method, m.DOMINANT_METHODS))}
        ${labelRow('Ghi chú (≤80 ký tự)', textField('dominant_eye.note', dom.note, { maxlength: m.LIMITS.dominantNoteLen, placeholder: 'Ghi chú ngắn' }))}
      </div>
      <p class="rsum-notation">Kết luận: <strong id="rsum-dominant-preview" data-test="rsum-dominant-preview">Chưa đo</strong></p>
    </section>

    <datalist id="rsum-va-far-list">
      <option value="20/20"></option><option value="20/25"></option><option value="20/40"></option>
      <option value="10/10"></option><option value="0.00 LogMAR"></option><option value="0.10 LogMAR"></option>
      <option value="ĐNT 1m"></option><option value="BTT"></option><option value="ST+"></option>
    </datalist>
    <datalist id="rsum-va-near-list">
      <option value="N5"></option><option value="N6"></option><option value="J1"></option>
      <option value="J2"></option><option value="20/25"></option><option value="0.10 LogMAR"></option>
    </datalist>`;
}

function isEyePairFilled(pair) {
  if (!pair || typeof pair !== 'object') return false;
  if (pair.note) return true;
  return ['od', 'os'].some((k) => {
    const e = pair[k] || {};
    return e.sph !== null || e.cyl !== null || e.axis !== null || e.add !== null ||
      !!(e.vaFar && e.vaFar.length) || !!(e.vaNear && e.vaNear.length);
  });
}

function isCoverFilled(entry) {
  if (!entry) return false;
  return entry.type !== 'not_done' || entry.hDir !== 'none' || entry.vDir !== 'none' ||
    !!entry.hPrism || !!entry.vPrism || !!entry.note;
}

function isDominantFilled(dom) {
  if (!dom) return false;
  return dom.eye !== 'not_done' || !!dom.note;
}

function formatDeltaBrief(m, delta) {
  const parts = [];
  if (delta.deltaSph !== null) parts.push(`ΔSph ${m.formatSignedDiopter(delta.deltaSph)}`);
  if (delta.deltaCyl !== null) parts.push(`ΔCyl ${m.formatSignedDiopter(delta.deltaCyl)}`);
  if (delta.deltaAxis !== null) parts.push(`ΔAxis ${delta.deltaAxis}°`);
  return parts.length ? parts.join(' · ') : '—';
}

// ================================================================
//  Module
// ================================================================

const initialModel = getModel();
const refractionSummaryModule = {
  id: RSUM_ID,
  label: RSUM_TITLE,
  customControls: true,
  steps: ['refraction-summary'],

  _summary: initialModel.emptyRefractionSummary(),
  _filter: 'all',
  _saved: false,
  _saveAttempted: false,
  _statusMessage: '',
  _sessionKey: null,
  _boundKeydown: null,
  _sessionStartedHandler: null,
  _sessionEndedHandler: null,

  // ---------- State helpers ----------
  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
  },

  _resetFormState() {
    const m = getModel();
    this._summary = m.emptyRefractionSummary();
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
  },

  _resetForm() {
    this._resetFormState();
    this._refreshView();
  },

  _getSummary() {
    if (!this._summary || typeof this._summary !== 'object') {
      this._summary = getModel().emptyRefractionSummary();
    }
    return this._summary;
  },

  _sessionKeyOf(exam) {
    if (!exam || typeof exam !== 'object') return '';
    return `${exam.patientId || ''}|${exam.startTime || ''}`;
  },

  _syncSession(force = false) {
    const exam = (typeof window !== 'undefined' && window.__currentExam) ? window.__currentExam : null;
    const key = this._sessionKeyOf(exam);
    if (!force && key === this._sessionKey) return false;
    this._sessionKey = key;
    this._resetFormState();
    if (exam) this._hydrateFromExam(exam);
    return true;
  },

  _hydrateFromExam(exam) {
    const m = getModel();
    const results = Array.isArray(exam.results) ? exam.results : [];
    if (!results.length) return false;
    const start = Number(exam.startTime) || 0;
    const matches = [];
    results.forEach((r, index) => {
      if (!r || typeof r !== 'object') return;
      const isRsum = r.testId === RSUM_ID || r.test_id === RSUM_ID ||
        r.test_type === m.TEST_TYPE || r.test_type === 'Tóm tắt Khúc xạ & Hai mắt';
      if (!isRsum) return;
      if (start) {
        const ts = r.timestamp != null ? new Date(r.timestamp).getTime() : NaN;
        if (!Number.isFinite(ts) || ts < start) return;
      }
      matches.push({ r, index, ts: r.timestamp != null ? new Date(r.timestamp).getTime() : index });
    });
    if (!matches.length) return false;
    matches.sort((a, b) => {
      const ta = Number.isFinite(a.ts) ? a.ts : a.index;
      const tb = Number.isFinite(b.ts) ? b.ts : b.index;
      return (ta - tb) || (a.index - b.index);
    });
    const latest = matches[matches.length - 1].r;
    const payload = latest.refraction_summary_payload || latest.refractionSummaryPayload;
    if (!payload || typeof payload !== 'object') return false;
    this._summary = m.normalizeRefractionSummary(payload);
    return true;
  },

  // ---------- Mutators (UI + Remote + test) ----------
  _setFilter(filter) {
    const next = ['all', 'refraction', 'cover', 'dominant'].includes(String(filter))
      ? String(filter)
      : 'all';
    this._filter = next;
    this._applyFilter();
  },

  _setField(path, rawValue) {
    const m = getModel();
    const s = this._getSummary();
    const parts = String(path || '').split('.');
    if (parts.length < 2) return false;

    const maxText = (value, max) => String(value == null ? '' : value).slice(0, max);

    if (parts[0] === 'habitual' || parts[0] === 'subjective') {
      const pair = s[parts[0]];
      if (parts[1] === 'note') {
        pair.note = maxText(rawValue, m.LIMITS.refNoteLen);
      } else {
        const eye = pair[parts[1]];
        if (!eye) return false;
        const field = parts[2];
        const p = `${parts[0]}.${parts[1]}`;
        if (field === 'sph' || field === 'cyl' || field === 'add') {
          eye[field] = m.parseRefractionValue(rawValue, field);
          if (field === 'cyl' && (eye.cyl === null || eye.cyl === 0)) eye.axis = null;
        } else if (field === 'axis') {
          eye.axis = m.parseAxisValue(rawValue);
        } else if (field === 'vaFar' || field === 'vaNear') {
          eye[field] = maxText(rawValue, m.LIMITS.vaLen);
        } else {
          return false;
        }
        void p;
      }
    } else if (parts[0] === 'pd') {
      const field = parts[1];
      if (field === 'mode') {
        s.pd.mode = rawValue === 'monocular' ? 'monocular' : 'binocular';
      } else if (field === 'far' || field === 'near') {
        s.pd[field] = m.parsePdValue(rawValue, field === 'far' ? 'pdFar' : 'pdNear');
      } else if (field === 'od' || field === 'os') {
        s.pd[field] = m.parsePdValue(rawValue, 'pdMono');
      } else {
        return false;
      }
    } else if (parts[0] === 'cover_test') {
      const key = parts[1] === 'near' ? 'near' : 'far';
      const field = parts[2];
      const entry = s.cover_test[key];
      if (field === 'hPrism') {
        entry.hPrism = m.parsePrismValue(rawValue, 'prismH');
      } else if (field === 'vPrism') {
        entry.vPrism = m.parsePrismValue(rawValue, 'prismV');
      } else if (field === 'note') {
        entry.note = maxText(rawValue, m.LIMITS.coverNoteLen);
      } else if (['correction', 'type', 'hDir', 'vDir', 'eye', 'recovery'].includes(field)) {
        s.cover_test[key] = m.normalizeCoverTestEntry(Object.assign({}, entry, { [field]: rawValue }));
      } else {
        return false;
      }
    } else if (parts[0] === 'dominant_eye') {
      const field = parts[1];
      if (field === 'note') {
        s.dominant_eye.note = maxText(rawValue, m.LIMITS.dominantNoteLen);
      } else if (field === 'eye' || field === 'method') {
        s.dominant_eye = m.normalizeDominantEye(Object.assign({}, s.dominant_eye, { [field]: rawValue }));
      } else {
        return false;
      }
    } else {
      return false;
    }
    this._markDirty();
    this._refreshView();
    return true;
  },

  _nudgeCoverPrism(which, axis, delta) {
    const m = getModel();
    const key = which === 'near' ? 'near' : 'far';
    const entry = this._getSummary().cover_test[key];
    if (axis === 'v') {
      const next = m.parsePrismValue((Number(entry.vPrism) || 0) + Number(delta || 0), 'prismV');
      entry.vPrism = next;
    } else {
      const next = m.parsePrismValue((Number(entry.hPrism) || 0) + Number(delta || 0), 'prismH');
      entry.hPrism = next;
    }
    this._markDirty();
    this._refreshView();
  },

  _prefillFromSession() {
    const m = getModel();
    const exam = (typeof window !== 'undefined' && window.__currentExam) ? window.__currentExam : null;
    const results = exam && Array.isArray(exam.results) ? exam.results : [];
    const prefill = m.extractPrefillFromSessionResults(results);
    const applied = m.applyPrefillToSummary(this._getSummary(), prefill);
    this._summary = applied.summary;
    if (applied.filledCount > 0) {
      this._markDirty();
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast(`Đã nạp ${applied.filledCount} trường từ kết quả phiên khám (không ghi đè ô đã nhập).`, 'success');
      }
      return applied.filledCount;
    }
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Không có dữ liệu mới để nạp — các ô đã có giá trị hoặc phiên chưa có kết quả phù hợp.', 'info');
    }
    return 0;
  },

  async _copyHabitualToSubjective() {
    const m = getModel();
    const s = this._getSummary();
    if (isEyePairFilled(s.subjective)) {
      const confirmed = await confirmDestructiveAction({
        title: 'Chép Kính cũ → Chủ quan',
        message: 'Khúc xạ chủ quan đang có dữ liệu. Ghi đè hoàn toàn bằng Kính đang đeo?',
        confirmLabel: 'Ghi đè',
        cancelLabel: 'Hủy',
        type: 'warning',
      });
      if (!confirmed) return false;
    }
    s.habitual = m.normalizeEyePair(s.habitual);
    s.subjective = {
      od: m.normalizeEyeRefraction(s.habitual.od),
      os: m.normalizeEyeRefraction(s.habitual.os),
      note: s.habitual.note,
    };
    this._markDirty();
    this._refreshView();
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã chép Kính đang đeo sang Khúc xạ chủ quan.', 'success');
    }
    return true;
  },

  // ---------- Render ----------
  _hudTopHtml() {
    const m = getModel();
    const s = this._getSummary();
    return renderVtHudTop({
      id: 'rsum-hud',
      testId: 'rsum-hud',
      className: 'rsum-hud',
      title: RSUM_TITLE,
      titleTag: 'h1',
      titleClass: 'rsum-hud__title',
      items: [
        { label: 'Chủ quan OD', value: m.formatRefractionCompact(s.subjective.od), id: 'rsum-hud-od', test: 'rsum-hud-od' },
        { label: 'Chủ quan OS', value: m.formatRefractionCompact(s.subjective.os), id: 'rsum-hud-os', test: 'rsum-hud-os' },
        { label: 'PD', value: m.formatPdHud(s.pd), id: 'rsum-hud-pd', test: 'rsum-hud-pd' },
        { label: 'Cover', value: m.formatCoverHud(s.cover_test), id: 'rsum-hud-cover', test: 'rsum-hud-cover' },
        { label: 'Chủ đạo', value: m.formatDominantEye(s.dominant_eye), id: 'rsum-hud-dominant', test: 'rsum-hud-dominant' },
      ],
      ariaLabel: 'Thông số Tóm tắt Khúc xạ',
    });
  },

  _stageHtml() {
    const s = this._getSummary();
    return buildStageHtml(s, this._filter);
  },

  _hudBottomHtml() {
    const filters = [
      { id: 'all', label: 'Tất cả' },
      { id: 'refraction', label: 'Khúc xạ' },
      { id: 'cover', label: 'Cover' },
      { id: 'dominant', label: 'Chủ đạo' },
    ];
    const filterBtns = `
      <div class="vt-segmented rsum-seg" role="group" aria-label="Bộ lọc khối hiển thị">
        ${filters.map((f) => `<button type="button" class="vt-btn vt-btn--secondary rsum-filter-btn${this._filter === f.id ? ' is-active' : ''}" data-rsum-action="filter" data-filter="${f.id}" data-test="rsum-filter-${f.id}" aria-pressed="${this._filter === f.id ? 'true' : 'false'}">${f.label}</button>`).join('')}
      </div>`;

    const actionsHtml = `
      <div class="rsum-row rsum-row--primary" data-test="rsum-row-primary">
        ${filterBtns}
        <button type="button" id="rsum-prefill-btn" class="vt-btn vt-btn--secondary rsum-action-btn" data-rsum-action="prefill" data-test="rsum-prefill-btn" title="Nạp từ kết quả phiên khám (không ghi đè ô đã nhập)">📥 Nạp từ phiên</button>
        <button type="button" id="rsum-copy-btn" class="vt-btn vt-btn--secondary rsum-action-btn" data-rsum-action="copy-habitual" data-test="rsum-copy-btn">📋 Chép Kính cũ → Chủ quan</button>
        <button type="button" id="rsum-reset-btn" class="vt-btn vt-btn--secondary rsum-action-btn" data-rsum-action="reset" data-test="rsum-reset-btn">↺ Đặt lại</button>
      </div>
      <div class="rsum-row rsum-row--secondary" data-test="rsum-row-secondary">
        <span id="rsum-hint" class="rsum-hint" data-test="rsum-hint" role="status"></span>
        <span class="rsum-spacer"></span>
        <button type="button" id="rsum-save-btn" class="vt-btn vt-btn--save rsum-save-btn" data-rsum-action="save" data-test="rsum-save-btn">
          <span data-vt-save-label>${RSUM_SAVE_LABEL}</span>
        </button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.refractionSummary, id: 'rsum-doc-link', testId: 'rsum-doc-link' })}
      </div>`;

    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const bannerHtml = renderNoSessionBanner({
      bannerId: 'rsum-no-session',
      startButtonId: 'rsum-start-exam-btn',
      startButtonTestId: 'rsum-start-exam-btn',
      hidden: hasSession,
    });

    return renderVtHudBottom({
      id: 'rsum-controls',
      testId: 'rsum-controls',
      className: 'rsum-controls',
      actionsClassName: 'rsum-actions',
      actionsHtml,
      hint: 'S lưu (khi không gõ ô) · Esc thoát',
      bannerHtml,
      ariaLabel: 'Thao tác Tóm tắt Khúc xạ',
    });
  },

  render() {
    if (typeof document === 'undefined') return;
    const board = typeof document.getElementById === 'function'
      ? document.getElementById('display-board')
      : null;
    if (!board) return;

    this._syncSession();
    this._saved = false;
    this._saveAttempted = false;

    board.innerHTML = `
      <div id="rsum-root" class="vt-shell vt-shell--vertical rsum-shell" data-test="rsum-root">
        ${this._hudTopHtml()}
        <div id="rsum-stage" class="vt-stage rsum-stage" data-test="rsum-stage" data-filter="${this._filter}" style="background:#FFFFFF">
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
      this._sessionStartedHandler = () => {
        this._syncSession(true);
        this._refreshView();
      };
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
    if (!this._sessionEndedHandler && typeof document.addEventListener === 'function') {
      this._sessionEndedHandler = () => {
        this._sessionKey = null;
        this._resetFormState();
        this._refreshView();
      };
      document.addEventListener('exam:session-ended', this._sessionEndedHandler);
    }

    this._refreshView();
  },

  _bindDom() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('rsum-root')
      : null;
    if (!root || typeof root.addEventListener !== 'function') return;

    root.addEventListener('click', (e) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-rsum-action], [data-vt-action="start-exam"]')
        : null;
      if (!target) return;
      const action = target.dataset.rsumAction || (target.dataset.vtAction === 'start-exam' ? 'start-exam' : '');
      switch (action) {
        case 'filter': this._setFilter(target.dataset.filter); break;
        case 'prefill': this._prefillFromSession(); break;
        case 'copy-habitual': this._copyHabitualToSubjective(); break;
        case 'reset':
          if (this._hasAnyData()) {
            confirmDestructiveAction({
              title: 'Đặt lại biểu mẫu',
              message: 'Xóa toàn bộ dữ liệu đang nhập trên Tóm tắt Khúc xạ?',
              confirmLabel: 'Đặt lại',
              cancelLabel: 'Hủy',
              type: 'warning',
            }).then((ok) => { if (ok) this._resetForm(); });
          } else {
            this._resetForm();
          }
          break;
        case 'save': this._saveResult(); break;
        case 'start-exam': {
          const btn = document.getElementById('start-exam-btn');
          if (btn && typeof btn.click === 'function') btn.click();
          break;
        }
        default: break;
      }
    });

    const onFieldChange = (e) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-rsum-field]')
        : null;
      if (!target) return;
      const path = target.dataset.rsumField;
      this._setField(path, target.value);
    };
    root.addEventListener('input', (e) => {
      const target = e.target;
      if (!target || target.tagName === 'SELECT') return;
      onFieldChange(e);
    });
    root.addEventListener('change', onFieldChange);
  },

  _hasAnyData() {
    const s = this._getSummary();
    return isEyePairFilled(s.habitual) || isEyePairFilled(s.subjective) ||
      isCoverFilled(s.cover_test.far) || isCoverFilled(s.cover_test.near) ||
      isDominantFilled(s.dominant_eye) ||
      s.pd.far !== null || s.pd.near !== null || s.pd.od !== null || s.pd.os !== null;
  },

  _stateValue(path) {
    const s = this._getSummary();
    const parts = String(path || '').split('.');
    let cur = s;
    for (const p of parts) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = cur[p];
    }
    return cur;
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = typeof document.getElementById === 'function'
      ? document.getElementById('rsum-root')
      : null;
    if (!root) return;

    this._syncSession();

    const m = getModel();
    const s = this._getSummary();
    const setText = (id, text) => {
      const el = typeof document.getElementById === 'function' ? document.getElementById(id) : null;
      if (el) el.textContent = text;
    };

    // HUD trên
    setText('rsum-hud-od', m.formatRefractionCompact(s.subjective.od));
    setText('rsum-hud-os', m.formatRefractionCompact(s.subjective.os));
    setText('rsum-hud-pd', m.formatPdHud(s.pd));
    setText('rsum-hud-cover', m.formatCoverHud(s.cover_test));
    setText('rsum-hud-dominant', m.formatDominantEye(s.dominant_eye));

    // Derived
    const seOd = m.computeSE(s.subjective.od);
    const seOs = m.computeSE(s.subjective.os);
    const ani = m.computeAnisometropia(s);
    setText('rsum-se-od', seOd === null ? '—' : m.formatSignedDiopter(seOd));
    setText('rsum-se-os', seOs === null ? '—' : m.formatSignedDiopter(seOs));
    setText('rsum-aniso', ani === null ? '—' : `${ani.toFixed(2)} D`);
    setText('rsum-delta-od', formatDeltaBrief(m, m.computeDelta(s.habitual.od, s.subjective.od)));
    setText('rsum-delta-os', formatDeltaBrief(m, m.computeDelta(s.habitual.os, s.subjective.os)));

    // PD
    const pd = m.computePdSummary(s.pd);
    setText('rsum-pd-total', pd.total === null ? '—' : `${pd.total} mm`);
    setText('rsum-pd-warn', pd.warnings.join('; '));

    // Cover notation + conditional fields
    ['far', 'near'].forEach((key) => {
      const entry = s.cover_test[key];
      setText(`rsum-cover-${key}-notation`, m.formatCoverTestNotation(entry, key === 'near'));
      const showEye = entry.type === 'intermittent' || entry.type === 'constant';
      const showRecovery = entry.type === 'phoria' || entry.type === 'intermittent';
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll(`[data-rsum-cover-conditional="eye"][data-cover-key="${key}"]`).forEach((el) => {
          el.hidden = !showEye;
        });
        document.querySelectorAll(`[data-rsum-cover-conditional="recovery"][data-cover-key="${key}"]`).forEach((el) => {
          el.hidden = !showRecovery;
        });
      }
    });
    setText('rsum-dominant-preview', m.formatDominantEye(s.dominant_eye) === '—'
      ? 'Chưa đo'
      : m.formatDominantEye(s.dominant_eye));

    // Sync inputs ↔ state (bỏ qua ô đang focus để không nhảy con trỏ)
    const active = typeof document.activeElement !== 'undefined' ? document.activeElement : null;
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll('[data-rsum-field]').forEach((el) => {
        if (el === active) return;
        const val = this._stateValue(el.dataset.rsumField);
        const next = val === null || val === undefined ? '' : String(val);
        if (el.value !== next) el.value = next;
      });
      root.querySelectorAll('[data-rsum-axis-for]').forEach((el) => {
        const eye = this._stateValue(el.dataset.rsumAxisFor);
        const needAxis = !!(eye && eye.cyl !== null && eye.cyl !== 0);
        el.disabled = !needAxis;
        el.placeholder = needAxis ? '1–180' : '—';
      });
      root.querySelectorAll('[data-rsum-prism-for]').forEach((el) => {
        const ref = String(el.dataset.rsumPrismFor || '');
        const [key, axis] = ref.split('.');
        const entry = key === 'near' ? s.cover_test.near : s.cover_test.far;
        const dir = axis === 'v' ? entry.vDir : entry.hDir;
        const activeType = entry.type === 'phoria' || entry.type === 'intermittent' || entry.type === 'constant';
        el.disabled = !(activeType && dir !== 'none');
      });
    }

    // Filter + active state
    this._applyFilter();

    // Hint / validation
    const validation = m.validateRefractionSummary(s);
    const hintEl = typeof document.getElementById === 'function' ? document.getElementById('rsum-hint') : null;
    let hintText = '';
    let hintTone = '';
    if (validation.errors.length) {
      hintText = '⚠️ ' + validation.errors[0];
      hintTone = 'warning';
    } else if (pd.warnings.length) {
      hintText = '⚠️ ' + pd.warnings.join('; ');
      hintTone = 'warning';
    } else if (!(typeof window !== 'undefined' && window.__currentExam)) {
      hintText = 'Chưa mở phiên khám — chưa thể lưu vào EMR.';
      hintTone = 'warning';
    } else if (this._statusMessage) {
      hintText = this._statusMessage;
    } else {
      const parts = [];
      if (seOd !== null) parts.push(`SE OD ${m.formatSignedDiopter(seOd)}`);
      if (seOs !== null) parts.push(`SE OS ${m.formatSignedDiopter(seOs)}`);
      if (ani !== null) parts.push(`Bất đồng ${ani.toFixed(2)} D`);
      if (typeof window !== 'undefined' && window.__currentExam) {
        parts.push(m.formatCoverHud(s.cover_test));
        parts.push(`Chủ đạo ${m.formatDominantEye(s.dominant_eye)}`);
      }
      hintText = parts.join(' · ') || 'Nhập khúc xạ, Cover Test và Mắt chủ đạo rồi bấm Lưu vào EMR (S).';
    }
    if (hintEl) {
      hintEl.textContent = hintText;
      if (hintTone) hintEl.setAttribute('data-tone', hintTone);
      else hintEl.removeAttribute('data-tone');
    }

    this._updateSessionUI();
  },

  _applyFilter() {
    if (typeof document === 'undefined') return;
    const stage = typeof document.getElementById === 'function'
      ? document.getElementById('rsum-stage')
      : null;
    if (stage) stage.dataset.filter = this._filter;
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.rsum-filter-btn').forEach((btn) => {
        const active = btn.dataset.filter === this._filter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
  },

  _updateSessionUI() {
    if (typeof document === 'undefined') return;
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = typeof document.getElementById === 'function' ? document.getElementById('rsum-no-session') : null;
    if (banner) banner.hidden = hasSession;

    const saveBtn = typeof document.getElementById === 'function' ? document.getElementById('rsum-save-btn') : null;
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: RSUM_SAVE_LABEL,
        blockedLabel: RSUM_SAVE_LABEL,
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }
  },

  // ---------- Keyboard (không nhận phím S — global đảm nhiệm) ----------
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

  _onKeydown(e) {
    if (!e || this._isKeyBlocked()) return;
    if (isEditableKeyboardTarget(e.target)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' &&
          typeof CustomEvent !== 'undefined') {
        document.dispatchEvent(new CustomEvent('app:back'));
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // S do setupUnifiedSaveShortcut() ở main.js xử lý — không nghe tại đây.
  },

  // ---------- EMR save (thật, chặn fake-save) ----------
  buildEmrPayload() {
    this._summary = getModel().normalizeRefractionSummary(this._getSummary());
    return getModel().buildRefractionEmrPayload(this._summary);
  },

  _saveResult() {
    if (typeof window === 'undefined' || !window.__currentExam) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa mở phiên khám — dữ liệu vẫn giữ trên biểu mẫu.';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — Tóm tắt Khúc xạ chưa được lưu.', 'warning');
      }
      return false;
    }

    const m = getModel();
    this._summary = m.normalizeRefractionSummary(this._getSummary());
    const validation = m.validateRefractionSummary(this._summary);
    if (!validation.valid) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = '⚠️ ' + validation.errors[0];
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast(validation.errors[0], 'warning');
      }
      return false;
    }

    const payload = m.buildRefractionEmrPayload(this._summary);
    const Ctor = typeof CustomEvent !== 'undefined'
      ? CustomEvent
      : (typeof window !== 'undefined' ? window.CustomEvent : null);
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && Ctor) {
      document.dispatchEvent(new Ctor('visionTestCompleted', { detail: payload, bubbles: true }));
    }
    this._saved = true;
    this._saveAttempted = false;
    this._statusMessage = 'Đã lưu Tóm tắt Khúc xạ & Hai mắt vào hồ sơ phiên khám.';
    this._refreshView();
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu Tóm tắt Khúc xạ & Hai mắt (OU) vào bệnh án.', 'success');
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
      if (this._sessionEndedHandler) {
        document.removeEventListener('exam:session-ended', this._sessionEndedHandler);
      }
      if (this._boundKeydown) {
        document.removeEventListener('keydown', this._boundKeydown);
      }
    }
    this._sessionStartedHandler = null;
    this._sessionEndedHandler = null;
    this._boundKeydown = null;
    this._sessionKey = null;
    this._filter = 'all';
    this._resetFormState();
  },
};

export default refractionSummaryModule;
export { refractionSummaryModule };
