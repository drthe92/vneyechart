/**
 * credit_card_calibration.js — Hiệu chuẩn quy mô vật lý bằng thẻ tín dụng.
 *
 * Rào cản kỹ thuật #1: Hiệu chuẩn Quy mô Vật lý (Physical Scale Calibration)
 * ---------------------------------------------------------------------------
 * Thay vì tin tưởng window.screen (chỉ trả về CSS pixels, sai lệch trên
 * màn hình Retina/High-DPI), module này yêu cầu người dùng đặt một thẻ
 * tín dụng chuẩn (85.6 mm × 53.98 mm) lên màn hình, sau đó kéo thanh
 * trượt cho đến khi hình chữ nhật ảo khớp kích thước thẻ. Từ đó tính
 * chính xác:
 *
 *     pxPerMm = sliderPixels / 85.6
 *     ppi     = pxPerMm × 25.4
 *
 * Kết quả được đẩy ngược vào DisplayCalibrator để getOptotypeSize() trả
 * về kích thước thị giác đúng trên mọi thiết bị.
 *
 * Export:
 *   - default: CreditCardCalibrator class
 */

const CREDIT_CARD_WIDTH_MM = 85.6;
const CREDIT_CARD_HEIGHT_MM = 53.98;
const CC_STORAGE_KEY = 'vision-therapy-cc-pxpermm';

class CreditCardCalibrator {
  /**
   * @param {Object} [options]
   * @param {DisplayCalibrator} [options.calibrator] Instance DisplayCalibrator để đẩy kết quả.
   */
  constructor(options = {}) {
    this.calibrator = options.calibrator || null;
    /** @type {((pxPerMm:number)=>void)|null} Gọi sau khi người dùng bấm xác nhận lưu. */
    this.onSave = typeof options.onSave === 'function' ? options.onSave : null;
    /** @type {((reason:'confirm'|'cancel')=>void)|null} Gọi khi modal đóng. */
    this.onClose = typeof options.onClose === 'function' ? options.onClose : null;
    this._overlay = null;
    this._pxPerMm = 0;
    this._boundKeydown = this._onKeydown.bind(this);
    this._boundWheel = this._onWheel.bind(this);
    this._wheelAcc = 0;          // tích lũy deltaY cho trackpad
    this._saveTimer = null;      // debounce _saveAndSync khi lăn liên tục
    this._pendingSavePx = 0;

    // Tự khôi phục nếu đã từng hiệu chuẩn
    try {
      const saved = (typeof window !== 'undefined' && window.SettingsStore)
        ? window.SettingsStore.get(CC_STORAGE_KEY)
        : localStorage.getItem(CC_STORAGE_KEY);
      if (saved) this._pxPerMm = parseFloat(saved);
    } catch (e) { /* ignore */ }
  }

  /** @returns {number} pixel/mm vật lý (số thực) */
  get pxPerMm() { return this._pxPerMm; }

  /** @returns {number} PPI vật lý (số thực) */
  get ppi() { return this._pxPerMm * 25.4; }

