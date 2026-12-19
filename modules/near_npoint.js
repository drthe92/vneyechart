/**
 * near_npoint.js — Near Vision N-points Reading Chart (40 cm)
 * ===========================================================
 *
 * Module id: 'near-vision-npoint'
 *
 * Đánh giá chức năng đọc cho người lão thị (Presbyopia).
 * Sử dụng phông chữ Times New Roman ở các cỡ N-point khác nhau.
 * Mỗi cấp độ hiển thị một đoạn văn ngắn (20-30 từ) từ kho dữ liệu văn học.
 *
 * Quy đổi kích thước:
 *   1 point = 1/72 inch ≈ 0.3528 mm
 *   Chiều cao vật lý (mm) = N * 0.3528
 *   Pixel = Chiều cao (mm) × (PPI / 25.4)
 */

import { getActiveNearDistanceM } from '../js/calibration.js';
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// ================================================================
//  Constants
// ================================================================

/** Cấp độ N-point: [N-value, tên hiển thị, ứng dụng lâm sàng] */
const NPOINT_LEVELS = [
  { n: 18, label: 'N18', desc: 'Nhìn kém sâu',     heightMm: 6.35 },
  { n: 14, label: 'N14', desc: 'Kém',               heightMm: 4.94 },
  { n: 12, label: 'N12', desc: 'Sách trẻ em',       heightMm: 4.23 },
  { n: 10, label: 'N10', desc: 'Báo chí thông thường', heightMm: 3.53 },
  { n:  8, label: 'N8',  desc: 'Sách tra cứu / Hợp đồng', heightMm: 2.82 },
  { n:  6, label: 'N6',  desc: 'Ngưỡng đọc bình thường',  heightMm: 2.12 },
  { n:  5, label: 'N5',  desc: 'Thị lực gần hoàn hảo',    heightMm: 1.76 },
];

/** Khoảng cách tham chiếu của bảng chuẩn (mét) — dùng khi chưa có calibrator */
const REFERENCE_DISTANCE_M = 0.4;

/** Số lượng đoạn văn tối đa lưu trong lịch sử để tránh lặp lại */
const MAX_HISTORY = 10;

// ================================================================
//  Paragraph Database
//  (Các trích đoạn văn học Việt Nam ít phổ biến — 20-30 từ)
// ================================================================

