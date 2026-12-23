/**
 * aniseikonia_cyclotorsion_model.js — Lõi dữ liệu dùng chung cho A4:
 * Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh Anaglyph).
 *
 * UMD classic script: gắn globalThis.AniseikoniaCyclotorsionModel (dùng cho
 * modules/aniseikonia_cyclotorsion.js, clinical_interpretation.js,
 * clinical_report.js, emr_record_builder.js, remote_adapters.js) và
 * module.exports (unit test Node).
 *
 * Chỉ chứa hàm thuần: công thức đối xứng Aniseikonia (r = S_OD / S_OS),
 * quy ước dấu Excyclotorsion/Incyclotorsion OD & OS, cỡ thị tiêu theo góc
 * thị giác, normalize/clamp/validate, payload EMR phẳng + payload cấu trúc
 * schemaVersion 1, nhận định tham chiếu, HTML báo cáo và hydrate theo phiên.
 */
(function attachAniseikoniaCyclotorsionModel(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AniseikoniaCyclotorsionModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildModel(root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const TEST_ID = 'binocular-aniseikonia-cyclotorsion';
  const TEST_TYPE = 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)';
  const TEST_SHORT_LABEL = 'Aniseikonia · Xoay trục';

  const DISTANCE_MODES = Object.freeze({ near: 'near', far: 'far' });
  const DISTANCE_LABELS = Object.freeze({ near: 'Nhìn gần', far: 'Nhìn xa' });
  const DISTANCE_SHORT_LABELS = Object.freeze({ near: 'Gần', far: 'Xa' });

  const ANISEIKONIA_RANGE = Object.freeze({
    min: -25, max: 25, step: 0.5, fastStep: 2.0, fineStep: 0.25,
  });
  const CYCLOTORSION_RANGE = Object.freeze({
    min: -25, max: 25, step: 0.5, fastStep: 2.0, fineStep: 0.25,
  });

  const MERIDIANS = Object.freeze([
    Object.freeze({ id: 'overall', label: 'Tổng thể (Overall)', shortLabel: 'Tổng thể' }),
    Object.freeze({ id: 'vertical', label: 'Dọc (90°)', shortLabel: 'Dọc 90°' }),
    Object.freeze({ id: 'horizontal', label: 'Ngang (180°)', shortLabel: 'Ngang 180°' }),
  ]);

  const CYCLOTORSION_EYES = Object.freeze([
    Object.freeze({ id: 'OD', label: 'Xoay OD' }),
    Object.freeze({ id: 'OS', label: 'Xoay OS' }),
  ]);

  const CYCLO_LAYOUTS = Object.freeze([
    Object.freeze({ id: 'parallel', label: '2 vạch song song' }),
    Object.freeze({ id: 'cross', label: 'Giao cắt tâm' }),
  ]);

  const CYCLO_AXES = Object.freeze([
    Object.freeze({ id: 'horizontal', label: 'Ngang 0°' }),
    Object.freeze({ id: 'vertical', label: 'Dọc 90°' }),
  ]);

  const THRESHOLDS = Object.freeze({
    aniseikonia: Object.freeze({ mild: 1.0, moderate: 3.0, severe: 5.0 }),
    cyclotorsion: Object.freeze({ mild: 1.0, moderate: 3.0, severe: 10.0 }),
    cycloSignificantDeg: 0.5,
  });

  const TARGET_VISUAL_ANGLE_DEG = 4.5;
  const FALLBACK_PX_PER_MM = 3.78;
  const TARGET_SIZE_MIN_RATIO = 0.18;
  const TARGET_SIZE_MAX_RATIO = 0.55;
  const CYCLO_SEPARATION_DEG = 2.5;
  const ANISEIKONIA_GAP_RATIO = 0.06;

  const ANAGLYPH_DEFAULTS = Object.freeze({
    cyan: '#4DFFFF',
    red: '#FF4D4D',
    fixation: '#000000',
  });

  // ================================================================
  //  Helpers cơ bản
  // ================================================================

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    const sign = n < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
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

  function unwrapPayload(input) {
    if (input && typeof input === 'object') {
      if (input.aniseikonia_cyclotorsion_payload &&
          typeof input.aniseikonia_cyclotorsion_payload === 'object') {
        return input.aniseikonia_cyclotorsion_payload;
      }
      if (input.aniseikoniaCyclotorsionPayload &&
          typeof input.aniseikoniaCyclotorsionPayload === 'object') {
        return input.aniseikoniaCyclotorsionPayload;
      }
    }
    return input;
  }

  function normalizeDistanceMode(mode, fallback = 'near') {
    const s = String(mode == null ? '' : mode).trim().toLowerCase();
    if (s === 'far' || s === 'xa' || s === 'nhìn xa' || s === 'nhin xa') return 'far';
    if (s === 'near' || s === 'gần' || s === 'gan' || s === 'nhìn gần' || s === 'nhin gan') return 'near';
    return fallback === 'far' ? 'far' : fallback === 'near' ? 'near' : 'near';
  }

  function getDistanceLabel(mode) {
    return DISTANCE_LABELS[normalizeDistanceMode(mode)] || DISTANCE_LABELS.near;
  }

  function getDistanceShortLabel(mode) {
    return DISTANCE_SHORT_LABELS[normalizeDistanceMode(mode)] || DISTANCE_SHORT_LABELS.near;
  }

  function normalizeMeridian(value, fallback = 'overall') {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (!s) return fallback;
    if (s === 'overall' || s === 'tongthe' || s === 'tổng thể' || s === 'tong the' || s === 'total') return 'overall';
    if (s === 'vertical' || s === 'doc' || s === 'dọc' || s === '90' || s === '90°' || s.includes('dọc')) return 'vertical';
    if (s === 'horizontal' || s === 'ngang' || s === '180' || s === '180°' || s.includes('ngang')) return 'horizontal';
    return fallback;
  }

  function getMeridianLabel(id) {
    const found = MERIDIANS.find((m) => m.id === normalizeMeridian(id));
    return found ? found.label : MERIDIANS[0].label;
  }

  function normalizeCycloEye(value, fallback = 'OD') {
    const s = String(value == null ? '' : value).trim().toUpperCase();
    if (s === 'OD' || s === 'RIGHT' || s === 'PHẢI' || s === 'PHAI') return 'OD';
    if (s === 'OS' || s === 'LEFT' || s === 'TRÁI' || s === 'TRAI') return 'OS';
    if (fallback === '') return '';
    return fallback === 'OS' ? 'OS' : 'OD';
  }

  function normalizeCycloLayout(value, fallback = 'parallel') {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'parallel' || s === 'song song' || s === '2 vạch song song') return 'parallel';
    if (s === 'cross' || s === 'giao cắt' || s === 'giao cat' || s === 'giao cắt tâm') return 'cross';
    return fallback === 'cross' ? 'cross' : 'parallel';
  }

  function getCycloLayoutLabel(id) {
    const found = CYCLO_LAYOUTS.find((l) => l.id === normalizeCycloLayout(id));
    return found ? found.label : CYCLO_LAYOUTS[0].label;
  }

  function normalizeCycloAxis(value, fallback = 'horizontal') {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'horizontal' || s === 'ngang' || s === '0' || s === '0°' || s.includes('ngang')) return 'horizontal';
    if (s === 'vertical' || s === 'dọc' || s === 'doc' || s === '90' || s === '90°' || s.includes('dọc')) return 'vertical';
    return fallback === 'vertical' ? 'vertical' : 'horizontal';
  }

  function getCycloAxisLabel(id) {
    const found = CYCLO_AXES.find((a) => a.id === normalizeCycloAxis(id));
    return found ? found.label : CYCLO_AXES[0].label;
  }

  function getStepSize(options = {}) {
    const o = (options && typeof options === 'object') ? options : {};
    if (o.fine === true || o.alt === true || o.altKey === true) return 0.25;
    if (o.fast === true || o.shift === true || o.shiftKey === true) return 2.0;
    const explicit = Number(o.step);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    return 0.5;
  }

  function parseNumericInput(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    const s = String(raw).trim().replace(/,/g, '.').replace(/[%°]/g, '').trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function clampAniseikonia(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return round2(clamp(n, ANISEIKONIA_RANGE.min, ANISEIKONIA_RANGE.max));
  }

  function clampCyclotorsion(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return round2(clamp(n, CYCLOTORSION_RANGE.min, CYCLOTORSION_RANGE.max));
  }

  function parseAniseikoniaValue(raw) {
    const n = parseNumericInput(raw);
    if (n === null) return null;
    return clampAniseikonia(n);
  }

  function parseCyclotorsionValue(raw) {
    const n = parseNumericInput(raw);
    if (n === null) return null;
    return clampCyclotorsion(n);
  }

  function nudgeAniseikonia(value, direction, options = {}) {
    const sign = Number(direction) < 0 ? -1 : 1;
    return clampAniseikonia((Number(value) || 0) + sign * getStepSize(options));
  }

  function nudgeCyclotorsion(value, direction, options = {}) {
    const sign = Number(direction) < 0 ? -1 : 1;
    return clampCyclotorsion((Number(value) || 0) + sign * getStepSize(options));
  }

  // ================================================================
  //  Anaglyph colors (getter động — không cache màu đã hiệu chuẩn)
  // ================================================================

  function getAnaglyphColors(rootOverride) {
    const host = rootOverride ||
      (typeof window !== 'undefined' ? window : null) ||
      root || {};
    const colors = (host && host.__anaglyphColors && typeof host.__anaglyphColors === 'object')
      ? host.__anaglyphColors
      : {};
    const cyan = (typeof colors.cyan === 'string' && colors.cyan.trim()) ? colors.cyan : ANAGLYPH_DEFAULTS.cyan;
    const red = (typeof colors.red === 'string' && colors.red.trim()) ? colors.red : ANAGLYPH_DEFAULTS.red;
    return {
      od: cyan,
      os: red,
      cyan,
      red,
      fixation: ANAGLYPH_DEFAULTS.fixation,
    };
  }

  // ================================================================
  //  Aniseikonia — công thức đối xứng, hình học, phân loại
  // ================================================================

  /**
   * r = S_OD / S_OS. δ ≥ 0: r = 1 + δ/100; δ < 0: r = 1 / (1 + |δ|/100).
   */
  function getAniseikoniaRatio(deltaPercent) {
    const d = clampAniseikonia(deltaPercent);
    if (d >= 0) return 1 + d / 100;
    return 1 / (1 + Math.abs(d) / 100);
  }

  /**
   * Vẽ đối xứng: S_OD = S0 * sqrt(r), S_OS = S0 / sqrt(r).
   */
  function getAniseikoniaScaleFactors(deltaPercent) {
    const ratio = getAniseikoniaRatio(deltaPercent);
    const rootRatio = Math.sqrt(ratio);
    return {
      ratio,
      odScale: rootRatio,
      osScale: 1 / rootRatio,
    };
  }

  function getAniseikoniaSizes(deltaPercent, baseSize) {
    const base = Number(baseSize);
    const safeBase = Number.isFinite(base) && base > 0 ? base : 0;
    const factors = getAniseikoniaScaleFactors(deltaPercent);
    return {
      baseSize: safeBase,
      ratio: factors.ratio,
      odScale: factors.odScale,
      osScale: factors.osScale,
      odSize: safeBase * factors.odScale,
      osSize: safeBase * factors.osScale,
    };
  }

  /** Cỡ vật lý (px) của mục tiêu 4.5° tại cự ly D với pxPerMm cho trước. */
  function getTargetAngleSizePx(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const distanceM = Number(opts.distanceM) > 0 ? Number(opts.distanceM) : 0.4;
    const pxPerMm = Number(opts.pxPerMm) > 0 ? Number(opts.pxPerMm) : FALLBACK_PX_PER_MM;
    const halfAngleRad = ((TARGET_VISUAL_ANGLE_DEG / 2) * Math.PI) / 180;
    return 2 * (distanceM * 1000) * Math.tan(halfAngleRad) * pxPerMm;
  }

  /**
   * Cỡ cơ sở (px) ~4.5° tại cự ly đo, kẹp trong [18%, 55%] min(stageW, stageH).
   * Fallback pxPerMm = 3.78 khi chưa hiệu chuẩn (demo).
   */
  function getAniseikoniaBaseSizePx(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const rawPx = getTargetAngleSizePx({
      distanceM: opts.distanceM,
      pxPerMm: opts.pxPerMm,
    });
    const stageW = Number(opts.stageW);
    const stageH = Number(opts.stageH);
    const dims = [stageW, stageH].filter((d) => Number.isFinite(d) && d > 0);
    if (!dims.length) return rawPx;
    const minDim = Math.min.apply(null, dims);
    const minPx = minDim * TARGET_SIZE_MIN_RATIO;
    const maxPx = minDim * TARGET_SIZE_MAX_RATIO;
    return clamp(rawPx, minPx, maxPx);
  }

  function getAniseikoniaGeometry(deltaPercent, options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const baseGiven = Number(opts.baseSize);
    const baseSize = Number.isFinite(baseGiven) && baseGiven > 0
      ? baseGiven
      : getAniseikoniaBaseSizePx(opts);
    const meridian = normalizeMeridian(opts.meridian);
    const factors = getAniseikoniaScaleFactors(deltaPercent);
    const odWidthFactor = meridian === 'vertical' ? 1 : factors.odScale;
    const odHeightFactor = meridian === 'horizontal' ? 1 : factors.odScale;
    const osWidthFactor = meridian === 'vertical' ? 1 : factors.osScale;
    const osHeightFactor = meridian === 'horizontal' ? 1 : factors.osScale;
    const gapRatio = Number(opts.gapRatio);
    const safeGapRatio = Number.isFinite(gapRatio) && gapRatio >= 0 ? gapRatio : ANISEIKONIA_GAP_RATIO;
    return {
      baseSize,
      meridian,
      ratio: factors.ratio,
      odScale: factors.odScale,
      osScale: factors.osScale,
      odWidthFactor,
      odHeightFactor,
      osWidthFactor,
      osHeightFactor,
      odWidth: baseSize * odWidthFactor,
      odHeight: baseSize * odHeightFactor,
      osWidth: baseSize * osWidthFactor,
      osHeight: baseSize * osHeightFactor,
      gapPx: baseSize * safeGapRatio,
      gapRatio: safeGapRatio,
    };
  }

  function getAniseikoniaClassification(deltaPercent) {
    const value = clampAniseikonia(deltaPercent);
    const abs = Math.abs(value);
    const t = THRESHOLDS.aniseikonia;
    if (abs < t.mild - 1e-9) {
      return {
        severity: 'normal',
        tone: 'success',
        label: '✅ Bình thường',
        note: '',
      };
    }
    if (abs < t.moderate - 1e-9) {
      return {
        severity: 'mild',
        tone: 'info',
        label: 'ℹ️ Chênh lệch nhẹ',
        note: 'Theo dõi nếu có mỏi mắt.',
      };
    }
    if (abs < t.severe - 1e-9) {
      return {
        severity: 'moderate',
        tone: 'warning',
        label: '⚠️ Trung bình',
        note: 'Nguy cơ asthenopia/giảm stereo; cân nhắc tối ưu kính iseikonic hoặc kính áp tròng.',
      };
    }
    return {
      severity: 'severe',
      tone: 'warning',
      label: '⚠️ Nặng',
      note: 'Nguy cơ phá vỡ hợp thị; đánh giá lệch khúc xạ / hoàng điểm bằng Amsler/OCT.',
    };
  }

  function describeAniseikonia(deltaPercent) {
    const value = clampAniseikonia(deltaPercent);
    const abs = Math.abs(value);
    const absText = abs.toFixed(1);
    const classification = getAniseikoniaClassification(value);
    const balanced = abs < THRESHOLDS.aniseikonia.mild - 1e-9;
    let direction = 'balanced';
    let description = 'Cân bằng kích thước ảnh (< 1.0%)';
    let metricLabel = `${absText}% (Cân bằng)`;
    let shortDescription = 'Cân bằng kích thước ảnh';
    if (!balanced && value > 0) {
      // Phóng to ảnh OD trên màn hình (S_OD > S_OS) → ảnh cảm nhận OD nhỏ hơn OS.
      direction = 'od_smaller';
      description = `Ảnh cảm nhận OD nhỏ hơn OS ${absText}% (Micropsia OD / Macropsia OS)`;
      metricLabel = `${absText}% (OD nhỏ hơn OS)`;
      shortDescription = `OD nhỏ hơn OS ${absText}%`;
    } else if (!balanced && value < 0) {
      direction = 'os_smaller';
      description = `Ảnh cảm nhận OS nhỏ hơn OD ${absText}% (Micropsia OS / Macropsia OD)`;
      metricLabel = `${absText}% (OS nhỏ hơn OD)`;
      shortDescription = `OS nhỏ hơn OD ${absText}%`;
    }
    return Object.assign({
      valuePercent: value,
      absPercent: abs,
      absText,
      direction,
      description,
      metricLabel,
      shortDescription,
    }, classification);
  }

  // ================================================================
  //  Cyclotorsion — luật dấu OD/OS, hình học, phân loại
  // ================================================================

  /**
   * Quy ước dấu (toạ độ Canvas 2D Y hướng xuống, dương = CW từ góc nhìn bệnh nhân):
   * - OD: angle > +0.5° = Excyclotorsion; angle < -0.5° = Incyclotorsion.
   * - OS: angle < -0.5° = Excyclotorsion; angle > +0.5° = Incyclotorsion.
   * Công thức khóa: isExcyclo = testedEye === 'OD' ? angle > 0 : angle < 0.
   */
  function isExcyclotorsion(testedEye, angleDeg) {
    const eye = normalizeCycloEye(testedEye);
    const angle = clampCyclotorsion(angleDeg);
    if (Math.abs(angle) < THRESHOLDS.cycloSignificantDeg - 1e-9) return false;
    return eye === 'OD' ? angle > 0 : angle < 0;
  }

  function getCyclotorsionClassification(angleDeg, testedEye) {
    const angle = clampCyclotorsion(angleDeg);
    const abs = Math.abs(angle);
    const t = THRESHOLDS.cyclotorsion;
    const excyclo = typeof testedEye === 'string' ? isExcyclotorsion(testedEye, angle) : false;
    if (abs < t.mild - 1e-9) {
      return {
        severity: 'normal',
        tone: 'success',
        label: '✅ Không có xoay trục đáng kể',
        note: '',
      };
    }
    if (abs < t.moderate - 1e-9) {
      return {
        severity: 'mild',
        tone: 'info',
        label: 'ℹ️ Xoay trục nhẹ',
        note: 'Theo dõi, đối chiếu song thị nghiêng/nghiêng đầu.',
      };
    }
    if (abs < t.severe - 1e-9) {
      return {
        severity: 'moderate',
        tone: 'warning',
        label: '⚠️ Xoay trục trung bình',
        note: 'Gợi ý liệt cơ chéo trên/dây IV một bên; đối chiếu Parks 3-step & lác đứng.',
      };
    }
    return {
      severity: 'severe',
      tone: 'warning',
      label: '⚠️ Xoay trục nặng',
      note: excyclo
        ? 'Đặc biệt Excyclotorsion ≥ 10° gợi ý mạnh liệt dây IV hai bên; cần khám chuyên khoa lác/thần kinh nhãn khoa.'
        : 'Cần khám chuyên khoa lác/thần kinh nhãn khoa; đối chiếu liệt dây IV hai bên.',
    };
  }

  function describeCyclotorsion(testedEye, angleDeg) {
    const eye = normalizeCycloEye(testedEye);
    const value = clampCyclotorsion(angleDeg);
    const abs = Math.abs(value);
    const absText = abs.toFixed(1);
    const significant = abs >= THRESHOLDS.cycloSignificantDeg - 1e-9;
    const excyclo = isExcyclotorsion(eye, value);
    const incyclo = significant && !excyclo;
    const code = !significant ? 'none' : (excyclo ? 'excyclotorsion' : 'incyclotorsion');
    const shortLabel = !significant ? 'Không xoay' : (excyclo ? 'Excyclotorsion' : 'Incyclotorsion');
    const qualifier = !significant ? '' : (excyclo ? `Xoay ngoài ${eye}` : `Xoay trong ${eye}`);
    const directionLabel = !significant ? 'Không xoay' : `${shortLabel} (${qualifier})`;
    const metricLabel = !significant
      ? `${absText}° Không xoay`
      : `${absText}° ${shortLabel} (${qualifier})`;
    const classification = getCyclotorsionClassification(value, eye);
    return Object.assign({
      testedEye: eye,
      angleDeg: value,
      absDeg: abs,
      absText,
      significant,
      isExcyclo: excyclo,
      isIncyclo: incyclo,
      code,
      shortLabel,
      qualifier,
      directionLabel,
      metricLabel,
    }, classification);
  }

  /** Khoảng tách dọc (px) giữa 2 vạch song song (~2.5°). */
  function getCyclotorsionSeparationPx(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const distanceM = Number(opts.distanceM) > 0 ? Number(opts.distanceM) : 0.4;
    const pxPerMm = Number(opts.pxPerMm) > 0 ? Number(opts.pxPerMm) : FALLBACK_PX_PER_MM;
    const sepDeg = Number(opts.separationDeg) > 0 ? Number(opts.separationDeg) : CYCLO_SEPARATION_DEG;
    const halfRad = ((sepDeg / 2) * Math.PI) / 180;
    return 2 * (distanceM * 1000) * Math.tan(halfRad) * pxPerMm;
  }

  // ================================================================
  //  State, normalize, validate
  // ================================================================

  function emptyAniseikoniaPart() {
    return {
      recorded: false,
      valuePercent: 0,
      meridian: 'overall',
      fixationDot: true,
    };
  }

  function emptyCyclotorsionPart() {
    return {
      recorded: false,
      testedEye: 'OD',
      angleDeg: 0,
      layout: 'parallel',
      axis: 'horizontal',
    };
  }

  function emptyAniseikoniaCyclotorsion(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    return {
      schemaVersion: SCHEMA_VERSION,
      distanceMode: normalizeDistanceMode(opts.distanceMode, 'near'),
      aniseikonia: emptyAniseikoniaPart(),
      cyclotorsion: emptyCyclotorsionPart(),
    };
  }

  function normalizeAniseikoniaCyclotorsion(input) {
    const unwrapped = unwrapPayload(input);
    const src = (unwrapped && typeof unwrapped === 'object') ? unwrapped : {};
    const anSrc = (src.aniseikonia && typeof src.aniseikonia === 'object') ? src.aniseikonia : {};
    const cySrc = (src.cyclotorsion && typeof src.cyclotorsion === 'object') ? src.cyclotorsion : {};
    return {
      schemaVersion: SCHEMA_VERSION,
      distanceMode: normalizeDistanceMode(src.distanceMode || src.distance_mode, 'near'),
      aniseikonia: {
        recorded: anSrc.recorded === true,
        valuePercent: clampAniseikonia(anSrc.valuePercent != null ? anSrc.valuePercent : anSrc.value),
        meridian: normalizeMeridian(anSrc.meridian),
        fixationDot: anSrc.fixationDot !== false,
      },
      cyclotorsion: {
        recorded: cySrc.recorded === true,
        testedEye: normalizeCycloEye(cySrc.testedEye || cySrc.eye),
        angleDeg: clampCyclotorsion(cySrc.angleDeg != null ? cySrc.angleDeg : cySrc.angle),
        layout: normalizeCycloLayout(cySrc.layout),
        axis: normalizeCycloAxis(cySrc.axis),
      },
    };
  }

  function hasRecordedData(input) {
    const s = normalizeAniseikoniaCyclotorsion(input);
    return s.aniseikonia.recorded === true || s.cyclotorsion.recorded === true;
  }

  function hasAnyData(input) {
    const s = normalizeAniseikoniaCyclotorsion(input);
    return s.aniseikonia.recorded === true ||
      s.cyclotorsion.recorded === true ||
      s.aniseikonia.valuePercent !== 0 ||
      s.cyclotorsion.angleDeg !== 0;
  }

  function getPartStatus(input) {
    const s = normalizeAniseikoniaCyclotorsion(input);
    return {
      aniseikonia: s.aniseikonia.recorded ? 'Đã ghi' : 'Chưa đo',
      cyclotorsion: s.cyclotorsion.recorded ? 'Đã ghi' : 'Chưa đo',
    };
  }

  function validateAniseikoniaCyclotorsion(input) {
    const unwrapped = unwrapPayload(input);
    const src = (unwrapped && typeof unwrapped === 'object') ? unwrapped : {};
    const s = normalizeAniseikoniaCyclotorsion(src);
    const errors = [];
    const anSrc = (src.aniseikonia && typeof src.aniseikonia === 'object') ? src.aniseikonia : {};
    const cySrc = (src.cyclotorsion && typeof src.cyclotorsion === 'object') ? src.cyclotorsion : {};

    const anRaw = parseNumericInput(anSrc.valuePercent != null ? anSrc.valuePercent : anSrc.value);
    if (anRaw !== null && (anRaw < ANISEIKONIA_RANGE.min || anRaw > ANISEIKONIA_RANGE.max)) {
      errors.push(`Aniseikonia vượt phạm vi ±25% (${anRaw}%).`);
    }
    const cyRaw = parseNumericInput(cySrc.angleDeg != null ? cySrc.angleDeg : cySrc.angle);
    if (cyRaw !== null && (cyRaw < CYCLOTORSION_RANGE.min || cyRaw > CYCLOTORSION_RANGE.max)) {
      errors.push(`Xoay trục vượt phạm vi ±25° (${cyRaw}°).`);
    }
    if (anSrc.meridian != null && String(anSrc.meridian).trim() !== '' &&
        normalizeMeridian(anSrc.meridian, '') === '') {
      errors.push('Phương đo Aniseikonia không hợp lệ.');
    }
    if (cySrc.testedEye != null && String(cySrc.testedEye).trim() !== '' &&
        normalizeCycloEye(cySrc.testedEye, '') === '') {
      errors.push('Mắt đo xoay trục không hợp lệ.');
    }
    return {
      valid: errors.length === 0,
      errors,
      parts: {
        aniseikonia: s.aniseikonia.recorded === true,
        cyclotorsion: s.cyclotorsion.recorded === true,
      },
      state: s,
    };
  }

  // ================================================================
  //  Nhận định tham chiếu
  // ================================================================

  function parseMetricsState(result) {
    const s = emptyAniseikoniaCyclotorsion();
    const m = result && result.clinical_metrics;
    if (!m || typeof m !== 'object') return s;
    s.distanceMode = normalizeDistanceMode(result.distance_mode || result.distanceMode, 'near');

    const findKey = (needle) => {
      for (const k of Object.keys(m)) {
        if (String(k).toLowerCase().includes(needle.toLowerCase())) return m[k];
      }
      return null;
    };

    // Aniseikonia
    const anVal = findKey('aniseikonia (%)');
    if (anVal !== null && anVal !== undefined) {
      const parsed = parseNumericInput(String(anVal).replace(/\(.*\)/, ''));
      if (parsed !== null) {
        const text = String(anVal).toLowerCase();
        let signed = parsed;
        if (/os nhỏ hơn od/.test(text)) signed = -Math.abs(parsed);
        else if (/od nhỏ hơn os/.test(text)) signed = Math.abs(parsed);
        s.aniseikonia.valuePercent = clampAniseikonia(signed);
        s.aniseikonia.recorded = true;
      }
    }
    const anMer = findKey('aniseikonia — phương đo');
    if (anMer != null) {
      if (/dọc/i.test(String(anMer))) s.aniseikonia.meridian = 'vertical';
      else if (/ngang/i.test(String(anMer))) s.aniseikonia.meridian = 'horizontal';
      else s.aniseikonia.meridian = 'overall';
    }

    // Cyclotorsion
    const cyVal = findKey('xoay trục (°)');
    if (cyVal !== null && cyVal !== undefined) {
      const match = String(cyVal).match(/-?\d+(?:[.,]\d+)?/);
      const parsed = match ? parseNumericInput(match[0]) : null;
      let eye = normalizeCycloEye(findKey('xoay trục — mắt đo'), 'OD');
      const text = String(cyVal);
      if (/\bOS\b/.test(text)) eye = 'OS';
      else if (/\bOD\b/.test(text)) eye = 'OD';
      if (parsed !== null) {
        const abs = Math.abs(parsed);
        let signed = parsed;
        if (/excyclotorsion/i.test(text)) signed = eye === 'OD' ? abs : -abs;
        else if (/incyclotorsion/i.test(text)) signed = eye === 'OD' ? -abs : abs;
        s.cyclotorsion.angleDeg = clampCyclotorsion(signed);
        s.cyclotorsion.testedEye = eye;
        s.cyclotorsion.recorded = true;
      }
    }
    const cyLayout = findKey('kiểu đo xoay trục');
    if (cyLayout != null) {
      const t = String(cyLayout);
      if (/giao cắt/i.test(t)) s.cyclotorsion.layout = 'cross';
      else if (/song song/i.test(t)) s.cyclotorsion.layout = 'parallel';
      if (/dọc\s*90|dọc/i.test(t)) s.cyclotorsion.axis = 'vertical';
      else if (/ngang\s*0|ngang/i.test(t)) s.cyclotorsion.axis = 'horizontal';
    }
    return s;
  }

  function extractStateFromResult(result) {
    if (!result || typeof result !== 'object') return emptyAniseikoniaCyclotorsion();
    if (result.aniseikonia_cyclotorsion_payload &&
        typeof result.aniseikonia_cyclotorsion_payload === 'object') {
      return normalizeAniseikoniaCyclotorsion(result.aniseikonia_cyclotorsion_payload);
    }
    if (result.aniseikoniaCyclotorsionPayload &&
        typeof result.aniseikoniaCyclotorsionPayload === 'object') {
      return normalizeAniseikoniaCyclotorsion(result.aniseikoniaCyclotorsionPayload);
    }
    if (result.clinical_metrics && typeof result.clinical_metrics === 'object') {
      return parseMetricsState(result);
    }
    return normalizeAniseikoniaCyclotorsion(result);
  }

  function interpretAniseikoniaCyclotorsion(result) {
    const s = extractStateFromResult(result);
    const parts = [];
    if (s.aniseikonia.recorded) {
      const d = describeAniseikonia(s.aniseikonia.valuePercent);
      let part = `${d.label}: ${d.description}`;
      if (d.note) part += ` ${d.note}`;
      parts.push(part.replace(/\.$/, ''));
    }
    if (s.cyclotorsion.recorded) {
      const c = describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
      let part = `${c.label}: ${c.metricLabel}`;
      if (c.note) part += ` ${c.note}`;
      parts.push(part.replace(/\.$/, ''));
    }
    if (parts.length === 0) return '— Chưa đo Aniseikonia / Xoay trục.';
    return `${parts.join('; ')}.`;
  }

  // ================================================================
  //  Payload EMR phẳng + payload cấu trúc
  // ================================================================

  function buildAniseikoniaCyclotorsionPayload(input) {
    return normalizeAniseikoniaCyclotorsion(input);
  }

  function buildAniseikoniaCyclotorsionEmrPayload(input, options = {}) {
    const s = normalizeAniseikoniaCyclotorsion(input);
    const opts = (options && typeof options === 'object') ? options : {};
    const fallbackM = s.distanceMode === 'far' ? 4 : 0.4;
    const rawM = Number(opts.distanceM);
    const distanceM = Number.isFinite(rawM) && rawM > 0 ? rawM : fallbackM;

    const metrics = {
      'Chế độ cự ly': getDistanceLabel(s.distanceMode),
      'Khoảng cách (m)': distanceM,
    };
    if (s.aniseikonia.recorded) {
      const d = describeAniseikonia(s.aniseikonia.valuePercent);
      metrics['Aniseikonia — Phương đo'] = getMeridianLabel(s.aniseikonia.meridian);
      metrics['Aniseikonia (%)'] = d.metricLabel;
    }
    if (s.cyclotorsion.recorded) {
      const c = describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
      metrics['Xoay trục — Mắt đo'] = s.cyclotorsion.testedEye;
      metrics['Xoay trục (°)'] = c.metricLabel;
      metrics['Kiểu đo xoay trục'] =
        `${getCycloLayoutLabel(s.cyclotorsion.layout)} · ${getCycloAxisLabel(s.cyclotorsion.axis)}`;
    }
    metrics['Nhận định tham chiếu'] = interpretAniseikoniaCyclotorsion(s);

    return {
      testId: TEST_ID,
      test_type: TEST_TYPE,
      distance_mode: s.distanceMode,
      eye_tested: 'OU',
      clinical_metrics: metrics,
      aniseikonia_cyclotorsion_payload: s,
    };
  }

  // ================================================================
  //  Báo cáo EMR — 1 khối .emr-ac-card (Modal / In A4 / PDF)
  // ================================================================

  function buildReportSummaryHTML(input, isPrintMode = false) {
    const src = unwrapPayload(input);
    if (!src || typeof src !== 'object') return '';
    const s = normalizeAniseikoniaCyclotorsion(src);
    const esc = escapeHtml;
    const cls = `emr-ac-card${isPrintMode ? ' emr-ac-card--print' : ''}`;

    let anLine;
    if (s.aniseikonia.recorded) {
      const d = describeAniseikonia(s.aniseikonia.valuePercent);
      anLine = `${d.metricLabel} — ${d.shortDescription} (${getMeridianLabel(s.aniseikonia.meridian)})`;
    } else {
      anLine = 'Chưa đo';
    }

    let cyLine;
    if (s.cyclotorsion.recorded) {
      const c = describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
      cyLine = `${c.metricLabel} — ${c.label} (${getCycloLayoutLabel(s.cyclotorsion.layout)} · ` +
        `${getCycloAxisLabel(s.cyclotorsion.axis)})`;
    } else {
      cyLine = 'Chưa đo';
    }

    return (
      `<section class="${cls}" data-test="emr-ac-card">` +
      `<h3 class="emr-ac-title">Aniseikonia &amp; Cyclotorsion (Kính Đỏ–Xanh)</h3>` +
      `<div class="emr-ac-section" data-test="emr-ac-aniseikonia">` +
      `<h4 class="emr-ac-section-title">1. Aniseikonia (%)</h4>` +
      `<p class="emr-ac-line"><strong>Kết quả:</strong> ${esc(anLine)}</p>` +
      `</div>` +
      `<div class="emr-ac-section" data-test="emr-ac-cyclotorsion">` +
      `<h4 class="emr-ac-section-title">2. Xoay trục — Cyclotorsion (°)</h4>` +
      `<p class="emr-ac-line"><strong>Kết quả:</strong> ${esc(cyLine)}</p>` +
      `</div>` +
      `<p class="emr-ac-interpret" data-test="emr-ac-interpret"><strong>Nhận định tham chiếu:</strong> ` +
      `${esc(interpretAniseikoniaCyclotorsion(s))}</p>` +
      `</section>`
    );
  }

  // ================================================================
  //  Hydrate bản ghi mới nhất đúng phiên
  // ================================================================

  function isAniseikoniaCyclotorsionResult(result) {
    if (!result || typeof result !== 'object') return false;
    return result.testId === TEST_ID || result.test_id === TEST_ID ||
      result.test_type === TEST_TYPE ||
      !!(result.aniseikonia_cyclotorsion_payload || result.aniseikoniaCyclotorsionPayload);
  }

  function hydrateAniseikoniaCyclotorsionFromExam(exam) {
    if (!exam || typeof exam !== 'object') return null;
    const results = Array.isArray(exam.results) ? exam.results : [];
    if (!results.length) return null;
    const start = Number(exam.startTime) || 0;
    const matches = [];
    results.forEach((r, index) => {
      if (!isAniseikoniaCyclotorsionResult(r)) return;
      const tsRaw = r.timestamp != null ? new Date(r.timestamp).getTime() : NaN;
      const ts = Number.isFinite(tsRaw) ? tsRaw : index;
      if (start && (!Number.isFinite(tsRaw) || tsRaw < start)) return;
      matches.push({ r, index, ts });
    });
    if (!matches.length) return null;
    matches.sort((a, b) => (a.ts - b.ts) || (a.index - b.index));
    const latest = matches[matches.length - 1].r;
    const payload = latest.aniseikonia_cyclotorsion_payload ||
      latest.aniseikoniaCyclotorsionPayload || latest;
    return normalizeAniseikoniaCyclotorsion(payload);
  }

  return {
    SCHEMA_VERSION,
    TEST_ID,
    TEST_TYPE,
    TEST_SHORT_LABEL,
    DISTANCE_MODES,
    DISTANCE_LABELS,
    DISTANCE_SHORT_LABELS,
    ANISEIKONIA_RANGE,
    CYCLOTORSION_RANGE,
    MERIDIANS,
    CYCLOTORSION_EYES,
    CYCLO_LAYOUTS,
    CYCLO_AXES,
    THRESHOLDS,
    TARGET_VISUAL_ANGLE_DEG,
    FALLBACK_PX_PER_MM,
    TARGET_SIZE_MIN_RATIO,
    TARGET_SIZE_MAX_RATIO,
    CYCLO_SEPARATION_DEG,
    ANISEIKONIA_GAP_RATIO,
    ANAGLYPH_DEFAULTS,
    clamp,
    round2,
    normalizeDistanceMode,
    getDistanceLabel,
    getDistanceShortLabel,
    normalizeMeridian,
    getMeridianLabel,
    normalizeCycloEye,
    normalizeCycloLayout,
    getCycloLayoutLabel,
    normalizeCycloAxis,
    getCycloAxisLabel,
    getStepSize,
    clampAniseikonia,
    clampCyclotorsion,
    parseAniseikoniaValue,
    parseCyclotorsionValue,
    nudgeAniseikonia,
    nudgeCyclotorsion,
    getAnaglyphColors,
    getAniseikoniaRatio,
    getAniseikoniaScaleFactors,
    getAniseikoniaSizes,
    getTargetAngleSizePx,
    getAniseikoniaBaseSizePx,
    getAniseikoniaGeometry,
    getAniseikoniaClassification,
    describeAniseikonia,
    isExcyclotorsion,
    getCyclotorsionClassification,
    describeCyclotorsion,
    getCyclotorsionSeparationPx,
    emptyAniseikoniaPart,
    emptyCyclotorsionPart,
    emptyAniseikoniaCyclotorsion,
    normalizeAniseikoniaCyclotorsion,
    hasRecordedData,
    hasAnyData,
    getPartStatus,
    validateAniseikoniaCyclotorsion,
    extractStateFromResult,
    interpretAniseikoniaCyclotorsion,
    buildAniseikoniaCyclotorsionPayload,
    buildAniseikoniaCyclotorsionEmrPayload,
    buildReportSummaryHTML,
    isAniseikoniaCyclotorsionResult,
    hydrateAniseikoniaCyclotorsionFromExam,
  };
});
