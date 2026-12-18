/**
 * hiding_heidi.js — Pediatric Face Contrast Test (Preferential Looking)
 *
 * Clinical module implementing the Hiding Heidi test using Preferential Looking paradigm.
 * Measures contrast detection threshold in pediatric patients using Staircase algorithm.
 *
 * Features:
 *   - State machine: 'intro' -> 'test' -> 'result'
 *   - Intro screen with modal overlay and localStorage preference
 *   - 50% Gray background (#808080) during test
 *   - 4-quadrant positioning system (25%, 75% for both X and Y)
 *   - Staircase algorithm with fail counting (_failCounts)
 *   - Clinical contrast levels: 100%, 25%, 10%, 5%, 2.5%, 1.25%
 *   - Color interpolation between Black (#000000) and Background Gray (#808080)
 *   - Left Click/Space/nút cảm ứng: Child correct (decrease contrast, randomize position)
 *   - Right Click/nút cảm ứng: Child incorrect (increase contrast or end test if 2 failures)
 *   - Result page (.vt-result-page) with threshold + banner phiên khám + nút Lưu xanh lá
 *   - No pink cheeks, thick strokes (16px), round linecaps
 *   - Listener cleanup tường minh (không rò _boundKeydown khi chuyển test → result)
 *   - Cleanup function for proper garbage collection
 *
 * Module id = 'hiding-heidi'
 */

import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

const HEIDI_BG_COLOR = '#808080';
const HEIDI_BLACK = '#000000';
const HEIDI_GRAY = '#808080';

/** localStorage key for hiding intro guide */
const HEIDI_GUIDE_KEY = 'hide-heidi-guide';

/** Clinical contrast levels (percent) - descending staircase */
const CONTRAST_LEVELS = [100, 25, 10, 5, 2.5, 1.25];

/** SVG face dimensions (viewBox units) */
const FACE_VIEWBOX_SIZE = 400;

/** Stroke width for SVG elements - thick for low spatial frequency */
const STROKE_WIDTH = 16;

/** Stroke linecap for rounded ends */
const STROKE_LINECAP = 'round';
const STROKE_LINEJOIN = 'round';

const SAVE_LABEL = 'Lưu kết quả';

/** Vùng chrome ngoài module không được tính là câu trả lời "ĐÚNG". */
const CLICK_IGNORE_SELECTOR = [
  '#menu-toggle-btn',
  '#sidebar',
  'button',
  '.vt-btn',
  '.hhd-controls',
  '.global-dialog-overlay',
  '.exam-modal',
  '.cc-modal-overlay',
  '.calib-modal-overlay',
  '.remote-modal-overlay',
].join(', ');

// ================================================================
//  Hiding Heidi Module
// ================================================================

