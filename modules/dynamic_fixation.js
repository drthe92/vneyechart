/**
 * dynamic_fixation.js — Dynamic Fixation Target for Pediatric Ophthalmology
 *
 * Clinical module to attract central fixation in children, assisting
 * ophthalmologists in performing Cover Test (strabismus examination).
 *
 * State Machine Workflow:
 *   Phase 1: Pre-test Guide (Modal with instructions)
 *   Phase 2: Active Test (Zero distraction - only animated star)
 *   Phase 3: Post-test Grading (CSM: Central, Steady, Maintained) → Result page
 *
 * Features:
 *   - Black background (#000000) — giữ nguyên yêu cầu lâm sàng
 *   - Animated target at center (rotation + subtle scaling)
 *   - Physical size calculation using ccPxPerMm from localStorage
 *     (hình tổng thể 5×5 cm — user duyệt 20/12/2026)
 *   - 40 icon động vật ghép khối tự đổi + bíp mỗi 3 giây; mỗi hình xoay
 *     nửa vòng 9 giờ → 3 giờ trong 3 giây
 *   - Nút tắt tiếng (mute) cho tiếng bíp; icon vẫn tự đổi khi tắt tiếng
 *   - Space/Left-click: đổi icon + màu + beep (Phase 2)
 *   - Enter/Right-click/nút cảm ứng: transition to grading (Phase 2 → 3)
 *   - CSM grading with keyboard shortcuts (C, S, M)
 *   - Web Audio API for beep generation (no external files)
 *   - Kết quả: .vt-result-page + banner phiên khám + nút Lưu xanh lá
 *   - Proper cleanup() to prevent memory leaks (clear interval/listeners/audio)
 *
 * Module id = 'dynamic-fixation'
 */

