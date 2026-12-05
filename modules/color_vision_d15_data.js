/**
 * color_vision_d15_data.js
 * =====================================================
 * Hằng số 16 mảnh Farnsworth–Munsell D-15 (Pilot P + 15 caps).
 *
 * NGUỒN TỌA ĐỘ (đã duyệt — xem specs_md/D15-COLOR-VERIFICATION.md):
 *   Vingrys, A.J. & King-Smith, P.E. (1988), "A quantitative scoring
 *   technique for panel tests of color vision", IOVS 29(1):50–63,
 *   Appendix 2 — DATA statements cho STANDARD D-15 (CIELUV u*, v*,
 *   CIE Illuminant C, 2°). Tổng kiểm tra của tác giả: Σu* = 41.26,
 *   Σv* = −4.92 (khớp chính xác 16 cặp giá trị dưới đây).
 *
 * Chuyển đổi đã thực hiện (Cổng 0):
 *   u*,v* + L* (Munsell value 5 → Y=19.77% → L*=51.576)
 *   → u',v' → XYZ_C → Bradford C→D65 → linear sRGB
 *   → gamut mapping bảo toàn hue (không mảnh nào ngoài gamut)
 *   → gamma sRGB → #RRGGBB.
 *
 * TUYỆT ĐỐI KHÔNG tự đổi mã hex / tọa độ bằng mắt. Mọi thay đổi phải
 * chạy lại quy trình Cổng 0 và cập nhật báo cáo xác minh.
 *
 * Ghi chú: thuật toán chấm điểm dùng u_prime/v_prime (CIE 1976) gốc,
 * KHÔNG tính ngược từ mã hex 8-bit.
 */

/** Nền vùng làm bài đúng L* = 50 trên sRGB (RGB 119). */
export const D15_BACKGROUND = '#777777';

/** Khoảng cách gần mặc định / giới hạn (cm) — khớp NEAR_MIN_M/NEAR_MAX_M. */
export const D15_DEFAULT_DISTANCE_CM = 40;
export const D15_MIN_DISTANCE_CM = 30;
export const D15_MAX_DISTANCE_CM = 80;
export const D15_DISTANCE_PRESETS_CM = [40, 50];

/** Đường kính vật lý tham chiếu của một cap D-15 (mm) ≈ 1.4°–1.7° ở 40–50 cm. */
export const D15_CAP_DIAMETER_MM = 12;

/** Banner miễn trừ y khoa (màn kết quả, ảnh xuất, in/PDF). */
export const D15_DISCLAIMER =
  'Công cụ hỗ trợ sàng lọc và theo dõi lâm sàng — KHÔNG thay thế ' +
  'anomaloscope, bộ bảng D-15 in chuẩn hoặc giám định y khoa chính thức. ' +
  'Kết quả phụ thuộc vào hiệu chuẩn màn hình, ánh sáng phòng và độ tin cậy ' +
  'đã ghi nhận.';

/**
 * 16 mảnh màu, thứ tự chuẩn: P (Pilot) rồi 1..15.
 * - u_star/v_star: CIELUV gốc từ V&K 1988 (Appendix 2).
 * - u_prime/v_prime: CIE 1976 u'v' suy ra với L* = 51.576.
 * - lab_c: CIELAB dưới CIE Illuminant C (dùng cho Bowman TCDS/CCI).
 * - delta_e_2000 / delta_h_deg: sai số sau chuyển đổi + lượng tử hóa 8-bit.
 */
