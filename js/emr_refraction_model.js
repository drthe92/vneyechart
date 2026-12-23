/**
 * emr_refraction_model.js — Lõi dữ liệu dùng chung cho Tóm tắt Khúc xạ & Hai mắt (A6).
 *
 * UMD classic script: gắn globalThis.EmrRefractionModel (dùng cho clinical_report.js,
 * clinical_interpretation.js, emr_record_builder.js...) và module.exports (unit test Node).
 *
 * Chỉ chứa hàm thuần: chuẩn hóa/validate khúc xạ, tính SE/Δ Kính cũ–Chủ quan,
 * ký hiệu Cover Test chuẩn nhãn khoa, Mắt chủ đạo, prefill từ phiên khám,
 * payload EMR, nhận định tham chiếu và HTML khối báo cáo.
 */
(function attachEmrRefractionModel(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EmrRefractionModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildModel() {
  'use strict';

  const SCHEMA_VERSION = 1;
  const TEST_ID = 'emr-refraction-summary';
  const TEST_TYPE = 'Tóm tắt Khúc xạ & Hai mắt';

  const RANGES = Object.freeze({
    sph: Object.freeze({ min: -25, max: 25, step: 0.25 }),
    cyl: Object.freeze({ min: -12, max: 12, step: 0.25 }),
    axis: Object.freeze({ min: 1, max: 180, step: 1 }),
    add: Object.freeze({ min: 0, max: 4, step: 0.25 }),
    pdFar: Object.freeze({ min: 45, max: 80, step: 0.5 }),
    pdNear: Object.freeze({ min: 42, max: 78, step: 0.5 }),
    pdMono: Object.freeze({ min: 22, max: 42, step: 0.5 }),
    prismH: Object.freeze({ min: 0, max: 90, step: 0.5 }),
    prismV: Object.freeze({ min: 0, max: 40, step: 0.5 }),
  });

  const LIMITS = Object.freeze({
    vaLen: 24,
    refNoteLen: 160,
    coverNoteLen: 120,
    dominantNoteLen: 80,
  });

  const CORRECTION_OPTIONS = Object.freeze([
    Object.freeze({ id: 'SC', label: 'SC — Không kính' }),
    Object.freeze({ id: 'CC', label: 'CC — Có kính đang đeo' }),
    Object.freeze({ id: 'CC_NEW', label: 'CC_NEW — Có kính thử mới' }),
  ]);

  const COVER_TYPES = Object.freeze([
    Object.freeze({ id: 'not_done', label: 'Chưa đo' }),
    Object.freeze({ id: 'ortho', label: 'Chính thị (Ortho)' }),
    Object.freeze({ id: 'phoria', label: 'Lác ẩn — ACT' }),
    Object.freeze({ id: 'intermittent', label: 'Lác hiện từng lúc' }),
    Object.freeze({ id: 'constant', label: 'Lác hiện hằng định' }),
  ]);

  const H_DIRS = Object.freeze([
    Object.freeze({ id: 'none', label: 'Không lệch ngang' }),
    Object.freeze({ id: 'eso', label: 'Nội thị (Eso)' }),
    Object.freeze({ id: 'exo', label: 'Ngoại thị (Exo)' }),
  ]);

  const V_DIRS = Object.freeze([
    Object.freeze({ id: 'none', label: 'Không lệch đứng' }),
    Object.freeze({ id: 'rht', label: 'OD cao (RHT)' }),
    Object.freeze({ id: 'lht', label: 'OS cao (LHT)' }),
  ]);

  const COVER_EYES = Object.freeze([
    Object.freeze({ id: 'OD', label: 'OD' }),
    Object.freeze({ id: 'OS', label: 'OS' }),
    Object.freeze({ id: 'ALT', label: 'Luân phiên (ALT)' }),
  ]);

  const RECOVERY_OPTIONS = Object.freeze([
    Object.freeze({ id: 'fast', label: 'Nhanh' }),
    Object.freeze({ id: 'moderate', label: 'Trung bình' }),
    Object.freeze({ id: 'slow', label: 'Chậm' }),
  ]);

  const DOMINANT_EYES = Object.freeze([
    Object.freeze({ id: 'not_done', label: 'Chưa đo' }),
    Object.freeze({ id: 'OD', label: 'Mắt phải (OD)' }),
    Object.freeze({ id: 'OS', label: 'Mắt trái (OS)' }),
    Object.freeze({ id: 'undetermined', label: 'Không rõ / Luân phiên' }),
  ]);

  const DOMINANT_METHODS = Object.freeze([
    Object.freeze({ id: 'miles', label: 'Lỗ nhìn Miles (Hole-in-the-card)' }),
    Object.freeze({ id: 'dolman', label: 'Thẻ lỗ Dolman' }),
    Object.freeze({ id: 'sensory_plus', label: 'Làm mờ cảm giác +1.50 D' }),
    Object.freeze({ id: 'porta', label: 'Chỉ ngón tay Porta' }),
    Object.freeze({ id: 'other', label: 'Khác' }),
  ]);

  const PD_MODES = Object.freeze([
    Object.freeze({ id: 'binocular', label: 'Hai mắt (Xa / Gần)' }),
    Object.freeze({ id: 'monocular', label: 'Đơn mắt (OD / OS)' }),
  ]);

  // ================================================================
  //  Helpers cơ bản
  // ================================================================

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    const sign = n < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function snap(value, step) {
    if (!step) return value;
    return Math.round(value / step) * step;
  }

  function oneOf(list, value, fallback) {
    const id = String(value == null ? '' : value);
    return list.some((item) => item.id === id) ? id : fallback;
  }

  function getLabel(list, id) {
    const hit = list.find((item) => item.id === id);
    return hit ? hit.label : '';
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

  // ================================================================
  //  Parse / validate / normalize khúc xạ
  // ================================================================

  /**
   * Parse 1 giá trị cầu/trụ/add (D). Hỗ trợ PL / plano / 0, dấu phẩy thập phân,
   * hậu tố D/Δ/°. Trả null nếu trống/không hợp lệ; clamp + bước 0.25 D.
   */
  function parseRefractionValue(raw, kind = 'sph') {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return null;
      const r = RANGES[kind] || RANGES.sph;
      return round2(clamp(snap(raw, r.step), r.min, r.max));
    }
    let s = String(raw).trim().toLowerCase();
    if (!s) return null;
    if (s === 'pl' || s === 'plano' || s === 'plano.' || s === '0' || s === '0.0' || s === '0.00') {
      if (kind === 'sph' || kind === 'cyl' || kind === 'add') return 0;
    }
    s = s.replace(/,/g, '.')
      .replace(/δ|Δ|°|d\b/gi, '')
      .replace(/\s+/g, '')
      .replace(/^\+/, '');
    if (!s || s === '+' || s === '-') return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    const r = RANGES[kind] || RANGES.sph;
    return round2(clamp(snap(n, r.step), r.min, r.max));
  }

  /** Parse trục 1..180°; 0° tự quy về 180°, làm tròn số nguyên, clamp. */
  function parseAxisValue(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    let s = String(raw).trim().replace(/,/g, '.').replace(/°/g, '').replace(/\s+/g, '');
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    let axis = Math.round(n);
    if (axis === 0) axis = 180;
    axis = clamp(axis, RANGES.axis.min, RANGES.axis.max);
    // Mốc 0/360 của vòng tròn cũng quy về 180°.
    if (axis >= 360 || axis <= 0) axis = 180;
    return axis;
  }

  function parsePdValue(raw, kind = 'pdFar') {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    let s = String(raw).trim().toLowerCase().replace(/,/g, '.').replace(/mm/g, '').replace(/\s+/g, '');
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    const r = RANGES[kind] || RANGES.pdFar;
    return round2(clamp(snap(n, r.step), r.min, r.max));
  }

  function parsePrismValue(raw, kind = 'prismH') {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    let s = String(raw).trim().toLowerCase().replace(/,/g, '.').replace(/δ|Δ|°|pd/gi, '').replace(/\s+/g, '');
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    const r = RANGES[kind] || RANGES.prismH;
    const snapped = kind === 'prismV' ? Math.round(n * 2) / 2 : snap(n, 0.5);
    return round2(clamp(snapped, r.min, r.max));
  }

  function normalizeVa(value) {
    return cleanText(value, LIMITS.vaLen);
  }

  function emptyEyeRefraction() {
    return { sph: null, cyl: null, axis: null, add: null, vaFar: '', vaNear: '' };
  }

  function normalizeEyeRefraction(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const sph = parseRefractionValue(src.sph, 'sph');
    const cyl = parseRefractionValue(src.cyl, 'cyl');
    const add = parseRefractionValue(src.add, 'add');
    let axis = parseAxisValue(src.axis);
    if (cyl === null || cyl === 0) axis = null;
    return {
      sph,
      cyl,
      axis,
      add,
      vaFar: normalizeVa(src.vaFar),
      vaNear: normalizeVa(src.vaNear),
    };
  }

  function emptyEyePair() {
    return {
      od: emptyEyeRefraction(),
      os: emptyEyeRefraction(),
      note: '',
    };
  }

  function normalizeEyePair(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    return {
      od: normalizeEyeRefraction(src.od),
      os: normalizeEyeRefraction(src.os),
      note: cleanText(src.note, LIMITS.refNoteLen),
    };
  }

  function emptyCoverTestEntry() {
    return {
      correction: 'CC',
      type: 'not_done',
      hDir: 'none',
      hPrism: null,
      vDir: 'none',
      vPrism: null,
      eye: 'OD',
      recovery: null,
      note: '',
    };
  }

  function normalizeCoverTestEntry(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const correction = oneOf(CORRECTION_OPTIONS, src.correction, 'CC');
    const type = oneOf(COVER_TYPES, src.type, 'not_done');
    let hDir = oneOf(H_DIRS, src.hDir, 'none');
    let vDir = oneOf(V_DIRS, src.vDir, 'none');
    let hPrism = parsePrismValue(src.hPrism, 'prismH');
    let vPrism = parsePrismValue(src.vPrism, 'prismV');
    if (type === 'not_done' || type === 'ortho') {
      hDir = 'none';
      vDir = 'none';
      hPrism = null;
      vPrism = null;
    }
    if (hDir === 'none') hPrism = null;
    if (vDir === 'none') vPrism = null;
    const eye = oneOf(COVER_EYES, src.eye, 'OD');
    const recoveryRaw = src.recovery == null || src.recovery === ''
      ? null
      : oneOf(RECOVERY_OPTIONS, src.recovery, null);
    return {
      correction,
      type,
      hDir,
      hPrism,
      vDir,
      vPrism,
      eye,
      recovery: recoveryRaw,
      note: cleanText(src.note, LIMITS.coverNoteLen),
    };
  }

  function emptyPd() {
    return { mode: 'binocular', far: null, near: null, od: null, os: null };
  }

  function normalizePd(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    return {
      mode: oneOf(PD_MODES, src.mode, 'binocular'),
      far: parsePdValue(src.far, 'pdFar'),
      near: parsePdValue(src.near, 'pdNear'),
      od: parsePdValue(src.od, 'pdMono'),
      os: parsePdValue(src.os, 'pdMono'),
    };
  }

  function emptyDominantEye() {
    return { eye: 'not_done', method: 'miles', note: '' };
  }

  function normalizeDominantEye(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    return {
      eye: oneOf(DOMINANT_EYES, src.eye, 'not_done'),
      method: oneOf(DOMINANT_METHODS, src.method, 'miles'),
      note: cleanText(src.note, LIMITS.dominantNoteLen),
    };
  }

  function emptyRefractionSummary() {
    return {
      schemaVersion: SCHEMA_VERSION,
      habitual: emptyEyePair(),
      subjective: emptyEyePair(),
      pd: emptyPd(),
      cover_test: {
        far: emptyCoverTestEntry(),
        near: emptyCoverTestEntry(),
      },
      dominant_eye: emptyDominantEye(),
    };
  }

  function normalizeRefractionSummary(input) {
    let src = input;
    if (src && typeof src === 'object' && src.refraction_summary_payload) {
      src = src.refraction_summary_payload;
    }
    if (!src || typeof src !== 'object') return emptyRefractionSummary();
    const coverSrc = (src.cover_test && typeof src.cover_test === 'object')
      ? src.cover_test
      : ((src.coverTest && typeof src.coverTest === 'object') ? src.coverTest : {});
    const domSrc = src.dominant_eye || src.dominantEye || {};
    return {
      schemaVersion: SCHEMA_VERSION,
      habitual: normalizeEyePair(src.habitual),
      subjective: normalizeEyePair(src.subjective),
      pd: normalizePd(src.pd),
      cover_test: {
        far: normalizeCoverTestEntry(coverSrc.far),
        near: normalizeCoverTestEntry(coverSrc.near),
      },
      dominant_eye: normalizeDominantEye(domSrc),
    };
  }

  /**
   * Validate các ràng buộc bắt buộc. Trả { valid, errors[] }.
   * Quy ước: |Cyl| > 0 bắt buộc Axis 1..180; hướng lệch (h/v) != none ở
   * phoria/intermittent/constant bắt buộc lăng kính > 0.
   */
  function validateRefractionSummary(input) {
    const s = normalizeRefractionSummary(input);
    const errors = [];
    const checkEye = (label, side, eyeKey, eye) => {
      if (eye.cyl !== null && eye.cyl !== 0) {
        if (eye.axis === null) {
          errors.push(`${label} ${side} ${eyeKey}: cần nhập trục ${RANGES.axis.min}–${RANGES.axis.max}° khi có trụ khác 0`);
        }
      }
    };
    ['OD', 'OS'].forEach((eyeKey) => {
      const k = eyeKey.toLowerCase();
      checkEye('Kính đang đeo', '', eyeKey, s.habitual[k]);
      checkEye('Khúc xạ chủ quan', '', eyeKey, s.subjective[k]);
    });
    ['far', 'near'].forEach((key) => {
      const e = s.cover_test[key];
      const label = key === 'far' ? 'Cover Test xa' : 'Cover Test gần';
      const active = e.type === 'phoria' || e.type === 'intermittent' || e.type === 'constant';
      if (active && e.hDir !== 'none' && !(e.hPrism > 0)) {
        errors.push(`${label}: cần nhập lăng kính ngang > 0 Δ khi có lệch ngang`);
      }
      if (active && e.vDir !== 'none' && !(e.vPrism > 0)) {
        errors.push(`${label}: cần nhập lăng kính đứng > 0 Δ khi có lệch đứng`);
      }
    });
    return { valid: errors.length === 0, errors };
  }

  // ================================================================
  //  Tính toán SE, bất đồng khúc xạ, Δ kính cũ–chủ quan, PD
  // ================================================================

  function computeSE(eye) {
    if (!eye || typeof eye !== 'object') return null;
    const sph = eye.sph === null || eye.sph === undefined ? null : Number(eye.sph);
    if (sph === null || !Number.isFinite(sph)) return null;
    const cyl = eye.cyl === null || eye.cyl === undefined ? 0 : Number(eye.cyl);
    return round2(sph + (Number.isFinite(cyl) ? cyl : 0) / 2);
  }

  function computeAnisometropia(input) {
    const s = input && input.subjective ? input : normalizeRefractionSummary(input);
    const seOd = computeSE(s.subjective.od);
    const seOs = computeSE(s.subjective.os);
    if (seOd === null || seOs === null) return null;
    return round2(Math.abs(seOd - seOs));
  }

  function computeDelta(oldEye, newEye) {
    const a = oldEye || {};
    const b = newEye || {};
    const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    const oldSph = num(a.sph);
    const newSph = num(b.sph);
    const oldCyl = num(a.cyl);
    const newCyl = num(b.cyl);
    const deltaSph = oldSph !== null && newSph !== null ? round2(newSph - oldSph) : null;
    const deltaCyl = oldCyl !== null && newCyl !== null ? round2(newCyl - oldCyl) : null;
    const oldAxis = num(a.axis);
    const newAxis = num(b.axis);
    let deltaAxis = null;
    if (oldCyl !== null && newCyl !== null && oldAxis !== null && newAxis !== null &&
        Math.abs(oldCyl) >= 0.25 && Math.abs(newCyl) >= 0.25) {
      const diff = Math.abs(newAxis - oldAxis);
      const wrapped = Math.min(diff, 180 - diff);
      deltaAxis = Math.round(wrapped * 10) / 10;
    }
    return { deltaSph, deltaCyl, deltaAxis };
  }

  function computeRefractionDelta(input, eyeKey) {
    const s = input && input.subjective ? input : normalizeRefractionSummary(input);
    const k = String(eyeKey || '').toLowerCase() === 'os' ? 'os' : 'od';
    return computeDelta(s.habitual[k], s.subjective[k]);
  }

  function computePdSummary(input) {
    const pd = (input && input.mode ? input : null) || normalizePd(input && input.pd ? input.pd : input);
    const out = {
      mode: pd.mode,
      far: pd.far,
      near: pd.near,
      od: pd.od,
      os: pd.os,
      total: null,
      warnings: [],
    };
    if (pd.mode === 'monocular') {
      if (pd.od !== null && pd.os !== null) out.total = round2(pd.od + pd.os);
    }
    if (pd.far !== null && pd.near !== null) {
      if (pd.near > pd.far) {
        out.warnings.push('PD gần lớn hơn PD xa — kiểm tra lại cách đo');
      } else if (pd.far - pd.near > 6) {
        out.warnings.push('Chênh lệch PD xa–gần > 6 mm — kiểm tra lại cách đo');
      }
    }
    return out;
  }

  // ================================================================
  //  Format hiển thị
  // ================================================================

  function formatSignedNumber(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const n = Number(value);
    const sign = n >= 0 ? '+' : '-';
    return `${sign}${Math.abs(n).toFixed(2)}`;
  }

  function formatSignedDiopter(value, options = {}) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    const n = Number(value);
    if (options.planoZero && Math.abs(n) < 0.0001) return 'Plano';
    return `${formatSignedNumber(n)}${options.unit === false ? '' : ' D'}`;
  }

  function formatDiopter(value, options = {}) {
    return formatSignedDiopter(value, Object.assign({ unit: true, planoZero: true }, options));
  }

  /** Chuỗi gọn cho HUD: "-1.50/-0.75×180" hoặc "—". */
  function formatRefractionCompact(eye) {
    if (!eye || typeof eye !== 'object') return '—';
    const sph = eye.sph === null || eye.sph === undefined ? null : Number(eye.sph);
    const cyl = eye.cyl === null || eye.cyl === undefined ? null : Number(eye.cyl);
    if (sph === null && cyl === null) return '—';
    let out = sph === null ? '—' : (sph === 0 ? 'Plano' : formatSignedNumber(sph));
    if (cyl !== null && Math.abs(cyl) >= 0.0001) {
      out += `/${formatSignedNumber(cyl)}`;
      if (eye.axis !== null && eye.axis !== undefined) out += `×${eye.axis}`;
    }
    return out;
  }

  /** Chuỗi đầy đủ cho báo cáo/CSV: "-1.50 D / -0.75 D × 180° (Add +2.00 D)". */
  function formatRefractionReport(eye) {
    if (!eye || typeof eye !== 'object') return '—';
    const sph = eye.sph === null || eye.sph === undefined ? null : Number(eye.sph);
    const cyl = eye.cyl === null || eye.cyl === undefined ? null : Number(eye.cyl);
    const add = eye.add === null || eye.add === undefined ? null : Number(eye.add);
    if (sph === null && cyl === null && add === null) return '—';
    const parts = [];
    if (sph !== null) parts.push(formatDiopter(sph));
    if (cyl !== null && Math.abs(cyl) >= 0.0001) {
      let cylText = formatDiopter(cyl);
      if (eye.axis !== null && eye.axis !== undefined) cylText += ` × ${eye.axis}°`;
      parts.push(cylText);
    }
    if (add !== null) parts.push(`Add ${formatSignedDiopter(add)}`);
    return parts.length ? parts.join(' / ') : '—';
  }

  function formatPdHud(pdInput) {
    const summary = computePdSummary(pdInput);
    if (summary.mode === 'monocular') {
      if (summary.total !== null) return `${summary.od}/${summary.os} = ${summary.total} mm`;
      if (summary.od !== null || summary.os !== null) {
        return `OD ${summary.od ?? '—'} / OS ${summary.os ?? '—'} mm`;
      }
      return '—';
    }
    if (summary.far === null && summary.near === null) return '—';
    return `${summary.far ?? '—'}/${summary.near ?? '—'} mm`;
  }

  // ================================================================
  //  Cover Test notation
  // ================================================================

  function formatCoverTestNotation(entry, isNear = false) {
    const src = (entry && typeof entry === 'object') ? entry : {};
    const type = oneOf(COVER_TYPES, src.type, 'not_done');
    if (type === 'not_done') return 'Chưa đo';
    const prime = isNear === true ? "'" : '';
    if (type === 'ortho') return 'Ortho';

    let base = '';
    const hDir = oneOf(H_DIRS, src.hDir, 'none');
    const vDir = oneOf(V_DIRS, src.vDir, 'none');
    if (hDir === 'exo' || hDir === 'eso') {
      if (type === 'phoria') base = hDir === 'exo' ? 'XP' : 'EP';
      else if (type === 'intermittent') base = hDir === 'exo' ? 'X(T)' : 'E(T)';
      else if (type === 'constant') base = hDir === 'exo' ? 'XT' : 'ET';
    }
    if (!base && (vDir === 'rht' || vDir === 'lht')) {
      base = vDir === 'rht' ? 'RHT' : 'LHT';
    }
    if (!base) {
      if (type === 'phoria') base = 'Phoria';
      else if (type === 'intermittent') base = 'Tropia(T)';
      else if (type === 'constant') base = 'Tropia';
    }

    let out = `${base}${prime}`;
    const hPrism = (src.hDir !== 'none' || hDir !== 'none')
      ? parsePrismValue(src.hPrism, 'prismH')
      : null;
    const vPrism = (src.vDir !== 'none' || vDir !== 'none')
      ? parsePrismValue(src.vPrism, 'prismV')
      : null;
    if (hPrism && hPrism > 0) out += ` ${hPrism}Δ`;
    if (hDir !== 'none' && vDir !== 'none' && vPrism && vPrism > 0) out += ` + ${vPrism}Δ`;
    else if (hDir === 'none' && vDir !== 'none' && vPrism && vPrism > 0) out += ` ${vPrism}Δ`;
    if ((type === 'intermittent' || type === 'constant') && (src.eye === 'OD' || src.eye === 'OS' || src.eye === 'ALT')) {
      out += ` ${src.eye}`;
    }
    return out;
  }

  function getRecoveryLabel(id) {
    const hit = RECOVERY_OPTIONS.find((item) => item.id === id);
    return hit ? hit.label.toLowerCase() : '';
  }

  function formatCoverTestEntryFull(entry, isNear) {
    const type = entry && entry.type ? entry.type : 'not_done';
    const notation = formatCoverTestNotation(entry, isNear);
    if (type === 'not_done') return notation;
    const parts = [notation];
    if (entry && entry.recovery && (type === 'phoria' || type === 'intermittent')) {
      parts.push(`(hồi phục ${getRecoveryLabel(entry.recovery)})`);
    }
    if (entry && entry.note) parts.push(`— ${entry.note}`);
    return parts.join(' ');
  }

  /** Chuỗi đầy đủ cho báo cáo: "CC Xa: ... · Gần: ...". */
  function formatCoverTestSummary(coverTest) {
    const src = coverTest && typeof coverTest === 'object' ? coverTest : {};
    const far = normalizeCoverTestEntry(src.far);
    const near = normalizeCoverTestEntry(src.near);
    const farDone = far.type !== 'not_done';
    const nearDone = near.type !== 'not_done';
    if (!farDone && !nearDone) return 'Chưa đo';
    const parts = [];
    if (farDone) {
      const corr = far.correction === 'CC_NEW' ? 'CC (kính mới)' : far.correction;
      parts.push(`${corr} Xa: ${formatCoverTestEntryFull(far, false)}`);
    }
    if (nearDone) {
      const corr = near.correction === 'CC_NEW' ? 'CC (kính mới)' : near.correction;
      parts.push(`${nearDone && farDone ? 'Gần' : `${corr} Gần`}: ${formatCoverTestEntryFull(near, true)}`);
    }
    return parts.join(' · ');
  }

  function formatCoverHud(coverTest) {
    const src = coverTest && typeof coverTest === 'object' ? coverTest : {};
    const far = normalizeCoverTestEntry(src.far);
    const near = normalizeCoverTestEntry(src.near);
    const farDone = far.type !== 'not_done';
    const nearDone = near.type !== 'not_done';
    if (!farDone && !nearDone) return 'Chưa đo';
    const parts = [];
    if (farDone) parts.push(`Xa ${formatCoverTestNotation(far, false)}`);
    if (nearDone) parts.push(`Gần ${formatCoverTestNotation(near, true)}`);
    return parts.join(' · ');
  }

  // ================================================================
  //  Mắt chủ đạo
  // ================================================================

  function formatDominantEye(dominant) {
    const src = (dominant && typeof dominant === 'object') ? dominant : {};
    const eye = oneOf(DOMINANT_EYES, src.eye, 'not_done');
    if (eye === 'OD') return 'OD';
    if (eye === 'OS') return 'OS';
    if (eye === 'undetermined') return 'Không rõ / Luân phiên';
    return '—';
  }

  function formatDominantEyeReport(dominant) {
    const src = (dominant && typeof dominant === 'object') ? dominant : {};
    const eye = oneOf(DOMINANT_EYES, src.eye, 'not_done');
    if (eye === 'not_done') return 'Chưa đo';
    const method = oneOf(DOMINANT_METHODS, src.method, 'miles');
    const methodLabel = getLabel(DOMINANT_METHODS, method);
    const eyeLabel = eye === 'undetermined' ? 'Không rõ / Luân phiên' : eye;
    const parts = [`${eyeLabel} (${methodLabel})`];
    if (src.note) parts.push(`— ${cleanText(src.note, LIMITS.dominantNoteLen)}`);
    return parts.join(' ');
  }

  // ================================================================
  //  Auto prefill từ exam.results (không phá hủy)
  // ================================================================

  const FAR_VA_TYPES = new Set([
    'ETDRS Distance VA', 'Snellen Chart', 'Auto Distance VA',
    'Auto BCVA (Crowding Eval)', 'Tumbling E', 'LogMAR Distance VA',
  ]);
  const NEAR_VA_TYPES = new Set(['Near LogMAR', 'Near N-Point', 'Auto Near VA']);

  function resultMetrics(result) {
    return (result && result.clinical_metrics && typeof result.clinical_metrics === 'object')
      ? result.clinical_metrics
      : {};
  }

  function resultType(result) {
    return result && result.test_type ? String(result.test_type) : '';
  }

  function resultTimestamp(result, index) {
    const ts = result && result.timestamp != null ? new Date(result.timestamp).getTime() : NaN;
    return Number.isFinite(ts) ? ts : index;
  }

  function cleanVaValue(value) {
    if (value === null || value === undefined) return null;
    let s = String(value).trim();
    if (!s || /^n\/a$/i.test(s)) return null;
    const phase1 = s.match(/Phase\s*1\s*[:=]\s*\[?\s*(>?\s*-?\d+(?:\.\d+)?)/i);
    if (phase1) {
      const num = phase1[1].replace(/\s+/g, '');
      s = `${num.replace(/^>/, '')} LogMAR`;
    }
    return s.slice(0, LIMITS.vaLen);
  }

  function readEyeValue(metrics, eye) {
    const isOd = eye === 'OD';
    for (const [key, value] of Object.entries(metrics || {})) {
      const ku = String(key).toUpperCase();
      if (ku.includes('MẮT ĐO')) continue;
      if (ku.includes('KHOẢNG CÁCH')) continue;
      const matchOd = ku.includes('OD') || ku.includes('MẮT PHẢI');
      const matchOs = ku.includes('OS') || ku.includes('MẮT TRÁI');
      if (isOd && matchOd) return cleanVaValue(value);
      if (!isOd && matchOs) return cleanVaValue(value);
    }
    return null;
  }

  function extractFromResultToPrefill(result, prefill) {
    const type = resultType(result);
    const metrics = resultMetrics(result);
    if (FAR_VA_TYPES.has(type)) {
      if (type === 'ETDRS Distance VA') {
        const eye = String(metrics['Mắt đo'] || result.eye_tested || '').toUpperCase();
        const logmar = metrics['Thị lực LogMAR'] ?? metrics['Hệ thập phân'];
        if ((eye === 'OD' || eye === 'OS') && prefill.vaFar[eye.toLowerCase()] === null) {
          const val = cleanVaValue(logmar === null || logmar === undefined ? '' : `${logmar} LogMAR`);
          if (val) prefill.vaFar[eye.toLowerCase()] = val;
        }
      } else {
        ['OD', 'OS'].forEach((eye) => {
          const k = eye.toLowerCase();
          if (prefill.vaFar[k] !== null) return;
          const val = readEyeValue(metrics, eye);
          if (val) prefill.vaFar[k] = val;
        });
      }
      return;
    }
    if (NEAR_VA_TYPES.has(type)) {
      if (type === 'Near N-Point') {
        const val = cleanVaValue(metrics['Cỡ chữ'] || metrics['Cấp độ']);
        if (val) {
          ['od', 'os'].forEach((k) => {
            if (prefill.vaNear[k] === null) prefill.vaNear[k] = val;
          });
        }
      } else {
        ['OD', 'OS'].forEach((eye) => {
          const k = eye.toLowerCase();
          if (prefill.vaNear[k] !== null) return;
          const val = readEyeValue(metrics, eye);
          if (val) prefill.vaNear[k] = val;
        });
      }
      return;
    }
    if (type === 'JCC (Jackson Cross Cylinder)') {
      const mode = String(metrics['Chế độ'] || '');
      if (/mô phỏng|simulation|sim\b/i.test(mode)) return;
      if (mode && !/thật|real/i.test(mode)) return;
      const eyeRaw = String(metrics['Mắt'] || result.eye_tested || 'OD').toUpperCase();
      const eye = eyeRaw === 'OS' ? 'os' : (eyeRaw === 'OD' ? 'od' : null);
      if (!eye) return;
      const cyl = parseRefractionValue(metrics['Công suất trụ cuối (DC)'], 'cyl');
      const axis = parseAxisValue(metrics['Trục trụ âm cuối']);
      const target = prefill.subjective[eye];
      if (target.cyl === null && cyl !== null) target.cyl = cyl;
      if (target.axis === null && axis !== null && (target.cyl === null || target.cyl !== 0)) {
        target.axis = axis;
      }
      return;
    }
    if (type === 'Astigmatism Dial (Rule of 30)') {
      const eyeRaw = String(metrics['Mắt'] || result.eye_tested || '').toUpperCase();
      const eye = eyeRaw === 'OS' ? 'os' : (eyeRaw === 'OD' ? 'od' : null);
      if (!eye) return;
      const axis = parseAxisValue(metrics['Trục trụ âm dự kiến']);
      const target = prefill.subjective[eye];
      if (target.axis === null && axis !== null && (target.cyl === null || target.cyl !== 0)) {
        target.axis = axis;
      }
      return;
    }
    if (type === 'FCC Near Cross Cylinder (40cm)') {
      const add = parseRefractionValue(metrics['Công suất FCC / Add (D)'], 'add');
      if (add === null) return;
      const eyeRaw = String(metrics['Mắt'] || result.eye_tested || 'OU').toUpperCase();
      const targets = eyeRaw === 'OD' ? ['od'] : (eyeRaw === 'OS' ? ['os'] : ['od', 'os']);
      targets.forEach((k) => {
        if (prefill.subjective[k].add === null) prefill.subjective[k].add = add;
      });
    }
  }

  /**
   * Quét exam.results (bản ghi mới nhất thắng theo từng loại/ô) trích dữ liệu
   * điền vào Khúc xạ chủ quan. Trả object prefill độc lập (chưa ghi vào form).
   */
  function extractPrefillFromSessionResults(results) {
    const prefill = {
      vaFar: { od: null, os: null },
      vaNear: { od: null, os: null },
      subjective: {
        od: { cyl: null, axis: null, add: null },
        os: { cyl: null, axis: null, add: null },
      },
    };
    if (!Array.isArray(results) || results.length === 0) return prefill;
    const ordered = results
      .map((result, index) => ({ result, index, ts: resultTimestamp(result, index) }))
      .sort((a, b) => (a.ts - b.ts) || (a.index - b.index));
    for (let i = ordered.length - 1; i >= 0; i--) {
      extractFromResultToPrefill(ordered[i].result, prefill);
    }
    return prefill;
  }

  /**
   * Điền prefill vào các ô đang trống của subjective (không ghi đè dữ liệu
   * bác sĩ đã nhập). Trả bản sao summary mới + filledCount/filledFields.
   */
  function applyPrefillToSummary(input, prefill) {
    const s = normalizeRefractionSummary(input);
    const p = prefill && typeof prefill === 'object' ? prefill : {};
    const filledFields = [];
    ['od', 'os'].forEach((k) => {
      const eye = s.subjective[k];
      const subjPre = (p.subjective && p.subjective[k]) || {};
      if (!eye.vaFar && p.vaFar && p.vaFar[k]) {
        eye.vaFar = normalizeVa(p.vaFar[k]);
        filledFields.push(`subjective.${k}.vaFar`);
      }
      if (!eye.vaNear && p.vaNear && p.vaNear[k]) {
        eye.vaNear = normalizeVa(p.vaNear[k]);
        filledFields.push(`subjective.${k}.vaNear`);
      }
      if (eye.cyl === null && subjPre.cyl !== null && subjPre.cyl !== undefined) {
        eye.cyl = parseRefractionValue(subjPre.cyl, 'cyl');
        filledFields.push(`subjective.${k}.cyl`);
      }
      if (eye.axis === null && subjPre.axis !== null && subjPre.axis !== undefined &&
          (eye.cyl === null || eye.cyl !== 0)) {
        eye.axis = parseAxisValue(subjPre.axis);
        filledFields.push(`subjective.${k}.axis`);
      }
      if (eye.add === null && subjPre.add !== null && subjPre.add !== undefined) {
        eye.add = parseRefractionValue(subjPre.add, 'add');
        filledFields.push(`subjective.${k}.add`);
      }
    });
    return { summary: s, filledCount: filledFields.length, filledFields };
  }

  // ================================================================
  //  Payload EMR + timeframe report + nhận định
  // ================================================================

  function buildRefractionSummaryPayload(input) {
    return normalizeRefractionSummary(input);
  }

  function buildRefractionEmrPayload(input) {
    const s = normalizeRefractionSummary(input);
    const seOd = computeSE(s.subjective.od);
    const seOs = computeSE(s.subjective.os);
    const ani = computeAnisometropia(s);
    const pd = computePdSummary(s.pd);
    const dOd = computeDelta(s.habitual.od, s.subjective.od);
    const dOs = computeDelta(s.habitual.os, s.subjective.os);
    const dom = s.dominant_eye;
    const metrics = {
      'Kính đang đeo OD': formatRefractionReport(s.habitual.od),
      'Kính đang đeo OS': formatRefractionReport(s.habitual.os),
      'Khúc xạ chủ quan OD': formatRefractionReport(s.subjective.od),
      'Khúc xạ chủ quan OS': formatRefractionReport(s.subjective.os),
      'SE OD (D)': seOd === null ? '—' : formatSignedDiopter(seOd),
      'SE OS (D)': seOs === null ? '—' : formatSignedDiopter(seOs),
      'Bất đồng khúc xạ (D)': ani === null ? '—' : `${ani.toFixed(2)} D`,
      'ΔSph OD (D)': dOd.deltaSph === null ? '—' : formatSignedDiopter(dOd.deltaSph),
      'ΔCyl OD (D)': dOd.deltaCyl === null ? '—' : formatSignedDiopter(dOd.deltaCyl),
      'ΔAxis OD (°)': dOd.deltaAxis === null ? '—' : `${dOd.deltaAxis}°`,
      'ΔSph OS (D)': dOs.deltaSph === null ? '—' : formatSignedDiopter(dOs.deltaSph),
      'ΔCyl OS (D)': dOs.deltaCyl === null ? '—' : formatSignedDiopter(dOs.deltaCyl),
      'ΔAxis OS (°)': dOs.deltaAxis === null ? '—' : `${dOs.deltaAxis}°`,
      'Thị lực xa OD': s.subjective.od.vaFar || '—',
      'Thị lực xa OS': s.subjective.os.vaFar || '—',
      'Thị lực gần OD': s.subjective.od.vaNear || '—',
      'Thị lực gần OS': s.subjective.os.vaNear || '—',
      'PD': formatPdHud(s.pd),
      'PD xa (mm)': pd.far === null ? '—' : `${pd.far} mm`,
      'PD gần (mm)': pd.near === null ? '—' : `${pd.near} mm`,
      'PD đơn mắt OD (mm)': pd.od === null ? '—' : `${pd.od} mm`,
      'PD đơn mắt OS (mm)': pd.os === null ? '—' : `${pd.os} mm`,
      'PD tổng đơn mắt (mm)': pd.total === null ? '—' : `${pd.total} mm`,
      'Cover Test xa': formatCoverTestEntryFull(s.cover_test.far, false),
      'Cover Test gần': formatCoverTestEntryFull(s.cover_test.near, true),
      'Mắt chủ đạo': formatDominantEye(dom),
      'Phương pháp mắt chủ đạo': getLabel(DOMINANT_METHODS, dom.method),
      'Nhận định tham chiếu': interpretRefractionSummary(s),
    };
    if (s.habitual.note) metrics['Ghi chú kính đang đeo'] = s.habitual.note;
    if (s.subjective.note) metrics['Ghi chú khúc xạ chủ quan'] = s.subjective.note;
    if (s.cover_test.far.note) metrics['Ghi chú Cover Test xa'] = s.cover_test.far.note;
    if (s.cover_test.near.note) metrics['Ghi chú Cover Test gần'] = s.cover_test.near.note;
    if (dom.note) metrics['Ghi chú mắt chủ đạo'] = dom.note;
    return {
      testId: TEST_ID,
      test_type: TEST_TYPE,
      eye_tested: 'OU',
      clinical_metrics: metrics,
      refraction_summary_payload: s,
    };
  }

  function interpretRefractionSummary(input) {
    const s = normalizeRefractionSummary(input);
    const flags = [];

    const ani = computeAnisometropia(s);
    if (ani !== null && ani >= 1.5) {
      flags.push(`Bất đồng khúc xạ ${ani.toFixed(2)} D (≥ 1.50 D) — nguy cơ nhược thị / bất đồng ảnh`);
    }

    ['od', 'os'].forEach((k) => {
      const eyeLabel = k.toUpperCase();
      const d = computeDelta(s.habitual[k], s.subjective[k]);
      const hasChange = Math.abs(s.habitual[k].sph ?? 0) > 0 || Math.abs(s.subjective[k].sph ?? 0) > 0 ||
        s.habitual[k].cyl !== null || s.subjective[k].cyl !== null;
      if (!hasChange) return;
      if (d.deltaSph !== null && Math.abs(d.deltaSph) >= 0.75) {
        flags.push(`Thay đổi cầu ${eyeLabel} ${formatSignedDiopter(d.deltaSph)} (|ΔSph| ≥ 0.75 D) — tư vấn thích nghi kính mới`);
      }
      if (d.deltaCyl !== null && Math.abs(d.deltaCyl) >= 0.5) {
        flags.push(`Thay đổi trụ ${eyeLabel} ${formatSignedDiopter(d.deltaCyl)} (|ΔCyl| ≥ 0.50 D) — tư vấn thích nghi kính mới`);
      }
      const maxCyl = Math.max(
        Math.abs(Number(s.habitual[k].cyl) || 0),
        Math.abs(Number(s.subjective[k].cyl) || 0)
      );
      if (d.deltaAxis !== null && d.deltaAxis >= 15 && maxCyl >= 0.75) {
        flags.push(`Xoay trục ${eyeLabel} ${d.deltaAxis}° (≥ 15° với |Cyl| ≥ 0.75 D) — tư vấn thích nghi kính mới`);
      }
    });

    ['far', 'near'].forEach((key) => {
      const e = s.cover_test[key];
      const label = key === 'far' ? 'xa' : 'gần';
      if (e.type === 'constant' || e.type === 'intermittent') {
        flags.push(`Cover Test ${label}: lác hiện (${formatCoverTestNotation(e, key === 'near')}) — cần đánh giá lâm sàng`);
        return;
      }
      if (e.type !== 'phoria') return;
      if (e.hDir === 'exo') {
        const threshold = key === 'far' ? 6 : 10;
        if (e.hPrism !== null && e.hPrism >= threshold) {
          flags.push(`Lác ẩn ngoại thị (Exo) ${label} ${e.hPrism}Δ ≥ ${threshold}Δ`);
        }
      } else if (e.hDir === 'eso') {
        const threshold = key === 'far' ? 4 : 6;
        if (e.hPrism !== null && e.hPrism >= threshold) {
          flags.push(`Lác ẩn nội thị (Eso) ${label} ${e.hPrism}Δ ≥ ${threshold}Δ`);
        }
      }
      if (e.vDir !== 'none' && e.vPrism !== null && e.vPrism >= 2) {
        flags.push(`Lác ẩn đứng ${label} ${e.vPrism}Δ ≥ 2Δ`);
      }
      if (e.recovery === 'slow') {
        flags.push(`Hồi phục chậm Cover Test ${label}`);
      }
    });

    if (flags.length === 0) {
      return '✅ Khúc xạ & trục nhãn cầu trong giới hạn tham chiếu (đối chiếu triệu chứng lâm sàng)';
    }
    return `⚠️ ${flags.join('; ')}.`;
  }

  function deltaText(d) {
    const parts = [];
    if (d.deltaSph !== null) parts.push(`ΔSph ${formatSignedDiopter(d.deltaSph)}`);
    if (d.deltaCyl !== null) parts.push(`ΔCyl ${formatSignedDiopter(d.deltaCyl)}`);
    if (d.deltaAxis !== null) parts.push(`ΔAxis ${d.deltaAxis}°`);
    return parts.length ? parts.join(' · ') : '—';
  }

  /** Khối HTML Tóm tắt Khúc xạ & Hai mắt (Modal / In A4 / PDF). */
  function buildReportSummaryHTML(input, isPrintMode = false) {
    let src = input;
    if (src && typeof src === 'object' && src.refraction_summary_payload) {
      src = src.refraction_summary_payload;
    }
    if (!src || typeof src !== 'object') return '';
    const s = normalizeRefractionSummary(src);
    const seOd = computeSE(s.subjective.od);
    const seOs = computeSE(s.subjective.os);
    const ani = computeAnisometropia(s);
    const dOd = computeDelta(s.habitual.od, s.subjective.od);
    const dOs = computeDelta(s.habitual.os, s.subjective.os);
    const pd = computePdSummary(s.pd);
    const interp = interpretRefractionSummary(s);
    const esc = escapeHtml;
    const cls = `emr-rsum-card${isPrintMode ? ' emr-rsum-card--print' : ''}`;

    const refractionRows = `
      <tr>
        <th>OD</th>
        <td>${esc(formatRefractionReport(s.habitual.od))}</td>
        <td>${esc(formatRefractionReport(s.subjective.od))}</td>
        <td>${esc(seOd === null ? '—' : formatSignedDiopter(seOd))}</td>
        <td>${esc(deltaText(dOd))}</td>
      </tr>
      <tr>
        <th>OS</th>
        <td>${esc(formatRefractionReport(s.habitual.os))}</td>
        <td>${esc(formatRefractionReport(s.subjective.os))}</td>
        <td>${esc(seOs === null ? '—' : formatSignedDiopter(seOs))}</td>
        <td>${esc(deltaText(dOs))}</td>
      </tr>`;

    const vaRow = `
      <tr>
        <th>Thị lực</th>
        <td>Xa OD: ${esc(s.subjective.od.vaFar || '—')} · Xa OS: ${esc(s.subjective.os.vaFar || '—')}</td>
        <td>Gần OD: ${esc(s.subjective.od.vaNear || '—')} · Gần OS: ${esc(s.subjective.os.vaNear || '—')}</td>
        <td colspan="2">Bất đồng khúc xạ: ${esc(ani === null ? '—' : `${ani.toFixed(2)} D`)}</td>
      </tr>`;

    const notes = [];
    if (s.habitual.note) notes.push(`Kính đang đeo: ${s.habitual.note}`);
    if (s.subjective.note) notes.push(`Chủ quan: ${s.subjective.note}`);
    if (s.cover_test.far.note) notes.push(`Cover xa: ${s.cover_test.far.note}`);
    if (s.cover_test.near.note) notes.push(`Cover gần: ${s.cover_test.near.note}`);
    if (s.dominant_eye.note) notes.push(`Mắt chủ đạo: ${s.dominant_eye.note}`);
    const notesHtml = notes.length
      ? `<p class="emr-rsum-notes"><strong>Ghi chú:</strong> ${esc(notes.join(' · '))}</p>`
      : '';

    return (
      `<section class="${cls}" data-test="emr-rsum-card">` +
      `<h3 class="emr-rsum-title">Tóm tắt Khúc xạ &amp; Hai mắt</h3>` +
      `<table class="emr-rsum-table">` +
      `<thead><tr><th>Mắt</th><th>Kính đang đeo</th><th>Khúc xạ chủ quan</th><th>SE</th><th>Thay đổi</th></tr></thead>` +
      `<tbody>${refractionRows}${vaRow}</tbody>` +
      `</table>` +
      `<table class="emr-rsum-table">` +
      `<thead><tr><th>Đo</th><th>Giá trị</th></tr></thead>` +
      `<tbody>` +
      `<tr><th>PD</th><td>${esc(formatPdHud(s.pd))}` +
      (pd.total !== null ? ` · Tổng đơn mắt ${esc(`${pd.total} mm`)}` : '') +
      (pd.warnings.length ? ` · ${esc(pd.warnings.join('; '))}` : '') +
      `</td></tr>` +
      `<tr><th>Cover Test</th><td>${esc(formatCoverTestSummary(s.cover_test))}</td></tr>` +
      `<tr><th>Mắt chủ đạo</th><td>${esc(formatDominantEyeReport(s.dominant_eye))}</td></tr>` +
      `</tbody></table>` +
      notesHtml +
      `<p class="emr-rsum-interpret">${esc(interp)}</p>` +
      `</section>`
    );
  }

  return {
    SCHEMA_VERSION,
    TEST_ID,
    TEST_TYPE,
    RANGES,
    LIMITS,
    CORRECTION_OPTIONS,
    COVER_TYPES,
    H_DIRS,
    V_DIRS,
    COVER_EYES,
    RECOVERY_OPTIONS,
    DOMINANT_EYES,
    DOMINANT_METHODS,
    PD_MODES,
    getLabel,
    parseRefractionValue,
    parseAxisValue,
    parsePdValue,
    parsePrismValue,
    normalizeEyeRefraction,
    normalizeCoverTestEntry,
    normalizePd,
    normalizeDominantEye,
    emptyEyeRefraction,
    emptyEyePair,
    emptyCoverTestEntry,
    emptyPd,
    emptyDominantEye,
    emptyRefractionSummary,
    normalizeRefractionSummary,
    validateRefractionSummary,
    computeSE,
    computeAnisometropia,
    computeDelta,
    computeRefractionDelta,
    computePdSummary,
    formatSignedNumber,
    formatSignedDiopter,
    formatDiopter,
    formatRefractionCompact,
    formatRefractionReport,
    formatPdHud,
    formatCoverTestNotation,
    formatCoverTestEntryFull,
    formatCoverTestSummary,
    formatCoverHud,
    formatDominantEye,
    formatDominantEyeReport,
    extractPrefillFromSessionResults,
    applyPrefillToSummary,
    buildRefractionSummaryPayload,
    buildRefractionEmrPayload,
    interpretRefractionSummary,
    buildReportSummaryHTML,
  };
});
