/**
 * color_hrr_engine.js
 * =====================================================
 * Lõi thuần (không DOM) cho module Sàng lọc Sắc giác Hình học kiểu HRR.
 *
 * Nguyên tắc:
 *  - Linear sRGB ↔ CIE XYZ (D65) ↔ LMS (Stockman–Sharpe 2°) với transfer
 *    function sRGB chuẩn từng mảnh. TUYỆT ĐỐI không dùng Math.pow(c, 2.2).
 *  - Màu bảng sinh dọc theo đường nhầm lẫn cô lập nón L/M/S quanh điểm
 *    trung tính D65, có nhiễu độ sáng rộng L* ∈ [44, 52, 60, 68].
 *  - Mọi màu phải nằm trong gamut sRGB; vượt gamut → throw ngay (fail-fast,
 *    không silent-clip làm xoay góc trục).
 *  - Chấm điểm thuần, không phụ thuộc UI, chạy được trên Node.
 *
 * Module này KHÔNG sao chép bố cục/tranh của bộ HRR 4th Edition (Richmond
 * Products). Đây là bản thuật toán HRR-Style phục vụ sàng lọc.
 */

export const ALGORITHM_VERSION = 'hrr-style-v1';

export const LUMINANCE_LEVELS = Object.freeze([44, 52, 60, 68]);

/**
 * 3 mức tương phản sắc độ.
 *
 * `scale` là TỈ LỆ (0–1) của dải gamut sRGB còn dùng được dọc theo hướng nhầm
 * lẫn tại mỗi mức sáng L*. Khoảng cách linear-RGB tuyệt đối vì thế tự co giãn
 * theo Y: ở L* thấp không vượt gamut, ở L* cao không bị bạc màu (nếu dùng một
 * khoảng cách tuyệt đối cố định, màu ở L* 68 chỉ còn saturation ≈0.17).
 * Thứ tự low < medium < strong vẫn giữ nguyên để gợi ý phân độ nặng.
 */
export const CHROMA_LEVELS = Object.freeze({
  low: Object.freeze({ key: 'low', scale: 0.60, label: 'Thấp / Sàng lọc–Nhẹ (60% dải gamut)' }),
  medium: Object.freeze({ key: 'medium', scale: 0.75, label: 'Trung bình (75% dải gamut)' }),
  strong: Object.freeze({ key: 'strong', scale: 0.90, label: 'Nặng (90% dải gamut)' }),
});

/**
 * Màu ký hiệu cho 3 bảng Demo (1–3): một màu hồng–magenta đậm duy nhất,
 * saturation HSV 0.88, nằm xa cả 3 trục nhầm lẫn L/M/S (thành phần |LMS|
 * chuẩn hoá 0.34/0.67/0.66 → khoảng cách góc ≥48° tới mỗi trục), nên cả
 * protan/deutan/tritan đều còn thấy tương phản. Không đổi theo bảng.
 */
export const DEMO_SYMBOL_COLOR = Object.freeze({
  hex: '#d91a99',
  srgb: Object.freeze([0xd9 / 255, 0x1a / 255, 0x99 / 255]),
  label: 'Hồng magenta đậm',
});

export const AXES = Object.freeze(['protan', 'deutan', 'tritan']);

export const SHAPES = Object.freeze(['circle', 'cross', 'triangle']);
export const QUADRANTS = Object.freeze(['TL', 'TR', 'BL', 'BR']);

export const SHAPE_LABELS = Object.freeze({
  circle: 'Tròn',
  cross: 'Chữ thập',
  triangle: 'Tam giác',
});
export const QUADRANT_LABELS = Object.freeze({
  TL: 'Trên–trái',
  TR: 'Trên–phải',
  BL: 'Dưới–trái',
  BR: 'Dưới–phải',
});

export const SEVERITY_LABELS = Object.freeze({
  mild: 'Gợi ý Nhẹ',
  medium: 'Gợi ý Trung bình',
  strong: 'Gợi ý Nặng',
});

export const CLASSIFICATION_LABELS = Object.freeze({
  normal: 'Bình thường',
  protan: 'Nghi Protan',
  deutan: 'Nghi Deutan',
  red_green_unclassified: 'Đỏ–Lục không phân loại',
  tritan: 'Nghi Tritan',
  mixed: 'Hỗn hợp',
  invalid_demo: 'Không hợp lệ (Demo)',
});

export const HRR_DISCLAIMER =
  'Nghiệm pháp Sắc giác Hình học kiểu HRR trên màn hình chỉ phục vụ mục đích ' +
  'sàng lọc, định hướng trục rối loạn và hỗ trợ theo dõi lâm sàng. Do giới hạn ' +
  'tái tạo màu sắc của màn hình phổ thông không hiệu chuẩn quang phổ, kết quả này ' +
  'KHÔNG thay thế bộ bảng in HRR 4th Edition chuẩn dưới nguồn sáng CIE Illuminant C, ' +
  'nghiệm pháp sắp xếp sắc độ chuẩn hoặc máy đo Anomaloscope trong chẩn đoán xác định ' +
  'và giám định y khoa.';

// ================================================================
//  Ma trận màu (linear sRGB ↔ XYZ D65 ↔ LMS Stockman–Sharpe)
// ================================================================

