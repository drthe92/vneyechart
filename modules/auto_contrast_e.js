/**
 * auto_contrast_e.js
 * =====================================================
 * Auto Contrast (Tumbling E) — Test đánh giá độ nhạy tương phản tự động (LogCS).
 *
 * Thuật toán: Hybrid Staircase (Bức tường 3 lỗi) — biến thiên theo LogCS
 * - Khó hơn = tăng LogCS (chữ E mờ dần), dễ hơn = giảm LogCS.
 * - Kết thúc:
 *     + Đạt tối đa 1.80 LogCS (đỉnh thang đo).
 *     + Bức tường 3 lỗi: Sai đủ 3 lần tại cùng một mức → chốt mức LogCS trước đó.
 * - Kích thước chữ E cố định (tương đương LogMAR 1.0), chỉ thay đổi độ tương phản.
 * - Weber Contrast: L_target = 255 * (1 - 10^(-LogCS)).
 */

import { getOptotypeSize } from '../js/calibration.js';
import { TUMBLING_E } from './optotype_paths.js';
import {
  renderVaIntro,
  renderVaPrep,
  renderVaHud,
  renderVaHudBottom,
  renderTouchPad,
  bindTouchPad,
  renderAutoVaResultPage,
  focusVtAction,
  setSaveButtonState,
  VT_DOCS_HREF,
} from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

const MODULE_ID = 'retina-auto-contrast-e';
const START_LOGCS = 0.00;
const MIN_LOGCS = 0.00;
const MAX_LOGCS = 1.80;
const STEP = 0.15;

/** Kích thước optotype cố định theo LogMAR 1.0 (vật tiêu lớn) */
const FIXED_LOGMAR_SIZE = 1.0;

const ORIENTATIONS = {
  right: 'ArrowRight',
  left: 'ArrowLeft',
  up: 'ArrowUp',
  down: 'ArrowDown',
};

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

function roundLogCS(v) {
  return Math.round(v * 100) / 100;
}

function rotateE(orientation, fill = '#000000') {
  const angle = { right: 0, left: 180, up: 270, down: 90 }[orientation] || 0;
  return `<g transform="rotate(${angle}, 2.5, 2.5)">${TUMBLING_E.replace('#000000', fill)}</g>`;
}

// ================================================================
//  Hướng dẫn bằng âm thanh (Tiếng Việt) & Hình ảnh che mắt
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

function eyeCoverSvg(coverSide) {
  const coverX = coverSide === 'left' ? 30 : 70;
  const openEyeX = coverSide === 'left' ? 68 : 32;
  return `
    <svg class="vt-intro__eye" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <circle cx="50" cy="50" r="46" fill="#FFD9A0" stroke="#C9A26A" stroke-width="3"/>
      <circle cx="${openEyeX}" cy="42" r="9" fill="#FFFFFF" stroke="#8A6A3A" stroke-width="2"/>
      <circle cx="${openEyeX}" cy="42" r="4" fill="#333333"/>
      <path d="M34 72 Q50 84 66 72" stroke="#C96A5A" stroke-width="4" fill="none" stroke-linecap="round"/>
      <ellipse cx="${coverX}" cy="42" rx="18" ry="22" fill="#FFC48A" stroke="#C9A26A" stroke-width="3" transform="rotate(18 ${coverX} 42)"/>
      <path d="M${coverX - 12} 28 Q${coverX} 20 ${coverX + 12} 28" stroke="#C9A26A" stroke-width="3" fill="none" stroke-linecap="round"/>
    </svg>`;
}

// ================================================================
//  Module
// ================================================================

