/**
 * retina_pelli_robson.js — Pelli-Robson Contrast Sensitivity Test Module
 * =====================================================================
 *
 * Standalone module for Pelli-Robson Test.
 * id: 'retina-pelli-robson'
 */

import { SLOAN } from './optotype_paths.js';
import { getValidPxPerMm } from '../js/calibration.js';
import { renderNoSessionBanner, setSaveButtonState } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

/** Sloan letters used in Pelli‑Robson (10 letters). */
const SLOAN_KEYS = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z'];

/** Number of triplets in a standard Pelli‑Robson chart. */
const NUM_TRIPLETS = 16;

/** LogCS values: 0.00, 0.15, 0.30, … 2.25 */
const LogCS_VALUES = Array.from({ length: NUM_TRIPLETS }, (_, i) => +(i * 0.15).toFixed(2));

/** Kích thước chữ chuẩn Pelli-Robson: 49 mm tại cự ly 1 m. */
const PELLI_LETTER_MM = 49;
const PELLI_DISTANCE_M = 1;
const PELLI_FALLBACK_PX_PER_MM = 3.78;

// ================================================================
//  Helpers
// ================================================================

/** Fisher–Yates shuffle. */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Pick n random letters from SLOAN_KEYS. */
function pickLetters(n) {
  return shuffle([...SLOAN_KEYS]).slice(0, n);
}

/**
 * Compute 8‑bit gray value for a given LogCS.
 *
 * Weber Contrast C = 10^(-LogCS)
 * Letter luminance  L = L_bg * (1 - C)
 * On 8‑bit sRGB: gray = 255 × (1 - C)  where white = 255.
 *
 * @param {number} logcs
 * @returns {number} gray value 0‑255
 */
function logcsToGray(logcs) {
  const weber = Math.pow(10, -logcs);
  const gray  = Math.round(255 * (1 - weber));
  return Math.max(0, Math.min(255, gray));
}

/**
 * Build an inline SVG for a Sloan letter at a given gray value.
 * The stroke colour is set so the letter blends toward the white
 * background as LogCS increases (Weber contrast).
 *
 * @param {string} letter  Sloan key
 * @param {number} pxSize  rendered size in px
 * @param {number} gray    RGB gray value 0‑255
 * @returns {string} SVG markup
 */
function sloanSvg(letter, pxSize, gray) {
  const hex  = `rgb(${gray},${gray},${gray})`;
  const path = SLOAN[letter];
  if (!path) return '';
  const styled = path.replace(/stroke="#000000"/g, `stroke="${hex}"`);
  return `<svg viewBox="0 0 5 5" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg">${styled}</svg>`;
}

// ================================================================
//  Helpers cho Pelli-Robson (Bayer Dithering)
// ================================================================

/** Ma trận Bayer 4x4 dùng để dập nhiễu không gian (Spatial Dithering) */
const BAYER_MATRIX_4X4 = [
  [ 0,  8,  2, 10],
  [12,  4, 14,  6],
  [ 3, 11,  1,  9],
  [15,  7, 13,  5]
];

/**
 * Tính toán mức xám cơ sở và tỷ lệ phần dư cho Dithering
 * Weber Contrast C = 10^(-LogCS)
 */
function calculateDitheredGray(logcs) {
  const weber = Math.pow(10, -logcs);
  const exactGray = 255 * (1 - weber);
  const baseGray = Math.floor(exactGray);
  const fraction = exactGray - baseGray;
  
  return { 
    base: Math.max(0, Math.min(255, baseGray)), 
    fraction: Math.max(0, Math.min(1, fraction)) 
  };
}

/**
 * Xây dựng SVG Optotype có tích hợp bộ lọc Dithering ở cấp độ điểm ảnh
 */
