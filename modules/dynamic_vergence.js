/**
 * dynamic_vergence.js — Dynamic Fusional Vergence Test (Anaglyph)
 *
 * Thuật toán: Nền Trắng - Trừ Màu (Subtractive Color)
 * - Nền: Trắng (#FFFFFF)
 * - Kính Đỏ (Mắt Phải) nhìn mục tiêu Lục lam (#66FFFF)
 * - Kính Xanh (Mắt Trái) nhìn mục tiêu Đỏ (#FF6666)
 * - CSS mix-blend-mode: multiply tạo Khóa dung hợp (#666666) khi 2 kênh đè lên nhau.
 *
 * Toán học Lăng kính chuẩn:
 * 1Δ = độ lệch 1 cm ở khoảng cách 1 mét.
 * Độ lệch vật lý (mm) = Prism * 10 * Distance (m).
 *
 * Module id = 'dynamic-vergence'
 *
 * Wave 3 / Bước 3 — vỏ giao diện theo ngôn ngữ thiết kế Đợt 0–2 (Khuôn B:
 * stage quang học + sidepanel điều khiển, nút ≥ 44×44 px, trạng thái nói
 * bằng chữ). BẤT BIẾN: màu anaglyph (window.__anaglyphColors), công thức
 * prism→px, bước 1Δ, 3 mốc Blur/Break/Recovery, cự ly 0,4 m, payload
 * `visionTestCompleted` (test_type / direction / clinical_metrics) và giao
 * thức Remote KHÔNG đổi. Vật tiêu E/V/T: 20/45 tại khoảng cách đo
 * (≈1,309 mm @ 0,4 m), scale theo pxPerMm + distanceM (user duyệt 18/12/2026;
 * cũ 0,87 mm = 20/30).
 */

import { getValidPxPerMm } from '../js/calibration.js';
import '../js/binocular_distance_model.js';
import {
    confirmDestructiveAction,
    isEditableKeyboardTarget,
    hasOpenModalOrMenu,
    renderNoSessionBanner,
    renderVtDocsLink,
    VT_DOCS_HREF,
} from '../js/ui_helpers.js';

function getDistanceModel() {
  if (typeof window !== 'undefined' && window.BinocularDistanceModel) return window.BinocularDistanceModel;
  return (typeof globalThis !== 'undefined' && globalThis.BinocularDistanceModel) || null;
}

function formatDistanceM(value, fallback) {
  const n = Number(value);
  const d = Number.isFinite(n) && n > 0 ? n : fallback;
  return String(d);
}

// ================================================================
//  Constants
// ================================================================

/**
 * Dynamic color getters for anaglyph tests.
 * Uses window.__anaglyphColors if available, falls back to clinical defaults.
 */
function getDynamicVergenceRightEyeColor() {
    return (window.__anaglyphColors?.cyan || '#4DFFFF');
}

function getDynamicVergenceLeftEyeColor() {
    return (window.__anaglyphColors?.red || '#FF4D4D');
}

const RECORD_STEPS = ['blur', 'break', 'recovery'];
const TEST_LETTERS = ['E', 'T', 'V'];

/**
 * Nhãn 3 mốc — giữ nguyên ngữ nghĩa lâm sàng (Nhòe / Vỡ / Phục hồi).
 * Dùng cho bảng kết quả, dòng trạng thái và nhãn nút Ghi nhận.
 */
const STEP_META = [
  { key: 'blur', label: 'Điểm Mờ (Blur)', short: 'Nhòe' },
  { key: 'break', label: 'Điểm Vỡ (Break)', short: 'Vỡ' },
  { key: 'recovery', label: 'Phục Hồi (Recovery)', short: 'Phục hồi' },
];

/** Giải thích sinh lý từng mốc (chỉ hiện ở mốc đang đo để đỡ nhiễu). */
const STEP_HINTS = {
  blur: 'Hình bắt đầu nhòe khi vượt giới hạn hợp thị thuần, bắt đầu huy động điều tiết gây nhòe ảnh trong khi vẫn giữ đơn thị.',
  break: 'Thấy 2 hình tách rời (Mất hoàn toàn dung hợp thô, xuất hiện song thị).',
  recovery: 'Gộp lại thành 1 hình (Vỏ não phục hồi trạng thái dung hợp).',
};

// Bài đo Nhìn Gần chuẩn 0,4 m (khớp nhóm NEAR trong main.js).
const NEAR_DISTANCE_FALLBACK_M = 0.4;
// Vật tiêu E/V/T: 20/45 tại khoảng cách đo (20/40 = 10', 20/50 = 12,5').
// Chiều cao vật lý = 2 × D × tan(θ/2), quy đổi px theo pxPerMm hiệu chuẩn.
// Tại 0,4 m: ≈ 1,309 mm (cũ 0,87 mm = 20/30).
export const DV_TARGET_ARCMIN = 11.25;
export function getDynamicVergenceTargetHeightMm(distanceM = NEAR_DISTANCE_FALLBACK_M) {
  const d = Number(distanceM) > 0 ? Number(distanceM) : NEAR_DISTANCE_FALLBACK_M;
  const rad = ((DV_TARGET_ARCMIN / 60) * Math.PI) / 180;
  return 2 * d * 1000 * Math.tan(rad / 2);
}
export function getDynamicVergenceTargetFontPx(distanceM, pxPerMm) {
  const ppm = Number(pxPerMm);
  if (!(ppm > 0)) return 0;
  return getDynamicVergenceTargetHeightMm(distanceM) * ppm;
}
// Khoảng cách giữa các chữ tỉ lệ theo cỡ chữ (giữ bố cục cột dọc cũ).
const TARGET_GAP_RATIO = 0.3;
// Bề rộng sidepanel ước lượng (px) — chỉ dùng làm dự phòng khi chưa đo được
// bề rộng vùng vẽ thật (layout chưa sẵn sàng).
const SIDEBAR_WIDTH_PX = 320;
// Chừa mép an toàn để 2 cột chữ không chạm viền màn hình / sidebar.
const EDGE_MARGIN_PX = 12;
// Ước lượng bề rộng 1 ký tự so với font-size (Arial Black).
const LETTER_WIDTH_RATIO = 0.75;

/** Nhãn nút Lưu (ngôn ngữ thiết kế chung: "Lưu kết quả"). */
const SAVE_LABEL = 'Lưu kết quả';

