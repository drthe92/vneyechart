/**
 * optotype_paths.js — Standardised Optotype Paths (5×5 MAR Grid)
 * =============================================================
 *
 * Mỗi optotype nằm trong viewBox "0 0 5 5", stroke‑width = 1.
 * Quy ước lâm sàng:
 *   - Landolt, Tumbling E: fill="#000000" stroke="none" (khối đặc)
 *   - LEA Symbols: fill="none" outline, nét 0.7/5 theo tỉ lệ LEA chuẩn
 *   - Sloan: fill="none" stroke="#000000" stroke-width="1",
 *     đầu/khớp tròn để đỉnh N/V/Z không bị cắt ở viewBox
 *   - HOTV: fill="none" stroke="#000000" stroke-width="1",
 *     stroke-linecap="square" stroke-linejoin="miter"
 *
 * Dùng trong chart modules: scale = pxSize / 5.
 */

// ================================================================
//  Barrier 3 — Sub‑pixel SVG rendering hints
// ----------------------------------------------------------------
//  Straight‑stroke letters (H, N, Z, K, V, T) should snap to the
//  pixel grid → use crispEdges. Curved letters (C, O, S, D, R)
//  need antialiasing → use geometricPrecision. Without an explicit
//  shape‑rendering the browser defaults to "auto" which blurs
//  straight strokes on scaled‑up optotypes.
// ================================================================

export const SR_STRAIGHT = 'shape-rendering="crispEdges"';
export const SR_CURVE    = 'shape-rendering="geometricPrecision"';

// ================================================================
//  NUMBER FALLBACK (0–9, viewBox 500×500 — cùng hệ với generated/)
// ----------------------------------------------------------------
//  Dùng khi file generated/drthe_optotype/numbers/N.svg không tải được
//  (PWA cache lỗi, thiếu asset, mất mạng). TUYỆT ĐỐI không fallback
//  sang chữ Sloan: bảng "Chữ số" phải luôn là chữ số.
//
//  Bộ số Gần dùng chính các glyph này (Số Xa vẫn tải asset drthe riêng).
//  Hình học đúng chuẩn quang học:
//    - viewBox 500×500, chiều cao thực 0…500 = 100% khung hiệu chuẩn.
//    - stroke-width 100 = 1/5 chiều cao (1 MAR ở 0.0 LogMAR).
//    - centerline inset 50 để nét không tràn/cắt ở mép viewBox.
//    - nét liền, đầu/khớp tròn, cùng độ dày trên mọi chữ số (không phải
//      kiểu LED 7 đoạn co 86.4% khung / nét 1/6 như bản cũ).
// ================================================================

const DIGIT_STYLE = 'fill="none" stroke="#000000" stroke-width="100" stroke-linecap="round" stroke-linejoin="round"';

function makeDigitPath(d) {
  return `<path d="${d}" ${DIGIT_STYLE}/>`;
}

export const NUMBER_PATHS = {
  '0': makeDigitPath('M 50,250 A 200,200 0 1 1 450,250 A 200,200 0 1 1 50,250 Z'),
  '1': makeDigitPath('M 140,140 L 250,50 L 250,450 M 150,450 L 350,450'),
  '2': makeDigitPath('M 50,140 C 50,50 150,50 250,50 C 350,50 450,50 450,140 L 50,450 L 450,450'),
  '3': makeDigitPath('M 50,140 C 50,50 150,50 250,50 C 350,50 450,50 450,140 C 450,220 350,250 250,250 C 350,250 450,280 450,360 C 450,450 350,450 250,450 C 150,450 50,450 50,360'),
  '4': makeDigitPath('M 300,50 L 50,300 L 450,300 M 300,50 L 300,450'),
  '5': makeDigitPath('M 450,50 L 100,50 L 100,250 L 250,250 C 400,250 450,300 450,360 C 450,450 350,450 250,450 C 150,450 50,450 50,360'),
  '6': makeDigitPath('M 100,300 C 100,100 150,50 300,50 M 100,350 A 150,100 0 1 1 400,350 A 150,100 0 1 1 100,350 Z'),
  '7': makeDigitPath('M 50,50 L 450,50 L 200,450'),
  '8': makeDigitPath('M 100,150 A 150,100 0 1 1 400,150 A 150,100 0 1 1 100,150 Z M 100,350 A 150,100 0 1 1 400,350 A 150,100 0 1 1 100,350 Z'),
  '9': makeDigitPath('M 400,200 C 400,400 350,450 200,450 M 100,150 A 150,100 0 1 1 400,150 A 150,100 0 1 1 100,150 Z'),
};