const autoContrastEModule = {
  id: MODULE_ID,
  label: 'Auto Contrast E',
  customControls: true,
  steps: ['test'],

  // ----- Trạng thái -----
  _state: 'intro',
  _currentLogCS: START_LOGCS,
  _consecutiveCorrect: 0,
  _firstMistakeMade: false,
  _mistakesMap: {},           // { "0.30": 2, "0.45": 3, ... }
  _hardestCorrectCount: 0,

  _results: { OD: null, OS: null },
  _currentEye: 'OD',
  _boundKeydown: null,
  _padVisible: true,
  _payload: null,
  _saved: false,

  render(_idx) {
    this._resetStaircase();
    this._state = 'intro';
    this._results = { OD: null, OS: null };
    this._currentEye = 'OD';
    this._saved = false;
    this._payload = null;
    // Module tự xử lý bàn phím (D-Pad/Blank) → tạm khóa UniversalInput để
    // Space không bị hiểu là SHUFFLE (reset staircase) và Backspace không
    // bị hiểu là BACK. ESC được module chủ động phát app:back bên dưới.
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }
    this._bindKeydown();
    this._renderIntro();
  },

  cleanup() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown, true);
      this._boundKeydown = null;
    }
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },

  _renderIntro() {
    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = renderVaIntro({
      title: '🔬 Auto Contrast (Tumbling E)',
      description: 'Test đánh giá độ nhạy tương phản tự động (LogCS).',
      startId: 'bcva-start-btn',
      startLabel: '▶ Bắt đầu',
      startTestId: 'auto-va-contrast-start',
      testId: 'auto-va-contrast-intro',
      extraClass: 'bcva-intro',
    });
    const btn = board.querySelector('#bcva-start-btn');
    if (btn) btn.addEventListener('click', () => this._renderPrepScreen('OD'));
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _renderPrepScreen(eye) {
    this._state = eye === 'OD' ? 'prep_od' : 'prep_os';
    const board = document.getElementById('display-board');
    if (!board) return;

    const eyeLabel = eye === 'OD' ? 'Mắt Phải (OD)' : 'Mắt Trái (OS)';
    const coverSide = eye === 'OD' ? 'left' : 'right';
    const message = eye === 'OD' ? 'Vui lòng che mắt trái. Chuẩn bị đo mắt phải.' : 'Vui lòng che mắt phải. Chuẩn bị đo mắt trái.';

    board.innerHTML = renderVaPrep({
      eyeLabel,
      message,
      illustrationHtml: eyeCoverSvg(coverSide),
      startId: 'bcva-prep-start-btn',
      startLabel: '▶ Bắt đầu đo',
      startTestId: 'auto-va-contrast-prep-start',
      testId: 'auto-va-contrast-prep',
      extraClass: 'bcva-prep',
    });
    const btn = board.querySelector('#bcva-prep-start-btn');
    if (btn) btn.addEventListener('click', () => this._startTest());

    // Đọc hướng dẫn bằng giọng nói tiếng Việt ngay khi màn hình xuất hiện
    speak(message);
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _resetStaircase() {
    this._currentLogCS = START_LOGCS;
    this._consecutiveCorrect = 0;
    this._firstMistakeMade = false;
    this._mistakesMap = {};
    this._hardestCorrectCount = 0;
  },

  _startTest() {
    this._resetStaircase();
    this._state = this._currentEye === 'OD' ? 'test_od' : 'test_os';
    this._nextTrial();
  },

  _finishCurrentEye() {
    if (this._currentEye === 'OD') {
      this._currentEye = 'OS';
      this._renderPrepScreen('OS');
    } else {
      this._finishTest();
    }
  },

  _finishTest() {
    this._state = 'done';

    function formatLogCS(val) {
      if (val === null || val === undefined) return 'N/A';
      const num = parseFloat(val);
      if (isNaN(num)) return val;
      const percentage = (Math.pow(10, -num) * 100).toFixed(1);
      return `${num.toFixed(2)} LogCS (~ ${percentage}%)`;
    }

    const payload = {
      test_type: 'Auto Contrast E',
      is_manual_entry: false,
      clinical_metrics: {
        'OD (Mắt phải)': formatLogCS(this._results.OD),
        'OS (Mắt trái)': formatLogCS(this._results.OS)
      }
    };

    // Có phiên khám → lưu ngay như luồng cũ; chưa có phiên → giữ số đo và
    // hiện banner mở phiên + nút "Lưu kết quả" (không toast lưu giả P0-1).
    this._payload = payload;
    this._saved = false;
    if (window.__currentExam) {
      document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
      this._saved = true;
    }

    const board = document.getElementById('display-board');
    if (!board) return;
    board.innerHTML = renderAutoVaResultPage({
      testId: 'auto-va-contrast',
      title: 'Hoàn thành · Auto Contrast (LogCS)',
      metrics: [
        { label: 'OD (Mắt phải)', value: formatLogCS(this._results.OD), test: 'auto-va-contrast-od' },
        { label: 'OS (Mắt trái)', value: formatLogCS(this._results.OS), test: 'auto-va-contrast-os' },
      ],
      saved: this._saved,
      sessionBannerId: 'auto-va-contrast-no-session',
      sessionStartButtonId: 'auto-va-contrast-start-exam-btn',
      restartId: 'auto-va-contrast-restart-btn',
      saveId: 'auto-va-contrast-save-btn',
      docsHref: VT_DOCS_HREF.autoContrastE,
      docsTestId: 'auto-va-contrast-result-doc-link',
      disclaimer: 'LogCS càng cao càng tốt; kích thước chữ E cố định, chỉ đổi độ tương phản — bác sĩ đối chiếu lâm sàng.',
    });

    const saveBtn = board.querySelector('#auto-va-contrast-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle');
      saveBtn.addEventListener('click', () => this._saveResults());
    }
    const restartBtn = board.querySelector('#auto-va-contrast-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));
    const startBtn = board.querySelector('#auto-va-contrast-start-exam-btn');
    if (startBtn) startBtn.addEventListener('click', () => {
      const btn = document.getElementById('start-exam-btn');
      if (btn) btn.click();
    });

    focusVtAction(board, this._saved ? '#auto-va-contrast-restart-btn' : '#auto-va-contrast-save-btn');
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /** Lưu kết quả từ màn kết quả (chỉ khi đã có phiên khám). */
  _saveResults() {
    if (this._saved) return;
    if (!window.__currentExam) {
      const wrap = document.querySelector('[data-test="auto-va-contrast-session-banner"]');
      if (wrap) wrap.hidden = false;
      const banner = document.getElementById('auto-va-contrast-no-session');
      if (banner) banner.hidden = false;
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Auto Contrast chưa được lưu.', 'warning');
      }
      return;
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: this._payload, bubbles: true }));
    this._saved = true;

    const saveBtn = document.getElementById('auto-va-contrast-save-btn');
    if (saveBtn) setSaveButtonState(saveBtn, 'saved');
    const badge = document.querySelector('[data-test="auto-va-contrast-save-state"]');
    if (badge) {
      badge.textContent = 'Đã lưu ✓';
      badge.classList.remove('vt-result-page__badge--invalid');
      badge.classList.add('vt-result-page__badge--normal');
    }
    const wrap = document.querySelector('[data-test="auto-va-contrast-session-banner"]');
    if (wrap) wrap.hidden = true;
    const restartBtn = document.getElementById('auto-va-contrast-restart-btn');
    if (restartBtn) restartBtn.focus();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _nextTrial() {
    this._orientation = shuffle(Object.keys(ORIENTATIONS))[0];
    this._renderTrial();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _renderTrial() {
    const board = document.getElementById('display-board');
    if (!board) return;

    let calib = { distanceM: null, ppi: 96 };
    if (window.__calibrator) {
      // Khoảng cách do main.js cung cấp (nhóm FAR theo TEST_DISTANCE_GROUPS)
      calib.distanceM = window.__calibrator.distanceM;
      if (window.__calibrator.ppi > 0) calib.ppi = window.__calibrator.ppi;
    }

    // Ưu tiên tuyệt đối nguồn PPI từ Credit-card calibration
    const ccPxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
    if (!isNaN(ccPxPerMm) && ccPxPerMm > 0) {
      calib.ppi = ccPxPerMm * 25.4;
    }

    // Kích thước cố định (vật tiêu lớn, LogMAR 1.0)
    const fixedPxSize = getOptotypeSize(FIXED_LOGMAR_SIZE, calib);

    // Weber Contrast: L_target = 255 * (1 - 10^(-LogCS))
    const contrast = Math.pow(10, -this._currentLogCS);
    const grayVal = Math.round(255 * (1 - contrast));
    const fillHex = `rgb(${grayVal},${grayVal},${grayVal})`;

    const svg = `
      <svg viewBox="0 0 5 5" width="${fixedPxSize}" height="${fixedPxSize}" xmlns="http://www.w3.org/2000/svg">
        ${rotateE(this._orientation, fillHex)}
      </svg>`;

    const hud = renderVaHud({
      title: 'Auto Contrast E',
      items: [
        { label: 'Mắt', value: this._currentEye, test: 'auto-va-contrast-eye' },
        { label: 'LogCS', value: this._currentLogCS.toFixed(2), test: 'auto-va-contrast-logcs' },
      ],
      testId: 'auto-va-contrast-hud',
    });

    const hudBottom = renderVaHudBottom({
      testId: 'auto-va-contrast-bottom-hud',
      actionsHtml: `<button type="button" class="vt-btn vt-btn--ghost vt-hud__btn" data-test="auto-va-contrast-pad-toggle" aria-controls="ac-e-pad" aria-expanded="${this._padVisible ? 'true' : 'false'}">${this._padVisible ? '⌨ Ẩn pad' : '⌨ Hiện pad'}</button>`,
      hint: 'Chọn hướng E bằng mũi tên/pad · S lưu ở màn kết quả',
      docsHref: VT_DOCS_HREF.autoContrastE,
      docsTestId: 'auto-va-contrast-doc-link',
    });
    const padHtml = renderTouchPad({
      testId: 'auto-va-contrast-pad',
      padId: 'ac-e-pad',
      withBlank: true,
      blankId: 'ac-e-blank',
      blankTestId: 'ac-e-blank',
    });

    board.innerHTML = `
      <div class="vt-shell vt-shell--vertical vt-auto" data-test="auto-va-contrast-screen">
        ${hud}
        <div class="vt-stage" data-test="auto-va-contrast-stage">${svg}</div>
        ${hudBottom}
        ${padHtml}
      </div>`;

    const padEl = document.getElementById('ac-e-pad');
    if (padEl) {
      padEl.hidden = !this._padVisible;
      bindTouchPad(padEl, (dir) => this._handleResponse(this._orientation === dir));
    }
    const blankBtn = document.getElementById('ac-e-blank');
    if (blankBtn) {
      blankBtn.addEventListener('click', () => {
        // "Không nhìn thấy" = trả lời sai tại mức tương phản hiện tại.
        this._handleResponse(false);
      });
    }
    const padToggle = board.querySelector('[data-test="auto-va-contrast-pad-toggle"]');
    if (padToggle) {
      padToggle.addEventListener('click', () => {
        this._padVisible = !this._padVisible;
        if (padEl) padEl.hidden = !this._padVisible;
        padToggle.setAttribute('aria-expanded', this._padVisible ? 'true' : 'false');
        padToggle.textContent = this._padVisible ? '⌨ Ẩn pad' : '⌨ Hiện pad';
      });
    }
  },

  _handleResponse(correct) {
    const testState = this._currentEye === 'OD' ? 'test_od' : 'test_os';
    if (this._state !== testState) return;

    const logcsPresented = this._currentLogCS;

    if (correct) {
      // Mức khó nhất (1.80 LogCS): phải trả lời đúng đủ 3 lần mới hoàn thành
      if (logcsPresented === MAX_LOGCS) {
        this._hardestCorrectCount = (this._hardestCorrectCount || 0) + 1;
        if (this._hardestCorrectCount >= 3) {
          this._results[this._currentEye] = MAX_LOGCS;
          this._finishCurrentEye();
          return;
        }
        // Chưa đủ 3 lần → chỉ next trial, không tăng LogCS thêm
        this._nextTrial();
        return;
      }

      // KHÓ HƠN: tăng LogCS (chữ E mờ dần)
      this._currentLogCS = roundLogCS(this._currentLogCS + STEP);
      this._currentLogCS = Math.max(MIN_LOGCS, Math.min(MAX_LOGCS, this._currentLogCS));
    } else {
      // Sai ở mức khó nhất chỉ lùi 1 mức — không reset bộ đếm _hardestCorrectCount
      const currentStr = logcsPresented.toFixed(2);
      this._mistakesMap[currentStr] = (this._mistakesMap[currentStr] || 0) + 1;

      // BỨC TƯỜNG 3 LỖI
      if (this._mistakesMap[currentStr] >= 3) {
        // Chốt mức LogCS trước đó (dễ hơn 1 bậc)
        this._results[this._currentEye] = Math.max(MIN_LOGCS, roundLogCS(this._currentLogCS - STEP));
        this._finishCurrentEye();
        return;
      }

      // DỄ HƠN: giảm LogCS
      this._currentLogCS = Math.max(MIN_LOGCS, roundLogCS(this._currentLogCS - STEP));
    }

    this._nextTrial();
  },

  _bindKeydown() {
    if (this._boundKeydown) return;
    // Capture phase: chặn UniversalInput (bubble) xử lý trùng phím.
    // Trước đây Space bị main.js hiểu là SHUFFLE → renderStep() reset toàn bộ
    // staircase; Backspace bị hiểu là BACK → thoát bài. Với capture +
    // stopImmediatePropagation, các phím của bài test chỉ do module xử lý.
    this._boundKeydown = (e) => {
      if (e.repeat) return;
      const key = e.key;

      // ESC luôn thoát bài (UniversalInput đang suspend nên phải tự phát).
      if (key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        document.dispatchEvent(new CustomEvent('app:back'));
        return;
      }

      if (this._state === 'intro') {
        if (key === 'Enter' || key === ' ') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._renderPrepScreen('OD');
        }
        return;
      }
      if (this._state === 'prep_od' || this._state === 'prep_os') {
        if (key === 'Enter' || key === ' ') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._startTest();
        }
        return;
      }

      const testState = this._currentEye === 'OD' ? 'test_od' : 'test_os';
      if (this._state !== testState) return;

      // "Không nhìn thấy (Blank)" — Space / 0 / Backspace
      if (key === ' ' || key === '0' || key === 'Backspace') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._handleResponse(false);
        return;
      }

      const expected = ORIENTATIONS[this._orientation];
      if (key === expected) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._handleResponse(true);
      } else if (Object.values(ORIENTATIONS).includes(key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this._handleResponse(false);
      }
    };
    document.addEventListener('keydown', this._boundKeydown, true);
  },
};

export default autoContrastEModule;
export { autoContrastEModule };