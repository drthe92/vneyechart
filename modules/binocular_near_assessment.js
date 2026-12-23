/**
 * binocular_near_assessment.js — Khám Hai mắt & Điều tiết Gần
 * (CISS · NPC · NRA/PRA) — A2 Đợt 2.
 *
 * Module id: 'binocular-near-assessment'
 * Chuẩn Khuôn A dọc: HUD trên 1 hàng chỉ đọc → Stage trắng 3 tab →
 * HUD dưới 2 hàng thao tác + hint + nút lưu + docs + banner chưa mở phiên.
 *
 *  - Tab CISS: 15 câu tiếng Việt (thang 0–4), chọn nhóm tuổi trẻ em/người lớn,
 *    tổng điểm 0–60 + ngưỡng dương tính ≥16 / ≥21, disclaimer bản dịch.
 *  - Tab NPC: 3 lần đo Break / Recovery cm, TTN (0 cm), mắt tách, tổng hợp
 *    trung bình + khoảng + cờ mệt quy tụ, ghi chú ngắn.
 *  - Tab NRA/PRA (40 cm, OU, BCVA): nhắc đo NRA (+) trước → PRA (−) sau,
 *    tiêu bản Sloan 20/30 · 20/40 (đọc getValidPxPerMm, fallback 96 PPI),
 *    Blur/Break/Recovery + Không có Nhòe (X) + bước ±0.25 D.
 *
 *  - Lưu từng phần hoặc đủ 3 phần, append-only; hydrate bản ghi mới nhất
 *    đúng phiên (timestamp ≥ exam.startTime); reset sạch khi đổi bệnh nhân
 *    hoặc kết thúc phiên.
 *  - Không tự nghe phím S (nhường setupUnifiedSaveShortcut ở main.js).
 *  - Chặn fake-save khi chưa mở phiên khám: giữ nguyên dữ liệu, toast cảnh báo.
 */

import { getValidPxPerMm } from '../js/calibration.js';
import { SLOAN } from './optotype_paths.js';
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
import '../js/emr_binocular_near_model.js';

export const BNA_ID = 'binocular-near-assessment';
export const BNA_LABEL = 'CISS · NPC · NRA/PRA';
export const BNA_TITLE = 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)';
export const BNA_SAVE_LABEL = 'Lưu vào EMR (S)';

export const BNA_TABS = Object.freeze([
  Object.freeze({ id: 'ciss', label: 'CISS (15 câu)' }),
  Object.freeze({ id: 'npc', label: 'NPC' }),
  Object.freeze({ id: 'nra_pra', label: 'NRA / PRA 40 cm' }),
]);

// 6 bộ tiêu bản nhìn gần 40 cm, mỗi bộ 3 chữ Sloan (xoay vòng ← / →).
export const BNA_TARGET_SETS = Object.freeze([
  Object.freeze(['C', 'D', 'H']),
  Object.freeze(['K', 'N', 'O']),
  Object.freeze(['R', 'S', 'V']),
  Object.freeze(['Z', 'C', 'D']),
  Object.freeze(['H', 'K', 'N']),
  Object.freeze(['O', 'R', 'S']),
]);