const hidingHeidi = {
  id: 'hiding-heidi',
  label: 'Độ nhạy tương phản (Heidi)',

  /** Flag to indicate this module uses custom controls and needs UniversalInput suspended */
  customControls: true,

  /** Steps array (required by framework) */
  steps: ['test'],

  /** Current state: 'intro', 'test', or 'result' */
  _state: 'intro',

  /** SVG element reference */
  _svg: null,

  /** Intro modal element reference */
  _introModal: null,

  /** Result page element reference */
  _resultPage: null,

  /** Current contrast level index */
  _contrastIndex: 0,

  /** Fail counts at each contrast level */
  _failCounts: {},

  /** Current face position: 'q1', 'q2', 'q3', or 'q4' */
  _facePosition: 'q1',

  /** Final threshold value (for result screen) */
  _finalThreshold: null,

  /** Đã lưu thật vào phiên khám hay chưa */
  _saved: false,

  /** Bound event handlers (for cleanup) */
  _boundKeydown: null,
  _boundContextMenu: null,
  _boundClick: null,
  _sessionStartedHandler: null,

  /** Display board element */
  _board: null,

  /**
   * Interpolate color between gray background and black based on contrast percent.
   * @param {number} contrastPercent - Contrast level (0-100)
   * @returns {string} CSS color string
   * @private
   */
  _interpolateColor(contrastPercent) {
    const ratio = contrastPercent / 100;
    const gray = 128;
    const black = 0;
    const value = Math.round(gray + (black - gray) * ratio);
    return `rgb(${value}, ${value}, ${value})`;
  },

  /**
   * Get current contrast percent.
   * @returns {number}
   * @private
   */
  _getCurrentContrast() {
    return CONTRAST_LEVELS[this._contrastIndex];
  },

  /**
   * Create happy SVG Heidi face element designed for children.
   * Features: Thick strokes, round linecaps, big friendly features, hair tuft.
   * NO PINK CHEEKS - strictly follows interpolation color only.
   * @param {string} color - Stroke/fill color from interpolation algorithm
   * @returns {SVGElement}
   * @private
   */
  _createFaceSVG(color) {
    const svgNS = 'http://www.w3.org/2000/svg';

    // Create main SVG element
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('viewBox', `0 0 ${FACE_VIEWBOX_SIZE} ${FACE_VIEWBOX_SIZE}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.classList.add('hhd-face');

    // Define styles for thick, rounded strokes - NO CHEEKS ALLOWED
    const style = document.createElementNS(svgNS, 'style');
    style.textContent = `
      .heidi-stroke { stroke: ${color}; stroke-width: ${STROKE_WIDTH}; stroke-linecap: ${STROKE_LINECAP}; stroke-linejoin: ${STROKE_LINEJOIN}; fill: none; }
      .heidi-fill { fill: ${color}; stroke: none; }
    `;
    svg.appendChild(style);

    // Create face circle (head) - large and friendly
    const circle = document.createElementNS(svgNS, 'circle');
    circle.setAttribute('cx', FACE_VIEWBOX_SIZE / 2);
    circle.setAttribute('cy', FACE_VIEWBOX_SIZE / 2);
    circle.setAttribute('r', 150);
    circle.setAttribute('class', 'heidi-stroke');
    svg.appendChild(circle);

    // Create hair tuft (3 curved strokes on top) - signature Heidi look
    const hairTuft1 = document.createElementNS(svgNS, 'path');
    hairTuft1.setAttribute('d', `M 160 90 Q 170 50 180 90`);
    hairTuft1.setAttribute('class', 'heidi-stroke');
    hairTuft1.setAttribute('stroke-width', '12');
    svg.appendChild(hairTuft1);

    const hairTuft2 = document.createElementNS(svgNS, 'path');
    hairTuft2.setAttribute('d', `M 190 80 Q 200 40 210 80`);
    hairTuft2.setAttribute('class', 'heidi-stroke');
    hairTuft2.setAttribute('stroke-width', '12');
    svg.appendChild(hairTuft2);

    const hairTuft3 = document.createElementNS(svgNS, 'path');
    hairTuft3.setAttribute('d', `M 220 90 Q 230 50 240 90`);
    hairTuft3.setAttribute('class', 'heidi-stroke');
    hairTuft3.setAttribute('stroke-width', '12');
    svg.appendChild(hairTuft3);

    // Create left eyebrow - curved upward (happy expression)
    const leftBrow = document.createElementNS(svgNS, 'path');
    leftBrow.setAttribute('d', `M 135 160 Q 160 140 185 160`);
    leftBrow.setAttribute('class', 'heidi-stroke');
    leftBrow.setAttribute('stroke-width', '10');
    svg.appendChild(leftBrow);

    // Create right eyebrow - curved upward (happy expression)
    const rightBrow = document.createElementNS(svgNS, 'path');
    rightBrow.setAttribute('d', `M 215 160 Q 240 140 265 160`);
    rightBrow.setAttribute('class', 'heidi-stroke');
    rightBrow.setAttribute('stroke-width', '10');
    svg.appendChild(rightBrow);

    // Create left eye - BIG round dot (Baby Schema: larger eyes = cuter)
    const leftEye = document.createElementNS(svgNS, 'circle');
    leftEye.setAttribute('cx', 160);
    leftEye.setAttribute('cy', 185);
    leftEye.setAttribute('r', 28);
    leftEye.setAttribute('class', 'heidi-fill');
    svg.appendChild(leftEye);

    // Create right eye - BIG round dot
    const rightEye = document.createElementNS(svgNS, 'circle');
    rightEye.setAttribute('cx', 240);
    rightEye.setAttribute('cy', 185);
    rightEye.setAttribute('r', 28);
    rightEye.setAttribute('class', 'heidi-fill');
    svg.appendChild(rightEye);

    // Create wide happy smiling mouth - DEEP and WIDE U-shape
    const mouth = document.createElementNS(svgNS, 'path');
    const mouthCY = 250;
    const mouthRX = 90;
    const mouthRY = 70;
    mouth.setAttribute('d', `M 110 ${mouthCY} A ${mouthRX} ${mouthRY} 0 0 1 290 ${mouthCY}`);
    mouth.setAttribute('class', 'heidi-stroke');
    mouth.setAttribute('stroke-width', '18');
    svg.appendChild(mouth);

    // Add smile lines/dimples at mouth corners
    const leftDimple = document.createElementNS(svgNS, 'path');
    leftDimple.setAttribute('d', `M 105 248 Q 100 255 105 262`);
    leftDimple.setAttribute('class', 'heidi-stroke');
    leftDimple.setAttribute('stroke-width', '8');
    svg.appendChild(leftDimple);

    const rightDimple = document.createElementNS(svgNS, 'path');
    rightDimple.setAttribute('d', `M 295 248 Q 300 255 295 262`);
    rightDimple.setAttribute('class', 'heidi-stroke');
    rightDimple.setAttribute('stroke-width', '8');
    svg.appendChild(rightDimple);

    return svg;
  },

  /**
   * Get quadrant coordinates (center point of each quadrant).
   * @returns {Object} { x: percentage, y: percentage }
   * @private
   */
  _getQuadrantCoords(quadrant) {
    switch (quadrant) {
      case 'q1': return { x: 25, y: 25 }; // Top-left
      case 'q2': return { x: 75, y: 25 }; // Top-right
      case 'q3': return { x: 25, y: 75 }; // Bottom-left
      case 'q4': return { x: 75, y: 75 }; // Bottom-right
      default: return { x: 25, y: 25 };
    }
  },

  /**
   * Position the face container to one of 4 quadrants.
   * @param {string} quadrant - 'q1', 'q2', 'q3', or 'q4'
   * @private
   */
  _positionFace(quadrant) {
    if (!this._svg) return;

    const container = this._svg.parentElement;
    if (!container) return;

    const coords = this._getQuadrantCoords(quadrant);
    container.style.left = `${coords.x}%`;
    container.style.top = `${coords.y}%`;
  },

  /**
   * Randomize face position to a DIFFERENT quadrant than current one.
   * @private
   */
  _randomizePosition() {
    const quadrants = ['q1', 'q2', 'q3', 'q4'];
    const currentIndex = quadrants.indexOf(this._facePosition);

    // Filter out current quadrant to ensure different position
    const available = quadrants.filter((_, idx) => idx !== currentIndex);

    // Randomly pick from available quadrants
    const randomIndex = Math.floor(Math.random() * available.length);
    this._facePosition = available[randomIndex];

    this._positionFace(this._facePosition);
  },

  /**
   * Update the face color based on current contrast level.
   * @private
   */
  _updateContrast() {
    if (!this._svg) return;

    const contrast = this._getCurrentContrast();
    const color = this._interpolateColor(contrast);

    // Update SVG styles - strictly use interpolated color only
    const styleEl = this._svg.querySelector('style');
    if (styleEl) {
      styleEl.textContent = `
        .heidi-stroke { stroke: ${color}; stroke-width: ${STROKE_WIDTH}; stroke-linecap: ${STROKE_LINECAP}; stroke-linejoin: ${STROKE_LINEJOIN}; fill: none; }
        .heidi-fill { fill: ${color}; stroke: none; }
      `;
    }
  },

  /**
   * Show intro screen with modal overlay.
   * @private
   */
  _showIntro() {
    // Check localStorage preference
    const hideGuide = localStorage.getItem(HEIDI_GUIDE_KEY);
    if (hideGuide === 'true') {
      this._startTest();
      return;
    }

    // Set state to intro
    this._state = 'intro';

    // Clear board and set dark background
    this._board.innerHTML = '';
    this._board.style.backgroundColor = '#2a2a2a';
    this._board.style.position = 'relative';
    this._board.style.overflow = 'hidden';

    // Create modal overlay
    this._introModal = document.createElement('div');
    this._introModal.className = 'hhd-intro';
    this._introModal.id = 'heidi-intro-modal';
    this._introModal.innerHTML = `
      <div class="hhd-intro__card" data-test="hhd-intro">
        <h2 class="hhd-intro__title">Khám Độ nhạy tương phản (Hiding Heidi)</h2>
        <div class="hhd-intro__body">
          <p><strong>Hướng dẫn thuật toán Bậc thang:</strong></p>
          <ul class="hhd-intro__list">
            <li><strong>ĐÚNG</strong> (Space / phím → / nút <em>Đúng</em>): chuyển vị trí, giảm tương phản.</li>
            <li><strong>SAI</strong> (chuột phải / phím ← / nút <em>Sai</em>): tăng tương phản để thử lại.</li>
            <li><strong>Kết thúc</strong>: tự động khi trẻ sai 2 lần cùng mức hoặc đạt mức thấp nhất.</li>
          </ul>
        </div>
        <label class="hhd-intro__check" for="heidi-hide-guide">
          <input type="checkbox" id="heidi-hide-guide">
          <span>Không hiển thị lại thông báo này</span>
        </label>
        <div class="hhd-intro__actions">
          <button type="button" id="heidi-start-btn" class="vt-btn vt-btn--primary"
            data-test="hhd-start-btn">Bắt đầu Test</button>
        </div>
      </div>
    `;

    this._board.appendChild(this._introModal);

    // Bind button click
    const startBtn = document.getElementById('heidi-start-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const checkbox = document.getElementById('heidi-hide-guide');
        if (checkbox && checkbox.checked) {
          localStorage.setItem(HEIDI_GUIDE_KEY, 'true');
        }
        this._removeIntro();
        this._startTest();
      });
    }
  },

  /**
   * Remove intro modal from DOM.
   * @private
   */
  _removeIntro() {
    if (this._introModal) {
      this._introModal.remove();
      this._introModal = null;
    }
  },

  /**
   * Start the test phase with Staircase algorithm.
   * @private
   */
  _startTest() {
    // Gỡ listener của phase trước (intro/result) trước khi gán mới.
    this._detachTestListeners();

    // Set state to test
    this._state = 'test';

    // Reset state for Staircase algorithm
    this._contrastIndex = 0;  // Start at 100%
    this._facePosition = 'q1';
    this._finalThreshold = null;
    this._saved = false;

    // Initialize fail counts dictionary for all contrast levels
    this._failCounts = {};
    for (let i = 0; i < CONTRAST_LEVELS.length; i++) {
      this._failCounts[i] = 0;
    }

    // Clear board and set gray background
    this._board.innerHTML = '';
    this._board.style.backgroundColor = HEIDI_BG_COLOR;
    this._board.style.position = 'relative';
    this._board.style.overflow = 'hidden';

    // Create container for face (allows positioning in quadrants)
    const container = document.createElement('div');
    container.id = 'heidi-face-container';
    container.className = 'hhd-face-container';
    this._board.appendChild(container);

    // Create SVG face with current contrast (100%)
    const contrast = this._getCurrentContrast();
    const color = this._interpolateColor(contrast);
    this._svg = this._createFaceSVG(color);
    container.appendChild(this._svg);

    // Randomize initial position (to a random quadrant)
    this._randomizePosition();

    // Nút cảm ứng Đúng/Sai (390×844 không có chuột phải).
    const controls = document.createElement('div');
    controls.className = 'hhd-controls';
    controls.dataset.test = 'hhd-controls';
    controls.innerHTML = `
      <button type="button" id="hhd-wrong-btn" class="vt-btn hhd-btn hhd-btn--wrong"
        data-test="hhd-wrong-btn" aria-label="Trẻ chỉ SAI — tăng tương phản">✗ Sai</button>
      <button type="button" id="hhd-correct-btn" class="vt-btn hhd-btn hhd-btn--correct"
        data-test="hhd-correct-btn" aria-label="Trẻ chỉ ĐÚNG — giảm tương phản">✓ Đúng</button>
    `;
    this._board.appendChild(controls);

    const wrongBtn = document.getElementById('hhd-wrong-btn');
    const correctBtn = document.getElementById('hhd-correct-btn');
    if (wrongBtn) {
      wrongBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._handleIncorrect();
      });
    }
    if (correctBtn) {
      correctBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._handleCorrect();
      });
    }

    // Bind event handlers
    this._boundKeydown = this._onKeydown.bind(this);
    this._boundContextMenu = this._onContextMenu.bind(this);
    this._boundClick = this._onBodyClick.bind(this);

    document.addEventListener('keydown', this._boundKeydown);
    document.addEventListener('contextmenu', this._boundContextMenu);
    document.body.addEventListener('click', this._boundClick);
  },

  /**
   * Gỡ toàn bộ listener của phase test (keydown/contextmenu/body click).
   * Bắt buộc gọi trước khi gán listener mới để không rò _boundKeydown.
   * @private
   */
  _detachTestListeners() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
    if (this._boundContextMenu) {
      document.removeEventListener('contextmenu', this._boundContextMenu);
      this._boundContextMenu = null;
    }
    if (this._boundClick) {
      document.body.removeEventListener('click', this._boundClick);
      this._boundClick = null;
    }
  },

  /**
   * Xử lý câu trả lời ĐÚNG của trẻ (giảm tương phản).
   * @private
   */
  _handleCorrect() {
    if (this._state !== 'test') return;

    // Reset fail count for current level
    this._failCounts[this._contrastIndex] = 0;

    // Check if at lowest level (1.25% - index 5)
    if (this._contrastIndex >= CONTRAST_LEVELS.length - 1) {
      this._finalThreshold = CONTRAST_LEVELS[this._contrastIndex];
      this._showResult();
      return;
    }

    // Increase difficulty: decrease contrast (move to next level)
    this._contrastIndex++;
    this._updateContrast();

    // Randomize position to a DIFFERENT quadrant
    this._randomizePosition();
  },

  /**
   * Xử lý câu trả lời SAI của trẻ (tăng tương phản hoặc kết thúc).
   * @private
   */
  _handleIncorrect() {
    if (this._state !== 'test') return;

    // Increase fail count for current level
    this._failCounts[this._contrastIndex]++;

    // Check if failed 2 times at current level
    if (this._failCounts[this._contrastIndex] >= 2) {
      // Threshold is previous level (if not at level 0)
      if (this._contrastIndex > 0) {
        this._finalThreshold = CONTRAST_LEVELS[this._contrastIndex - 1];
      } else {
        this._finalThreshold = 'Không đạt';
      }

      this._showResult();
      return;
    }

    // Decrease difficulty: increase contrast (move to previous level) to encourage child
    this._contrastIndex = Math.max(0, this._contrastIndex - 1);
    this._updateContrast();

    // Randomize position to a DIFFERENT quadrant
    this._randomizePosition();
  },

  /**
   * Handle body click for Staircase algorithm (left click = child correct).
   * @param {MouseEvent} e
   * @private
   */
  _onBodyClick(e) {
    // Only handle during test state and left click (button === 0)
    if (this._state !== 'test' || e.button !== 0) return;

    // Ignore clicks on modals/result nếu còn trong DOM
    if (this._introModal && this._introModal.contains(e.target)) return;
    if (this._resultPage && this._resultPage.contains(e.target)) return;

    // Không biến cú bấm menu/sidebar/nút cảm ứng thành câu trả lời "ĐÚNG".
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest(CLICK_IGNORE_SELECTOR)) return;

    this._handleCorrect();
  },

  /**
   * Handle keydown events for blind controls.
   * @param {KeyboardEvent} e
   * @private
   */
  _onKeydown(e) {
    // Only handle keys during test state
    if (this._state !== 'test') return;

    switch (e.key) {
      case ' ':
      case 'Spacebar':
      case 'Enter':
      case 'ArrowRight':
        // ĐÚNG = giảm tương phản
        e.preventDefault();
        this._handleCorrect();
        break;
      case 'ArrowLeft':
      case 'Backspace':
        // SAI = tăng tương phản để thử lại
        e.preventDefault();
        this._handleIncorrect();
        break;
      default:
        break;
    }
  },

  /**
   * Handle contextmenu event (right-click = child incorrect).
   * @param {MouseEvent} e
   * @private
   */
  _onContextMenu(e) {
    // Only handle during test state
    if (this._state !== 'test') return;

    e.preventDefault();
    this._handleIncorrect();
  },

  /**
   * Show result page with threshold display (.vt-result-page).
   * @private
   */
  _showResult() {
    if (this._state === 'result') return;

    // Set state to result
    this._state = 'result';

    // Gỡ listener phase test TRƯỚC khi gán listener màn kết quả.
    this._detachTestListeners();

    // Hide/remove SVG face
    if (this._svg) {
      const container = this._svg.parentElement;
      if (container) {
        container.remove();
      }
      this._svg = null;
    }

    // Chuẩn bị board cho trang kết quả (không phải nền đo #808080).
    this._board.innerHTML = '';
    this._board.style.backgroundColor = '';
    this._board.style.position = '';
    this._board.style.overflow = '';

    // Format threshold display
    const thresholdDisplay = typeof this._finalThreshold === 'string'
      ? this._finalThreshold
      : `${this._finalThreshold}%`;

    this._board.innerHTML = `
      <section class="vt-result-page hhd-result" data-test="hhd-result">
        <header class="vt-result-page__header">
          <h1 class="vt-result-page__title">Hoàn thành · Độ nhạy tương phản (Heidi)</h1>
          <span class="vt-result-page__badge ${this._saved ? 'vt-result-page__badge--normal' : 'vt-result-page__badge--invalid'}"
            data-test="hhd-save-state">${this._saved ? 'Đã lưu ✓' : 'Chưa lưu'}</span>
        </header>
        <div class="vt-result-page__metrics">
          <div class="vt-result-page__metric">
            <span class="vt-result-page__label">Ngưỡng độ nhạy tương phản</span>
            <span class="vt-result-page__value" data-test="hhd-threshold">${thresholdDisplay}</span>
          </div>
        </div>
        <div class="vt-result-page__banner" data-test="hhd-session-banner"${this._saved ? ' hidden' : ''}>
          ${renderNoSessionBanner({
            bannerId: 'hhd-no-session',
            startButtonId: 'hhd-start-exam-btn',
            startButtonTestId: 'hhd-start-exam-btn',
            hidden: this._saved,
          })}
        </div>
        <p id="hhd-result-status" class="hhd-status" role="status"></p>
        <div class="vt-result-page__actions">
          <button type="button" id="hhd-restart-btn" class="vt-btn vt-btn--secondary"
            data-test="hhd-restart">↻ Đo lại</button>
          <button type="button" id="hhd-exit-btn" class="vt-btn vt-btn--secondary"
            data-test="hhd-exit">Thoát</button>
          <button type="button" id="hhd-save-btn" class="vt-btn vt-btn--save"
            data-test="hhd-save">
            <span data-vt-save-label>${SAVE_LABEL}</span>
          </button>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.overview, label: '📖 Tài liệu', testId: 'hhd-doc-link' })}
        </div>
        <p class="vt-hud-bottom__hint">S lưu kết quả · Enter lưu nhanh ở màn kết quả</p>
        <p class="vt-result-page__disclaimer">Ngưỡng do thuật toán bậc thang tự tính — bác sĩ đối chiếu hợp tác của trẻ trước khi kết luận.</p>
      </section>
    `;

    this._resultPage = this._board.querySelector('[data-test="hhd-result"]');

    const saveBtn = document.getElementById('hhd-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveAndExit());

    const restartBtn = document.getElementById('hhd-restart-btn');
    if (restartBtn) restartBtn.addEventListener('click', () => this._restart());

    const exitBtn = document.getElementById('hhd-exit-btn');
    if (exitBtn) exitBtn.addEventListener('click', () => this._exit());

    const startExamBtn = document.getElementById('hhd-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    this._updateResultUI();

    // Add Enter key listener for result screen
    this._boundKeydown = this._onResultKeydown.bind(this);
    document.addEventListener('keydown', this._boundKeydown);
  },

  /**
   * Handle keydown events on result screen.
   * @param {KeyboardEvent} e
   * @private
   */
  _onResultKeydown(e) {
    if (this._state !== 'result') return;

    if (e.key === 'Enter') {
      e.preventDefault();
      this._saveAndExit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this._exit();
    }
  },

  /**
   * Đồng bộ banner phiên khám, nút Lưu và dòng trạng thái trang kết quả.
   * @private
   */
  _updateResultUI() {
    const hasSession = !!window.__currentExam;

    const banner = document.getElementById('hhd-no-session');
    if (banner) banner.hidden = hasSession || this._saved;
    const bannerWrap = document.querySelector('[data-test="hhd-session-banner"]');
    if (bannerWrap) bannerWrap.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('hhd-save-btn');
    if (saveBtn) {
      if (this._saved) {
        setSaveButtonState(saveBtn, 'saved', { savedLabel: 'Đã lưu ✓' });
      } else if (!hasSession) {
        setSaveButtonState(saveBtn, 'blocked', { blockedLabel: SAVE_LABEL });
      } else {
        setSaveButtonState(saveBtn, 'idle', { idleLabel: SAVE_LABEL });
      }
    }

    const badge = document.querySelector('[data-test="hhd-save-state"]');
    if (badge) {
      badge.textContent = this._saved ? 'Đã lưu ✓' : 'Chưa lưu';
      badge.classList.toggle('vt-result-page__badge--normal', this._saved);
      badge.classList.toggle('vt-result-page__badge--invalid', !this._saved);
    }

    const status = document.getElementById('hhd-result-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả vào hồ sơ phiên khám.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = 'Chưa lưu — bấm “Lưu kết quả” để ghi vào hồ sơ.';
      }
    }
  },

  /**
   * Save result into the exam session. Chỉ phát EMR khi có phiên khám;
   * KHÔNG xóa display-board (giữ trang kết quả cho KTV đọc/chụp).
   * @private
   */
  _saveAndExit() {
    if (this._saved) return;

    if (!window.__currentExam) {
      this._updateResultUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Heidi chưa được lưu.', 'warning');
      }
      return;
    }

    // Prepare threshold value for JSON
    const thresholdValue = typeof this._finalThreshold === 'string'
      ? this._finalThreshold
      : this._finalThreshold;

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        testId: this.id,
        test_type: 'Preferential_Looking_Heidi',
        eye_tested: 'OU',
        clinical_metrics: {
          contrast_threshold_percent: thresholdValue
        }
      },
      bubbles: true
    }));

    this._saved = true;
    this._updateResultUI();
  },

  /** Đo lại từ trang kết quả (giữ nguyên lựa chọn ẩn hướng dẫn). */
  _restart() {
    this._removeResult();
    this._saved = false;
    this._finalThreshold = null;
    this._state = 'intro';
    if (!this._board) this._board = document.getElementById('display-board');
    if (!this._board) return;
    this._showIntro();
  },

  /** Thoát bài (main.js cleanup module đang rời). */
  _exit() {
    document.dispatchEvent(new CustomEvent('app:back'));
  },

  /**
   * Remove result page from DOM.
   * @private
   */
  _removeResult() {
    if (this._resultPage) {
      this._resultPage.remove();
      this._resultPage = null;
    }
  },

  /**
   * Main render entry point.
   * Called by main.js when the test is selected.
   * @param {number} idx - Step index (unused, test is single-screen)
   */
  render(idx) {
    try {
      this._init();
    } catch (e) {
      console.error('[HidingHeidi] Error in _init():', e);
    }
  },

  /**
   * Initialize the test: show intro or start test directly.
   * @private
   */
  _init() {
    // Reset state
    this._state = 'intro';
    this._contrastIndex = 0;
    this._facePosition = 'q1';
    this._finalThreshold = null;
    this._saved = false;
    this._resultPage = null;

    // Get display board element
    this._board = document.getElementById('display-board');
    if (!this._board) {
      console.error('[HidingHeidi] display-board element not found');
      return;
    }

    // Theo dõi mở phiên khám để cập nhật trang kết quả.
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => {
        if (this._state === 'result') this._updateResultUI();
      };
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    // Show intro screen (will check localStorage and possibly skip to test)
    this._showIntro();
  },

  /**
   * Cleanup function: remove DOM elements, event listeners, reset background.
   * Called by main.js when switching tests.
   */
  cleanup() {
    // Remove event listeners
    this._detachTestListeners();

    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }

    // Remove modals/result page if present
    this._removeIntro();
    this._removeResult();

    // Remove SVG and container from DOM
    if (this._svg) {
      const container = this._svg.parentElement;
      if (container && container.parentElement) {
        container.parentElement.removeChild(container);
      } else if (this._svg.parentElement) {
        this._svg.parentElement.removeChild(this._svg);
      }
      this._svg = null;
    }

    // Reset display board
    if (this._board) {
      this._board.style.backgroundColor = '';
      this._board.style.position = '';
      this._board.style.overflow = '';
      this._board.innerHTML = '';
      this._board = null;
    }

    // Reset state
    this._state = 'intro';
    this._saved = false;
    this._failCounts = {};
  }
};

export default hidingHeidi;
