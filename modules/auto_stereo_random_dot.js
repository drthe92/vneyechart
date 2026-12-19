/**
 * auto_stereo_random_dot.js
 * =====================================================
 * Auto Stereo Random Dot (Anaglyph) — Đo ngưỡng thị giác hình nổi tự động (40cm).
 *
 * - RDS (Canvas 2D): nhiễu ngẫu nhiên, hình mục tiêu ẩn giữa các chấm.
 * - Đảo ngược kênh màu: MẮT PHẢI (OD) = Kính ĐỎ, MẮT TRÁI (OS) = Kính XANH.
 * - Hybrid Staircase đảo ngược theo ARCSEC_STEPS, Bức tường 3 lỗi.
 * - Click trúng hình trong 15 giây = Đúng, ngược lại (trượt / hết giờ) = Sai.
 *
 * Wave 3 / Bước 4 — gộp đường vào Stereo theo specs_md/SPEC-STEREO-MERGE.md:
 * đây là ĐIỂM VÀO DUY NHẤT cho stereo random-dot (module cũ
 * `stereo_anaglyph.js` đã bỏ khỏi menu/luồng chạy). Alias testId cũ
 * `binocular-stereo` được đăng ký trong js/main.js → deep-link và bản ghi EMR
 * cũ vẫn mở đúng engine này.
 *
 * Vỏ giao diện theo ngôn ngữ thiết kế Đợt 0–2 (token --vt-*, nút ≥ 44×44 px,
 * một màn hình một việc): intro .vt-intro → Khuôn A (HUD + stage RDS) →
 * trang kết quả chuẩn.
 *
 * BẤT BIẾN (không đổi trong bước này):
 * - Màu đỏ/xanh kính: nền trắng trừ màu — OD giảm kênh Đỏ (mực Cyan),
 *   OS giảm kênh Xanh-Lục (mực Đỏ), đúng quy ước OD Đỏ – OS Xanh toàn app.
 * - Công thức disparity px và kích thước hạt nhiễu 4 arcmin theo ppi + cự ly.
 * - Thang đo ARCSEC_STEPS [800…40], cầu thang 1-down/1-up, tường 3 lỗi,
 *   timeout 15 giây/lượt, bán kính thị tiêu HIT_RADIUS_PX.
 * - Payload EMR `visionTestCompleted` (test_type / is_manual_entry /
 *   clinical_metrics) và cách tính cự ly đo (`getActiveNearDistanceM`).
 * - Giao thức Remote: không tham chiếu module này.
 */

