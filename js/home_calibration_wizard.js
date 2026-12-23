/**
 * home_calibration_wizard.js — Cổng cứng hiệu chuẩn thiết bị tại nhà (G3 Đợt 2).
 *
 * SPEC G3 §3.2.3:
 *  - Lần đầu mở home.html hoặc khi đổi màn hình (screenFp khác
 *    `vision-therapy-cc-fingerprint`) → bắt buộc chạy wizard 3 bước.
 *  - Bước 1: Hiệu chuẩn thẻ tín dụng/CCCD 85.6 mm (tái dùng nguyên trạng
 *    CreditCardCalibrator + DisplayCalibrator, nhắc Zoom 100%).
 *  - Bước 2: Xác nhận khoảng cách ngồi theo đơn bác sĩ (optical.distanceNearCm),
 *    khóa `vision_distance_near_m` cục bộ cho thiết bị nhà.
 *  - Bước 3 (chỉ khi đơn có bài phân thị): hiệu chuẩn nhanh kính Đỏ–Xanh trên
 *    nền trắng, lưu `vision_color_calibration`.
 *  - Không có nút "Xem demo bỏ qua".
 */

import DisplayCalibrator from './calibration.js';
import CreditCardCalibrator from './credit_card_calibration.js';
import { loadAnaglyphColors, ANAGLYPH_STORAGE_KEY, DEFAULT_ANAGLYPH } from '../modules/crosstalk.js';
import { getModuleMeta } from './home_prescription_catalog.js';

export const HOME_CALIB_RECORD_KEY = 'vt.home.calib.v1';
export const CC_PX_KEY = 'vision-therapy-cc-pxpermm';
export const CC_FP_KEY = 'vision-therapy-cc-fingerprint';
export const NEAR_DIST_KEY = 'vision_distance_near_m';
export const HOME_ANAGLYPH_STORAGE_KEY = ANAGLYPH_STORAGE_KEY;

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (e) { /* ignore */ }
  return null;
}

function getStorage(storage) {
  return storage !== undefined ? storage : defaultStorage();
}

/** Fingerprint màn hình cùng định dạng với js/main.js. */
export function getHomeScreenFingerprint() {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio
    ? Number(window.devicePixelRatio.toFixed(2))
    : 1;
  const w = (typeof screen !== 'undefined' && screen.width) ? screen.width : 0;
  const h = (typeof screen !== 'undefined' && screen.height) ? screen.height : 0;
  return `${w}x${h}@${dpr}`;
}

/** Khởi tạo DisplayCalibrator / CreditCardCalibrator / màu kính cho trang home. */
export function ensureCalibrationEnvironment() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { calibrator: null, ccCal: null };
  }
  if (typeof window.getCalibrationScreenFingerprint !== 'function') {
    window.getCalibrationScreenFingerprint = getHomeScreenFingerprint;
  }
  let calibrator = window.__calibrator;
  if (!calibrator) {
    calibrator = new DisplayCalibrator({ autoLoad: true });
    window.__calibrator = calibrator;
  } else if (typeof calibrator.reloadFromStorage === 'function') {
    calibrator.reloadFromStorage();
  }
  try {
    const st = getStorage();
    const savedPx = st ? parseFloat(st.getItem(CC_PX_KEY) || '') : NaN;
    if (Number.isFinite(savedPx) && savedPx > 0) {
      calibrator.pxPerMm = savedPx;
      calibrator.ppi = savedPx * 25.4;
    }
  } catch (e) { /* ignore */ }
  if (!window.__ccCal) {
    window.__ccCal = new CreditCardCalibrator({ calibrator });
  }
  try { loadAnaglyphColors(); } catch (e) { /* ignore */ }
  return { calibrator, ccCal: window.__ccCal };
}

export function getPlanDistanceCm(accessDoc) {
  const v = Number(accessDoc && accessDoc.optical && accessDoc.optical.distanceNearCm);
  if (!Number.isFinite(v) || v <= 0) return 40;
  return Math.min(120, Math.max(20, v));
}

