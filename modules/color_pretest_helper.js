/**
 * color_pretest_helper.js
 * =====================================================
 * Wizard tiền kiểm hiển thị dùng chung cho HRR-Style và D-15.
 *
 * 3 khối:
 *  1. Hiệu chuẩn kích thước vật lý (px/mm) + khoảng cách nhìn gần 40/50/75 cm.
 *  2. Thang 8 bậc xám trên nền #808080 (passed / warn_low_contrast).
 *  3. Checklist môi trường + tình trạng kính + mắt khám + chế độ trả lời.
 *
 * Color-Safety Guard:
 *  - Tạm tắt CSS filter của DisplayManager trên #app/#main-area; khôi phục
 *    đúng preset cũ trong cleanup().
 *  - Theo dõi zoom (devicePixelRatio + visualViewport.scale) → cờ
 *    zoom_changed_during_test.
 *
 * Module này KHÔNG tự sửa module D-15; D-15 có thể tái dùng class này sau.
 */

import { getValidPxPerMm, getActiveNearDistanceM } from '../js/calibration.js';

export const RELIABILITY_LABELS = Object.freeze({
  high: 'Cao',
  medium: 'Trung bình',
  low: 'Thấp',
});

export const CORRECTION_OPTIONS = Object.freeze([
  { value: 'none', label: 'Không kính' },
  { value: 'glasses_clear', label: 'Kính gọng tròng trắng' },
  { value: 'glasses_bluecut', label: 'Kính gọng có phủ blue-cut' },
  { value: 'contact_lens', label: 'Kính áp tròng' },
]);

export const EYE_OPTIONS = Object.freeze([
  { value: 'OD', label: 'Mắt phải (OD)' },
  { value: 'OS', label: 'Mắt trái (OS)' },
  { value: 'OU', label: 'Hai mắt (OU)' },
]);

export const MODE_OPTIONS = Object.freeze([
  { value: 'direct', label: 'Trực tiếp (bệnh nhân tự chọn)' },
  { value: 'clinician', label: 'Bác sĩ chấm (TV / GS10)' },
]);

/** Tùy chọn ẩn checklist môi trường 15 ngày dùng chung cho D-15 và HRR. */
export const CHECKLIST_HIDE_KEY = 'vision-color-pretest-hide-checklist';
export const CHECKLIST_HIDE_DAYS = 15;
export const CHECKLIST_HIDE_MS = CHECKLIST_HIDE_DAYS * 24 * 60 * 60 * 1000;

/** Fingerprint màn hình hiện tại (ưu tiên hàm chuẩn của app). */
export function getPretestScreenFingerprint() {
  try {
    if (typeof window !== 'undefined' && typeof window.getCalibrationScreenFingerprint === 'function') {
      return String(window.getCalibrationScreenFingerprint() || '');
    }
  } catch (e) { /* ignore */ }
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio
    ? Number(window.devicePixelRatio.toFixed(2))
    : 1;
  const w = typeof screen !== 'undefined' && screen.width ? screen.width : 0;
  const h = typeof screen !== 'undefined' && screen.height ? screen.height : 0;
  return `${w}x${h}@${dpr}`;
}

function _pretestStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch (e) { /* ignore */ }
  return null;
}

/** Tạo bản ghi hết hạn ẩn checklist (hàm thuần, test được). */
export function buildChecklistHidePref(now = Date.now(), fingerprint = getPretestScreenFingerprint(), days = CHECKLIST_HIDE_DAYS) {
  const ms = Number(days) * 24 * 60 * 60 * 1000;
  return { until: Number(now) + ms, fingerprint: String(fingerprint || '') };
}

/** Còn hiệu lực khi chưa hết hạn VÀ cùng màn hình fingerprint (hàm thuần). */
export function isChecklistHideActive(pref, now = Date.now(), fingerprint = getPretestScreenFingerprint()) {
  if (!pref || typeof pref !== 'object') return false;
  const until = Number(pref.until);
  if (!Number.isFinite(until) || until <= Number(now)) return false;
  if (!pref.fingerprint || String(pref.fingerprint) !== String(fingerprint || '')) return false;
  return true;
}

