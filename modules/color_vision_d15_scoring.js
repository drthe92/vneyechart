/**
 * color_vision_d15_scoring.js
 * =====================================================
 * Hàm THUẦN (không DOM) chấm điểm Farnsworth–Munsell D-15.
 *
 * Chuẩn chấm điểm: Vingrys & King-Smith (1988), IOVS 29:50–63
 *   - Angle (trục chính moment quán tính) ∈ [-90°, +90°]
 *   - C-index = major radius / 9.234669 (xếp đúng = 1.00)
 *   - S-index = major radius / minor radius (xếp đúng ≈ 1.38)
 *   - TES = sqrt(R0² + R1²)
 *   - Bowman CCI = TCDS thực / TCDS xếp đúng
 *   - major_crossings = số dây cung lớn Δcyc ≥ 3
 *
 * Ngoài ra giữ các trường spec cũ (step_error_score theo khoảng cách vòng,
 * axis_concentration_r với trọng số Euclidean trên u'v', crossing_count
 * hình học chỉ là chỉ số kỹ thuật — KHÔNG dùng làm ngưỡng lâm sàng).
 *
 * Dữ liệu màu lấy từ color_vision_d15_data.js (V&K 1988 Appendix 2).
 */

import {
  D15_BY_ID,
  D15_THRESHOLDS,
  D15_AXIS_BANDS,
} from './color_vision_d15_data.js';

/** Khoảng cách vòng giữa 2 cap (P = 0). Δcyc ∈ [0, 8]. */
export function cyclicDistance(a, b) {
  const ia = a === 'P' ? 0 : Number(a);
  const ib = b === 'P' ? 0 : Number(b);
  const d = Math.abs(ia - ib);
  return Math.min(d, 16 - d);
}

function normalizeSequence(arrangedSequence) {
  if (!Array.isArray(arrangedSequence) || arrangedSequence.length !== 15) {
    throw new Error('D-15 cần đúng 15 cap đã xếp.');
  }
  const seq = arrangedSequence.map((v) => String(v));
  const seen = new Set();
  for (const id of seq) {
    if (!D15_BY_ID[id] || id === 'P') {
      throw new Error(`Cap D-15 không hợp lệ: ${id}`);
    }
    if (seen.has(id)) throw new Error(`Cap D-15 bị lặp: ${id}`);
    seen.add(id);
  }
  return seq;
}

/** Vị trí trên vòng tròn đơn vị: P ở -90°, cap k ở -90° + 22.5°k. */
function ringPoint(capIndex) {
  const angle = (-90 + 22.5 * capIndex) * (Math.PI / 180);
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(a, b, c, d) {
  if (a === c || a === d || b === c || b === d) return false;
  const A = ringPoint(a); const B = ringPoint(b);
  const C = ringPoint(c); const D = ringPoint(d);
  const o1 = orientation(A, B, C);
  const o2 = orientation(A, B, D);
  const o3 = orientation(C, D, A);
  const o4 = orientation(C, D, B);
  return (o1 * o2 < 0) && (o3 * o4 < 0);
}

/** Số giao điểm hình học giữa 15 dây cung (chỉ số kỹ thuật). */
function geometricIntersections(seq) {
  const caps = [0, ...seq.map((id) => Number(id))];
  const segments = [];
  for (let i = 0; i < 15; i++) segments.push([caps[i], caps[i + 1]]);
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      if (segmentsIntersect(segments[i][0], segments[i][1], segments[j][0], segments[j][1])) {
        count++;
      }
    }
  }
  return count;
}

/** Phân tích moment quán tính (V&K 1988) trên một chuỗi 15 vector. */
function momentAnalysis(DU, DV) {
  const u2 = DU.reduce((s, v) => s + v * v, 0);
  const v2 = DV.reduce((s, v) => s + v * v, 0);
  const uv = DU.reduce((s, v, i) => s + v * DV[i], 0);
  const D = u2 - v2;
  let a0 = D === 0 ? Math.PI / 4 : Math.atan((2 * uv) / D) / 2;
  let i0 = u2 * Math.sin(a0) ** 2 + v2 * Math.cos(a0) ** 2 - 2 * uv * Math.sin(a0) * Math.cos(a0);
  let a1 = a0 < 0 ? a0 + Math.PI / 2 : a0 - Math.PI / 2;
  let i1 = u2 * Math.sin(a1) ** 2 + v2 * Math.cos(a1) ** 2 - 2 * uv * Math.sin(a1) * Math.cos(a1);
  if (!(i0 > i1)) {
    [a0, a1] = [a1, a0];
    [i0, i1] = [i1, i0];
  }
  const majorRadius = Math.sqrt(i0 / 15);
  const minorRadius = Math.sqrt(i1 / 15);
  return {
    angle: (a1 * 180) / Math.PI,
    majorRadius,
    minorRadius,
    tes: Math.sqrt(majorRadius ** 2 + minorRadius ** 2),
  };
}

