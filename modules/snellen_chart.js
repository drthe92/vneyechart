/**
 * snellen_chart.js — Snellen Pyramid Chart (Sloan optotypes from drthe)
 * ==========================================================================
 * Module id: 'far-vision-snellen' (giữ nguyên testId cho lịch sử EMR/Dashboard)
 *
 * Yêu cầu thiết kế:
 *   1. Optotype lấy từ generated/drthe_optotype/sloan (SVG 500×500).
 *   2. Hiển thị đầy đủ các hàng 20/200 → 20/10, chia MẶC ĐỊNH 3 trang cố
 *      định; chuyển trang bằng chuột/phím (UniversalInput) hoặc toolbar.
 *   3. Vạch đánh dấu 20/70 (cam), 20/40 (đỏ), 20/20 (xanh) là gạch chân
 *      NGẮN dưới số nhãn hai bên — KHÔNG bao giờ cắt ngang optotype.
 *   4. Số lượng optotype mỗi hàng ≤ 5; màn hẹp được rút bớt số chữ/hàng
 *      (kèm cảnh báo gọn), TUYỆT ĐỐI không cuộn ngang.
 *   5. Khoảng cách giữa hai optotype = đúng một chiều rộng optotype.
 *   6. KÍCH THƯỚC TUYỆT ĐỐI theo hiệu chuẩn: 1 đơn vị viewBox = 1 CSS px,
 *      KHÔNG co nhỏ optotype. Bề rộng viewBox vừa khít nội dung thực
 *      (maxRowGlyphsW + 2·labelColW) nên không tràn ngang.
 *   7. Khoảng dọc kim tự tháp = 1.0H của hàng nhỏ hơn bên dưới (v4 #26).
 *   8. Mặc định 3 trang CỐ ĐỊNH; chỉ tách thêm trang (fallback động) khi
 *      một trang vẫn cao hơn vùng hiển thị thực của stage.
 */