export function readChecklistHidePref() {
  const ls = _pretestStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(CHECKLIST_HIDE_KEY);
    if (!raw) return null;
    const pref = JSON.parse(raw);
    return pref && typeof pref === 'object' ? pref : null;
  } catch (e) { return null; }
}

export function writeChecklistHidePref(pref = buildChecklistHidePref()) {
  const ls = _pretestStorage();
  if (!ls) return false;
  try {
    ls.setItem(CHECKLIST_HIDE_KEY, JSON.stringify(pref));
    return true;
  } catch (e) { return false; }
}

export function clearChecklistHidePref() {
  const ls = _pretestStorage();
  if (!ls) return;
  try { ls.removeItem(CHECKLIST_HIDE_KEY); } catch (e) { /* ignore */ }
}

/** Checklist có đang bị ẩn hợp lệ không; hết hạn/đổi màn hình thì xóa và hiện lại. */
export function isChecklistHiddenNow(now = Date.now()) {
  const pref = readChecklistHidePref();
  if (!pref) return false;
  if (!isChecklistHideActive(pref, now, getPretestScreenFingerprint())) {
    clearChecklistHidePref();
    return false;
  }
  return true;
}

/** Khóa phiên khám hiện tại để giữ chọn kính trong cùng ca, reset khi sang ca/bệnh nhân khác. */
export function getExamSessionKey(exam = (typeof window !== 'undefined' ? window.__currentExam : null), patientId = '') {
  if (!exam) return `none|${patientId || ''}`;
  return `${exam.patientId || patientId || ''}|${exam.startTime || exam.startedAt || ''}`;
}

export function getCurrentExamSessionKey() {
  let pid = '';
  try {
    if (typeof localStorage !== 'undefined') pid = localStorage.getItem('currentPatientId') || '';
  } catch (e) { /* ignore */ }
  const exam = typeof window !== 'undefined' ? window.__currentExam : null;
  return getExamSessionKey(exam, pid);
}

/** 8 bậc xám quanh nền #808080. */
export const GRAY_STEPS = Object.freeze([
  { L: 44, hex: '#696969' },
  { L: 46, hex: '#6e6e6e' },
  { L: 48, hex: '#737373' },
  { L: 50, hex: '#787878' },
  { L: 52, hex: '#7d7d7d' },
  { L: 54, hex: '#828282' },
  { L: 56, hex: '#878787' },
  { L: 58, hex: '#8b8b8b' },
]);

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Mức độ tin cậy hiển thị — hàm thuần.
 * @param {Object} ctx
 * @returns {'high'|'medium'|'low'}
 */
export function computeReliabilityLevel(ctx = {}) {
  if (ctx.zoom_changed_during_test === true) return 'low';
  if (ctx.correction_used === 'glasses_bluecut') return 'low';

  let missing = 0;
  if (ctx.size_calibrated !== true) missing += 1;
  if (ctx.luminance_check !== 'passed') missing += 1;
  if (ctx.environment_checklist_confirmed !== true) missing += 1;

  if (missing >= 2) return 'low';
  if (missing === 1) return 'medium';
  return 'high';
}

/** Chế độ mặc định: Clinician Mode (TV / Android Box / GS10). */
export function detectDefaultMode() {
  try {
    const ua = String(navigator.userAgent || '');
    // Mọi thiết bị đều mặc định Clinician Mode; direct vẫn chọn được ở pretest.
    if (/Android|TV|BRAVIA|AFT|Web0S|Tizen/i.test(ua)) return 'clinician';
  } catch (e) { /* ignore */ }
  return 'clinician';
}

