/**
 * snellen_chart.js — Snellen Pyramid Chart (Sloan optotypes from drthe)
 * ==========================================================================
 * Module id: 'far-vision-snellen' (giữ nguyên testId cho lịch sử EMR/Dashboard)
 *
 * Yêu cầu thiết kế:
 *   1. Optotype lấy từ generated/drthe_optotype/sloan (SVG 500×500).
 *   2. Hiển thị đầy đủ các hàng 20/200 → 20/10, chia 2 phần; chuyển phần
 *      bằng chuột/phím (UniversalInput) hoặc nút trên toolbar.
 *   3. Vạch đỏ đánh dấu hàng 20/40, vạch xanh đánh dấu hàng 20/20.
 *      Vạch CHỈ là đoạn ngắn ở hai cạnh ngoài (cột thông tin), KHÔNG cắt
 *      ngang qua ký tự.
 *   4. Số lượng optotype mỗi hàng ≤ 5.
 *   5. Khoảng cách giữa hai optotype = đúng một chiều rộng optotype.
 *   6. KÍCH THƯỚC TUYỆT ĐỐI theo hiệu chuẩn: SVG rộng 1000px và cao theo
 *      đúng px của từng hàng — KHÔNG dùng max-width/co nhỏ. Khi bảng rộng
 *      hơn màn hình, stage cho cuộn ngang/dọc và banner cảnh báo chỉ rõ
 *      đang hiển thị đúng kích thước thật.
 *   7. Khoảng dọc kim tự tháp = 1.0H của hàng nhỏ hơn bên dưới (v4 #26).
 */

import { getOptotypeSize } from '../js/calibration.js';
import { loadOptotype } from './drthe_optotype_loader.js';

// 10 chữ cái Sloan chuẩn (khớp với file trong generated/drthe_optotype/sloan)
const SLOAN_LETTERS = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z'];

// Đầy đủ các hàng 20/200 → 20/10. Mỗi hàng ≤ 5 optotype.
const ALL_ROWS = [
  { snellen: '20/200', logmar: 1.00, count: 1, decimal: '0.10' },
  { snellen: '20/100', logmar: 0.70, count: 2, decimal: '0.20' },
  { snellen: '20/70', logmar: 0.54, count: 3, decimal: '0.29' },
  { snellen: '20/50', logmar: 0.40, count: 4, decimal: '0.40' },
  { snellen: '20/40', logmar: 0.30, count: 5, decimal: '0.50', marker: 'red' },
  { snellen: '20/32', logmar: 0.204, count: 5, decimal: '0.625' },
  { snellen: '20/25', logmar: 0.097, count: 5, decimal: '0.80' },
  { snellen: '20/20', logmar: 0.00, count: 5, decimal: '1.00', marker: 'blue' },
  { snellen: '20/16', logmar: -0.097, count: 5, decimal: '1.25' },
  { snellen: '20/13', logmar: -0.187, count: 5, decimal: '1.54' },
  { snellen: '20/10', logmar: -0.301, count: 5, decimal: '2.00' },
];

// Chia 2 phần: nửa trên (20/200→20/40) và nửa dưới (20/32→20/10)
const PARTS = [
  ALL_ROWS.slice(0, 5),
  ALL_ROWS.slice(5),
];

const VB_W = 1000;
const LABEL_X = 20;
const DECIMAL_X = 980;
const MARKER_LEN = 36;    // đoạn vạch ở sát cạnh ngoài (ngoài nhãn)
const MARKER_INNER = 70;  // đoạn vạch kéo dài vào phía trong để dễ nhìn
const MARKER_W = 4;      // độ dày vạch

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