import { renderNoSessionBanner, setSaveButtonState, isEditableKeyboardTarget, hasOpenModalOrMenu, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

const DYNAMIC_FIXATION_BG_COLOR = '#000000';

/** LocalStorage key for ccPxPerMm (must match calibration.js) */
const CC_PX_PER_MM_KEY = 'vision-therapy-cc-pxpermm';

/** LocalStorage key to hide guide */
const HIDE_GUIDE_KEY = 'hide-fixation-guide';

/**
 * Target physical size in cm (for fovea stimulation).
 * User duyệt 20/12/2026: hình tổng thể 5×5 cm.
 */
export const FIXATION_TARGET_SIZE_CM = 5;
export const FIXATION_TARGET_RANGE_CM = [5.0, 5.0];

/** Auto change icon + beep interval (ms) — mỗi hình 3 giây */
export const FIXATION_AUTO_INTERVAL_MS = 3000;

/** Phím tắt bật/tắt tiếng bíp (không trùng Space/Enter/C/S/M) */
export const FIXATION_MUTE_KEY = 't';

/** Fallback pixel size when calibration data is not available */
export const FIXATION_FALLBACK_SIZE_PX = 60;
const FALLBACK_SIZE_PX = FIXATION_FALLBACK_SIZE_PX;

/** Convert pxPerMm hiệu chuẩn → cỡ vật tiêu px (fallback khi chưa hiệu chuẩn). */
export function getFixationTargetPx(pxPerMm) {
  const ppm = Number(pxPerMm);
  if (!Number.isFinite(ppm) || ppm <= 0) return FALLBACK_SIZE_PX;
  return Math.round(FIXATION_TARGET_SIZE_CM * 10 * ppm);
}

/** Mốc thời gian ms (performance.now khi có, fallback Date.now). */
function nowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/** Định dạng số gọn cho SVG path. */
function svgNum(n) {
  return Number(n.toFixed(2));
}

/** Ellipse/circle path (cùng chiều kim đồng hồ để union nhiều mảnh không lỗ). */
function ellipsePath(cx, cy, rx, ry = rx) {
  return `M ${svgNum(cx - rx)} ${svgNum(cy)} ` +
    `a ${svgNum(rx)} ${svgNum(ry)} 0 1 1 ${svgNum(rx * 2)} 0 ` +
    `a ${svgNum(rx)} ${svgNum(ry)} 0 1 1 ${svgNum(-rx * 2)} 0 Z`;
}

/** Polygon path, tự đảo chiều để cùng chiều kim đồng hồ với ellipsePath. */
function polyPath(points) {
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  const pts = area < 0 ? points.slice().reverse() : points;
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${svgNum(p[0])} ${svgNum(p[1])}`).join(' ') + ' Z';
}

/** Sao/bờm nhiều cánh quanh tâm. */
function starPolyPath(cx, cy, outer, inner, corners, startAngle = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < corners * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = startAngle + (i * Math.PI) / corners;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return polyPath(pts);
}

function joinPaths(...parts) {
  return parts.join(' ');
}

/** Icon 1: con bướm (4 cánh + thân) — ghép khối ellipse. */
function buildButterflyPath(R) {
  return joinPaths(
    ellipsePath(-R * 0.40, -R * 0.24, R * 0.38, R * 0.30),
    ellipsePath(R * 0.40, -R * 0.24, R * 0.38, R * 0.30),
    ellipsePath(-R * 0.32, R * 0.36, R * 0.28, R * 0.24),
    ellipsePath(R * 0.32, R * 0.36, R * 0.28, R * 0.24),
    ellipsePath(0, R * 0.06, R * 0.15, R * 0.30)
  );
}

/** Icon 5: mèo con. */
function buildCatPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.12, R * 0.58, R * 0.50),
    polyPath([[-R * 0.58, -R * 0.18], [-R * 0.50, -R * 0.88], [-R * 0.10, -R * 0.42]]),
    polyPath([[R * 0.58, -R * 0.18], [R * 0.50, -R * 0.88], [R * 0.10, -R * 0.42]])
  );
}

/** Icon 6: chó con. */
function buildDogPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.55, R * 0.50),
    ellipsePath(-R * 0.62, R * 0.08, R * 0.20, R * 0.40),
    ellipsePath(R * 0.62, R * 0.08, R * 0.20, R * 0.40),
    ellipsePath(0, R * 0.40, R * 0.28, R * 0.20)
  );
}

/** Icon 7: thỏ con. */
function buildRabbitPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.28, R * 0.48, R * 0.45),
    ellipsePath(-R * 0.26, -R * 0.38, R * 0.18, R * 0.50),
    ellipsePath(R * 0.26, -R * 0.38, R * 0.18, R * 0.50)
  );
}

/** Icon 8: gấu con. */
function buildBearPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.56, R * 0.50),
    ellipsePath(-R * 0.46, -R * 0.42, R * 0.23, R * 0.23),
    ellipsePath(R * 0.46, -R * 0.42, R * 0.23, R * 0.23),
    ellipsePath(0, R * 0.28, R * 0.25, R * 0.18)
  );
}

/** Icon 9: sư tử. */
function buildLionPath(R) {
  return joinPaths(
    starPolyPath(0, R * 0.04, R * 0.88, R * 0.66, 12),
    ellipsePath(0, R * 0.04, R * 0.50, R * 0.50)
  );
}

/** Icon 10: gà con. */
function buildChickPath(R) {
  return joinPaths(
    ellipsePath(-R * 0.05, R * 0.18, R * 0.58, R * 0.52),
    ellipsePath(R * 0.22, -R * 0.26, R * 0.36, R * 0.34),
    polyPath([[R * 0.48, -R * 0.26], [R * 0.92, -R * 0.12], [R * 0.48, 0]]),
    ellipsePath(-R * 0.20, R * 0.22, R * 0.22, R * 0.28),
    polyPath([[-R * 0.02, -R * 0.54], [R * 0.08, -R * 0.88], [R * 0.20, -R * 0.56]])
  );
}

/** Icon 11: cá vàng. */
function buildFishPath(R) {
  return joinPaths(
    ellipsePath(-R * 0.08, R * 0.02, R * 0.62, R * 0.40),
    polyPath([[R * 0.38, R * 0.02], [R * 0.92, -R * 0.40], [R * 0.74, R * 0.02], [R * 0.92, R * 0.40]]),
    polyPath([[-R * 0.24, -R * 0.32], [-R * 0.02, -R * 0.86], [R * 0.16, -R * 0.34]]),
    polyPath([[-R * 0.20, R * 0.32], [-R * 0.02, R * 0.76], [R * 0.14, R * 0.32]])
  );
}

/** Icon 12: vịt con. */
function buildDuckPath(R) {
  return joinPaths(
    ellipsePath(-R * 0.08, R * 0.24, R * 0.62, R * 0.42),
    ellipsePath(R * 0.32, -R * 0.26, R * 0.32, R * 0.30),
    polyPath([[R * 0.54, -R * 0.26], [R * 0.92, -R * 0.18], [R * 0.56, -R * 0.02]]),
    polyPath([[-R * 0.64, R * 0.08], [-R * 0.92, -R * 0.12], [-R * 0.66, R * 0.34]]),
    ellipsePath(-R * 0.14, R * 0.22, R * 0.26, R * 0.20)
  );
}

/** Icon 13: heo con. */
function buildPigPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.06, R * 0.60, R * 0.52),
    polyPath([[-R * 0.52, -R * 0.26], [-R * 0.50, -R * 0.84], [-R * 0.10, -R * 0.46]]),
    polyPath([[R * 0.52, -R * 0.26], [R * 0.50, -R * 0.84], [R * 0.10, -R * 0.46]]),
    ellipsePath(0, R * 0.42, R * 0.32, R * 0.20)
  );
}

/** Icon 14: ếch xanh. */
function buildFrogPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.16, R * 0.68, R * 0.44),
    ellipsePath(-R * 0.40, -R * 0.40, R * 0.28, R * 0.28),
    ellipsePath(R * 0.40, -R * 0.40, R * 0.28, R * 0.28),
    ellipsePath(-R * 0.48, R * 0.58, R * 0.22, R * 0.12),
    ellipsePath(R * 0.48, R * 0.58, R * 0.22, R * 0.12)
  );
}

/** Icon 15: chim cánh cụt. */
function buildPenguinPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.46, R * 0.70),
    ellipsePath(-R * 0.52, R * 0.06, R * 0.16, R * 0.44),
    ellipsePath(R * 0.52, R * 0.06, R * 0.16, R * 0.44),
    ellipsePath(-R * 0.26, R * 0.80, R * 0.22, R * 0.12),
    ellipsePath(R * 0.26, R * 0.80, R * 0.22, R * 0.12),
    polyPath([[-R * 0.12, -R * 0.08], [R * 0.12, -R * 0.08], [0, R * 0.12]])
  );
}

/** Icon 16: rùa con. */
function buildTurtlePath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.58, R * 0.44),
    ellipsePath(R * 0.66, -R * 0.08, R * 0.24, R * 0.22),
    ellipsePath(-R * 0.34, R * 0.46, R * 0.18, R * 0.13),
    ellipsePath(R * 0.34, R * 0.46, R * 0.18, R * 0.13),
    ellipsePath(-R * 0.42, -R * 0.24, R * 0.16, R * 0.12),
    ellipsePath(R * 0.42, -R * 0.24, R * 0.16, R * 0.12),
    polyPath([[-R * 0.54, R * 0.18], [-R * 0.90, R * 0.30], [-R * 0.52, R * 0.36]])
  );
}

/** Icon 17: voi con. */
function buildElephantPath(R) {
  return joinPaths(
    ellipsePath(-R * 0.06, -R * 0.08, R * 0.48, R * 0.46),
    ellipsePath(-R * 0.58, -R * 0.08, R * 0.30, R * 0.44),
    ellipsePath(R * 0.46, -R * 0.10, R * 0.32, R * 0.46),
    polyPath([[-R * 0.18, R * 0.30], [R * 0.08, R * 0.30], [R * 0.16, R * 0.78], [-R * 0.02, R * 0.90], [-R * 0.14, R * 0.66]]),
    polyPath([[-R * 0.34, R * 0.30], [-R * 0.44, R * 0.70], [-R * 0.20, R * 0.34]])
  );
}

/** Icon 18: khỉ con. */
function buildMonkeyPath(R) {
  return joinPaths(
    ellipsePath(0, 0, R * 0.52, R * 0.54),
    ellipsePath(-R * 0.68, -R * 0.04, R * 0.24, R * 0.30),
    ellipsePath(R * 0.68, -R * 0.04, R * 0.24, R * 0.30),
    polyPath([[-R * 0.14, -R * 0.46], [0, -R * 0.88], [R * 0.14, -R * 0.46]]),
    ellipsePath(0, R * 0.28, R * 0.30, R * 0.20)
  );
}

/** Icon 19: bò sữa. */
function buildCowPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.10, R * 0.60, R * 0.48),
    ellipsePath(-R * 0.64, R * 0.02, R * 0.22, R * 0.14),
    ellipsePath(R * 0.64, R * 0.02, R * 0.22, R * 0.14),
    polyPath([[-R * 0.48, -R * 0.34], [-R * 0.70, -R * 0.84], [-R * 0.26, -R * 0.48]]),
    polyPath([[R * 0.48, -R * 0.34], [R * 0.70, -R * 0.84], [R * 0.26, -R * 0.48]]),
    ellipsePath(0, R * 0.42, R * 0.32, R * 0.20)
  );
}

/** Icon 20: ngựa. */
function buildHorsePath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.46, R * 0.52),
    polyPath([[-R * 0.28, -R * 0.40], [-R * 0.22, -R * 0.90], [-R * 0.04, -R * 0.46]]),
    polyPath([[R * 0.28, -R * 0.40], [R * 0.22, -R * 0.90], [R * 0.04, -R * 0.46]]),
    ellipsePath(0, -R * 0.46, R * 0.20, R * 0.34),
    ellipsePath(0, R * 0.46, R * 0.30, R * 0.22)
  );
}

/** Icon 21: cừu. */
function buildSheepPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.50, R * 0.44),
    ellipsePath(-R * 0.32, -R * 0.34, R * 0.30, R * 0.26),
    ellipsePath(R * 0.32, -R * 0.34, R * 0.30, R * 0.26),
    ellipsePath(-R * 0.40, R * 0.14, R * 0.26, R * 0.28),
    ellipsePath(R * 0.40, R * 0.14, R * 0.26, R * 0.28),
    ellipsePath(0, R * 0.36, R * 0.32, R * 0.34),
    ellipsePath(-R * 0.38, R * 0.04, R * 0.16, R * 0.10),
    ellipsePath(R * 0.38, R * 0.04, R * 0.16, R * 0.10)
  );
}

/** Icon 22: dê. */
function buildGoatPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.14, R * 0.50, R * 0.44),
    ellipsePath(-R * 0.52, R * 0.06, R * 0.18, R * 0.12),
    ellipsePath(R * 0.52, R * 0.06, R * 0.18, R * 0.12),
    polyPath([[-R * 0.24, -R * 0.28], [-R * 0.46, -R * 0.72], [-R * 0.16, -R * 0.90], [-R * 0.04, -R * 0.48]]),
    polyPath([[R * 0.24, -R * 0.28], [R * 0.46, -R * 0.72], [R * 0.16, -R * 0.90], [R * 0.04, -R * 0.48]]),
    polyPath([[-R * 0.12, R * 0.50], [R * 0.12, R * 0.50], [0, R * 0.90]])
  );
}

/** Icon 23: chuột. */
function buildMousePath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.18, R * 0.46, R * 0.42),
    ellipsePath(-R * 0.40, -R * 0.34, R * 0.30, R * 0.30),
    ellipsePath(R * 0.40, -R * 0.34, R * 0.30, R * 0.30),
    ellipsePath(0, R * 0.46, R * 0.16, R * 0.12),
    polyPath([[R * 0.40, R * 0.24], [R * 0.86, R * 0.38], [R * 0.92, R * 0.70], [R * 0.70, R * 0.50], [R * 0.36, R * 0.42]])
  );
}

/** Icon 24: sóc. */
function buildSquirrelPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.14, R * 0.40, R * 0.50),
    ellipsePath(R * 0.56, R * 0.10, R * 0.32, R * 0.58),
    polyPath([[-R * 0.24, -R * 0.38], [-R * 0.18, -R * 0.78], [-R * 0.02, -R * 0.46]]),
    polyPath([[R * 0.24, -R * 0.38], [R * 0.18, -R * 0.78], [R * 0.02, -R * 0.46]]),
    ellipsePath(-R * 0.22, R * 0.44, R * 0.16, R * 0.12),
    ellipsePath(R * 0.22, R * 0.44, R * 0.16, R * 0.12)
  );
}

/** Icon 25: cáo. */
function buildFoxPath(R) {
  return joinPaths(
    polyPath([[0, -R * 0.58], [R * 0.58, 0], [0, R * 0.56], [-R * 0.58, 0]]),
    polyPath([[-R * 0.52, -R * 0.18], [-R * 0.42, -R * 0.86], [-R * 0.06, -R * 0.42]]),
    polyPath([[R * 0.52, -R * 0.18], [R * 0.42, -R * 0.86], [R * 0.06, -R * 0.42]]),
    ellipsePath(0, R * 0.28, R * 0.26, R * 0.16)
  );
}

/** Icon 26: chó sói. */
function buildWolfPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.52, R * 0.48),
    polyPath([[-R * 0.54, -R * 0.16], [-R * 0.48, -R * 0.90], [-R * 0.10, -R * 0.48]]),
    polyPath([[R * 0.54, -R * 0.16], [R * 0.48, -R * 0.90], [R * 0.10, -R * 0.48]]),
    ellipsePath(-R * 0.44, R * 0.32, R * 0.22, R * 0.20),
    ellipsePath(R * 0.44, R * 0.32, R * 0.22, R * 0.20),
    ellipsePath(0, R * 0.36, R * 0.28, R * 0.20)
  );
}

/** Icon 27: hươu. */
function buildDeerPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.14, R * 0.42, R * 0.46),
    ellipsePath(-R * 0.50, R * 0.12, R * 0.22, R * 0.12),
    ellipsePath(R * 0.50, R * 0.12, R * 0.22, R * 0.12),
    polyPath([[-R * 0.20, -R * 0.28], [-R * 0.34, -R * 0.78], [-R * 0.20, -R * 0.74], [-R * 0.10, -R * 0.36]]),
    polyPath([[-R * 0.34, -R * 0.78], [-R * 0.64, -R * 0.86], [-R * 0.58, -R * 0.64], [-R * 0.32, -R * 0.60]]),
    polyPath([[R * 0.20, -R * 0.28], [R * 0.34, -R * 0.78], [R * 0.20, -R * 0.74], [R * 0.10, -R * 0.36]]),
    polyPath([[R * 0.34, -R * 0.78], [R * 0.64, -R * 0.86], [R * 0.58, -R * 0.64], [R * 0.32, -R * 0.60]]),
    ellipsePath(0, R * 0.44, R * 0.26, R * 0.18)
  );
}

/** Icon 28: hươu cao cổ. */
function buildGiraffePath(R) {
  return joinPaths(
    polyPath([[-R * 0.22, R * 0.34], [R * 0.22, R * 0.34], [R * 0.16, -R * 0.28], [-R * 0.16, -R * 0.28]]),
    ellipsePath(0, -R * 0.42, R * 0.34, R * 0.28),
    ellipsePath(-R * 0.14, -R * 0.72, R * 0.08, R * 0.16),
    ellipsePath(R * 0.14, -R * 0.72, R * 0.08, R * 0.16),
    ellipsePath(-R * 0.42, -R * 0.36, R * 0.18, R * 0.10),
    ellipsePath(R * 0.42, -R * 0.36, R * 0.18, R * 0.10),
    ellipsePath(0, -R * 0.24, R * 0.22, R * 0.15)
  );
}

/** Icon 29: ngựa vằn. */
function buildZebraPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.10, R * 0.44, R * 0.44),
    polyPath([[-R * 0.24, R * 0.42], [R * 0.24, R * 0.42], [R * 0.34, R * 0.86], [-R * 0.34, R * 0.86]]),
    polyPath([[-R * 0.14, -R * 0.30], [R * 0.14, -R * 0.30], [R * 0.10, -R * 0.72], [0, -R * 0.90], [-R * 0.10, -R * 0.72]]),
    polyPath([[-R * 0.40, -R * 0.24], [-R * 0.46, -R * 0.72], [-R * 0.18, -R * 0.46]]),
    polyPath([[R * 0.40, -R * 0.24], [R * 0.46, -R * 0.72], [R * 0.18, -R * 0.46]]),
    ellipsePath(0, R * 0.34, R * 0.28, R * 0.18)
  );
}

/** Icon 30: lạc đà. */
function buildCamelPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.28, R * 0.62, R * 0.28),
    ellipsePath(-R * 0.24, -R * 0.04, R * 0.22, R * 0.34),
    ellipsePath(R * 0.24, -R * 0.04, R * 0.22, R * 0.34),
    ellipsePath(-R * 0.60, -R * 0.24, R * 0.24, R * 0.22),
    ellipsePath(-R * 0.64, -R * 0.52, R * 0.10, R * 0.14),
    ellipsePath(-R * 0.36, R * 0.68, R * 0.12, R * 0.20),
    ellipsePath(R * 0.36, R * 0.68, R * 0.12, R * 0.20)
  );
}

/** Icon 31: hà mã. */
function buildHippoPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.10, R * 0.62, R * 0.52),
    ellipsePath(-R * 0.46, -R * 0.40, R * 0.18, R * 0.18),
    ellipsePath(R * 0.46, -R * 0.40, R * 0.18, R * 0.18),
    ellipsePath(0, R * 0.44, R * 0.50, R * 0.28),
    ellipsePath(-R * 0.18, R * 0.42, R * 0.10, R * 0.07),
    ellipsePath(R * 0.18, R * 0.42, R * 0.10, R * 0.07)
  );
}

/** Icon 32: tê giác. */
function buildRhinoPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.52, R * 0.46),
    polyPath([[-R * 0.20, -R * 0.32], [R * 0.20, -R * 0.32], [0, -R * 0.94]]),
    polyPath([[-R * 0.44, -R * 0.26], [-R * 0.46, -R * 0.80], [-R * 0.14, -R * 0.44]]),
    polyPath([[R * 0.44, -R * 0.26], [R * 0.46, -R * 0.80], [R * 0.14, -R * 0.44]]),
    ellipsePath(0, R * 0.40, R * 0.34, R * 0.20)
  );
}

/** Icon 33: gấu trúc. */
function buildPandaPath(R) {
  return joinPaths(
    ellipsePath(0, 0, R * 0.60, R * 0.54),
    ellipsePath(-R * 0.48, -R * 0.42, R * 0.24, R * 0.24),
    ellipsePath(R * 0.48, -R * 0.42, R * 0.24, R * 0.24),
    ellipsePath(-R * 0.24, -R * 0.02, R * 0.17, R * 0.23),
    ellipsePath(R * 0.24, -R * 0.02, R * 0.17, R * 0.23),
    ellipsePath(0, R * 0.34, R * 0.28, R * 0.20)
  );
}

/** Icon 34: gấu túi koala. */
function buildKoalaPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.06, R * 0.52, R * 0.50),
    ellipsePath(-R * 0.52, -R * 0.30, R * 0.34, R * 0.36),
    ellipsePath(R * 0.52, -R * 0.30, R * 0.34, R * 0.36),
    ellipsePath(0, R * 0.18, R * 0.24, R * 0.34),
    ellipsePath(0, R * 0.42, R * 0.16, R * 0.10)
  );
}

/** Icon 35: chuột túi kangaroo. */
function buildKangarooPath(R) {
  return joinPaths(
    ellipsePath(0, -R * 0.10, R * 0.42, R * 0.40),
    ellipsePath(-R * 0.30, -R * 0.52, R * 0.16, R * 0.36),
    ellipsePath(R * 0.30, -R * 0.52, R * 0.16, R * 0.36),
    ellipsePath(0, R * 0.22, R * 0.30, R * 0.20),
    ellipsePath(0, R * 0.62, R * 0.42, R * 0.26),
    polyPath([[-R * 0.34, R * 0.48], [-R * 0.84, R * 0.70], [-R * 0.66, R * 0.40], [-R * 0.34, R * 0.34]]),
    ellipsePath(-R * 0.24, R * 0.84, R * 0.16, R * 0.10),
    ellipsePath(R * 0.24, R * 0.84, R * 0.16, R * 0.10)
  );
}

/** Icon 36: nhím. */
function buildHedgehogPath(R) {
  return joinPaths(
    starPolyPath(0, -R * 0.02, R * 0.86, R * 0.58, 16),
    ellipsePath(0, R * 0.28, R * 0.46, R * 0.38),
    ellipsePath(0, R * 0.44, R * 0.30, R * 0.20),
    ellipsePath(0, R * 0.54, R * 0.12, R * 0.09)
  );
}

/** Icon 37: dơi. */
function buildBatPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.22, R * 0.36),
    polyPath([[-R * 0.10, -R * 0.10], [-R * 0.78, -R * 0.42], [-R * 0.88, 0], [-R * 0.60, R * 0.08], [-R * 0.72, R * 0.40], [-R * 0.34, R * 0.26], [-R * 0.08, R * 0.38]]),
    polyPath([[R * 0.10, -R * 0.10], [R * 0.78, -R * 0.42], [R * 0.88, 0], [R * 0.60, R * 0.08], [R * 0.72, R * 0.40], [R * 0.34, R * 0.26], [R * 0.08, R * 0.38]]),
    polyPath([[-R * 0.20, -R * 0.24], [-R * 0.26, -R * 0.62], [-R * 0.06, -R * 0.38]]),
    polyPath([[R * 0.20, -R * 0.24], [R * 0.26, -R * 0.62], [R * 0.06, -R * 0.38]])
  );
}

/** Icon 38: cú mèo. */
function buildOwlPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.12, R * 0.50, R * 0.54),
    ellipsePath(-R * 0.22, -R * 0.14, R * 0.20, R * 0.20),
    ellipsePath(R * 0.22, -R * 0.14, R * 0.20, R * 0.20),
    polyPath([[-R * 0.42, -R * 0.32], [-R * 0.48, -R * 0.80], [-R * 0.18, -R * 0.48]]),
    polyPath([[R * 0.42, -R * 0.32], [R * 0.48, -R * 0.80], [R * 0.18, -R * 0.48]]),
    polyPath([[-R * 0.10, R * 0.04], [R * 0.10, R * 0.04], [0, R * 0.28]]),
    ellipsePath(-R * 0.50, R * 0.26, R * 0.16, R * 0.32),
    ellipsePath(R * 0.50, R * 0.26, R * 0.16, R * 0.32)
  );
}

/** Icon 39: vẹt. */
function buildParrotPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.44, R * 0.52),
    polyPath([[R * 0.28, -R * 0.08], [R * 0.82, R * 0.06], [R * 0.38, R * 0.26]]),
    polyPath([[-R * 0.22, -R * 0.38], [-R * 0.30, -R * 0.82], [-R * 0.06, -R * 0.58], [R * 0.04, -R * 0.88], [R * 0.16, -R * 0.56], [R * 0.30, -R * 0.72], [R * 0.24, -R * 0.34]]),
    ellipsePath(-R * 0.22, R * 0.24, R * 0.26, R * 0.32),
    polyPath([[R * 0.08, R * 0.48], [R * 0.32, R * 0.48], [R * 0.44, R * 0.90], [R * 0.14, R * 0.82]])
  );
}

/** Icon 40: gà trống. */
function buildRoosterPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.16, R * 0.44, R * 0.48),
    starPolyPath(0, -R * 0.50, R * 0.30, R * 0.18, 5),
    polyPath([[R * 0.28, R * 0.02], [R * 0.82, R * 0.14], [R * 0.32, R * 0.30]]),
    ellipsePath(R * 0.14, R * 0.44, R * 0.16, R * 0.16),
    polyPath([[-R * 0.32, R * 0.18], [-R * 0.86, -R * 0.26], [-R * 0.70, R * 0.14], [-R * 0.86, R * 0.48], [-R * 0.34, R * 0.42]])
  );
}

/** Icon 41: thiên nga. */
function buildSwanPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.30, R * 0.54, R * 0.32),
    polyPath([[-R * 0.38, R * 0.08], [-R * 0.50, -R * 0.30], [-R * 0.42, -R * 0.66], [-R * 0.16, -R * 0.80], [-R * 0.06, -R * 0.64], [-R * 0.24, -R * 0.42], [-R * 0.10, -R * 0.12], [-R * 0.04, R * 0.14]]),
    ellipsePath(-R * 0.22, -R * 0.68, R * 0.22, R * 0.20),
    polyPath([[-R * 0.40, -R * 0.70], [-R * 0.82, -R * 0.60], [-R * 0.44, -R * 0.50]]),
    ellipsePath(R * 0.10, R * 0.26, R * 0.32, R * 0.22)
  );
}

/** Icon 42: cá heo. */
function buildDolphinPath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.04, R * 0.62, R * 0.32),
    polyPath([[R * 0.48, R * 0.02], [R * 0.92, R * 0.16], [R * 0.46, R * 0.24]]),
    polyPath([[-R * 0.08, -R * 0.26], [R * 0.08, -R * 0.78], [R * 0.24, -R * 0.24]]),
    polyPath([[-R * 0.54, 0], [-R * 0.90, -R * 0.34], [-R * 0.82, -R * 0.02], [-R * 0.92, R * 0.36], [-R * 0.52, R * 0.16]]),
    ellipsePath(R * 0.06, R * 0.28, R * 0.22, R * 0.12)
  );
}

/** Icon 43: cá voi. */
function buildWhalePath(R) {
  return joinPaths(
    ellipsePath(0, R * 0.08, R * 0.66, R * 0.40),
    polyPath([[-R * 0.56, R * 0.06], [-R * 0.90, -R * 0.32], [-R * 0.82, R * 0.02], [-R * 0.90, R * 0.38], [-R * 0.56, R * 0.18]]),
    polyPath([[-R * 0.12, -R * 0.30], [-R * 0.30, -R * 0.80], [-R * 0.04, -R * 0.46]]),
    polyPath([[R * 0.12, -R * 0.30], [R * 0.30, -R * 0.80], [R * 0.04, -R * 0.46]]),
    polyPath([[-R * 0.06, -R * 0.34], [0, -R * 0.84], [R * 0.06, -R * 0.34]]),
    ellipsePath(R * 0.16, R * 0.36, R * 0.24, R * 0.12)
  );
}

/** Các kiểu icon động vật ghép khối — dùng chung 1 path SVG, đổi mỗi 3 giây. */
export const FIXATION_TARGET_ICONS = [
  { id: 'butterfly', build: buildButterflyPath },
  { id: 'cat', build: buildCatPath },
  { id: 'dog', build: buildDogPath },
  { id: 'rabbit', build: buildRabbitPath },
  { id: 'bear', build: buildBearPath },
  { id: 'lion', build: buildLionPath },
  { id: 'chick', build: buildChickPath },
  { id: 'fish', build: buildFishPath },
  { id: 'duck', build: buildDuckPath },
  { id: 'pig', build: buildPigPath },
  { id: 'frog', build: buildFrogPath },
  { id: 'penguin', build: buildPenguinPath },
  { id: 'turtle', build: buildTurtlePath },
  { id: 'elephant', build: buildElephantPath },
  { id: 'monkey', build: buildMonkeyPath },
  { id: 'cow', build: buildCowPath },
  { id: 'horse', build: buildHorsePath },
  { id: 'sheep', build: buildSheepPath },
  { id: 'goat', build: buildGoatPath },
  { id: 'mouse', build: buildMousePath },
  { id: 'squirrel', build: buildSquirrelPath },
  { id: 'fox', build: buildFoxPath },
  { id: 'wolf', build: buildWolfPath },
  { id: 'deer', build: buildDeerPath },
  { id: 'giraffe', build: buildGiraffePath },
  { id: 'zebra', build: buildZebraPath },
  { id: 'camel', build: buildCamelPath },
  { id: 'hippo', build: buildHippoPath },
  { id: 'rhino', build: buildRhinoPath },
  { id: 'panda', build: buildPandaPath },
  { id: 'koala', build: buildKoalaPath },
  { id: 'kangaroo', build: buildKangarooPath },
  { id: 'hedgehog', build: buildHedgehogPath },
  { id: 'bat', build: buildBatPath },
  { id: 'owl', build: buildOwlPath },
  { id: 'parrot', build: buildParrotPath },
  { id: 'rooster', build: buildRoosterPath },
  { id: 'swan', build: buildSwanPath },
  { id: 'dolphin', build: buildDolphinPath },
  { id: 'whale', build: buildWhalePath },
];

/** Xoay nửa vòng 9 giờ → 3 giờ trong 3 giây cho mỗi hình. */
const ROTATION_START_DEG = -180;
const ROTATION_SWEEP_DEG = 180;
const ROTATION_PERIOD_MS = FIXATION_AUTO_INTERVAL_MS;

/** Available colors for random selection */
const TARGET_COLORS = ['#FF0000', '#FFFF00', '#0000FF']; // Red, Yellow, Blue

const SAVE_LABEL = 'Lưu kết quả';

// ================================================================
//  Dynamic Fixation Module
// ================================================================

const dynamicFixation = {
  id: 'dynamic-fixation',
  label: 'Định thị Nhi khoa',

  /** Flag to indicate this module uses custom controls and needs UniversalInput suspended */
  customControls: true,

  /**
   * Pre-B9 B1 #6: S trong Phase 2/3 chấm điểm CSM là phím Steady (không lưu).
   * Chỉ khi đã sang màn kết quả (có nút dfx-result-save-btn) S mới lưu kết quả.
   */
  ownsSaveShortcut() {
    return !document.getElementById('dfx-result-save-btn');
  },

  /** Steps array (required by framework) */
  steps: ['fixation'],

  // ===== State Machine =====
  _currentPhase: 1, // 1: Guide, 2: Test, 3: Grading / Result

  // ===== DOM References =====
  _guideOverlay: null,
  _gradingHUD: null,

  // ===== SVG/Canvas References =====
  _svg: null,
  _star: null,
  _starGroup: null,
  _svgNS: 'http://www.w3.org/2000/svg',

  // ===== Animation State =====
  _rotation: -180,
  _iconPhaseStart: 0,
  _animFrameId: null,
  _canvasWidth: 0,
  _canvasHeight: 0,
  _targetSizePx: FALLBACK_SIZE_PX,

  // ===== Auto-cycle / Mute =====
  _autoTimerId: null,
  _muted: false,
  _muteBtn: null,

  // ===== Audio =====
  _audioContext: null,

  // ===== Event Handlers (for cleanup) =====
  _boundKeydown: null,
  _boundClick: null,
  _boundContextMenu: null,
  _boundResize: null,
  _sessionStartedHandler: null,
  _sessionEndedHandler: null,

  // ===== Grading / Save State =====
  _csmGrades: {
    central: true,
    steady: true,
    maintained: true,
  },
  _saved: false,
  _payload: null,

  // ===== Icon / Color State =====
  _iconIndex: 0,
  _colorIndex: 0,

  /**
   * Main render entry point.
   * Called by main.js when the test is selected.
   * @param {number} idx - Step index (unused, single-screen module)
   */
  render(idx) {
    try {
      this._stopAutoCycle();
      this._saved = false;
      this._payload = null;
      this._csmGrades = { central: true, steady: true, maintained: true };
      this._iconIndex = 0;
      this._colorIndex = 0;
      this._rotation = ROTATION_START_DEG;
      this._iconPhaseStart = 0;
      this._calculateTargetSize();
      this._initAudioContext();
      this._bindSessionWatcher();
      this._checkGuideAndStart();
    } catch (e) {
      console.error('[DynamicFixation] Error in render():', e);
    }
  },

  /**
   * Theo dõi sự kiện mở/đóng phiên khám để cập nhật banner/nút Lưu và
   * dừng tự đổi vật tiêu + bíp khi đóng phiên.
   * @private
   */
  _bindSessionWatcher() {
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSessionUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
    if (!this._sessionEndedHandler) {
      this._sessionEndedHandler = () => this._handleSessionEnded();
      document.addEventListener('exam:session-ended', this._sessionEndedHandler);
    }
  },

  /**
   * Đóng phiên khám: dừng interval tự đổi icon/bíp ngay lập tức.
   * @private
   */
  _handleSessionEnded() {
    this._stopAutoCycle();
  },

  /**
   * Check if guide should be shown, then start appropriate phase.
   * @private
   */
  _checkGuideAndStart() {
    const hideGuide = localStorage.getItem(HIDE_GUIDE_KEY) === 'true';

    if (hideGuide) {
      this._startPhase2();
    } else {
      this._startPhase1();
    }
  },

  // ================================================================
  //  Phase 1: Pre-test Guide
  // ================================================================

  /**
   * Start Phase 1: Show guide modal.
   * @private
   */
  _startPhase1() {
    this._currentPhase = 1;

    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    // Create overlay/modal
    this._guideOverlay = document.createElement('div');
    this._guideOverlay.className = 'dfx-guide';
    this._guideOverlay.innerHTML = `
      <div class="dfx-guide__card" data-test="dfx-guide">
        <h2 class="dfx-guide__title">Khám Định thị &amp; Vi lác (Cover Test)</h2>
        <div class="dfx-guide__body">
          <p><strong>Hướng dẫn:</strong></p>
          <ul class="dfx-guide__list">
            <li>Vật tiêu 5×5 cm, đổi icon động vật ngẫu nhiên và phát tiếng bíp mỗi 3 giây; icon xoay nửa vòng 9→3 giờ trong 3 giây; nút <strong>Tắt tiếng (T)</strong> ở góc dưới phải.</li>
            <li>Nhấn <strong>Space</strong> hoặc <strong>chạm/click</strong> để đổi icon/màu và phát âm thanh.</li>
            <li>Nhấn <strong>Enter</strong>, <strong>chuột phải</strong> hoặc nút <strong>Kết thúc</strong> ở góc dưới phải để chấm điểm.</li>
            <li>Chấm <strong>C</strong>entral · <strong>S</strong>teady · <strong>M</strong>aintained theo quan sát định thị.</li>
          </ul>
        </div>
        <label class="dfx-guide__check" for="hide-guide-checkbox">
          <input type="checkbox" id="hide-guide-checkbox">
          <span>Không hiển thị lại</span>
        </label>
        <div class="dfx-guide__actions">
          <button type="button" id="start-test-btn" class="vt-btn vt-btn--primary"
            data-test="dfx-start-btn">Bắt đầu Test</button>
        </div>
      </div>
    `;

    board.appendChild(this._guideOverlay);

    // Bind events for Phase 1
    const startBtn = document.getElementById('start-test-btn');
    const hideCheckbox = document.getElementById('hide-guide-checkbox');

    if (startBtn) {
      startBtn.addEventListener('click', () => {
        // Save preference if checked
        if (hideCheckbox && hideCheckbox.checked) {
          localStorage.setItem(HIDE_GUIDE_KEY, 'true');
        }
        this._startPhase2();
      });
    }
  },

  // ================================================================
  //  Phase 2: Active Test (Zero Distraction)
  // ================================================================

  /**
   * Start Phase 2: Active test with zero UI distraction.
   * @private
   */
  _startPhase2() {
    this._currentPhase = 2;
    this._guideOverlay = null;
    this._stopAutoCycle();

    const board = document.getElementById('display-board');
    if (!board) return;

    // Clear everything - ZERO distraction
    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    // Create SVG container
    this._svg = document.createElementNS(this._svgNS, 'svg');
    this._svg.setAttribute('width', '100%');
    this._svg.setAttribute('height', '100%');
    this._svg.setAttribute('class', 'dfx-stage-svg');

    board.appendChild(this._svg);

    // Nút cảm ứng kết thúc (không chỉ Enter/chuột phải) — ≥ 44px.
    const finishBtn = document.createElement('button');
    finishBtn.type = 'button';
    finishBtn.className = 'vt-btn dfx-finish-btn';
    finishBtn.dataset.test = 'dfx-finish-btn';
    finishBtn.textContent = 'Kết thúc';
    finishBtn.setAttribute('aria-label', 'Kết thúc test và chấm điểm định thị');
    finishBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._startPhase3();
    });
    board.appendChild(finishBtn);

    // Nút tắt/bật tiếng bíp — ≥ 44px, không chặn thao tác vùng đo.
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'vt-btn dfx-mute-btn';
    muteBtn.dataset.test = 'dfx-mute-btn';
    muteBtn.setAttribute('aria-pressed', String(!!this._muted));
    muteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._setMuted(!this._muted);
    });
    this._muteBtn = muteBtn;
    board.appendChild(muteBtn);
    this._syncMuteButton();

    // Link hướng dẫn dịu mắt ở góc dưới phải (không kích hoạt đổi vật tiêu).
    const docsWrap = document.createElement('div');
    docsWrap.innerHTML = renderVtDocsLink({
      href: VT_DOCS_HREF.dynamicFixation,
      testId: 'dfx-stage-doc-link',
      className: 'dfx-stage-docs',
    });
    const stageDocLink = docsWrap.firstElementChild;
    if (stageDocLink) {
      stageDocLink.addEventListener('click', (e) => e.stopPropagation());
      board.appendChild(stageDocLink);
    }

    this._updateDimensions();
    this._createSVGTarget();
    this._bindPhase2Events();
    this._startAnimation();
    this._startAutoCycle();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Bind events for Phase 2 (Space/Click for color, Enter/Right-click for grading).
   * @private
   */
  _bindPhase2Events() {
    // Remove any existing listeners first
    this._unbindAllEvents();

    // Keydown: Space = change target, Enter = go to grading, T = mute/unmute
    this._boundKeydown = (e) => this._handlePhase2Keydown(e);

    // Click: left click = change target
    this._boundClick = (e) => {
      e.preventDefault();
      this._changeTarget();
      this._restartAutoCycle();
    };

    // Right-click: contextmenu = go to grading (with preventDefault)
    this._boundContextMenu = (e) => {
      e.preventDefault();
      this._startPhase3();
    };

    // Resize handler
    this._boundResize = () => {
      this._updateDimensions();
      this._updateStarPosition();
    };

    document.addEventListener('keydown', this._boundKeydown);
    if (this._svg) {
      this._svg.addEventListener('click', this._boundClick);
      this._svg.addEventListener('contextmenu', this._boundContextMenu);
    }
    window.addEventListener('resize', this._boundResize);
  },

  /**
   * Xử lý phím Phase 2: Space đổi vật tiêu, Enter sang chấm điểm,
   * T bật/tắt tiếng bíp (không trùng C/S/M của Phase 3 hay S lưu).
   * @private
   */
  _handlePhase2Keydown(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (isEditableKeyboardTarget(e.target) || hasOpenModalOrMenu()) return;
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      this._changeTarget();
      this._restartAutoCycle();
    } else if (e.code === 'Enter') {
      e.preventDefault();
      this._startPhase3();
    } else if (String(e.key || '').toLowerCase() === FIXATION_MUTE_KEY) {
      e.preventDefault();
      this._setMuted(!this._muted);
    }
  },

  /**
   * Unbind all event listeners.
   * @private
   */
  _unbindAllEvents() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
    if (this._boundClick && this._svg) {
      this._svg.removeEventListener('click', this._boundClick);
      this._boundClick = null;
    }
    if (this._boundContextMenu && this._svg) {
      this._svg.removeEventListener('contextmenu', this._boundContextMenu);
      this._boundContextMenu = null;
    }
    if (this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
      this._boundResize = null;
    }
  },

  // ================================================================
  //  Phase 3: Post-test Grading (CSM)
  // ================================================================

  /**
   * Start Phase 3: Show CSM grading HUD.
   * @private
   */
  _startPhase3() {
    if (this._currentPhase === 3) return;
    this._currentPhase = 3;

    // Stop auto icon/beep cycle immediately
    this._stopAutoCycle();

    // Stop animation
    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }

    // Unbind Phase 2 events
    this._unbindAllEvents();
    this._muteBtn = null;

    const board = document.getElementById('display-board');
    if (!board) return;

    // Clear board
    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';
    this._svg = null;
    this._star = null;
    this._starGroup = null;

    this._gradingHUD = document.createElement('div');
    this._gradingHUD.className = 'dfx-grading';
    this._gradingHUD.dataset.test = 'dfx-grading';
    this._gradingHUD.innerHTML = `
      <h2 class="dfx-grading__title">Chấm điểm Định thị (CSM)</h2>
      <div id="csm-grades" class="dfx-csm">
        <button type="button" class="dfx-csm__item" data-criterion="central" aria-pressed="true">
          <span class="dfx-csm__label"><strong>C</strong>entral (Trung tâm)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
        <button type="button" class="dfx-csm__item" data-criterion="steady" aria-pressed="true">
          <span class="dfx-csm__label"><strong>S</strong>teady (Vững)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
        <button type="button" class="dfx-csm__item" data-criterion="maintained" aria-pressed="true">
          <span class="dfx-csm__label"><strong>M</strong>aintained (Duy trì)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
      </div>
      <p class="dfx-grading__hint">Nhấn phím <strong>C</strong>, <strong>S</strong>, <strong>M</strong> hoặc chạm để bật/tắt</p>
      <div class="dfx-grading__banner">
        ${renderNoSessionBanner({
          bannerId: 'dfx-no-session',
          startButtonId: 'dfx-start-exam-btn',
          startButtonTestId: 'dfx-start-exam-btn',
          hidden: !!window.__currentExam,
        })}
      </div>
      <p id="dfx-grading-status" class="dfx-status" role="status"></p>
      <div class="dfx-grading__actions">
        <button type="button" id="save-grading-btn" class="vt-btn vt-btn--save"
          data-test="dfx-save-grading">
          <span data-vt-save-label>${SAVE_LABEL}</span>
        </button>
      </div>
    `;

    board.appendChild(this._gradingHUD);

    // Bind grading events
    this._bindPhase3Events();
    this._updateSessionUI();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Bind events for Phase 3 (CSM grading).
   * @private
   */
  _bindPhase3Events() {
    // Gỡ listener phase 2 (nếu còn) trước khi gán handler phase 3 —
    // tránh rò keydown cũ làm Space/Enter kích hoạt nhầm ở bài khác.
    this._unbindAllEvents();

    // Click on CSM items to toggle
    const csmItems = this._gradingHUD
      ? this._gradingHUD.querySelectorAll('.dfx-csm__item')
      : [];
    csmItems.forEach((item) => {
      item.addEventListener('click', () => {
        const criterion = item.dataset.criterion;
        this._toggleCSMGrade(criterion);
      });
    });

    // Keyboard shortcuts: C, S, M to toggle, Enter to save
    this._boundKeydown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (isEditableKeyboardTarget(e.target)) return;
      if (hasOpenModalOrMenu()) return;
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        this._toggleCSMGrade('central');
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this._toggleCSMGrade('steady');
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        this._toggleCSMGrade('maintained');
      } else if (e.code === 'Enter') {
        e.preventDefault();
        this._saveAndComplete();
      }
    };

    // Save button
    const saveBtn = document.getElementById('save-grading-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveAndComplete());
    }

    const startExamBtn = document.getElementById('dfx-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    document.addEventListener('keydown', this._boundKeydown);
  },

  /**
   * Toggle CSM grade criterion.
   * @param {string} criterion - 'central', 'steady', or 'maintained'
   * @private
   */
  _toggleCSMGrade(criterion) {
    this._csmGrades[criterion] = !this._csmGrades[criterion];

    const item = this._gradingHUD
      ? this._gradingHUD.querySelector(`[data-criterion="${criterion}"]`)
      : document.querySelector(`.dfx-csm__item[data-criterion="${criterion}"]`);
    if (item) {
      const on = this._csmGrades[criterion];
      const status = item.querySelector('.dfx-csm__status');
      item.setAttribute('aria-pressed', String(on));
      if (status) status.textContent = on ? '✓' : '✗';
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Nhãn CSM dạng chuẩn, chỉ để hiển thị (không đổi cách chấm điểm).
   * @returns {string}
   * @private
   */
  _csmLabel() {
    const mark = (key) => (this._csmGrades[key] ? '+' : '−');
    return `C${mark('central')}S${mark('steady')}M${mark('maintained')}`;
  },

  /**
   * Payload gửi EMR — khớp B7 (test_type 'Dynamic Fixation Stability' +
   * testId 'dynamic-fixation'); chỉ giữ clinical_metrics (reader cũ vẫn
   * fallback được grades/summary từ dữ liệu lịch sử đã lưu).
   * @returns {Object}
   * @private
   */
  _buildPayload() {
    return {
      testId: this.id,
      test_type: 'Dynamic Fixation Stability',
      clinical_metrics: {
        'Định thị trung tâm (C)': this._csmGrades.central ? 'PASS' : 'FAIL',
        'Định thị vững (S)': this._csmGrades.steady ? 'PASS' : 'FAIL',
        'Duy trì định thị (M)': this._csmGrades.maintained ? 'PASS' : 'FAIL',
        'CSM': this._csmLabel(),
      },
    };
  },

  /**
   * Save results and render result page. Chỉ phát EMR khi có phiên khám.
   * @private
   */
  _saveAndComplete() {
    if (this._saved) return;

    this._payload = this._buildPayload();

    if (window.__currentExam) {
      const event = new CustomEvent('visionTestCompleted', {
        detail: this._payload,
        bubbles: true,
      });
      document.dispatchEvent(event);
      this._saved = true;
    }

    this._renderResultPage();
  },

  /**
   * Trang kết quả chuẩn .vt-result-page — gỡ HUD chấm điểm khỏi DOM.
   * @private
   */
  _renderResultPage() {
    this._currentPhase = 3;
    this._stopAutoCycle();

    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }
    this._unbindAllEvents();
    this._muteBtn = null;

    // Gỡ HUD chấm điểm khỏi DOM (trước đây chỉ bỏ tham chiếu).
    if (this._gradingHUD && this._gradingHUD.parentNode) {
      this._gradingHUD.parentNode.removeChild(this._gradingHUD);
    }
    this._gradingHUD = null;
    this._svg = null;
    this._star = null;
    this._starGroup = null;

    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = '';
    board.style.background = '';
    board.style.position = '';
    board.style.overflow = '';

    const p = this._payload || this._buildPayload();
    const m = p.clinical_metrics;

    board.innerHTML = `
      <section class="vt-result-page dfx-result" data-test="dfx-result">
        <header class="vt-result-page__header">
          <h1 class="vt-result-page__title">Hoàn thành · Định thị Nhi khoa (CSM)</h1>
          <span class="vt-result-page__badge ${this._saved ? 'vt-result-page__badge--normal' : 'vt-result-page__badge--invalid'}"
            data-test="dfx-save-state">${this._saved ? 'Đã lưu ✓' : 'Chưa lưu'}</span>
        </header>
        <div class="vt-result-page__metrics">
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Central (Trung tâm)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-c">${m['Định thị trung tâm (C)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Steady (Vững)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-s">${m['Định thị vững (S)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Maintained (Duy trì)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-m">${m['Duy trì định thị (M)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Phân loại CSM</span>
            <span class="vt-result-page__value" data-test="dfx-csm-label">${m['CSM']}</span>
          </div>
        </div>
        <div class="vt-result-page__banner" data-test="dfx-result-session-banner"${this._saved ? ' hidden' : ''}>
          ${renderNoSessionBanner({
            bannerId: 'dfx-result-no-session',
            startButtonId: 'dfx-result-start-exam-btn',
            startButtonTestId: 'dfx-result-start-exam-btn',
            hidden: this._saved,
          })}
        </div>
        <p id="dfx-result-status" class="dfx-status" role="status"></p>
        <div class="vt-result-page__actions">
          <button type="button" id="dfx-restart-btn" class="vt-btn vt-btn--secondary"
            data-test="dfx-restart">↻ Đo lại</button>
          <button type="button" id="dfx-exit-btn" class="vt-btn vt-btn--secondary"
            data-test="dfx-exit">Thoát</button>
          <button type="button" id="dfx-result-save-btn" class="vt-btn vt-btn--save"
            data-test="dfx-save">
            <span data-vt-save-label>${SAVE_LABEL}</span>
          </button>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.dynamicFixation, testId: 'dfx-doc-link' })}
        </div>
        <p class="vt-hud-bottom__hint">S lưu kết quả (Phase 2/3 giữ S = Steady)</p>
        <p class="vt-result-page__disclaimer">CSM là mốc tham chiếu tự động — bác sĩ đối chiếu cover test và lâm sàng trước khi kết luận.</p>
      </section>
    `;

    const saveBtn = document.getElementById('dfx-result-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveFromResult());
      if (this._saved) {
        setSaveButtonState(saveBtn, 'saved', { savedLabel: 'Đã lưu ✓' });
      }
    }

    const restartBtn = document.getElementById('dfx-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));

    const exitBtn = document.getElementById('dfx-exit-btn');
    if (exitBtn) exitBtn.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('app:back'));
    });

    const startExamBtn = document.getElementById('dfx-result-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    this._updateSessionUI();
  },

  /**
   * Lưu lại từ trang kết quả (sau khi KTV mở phiên khám).
   * @private
   */
  _saveFromResult() {
    if (this._saved) return;
    if (!window.__currentExam) {
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Định thị Nhi khoa chưa được lưu.', 'warning');
      }
      return;
    }

    this._payload = this._payload || this._buildPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: this._payload,
      bubbles: true,
    }));
    this._saved = true;
    this._updateSessionUI();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Đồng bộ banner phiên khám + nút Lưu + dòng trạng thái (chữ, không chỉ màu).
   * @private
   */
  _updateSessionUI() {
    const hasSession = !!window.__currentExam;

    ['dfx-no-session', 'dfx-result-no-session'].forEach((id) => {
      const banner = document.getElementById(id);
      if (banner) banner.hidden = hasSession || this._saved;
    });

    const applySaveState = (btn) => {
      if (!btn) return;
      if (this._saved) {
        setSaveButtonState(btn, 'saved', { savedLabel: 'Đã lưu ✓' });
      } else if (!hasSession) {
        setSaveButtonState(btn, 'blocked', { blockedLabel: SAVE_LABEL });
      } else {
        setSaveButtonState(btn, 'idle', { idleLabel: SAVE_LABEL });
      }
    };
    applySaveState(document.getElementById('save-grading-btn'));
    applySaveState(document.getElementById('dfx-result-save-btn'));

    const gradingStatus = document.getElementById('dfx-grading-status');
    if (gradingStatus) {
      if (!hasSession) {
        gradingStatus.setAttribute('data-tone', 'warning');
        gradingStatus.textContent = 'Chưa mở phiên khám — kết quả sẽ không được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        gradingStatus.removeAttribute('data-tone');
        gradingStatus.textContent = 'Đã có phiên khám — bấm “Lưu kết quả” để ghi vào hồ sơ.';
      }
    }

    const resultStatus = document.getElementById('dfx-result-status');
    if (resultStatus) {
      if (this._saved) {
        resultStatus.removeAttribute('data-tone');
        resultStatus.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        resultStatus.setAttribute('data-tone', 'warning');
        resultStatus.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        resultStatus.removeAttribute('data-tone');
        resultStatus.textContent = 'Chưa lưu — bấm “Lưu kết quả” để ghi vào hồ sơ.';
      }
    }

    const badge = document.querySelector('[data-test="dfx-save-state"]');
    if (badge) {
      badge.textContent = this._saved ? 'Đã lưu ✓' : 'Chưa lưu';
      badge.classList.toggle('vt-result-page__badge--normal', this._saved);
      badge.classList.toggle('vt-result-page__badge--invalid', !this._saved);
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  // ================================================================
  //  Shared Methods (Phases 2 & 3)
  // ================================================================

  /**
   * Calculate target size based on calibration data.
   * @private
   */
  _calculateTargetSize() {
    try {
      const ccPxPerMmStr = localStorage.getItem(CC_PX_PER_MM_KEY);
      if (ccPxPerMmStr) {
        const ccPxPerMm = parseFloat(ccPxPerMmStr);
        if (!isNaN(ccPxPerMm) && ccPxPerMm > 0) {
          // 5 cm (50 mm) × ccPxPerMm — user duyệt 20/12/2026
          this._targetSizePx = getFixationTargetPx(ccPxPerMm);
          return;
        }
      }
    } catch (e) {
      console.warn('[DynamicFixation] Error reading calibration data:', e);
    }

    // Fallback to default size
    this._targetSizePx = FALLBACK_SIZE_PX;
  },

  /**
   * Update canvas dimensions based on display board.
   * @private
   */
  _updateDimensions() {
    const board = document.getElementById('display-board');
    if (board) {
      this._canvasWidth = board.clientWidth;
      this._canvasHeight = board.clientHeight;
    }
  },

  /**
   * Create SVG target (icon hiện tại) at center.
   * @private
   */
  _createSVGTarget() {
    const centerX = this._canvasWidth / 2;
    const centerY = this._canvasHeight / 2;

    // Create SVG group for transformations
    const g = document.createElementNS(this._svgNS, 'g');
    g.setAttribute('transform', `translate(${centerX}, ${centerY}) rotate(${ROTATION_START_DEG})`);

    // Create path element — d được đổi theo kiểu icon
    this._star = document.createElementNS(this._svgNS, 'path');
    this._applyTargetIcon();
    this._star.setAttribute('fill', TARGET_COLORS[this._colorIndex % TARGET_COLORS.length]);
    this._star.setAttribute('stroke', '#FFFFFF');
    this._star.setAttribute('stroke-width', '2');

    g.appendChild(this._star);
    this._svg.appendChild(g);

    // Store reference to transform group
    this._starGroup = g;
  },

  /**
   * Vẽ lại path theo icon hiện tại (kích thước giữ đúng _targetSizePx).
   * @private
   */
  _applyTargetIcon() {
    if (!this._star) return;
    const icon = FIXATION_TARGET_ICONS[this._iconIndex % FIXATION_TARGET_ICONS.length];
    this._star.setAttribute('d', icon.build(this._targetSizePx / 2));
    this._star.setAttribute('data-icon', icon.id);
    // Mỗi hình bắt đầu lại vòng xoay nửa vòng 9 giờ → 3 giờ trong 3 giây.
    this._rotation = ROTATION_START_DEG;
    this._iconPhaseStart = nowMs();
  },

  /**
   * Cập nhật chữ/trạng thái nút tắt tiếng.
   * @private
   */
  _syncMuteButton() {
    const btn = this._muteBtn || (typeof document !== 'undefined'
      ? document.querySelector('[data-test="dfx-mute-btn"]')
      : null);
    if (!btn) return;
    const keyLabel = FIXATION_MUTE_KEY.toUpperCase();
    btn.setAttribute('aria-pressed', String(!!this._muted));
    btn.setAttribute('aria-keyshortcuts', keyLabel);
    btn.textContent = this._muted ? `🔔 Bật tiếng (${keyLabel})` : `🔇 Tắt tiếng (${keyLabel})`;
    btn.setAttribute('aria-label', this._muted
      ? `Bật tiếng bíp (${keyLabel})`
      : `Tắt tiếng bíp (${keyLabel})`);
  },

  /**
   * Bật/tắt tiếng bíp (icon vẫn tự đổi bình thường).
   * @param {boolean} muted
   * @private
   */
  _setMuted(muted) {
    this._muted = !!muted;
    this._syncMuteButton();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Đổi vật tiêu thủ công → tính lại đủ 3 giây cho hình mới.
   * @private
   */
  _restartAutoCycle() {
    if (typeof window === 'undefined') return;
    if (this._currentPhase !== 2 || !this._svg || this._svg.isConnected === false) return;
    this._startAutoCycle();
  },

  /**
   * Chạy vòng tự đổi icon + màu + bíp mỗi 3 giây (chỉ Phase 2).
   * @private
   */
  _startAutoCycle() {
    this._stopAutoCycle();
    this._autoTimerId = setInterval(() => {
      if (
        this._currentPhase !== 2 ||
        !this._svg ||
        this._svg.isConnected === false ||
        (typeof window !== 'undefined' && window.__state?.currentTest &&
          window.__state.currentTest !== this.id)
      ) {
        this._stopAutoCycle();
        return;
      }
      this._changeTarget();
    }, FIXATION_AUTO_INTERVAL_MS);
  },

  /**
   * Dừng interval tự đổi vật tiêu (gọi khi rời bài/đóng phiên/sang Phase 3).
   * @private
   */
  _stopAutoCycle() {
    if (this._autoTimerId !== null) {
      clearInterval(this._autoTimerId);
      this._autoTimerId = null;
    }
  },

  /**
   * Initialize Web Audio Context for beep sound.
   * @private
   */
  _initAudioContext() {
    try {
      if (!this._audioContext) {
        this._audioContext = new (window.AudioContext || window.webkitAudioContext)();
      }
    } catch (e) {
      console.warn('[DynamicFixation] Web Audio API not supported:', e);
    }
  },

  /**
   * Play beep sound using Web Audio API (tôn trọng nút tắt tiếng).
   * @private
   */
  _playBeep() {
    if (this._muted) return;

    if (!this._audioContext) {
      this._initAudioContext();
    }

    if (!this._audioContext) return;

    try {
      // Resume audio context if suspended (autoplay policy)
      if (this._audioContext.state === 'suspended') {
        this._audioContext.resume();
      }

      const oscillator = this._audioContext.createOscillator();
      const gainNode = this._audioContext.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(this._audioContext.destination);

      // Configure beep
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(800, this._audioContext.currentTime); // 800 Hz

      // Envelope: quick attack, short decay
      gainNode.gain.setValueAtTime(0, this._audioContext.currentTime);
      gainNode.gain.linearRampToValueAtTime(0.3, this._audioContext.currentTime + 0.01);
      gainNode.gain.linearRampToValueAtTime(0, this._audioContext.currentTime + 0.15);

      oscillator.start(this._audioContext.currentTime);
      oscillator.stop(this._audioContext.currentTime + 0.15);
    } catch (e) {
      console.warn('[DynamicFixation] Error playing beep:', e);
    }
  },

  /**
   * Chọn icon ngẫu nhiên khác icon hiện tại (tránh lặp liên tiếp).
   * @returns {number}
   * @private
   */
  _pickRandomIconIndex() {
    const len = FIXATION_TARGET_ICONS.length;
    if (len <= 1) return 0;
    let next = Math.floor(Math.random() * len);
    if (!Number.isFinite(next) || next < 0 || next >= len) next = 0;
    if (next === this._iconIndex) next = (next + 1) % len;
    return next;
  },

  /**
   * Change target icon + color (manual hoặc auto cycle), kèm beep nếu không tắt tiếng.
   * @private
   */
  _changeTarget() {
    if (FIXATION_TARGET_ICONS.length > 1) {
      this._iconIndex = this._pickRandomIconIndex();
      this._applyTargetIcon();
    } else {
      this._rotation = ROTATION_START_DEG;
      this._iconPhaseStart = nowMs();
    }
    this._changeColor();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /**
   * Change target color randomly (kèm beep trừ khi đã tắt tiếng).
   * @private
   */
  _changeColor() {
    let newIndex;
    do {
      newIndex = Math.floor(Math.random() * TARGET_COLORS.length);
    } while (newIndex === this._colorIndex && TARGET_COLORS.length > 1);

    this._colorIndex = newIndex;
    if (this._star) {
      this._star.setAttribute('fill', TARGET_COLORS[this._colorIndex]);
    }

    // Play beep sound (bị chặn nếu _muted)
    this._playBeep();
  },

  /**
   * Update star position to center after resize.
   * @private
   */
  _updateStarPosition() {
    if (this._starGroup) {
      const centerX = this._canvasWidth / 2;
      const centerY = this._canvasHeight / 2;
      this._starGroup.setAttribute(
        'transform',
        `translate(${centerX}, ${centerY}) rotate(${this._rotation})`
      );
    }
  },

  /**
   * Start animation loop: mỗi hình xoay nửa vòng từ 9 giờ (-180°) đến
   * 3 giờ (0°) trong 3 giây, giữ nguyên kích thước 5×5 cm (không pulse).
   * @private
   */
  _startAnimation() {
    const animate = () => {
      const now = nowMs();
      if (!this._iconPhaseStart) this._iconPhaseStart = now;
      const elapsed = Math.min(Math.max(0, now - this._iconPhaseStart), ROTATION_PERIOD_MS);
      const progress = elapsed / ROTATION_PERIOD_MS;
      this._rotation = ROTATION_START_DEG + ROTATION_SWEEP_DEG * progress;

      // Apply transformation
      if (this._starGroup) {
        this._starGroup.setAttribute(
          'transform',
          `translate(${this._canvasWidth / 2}, ${this._canvasHeight / 2}) rotate(${this._rotation})`
        );
      }

      this._animFrameId = requestAnimationFrame(animate);
    };

    this._animFrameId = requestAnimationFrame(animate);
  },

  /**
   * Cleanup function to prevent memory leaks.
   * Must clear intervals, cancel animation frames, remove event listeners,
   * and close Web AudioContext.
   */
  cleanup() {
    // Stop auto icon/beep interval first — không beep sau khi rời bài
    this._stopAutoCycle();

    // Session watcher
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    if (this._sessionEndedHandler) {
      document.removeEventListener('exam:session-ended', this._sessionEndedHandler);
      this._sessionEndedHandler = null;
    }

    // Cancel animation frame
    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }

    // Unbind all events
    this._unbindAllEvents();

    // Close Web Audio Context
    if (this._audioContext) {
      try {
        this._audioContext.close();
      } catch (e) {
        console.warn('[DynamicFixation] Error closing AudioContext:', e);
      }
      this._audioContext = null;
    }

    // Gỡ HUD khỏi DOM nếu còn
    if (this._gradingHUD && this._gradingHUD.parentNode) {
      this._gradingHUD.parentNode.removeChild(this._gradingHUD);
    }

    // Clear references
    this._star = null;
    this._starGroup = null;
    this._svg = null;
    this._guideOverlay = null;
    this._gradingHUD = null;
    this._muteBtn = null;

    // Reset state
    this._currentPhase = 1;
    this._rotation = ROTATION_START_DEG;
    this._iconPhaseStart = 0;
    this._saved = false;
    this._payload = null;
    this._csmGrades = {
      central: true,
      steady: true,
      maintained: true,
    };

    // Clear display board
    const board = document.getElementById('display-board');
    if (board) {
      board.innerHTML = '';
      board.style.background = '';
      board.style.position = '';
      board.style.overflow = '';
    }
  },
};

export default dynamicFixation;