/**
 * Wizard tiền kiểm.
 * @param {Object} options
 * @param {HTMLElement} options.mount
 * @param {string} [options.prefix='cc']
 * @param {string} [options.title]
 * @param {string} [options.subtitle]
 * @param {number[]} [options.distancesCm]
 * @param {number} [options.defaultDistanceCm]
 * @param {string[]} [options.modes]
 * @param {string} [options.defaultMode]
 * @param {string} [options.docUrl]
 * @param {Function} [options.onStart]
 */
export class ColorPretestWizard {
  constructor(options = {}) {
    this.mount = options.mount || null;
    this.prefix = options.prefix || 'cc';
    this.title = options.title || 'Tiền kiểm hiển thị';
    this.subtitle = options.subtitle || '';
    this.distancesCm = (options.distancesCm || [40, 50, 75]).slice();
    this.docUrl = options.docUrl || '';
    this.onStart = typeof options.onStart === 'function' ? options.onStart : null;

    const px = getValidPxPerMm();
    this.pxPerMm = px > 0 ? px : 0;
    this.sizeCalibrated = px > 0;

    const activeNear = getActiveNearDistanceM();
    const activeCm = Math.round((Number.isFinite(activeNear) && activeNear > 0 ? activeNear : 0.5) * 100);
    this.distanceCm = this._nearestDistance(activeCm || options.defaultDistanceCm || 50);

    this.luminance = '';
    this.checks = [false, false, false, false];
    this.correction = CORRECTION_OPTIONS.some((o) => o.value === options.initialCorrection)
      ? options.initialCorrection
      : 'none';
    this.onCorrectionChange = typeof options.onCorrectionChange === 'function'
      ? options.onCorrectionChange
      : null;
    this.eye = 'OD';
    this.mode = options.defaultMode || detectDefaultMode();
    this.modes = options.modes || MODE_OPTIONS.map((m) => m.value);
    this.hideChecklist = false;

    this.zoomFlag = false;
    this._zoomBaseline = null;
    this._boundZoom = null;
    this._dprMedia = null;
    this._calibTimer = null;

    this._prevPreset = null;
    this._prevInline = null;
    this.filterWasActive = false;

    this._applyColorSafetyGuard();
    this._startZoomWatch();
  }

  _nearestDistance(cm) {
    const target = Number(cm) || 50;
    let best = this.distancesCm[0];
    let bestDelta = Infinity;
    for (const d of this.distancesCm) {
      const delta = Math.abs(Number(d) - target);
      if (delta < bestDelta) { bestDelta = delta; best = Number(d); }
    }
    return best;
  }

  // ============================================================
  //  Color-Safety Guard
  // ============================================================
  _applyColorSafetyGuard() {
    const dm = window.__displayManager || null;
    const app = document.getElementById('app');
    const main = document.getElementById('main-area');
    this._prevPreset = dm ? dm.currentPreset : null;
    this._prevInline = {
      app: app ? (app.style.filter || '') : '',
      main: main ? (main.style.filter || '') : '',
    };
    this.filterWasActive = !!(dm && dm.currentPreset && dm.currentPreset !== 'standard');
    if (app) app.style.filter = 'none';
    if (main) main.style.filter = 'none';
  }

  _restoreColorSafetyGuard() {
    const dm = window.__displayManager || null;
    if (dm && this._prevPreset && typeof dm.applyPreset === 'function') {
      try { dm.applyPreset(this._prevPreset); return; } catch (e) { /* fall through */ }
    }
    const app = document.getElementById('app');
    const main = document.getElementById('main-area');
    if (app && this._prevInline) app.style.filter = this._prevInline.app;
    if (main && this._prevInline) main.style.filter = this._prevInline.main;
  }