export const D15_CAPS = Object.freeze([
  { id: 'P',  order_index: 0,  munsell: '10B 5/6',    u_star: -21.54, v_star: -38.39, u_prime: 0.16876, v_prime: 0.40363, L_star: 51.576, lab_c: [51.576, -4.012, -25.015],  srgb_hex: '#517FA5', in_gamut: true, delta_e_2000: 0.25, delta_h_deg: 0.66 },
  { id: '1',  order_index: 1,  munsell: '5B 5/4',     u_star: -23.26, v_star: -25.56, u_prime: 0.16620, v_prime: 0.42277, L_star: 51.576, lab_c: [51.576, -9.853, -17.556],  srgb_hex: '#4E8298', in_gamut: true, delta_e_2000: 0.37, delta_h_deg: 1.29 },
  { id: '2',  order_index: 2,  munsell: '10BG 5/4',   u_star: -22.41, v_star: -15.53, u_prime: 0.16746, v_prime: 0.43773, L_star: 51.576, lab_c: [51.576, -12.391, -11.463], srgb_hex: '#52828E', in_gamut: true, delta_e_2000: 0.26, delta_h_deg: 0.93 },
  { id: '3',  order_index: 3,  munsell: '5BG 5/4',    u_star: -23.11, v_star: -7.45,  u_prime: 0.16642, v_prime: 0.44978, L_star: 51.576, lab_c: [51.576, -15.480, -6.532],  srgb_hex: '#518386', in_gamut: true, delta_e_2000: 0.43, delta_h_deg: 1.70 },
  { id: '4',  order_index: 4,  munsell: '10G 5/4',    u_star: -22.45, v_star: 1.10,   u_prime: 0.16740, v_prime: 0.46253, L_star: 51.576, lab_c: [51.576, -17.500, -1.054],  srgb_hex: '#54847C', in_gamut: true, delta_e_2000: 0.13, delta_h_deg: 0.51 },
  { id: '5',  order_index: 5,  munsell: '5G 5/4',     u_star: -21.67, v_star: 7.35,   u_prime: 0.16857, v_prime: 0.47185, L_star: 51.576, lab_c: [51.576, -18.687, 3.113],   srgb_hex: '#568475', in_gamut: true, delta_e_2000: 0.07, delta_h_deg: 0.14 },
  { id: '6',  order_index: 6,  munsell: '10GY 5/4',   u_star: -14.08, v_star: 18.74,  u_prime: 0.17989, v_prime: 0.48884, L_star: 51.576, lab_c: [51.576, -15.981, 11.686],  srgb_hex: '#658267', in_gamut: true, delta_e_2000: 0.29, delta_h_deg: 0.81 },
  { id: '7',  order_index: 7,  munsell: '5GY 5/4',    u_star: -2.72,  v_star: 28.13,  u_prime: 0.19683, v_prime: 0.50284, L_star: 51.576, lab_c: [51.576, -10.255, 19.974],  srgb_hex: '#777F59', in_gamut: true, delta_e_2000: 0.23, delta_h_deg: 0.37 },
  { id: '8',  order_index: 8,  munsell: '5Y 5/4',     u_star: 14.84,  v_star: 31.13,  u_prime: 0.22302, v_prime: 0.50732, L_star: 51.576, lab_c: [51.576, 0.830, 24.423],    srgb_hex: '#8C7951', in_gamut: true, delta_e_2000: 0.13, delta_h_deg: 0.03 },
  { id: '9',  order_index: 9,  munsell: '10YR 5/4',   u_star: 23.87,  v_star: 26.35,  u_prime: 0.23649, v_prime: 0.50019, L_star: 51.576, lab_c: [51.576, 8.004, 21.400],    srgb_hex: '#967557', in_gamut: true, delta_e_2000: 0.15, delta_h_deg: 0.10 },
  { id: '10', order_index: 10, munsell: '2.5YR 5/4',  u_star: 31.82,  v_star: 14.76,  u_prime: 0.24835, v_prime: 0.48290, L_star: 51.576, lab_c: [51.576, 16.512, 13.096],   srgb_hex: '#9F6F65', in_gamut: true, delta_e_2000: 0.24, delta_h_deg: 0.20 },
  { id: '11', order_index: 11, munsell: '7.5R 5/4',   u_star: 31.42,  v_star: 6.99,   u_prime: 0.24775, v_prime: 0.47131, L_star: 51.576, lab_c: [51.576, 18.765, 7.402],    srgb_hex: '#9F6E6F', in_gamut: true, delta_e_2000: 0.09, delta_h_deg: 0.14 },
  { id: '12', order_index: 12, munsell: '2.5R 5/4',   u_star: 29.79,  v_star: 0.10,   u_prime: 0.24532, v_prime: 0.46104, L_star: 51.576, lab_c: [51.576, 20.027, 2.493],    srgb_hex: '#9E6E77', in_gamut: true, delta_e_2000: 0.29, delta_h_deg: 0.90 },
  { id: '13', order_index: 13, munsell: '5RP 5/4',    u_star: 26.64,  v_star: -9.38,  u_prime: 0.24062, v_prime: 0.44690, L_star: 51.576, lab_c: [51.576, 21.255, -4.026],   srgb_hex: '#9C6D82', in_gamut: true, delta_e_2000: 0.13, delta_h_deg: 0.21 },
  { id: '14', order_index: 14, munsell: '10P 5/4',    u_star: 22.92,  v_star: -18.65, u_prime: 0.23507, v_prime: 0.43307, L_star: 51.576, lab_c: [51.576, 22.100, -10.183],  srgb_hex: '#996D8D', in_gamut: true, delta_e_2000: 0.19, delta_h_deg: 0.34 },
  { id: '15', order_index: 15, munsell: '5P 5/4',     u_star: 11.20,  v_star: -24.61, u_prime: 0.21759, v_prime: 0.42419, L_star: 51.576, lab_c: [51.576, 16.250, -14.676],  srgb_hex: '#8B7294', in_gamut: true, delta_e_2000: 0.09, delta_h_deg: 0.20 },
]);