import { getActiveNearDistanceM } from '../js/calibration.js';
import {
  renderAutoVaResultPage,
  setSaveButtonState,
  renderVtDocsLink,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

const MODULE_ID = 'binocular-auto-stereo-random-dot';
const ARCSEC_STEPS = [800, 600, 400, 200, 100, 60, 40];
const RESPONSE_TIMEOUT_MS = 15000;
const HIT_RADIUS_PX = 100;

/** test_type giữ nguyên chuỗi cũ — báo cáo/Combo/B7 đọc theo đúng chuỗi này. */
const PAYLOAD_TEST_TYPE = 'Auto Stereo Random Dot';
const RESULT_METRIC_KEY = 'Stereo (Hình nổi)';

/** Tiền tố data-test của trang kết quả chuẩn. */
const RESULT_TEST_ID = 'auto-stereo';

const SHAPES = [
  { name: 'Tròn', draw: (x, y, cx, cy, r) => {
      const dx = x - cx, dy = y - cy;
      return (dx * dx + dy * dy) <= r * r;
    } },
  { name: 'Vuông', draw: (x, y, cx, cy, r) => {
      return Math.abs(x - cx) <= r && Math.abs(y - cy) <= r;
    } },
  { name: 'Tam giác', draw: (x, y, cx, cy, r) => {
      const ax = cx, ay = cy - r;
      const bx = cx - r * 0.9, by = cy + r * 0.7;
      const dx = cx + r * 0.9, dy = cy + r * 0.7;
      const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
      const d2 = (x - dx) * (by - dy) - (bx - dx) * (y - dy);
      const d3 = (x - ax) * (dy - ay) - (dx - ax) * (y - ay);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      return !(hasNeg && hasPos);
    } },
];

// ================================================================
//  Helpers
// ================================================================

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cellHash(gx, gy) {
  let n = (gx * 374761393 + gy * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = (n ^ (n >>> 16)) >>> 0;
  return (n % 1000) / 1000 > 0.5 ? 1 : 0;
}

// Noise liên tục (bilinear) — giữ độ lệch dưới mức 1 cell (sub-pixel)
function sampleNoise(gx, gy) {
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = gx - x0, fy = gy - y0;
  const v00 = cellHash(x0, y0), v10 = cellHash(x0 + 1, y0);
  const v01 = cellHash(x0, y0 + 1), v11 = cellHash(x0 + 1, y0 + 1);
  const v0 = v00 + (v10 - v00) * fx;
  const v1 = v01 + (v11 - v01) * fx;
  return v0 + (v1 - v0) * fy;
}

// ================================================================
//  Hướng dẫn bằng âm thanh (Tiếng Việt)
// ================================================================

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'vi-VN';
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch (err) {
    console.warn('[Speak] Lỗi phát âm thanh:', err);
  }
}

// ================================================================
//  Module
// ================================================================

const autoStereoRandomDotModule = {
  id: MODULE_ID,
  label: 'Auto Stereo Random Dot',
  customControls: true,
  steps: ['test'],

  // ----- Trạng thái -----
  _state: 'intro',
  _currentIndex: 0,
  _mistakesMap: {},           // { 0: 1, 2: 3, ... }
  _shapeType: 0,
  _cx: 0,
  _cy: 0,
  _timer: null,
  _drawTimer: null,
  _lastTouchAt: 0,
  _boundClick: null,
  _boundTouchEnd: null,
  _resultText: null,
  _payload: null,
  _saved: false,
  _lastRender: null,

  render(_idx) {
    this._state = 'intro';
    this._currentIndex = 0;
    this._mistakesMap = {};
    this._resultText = null;
    this._payload = null;
    this._saved = false;
    this._lastRender = null;
    this._renderIntro();
  },

  cleanup() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._drawTimer) {
      clearTimeout(this._drawTimer);
      this._drawTimer = null;
    }
    const canvas = document.getElementById('auto-stereo-canvas');
    if (canvas) {
      if (this._boundClick) canvas.removeEventListener('click', this._boundClick);
      if (this._boundTouchEnd) canvas.removeEventListener('touchend', this._boundTouchEnd);
    }
    this._boundClick = null;
    this._boundTouchEnd = null;

    const board = document.getElementById('display-board');
    if (board) board.style.background = '';
  },

  // ----------------------------------------------------------------
  //  Cổng vào (intro) — .vt-intro: 1 việc, 1 nút chính
  // ----------------------------------------------------------------

  _renderIntro() {
    const board = document.getElementById('display-board');
    if (!board) return;

    const distanceM = getActiveNearDistanceM();

    board.style.background = '#FFFFFF';
    board.innerHTML = `
      <section class="vt-intro as-intro" data-test="auto-stereo-intro">
        <h1 class="vt-intro__title">🔬 Auto Stereo Random Dot</h1>
        <p class="vt-intro__text">
          Bài test 2 mắt đánh giá <strong>thị giác hình nổi</strong> (stereoacuity)
          ở cự ly gần <strong>${distanceM} m</strong>. Hình mục tiêu ẩn trong nhiễu
          ngẫu nhiên và xuất hiện ở vị trí bất kỳ trên màn hình.
        </p>

        <p class="as-eyewear">
          <span class="as-eyewear__od">ĐỎ — MẮT PHẢI</span>
          <span class="as-eyewear__sep">·</span>
          <span class="as-eyewear__os">XANH — MẮT TRÁI</span>
        </p>

        <ul class="as-facts">
          <li><strong>7 mức:</strong> 800 → 40 giây cung</li>
          <li><strong>Mỗi lượt:</strong> chạm / click đúng hình nổi trong 15 giây</li>
          <li><strong>Hình:</strong> Tròn / Vuông / Tam giác, vị trí ngẫu nhiên</li>
        </ul>

        <div class="vt-intro__actions">
          <button type="button" id="bcva-start-btn" class="vt-btn vt-btn--primary"
            data-test="auto-stereo-start">▶ Bắt đầu</button>
        </div>
      </section>
    `;

    const btn = board.querySelector('#bcva-start-btn');
    if (btn) btn.addEventListener('click', () => this._startTest());

    // Đọc hướng dẫn đeo kính bằng giọng nói tiếng Việt
    speak('Vui lòng đeo kính đỏ cho mắt phải, kính xanh cho mắt trái. Sau đó nhấn bắt đầu.');
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _startTest() {
    this._currentIndex = 0;
    this._mistakesMap = {};
    this._state = 'test';
    this._payload = null;
    this._saved = false;
    this._renderTestScreen();
    this._nextTrial();
  },

  // ----------------------------------------------------------------
  //  Màn đo — Khuôn A: HUD (thông số) + Stage (RDS) + dải nhắc
  // ----------------------------------------------------------------

  /** Dựng khung đo 1 lần; các lượt sau chỉ thay canvas trong stage. */
  _renderTestScreen() {
    const board = document.getElementById('display-board');
    if (!board) return;
    if (document.getElementById('auto-stereo-root')) return;

    board.style.background = '#FFFFFF';
    board.innerHTML = `
      <div id="auto-stereo-root" class="vt-shell vt-shell--vertical as-shell"
        data-test="auto-stereo-root">
        <div class="vt-hud vt-hud--top as-hud" role="group" aria-label="Thông số bài đo"
          data-test="auto-stereo-hud">
          <h1 class="vt-hud__title as-title">Auto Stereo Random Dot</h1>

          <span class="vt-hud__chip">
            <span class="vt-hud__label">Mức hiện tại</span>
            <span class="vt-hud__value" id="auto-stereo-arcsec"
              data-test="auto-stereo-arcsec">--</span>
          </span>
          <span class="vt-hud__chip">
            <span class="vt-hud__label">Hình</span>
            <span class="vt-hud__value" id="auto-stereo-shape">--</span>
          </span>
          <span class="vt-hud__chip">
            <span class="vt-hud__label">Sai tại mức</span>
            <span class="vt-hud__value" id="auto-stereo-wrong"
              data-test="auto-stereo-wrong">0/3</span>
          </span>
          <span class="vt-hud__chip">
            <span class="vt-hud__label">Tiến độ</span>
            <span class="vt-hud__value" id="auto-stereo-step">1/${ARCSEC_STEPS.length}</span>
          </span>
        </div>

        <div id="auto-stereo-stage" class="vt-stage as-stage" data-test="auto-stereo-stage"></div>

        <div class="as-hint vt-hud-bottom" data-test="auto-stereo-hint">
          <div class="vt-hud-bottom__foot">
            <p class="vt-hud-bottom__hint">
              Chạm / click đúng hình nổi trong <strong>15 giây</strong>
              · Mắt phải kính <strong>ĐỎ</strong> · Mắt trái kính <strong>XANH</strong> · S lưu ở màn kết quả
            </p>
            ${renderVtDocsLink({ href: VT_DOCS_HREF.autoStereoRds, testId: 'auto-stereo-doc-link' })}
          </div>
        </div>
      </div>
    `;
  },

  _nextTrial() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._renderTrial();
  },

  _renderTrial() {
    let stage = document.getElementById('auto-stereo-stage');
    if (!stage) {
      this._renderTestScreen();
      stage = document.getElementById('auto-stereo-stage');
    }
    if (!stage) return;

    stage.innerHTML = '<canvas id="auto-stereo-canvas" class="as-canvas"></canvas>';
    const canvas = stage.querySelector('#auto-stereo-canvas');
    if (!canvas) return;

    // Vị trí/hình chọn trong đúng vùng vẽ (bán kính thị tiêu không đổi).
    this._randomizeTarget(stage);
    this._updateHud();

    this._boundClick = (e) => this._onCanvasClick(e);
    this._boundTouchEnd = (e) => this._onCanvasTouchEnd(e);
    canvas.addEventListener('click', this._boundClick);
    canvas.addEventListener('touchend', this._boundTouchEnd);

    // BẮT BUỘC clearTimeout trước khi đặt timer mới
    if (this._timer) clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      this._handleResponse(false);
    }, RESPONSE_TIMEOUT_MS);

    if (this._drawTimer) clearTimeout(this._drawTimer);
    this._drawTimer = setTimeout(() => {
      this._drawTimer = null;
      if (this._state === 'test') this._renderRDS(canvas);
    }, 15);
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _randomizeTarget(stage) {
    const rect = stage ? stage.getBoundingClientRect() : { width: 800, height: 600 };
    const maxW = Math.max(rect.width, 200);
    const maxH = Math.max(rect.height, 200);
    const margin = HIT_RADIUS_PX + 20;
    const shapes = shuffle([0, 1, 2]);
    this._shapeType = shapes[0];
    this._cx = margin + Math.random() * Math.max(1, maxW - margin * 2);
    this._cy = margin + Math.random() * Math.max(1, maxH - margin * 2);
  },

  _updateHud() {
    const arcsec = ARCSEC_STEPS[this._currentIndex];
    const shapeName = SHAPES[this._shapeType].name;
    const wrongCount = this._mistakesMap[this._currentIndex] || 0;

    const arcsecEl = document.getElementById('auto-stereo-arcsec');
    if (arcsecEl) arcsecEl.textContent = `${arcsec} arcsec`;

    const shapeEl = document.getElementById('auto-stereo-shape');
    if (shapeEl) shapeEl.textContent = shapeName;

    const wrongEl = document.getElementById('auto-stereo-wrong');
    if (wrongEl) wrongEl.textContent = `${wrongCount}/3`;

    const stepEl = document.getElementById('auto-stereo-step');
    if (stepEl) stepEl.textContent = `${this._currentIndex + 1}/${ARCSEC_STEPS.length}`;
  },

  /**
   * PPI hiển thị: ưu tiên Credit-card calibration, sau đó calibrator.
   * Giữ nguyên thứ tự nguồn của bản trước chuẩn hóa.
   */
  _getPpi() {
    let ppi = 96;
    const ccPxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
    if (!isNaN(ccPxPerMm) && ccPxPerMm > 0) {
      ppi = ccPxPerMm * 25.4;
    } else if (window.__calibrator && window.__calibrator.ppi > 0) {
      ppi = window.__calibrator.ppi;
    }
    return ppi;
  },

  /** Δx = (arcsec/3600) × (π/180) × (distanceMm) × (ppi/25.4). */
  _computeDisparityPx(arcsec, distanceM, ppi) {
    return (arcsec / 3600) * (Math.PI / 180) * (distanceM * 1000) * (ppi / 25.4);
  },

  /** Kích thước hạt nhiễu: 4 arcmin tại khoảng cách đang đo (sàn 1.5 px). */
  _computeCellPx(distanceM, ppi) {
    return Math.max(1.5, (4 / 60) * (Math.PI / 180) * (distanceM * 1000) * (ppi / 25.4));
  },

  _renderRDS(canvas) {
    const ctx = canvas.getContext('2d');
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width));
    canvas.height = Math.max(1, Math.round(rect.height));

    const ppi = this._getPpi();

    // Khoảng cách Nhìn Gần do main.js chuyển đổi (nhóm NEAR) qua window.__calibrator
    const distanceM = getActiveNearDistanceM();

    const arcsec = ARCSEC_STEPS[this._currentIndex];
    const deltaXPx = this._computeDisparityPx(arcsec, distanceM, ppi);
    const cellPx = this._computeCellPx(distanceM, ppi);
    const halfShiftCells = (deltaXPx / 2) / cellPx;

    // Số đo thật của lần vẽ (dùng cho kiểm chứng công thức ở test:ui).
    this._lastRender = {
      arcsec,
      distanceM,
      ppi,
      deltaXPx,
      cellPx,
      width: canvas.width,
      height: canvas.height,
    };

    const cols = Math.ceil(canvas.width / cellPx);
    const rows = Math.ceil(canvas.height / cellPx);
    const shape = SHAPES[this._shapeType].draw;

    // Bộ đệm ImageData — nền trắng, Alpha = 255
    const imgData = ctx.createImageData(canvas.width, canvas.height);
    const data = imgData.data;
    data.fill(255);

    // Bounding Box: chỉ dò hình trong vùng bán kính (+ độ lệch 2 bên)
    const minX = this._cx - HIT_RADIUS_PX - deltaXPx;
    const maxX = this._cx + HIT_RADIUS_PX + deltaXPx;
    const minY = this._cy - HIT_RADIUS_PX;
    const maxY = this._cy + HIT_RADIUS_PX;

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const x = gx * cellPx + cellPx / 2;
        const y = gy * cellPx + cellPx / 2;

        // 1. Kiểm tra Bounding Box trước khi tính toán Shape
        // OD (Mắt phải - kính ĐỎ): vẽ bằng mực CYAN (giảm Red).
        // Hướng nổi ra ngoài (Crossed): OD dò điểm chạm ảnh dịch PHẢI (+).
        const inBoundsOD = (x + deltaXPx / 2 >= minX && x + deltaXPx / 2 <= maxX && y >= minY && y <= maxY);
        const hitOD = inBoundsOD ? shape(x + deltaXPx / 2, y, this._cx, this._cy, HIT_RADIUS_PX) : false;
        const odVal = sampleNoise(hitOD ? gx + halfShiftCells : gx, gy);

        // OS (Mắt trái - kính XANH): vẽ bằng mực ĐỎ (giảm Green, Blue).
        // Hướng nổi ra ngoài (Crossed): OS dò điểm chạm ảnh dịch TRÁI (-).
        const inBoundsOS = (x - deltaXPx / 2 >= minX && x - deltaXPx / 2 <= maxX && y >= minY && y <= maxY);
        const hitOS = inBoundsOS ? shape(x - deltaXPx / 2, y, this._cx, this._cy, HIT_RADIUS_PX) : false;
        const osVal = sampleNoise(hitOS ? gx - halfShiftCells : gx, gy);

        if (odVal < 0.05 && osVal < 0.05) continue;

        // 2. Tính toán pixel vùng hiển thị
        const pxStart = Math.floor(gx * cellPx);
        const pyStart = Math.floor(gy * cellPx);
        const pxEnd = Math.min(canvas.width, Math.ceil((gx + 1) * cellPx));
        const pyEnd = Math.min(canvas.height, Math.ceil((gy + 1) * cellPx));

        // 3. Giả lập Multiply Blending trực tiếp trên kênh RGB
        // OD (Mực Cyan): Giảm Red. OS (Mực Red): Giảm Green, Blue.
        const r = Math.max(0, Math.min(255, Math.round(255 * (1 - odVal))));
        const gb = Math.max(0, Math.min(255, Math.round(255 * (1 - osVal))));

        // 4. Ghi trực tiếp vào mảng 1D (Cực nhanh)
        for (let py = pyStart; py < pyEnd; py++) {
          for (let px = pxStart; px < pxEnd; px++) {
            const idx = (py * canvas.width + px) * 4;
            // data[idx + 3] (Alpha) đã là 255
            data[idx] = Math.min(data[idx], r);         // R
            data[idx + 1] = Math.min(data[idx + 1], gb); // G
            data[idx + 2] = Math.min(data[idx + 2], gb); // B
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  },

  _getPointerPos(e) {
    const canvas = document.getElementById('auto-stereo-canvas');
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height)
    };
  },

  _onCanvasClick(e) {
    // Tránh double-fire click sau touchend
    if (Date.now() - this._lastTouchAt < 500) return;
    this._handlePointer(e);
  },

  _onCanvasTouchEnd(e) {
    this._lastTouchAt = Date.now();
    const touch = e.changedTouches && e.changedTouches[0];
    if (!touch) return;
    this._handlePointer({ clientX: touch.clientX, clientY: touch.clientY });
  },

  _handlePointer(e) {
    if (this._state !== 'test') return;
    const pos = this._getPointerPos(e);
    if (!pos) return;

    const shape = SHAPES[this._shapeType].draw;
    const hit = shape(pos.x, pos.y, this._cx, this._cy, HIT_RADIUS_PX);
    this._handleResponse(hit);
  },

  _handleResponse(correct) {
    if (this._state !== 'test') return;

    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }

    const idx = this._currentIndex;

    if (correct) {
      // Đạt mức khó nhất (40 arcsec) → hoàn thành
      if (idx >= ARCSEC_STEPS.length - 1) {
        this._finishTest();
        return;
      }
      this._currentIndex++;
    } else {
      // BỨC TƯỜNG 3 LỖI tại cùng một mức
      this._mistakesMap[idx] = (this._mistakesMap[idx] || 0) + 1;
      if (this._mistakesMap[idx] >= 3) {
        this._finishTest();
        return;
      }
      if (idx > 0) this._currentIndex--;
    }

    this._nextTrial();
  },

  _finishTest() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._drawTimer) {
      clearTimeout(this._drawTimer);
      this._drawTimer = null;
    }
    this._state = 'done';
    this.cleanup();

    const idx = this._currentIndex;
    if (idx === 0) {
      this._resultText = 'Không đạt (Trượt 800 arcsec)';
    } else {
      this._resultText = `Có (${ARCSEC_STEPS[idx]} giây cung)`;
    }

    // Payload giữ NGUYÊN từng trường so với bản trước khi gộp.
    const payload = {
      test_type: PAYLOAD_TEST_TYPE,
      is_manual_entry: false,
      clinical_metrics: {
        [RESULT_METRIC_KEY]: this._resultText
      }
    };
    this._payload = payload;
    this._saved = false;

    // Có phiên khám → lưu ngay như luồng cũ; chưa có phiên → giữ số đo trên
    // màn hình kết quả và cho lưu lại sau khi mở phiên (không báo lưu giả).
    if (window.__currentExam) {
      document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
      this._saved = true;
    }

    this._renderResult();
  },

  _renderResult() {
    const board = document.getElementById('display-board');
    if (!board) return;

    const distanceM = getActiveNearDistanceM();

    board.style.background = '#FFFFFF';
    board.innerHTML = renderAutoVaResultPage({
      testId: RESULT_TEST_ID,
      title: 'Hoàn thành · Auto Stereo Random Dot',
      metrics: [
        { label: 'Stereo (Hình nổi)', value: this._resultText, test: 'auto-stereo-result-value' },
        { label: 'Cự ly đo', value: `${distanceM} m` },
        { label: 'Thang đo', value: `${ARCSEC_STEPS[0]} → ${ARCSEC_STEPS[ARCSEC_STEPS.length - 1]} arcsec` },
      ],
      saved: this._saved,
      sessionBannerId: 'auto-stereo-no-session',
      sessionStartButtonId: 'auto-stereo-start-exam-btn',
      restartId: 'auto-stereo-restart-btn',
      saveId: 'auto-stereo-save-btn',
      docsHref: VT_DOCS_HREF.autoStereoRds,
      docsTestId: 'auto-stereo-result-doc-link',
      disclaimer: 'Ngưỡng càng nhỏ càng tốt; kết quả chỉ có giá trị khi đã hiệu chuẩn màn hình và đeo đúng kính Đỏ/Xanh.',
    });

    const saveBtn = board.querySelector('#auto-stereo-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle');
      saveBtn.addEventListener('click', () => this._saveResults());
    }

    const restartBtn = board.querySelector('#auto-stereo-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));

    const startBtn = board.querySelector('#auto-stereo-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /** Lưu kết quả từ màn kết quả (chỉ khi đã có phiên khám). */
  _saveResults() {
    if (this._saved || !this._payload) return;

    if (!window.__currentExam) {
      const wrap = document.querySelector('[data-test="auto-stereo-session-banner"]');
      if (wrap) wrap.hidden = false;
      const banner = document.getElementById('auto-stereo-no-session');
      if (banner) banner.hidden = false;
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Auto Stereo chưa được lưu.', 'warning');
      }
      return;
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: this._payload, bubbles: true }));
    this._saved = true;

    const saveBtn = document.getElementById('auto-stereo-save-btn');
    if (saveBtn) setSaveButtonState(saveBtn, 'saved');

    const badge = document.querySelector('[data-test="auto-stereo-save-state"]');
    if (badge) {
      badge.textContent = 'Đã lưu ✓';
      badge.classList.remove('vt-result-page__badge--invalid');
      badge.classList.add('vt-result-page__badge--normal');
    }

    const wrap = document.querySelector('[data-test="auto-stereo-session-banner"]');
    if (wrap) wrap.hidden = true;

    const restartBtn = document.getElementById('auto-stereo-restart-btn');
    if (restartBtn) restartBtn.focus();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },
};

export default autoStereoRandomDotModule;
export { autoStereoRandomDotModule };
