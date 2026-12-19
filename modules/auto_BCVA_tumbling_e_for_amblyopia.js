/**
 * auto_BCVA_tumbling_e_for_amblyopia.js
 * =====================================================
 * Auto BCVA with Crowding — Đánh giá thị lực nhìn xa tối đa (BCVA)
 * chuyên biệt cho NHƯỢC THỊ, phát hiện Hiệu ứng đám đông (Crowding).
 * 
 * Thuật toán: Hybrid Staircase (Fast Descent → Bức tường 3 lỗi)
 * - Không giới hạn số lượt cứng nhắc (loại bỏ total trials & reversals).
 * - Kết thúc Phase 1: 
 *     + Đạt 0.0 LogMAR đúng 3 lần liên tiếp.
 *     + Bức tường 3 lỗi: Sai đủ 3 lần tại cùng một mốc LogMAR (chốt ngưỡng lùi 1 bậc hoặc > 1.0).
 * - Kết thúc Phase 2:
 *     + Chạm target (giảm 2 dòng so với Phase 1) → DƯƠNG TÍNH (+).
 *     + Bức tường 3 lỗi hoặc chạm đỉnh 1.0 (sai 3 lần) → ÂM TÍNH (-).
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

const MODULE_ID = 'far-vision-auto-bcva-crowding';
const START_LOGMAR = 0.6;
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

// ================================================================
//  Module
// ================================================================

const autoBcvaCrowdingModule = {
  id: MODULE_ID,
  label: 'Auto BCVA nhược thị (Crowding)',
  customControls: true,
  steps: ['test'],

  // ----- Trạng thái -----
  _state: 'intro',
  _phase: 1,
  _currentLogmar: START_LOGMAR,
  _stepSize: START_STEP,
  _consecutiveCorrect: 0,
  _firstMistakeMade: false,
  _mistakesMap: {},           // { "0.50": 2, "1.00": 3, ... }

  _phase2Target: null,
  _phase2Positive: false,
  _phase2Negative: false,

  _results: { OD: { p1: null, p2: null }, OS: { p1: null, p2: null } },
  _currentEye: 'OD',
  _boundKeydown: null,
  _padVisible: true,
  _payload: null,
  _saved: false,

  render(_idx) {
    this._resetStaircase();
    this._phase = 1;
    this._state = 'intro';
    this._results = { OD: { p1: null, p2: null }, OS: { p1: null, p2: null } };
    this._currentEye = 'OD';
    this._saved = false;
    this._payload = null;
    this._bindKeydown();
    this._renderIntro();
  },

  cleanup() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
  },

  _renderIntro() {
    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = renderVaIntro({
      title: '🔬 Auto BCVA với Crowding — Nhược thị',
      description: 'Test chuyên sâu đánh giá thị lực nhìn xa tối đa (BCVA) và phát hiện <strong>Hiệu ứng đám đông (Crowding Phenomenon)</strong>.',
      startId: 'bcva-start-btn',
      startLabel: '▶ Bắt đầu',
      startTestId: 'auto-va-bcva-start',
      testId: 'auto-va-bcva-intro',
      extraClass: 'bcva-intro',
    });
    const btn = board.querySelector('#bcva-start-btn');
    // Giống phím Enter: luôn qua màn hình nhắc che mắt OD trước khi đo.
    if (btn) btn.addEventListener('click', () => this._renderPrepScreen('OD'));
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _renderPrepScreen(eye) {
    this._state = eye === 'OD' ? 'prep_od' : 'prep_os';
    const board = document.getElementById('display-board');
    if (!board) return;

    const eyeLabel = eye === 'OD' ? 'Mắt Phải (OD)' : 'Mắt Trái (OS)';
    const message = eye === 'OD' ? 'Vui lòng che mắt Trái. Chuẩn bị đo Mắt Phải (OD).' : 'Vui lòng che mắt Phải. Chuẩn bị đo Mắt Trái (OS).';

    board.innerHTML = renderVaPrep({
      eyeLabel,
      message,
      startId: 'bcva-prep-start-btn',
      startLabel: '▶ Bắt đầu đo',
      startTestId: 'auto-va-bcva-prep-start',
      testId: 'auto-va-bcva-prep',
      extraClass: 'bcva-prep',
    });
    const btn = board.querySelector('#bcva-prep-start-btn');
    if (btn) btn.addEventListener('click', () => this._startTest());
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _resetStaircase() {
    this._currentLogmar = START_LOGMAR;
    this._stepSize = START_STEP;
    this._consecutiveCorrect = 0;
    this._firstMistakeMade = false;
    this._mistakesMap = {};
  },

  _resetPhase2State(startLogmar) {
    this._currentLogmar = startLogmar;
    this._stepSize = FINE_STEP;
    this._consecutiveCorrect = 0;
    this._firstMistakeMade = false;
    this._mistakesMap = {};
    this._phase2Target = roundLogmar(startLogmar - 0.2);
    this._phase2Positive = false;
    this._phase2Negative = false;
  },

  _startTest() {
    this._phase = 1;
    this._resetStaircase();
    this._state = this._currentEye === 'OD' ? 'test_od' : 'test_os';
    this._nextTrial();
  },

  _startPhase2() {
    const p1 = this._logmarPhase1 === '> 1.0'
      ? MAX_LOGMAR
      : Number(this._logmarPhase1);
    // Phase 2 CHỈ chạy khi P1 >= 0.20 (giữ MIN_LOGMAR = 0.0): target
    // P1 - 0.20 luôn >= 0.0 nên không còn ngưỡng dưới 0 gây treo vô hạn.
    if (!Number.isFinite(p1) || p1 < 0.2) {
      this._logmarPhase2 = null;
      this._finishCurrentEye();
      return;
    }
    this._phase = 2;
    this._resetPhase2State(Math.max(MIN_LOGMAR, Math.min(MAX_LOGMAR, p1)));
    this._nextTrial();
  },

  /** Chênh P1 - P2 để kết luận Crowding; P1 < 0.20 chắc chắn âm tính. */
  _computeCrowding(p1, p2) {
    const n1 = p1 === '> 1.0' ? MAX_LOGMAR : parseFloat(p1);
    const n2 = p2 === null || p2 === undefined
      ? null
      : parseFloat(String(p2).replace(/[≤<>=]/g, '').trim());
    if (Number.isFinite(n1) && Number.isFinite(n2)) {
      return roundLogmar(n1 - n2) >= 0.2 ? 'DƯƠNG TÍNH' : 'ÂM TÍNH';
    }
    // Không chạy Phase 2 vì P1 < 0.20: chênh tối đa < 0.20 → âm tính.
    if (Number.isFinite(n1) && n1 < 0.2) return 'ÂM TÍNH';
    return 'N/A';
  },

  _finishCurrentEye() {
    const eye = this._currentEye;
    this._results[eye].p1 = this._logmarPhase1;
    this._results[eye].p2 = this._logmarPhase2;
    this._results[eye].crowding = this._computeCrowding(this._logmarPhase1, this._logmarPhase2);

    if (this._currentEye === 'OD') {
      this._currentEye = 'OS';
      this._renderPrepScreen('OS');
    } else {
      this._finishTest();
    }
  },

  _finishTest() {
    this._state = 'done';

    function formatLogmar(val) {
      if (val === null || val === undefined) return 'N/A';
      if (typeof val === 'string') return val;
      return val.toFixed(2);
    }

    function parseLogmar(val) {
      if (typeof val === 'string') {
        if (val.trim().startsWith('>')) return MAX_LOGMAR;
        const parsed = parseFloat(val.replace(/[≤<>=]/g, '').trim());
        return isNaN(parsed) ? null : parsed;
      }
      return typeof val === 'number' ? val : null;
    }

    const odP1Num = parseLogmar(this._results.OD.p1);
    const odP2Num = parseLogmar(this._results.OD.p2);
    const osP1Num = parseLogmar(this._results.OS.p1);
    const osP2Num = parseLogmar(this._results.OS.p2);

    const odDiff = (odP1Num !== null && odP2Num !== null) ? roundLogmar(odP1Num - odP2Num) : null;
    const osDiff = (osP1Num !== null && osP2Num !== null) ? roundLogmar(osP1Num - osP2Num) : null;

    function buildConclusion(p1, p2, diff, crowding) {
      let phaseStr = `Phase 1: [${formatLogmar(p1)}] LogMAR`;
      phaseStr += p2 !== null && p2 !== undefined ? ` | Phase 2: [${formatLogmar(p2)}] LogMAR` : ` | Phase 2: N/A`;
      phaseStr += diff !== null || crowding ? ` | Crowding: ${crowding || (diff >= 0.2 ? 'DƯƠNG TÍNH' : 'ÂM TÍNH')}` : ` | Crowding: N/A`;
      return phaseStr;
    }

    const odCrowding = this._results.OD.crowding;
    const osCrowding = this._results.OS.crowding;

    const payload = {
      test_type: 'Auto BCVA (Crowding Eval)',
      is_manual_entry: false,
      clinical_metrics: {
        'OD (Mắt phải)': buildConclusion(this._results.OD.p1, this._results.OD.p2, odDiff, odCrowding),
        'OS (Mắt trái)': buildConclusion(this._results.OS.p1, this._results.OS.p2, osDiff, osCrowding)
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
      testId: 'auto-va-bcva',
      title: 'Hoàn thành · Auto BCVA (Crowding)',
      metrics: [
        { label: 'OD (Mắt phải)', value: buildConclusion(this._results.OD.p1, this._results.OD.p2, odDiff, odCrowding), test: 'auto-va-bcva-od' },
        { label: 'OS (Mắt trái)', value: buildConclusion(this._results.OS.p1, this._results.OS.p2, osDiff, osCrowding), test: 'auto-va-bcva-os' },
      ],
      saved: this._saved,
      sessionBannerId: 'auto-va-bcva-no-session',
      sessionStartButtonId: 'auto-va-bcva-start-exam-btn',
      restartId: 'auto-va-bcva-restart-btn',
      saveId: 'auto-va-bcva-save-btn',
      docsHref: VT_DOCS_HREF.autoBcvaCrowding,
      docsTestId: 'auto-va-bcva-result-doc-link',
      disclaimer: 'Crowding dương tính khi Phase 2 giảm ≥ 0.20 LogMAR so với Phase 1 — bác sĩ đối chiếu lâm sàng.',
    });

    const saveBtn = board.querySelector('#auto-va-bcva-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle');
      saveBtn.addEventListener('click', () => this._saveResults());
    }
    const restartBtn = board.querySelector('#auto-va-bcva-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));
    const startBtn = board.querySelector('#auto-va-bcva-start-exam-btn');
    if (startBtn) startBtn.addEventListener('click', () => {
      const btn = document.getElementById('start-exam-btn');
      if (btn) btn.click();
    });

    focusVtAction(board, this._saved ? '#auto-va-bcva-restart-btn' : '#auto-va-bcva-save-btn');
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  /** Lưu kết quả từ màn kết quả (chỉ khi đã có phiên khám). */
  _saveResults() {
    if (this._saved) return;
    if (!window.__currentExam) {
      const wrap = document.querySelector('[data-test="auto-va-bcva-session-banner"]');
      if (wrap) wrap.hidden = false;
      const banner = document.getElementById('auto-va-bcva-no-session');
      if (banner) banner.hidden = false;
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Auto BCVA chưa được lưu.', 'warning');
      }
      return;
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: this._payload, bubbles: true }));
    this._saved = true;

    const saveBtn = document.getElementById('auto-va-bcva-save-btn');
    if (saveBtn) setSaveButtonState(saveBtn, 'saved');
    const badge = document.querySelector('[data-test="auto-va-bcva-save-state"]');
    if (badge) {
      badge.textContent = 'Đã lưu ✓';
      badge.classList.remove('vt-result-page__badge--invalid');
      badge.classList.add('vt-result-page__badge--normal');
    }
    const wrap = document.querySelector('[data-test="auto-va-bcva-session-banner"]');
    if (wrap) wrap.hidden = true;
    const restartBtn = document.getElementById('auto-va-bcva-restart-btn');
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

    const logmarDisplay = typeof this._currentLogmar === 'number' ? this._currentLogmar.toFixed(2) : String(this._currentLogmar);
    const pxSize = getOptotypeSize(this._currentLogmar, calib);
    const showBars = this._phase === 1;
    // Lưới 5×5 + 4 thanh: viewBox 12 đơn vị, chữ E vẫn đúng pxSize vật lý.
    const svgPxSize = pxSize * (12 / 5);

    const svg = `
      <svg viewBox="-3.5 -3.5 12 12" width="${svgPxSize}" height="${svgPxSize}" xmlns="http://www.w3.org/2000/svg">
        ${showBars ? crowdingBars() : ''}
        ${rotateE(this._orientation)}
      </svg>`;

    const hud = renderVaHud({
      title: 'Auto BCVA (Crowding)',
      items: [
        { label: 'Mắt', value: this._currentEye, test: 'auto-va-bcva-eye' },
        { label: 'Phase', value: String(this._phase), test: 'auto-va-bcva-phase' },
        { label: 'LogMAR', value: logmarDisplay, test: 'auto-va-bcva-logmar' },
      ],
      testId: 'auto-va-bcva-hud',
    });

    const hudBottom = renderVaHudBottom({
      testId: 'auto-va-bcva-bottom-hud',
      actionsHtml: `<button type="button" class="vt-btn vt-btn--ghost vt-hud__btn" data-test="auto-va-bcva-pad-toggle" aria-controls="auto-va-bcva-pad" aria-expanded="${this._padVisible ? 'true' : 'false'}">${this._padVisible ? '⌨ Ẩn pad' : '⌨ Hiện pad'}</button>`,
      hint: 'Chọn hướng E bằng mũi tên/pad · S lưu ở màn kết quả',
      docsHref: VT_DOCS_HREF.autoBcvaCrowding,
      docsTestId: 'auto-va-bcva-doc-link',
    });
    const padHtml = renderTouchPad({ testId: 'auto-va-bcva-pad', padId: 'auto-va-bcva-pad' });

    board.innerHTML = `
      <div class="vt-shell vt-shell--vertical vt-auto" data-test="auto-va-bcva-screen">
        ${hud}
        <div class="vt-stage" data-test="auto-va-bcva-stage">${svg}</div>
        ${hudBottom}
        ${padHtml}
      </div>`;

    const padEl = board.querySelector('#auto-va-bcva-pad');
    if (padEl) {
      padEl.hidden = !this._padVisible;
      bindTouchPad(padEl, (dir) => this._handleResponse(dir === this._orientation));
    }
    const padToggle = board.querySelector('[data-test="auto-va-bcva-pad-toggle"]');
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

    // ================================================================
    //  PHASE 1
    // ================================================================
    if (this._phase === 1) {
      if (correct) {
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
            if (logmarPresented === MIN_LOGMAR) {
              this._logmarPhase1 = MIN_LOGMAR;
              this._logmarPhase2 = null;
              this._finishCurrentEye();
              return;
            }
            this._currentLogmar = roundLogmar(this._currentLogmar - this._stepSize);
            this._currentLogmar = Math.max(MIN_LOGMAR, Math.min(MAX_LOGMAR, this._currentLogmar));
            this._consecutiveCorrect = 0;
          }
        }
      } else {
        const currentStr = logmarPresented.toFixed(2);

        // BỨC TƯỜNG 3 LỖI
        if (this._mistakesMap[currentStr] >= 3) {
          if (logmarPresented >= MAX_LOGMAR) {
            this._results[this._currentEye].p1 = '> 1.0';
            this._logmarPhase1 = '> 1.0';
            this._startPhase2();
          } else {
            const threshold = roundLogmar(logmarPresented + this._stepSize);
            this._logmarPhase1 = threshold;
            if (this._logmarPhase1 >= 0.2) {
              this._startPhase2();
            } else {
              this._logmarPhase2 = null;
              this._finishCurrentEye();
            }
          }
          return;
        }

        this._firstMistakeMade = true;
        this._currentLogmar = Math.min(MAX_LOGMAR, roundLogmar(this._currentLogmar + this._stepSize));
        this._consecutiveCorrect = 0;
      }

      this._nextTrial();
    }

    // ================================================================
    //  PHASE 2
    // ================================================================
    else if (this._phase === 2) {
      if (this._phase2Positive || this._phase2Negative) return;

      const atTarget = logmarPresented <= this._phase2Target + 1e-9;

      if (correct) {
        if (atTarget) {
          // Phải trả lời ĐÚNG 3 lần tại chính mức đích mới chốt dương tính
          // (giống tiêu chí xác nhận 0.0 ở Phase 1), tránh đoán 4AFC may mắn.
          this._consecutiveCorrect++;
          if (this._consecutiveCorrect >= 3) {
            this._phase2Positive = true;
            this._logmarPhase2 = `≤ ${this._phase2Target.toFixed(2)}`;
            this._finishCurrentEye();
            return;
          }
        } else if (!this._firstMistakeMade) {
          this._currentLogmar = Math.max(
            this._phase2Target,
            roundLogmar(this._currentLogmar - this._stepSize)
          );
        } else {
          this._consecutiveCorrect++;
          if (this._consecutiveCorrect === 3) {
            this._currentLogmar = Math.max(
              this._phase2Target,
              roundLogmar(this._currentLogmar - this._stepSize)
            );
            this._consecutiveCorrect = 0;
          }
        }
      } else {
        const currentStr = logmarPresented.toFixed(2);

        // BỨC TƯỜNG 3 LỖI PHASE 2
        if (this._mistakesMap[currentStr] >= 3) {
          this._phase2Negative = true;
          this._logmarPhase2 = logmarPresented >= MAX_LOGMAR ? '> 1.0' : roundLogmar(logmarPresented + this._stepSize);
          this._finishCurrentEye();
          return;
        }

        this._firstMistakeMade = true;
        this._currentLogmar = Math.min(MAX_LOGMAR, roundLogmar(this._currentLogmar + this._stepSize));
        this._consecutiveCorrect = 0;
      }

      this._nextTrial();
    }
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

export default autoBcvaCrowdingModule;
export { autoBcvaCrowdingModule };