function pickLetters(n) {
  const pool = shuffle([...SLOAN_LETTERS]);
  return Array.from({ length: n }, (_, i) => pool[i % pool.length]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function num(v) {
  return Number(v.toFixed(2));
}

const snellenChart = {
  id: 'far-vision-snellen',
  label: 'Snellen',
  steps: [0, 1], // 2 phần, chuyển đổi bằng chuột/phím/toolbar
  _partRows: PARTS.map((part) => part.map((r) => pickLetters(r.count))),
  _partIndex: 0,
  // Trường tương thích với bảng hợp nhất/remote (Snellen chỉ có 1 bộ, 1 kiểu).
  _optotype: 'sloan',
  _layout: 'pyramid',
  _eye: 'OD',
  _lens: 'UCVA',
  _mirrorActive: false,
  _renderToken: 0,
  _renderPromise: null,

  _isActive() {
    return !window.__state || window.__state.currentTest === this.id;
  },

  _currentStep() {
    if (window.__state && this._isActive()) return Number(window.__state.stepIndex) || 0;
    return this._partIndex;
  },

  _setStep(index) {
    this._partIndex = clamp(Number(index) || 0, 0, PARTS.length - 1);
    if (window.__state && this._isActive()) window.__state.stepIndex = this._partIndex;
  },

  _pxSize(logmar) {
    const calibrator = window.__calibrator;
    const calib = calibrator && calibrator.ppi > 0
      ? { distanceM: calibrator.distanceM, ppi: calibrator.ppi }
      : null;
    return getOptotypeSize(logmar, calib);
  },

  _buildChart() {
    const partIndex = clamp(this._currentStep(), 0, PARTS.length - 1);
    const ROWS = PARTS[partIndex];
    const rows = this._partRows[partIndex] = ROWS.map((r) => pickLetters(r.count));

    const rowSizes = ROWS.map((r) => ({
      px: this._pxSize(r.logmar),
      snellen: r.snellen,
      decimal: r.decimal,
      count: r.count,
      marker: r.marker || null,
    }));

    // Chiều cao viewBox: mỗi hàng = px optotype; khoảng dọc = 1.0H của hàng
    // nhỏ hơn bên dưới (hàng cuối chừa nửa chiều cao).
    let vbH = 0;
    for (let i = 0; i < rowSizes.length; i++) {
      const px = rowSizes[i].px;
      vbH += px + (i < rowSizes.length - 1 ? rowSizes[i + 1].px : px * 0.5);
    }
    vbH = Math.max(vbH, 400);

    const parts = [];
    // width/height pixel tuyệt đối: 1 đơn vị viewBox = 1 CSS px.
    parts.push(`<svg class="snellen-chart va-chart-pyramid" viewBox="0 0 ${VB_W} ${num(vbH)}" width="${VB_W}" height="${num(vbH)}" xmlns="http://www.w3.org/2000/svg">`);

    let yCursor = 0;
    for (let i = 0; i < rowSizes.length; i++) {
      const { px, snellen, decimal, count, marker } = rowSizes[i];
      const scale = px / 500; // drthe viewBox 500×500
      const gap = (i < rowSizes.length - 1) ? rowSizes[i + 1].px : px * 0.5;

      if (marker) {
        const my = yCursor + px * 0.5;
        const color = marker === 'red' ? '#e53935' : '#1e88e5';
        parts.push(`<line x1="${LABEL_X - MARKER_LEN}" y1="${num(my)}" x2="${LABEL_X + MARKER_INNER}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
        parts.push(`<line x1="${DECIMAL_X - MARKER_INNER}" y1="${num(my)}" x2="${DECIMAL_X + MARKER_LEN}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
      }

      const labelSize = Math.max(px * 0.3, 12);
      parts.push(`<text x="${LABEL_X}" y="${num(yCursor + px * 0.5)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" dominant-baseline="middle">${snellen}</text>`);
      parts.push(`<text x="${DECIMAL_X}" y="${num(yCursor + px * 0.5)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" text-anchor="end" dominant-baseline="middle">${decimal}</text>`);

      // spacing = px (optotype) + px (gap) = 2·px → gap đúng 1 chiều rộng chữ.
      const spacing = px * 2;
      const totalW = count * spacing - px;
      const startX = (VB_W - totalW) / 2;
      const letters = rows[i];

      for (let j = 0; j < count; j++) {
        const lx = startX + j * spacing;
        const path = this._paths[`sloan/${letters[j]}`] || '';
        if (path) {
          parts.push(`<g class="va-optotype-glyph" transform="translate(${num(lx)}, ${num(yCursor)}) scale(${num(scale)})">${path}</g>`);
        }
      }
      yCursor += px + gap;
    }
    parts.push('</svg>');
    return parts.join('');
  },

  _distanceLabel() {
    const cal = window.__calibrator;
    const distanceM = (cal && cal.distanceM) || 4;
    return `${num(distanceM)} m`;
  },

  _buildHud(partIndex) {
    const rows = PARTS[partIndex] || PARTS[0];
    const item = (label, value, test) => `
      <div class="va-hud-item">
        <span class="va-hud-label">${label}</span>
        <strong class="va-hud-value"${test ? ` data-test="${test}"` : ''}>${value}</strong>
      </div>`;
    return `
      <div class="va-chart-hud" data-test="va-chart-hud" role="status" aria-label="Thông số bảng Snellen">
        <div class="va-hud-group va-hud-primary">
          ${item('Phần', `${partIndex + 1}/${PARTS.length}`, 'va-hud-row')}
          ${item('Cỡ', `${rows[0].snellen} → ${rows[rows.length - 1].snellen}`, 'va-hud-range')}
        </div>
        <span class="va-hud-sep" aria-hidden="true"></span>
        <div class="va-hud-group va-hud-meta">
          ${item('Khoảng cách', this._distanceLabel(), 'va-hud-distance')}
          ${item('Bộ thị tiêu', 'Chữ (Sloan)', 'va-hud-optotype')}
          ${item('Kiểu', 'Snellen 2 phần', 'va-hud-mode')}
        </div>
      </div>
    `;
  },

  _buildToolbar() {
    return `
      <div class="va-chart-toolbar snellen-toolbar"
        data-test="va-chart-toolbar" role="toolbar" aria-label="Điều khiển bảng Snellen">
        <button type="button" class="va-toolbar-btn" data-action="prev" title="Phần trước (◀)">◀ Phần trước</button>
        <button type="button" class="va-toolbar-btn" data-action="shuffle" title="Đảo ký tự (Phím cách)">🔀 Đảo ký tự</button>
        <button type="button" class="va-toolbar-btn" data-action="next" title="Phần sau (▶)">Phần sau ▶</button>
      </div>
    `;
  },

  /**
   * Cảnh báo khi bảng vượt vùng hiển thị. KHÔNG thu nhỏ SVG: kích thước góc
   * đã hiệu chuẩn phải được bảo toàn tuyệt đối; người đo được hướng dẫn cuộn.
   */
  _refreshWarning() {
    const warn = document.querySelector('[data-test="va-chart-warning"]');
    if (!warn) return;
    const stage = document.querySelector('[data-test="va-chart-stage"]');
    const svg = stage && stage.querySelector('svg');
    if (!stage || !svg) return;

    const availW = Math.max(1, stage.clientWidth);
    const availH = Math.max(1, stage.clientHeight);
    const chartW = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
    const chartH = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
    const overflowW = chartW > availW + 0.5;
    const overflowH = chartH > availH + 0.5;

    if (overflowW || overflowH) {
      warn.dataset.overflow = overflowW && overflowH ? 'both' : (overflowW ? 'width' : 'height');
      warn.dataset.tone = 'warn';
      warn.textContent = `CẢNH BÁO: bảng Snellen ${Math.round(chartW)}×${Math.round(chartH)} px vượt khung `
        + `${Math.round(availW)}×${Math.round(availH)} px. Đang hiển thị ĐÚNG kích thước thật theo hiệu chuẩn `
        + '(không thu nhỏ ký tự). Vuốt ngang hoặc kéo thanh cuộn để xem hết hàng/kim tự tháp; '
        + 'dùng nút ◀ ▶ để đổi 2 phần. KHÔNG đo khi ký tự bị cắt.';
      warn.hidden = false;
    } else {
      warn.dataset.overflow = '';
      warn.textContent = '';
      warn.hidden = true;
    }
  },

  async render(index = 0) {
    const p = this._renderNow(index);
    const tracked = p.catch(() => {}).then(() => {
      if (this._renderPromise === tracked) this._renderPromise = null;
    });
    this._renderPromise = tracked;
    return p;
  },

  /** RemoteHost dùng để chờ render xong trước khi force-publish mirror. */
  whenSettled() {
    return this._renderPromise || Promise.resolve();
  },

  async _renderNow(index) {
    const token = ++this._renderToken;
    const step = clamp(Number(index) || 0, 0, PARTS.length - 1);
    this._setStep(step);

    this._paths = this._paths || {};
    await Promise.all(SLOAN_LETTERS.map(async (ch) => {
      const key = `sloan/${ch}`;
      if (this._paths[key] === undefined) this._paths[key] = await loadOptotype('sloan', ch);
    }));
    if (token !== this._renderToken) return;

    const chartHtml = this._buildChart();
    const board = document.getElementById('display-board');
    if (!board) return;

    board.classList.add('va-chart-active', 'snellen-chart-active');
    board.innerHTML = `
      <div class="va-chart-root">
        ${this._buildHud(step)}
        <div class="va-chart-warning" data-test="va-chart-warning" role="alert" hidden></div>
        <div class="va-chart-stage" data-test="va-chart-stage">${chartHtml}</div>
        ${this._buildToolbar()}
      </div>`;

    const marker = `${this.id}#${token}`;
    board.dataset.vaRender = marker;
    this._wireInput();
    this._refreshWarning();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        const b = document.getElementById('display-board');
        if (b && b.dataset.vaRender === marker) this._refreshWarning();
      });
    }
    this._mirrorActive = true;
    this._notifyMirror();
  },

  _wireInput() {
    const board = document.getElementById('display-board');
    if (!board) return;

    const stage = board.querySelector('.va-chart-stage');
    if (stage && !stage.dataset.snellenWired) {
      stage.dataset.snellenWired = '1';

      // Bấm nền trống không chuyển phần; bấm ký tự vẫn nổi lên UniversalInput.
      stage.addEventListener('mousedown', (e) => {
        const t = e.target;
        const onGlyph = !!(t && typeof t.closest === 'function' && t.closest('.va-optotype-glyph'));
        if (!onGlyph) e.stopPropagation();
      });

      // Khi bảng tràn khung, ưu tiên cuộn ngang/dọc thay vì để UniversalInput
      // biến thao tác vuốt/lăn chuột thành NEXT/PREV (mất khả năng xem hết bảng).
      const scrollable = () => stage.scrollWidth > stage.clientWidth + 1
        || stage.scrollHeight > stage.clientHeight + 1;
      let touchX = 0;
      let touchY = 0;
      stage.addEventListener('touchstart', (e) => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        touchX = t.clientX;
        touchY = t.clientY;
      }, { passive: true });
      stage.addEventListener('touchmove', (e) => {
        if (!scrollable()) return;
        const t = e.touches && e.touches[0];
        if (!t) return;
        if (Math.abs(t.clientX - touchX) > Math.abs(t.clientY - touchY)) e.stopPropagation();
      }, { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (!scrollable()) return;
        const t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - touchX;
        const dy = t.clientY - touchY;
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) e.stopPropagation();
      }, { passive: true });
      stage.addEventListener('wheel', (e) => {
        if (scrollable()) e.stopPropagation();
      }, { passive: true });
    }

    if (this._delegatesBound) return;
    this._delegatesBound = true;

    window.addEventListener('resize', () => {
      if (this._isActive()) this._refreshWarning();
    });

    board.addEventListener('click', (e) => {
      if (!this._isActive()) return;
      const btn = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('.snellen-toolbar .va-toolbar-btn[data-action]')
        : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof btn.blur === 'function') btn.blur();
      const action = btn.dataset.action;
      if (action === 'shuffle') {
        this.randomize();
        return;
      }
      const delta = action === 'next' ? 1 : -1;
      const next = clamp(this._currentStep() + delta, 0, PARTS.length - 1);
      if (next === this._currentStep()) return;
      this.render(next);
    });

    // Space khi focus còn trên nút toolbar: đảo chữ thay vì kích lại nút.
    board.addEventListener('keydown', (e) => {
      if (!this._isActive()) return;
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      const t = e.target;
      if (!t || typeof t.closest !== 'function' || !t.closest('.snellen-toolbar')) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof t.blur === 'function') t.blur();
      this.randomize();
    });
  },

  /** Đảo ký tự, giữ nguyên phần hiện tại. */
  randomize() {
    this._partRows = PARTS.map((part) => part.map((r) => pickLetters(r.count)));
    return this.render(this._currentStep());
  },

  // ------------------------------------------------------------
  //  Remote v2.1.x — mirror & lệnh từ điện thoại (không PHI)
  // ------------------------------------------------------------

  /** Trạng thái công khai cho Remote — KHÔNG chứa PHI, < 2KB. */
  getMirrorState() {
    const partIndex = clamp(this._currentStep(), 0, PARTS.length - 1);
    const rows = PARTS[partIndex] || PARTS[0];
    return {
      testId: this.id,
      label: this.label,
      vaGroup: 'far',
      vaGroupLabel: 'Xa',
      optotype: 'sloan',
      optotypeLabel: 'Chữ (Sloan)',
      layout: 'pyramid',
      layoutLabel: 'Snellen 2 phần',
      rowIndex: partIndex,
      rowTotal: PARTS.length,
      rowLogmar: rows[0].logmar,
      levelIndex: partIndex,
      levelTotal: PARTS.length,
      eye: this._eye,
      lens: this._lens,
    };
  },

  /**
   * Thực thi lệnh Remote cho bảng Snellen.
   * @param {{type:string, payload?:Object}} cmd
   * @returns {{ok:boolean, message?:string}}
   */
  handleRemoteCommand(cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};

    switch (type) {
      case 'NEXT':
      case 'PREV': {
        const delta = type === 'NEXT' ? 1 : -1;
        const cur = this._currentStep();
        const next = clamp(cur + delta, 0, PARTS.length - 1);
        if (next === cur) {
          return { ok: false, message: type === 'NEXT' ? 'Đã ở phần cuối' : 'Đã ở phần đầu' };
        }
        this.render(next);
        return { ok: true, message: `Phần ${next + 1}/${PARTS.length}` };
      }
      case 'SHUFFLE':
        this.randomize();
        return { ok: true, message: 'Đã đảo ký tự' };
      case 'SET_OPTOTYPE':
        // Snellen chỉ dùng bộ Sloan: vẫn trả ok để nút "Đổi bảng" trên điện
        // thoại không kẹt, nhưng không đổi sang bộ thị tiêu khác.
        return { ok: true, message: 'Snellen dùng bộ Sloan' };
      case 'SET_EYE': {
        const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
        if (!eye) return { ok: false, message: 'Mắt không hợp lệ' };
        this._eye = eye;
        this._notifyMirror();
        return { ok: true, message: `Đã đổi mắt ${eye}` };
      }
      case 'SET_LENS': {
        const lens = ['UCVA', 'BCVA', 'Kính lỗ'].includes(payload.lens) ? payload.lens : null;
        if (!lens) return { ok: false, message: 'Tình trạng kính không hợp lệ' };
        this._lens = lens;
        this._notifyMirror();
        return { ok: true, message: `Đã đổi kính ${lens}` };
      }
      default:
        return { ok: false, message: 'Lệnh không hỗ trợ' };
    }
  },

  _notifyMirror() {
    if (!this._mirrorActive || !this._isActive()) return;
    try {
      if (typeof window !== 'undefined' && window.__remoteHost
          && typeof window.__remoteHost.publishMirror === 'function') {
        window.__remoteHost.publishMirror(this.getMirrorState());
      }
    } catch (e) { /* Remote là tuỳ chọn — không được phá luồng khám */ }
  },

  /** Reset trạng thái khi sang phiên mới. */
  reset() {
    this._partRows = PARTS.map((part) => part.map((r) => pickLetters(r.count)));
    this._partIndex = 0;
    this._eye = 'OD';
    this._lens = 'UCVA';
    this._setStep(0);
  },

  cleanup() {
    this._renderToken++;
    this._mirrorActive = false;
    const board = document.getElementById('display-board');
    if (board) board.classList.remove('va-chart-active', 'snellen-chart-active');
  },
};

export default snellenChart;
export { snellenChart, ALL_ROWS, PARTS, SLOAN_LETTERS };