  _startZoomWatch() {
    this._stopZoomWatch();
    this.zoomFlag = false;
    this._zoomBaseline = {
      dpr: window.devicePixelRatio || 1,
      scale: (window.visualViewport && window.visualViewport.scale) || 1,
    };
    const check = () => {
      const b = this._zoomBaseline;
      if (!b) return;
      const dpr = window.devicePixelRatio || 1;
      const scale = (window.visualViewport && window.visualViewport.scale) || 1;
      if (Math.abs(dpr - b.dpr) > 0.01 || Math.abs(scale - b.scale) > 0.01) {
        this.zoomFlag = true;
        const el = document.getElementById(`${this.prefix}-zoom-warning`);
        if (el) el.style.display = 'block';
        this._refresh();
      }
    };
    this._boundZoom = check;
    window.addEventListener('resize', check, { passive: true });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', check);
    try {
      this._dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      if (this._dprMedia.addEventListener) this._dprMedia.addEventListener('change', check);
      else if (this._dprMedia.addListener) this._dprMedia.addListener(check);
    } catch (e) { this._dprMedia = null; }
  }

  _stopZoomWatch() {
    const handler = this._boundZoom;
    if (handler) {
      window.removeEventListener('resize', handler);
      if (window.visualViewport) window.visualViewport.removeEventListener('resize', handler);
      this._boundZoom = null;
    }
    if (this._dprMedia) {
      try {
        if (handler && this._dprMedia.removeEventListener) this._dprMedia.removeEventListener('change', handler);
        else if (handler && this._dprMedia.removeListener) this._dprMedia.removeListener(handler);
      } catch (e) { /* ignore */ }
      this._dprMedia = null;
    }
    this._zoomBaseline = null;
  }

  // ============================================================
  //  Context
  // ============================================================
  getPxPerMm() {
    return this.pxPerMm > 0 ? this.pxPerMm : 3.78;
  }

  getDistanceCm() {
    return this.distanceCm;
  }

  getEye() {
    return this.eye;
  }

  getMode() {
    return this.mode;
  }

  _checksConfirmed() {
    return this.hideChecklist || this.checks.every(Boolean);
  }

  isReady() {
    return !!(this.luminance && this._checksConfirmed());
  }

  getContext(extra = {}) {
    const ctx = {
      size_calibrated: this.sizeCalibrated,
      calibration_method: this.sizeCalibrated ? 'card' : 'fallback',
      px_per_mm: this.pxPerMm > 0 ? Number(this.pxPerMm.toFixed(3)) : 0,
      viewing_distance_cm: this.distanceCm,
      luminance_check: this.luminance || 'not_tested',
      environment_checklist_confirmed: this._checksConfirmed(),
      display_filter_bypassed: true,
      display_filter_was_active: this.filterWasActive,
      correction_used: this.correction,
      zoom_changed_during_test: this.zoomFlag,
      mode: this.mode,
      eye: this.eye,
      viewport: {
        width_px: window.innerWidth,
        height_px: window.innerHeight,
        device_pixel_ratio: Number((window.devicePixelRatio || 1).toFixed(3)),
      },
      ...extra,
    };
    ctx.reliability_level = computeReliabilityLevel(ctx);
    return ctx;
  }

  getBadgeText() {
    return this.filterWasActive
      ? 'Đã tạm tắt bộ lọc hiển thị để bảo toàn màu sắc'
      : 'Bộ lọc hiển thị: đang tắt (standard)';
  }