function colorDiffVectors(seq) {
  const caps = [0, ...seq.map((id) => Number(id))];
  const DU = [];
  const DV = [];
  for (let i = 0; i < 15; i++) {
    const from = caps[i] === 0 ? D15_BY_ID.P : D15_BY_ID[String(caps[i])];
    const to = caps[i + 1] === 0 ? D15_BY_ID.P : D15_BY_ID[String(caps[i + 1])];
    DU.push(to.u_prime - from.u_prime);
    DV.push(to.v_prime - from.v_prime);
  }
  return { DU, DV };
}

/**
 * Vì mọi cap có cùng L*, u* = 13·L*·(u'−u'_n) và v* = 13·L*·(v'−v'_n).
 * Nhân vector u'v' với hằng số này để radii/TES cùng đơn vị CIELUV với
 * V&K 1988 (R2 = 9.234669 cho xếp đúng hoàn hảo). Góc và C/S không đổi.
 */
const VK_SCALE = 13 * D15_BY_ID.P.L_star;

/** ΔE*ab (CIE76) giữa 2 cap dùng CIELAB dưới Illuminant C. */
function deltaE76(a, b) {
  const dl = a.lab_c[0] - b.lab_c[0];
  const da = a.lab_c[1] - b.lab_c[1];
  const db = a.lab_c[2] - b.lab_c[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

function colorDifferenceScore(seq) {
  const caps = [D15_BY_ID.P, ...seq.map((id) => D15_BY_ID[id])];
  let sum = 0;
  for (let i = 0; i < caps.length - 1; i++) sum += deltaE76(caps[i], caps[i + 1]);
  return sum;
}

const NORMAL_TCDS = colorDifferenceScore(
  Array.from({ length: 15 }, (_, i) => String(i + 1))
);

/** Góc chuẩn hóa về [-90°, +90°). */
function normalizeAngle(deg) {
  let a = ((deg + 90) % 180 + 180) % 180 - 90;
  if (a >= 90) a -= 180;
  return a;
}

function classifyAxis(angle, cIndex, sIndex, r, majorCrossings) {
  const abnormal = majorCrossings >= D15_THRESHOLDS.majorCrossingsAbnormal
    || cIndex >= D15_THRESHOLDS.cIndexAbnormal;

  if (!abnormal) return { classification: 'normal_or_mild', abnormal: false, oriented: false };

  // R chỉ được tin khi có ≥ 2 major crossings.
  const rTrusted = majorCrossings >= D15_THRESHOLDS.majorCrossingsAbnormal
    && r >= D15_THRESHOLDS.rOriented;
  const oriented = sIndex >= D15_THRESHOLDS.sIndexOriented || rTrusted;
  if (!oriented) return { classification: 'nonspecific_or_mixed', abnormal: true, oriented: false };

  const p = D15_AXIS_BANDS.protan;
  const d = D15_AXIS_BANDS.deutan;
  let classification = 'nonspecific_or_mixed';
  if (angle >= p.min && angle <= p.max) classification = 'protan';
  else if (angle >= d.min && angle <= d.max) classification = 'deutan';
  else if (Math.abs(angle) >= D15_AXIS_BANDS.tritan.minAbs) classification = 'tritan';
  return { classification, abnormal: true, oriented: true };
}

/**
 * Chấm điểm một lần xếp D-15.
 * @param {Array<string|number>} arrangedSequence 15 cap theo thứ tự bệnh nhân xếp.
 * @param {{durationMs?:number}} [options]
 * @returns {Object}
 */
export function scoreD15(arrangedSequence, options = {}) {
  const seq = normalizeSequence(arrangedSequence);
  const caps = [0, ...seq.map((id) => Number(id))];

  // 1. Vector màu trên (u', v') + khoảng cách vòng.
  const { DU, DV } = colorDiffVectors(seq);
  const cyclic = [];
  for (let i = 0; i < 15; i++) {
    const from = caps[i];
    const to = caps[i + 1];
    cyclic.push(Math.min(Math.abs(to - from), 16 - Math.abs(to - from)));
  }

  // 2. Moment quán tính (V&K 1988 / BASIC Appendix 2).
  const moment = momentAnalysis(DU, DV);
  const majorRadius = moment.majorRadius * VK_SCALE;
  const minorRadius = moment.minorRadius * VK_SCALE;
  const tes = moment.tes * VK_SCALE;
  const angle = normalizeAngle(moment.angle);
  const cIndex = majorRadius / D15_THRESHOLDS.normalMajorRadius;
  const sIndex = minorRadius > 0 ? majorRadius / minorRadius : Infinity;

  // 3. Trường spec: lỗi bước / major / minor theo khoảng cách vòng.
  let stepErrorScore = 0;
  let majorCrossingsCount = 0;
  let minorEdges = 0;
  for (const d of cyclic) {
    stepErrorScore += Math.max(0, d - 1);
    if (d >= D15_THRESHOLDS.majorCyclicDistance) majorCrossingsCount++;
    else if (d === D15_THRESHOLDS.minorCyclicDistance) minorEdges++;
  }
  // Một hoán vị kề tạo đúng 2 cạnh Δcyc=2 → đếm theo cặp (1 transposition = 1).
  const minorErrors = Math.floor(minorEdges / 2);
  // Trường spec "major_jumps" được hiệu chỉnh theo lâm sàng: chỉ Δcyc ≥ 3.
  const majorJumpsCount = majorCrossingsCount;

  // 4. R (trọng số Euclidean trên u'v') chỉ trên các cạnh lỗi Δcyc ≥ 2.
  let cosSum = 0;
  let sinSum = 0;
  let weightSum = 0;
  for (let i = 0; i < 15; i++) {
    if (cyclic[i] < 2) continue;
    const w = Math.hypot(DU[i], DV[i]);
    const theta = Math.atan2(DV[i], DU[i]);
    cosSum += w * Math.cos(2 * theta);
    sinSum += w * Math.sin(2 * theta);
    weightSum += w;
  }
  const axisConcentrationR = weightSum > 0
    ? Math.sqrt(cosSum * cosSum + sinSum * sinSum) / weightSum
    : 0;

  // 5. Chuỗi đảo ngược lành tính P→15→14→…→1.
  const reversedNormal = seq.every((id, i) => Number(id) === 15 - i);

  // 6. Phân loại.
  const { classification, abnormal, oriented } = classifyAxis(
    angle, cIndex, sIndex, axisConcentrationR, majorCrossingsCount
  );

  // 7. Bowman CCI.
  const tcds = colorDifferenceScore(seq);
  const cci = NORMAL_TCDS > 0 ? tcds / NORMAL_TCDS : 1;

  return {
    performed: true,
    arranged_sequence: seq,
    step_error_score: stepErrorScore,
    major_jumps_count: majorJumpsCount,
    crossing_count: geometricIntersections(seq),
    confusion_angle_deg: Number(angle.toFixed(4)),
    axis_concentration_r: Number(axisConcentrationR.toFixed(4)),
    classification,
    duration_ms: Math.max(0, Number(options.durationMs) || 0),

    // Vingrys & King-Smith
    major_crossings_count: majorCrossingsCount,
    minor_errors: minorErrors,
    minor_error_edges: minorEdges,
    is_reversed_normal: reversedNormal,
    c_index: Number(cIndex.toFixed(4)),
    s_index: Number.isFinite(sIndex) ? Number(sIndex.toFixed(4)) : 999,
    tes: Number(tes.toFixed(4)),
    cci: Number(cci.toFixed(4)),
    major_radius: Number(majorRadius.toFixed(4)),
    minor_radius: Number(minorRadius.toFixed(4)),
    abnormal,
    oriented,
    axis_concentration_valid: majorCrossingsCount >= D15_THRESHOLDS.majorCrossingsAbnormal
      && axisConcentrationR >= D15_THRESHOLDS.rOriented,
  };
}

/**
 * Quy tắc reliability_level (PLAN-D15.md §6.3).
 * @param {Object} pretest
 * @returns {'high'|'medium'|'low'}
 */
export function evaluateReliability(pretest = {}) {
  const sizeCalibrated = pretest.size_calibrated === true;
  const luminancePassed = pretest.luminance_check === 'passed';
  const zoomChanged = pretest.zoom_changed_during_test === true;
  const checklist = pretest.environment_checklist_confirmed === true;

  if (zoomChanged || (!sizeCalibrated && !luminancePassed)) return 'low';
  if (sizeCalibrated && luminancePassed && !zoomChanged && checklist) return 'high';
  return 'medium';
}

/**
 * Kích thước vật tiêu (px) từ góc thị giác.
 * S_mm = 2 · d_mm · tan(α/2); S_px = S_mm × px_per_mm.
 * @param {number} angleDeg góc thị giác (độ)
 * @param {number} distanceMm khoảng cách nhìn (mm)
 * @param {number} pxPerMm hiệu chuẩn vật lý
 * @returns {number} số pixel (số thực)
 */
export function visualAngleToPx(angleDeg, distanceMm, pxPerMm) {
  const a = Number(angleDeg);
  const d = Number(distanceMm);
  const p = Number(pxPerMm);
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(d) || d <= 0 || !Number.isFinite(p) || p <= 0) {
    return 0;
  }
  const sizeMm = 2 * d * Math.tan((a * Math.PI / 180) / 2);
  return sizeMm * p;
}

/** Fisher–Yates shuffle (trả mảng mới). */
export function shuffleCaps(caps = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']) {
  const arr = caps.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