const PARAGRAPHS = [
  // === Thơ cổ Việt Nam ===
  "Bước dần theo ngọn tiểu khê, lòng kìa ba động bóng chiều xa xôi. Non xa tấc đất dễ mười, mấy phen chim nhạn lẻ bạn cuối trời.",
  "Thuyền ai đậu bến sông trăng đó, chở một bầu tình xuống thế gian. Mấy độ thu sang màu áo cũ, đèn khuya le lói bóng chàng say.",
  "Vẳng nghe tiếng ốc xa đưa, nhớ người thương nhớ gió mưa tơi bời. Một gian nhà nhỏ ven đồi, ban ngày cửa đóng ban đêm khóa cài.",
  "Non cao biển rộng mấy trùng, tấm lòng sông núi vẫy vùng đó đây. Trăm năm còn lại dấu này, gửi người tri kỷ đó đây tìm về.",
  "Gió đưa cành liễu lao xao, tiếng chày như tiếng vang vào cõi mơ. Trăng nghiêng bóng xuống mái chùa, chuông huyền vọng mãi không giờ dứt tan.",
  "Nhớ xưa trận mạc chiến trường, gươm đao tung hoành khói sương mịt mù. Nay về mái tóc phong sương, gối tay nằm giữa con đường hư vô.",
  "Mai sau dù có bao giờ, xin còn một đóa hoa đưa muộn phiền. Sông dài sóng vỗ triền miên, tình đời như cánh buồm nghiêng cuối trời.",
  "Rừng thiêng nước độc đường xa, tìm đâu ra một bóng già bên sông? Mấy năm phiêu bạt ngược xuôi, nay về tay trắng nên đời long đong.",
  "Đời người mấy độ thu phong, mái đầu xanh hóa mái hồng bạc phơ. Bạn bè kẻ còn người mất, đàn xưa còn đó lời thơ dại khờ.",

  // === Văn xuôi ít phổ biến ===
  "Ngày xuân dần dần qua đi, những cánh hoa đào lác đác rụng đầy sân. Trên nền gạch cổ rêu phong, một màu xanh non mới đang ửng lên trong nắng sớm.",
  "Bà cụ ngồi lặng lẽ bên khung cửa sổ, tay cầm chiếc áo rách vá đi vá lại. Ngoài kia, cánh đồng lúa thì con gái đang thì thầm trong gió mới.",
  "Con đường đất đỏ chạy dọc theo bờ sông, hai bên là những rặng tre xanh cao vút. Thỉnh thoảng, một chiếc thuyền nan lướt nhẹ trên mặt nước phẳng lì.",
  "Khu vườn nhỏ nằm khuất sau lũy tre làng, nơi đó có một giàn hoa thiên lý già nua. Mỗi khi hè về, hương thơm tỏa ngát khắp xóm thôn yên bình.",
  "Những giọt mưa xuân lất phất bay trong gió nhẹ, vương đầy trên mái tóc người thiếu nữ. Cô khẽ rùng mình, kéo cao chiếc khăn len mỏng rồi lặng lẽ bước đi.",
  "Ánh nắng cuối ngày nhuộm vàng cả một góc trời, mặt sông lấp lánh như dát vàng. Bầy chim vội vã bay về tổ khi hoàng hôn dần buông xuống.",
  "Chiếc cầu gỗ bắc ngang con suối nhỏ đã cũ kỹ lắm rồi, những tấm ván ọp ẹp mỗi khi có người đi qua. Dòng nước vẫn chảy róc rách dưới chân cầu, mải miết và vô tình.",
  "Trong gian bếp nhỏ, bếp lửa bập bùng cháy, tỏa hơi ấm khắp căn nhà lá. Nồi cơm nghi ngút khói thơm mùi lúa mới, hòa quyện với hương khói bếp quen thuộc.",
  "Đêm về khuya, tiếng dế kêu rả rích trong vườn. Ánh trăng lọt qua kẽ lá, vẽ những hình thù kỳ lạ trên nền đất ẩm ướt sương đêm.",

  // === Thơ Đường dịch ===
  "Trước xa non biếc quanh co, sau gần nhà cỏ tiêu sơ mấy nhà. Trên trời cánh hạc lưa thưa, dưới sông sóng vỗ đón đưa thuyền về.",
  "Động đình sóng nước mênh mông, đêm thu trăng sáng như lồng gương trong. Vẳng nghe tiếng hát bên sông, một chòm cây đứng chờ trông cánh buồm.",
  "Đỉnh non mây phủ quanh năm, suối reo róc rách âm thầm đêm ngày. Khách về hái lấy vài cành, tay không mà vẫn nặng đầy ưu tư.",
  "Một mình ngồi giữa núi non, vẳng nghe tiếng suối véo von cuối khe. Trời cao mây trắng lờ mờ, lòng người thanh thản như tờ giấy tiên.",
  "Mai vàng rực rỡ trong sân, gió đưa hương ngát muôn phần tinh khôi. Xuân sang đào mận thay ngôi, chỉ còn hoa cúc giữa trời thu phong.",

  // === Ca dao tục ngữ ===
  "Trong đầm gì đẹp bằng sen, lá xanh bông trắng lại chen nhị vàng. Nhị vàng bông trắng lá xanh, gần bùn mà chẳng hôi tanh mùi bùn.",
  "Trên trời có đám mây vàng, dưới sông có một nàng tay cầm cần câu. Anh đừng nghĩ ngợi thêm sầu, bởi chưng duyên chưa gặp nhau mà thôi.",
  "Trúc xinh trúc mọc sân đình, em xinh em đứng một mình cũng xinh. Trúc xinh trúc mọc bên đình, anh xinh anh đứng một mình cũng xinh.",
  "Công cha như núi Thái Sơn, nghĩa mẹ như nước trong nguồn chảy ra. Một lòng thờ mẹ kính cha, cho tròn chữ hiếu mới là đạo con.",
  "Tay cầm bầu rượu nắng say, chân đi lảo đảo như say vì tình. Ngất ngơ cúc mọc bên đình, vẳng nghe oanh hót một mình bên tai.",
];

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