  // ============================================================
  //  Render
  // ============================================================
  render() {
    if (!this.mount) return;
    this.hideChecklist = isChecklistHiddenNow();
    const p = this.prefix;
    const distanceOptions = this.distancesCm.map((cm) => (
      `<option value="${cm}"${this.distanceCm === Number(cm) ? ' selected' : ''}>${cm} cm</option>`
    )).join('');
    const grays = GRAY_STEPS.map((g) => (
      `<div class="${p}-gray" style="background:${g.hex}" data-l="${g.L}" title="Bậc L* ${g.L}"></div>`
    )).join('');
    const checks = [
      'Đã tắt Night Shift / Night Light / True Tone / Dark Reader / bộ lọc ánh sáng xanh.',
      'Không có ánh nắng hoặc đèn chói phản chiếu trực tiếp lên màn hình.',
      'Giữ nguyên khoảng cách mắt–màn hình và không zoom trình duyệt khi làm bài.',
      'Đã ghi nhận tình trạng kính của bệnh nhân (đặc biệt kính blue-cut).',
    ];
    const checkboxes = checks.map((text, i) => `
      <label class="${p}-check">
        <input type="checkbox" id="${p}-check-${i + 1}" data-test="${p}-check-${i + 1}"${this.checks[i] ? ' checked' : ''}>
        <span>${esc(text)}</span>
      </label>`).join('');
    const correctionOptions = CORRECTION_OPTIONS.map((o) => (
      `<option value="${o.value}"${this.correction === o.value ? ' selected' : ''}>${esc(o.label)}</option>`
    )).join('');
    const eyeOptions = EYE_OPTIONS.map((o) => (
      `<option value="${o.value}"${this.eye === o.value ? ' selected' : ''}>${esc(o.label)}</option>`
    )).join('');
    const modeButtons = MODE_OPTIONS.filter((m) => this.modes.includes(m.value)).map((m) => (
      `<button type="button" class="${p}-mode-btn${this.mode === m.value ? ' is-active' : ''}" data-mode="${m.value}" data-test="${p}-mode-${m.value}" aria-pressed="${this.mode === m.value}">${esc(m.label)}</button>`
    )).join('');

    this.mount.innerHTML = `
    <div class="${p}-pretest" data-test="${p}-pretest">
      <div class="${p}-filter-badge" data-test="${p}-filter-badge">${esc(this.getBadgeText())}</div>
      <div class="${p}-zoom-warning" id="${p}-zoom-warning" data-test="${p}-zoom-warning" style="display:${this.zoomFlag ? 'block' : 'none'}">⚠️ Phát hiện zoom/đổi tỉ lệ màn hình trong lúc tiền kiểm — độ tin cậy sẽ bị hạ.</div>

      <div class="${p}-pretest-grid">
        <section class="${p}-card">
          <h2>1. Hiệu chuẩn kích thước</h2>
          <p class="${p}-muted">Trạng thái: <b id="${p}-calib-status">${this.sizeCalibrated ? `Đã hiệu chuẩn (${this.pxPerMm.toFixed(2)} px/mm)` : 'Chưa hiệu chuẩn — dùng fallback 3.78 px/mm'}</b></p>
          <button type="button" class="${p}-btn" id="${p}-calib-btn" data-test="${p}-calib-btn">Hiệu chuẩn bằng thẻ tín dụng</button>
          <label class="${p}-field">Khoảng cách nhìn gần
            <select id="${p}-distance" data-test="${p}-distance">${distanceOptions}</select>
          </label>
          <p class="${p}-muted" id="${p}-size-note">${esc(this._sizeNote())}</p>
        </section>

        <section class="${p}-card">
          <h2>2. Thang 8 bậc xám</h2>
          <p class="${p}-muted">Quan sát các ô xám trên nền <b>#808080</b>.</p>
          <div class="${p}-gray-row" data-test="${p}-gray-row">${grays}</div>
          <div class="${p}-row-btns">
            <button type="button" class="${p}-btn ${p}-btn-pass" id="${p}-lum-pass" data-test="${p}-lum-pass">Phân biệt rõ tất cả</button>
            <button type="button" class="${p}-btn ${p}-btn-warn" id="${p}-lum-warn" data-test="${p}-lum-warn">Khó phân biệt / dính màu</button>
          </div>
          <p class="${p}-status" id="${p}-lum-status" data-test="${p}-lum-status">Chưa xác nhận.</p>
        </section>

        ${this.hideChecklist ? '' : `<section class="${p}-card">
          <h2>3. Checklist môi trường</h2>
          <div class="${p}-checks">${checkboxes}</div>
          <label class="${p}-hide-opt">
            <input type="checkbox" id="${p}-hide-checklist" data-test="${p}-hide-checklist">
            <span>Ẩn checklist môi trường trong 15 ngày</span>
          </label>
        </section>`}

        <section class="${p}-card">
          <h2>4. Mắt, kính &amp; chế độ</h2>
          <label class="${p}-field">Mắt khám
            <select id="${p}-eye" data-test="${p}-eye">${eyeOptions}</select>
          </label>
          <label class="${p}-field">Tình trạng kính
            <select id="${p}-correction" data-test="${p}-correction">${correctionOptions}</select>
          </label>
          <div class="${p}-field">Chế độ trả lời
            <div class="${p}-mode-row" data-test="${p}-mode-row">${modeButtons}</div>
          </div>
          <p class="${p}-muted">Độ tin cậy dự kiến: <b id="${p}-reliability-preview">${RELIABILITY_LABELS[this.getContext().reliability_level]}</b></p>
          <p class="${p}-warn" id="${p}-bluecut-warning" style="display:${this.correction === 'glasses_bluecut' ? 'block' : 'none'}">⚠️ Kính blue-cut làm sai lệch trục Xanh–Vàng (Tritan) — độ tin cậy sẽ là Thấp.</p>
        </section>
      </div>

      <div class="${p}-start-row">
        <p class="${p}-muted">${this.docUrl ? `<a href="${esc(this.docUrl)}" target="_blank" rel="noopener">Tài liệu lâm sàng HRR-Style</a> · ` : ''}Giữ nguyên khoảng cách; không nghiêng màn hình hoặc đổi độ sáng giữa chừng.</p>
        ${this.hideChecklist ? `<label class="${p}-hide-opt ${p}-hide-opt--hidden">
          <input type="checkbox" id="${p}-hide-checklist" data-test="${p}-hide-checklist" checked>
          <span>Đang ẩn checklist môi trường 15 ngày (bỏ chọn để hiện lại)</span>
        </label>` : ''}
        <button type="button" class="${p}-btn ${p}-btn-primary" id="${p}-start-btn" data-test="${p}-start-btn" disabled>Bắt đầu làm bài</button>
      </div>
    </div>`;

    this._wire();
    this._refresh();
  }

