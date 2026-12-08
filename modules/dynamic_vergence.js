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
 */

import { getValidPxPerMm } from '../js/calibration.js';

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

// Mục tiêu chuẩn Scheiman & Wick: 20/30 tại 40 cm ≈ 0,87 mm chiều cao chữ.
const TARGET_HEIGHT_MM = 0.87;
// Khoảng cách giữa các chữ tỉ lệ theo cỡ chữ (giữ bố cục cột dọc cũ).
const TARGET_GAP_RATIO = 0.3;
// Bài đo Nhìn Gần chuẩn 0,4 m (khớp nhóm NEAR trong main.js).
const NEAR_DISTANCE_FALLBACK_M = 0.4;
// Bề rộng sidebar HUD (px) — dùng cho trần lăng kính + ẩn/hiện HUD.
const SIDEBAR_WIDTH_PX = 320;
// Chừa mép an toàn để 2 cột chữ không chạm viền màn hình / sidebar.
const EDGE_MARGIN_PX = 12;
// Ước lượng bề rộng 1 ký tự so với font-size (Arial Black).
const LETTER_WIDTH_RATIO = 0.75;

// ================================================================
//  Dynamic Vergence Module
// ================================================================

const dynamicVergence = {
  id: 'dynamic-vergence',
  label: 'Biên độ Hợp thị Động',
  customControls: true,
  steps: ['test'],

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

  _boundKeydown: null,
  _boundWheel: null,

  _getDistanceM() {
    const cal = window.__calibrator;
    return (cal && cal.distanceM > 0) ? cal.distanceM : NEAR_DISTANCE_FALLBACK_M;
  },

  /**
   * Trần lăng kính theo chiều rộng vùng vẽ thực tế (board trừ sidebar).
   * Bảo đảm 2 cột chữ không chạm mép màn hình và không chui dưới sidebar.
   */
  _calcMaxPrism() {
    const pxPerMm = getValidPxPerMm();
    if (!pxPerMm) return 0;

    const distanceM = this._getDistanceM();
    const fontSizePx = this._targetFontPx || (TARGET_HEIGHT_MM * pxPerMm);
    const halfLetterPx = (fontSizePx * LETTER_WIDTH_RATIO) / 2;

    let drawWidth = 0;
    if (this._board) {
      drawWidth = this._board.clientWidth - (this._sidebarHidden ? 0 : SIDEBAR_WIDTH_PX);
    }
    if (!drawWidth && this._layersContainer) drawWidth = this._layersContainer.clientWidth;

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

  _initDOM() {
    const distanceM = this._getDistanceM();
    const pxPerMm = getValidPxPerMm();
    this._targetFontPx = TARGET_HEIGHT_MM * pxPerMm;

    this._board.innerHTML = '';
    this._board.style.backgroundColor = '#FFFFFF';
    this._board.style.position = 'relative';
    this._board.style.overflow = 'hidden';

    // --- KHU VỰC THỊ GIÁC (CANVAS) ---
    const layersContainer = document.createElement('div');
    layersContainer.id = 'dv-layers-container';
    layersContainer.className = 'dv-layers';
    this._layersContainer = layersContainer;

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

    layersContainer.appendChild(this._redLayer);
    layersContainer.appendChild(this._cyanLayer);
    this._board.appendChild(layersContainer);

    // --- KHU VỰC ĐIỀU KHIỂN (RIGHT SIDEBAR HUD) ---
    const sidebar = document.createElement('div');
    sidebar.id = 'dv-sidebar';
    sidebar.className = 'dv-sidebar';

    sidebar.innerHTML = `
      <div class="dv-head">
        <div class="dv-head__top">
          <div>
            <div class="dv-kicker">Lăng Kính (Prism)</div>
            <div class="dv-prism-value" id="dv-prism-val">0Δ</div>
          </div>
          <div class="dv-distance">Khoảng cách: <strong>${distanceM}m</strong></div>
        </div>
        <div class="dv-head__bottom">
          <div class="dv-eyewear">[ĐỎ MẮT PHẢI – XANH MẮT TRÁI]</div>
          <button type="button" id="dv-toggle-sidebar" class="dv-btn dv-btn--sidebar-toggle">Ẩn sidebar (H)</button>
        </div>
      </div>

      <div class="dv-body">
        <div class="dv-section-title">KẾT QUẢ ĐO LƯỜNG:</div>

        <div class="dv-result dv-result--blur" data-test="dv-result-blur">
          <div class="dv-result__row">
            <span class="dv-result__label">Điểm Mờ (Blur):</span>
            <span id="dv-res-blur" class="dv-result__value">--</span>
          </div>
          <div class="dv-result__hint">Hình bắt đầu nhòe khi vượt giới hạn hợp thị thuần, bắt đầu huy động điều tiết gây nhòe ảnh trong khi vẫn giữ đơn thị.</div>
        </div>

        <div class="dv-result dv-result--break" data-test="dv-result-break">
          <div class="dv-result__row">
            <span class="dv-result__label">Điểm Vỡ (Break):</span>
            <span id="dv-res-break" class="dv-result__value">--</span>
          </div>
          <div class="dv-result__hint">Thấy 2 hình tách rời (Mất hoàn toàn dung hợp thô, xuất hiện song thị).</div>
        </div>

        <div class="dv-result dv-result--recovery" data-test="dv-result-recovery">
          <div class="dv-result__row">
            <span class="dv-result__label">Phục Hồi (Rec):</span>
            <span id="dv-res-recovery" class="dv-result__value">--</span>
          </div>
          <div class="dv-result__hint">Gộp lại thành 1 hình (Vỏ não phục hồi trạng thái dung hợp).</div>
        </div>

        <div class="dv-controls">
          <div class="dv-controls__title">BẢNG ĐIỀU KHIỂN</div>
          <div class="dv-controls__stack">
            <div class="dv-controls__row">
              <button type="button" id="btn-dec-prism" class="dv-btn">◀ Giảm Prism</button>
              <button type="button" id="btn-inc-prism" class="dv-btn">Tăng Prism ▶</button>
            </div>
            <button type="button" id="btn-toggle-dir" class="dv-btn dv-btn--toggle" title="Nhấp để đảo ngược chiều Lăng kính">
              [Space] Đổi: Đáy Trong (BI)
            </button>
            <button type="button" id="btn-record-step" class="dv-btn dv-btn--primary">
              [Enter] Ghi nhận: Điểm Mờ
            </button>
            <button type="button" id="dv-skip-blur-btn" class="dv-btn dv-btn--skip" title="Phím X">
              [X] Không có Nhòe (X)
            </button>
          </div>
        </div>
      </div>

      <button type="button" id="dv-save-btn" class="dv-btn dv-btn--save">Lưu &amp; Hoàn thành</button>
      <button type="button" id="dv-reset-btn" class="dv-btn dv-btn--ghost">Làm lại từ đầu</button>
    `;

    this._board.appendChild(sidebar);

    const showSidebarBtn = document.createElement('button');
    showSidebarBtn.type = 'button';
    showSidebarBtn.id = 'dv-show-sidebar';
    showSidebarBtn.className = 'dv-show-sidebar';
    showSidebarBtn.textContent = 'Hiện HUD (H)';
    this._board.appendChild(showSidebarBtn);

    // Gắn sự kiện Click cho các nút Điều khiển
    document.getElementById('btn-dec-prism').addEventListener('click', () => this._adjustPrism(-1));
    document.getElementById('btn-inc-prism').addEventListener('click', () => this._adjustPrism(1));
    document.getElementById('btn-toggle-dir').addEventListener('click', () => this._toggleDirection());
    document.getElementById('btn-record-step').addEventListener('click', () => this._recordStep());
    document.getElementById('dv-skip-blur-btn').addEventListener('click', () => this._skipBlur());
    document.getElementById('dv-toggle-sidebar').addEventListener('click', () => this._toggleSidebar());

    // Các nút chức năng
    document.getElementById('dv-save-btn').addEventListener('click', () => this._dispatchResult());
    document.getElementById('dv-reset-btn').addEventListener('click', () => this._resetTest());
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

  _updateHUD() {
    const pVal = document.getElementById('dv-prism-val');
    const toggleBtn = document.getElementById('btn-toggle-dir');
    const recordBtn = document.getElementById('btn-record-step');
    const skipBtn = document.getElementById('dv-skip-blur-btn');

    if (pVal) pVal.textContent = this._atCap ? `> ${this._currentPrism}Δ` : `${this._currentPrism}Δ`;
    if (toggleBtn) {
      toggleBtn.textContent = this._direction === 'BO' ? '[Space] Đổi: Đáy Ngoài (BO)' : '[Space] Đổi: Đáy Trong (BI)';
      toggleBtn.classList.toggle('is-bo', this._direction === 'BO');
      toggleBtn.classList.toggle('is-bi', this._direction === 'BI');
    }

    const blurEl = document.getElementById('dv-res-blur');
    const breakEl = document.getElementById('dv-res-break');
    const recEl = document.getElementById('dv-res-recovery');
    const saveBtn = document.getElementById('dv-save-btn');

    if (blurEl) blurEl.textContent = this._metricDisplay(this._results.blur);
    if (breakEl) breakEl.textContent = this._metricDisplay(this._results.break);
    if (recEl) recEl.textContent = this._metricDisplay(this._results.recovery);

    // Cập nhật trạng thái nút Ghi nhận dựa trên Step hiện tại
    if (recordBtn) {
      recordBtn.classList.toggle('is-complete', this._stepIndex >= RECORD_STEPS.length);
      if (this._stepIndex === 0) recordBtn.textContent = '[Enter] Ghi nhận: Điểm Mờ';
      else if (this._stepIndex === 1) recordBtn.textContent = '[Enter] Ghi nhận: Điểm Vỡ';
      else if (this._stepIndex === 2) recordBtn.textContent = '[Enter] Ghi nhận: Phục Hồi';
      else recordBtn.textContent = 'Đã hoàn tất đo lường';
    }

    // Chỉ cho bỏ qua Nhòe ở bước Blur.
    if (skipBtn) skipBtn.hidden = this._stepIndex !== 0;

    // Hiển thị nút Lưu khi đã ghi nhận đủ 3 bước (kể cả Blur = X).
    if (saveBtn) saveBtn.style.display = this._stepIndex >= RECORD_STEPS.length ? 'block' : 'none';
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
    if (recordBtn) recordBtn.classList.remove('is-complete');
  },

  _toggleDirection() {
    this._direction = this._direction === 'BO' ? 'BI' : 'BO';
    // Đổi hướng phải xóa toàn bộ số đo dở của hướng cũ (tránh trộn BO/BI).
    this._currentPrism = 0;
    this._stepIndex = 0;
    this._results = {};
    this._atCap = false;
    this._resetControls();
    this._updateLayers();
    this._updateHUD();
  },

  _recordStep() {
    if (this._stepIndex >= RECORD_STEPS.length) return;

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
    this._resetControls();

    this._updateLayers();
    this._updateHUD();
  },

  /**
   * Ẩn/hiện sidebar HUD. Khi ẩn, vùng vẽ mở rộng hết bề rộng board
   * (loại bỏ khóa dung hợp ngoại vi từ thanh điều khiển).
   */
  _toggleSidebar() {
    this._sidebarHidden = !this._sidebarHidden;

    const sidebar = document.getElementById('dv-sidebar');
    const layers = this._layersContainer || document.getElementById('dv-layers-container');
    const showBtn = document.getElementById('dv-show-sidebar');

    if (sidebar) sidebar.classList.toggle('dv-sidebar--hidden', this._sidebarHidden);
    if (layers) layers.classList.toggle('dv-layers--full', this._sidebarHidden);
    if (showBtn) showBtn.classList.toggle('is-visible', this._sidebarHidden);

    // Thu hẹp lại khi hiện sidebar: không để mục tiêu chui dưới HUD.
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
      return false;
    }

    const cal = window.__calibrator;
    const distanceM = (cal && cal.distanceM > 0) ? cal.distanceM : null;
    const payload = {
      test_type: 'Dynamic_Fusional_Vergence',
      direction: this._direction,
      clinical_metrics: {
        // Hướng đo phải nằm trong clinical_metrics để báo cáo/PDF/CSV in ra được.
        'Hướng đo': this._direction,
        // Ghi rõ cự ly đã dùng để tính prism→mm (bài đo Nhìn Gần, 0.4m).
        'Khoảng cách (m)': distanceM,
        blur: this._results.blur !== undefined ? this._results.blur : null,
        break: this._results.break !== undefined ? this._results.break : null,
        recovery: this._results.recovery !== undefined ? this._results.recovery : null
      }
    };

    const event = new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true });
    document.dispatchEvent(event);
    this._resetTest();
    return true;
  },

  _dispatchResult() {
    return this.saveResults();
  },

  _showCalibrationWarning() {
    this._board.innerHTML = `
      <div style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #f8f9fa;">
        <div style="text-align: center; background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.1); max-width: 520px;">
          <h2 style="color: #d32f2f; margin-bottom: 15px;">⚠️ Yêu Cầu Hiệu Chuẩn</h2>
          <p style="color: #555; line-height: 1.6; margin-bottom: 22px;">Bài test Hợp thị Động yêu cầu đo lường kích thước pixel (PPD) và khoảng cách khám để tính toán chính xác lượng Lăng kính (Prism Diopters).</p>
          <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
            <button id="dv-warn-back" style="padding: 10px 18px; border: 1px solid #ccc; background: #fff; color: #444; border-radius: 6px; font-weight: 600; cursor: pointer;">← Đóng (ESC)</button>
            <button id="dv-warn-calib" style="padding: 10px 18px; border: none; background: #0056b3; color: #fff; border-radius: 6px; font-weight: 700; cursor: pointer;">▶ Hiệu chỉnh ngay</button>
          </div>
        </div>
      </div>
    `;

    const backBtn = document.getElementById('dv-warn-back');
    if (backBtn) backBtn.addEventListener('click', () => document.dispatchEvent(new CustomEvent('app:back')));
    const calibBtn = document.getElementById('dv-warn-calib');
    if (calibBtn) calibBtn.addEventListener('click', () => {
      if (window.__ccCal && typeof window.__ccCal.showModal === 'function') window.__ccCal.showModal();
      else if (window.__calibrator && typeof window.__calibrator.showModal === 'function') window.__calibrator.showModal();
    });

    this._boundWarnKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('app:back'));
      }
    };
    document.addEventListener('keydown', this._boundWarnKeydown);
  },

  _onKeydown(e) {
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
        this._toggleDirection();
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

    this._boundKeydown = this._onKeydown.bind(this);
    this._boundWheel = this._onWheel.bind(this);

    document.addEventListener('keydown', this._boundKeydown);
    // Lưu ý: Cờ { passive: false } giúp ngăn trình duyệt cuộn trang khi lăn chuột
    document.addEventListener('wheel', this._boundWheel, { passive: false });
  },

  cleanup() {
    if (this._boundKeydown) document.removeEventListener('keydown', this._boundKeydown);
    if (this._boundWarnKeydown) document.removeEventListener('keydown', this._boundWarnKeydown);
    if (this._boundWheel) document.removeEventListener('wheel', this._boundWheel);

    this._boundKeydown = null;
    this._boundWarnKeydown = null;
    this._boundWheel = null;
    this._redLayer = null;
    this._cyanLayer = null;
    this._layersContainer = null;

    // Mỗi lần mở lại bài test bắt đầu ở BI (chuẩn đo BI trước BO).
    this._direction = 'BI';
    this._currentPrism = 0;
    this._stepIndex = 0;
    this._results = {};
    this._atCap = false;
    this._sidebarHidden = false;
    this._targetFontPx = 0;

    if (this._board) {
      this._board.innerHTML = '';
      this._board.style.backgroundColor = '';
    }
  },
};

export default dynamicVergence;