/**
 * Lấy PPI từ calibrator.
 * Khoảng cách Nhìn Gần lấy từ helper chung getActiveNearDistanceM()
 * (js/calibration.js) — main.js đã chuyển distanceM theo nhóm test.
 * @returns {{ ppi: number, pxPerMm: number }}
 */
function getCalibration() {
  const calibrator = window.__calibrator;
  if (calibrator && calibrator.ppi > 0) {
    return { ppi: calibrator.ppi, pxPerMm: calibrator.pxPerMm };
  }
  // Dùng CSS pixels — trình duyệt tự ánh xạ sang physical px
  const w = window.screen.width;
  const h = window.screen.height;
  const diagPx = Math.sqrt(w * w + h * h);
  const ppi = diagPx / 24; // giả định 24 inch, số thực
  return { ppi, pxPerMm: ppi / 25.4 };
}

/**
 * Chuyển chiều cao mm → pixels.
 * @param {number} heightMm
 * @param {number} pxPerMm
 * @returns {number}
 */
function mmToPx(heightMm, pxPerMm) {
  return heightMm * pxPerMm;
}

/**
 * Chọn một đoạn văn ngẫu nhiên không trùng lịch sử.
 * @param {number[]} history — mảng index đã dùng
 * @returns {{ text: string, index: number }}
 */
function pickParagraph(history) {
  const available = PARAGRAPHS.map((_, i) => i)
    .filter((i) => !history.includes(i));

  // Nếu hết đoạn mới, reset lịch sử
  const pool = available.length > 0 ? available : PARAGRAPHS.map((_, i) => i);
  const idx = pool[Math.floor(Math.random() * pool.length)];

  return { text: PARAGRAPHS[idx], index: idx };
}

// ================================================================
//  Module Definition
// ================================================================