function sloanDitheredSvg(letter, pxSize, logcs) {
  const path = SLOAN[letter];
  if (!path) return '';

  const { base, fraction } = calculateDitheredGray(logcs);
  const safeBase = Math.min(254, base); 
  const colorBase = `rgb(${safeBase},${safeBase},${safeBase})`;
  const colorHigh = `rgb(${safeBase + 1},${safeBase + 1},${safeBase + 1})`;
  
  // Tạo ID pattern duy nhất dựa trên giá trị LogCS
  const patternId = `dither-${logcs.toString().replace('.', '-')}`;
  
  let rects = '';
  const thresholdFactor = fraction * 16; // Chuyển đổi phần dư sang thang 16 của ma trận 4x4
  
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const isHigh = thresholdFactor > BAYER_MATRIX_4X4[y][x];
      const fill = isHigh ? colorHigh : colorBase;
      rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${fill}" />`;
    }
  }

  const defs = `
    <defs>
      <pattern id="${patternId}" patternUnits="userSpaceOnUse" width="4" height="4">
        ${rects}
      </pattern>
    </defs>
  `;

  // Thay thế màu stroke tĩnh bằng pattern dither động
  const styledPath = path.replace(/stroke="#000000"/g, `stroke="url(#${patternId})"`);

  return `<svg viewBox="0 0 5 5" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg">${defs}${styledPath}</svg>`;
}

// ================================================================
//  Pelli‑Robson Test Module
// ================================================================