  _sizeNote() {
    const pxPerMm = this.getPxPerMm();
    const mm = 2 * (this.distanceCm * 10) * Math.tan((10 * Math.PI / 180) / 2);
    return `Cạnh bảng mục tiêu ≈ 10° ≈ ${mm.toFixed(1)} mm ≈ ${(mm * pxPerMm).toFixed(0)} px tại ${this.distanceCm} cm.`;
  }

  _wire() {
    const p = this.prefix;
    const root = this.mount.querySelector(`.${p}-pretest`);
    if (!root) return;

    root.querySelector(`#${p}-calib-btn`)?.addEventListener('click', () => {
      if (window.__ccCal && typeof window.__ccCal.showModal === 'function') {
        window.__ccCal.showModal();
        if (this._calibTimer) clearInterval(this._calibTimer);
        this._calibTimer = setInterval(() => {
          if (!document.querySelector('.cc-modal-overlay')) {
            clearInterval(this._calibTimer);
            this._calibTimer = null;
            const px = getValidPxPerMm();
            this.pxPerMm = px > 0 ? px : 0;
            this.sizeCalibrated = px > 0;
            const st = document.getElementById(`${p}-calib-status`);
            if (st) {
              st.textContent = this.sizeCalibrated
                ? `Đã hiệu chuẩn (${this.pxPerMm.toFixed(2)} px/mm)`
                : 'Chưa hiệu chuẩn — dùng fallback 3.78 px/mm';
            }
            this._refresh();
          }
        }, 500);
      } else if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Không tìm thấy công cụ hiệu chuẩn thẻ.', 'error');
      }
    });