/** Nguồn sự thật duy nhất cho mirror Generic View của Hợp thị động.
 *  Module và adapter Remote cùng gọi hàm thuần này nên không phụ thuộc
 *  window.__remoteAdapters hay thứ tự nạp module. */
export function buildDynamicVergenceMirrorState(mod) {
  const m = mod || {};
  const stepLabels = { blur: 'Nhòe', break: 'Vỡ', recovery: 'Phục hồi' };
  const rawIdx = Number(m._stepIndex);
  const stepIdx = Math.max(0, Math.min(RECORD_STEPS.length,
    Number.isFinite(rawIdx) ? rawIdx : 0));
  const dir = m._direction === 'BO' ? 'BO' : 'BI';
  const pRaw = Number(m._currentPrism);
  const prism = Number.isFinite(pRaw) ? pRaw : 0;
  const prismText = m._atCap ? `> ${prism}Δ` : `${prism}Δ`;
  const done = stepIdx >= RECORD_STEPS.length;
  const stepName = RECORD_STEPS[stepIdx] || 'hoàn tất';
  const mode = m._distanceMode === 'far' ? 'far' : 'near';
  let distM = mode === 'far' ? 4 : 0.4;
  if (typeof m._getDistanceM === 'function') {
    try {
      const d = Number(m._getDistanceM());
      if (Number.isFinite(d) && d > 0) distM = d;
    } catch (e) { /* giữ fallback xác định */ }
  }
  let maxPrism = 0;
  if (typeof m._calcMaxPrism === 'function') {
    try {
      const v = Number(m._calcMaxPrism());
      if (Number.isFinite(v)) maxPrism = v;
    } catch (e) { maxPrism = 0; }
  }
  const results = m._results || {};
  const disp = (v) => {
    if (v === undefined) return '--';
    if (v === null) return 'X';
    const str = String(v);
    return /Δ$/.test(str) ? str : `${str}Δ`;
  };
  const metric = (k, v) => ({ k: String(k), v: v === null || v === undefined || v === '' ? '—' : String(v) });
  const action = (name, label, extra) => Object.assign({ name, label }, extra || {});
  return {
    view: 'generic', testId: m.id || 'dynamic-vergence', label: m.label || '',
    phase: done ? 'Đã ghi đủ 3 mốc' : `Bước ${stepIdx + 1}/3 · ${stepLabels[stepName]}`,
    summary: m._notice || `Hướng ${dir} · Lăng kính ${prismText} · Mốc ${stepLabels[stepName] || 'xong'}`,
    metrics: [
      metric('Cự ly', `${mode === 'far' ? 'Xa' : 'Gần'} ${distM} m`),
      metric('Trần màn hình', `${maxPrism}Δ`),
      metric('Hướng đo', dir),
      metric('Lăng kính', prismText),
      metric('Nhòe', disp(results.blur)),
      metric('Vỡ', disp(results.break)),
      metric('Phục hồi', disp(results.recovery)),
      metric('Bảng điều khiển', m._sidebarHidden ? 'Đang ẩn' : 'Hiện'),
    ],
    choices: [
      { id: 'BI', label: 'BI (Đáy trong)', active: dir === 'BI', action: 'set_direction', value: 'BI' },
      { id: 'BO', label: 'BO (Đáy ngoài)', active: dir === 'BO', action: 'set_direction', value: 'BO' },
    ],
    actions: [
      action('set_dist_near', 'Gần', { active: mode === 'near', tone: 'secondary' }),
      action('set_dist_far', 'Xa', { active: mode === 'far', tone: 'secondary' }),
      action('dec_prism', '◀ −1Δ', { disabled: done, tone: 'secondary' }),
      action('inc_prism', '+1Δ ▶', { disabled: done, tone: 'secondary' }),
      action('dec_prism5', '−5Δ', { disabled: done, tone: 'secondary' }),
      action('inc_prism5', '+5Δ', { disabled: done, tone: 'secondary' }),
      action('record_step', done ? 'Đã hoàn tất' : `Ghi nhận: ${stepLabels[stepName]}`, { disabled: done, tone: 'primary' }),
      action('skip_blur', 'Không Nhòe (X)', { disabled: stepIdx !== 0, tone: 'secondary' }),
      action('toggle_sidebar', 'Ẩn/Hiện bảng', { active: !m._sidebarHidden, tone: 'secondary' }),
      action('reset', '↻ Làm lại', { tone: 'secondary' }),
    ],
    save: { supported: true, enabled: done, saved: false, label: 'Lưu kết quả' },
    note: 'Đo BI/BO: ghi Nhòe → Vỡ → Phục hồi · X = không có Nhòe.',
  };
}

// ================================================================
//  Dynamic Vergence Module
// ================================================================

