/**
 * dynamic_fixation.js — Dynamic Fixation Target for Pediatric Ophthalmology
 *
 * Clinical module to attract central fixation in children, assisting
 * ophthalmologists in performing Cover Test (strabismus examination).
 *
 * State Machine Workflow:
 *   Phase 1: Pre-test Guide (Modal with instructions)
 *   Phase 2: Active Test (Zero distraction - only animated star)
 *   Phase 3: Post-test Grading (CSM: Central, Steady, Maintained) → Result page
 *
 * Features:
 *   - Black background (#000000) — giữ nguyên yêu cầu lâm sàng
 *   - Animated star target at center (rotation + subtle scaling)
 *   - Physical size calculation using ccPxPerMm from localStorage (1.5 cm target)
 *   - Space/Left-click: random color change + beep sound (Phase 2)
 *   - Enter/Right-click/nút cảm ứng: transition to grading (Phase 2 → 3)
 *   - CSM grading with keyboard shortcuts (C, S, M)
 *   - Web Audio API for beep generation (no external files)
 *   - Kết quả: .vt-result-page + banner phiên khám + nút Lưu xanh lá
 *   - Proper cleanup() to prevent memory leaks
 *
 * Module id = 'dynamic-fixation'
 */

import { renderNoSessionBanner, setSaveButtonState, isEditableKeyboardTarget, hasOpenModalOrMenu, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

const DYNAMIC_FIXATION_BG_COLOR = '#000000';

/** LocalStorage key for ccPxPerMm (must match calibration.js) */
const CC_PX_PER_MM_KEY = 'vision-therapy-cc-pxpermm';

/** LocalStorage key to hide guide */
const HIDE_GUIDE_KEY = 'hide-fixation-guide';

/** Target physical size in cm (for fovea stimulation) */
const TARGET_SIZE_CM = 1.5;

/** Fallback pixel size when calibration data is not available */
const FALLBACK_SIZE_PX = 60;

/** Animation rotation speed (degrees per frame) */
const ROTATION_SPEED = 0.5;

/** Animation scale pulse amplitude */
const PULSE_AMPLITUDE = 0.08;

/** Animation pulse speed (cycles per second) */
const PULSE_SPEED = 0.8;

/** Available colors for random selection */
const TARGET_COLORS = ['#FF0000', '#FFFF00', '#0000FF']; // Red, Yellow, Blue

const SAVE_LABEL = 'Lưu kết quả';

// ================================================================
//  Dynamic Fixation Module
// ================================================================

const dynamicFixation = {
  id: 'dynamic-fixation',
  label: 'Định thị Nhi khoa',

  /** Flag to indicate this module uses custom controls and needs UniversalInput suspended */
  customControls: true,

  /**
   * Pre-B9 B1 #6: S trong Phase 2/3 chấm điểm CSM là phím Steady (không lưu).
   * Chỉ khi đã sang màn kết quả (có nút dfx-result-save-btn) S mới lưu kết quả.
   */
  ownsSaveShortcut() {
    return !document.getElementById('dfx-result-save-btn');
  },

  /** Steps array (required by framework) */
  steps: ['fixation'],

  // ===== State Machine =====
  _currentPhase: 1, // 1: Guide, 2: Test, 3: Grading / Result

  // ===== DOM References =====
  _guideOverlay: null,
  _gradingHUD: null,

  // ===== SVG/Canvas References =====
  _svg: null,
  _star: null,
  _starGroup: null,
  _svgNS: 'http://www.w3.org/2000/svg',

  // ===== Animation State =====
  _rotation: 0,
  _scale: 1.0,
  _animFrameId: null,
  _canvasWidth: 0,
  _canvasHeight: 0,
  _targetSizePx: FALLBACK_SIZE_PX,

  // ===== Audio =====
  _audioContext: null,

  // ===== Event Handlers (for cleanup) =====
  _boundKeydown: null,
  _boundClick: null,
  _boundContextMenu: null,
  _boundResize: null,
  _sessionStartedHandler: null,

  // ===== Grading / Save State =====
  _csmGrades: {
    central: true,
    steady: true,
    maintained: true,
  },
  _saved: false,
  _payload: null,

  // ===== Color State =====
  _colorIndex: 0,

  /**
   * Main render entry point.
   * Called by main.js when the test is selected.
   * @param {number} idx - Step index (unused, single-screen module)
   */
  render(idx) {
    try {
      this._saved = false;
      this._payload = null;
      this._csmGrades = { central: true, steady: true, maintained: true };
      this._calculateTargetSize();
      this._initAudioContext();
      this._bindSessionWatcher();
      this._checkGuideAndStart();
    } catch (e) {
      console.error('[DynamicFixation] Error in render():', e);
    }
  },

  /**
   * Theo dõi sự kiện mở phiên khám để cập nhật banner/nút Lưu.
   * @private
   */
  _bindSessionWatcher() {
    if (this._sessionStartedHandler) return;
    this._sessionStartedHandler = () => this._updateSessionUI();
    document.addEventListener('exam:session-started', this._sessionStartedHandler);
  },

  /**
   * Check if guide should be shown, then start appropriate phase.
   * @private
   */
  _checkGuideAndStart() {
    const hideGuide = localStorage.getItem(HIDE_GUIDE_KEY) === 'true';

    if (hideGuide) {
      this._startPhase2();
    } else {
      this._startPhase1();
    }
  },

  // ================================================================
  //  Phase 1: Pre-test Guide
  // ================================================================

  /**
   * Start Phase 1: Show guide modal.
   * @private
   */
  _startPhase1() {
    this._currentPhase = 1;

    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    // Create overlay/modal
    this._guideOverlay = document.createElement('div');
    this._guideOverlay.className = 'dfx-guide';
    this._guideOverlay.innerHTML = `
      <div class="dfx-guide__card" data-test="dfx-guide">
        <h2 class="dfx-guide__title">Khám Định thị &amp; Vi lác (Cover Test)</h2>
        <div class="dfx-guide__body">
          <p><strong>Hướng dẫn:</strong></p>
          <ul class="dfx-guide__list">
            <li>Nhấn <strong>Space</strong> hoặc <strong>chạm/click</strong> để đổi màu và phát âm thanh.</li>
            <li>Nhấn <strong>Enter</strong>, <strong>chuột phải</strong> hoặc nút <strong>Kết thúc</strong> ở góc màn hình để chấm điểm.</li>
            <li>Chấm <strong>C</strong>entral · <strong>S</strong>teady · <strong>M</strong>aintained theo quan sát định thị.</li>
          </ul>
        </div>
        <label class="dfx-guide__check" for="hide-guide-checkbox">
          <input type="checkbox" id="hide-guide-checkbox">
          <span>Không hiển thị lại</span>
        </label>
        <div class="dfx-guide__actions">
          <button type="button" id="start-test-btn" class="vt-btn vt-btn--primary"
            data-test="dfx-start-btn">Bắt đầu Test</button>
        </div>
      </div>
    `;

    board.appendChild(this._guideOverlay);

    // Bind events for Phase 1
    const startBtn = document.getElementById('start-test-btn');
    const hideCheckbox = document.getElementById('hide-guide-checkbox');

    if (startBtn) {
      startBtn.addEventListener('click', () => {
        // Save preference if checked
        if (hideCheckbox && hideCheckbox.checked) {
          localStorage.setItem(HIDE_GUIDE_KEY, 'true');
        }
        this._startPhase2();
      });
    }
  },

  // ================================================================
  //  Phase 2: Active Test (Zero Distraction)
  // ================================================================

  /**
   * Start Phase 2: Active test with zero UI distraction.
   * @private
   */
  _startPhase2() {
    this._currentPhase = 2;
    this._guideOverlay = null;

    const board = document.getElementById('display-board');
    if (!board) return;

    // Clear everything - ZERO distraction
    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';

    // Create SVG container
    this._svg = document.createElementNS(this._svgNS, 'svg');
    this._svg.setAttribute('width', '100%');
    this._svg.setAttribute('height', '100%');
    this._svg.setAttribute('class', 'dfx-stage-svg');

    board.appendChild(this._svg);

    // Nút cảm ứng kết thúc (không chỉ Enter/chuột phải) — ≥ 44px.
    const finishBtn = document.createElement('button');
    finishBtn.type = 'button';
    finishBtn.className = 'vt-btn dfx-finish-btn';
    finishBtn.dataset.test = 'dfx-finish-btn';
    finishBtn.textContent = 'Kết thúc';
    finishBtn.setAttribute('aria-label', 'Kết thúc test và chấm điểm định thị');
    finishBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this._startPhase3();
    });
    board.appendChild(finishBtn);

    this._updateDimensions();
    this._createSVGTarget();
    this._bindPhase2Events();
    this._startAnimation();
  },

  /**
   * Bind events for Phase 2 (Space/Click for color, Enter/Right-click for grading).
   * @private
   */
  _bindPhase2Events() {
    // Remove any existing listeners first
    this._unbindAllEvents();

    // Keydown: Space = change color, Enter = go to grading
    this._boundKeydown = (e) => {
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        this._changeColor();
      } else if (e.code === 'Enter') {
        e.preventDefault();
        this._startPhase3();
      }
    };

    // Click: left click = change color
    this._boundClick = (e) => {
      e.preventDefault();
      this._changeColor();
    };

    // Right-click: contextmenu = go to grading (with preventDefault)
    this._boundContextMenu = (e) => {
      e.preventDefault();
      this._startPhase3();
    };

    // Resize handler
    this._boundResize = () => {
      this._updateDimensions();
      this._updateStarPosition();
    };

    document.addEventListener('keydown', this._boundKeydown);
    if (this._svg) {
      this._svg.addEventListener('click', this._boundClick);
      this._svg.addEventListener('contextmenu', this._boundContextMenu);
    }
    window.addEventListener('resize', this._boundResize);
  },

  /**
   * Unbind all event listeners.
   * @private
   */
  _unbindAllEvents() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
    if (this._boundClick && this._svg) {
      this._svg.removeEventListener('click', this._boundClick);
      this._boundClick = null;
    }
    if (this._boundContextMenu && this._svg) {
      this._svg.removeEventListener('contextmenu', this._boundContextMenu);
      this._boundContextMenu = null;
    }
    if (this._boundResize) {
      window.removeEventListener('resize', this._boundResize);
      this._boundResize = null;
    }
  },

  // ================================================================
  //  Phase 3: Post-test Grading (CSM)
  // ================================================================

  /**
   * Start Phase 3: Show CSM grading HUD.
   * @private
   */
  _startPhase3() {
    if (this._currentPhase === 3) return;
    this._currentPhase = 3;

    // Stop animation
    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }

    // Unbind Phase 2 events
    this._unbindAllEvents();

    const board = document.getElementById('display-board');
    if (!board) return;

    // Clear board
    board.innerHTML = '';
    board.style.background = DYNAMIC_FIXATION_BG_COLOR;
    board.style.position = 'relative';
    board.style.overflow = 'hidden';
    this._svg = null;
    this._star = null;
    this._starGroup = null;

    this._gradingHUD = document.createElement('div');
    this._gradingHUD.className = 'dfx-grading';
    this._gradingHUD.dataset.test = 'dfx-grading';
    this._gradingHUD.innerHTML = `
      <h2 class="dfx-grading__title">Chấm điểm Định thị (CSM)</h2>
      <div id="csm-grades" class="dfx-csm">
        <button type="button" class="dfx-csm__item" data-criterion="central" aria-pressed="true">
          <span class="dfx-csm__label"><strong>C</strong>entral (Trung tâm)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
        <button type="button" class="dfx-csm__item" data-criterion="steady" aria-pressed="true">
          <span class="dfx-csm__label"><strong>S</strong>teady (Vững)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
        <button type="button" class="dfx-csm__item" data-criterion="maintained" aria-pressed="true">
          <span class="dfx-csm__label"><strong>M</strong>aintained (Duy trì)</span>
          <span class="dfx-csm__status">✓</span>
        </button>
      </div>
      <p class="dfx-grading__hint">Nhấn phím <strong>C</strong>, <strong>S</strong>, <strong>M</strong> hoặc chạm để bật/tắt</p>
      <div class="dfx-grading__banner">
        ${renderNoSessionBanner({
          bannerId: 'dfx-no-session',
          startButtonId: 'dfx-start-exam-btn',
          startButtonTestId: 'dfx-start-exam-btn',
          hidden: !!window.__currentExam,
        })}
      </div>
      <p id="dfx-grading-status" class="dfx-status" role="status"></p>
      <div class="dfx-grading__actions">
        <button type="button" id="save-grading-btn" class="vt-btn vt-btn--save"
          data-test="dfx-save-grading">
          <span data-vt-save-label>${SAVE_LABEL}</span>
        </button>
      </div>
    `;

    board.appendChild(this._gradingHUD);

    // Bind grading events
    this._bindPhase3Events();
    this._updateSessionUI();
  },

  /**
   * Bind events for Phase 3 (CSM grading).
   * @private
   */
  _bindPhase3Events() {
    // Click on CSM items to toggle
    const csmItems = this._gradingHUD
      ? this._gradingHUD.querySelectorAll('.dfx-csm__item')
      : [];
    csmItems.forEach((item) => {
      item.addEventListener('click', () => {
        const criterion = item.dataset.criterion;
        this._toggleCSMGrade(criterion);
      });
    });

    // Keyboard shortcuts: C, S, M to toggle, Enter to save
    this._boundKeydown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (isEditableKeyboardTarget(e.target)) return;
      if (hasOpenModalOrMenu()) return;
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        this._toggleCSMGrade('central');
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this._toggleCSMGrade('steady');
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        this._toggleCSMGrade('maintained');
      } else if (e.code === 'Enter') {
        e.preventDefault();
        this._saveAndComplete();
      }
    };

    // Save button
    const saveBtn = document.getElementById('save-grading-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveAndComplete());
    }

    const startExamBtn = document.getElementById('dfx-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    document.addEventListener('keydown', this._boundKeydown);
  },

  /**
   * Toggle CSM grade criterion.
   * @param {string} criterion - 'central', 'steady', or 'maintained'
   * @private
   */
  _toggleCSMGrade(criterion) {
    this._csmGrades[criterion] = !this._csmGrades[criterion];

    const item = this._gradingHUD
      ? this._gradingHUD.querySelector(`[data-criterion="${criterion}"]`)
      : document.querySelector(`.dfx-csm__item[data-criterion="${criterion}"]`);
    if (item) {
      const on = this._csmGrades[criterion];
      const status = item.querySelector('.dfx-csm__status');
      item.setAttribute('aria-pressed', String(on));
      if (status) status.textContent = on ? '✓' : '✗';
    }
  },

  /**
   * Nhãn CSM dạng chuẩn, chỉ để hiển thị (không đổi cách chấm điểm).
   * @returns {string}
   * @private
   */
  _csmLabel() {
    const mark = (key) => (this._csmGrades[key] ? '+' : '−');
    return `C${mark('central')}S${mark('steady')}M${mark('maintained')}`;
  },

  /**
   * Payload gửi EMR — khớp B7 (test_type 'Dynamic Fixation Stability' +
   * testId 'dynamic-fixation'), giữ grades/summary cho tương thích cũ.
   * @returns {Object}
   * @private
   */
  _buildPayload() {
    return {
      testId: this.id,
      test_type: 'Dynamic Fixation Stability',
      clinical_metrics: {
        'Định thị trung tâm (C)': this._csmGrades.central ? 'PASS' : 'FAIL',
        'Định thị vững (S)': this._csmGrades.steady ? 'PASS' : 'FAIL',
        'Duy trì định thị (M)': this._csmGrades.maintained ? 'PASS' : 'FAIL',
        'CSM': this._csmLabel(),
      },
      grades: {
        central: this._csmGrades.central,
        steady: this._csmGrades.steady,
        maintained: this._csmGrades.maintained,
      },
      summary: {
        central: this._csmGrades.central ? 'PASS' : 'FAIL',
        steady: this._csmGrades.steady ? 'PASS' : 'FAIL',
        maintained: this._csmGrades.maintained ? 'PASS' : 'FAIL',
      },
    };
  },

  /**
   * Save results and render result page. Chỉ phát EMR khi có phiên khám.
   * @private
   */
  _saveAndComplete() {
    if (this._saved) return;

    this._payload = this._buildPayload();

    if (window.__currentExam) {
      const event = new CustomEvent('visionTestCompleted', {
        detail: this._payload,
        bubbles: true,
      });
      document.dispatchEvent(event);
      this._saved = true;
    }

    this._renderResultPage();
  },

  /**
   * Trang kết quả chuẩn .vt-result-page — gỡ HUD chấm điểm khỏi DOM.
   * @private
   */
  _renderResultPage() {
    this._currentPhase = 3;

    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }
    this._unbindAllEvents();

    // Gỡ HUD chấm điểm khỏi DOM (trước đây chỉ bỏ tham chiếu).
    if (this._gradingHUD && this._gradingHUD.parentNode) {
      this._gradingHUD.parentNode.removeChild(this._gradingHUD);
    }
    this._gradingHUD = null;
    this._svg = null;
    this._star = null;
    this._starGroup = null;

    const board = document.getElementById('display-board');
    if (!board) return;

    board.innerHTML = '';
    board.style.background = '';
    board.style.position = '';
    board.style.overflow = '';

    const p = this._payload || this._buildPayload();
    const m = p.clinical_metrics;

    board.innerHTML = `
      <section class="vt-result-page dfx-result" data-test="dfx-result">
        <header class="vt-result-page__header">
          <h1 class="vt-result-page__title">Hoàn thành · Định thị Nhi khoa (CSM)</h1>
          <span class="vt-result-page__badge ${this._saved ? 'vt-result-page__badge--normal' : 'vt-result-page__badge--invalid'}"
            data-test="dfx-save-state">${this._saved ? 'Đã lưu ✓' : 'Chưa lưu'}</span>
        </header>
        <div class="vt-result-page__metrics">
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Central (Trung tâm)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-c">${m['Định thị trung tâm (C)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Steady (Vững)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-s">${m['Định thị vững (S)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Maintained (Duy trì)</span>
            <span class="vt-result-page__value" data-test="dfx-csm-m">${m['Duy trì định thị (M)']}</span>
          </div>
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Phân loại CSM</span>
            <span class="vt-result-page__value" data-test="dfx-csm-label">${m['CSM']}</span>
          </div>
        </div>
        <div class="vt-result-page__banner" data-test="dfx-result-session-banner"${this._saved ? ' hidden' : ''}>
          ${renderNoSessionBanner({
            bannerId: 'dfx-result-no-session',
            startButtonId: 'dfx-result-start-exam-btn',
            startButtonTestId: 'dfx-result-start-exam-btn',
            hidden: this._saved,
          })}
        </div>
        <p id="dfx-result-status" class="dfx-status" role="status"></p>
        <div class="vt-result-page__actions">
          <button type="button" id="dfx-restart-btn" class="vt-btn vt-btn--secondary"
            data-test="dfx-restart">↻ Đo lại</button>
          <button type="button" id="dfx-exit-btn" class="vt-btn vt-btn--secondary"
            data-test="dfx-exit">Thoát</button>
          <button type="button" id="dfx-result-save-btn" class="vt-btn vt-btn--save"
            data-test="dfx-save">
            <span data-vt-save-label>${SAVE_LABEL}</span>
          </button>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.overview, label: '📖 Tài liệu', testId: 'dfx-doc-link' })}
        </div>
        <p class="vt-hud-bottom__hint">S lưu kết quả (Phase 2/3 giữ S = Steady)</p>
        <p class="vt-result-page__disclaimer">CSM là mốc tham chiếu tự động — bác sĩ đối chiếu cover test và lâm sàng trước khi kết luận.</p>
      </section>
    `;

    const saveBtn = document.getElementById('dfx-result-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveFromResult());
      if (this._saved) {
        setSaveButtonState(saveBtn, 'saved', { savedLabel: 'Đã lưu ✓' });
      }
    }

    const restartBtn = document.getElementById('dfx-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this.render(0));

    const exitBtn = document.getElementById('dfx-exit-btn');
    if (exitBtn) exitBtn.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('app:back'));
    });

    const startExamBtn = document.getElementById('dfx-result-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    this._updateSessionUI();
  },

  /**
   * Lưu lại từ trang kết quả (sau khi KTV mở phiên khám).
   * @private
   */
  _saveFromResult() {
    if (this._saved) return;
    if (!window.__currentExam) {
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Định thị Nhi khoa chưa được lưu.', 'warning');
      }
      return;
    }

    this._payload = this._payload || this._buildPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: this._payload,
      bubbles: true,
    }));
    this._saved = true;
    this._updateSessionUI();
  },

  /**
   * Đồng bộ banner phiên khám + nút Lưu + dòng trạng thái (chữ, không chỉ màu).
   * @private
   */
  _updateSessionUI() {
    const hasSession = !!window.__currentExam;

    ['dfx-no-session', 'dfx-result-no-session'].forEach((id) => {
      const banner = document.getElementById(id);
      if (banner) banner.hidden = hasSession || this._saved;
    });

    const applySaveState = (btn) => {
      if (!btn) return;
      if (this._saved) {
        setSaveButtonState(btn, 'saved', { savedLabel: 'Đã lưu ✓' });
      } else if (!hasSession) {
        setSaveButtonState(btn, 'blocked', { blockedLabel: SAVE_LABEL });
      } else {
        setSaveButtonState(btn, 'idle', { idleLabel: SAVE_LABEL });
      }
    };
    applySaveState(document.getElementById('save-grading-btn'));
    applySaveState(document.getElementById('dfx-result-save-btn'));

    const gradingStatus = document.getElementById('dfx-grading-status');
    if (gradingStatus) {
      if (!hasSession) {
        gradingStatus.setAttribute('data-tone', 'warning');
        gradingStatus.textContent = 'Chưa mở phiên khám — kết quả sẽ không được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        gradingStatus.removeAttribute('data-tone');
        gradingStatus.textContent = 'Đã có phiên khám — bấm “Lưu kết quả” để ghi vào hồ sơ.';
      }
    }

    const resultStatus = document.getElementById('dfx-result-status');
    if (resultStatus) {
      if (this._saved) {
        resultStatus.removeAttribute('data-tone');
        resultStatus.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        resultStatus.setAttribute('data-tone', 'warning');
        resultStatus.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        resultStatus.removeAttribute('data-tone');
        resultStatus.textContent = 'Chưa lưu — bấm “Lưu kết quả” để ghi vào hồ sơ.';
      }
    }

    const badge = document.querySelector('[data-test="dfx-save-state"]');
    if (badge) {
      badge.textContent = this._saved ? 'Đã lưu ✓' : 'Chưa lưu';
      badge.classList.toggle('vt-result-page__badge--normal', this._saved);
      badge.classList.toggle('vt-result-page__badge--invalid', !this._saved);
    }
  },

  // ================================================================
  //  Shared Methods (Phases 2 & 3)
  // ================================================================

  /**
   * Calculate target size based on calibration data.
   * @private
   */
  _calculateTargetSize() {
    try {
      const ccPxPerMmStr = localStorage.getItem(CC_PX_PER_MM_KEY);
      if (ccPxPerMmStr) {
        const ccPxPerMm = parseFloat(ccPxPerMmStr);
        if (!isNaN(ccPxPerMm) && ccPxPerMm > 0) {
          // Convert 1.5 cm to mm (15 mm), then to pixels
          this._targetSizePx = Math.round(15 * ccPxPerMm);
          return;
        }
      }
    } catch (e) {
      console.warn('[DynamicFixation] Error reading calibration data:', e);
    }

    // Fallback to default size
    this._targetSizePx = FALLBACK_SIZE_PX;
  },

  /**
   * Update canvas dimensions based on display board.
   * @private
   */
  _updateDimensions() {
    const board = document.getElementById('display-board');
    if (board) {
      this._canvasWidth = board.clientWidth;
      this._canvasHeight = board.clientHeight;
    }
  },

  /**
   * Create SVG star target at center.
   * @private
   */
  _createSVGTarget() {
    const centerX = this._canvasWidth / 2;
    const centerY = this._canvasHeight / 2;
    const size = this._targetSizePx / 2;

    // Create star path (5-pointed star)
    const starPath = this._createStarPath(0, 0, size * 0.4, size, 5);

    // Create SVG group for transformations
    const g = document.createElementNS(this._svgNS, 'g');
    g.setAttribute('transform', `translate(${centerX}, ${centerY})`);

    // Create star element
    this._star = document.createElementNS(this._svgNS, 'path');
    this._star.setAttribute('d', starPath);
    this._star.setAttribute('fill', TARGET_COLORS[this._colorIndex]);
    this._star.setAttribute('stroke', '#FFFFFF');
    this._star.setAttribute('stroke-width', '2');

    g.appendChild(this._star);
    this._svg.appendChild(g);

    // Store reference to transform group
    this._starGroup = g;
  },

  /**
   * Create SVG star path data.
   * @param {number} cx - Center X
   * @param {number} cy - Center Y
   * @param {number} innerRadius - Inner radius
   * @param {number} outerRadius - Outer radius
   * @param {number} points - Number of points
   * @returns {string} SVG path data
   * @private
   */
  _createStarPath(cx, cy, innerRadius, outerRadius, points) {
    let path = '';
    const angleStep = Math.PI / points;

    for (let i = 0; i < 2 * points; i++) {
      const radius = i % 2 === 0 ? outerRadius : innerRadius;
      const angle = i * angleStep - Math.PI / 2; // Start from top
      const x = cx + radius * Math.cos(angle);
      const y = cy + radius * Math.sin(angle);

      if (i === 0) {
        path += `M ${x} ${y} `;
      } else {
        path += `L ${x} ${y} `;
      }
    }

    path += 'Z';
    return path;
  },

  /**
   * Initialize Web Audio Context for beep sound.
   * @private
   */
  _initAudioContext() {
    try {
      if (!this._audioContext) {
        this._audioContext = new (window.AudioContext || window.webkitAudioContext)();
      }
    } catch (e) {
      console.warn('[DynamicFixation] Web Audio API not supported:', e);
    }
  },

  /**
   * Play beep sound using Web Audio API.
   * @private
   */
  _playBeep() {
    if (!this._audioContext) {
      this._initAudioContext();
    }

    if (!this._audioContext) return;

    try {
      // Resume audio context if suspended (autoplay policy)
      if (this._audioContext.state === 'suspended') {
        this._audioContext.resume();
      }

      const oscillator = this._audioContext.createOscillator();
      const gainNode = this._audioContext.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(this._audioContext.destination);

      // Configure beep
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(800, this._audioContext.currentTime); // 800 Hz

      // Envelope: quick attack, short decay
      gainNode.gain.setValueAtTime(0, this._audioContext.currentTime);
      gainNode.gain.linearRampToValueAtTime(0.3, this._audioContext.currentTime + 0.01);
      gainNode.gain.linearRampToValueAtTime(0, this._audioContext.currentTime + 0.15);

      oscillator.start(this._audioContext.currentTime);
      oscillator.stop(this._audioContext.currentTime + 0.15);
    } catch (e) {
      console.warn('[DynamicFixation] Error playing beep:', e);
    }
  },

  /**
   * Change target color randomly.
   * @private
   */
  _changeColor() {
    let newIndex;
    do {
      newIndex = Math.floor(Math.random() * TARGET_COLORS.length);
    } while (newIndex === this._colorIndex && TARGET_COLORS.length > 1);

    this._colorIndex = newIndex;
    if (this._star) {
      this._star.setAttribute('fill', TARGET_COLORS[this._colorIndex]);
    }

    // Play beep sound
    this._playBeep();
  },

  /**
   * Update star position to center after resize.
   * @private
   */
  _updateStarPosition() {
    if (this._starGroup) {
      const centerX = this._canvasWidth / 2;
      const centerY = this._canvasHeight / 2;
      this._starGroup.setAttribute('transform', `translate(${centerX}, ${centerY})`);
    }
  },

  /**
   * Start animation loop.
   * @private
   */
  _startAnimation() {
    const animate = () => {
      this._rotation += ROTATION_SPEED;
      if (this._rotation >= 360) {
        this._rotation -= 360;
      }

      // Pulse scale using sine wave
      const time = performance.now() / 1000;
      this._scale = 1.0 + PULSE_AMPLITUDE * Math.sin(2 * Math.PI * PULSE_SPEED * time);

      // Apply transformation
      if (this._starGroup) {
        this._starGroup.setAttribute(
          'transform',
          `translate(${this._canvasWidth / 2}, ${this._canvasHeight / 2}) rotate(${this._rotation}) scale(${this._scale})`
        );
      }

      this._animFrameId = requestAnimationFrame(animate);
    };

    this._animFrameId = requestAnimationFrame(animate);
  },

  /**
   * Cleanup function to prevent memory leaks.
   * Must clear intervals, cancel animation frames, remove event listeners,
   * and close Web AudioContext.
   */
  cleanup() {
    // Session watcher
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }

    // Cancel animation frame
    if (this._animFrameId !== null) {
      cancelAnimationFrame(this._animFrameId);
      this._animFrameId = null;
    }

    // Unbind all events
    this._unbindAllEvents();

    // Close Web Audio Context
    if (this._audioContext) {
      try {
        this._audioContext.close();
      } catch (e) {
        console.warn('[DynamicFixation] Error closing AudioContext:', e);
      }
      this._audioContext = null;
    }

    // Gỡ HUD khỏi DOM nếu còn
    if (this._gradingHUD && this._gradingHUD.parentNode) {
      this._gradingHUD.parentNode.removeChild(this._gradingHUD);
    }

    // Clear references
    this._star = null;
    this._starGroup = null;
    this._svg = null;
    this._guideOverlay = null;
    this._gradingHUD = null;

    // Reset state
    this._currentPhase = 1;
    this._saved = false;
    this._payload = null;
    this._csmGrades = {
      central: true,
      steady: true,
      maintained: true,
    };

    // Clear display board
    const board = document.getElementById('display-board');
    if (board) {
      board.innerHTML = '';
      board.style.background = '';
      board.style.position = '';
      board.style.overflow = '';
    }
  },
};

export default dynamicFixation;