import { getOptotypeSize } from '../js/calibration.js';
import { loadOptotype } from './drthe_optotype_loader.js';
import { renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

// 10 chữ cái Sloan chuẩn (khớp với file trong generated/drthe_optotype/sloan)
const SLOAN_LETTERS = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z'];

// Đầy đủ các hàng 20/200 → 20/10. Mỗi hàng ≤ 5 optotype.
const ALL_ROWS = [
  { snellen: '20/200', logmar: 1.00, count: 1, decimal: '0.10' },
  { snellen: '20/100', logmar: 0.70, count: 2, decimal: '0.20' },
  { snellen: '20/70', logmar: 0.54, count: 3, decimal: '0.29', marker: 'orange' },
  { snellen: '20/50', logmar: 0.40, count: 4, decimal: '0.40' },
  { snellen: '20/40', logmar: 0.30, count: 5, decimal: '0.50', marker: 'red' },
  { snellen: '20/32', logmar: 0.204, count: 5, decimal: '0.625' },
  { snellen: '20/25', logmar: 0.097, count: 5, decimal: '0.80' },
  { snellen: '20/20', logmar: 0.00, count: 5, decimal: '1.00', marker: 'blue' },
  { snellen: '20/16', logmar: -0.097, count: 5, decimal: '1.25' },
  { snellen: '20/13', logmar: -0.187, count: 5, decimal: '1.54' },
  { snellen: '20/10', logmar: -0.301, count: 5, decimal: '2.00' },
];

// 3 trang CỐ ĐỊNH mặc định (v2 Mục 6): mỗi trang vừa laptop 768p lẫn
// điện thoại 390×844 ở 4 m. Chỉ tách thêm trang khi vượt chiều cao stage.
const PARTS = [
  ALL_ROWS.slice(0, 2),  // 20/200 → 20/100
  ALL_ROWS.slice(2, 5),  // 20/70 → 20/40
  ALL_ROWS.slice(5),     // 20/32 → 20/10
];

const LABEL_PAD = 6;        // lề ngoài của cột nhãn
const LABEL_CHAR_W = 0.6;   // bề rộng 1 ký tự nhãn theo font-size (ước lượng)
const LABEL_MIN = 9;
const LABEL_MAX = 18;
const MARKER_W = 3;         // độ dày gạch chân
const MARKER_COLORS = { orange: '#ea580c', red: '#e53935', blue: '#1e88e5' };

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

/**
 * Hệ số scale của optotype phải giữ đủ chữ số (6 lần): làm tròn 2 chữ số
 * (vd 0.055 → 0.05) làm chữ lệch tới ~10% cỡ góc hiệu chuẩn và khoảng dọc
 * 1.0H không còn khớp chiều cao hàng dưới (v4 #26).
 */
function numScale(v) {
  return Number(v.toFixed(6));
}

const snellenChart = {
  id: 'far-vision-snellen',
  label: 'Snellen',
  // Số bước = số trang hiện hành; đồng bộ lại theo kích thước stage mỗi lần
  // render (mặc định 3 trang cố định, fallback động 4+ trang).
  steps: PARTS.map((_, i) => i),
  _pages: PARTS.map((part) => part.slice()),
  _pageInfo: null,
  _rowLetters: {},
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
    this._partIndex = clamp(Number(index) || 0, 0, this._pages.length - 1);
    if (window.__state && this._isActive()) window.__state.stepIndex = this._partIndex;
  },

  _pxSize(logmar) {
    const calibrator = window.__calibrator;
    const calib = calibrator && calibrator.ppi > 0
      ? { distanceM: calibrator.distanceM, ppi: calibrator.ppi }
      : null;
    return getOptotypeSize(logmar, calib);
  },

  /** Bề rộng viewBox của 1 optotype = px (drthe viewBox 500×500 vuông). */
  _glyphWidth(px) {
    return px;
  },

  /** Sinh chữ cho MỌI hàng một lần; trang chỉ cắt bớt số chữ khi màn hẹp. */
  _generateLetters() {
    this._rowLetters = {};
    ALL_ROWS.forEach((r) => { this._rowLetters[r.snellen] = pickLetters(r.count); });
  },

  _lettersFor(row) {
    if (!this._rowLetters[row.snellen]) this._rowLetters[row.snellen] = pickLetters(row.count);
    return this._rowLetters[row.snellen];
  },

  /**
   * Đo vùng hiển thị thực. Ưu tiên stage đang có (cùng board nên kích thước
   * chính xác); nếu chưa có thì suy ra từ #display-board.
   */
  _measureStage() {
    const stage = document.querySelector('[data-test="va-chart-stage"]');
    if (stage && stage.clientWidth > 0 && stage.clientHeight > 0) {
      return { w: stage.clientWidth, h: stage.clientHeight };
    }
    const board = document.getElementById('display-board');
    if (!board) return { w: 0, h: 0 };
    const cs = getComputedStyle(board);
    return {
      w: board.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0),
      h: board.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - 160,
    };
  },

  _rowsMeta(rows) {
    return rows.map((r) => ({ ...r, px: this._pxSize(r.logmar) }));
  },

  /**
   * Cột nhãn vừa khít nội dung: cỡ chữ theo optotype nhưng có trần, và tự
   * thu thêm khi màn quá hẹp để optotype 20/200 vẫn nằm trọn trong khung.
   */
  _labelMetrics(rowsMeta, availW) {
    const widestChars = rowsMeta.reduce((m, r) => Math.max(m, r.snellen.length, r.decimal.length), 0);
    const maxPx = Math.max(...rowsMeta.map((r) => r.px));
    let size = clamp(maxPx * 0.22, LABEL_MIN, LABEL_MAX);
    if (availW > 0 && widestChars > 0) {
      const maxColW = Math.max(1, (availW - 2 - maxPx) / 2);
      const fit = (maxColW - LABEL_PAD * 2) / (widestChars * LABEL_CHAR_W);
      if (fit > 0) size = Math.min(size, fit);
    }
    size = Math.max(LABEL_MIN, size);
    return {
      size,
      colW: widestChars * size * LABEL_CHAR_W + LABEL_PAD * 2,
    };
  },

  _rowWidth(n, px) {
    // spacing = px (optotype) + px (gap) = 2·px → (2n − 1)·px.
    return n * 2 * px - px;
  },

  /** Rút n từ count xuống tối thiểu 1 cho đến khi hàng vừa bề rộng glyph. */
  _fitCounts(rowsMeta, glyphAvailW) {
    const counts = [];
    const widths = [];
    rowsMeta.forEach((r) => {
      let n = r.count;
      while (n > 1 && this._rowWidth(n, r.px) > glyphAvailW + 0.5) n--;
      counts.push(n);
      widths.push(this._rowWidth(n, r.px));
    });
    return { counts, widths };
  },

  /** Tính toàn bộ số đo 1 trang (bề rộng vừa khít + số chữ hiển thị). */
  _layoutPage(pageRows, availW) {
    const rowsMeta = this._rowsMeta(pageRows);
    let label = this._labelMetrics(rowsMeta, availW);
    const maxPx = Math.max(...rowsMeta.map((r) => r.px));
    // Màn cực hẹp: nếu cả 1 optotype + 2 cột nhãn tối thiểu vẫn không vừa thì
    // ẩn nhãn (HUD vẫn ghi cỡ) để TUYỆT ĐỐI không phát sinh cuộn ngang.
    let labelsHidden = false;
    if (availW > 0 && maxPx + 2 * label.colW > availW) {
      labelsHidden = true;
      label = { size: 0, colW: 0 };
    }
    const glyphAvailW = Math.max(1, (availW > 0 ? availW : 2000) - 2 * label.colW);
    const { counts, widths } = this._fitCounts(rowsMeta, glyphAvailW);
    const maxRowW = Math.max(...widths);
    const vbH = this._pageHeight(rowsMeta);
    const narrowed = rowsMeta
      .map((r, i) => (counts[i] < r.count ? { snellen: r.snellen, n: counts[i], full: r.count } : null))
      .filter(Boolean);
    return {
      rows: pageRows,
      rowsMeta,
      counts,
      widths,
      maxRowW,
      labelSize: label.size,
      labelColW: label.colW,
      labelsHidden,
      vbW: maxRowW + 2 * label.colW,
      vbH,
      narrowed,
    };
  },

  _pageHeight(rowsMeta) {
    // Mỗi hàng = px optotype; khoảng dọc = 1.0H của hàng nhỏ hơn bên dưới
    // (hàng cuối chừa nửa chiều cao).
    let vbH = 0;
    for (let i = 0; i < rowsMeta.length; i++) {
      const px = rowsMeta[i].px;
      vbH += px + (i < rowsMeta.length - 1 ? rowsMeta[i + 1].px : px * 0.5);
    }
    return vbH;
  },

  /**
   * Trang mặc định 3 trang cố định; chỉ tách thêm trang khi chiều cao thực
   * của một trang vượt availH (fallback động, mỗi hàng thành 1 trang).
   */
  _computePages(availH) {
    const pages = [];
    PARTS.forEach((part) => {
      const h = this._pageHeight(this._rowsMeta(part));
      if (availH > 0 && h > availH - 1 && part.length > 1) {
        part.forEach((r) => pages.push([r]));
      } else {
        pages.push(part.slice());
      }
    });
    return pages;
  },

  _pagesEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((page, i) => page.length === b[i].length
      && page.every((r, j) => r.snellen === b[i][j].snellen));
  },

  /** Page index giữ nguyên hàng đang xem sau khi số trang thay đổi. */
  _resolvePageIndex(pages, anchorSnellen, fallback) {
    if (anchorSnellen) {
      const idx = pages.findIndex((p) => p.some((r) => r.snellen === anchorSnellen));
      if (idx >= 0) return idx;
    }
    return clamp(fallback, 0, pages.length - 1);
  },

  /** Đồng bộ steps + window.__state.steps theo số trang hiện hành. */
  _syncSteps() {
    const n = this._pages.length;
    if (this.steps.length !== n) {
      this.steps.length = 0;
      for (let i = 0; i < n; i++) this.steps.push(i);
    }
    if (window.__state && this._isActive()) {
      window.__state.steps = this.steps;
      if (window.__state.stepIndex >= n) window.__state.stepIndex = n - 1;
    }
    this._partIndex = clamp(this._partIndex, 0, n - 1);
  },

  _buildChart(info) {
    const { rowsMeta, counts, widths, maxRowW, labelSize, labelColW, labelsHidden, vbW, vbH } = info;
    const parts = [];
    // width/height pixel tuyệt đối: 1 đơn vị viewBox = 1 CSS px.
    parts.push(`<svg class="snellen-chart va-chart-pyramid" viewBox="0 0 ${num(vbW)} ${num(vbH)}" width="${num(vbW)}" height="${num(vbH)}" xmlns="http://www.w3.org/2000/svg">`);

    const labelX = LABEL_PAD;
    const decimalX = vbW - LABEL_PAD;
    const textW = (text) => text.length * labelSize * LABEL_CHAR_W;
    let yCursor = 0;
    for (let i = 0; i < rowsMeta.length; i++) {
      const { px, snellen, decimal, marker } = rowsMeta[i];
      const count = counts[i];
      const rowW = widths[i];
      const scale = px / 500; // drthe viewBox 500×500
      const gap = (i < rowsMeta.length - 1) ? rowsMeta[i + 1].px : px * 0.5;
      const centerY = yCursor + px * 0.5;

      if (!labelsHidden) {
        // Gạch chân NGẮN dưới số nhãn hai bên: nằm trọn dưới nhãn, tuyệt đối
        // không chạm chữ số hay optotype (y > y của text nhãn).
        if (marker) {
          const color = MARKER_COLORS[marker] || MARKER_COLORS.red;
          const my = centerY + labelSize * 0.65;
          const leftW = textW(snellen);
          const rightW = textW(decimal);
          parts.push(`<line x1="${num(labelX)}" y1="${num(my)}" x2="${num(labelX + leftW)}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
          parts.push(`<line x1="${num(decimalX - rightW)}" y1="${num(my)}" x2="${num(decimalX)}" y2="${num(my)}" stroke="${color}" stroke-width="${MARKER_W}" />`);
        }

        parts.push(`<text x="${num(labelX)}" y="${num(centerY)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" dominant-baseline="middle">${snellen}</text>`);
        parts.push(`<text x="${num(decimalX)}" y="${num(centerY)}" font-family="'Segoe UI',system-ui,sans-serif" font-size="${num(labelSize)}" fill="#999" text-anchor="end" dominant-baseline="middle">${decimal}</text>`);
      }

      // spacing = px (optotype) + px (gap) = 2·px → gap đúng 1 chiều rộng chữ.
      const spacing = px * 2;
      const startX = labelColW + (maxRowW - rowW) / 2;
      const letters = this._lettersFor(rowsMeta[i]);

      for (let j = 0; j < count; j++) {
        const lx = startX + j * spacing;
        const path = this._paths[`sloan/${letters[j]}`] || '';
        if (path) {
          parts.push(`<g class="va-optotype-glyph" transform="translate(${num(lx)}, ${num(yCursor)}) scale(${numScale(scale)})">${path}</g>`);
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
    const pages = this._pages.length ? this._pages : PARTS;
    const rows = pages[partIndex] || pages[0];
    const item = (label, value, test) => `
      <div class="va-hud-item">
        <span class="va-hud-label">${label}</span>
        <strong class="va-hud-value"${test ? ` data-test="${test}"` : ''}>${value}</strong>
      </div>`;
    return `
      <div class="vt-hud vt-hud--top va-chart-hud" data-test="va-chart-hud" role="status" aria-label="Thông số bảng Snellen">
        <div class="va-hud-group va-hud-primary">
          ${item('Phần', `${partIndex + 1}/${pages.length}`, 'va-hud-row')}
          ${item('Cỡ', `${rows[0].snellen} → ${rows[rows.length - 1].snellen}`, 'va-hud-range')}
        </div>
        <span class="va-hud-sep" aria-hidden="true"></span>
        <div class="va-hud-group va-hud-meta">
          ${item('Khoảng cách', this._distanceLabel(), 'va-hud-distance')}
          ${item('Bộ thị tiêu', 'Chữ (Sloan)', 'va-hud-optotype')}
          ${item('Kiểu', `Snellen ${pages.length} phần`, 'va-hud-mode')}
        </div>
      </div>
    `;
  },

  _buildToolbar() {
    return `
      <div class="va-chart-toolbar snellen-toolbar vt-hud-bottom vt-hud-bottom--row"
        data-test="va-chart-toolbar" role="toolbar" aria-label="Điều khiển bảng Snellen">
        <button type="button" class="va-toolbar-btn" data-action="prev" title="Phần trước (◀)">◀ Phần trước</button>
        <button type="button" class="va-toolbar-btn" data-action="shuffle" title="Đảo ký tự (Phím cách)">🔀 Đảo ký tự</button>
        <button type="button" class="va-toolbar-btn" data-action="next" title="Phần sau (▶)">Phần sau ▶</button>
        <span class="va-hud-hint">Trái/phải chuyển phần · cách đảo chữ</span>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.overview, label: '📖 Tài liệu', testId: 'va-chart-doc-link' })}
      </div>
    `;
  },

  /**
   * Cảnh báo gọn (pill .vt-hud__warning) khi màn hẹp phải rút bớt số chữ/hàng
   * hoặc khi trang vẫn vượt khung. KHÔNG thu nhỏ optotype.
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
    const narrowed = (this._pageInfo && this._pageInfo.narrowed) || [];
    const messages = [];

    if (narrowed.length) {
      const detail = narrowed.map((r) => `${r.snellen} còn ${r.n}/${r.full}`).join(', ');
      messages.push(`Màn hẹp: đã rút bớt số chữ/hàng (${detail}) — giữ đúng kích thước góc hiệu chuẩn.`);
    }
    if (this._pageInfo && this._pageInfo.labelsHidden) {
      messages.push('Màn hẹp: đã ẩn nhãn hai bên để bảng không cuộn ngang — cỡ đọc trên HUD.');
    }
    if (overflowH) {
      messages.push(`Trang cao hơn khung đo (${Math.round(chartH)}/${Math.round(availH)} px) — cuộn DỌC để xem hết, không thu nhỏ ký tự.`);
    }
    if (overflowW) {
      // Chỉ xảy ra khi màn quá hẹp cho cả 1 optotype + nhãn; không cho cuộn ngang.
      messages.push(`Bề rộng bảng ${Math.round(chartW)}px vượt khung ${Math.round(availW)}px — dùng màn hình rộng hơn.`);
    }

    warn.dataset.overflow = overflowW && overflowH ? 'both' : (overflowW ? 'width' : (overflowH ? 'height' : ''));
    warn.dataset.tone = 'warn';
    warn.textContent = messages.join(' ');
    warn.hidden = messages.length === 0;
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
    this._paths = this._paths || {};
    await Promise.all(SLOAN_LETTERS.map(async (ch) => {
      const key = `sloan/${ch}`;
      if (this._paths[key] === undefined) this._paths[key] = await loadOptotype('sloan', ch);
    }));
    if (token !== this._renderToken) return;

    const board = document.getElementById('display-board');
    if (!board) return;

    let requested = clamp(Number(index) || 0, 0, this._pages.length - 1);
    let anchor = this._pages[requested] && this._pages[requested][0].snellen;
    let prevSignature = '';

    // Tối đa 3 lượt: lượt đầu dùng số đo stage hiện có; sau khi gắn DOM, đo
    // lại vùng thực (mở lần đầu từ menu chưa có stage) và tách trang nếu cần.
    for (let attempt = 0; attempt < 3; attempt++) {
      const measured = this._measureStage();
      this._pages = this._computePages(measured.h);
      const step = this._resolvePageIndex(this._pages, anchor, requested);
      const info = this._layoutPage(this._pages[step], measured.w);
      this._pageInfo = info;
      this._syncSteps();
      this._setStep(step);
      const signature = `${this._pages.length}:${step}:${num(info.vbW)}x${num(info.vbH)}`;

      const chartHtml = this._buildChart(info);
      board.classList.add('va-chart-active', 'snellen-chart-active');
      board.innerHTML = `
        <div class="va-chart-root">
          ${this._buildHud(step)}
          <div class="va-chart-warning vt-hud__warning" data-test="va-chart-warning" role="alert" hidden></div>
          <div class="va-chart-stage" data-test="va-chart-stage">${chartHtml}</div>
          ${this._buildToolbar()}
        </div>`;

      const marker = `${this.id}#${token}`;
      board.dataset.vaRender = marker;
      this._wireInput();
      this._refreshWarning();

      // Đo lại vùng thực sau khi browser layout xong.
      const stage = board.querySelector('[data-test="va-chart-stage"]');
      const actualW = stage ? stage.clientWidth : measured.w;
      const actualH = stage ? stage.clientHeight : measured.h;
      const pagesNow = this._computePages(actualH);
      const stepNow = this._resolvePageIndex(pagesNow, anchor, step);
      const infoNow = this._layoutPage(pagesNow[stepNow], actualW);
      const signatureNow = `${pagesNow.length}:${stepNow}:${num(infoNow.vbW)}x${num(infoNow.vbH)}`;

      if (signatureNow === signature && actualW === measured.w) break;
      if (signatureNow === prevSignature) break;
      prevSignature = signature;
      requested = stepNow;
      anchor = pagesNow[stepNow] && pagesNow[stepNow][0].snellen;
      if (typeof requestAnimationFrame === 'function') {
        await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      }
      if (token !== this._renderToken) return;
      board.classList.remove('snellen-chart-active');
    }

    if (typeof requestAnimationFrame === 'function') {
      const marker = board.dataset.vaRender;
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

      // Bấm nền trống hoặc ký tự đều nổi lên UniversalInput để chuyển phần
      // (giống ETDRS); không chặn mousedown ở stage.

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
      if (!this._isActive()) return;
      // Đổi cửa sổ: số trang fallback (theo chiều cao) và số chữ/hàng (theo
      // bề rộng) đều phải tính lại → render lại trang hiện hành.
      window.clearTimeout(this._resizeTimer);
      this._resizeTimer = window.setTimeout(() => {
        if (this._isActive()) this.render(this._currentStep());
      }, 150);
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
      const next = clamp(this._currentStep() + delta, 0, this._pages.length - 1);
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
    this._generateLetters();
    return this.render(this._currentStep());
  },

  // ------------------------------------------------------------
  //  Remote v2.1.x — mirror & lệnh từ điện thoại (không PHI)
  // ------------------------------------------------------------

  /** Trạng thái công khai cho Remote — KHÔNG chứa PHI, < 2KB. */
  getMirrorState() {
    const pages = this._pages.length ? this._pages : PARTS;
    const partIndex = clamp(this._currentStep(), 0, pages.length - 1);
    const rows = pages[partIndex] || pages[0];
    return {
      testId: this.id,
      label: this.label,
      vaGroup: 'far',
      vaGroupLabel: 'Xa',
      optotype: 'sloan',
      optotypeLabel: 'Chữ (Sloan)',
      layout: 'pyramid',
      layoutLabel: `Snellen ${pages.length} phần`,
      rowIndex: partIndex,
      rowTotal: pages.length,
      rowLogmar: rows[0].logmar,
      levelIndex: partIndex,
      levelTotal: pages.length,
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
        const total = this._pages.length;
        const next = clamp(cur + delta, 0, total - 1);
        if (next === cur) {
          return { ok: false, message: type === 'NEXT' ? 'Đã ở phần cuối' : 'Đã ở phần đầu' };
        }
        this.render(next);
        return { ok: true, message: `Phần ${next + 1}/${total}` };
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
    this._generateLetters();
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

snellenChart._generateLetters();

export default snellenChart;
export { snellenChart, ALL_ROWS, PARTS, SLOAN_LETTERS };