// ================================================================
//  SLOAN LETTERS (10 ký tự, stroke‑based)
// ================================================================

// Round cap/join: đỉnh N/V/Z và mũi miter không nhô ra ngoài viewBox 0..5
// (bị cắt), đồng thời đầu nét C không làm hẹp khe mở quá mức. Centerline
// vẫn inset 0.5 nên nét 1/5 phủ đúng 0…5.
export const SLOAN = {
  C: `<path d="M 4.5,1.5 A 2,2 0 0 0 2.5,0.5 A 2,2 0 0 0 0.5,2.5 A 2,2 0 0 0 2.5,4.5 A 2,2 0 0 0 4.5,3.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_CURVE}/>`,

  D: `<path d="M 0.5,0.5 L 2.5,0.5 A 2,2 0 0 1 4.5,2.5 A 2,2 0 0 1 2.5,4.5 L 0.5,4.5 Z" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_CURVE}/>`,

  H: `<path d="M 0.5,0.5 L 0.5,4.5 M 4.5,0.5 L 4.5,4.5 M 0.5,2.5 L 4.5,2.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_STRAIGHT}/>`,

  K: `<path d="M 0.5,0.5 L 0.5,4.5 M 4.5,0.5 L 0.5,2.5 M 1.5,2.5 L 4.5,4.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_STRAIGHT}/>`,

  N: `<path d="M 0.5,4.5 L 0.5,0.5 L 4.5,4.5 L 4.5,0.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_STRAIGHT}/>`,

  O: `<path d="M 2.5,0.5 A 2,2 0 1 1 2.49,0.5 Z" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_CURVE}/>`,

  R: `<path d="M 0.5,4.5 L 0.5,0.5 L 2.5,0.5 A 1.25,1.25 0 0 1 2.5,3 L 0.5,3 M 2.5,3 L 4.5,4.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_CURVE}/>`,

  S: `<path d="M 4.5,1.5 A 2,1 0 0,0 2.5,0.5 A 2,1 0 0,0 0.5,1.5 C 0.5,2.5 4.5,2.5 4.5,3.5 A 2,1 0 0,1 2.5,4.5 A 2,1 0 0,1 0.5,3.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_CURVE}/>`,

  V: `<path d="M 0.5,0.5 L 2.5,4.5 L 4.5,0.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_STRAIGHT}/>`,

  Z: `<path d="M 0.5,0.5 L 4.5,0.5 L 0.5,4.5 L 4.5,4.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" ${SR_STRAIGHT}/>`,
};

// ================================================================
//  LEA SYMBOLS (4 ký hiệu, outline — Hyvärinen et al. 1980)
// ----------------------------------------------------------------
//  Đúng bộ chuẩn circle / square / house / apple (bỏ heart), dạng
//  ĐƯỜNG VIỀN RỖNG (fill="none"), nét 0.7/5 ≈ 13.7–14% chiều cao
//  (tỉ lệ LEA đã hiệu chuẩn tâm vật lý với Landolt C). Centerline
//  inset 0.35 để nét phủ đúng 0…5: mọi hình cao thực 5.0, mờ đến
//  ngưỡng đều thành vòng tròn tương đương Landolt C.
// ================================================================