export function hasAnaglyphItems(accessDoc) {
  const items = accessDoc && Array.isArray(accessDoc.items) ? accessDoc.items : [];
  return items.some((it) => {
    const meta = getModuleMeta(it && it.moduleId);
    return meta && meta.group === 'anaglyph';
  });
}

export function hasPhotosensitiveItems(accessDoc) {
  const items = accessDoc && Array.isArray(accessDoc.items) ? accessDoc.items : [];
  return items.some((it) => {
    const meta = getModuleMeta(it && it.moduleId);
    return !!(meta && meta.photosensitive);
  });
}

export function readCalibrationRecord(storage) {
  const st = getStorage(storage);
  if (!st) return null;
  try {
    const raw = st.getItem(HOME_CALIB_RECORD_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (!rec || typeof rec !== 'object') return null;
    if (typeof rec.screenFp !== 'string' || !rec.screenFp) return null;
    if (!(Number(rec.pxPerMm) > 0)) return null;
    if (!Number.isFinite(Number(rec.distanceNearCm))) return null;
    return rec;
  } catch (e) {
    return null;
  }
}

export function writeCalibrationRecord(storage, record) {
  const st = getStorage(storage);
  if (!st) return;
  try { st.setItem(HOME_CALIB_RECORD_KEY, JSON.stringify(record)); } catch (e) { /* ignore */ }
}

export function getAnaglyphColorsFromStorage(storage) {
  const st = getStorage(storage);
  if (!st) return null;
  try {
    const raw = st.getItem(ANAGLYPH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.red !== 'string' || !/^#[0-9a-f]{6}$/i.test(parsed.red)) return null;
    if (typeof parsed.cyan !== 'string' || !/^#[0-9a-f]{6}$/i.test(parsed.cyan)) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

export function isPxCalibrationValid(storage) {
  const st = getStorage(storage);
  if (!st) return false;
  try {
    const px = parseFloat(st.getItem(CC_PX_KEY) || '');
    if (!(px > 0)) return false;
    const savedFp = st.getItem(CC_FP_KEY) || '';
    const currentFp = getHomeScreenFingerprint();
    return !!savedFp && savedFp === currentFp;
  } catch (e) {
    return false;
  }
}

export function isDistanceConfirmed(accessDoc, storage) {
  const st = getStorage(storage);
  if (!st) return false;
  try {
    const nearM = parseFloat(st.getItem(NEAR_DIST_KEY) || '');
    if (!(nearM > 0)) return false;
    const targetCm = getPlanDistanceCm(accessDoc);
    return Math.abs(nearM * 100 - targetCm) <= 1;
  } catch (e) {
    return false;
  }
}

/**
 * Cổng cứng: trả true nếu thiết bị CHƯA hiệu chuẩn đủ cho đơn hiện tại.
 */
export function needsHomeCalibration(accessDoc, { storage } = {}) {
  const st = getStorage(storage);
  if (!st) return true;
  const currentFp = getHomeScreenFingerprint();
  const record = readCalibrationRecord(st);
  if (!record) return true;
  if (record.screenFp !== currentFp) return true;
  if (!isPxCalibrationValid(st)) return true;
  const targetCm = getPlanDistanceCm(accessDoc);
  if (!isDistanceConfirmed(accessDoc, st)) return true;
  if (Math.abs(Number(record.distanceNearCm) - targetCm) > 1) return true;
  if (hasAnaglyphItems(accessDoc)) {
    if (!record.anaglyphDone) return true;
    if (!getAnaglyphColorsFromStorage(st)) return true;
  }
  return false;
}

export class HomeCalibrationWizard {
  /**
   * @param {Object} opts
   * @param {Object} opts.accessDoc Access doc đã tải từ HomePlans
   * @param {string} [opts.planId]
   * @param {Storage} [opts.storage]
   * @param {Document} [opts.document]
   * @param {Window} [opts.window]
   * @param {Function} [opts.onComplete]
   */
  constructor(opts = {}) {
    this.accessDoc = opts.accessDoc || {};
    this.planId = opts.planId || this.accessDoc.planId || '';
    this.storage = getStorage(opts.storage);
    this.doc = opts.document || (typeof document !== 'undefined' ? document : null);
    this.win = opts.window || (typeof window !== 'undefined' ? window : null);
    this.onComplete = typeof opts.onComplete === 'function' ? opts.onComplete : null;
    this.overlay = null;
    this._closed = false;
    this._resolve = null;
    this._message = '';
    this._hasAnaglyph = hasAnaglyphItems(this.accessDoc);
    this._targetCm = getPlanDistanceCm(this.accessDoc);
    this._maxStep = this._hasAnaglyph ? 3 : 2;
    this._step = 1;
    this.state = {
      screenFp: getHomeScreenFingerprint(),
      pxPerMm: 0,
      distanceNearCm: this._targetCm,
      anaglyphDone: !this._hasAnaglyph,
      anaglyphColors: {
        red: (this.accessDoc.optical && this.accessDoc.optical.anaglyphPreset
          && /^#[0-9a-f]{6}$/i.test(this.accessDoc.optical.anaglyphPreset.red || ''))
          ? this.accessDoc.optical.anaglyphPreset.red : DEFAULT_ANAGLYPH.red,
        cyan: (this.accessDoc.optical && this.accessDoc.optical.anaglyphPreset
          && /^#[0-9a-f]{6}$/i.test(this.accessDoc.optical.anaglyphPreset.cyan || ''))
          ? this.accessDoc.optical.anaglyphPreset.cyan : DEFAULT_ANAGLYPH.cyan,
      },
    };
  }

  needsCalibration() {
    return needsHomeCalibration(this.accessDoc, { storage: this.storage });
  }

  _root() {
    if (!this.doc) return null;
    return this.doc.getElementById('home-overlays') || this.doc.body;
  }

  _determineStartStep() {
    const st = this.storage;
    if (!st) return 1;
    const record = readCalibrationRecord(st);
    const currentFp = getHomeScreenFingerprint();
    if (!record || record.screenFp !== currentFp) return 1;
    if (!isPxCalibrationValid(st)) return 1;
    if (!isDistanceConfirmed(this.accessDoc, st)
      || Math.abs(Number(record.distanceNearCm) - this._targetCm) > 1) return 2;
    if (this._hasAnaglyph) {
      if (!record.anaglyphDone || !getAnaglyphColorsFromStorage(st)) return 3;
    }
    return 1;
  }

  _hydrateStateFromSaved() {
    const st = this.storage;
    if (!st) return;
    try {
      const px = parseFloat(st.getItem(CC_PX_KEY) || '');
      if (Number.isFinite(px) && px > 0) this.state.pxPerMm = px;
    } catch (e) { /* ignore */ }
    const record = readCalibrationRecord(st);
    if (record) {
      if (Number(record.pxPerMm) > 0) this.state.pxPerMm = Number(record.pxPerMm);
      if (Number.isFinite(Number(record.distanceNearCm))) {
        this.state.distanceNearCm = Number(record.distanceNearCm);
      }
      if (record.anaglyphDone) this.state.anaglyphDone = true;
    }
    const savedColors = getAnaglyphColorsFromStorage(st);
    if (savedColors) {
      this.state.anaglyphColors = { red: savedColors.red, cyan: savedColors.cyan };
    }
  }

  show() {
    if (!this.needsCalibration()) return Promise.resolve(true);
    if (!this.doc) return Promise.resolve(false);
    ensureCalibrationEnvironment();
    this._hydrateStateFromSaved();
    this._step = this._determineStartStep();
    this._closed = false;
    return new Promise((resolve) => {
      this._resolve = resolve;
      this._mount();
      this._render();
    });
  }

  _mount() {
    if (this.overlay && this.overlay.parentNode) this.overlay.remove();
    const overlay = this.doc.createElement('div');
    overlay.id = 'home-calibration-wizard';
    overlay.className = 'home-dialog-overlay home-calib-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'home-calib-title');
    overlay.setAttribute('data-test', 'home-calibration-wizard');
    overlay.innerHTML = '<div class="home-dialog-card home-calib-card" id="home-calib-card"></div>';
    const root = this._root();
    if (!root) return;
    root.appendChild(overlay);
    this.overlay = overlay;
    overlay.addEventListener('click', (e) => this._onClick(e));
    overlay.addEventListener('change', (e) => this._onChange(e));
    overlay.addEventListener('input', (e) => this._onInput(e));
  }

  _render() {
    if (!this.overlay || this._closed) return;
    const card = this.overlay.querySelector('#home-calib-card');
    if (!card) return;
    const dots = Array.from({ length: this._maxStep }, (_, i) => {
      const n = i + 1;
      const cls = n < this._step ? 'is-done' : (n === this._step ? 'is-current' : '');
      return `<span class="home-step-dot ${cls}">${n}</span>`;
    }).join('<span class="home-step-sep" aria-hidden="true">→</span>');
    let body = '';
    if (this._step === 1) {
      const pxText = this.state.pxPerMm > 0
        ? `Đã lưu tạm ${this.state.pxPerMm.toFixed(3)} px/mm.`
        : 'Chưa có dữ liệu hiệu chuẩn.';
      body = `
        <p class="home-calib-kicker">Bước 1/${this._maxStep} · Bắt buộc</p>
        <h2 id="home-calib-title" class="home-dialog-title">Hiệu chuẩn màn hình bằng thẻ 85.6 mm</h2>
        <div class="home-alert home-alert--warning">
          <strong>⚠️ Cảnh báo quang học:</strong> Đảm bảo trình duyệt đang ở <strong>Zoom 100%</strong>
          (Ctrl+0 / Cmd+0). Hiệu chuẩn sai làm sai kích thước bài tập và liều trị liệu.
        </div>
        <p class="home-calib-text">
          Đặt thẻ tín dụng / CCCD chuẩn (85.6 mm) lên màn hình rồi kéo thanh trượt cho khớp mép thẻ.
        </p>
        <p class="home-calib-status">${escapeHtml(pxText)}</p>
        ${this._message ? `<div class="home-alert home-alert--danger">${escapeHtml(this._message)}</div>` : ''}
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-calib-step1-btn">
            Hiệu chuẩn thẻ ngay
          </button>
        </div>`;
    } else if (this._step === 2) {
      body = `
        <p class="home-calib-kicker">Bước 2/${this._maxStep} · Theo đơn bác sĩ</p>
        <h2 id="home-calib-title" class="home-dialog-title">Xác nhận khoảng cách ngồi</h2>
        <p class="home-calib-text">
          Đơn tập chỉ định ngồi cách màn hình <strong id="home-calib-target-cm">${this._targetCm} cm</strong>
          ở cự ly gần. Hãy kê ghế đúng khoảng cách này trước khi tập.
        </p>
        <div class="home-distance-visual" aria-hidden="true">
          <span class="home-distance-visual__eye">👁</span>
          <span class="home-distance-visual__line">${this._targetCm} cm</span>
          <span class="home-distance-visual__screen">🖥</span>
        </div>
        ${this._message ? `<div class="home-alert home-alert--danger">${escapeHtml(this._message)}</div>` : ''}
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-calib-distance-btn">
            Xác nhận khoảng cách ${this._targetCm} cm
          </button>
        </div>`;
    } else {
      const { red, cyan } = this.state.anaglyphColors;
      body = `
        <p class="home-calib-kicker">Bước 3/${this._maxStep} · Kính Đỏ–Xanh</p>
        <h2 id="home-calib-title" class="home-dialog-title">Hiệu chuẩn nhanh kính Đỏ–Xanh</h2>
        <p class="home-calib-text">
          Đeo kính Phải Đỏ – Trái Xanh, nhìn nền trắng bên dưới. Chỉnh 2 ô màu nếu cần để
          mắt phải thấy ô đỏ rõ và mắt trái thấy ô xanh lam rõ.
        </p>
        <div class="home-anaglyph-preview" data-test="home-calib-anaglyph-preview">
          <span class="home-anaglyph-swatch" style="background:${escapeHtml(red)}">PHẢI</span>
          <span class="home-anaglyph-swatch" style="background:${escapeHtml(cyan)}">TRÁI</span>
        </div>
        <div class="home-anaglyph-pickers">
          <label class="home-field" for="home-calib-red">
            <span>Màu kính Đỏ (mắt phải)</span>
            <input type="color" id="home-calib-red" data-calib-color="red" value="${escapeHtml(red)}">
          </label>
          <label class="home-field" for="home-calib-cyan">
            <span>Màu kính Xanh (mắt trái)</span>
            <input type="color" id="home-calib-cyan" data-calib-color="cyan" value="${escapeHtml(cyan)}">
          </label>
        </div>
        <label class="home-field home-field--checkbox" for="home-calib-anaglyph-check">
          <input type="checkbox" id="home-calib-anaglyph-check" data-test="home-calib-anaglyph-check">
          <span>Tôi xác nhận: mắt phải nhìn qua kính ĐỎ, mắt trái qua kính XANH và nhìn rõ 2 ô màu.</span>
        </label>
        ${this._message ? `<div class="home-alert home-alert--danger">${escapeHtml(this._message)}</div>` : ''}
        <div class="home-actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="home-calib-anaglyph-btn" disabled>
            Hoàn tất hiệu chuẩn kính
          </button>
        </div>`;
    }
    card.innerHTML = `
      <div class="home-calib-steps" aria-label="Tiến trình hiệu chuẩn">${dots}</div>
      ${body}
      <p class="home-calib-note">
        Cổng tập tại nhà bắt buộc hiệu chuẩn đúng trước khi vào bài — không có chế độ bỏ qua/demo.
      </p>`;
  }

  _onClick(e) {
    if (!this._closed) {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      const dt = btn.getAttribute('data-test');
      if (dt === 'home-calib-step1-btn') this._openCreditCard();
      else if (dt === 'home-calib-distance-btn') this._confirmDistance();
      else if (dt === 'home-calib-anaglyph-btn') this._confirmAnaglyph();
    }
  }

  _onChange(e) {
    if (this._closed) return;
    const t = e.target;
    if (!t) return;
    if (t.getAttribute && t.getAttribute('data-test') === 'home-calib-anaglyph-check') {
      const btn = this.overlay && this.overlay.querySelector('[data-test="home-calib-anaglyph-btn"]');
      if (btn) btn.disabled = !t.checked;
    }
    if (t.getAttribute && t.getAttribute('data-calib-color')) {
      this._syncAnaglyphColor(t.getAttribute('data-calib-color'), t.value);
    }
  }

  _onInput(e) {
    if (this._closed) return;
    const t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-calib-color')) {
      this._syncAnaglyphColor(t.getAttribute('data-calib-color'), t.value);
    }
  }

  _syncAnaglyphColor(which, value) {
    if (!/^#[0-9a-f]{6}$/i.test(String(value || ''))) return;
    if (which === 'red') this.state.anaglyphColors.red = value;
    if (which === 'cyan') this.state.anaglyphColors.cyan = value;
    const swatches = this.overlay ? this.overlay.querySelectorAll('.home-anaglyph-swatch') : [];
    if (swatches[0]) swatches[0].style.background = this.state.anaglyphColors.red;
    if (swatches[1]) swatches[1].style.background = this.state.anaglyphColors.cyan;
  }

  _openCreditCard() {
    if (!this.win || typeof this.win !== 'object') return;
    ensureCalibrationEnvironment();
    const calibrator = this.win.__calibrator;
    const cc = new CreditCardCalibrator({
      calibrator,
      onSave: (pxPerMm) => {
        if (this._closed) return;
        if (this.overlay) this.overlay.style.display = '';
        const w = typeof window !== 'undefined' ? window : this.win;
        const saved = Number(pxPerMm) > 0
          ? Number(pxPerMm)
          : parseFloat((this.storage && this.storage.getItem(CC_PX_KEY)) || '0');
        if (!(saved > 0)) {
          this._message = 'Không đọc được kết quả hiệu chuẩn thẻ — vui lòng thử lại.';
          this._render();
          return;
        }
        this.state.pxPerMm = saved;
        this.state.screenFp = getHomeScreenFingerprint();
        try {
          if (w && typeof w.getCalibrationScreenFingerprint === 'function') {
            // ensure fingerprint is written even if CC module callback timing differs
          }
          if (this.storage) {
            this.storage.setItem(CC_PX_KEY, String(saved));
            this.storage.setItem(CC_FP_KEY, this.state.screenFp);
          }
        } catch (e) { /* ignore */ }
        this._message = '';
        this._step = 2;
        this._render();
      },
      onClose: (reason) => {
        if (this._closed) return;
        if (reason === 'cancel') {
          if (this.overlay) this.overlay.style.display = '';
          this._message = 'Bạn chưa hoàn tất hiệu chuẩn thẻ — cần hiệu chuẩn xong mới được vào bài tập.';
          this._render();
        }
      },
    });
    this.win.__ccCal = cc;
    if (this.overlay) this.overlay.style.display = 'none';
    if (typeof cc.showModal === 'function') cc.showModal();
  }

  _confirmDistance() {
    const cm = this._targetCm;
    const nearM = cm / 100;
    try {
      if (this.storage) {
        this.storage.setItem(NEAR_DIST_KEY, String(nearM));
      }
      const env = ensureCalibrationEnvironment();
      const cal = env.calibrator || this.win && this.win.__calibrator;
      if (cal) {
        const farM = Number(cal.distanceFarM) > 0 ? Number(cal.distanceFarM) : 4;
        if (typeof cal.saveDistanceSettings === 'function') cal.saveDistanceSettings(farM, nearM);
        cal.distanceNearM = nearM;
        cal.distanceM = nearM;
        if (typeof cal.setDistance === 'function') cal.setDistance(nearM);
      }
    } catch (e) { /* ignore */ }
    this.state.distanceNearCm = cm;
    this._message = '';
    if (this._hasAnaglyph) {
      this._step = 3;
      this._render();
    } else {
      this._finish();
    }
  }

  _confirmAnaglyph() {
    const { red, cyan } = this.state.anaglyphColors;
    const payload = {
      red,
      cyan,
      both: DEFAULT_ANAGLYPH.both,
      bg: DEFAULT_ANAGLYPH.bg,
    };
    try {
      if (this.storage) this.storage.setItem(ANAGLYPH_STORAGE_KEY, JSON.stringify(payload));
      ensureCalibrationEnvironment();
      if (typeof loadAnaglyphColors === 'function') loadAnaglyphColors();
      const w = typeof window !== 'undefined' ? window : this.win;
      if (w) w.__anaglyphColors = { ...payload };
    } catch (e) { /* ignore */ }
    this.state.anaglyphDone = true;
    this._finish();
  }

  _finish() {
    if (this._closed) return;
    if (!(this.state.pxPerMm > 0)) {
      this._message = 'Thiếu hiệu chuẩn màn hình (px/mm).';
      this._step = 1;
      this._render();
      return;
    }
    const record = {
      version: 1,
      screenFp: this.state.screenFp || getHomeScreenFingerprint(),
      pxPerMm: this.state.pxPerMm,
      distanceNearCm: this.state.distanceNearCm || this._targetCm,
      anaglyphDone: this._hasAnaglyph ? !!this.state.anaglyphDone : false,
      completedAt: Date.now(),
    };
    writeCalibrationRecord(this.storage, record);
    this._closed = true;
    if (this.overlay && this.overlay.parentNode) this.overlay.remove();
    this.overlay = null;
    const resolve = this._resolve;
    this._resolve = null;
    if (typeof this.onComplete === 'function') {
      try { this.onComplete(record); } catch (e) { /* ignore */ }
    }
    if (typeof resolve === 'function') resolve(true);
  }

  cancel() {
    if (this._closed) return;
    this._closed = true;
    if (this.overlay && this.overlay.parentNode) this.overlay.remove();
    this.overlay = null;
    const resolve = this._resolve;
    this._resolve = null;
    if (typeof resolve === 'function') resolve(false);
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default HomeCalibrationWizard;