    const distanceSelect = root.querySelector(`#${p}-distance`);
    distanceSelect?.addEventListener('change', () => {
      this.distanceCm = Number(distanceSelect.value) || this.distanceCm;
      const note = document.getElementById(`${p}-size-note`);
      if (note) note.textContent = this._sizeNote();
      this._refresh();
    });

    const setLum = (value) => {
      this.luminance = value;
      const st = document.getElementById(`${p}-lum-status`);
      if (st) {
        st.textContent = value === 'passed'
          ? 'Đã ghi nhận: phân biệt rõ.'
          : 'Đã ghi nhận: khó phân biệt — nên tăng sáng/giảm lóa.';
      }
      root.querySelector(`#${p}-lum-pass`)?.classList.toggle('is-active', value === 'passed');
      root.querySelector(`#${p}-lum-warn`)?.classList.toggle('is-active', value === 'warn_low_contrast');
      this._refresh();
    };
    root.querySelector(`#${p}-lum-pass`)?.addEventListener('click', () => setLum('passed'));
    root.querySelector(`#${p}-lum-warn`)?.addEventListener('click', () => setLum('warn_low_contrast'));

    this.checks.forEach((_, i) => {
      const cb = root.querySelector(`#${p}-check-${i + 1}`);
      cb?.addEventListener('change', () => {
        this.checks[i] = !!cb.checked;
        this._refresh();
      });
    });

    root.querySelector(`#${p}-eye`)?.addEventListener('change', (e) => {
      this.eye = e.target.value;
      this._refresh();
    });
    root.querySelector(`#${p}-correction`)?.addEventListener('change', (e) => {
      this.correction = e.target.value;
      if (this.onCorrectionChange) {
        try { this.onCorrectionChange(this.correction); } catch (err) { /* ignore */ }
      }
      const warn = document.getElementById(`${p}-bluecut-warning`);
      if (warn) warn.style.display = this.correction === 'glasses_bluecut' ? 'block' : 'none';
      this._refresh();
    });
    root.querySelector(`#${p}-hide-checklist`)?.addEventListener('change', (e) => {
      const checked = !!e.target.checked;
      if (checked) writeChecklistHidePref(buildChecklistHidePref());
      else clearChecklistHidePref();
      this.hideChecklist = checked;
      this.render();
    });

    root.querySelectorAll(`.${p}-mode-btn`).forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = btn.getAttribute('data-mode') || this.mode;
        root.querySelectorAll(`.${p}-mode-btn`).forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        this._refresh();
      });
    });

    root.querySelector(`#${p}-start-btn`)?.addEventListener('click', () => {
      if (!this.isReady()) return;
      if (this.onStart) this.onStart(this.getContext());
    });
  }

  _refresh() {
    const p = this.prefix;
    const btn = document.getElementById(`${p}-start-btn`);
    if (btn) btn.disabled = !this.isReady();
    const preview = document.getElementById(`${p}-reliability-preview`);
    if (preview) preview.textContent = RELIABILITY_LABELS[this.getContext().reliability_level];
    const badge = document.querySelector(`.${p}-filter-badge`);
    if (badge) badge.textContent = this.getBadgeText();
  }

  /** Đổi khoảng cách bằng bàn phím (ArrowLeft/Right ở bước pretest). */
  cycleDistance(direction) {
    const idx = this.distancesCm.indexOf(this.distanceCm);
    const next = this.distancesCm[(idx + (direction > 0 ? 1 : -1) + this.distancesCm.length) % this.distancesCm.length];
    this.distanceCm = next;
    const sel = document.getElementById(`${this.prefix}-distance`);
    if (sel) sel.value = String(next);
    const note = document.getElementById(`${this.prefix}-size-note`);
    if (note) note.textContent = this._sizeNote();
    this._refresh();
    return next;
  }

  cleanup() {
    if (this._calibTimer) { clearInterval(this._calibTimer); this._calibTimer = null; }
    this._stopZoomWatch();
    this._restoreColorSafetyGuard();
  }
}

export default ColorPretestWizard;