const nearNpointModule = {
  id: 'near-vision-npoint',
  label: 'N-points 40 cm',
  steps: NPOINT_LEVELS,

  /** Lịch sử các đoạn văn đã dùng (mảng index) */
  _history: [],

  /** Đoạn văn hiện tại */
  _currentText: '',

  /** Index trong PARAGRAPHS của đoạn hiện tại */
  _currentTextIdx: -1,
  _currentIndex: 0,
  _saved: false,
  _saveAttempted: false,
  _lastRender: null,
  _sessionStartedHandler: null,

  /**
   * Render cấp độ N-point hiện tại.
   * @param {number} index
   */
  render(index) {
    const board = document.getElementById('display-board');
    if (!board) return;

    const safeIndex = Math.max(0, Math.min(NPOINT_LEVELS.length - 1, Number(index) || 0));
    this._currentIndex = safeIndex;
    const calib = getCalibration();
    const distanceM = getActiveNearDistanceM();
    const level = NPOINT_LEVELS[safeIndex];
    // Chiều cao vật lý scale theo khoảng cách đang active
    const heightMm = level.heightMm * (distanceM / REFERENCE_DISTANCE_M);
    const pxSize = mmToPx(heightMm, calib.pxPerMm);

    // Luôn chọn đoạn văn mới khi chuyển hàng (lên/xuống)
    this._pickNewParagraph();

    // Làm sạch lịch sử
    while (this._history.length > MAX_HISTORY) {
      this._history.shift();
    }

    // Font size: point = mm → inch → point (1pt = 1/72 inch) — chỉ để hiển thị thông tin
    const fontSizePt = Math.round(level.heightMm / 25.4 * 72);
    const distanceCm = (distanceM * 100).toFixed(0);
    this._saved = false;
    this._saveAttempted = false;
    this._lastRender = { level, index: safeIndex, heightMm, fontSizePt, distanceCm };
    this._applyDynamicFont(pxSize);

    const html = `
      <div class="npt-shell">
        <header class="npt-hud vt-hud vt-hud--top">
          <h1 class="npt-title">N-points nhìn gần</h1>
          <div class="npt-chips" role="group" aria-label="Thông số N-point">
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Cỡ chữ</span>
              <span class="vt-hud__value" id="npt-level-label">${level.label}</span>
            </span>
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Chiều cao</span>
              <span class="vt-hud__value" id="npt-height">${heightMm.toFixed(2)} mm</span>
            </span>
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Font size</span>
              <span class="vt-hud__value">${fontSizePt} pt</span>
            </span>
            <span class="vt-hud__chip">
              <span class="vt-hud__label">Khoảng cách</span>
              <span class="vt-hud__value">${distanceCm} cm</span>
            </span>
          </div>
        </header>

        <div class="npt-stage">
          <div class="near-npoint-text npt-text" id="near-npoint-text" data-test="near-npoint-text">${this._currentText}</div>
        </div>

        <div class="npt-panel vt-hud-bottom">
          <div class="npt-panel__bar">
            <div class="npt-meta">
              <span class="npt-meta__item">
                <span class="npt-meta__label">Ứng dụng</span>
                <strong class="npt-meta__value">${level.desc}</strong>
              </span>
              <span class="npt-meta__item">
                <span class="npt-meta__label">Cấp độ</span>
                <span class="npt-meta__value" id="npt-level-index">${safeIndex + 1}/${NPOINT_LEVELS.length}</span>
              </span>
              <span class="npt-meta__hint">S lưu</span>
            </div>
            <p id="npt-status" class="npt-status" role="status"></p>
            <div class="npt-toolbar">
              <button type="button" class="vt-btn vt-btn--secondary npt-tool-btn" data-action="font-increase"
                title="Tăng cỡ (N lớn hơn)" ${safeIndex === 0 ? 'disabled' : ''}>A+ Tăng cỡ</button>
              <button type="button" class="vt-btn vt-btn--secondary npt-tool-btn" data-action="font-decrease"
                title="Giảm cỡ (N nhỏ hơn)" ${safeIndex === NPOINT_LEVELS.length - 1 ? 'disabled' : ''}>A− Giảm cỡ</button>
              <button type="button" class="vt-btn vt-btn--secondary npt-tool-btn" data-action="shuffle"
                title="Đổi đoạn (Phím cách)">🔀 Đổi đoạn</button>
              <button id="near-npoint-save-btn" type="button" class="vt-btn vt-btn--save npt-save-btn"
                data-test="near-npoint-save-btn">
                <span data-vt-save-label>Lưu EMR</span>
              </button>
              ${renderVtDocsLink({ href: VT_DOCS_HREF.nearNpoint, testId: 'npt-doc-link', className: 'npt-doc-link' })}
            </div>
          </div>
          <div class="npt-banner">
            ${renderNoSessionBanner({
              bannerId: 'npt-no-session',
              startButtonId: 'npt-start-exam-btn',
              startButtonTestId: 'npt-start-exam-btn',
              hidden: !!window.__currentExam,
            })}
          </div>
        </div>
      </div>
    `;

    board.innerHTML = html;

    // Gắn sự kiện
    this._wireToolbar();
    this._bindSessionWatcher();
    this._updateSaveUI();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _applyDynamicFont(pxSize) {
    let style = document.getElementById('near-npoint-dynamic-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'near-npoint-dynamic-style';
      document.head.appendChild(style);
    }
    style.textContent = `#near-npoint-text { font-size: ${pxSize}px; }`;
  },

  _bindSessionWatcher() {
    if (this._sessionStartedHandler) return;
    this._sessionStartedHandler = () => this._updateSaveUI();
    document.addEventListener('exam:session-started', this._sessionStartedHandler);
  },

  /**
   * Chọn đoạn văn mới từ kho dữ liệu.
   * @private
   */
  _pickNewParagraph() {
    const result = pickParagraph(this._history);
    this._currentText = result.text;
    this._currentTextIdx = result.index;
    this._history.push(result.index);
  },

  /**
   * Gắn sự kiện toolbar.
   * @private
   */
  _wireToolbar() {
    const board = document.getElementById('display-board');
    if (!board) return;

    board.querySelectorAll('.npt-tool-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.dataset.action;
        if (action === 'shuffle') {
          this.randomize();
        } else if (action === 'font-increase') {
          document.dispatchEvent(new CustomEvent('app:prev', { detail: { source: 'npoint-touch' } }));
        } else if (action === 'font-decrease') {
          document.dispatchEvent(new CustomEvent('app:next', { detail: { source: 'npoint-touch' } }));
        }
      });
    });

    const saveBtn = document.getElementById('near-npoint-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult());

    const startBtn = document.getElementById('npt-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }
  },

  /** Làm mới banner/trạng thái lưu khi mở lại bài đang chạy (không reset đo). */
  refreshSessionUI() {
    this._updateSaveUI();
  },

  _updateSaveUI() {
    const hasSession = !!window.__currentExam;
    const renderInfo = this._lastRender || { level: NPOINT_LEVELS[this._currentIndex] || NPOINT_LEVELS[0] };

    const banner = document.getElementById('npt-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('near-npoint-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu EMR',
        blockedLabel: 'Lưu EMR',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = document.getElementById('npt-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu vào hồ sơ.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — chưa lưu.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Đang đo ${renderInfo.level.label}`;
      }
    }
  },

  _saveResult() {
    const info = this._lastRender || {
      level: NPOINT_LEVELS[this._currentIndex] || NPOINT_LEVELS[0],
      index: this._currentIndex,
      heightMm: 0,
      fontSizePt: 0,
      distanceCm: '40',
    };

    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._updateSaveUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả N-point chưa được lưu.', 'warning');
      }
      return;
    }

    const payload = {
      testId: this.id,
      test_type: 'Near N-Point',
      eye_tested: 'OU',
      clinical_metrics: {
        'Cỡ chữ': info.level.label,
        'Chiều cao (mm)': Number(info.heightMm.toFixed(2)),
        'Font size (pt)': info.fontSizePt,
        'Khoảng cách (cm)': info.distanceCm,
        'Ứng dụng': info.level.desc,
        'Cấp độ': `${info.index + 1}/${NPOINT_LEVELS.length}`,
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSaveUI();
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu kết quả ${info.level.label} vào bệnh án.`, 'success');
    }
  },

  /**
   * Đổi đoạn văn ngẫu nhiên (giữ nguyên cấp độ N-point).
   */
  randomize() {
    const idx = window.__state ? window.__state.stepIndex : this._currentIndex;
    this.render(idx);
  },

  /**
   * Reset trạng thái.
   */
  reset() {
    this._history = [];
    this._currentText = '';
    this._currentTextIdx = -1;
  },

  cleanup() {
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    const style = document.getElementById('near-npoint-dynamic-style');
    if (style) style.remove();
    this._saved = false;
    this._saveAttempted = false;
    this._lastRender = null;
  },
};

// ================================================================
//  Export
// ================================================================
export default nearNpointModule;
export { nearNpointModule, NPOINT_LEVELS, PARAGRAPHS };