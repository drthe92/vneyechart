/**
 * auto_distance_va.js
 * =====================================================
 * Auto Distance VA (Tumbling E) — Test tự động đo thị lực nhìn xa cơ bản.
 *
 * Thuật toán: Hybrid Staircase (Fast Descent → Bức tường 3 lỗi)
 * - Không giới hạn số lượt cứng nhắc (loại bỏ total trials & reversals).
 * - Kết thúc:
 *     + Đạt 0.0 LogMAR đúng 3 lần liên tiếp.
 *     + Bức tường 3 lỗi: Sai đủ 3 lần tại cùng một mốc LogMAR (chốt ngưỡng lùi 1 bậc hoặc > 1.0).
 * - Kết quả báo cáo dạng Thị lực Thập phân (Decimal): Decimal = 10^(-LogMAR).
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

const MODULE_ID = 'far-vision-auto-distance-va';
const START_LOGMAR = 1.0;
const START_STEP = 0.1;
const FINE_STEP = 0.05;

/** Giới hạn thang đo LogMAR lâm sàng */
const MIN_LOGMAR = 0.0;
const MAX_LOGMAR = 1.0;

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

function roundLogmar(v) {
  return Math.round(v * 100) / 100;
}

function rotateE(orientation) {
  const angle = { right: 0, left: 180, up: 270, down: 90 }[orientation] || 0;
  return `<g transform="rotate(${angle}, 2.5, 2.5)">${TUMBLING_E}</g>`;
}

function crowdingBars() {
  // PEDIG ATS / Flom trên lưới 5×5: gap 0.5H (2.5 đơn vị), dày 0.2H (1),
  // dài 1.0H (5). Left/right là thanh DỌC; top/bottom nằm ngang.
  return `
    <rect x="-3.5" y="0"    width="1" height="5" fill="#000000"/>
    <rect x="7.5"  y="0"    width="1" height="5" fill="#000000"/>
    <rect x="0"    y="-3.5" width="5" height="1" fill="#000000"/>
    <rect x="0"    y="7.5"  width="5" height="1" fill="#000000"/>
  `;
}