  /**
   * Hiển thị modal hiệu chuẩn thẻ tín dụng.
   */
  showModal() {
    if (this._overlay) return;

    const overlay = document.createElement('div');
    overlay.className = 'cc-modal-overlay';
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.hideModal('cancel');
    });

    const box = document.createElement('div');
    box.className = 'cc-modal-box';

    box.innerHTML = `
      <div class="cc-modal-header">
        <span class="cc-modal-title">Hiệu chuẩn vật lý (Thẻ tín dụng)</span>
        <button class="cc-modal-close" aria-label="Đóng">&times;</button>
      </div>
      <div class="cc-modal-body">
        <div class="cc-zoom-warning" style="background: #fff3cd; color: #856404; padding: 10px; border-radius: 6px; margin-bottom: 16px; border: 1px solid #ffeeba;">
          ⚠️ <b>Cảnh báo quang học:</b> Đảm bảo trình duyệt đang ở mức <b>Zoom 100%</b> (Ctrl+0 / Cmd+0) trước khi hiệu chuẩn để tránh sai lệch mật độ điểm ảnh.
        </div>
        <p class="cc-instruction">
          1. Đặt thẻ tín dụng/CCCD chuẩn (85.6 mm) lên màn hình.<br/>
          2. Dùng thanh trượt, nút bấm [ - ] [ + ], <b>phím mũi tên (⬅ / ➡)</b> hoặc <b>lăn con lăn chuột</b> (cuộn lên = to, cuộn xuống = nhỏ; giữ <b>Shift</b> để chỉnh nhanh 5 px mỗi nấc) để khung viền ảo khớp chính xác với mép thẻ.<br/>
        </p>
        <div class="cc-stage" style="padding: 20px 0; display: flex; justify-content: center;">
          <div class="cc-card" id="ccCard" style="border: 2px solid #e74c3c; background: rgba(231, 76, 60, 0.1); box-sizing: border-box; display: flex; align-items: center; justify-content: center;">
            <span class="cc-card-label" style="color: #c0392b; font-weight: bold;">85.6 mm</span>
          </div>
        </div>
        <div class="cc-slider-container" style="display: flex; align-items: center; gap: 12px; margin-bottom: 10px;">
          <button id="ccBtnMinus" style="padding: 8px 16px; font-size: 1.2rem; cursor: pointer;">-</button>
          <input type="range" id="ccSlider" class="cc-slider" min="100" max="2500" step="0.5" value="400" style="flex: 1; cursor: pointer;" />
          <button id="ccBtnPlus" style="padding: 8px 16px; font-size: 1.2rem; cursor: pointer;">+</button>
        </div>
        <div class="cc-readout" id="ccReadout" style="text-align: center; font-family: monospace; font-size: 1.1em; color: #333;"></div>
      </div>
      <div class="cc-modal-footer">
        <button class="cc-btn-confirm" style="width: 100%;">Đóng & Hoàn tất</button>
      </div>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    this._overlay = overlay;

    const card = box.querySelector('#ccCard');
    const slider = box.querySelector('#ccSlider');
    const readout = box.querySelector('#ccReadout');
    const btnMinus = box.querySelector('#ccBtnMinus');
    const btnPlus = box.querySelector('#ccBtnPlus');

    // Khởi tạo kích thước từ giá trị đã lưu (nếu có)
    const initPx = this._pxPerMm > 0
      ? Math.round(this._pxPerMm * CREDIT_CARD_WIDTH_MM)
      : 400;
    slider.value = initPx;
    this._applySize(card, slider.value, readout);

    // Slider input event - real-time auto-save
    slider.addEventListener('input', () => {
      this._applySize(card, slider.value, readout);
      this._saveAndSync(parseFloat(slider.value));
    });

    // Button minus event
    btnMinus.addEventListener('click', () => {
      slider.value = Math.max(parseFloat(slider.min), parseFloat(slider.value) - 0.5);
      this._applySize(card, slider.value, readout);
      this._saveAndSync(parseFloat(slider.value));
    });

    // Button plus event
    btnPlus.addEventListener('click', () => {
      slider.value = Math.min(parseFloat(slider.max), parseFloat(slider.value) + 0.5);
      this._applySize(card, slider.value, readout);
      this._saveAndSync(parseFloat(slider.value));
    });

    // Close/Confirm buttons (data saved in real-time)
    box.querySelector('.cc-modal-close')
      .addEventListener('click', () => this.hideModal('cancel'));
    // "Đóng & Hoàn tất": LUÔN lưu giá trị hiện tại, kể cả khi người dùng
    // không kéo thanh trượt (nếu chưa từng hiệu chuẩn, mặc định 400 px).
    // Trước đây nút này chỉ đóng modal nên px/mm vẫn = 0 → các bài test báo
    // "Yêu cầu hiệu chuẩn" oan dù người dùng đã bấm hoàn tất.
    box.querySelector('.cc-btn-confirm')
      .addEventListener('click', () => this._confirmAndClose(slider));

    // Con lăn chuột chỉnh cỡ thẻ (không để rò NEXT/PREV xuống bài test sau).
    this._box = box;
    box.addEventListener('wheel', this._boundWheel, { passive: false });

    document.addEventListener('keydown', this._boundKeydown);
  }

  /** @private */
  _applySize(card, pxWidth, readout) {
    const w = parseFloat(pxWidth);
    const h = w * (CREDIT_CARD_HEIGHT_MM / CREDIT_CARD_WIDTH_MM);
    card.style.width = w + 'px';
    card.style.height = h + 'px';
    const ppm = w / CREDIT_CARD_WIDTH_MM;
    const dpr = window.devicePixelRatio || 1;
    if (readout) {
      readout.textContent =
        `${w.toFixed(0)} px = ${CREDIT_CARD_WIDTH_MM} mm  →  ${ppm.toFixed(3)} px/mm  (${ (ppm * 25.4).toFixed(1) } PPI)  |  DPR: ${dpr}`;
    }
  }

  /** @private */
  _confirmAndClose(slider) {
    const pxWidth = slider ? parseFloat(slider.value) : 0;
    if (pxWidth > 0) this._saveAndSync(pxWidth);
    this.hideModal('confirm');
    if (typeof this.onSave === 'function') {
      try { this.onSave(this._pxPerMm); } catch (e) { console.warn('[CC] onSave error:', e); }
    }
  }

  /** @private */
  _saveAndSync(pxWidth) {
    this._pxPerMm = pxWidth / CREDIT_CARD_WIDTH_MM;
    const value = String(this._pxPerMm);
    try {
      if (typeof window !== 'undefined' && window.SettingsStore) {
        window.SettingsStore.set(CC_STORAGE_KEY, value);
      } else {
        localStorage.setItem(CC_STORAGE_KEY, value);
      }
      // Ghi fingerprint màn hình lúc hiệu chuẩn — dùng phát hiện đổi màn hình/TV.
      if (typeof window !== 'undefined' &&
          typeof window.getCalibrationScreenFingerprint === 'function') {
        localStorage.setItem('vision-therapy-cc-fingerprint',
          window.getCalibrationScreenFingerprint());
      }
    } catch (e) {}

    // Đồng bộ ngay vào global __calibrator (kể cả khi chưa truyền instance calibrator)
    if (!window.__calibrator) window.__calibrator = {};
    window.__calibrator.ppi = this._pxPerMm * 25.4;
    window.__calibrator.pxPerMm = this._pxPerMm;
    if (typeof window.__calibrator.reloadFromStorage === 'function') {
      window.__calibrator.reloadFromStorage();
    }

    if (this.calibrator) {
      this.calibrator.ppi = this.ppi;
      this.calibrator.pxPerMm = this._pxPerMm;
      this.calibrator._inputMode = 'cc';
      this.calibrator._saveToStorage();
      this.calibrator._recalculate();
      if (typeof this.calibrator.reloadFromStorage === 'function') {
        this.calibrator.reloadFromStorage();
      }
    }
    // Trigger event để hệ thống re-render bảng thị lực ngay lập tức
    document.dispatchEvent(new CustomEvent('app:calibration_updated'));
    document.dispatchEvent(new CustomEvent('calibration:updated', { detail: { pxPerMm: this._pxPerMm } }));
  }

  hideModal(reason = 'cancel') {
    if (!this._overlay) return;
    document.removeEventListener('keydown', this._boundKeydown);
    if (this._box) this._box.removeEventListener('wheel', this._boundWheel);
    this._box = null;
    // Lưu nốt thay đổi còn trong debounce trước khi đóng.
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      if (this._pendingSavePx > 0) this._saveAndSync(this._pendingSavePx);
    }
    this._pendingSavePx = 0;
    this._wheelAcc = 0;
    this._overlay.remove();
    this._overlay = null;
    if (typeof this.onClose === 'function') {
      try { this.onClose(reason); } catch (e) { console.warn('[CC] onClose error:', e); }
    }
  }

  /**
   * Con lăn chuột trong modal hiệu chuẩn: cuộn lên = to (+), cuộn xuống = nhỏ (−).
   * Bước 1 px mỗi nấc, giữ Shift = 5 px. Trackpad tích lũy deltaY, đủ 30 mới
   * bước 1 nấc; chuột rời (|deltaY| ≥ 50 hoặc deltaMode theo dòng) bước ngay.
   * Bỏ qua Ctrl/Cmd để không đụng zoom trình duyệt.
   * @param {WheelEvent} e
   * @private
   */
  _onWheel(e) {
    if (!this._overlay) return;
    if (e.ctrlKey || e.metaKey) return; // nhường zoom trình duyệt
    const delta = e.deltaY;
    if (!delta) return;

    const box = this._overlay.querySelector('.cc-modal-box');
    const t = e.target;
    const inControl = !!(t && typeof t.closest === 'function' &&
      t.closest('.cc-stage, .cc-slider-container'));
    // Modal dài (mobile) vẫn cuộn dọc được: ngoài vùng thẻ/slider thì nhường
    // cho trình duyệt cuộn modal thay vì đổi cỡ thẻ.
    if (!inControl && box && box.scrollHeight > box.clientHeight + 1) return;

    e.preventDefault();
    e.stopPropagation();

    const perNotch = e.shiftKey ? 5 : 1;
    let stepPx = 0;
    if (Math.abs(delta) >= 50 || e.deltaMode === 1) {
      stepPx = delta < 0 ? perNotch : -perNotch;
      this._wheelAcc = 0;
    } else {
      this._wheelAcc += delta;
      if (Math.abs(this._wheelAcc) >= 30) {
        stepPx = this._wheelAcc < 0 ? perNotch : -perNotch;
        this._wheelAcc = 0;
      }
    }
    if (!stepPx) return;

    const slider = this._overlay.querySelector('#ccSlider');
    const card = this._overlay.querySelector('#ccCard');
    const readout = this._overlay.querySelector('#ccReadout');
    if (!slider || !card || !readout) return;

    const min = parseFloat(slider.min);
    const max = parseFloat(slider.max);
    const next = Math.min(max, Math.max(min, parseFloat(slider.value) + stepPx));
    slider.value = String(next);
    this._applySize(card, next, readout);
    this._scheduleSave(next);
  }

  /** Debounce lưu ~120ms để cuộn liên tục không ghi localStorage liên tục. */
  _scheduleSave(pxWidth) {
    this._pendingSavePx = pxWidth;
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      const px = this._pendingSavePx;
      this._pendingSavePx = 0;
      if (px > 0) this._saveAndSync(px);
    }, 120);
  }

  _onKeydown(e) {
    if (e.key === 'Escape') {
      this.hideModal('cancel');
      return;
    }
    
    if (!this._overlay) return;
    const slider = this._overlay.querySelector('#ccSlider');
    const card = this._overlay.querySelector('#ccCard');
    const readout = this._overlay.querySelector('#ccReadout');
    if (!slider || !card || !readout) return;

    const stepValue = 0.5;
    if (e.key === 'ArrowLeft') {
      slider.value = Math.max(parseFloat(slider.min), parseFloat(slider.value) - stepValue);
      this._applySize(card, slider.value, readout);
      this._saveAndSync(parseFloat(slider.value));
      e.preventDefault();
    } else if (e.key === 'ArrowRight') {
      slider.value = Math.min(parseFloat(slider.max), parseFloat(slider.value) + stepValue);
      this._applySize(card, slider.value, readout);
      this._saveAndSync(parseFloat(slider.value));
      e.preventDefault();
    }
  }
}

export default CreditCardCalibrator;
export { CREDIT_CARD_WIDTH_MM, CREDIT_CARD_HEIGHT_MM };