/** Tra nhanh theo id (P, '1'..'15'). */
export const D15_BY_ID = Object.freeze(
  D15_CAPS.reduce((acc, cap) => { acc[cap.id] = cap; return acc; }, {})
);

/**
 * Dải góc trục trên hệ (u', v') — góc α ∈ [-90°, +90°], v' hướng lên.
 * Duyệt theo PLAN-D15.md mục 4.2 / quyết định #4 của bác sĩ.
 */
export const D15_AXIS_BANDS = Object.freeze({
  protan: Object.freeze({ min: 1, max: 18, center: 9 }),
  deutan: Object.freeze({ min: -20, max: -1, center: -9 }),
  tritan: Object.freeze({ minAbs: 70, center: -87 }),
});

/** Ngưỡng lâm sàng (Vingrys & King-Smith 1988 + quyết định #3/#4). */
export const D15_THRESHOLDS = Object.freeze({
  cIndexAbnormal: 1.60,
  sIndexOriented: 1.80,
  rOriented: 0.55,
  majorCrossingsAbnormal: 2,
  minorCyclicDistance: 2,
  majorCyclicDistance: 3,
  // Major radius của một xếp đúng hoàn hảo (V&K BASIC: R2 = 9.234669).
  normalMajorRadius: 9.234669,
});

/**
 * 3 trục tham chiếu cho biểu đồ vòng (Lớp 3).
 * angleDeg là góc trong mặt phẳng màu (u' phải, v' lên); UI đổi sang
 * hướng màn hình bằng -angleDeg.
 */
export const D15_AXIS_REFERENCES = Object.freeze([
  Object.freeze({ id: 'protan', label: 'Protan', angleDeg: 9,  color: '#e74c3c' }),
  Object.freeze({ id: 'deutan', label: 'Deutan', angleDeg: -9, color: '#f39c12' }),
  Object.freeze({ id: 'tritan', label: 'Tritan', angleDeg: -87, color: '#2e86de' }),
]);

/** Thang 8 bậc xám quanh L* = 50 (bước hẹp, nền #777777). */
export const D15_LUMINANCE_STEPS = Object.freeze([
  Object.freeze({ L: 44, hex: '#696969' }),
  Object.freeze({ L: 46, hex: '#6E6E6E' }),
  Object.freeze({ L: 48, hex: '#737373' }),
  Object.freeze({ L: 50, hex: '#777777' }),
  Object.freeze({ L: 52, hex: '#7C7C7C' }),
  Object.freeze({ L: 54, hex: '#818181' }),
  Object.freeze({ L: 56, hex: '#868686' }),
  Object.freeze({ L: 58, hex: '#8B8B8B' }),
]);

/** Nhãn tiếng Việt cho phân loại. */
export const D15_CLASSIFICATION_LABELS = Object.freeze({
  normal_or_mild: 'Bình thường / lỗi nhẹ',
  protan: 'Rối loạn trục Protan (đỏ)',
  deutan: 'Rối loạn trục Deutan (lục)',
  tritan: 'Rối loạn trục Tritan (xanh–vàng)',
  nonspecific_or_mixed: 'Không đặc hiệu / hỗn hợp',
});