function formatDecimal(val) {
  if (val === null || val === undefined) return 'N/A';
  if (typeof val === 'string') return '< 1/10';
  const decimal = Math.pow(10, -val);
  const fraction = Math.round(decimal * 10);
  return `${decimal.toFixed(1)} (${fraction}/10)`;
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

const autoDistanceVaModule = {
  id: MODULE_ID,
  label: 'Auto Distance VA',
  customControls: true,
  steps: ['test'],

  // ----- Trạng thái -----
  _state: 'intro',
  _currentLogmar: START_LOGMAR,
  _stepSize: START_STEP,
  _consecutiveCorrect: 0,
  _firstMistakeMade: false,
  _mistakesMap: {},           // { "0.50": 2, "1.00": 3, ... }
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
    this._bindKeydown();
    this._renderIntro();
  },

  cleanup() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
  },

  _renderIntro() {
    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = renderVaIntro({
      title: '🔬 Auto Distance VA (Tumbling E)',
      description: 'Test tự động đo thị lực nhìn xa cơ bản.',
      startId: 'bcva-start-btn',
      startLabel: '▶ Bắt đầu',
      startTestId: 'auto-va-distance-start',
      testId: 'auto-va-distance-intro',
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
      startTestId: 'auto-va-distance-prep-start',
      testId: 'auto-va-distance-prep',
      extraClass: 'bcva-prep',
    });
    const btn = board.querySelector('#bcva-prep-start-btn');
    if (btn) btn.addEventListener('click', () => this._startTest());

    // Đọc hướng dẫn bằng giọng nói tiếng Việt ngay khi màn hình xuất hiện
    speak(message);
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _resetStaircase() {
    this._currentLogmar = START_LOGMAR;
    this._stepSize = START_STEP;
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

    const payload = {
      test_type: 'Auto Distance VA',
      is_manual_entry: false,
      clinical_metrics: {
        'OD (Mắt phải)': formatDecimal(this._results.OD),
        'OS (Mắt trái)': formatDecimal(this._results.OS)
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

    this._renderResultPage();
  },

  /** Trang kết quả chuẩn .vt-result-page: Làm lại + trạng thái lưu. */
  _renderResultPage() {
    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = renderAutoVaResultPage({
      testId: 'auto-va-distance',
      title: 'Hoàn thành · Auto Distance VA',
      metrics: [
        { label: 'OD (Mắt phải)', value: formatDecimal(this._results.OD), test: 'auto-va-distance-od' },
        { label: 'OS (Mắt trái)', value: formatDecimal(this._results.OS), test: 'auto-va-distance-os' },
      ],
      saved: this._saved,
      sessionBannerId: 'auto-va-distance-no-session',
      sessionStartButtonId: 'auto-va-distance-start-exam-btn',
      restartId: 'auto-va-distance-restart-btn',
      saveId: 'auto-va-distance-save-btn',
      docsHref: VT_DOCS_HREF.autoDistanceVa,
      docsTestId: 'auto-va-distance-result-doc-link',
      disclaimer: 'Kết quả do thuật toán staircase tự động tính — bác sĩ đối chiếu lâm sàng trước khi kết luận.',
    });

    const saveBtn = board.querySelector('#auto-va-distance-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle');
      saveBtn.addEventListener('click', () => this._saveResults());
    }
    const restartBtn = board.querySelector('#auto-va-distance-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));
    const startBtn = board.querySelector('#auto-va-distance-start-exam-btn');
    if (startBtn) startBtn.addEventListener('click', () => {
      const btn = document.getElementById('start-exam-btn');
      if (btn) btn.click();
    });

    // C4: focus vào hành động chính của màn kết quả, không bỏ mặc body.
    focusVtAction(board, this._saved ? '#auto-va-distance-restart-btn' : '#auto-va-distance-save-btn');
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /** Lưu kết quả từ màn kết quả (chỉ khi đã có phiên khám). */
  _saveResults() {
    if (this._saved) return;
    if (!window.__currentExam) {
      const wrap = document.querySelector('[data-test="auto-va-distance-session-banner"]');
      if (wrap) wrap.hidden = false;
      const banner = document.getElementById('auto-va-distance-no-session');
      if (banner) banner.hidden = false;
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Auto Distance VA chưa được lưu.', 'warning');
      }
      return;
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: this._payload, bubbles: true }));
    this._saved = true;

    const saveBtn = document.getElementById('auto-va-distance-save-btn');
    if (saveBtn) setSaveButtonState(saveBtn, 'saved');
    const badge = document.querySelector('[data-test="auto-va-distance-save-state"]');
    if (badge) {
      badge.textContent = 'Đã lưu ✓';
      badge.classList.remove('vt-result-page__badge--invalid');
      badge.classList.add('vt-result-page__badge--normal');
    }
    const wrap = document.querySelector('[data-test="auto-va-distance-session-banner"]');
    if (wrap) wrap.hidden = true;
    const restartBtn = document.getElementById('auto-va-distance-restart-btn');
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
      // Khoảng cách do main.js chuyển đổi theo nhóm test trước khi render
      calib.distanceM = window.__calibrator.distanceM;
      if (window.__calibrator.ppi > 0) calib.ppi = window.__calibrator.ppi;
    }

    // Ưu tiên tuyệt đối nguồn PPI từ Credit-card calibration
    const ccPxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
    if (!isNaN(ccPxPerMm) && ccPxPerMm > 0) {
      calib.ppi = ccPxPerMm * 25.4;
    }

    const logmarDisplay = typeof this._currentLogmar === 'number' ? this._currentLogmar.toFixed(2) : String(this._currentLogmar);
    const pxSize = getOptotypeSize(this._currentLogmar, calib);
    // Lưới 5×5 + 4 thanh: viewBox 12 đơn vị, chữ E vẫn đúng pxSize vật lý.
    const svgPxSize = pxSize * (12 / 5);

    const svg = `
      <svg viewBox="-3.5 -3.5 12 12" width="${svgPxSize}" height="${svgPxSize}" xmlns="http://www.w3.org/2000/svg">
        ${crowdingBars()}
        ${rotateE(this._orientation)}
      </svg>`;

    const hud = renderVaHud({
      title: 'Auto Distance VA',
      items: [
        { label: 'Mắt', value: this._currentEye, test: 'auto-va-distance-eye' },
        { label: 'LogMAR', value: logmarDisplay, test: 'auto-va-distance-logmar' },
      ],
      testId: 'auto-va-distance-hud',
    });

    const hudBottom = renderVaHudBottom({
      testId: 'auto-va-distance-bottom-hud',
      actionsHtml: `<button type="button" class="vt-btn vt-btn--ghost vt-hud__btn" data-test="auto-va-distance-pad-toggle" aria-controls="auto-va-distance-pad" aria-expanded="${this._padVisible ? 'true' : 'false'}">${this._padVisible ? '⌨ Ẩn pad' : '⌨ Hiện pad'}</button>`,
      hint: 'Chọn hướng E bằng mũi tên/pad · S lưu ở màn kết quả',
      docsHref: VT_DOCS_HREF.autoDistanceVa,
      docsTestId: 'auto-va-distance-doc-link',
    });
    const padHtml = renderTouchPad({ testId: 'auto-va-distance-pad', padId: 'auto-va-distance-pad' });

    board.innerHTML = `
      <div class="vt-shell vt-shell--vertical vt-auto" data-test="auto-va-distance-screen">
        ${hud}
        <div class="vt-stage" data-test="auto-va-distance-stage">${svg}</div>
        ${hudBottom}
        ${padHtml}
      </div>`;

    const padEl = board.querySelector('#auto-va-distance-pad');
    if (padEl) {
      padEl.hidden = !this._padVisible;
      bindTouchPad(padEl, (dir) => this._handleResponse(dir === this._orientation));
    }
    const padToggle = board.querySelector('[data-test="auto-va-distance-pad-toggle"]');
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

    const logmarPresented = this._currentLogmar;

    if (!correct) {
      const currentStr = logmarPresented.toFixed(2);
      this._mistakesMap[currentStr] = (this._mistakesMap[currentStr] || 0) + 1;

      // Kích hoạt bước nhảy tinh (Fine Step 0.05) ngay từ lỗi đầu tiên
      if (this._stepSize !== FINE_STEP) {
        this._stepSize = FINE_STEP;
      }
    }

    if (correct) {
      // Mức khó nhất (0.0 LogMAR): phải trả lời đúng đủ 3 lần mới hoàn thành
      if (logmarPresented === MIN_LOGMAR) {
        this._hardestCorrectCount = (this._hardestCorrectCount || 0) + 1;
        if (this._hardestCorrectCount >= 3) {
          this._results[this._currentEye] = MIN_LOGMAR;
          this._finishCurrentEye();
          return;
        }
        // Chưa đủ 3 lần → chỉ next trial, không trừ thêm LogMAR
        this._nextTrial();
        return;
      }

      if (!this._firstMistakeMade) {
        this._currentLogmar = roundLogmar(this._currentLogmar - this._stepSize);
        this._currentLogmar = Math.max(MIN_LOGMAR, Math.min(MAX_LOGMAR, this._currentLogmar));
        if (this._currentLogmar === MIN_LOGMAR) {
          this._firstMistakeMade = true;
          this._consecutiveCorrect = 0;
        }
      } else {
        this._consecutiveCorrect++;
        if (this._consecutiveCorrect === 3) {
          this._currentLogmar = roundLogmar(this._currentLogmar - this._stepSize);
          this._currentLogmar = Math.max(MIN_LOGMAR, Math.min(MAX_LOGMAR, this._currentLogmar));
          this._consecutiveCorrect = 0;
        }
      }
    } else {
      // Sai ở mức khó nhất chỉ lùi 1 mức — không reset bộ đếm _hardestCorrectCount
      const currentStr = logmarPresented.toFixed(2);

      // BỨC TƯỜNG 3 LỖI
      if (this._mistakesMap[currentStr] >= 3) {
        if (logmarPresented >= MAX_LOGMAR) {
          this._results[this._currentEye] = '> 1.0';
        } else {
          this._results[this._currentEye] = roundLogmar(logmarPresented + this._stepSize);
        }
        this._finishCurrentEye();
        return;
      }

      this._firstMistakeMade = true;
      this._currentLogmar = Math.min(MAX_LOGMAR, roundLogmar(this._currentLogmar + this._stepSize));
      this._consecutiveCorrect = 0;
    }

    this._nextTrial();
  },

  _bindKeydown() {
    if (this._boundKeydown) return;
    this._boundKeydown = (e) => {
      if (this._state === 'intro' && e.key === 'Enter') {
        e.preventDefault();
        this._renderPrepScreen('OD');
        return;
      }
      if ((this._state === 'prep_od' || this._state === 'prep_os') && e.key === 'Enter') {
        e.preventDefault();
        this._startTest();
        return;
      }
      const testState = this._currentEye === 'OD' ? 'test_od' : 'test_os';
      if (this._state !== testState) return;

      const expected = ORIENTATIONS[this._orientation];
      if (e.key === expected) {
        e.preventDefault();
        this._handleResponse(true);
      } else if (Object.values(ORIENTATIONS).includes(e.key)) {
        e.preventDefault();
        this._handleResponse(false);
      }
    };
    document.addEventListener('keydown', this._boundKeydown);
  },
};

export default autoDistanceVaModule;
export { autoDistanceVaModule };