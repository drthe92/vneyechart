/**
 * binocular_distance_model.js — Lõi dữ liệu dùng chung cho A3:
 * Khám hai mắt nhìn xa & tách Worth 4 Dot Xa/Gần.
 *
 * UMD classic script: gắn globalThis.BinocularDistanceModel (dùng cho
 * clinical_interpretation.js, clinical_report.js, các module Schober /
 * Hợp thị động / Worth 4 Dot, remote_adapters.js) và module.exports
 * (unit test Node).
 *
 * Chỉ chứa hàm thuần: bước dịch/kẹp biên Schober, cỡ vật tiêu/trần màn hình
 * Hợp thị động, schema payload EMR, nhận định tham chiếu theo cự ly
 * Xa/Gần + đối chiếu chéo Worth 4 Dot (Monofixation).
 */
(function attachBinocularDistanceModel(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BinocularDistanceModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildModel(root) {
  'use strict';

  const SCHEMA_VERSION = 1;

  const DISTANCE_MODES = Object.freeze({ near: 'near', far: 'far' });
  const DISTANCE_LABELS = Object.freeze({ near: 'Nhìn gần', far: 'Nhìn xa' });
  const DISTANCE_SHORT_LABELS = Object.freeze({ near: 'Gần', far: 'Xa' });

  // ================================================================
  //  Schober — hằng số + bước dịch + trần màn hình
  // ================================================================

  const SCHOBER_CROSSHAIR_SIZE = 30;
  const SCHOBER_EDGE_MARGIN_PX = 8;
  const SCHOBER_NEAR_STEP_PX = 1;
  const SCHOBER_NEAR_FAST_STEP_PX = 10;
  const SCHOBER_FAR_STEP_PRISM = 0.25;
  const SCHOBER_FAR_FAST_STEP_PRISM = 1.0;

  const SCHOBER_THRESHOLDS = Object.freeze({
    far: Object.freeze({ exoMax: 3, esoMax: 1, verticalMax: 1 }),
    near: Object.freeze({ exoMax: 6, esoMax: 2, verticalMax: 1 }),
  });

  // ================================================================
  //  Hợp thị động — hằng số vật tiêu 20/45 + trần
  // ================================================================

  const DV_TARGET_ARCMIN = 11.25;
  const DV_DEFAULT_DISTANCE_M = 0.4;
  const DV_TARGET_GAP_RATIO = 0.3;
  const DV_LETTER_WIDTH_RATIO = 0.75;
  const DV_EDGE_MARGIN_PX = 12;
  const DV_FALLBACK_SIDEBAR_WIDTH_PX = 320;

  const DV_THRESHOLDS = Object.freeze({
    far: Object.freeze({
      biBreakMin: 4,
      biBreakWatchMax: 5,
      biRecoveryMin: 2,
      biGapMax: 4,
      boBlurMin: 5,
      boBreakMin: 11,
      boRecoveryMin: 6,
      boGapMax: 9,
      totalBreakMin: 18,
      totalBreakWatchMax: 22,
    }),
    near: Object.freeze({
      biBreakMin: 13,
      biBreakWatchMax: 16,
      biRecoveryMin: 8,
      biGapMax: 10,
      boBlurMin: 15,
      boBreakMin: 15,
      boRecoveryMin: 7,
      boGapMax: 10,
      totalBreakMin: 30,
      totalBreakWatchMax: 34,
    }),
  });

  // ================================================================
  //  Worth 4 Dot — test_type Xa/Gần + 4 chuỗi kết quả
  // ================================================================

  const W4D_TEST_ID = 'binocular';
  const W4D_LEGACY_TEST_TYPE = 'Worth 4 Dot';
  const W4D_FAR_TEST_TYPE = 'Worth 4 Dot (Xa)';
  const W4D_NEAR_TEST_TYPE = 'Worth 4 Dot (Gần)';
  const W4D_RESULT_OPTIONS = Object.freeze([
    'Hợp thị (4 hình)',
    'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)',
    'Ức chế Mắt Trái (OS) – 2 hình (mất 2 hình bên)',
    'Song thị (5 hình)',
  ]);

  // ================================================================
  //  Helpers cơ bản
  // ================================================================

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function toFiniteNumber(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const s = String(value).trim().replace(',', '.');
    if (!s) return null;
    const match = s.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const n = parseFloat(match[0]);
    return Number.isFinite(n) ? n : null;
  }

  function isCappedRaw(value) {
    return /^\s*>/.test(String(value == null ? '' : value));
  }

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    const sign = n < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
  }

  function normalizeDistanceMode(mode, fallback = 'near') {
    const s = String(mode == null ? '' : mode).trim().toLowerCase();
    if (s === 'far' || s === 'xa' || s === 'nhìn xa' || s === 'nhin xa') return 'far';
    if (s === 'near' || s === 'gần' || s === 'gan' || s === 'nhìn gần' || s === 'nhin gan') return 'near';
    return fallback;
  }

  function getDistanceLabel(mode) {
    return DISTANCE_LABELS[normalizeDistanceMode(mode, 'near')] || DISTANCE_LABELS.near;
  }

  function getDistanceShortLabel(mode) {
    return DISTANCE_SHORT_LABELS[normalizeDistanceMode(mode, 'near')] || DISTANCE_SHORT_LABELS.near;
  }

  function isFarDistance(distanceMode, distanceM) {
    if (distanceMode === 'far') return true;
    if (distanceMode === 'near') return false;
    const d = toFiniteNumber(distanceM);
    return d !== null && d >= 1;
  }

  function getMetrics(result) {
    return (result && result.clinical_metrics && typeof result.clinical_metrics === 'object')
      ? result.clinical_metrics
      : {};
  }

  function getExplicitDistanceMode(result) {
    if (!result || typeof result !== 'object') return null;
    const direct = result.distance_mode || result.distanceMode;
    if (direct !== null && direct !== undefined && String(direct).trim() !== '') {
      return normalizeDistanceMode(direct, null);
    }
    const metrics = getMetrics(result);
    const label = metrics['Chế độ cự ly'];
    if (label !== null && label !== undefined && String(label).trim() !== '') {
      const s = String(label).toLowerCase();
      if (/xa/.test(s)) return 'far';
      if (/gần|gan/.test(s)) return 'near';
    }
    return null;
  }

  function resolveResultDistanceMode(result, fallback = 'near') {
    const explicit = getExplicitDistanceMode(result);
    if (explicit) return explicit;
    const metrics = getMetrics(result);
    const walkLabel = metrics['Cự ly khám'];
    if (walkLabel !== null && walkLabel !== undefined && String(walkLabel).trim() !== '') {
      const s = String(walkLabel).toLowerCase();
      if (/xa/.test(s)) return 'far';
      if (/gần|gan/.test(s)) return 'near';
    }
    const type = result && result.test_type ? String(result.test_type) : '';
    if (/\(xa\)/i.test(type)) return 'far';
    if (/\(gần\)|\(gan\)/i.test(type)) return 'near';
    const d = toFiniteNumber(metrics['Khoảng cách (m)']);
    if (d !== null) return d >= 1 ? 'far' : 'near';
    return fallback;
  }

  function getCurrentExamResults(options) {
    if (options && Array.isArray(options.results)) return options.results;
    if (options && options.exam && Array.isArray(options.exam.results)) return options.exam.results;
    if (root && root.__currentExam && Array.isArray(root.__currentExam.results)) {
      return root.__currentExam.results;
    }
    if (root && root.window && root.window.__currentExam &&
        Array.isArray(root.window.__currentExam.results)) {
      return root.window.__currentExam.results;
    }
    return [];
  }

  // ================================================================
  //  Schober — công thức px ↔ Δ, bước dịch, kẹp biên, hướng lệch
  // ================================================================

  /**
   * 1Δ = 10 mm lệch tại 1 m → offsetPx / pxPerMm là mm, /10 là cm, /distanceM.
   */
  function calcSchoberPrism(pixelOffset, distanceM, pxPerMm) {
    const off = Number(pixelOffset);
    const d = Number(distanceM);
    const ppm = Number(pxPerMm);
    if (!Number.isFinite(off) || !(d > 0) || !(ppm > 0)) return 0;
    return (off / ppm) / 10 / d;
  }

  /**
   * Bước phím mũi tên Schober (px).
   * - Gần (< 1 m): 1 px; Shift: 10 px; Alt: 1 px.
   * - Xa (>= 1 m): 0.25Δ; Shift: 1Δ; Alt: 1 px.
   */
  function getSchoberStepPx(distanceM, pxPerMm, options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const fine = opts.fine === true || opts.alt === true || opts.altKey === true;
    if (fine) return 1;

    const fast = opts.fast === true || opts.shift === true || opts.shiftKey === true;
    const d = Number(distanceM);
    const ppm = Number(pxPerMm);
    const far = Number.isFinite(d) && d >= 1 && ppm > 0;

    if (!far) return fast ? SCHOBER_NEAR_FAST_STEP_PX : SCHOBER_NEAR_STEP_PX;

    const prismStep = fast ? SCHOBER_FAR_FAST_STEP_PRISM : SCHOBER_FAR_STEP_PRISM;
    return Math.max(1, Math.round(prismStep * 10 * d * ppm));
  }

  function getSchoberViewportLimits(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const canvasWidth = Math.max(0, Number(opts.canvasWidth) || 0);
    const canvasHeight = Math.max(0, Number(opts.canvasHeight) || 0);
    const distanceM = Number(opts.distanceM);
    const pxPerMm = Number(opts.pxPerMm);
    const halfW = canvasWidth / 2;
    const halfH = canvasHeight / 2;
    const maxOffsetX = Math.max(0, halfW - SCHOBER_CROSSHAIR_SIZE - SCHOBER_EDGE_MARGIN_PX);
    const maxOffsetY = Math.max(0, halfH - SCHOBER_CROSSHAIR_SIZE - SCHOBER_EDGE_MARGIN_PX);
    return {
      canvasWidth,
      canvasHeight,
      halfW,
      halfH,
      maxOffsetX,
      maxOffsetY,
      maxPrismH: Math.abs(calcSchoberPrism(maxOffsetX, distanceM, pxPerMm)),
      maxPrismV: Math.abs(calcSchoberPrism(maxOffsetY, distanceM, pxPerMm)),
    };
  }

  /**
   * Dịch chữ thập theo phím (dx/dy ∈ {-1,0,1}) + kẹp biên vùng vẽ.
   */
  function nudgeSchoberOffset(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const offsetX = Number(opts.offsetX) || 0;
    const offsetY = Number(opts.offsetY) || 0;
    const dx = Number(opts.dx) || 0;
    const dy = Number(opts.dy) || 0;
    const distanceM = opts.distanceM;
    const pxPerMm = opts.pxPerMm;
    const stepPx = getSchoberStepPx(distanceM, pxPerMm, opts);
    const limits = getSchoberViewportLimits(opts);
    const rawX = offsetX + dx * stepPx;
    const rawY = offsetY + dy * stepPx;
    const nextX = clamp(rawX, -limits.maxOffsetX, limits.maxOffsetX);
    const nextY = clamp(rawY, -limits.maxOffsetY, limits.maxOffsetY);
    const hitX = Math.abs(rawX - nextX) > 1e-9;
    const hitY = Math.abs(rawY - nextY) > 1e-9;
    const prismH = calcSchoberPrism(nextX, distanceM, pxPerMm);
    const prismV = calcSchoberPrism(nextY, distanceM, pxPerMm);
    return {
      offsetX: nextX,
      offsetY: nextY,
      stepPx,
      prismH,
      prismV,
      maxOffsetX: limits.maxOffsetX,
      maxOffsetY: limits.maxOffsetY,
      maxPrismH: limits.maxPrismH,
      maxPrismV: limits.maxPrismV,
      hitX,
      hitY,
      hitCap: hitX || hitY,
    };
  }

  /**
   * Hướng lệch chuẩn hóa, không phụ thuộc dấu thô bị đảo theo _isInverted.
   * Exo/Eso đảo theo mắt định thị; Hyper/Hypo theo chiều dọc màn hình.
   */
  function getSchoberDirectionLabels(prismH, prismV, isInverted) {
    const h = Number(prismH) || 0;
    const v = Number(prismV) || 0;
    let horizontal = 'Chính thị';
    let horizontalKind = 'normal';
    if (Math.abs(h) >= 0.1) {
      const isExo = ((h > 0) !== !!isInverted);
      horizontal = isExo ? 'Lác ẩn ngoài (Exo)' : 'Lác ẩn trong (Eso)';
      horizontalKind = isExo ? 'exo' : 'eso';
    }
    let vertical = 'Chính thị';
    let verticalKind = 'normal';
    if (Math.abs(v) >= 0.1) {
      const isHyper = v < 0;
      vertical = isHyper ? 'Lác lên (Hyper)' : 'Lác xuống (Hypo)';
      verticalKind = isHyper ? 'hyper' : 'hypo';
    }
    return { horizontal, horizontalKind, vertical, verticalKind };
  }

  function buildSchoberPayload(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const distanceM = Number(opts.distanceM) > 0 ? Number(opts.distanceM) : null;
    const pxPerMm = Number(opts.pxPerMm);
    const offsetX = Number(opts.offsetX) || 0;
    const offsetY = Number(opts.offsetY) || 0;
    const isInverted = !!opts.isInverted;
    const prismH = calcSchoberPrism(offsetX, distanceM, pxPerMm);
    const prismV = calcSchoberPrism(offsetY, distanceM, pxPerMm);
    const dirs = getSchoberDirectionLabels(prismH, prismV, isInverted);
    const mode = opts.distanceMode
      ? normalizeDistanceMode(opts.distanceMode, 'near')
      : (isFarDistance(undefined, distanceM) ? 'far' : 'near');
    const fixingEye = isInverted ? 'OD' : 'OS';
    const deviatingEye = isInverted ? 'OS' : 'OD';
    const metrics = {
      'Chế độ cự ly': getDistanceLabel(mode),
      'Khoảng cách (m)': distanceM,
      horizontal_prism: parseFloat(prismH.toFixed(2)),
      'Hướng lệch ngang': dirs.horizontal,
      vertical_prism: parseFloat(prismV.toFixed(2)),
      'Hướng lệch đứng': dirs.vertical,
    };
    const maxH = toFiniteNumber(opts.maxPrismH);
    const maxV = toFiniteNumber(opts.maxPrismV);
    if (opts.hitCap === true) {
      const cap = Math.max(maxH === null ? 0 : maxH, maxV === null ? 0 : maxV);
      metrics['Giới hạn màn hình'] = `Chạm trần ±${cap.toFixed(1)}Δ`;
    }
    return {
      test_type: 'Schober_Heterophoria',
      distance_mode: mode,
      fixing_eye: fixingEye,
      deviating_eye: deviatingEye,
      clinical_metrics: metrics,
    };
  }

  function interpretSchober(result) {
    const metrics = getMetrics(result);
    const entries = Object.entries(metrics);
    if (!entries.length) return 'Chưa đủ dữ liệu để nhận định';

    const findValue = (needles) => {
      for (const [k, v] of entries) {
        const lk = String(k).toLowerCase();
        if (needles.some((n) => lk.includes(String(n).toLowerCase()))) return v;
      }
      return undefined;
    };

    let hVal = toFiniteNumber(metrics.horizontal_prism);
    if (hVal === null) {
      const direct = entries.find(([k]) => /horizontal/i.test(k));
      if (direct && !/hướng|huong|direction/i.test(direct[0])) hVal = toFiniteNumber(direct[1]);
      else hVal = toFiniteNumber(findValue(['lệch ngang']));
    }
    let vVal = toFiniteNumber(metrics.vertical_prism);
    if (vVal === null) {
      const direct = entries.find(([k]) => /vertical/i.test(k));
      if (direct && !/hướng|huong|direction/i.test(direct[0])) vVal = toFiniteNumber(direct[1]);
      else vVal = toFiniteNumber(findValue(['lệch đứng']));
    }

    if (hVal === null && vVal === null) return 'Chưa đủ dữ liệu để nhận định';

    const hDirRaw = metrics['Hướng lệch ngang'];
    const vDirRaw = metrics['Hướng lệch đứng'];
    const hasDirection = (hDirRaw !== null && hDirRaw !== undefined && String(hDirRaw).trim() !== '') ||
      (vDirRaw !== null && vDirRaw !== undefined && String(vDirRaw).trim() !== '');

    if (!hasDirection) {
      // Bản ghi cũ thiếu hướng lệch: giữ fallback theo độ lớn.
      const vals = [hVal, vVal].filter((v) => v !== null).map((v) => Math.abs(v));
      const max = vals.length ? Math.max(...vals) : 0;
      if (max < 1) return 'Không có lệch đáng kể (< 1Δ)';
      return `⚠️ Lệch ${max.toFixed(2)}Δ — cần đánh giá lác ẩn`;
    }

    const mode = resolveResultDistanceMode(result, 'near');
    const far = mode === 'far';
    const limits = far ? SCHOBER_THRESHOLDS.far : SCHOBER_THRESHOLDS.near;
    const hAbs = Math.abs(hVal === null ? 0 : hVal);
    const vAbs = Math.abs(vVal === null ? 0 : vVal);

    const hText = String(hDirRaw || 'Chính thị');
    const vText = String(vDirRaw || 'Chính thị');
    const hLower = hText.toLowerCase();
    const isExo = /exo|ngoài/.test(hLower);
    const isEso = /eso|trong/.test(hLower);
    const hShown = hAbs.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');

    const warnings = [];
    if (isExo && hAbs > limits.exoMax + 1e-9) {
      warnings.push(`Exo ${hShown}Δ > ${limits.exoMax}Δ — vượt ngưỡng Morgan ${far ? 'xa' : 'gần'}`);
    } else if (isEso && hAbs > limits.esoMax + 1e-9) {
      warnings.push(`Eso ${hShown}Δ > ${limits.esoMax}Δ — vượt ngưỡng Morgan ${far ? 'xa' : 'gần'}`);
    }
    if (vAbs >= limits.verticalMax - 1e-9) {
      warnings.push(`lệch đứng ${vAbs.toFixed(2).replace(/\.00$/, '')}Δ ≥ ${limits.verticalMax}Δ — cần đánh giá lác ẩn đứng`);
    }

    const modeLabel = far ? 'Xa' : 'Gần';
    const summary = `Schober (${modeLabel}): ${hShown}Δ ${hText.replace(/^Lác ẩn /, '')} · đứng ${vAbs.toFixed(2).replace(/\.00$/, '')}Δ ${vText.replace(/^Lác ẩn /, '')}`;
    const cap = metrics['Giới hạn màn hình'];
    const capNote = cap ? ` · ${cap}` : '';

    if (warnings.length) {
      return `⚠️ ${summary} — ${warnings.join('; ')}${capNote}`;
    }
    return `✅ ${summary} — trong giới hạn Morgan ${far ? 'xa' : 'gần'} (Exo ≤ ${limits.exoMax}Δ, Eso ≤ ${limits.esoMax}Δ, đứng < ${limits.verticalMax}Δ)${capNote}`;
  }

  // ================================================================
  //  Hợp thị động — vật tiêu 20/45, trần, nhận định Xa/Gần
  // ================================================================

  function getDynamicVergenceTargetHeightMm(distanceM = DV_DEFAULT_DISTANCE_M) {
    const d = Number(distanceM) > 0 ? Number(distanceM) : DV_DEFAULT_DISTANCE_M;
    const rad = ((DV_TARGET_ARCMIN / 60) * Math.PI) / 180;
    return 2 * d * 1000 * Math.tan(rad / 2);
  }

  function getDynamicVergenceTargetFontPx(distanceM, pxPerMm) {
    const ppm = Number(pxPerMm);
    if (!(ppm > 0)) return 0;
    return getDynamicVergenceTargetHeightMm(distanceM) * ppm;
  }

  function getDynamicVergenceGapPx(fontSizePx) {
    const f = Number(fontSizePx);
    return Number.isFinite(f) && f > 0 ? f * DV_TARGET_GAP_RATIO : 0;
  }

  function getDynamicVergenceMaxPrism(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const pxPerMm = Number(opts.pxPerMm);
    if (!(pxPerMm > 0)) return 0;
    const distanceM = Number(opts.distanceM) > 0 ? Number(opts.distanceM) : DV_DEFAULT_DISTANCE_M;
    let fontSizePx = Number(opts.fontSizePx);
    if (!(fontSizePx > 0)) fontSizePx = getDynamicVergenceTargetFontPx(distanceM, pxPerMm);

    let drawWidth = Number(opts.drawWidth);
    if (!(drawWidth > 0) && Number(opts.boardWidth) > 0) {
      const sidebarWidth = Number(opts.sidebarWidth) > 0
        ? Number(opts.sidebarWidth)
        : DV_FALLBACK_SIDEBAR_WIDTH_PX;
      drawWidth = Number(opts.boardWidth) - (opts.sidebarHidden ? 0 : sidebarWidth);
    }
    if (!(drawWidth > 0)) return 0;

    const pxPerPrismPerChannel = (10 * distanceM * pxPerMm) / 2;
    if (!(pxPerPrismPerChannel > 0)) return 0;
    const halfLetterPx = (fontSizePx * DV_LETTER_WIDTH_RATIO) / 2;
    const usableHalf = drawWidth / 2 - DV_EDGE_MARGIN_PX - halfLetterPx;
    if (usableHalf <= 0) return 0;
    return Math.max(0, Math.floor(usableHalf / pxPerPrismPerChannel));
  }

  function getDynamicVergenceChannelOffsetPx(prism, distanceM, pxPerMm) {
    const p = Number(prism);
    const d = Number(distanceM);
    const ppm = Number(pxPerMm);
    if (!Number.isFinite(p) || !(d > 0) || !(ppm > 0)) return 0;
    return (p * 10 * d * ppm) / 2;
  }

  function interpretDynamicVergence(result) {
    const metrics = getMetrics(result);
    const entries = Object.entries(metrics);
    if (!entries.length) return 'Chưa đủ dữ liệu để nhận định';

    const find = (needles) => {
      const list = Array.isArray(needles) ? needles : [needles];
      for (const [k, v] of entries) {
        const lk = String(k).toLowerCase();
        if (list.some((n) => lk.includes(String(n).toLowerCase()))) return v;
      }
      return undefined;
    };

    const dirRaw = String(find(['hướng đo', 'direction']) || result.direction || '').toUpperCase();
    const dir = dirRaw.includes('BO') ? 'BO' : (dirRaw.includes('BI') ? 'BI' : '');
    const blurRaw = find(['blur', 'nhòe']);
    const breakRaw = find(['break', 'vỡ', 'tách']);
    const recoveryRaw = find(['recovery', 'phục hồi']);

    const blurCapped = isCappedRaw(blurRaw);
    const breakCapped = isCappedRaw(breakRaw);
    const recoveryCapped = isCappedRaw(recoveryRaw);
    const blurNum = toFiniteNumber(blurRaw);
    const brkNum = toFiniteNumber(breakRaw);
    const recNum = toFiniteNumber(recoveryRaw);
    const blurIsX = blurRaw === null || blurRaw === undefined ||
      String(blurRaw).trim().toUpperCase() === 'X';

    if (brkNum === null && recNum === null) {
      if (blurCapped || breakCapped || recoveryCapped) {
        return '✅ Hợp thị động — đạt giới hạn màn hình — chưa tới điểm vỡ thật';
      }
      return 'Chưa đủ dữ liệu để nhận định (thiếu Break/Recovery)';
    }

    const mode = resolveResultDistanceMode(result, 'near');
    const far = mode === 'far';
    const limits = far ? DV_THRESHOLDS.far : DV_THRESHOLDS.near;

    const dirLabel = dir === 'BO'
      ? (far ? 'BO xa (PFV — quy tụ)' : 'BO (PFV — quy tụ)')
      : (dir === 'BI'
        ? (far ? 'BI xa (NFV — phân kỳ)' : 'BI (NFV — phân kỳ)')
        : (far ? 'Hợp thị động xa' : 'Hợp thị động'));

    const fmtPart = (raw, isX, capped, num) => {
      if (isX) return 'X';
      if (num === null) return '—';
      return capped ? `> ${num}` : `${num}`;
    };
    const blurText = fmtPart(blurRaw, blurIsX, blurCapped, blurNum);
    const breakText = fmtPart(breakRaw, false, breakCapped, brkNum);
    const recText = fmtPart(recoveryRaw, false, recoveryCapped, recNum);
    const head = `${dirLabel}: ${blurText}/${breakText}/${recText}Δ`;
    const notes = [];
    let abnormal = false;

    if (dir === 'BO') {
      if (far) {
        const lowBits = [];
        if (!blurIsX && blurNum !== null && !blurCapped && blurNum < limits.boBlurMin) {
          lowBits.push(`Blur ${blurNum}Δ < ${limits.boBlurMin}Δ`);
        }
        if (brkNum !== null && !breakCapped && brkNum < limits.boBreakMin) {
          lowBits.push(`Break ${brkNum}Δ < ${limits.boBreakMin}Δ`);
        }
        if (lowBits.length) {
          abnormal = true;
          notes.push(`dự trữ quy tụ nhìn xa thấp (${lowBits.join(', ')}) — gợi ý giảm PFV xa (chuẩn Morgan xa 9/19/10Δ)`);
        }
      } else {
        const reserveIsBlur = !blurIsX && blurNum !== null;
        const reserveCapped = reserveIsBlur ? blurCapped : breakCapped;
        const reserve = reserveIsBlur ? blurNum : brkNum;
        if (reserve !== null && !reserveCapped && reserve < limits.boBlurMin) {
          abnormal = true;
          notes.push(`dự trữ quy tụ ${reserveIsBlur ? 'Blur' : 'Break'} < 15Δ — gợi ý giảm PFV (đối chiếu CITT/Sheard)`);
        }
      }
    } else if (dir === 'BI') {
      if (far) {
        if (brkNum !== null && !breakCapped) {
          if (brkNum < limits.biBreakMin) {
            abnormal = true;
            notes.push(`Break ${brkNum}Δ < ${limits.biBreakMin}Δ — gợi ý giảm NFV xa (chuẩn Morgan xa 7 ± 3Δ)`);
          } else if (brkNum <= limits.biBreakWatchMax) {
            notes.push(`Break ${brkNum}Δ (4–5Δ) — giới hạn dưới ngưỡng NFV xa 7 ± 3Δ, theo dõi`);
          }
        }
        if (!blurIsX && blurNum !== null) {
          notes.push('có ghi Blur khi đo BI xa — kiểm tra quá độ trừ / co thắt điều tiết');
        }
      } else if (brkNum !== null && !breakCapped) {
        if (brkNum < limits.biBreakMin) {
          abnormal = true;
          notes.push('Break < 13Δ — dưới ngưỡng tham chiếu NFV (Scheiman & Wick)');
        } else if (brkNum < 17) {
          notes.push('Break 13–16Δ — giới hạn dưới ±1 SD Morgan (17–25Δ), theo dõi');
        }
      }
    }

    if (recNum !== null && !recoveryCapped) {
      const lowRec = dir === 'BO' ? limits.boRecoveryMin : limits.biRecoveryMin;
      const gapLimit = dir === 'BO' ? limits.boGapMax : limits.biGapMax;
      const wideGapStrict = brkNum !== null && !breakCapped && (brkNum - recNum) > gapLimit;
      const lowRatio = brkNum !== null && !breakCapped && brkNum > 0 && recNum < brkNum / 2;
      if (far) {
        if (dir === 'BO' || dir === 'BI') {
          if (recNum < lowRec || wideGapStrict || lowRatio) {
            abnormal = true;
            const bits = [];
            if (recNum < lowRec) bits.push(`Recovery ${recNum}Δ < ${lowRec}Δ`);
            if (wideGapStrict) bits.push(`Break−Recovery > ${gapLimit}Δ`);
            if (lowRatio) bits.push('Recovery < Break/2');
            notes.push(`phục hồi xa kém (${bits.join('; ')})`);
          }
        }
      } else if (recNum < lowRec || wideGapStrict || lowRatio) {
        abnormal = true;
        notes.push('phục hồi kém (Rec thấp hoặc Break−Rec > 10Δ)');
      }
    }

    const phoria = toFiniteNumber(find(['phoria', 'lác ẩn', 'esophoria', 'exophoria']));
    const reserveForSheard = (!blurIsX && blurNum !== null) ? blurNum : brkNum;
    const reserveCappedForSheard = (!blurIsX && blurNum !== null) ? blurCapped : breakCapped;
    if (phoria !== null && reserveForSheard !== null && !reserveCappedForSheard) {
      if (reserveForSheard < 2 * Math.abs(phoria)) {
        abnormal = true;
        notes.push(`không đạt Sheard (dự trữ ${reserveForSheard}Δ < 2 × phoria ${Math.abs(phoria)}Δ)`);
      } else {
        notes.push(`đạt Sheard (dự trữ ${reserveForSheard}Δ ≥ 2 × phoria ${Math.abs(phoria)}Δ)`);
      }
    } else {
      notes.push(far
        ? 'Sheard: cần phoria xa (Schober xa / Cover Test xa) để đối chiếu'
        : 'Sheard: cần phoria gần (Schober/cover test) để đối chiếu');
    }

    // Biên độ tổng Break = BI + BO cùng cự ly (không ghép gần với xa).
    try {
      const all = getCurrentExamResults();
      const other = all.find((r) => {
        if (!r || r === result) return false;
        if (!/dynamic_fusional_vergence|dynamic fusional|hợp thị động/i.test(String(r.test_type || ''))) return false;
        const otherMode = resolveResultDistanceMode(r, 'near');
        if (otherMode !== mode) return false;
        const otherDir = String(
          (r.clinical_metrics && (r.clinical_metrics['Hướng đo'] || r.clinical_metrics.direction)) ||
          r.direction || ''
        ).toUpperCase();
        return dir && otherDir.includes(dir === 'BO' ? 'BI' : 'BO');
      });
      const otherBreakRaw = other && other.clinical_metrics ? other.clinical_metrics.break : undefined;
      const otherBreak = toFiniteNumber(otherBreakRaw);
      if (otherBreak !== null && brkNum !== null && !breakCapped && !isCappedRaw(otherBreakRaw)) {
        const total = otherBreak + brkNum;
        if (far) {
          if (total < limits.totalBreakMin) {
            notes.push(`biên độ tổng Break xa ${total}Δ < ${limits.totalBreakMin}Δ — gợi ý hẹp`);
          } else if (total <= limits.totalBreakWatchMax) {
            notes.push(`biên độ tổng Break xa ${total}Δ (18–22Δ) — giới hạn dưới`);
          } else {
            notes.push(`biên độ tổng Break xa ${total}Δ`);
          }
        } else if (total < 30) {
          notes.push(`biên độ tổng Break ${total}Δ < 30Δ — gợi ý hẹp`);
        } else if (total < 35) {
          notes.push(`biên độ tổng Break ${total}Δ (30–34Δ) — giới hạn dưới`);
        } else {
          notes.push(`biên độ tổng Break ${total}Δ`);
        }
      }
    } catch (e) { /* không chặn báo cáo */ }

    // Giá trị chạm trần màn hình "> XΔ": ghi chú trung lập, không cảnh báo giảm dự trữ giả.
    const cappedTexts = [];
    if (blurCapped) cappedTexts.push(String(blurRaw).trim());
    if (breakCapped) cappedTexts.push(String(breakRaw).trim());
    if (recoveryCapped) cappedTexts.push(String(recoveryRaw).trim());
    if (cappedTexts.length) {
      notes.push(`đạt giới hạn màn hình (${cappedTexts.join(', ')}) — chưa tới điểm vỡ thật`);
    }

    return `${abnormal ? '⚠️ ' : '✅ '}${head}${notes.length ? ' — ' + notes.join('; ') : ''}`;
  }

  function buildDynamicVergencePayload(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const distanceM = Number(opts.distanceM) > 0 ? Number(opts.distanceM) : null;
    const mode = opts.distanceMode
      ? normalizeDistanceMode(opts.distanceMode, 'near')
      : (isFarDistance(undefined, distanceM) ? 'far' : 'near');
    const direction = String(opts.direction || '').toUpperCase() === 'BO' ? 'BO' : 'BI';
    const results = (opts.results && typeof opts.results === 'object') ? opts.results : {};
    return {
      test_type: 'Dynamic_Fusional_Vergence',
      direction,
      distance_mode: mode,
      clinical_metrics: {
        'Chế độ cự ly': getDistanceLabel(mode),
        'Hướng đo': direction,
        'Khoảng cách (m)': distanceM,
        blur: results.blur !== undefined ? results.blur : null,
        break: results.break !== undefined ? results.break : null,
        recovery: results.recovery !== undefined ? results.recovery : null,
      },
    };
  }

  // ================================================================
  //  Worth 4 Dot — test_type Xa/Gần, payload, nhận định chéo
  // ================================================================

  function resolveWorth4DotTestType(mode) {
    return normalizeDistanceMode(mode, 'far') === 'near' ? W4D_NEAR_TEST_TYPE : W4D_FAR_TEST_TYPE;
  }

  function resolveWorth4DotDistanceMode(result) {
    if (!result || typeof result !== 'object') return null;
    const type = String(result.test_type || '');
    if (/\(xa\)/i.test(type)) return 'far';
    if (/\(gần\)|\(gan\)/i.test(type)) return 'near';

    const direct = result.distance_mode || result.distanceMode;
    if (direct !== null && direct !== undefined && String(direct).trim() !== '') {
      return normalizeDistanceMode(direct, null);
    }
    const metrics = getMetrics(result);
    const walkLabel = metrics['Cự ly khám'] || metrics['Chế độ cự ly'];
    if (walkLabel !== null && walkLabel !== undefined && String(walkLabel).trim() !== '') {
      const s = String(walkLabel).toLowerCase();
      if (/xa/.test(s)) return 'far';
      if (/gần|gan/.test(s)) return 'near';
    }
    const d = toFiniteNumber(metrics['Khoảng cách (m)']);
    if (d !== null) return d >= 1 ? 'far' : 'near';
    return null;
  }

  function buildWorth4DotPayload(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const mode = normalizeDistanceMode(opts.distanceMode, 'far');
    const distanceM = Number(opts.distanceM) > 0
      ? Number(opts.distanceM)
      : (mode === 'far' ? 4 : 0.4);
    const spacing = Number(opts.spacing) > 0 ? Number(opts.spacing) : 400;
    let visualAngle = opts.visualAngle;
    if (typeof visualAngle === 'number') visualAngle = visualAngle.toFixed(1);
    if (visualAngle === null || visualAngle === undefined || String(visualAngle).trim() === '') {
      visualAngle = (2 * Math.atan(spacing / 1000) * 180 / Math.PI).toFixed(1);
    }
    const angleText = String(visualAngle).trim().replace(/°$/, '') + '°';
    const isInverted = opts.isInverted === true || opts.inverted === true;
    return {
      testId: W4D_TEST_ID,
      test_type: resolveWorth4DotTestType(mode),
      distance_mode: mode,
      clinical_metrics: {
        'Cự ly khám': getDistanceLabel(mode),
        'Khoảng cách (m)': distanceM,
        'Kết quả': opts.result !== undefined ? opts.result : null,
        'Khoảng cách': spacing,
        'Góc thị giác': angleText,
        'Đảo kênh': isInverted ? 'Có' : 'Không',
      },
    };
  }

  function classifyWorth4DotResult(value) {
    const s = String(value == null ? '' : value).toLowerCase();
    if (!s) return 'unknown';
    if (s.includes('hợp thị')) return 'fusion';
    if (s.includes('song thị')) return 'diplopia';
    if (s.includes('ức chế')) return 'suppression';
    return 'other';
  }

  function isWorth4DotResult(r) {
    if (!r || typeof r !== 'object') return false;
    return /worth\s*4\s*dot/i.test(String(r.test_type || ''));
  }

  function findWorth4DotCounterpart(result, bucket, options) {
    if (!bucket) return null;
    const all = getCurrentExamResults(options);
    const want = bucket === 'far' ? 'near' : 'far';
    let found = null;
    for (const r of all) {
      if (!isWorth4DotResult(r)) continue;
      if (r === result) continue;
      if (resolveWorth4DotDistanceMode(r) !== want) continue;
      // Nếu có nhiều bản ghi cùng cự ly: ưu tiên bản mới hơn theo timestamp.
      if (!found || (Number(r.timestamp) || 0) >= (Number(found.timestamp) || 0)) found = r;
    }
    return found;
  }

  function getWorth4DotResultText(result) {
    const metrics = getMetrics(result);
    if (metrics['Kết quả'] !== undefined) return String(metrics['Kết quả']);
    if (result && result.result !== undefined) return String(result.result);
    return '';
  }

  function describeWorth4DotSingle(result, bucket) {
    const value = getWorth4DotResultText(result);
    const kind = classifyWorth4DotResult(value);
    const where = bucket === 'far' ? 'nhìn xa' : 'nhìn gần';
    if (kind === 'fusion') {
      return bucket === 'far'
        ? '✅ Hợp thị trung tâm (4 hình) khi nhìn xa — bình thường'
        : '✅ Hợp thị ngoại vi (4 hình) khi nhìn gần — bình thường';
    }
    if (kind === 'suppression') {
      const eye = /phải|\bod\b/i.test(value)
        ? 'Mắt Phải (OD)'
        : (/trái|\bos\b/i.test(value) ? 'Mắt Trái (OS)' : 'một mắt');
      return `⚠️ Ức chế ${eye} khi ${where} — cần đánh giá thêm`;
    }
    if (kind === 'diplopia') {
      return `⚠️ Song thị (5 hình) khi ${where} — cần đánh giá hợp thị`;
    }
    return 'Chưa đủ dữ liệu để nhận định';
  }

  function interpretWorth4Dot(result, options = {}) {
    const value = getWorth4DotResultText(result);
    const bucket = resolveWorth4DotDistanceMode(result);

    // Bản ghi cũ test_type 'Worth 4 Dot' không rõ Xa/Gần: giữ nguyên nhận định cũ.
    if (!bucket) {
      const v = value.toLowerCase();
      if (v.includes('hợp thị')) return 'Hợp thị bình thường (4 hình)';
      if (v.includes('song thị')) return '⚠️ Song thị — cần đánh giá hợp thị';
      if (v.includes('ức chế')) return '⚠️ Có ức chế một mắt — cần đánh giá thêm';
      return 'Chưa đủ dữ liệu để nhận định';
    }

    const ownKind = classifyWorth4DotResult(value);
    const ownLine = describeWorth4DotSingle(result, bucket);
    const counterpart = findWorth4DotCounterpart(result, bucket, options);
    if (!counterpart) return ownLine;

    const otherKind = classifyWorth4DotResult(getWorth4DotResultText(counterpart));
    const nearKind = bucket === 'near' ? ownKind : otherKind;
    const farKind = bucket === 'far' ? ownKind : otherKind;

    if (nearKind === 'fusion' && farKind === 'suppression') {
      return '⚠️ Gợi ý hội chứng đơn định thị / ám điểm ức chế trung tâm (Monofixation: hợp thị ngoại vi gần, ức chế trung tâm xa)';
    }
    if (farKind === 'fusion' && (nearKind === 'suppression' || nearKind === 'diplopia')) {
      return '⚠️ Mất hợp thị khi nhìn gần — đối chiếu NPC, Cover Test gần và Hợp thị động gần';
    }
    if (nearKind === 'fusion' && farKind === 'diplopia') {
      return '⚠️ Song thị nhìn xa nhưng hợp thị gần — đối chiếu Cover Test xa và Hợp thị động xa';
    }
    if (nearKind === 'fusion' && farKind === 'fusion') {
      return '✅ Hợp thị ổn định cả nhìn xa và nhìn gần';
    }
    return ownLine;
  }

  // ================================================================
  //  Nhãn hiển thị báo cáo Phần I
  // ================================================================

  function getReportTestTypeLabel(result) {
    if (!result || typeof result !== 'object') return '';
    const tt = String(result.test_type || '');
    if (/^Schober_Heterophoria$/i.test(tt) || /^Dynamic_Fusional_Vergence$/i.test(tt)) {
      const mode = getExplicitDistanceMode(result);
      if (mode === 'far') return `${tt} (Xa)`;
      if (mode === 'near') return `${tt} (Gần)`;
    }
    return tt;
  }

  // ================================================================
  //  Public API
  // ================================================================

  return {
    SCHEMA_VERSION,
    DISTANCE_MODES,
    DISTANCE_LABELS,
    DISTANCE_SHORT_LABELS,
    SCHOBER_CROSSHAIR_SIZE,
    SCHOBER_EDGE_MARGIN_PX,
    SCHOBER_THRESHOLDS,
    DV_TARGET_ARCMIN,
    DV_DEFAULT_DISTANCE_M,
    DV_TARGET_GAP_RATIO,
    DV_LETTER_WIDTH_RATIO,
    DV_EDGE_MARGIN_PX,
    DV_THRESHOLDS,
    W4D_TEST_ID,
    W4D_LEGACY_TEST_TYPE,
    W4D_FAR_TEST_TYPE,
    W4D_NEAR_TEST_TYPE,
    W4D_RESULT_OPTIONS,
    normalizeDistanceMode,
    getDistanceLabel,
    getDistanceShortLabel,
    isFarDistance,
    getExplicitDistanceMode,
    resolveResultDistanceMode,
    calcSchoberPrism,
    getSchoberStepPx,
    getSchoberViewportLimits,
    nudgeSchoberOffset,
    getSchoberDirectionLabels,
    buildSchoberPayload,
    interpretSchober,
    getDynamicVergenceTargetHeightMm,
    getDynamicVergenceTargetFontPx,
    getDynamicVergenceGapPx,
    getDynamicVergenceMaxPrism,
    getDynamicVergenceChannelOffsetPx,
    interpretDynamicVergence,
    buildDynamicVergencePayload,
    resolveWorth4DotTestType,
    resolveWorth4DotDistanceMode,
    buildWorth4DotPayload,
    classifyWorth4DotResult,
    isWorth4DotResult,
    findWorth4DotCounterpart,
    interpretWorth4Dot,
    getReportTestTypeLabel,
  };
});
