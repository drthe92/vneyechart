/**
 * crosstalk.js — LCD/LED channel crosstalk compensation
 * ====================================================
 *
 * Barrier 4 (8-bit limit & crosstalk):
 * With red-green anaglyph or polarized glasses, display panels leak
 * energy between the red and green channels. The "pure red" subpixel
 * excites the green sensor slightly and vice-versa, which shifts the
 * perceived equilibrium of the duochrome test and corrupts Worth-4-dot
 * fusion responses.
 *
 * We model the displayed colour as a linear mix of the *intended*
 * primaries through a 2×2 crosstalk matrix M:
 *
 *     [Rd]   [1      kRG] [Ri]
 *     [Gd] = [kGR   1  ] [Gi]
 *
 * where kRG is how much red leaks into green and kGR vice-versa.
 * To display an intended (Ri, Gi) we solve the inverse and clamp.
 *
 * Defaults are conservative, display-agnostic starting points. Expose
 * `CROSSTALK` in the calibration modal so clinicians can tune per panel.
 */

// Crosstalk coefficients (0 = ideal panel, larger = worse leakage).
export const CROSSTALK = {
  kRG: 0.06, // red → green leakage
  kGR: 0.08, // green → red leakage
};

/** Key lưu màu kính đã hiệu chuẩn (khớp exam_session_manager.js). */
export const ANAGLYPH_STORAGE_KEY = 'vision_color_calibration';

export const DEFAULT_ANAGLYPH = Object.freeze({
  red: '#FF4D4D',
  cyan: '#4DFFFF',
  both: '#000000',
  bg: '#FFFFFF',
});

/**
 * Nạp màu kính Đỏ/Lục lam đã lưu vào window.__anaglyphColors + CSS vars.
 * Gọi sớm khi app khởi động (trước khi render bài test) để mọi module
 * dùng đúng màu đã hiệu chuẩn, kể cả sau F5. An toàn khi gọi nhiều lần.
 * @returns {{red:string, cyan:string, both:string, bg:string}}
 */
export function loadAnaglyphColors() {
  let red = DEFAULT_ANAGLYPH.red;
  let cyan = DEFAULT_ANAGLYPH.cyan;
  try {
    const raw = (typeof window !== 'undefined' && window.SettingsStore)
      ? window.SettingsStore.get(ANAGLYPH_STORAGE_KEY)
      : localStorage.getItem(ANAGLYPH_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (saved && typeof saved.red === 'string' && /^#[0-9a-f]{6}$/i.test(saved.red)) red = saved.red;
    if (saved && typeof saved.cyan === 'string' && /^#[0-9a-f]{6}$/i.test(saved.cyan)) cyan = saved.cyan;
  } catch (e) { /* dùng màu mặc định */ }

  const colors = {
    red,
    cyan,
    both: DEFAULT_ANAGLYPH.both,
    bg: DEFAULT_ANAGLYPH.bg,
  };
  try {
    window.__anaglyphColors = colors;
    document.documentElement.style.setProperty('--calibrated-red', red);
    document.documentElement.style.setProperty('--calibrated-cyan', cyan);
  } catch (e) { /* ignore */ }
  return colors;
}

/** sRGB 0–255 → linear light 0–1 */
function srgbToLinear(v) {
  const c = Math.max(0, Math.min(255, v)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** linear light 0–1 → sRGB 0–255 */
function linearToSrgb(v) {
  const c = Math.max(0, Math.min(1, v));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/**
 * Compensate an intended sRGB primary for panel crosstalk.
 *
 * Crosstalk (leakage between subpixels) is a physical, additive-light
 * phenomenon, so the inverse matrix must be solved in LINEAR light, not
 * directly on gamma-encoded sRGB values. Solving on sRGB (the old
 * behaviour) over/under-shoots the compensation, especially in mid-tones.
 *
 * @param {number} r  intended red   0–255
 * @param {number} g  intended green 0–255
 * @param {number} b  intended blue  0–255 (unchanged)
 * @param {{kRG:number,kGR:number}} [ct]
 * @param {{linear?:boolean}} [options] linear=false → legacy sRGB math
 * @returns {string}  compensated `#rrggbb`
 */
export function compensate(r, g, b, ct = CROSSTALK, options = {}) {
  const { linear = true } = options;
  const det = 1 - ct.kRG * ct.kGR;
  const cl255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const hx = (v) => cl255(v).toString(16).padStart(2, '0');

  if (!linear) {
    // Legacy path (kept for comparison / old presets).
    const rSrc = (r - ct.kRG * g) / det;
    const gSrc = (g - ct.kGR * r) / det;
    return `#${hx(rSrc)}${hx(gSrc)}${hx(b)}`;
  }

  const rLin = srgbToLinear(r);
  const gLin = srgbToLinear(g);
  const rSrc = (rLin - ct.kRG * gLin) / det;   // linear-light inverse
  const gSrc = (gLin - ct.kGR * rLin) / det;
  return `#${hx(linearToSrgb(rSrc))}${hx(linearToSrgb(gSrc))}${hx(b)}`;
}

// Compensated primaries (tunable via CROSSTALK above).
export const RED_BG_COMP   = compensate(255, 0, 0);
export const GREEN_BG_COMP = compensate(0, 255, 0);
export const WHITE_COMP    = compensate(255, 255, 255);