const pelliRobson = {
  id: 'retina-pelli-robson',
  label: 'Pelli‑Robson Test',
  steps: [0, 1, 2, 3], // 4 slides

  _letters: null,
  _keyHandler: null,
  _wheelHandler: null,
  _touchStartHandler: null,
  _touchEndHandler: null,
  _scoreState: null,
  _scoreStatePid: null,
  _selectedEye: 'OD',
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,
  _pxPerMm: 0,
  _calibrated: false,
  _letterPx: 162,
  _lastPelli: null,

  _getLetters() {
    if (this._letters) return this._letters;
    this._letters = Array.from({ length: NUM_TRIPLETS }, () => pickLetters(3));
    return this._letters;
  },

  render(index = 0) {
    const board = document.getElementById('display-board');
    if (!board) return;

    if (index < 0) index = 0;
    if (index > 3) index = 3;

    this.destroy();
    this._saved = false;
    this._saveAttempted = false;

    this._pxPerMm = getValidPxPerMm();
    this._calibrated = this._pxPerMm > 0;
    const effectivePxPerMm = this._calibrated ? this._pxPerMm : PELLI_FALLBACK_PX_PER_MM;
    const PX_SIZE = +(PELLI_LETTER_MM * effectivePxPerMm).toFixed(2);
    this._letterPx = PX_SIZE;

    const letters = this._getLetters();
    
    // Ma trận hiển thị tối ưu chống tràn (4 dòng x 1 cụm)
    const ROWS_PER_SLIDE = 2; 
    const TRIPLETS_PER_ROW = 2; 
    const TRIPLETS_PER_SLIDE = ROWS_PER_SLIDE * TRIPLETS_PER_ROW;

    const parts = [];

    parts.push('<div class="pelli-scroll-wrap">');
    parts.push('<div class="pelli-title">Pelli‑Robson Contrast Sensitivity Chart</div>');
    parts.push(`<div class="pelli-subtitle">Slide ${index + 1} / 4 — Cố định Tần số không gian (0.5 - 1 cpd) — Khoảng cách 1 m</div>`);

    parts.push(`
      <div class="pelli-toolbar">
        <div class="vt-segmented pelli-eye" role="group" aria-label="Chọn mắt đo">
          ${['OD', 'OS', 'OU'].map((eye) =>
            `<button type="button" class="pelli-eye-btn" data-eye="${eye}" aria-pressed="${this._selectedEye === eye ? 'true' : 'false'}">${eye}</button>`
          ).join('')}
        </div>
        <span class="pelli-scale-info">Chữ 49 mm tại 1 m · ${PX_SIZE.toFixed(1)} px @ ${effectivePxPerMm.toFixed(2)} px/mm${this._calibrated ? '' : ' (fallback)'}</span>
      </div>
    `);

    parts.push(`
      <div id="pelli-calib-warning" class="vt-banner vt-banner--warning pelli-calib-warning"${this._calibrated ? ' hidden' : ''}>
        ⚠️ Chưa hiệu chuẩn màn hình — cỡ chữ Pelli-Robson đang dùng fallback ${PELLI_FALLBACK_PX_PER_MM.toFixed(2)} px/mm (49 mm tại 1 m có thể chưa chính xác).
      </div>
    `);

    parts.push('<div class="pelli-table-wrapper">');
    parts.push('<table class="pelli-table">');
    
    let startTripletIdx = index * TRIPLETS_PER_SLIDE;

    for (let row = 0; row < ROWS_PER_SLIDE; row++) {
      parts.push('<tr>');
      for (let t = 0; t < TRIPLETS_PER_ROW; t++) {
        const tripletIdx = startTripletIdx + row * TRIPLETS_PER_ROW + t;
        if (tripletIdx >= NUM_TRIPLETS) break;

        const logcs = LogCS_VALUES[tripletIdx];
        const triplet = letters[tripletIdx];

        parts.push('<td class="pelli-triplet-cell">');
        parts.push('<div class="pelli-triplet">');
        for (let li = 0; li < 3; li++) {
          parts.push(sloanDitheredSvg(triplet[li], PX_SIZE, logcs));
        }
        parts.push('</div>');
        parts.push(`<div class="pelli-logcs-label">LogCS ${logcs.toFixed(2)}</div>`);
        parts.push('</td>');
      }
      parts.push('</tr>');
    }
    parts.push('</table>');
    parts.push('</div>');

    parts.push('<div class="pelli-nav">');
    parts.push(`  <button type="button" class="vt-btn vt-btn--secondary pelli-nav-btn" id="pelliPrev" ${index === 0 ? 'disabled' : ''}>← Trước</button>`);
    parts.push(`  <button type="button" class="vt-btn vt-btn--secondary pelli-nav-btn" id="pelliNext" ${index === 3 ? 'disabled' : ''}>Sau →</button>`);
    parts.push('</div>');
    parts.push('<div class="pelli-hint">(Hỗ trợ: Phím Mũi tên, Con lăn chuột, Vuốt cảm ứng)</div>');

    // ===== CHẤM ĐIỂM TỪNG CHỮ (0.05 LogCS) =====
    const pid = localStorage.getItem('currentPatientId') || 'anonymous';
    if (this._scoreStatePid !== pid) {
      this._scoreState = null;
      this._scoreStatePid = pid;
    }
    const st = this._scoreState || (this._scoreState = { tripletIdx: null, correct: 2, age: this._defaultAge() });
    const tripletOptions = LogCS_VALUES.map((v, i) => `<option value="${i}" ${st.tripletIdx === i ? 'selected' : ''}>LogCS ${v.toFixed(2)}</option>`).join('');
    parts.push(`
      <div id="pelli-score-panel" class="pelli-score-panel">
        <div class="pelli-banner">
          ${renderNoSessionBanner({
            bannerId: 'pelli-no-session',
            startButtonId: 'pelli-start-exam-btn',
            startButtonTestId: 'pelli-start-exam-btn',
            hidden: !!window.__currentExam,
          })}
        </div>
        <label class="pelli-score-label" for="pelli-triplet">Chọn bộ 3 chữ cuối cùng:</label>
        <select id="pelli-triplet" class="vt-select pelli-select">
          <option value="">— Chọn —</option>
          ${tripletOptions}
        </select>
        <div class="pelli-correct-group">
          <button type="button" id="pelli-correct-minus" class="vt-btn vt-btn--secondary pelli-step-btn" aria-label="Giảm số chữ đúng">−</button>
          <span id="pelli-correct-val" class="pelli-correct-val">${st.correct}/3</span>
          <button type="button" id="pelli-correct-plus" class="vt-btn vt-btn--secondary pelli-step-btn" aria-label="Tăng số chữ đúng">+</button>
        </div>
        <label class="pelli-age-label" for="pelli-age">Tuổi
          <input id="pelli-age" class="pelli-age-input" type="number" min="5" max="100" step="1" value="${st.age ?? ''}">
        </label>
        <div id="pelli-score-result" class="pelli-score-result" data-tone="muted"></div>
        <button type="button" id="pelli-save" class="vt-btn vt-btn--save pelli-save-btn">
          <span data-vt-save-label>Lưu kết quả</span>
        </button>
        <p id="pelli-status" class="pelli-status" role="status"></p>
      </div>
    `);
    parts.push('</div>');

    board.innerHTML = parts.join('');

    this._wireEvents(index);
    this._wireScorePanel();
  },

  _wireEvents(currentIndex) {
    const prev = () => {
      if (currentIndex > 0) {
        if (window.__state) window.__state.stepIndex = currentIndex - 1;
        this.render(currentIndex - 1);
      }
    };
    const next = () => {
      if (currentIndex < 3) {
        if (window.__state) window.__state.stepIndex = currentIndex + 1;
        this.render(currentIndex + 1);
      }
    };

    document.getElementById('pelliPrev')?.addEventListener('click', prev);
    document.getElementById('pelliNext')?.addEventListener('click', next);

    // Note: Keyboard and wheel events are now handled by UniversalInput
    // NEXT/PREV actions will be handled by the main.js event listeners
    // This module only needs button click handlers for its internal navigation
  },

  _defaultAge() {
    try {
      const yob = parseInt(localStorage.getItem('currentPatientYob'), 10);
      if (yob > 1900 && yob <= new Date().getFullYear()) return new Date().getFullYear() - yob;
      const age = parseInt(localStorage.getItem('currentPatientAge'), 10);
      if (age > 0 && age < 120) return age;
    } catch (e) { /* ignore */ }
    return null;
  },

  _wireScorePanel() {
    const sel = document.getElementById('pelli-triplet');
    const minus = document.getElementById('pelli-correct-minus');
    const plus = document.getElementById('pelli-correct-plus');
    const ageEl = document.getElementById('pelli-age');
    const save = document.getElementById('pelli-save');
    if (!sel || !minus || !plus || !save) return;

    const st = this._scoreState;
    sel.addEventListener('change', () => {
      st.tripletIdx = sel.value === '' ? null : parseInt(sel.value, 10);
      this._saved = false;
      this._saveAttempted = false;
      this._updatePelliScore();
    });
    minus.addEventListener('click', () => {
      st.correct = Math.max(0, st.correct - 1);
      this._saved = false;
      this._updatePelliScore();
    });
    plus.addEventListener('click', () => {
      st.correct = Math.min(3, st.correct + 1);
      this._saved = false;
      this._updatePelliScore();
    });
    ageEl.addEventListener('input', () => {
      const v = parseInt(ageEl.value, 10);
      st.age = (!isNaN(v) && v >= 5 && v <= 100) ? v : null;
      this._saved = false;
      this._updatePelliScore();
    });
    save.addEventListener('click', () => this._savePelliScore());

    document.querySelectorAll('.pelli-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eye = btn.dataset.eye === 'OS' ? 'OS' : (btn.dataset.eye === 'OU' ? 'OU' : 'OD');
        if (eye !== this._selectedEye) {
          this._selectedEye = eye;
          this._saved = false;
          this._saveAttempted = false;
        }
        this._updateSaveUI();
      });
    });

    const startBtn = document.getElementById('pelli-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSaveUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    this._updatePelliScore();
  },

  _updateSaveUI() {
    const root = document.querySelector('.pelli-scroll-wrap');
    if (!root) return;

    root.querySelectorAll('.pelli-eye-btn').forEach((btn) => {
      const active = btn.dataset.eye === this._selectedEye;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const hasSession = !!window.__currentExam;
    const canSave = !!this._lastPelli;
    const banner = document.getElementById('pelli-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const save = document.getElementById('pelli-save');
    if (save) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(save, state, {
        idleLabel: 'Lưu kết quả',
        blockedLabel: 'Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: !canSave || this._saved,
      });
    }

    const status = document.getElementById('pelli-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả Pelli-Robson vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else if (!canSave) {
        status.removeAttribute('data-tone');
        status.textContent = 'Chọn bộ ba cuối cùng đọc được để tính LogCS.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Đã chọn mắt ${this._selectedEye} — bấm “Lưu kết quả” để ghi vào hồ sơ.`;
      }
    }
  },

  _updatePelliScore() {
    const st = this._scoreState;
    const out = document.getElementById('pelli-score-result');
    const val = document.getElementById('pelli-correct-val');
    if (!st || !out) return;
    if (val) val.textContent = `${st.correct}/3`;

    if (st.tripletIdx === null || st.tripletIdx === undefined || isNaN(st.tripletIdx)) {
      out.textContent = 'Chọn bộ ba cuối cùng đọc được để tính LogCS.';
      out.dataset.tone = 'muted';
      this._lastPelli = null;
      this._updateSaveUI();
      return;
    }

    const base = LogCS_VALUES[st.tripletIdx] ?? 0;
    const score = Math.max(0, Math.min(2.25, base + (st.correct - 2) * 0.05));
    const age = st.age;
    const ref = age === null || age === undefined ? 1.80 : (age >= 60 ? 1.65 : (age >= 50 ? 1.75 : 1.80));
    let assessment;
    let tone;
    if (score < 1.50) {
      assessment = '⚠️ Suy giảm độ nhạy tương phản (< 1.50 LogCS)';
      tone = 'danger';
    } else if (score < ref) {
      assessment = `Dưới ngưỡng tham chiếu theo tuổi (≥ ${ref.toFixed(2)} LogCS)`;
      tone = 'warning';
    } else {
      assessment = `Trong giới hạn bình thường (≥ ${ref.toFixed(2)} LogCS)`;
      tone = 'success';
    }
    out.innerHTML = `LogCS: <strong class="pelli-score-value">${score.toFixed(2)}</strong> · ${assessment}`;
    out.dataset.tone = tone;

    this._lastPelli = {
      tripletIdx: st.tripletIdx,
      base,
      correct: st.correct,
      score: parseFloat(score.toFixed(2)),
      age,
      ref,
      assessment,
    };

    this._updateSaveUI();
  },

  _savePelliScore() {
    const p = this._lastPelli;
    if (!p) return;

    if (!window.__currentExam) {
      this._saved = false;
      this._saveAttempted = true;
      this._updateSaveUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Pelli-Robson chưa được lưu.', 'warning');
      }
      return;
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        testId: this.id,
        test_type: 'Retina Pelli-Robson',
        eye_tested: this._selectedEye,
        clinical_metrics: {
          'Mắt': this._selectedEye,
          'LogCS': p.score.toFixed(2),
          'Bộ ba cuối (LogCS nền)': p.base.toFixed(2),
          'Số chữ đúng': `${p.correct}/3`,
          'Tuổi': p.age ?? 'N/A',
          'Ngưỡng tham chiếu': `≥ ${p.ref.toFixed(2)} LogCS`,
          'Nhận định': p.assessment,
        },
      },
      bubbles: true,
    }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSaveUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu Pelli-Robson ${p.score.toFixed(2)} LogCS.`, 'success');
    }
  },

  cleanup() {
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    const board = document.getElementById('display-board');
    if (board) {
      if (this._wheelHandler) {
        board.removeEventListener('wheel', this._wheelHandler);
        this._wheelHandler = null;
      }
      if (this._touchStartHandler) {
        board.removeEventListener('touchstart', this._touchStartHandler);
        board.removeEventListener('touchend', this._touchEndHandler);
        this._touchStartHandler = null;
        this._touchEndHandler = null;
      }
    }
  },

  /** @deprecated Use cleanup() instead */
  destroy() {
    this.cleanup();
  },

  randomize() {
    this._letters = null;
    const idx = window.__state ? window.__state.stepIndex : 0;
    this.render(idx);
  },
};

export default pelliRobson;
export {
  pelliRobson,
  PELLI_LETTER_MM,
  PELLI_DISTANCE_M,
  BAYER_MATRIX_4X4,
  calculateDitheredGray,
  sloanDitheredSvg,
};