const D65_WHITE_XYZ = Object.freeze([0.95047, 1.0, 1.08883]);

/** linear sRGB → CIE XYZ (D65), IEC 61966-2-1. */
const M_SRGB_TO_XYZ = Object.freeze([
  Object.freeze([0.4124564, 0.3575761, 0.1804375]),
  Object.freeze([0.2126729, 0.7151522, 0.0721750]),
  Object.freeze([0.0193339, 0.1191920, 0.9503041]),
]);

/** CIE XYZ (D65) → LMS, Stockman & Sharpe (2000) 2° cone fundamentals. */
const M_XYZ_TO_LMS = Object.freeze([
  Object.freeze([0.210576, 0.855098, -0.0396983]),
  Object.freeze([-0.417076, 1.177260, 0.0786283]),
  Object.freeze([0.0, 0.0, 0.516835]),
]);

function mat3Multiply(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/** Nghịch đảo 3×3 tổng quát (dùng để bảo đảm round-trip số học chính xác). */
export function invert3(m) {
  const a = m[0][0], b = m[0][1], c = m[0][2];
  const d = m[1][0], e = m[1][1], f = m[1][2];
  const g = m[2][0], h = m[2][1], i = m[2][2];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-15) {
    throw new Error('[HRR] Không thể nghịch đảo ma trận màu.');
  }
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

const M_XYZ_TO_SRGB = Object.freeze(
  invert3(M_SRGB_TO_XYZ).map((row) => Object.freeze(row))
);
const M_LMS_TO_XYZ = Object.freeze(
  invert3(M_XYZ_TO_LMS).map((row) => Object.freeze(row))
);

export const COLOR_MATRICES = Object.freeze({
  srgbToXyz: M_SRGB_TO_XYZ,
  xyzToSrgb: M_XYZ_TO_SRGB,
  xyzToLms: M_XYZ_TO_LMS,
  lmsToXyz: M_LMS_TO_XYZ,
  whiteD65: D65_WHITE_XYZ,
});

// ================================================================
//  Transfer functions & chuyển đổi
// ================================================================

/** Giải mã sRGB 8-bit/float [0,1] → linear-light. */
export function srgbDecode(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Mã hoá linear-light [0,1] → sRGB [0,1]. */
export function srgbEncode(c) {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function linearSrgbToXyz(rgb) {
  return mat3Multiply(M_SRGB_TO_XYZ, rgb);
}

export function xyzToLinearSrgb(xyz) {
  return mat3Multiply(M_XYZ_TO_SRGB, xyz);
}

export function xyzToLms(xyz) {
  return mat3Multiply(M_XYZ_TO_LMS, xyz);
}

export function lmsToXyz(lms) {
  return mat3Multiply(M_LMS_TO_XYZ, lms);
}

export function linearSrgbToLms(rgb) {
  return xyzToLms(linearSrgbToXyz(rgb));
}

export function lmsToLinearSrgb(lms) {
  return xyzToLinearSrgb(lmsToXyz(lms));
}

/** L* (CIE 1976) → Y tương đối (Yn = 1). */
export function lstarToY(lstar) {
  const L = Number(lstar);
  if (!Number.isFinite(L) || L < 0) return 0;
  return L > 8 ? Math.pow((L + 16) / 116, 3) : L / 903.3;
}

/** Y tương đối (Yn = 1) → L*. */
export function yToLstar(y) {
  const Y = Number(y);
  if (!Number.isFinite(Y) || Y <= 0) return 0;
  return Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y;
}

export function inGamut(rgb, eps = 1e-9) {
  return Array.isArray(rgb) && rgb.length === 3 &&
    rgb.every((v) => Number.isFinite(v) && v >= -eps && v <= 1 + eps);
}

export function linearRgbToHex(rgb) {
  const to255 = (v) => Math.max(0, Math.min(255, Math.round(srgbEncode(v) * 255)));
  return `#${to255(rgb[0]).toString(16).padStart(2, '0')}${to255(rgb[1]).toString(16).padStart(2, '0')}${to255(rgb[2]).toString(16).padStart(2, '0')}`;
}

/** Vector hướng đường nhầm lẫn cô lập nón L/M/S, đưa về mặt phẳng Y hằng. */
const LMS_CONE_DIRECTIONS = Object.freeze({
  protan: Object.freeze([1, 0, 0]),
  deutan: Object.freeze([0, 1, 0]),
  tritan: Object.freeze([0, 0, 1]),
});

/**
 * Hướng sắc độ đơn vị (linear sRGB) của một trục, đi ra từ điểm trung tính.
 * Vector LMS cô lập nón → XYZ → bỏ thành phần độ sáng (Y) → linear sRGB,
 * chuẩn hoá theo kênh lớn nhất = 1.
 */
export function confusionDirection(axis) {
  if (!AXES.includes(axis)) throw new Error(`[HRR] Trục không hợp lệ: ${axis}`);
  const lms = LMS_CONE_DIRECTIONS[axis];
  const xyz = lmsToXyz(lms);
  // Bỏ thành phần Y để giữ độ sáng nền không đổi (isoluminant ở mặt phẳng XYZ).
  const isoXyz = [
    xyz[0] - xyz[1] * D65_WHITE_XYZ[0],
    0,
    xyz[2] - xyz[1] * D65_WHITE_XYZ[2],
  ];
  const rgb = xyzToLinearSrgb(isoXyz);
  const maxAbs = Math.max(...rgb.map((v) => Math.abs(v)));
  return {
    lms: lms.slice(),
    xyz: isoXyz,
    linearRgb: rgb.map((v) => v / maxAbs),
  };
}

function resolveChromaLevel(level) {
  if (level && typeof level === 'object' && Number.isFinite(level.scale)) return level;
  const key = String(level || 'low');
  const found = CHROMA_LEVELS[key];
  if (found) return found;
  throw new Error(`[HRR] Mức chroma không hợp lệ: ${level}`);
}

/**
 * Khoảng cách linear-RGB lớn nhất từ điểm trung tính [Y,Y,Y] đi theo hướng
 * `direction` (đã nhân dấu polarity) mà vẫn nằm trong khối lập phương [0,1]³.
 * Dùng để biến `scale` thành tỉ lệ gamut thay vì khoảng cách tuyệt đối.
 */
function maxChromaDistance(y, direction, sign) {
  let max = Infinity;
  for (let i = 0; i < 3; i++) {
    const c = sign * direction[i];
    if (c > 0) max = Math.min(max, (1 - y) / c);
    else if (c < 0) max = Math.min(max, y / (-c));
  }
  if (!Number.isFinite(max)) {
    throw new Error('[HRR] Không xác định được dải gamut theo hướng nhầm lẫn.');
  }
  return max;
}

function colorAtLuminance(linearRgb) {
  if (!inGamut(linearRgb)) {
    throw new Error(
      `[HRR] Màu vượt gamut sRGB (${linearRgb.map((v) => v.toFixed(6)).join(', ')}) — ` +
      'cấu hình chroma/độ sáng không hợp lệ. Không silent-clip để tránh xoay góc trục.'
    );
  }
  return {
    linear: linearRgb.slice(),
    srgb: linearRgb.map((v) => srgbEncode(v)),
    hex: linearRgbToHex(linearRgb),
  };
}

/**
 * Tính màu nền + màu đích cho một trục/mức chroma ở mọi mức sáng L*.
 * @param {'protan'|'deutan'|'tritan'} axis
 * @param {1|-1} polarity
 * @param {'low'|'medium'|'strong'|{scale:number}} chromaLevel
 * @param {number[]} [luminanceLevels]
 * @returns {Object} { axis, polarity, chroma_level, direction, levels, inGamut:true }
 * @throws {Error} nếu bất kỳ màu nào vượt [0,1] (fail-fast).
 */
export function computePlateColors(axis, polarity = 1, chromaLevel = 'low', luminanceLevels = LUMINANCE_LEVELS) {
  const chroma = resolveChromaLevel(chromaLevel);
  const sign = Number(polarity) < 0 ? -1 : 1;
  const direction = confusionDirection(axis);
  const levels = [];

  for (const L of luminanceLevels) {
    const Y = lstarToY(L);
    const neutral = [Y, Y, Y];
    // scale = phần dải gamut khả dụng dọc theo hướng nhầm lẫn (0..1).
    const distance = chroma.scale * maxChromaDistance(Y, direction.linearRgb, sign);
    const target = [
      Y + sign * distance * direction.linearRgb[0],
      Y + sign * distance * direction.linearRgb[1],
      Y + sign * distance * direction.linearRgb[2],
    ];
    levels.push({
      L: Number(L),
      Y,
      background: colorAtLuminance(neutral),
      target: colorAtLuminance(target),
    });
  }

  return {
    axis,
    polarity: sign,
    chroma_level: chroma.key,
    chroma_scale: chroma.scale,
    direction,
    levels,
    inGamut: true,
  };
}

// ================================================================
//  Cấu trúc 24 bảng (khung HRR 4th Edition, sinh thuật toán)
// ================================================================

function plateColumn(column) {
  return column === 'protan' || column === 'deutan' || column === 'tritan' ? column : null;
}

function makeDefinition(plate, group, level, axisGroup, chromaLevel, columns) {
  return Object.freeze({
    plate,
    group,
    level,
    axis_group: axisGroup,
    chroma_level: chromaLevel,
    columns: Object.freeze(columns.slice()),
    symbol_count: columns.length,
  });
}

/**
 * Khung 24 bảng:
 *  - DEMO 1–4 (1–3 ký hiệu tương phản cao, #4 Blank)
 *  - SCREENING 5–10 (2 B-Y + 4 R-G)
 *  - DIAGNOSTIC_RG 11–20 (5 Mild + 3 Medium + 2 Strong)
 *  - DIAGNOSTIC_BY 21–24 (2 Medium + 2 Strong)
 */
export const HRR_PLATES = Object.freeze([
  makeDefinition(1, 'DEMO', 'demo', 'demo', 'demo', [null]),
  makeDefinition(2, 'DEMO', 'demo', 'demo', 'demo', [null]),
  makeDefinition(3, 'DEMO', 'demo', 'demo', 'demo', [null]),
  makeDefinition(4, 'DEMO', 'demo', 'blank', 'demo', []),
  makeDefinition(5, 'SCREENING', 'screening', 'by', 'low', ['tritan', 'tritan']),
  makeDefinition(6, 'SCREENING', 'screening', 'by', 'low', ['tritan', 'tritan']),
  makeDefinition(7, 'SCREENING', 'screening', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(8, 'SCREENING', 'screening', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(9, 'SCREENING', 'screening', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(10, 'SCREENING', 'screening', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(11, 'DIAGNOSTIC_RG', 'mild', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(12, 'DIAGNOSTIC_RG', 'mild', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(13, 'DIAGNOSTIC_RG', 'mild', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(14, 'DIAGNOSTIC_RG', 'mild', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(15, 'DIAGNOSTIC_RG', 'mild', 'rg', 'low', ['protan', 'deutan']),
  makeDefinition(16, 'DIAGNOSTIC_RG', 'medium', 'rg', 'medium', ['protan', 'deutan']),
  makeDefinition(17, 'DIAGNOSTIC_RG', 'medium', 'rg', 'medium', ['protan', 'deutan']),
  makeDefinition(18, 'DIAGNOSTIC_RG', 'medium', 'rg', 'medium', ['protan', 'deutan']),
  makeDefinition(19, 'DIAGNOSTIC_RG', 'strong', 'rg', 'strong', ['protan', 'deutan']),
  makeDefinition(20, 'DIAGNOSTIC_RG', 'strong', 'rg', 'strong', ['protan', 'deutan']),
  makeDefinition(21, 'DIAGNOSTIC_BY', 'medium', 'by', 'medium', ['tritan', 'tritan']),
  makeDefinition(22, 'DIAGNOSTIC_BY', 'medium', 'by', 'medium', ['tritan', 'tritan']),
  makeDefinition(23, 'DIAGNOSTIC_BY', 'strong', 'by', 'strong', ['tritan', 'tritan']),
  makeDefinition(24, 'DIAGNOSTIC_BY', 'strong', 'by', 'strong', ['tritan', 'tritan']),
]);

export const HRR_PLATE_BY_NUMBER = Object.freeze(
  HRR_PLATES.reduce((acc, p) => { acc[p.plate] = p; return acc; }, {})
);

// ================================================================
//  Sinh bảng & random hình/góc phần tư
// ================================================================

export function hashSeed(value) {
  const str = String(value == null ? '' : value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledSample(list, count, rng) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, count);
}

/**
 * Sinh 24 bảng cho một mắt. Hình & góc phần tư được xáo theo seed.
 * @param {{seed?:string|number, eye?:string}} options
 * @returns {Array<Object>} 24 plate descriptors
 */
export function generatePlateStructure({ seed = 'hrr', eye = 'OD' } = {}) {
  const rng = mulberry32(hashSeed(`${seed}|${eye}`));
  return HRR_PLATES.map((def) => {
    if (def.symbol_count === 0) {
      return { ...def, symbols: [] };
    }
    const shapes = shuffledSample(SHAPES, def.symbol_count, rng);
    const quads = shuffledSample(QUADRANTS, def.symbol_count, rng);
    const symbols = shapes.map((shape, i) => {
      const column = plateColumn(def.columns[i]);
      return {
        shape,
        quadrant: quads[i],
        column,
        axis: column || 'demo',
        polarity: rng() < 0.5 ? -1 : 1,
        chroma_level: def.chroma_level,
      };
    });
    return { ...def, symbols };
  });
}

export function plateSignature(plates) {
  return (plates || []).map((p) => (p.symbols || [])
    .map((s) => `${s.shape}:${s.quadrant}`)
    .join('+')).join('|');
}

/**
 * Sinh bộ bảng OD và OS, bảo đảm 2 mắt KHÔNG trùng bộ hình/góc.
 * @param {{seed?:string|number}} options
 */
export function buildSessionPlates({ seed = `hrr-${Date.now()}` } = {}) {
  const od = generatePlateStructure({ seed, eye: 'OD' });
  const odSig = plateSignature(od);
  let os = null;
  for (let attempt = 0; attempt < 32; attempt++) {
    const candidate = generatePlateStructure({ seed: `${seed}|os|${attempt}`, eye: 'OS' });
    if (plateSignature(candidate) !== odSig) {
      os = candidate;
      break;
    }
  }
  if (!os) os = generatePlateStructure({ seed: `${seed}|os|fallback`, eye: 'OS' });
  return {
    seed,
    OD: od,
    OS: os,
    signatures: { OD: odSig, OS: plateSignature(os) },
    distinct: plateSignature(os) !== odSig,
  };
}

// ================================================================
//  Bố cục chấm tròn Poisson-disc đa kích cỡ — khung vuông
// ================================================================

const DOT_RADIUS_CLASSES = Object.freeze([0.044, 0.032, 0.021, 0.013]);

/** Khe trắng tối thiểu giữa 2 chấm (đơn vị [-1,1]², cạnh bảng = 2.0). */
export const DOT_GAP = 0.005;

/**
 * Các lượt rải chấm từ lớn → nhỏ (multi-pass Poisson-disc). Quota là mục tiêu
 * số chấm mỗi lớp; attempts là ngân sách thử cho lượt đó (dừng khi đủ quota).
 */
const DOT_PASSES = Object.freeze([
  Object.freeze({ r: 0.044, quota: 120, attempts: 9000 }),
  Object.freeze({ r: 0.032, quota: 200, attempts: 12000 }),
  Object.freeze({ r: 0.021, quota: 380, attempts: 18000 }),
  Object.freeze({ r: 0.013, quota: 700, attempts: 24000 }),
]);

/**
 * Sinh bố cục chấm tròn trong HÌNH VUÔNG đơn vị [-1, 1] × [-1, 1],
 * Poisson-disc nhiều kích cỡ (đa tỷ lệ), rải nhiều lượt lớn → nhỏ, mật độ đều.
 * Toạ độ x/y ∈ [-1, 1] là TÂM chấm; chấm sát biên được phép tràn ra ngoài và
 * bị canvas cắt, nhờ vậy 4 góc không còn vùng trống.
 * Đây là ma trận chấm DÙNG CHUNG cho cả nền lẫn ký hiệu (spatial camouflage).
 * @param {{seed?:string|number, attempts?:number, maxDots?:number}} options
 */
export function generateDotLayout({ seed = 'hrr-dots', attempts = 63000, maxDots = 1600 } = {}) {
  const rng = mulberry32(hashSeed(seed));
  const dots = [];
  // Ô lưới spatial hash phải ≥ khoảng cách va chạm lớn nhất để 3×3 ô là đủ.
  const cell = Math.max(...DOT_RADIUS_CLASSES) * 2 + DOT_GAP;
  const grid = new Map();
  let acceptedAttempts = 0;

  const cellOf = (v) => Math.floor((v + 1) / cell);
  const keyOf = (x, y) => `${cellOf(x)},${cellOf(y)}`;

  const collides = (x, y, r) => {
    const gx = cellOf(x);
    const gy = cellOf(y);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iy = gy - 1; iy <= gy + 1; iy++) {
        const bucket = grid.get(`${ix},${iy}`);
        if (!bucket) continue;
        for (const d of bucket) {
          // Không chồng lấn: luôn chừa khe trắng DOT_GAP giữa 2 chấm.
          const min = r + d.r + DOT_GAP;
          if ((x - d.x) * (x - d.x) + (y - d.y) * (y - d.y) < min * min) return true;
        }
      }
    }
    return false;
  };

  const addDot = (x, y, r) => {
    // Bậc sáng ngẫu nhiên độc lập cho từng chấm — dùng chung nền + ký hiệu.
    const dot = { x, y, r, luminanceIndex: Math.floor(rng() * LUMINANCE_LEVELS.length) };
    dots.push(dot);
    const k = keyOf(x, y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(dot);
  };

  // Neo 4 góc: 1 chấm cỡ trung bình–lớn tràn nhẹ ra biên ở mỗi góc để phủ kín
  // canvas, lệch ngẫu nhiên nhẹ để không thành 4 chấm đối xứng máy móc.
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const r = DOT_RADIUS_CLASSES[1] +
      rng() * (DOT_RADIUS_CLASSES[0] - DOT_RADIUS_CLASSES[1]);
    const inset = 0.35 * r;
    const jx = (rng() - 0.5) * 0.3 * r;
    const jy = (rng() - 0.5) * 0.3 * r;
    addDot(sx * (1 - inset) + jx, sy * (1 - inset) + jy, r);
  }

  // Rải nhiều lượt: chấm lớn trước, chấm nhỏ lấp khe sau.
  let budgetTotal = Math.max(0, Math.floor(attempts));
  for (const pass of DOT_PASSES) {
    let added = 0;
    let budget = Math.min(pass.attempts, budgetTotal);
    budgetTotal -= budget;
    for (let n = 0; n < budget && added < pass.quota && dots.length < maxDots; n++) {
      acceptedAttempts++;
      const x = rng() * 2 - 1;
      const y = rng() * 2 - 1;
      if (collides(x, y, pass.r)) continue;
      addDot(x, y, pass.r);
      added++;
    }
    if (budgetTotal <= 0) break;
  }

  return {
    seed,
    points: dots,
    attempts: acceptedAttempts,
    radiusClasses: DOT_RADIUS_CLASSES.slice(),
  };
}

/**
 * Bán kính ký hiệu (đơn vị [-1, 1]²). Đường kính = 0.76 / 2.0 = 38% cạnh bảng,
 * sát tỷ lệ ký hiệu trên bảng HRR in.
 */
export const SYMBOL_RADIUS = 0.38;

/**
 * Kiểm tra điểm (dx, dy) — toạ độ TƯƠNG ĐỐI so với trọng tâm — có nằm trong
 * tam giác đều có bán kính ngoại tiếp R và trọng tâm đặt đúng tại gốc không.
 * Đỉnh trên (0, -R), hai đỉnh đáy (±R·√3/2, +R/2).
 */
function pointInEquilateralTriangle(dx, dy, R) {
  const ax = 0, ay = -R;
  const bx = -R * Math.sqrt(3) / 2, by = R / 2;
  const cx = R * Math.sqrt(3) / 2, cy = R / 2;
  const d1 = (dx - bx) * (ay - by) - (ax - bx) * (dy - by);
  const d2 = (dx - cx) * (by - cy) - (bx - cx) * (dy - cy);
  const d3 = (dx - ax) * (cy - ay) - (cx - ax) * (dy - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/**
 * Hình học ký hiệu chuẩn HRR (toạ độ [-1,1]²):
 *  - circle: VÒNG TRÒN RỖNG (R_out = radius, R_in = 0.56·radius) — như chữ O sách HRR.
 *  - cross:  DẤU NHÂN CHÉO 45° ✕ (halfLen = 1.12·radius, halfArm = 0.22·radius).
 *  - triangle: TAM GIÁC ĐỀU VIỀN RỖNG, trọng tâm tại (cx, cy), R_out = 1.10·radius,
 *    bề dày nét vuông góc cạnh w = 0.3553·radius (≈0.135 khi radius = 0.38,
 *    R_in ≈ 0.148) — cân bằng giữa nét đủ dày (≈47–48 chấm) và lỗ rỗng còn rõ
 *    (≈7–8 chấm xám) theo quyết định của bác sĩ.
 */
export function isPointInShape(px, py, shape, cx, cy, radius = SYMBOL_RADIUS) {
  const dx = px - cx;
  const dy = py - cy;
  const r = radius;
  if (shape === 'circle') {
    const rOut = r;
    const rIn = r * 0.56;
    const d2 = dx * dx + dy * dy;
    return d2 <= rOut * rOut && d2 >= rIn * rIn;
  }
  if (shape === 'cross') {
    // Xoay hệ toạ độ 45° để dấu nhân chéo nằm dọc 2 trục u, v.
    const u = (dx + dy) * Math.SQRT1_2;
    const v = (dx - dy) * Math.SQRT1_2;
    const halfLen = r * 1.12;
    const halfArm = r * 0.22;
    return (Math.abs(u) <= halfLen && Math.abs(v) <= halfArm) ||
      (Math.abs(v) <= halfLen && Math.abs(u) <= halfArm);
  }
  if (shape === 'triangle') {
    const rOut = r * 1.10;
    // Bề dày nét vuông góc cạnh w = 0.3553·radius (≈0.135), R_in = R_out - 2w.
    const stroke = 0.3553 * r;
    const rIn = rOut - 2 * stroke;
    return pointInEquilateralTriangle(dx, dy, rOut) &&
      !pointInEquilateralTriangle(dx, dy, rIn);
  }
  return false;
}

/**
 * Phân loại TỪNG chấm của ma trận chung thành "nền" hay "thuộc ký hiệu thứ i".
 * Đây là nguồn chân lý duy nhất cho cả `_drawPlate()` (UI) lẫn unit test:
 * vị trí, bán kính và bậc sáng của chấm KHÔNG phụ thuộc việc nó thuộc nền hay
 * ký hiệu — chỉ màu tô khác nhau, nên mất màu là hình tàng hình.
 * @param {Array<{x:number,y:number,r:number,luminanceIndex:number}>} layoutPoints
 * @param {Array<{shape:string, quadrant?:string, pos?:number[]}>} symbols
 * @param {Record<string, number[]>} [quadPos]
 * @param {number} [radius]
 * @returns {{symbolDots: Map<number, Array>, backgroundDots: Array, symbolIndexByDot: Int32Array}}
 */
export function classifyPlateDots(layoutPoints, symbols, quadPos = null, radius = SYMBOL_RADIUS) {
  const points = Array.isArray(layoutPoints) ? layoutPoints : [];
  const list = Array.isArray(symbols) ? symbols : [];
  const posOf = (s) => (Array.isArray(s.pos) ? s.pos : (quadPos && quadPos[s.quadrant]) || [0, 0]);
  const symbolIndexByDot = new Int32Array(points.length);
  const symbolDots = new Map();
  const backgroundDots = [];
  for (let i = 0; i < points.length; i++) {
    const dot = points[i];
    let matched = -1;
    for (let si = 0; si < list.length; si++) {
      const s = list[si];
      const pos = posOf(s);
      if (isPointInShape(dot.x, dot.y, s.shape, pos[0], pos[1], radius)) {
        matched = si;
        break;
      }
    }
    symbolIndexByDot[i] = matched;
    if (matched >= 0) {
      if (!symbolDots.has(matched)) symbolDots.set(matched, []);
      symbolDots.get(matched).push(dot);
    } else {
      backgroundDots.push(dot);
    }
  }
  return { symbolDots, backgroundDots, symbolIndexByDot };
}

// ================================================================
//  Chấm điểm thuần
// ================================================================

const SEVERITY_RANK = { mild: 1, medium: 2, strong: 3 };

function maxSeverity(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

function emptyEval(expected) {
  return {
    present: false,
    expected: expected || [],
    unmatched: (expected || []).slice(),
    extra: 0,
    correct: false,
    no_shape: false,
    response_time_ms: 0,
  };
}

/**
 * Chấm điểm một phiên/một mắt.
 * @param {Array|Object} input Mảng responses hoặc { responses, plates }.
 *   Mỗi response: { plate, symbols?, answers:[{shape,quadrant}], no_shape,
 *                   response_time_ms }
 * @returns {Object} kết quả đầy đủ (thuần, serializable)
 */
export function scoreHrrSession(input) {
  const responses = Array.isArray(input) ? input : (input && Array.isArray(input.responses) ? input.responses : []);
  const plateMap = new Map();
  if (input && !Array.isArray(input) && Array.isArray(input.plates)) {
    for (const p of input.plates) plateMap.set(Number(p.plate), p);
  }
  const byPlate = new Map();
  for (const r of responses) {
    if (!r) continue;
    const n = Number(r.plate);
    if (Number.isFinite(n)) byPlate.set(n, r);
  }

  const definitionOf = (n) => plateMap.get(n) || HRR_PLATE_BY_NUMBER[n];
  const expectedOf = (n) => {
    const r = byPlate.get(n);
    if (r && Array.isArray(r.symbols)) return r.symbols;
    const def = definitionOf(n);
    return def && Array.isArray(def.symbols) ? def.symbols : [];
  };

  const evaluatePlate = (n) => {
    const expected = expectedOf(n);
    const r = byPlate.get(n);
    if (!r) return emptyEval(expected);
    const answers = Array.isArray(r.answers) ? r.answers.filter(Boolean) : [];
    const noShape = r.no_shape === true;
    const remaining = answers.slice();
    const unmatched = [];
    for (const exp of expected) {
      const idx = noShape ? -1 : remaining.findIndex(
        (a) => a && a.shape === exp.shape && a.quadrant === exp.quadrant
      );
      if (idx >= 0) remaining.splice(idx, 1);
      else unmatched.push(exp);
    }
    const extra = noShape ? 0 : Math.max(0, remaining.length);
    return {
      present: true,
      expected,
      unmatched,
      extra,
      correct: !noShape && unmatched.length === 0 && extra === 0,
      no_shape: noShape,
      response_time_ms: Math.max(0, Number(r.response_time_ms) || 0),
    };
  };

  // ----- Demo validity (1–4) -----
  let demoErrors = 0;
  let demoComplete = true;
  for (let n = 1; n <= 3; n++) {
    const ev = evaluatePlate(n);
    if (!ev.present) demoComplete = false;
    demoErrors += Math.max(ev.unmatched.length, ev.extra);
  }
  const blank = evaluatePlate(4);
  const blankValid = blank.present && blank.no_shape === true;
  if (!blank.present) demoComplete = false;
  if (!blankValid) demoErrors += 1;
  const demoPassed = demoComplete && demoErrors === 0 && blankValid;

  if (!demoPassed) {
    return {
      algorithm_version: ALGORITHM_VERSION,
      demo_passed: false,
      demo_errors: demoErrors,
      blank_valid: blankValid,
      screening_pass: false,
      early_stopped: false,
      classification: 'invalid_demo',
      axis: 'invalid_demo',
      axis_label: CLASSIFICATION_LABELS.invalid_demo,
      severity_estimate: null,
      severity_label: null,
      last_plate_missed: null,
      screening: {
        total_plates: 6,
        correct_plates: 0,
        errors: 0,
        rg_errors: 0,
        by_errors: 0,
        passed: false,
      },
      diagnostic_rg: { performed: false, protan_errors: 0, deutan_errors: 0, last_plate_missed: null },
      diagnostic_by: { performed: false, tritan_errors: 0, last_plate_missed: null },
      errors_by_column: { protan: 0, deutan: 0, tritan: 0 },
      responses_by_plate: {},
      d15_referral: {
        recommended: false,
        target_module: 'color-vision-d15',
        reason: 'Demo/bảng trống không hợp lệ — cần làm lại để xác nhận hiểu quy tắc.',
      },
    };
  }

  // ----- Screening 5–10 -----
  let correctScreeningPlates = 0;
  let screeningErrors = 0;
  let rgScreeningErrors = 0;
  let byScreeningErrors = 0;
  let lastScreeningErrorPlate = null;
  const responsesByPlate = {};
  for (let n = 1; n <= 24; n++) {
    if (!byPlate.has(n)) continue;
    const ev = evaluatePlate(n);
    responsesByPlate[n] = {
      correct: ev.correct,
      no_shape: ev.no_shape,
      error_count: Math.max(ev.unmatched.length, ev.extra),
      response_time_ms: ev.response_time_ms,
    };
  }
  for (let n = 5; n <= 10; n++) {
    const ev = evaluatePlate(n);
    const errs = Math.max(ev.unmatched.length, ev.extra);
    screeningErrors += errs;
    if (ev.present && ev.correct) correctScreeningPlates += 1;
    if (errs > 0) lastScreeningErrorPlate = n;
    if (n <= 6) byScreeningErrors += errs;
    else rgScreeningErrors += errs;
  }
  const screeningPass = correctScreeningPlates === 6 && screeningErrors === 0;

  if (screeningPass) {
    return {
      algorithm_version: ALGORITHM_VERSION,
      demo_passed: true,
      demo_errors: 0,
      blank_valid: true,
      screening_pass: true,
      early_stopped: true,
      classification: 'normal',
      axis: 'normal',
      axis_label: CLASSIFICATION_LABELS.normal,
      severity_estimate: null,
      severity_label: null,
      last_plate_missed: null,
      screening: {
        total_plates: 6,
        correct_plates: 6,
        errors: 0,
        rg_errors: 0,
        by_errors: 0,
        passed: true,
      },
      diagnostic_rg: { performed: false, protan_errors: 0, deutan_errors: 0, last_plate_missed: null },
      diagnostic_by: { performed: false, tritan_errors: 0, last_plate_missed: null },
      errors_by_column: { protan: 0, deutan: 0, tritan: 0 },
      responses_by_plate: responsesByPlate,
      d15_referral: { recommended: false, target_module: 'color-vision-d15', reason: '' },
    };
  }

  // ----- Nhánh chẩn đoán -----
  const performRG = rgScreeningErrors > 0;
  const performBY = byScreeningErrors > 0;
  let protanErrors = 0;
  let deutanErrors = 0;
  let tritanErrors = 0;
  let rgLastMissed = null;
  let byLastMissed = null;

  if (performRG) {
    for (let n = 11; n <= 20; n++) {
      if (!byPlate.has(n)) continue;
      const ev = evaluatePlate(n);
      for (const miss of ev.unmatched) {
        if (miss.column === 'protan') protanErrors += 1;
        else if (miss.column === 'deutan') deutanErrors += 1;
      }
      if (ev.unmatched.length > 0) rgLastMissed = n;
    }
  }
  if (performBY) {
    for (let n = 21; n <= 24; n++) {
      if (!byPlate.has(n)) continue;
      const ev = evaluatePlate(n);
      for (const miss of ev.unmatched) {
        if (miss.column === 'tritan') tritanErrors += 1;
      }
      if (ev.unmatched.length > 0) byLastMissed = n;
    }
  }

  const rgDiagAbnormal = protanErrors > 0 || deutanErrors > 0;
  const byDiagAbnormal = tritanErrors > 0;
  let classification;
  if (rgDiagAbnormal && byDiagAbnormal) classification = 'mixed';
  else if (byDiagAbnormal) classification = 'tritan';
  else if (rgDiagAbnormal) {
    if (protanErrors > deutanErrors) classification = 'protan';
    else if (deutanErrors > protanErrors) classification = 'deutan';
    else classification = 'red_green_unclassified';
  } else if (performRG && performBY) classification = 'mixed';
  else if (performBY) classification = 'tritan';
  else if (performRG) classification = 'red_green_unclassified';
  else classification = 'normal';

  const rgSeverity = performRG
    ? (rgLastMissed != null && rgLastMissed >= 19 ? 'strong'
      : rgLastMissed != null && rgLastMissed >= 16 ? 'medium' : 'mild')
    : null;
  const bySeverity = performBY
    ? (byLastMissed != null && byLastMissed >= 23 ? 'strong'
      : byLastMissed != null && byLastMissed >= 21 ? 'medium' : 'mild')
    : null;
  const severity = maxSeverity(rgSeverity, bySeverity);

  const lastMissedCandidates = [rgLastMissed, byLastMissed, lastScreeningErrorPlate]
    .filter((v) => Number.isFinite(v));
  const lastPlateMissed = lastMissedCandidates.length
    ? Math.max(...lastMissedCandidates) : null;

  const abnormal = classification !== 'normal';
  return {
    algorithm_version: ALGORITHM_VERSION,
    demo_passed: true,
    demo_errors: 0,
    blank_valid: true,
    screening_pass: false,
    early_stopped: false,
    classification,
    axis: classification,
    axis_label: CLASSIFICATION_LABELS[classification] || classification,
    severity_estimate: severity,
    severity_label: severity ? SEVERITY_LABELS[severity] : null,
    last_plate_missed: lastPlateMissed,
    screening: {
      total_plates: 6,
      correct_plates: correctScreeningPlates,
      errors: screeningErrors,
      rg_errors: rgScreeningErrors,
      by_errors: byScreeningErrors,
      passed: false,
    },
    diagnostic_rg: {
      performed: performRG,
      protan_errors: protanErrors,
      deutan_errors: deutanErrors,
      last_plate_missed: rgLastMissed,
    },
    diagnostic_by: {
      performed: performBY,
      tritan_errors: tritanErrors,
      last_plate_missed: byLastMissed,
    },
    errors_by_column: {
      protan: protanErrors,
      deutan: deutanErrors,
      tritan: tritanErrors,
    },
    responses_by_plate: responsesByPlate,
    d15_referral: {
      recommended: abnormal,
      target_module: 'color-vision-d15',
      reason: abnormal
        ? 'Phát hiện bất thường sắc giác — nên làm Farnsworth D-15 để định lượng mức ảnh hưởng chức năng.'
        : '',
    },
  };
}

/** Nhãn ngắn cho một kết quả (dùng UI/EMR). */
export function describeHrrResult(result) {
  if (!result) return '—';
  const label = CLASSIFICATION_LABELS[result.classification] || result.classification;
  if (result.classification === 'normal') {
    return `${label} (Sàng lọc 6/6)`;
  }
  if (result.classification === 'invalid_demo') {
    return `${label} — cần làm lại`;
  }
  const sev = result.severity_label ? ` — ${result.severity_label}` : '';
  const s = result.screening || {};
  const e = result.errors_by_column || {};
  return `${label}${sev} (Sàng lọc RG ${(s.rg_errors || 0) > 0 ? 'lỗi' : 'đạt'}, ` +
    `BY ${(s.by_errors || 0) > 0 ? 'lỗi' : 'đạt'}; Lỗi P:${e.protan || 0}, ` +
    `D:${e.deutan || 0}, T:${e.tritan || 0})`;
}