const LEA_STYLE = 'fill="none" stroke="#000000" stroke-width="0.7" stroke-linecap="round" stroke-linejoin="round"';

export const LEA = {
  circle: `<circle cx="2.5" cy="2.5" r="2.15" ${LEA_STYLE}/>`,

  square: `<rect x="0.35" y="0.35" width="4.3" height="4.3" rx="0.18" ${LEA_STYLE}/>`,

  house: `<path d="M 2.5,0.35 L 4.65,2.35 L 4.65,4.65 L 0.35,4.65 L 0.35,2.35 Z" ${LEA_STYLE}/>`,

  apple: `<path d="M 2.5,1.1 C 2.0,0.5 0.35,1.2 0.35,2.6 C 0.35,4.0 1.4,4.65 2.5,4.65 C 3.6,4.65 4.65,4.0 4.65,2.6 C 4.65,1.2 3.0,0.5 2.5,1.1 Z M 2.5,1.05 C 2.5,0.6 2.7,0.45 3.0,0.35" ${LEA_STYLE}/>`,
};

// ================================================================
//  LANDOLT C (fill‑based)
// ================================================================

export const LANDOLT_C =
  `<path d="M 4.9495,3.0 A 2.5,2.5 0 1,1 4.9495,2.0 L 3.9142,2.0 A 1.5,1.5 0 1,0 3.9142,3.0 Z" fill="#000000" stroke="none"/>`;

// ================================================================
//  TUMBLING E (fill‑based)
// ================================================================

export const TUMBLING_E =
  `<path d="M 0,0 L 5,0 L 5,1 L 1,1 L 1,2 L 5,2 L 5,3 L 1,3 L 1,4 L 5,4 L 5,5 L 0,5 Z" fill="#000000" stroke="none"/>`;

// ================================================================
//  HOTV LETTERS (4 ký tự, stroke‑based)
// ================================================================

export const HOTV = {
  H: `<path d="M 0.5,0.5 L 0.5,4.5 M 4.5,0.5 L 4.5,4.5 M 0.5,2.5 L 4.5,2.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="square" stroke-linejoin="miter" ${SR_STRAIGHT}/>`,

  O: `<path d="M 2.5,0.5 A 2,2 0 1 1 2.49,0.5 Z" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="square" stroke-linejoin="miter" ${SR_CURVE}/>`,

  T: `<path d="M 0.5,0.5 L 4.5,0.5 M 2.5,0.5 L 2.5,4.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="square" stroke-linejoin="miter" ${SR_STRAIGHT}/>`,

  V: `<path d="M 0.5,0.5 L 2.5,4.5 L 4.5,0.5" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="square" stroke-linejoin="miter" ${SR_STRAIGHT}/>`,
};

// ================================================================
//  Helper: render một optotype với kích thước bất kỳ
// ================================================================

/**
 * Render optotype trong SVG viewBox 5×5, scale = pxSize / 5.
 * @param {string} pathStr  – nội dung <path> hoàn chỉnh
 * @param {number} pxSize   – kích thước hiển thị (pixel)
 * @returns {string} SVG element
 */
export function renderOptotype(pathStr, pxSize) {
  return `<svg viewBox="0 0 5 5" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg">${pathStr}</svg>`;
}

/**
 * Render mảng optotype trong cùng một SVG (dùng cho Snellen chart).
 * @param {string[]} pathArray – mảng các <path> hoàn chỉnh
 * @param {number}   pxSize    – kích thước hiển thị mỗi optotype
 * @param {number}   gap       – khoảng cách giữa các optotype (đơn vị 5×5)
 * @returns {string} SVG element
 */
export function renderOptotypeRow(pathArray, pxSize, gap = 0) {
  const scale = pxSize / 5;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg">`];
  pathArray.forEach((path, i) => {
    const x = i * (pxSize + gap);
    parts.push(`<g transform="translate(${x}, 0) scale(${scale})">${path}</g>`);
  });
  parts.push('</svg>');
  return parts.join('');
}