function getModel() {
  const m = (typeof globalThis !== 'undefined' ? globalThis.EmrBinocularNearModel : null) ||
    (typeof window !== 'undefined' ? window.EmrBinocularNearModel : null);
  if (!m) throw new Error('[binocular_near_assessment] EmrBinocularNearModel chưa được nạp');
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

function parseBool(value) {
  if (value === true || value === 1) return true;
  const s = String(value == null ? '' : value).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'on';
}

function byId(id) {
  return (typeof document !== 'undefined' && typeof document.getElementById === 'function')
    ? document.getElementById(id)
    : null;
}

function fieldInputValue(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

const binocularNearAssessmentModule = {
  id: BNA_ID,
  label: BNA_LABEL,
  customControls: true,
  steps: ['binocular-near-assessment'],

  _summary: getModel().emptyBinocularNearAssessment(),
  _tab: 'ciss',
  _targetIndex: 0,
  _targetVisible: true,
  _saved: false,
  _saveAttempted: false,
  _statusMessage: '',
  _sessionKey: null,
  _boundKeydown: null,
  _sessionStartedHandler: null,
  _sessionEndedHandler: null,

  // ---------- Session / state helpers ----------
  _markDirty() {
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
  },

  _defaultAgeGroup() {
    try {
      const exam = (typeof window !== 'undefined') ? window.__currentExam : null;
      if (exam && typeof exam === 'object' && exam.patientAge !== null &&
          exam.patientAge !== undefined && exam.patientAge !== '') {
        let age = Number(exam.patientAge);
        if (!Number.isFinite(age)) age = parseFloat(String(exam.patientAge));
        if (Number.isFinite(age)) return getModel().resolveCissAgeGroup(age);
      }
    } catch (_err) { /* dùng mặc định trẻ em */ }
    return 'child';
  },

  _resetFormState() {
    const m = getModel();
    this._summary = m.emptyBinocularNearAssessment({
      ciss: { ageGroup: this._defaultAgeGroup() },
    });
    this._saved = false;
    this._saveAttempted = false;
    this._statusMessage = '';
    this._targetIndex = 0;
    this._targetVisible = true;
  },

  _resetForm() {
    this._resetFormState();
    this._refreshView();
  },

  _getSummary() {
    if (!this._summary || typeof this._summary !== 'object') {
      this._summary = getModel().emptyBinocularNearAssessment({
        ciss: { ageGroup: this._defaultAgeGroup() },
      });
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
    const hydrated = getModel().hydrateBinocularNearFromExam(exam);
    if (!hydrated) return false;
    this._summary = hydrated;
    return true;
  },

  _hasAnyData() {
    return getModel().hasAnyData(this._getSummary());
  },

  _recomputeNpc() {
    const m = getModel();
    const npc = this._getSummary().npc;
    const summary = m.computeNpcSummary({ trials: npc.trials });
    npc.avgBreakCm = summary.avgBreakCm;
    npc.avgRecoveryCm = summary.avgRecoveryCm;
    npc.fatigue = summary.fatigue;
  },

  _stateValue(path) {
    const parts = String(path || '').split('.');
    let cur = this._getSummary();
    for (const p of parts) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = cur[p];
    }
    return cur;
  },

  // ---------- Mutators (UI + Remote + test) ----------
  _setTab(tab) {
    const raw = String(tab == null ? '' : tab).trim().toLowerCase();
    let next = 'ciss';
    if (raw === 'npc') next = 'npc';
    else if (raw === 'nra_pra' || raw === 'nrapra' || raw === 'nra-pra' ||
      raw === 'nra_pra_40cm' || raw === 'nra/pra') next = 'nra_pra';
    if (next === this._tab) return true;
    this._tab = next;
    this._refreshView();
    const stage = byId('bnear-stage');
    if (stage) stage.scrollTop = 0;
    return true;
  },

  _setCissAgeGroup(ageGroup) {
    const m = getModel();
    const next = m.normalizeCissAgeGroup(ageGroup);
    const s = this._getSummary();
    if (s.ciss.ageGroup === next && s.ciss.threshold === m.getCissThreshold(next)) return true;
    s.ciss = m.normalizeCiss(Object.assign({}, s.ciss, {
      ageGroup: next,
      threshold: m.getCissThreshold(next),
    }));
    this._markDirty();
    this._refreshView();
    return true;
  },

  _setCissScore(index, score) {
    const m = getModel();
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= m.LIMITS.cissQuestionCount) return false;
    const clean = (score === null || score === undefined || score === '')
      ? null
      : m.parseCissAnswer(score);
    const s = this._getSummary();
    if (s.ciss.answers[idx] === clean) return true;
    return this._setField(`ciss.answers.${idx}`, clean);
  },

  _nudgeNpcField(index, field, delta) {
    const m = getModel();
    const idx = Number(index);
    const f = field === 'recoveryCm' ? 'recoveryCm' : (field === 'breakCm' ? 'breakCm' : null);
    if (!Number.isInteger(idx) || idx < 0 || idx >= 3 || !f) return false;
    const trial = this._getSummary().npc.trials[idx];
    if (!trial || trial.ttn) return false;
    let cur = trial[f];
    if (cur === null || cur === undefined) {
      if (Number(delta) < 0) return false;
      cur = 0;
    } else {
      cur = Number(cur) || 0;
    }
    return this._setField(`npc.trials.${idx}.${f}`, cur + Number(delta || 0));
  },

  _toggleNpcTtn(index) {
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= 3) return false;
    const trial = this._getSummary().npc.trials[idx];
    return this._setField(`npc.trials.${idx}.ttn`, !(trial && trial.ttn));
  },

  _nudgeNraPraField(entryKey, field, delta) {
    const m = getModel();
    const key = entryKey === 'pra' ? 'pra' : 'nra';
    const f = (field === 'blurD' || field === 'breakD' || field === 'recoveryD') ? field : null;
    if (!f) return false;
    const s = this._getSummary();
    const entry = s.nra_pra[key];
    if (!entry) return false;
    if (f === 'blurD' && entry.blurAbsent) return false;
    const polarity = key === 'pra' ? '-' : '+';
    const curRaw = entry[f];
    const cur = (curRaw === null || curRaw === undefined || !Number.isFinite(Number(curRaw)))
      ? 0
      : Number(curRaw);
    let nextSigned = cur + Number(delta || 0);
    if (polarity === '+') nextSigned = Math.max(0, nextSigned);
    else nextSigned = Math.min(0, nextSigned);
    const allowZero = f === 'recoveryD';
    const max = key === 'pra' ? m.PRA_RANGE.max : m.NRA_RANGE.max;
    let mag = Math.abs(nextSigned);
    mag = Math.round((mag + Number.EPSILON) / 0.25) * 0.25;
    mag = Math.min(max, mag);
    if (mag < 0.25) mag = allowZero ? 0 : 0.25;
    const next = mag === 0 ? 0 : (polarity === '-' ? -mag : mag);
    return this._setField(`nra_pra.${key}.${f}`, next);
  },

  _setField(path, rawValue) {
    const m = getModel();
    const s = this._getSummary();
    const parts = String(path || '').split('.');
    if (parts.length < 2) return false;

    if (parts[0] === 'ciss') {
      if (parts[1] === 'ageGroup') return this._setCissAgeGroup(rawValue);
      if (parts[1] === 'answers') {
        const idx = Number(parts[2]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= m.LIMITS.cissQuestionCount) return false;
        const val = (rawValue === null || rawValue === undefined || rawValue === '')
          ? null
          : m.parseCissAnswer(rawValue);
        const answers = s.ciss.answers.slice();
        answers[idx] = val;
        s.ciss = m.normalizeCiss(Object.assign({}, s.ciss, { answers }));
        this._markDirty();
        this._refreshView();
        return true;
      }
      return false;
    }

    if (parts[0] === 'npc') {
      const npc = s.npc;
      if (parts[1] === 'targetType') {
        const id = String(rawValue == null ? '' : rawValue);
        npc.targetType = m.NPC_TARGET_TYPES.some((t) => t.id === id) ? id : 'accommodative';
      } else if (parts[1] === 'deviatingEye') {
        const id = String(rawValue == null ? '' : rawValue);
        npc.deviatingEye = m.DEVIATING_EYES.some((e) => e.id === id) ? id : 'none';
      } else if (parts[1] === 'trials') {
        const idx = Number(parts[2]);
        const field = parts[3];
        if (!Number.isInteger(idx) || idx < 0 || idx >= 3) return false;
        const trial = npc.trials[idx];
        if (!trial) return false;
        if (field === 'ttn') {
          const on = parseBool(rawValue);
          if (on) {
            npc.trials[idx] = { breakCm: 0, recoveryCm: 0, ttn: true };
          } else if (trial.ttn) {
            npc.trials[idx] = { breakCm: null, recoveryCm: null, ttn: false };
          } else {
            trial.ttn = false;
          }
          this._recomputeNpc();
        } else if (field === 'breakCm' || field === 'recoveryCm') {
          if (trial.ttn) return false;
          trial[field] = m.parseNpcCm(rawValue);
          this._recomputeNpc();
        } else {
          return false;
        }
      } else if (parts[1] === 'note') {
        npc.note = String(rawValue == null ? '' : rawValue).slice(0, m.LIMITS.noteLen);
      } else {
        return false;
      }
      this._markDirty();
      this._refreshView();
      return true;
    }

    if (parts[0] === 'nra_pra') {
      const np = s.nra_pra;
      if (parts[1] === 'targetSize') {
        np.targetSize = m.normalizeNearTargetSize(rawValue);
        this._markDirty();
        this._refreshView();
        return true;
      }
      if (parts[1] === 'note') {
        np.note = String(rawValue == null ? '' : rawValue).slice(0, m.LIMITS.noteLen);
        this._markDirty();
        this._refreshView();
        return true;
      }
      const key = parts[1] === 'nra' ? 'nra' : (parts[1] === 'pra' ? 'pra' : null);
      if (!key) return false;
      const entry = np[key];
      const field = parts[2];
      if (field === 'blurAbsent') {
        const absent = parseBool(rawValue);
        entry.blurAbsent = absent;
        if (absent) entry.blurD = null;
      } else if (field === 'blurD') {
        if (entry.blurAbsent) return false;
        entry.blurD = key === 'nra' ? m.parseNraValue(rawValue) : m.parsePraValue(rawValue);
      } else if (field === 'breakD') {
        entry.breakD = key === 'nra' ? m.parseNraValue(rawValue) : m.parsePraValue(rawValue);
      } else if (field === 'recoveryD') {
        entry.recoveryD = m.parseDiopterValue(rawValue, key === 'nra' ? '+' : '-', { allowZero: true });
      } else {
        return false;
      }
      this._markDirty();
      this._refreshView();
      return true;
    }

    return false;
  },

  // ---------- Tiêu bản nhìn gần 40 cm ----------
  _getCalibration() {
    let pxPerMm = 0;
    try {
      pxPerMm = Number(getValidPxPerMm());
    } catch (_err) {
      pxPerMm = 0;
    }
    if (Number.isFinite(pxPerMm) && pxPerMm > 0) {
      return { pxPerMm, calibrated: true };
    }
    const m = getModel();
    return { pxPerMm: m.estimateNearPxPerMm(), calibrated: false };
  },

  _getTargetMetricsFor(cal, size) {
    const m = getModel();
    return m.getNearTargetMetrics(size, {
      pxPerMm: cal.pxPerMm,
      calibrated: cal.calibrated,
    });
  },

  _targetLettersHtml(cal, metrics) {
    const m = getModel();
    const resolvedCal = cal || this._getCalibration();
    const size = this._getSummary().nra_pra.targetSize;
    const resolvedMetrics = metrics || this._getTargetMetricsFor(resolvedCal, size);
    const px = Math.max(1, resolvedMetrics.roundedPx);
    const set = BNA_TARGET_SETS[this._targetIndex % BNA_TARGET_SETS.length] || BNA_TARGET_SETS[0];
    return set.map((letter) =>
      `<span class="bnear-target-letter" data-letter="${esc(letter)}">` +
      `<svg viewBox="0 0 5 5" width="${px}" height="${px}" xmlns="http://www.w3.org/2000/svg" ` +
      `role="img" aria-label="Chữ ${esc(letter)} Sloan ${esc(size)}">${SLOAN[letter] || ''}</svg>` +
      `</span>`
    ).join('');
  },

  _targetMetaText(cal, metrics) {
    const m = getModel();
    const size = this._getSummary().nra_pra.targetSize;
    const resolvedCal = cal || this._getCalibration();
    const resolvedMetrics = metrics || this._getTargetMetricsFor(resolvedCal, size);
    const info = m.getNearTargetInfo(size);
    const pxText = resolvedMetrics.px >= 10
      ? resolvedMetrics.px.toFixed(1)
      : resolvedMetrics.px.toFixed(2);
    return `Bộ ${(this._targetIndex % BNA_TARGET_SETS.length) + 1}/6 · ${size} ` +
      `(${info.arcmin}′ · ${info.heightMm.toFixed(3)} mm ≈ ${pxText} px tại 40 cm)` +
      `${resolvedCal.calibrated ? '' : ' · chưa hiệu chuẩn'}`;
  },

  _changeTarget(delta) {
    const n = BNA_TARGET_SETS.length;
    const d = Number(delta) || 0;
    this._targetIndex = ((this._targetIndex + d) % n + n) % n;
    // Đổi bộ chữ tiêu bản không làm thay đổi dữ liệu lâm sàng đã lưu.
    this._refreshView();
    return this._targetIndex + 1;
  },

  _setTargetIndex(index) {
    const n = BNA_TARGET_SETS.length;
    const idx = Number(index);
    if (!Number.isFinite(idx)) return false;
    this._targetIndex = ((Math.trunc(idx) % n) + n) % n;
    this._refreshView();
    return true;
  },

  _setTargetSize(size) {
    return this._setField('nra_pra.targetSize', size);
  },

  _toggleTargetVisible() {
    this._targetVisible = !this._targetVisible;
    this._refreshView();
    return this._targetVisible;
  },

  // ---------- Render helpers ----------
  _cissPanelHtml() {
    const m = getModel();
    const s = this._getSummary();
    const c = s.ciss;
    const sum = m.computeCissSummary(c);
    const verdict = sum.answeredCount === 0
      ? 'Chưa đo'
      : (!sum.complete
        ? `Chưa hoàn thành (${sum.answeredCount}/15)`
        : `${sum.positive ? 'Dương tính' : 'Âm tính'} (ngưỡng ≥${sum.threshold})`);
    const ageBtns = m.CISS_AGE_OPTIONS.map((g) => {
      const active = c.ageGroup === g.id;
      return `<button type="button" class="vt-btn vt-btn--secondary bnear-age-btn${active ? ' is-active' : ''}" ` +
        `data-bnear-action="ciss-age" data-age="${esc(g.id)}" data-test="bnear-ciss-age-${esc(g.id)}" ` +
        `aria-pressed="${active ? 'true' : 'false'}">${esc(g.optionLabel)}</button>`;
    }).join('');
    const items = m.CISS_QUESTIONS.map((question, i) => {
      const cur = c.answers[i];
      const scores = m.CISS_SCALE.map((sc) => {
        const active = cur === sc.score;
        return `<button type="button" class="bnear-score-btn${active ? ' is-active' : ''}" ` +
          `data-bnear-action="ciss-score" data-question="${i}" data-score="${sc.score}" ` +
          `data-test="bnear-ciss-q${i + 1}-score${sc.score}" aria-pressed="${active ? 'true' : 'false'}" ` +
          `aria-label="Câu ${i + 1}: ${sc.score} ${esc(sc.label)}">` +
          `<span class="bnear-score-btn__score">${sc.score}</span>` +
          `<span class="bnear-score-btn__label">${esc(sc.label)}</span></button>`;
      }).join('');
      return `<li class="bnear-ciss-item" data-test="bnear-ciss-q${i + 1}">` +
        `<p class="bnear-ciss-question"><span class="bnear-ciss-question__num">${i + 1}.</span> ` +
        `${esc(question)}</p>` +
        `<div class="bnear-ciss-scores" role="group" aria-label="Câu ${i + 1} — chọn mức độ">` +
        `${scores}</div></li>`;
    }).join('');
    return (
      `<div id="bnear-panel-ciss" class="bnear-panel" data-bnear-panel="ciss" role="tabpanel" ` +
      `aria-label="CISS" data-test="bnear-panel-ciss"${this._tab === 'ciss' ? '' : ' hidden'}>` +
      `<section class="bnear-card" data-test="bnear-card-ciss">` +
      `<h2 class="bnear-card__title">CISS — Bảng hỏi triệu chứng thiểu năng quy tụ (15 câu)</h2>` +
      `<p class="bnear-alert bnear-disclaimer" data-test="bnear-ciss-disclaimer">` +
      `<strong>Lưu ý bản dịch (bắt buộc):</strong> ${esc(m.CISS_TRANSLATION_DISCLAIMER)}</p>` +
      `<div class="bnear-ciss-toolbar">` +
      `<span class="bnear-muted">Nhóm tuổi &amp; ngưỡng dương tính (CITT)</span>` +
      `<div class="vt-segmented bnear-segmented" role="group" aria-label="Chọn nhóm tuổi cho ngưỡng CISS">` +
      `${ageBtns}</div></div>` +
      `<ol class="bnear-ciss-list">${items}</ol>` +
      `<div class="bnear-ciss-summary" data-test="bnear-ciss-summary">` +
      `<span>Đã trả lời <strong id="bnear-ciss-answered" data-test="bnear-ciss-answered">${sum.answeredCount}</strong>/15</span>` +
      `<span>Tổng điểm <strong id="bnear-ciss-total" data-test="bnear-ciss-total">${sum.complete ? sum.totalScore : '—'}</strong>/60</span>` +
      `<span class="bnear-ciss-summary__verdict" id="bnear-ciss-verdict" data-test="bnear-ciss-verdict"` +
      `${sum.complete ? ` data-positive="${sum.positive ? 'true' : 'false'}"` : ''}>${esc(verdict)}</span>` +
      `</div></section></div>`
    );
  },

  _npcTrialHtml(index) {
    const m = getModel();
    const trial = this._getSummary().npc.trials[index] || m.emptyNpcTrial();
    const ttn = !!trial.ttn;
    const disabledAttr = ttn ? ' disabled' : '';
    const breakVal = fieldInputValue(trial.breakCm);
    const recVal = fieldInputValue(trial.recoveryCm);
    const stepBtn = (field, label, delta, test) =>
      `<button type="button" class="vt-btn vt-btn--secondary bnear-step-btn" data-bnear-action="npc-step" ` +
      `data-trial="${index}" data-field="${field}" data-delta="${delta}" data-test="${test}" ` +
      `aria-label="Lần ${index + 1}: ${delta > 0 ? 'tăng' : 'giảm'} ${label} 0.5 cm"${disabledAttr}>` +
      `${delta > 0 ? '+' : '−'}0.5</button>`;
    return `<div class="bnear-trial" data-test="bnear-npc-trial-${index + 1}">` +
      `<h4 class="bnear-trial__title">Lần ${index + 1}</h4>` +
      `<div class="bnear-field"><span class="bnear-field__label">Break (cm)</span>` +
      `<div class="bnear-stepper">` +
      `${stepBtn('breakCm', 'Break', -0.5, `bnear-npc-break-${index}-minus`)}` +
      `<input type="number" inputmode="decimal" class="bnear-input" id="bnear-npc-break-${index}" ` +
      `data-bnear-field="npc.trials.${index}.breakCm" data-test="bnear-npc-break-${index}" ` +
      `min="0" max="50" step="0.5" placeholder="0–50" value="${esc(breakVal)}"${disabledAttr}>` +
      `${stepBtn('breakCm', 'Break', 0.5, `bnear-npc-break-${index}-plus`)}` +
      `</div></div>` +
      `<div class="bnear-field"><span class="bnear-field__label">Recovery (cm)</span>` +
      `<div class="bnear-stepper">` +
      `${stepBtn('recoveryCm', 'Recovery', -0.5, `bnear-npc-recovery-${index}-minus`)}` +
      `<input type="number" inputmode="decimal" class="bnear-input" id="bnear-npc-recovery-${index}" ` +
      `data-bnear-field="npc.trials.${index}.recoveryCm" data-test="bnear-npc-recovery-${index}" ` +
      `min="0" max="50" step="0.5" placeholder="0–50" value="${esc(recVal)}"${disabledAttr}>` +
      `${stepBtn('recoveryCm', 'Recovery', 0.5, `bnear-npc-recovery-${index}-plus`)}` +
      `</div></div>` +
      `<button type="button" id="bnear-npc-ttn-${index}" class="vt-btn vt-btn--secondary bnear-ttn-btn${ttn ? ' is-active' : ''}" ` +
      `data-bnear-action="npc-ttn" data-trial="${index}" data-test="bnear-npc-ttn-${index}" ` +
      `aria-pressed="${ttn ? 'true' : 'false'}" ` +
      `aria-label="Lần ${index + 1}: TTN — Đến mũi (0 cm)">TTN</button>` +
      `</div>`;
  },

  _npcPanelHtml() {
    const m = getModel();
    const s = this._getSummary();
    const npc = s.npc;
    const sum = m.computeNpcSummary(npc);
    const targetOpts = m.NPC_TARGET_TYPES.map((t) =>
      `<option value="${esc(t.id)}"${npc.targetType === t.id ? ' selected' : ''}>${esc(t.label)}</option>`
    ).join('');
    const eyeOpts = m.DEVIATING_EYES.map((e) =>
      `<option value="${esc(e.id)}"${npc.deviatingEye === e.id ? ' selected' : ''}>${esc(e.label)}</option>`
    ).join('');
    const avgBreak = sum.count > 0 && sum.avgBreakCm !== null ? m.formatNpcCm(sum.avgBreakCm) : '—';
    const avgRec = sum.count > 0 && sum.avgRecoveryCm !== null ? m.formatNpcCm(sum.avgRecoveryCm) : '—';
    const gap = sum.count > 0 && sum.gapCm !== null ? m.formatNpcCm(sum.gapCm) : '—';
    const fatigueText = sum.count === 0 ? 'Chưa đo' : (sum.fatigue ? 'Có mệt quy tụ' : 'Không mệt quy tụ');
    const warnText = sum.warnings.join('; ');
    const trialsHtml = [0, 1, 2].map((i) => this._npcTrialHtml(i)).join('');
    const redHidden = npc.targetType === 'penlight_red' ? '' : ' hidden';
    return (
      `<div id="bnear-panel-npc" class="bnear-panel" data-bnear-panel="npc" role="tabpanel" ` +
      `aria-label="NPC" data-test="bnear-panel-npc"${this._tab === 'npc' ? '' : ' hidden'}>` +
      `<section class="bnear-card" data-test="bnear-card-npc">` +
      `<h2 class="bnear-card__title">NPC — Điểm gần quy tụ (Near Point of Convergence)</h2>` +
      `<div class="bnear-toolbar">` +
      `<label class="bnear-field" for="bnear-npc-target"><span class="bnear-field__label">Vật tiêu NPC</span>` +
      `<select id="bnear-npc-target" class="bnear-select" data-bnear-field="npc.targetType" ` +
      `data-test="bnear-npc-target">${targetOpts}</select></label>` +
      `<label class="bnear-field" for="bnear-npc-eye"><span class="bnear-field__label">Mắt tách</span>` +
      `<select id="bnear-npc-eye" class="bnear-select" data-bnear-field="npc.deviatingEye" ` +
      `data-test="bnear-npc-eye">${eyeOpts}</select></label>` +
      `</div>` +
      `<div class="bnear-npc-table-wrap"><div class="bnear-npc-trials">${trialsHtml}</div></div>` +
      `<p class="bnear-muted" id="bnear-npc-red-note" data-test="bnear-npc-red-note"${redHidden}>` +
      `${esc(m.PENLIGHT_RED_NOTE)}</p>` +
      `<div class="bnear-npc-summary" data-test="bnear-npc-summary">` +
      `<span>Break TB <strong id="bnear-npc-avg-break" data-test="bnear-npc-avg-break">${esc(avgBreak)}</strong> cm</span>` +
      `<span>Recovery TB <strong id="bnear-npc-avg-rec" data-test="bnear-npc-avg-rec">${esc(avgRec)}</strong> cm</span>` +
      `<span>Khoảng <strong id="bnear-npc-gap" data-test="bnear-npc-gap">${esc(gap)}</strong> cm</span>` +
      `<span><strong id="bnear-npc-count" data-test="bnear-npc-count">${sum.count}</strong> lần</span>` +
      `<span id="bnear-npc-fatigue" data-test="bnear-npc-fatigue">${esc(fatigueText)}</span>` +
      `</div>` +
      `<p id="bnear-npc-warnings" class="bnear-flag--warn" data-test="bnear-npc-warnings" role="status"` +
      `${warnText ? '' : ' hidden'}>${esc(warnText)}</p>` +
      `<label class="bnear-note-field" for="bnear-npc-note">Ghi chú NPC (≤120 ký tự)` +
      `<textarea id="bnear-npc-note" class="bnear-note-input" data-bnear-field="npc.note" ` +
      `data-test="bnear-npc-note" maxlength="120" rows="2" ` +
      `placeholder="Ghi chú ngắn (không gửi Remote)">${esc(npc.note)}</textarea></label>` +
      `</section></div>`
    );
  },

  _nraPraCardHtml(key) {
    const m = getModel();
    const s = this._getSummary();
    const isPra = key === 'pra';
    const entry = s.nra_pra[key];
    const prefix = isPra ? 'bnear-pra' : 'bnear-nra';
    const title = isPra
      ? 'PRA (−) — Điều tiết tương đối dương'
      : 'NRA (+) — Điều tiết tương đối âm';
    const timing = isPra ? 'Đo sau' : 'Đo trước';
    const placeholders = isPra
      ? { blurD: '-2.00', breakD: '-2.50', recoveryD: '-1.25' }
      : { blurD: '+2.00', breakD: '+2.50', recoveryD: '+2.00' };
    const fieldSpecs = [
      { field: 'blurD', slug: 'blur', label: 'Blur (D)' },
      { field: 'breakD', slug: 'break', label: 'Break (D)' },
      { field: 'recoveryD', slug: 'recovery', label: 'Recovery (D)' },
    ];
    const fieldHtml = fieldSpecs.map((spec) => {
      const f = spec.field;
      const id = `${prefix}-${spec.slug}`;
      const blurAbsent = f === 'blurD' && !!entry.blurAbsent;
      const val = fieldInputValue(entry[f]);
      const ph = blurAbsent ? 'X' : placeholders[f];
      const disabledAttr = blurAbsent ? ' disabled' : '';
      const stepBtn = (delta) =>
        `<button type="button" class="vt-btn vt-btn--secondary bnear-step-btn" data-bnear-action="diopter-step" ` +
        `data-entry="${key}" data-field="${f}" data-delta="${delta}" data-test="${id}-${delta > 0 ? 'plus' : 'minus'}" ` +
        `aria-label="${isPra ? 'PRA' : 'NRA'} ${spec.label}: ${delta > 0 ? 'tăng' : 'giảm'} 0.25 D"` +
        `${blurAbsent ? ' disabled' : ''}>${delta > 0 ? '+0.25' : '−0.25'}</button>`;
      const absentHtml = f === 'blurD'
        ? `<label class="bnear-blur-absent" for="${id}-absent">` +
          `<input type="checkbox" id="${id}-absent" data-bnear-field="nra_pra.${key}.blurAbsent" ` +
          `data-test="${id}-absent"${entry.blurAbsent ? ' checked' : ''}>` +
          `<span>Không có Nhòe (X)</span></label>`
        : '';
      return `<div class="bnear-diopter-field">` +
        `<span class="bnear-diopter-field__label">${spec.label}</span>` +
        `<div class="bnear-stepper">${stepBtn(-0.25)}` +
        `<input type="number" inputmode="decimal" step="0.25" class="bnear-input" id="${id}" ` +
        `data-bnear-field="nra_pra.${key}.${f}" data-test="${id}" placeholder="${ph}" ` +
        `value="${esc(val)}"${disabledAttr}>${stepBtn(0.25)}</div>` +
        `${absentHtml}</div>`;
    }).join('');
    const formatted = isPra ? m.formatPra(entry) : m.formatNra(entry);
    const summaryText = `${isPra ? 'PRA' : 'NRA'}: ${formatted}`;
    const evalInfo = isPra ? m.evaluatePra(entry) : m.evaluateNra(entry);
    let verdictText = isPra ? 'Chưa đo PRA' : 'Chưa đo NRA';
    let tone = '';
    if (evalInfo.status !== 'unmeasured') {
      verdictText = evalInfo.label || evalInfo.warning || '';
      tone = evalInfo.normal ? '' : 'warning';
    }
    return (
      `<div class="bnear-nrapra-card${isPra ? ' bnear-nrapra-card--pra' : ''}" ` +
      `data-test="bnear-nrapra-card-${key}">` +
      `<h3 class="bnear-nrapra-card__title">${title} <span class="bnear-muted">· ${timing}</span></h3>` +
      `<div class="bnear-diopter-row">${fieldHtml}</div>` +
      `<p class="bnear-nrapra-summary" id="${prefix}-summary" data-test="${prefix}-summary">${esc(summaryText)}</p>` +
      `<p class="bnear-nrapra-verdict" id="${prefix}-verdict" data-test="${prefix}-verdict"` +
      `${tone ? ` data-tone="${tone}"` : ''}>${esc(verdictText)}</p>` +
      `</div>`
    );
  },

  _nraPraPanelHtml() {
    const m = getModel();
    const s = this._getSummary();
    const cal = this._getCalibration();
    const size = s.nra_pra.targetSize;
    const metrics = this._getTargetMetricsFor(cal, size);
    const letters = this._targetLettersHtml(cal, metrics);
    const meta = this._targetMetaText(cal, metrics);
    const sizeBtns = m.NEAR_TARGETS.map((t) => {
      const active = size === t.id;
      return `<button type="button" class="vt-btn vt-btn--secondary bnear-target-btn${active ? ' is-active' : ''}" ` +
        `data-bnear-action="target-size" data-size="${esc(t.id)}" ` +
        `data-test="bnear-target-size-${esc(t.id.replace('/', '-'))}" ` +
        `aria-pressed="${active ? 'true' : 'false'}">${esc(t.id)}</button>`;
    }).join('');
    return (
      `<div id="bnear-panel-nra_pra" class="bnear-panel" data-bnear-panel="nra_pra" role="tabpanel" ` +
      `aria-label="NRA / PRA" data-test="bnear-panel-nra_pra"${this._tab === 'nra_pra' ? '' : ' hidden'}>` +
      `<section class="bnear-card" data-test="bnear-card-nrapra">` +
      `<h2 class="bnear-card__title">NRA / PRA — Điều tiết tương đối tại 40 cm (OU, BCVA)</h2>` +
      `<p class="bnear-process-note" data-test="bnear-nrapra-process">${esc(m.NRA_PRA_PROCEDURE_NOTE)}</p>` +
      `<div class="bnear-target-box" data-test="bnear-target-box">` +
      `<div class="bnear-target-toolbar">` +
      `<strong>Tiêu bản nhìn gần 40 cm</strong>` +
      `<div class="bnear-target-controls">` +
      `<div class="vt-segmented bnear-segmented" role="group" aria-label="Cỡ chữ tiêu bản nhìn gần">${sizeBtns}</div>` +
      `<button type="button" id="bnear-target-prev" class="vt-btn vt-btn--secondary bnear-target-btn" ` +
      `data-bnear-action="target-prev" data-test="bnear-target-prev" aria-label="Bộ chữ trước">←</button>` +
      `<button type="button" id="bnear-target-next" class="vt-btn vt-btn--secondary bnear-target-btn" ` +
      `data-bnear-action="target-next" data-test="bnear-target-next" aria-label="Bộ chữ sau">→</button>` +
      `<button type="button" id="bnear-target-toggle" class="vt-btn vt-btn--secondary bnear-target-btn" ` +
      `data-bnear-action="target-toggle" data-test="bnear-target-toggle">` +
      `${this._targetVisible ? 'Ẩn tiêu bản' : 'Hiện tiêu bản'}</button>` +
      `</div></div>` +
      `<p id="bnear-calib-warning" class="bnear-calib-warning" role="status" ` +
      `data-test="bnear-calib-warning"${cal.calibrated ? ' hidden' : ''}>${esc(m.CALIB_WARNING_TEXT)}</p>` +
      `<div id="bnear-target-stage" class="bnear-target-stage" role="button" tabindex="0" ` +
      `data-bnear-action="target-next" data-test="bnear-target-stage" ` +
      `aria-label="Bấm để đổi bộ chữ Sloan">` +
      `<div id="bnear-target-letters" class="bnear-target-letters" data-test="bnear-target-letters"` +
      `${this._targetVisible ? '' : ' hidden'}>${letters}</div>` +
      `<span id="bnear-target-hidden-note" class="bnear-muted"` +
      `${this._targetVisible ? ' hidden' : ''}>Tiêu bản đang ẩn</span>` +
      `</div>` +
      `<p id="bnear-target-meta" class="bnear-target-meta" data-test="bnear-target-meta">${esc(meta)}</p>` +
      `</div>` +
      `<div class="bnear-nrapra-grid">` +
      `${this._nraPraCardHtml('nra')}${this._nraPraCardHtml('pra')}` +
      `</div>` +
      `<label class="bnear-note-field" for="bnear-nrapra-note">Ghi chú NRA/PRA (≤120 ký tự)` +
      `<textarea id="bnear-nrapra-note" class="bnear-note-input" data-bnear-field="nra_pra.note" ` +
      `data-test="bnear-nrapra-note" maxlength="120" rows="2" ` +
      `placeholder="Ghi chú ngắn (không gửi Remote)">${esc(s.nra_pra.note)}</textarea></label>` +
      `</section></div>`
    );
  },

  _stageHtml() {
    return this._cissPanelHtml() + this._npcPanelHtml() + this._nraPraPanelHtml();
  },

  _hudTopHtml() {
    const m = getModel();
    const s = this._getSummary();
    return renderVtHudTop({
      id: 'bnear-hud',
      testId: 'bnear-hud',
      className: 'bnear-hud',
      title: BNA_LABEL,
      titleTag: 'h1',
      titleClass: 'bnear-hud__title',
      items: [
        { label: 'CISS', value: m.formatCissHud(s.ciss), id: 'bnear-hud-ciss', test: 'bnear-hud-ciss' },
        { label: 'NPC', value: m.formatNpcHud(s.npc), id: 'bnear-hud-npc', test: 'bnear-hud-npc' },
        { label: 'NRA', value: m.formatNra(s.nra_pra.nra), id: 'bnear-hud-nra', test: 'bnear-hud-nra' },
        { label: 'PRA', value: m.formatPra(s.nra_pra.pra), id: 'bnear-hud-pra', test: 'bnear-hud-pra' },
        { label: 'Cự ly', value: '40 cm', id: 'bnear-hud-distance', test: 'bnear-hud-distance' },
      ],
      ariaLabel: 'Thông số Khám Hai mắt & Điều tiết Gần',
    });
  },

  _hudBottomHtml() {
    const tabs = BNA_TABS.map((tab) => {
      const active = this._tab === tab.id;
      return `<button type="button" id="bnear-tab-${tab.id}" class="vt-btn vt-btn--secondary bnear-tab-btn${active ? ' is-active' : ''}" ` +
        `data-bnear-action="tab" data-tab="${esc(tab.id)}" data-test="bnear-tab-${esc(tab.id)}" ` +
        `aria-pressed="${active ? 'true' : 'false'}">${esc(tab.label)}</button>`;
    }).join('');
    const actionsHtml = `
      <div class="bnear-row bnear-row--primary" data-test="bnear-row-primary">
        <div class="vt-segmented bnear-segmented" role="group" aria-label="Chọn tab nghiệm pháp">${tabs}</div>
        <button type="button" id="bnear-reset-btn" class="vt-btn vt-btn--secondary bnear-action-btn" data-bnear-action="reset" data-test="bnear-reset-btn">↺ Đặt lại</button>
      </div>
      <div class="bnear-row bnear-row--secondary" data-test="bnear-row-secondary">
        <p id="bnear-hint" class="bnear-hint" data-test="bnear-hint" role="status"></p>
        <span class="bnear-spacer"></span>
        <button type="button" id="bnear-save-btn" class="vt-btn vt-btn--save bnear-save-btn" data-bnear-action="save" data-test="bnear-save-btn">
          <span data-vt-save-label>${BNA_SAVE_LABEL}</span>
        </button>
        ${renderVtDocsLink({
          href: VT_DOCS_HREF.binocularNear,
          id: 'bnear-doc-link',
          testId: 'bnear-doc-link',
          className: 'bnear-doc-link',
        })}
      </div>`;

    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const bannerHtml = renderNoSessionBanner({
      bannerId: 'bnear-no-session',
      startButtonId: 'bnear-start-exam-btn',
      startButtonTestId: 'bnear-start-exam-btn',
      hidden: hasSession,
    });

    return renderVtHudBottom({
      id: 'bnear-controls',
      testId: 'bnear-controls',
      className: 'bnear-controls',
      actionsClassName: 'bnear-actions',
      actionsHtml,
      hint: '1/2/3 chuyển tab · S lưu (khi không gõ ô) · Esc thoát',
      bannerHtml,
      ariaLabel: 'Thao tác Khám Hai mắt & Điều tiết Gần',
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
      <div id="bnear-root" class="vt-shell vt-shell--vertical bnear-shell bnear-root" data-test="bnear-root">
        ${this._hudTopHtml()}
        <div id="bnear-stage" class="vt-stage bnear-stage" data-test="bnear-stage" style="background:#FFFFFF">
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
    try {
      if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
        window.__remotePublishMirror();
      }
    } catch (_err) { /* Remote tuỳ chọn */ }
  },

  _bindDom() {
    if (typeof document === 'undefined') return;
    const root = byId('bnear-root');
    if (!root || typeof root.addEventListener !== 'function') return;

    root.addEventListener('click', (e) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-bnear-action], [data-vt-action="start-exam"]')
        : null;
      if (!target) return;
      const action = target.dataset.bnearAction ||
        (target.dataset.vtAction === 'start-exam' ? 'start-exam' : '');
      switch (action) {
        case 'tab': this._setTab(target.dataset.tab); break;
        case 'reset': this._requestReset(); break;
        case 'save': this._saveResult(); break;
        case 'start-exam': {
          const btn = byId('start-exam-btn');
          if (btn && typeof btn.click === 'function') btn.click();
          break;
        }
        case 'ciss-age': this._setCissAgeGroup(target.dataset.age); break;
        case 'ciss-score':
          this._setCissScore(Number(target.dataset.question), Number(target.dataset.score));
          break;
        case 'npc-step':
          this._nudgeNpcField(Number(target.dataset.trial), target.dataset.field, Number(target.dataset.delta));
          break;
        case 'npc-ttn': this._toggleNpcTtn(Number(target.dataset.trial)); break;
        case 'target-size': this._setTargetSize(target.dataset.size); break;
        case 'target-prev': this._changeTarget(-1); break;
        case 'target-next': this._changeTarget(1); break;
        case 'target-toggle': this._toggleTargetVisible(); break;
        case 'diopter-step':
          this._nudgeNraPraField(target.dataset.entry, target.dataset.field, Number(target.dataset.delta));
          break;
        default: break;
      }
    });

    const onFieldChange = (e, forceSync) => {
      const target = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-bnear-field]')
        : null;
      if (!target) return;
      const isCheckbox = target.type === 'checkbox';
      if (e.type === 'input' && (isCheckbox || target.tagName === 'SELECT')) return;
      const value = isCheckbox ? !!target.checked : target.value;
      this._setField(target.dataset.bnearField, value);
      if (forceSync) this._syncOneControl(target);
    };
    root.addEventListener('input', (e) => onFieldChange(e, false));
    root.addEventListener('change', (e) => onFieldChange(e, true));
  },

  _requestReset() {
    if (this._hasAnyData()) {
      confirmDestructiveAction({
        title: 'Đặt lại Khám Hai mắt & Điều tiết Gần',
        message: 'Xóa toàn bộ dữ liệu CISS · NPC · NRA/PRA đang nhập trên biểu mẫu?',
        confirmLabel: 'Đặt lại',
        cancelLabel: 'Hủy',
        type: 'warning',
      }).then((ok) => { if (ok) this._resetForm(); });
    } else {
      this._resetForm();
    }
  },

  _syncOneControl(el) {
    if (!el || !el.dataset) return;
    const val = this._stateValue(el.dataset.bnearField);
    if (el.type === 'checkbox') {
      el.checked = !!val;
    } else {
      el.value = (val === null || val === undefined) ? '' : String(val);
    }
  },

  _syncInputs(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const active = (typeof document !== 'undefined' && document.activeElement)
      ? document.activeElement
      : null;
    root.querySelectorAll('[data-bnear-field]').forEach((el) => {
      if (el === active) return;
      const val = this._stateValue(el.dataset.bnearField);
      if (el.type === 'checkbox') {
        el.checked = !!val;
      } else {
        el.value = (val === null || val === undefined) ? '' : String(val);
      }
    });
  },

  _refreshView() {
    if (typeof document === 'undefined') return;
    const root = byId('bnear-root');
    if (!root) return;

    this._syncSession();

    const m = getModel();
    const s = this._getSummary();
    const setText = (id, text) => {
      const el = byId(id);
      if (el) el.textContent = text;
    };

    // HUD trên
    setText('bnear-hud-ciss', m.formatCissHud(s.ciss));
    setText('bnear-hud-npc', m.formatNpcHud(s.npc));
    setText('bnear-hud-nra', m.formatNra(s.nra_pra.nra));
    setText('bnear-hud-pra', m.formatPra(s.nra_pra.pra));
    setText('bnear-hud-distance', '40 cm');

    // Tab / panel
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll('[data-bnear-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.bnearPanel !== this._tab;
      });
      root.querySelectorAll('.bnear-tab-btn').forEach((btn) => {
        const active = btn.dataset.tab === this._tab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    // CISS
    const cissSum = m.computeCissSummary(s.ciss);
    setText('bnear-ciss-answered', String(cissSum.answeredCount));
    setText('bnear-ciss-total', cissSum.complete ? String(cissSum.totalScore) : '—');
    const verdictEl = byId('bnear-ciss-verdict');
    if (verdictEl) {
      let verdict = 'Chưa đo';
      if (cissSum.answeredCount > 0 && !cissSum.complete) {
        verdict = `Chưa hoàn thành (${cissSum.answeredCount}/15)`;
      } else if (cissSum.complete) {
        verdict = `${cissSum.positive ? 'Dương tính' : 'Âm tính'} (ngưỡng ≥${cissSum.threshold})`;
      }
      verdictEl.textContent = verdict;
      if (cissSum.complete) verdictEl.setAttribute('data-positive', cissSum.positive ? 'true' : 'false');
      else verdictEl.removeAttribute('data-positive');
    }
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll('.bnear-age-btn').forEach((btn) => {
        const active = btn.dataset.age === s.ciss.ageGroup;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      root.querySelectorAll('.bnear-score-btn').forEach((btn) => {
        const q = Number(btn.dataset.question);
        const sc = Number(btn.dataset.score);
        const active = s.ciss.answers[q] === sc;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    // NPC
    const npcSum = m.computeNpcSummary(s.npc);
    const hasNpc = npcSum.count > 0;
    setText('bnear-npc-avg-break',
      hasNpc && npcSum.avgBreakCm !== null ? m.formatNpcCm(npcSum.avgBreakCm) : '—');
    setText('bnear-npc-avg-rec',
      hasNpc && npcSum.avgRecoveryCm !== null ? m.formatNpcCm(npcSum.avgRecoveryCm) : '—');
    setText('bnear-npc-gap', hasNpc && npcSum.gapCm !== null ? m.formatNpcCm(npcSum.gapCm) : '—');
    setText('bnear-npc-count', String(npcSum.count));
    setText('bnear-npc-fatigue',
      !hasNpc ? 'Chưa đo' : (npcSum.fatigue ? 'Có mệt quy tụ' : 'Không mệt quy tụ'));
    const warnEl = byId('bnear-npc-warnings');
    if (warnEl) {
      const warnText = npcSum.warnings.join('; ');
      warnEl.hidden = !(hasNpc && warnText);
      warnEl.textContent = hasNpc ? warnText : '';
    }
    const redNote = byId('bnear-npc-red-note');
    if (redNote) redNote.hidden = s.npc.targetType !== 'penlight_red';

    for (let i = 0; i < 3; i++) {
      const trial = s.npc.trials[i] || m.emptyNpcTrial();
      const ttn = !!trial.ttn;
      const ttnBtn = byId(`bnear-npc-ttn-${i}`);
      if (ttnBtn) {
        ttnBtn.classList.toggle('is-active', ttn);
        ttnBtn.setAttribute('aria-pressed', ttn ? 'true' : 'false');
      }
      const breakEl = byId(`bnear-npc-break-${i}`);
      if (breakEl) breakEl.disabled = ttn;
      const recEl = byId(`bnear-npc-recovery-${i}`);
      if (recEl) recEl.disabled = ttn;
      if (typeof root.querySelectorAll === 'function') {
        root.querySelectorAll(`[data-bnear-action="npc-step"][data-trial="${i}"]`).forEach((btn) => {
          btn.disabled = ttn;
        });
      }
    }

    // NRA / PRA
    ['nra', 'pra'].forEach((key) => {
      const entry = s.nra_pra[key];
      const isPra = key === 'pra';
      const formatted = isPra ? m.formatPra(entry) : m.formatNra(entry);
      setText(`bnear-${key}-summary`, `${isPra ? 'PRA' : 'NRA'}: ${formatted}`);
      const evalInfo = isPra ? m.evaluatePra(entry) : m.evaluateNra(entry);
      const verdict = byId(`bnear-${key}-verdict`);
      if (verdict) {
        if (evalInfo.status === 'unmeasured') {
          verdict.textContent = isPra ? 'Chưa đo PRA' : 'Chưa đo NRA';
          verdict.removeAttribute('data-tone');
        } else {
          verdict.textContent = evalInfo.label || evalInfo.warning || '';
          if (evalInfo.normal) verdict.removeAttribute('data-tone');
          else verdict.setAttribute('data-tone', 'warning');
        }
      }
      const blurEl = byId(`bnear-${key}-blur`);
      if (blurEl) {
        blurEl.disabled = !!entry.blurAbsent;
        blurEl.placeholder = entry.blurAbsent ? 'X' : (isPra ? '-2.00' : '+2.00');
      }
      const absentEl = byId(`bnear-${key}-blur-absent`);
      if (absentEl) absentEl.checked = !!entry.blurAbsent;
      if (typeof root.querySelectorAll === 'function') {
        root.querySelectorAll(`[data-bnear-action="diopter-step"][data-entry="${key}"][data-field="blurD"]`)
          .forEach((btn) => { btn.disabled = !!entry.blurAbsent; });
      }
    });

    // Tiêu bản 40 cm
    const cal = this._getCalibration();
    const size = s.nra_pra.targetSize;
    const metrics = this._getTargetMetricsFor(cal, size);
    const calWarn = byId('bnear-calib-warning');
    if (calWarn) {
      calWarn.hidden = !!cal.calibrated;
      calWarn.textContent = m.CALIB_WARNING_TEXT;
    }
    const toggleBtn = byId('bnear-target-toggle');
    if (toggleBtn) toggleBtn.textContent = this._targetVisible ? 'Ẩn tiêu bản' : 'Hiện tiêu bản';
    const lettersEl = byId('bnear-target-letters');
    if (lettersEl) {
      lettersEl.innerHTML = this._targetLettersHtml(cal, metrics);
      lettersEl.hidden = !this._targetVisible;
    }
    const hiddenNote = byId('bnear-target-hidden-note');
    if (hiddenNote) hiddenNote.hidden = this._targetVisible;
    setText('bnear-target-meta', this._targetMetaText(cal, metrics));
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll('.bnear-target-btn[data-size]').forEach((btn) => {
        const active = btn.dataset.size === size;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    // Sync controls ↔ state
    this._syncInputs(root);

    // Hint / validation
    const validation = m.validateBinocularNear(s);
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const hintEl = byId('bnear-hint');
    let hintText = '';
    let hintTone = '';
    if (validation.errors.length) {
      hintText = '⚠️ ' + validation.errors[0];
      hintTone = 'warning';
    } else if (!hasSession) {
      hintText = 'Chưa mở phiên khám — chưa thể lưu vào EMR.';
      hintTone = 'warning';
    } else if (this._statusMessage) {
      hintText = this._statusMessage;
      hintTone = this._saved ? 'success' : (this._saveAttempted ? 'warning' : '');
    } else {
      const parts = [];
      if (m.isCissTouched(s.ciss)) parts.push(`CISS ${m.formatCissHud(s.ciss)}`);
      if (m.isNpcTouched(s.npc)) parts.push(`NPC ${m.formatNpcHud(s.npc)}`);
      if (m.isNraTouched(s.nra_pra) || m.isPraTouched(s.nra_pra)) {
        parts.push(`NRA/PRA ${m.formatNra(s.nra_pra.nra)} · ${m.formatPra(s.nra_pra.pra)}`);
      }
      hintText = parts.length
        ? parts.join(' · ')
        : 'Chọn tab CISS / NPC / NRA-PRA để nhập, rồi bấm Lưu vào EMR (S).';
    }
    if (hintEl) {
      hintEl.textContent = hintText;
      if (hintTone) hintEl.setAttribute('data-tone', hintTone);
      else hintEl.removeAttribute('data-tone');
    }

    this._updateSessionUI();
  },

  _updateSessionUI() {
    if (typeof document === 'undefined') return;
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;
    const banner = byId('bnear-no-session');
    if (banner) banner.hidden = hasSession;

    const saveBtn = byId('bnear-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: BNA_SAVE_LABEL,
        blockedLabel: BNA_SAVE_LABEL,
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }
  },

  // ---------- Keyboard (không tự nghe phím S — global đảm nhiệm) ----------
  _isKeyBlocked() {
    try {
      if (typeof document === 'undefined') return false;
      const sidebar = byId('sidebar');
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
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.dataset &&
        e.target.dataset.bnearAction === 'target-next') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this._changeTarget(1);
      return;
    }
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this._setTab(e.key === '1' ? 'ciss' : (e.key === '2' ? 'npc' : 'nra_pra'));
      return;
    }
    // Phím S do setupUnifiedSaveShortcut() ở main.js xử lý — không nghe tại đây.
  },

  // ---------- EMR save (thật, chặn fake-save) ----------
  buildEmrPayload() {
    this._summary = getModel().normalizeBinocularNearAssessment(this._getSummary());
    return getModel().buildBinocularNearEmrPayload(this._summary);
  },

  _saveResult() {
    const m = getModel();
    const s = this._getSummary();
    const hasSession = typeof window !== 'undefined' && !!window.__currentExam;

    if (!hasSession) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa mở phiên khám — dữ liệu vẫn giữ trên biểu mẫu.';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — Khám Hai mắt & Điều tiết Gần chưa được lưu.', 'warning');
      }
      return false;
    }

    if (!m.hasAnyData(s)) {
      this._saveAttempted = true;
      this._saved = false;
      this._statusMessage = 'Chưa có dữ liệu — nhập ít nhất một phần CISS, NPC hoặc NRA/PRA.';
      this._refreshView();
      if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa có dữ liệu để lưu Khám Hai mắt & Điều tiết Gần.', 'warning');
      }
      return false;
    }

    const validation = m.validateBinocularNear(s);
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

    const payload = m.buildBinocularNearEmrPayload(s);
    this._summary = payload.binocular_near_payload;
    const Ctor = typeof CustomEvent !== 'undefined'
      ? CustomEvent
      : (typeof window !== 'undefined' ? window.CustomEvent : null);
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && Ctor) {
      document.dispatchEvent(new Ctor('visionTestCompleted', { detail: payload, bubbles: true }));
    }

    this._saved = true;
    this._saveAttempted = false;
    this._statusMessage = 'Đã lưu Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA) vào hồ sơ phiên khám.';
    this._refreshView();
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu Khám Hai mắt & Điều tiết Gần (OU) vào bệnh án.', 'success');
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
    this._tab = 'ciss';
    this._resetFormState();
  },
};

export default binocularNearAssessmentModule;
export { binocularNearAssessmentModule };