const dynamicVergence = {
  id: 'dynamic-vergence',
  label: 'Biên độ Hợp thị Động',
  customControls: true,
  steps: ['test'],

  _root: null,
  _board: null,
  _layersContainer: null,
  _redLayer: null,
  _cyanLayer: null,

  _currentPrism: 0,
  _direction: 'BI', // Y văn: đo BI (phân kỳ) trước, BO (quy tụ) sau.
  _atCap: false,    // Đã chạm trần hình học → HUD/EMR ghi "> XΔ".

  _stepIndex: 0,
  _results: {},

  _sidebarHidden: false,
  _targetFontPx: 0,
  _distanceMode: 'near', // Mặc định Gần 0.4 m → đổi sang Xa theo cal.distanceFarM.

  _boundKeydown: null,
  _boundWheel: null,
  _boundResize: null,
  _boundWarnKeydown: null,
  _sessionStartedHandler: null,

  // Thông báo một lần (đã lưu) + cờ chặn bấm lặp khi hộp xác nhận đang mở.
  _notice: null,
  _confirmOpen: false,

  getDistanceGroup() {
    return this._distanceMode === 'far' ? 'FAR' : 'NEAR';
  },

  getMirrorState() {
    return buildDynamicVergenceMirrorState(this);
  },

  _getNearM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    return (cal && Number(cal.distanceNearM) > 0) ? Number(cal.distanceNearM) : NEAR_DISTANCE_FALLBACK_M;
  },

  _getFarM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    return (cal && Number(cal.distanceFarM) > 0) ? Number(cal.distanceFarM) : 4;
  },

  _getDistanceM() {
    const cal = typeof window !== 'undefined' ? window.__calibrator : null;
    const active = (cal && Number(cal.distanceM) > 0) ? Number(cal.distanceM) : null;
    if (this._distanceMode === 'far') {
      if (active !== null && active >= 1) return active;
      return this._getFarM();
    }
    if (active !== null && active < 1) return active;
    return this._getNearM();
  },

  _getTargetFontPx() {
    return getDynamicVergenceTargetFontPx(this._getDistanceM(), getValidPxPerMm());
  },

  /** Đồng bộ lại cỡ chữ 20/45 + gap + trần khi đổi cự ly hoặc resize. */
  _syncTargetMetrics() {
    const pxPerMm = getValidPxPerMm();
    const distanceM = this._getDistanceM();
    this._targetFontPx = getDynamicVergenceTargetFontPx(distanceM, pxPerMm);
    const gapPx = this._targetFontPx * TARGET_GAP_RATIO;
    [this._redLayer, this._cyanLayer].forEach((layer) => {
      if (!layer) return;
      layer.style.fontSize = `${this._targetFontPx}px`;
      layer.style.gap = `${gapPx}px`;
    });
    const maxPrism = this._calcMaxPrism();
    if (this._currentPrism > maxPrism) {
      this._currentPrism = maxPrism;
      this._atCap = true;
    }
    this._updateLayers();
    this._updateHUD();
  },

  /**
   * Trần lăng kính theo bề rộng vùng vẽ thật (đo trực tiếp stage).
   * Đo trực tiếp thay vì trừ hằng số 320 px để panel hẹp trên màn 390 không
   * khóa biên độ xuống còn 2Δ; vẫn bảo đảm 2 cột chữ không chạm mép / panel.
   */
  _calcMaxPrism() {
    const pxPerMm = getValidPxPerMm();
    if (!pxPerMm) return 0;

    const distanceM = this._getDistanceM();
    const fontSizePx = this._targetFontPx || this._getTargetFontPx();
    const halfLetterPx = (fontSizePx * LETTER_WIDTH_RATIO) / 2;

    let drawWidth = 0;
    if (this._layersContainer) drawWidth = this._layersContainer.clientWidth;
    if (!drawWidth && this._board) {
      // Dự phòng khi chưa layout xong: trừ bề rộng panel ước lượng.
      drawWidth = this._board.clientWidth - (this._sidebarHidden ? 0 : SIDEBAR_WIDTH_PX);
    }

    const model = getDistanceModel();
    if (model && typeof model.getDynamicVergenceMaxPrism === 'function') {
      return model.getDynamicVergenceMaxPrism({
        distanceM,
        pxPerMm,
        fontSizePx,
        drawWidth,
      });
    }

    // offset mỗi kênh cho 1Δ = 10 * distanceM * pxPerMm / 2
    const pxPerPrismPerChannel = (10 * distanceM * pxPerMm) / 2;
    if (drawWidth <= 0 || pxPerPrismPerChannel <= 0) return 0;

    const usableHalf = drawWidth / 2 - EDGE_MARGIN_PX - halfLetterPx;
    if (usableHalf <= 0) return 0;
    return Math.max(0, Math.floor(usableHalf / pxPerPrismPerChannel));
  },

  _calcChannelOffset() {
    const pxPerMm = getValidPxPerMm();
    if (!pxPerMm) return 0;

    const distanceM = this._getDistanceM();

    // 1 Prism (Δ) = 10mm lệch tại 1m
    const totalDeviationMm = this._currentPrism * 10 * distanceM;
    const totalDeviationPx = totalDeviationMm * pxPerMm;

    return totalDeviationPx / 2; // Chia đôi lượng tịnh tiến cho 2 mắt
  },

  _updateLayers() {
    if (!this._redLayer || !this._cyanLayer) return;

    const offset = this._calcChannelOffset();

    if (this._direction === 'BO') {
      this._redLayer.style.transform = `translateX(${-offset}px)`;
      this._cyanLayer.style.transform = `translateX(${offset}px)`;
    } else {
      this._redLayer.style.transform = `translateX(${offset}px)`;
      this._cyanLayer.style.transform = `translateX(${-offset}px)`;
    }
  },

  /** Vỏ giao diện: Khuôn B — stage quang học (trái) + sidepanel điều khiển (phải). */
  _initDOM() {
    const distanceM = this._getDistanceM();
    const pxPerMm = getValidPxPerMm();
    this._targetFontPx = getDynamicVergenceTargetFontPx(distanceM, pxPerMm);
    const isFar = this._distanceMode === 'far';
    const nearM = formatDistanceM(this._getNearM(), NEAR_DISTANCE_FALLBACK_M);
    const farM = formatDistanceM(this._getFarM(), 4);

    if (this._boundWarnKeydown) {
      document.removeEventListener('keydown', this._boundWarnKeydown);
      this._boundWarnKeydown = null;
    }

    this._board.innerHTML = '';
    this._board.style.backgroundColor = '#FFFFFF';
    this._board.style.position = 'relative';
    this._board.style.overflow = 'hidden';

    const root = document.createElement('div');
    root.id = 'dv-root';
    root.className = 'vt-shell vt-shell--split dv-shell';
    root.setAttribute('data-test', 'dynamic-vergence-root');

    root.innerHTML = `
      <div id="dv-stage" class="vt-stage dv-stage" data-test="dv-stage">
        <div id="dv-layers-container" class="dv-layers"></div>
        <button type="button" id="dv-show-sidebar" class="vt-btn vt-btn--secondary dv-show-sidebar"
          data-test="dv-show-sidebar">Hiện bảng (H)</button>
      </div>

      <aside id="dv-sidebar" class="vt-sidepanel dv-sidebar"
        aria-label="Bảng điều khiển Biên độ Hợp thị Động">
        <header class="dv-head vt-hud--top">
          <h1 class="dv-title">Biên độ Hợp thị Động</h1>

          <div class="dv-mode-seg vt-segmented" role="group" aria-label="Cự ly khám">
            <button type="button" class="vt-btn vt-btn--secondary" data-test="dv-mode-near"
              aria-pressed="${!isFar ? 'true' : 'false'}">Gần (${nearM}m)</button>
            <button type="button" class="vt-btn vt-btn--secondary" data-test="dv-mode-far"
              aria-pressed="${isFar ? 'true' : 'false'}">Xa (${farM}m)</button>
          </div>

          <div class="dv-head__chips">
            <span class="vt-hud__chip" data-test="dv-distance">
              <span class="vt-hud__label">Khoảng cách:</span>
              <span class="vt-hud__value" id="dv-distance-value">${formatDistanceM(distanceM, NEAR_DISTANCE_FALLBACK_M)}m</span>
            </span>
            <span class="vt-hud__chip dv-cap-chip" data-test="dv-max-prism">
              <span class="vt-hud__label">Trần:</span>
              <span class="vt-hud__value" id="dv-max-prism-val">0Δ</span>
            </span>
            <span class="vt-hud__chip" data-test="dv-step-chip">
              <span class="vt-hud__label">Tiến độ:</span>
              <span class="vt-hud__value" id="dv-step-val">1/3</span>
            </span>
          </div>

          <div class="dv-metric">
            <span class="dv-kicker">Lăng Kính (Prism)</span>
            <span class="dv-prism-value" id="dv-prism-val">0Δ</span>
          </div>

          <p class="dv-eyewear">[<span class="dv-eyewear__od">ĐỎ MẮT PHẢI</span> – <span
            class="dv-eyewear__os">XANH MẮT TRÁI</span>]</p>
        </header>

        <div class="vt-banner vt-banner--warning dv-narrow-warning" data-test="dv-narrow-warning" hidden>
          Màn hình hẹp: trần lăng kính đo xa chỉ <strong id="dv-narrow-max">0Δ</strong> (&lt; 4Δ) —
          dùng TV/màn lớn, bấm <kbd>H</kbd> ẩn bảng hoặc chuyển về Gần.
        </div>

        <p class="dv-instruction">
          <strong>Quy trình:</strong> đo <strong>BI</strong> (phân kỳ) trước rồi <strong>BO</strong>.
          Tăng/giảm <strong>1Δ</strong>, ghi <strong>Nhòe → Vỡ → Phục hồi</strong>.
          Bấm <kbd>H</kbd> ẩn bảng khi cần tách định thị ngoại vi.
        </p>

        <p class="dv-far-bi-hint" data-test="dv-far-bi-hint" hidden>
          BI xa sinh lý thường không có điểm Nhòe — bấm <kbd>X</kbd> Không Nhòe nếu thấy tách đôi trực tiếp.
        </p>

        <section class="dv-results" aria-label="Kết quả 3 mốc đo">
          <div class="dv-result dv-result--blur" data-test="dv-result-blur">
            <div class="dv-result__row">
              <span class="dv-result__label">Nhòe (Blur)</span>
              <span id="dv-res-blur" class="dv-result__value">--</span>
            </div>
            <span class="dv-result__state" id="dv-state-blur">Chưa ghi</span>
            <div class="dv-result__hint">${STEP_HINTS.blur}</div>
          </div>

          <div class="dv-result dv-result--break" data-test="dv-result-break">
            <div class="dv-result__row">
              <span class="dv-result__label">Vỡ (Break)</span>
              <span id="dv-res-break" class="dv-result__value">--</span>
            </div>
            <span class="dv-result__state" id="dv-state-break">Chưa ghi</span>
            <div class="dv-result__hint">${STEP_HINTS.break}</div>
          </div>

          <div class="dv-result dv-result--recovery" data-test="dv-result-recovery">
            <div class="dv-result__row">
              <span class="dv-result__label">Phục hồi (Recovery)</span>
              <span id="dv-res-recovery" class="dv-result__value">--</span>
            </div>
            <span class="dv-result__state" id="dv-state-recovery">Chưa ghi</span>
            <div class="dv-result__hint" hidden>${STEP_HINTS.recovery}</div>
          </div>
        </section>

        <div class="dv-controls">
          <h2 class="dv-controls__title">Điều khiển lăng kính</h2>
          <div class="dv-controls__row">
            <button type="button" id="btn-dec-prism" class="vt-btn vt-btn--secondary">◀ Giảm 1Δ</button>
            <button type="button" id="btn-inc-prism" class="vt-btn vt-btn--secondary">Tăng 1Δ ▶</button>
          </div>
          <button type="button" id="btn-toggle-dir" class="vt-btn vt-btn--secondary dv-btn--toggle"
            aria-pressed="false" title="Space — đổi chiều lăng kính (xóa 3 mốc đang đo)">
            <span id="dv-dir-label">Đổi: Đáy Trong (BI)</span>
          </button>
          <button type="button" id="btn-record-step" class="vt-btn vt-btn--primary dv-btn--record">
            <span id="dv-record-label">Ghi nhận: Nhòe</span>
          </button>
          <button type="button" id="dv-skip-blur-btn" class="vt-btn vt-btn--secondary dv-btn--skip"
            title="Phím X">[X] Không Nhòe</button>
        </div>

        <div class="dv-session">
          ${renderNoSessionBanner({
            message: '⚠️ Chưa mở phiên khám.',
            bannerId: 'dv-no-session',
            startButtonId: 'dv-start-exam-btn',
            startButtonTestId: 'dv-start-exam-btn',
            hidden: !!window.__currentExam,
          })}
        </div>

        <div class="dv-actions vt-hud-bottom">
          <div class="vt-hud-bottom__actions">
            <button type="button" id="dv-reset-btn" class="vt-btn vt-btn--secondary"
              data-test="dv-reset-btn">↻ Làm lại</button>
            <button type="button" id="dv-toggle-sidebar" class="vt-btn vt-btn--ghost dv-btn--sidebar-toggle">
              Ẩn bảng (H)
            </button>
            <button type="button" id="dv-save-btn" class="vt-btn vt-btn--save dv-save-btn"
              data-test="dv-save-btn" style="display: none;">
              <span data-vt-save-label>${SAVE_LABEL}</span>
            </button>
            ${renderVtDocsLink({ href: VT_DOCS_HREF.dynamicVergence, testId: 'dv-doc-link' })}
          </div>
          <div class="vt-hud-bottom__foot">
            <p class="vt-hud-bottom__hint">Enter ghi · S lưu</p>
          </div>
        </div>

        <p id="dv-status" class="dv-status" role="status" data-test="dv-status"></p>

        <p class="dv-kbd">
          <kbd>←</kbd> <kbd>→</kbd>/cuộn: ±1Δ · <kbd>Space</kbd>: BI/BO ·
          <kbd>Enter</kbd>: ghi · <kbd>X</kbd>: không nhòe · <kbd>H</kbd>: ẩn/hiện bảng
        </p>
      </aside>
    `;

    this._board.appendChild(root);
    this._root = root;

    this._layersContainer = document.getElementById('dv-layers-container');

    // --- KHU VỰC THỊ GIÁC (2 LỚP ANACLYPH) ---
    const layerStyle = `
      position: absolute; display: flex; flex-direction: column;
      align-items: center; font-family: 'Arial', sans-serif;
      font-weight: 900; mix-blend-mode: multiply; pointer-events: none;
      transition: transform 0.1s linear;
    `;

    this._redLayer = document.createElement('div');
    this._redLayer.id = 'dv-red-layer';
    this._redLayer.style.cssText = layerStyle;
    this._redLayer.style.gap = `${this._targetFontPx * TARGET_GAP_RATIO}px`;
    this._redLayer.style.fontSize = `${this._targetFontPx}px`;
    this._redLayer.style.color = getDynamicVergenceRightEyeColor();

    this._cyanLayer = document.createElement('div');
    this._cyanLayer.id = 'dv-cyan-layer';
    this._cyanLayer.style.cssText = layerStyle;
    this._cyanLayer.style.gap = `${this._targetFontPx * TARGET_GAP_RATIO}px`;
    this._cyanLayer.style.fontSize = `${this._targetFontPx}px`;
    this._cyanLayer.style.color = getDynamicVergenceLeftEyeColor();

    TEST_LETTERS.forEach(letter => {
      const spanR = document.createElement('div'); spanR.textContent = letter; spanR.style.lineHeight = '1';
      const spanC = document.createElement('div'); spanC.textContent = letter; spanC.style.lineHeight = '1';
      this._redLayer.appendChild(spanR);
      this._cyanLayer.appendChild(spanC);
    });

    this._layersContainer.appendChild(this._redLayer);
    this._layersContainer.appendChild(this._cyanLayer);

    this._wire();
  },

  _wire() {
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };

    on('btn-dec-prism', () => this._adjustPrism(-1));
    on('btn-inc-prism', () => this._adjustPrism(1));
    // Đổi hướng / làm lại khi đã có số đo → hỏi xác nhận (không mất dữ liệu âm thầm).
    on('btn-toggle-dir', () => this._requestDirectionChange());
    on('btn-record-step', () => this._recordStep());
    on('dv-skip-blur-btn', () => this._skipBlur());
    on('dv-toggle-sidebar', () => this._toggleSidebar());
    on('dv-show-sidebar', () => this._toggleSidebar());
    on('dv-save-btn', () => this._dispatchResult());
    on('dv-reset-btn', () => this._requestReset());
    // Nút Gần/Xa chỉ có data-test (không có id) → wire bằng data-test.
    const onTest = (testId, fn) => {
      const el = document.querySelector(`[data-test="${testId}"]`);
      if (el) el.addEventListener('click', fn);
    };
    onTest('dv-mode-near', () => this._requestDistanceModeChange('near'));
    onTest('dv-mode-far', () => this._requestDistanceModeChange('far'));

    on('dv-start-exam-btn', () => {
      const btn = document.getElementById('start-exam-btn');
      if (btn) btn.click();
    });

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateHUD();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
  },

  /** Đổi cự ly Gần/Xa: hỏi xác nhận nếu đang có số đo dở (trừ Remote). */
  _setDistanceMode(mode, options = {}) {
    const target = mode === 'far' ? 'far' : 'near';

    const apply = () => {
      this._distanceMode = target;
      this._direction = 'BI';
      this._currentPrism = 0;
      this._stepIndex = 0;
      this._results = {};
      this._atCap = false;
      this._notice = null;
      if (typeof window.__applyDistanceGroup === 'function') window.__applyDistanceGroup(this.id);
      if (typeof window.updateDistanceIndicator === 'function') window.updateDistanceIndicator();
      this.render(0);
    };

    if (target === this._distanceMode) {
      if (options.skipConfirm === true) {
        apply();
        return true;
      }
      return true;
    }

    if (options.skipConfirm === true || !this._hasPendingMeasurements()) {
      apply();
      return true;
    }
    if (this._confirmOpen) return false;

    const nextLabel = target === 'far' ? 'Xa' : 'Gần';
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: `Đổi cự ly sang ${nextLabel}?`,
      message: `Đang có số đo dở ở cự ly ${this._distanceMode === 'far' ? 'Xa' : 'Gần'}. Đổi cự ly sẽ xóa 3 mốc vừa ghi và đưa lăng kính về 0Δ.`,
      confirmLabel: 'Đổi cự ly & xóa số đo',
      cancelLabel: 'Giữ lại',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) apply();
    });
    return false;
  },

  _requestDistanceModeChange(mode) {
    this._setDistanceMode(mode);
  },

  _metricDisplay(value) {
    if (value === undefined) return '--';
    if (value === null) return 'X';
    const str = String(value);
    return /Δ$/.test(str) ? str : `${str}Δ`;
  },

  _metricNumber(value) {
    if (value === null || value === undefined) return null;
    const match = String(value).match(/-?\d+(?:[.,]\d+)?/);
    return match ? parseFloat(match[0].replace(',', '.')) : null;
  },

  /** Dòng trạng thái bằng chữ (không chỉ dựa vào màu). */
  _statusMessage() {
    if (this._notice) return { text: this._notice, tone: null };

    const total = RECORD_STEPS.length;
    if (this._stepIndex >= total) {
      if (!window.__currentExam) {
        return {
          text: 'Đã ghi đủ 3 mốc nhưng CHƯA mở phiên khám — số đo vẫn giữ trên màn hình. Bấm “Bắt đầu khám” rồi lưu lại.',
          tone: 'warning',
        };
      }
      return { text: 'Đã ghi đủ 3 mốc — kiểm tra số đo rồi bấm “Lưu kết quả”.', tone: null };
    }

    const step = STEP_META[this._stepIndex] || STEP_META[0];
    const dirText = this._direction === 'BO'
      ? 'BO (đáy ngoài — quy tụ)'
      : 'BI (đáy trong — phân kỳ)';
    const capNote = this._atCap
      ? ` · Đã chạm trần màn hình: mốc sẽ ghi “> ${this._currentPrism}Δ”.`
      : '';

    return {
      text: `Bước ${this._stepIndex + 1}/${total} · ${step.label} · ${dirText}${capNote}`,
      tone: this._atCap ? 'warning' : null,
    };
  },

  _updateHUD() {
    const pVal = document.getElementById('dv-prism-val');
    const dirBtn = document.getElementById('btn-toggle-dir');
    const dirLabel = document.getElementById('dv-dir-label');
    const recordBtn = document.getElementById('btn-record-step');
    const recordLabel = document.getElementById('dv-record-label');
    const skipBtn = document.getElementById('dv-skip-blur-btn');
    const stepVal = document.getElementById('dv-step-val');
    const saveBtn = document.getElementById('dv-save-btn');

    const isFar = this._distanceMode === 'far';
    const root = document.getElementById('dv-root');
    const nearBtn = root ? root.querySelector('[data-test="dv-mode-near"]') : null;
    const farBtn = root ? root.querySelector('[data-test="dv-mode-far"]') : null;
    if (nearBtn) nearBtn.setAttribute('aria-pressed', isFar ? 'false' : 'true');
    if (farBtn) farBtn.setAttribute('aria-pressed', isFar ? 'true' : 'false');

    const distanceVal = document.getElementById('dv-distance-value');
    if (distanceVal) distanceVal.textContent = `${formatDistanceM(this._getDistanceM(), NEAR_DISTANCE_FALLBACK_M)}m`;

    const maxPrism = this._calcMaxPrism();
    const maxChipVal = document.getElementById('dv-max-prism-val');
    if (maxChipVal) maxChipVal.textContent = `${maxPrism}Δ`;
    const narrowWarn = document.querySelector('[data-test="dv-narrow-warning"]');
    if (narrowWarn) {
      const showWarn = isFar && maxPrism < 4;
      narrowWarn.hidden = !showWarn;
      const narrowMax = document.getElementById('dv-narrow-max');
      if (narrowMax) narrowMax.textContent = `${maxPrism}Δ`;
    }

    const farBiHint = document.querySelector('[data-test="dv-far-bi-hint"]');
    const showFarBiHint = isFar && this._direction === 'BI' && this._stepIndex === 0;
    if (farBiHint) farBiHint.hidden = !showFarBiHint;
    if (skipBtn) {
      skipBtn.textContent = (isFar && this._direction === 'BI')
        ? '[X] Không Nhòe (chuẩn BI xa)'
        : '[X] Không Nhòe';
    }

    if (pVal) pVal.textContent = this._atCap ? `> ${this._currentPrism}Δ` : `${this._currentPrism}Δ`;

    if (dirBtn) {
      dirBtn.classList.toggle('is-bo', this._direction === 'BO');
      dirBtn.classList.toggle('is-bi', this._direction === 'BI');
      dirBtn.setAttribute('aria-pressed', this._direction === 'BO' ? 'true' : 'false');
    }
    if (dirLabel) {
      dirLabel.textContent = this._direction === 'BO'
        ? 'Đổi: Đáy Ngoài (BO)'
        : 'Đổi: Đáy Trong (BI)';
    }

    // Giá trị 3 mốc + trạng thái từng mốc (chữ, không chỉ màu).
    RECORD_STEPS.forEach((key, i) => {
      const valueEl = document.getElementById(`dv-res-${key}`);
      if (valueEl) valueEl.textContent = this._metricDisplay(this._results[key]);

      const stateEl = document.getElementById(`dv-state-${key}`);
      const done = this._results[key] !== undefined;
      const active = !done && i === this._stepIndex;
      if (stateEl) {
        stateEl.textContent = done ? 'Đã ghi' : (active ? 'Đang đo' : 'Chưa ghi');
        if (done) stateEl.setAttribute('data-tone', 'done');
        else if (active) stateEl.setAttribute('data-tone', 'active');
        else stateEl.removeAttribute('data-tone');
      }

      const card = valueEl ? valueEl.closest('.dv-result') : null;
      if (card) {
        card.classList.toggle('is-done', done);
        card.classList.toggle('is-active', active);
      }

      const hint = card ? card.querySelector('.dv-result__hint') : null;
      if (hint) hint.hidden = !active;
    });

    if (stepVal) {
      stepVal.textContent = `${Math.min(this._stepIndex + 1, RECORD_STEPS.length)}/${RECORD_STEPS.length}`;
    }

    // Nhãn nút Ghi nhận theo bước hiện tại.
    if (recordLabel) {
      if (this._stepIndex === 0) recordLabel.textContent = 'Ghi nhận: Nhòe';
      else if (this._stepIndex === 1) recordLabel.textContent = 'Ghi nhận: Vỡ';
      else if (this._stepIndex === 2) recordLabel.textContent = 'Ghi nhận: Phục hồi';
      else recordLabel.textContent = 'Đã hoàn tất';
    }
    if (recordBtn) {
      const complete = this._stepIndex >= RECORD_STEPS.length;
      recordBtn.classList.toggle('is-complete', complete);
      recordBtn.disabled = complete;
    }

    // Chỉ cho bỏ qua Nhòe ở bước Blur.
    if (skipBtn) skipBtn.hidden = this._stepIndex !== 0;

    // Nút Lưu chỉ hiện khi đã ghi đủ 3 mốc (kể cả Blur = X).
    if (saveBtn) saveBtn.style.display = this._stepIndex >= RECORD_STEPS.length ? 'block' : 'none';

    // Banner chưa mở phiên khám.
    const banner = document.getElementById('dv-no-session');
    if (banner) banner.hidden = !!window.__currentExam;

    // Dòng trạng thái.
    const status = document.getElementById('dv-status');
    if (status) {
      const { text, tone } = this._statusMessage();
      status.textContent = text;
      if (tone) status.setAttribute('data-tone', tone);
      else status.removeAttribute('data-tone');
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _toast(message, type = 'info') {
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(message, type);
    } else {
      console.warn(message);
    }
  },

  _adjustPrism(delta) {
    if (this._stepIndex >= RECORD_STEPS.length) return; // Khóa điều khiển lăng kính nếu đã đo xong

    this._notice = null;

    const maxPrism = this._calcMaxPrism();
    const next = this._currentPrism + delta;

    if (next < 0) {
      this._currentPrism = 0;
      this._atCap = false;
    } else if (next > maxPrism) {
      const firstHit = !this._atCap;
      this._currentPrism = maxPrism;
      this._atCap = true;
      if (firstHit) {
        this._toast(`Đã chạm trần màn hình: > ${maxPrism}Δ (không thể tăng tiếp mà không che khuất mục tiêu).`, 'warning');
      }
    } else {
      this._currentPrism = next;
      this._atCap = false;
    }

    this._updateLayers();
    this._updateHUD();
  },

  _resetControls() {
    const saveBtn = document.getElementById('dv-save-btn');
    const recordBtn = document.getElementById('btn-record-step');
    if (saveBtn) saveBtn.style.display = 'none';
    if (recordBtn) {
      recordBtn.classList.remove('is-complete');
      recordBtn.disabled = false;
    }
  },

  _toggleDirection() {
    this._direction = this._direction === 'BO' ? 'BI' : 'BO';
    // Đổi hướng phải xóa toàn bộ số đo dở của hướng cũ (tránh trộn BO/BI).
    this._currentPrism = 0;
    this._stepIndex = 0;
    this._results = {};
    this._atCap = false;
    this._notice = null;
    this._resetControls();
    this._updateLayers();
    this._updateHUD();
  },

  /** Có số đo đang giữ trên màn hình? (dùng để hỏi trước thao tác xóa) */
  _hasPendingMeasurements() {
    return this._stepIndex > 0 || Object.keys(this._results).length > 0;
  },

  /** Đổi hướng qua UI (nút/Space): hỏi xác nhận nếu đang có số đo dở. */
  _requestDirectionChange() {
    if (this._confirmOpen) return;
    if (!this._hasPendingMeasurements()) {
      this._toggleDirection();
      return;
    }

    const next = this._direction === 'BO' ? 'BI' : 'BO';
    this._confirmOpen = true;
    confirmDestructiveAction({
      title: 'Đổi hướng lăng kính?',
      message: `Đang có số đo dở của hướng ${this._direction}. Đổi sang ${next} sẽ xóa 3 mốc vừa ghi và đưa lăng kính về 0Δ.`,
      confirmLabel: 'Đổi hướng & xóa số đo',
      cancelLabel: 'Giữ lại',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) this._toggleDirection();
    });
  },

  /** Làm lại qua UI: hỏi xác nhận nếu đang có số đo dở. */
  _requestReset() {
    if (this._confirmOpen) return;
    if (!this._hasPendingMeasurements()) {
      this._resetTest();
      return;
    }

    this._confirmOpen = true;
    confirmDestructiveAction({
      title: 'Làm lại từ đầu?',
      message: 'Số đo 3 mốc đang giữ trên màn hình sẽ bị xóa (hướng đo giữ nguyên).',
      confirmLabel: 'Xóa & làm lại',
      cancelLabel: 'Giữ lại',
      type: 'warning',
    }).then((ok) => {
      this._confirmOpen = false;
      if (ok) this._resetTest();
    });
  },

  _recordStep() {
    if (this._stepIndex >= RECORD_STEPS.length) return;

    this._notice = null;
    const stepName = RECORD_STEPS[this._stepIndex];

    if (stepName === 'break') {
      const blurNum = this._metricNumber(this._results.blur);
      if (this._results.blur !== null && this._results.blur !== undefined &&
          blurNum !== null && this._currentPrism < blurNum) {
        this._toast(`Cảnh báo: Điểm Nhòe (${blurNum}Δ) lớn hơn Điểm Vỡ (${this._currentPrism}Δ). Kiểm tra lại thứ tự đo.`, 'warning');
      }
    }

    if (stepName === 'recovery') {
      const breakNum = this._metricNumber(this._results.break);
      if (breakNum !== null && this._currentPrism > breakNum) {
        this._toast(`Cảnh báo: Phục Hồi (${this._currentPrism}Δ) lớn hơn Điểm Vỡ (${breakNum}Δ). Kiểm tra lại thứ tự đo.`, 'warning');
      }
    }

    this._results[stepName] = this._atCap ? `> ${this._currentPrism}Δ` : this._currentPrism;
    this._stepIndex++;
    this._updateHUD();
  },

  _skipBlur() {
    if (this._stepIndex !== 0) return;
    this._notice = null;
    this._results.blur = null;
    this._stepIndex = 1;
    this._toast('Đã ghi Không có Nhòe (X) cho mốc Blur.', 'info');
    this._updateHUD();
  },

  _resetTest() {
    this._currentPrism = 0;
    this._stepIndex = 0;
    this._results = {};
    this._atCap = false;
    this._notice = null;
    this._resetControls();

    this._updateLayers();
    this._updateHUD();
  },

  /**
   * Ẩn/hiện bảng điều khiển. Khi ẩn, vùng đo mở rộng hết bề rộng
   * (loại bỏ khóa dung hợp ngoại vi từ thanh điều khiển).
   */
  _toggleSidebar() {
    this._sidebarHidden = !this._sidebarHidden;

    const root = this._root || document.getElementById('dv-root');
    const sidebar = document.getElementById('dv-sidebar');
    const layers = this._layersContainer || document.getElementById('dv-layers-container');
    const showBtn = document.getElementById('dv-show-sidebar');

    if (root) root.classList.toggle('is-sidebar-hidden', this._sidebarHidden);
    if (sidebar) sidebar.classList.toggle('dv-sidebar--hidden', this._sidebarHidden);
    if (layers) layers.classList.toggle('dv-layers--full', this._sidebarHidden);
    if (showBtn) showBtn.classList.toggle('is-visible', this._sidebarHidden);

    // Thu hẹp lại khi hiện bảng điều khiển: không để mục tiêu chui dưới panel.
    if (!this._sidebarHidden) {
      const maxPrism = this._calcMaxPrism();
      if (this._currentPrism > maxPrism) {
        this._currentPrism = maxPrism;
        this._atCap = true;
      }
    }

    this._updateLayers();
    this._updateHUD();
  },

  refreshColors() {
    if (!this._redLayer || !this._cyanLayer) return false;
    this._redLayer.style.color = getDynamicVergenceRightEyeColor();
    this._cyanLayer.style.color = getDynamicVergenceLeftEyeColor();
    return true;
  },

  /**
   * Lưu kết quả vào phiên khám. Trả về false và GIỮ NGUYÊN số đo khi chưa
   * mở phiên khám để KTV có thể mở phiên rồi lưu lại.
   */
  saveResults() {
    if (this._stepIndex < RECORD_STEPS.length) {
      this._toast('Chưa ghi đủ 3 mốc (Nhòe / Vỡ / Phục hồi).', 'warning');
      return false;
    }

    if (!window.__currentExam) {
      this._toast('Chưa mở phiên khám — số đo vẫn được giữ trên màn hình. Hãy bấm "Bắt đầu khám" rồi lưu lại.', 'warning');
      this._updateHUD();
      return false;
    }

    const distanceM = this._getDistanceM();
    const model = getDistanceModel();
    let payload;
    if (model && typeof model.buildDynamicVergencePayload === 'function') {
      payload = model.buildDynamicVergencePayload({
        direction: this._direction,
        distanceMode: this._distanceMode,
        distanceM,
        results: {
          blur: this._results.blur !== undefined ? this._results.blur : null,
          break: this._results.break !== undefined ? this._results.break : null,
          recovery: this._results.recovery !== undefined ? this._results.recovery : null,
        },
      });
    } else {
      payload = {
        test_type: 'Dynamic_Fusional_Vergence',
        direction: this._direction,
        distance_mode: this._distanceMode,
        clinical_metrics: {
          'Chế độ cự ly': this._distanceMode === 'far' ? 'Nhìn xa' : 'Nhìn gần',
          'Hướng đo': this._direction,
          'Khoảng cách (m)': distanceM,
          blur: this._results.blur !== undefined ? this._results.blur : null,
          break: this._results.break !== undefined ? this._results.break : null,
          recovery: this._results.recovery !== undefined ? this._results.recovery : null
        }
      };
    }

    const event = new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true });
    document.dispatchEvent(event);
    this._resetTest();
    this._notice = 'Đã lưu kết quả vào hồ sơ phiên khám.';
    this._updateHUD();
    return true;
  },

  _dispatchResult() {
    return this.saveResults();
  },

  _showCalibrationWarning() {
    const board = this._board || document.getElementById('display-board');
    if (!board) return;
    board.style.backgroundColor = '';
    board.innerHTML = `
      <section class="vt-intro dv-gate" data-test="dv-calib-gate">
        <h1 class="vt-intro__title">⚠️ Yêu cầu hiệu chuẩn</h1>
        <p class="vt-intro__text">
          Bài test Hợp thị Động yêu cầu đo kích thước pixel (px/mm) và khoảng cách khám
          để tính chính xác độ lệch Lăng kính (Prism Diopters).
        </p>
        <div class="vt-intro__actions">
          <button type="button" id="dv-warn-back" class="vt-btn vt-btn--secondary">← Đóng (Esc)</button>
          <button type="button" id="dv-warn-calib" class="vt-btn vt-btn--primary">▶ Hiệu chỉnh ngay</button>
        </div>
      </section>
    `;

    const backBtn = document.getElementById('dv-warn-back');
    if (backBtn) backBtn.addEventListener('click', () => document.dispatchEvent(new CustomEvent('app:back')));
    const calibBtn = document.getElementById('dv-warn-calib');
    if (calibBtn) calibBtn.addEventListener('click', () => {
      if (window.__ccCal && typeof window.__ccCal.showModal === 'function') window.__ccCal.showModal();
      else if (window.__calibrator && typeof window.__calibrator.showModal === 'function') window.__calibrator.showModal();
    });

    if (this._boundWarnKeydown) document.removeEventListener('keydown', this._boundWarnKeydown);
    this._boundWarnKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('app:back'));
      }
    };
    document.addEventListener('keydown', this._boundWarnKeydown);
  },

  _onKeydown(e) {
    // Đang mở hộp xác nhận: nhường bàn phím cho modal.
    if (this._confirmOpen) return;

    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        this._adjustPrism(-1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        this._adjustPrism(1);
        break;
      case ' ':
        e.preventDefault();
        this._requestDirectionChange();
        break;
      case 'Enter':
        e.preventDefault();
        this._recordStep();
        break;
      case 'x':
      case 'X':
        e.preventDefault();
        this._skipBlur();
        break;
      case 'h':
      case 'H':
        e.preventDefault();
        this._toggleSidebar();
        break;
      case 'd':
      case 'D':
        if (isEditableKeyboardTarget(e.target) || hasOpenModalOrMenu()) break;
        e.preventDefault();
        this._setDistanceMode(this._distanceMode === 'far' ? 'near' : 'far');
        break;
    }
  },

  _onWheel(e) {
    e.preventDefault();
    if (e.deltaY < 0) this._adjustPrism(1);
    else this._adjustPrism(-1);
  },

  render(idx) {
    this._board = document.getElementById('display-board');
    if (!this._board) return;

    if (!getValidPxPerMm()) {
      this._showCalibrationWarning();
      return;
    }

    this._initDOM();
    this._updateLayers();
    this._updateHUD();

    if (!this._boundKeydown) {
      this._boundKeydown = this._onKeydown.bind(this);
      document.addEventListener('keydown', this._boundKeydown);
    }
    if (!this._boundWheel) {
      this._boundWheel = this._onWheel.bind(this);
      // Lưu ý: Cờ { passive: false } giúp ngăn trình duyệt cuộn trang khi lăn chuột
      document.addEventListener('wheel', this._boundWheel, { passive: false });
    }
    if (!this._boundResize) {
      this._boundResize = () => this._syncTargetMetrics();
      window.addEventListener('resize', this._boundResize);
    }
  },

  cleanup() {
    if (this._boundKeydown) document.removeEventListener('keydown', this._boundKeydown);
    if (this._boundWarnKeydown) document.removeEventListener('keydown', this._boundWarnKeydown);
    if (this._boundWheel) document.removeEventListener('wheel', this._boundWheel);
    if (this._boundResize) window.removeEventListener('resize', this._boundResize);
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._boundKeydown = null;
    this._boundWarnKeydown = null;
    this._boundWheel = null;
    this._boundResize = null;
    this._sessionStartedHandler = null;
    this._redLayer = null;
    this._cyanLayer = null;
    this._layersContainer = null;
    this._root = null;

    // Mỗi lần mở lại bài test bắt đầu ở BI (chuẩn đo BI trước BO).
    this._direction = 'BI';
    this._currentPrism = 0;
    this._stepIndex = 0;
    this._results = {};
    this._atCap = false;
    this._sidebarHidden = false;
    this._targetFontPx = 0;
    this._notice = null;
    this._confirmOpen = false;
    this._distanceMode = 'near';

    if (this._board) {
      this._board.innerHTML = '';
      this._board.style.backgroundColor = '';
      this._board.style.position = '';
      this._board.style.overflow = '';
    }
  },
};

export default dynamicVergence;
