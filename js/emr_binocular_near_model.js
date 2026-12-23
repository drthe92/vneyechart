/**
 * emr_binocular_near_model.js — Lõi dữ liệu dùng chung cho A2:
 * Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA).
 *
 * UMD classic script: gắn globalThis.EmrBinocularNearModel (dùng cho
 * modules/binocular_near_assessment.js, clinical_report.js,
 * clinical_interpretation.js, emr_record_builder.js, remote_adapters.js)
 * và module.exports (unit test Node).
 *
 * Chỉ chứa hàm thuần: hằng số CISS tiếng Việt + disclaimer, parse/clamp/
 * validate CISS/NPC/NRA-PRA, tính điểm/TB/fatigue, format, payload EMR phẳng,
 * nhận định tham chiếu + tổng hợp chéo CI/AI, HTML khối báo cáo và hydrate
 * theo phiên.
 */
(function attachEmrBinocularNearModel(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EmrBinocularNearModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildModel(root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const TEST_ID = 'binocular-near-assessment';
  const TEST_TYPE = 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)';
  const TEST_SHORT_LABEL = 'CISS · NPC · NRA/PRA';

  const CISS_TRANSLATION_DISCLAIMER =
    'Bản dịch tiếng Việt nội bộ tham khảo theo thang đo CISS (CITT), ' +
    'chưa qua kiểm định tâm lý học chính thức (unvalidated Vietnamese translation); ' +
    'chỉ dùng hỗ trợ sàng lọc triệu chứng lâm sàng, không thay thế chẩn đoán của bác sĩ.';

  const LIMITS = Object.freeze({
    noteLen: 120,
    cissQuestionCount: 15,
  });

  // ================================================================
  //  CISS — 15 câu tiếng Việt (thang 0–4)
  // ================================================================

  const CISS_QUESTIONS = Object.freeze([
    'Mắt có cảm thấy mệt mỏi khi đọc sách hoặc làm việc nhìn gần không?',
    'Mắt có cảm thấy khó chịu khi đọc sách hoặc làm việc nhìn gần không?',
    'Có bị đau đầu khi đọc sách hoặc làm việc nhìn gần không?',
    'Có cảm thấy buồn ngủ khi đọc sách hoặc làm việc nhìn gần không?',
    'Có bị mất tập trung khi đọc sách hoặc làm việc nhìn gần không?',
    'Có gặp khó khăn trong việc ghi nhớ những gì vừa đọc không?',
    'Có nhìn thấy hai hình (song thị) khi đọc sách hoặc làm việc nhìn gần không?',
    'Có thấy chữ di chuyển, nhảy nhót, trôi nổi hoặc bơi trên trang giấy khi đọc không?',
    'Có cảm thấy mình đọc chậm hơn bình thường không?',
    'Mắt có cảm thấy đau nhức khi đọc sách hoặc làm việc nhìn gần không?',
    'Mắt có cảm thấy nhức sâu bên trong mắt khi đọc sách hoặc làm việc nhìn gần không?',
    'Có cảm thấy căng tức hoặc "kéo căng" quanh mắt khi đọc sách hoặc làm việc nhìn gần không?',
    'Có thấy chữ bị nhòe hoặc mất nét khi đọc sách hoặc làm việc nhìn gần không?',
    'Có bị mất dấu dòng (quên vị trí đang đọc) khi đọc sách hoặc làm việc nhìn gần không?',
    'Có phải đọc đi đọc lại cùng một dòng chữ không?',
  ]);

  const CISS_SCALE = Object.freeze([
    Object.freeze({ score: 0, label: 'Không bao giờ' }),
    Object.freeze({ score: 1, label: 'Hiếm khi' }),
    Object.freeze({ score: 2, label: 'Đôi khi' }),
    Object.freeze({ score: 3, label: 'Khá thường xuyên' }),
    Object.freeze({ score: 4, label: 'Luôn luôn' }),
  ]);

  const CISS_AGE_GROUPS = Object.freeze({
    child: Object.freeze({
      id: 'child',
      label: 'Trẻ em',
      optionLabel: 'Trẻ em <19t (≥16)',
      threshold: 16,
      thresholdLabel: '≥16',
    }),
    adult: Object.freeze({
      id: 'adult',
      label: 'Người lớn',
      optionLabel: 'Người lớn ≥19t (≥21)',
      threshold: 21,
      thresholdLabel: '≥21',
    }),
  });

  const CISS_AGE_OPTIONS = Object.freeze([
    CISS_AGE_GROUPS.child,
    CISS_AGE_GROUPS.adult,
  ]);

  // ================================================================
  //  NPC — Near Point of Convergence
  // ================================================================

  const NPC_TARGET_TYPES = Object.freeze([
    Object.freeze({
      id: 'accommodative',
      label: 'Vật tiêu điều tiết 20/30',
      shortLabel: '20/30',
      reportLabel: 'Vật tiêu điều tiết',
    }),
    Object.freeze({
      id: 'penlight',
      label: 'Đèn pin',
      shortLabel: 'Đèn pin',
      reportLabel: 'Đèn pin',
    }),
    Object.freeze({
      id: 'penlight_red',
      label: 'Đèn pin + kính lọc đỏ',
      shortLabel: 'Đèn + đỏ',
      reportLabel: 'Đèn pin + kính lọc đỏ',
    }),
  ]);

  const DEVIATING_EYES = Object.freeze([
    Object.freeze({ id: 'none', label: 'Chưa ghi' }),
    Object.freeze({ id: 'OD', label: 'OD' }),
    Object.freeze({ id: 'OS', label: 'OS' }),
    Object.freeze({ id: 'ALT', label: 'Luân phiên (ALT)' }),
  ]);

  const PENLIGHT_RED_NOTE =
    'Đo bằng đèn + kính lọc đỏ thường cho trị số lớn hơn vật tiêu điều tiết; đối chiếu lâm sàng.';

  const NPC_RANGE = Object.freeze({ min: 0, max: 50, step: 0.5 });
  const NPC_THRESHOLDS = Object.freeze({
    breakMaxCm: 5.0,
    recoveryMaxCm: 7.0,
    gapMaxCm: 4.0,
    fatigueDeltaCm: 3.0,
    cittBreakCm: 6.0,
  });

  // ================================================================
  //  NRA / PRA tại 40 cm
  // ================================================================

  const NRA_PRA_DISTANCE_M = 0.4;
  const NRA_PRA_DISTANCE_CM = 40;

  const NRA_RANGE = Object.freeze({ min: 0.25, max: 5.0, step: 0.25, polarity: '+' });
  const PRA_RANGE = Object.freeze({ min: 0.25, max: 9.0, step: 0.25, polarity: '-' });

  const NRA_THRESHOLDS = Object.freeze({ min: 1.5, max: 2.5, center: 2.0 });
  const PRA_THRESHOLDS = Object.freeze({ reducedBelow: 1.5, normalAtLeast: 1.75 });

  const NRA_PRA_PROCEDURE_NOTE =
    'Đo NRA (kính +) trước → PRA (kính −) sau để tránh co thắt điều tiết làm sai lệch NRA.';

  const TARGET_DISTANCE_MM = NRA_PRA_DISTANCE_M * 1000;

  function calcTargetHeightMm(arcmin) {
    const halfAngleRad = ((arcmin / 60) * Math.PI / 180) / 2;
    return 2 * TARGET_DISTANCE_MM * Math.tan(halfAngleRad);
  }

  const NEAR_TARGETS = Object.freeze([
    Object.freeze({
      id: '20/30',
      label: '20/30',
      arcmin: 7.5,
      heightMm: 0.873,
      computedHeightMm: calcTargetHeightMm(7.5),
      note: 'Chuẩn lâm sàng NRA/PRA',
    }),
    Object.freeze({
      id: '20/40',
      label: '20/40',
      arcmin: 10,
      heightMm: 1.164,
      computedHeightMm: calcTargetHeightMm(10),
      note: 'Cho bệnh nhân thị lực gần giảm nhẹ',
    }),
  ]);

  const FALLBACK_PPI = 96;
  const FALLBACK_PX_PER_MM = FALLBACK_PPI / 25.4;
  const CALIB_WARNING_TEXT =
    'Chưa hiệu chuẩn thẻ — kích thước tiêu bản chỉ mang tính minh họa';

  // ================================================================
  //  Helpers cơ bản
  // ================================================================

  function round1(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    return Math.round((n + Number.EPSILON) * 10) / 10;
  }

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function oneOfId(list, value, fallback) {
    const id = String(value == null ? '' : value);
    return list.some((item) => item.id === id) ? id : fallback;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cleanText(value, maxLen) {
    if (value === null || value === undefined) return '';
    const s = String(value).trim();
    if (!s) return '';
    return maxLen && s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function hasRawValue(value) {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim() !== '';
    return true;
  }

  function unwrapPayload(input) {
    if (input && typeof input === 'object') {
      if (input.binocular_near_payload && typeof input.binocular_near_payload === 'object') {
        return input.binocular_near_payload;
      }
      if (input.binocularNearPayload && typeof input.binocularNearPayload === 'object') {
        return input.binocularNearPayload;
      }
    }
    return input;
  }

  // ================================================================
  //  CISS — parse / compute / validate
  // ================================================================

  function parseCissAnswer(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    const s = typeof raw === 'string'
      ? raw.trim().replace(/,/g, '.')
      : raw;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return clamp(Math.round(n), 0, 4);
  }

  function resolveCissAgeGroup(patientAge) {
    const age = Number(patientAge);
    if (Number.isFinite(age) && age >= 19) return 'adult';
    return 'child';
  }

  function normalizeCissAgeGroup(ageGroup, threshold) {
    if (ageGroup === 'adult' || ageGroup === 'child') return ageGroup;
    if (Number(threshold) === 21) return 'adult';
    return 'child';
  }

  function getCissThreshold(ageGroup) {
    return CISS_AGE_GROUPS[ageGroup === 'adult' ? 'adult' : 'child'].threshold;
  }

  function emptyCiss(options = {}) {
    const ageGroup = normalizeCissAgeGroup(options.ageGroup, options.threshold);
    return {
      ageGroup,
      threshold: getCissThreshold(ageGroup),
      answers: new Array(LIMITS.cissQuestionCount).fill(null),
      answeredCount: 0,
      totalScore: null,
      positive: null,
      translationValidated: false,
    };
  }

  function computeCissSummary(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const ageGroup = normalizeCissAgeGroup(src.ageGroup, src.threshold);
    const threshold = getCissThreshold(ageGroup);
    const rawAnswers = Array.isArray(src.answers) ? src.answers : [];
    const answers = [];
    const missing = [];
    let sum = 0;
    for (let i = 0; i < LIMITS.cissQuestionCount; i++) {
      const val = parseCissAnswer(rawAnswers[i]);
      answers.push(val);
      if (val === null) {
        missing.push(i + 1);
      } else {
        sum += val;
      }
    }
    const answeredCount = LIMITS.cissQuestionCount - missing.length;
    const complete = answeredCount === LIMITS.cissQuestionCount;
    const totalScore = complete ? sum : null;
    const positive = complete ? totalScore >= threshold : null;
    return {
      ageGroup,
      threshold,
      answers,
      answeredCount,
      missing,
      complete,
      totalScore,
      positive,
      translationValidated: false,
    };
  }

  function normalizeCiss(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const summary = computeCissSummary(src);
    return {
      ageGroup: summary.ageGroup,
      threshold: summary.threshold,
      answers: summary.answers,
      answeredCount: summary.answeredCount,
      totalScore: summary.totalScore,
      positive: summary.positive,
      translationValidated: false,
    };
  }

  function isCissTouched(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const answers = Array.isArray(src.answers) ? src.answers : [];
    return answers.some((a) => parseCissAnswer(a) !== null);
  }

  function validateCiss(input) {
    const summary = computeCissSummary(input);
    const errors = [];
    if (summary.answeredCount > 0 && !summary.complete) {
      errors.push(
        `CISS chưa hoàn thành (${summary.answeredCount}/15 câu) — cần trả lời đủ 15 câu ` +
        `(còn thiếu câu: ${summary.missing.join(', ')})`
      );
    }
    return { valid: errors.length === 0, errors, summary };
  }

  function formatCissHud(input) {
    const summary = computeCissSummary(input);
    if (summary.answeredCount === 0) return 'Chưa đo';
    if (!summary.complete) return `${summary.answeredCount}/15 câu`;
    const mark = summary.positive ? ' ⚠️' : '';
    return `${summary.totalScore}/60${mark} (≥${summary.threshold})`;
  }

  function formatCissReport(input) {
    const summary = computeCissSummary(input);
    const group = CISS_AGE_GROUPS[summary.ageGroup];
    if (summary.answeredCount === 0) return 'Chưa đo';
    if (!summary.complete) return `Chưa hoàn thành (${summary.answeredCount}/15 câu)`;
    return `${summary.totalScore}/60 (${group.label}, ngưỡng ≥${summary.threshold} — ` +
      `${summary.positive ? 'Dương tính' : 'Âm tính'})`;
  }

  // ================================================================
  //  NPC — parse / compute / validate
  // ================================================================

  function parseNpcCm(raw) {
    if (raw === null || raw === undefined) return null;
    let s = raw;
    if (typeof raw === 'string') {
      s = raw.trim().replace(/,/g, '.').replace(/cm/gi, '').trim();
      if (!s) return null;
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    const snapped = Math.round(n * 2) / 2;
    return round1(clamp(snapped, NPC_RANGE.min, NPC_RANGE.max));
  }

  function emptyNpcTrial() {
    return { breakCm: null, recoveryCm: null, ttn: false };
  }

  function emptyNpc() {
    return {
      targetType: 'accommodative',
      trials: [emptyNpcTrial(), emptyNpcTrial(), emptyNpcTrial()],
      deviatingEye: 'none',
      avgBreakCm: null,
      avgRecoveryCm: null,
      fatigue: false,
      note: '',
    };
  }

  function normalizeNpcTrial(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const ttn = src.ttn === true;
    if (ttn) return { breakCm: 0, recoveryCm: 0, ttn: true };
    return {
      breakCm: parseNpcCm(src.breakCm),
      recoveryCm: parseNpcCm(src.recoveryCm),
      ttn: false,
    };
  }

  function computeNpcSummary(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const rawTrials = Array.isArray(src.trials) ? src.trials : [];
    const trials = rawTrials.slice(0, 3).map(normalizeNpcTrial);
    const dataTrials = trials.filter((t) => t.ttn || t.breakCm !== null || t.recoveryCm !== null);
    const breaks = dataTrials.filter((t) => t.breakCm !== null).map((t) => t.breakCm);
    const recoveries = dataTrials.filter((t) => t.recoveryCm !== null).map((t) => t.recoveryCm);
    const avgBreakCm = breaks.length
      ? round1(breaks.reduce((a, b) => a + b, 0) / breaks.length)
      : null;
    const avgRecoveryCm = recoveries.length
      ? round1(recoveries.reduce((a, b) => a + b, 0) / recoveries.length)
      : null;
    const gapCm = avgBreakCm !== null && avgRecoveryCm !== null
      ? round1(avgRecoveryCm - avgBreakCm)
      : null;

    let firstBreakCm = null;
    let lastBreakCm = null;
    let fatigue = false;
    if (breaks.length >= 2) {
      firstBreakCm = breaks[0];
      lastBreakCm = breaks[breaks.length - 1];
      fatigue = (lastBreakCm - firstBreakCm) >= (NPC_THRESHOLDS.fatigueDeltaCm - 1e-9);
    }

    const warnings = [];
    if (avgBreakCm !== null && avgBreakCm > NPC_THRESHOLDS.breakMaxCm) {
      warnings.push(
        `NPC giảm: Break TB ${formatNpcCm(avgBreakCm)} cm > 5.0 cm ` +
        `(đối chiếu ngưỡng CITT ≥ 6 cm)`
      );
    }
    if (avgRecoveryCm !== null && avgRecoveryCm > NPC_THRESHOLDS.recoveryMaxCm) {
      warnings.push(
        `NPC phục hồi kém: Recovery TB ${formatNpcCm(avgRecoveryCm)} cm > 7.0 cm`
      );
    }
    if (gapCm !== null && gapCm > NPC_THRESHOLDS.gapMaxCm) {
      warnings.push(
        `NPC khoảng Break–Recovery ${formatNpcCm(gapCm)} cm > 4.0 cm`
      );
    }
    if (fatigue) {
      warnings.push(
        `Mệt quy tụ: Break tăng ${formatNpcCm(lastBreakCm - firstBreakCm)} cm khi lặp lại (≥ 3.0 cm)`
      );
    }

    const normal = avgBreakCm !== null && avgRecoveryCm !== null && warnings.length === 0;
    return {
      count: dataTrials.length,
      avgBreakCm,
      avgRecoveryCm,
      gapCm,
      fatigue,
      firstBreakCm,
      lastBreakCm,
      allTtn: dataTrials.length > 0 && dataTrials.every((t) => t.ttn),
      normal,
      warnings,
    };
  }

  function normalizeNpc(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const targetType = oneOfId(NPC_TARGET_TYPES, src.targetType, 'accommodative');
    const deviatingEye = oneOfId(DEVIATING_EYES, src.deviatingEye, 'none');
    const rawTrials = Array.isArray(src.trials) ? src.trials : [];
    const trials = [0, 1, 2].map((i) => normalizeNpcTrial(rawTrials[i]));
    const note = cleanText(src.note, LIMITS.noteLen);
    const summary = computeNpcSummary({ trials });
    return {
      targetType,
      trials,
      deviatingEye,
      avgBreakCm: summary.avgBreakCm,
      avgRecoveryCm: summary.avgRecoveryCm,
      fatigue: summary.fatigue,
      note,
    };
  }

  function isNpcTouched(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const trials = Array.isArray(src.trials) ? src.trials : [];
    const trialTouched = trials.some((raw) => {
      const t = normalizeNpcTrial(raw);
      return t.ttn || t.breakCm !== null || t.recoveryCm !== null;
    });
    if (trialTouched) return true;
    const eye = src.deviatingEye;
    if (eye && eye !== 'none') return true;
    if (hasRawValue(src.note) && String(src.note).trim() !== '') return true;
    return false;
  }

  function hasNpcData(input) {
    const summary = computeNpcSummary(input);
    return summary.count > 0;
  }

  function validateNpc(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const errors = [];
    if (!isNpcTouched(src)) return { valid: true, errors };
    const normalized = normalizeNpc(src);
    const dataIndexes = [];
    normalized.trials.forEach((t, i) => {
      if (t.ttn || t.breakCm !== null || t.recoveryCm !== null) dataIndexes.push(i);
    });
    if (!dataIndexes.length) {
      errors.push('NPC cần ít nhất 1 lần đo (Break/Recovery hoặc TTN)');
    }
    dataIndexes.forEach((i) => {
      const t = normalized.trials[i];
      if (t.ttn) return;
      const label = `Lần ${i + 1}`;
      if (t.recoveryCm !== null && t.breakCm === null) {
        errors.push(`${label}: thiếu điểm Break (cm)`);
      }
      if (t.breakCm !== null && t.recoveryCm === null) {
        errors.push(`${label}: thiếu điểm Recovery (cm)`);
      }
      if (t.breakCm !== null && t.recoveryCm !== null && t.recoveryCm < t.breakCm) {
        errors.push(
          `${label}: Recovery (${formatNpcCm(t.recoveryCm)} cm) < Break (${formatNpcCm(t.breakCm)} cm)`
        );
      }
    });
    return { valid: errors.length === 0, errors };
  }

  function formatNpcCm(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return Number(value).toFixed(1);
  }

  function getNpcTargetInfo(targetType) {
    const id = oneOfId(NPC_TARGET_TYPES, targetType, 'accommodative');
    return NPC_TARGET_TYPES.find((t) => t.id === id) || NPC_TARGET_TYPES[0];
  }

  function getDeviatingEyeLabel(eyeId) {
    const id = oneOfId(DEVIATING_EYES, eyeId, 'none');
    const hit = DEVIATING_EYES.find((e) => e.id === id);
    return hit ? hit.label : 'Chưa ghi';
  }

  function formatNpcHud(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const summary = computeNpcSummary(src);
    if (summary.count === 0) return 'Chưa đo';
    if (summary.allTtn) return 'TTN';
    if (summary.avgBreakCm === null && summary.avgRecoveryCm === null) return 'Chưa đo';
    const br = formatNpcCm(summary.avgBreakCm);
    const rc = formatNpcCm(summary.avgRecoveryCm);
    const mark = summary.normal ? '' : ' ⚠️';
    return `${br} / ${rc} cm${mark}`;
  }

  function formatNpcReport(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const summary = computeNpcSummary(src);
    const target = getNpcTargetInfo(src.targetType);
    if (summary.count === 0) return 'Chưa đo';
    if (summary.allTtn) return `TTN (${summary.count} lần · ${target.reportLabel})`;
    return `${formatNpcCm(summary.avgBreakCm)} / ${formatNpcCm(summary.avgRecoveryCm)} cm ` +
      `(${summary.count} lần · ${target.reportLabel})`;
  }

  // ================================================================
  //  NRA / PRA — parse / compute / validate
  // ================================================================

  function parseDiopterValue(raw, polarity, options = {}) {
    const allowZero = options.allowZero === true;
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    let s = raw;
    if (typeof raw === 'string') {
      s = raw.trim().replace(/,/g, '.').replace(/\s+/g, '').replace(/d$/i, '');
      if (!s) return null;
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    let mag = Math.abs(n);
    if (mag < 1e-9) return allowZero ? 0 : null;
    const max = polarity === '-' ? PRA_RANGE.max : NRA_RANGE.max;
    mag = Math.round((mag + Number.EPSILON) / 0.25) * 0.25;
    if (mag === 0) return allowZero ? 0 : null;
    mag = clamp(mag, 0.25, max);
    const rounded = round2(mag);
    return polarity === '-' ? -rounded : rounded;
  }

  function parseNraValue(raw, options = {}) {
    return parseDiopterValue(raw, '+', options);
  }

  function parsePraValue(raw, options = {}) {
    return parseDiopterValue(raw, '-', options);
  }

  function emptyNraPraEntry() {
    return { blurD: null, blurAbsent: false, breakD: null, recoveryD: null };
  }

  function normalizeNraPraEntry(raw, polarity) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const blurAbsent = src.blurAbsent === true;
    return {
      blurD: blurAbsent ? null : parseDiopterValue(src.blurD, polarity),
      blurAbsent,
      breakD: parseDiopterValue(src.breakD, polarity),
      recoveryD: parseDiopterValue(src.recoveryD, polarity, { allowZero: true }),
    };
  }

  function emptyNraPra() {
    return {
      distanceM: NRA_PRA_DISTANCE_M,
      targetSize: '20/30',
      nra: emptyNraPraEntry(),
      pra: emptyNraPraEntry(),
      note: '',
    };
  }

  function normalizeNearTargetSize(size) {
    const s = String(size == null ? '' : size).trim();
    return s === '20/40' ? '20/40' : '20/30';
  }

  function normalizeNraPra(input) {
    const src = (input && typeof input === 'object') ? input : {};
    return {
      distanceM: NRA_PRA_DISTANCE_M,
      targetSize: normalizeNearTargetSize(src.targetSize),
      nra: normalizeNraPraEntry(src.nra, '+'),
      pra: normalizeNraPraEntry(src.pra, '-'),
      note: cleanText(src.note, LIMITS.noteLen),
    };
  }

  function isNraPraEntryTouched(raw) {
    if (!raw || typeof raw !== 'object') return false;
    if (raw.blurAbsent === true) return true;
    if (hasRawValue(raw.blurD) && parseDiopterValue(raw.blurD, '+') !== null) return true;
    if (hasRawValue(raw.blurD) && parseDiopterValue(raw.blurD, '-') !== null) return true;
    if (hasRawValue(raw.breakD) && (parseDiopterValue(raw.breakD, '+') !== null || parseDiopterValue(raw.breakD, '-') !== null)) return true;
    if (hasRawValue(raw.recoveryD) && (parseDiopterValue(raw.recoveryD, '+', { allowZero: true }) !== null || parseDiopterValue(raw.recoveryD, '-', { allowZero: true }) !== null)) return true;
    return false;
  }

  function isNraTouched(input) {
    const src = (input && typeof input === 'object') ? input : {};
    return isNraPraEntryTouched(src.nra);
  }

  function isPraTouched(input) {
    const src = (input && typeof input === 'object') ? input : {};
    return isNraPraEntryTouched(src.pra);
  }

  function validateNraPraEntry(entry, polarity) {
    const errors = [];
    const label = polarity === '-' ? 'PRA' : 'NRA';
    const e = normalizeNraPraEntry(entry, polarity);
    if (!e.blurAbsent && e.blurD !== null && e.breakD !== null) {
      const breakTooSmall = polarity === '-'
        ? Math.abs(e.breakD) < Math.abs(e.blurD)
        : e.breakD < e.blurD;
      if (breakTooSmall) {
        errors.push(
          polarity === '-'
            ? `${label}: |Break| (${formatDiopter(e.breakD)}) < |Blur| (${formatDiopter(e.blurD)})`
            : `${label}: Break (${formatDiopter(e.breakD)}) < Blur (${formatDiopter(e.blurD)})`
        );
      }
    }
    if (e.breakD !== null && e.recoveryD !== null) {
      const recoveryTooLarge = polarity === '-'
        ? Math.abs(e.recoveryD) > Math.abs(e.breakD)
        : e.recoveryD > e.breakD;
      if (recoveryTooLarge) {
        errors.push(
          polarity === '-'
            ? `${label}: |Recovery| (${formatDiopter(e.recoveryD)}) > |Break| (${formatDiopter(e.breakD)})`
            : `${label}: Recovery (${formatDiopter(e.recoveryD)}) > Break (${formatDiopter(e.breakD)})`
        );
      }
    }
    return errors;
  }

  function validateNraPra(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const errors = [];
    const n = normalizeNraPra(src);
    if (isNraTouched(src)) errors.push(...validateNraPraEntry(n.nra, '+'));
    if (isPraTouched(src)) errors.push(...validateNraPraEntry(n.pra, '-'));
    return { valid: errors.length === 0, errors };
  }

  function formatDiopter(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const n = Number(value);
    if (Math.abs(n) < 0.0001) return '0.00';
    return `${n > 0 ? '+' : '-'}${Math.abs(n).toFixed(2)}`;
  }

  function isEntryEmpty(entry) {
    if (!entry || typeof entry !== 'object') return true;
    return !entry.blurAbsent && entry.blurD == null && entry.breakD == null && entry.recoveryD == null;
  }

  function formatNraPraEntry(entry, polarity, options = {}) {
    const src = (entry && typeof entry === 'object') ? entry : {};
    if (isEntryEmpty(src) && !options.always) return 'Chưa đo';
    const blur = src.blurAbsent
      ? 'X'
      : (src.blurD === null || src.blurD === undefined ? '—' : formatDiopter(src.blurD));
    const brk = src.breakD === null || src.breakD === undefined ? '—' : formatDiopter(src.breakD);
    const rec = src.recoveryD === null || src.recoveryD === undefined ? '—' : formatDiopter(src.recoveryD);
    const body = `${blur} / ${brk} / ${rec}`;
    return options.unit === false ? body : `${body} D`;
  }

  function formatNra(entry, options = {}) {
    return formatNraPraEntry(entry, '+', options);
  }

  function formatPra(entry, options = {}) {
    return formatNraPraEntry(entry, '-', options);
  }

  function getNraDecisionValue(entry) {
    const e = normalizeNraPraEntry(entry, '+');
    if (!e.blurAbsent && e.blurD !== null) return e.blurD;
    return e.breakD;
  }

  function getPraDecisionValue(entry) {
    const e = normalizeNraPraEntry(entry, '-');
    if (!e.blurAbsent && e.blurD !== null) return e.blurD;
    return e.breakD;
  }

  function evaluateNra(entry) {
    const value = getNraDecisionValue(entry);
    if (value === null) {
      return { value: null, status: 'unmeasured', normal: false, label: 'Chưa đo', warning: '' };
    }
    if (value < NRA_THRESHOLDS.min - 1e-9) {
      const warning = `NRA thấp (< +1.50 D) — gợi ý kém giãn / co thắt điều tiết hoặc quá độ cộng`;
      return { value, status: 'low', normal: false, label: warning, warning };
    }
    if (value > NRA_THRESHOLDS.max + 1e-9) {
      const warning = `NRA cao (> +2.50 D) — kiểm tra quá độ trừ hoặc thiếu độ cộng nhìn gần`;
      return { value, status: 'high', normal: false, label: warning, warning };
    }
    return {
      value,
      status: 'normal',
      normal: true,
      label: `NRA bình thường (${formatDiopter(value)} D)`,
      warning: '',
    };
  }

  function evaluatePra(entry) {
    const value = getPraDecisionValue(entry);
    if (value === null) {
      return { value: null, magnitude: null, status: 'unmeasured', normal: false, warning: '' };
    }
    const magnitude = Math.abs(value);
    if (magnitude < PRA_THRESHOLDS.reducedBelow - 1e-9) {
      const warning = `PRA giảm (|PRA| < 1.50 D) — gợi ý thiểu năng điều tiết hoặc quá độ cộng`;
      return { value, magnitude, status: 'reduced', normal: false, label: warning, warning };
    }
    if (magnitude < PRA_THRESHOLDS.normalAtLeast - 1e-9) {
      return {
        value,
        magnitude,
        status: 'watch',
        normal: false,
        label: `PRA vùng theo dõi (|PRA| = ${magnitude.toFixed(2)} D; chuẩn ≥ 1.75 D)`,
        warning: '',
      };
    }
    return {
      value,
      magnitude,
      status: 'normal',
      normal: true,
      label: `PRA bình thường (${formatDiopter(value)} D)`,
      warning: '',
    };
  }

  // ================================================================
  //  Tiêu bản nhìn gần 40 cm (20/30 · 20/40) + hiệu chuẩn fallback
  // ================================================================

  function getNearTargetInfo(targetSize) {
    const id = normalizeNearTargetSize(targetSize);
    return NEAR_TARGETS.find((t) => t.id === id) || NEAR_TARGETS[0];
  }

  function estimateNearPxPerMm() {
    return FALLBACK_PX_PER_MM;
  }

  function resolveNearCalibration(pxPerMmOverride = null) {
    if (pxPerMmOverride !== null && pxPerMmOverride !== undefined &&
        Number.isFinite(Number(pxPerMmOverride)) && Number(pxPerMmOverride) > 0) {
      return { pxPerMm: Number(pxPerMmOverride), calibrated: true };
    }
    if (root && typeof root.getValidPxPerMm === 'function') {
      try {
        const v = Number(root.getValidPxPerMm());
        if (Number.isFinite(v) && v > 0) return { pxPerMm: v, calibrated: true };
      } catch (_err) { /* bỏ qua, dùng fallback */ }
    }
    return { pxPerMm: FALLBACK_PX_PER_MM, calibrated: false };
  }

  /**
   * Kích thước tiêu bản nhìn gần tại 40 cm.
   * @param {'20/30'|'20/40'} targetSize
   * @param {number|Object} [options] pxPerMm hoặc { pxPerMm, calibrated }
   */
  function getNearTargetMetrics(targetSize, options = {}) {
    const target = getNearTargetInfo(targetSize);
    let resolved;
    if (typeof options === 'number') {
      resolved = resolveNearCalibration(options);
    } else {
      const src = (options && typeof options === 'object') ? options : {};
      resolved = resolveNearCalibration(src.pxPerMm);
      if (src.calibrated === false) resolved = { pxPerMm: resolved.pxPerMm, calibrated: false };
    }
    const px = target.heightMm * resolved.pxPerMm;
    return {
      targetSize: target.id,
      arcmin: target.arcmin,
      heightMm: target.heightMm,
      pxPerMm: resolved.pxPerMm,
      px,
      roundedPx: Math.max(1, Math.round(px)),
      calibrated: resolved.calibrated,
      warning: resolved.calibrated ? '' : CALIB_WARNING_TEXT,
    };
  }

  // ================================================================
  //  State tổng hợp + validate toàn bộ
  // ================================================================

  function emptyBinocularNearAssessment(options = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      ciss: emptyCiss(options.ciss || {}),
      npc: emptyNpc(),
      nra_pra: emptyNraPra(),
    };
  }

  function normalizeBinocularNearAssessment(input) {
    const src = unwrapPayload(input);
    if (!src || typeof src !== 'object') return emptyBinocularNearAssessment();
    const cissSrc = src.ciss || {};
    const npcSrc = src.npc || {};
    const nraPraSrc = src.nra_pra || src.nraPra || {};
    return {
      schemaVersion: SCHEMA_VERSION,
      ciss: normalizeCiss(cissSrc),
      npc: normalizeNpc(npcSrc),
      nra_pra: normalizeNraPra(nraPraSrc),
    };
  }

  function hasAnyData(input) {
    const s = normalizeBinocularNearAssessment(input);
    return isCissTouched(s.ciss) || isNpcTouched(s.npc) ||
      isNraTouched(s.nra_pra) || isPraTouched(s.nra_pra) ||
      (s.nra_pra.note || '').length > 0;
  }

  function validateBinocularNear(input) {
    const raw = unwrapPayload(input);
    const src = (raw && typeof raw === 'object') ? raw : {};
    const errors = [];
    const parts = { ciss: false, npc: false, nra_pra: false };

    if (isCissTouched(src.ciss)) {
      parts.ciss = true;
      errors.push(...validateCiss(src.ciss).errors);
    }
    if (isNpcTouched(src.npc)) {
      parts.npc = true;
      errors.push(...validateNpc(src.npc).errors);
    }
    const nraPraSrc = src.nra_pra || src.nraPra || {};
    if (isNraTouched(nraPraSrc) || isPraTouched(nraPraSrc)) {
      parts.nra_pra = true;
      errors.push(...validateNraPra(nraPraSrc).errors);
    }
    return { valid: errors.length === 0, errors, parts };
  }

  // ================================================================
  //  Nhận định tham chiếu + tổng hợp chéo CI/AI
  // ================================================================

  function interpretBinocularNear(input) {
    const s = normalizeBinocularNearAssessment(input);
    const flags = [];

    const ciss = computeCissSummary(s.ciss);
    const cissPositive = ciss.complete && ciss.positive === true;
    if (ciss.complete) {
      const group = CISS_AGE_GROUPS[ciss.ageGroup];
      if (ciss.positive) {
        flags.push(
          `CISS dương tính (${ciss.totalScore}/60 ≥ ${ciss.threshold}, ${group.label})`
        );
      }
    }

    const npcSummary = computeNpcSummary(s.npc);
    if (npcSummary.count > 0) {
      npcSummary.warnings.forEach((w) => flags.push(w));
    }

    const nraEval = evaluateNra(s.nra_pra.nra);
    if (nraEval.status === 'low') flags.push(nraEval.warning);
    if (nraEval.status === 'high') flags.push(nraEval.warning);

    const praEval = evaluatePra(s.nra_pra.pra);
    if (praEval.status === 'reduced') flags.push(praEval.warning);

    // Tổng hợp chéo khi có đồng thời CISS + NPC/PRA trong cùng bản ghi.
    if (cissPositive && npcSummary.avgBreakCm !== null &&
        npcSummary.avgBreakCm > NPC_THRESHOLDS.breakMaxCm) {
      flags.push(
        'Gợi ý Thiểu năng quy tụ (CI) — đối chiếu Cover Test gần & Hợp thị động BO (PFV)'
      );
    }
    if (cissPositive && praEval.status === 'reduced' && nraEval.status === 'normal') {
      flags.push(
        'Gợi ý Thiểu năng điều tiết (AI) — đối chiếu bài Điều tiết (NPA Hofstetter & Flipper ±2.00 D)'
      );
    }

    if (flags.length === 0) {
      return '✅ CISS · NPC/NRA/PRA trong giới hạn tham chiếu (đối chiếu triệu chứng lâm sàng)';
    }
    return `⚠️ ${flags.join('; ')}.`;
  }

  // ================================================================
  //  Payload EMR phẳng + payload cấu trúc
  // ================================================================

  function buildBinocularNearPayload(input) {
    return normalizeBinocularNearAssessment(input);
  }

  function buildNpcEyeFatigueMetric(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const summary = computeNpcSummary(src);
    if (summary.count === 0) return 'Chưa đo';
    const eye = getDeviatingEyeLabel(src.deviatingEye);
    const fatigueText = summary.fatigue ? 'Có mệt quy tụ' : 'Không mệt quy tụ';
    return `${eye} · ${fatigueText}`;
  }

  function buildBinocularNearEmrPayload(input) {
    const s = normalizeBinocularNearAssessment(input);
    const metrics = {
      'CISS — Tổng điểm': formatCissReport(s.ciss),
      'Lưu ý thang đo CISS': CISS_TRANSLATION_DISCLAIMER,
      'NPC — Break / Recovery TB (cm)': formatNpcReport(s.npc),
      'NPC — Mắt tách / Mệt quy tụ': buildNpcEyeFatigueMetric(s.npc),
      'NRA 40 cm (Blur/Break/Rec)': formatNra(s.nra_pra.nra),
      'PRA 40 cm (Blur/Break/Rec)': formatPra(s.nra_pra.pra),
      'Nhận định tham chiếu': interpretBinocularNear(s),
    };
    if (s.npc.note) metrics['Ghi chú NPC'] = s.npc.note;
    if (s.nra_pra.note) metrics['Ghi chú NRA/PRA'] = s.nra_pra.note;
    return {
      testId: TEST_ID,
      test_type: TEST_TYPE,
      eye_tested: 'OU',
      clinical_metrics: metrics,
      binocular_near_payload: s,
    };
  }

  // ================================================================
  //  Báo cáo EMR — 1 khối .emr-bnear-card (Modal / In A4 / PDF)
  // ================================================================

  function buildReportSummaryHTML(input, isPrintMode = false) {
    const src = unwrapPayload(input);
    if (!src || typeof src !== 'object') return '';
    const s = normalizeBinocularNearAssessment(src);
    const esc = escapeHtml;
    const cls = `emr-bnear-card${isPrintMode ? ' emr-bnear-card--print' : ''}`;

    const ciss = computeCissSummary(s.ciss);
    const cissGroup = CISS_AGE_GROUPS[ciss.ageGroup];
    let cissLine = 'Chưa đo';
    if (ciss.answeredCount > 0 && !ciss.complete) {
      cissLine = `Chưa hoàn thành (${ciss.answeredCount}/15 câu)`;
    } else if (ciss.complete) {
      cissLine = `${ciss.totalScore}/60 — ${ciss.positive ? 'Dương tính' : 'Âm tính'} ` +
        `(${cissGroup.label}, ngưỡng ≥${ciss.threshold})`;
    }
    const answersLine = ciss.answeredCount > 0
      ? `<p class="emr-bnear-answers"><strong>Đáp án (câu 1→15):</strong> ` +
        `${esc(ciss.answers.map((a) => (a === null ? '—' : a)).join(' · '))}</p>`
      : '';

    const npcSummary = computeNpcSummary(s.npc);
    const npcTarget = getNpcTargetInfo(s.npc.targetType);
    const trialRows = s.npc.trials.map((t, i) => {
      const has = t.ttn || t.breakCm !== null || t.recoveryCm !== null;
      const brk = !has ? '—' : (t.ttn ? 'TTN (0 cm)' : (t.breakCm !== null ? `${formatNpcCm(t.breakCm)} cm` : '—'));
      const rec = !has ? '—' : (t.ttn ? 'TTN (0 cm)' : (t.recoveryCm !== null ? `${formatNpcCm(t.recoveryCm)} cm` : '—'));
      return `<tr><th>Lần ${i + 1}</th><td>${esc(brk)}</td><td>${esc(rec)}</td></tr>`;
    }).join('');

    const npcSummaryLine = npcSummary.count === 0
      ? 'Chưa đo'
      : (npcSummary.allTtn
        ? `TTN (${npcSummary.count} lần)`
        : `Break TB ${formatNpcCm(npcSummary.avgBreakCm)} cm · Recovery TB ${formatNpcCm(npcSummary.avgRecoveryCm)} cm` +
          (npcSummary.gapCm !== null ? ` · Khoảng ${formatNpcCm(npcSummary.gapCm)} cm` : '') +
          (npcSummary.fatigue ? ' · Có mệt quy tụ' : ' · Không mệt quy tụ'));

    const redNoteHtml = s.npc.targetType === 'penlight_red'
      ? `<p class="emr-bnear-note">${esc(PENLIGHT_RED_NOTE)}</p>`
      : '';
    const npcNoteHtml = s.npc.note
      ? `<p class="emr-bnear-note"><strong>Ghi chú NPC:</strong> ${esc(s.npc.note)}</p>`
      : '';
    const nrapraNoteHtml = s.nra_pra.note
      ? `<p class="emr-bnear-note"><strong>Ghi chú NRA/PRA:</strong> ${esc(s.nra_pra.note)}</p>`
      : '';

    return (
      `<section class="${cls}" data-test="emr-bnear-card">` +
      `<h3 class="emr-bnear-title">Khám Hai mắt &amp; Điều tiết Gần (CISS · NPC · NRA/PRA)</h3>` +

      `<div class="emr-bnear-section" data-test="emr-bnear-ciss">` +
      `<h4 class="emr-bnear-section-title">1. CISS (15 câu)</h4>` +
      `<p class="emr-bnear-line"><strong>Kết quả:</strong> ${esc(cissLine)}</p>` +
      answersLine +
      `<p class="emr-bnear-disclaimer"><em>Lưu ý thang đo CISS: ${esc(CISS_TRANSLATION_DISCLAIMER)}</em></p>` +
      `</div>` +

      `<div class="emr-bnear-section" data-test="emr-bnear-npc">` +
      `<h4 class="emr-bnear-section-title">2. NPC — Điểm gần quy tụ</h4>` +
      `<p class="emr-bnear-line"><strong>Mục tiêu:</strong> ${esc(npcTarget.label)} · ` +
      `<strong>Mắt tách:</strong> ${esc(getDeviatingEyeLabel(s.npc.deviatingEye))}</p>` +
      `<table class="emr-bnear-table">` +
      `<thead><tr><th>Lần đo</th><th>Break (cm)</th><th>Recovery (cm)</th></tr></thead>` +
      `<tbody>${trialRows}</tbody>` +
      `</table>` +
      `<p class="emr-bnear-line"><strong>Tổng hợp:</strong> ${esc(npcSummaryLine)}</p>` +
      redNoteHtml + npcNoteHtml +
      `</div>` +

      `<div class="emr-bnear-section" data-test="emr-bnear-nrapra">` +
      `<h4 class="emr-bnear-section-title">3. NRA / PRA tại 40 cm (OU, BCVA)</h4>` +
      `<table class="emr-bnear-table">` +
      `<thead><tr><th>Nghiệm pháp</th><th>Blur / Break / Recovery</th></tr></thead>` +
      `<tbody>` +
      `<tr><th>NRA (+)</th><td>${esc(formatNra(s.nra_pra.nra))}</td></tr>` +
      `<tr><th>PRA (−)</th><td>${esc(formatPra(s.nra_pra.pra))}</td></tr>` +
      `</tbody></table>` +
      `<p class="emr-bnear-line"><strong>Tiêu bản:</strong> ${esc(s.nra_pra.targetSize)} tại 40 cm</p>` +
      nrapraNoteHtml +
      `</div>` +

      `<p class="emr-bnear-interpret" data-test="emr-bnear-interpret"><strong>Nhận định tham chiếu:</strong> ${esc(interpretBinocularNear(s))}</p>` +
      `</section>`
    );
  }

  // ================================================================
  //  Hydrate bản ghi mới nhất đúng phiên
  // ================================================================

  function isBinocularNearResult(result) {
    if (!result || typeof result !== 'object') return false;
    return result.testId === TEST_ID || result.test_id === TEST_ID ||
      result.test_type === TEST_TYPE ||
      !!(result.binocular_near_payload || result.binocularNearPayload);
  }

  function hydrateBinocularNearFromExam(exam) {
    if (!exam || typeof exam !== 'object') return null;
    const results = Array.isArray(exam.results) ? exam.results : [];
    if (!results.length) return null;
    const start = Number(exam.startTime) || 0;
    const matches = [];
    results.forEach((r, index) => {
      if (!isBinocularNearResult(r)) return;
      const tsRaw = r.timestamp != null ? new Date(r.timestamp).getTime() : NaN;
      const ts = Number.isFinite(tsRaw) ? tsRaw : index;
      if (start && (!Number.isFinite(tsRaw) || tsRaw < start)) return;
      matches.push({ r, index, ts });
    });
    if (!matches.length) return null;
    matches.sort((a, b) => (a.ts - b.ts) || (a.index - b.index));
    const latest = matches[matches.length - 1].r;
    return normalizeBinocularNearAssessment(latest);
  }

  return {
    SCHEMA_VERSION,
    TEST_ID,
    TEST_TYPE,
    TEST_SHORT_LABEL,
    CISS_TRANSLATION_DISCLAIMER,
    CISS_QUESTIONS,
    CISS_SCALE,
    CISS_AGE_GROUPS,
    CISS_AGE_OPTIONS,
    NPC_TARGET_TYPES,
    DEVIATING_EYES,
    NPC_RANGE,
    NPC_THRESHOLDS,
    PENLIGHT_RED_NOTE,
    NRA_PRA_DISTANCE_M,
    NRA_PRA_DISTANCE_CM,
    NRA_PRA_PROCEDURE_NOTE,
    NRA_RANGE,
    PRA_RANGE,
    NRA_THRESHOLDS,
    PRA_THRESHOLDS,
    NEAR_TARGETS,
    LIMITS,
    CALIB_WARNING_TEXT,
    FALLBACK_PX_PER_MM,
    parseCissAnswer,
    resolveCissAgeGroup,
    normalizeCissAgeGroup,
    getCissThreshold,
    emptyCiss,
    computeCissSummary,
    normalizeCiss,
    isCissTouched,
    validateCiss,
    formatCissHud,
    formatCissReport,
    parseNpcCm,
    emptyNpcTrial,
    emptyNpc,
    normalizeNpcTrial,
    computeNpcSummary,
    normalizeNpc,
    isNpcTouched,
    hasNpcData,
    validateNpc,
    formatNpcCm,
    getNpcTargetInfo,
    getDeviatingEyeLabel,
    formatNpcHud,
    formatNpcReport,
    parseDiopterValue,
    parseNraValue,
    parsePraValue,
    emptyNraPraEntry,
    normalizeNraPraEntry,
    emptyNraPra,
    normalizeNearTargetSize,
    normalizeNraPra,
    isNraTouched,
    isPraTouched,
    validateNraPraEntry,
    validateNraPra,
    formatDiopter,
    formatNraPraEntry,
    formatNra,
    formatPra,
    getNraDecisionValue,
    getPraDecisionValue,
    evaluateNra,
    evaluatePra,
    getNearTargetInfo,
    estimateNearPxPerMm,
    resolveNearCalibration,
    getNearTargetMetrics,
    emptyBinocularNearAssessment,
    normalizeBinocularNearAssessment,
    hasAnyData,
    validateBinocularNear,
    interpretBinocularNear,
    buildBinocularNearPayload,
    buildBinocularNearEmrPayload,
    buildReportSummaryHTML,
    isBinocularNearResult,
    hydrateBinocularNearFromExam,
  };
});
