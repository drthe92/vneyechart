/**
 * etdrs_chart.js — ETDRS Chart (LogMAR) with Real Sloan Optotype Paths
 * ================================================================
 *
 * Sử dụng các ký tự Sloan thực tế từ đường dẫn
 *   generated/drthe_optotype/sloan/{C,D,H,K,N,O,R,S,V,Z}.svg
 * (viewBox 0 0 500 500, fill="#000000") thông qua drthe_optotype_loader.
 *
 * Chấm điểm theo từng chữ (letter-by-letter):
 *   LogMAR = 1.1 − 0.02 × (tổng số chữ đọc đúng, kể cả chữ đúng trên dòng dừng)
 *
 * Quy tắc dừng: sai 2 chữ trên một dòng 5 chữ → dòng đó là dòng dừng cuối cùng.
 *
 * Module id: 'far-vision-etdrs'
 */

import { getOptotypeSize } from '../js/calibration.js';
import { loadOptotype, DR_THE_VIEWBOX } from './drthe_optotype_loader.js';
import {
  renderNoSessionBanner,
  confirmDestructiveAction,
  setSaveButtonState,
} from '../js/ui_helpers.js';

const LOGMAR_LEVELS = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3];
const LETTERS_PER_ROW = 5;
// 10 ký tự Sloan chuẩn: C D H K N O R S V Z (bỏ T — không thuộc bộ Sloan 10 chữ)
const SLOAN_KEYS = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'V', 'Z'];

const EYE_LABELS = {
  OD: 'OD (Mắt phải)',
  OS: 'OS (Mắt trái)',
  OU: 'OU (Hai mắt)',
};

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pick5() { return shuffle([...SLOAN_KEYS]).slice(0, LETTERS_PER_ROW); }

const etdrsChart = {
  id: 'far-vision-etdrs',
  label: 'ETDRS',
  steps: LOGMAR_LEVELS,
  _letters: pick5(),
  _paths: {}, // cache path theo ký tự
  _renderToken: 0,
  _renderPromise: null, // promise render gần nhất (Remote chờ trước khi publish)

  // --- Trạng thái phiên chấm điểm ---
  _currentIndex: null,      // Dòng đang hiển thị
  _history: new Map(),      // index -> { correct, total, logmar }
  _correctCount: null,      // Số chữ đúng của dòng hiện tại (null = chưa chấm)
  _wrong: new Set(),        // Index các chữ bị chấm sai
  _total: LETTERS_PER_ROW,
  _stopReached: false,
  _saved: false,
  _selectedEye: 'OD',
  _lens: 'UCVA',
  _insufficientRow: false,
  _insufficientWidth: false,
  _tooTall: false,
  _demo: false,
  _loadError: false,

  async _ensurePaths(letters) {
    const missing = letters.filter((l) => !this._paths[l]);
    if (missing.length === 0) return;
    await Promise.all(missing.map(async (l) => {
      try {
        this._paths[l] = await loadOptotype('sloan', l);
      } catch (err) {
        this._paths[l] = '';
      }
    }));
  },

  _resetSession() {
    this._currentIndex = null;
    this._history.clear();
    this._correctCount = null;
    this._wrong.clear();
    this._stopReached = false;
    this._saved = false;
  },

  /** Ghi dòng trước vào lịch sử nếu bác sĩ chuyển dòng mà không chấm chữ nào. */
  _commitUnscoredPrevious() {
    const prev = this._currentIndex;
    if (prev === null) return;
    if (!this._history.has(prev)) {
      this._history.set(prev, {
        correct: this._total,
        total: this._total,
        logmar: this._currentLogMAR,
      });
    }
  },

  _calibrationInfo() {
    const calibrator = window.__calibrator;
    const calibrated = !!(calibrator && calibrator.ppi > 0);
    if (calibrated) {
      return { calibrated, calib: { distanceM: calibrator.distanceM, ppi: calibrator.ppi } };
    }
    // Demo chưa hiệu chuẩn: vẫn truyền khoảng cách Nhìn Xa đang cấu hình để
    // getOptotypeSize() không fallback 4m — cỡ chữ và bản ghi EMR phải cùng
    // một giá trị (ppi 0 → getOptotypeSize tự ước lượng PPI).
    const far = parseFloat(calibrator && calibrator.distanceFarM);
    const active = parseFloat(calibrator && calibrator.distanceM);
    const distanceM = (!isNaN(far) && far > 0)
      ? far
      : ((!isNaN(active) && active > 0) ? active : 4);
    return { calibrated, calib: { distanceM, ppi: 0 } };
  },

  render(index) {
    // Theo dõi promise render để Remote chỉ publish mirror SAU khi
    // _ensurePaths() + dựng hàng xong (tránh mirror rỗng rowIndex null).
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
    // Chống race: render() là async (fetch optotype). Nếu trong lúc chờ mà
    // người dùng đã chuyển bài test khác, kết quả cũ không được phép ghi đè
    // lên #display-board của bài mới.
    const token = ++this._renderToken;

    // Chuyển sang dòng nhỏ hơn → dòng trước coi như đọc đúng toàn bộ
    // (bác sĩ không chấm chữ sai). Đi ngược lên (PREV) thì giữ nguyên lịch sử.
    const prevIndex = this._currentIndex;
    const rowChanged = prevIndex !== null && index !== prevIndex;
    if (prevIndex !== null && index > prevIndex) {
      this._commitUnscoredPrevious();
    }

    const logmar = LOGMAR_LEVELS[index];
    if (logmar === undefined) return;

    // [UI 30/11] Mỗi lần chuyển hàng (xuống hoặc lên) đều đổi bộ 5 chữ và xóa
    // điểm chấm của hàng đang vào — không mang điểm/dấu sai của hàng cũ sang
    // hàng mới (chữ đã khác bộ nên điểm cũ không còn ý nghĩa).
    if (rowChanged) {
      this._letters = pick5();
      this._history.delete(index);
      this._correctCount = null;
      this._wrong.clear();
      this._lastScoredIndex = undefined;
      this._stopReached = false;
      this._saved = false;
    }

    const { calibrated, calib } = this._calibrationInfo();
    this._demo = !calibrated;
    const pxSize = getOptotypeSize(logmar, calib);

    // Khoảng cách THỰC TẾ đã dùng để tính cỡ chữ. Ghi lại để bản ghi EMR luôn
    // phản ánh đúng khoảng cách đã áp dụng, kể cả khi active distance bị
    // bài/game khác đổi sau lần render này. HUD không còn hiển thị dòng này.
    this._appliedDistanceM =
      (calib && parseFloat(calib.distanceM)) ||
      (typeof window !== 'undefined' && window.__calibrator && parseFloat(window.__calibrator.distanceM)) ||
      4;

    // Re-gắn listener resize nếu cleanup() trước đó đã gỡ (rời bài rồi quay lại).
    this._ensureResizeListener();

    // D2: lần đầu vào bài chưa có hàng nào → dựng khung + dòng trạng thái
    // trong lúc tải SVG, không để #display-board trắng.
    if (this._currentIndex === null) {
      const boardFirst = document.getElementById('display-board');
      if (boardFirst) {
        boardFirst.innerHTML = this._layout(
          '<p class="etdrs-loading" role="status">Đang chuẩn bị bảng thí lực ETDRS…</p>',
          LETTERS_PER_ROW,
          logmar,
          index,
          calibrated,
        );
      }
    }

    await this._ensurePaths(this._letters);
    if (token !== this._renderToken) return;

    this._currentLogMAR = logmar;
    this._currentIndex = index;
    this._loadError = this._letters.some((l) => !this._paths[l]);

    // Giữ điểm khi re-render cùng dòng (resize): ưu tiên trạng thái đang chấm,
    // sau đó tới lịch sử đã lưu của dòng.
    const prior = this._history.get(index);
    if (this._correctCount !== null && this._lastScoredIndex === index) {
      // giữ nguyên _correctCount/_wrong
    } else if (prior) {
      this._correctCount = Math.min(prior.correct, LETTERS_PER_ROW);
      this._wrong.clear();
      this._stopReached = (prior.total - prior.correct) >= 2;
    } else {
      this._correctCount = null;
      this._wrong.clear();
      this._stopReached = false;
    }

    // Khoảng cách giữa các ký tự = đúng chiều rộng mỗi ký tự (pxSize)
    const gap = pxSize;

    const board = document.getElementById('display-board');
    if (!board) return;

    // Hàm build hàng với n ký tự đầu tiên. Mỗi chữ có data-letter-index để
    // bác sĩ click trực tiếp chữ đọc SAI.
    const buildRow = (n) => {
      const row = [];
      row.push(`<div class="etdrs-row" style="gap:${gap}px">`);
      this._letters.slice(0, n).forEach((letter, i) => {
        const path = this._paths[letter] || '';
        const pressed = this._wrong.has(i) ? 'true' : 'false';
        row.push(`<svg data-letter-index="${i}" class="etdrs-letter" role="button" tabindex="0" aria-label="Chữ Sloan ${letter} — bấm nếu đọc sai" aria-pressed="${pressed}" viewBox="${DR_THE_VIEWBOX}" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg">${path}</svg>`);
      });
      row.push('</div>');
      return row.join('');
    };

    const errorPanel = this._errorHtml();

    const layout = (bodyHtml, total) => this._layout(bodyHtml, total, logmar, index, calibrated);

    // Render thử hàng đủ 5 chữ để đo bề rộng + chiều cao khả dụng.
    board.innerHTML = layout(buildRow(this._letters.length), this._letters.length);
    const chartArea = document.getElementById('etdrs-chart-area');
    const availW = (chartArea && chartArea.clientWidth) ? chartArea.clientWidth : board.clientWidth;
    const availH = (chartArea && chartArea.clientHeight) ? chartArea.clientHeight : 0;

    let n = this._letters.length;
    while (n > 1 && (n * pxSize + (n - 1) * gap) > availW) {
      n--;
    }
    // Màn hẹp: kiểm tra cả chiều cao — optotype không được cao hơn vùng vẽ.
    const tooTall = availH > 0 && pxSize > (availH - 4);
    // Tách 2 cờ để cảnh báo không nói câu vô lý "hiển thị 5/5 — không đủ
    // 5 chữ/dòng" khi đủ 5 chữ ngang nhưng tràn chiều cao.
    const insufficientWidth = n < LETTERS_PER_ROW;
    this._insufficientWidth = insufficientWidth;
    this._tooTall = tooTall;
    this._insufficientRow = insufficientWidth || tooTall;

    this._total = n;
    board.innerHTML = layout(this._loadError ? errorPanel : buildRow(n), n);
    this._wireScorePanel(n);

    if (this._insufficientRow) {
      this._applyDisplayWarning(n);
    }
    this._updateScoreUI();
  },

  /** Nội dung pill cảnh báo — 3 trường hợp, không nói "5/5 thiếu chữ" vô lý. */
  _warningMessage(n) {
    if (this._insufficientWidth && this._tooTall) {
      return `⚠️ Chỉ hiển thị ${n}/${LETTERS_PER_ROW} chữ — chiều cao vượt khung hiển thị`;
    }
    if (this._tooTall) return '⚠️ Chiều cao vượt khung hiển thị';
    return `⚠️ Chỉ hiển thị ${n}/${LETTERS_PER_ROW} chữ — EMR ghi “không đủ 5 chữ/dòng”`;
  },

  /** Ghi cảnh báo vào pill .vt-hud__warning trong #etdrs-hud. */
  _applyDisplayWarning(n) {
    const warn = document.getElementById('etdrs-warning');
    if (!warn) return;
    if (!this._insufficientRow) {
      warn.hidden = true;
      warn.textContent = '';
      return;
    }
    warn.hidden = false;
    warn.textContent = this._warningMessage(n);
  },

  /** Giá trị field EMR 'Lưu ý hiển thị' tương ứng trường hợp tràn ngang/dọc. */
  _displayNote() {
    if (this._insufficientWidth && this._tooTall) {
      return 'không đủ 5 chữ/dòng; chiều cao vượt khung hiển thị';
    }
    if (this._tooTall) return 'chiều cao vượt khung hiển thị';
    return 'không đủ 5 chữ/dòng';
  },

  /** HUD dải trên cùng — Khuôn A, mọi màu qua token --vt-*; chỉ hiển thị thông số. */
  _hudHtml(logmar, index, calibrated) {
    return `
      <div id="etdrs-hud" data-test="etdrs-hud" class="vt-hud etdrs-hud"
        role="group" aria-label="Thông số ETDRS">
        <h1 class="vt-hud__title etdrs-hud__title">ETDRS</h1>
        <div class="vt-hud__group">
          <span class="vt-hud__label etdrs-hud-label">LogMAR</span>
          <strong id="etdrs-logmar" class="etdrs-hud__metric">${logmar.toFixed(2)}</strong>
        </div>
        <span class="vt-hud__divider etdrs-hud-sep" aria-hidden="true"></span>
        <div class="vt-hud__group">
          <span class="vt-hud__label etdrs-hud-label">Hệ thập phân</span>
          <strong id="etdrs-decimal" class="etdrs-hud__metric">${Math.pow(10, -logmar).toFixed(2)}</strong>
        </div>
        <div class="vt-hud__meta etdrs-hud__meta">
          <span id="etdrs-row-indicator">Dòng ${index + 1}/${LOGMAR_LEVELS.length}</span>
          ${calibrated ? '' : '<span id="etdrs-calib-badge" data-test="etdrs-calib-badge" class="vt-hud__badge">Chưa hiệu chuẩn</span>'}
        </div>
        <p id="etdrs-warning" class="vt-hud__warning" role="status" data-test="etdrs-warning" hidden></p>
      </div>`;
  },

  /** Lỗi tải optotype: chữ + nút hành động (không chỉ đổi màu). */
  _errorHtml() {
    return `
      <div id="etdrs-chart-error" class="vt-banner vt-banner--danger" role="status"
        data-test="etdrs-chart-error">
        <span class="vt-banner__text">
          <strong>Không tải được hình optotype ETDRS (SVG).</strong>
          Vui lòng kiểm tra kết nối mạng/asset <code>generated/drthe_optotype/sloan</code> rồi thử lại.
          Không chấm điểm khi hình chưa hiển thị đầy đủ.
        </span>
        <span class="vt-banner__actions">
          <button type="button" class="vt-btn vt-btn--primary" data-test="etdrs-retry-btn">Thử lại</button>
        </span>
      </div>`;
  },

  /** Bảng điểm dưới vùng đo — chọn mắt + chọn kính + chấm điểm. */
  _scorePanelHtml(total) {
    const noSession = !window.__currentExam;
    const lensOption = (value, label) => `<option value="${value}"${this._lens === value ? ' selected' : ''}>${label}</option>`;
    const eyeBtn = (eye) => {
      const pressed = this._selectedEye === eye ? 'true' : 'false';
      return `<button type="button" data-eye="${eye}" data-test="etdrs-eye-${eye}"`
        + ` aria-pressed="${pressed}"${this._selectedEye === eye ? ' class="is-active"' : ''}>${eye}</button>`;
    };
    return `
      <div id="etdrs-score-panel" class="etdrs-panel">
        <div class="etdrs-panel__row">
          <div class="vt-segmented" id="etdrs-eye" role="group" aria-label="Chọn mắt đo">
            ${['OD', 'OS', 'OU'].map(eyeBtn).join('')}
          </div>
          <label class="etdrs-field" for="etdrs-lens">Tình trạng kính:
            <select id="etdrs-lens" class="vt-select">
              ${lensOption('UCVA', 'UCVA (không kính)')}
              ${lensOption('BCVA', 'BCVA (kính tối ưu)')}
              ${lensOption('Kính lỗ', 'Kính lỗ (pinhole)')}
            </select>
          </label>
          <a id="etdrs-doc-link" href="/docs/etdrs_va.html" target="_blank" rel="noopener"
            class="vt-btn vt-btn--ghost">📖 Tài liệu</a>
        </div>
        <p class="etdrs-panel__hint">Chấm dòng ngưỡng: bấm chữ đọc SAI, hoặc chọn số chữ đúng</p>
        <div class="etdrs-panel__controls">
          ${Array.from({ length: total + 1 }, (_, k) => `<button type="button" class="etdrs-score-btn" data-correct="${k}" aria-pressed="false">${k}/${total}</button>`).join('')}
          <button type="button" class="etdrs-row-nav vt-btn vt-btn--secondary" data-dir="prev" aria-label="Dòng trước">◀</button>
          <button type="button" class="etdrs-row-nav vt-btn vt-btn--secondary" data-dir="next" aria-label="Dòng sau">▶</button>
          <button type="button" id="etdrs-shuffle-btn" class="vt-btn vt-btn--secondary" aria-label="Đổi chữ">Đổi chữ</button>
          <button type="button" id="etdrs-save-btn" class="vt-btn vt-btn--save" disabled>
            <span data-vt-save-label>Lưu kết quả</span>
          </button>
        </div>
        <p id="etdrs-score-note" class="etdrs-panel__note">LogMAR = 1.1 − 0.02 × tổng số chữ đúng (kể cả chữ đúng trên dòng dừng). Sai 2 chữ/dòng 5 chữ → dừng tại dòng đó. Phím 0–5 chọn số chữ đúng, S để lưu.</p>
        ${renderNoSessionBanner({
          bannerId: 'etdrs-no-session',
          startButtonId: 'etdrs-start-exam-btn',
          hidden: !noSession,
        })}
      </div>`;
  },

  /** Khuôn A: HUD → Stage → Panel. Không dùng style inline cho chrome. */
  _layout(bodyHtml, total, logmar, index, calibrated) {
    return `
      <div id="etdrs-root" class="vt-shell vt-shell--vertical">
        ${this._hudHtml(logmar, index, calibrated)}
        <div id="etdrs-chart-area" class="vt-stage etdrs-stage">${bodyHtml}</div>
        ${this._scorePanelHtml(total)}
      </div>`;
  },

  _wireScorePanel(total) {
    const panel = document.getElementById('etdrs-score-panel');
    if (!panel) return;

    // Chọn mắt OD | OS | OU: .vt-segmented, có hỏi xác nhận khi còn điểm chưa
    // lưu (P0-3) — không bao giờ xóa âm thầm điểm đang chấm.
    const eyeGroup = document.getElementById('etdrs-eye');
    if (eyeGroup) {
      eyeGroup.addEventListener('click', async (ev) => {
        const btn = ev.target && typeof ev.target.closest === 'function'
          ? ev.target.closest('[data-eye]')
          : null;
        if (!btn || !eyeGroup.contains(btn) || this._eyeChangePending) return;
        const nextEye = btn.dataset.eye;
        if (!['OD', 'OS', 'OU'].includes(nextEye) || nextEye === this._selectedEye) return;
        if (this._hasUnsavedScoring()) {
          this._eyeChangePending = true;
          const ok = await confirmDestructiveAction({
            title: 'Đổi mắt đo?',
            message: `Đang có điểm chấm ETDRS của mắt ${this._selectedEye} chưa lưu. `
              + `Đổi sang mắt ${nextEye} sẽ xóa điểm của dòng đang chấm. Tiếp tục?`,
            confirmLabel: 'Đổi mắt',
            cancelLabel: 'Hủy',
          });
          this._eyeChangePending = false;
          if (!ok) return; // hủy → giữ nguyên mắt + điểm đang chấm
        }
        this._setEye(nextEye);
      });
    }
    const lensSel = document.getElementById('etdrs-lens');
    if (lensSel) {
      lensSel.addEventListener('change', () => {
        this._lens = lensSel.value;
        this._saved = false;
        this._updateScoreUI();
      });
    }
    const startBtn = document.getElementById('etdrs-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    // Ẩn banner "chưa mở phiên" ngay khi phiên khám bắt đầu.
    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => {
        const banner = document.getElementById('etdrs-no-session');
        if (banner) banner.hidden = true;
      };
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }

    // Lỗi tải SVG: nút Thử lại (D3) — xóa cache hỏng rồi render lại dòng.
    const retryBtn = panel.querySelector('[data-test="etdrs-retry-btn"]')
      || document.querySelector('[data-test="etdrs-retry-btn"]');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        this._letters.forEach((l) => { if (!this._paths[l]) delete this._paths[l]; });
        this._loadError = false;
        if (typeof this.render === 'function') {
          this.render(this._currentIndex === null ? 0 : this._currentIndex);
        }
      });
    }

    panel.querySelectorAll('.etdrs-score-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = Math.max(0, Math.min(total, parseInt(btn.dataset.correct, 10) || 0));
        this._setCorrectCount(k, total);
      });
    });

    panel.querySelectorAll('.etdrs-row-nav').forEach((btn) => {
      btn.addEventListener('click', () => {
        const evt = btn.dataset.dir === 'next' ? 'app:next' : 'app:prev';
        document.dispatchEvent(new CustomEvent(evt, { detail: { source: 'etdrs-touch' } }));
      });
    });

    const saveBtn = document.getElementById('etdrs-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveScore());

    const shuffleBtn = document.getElementById('etdrs-shuffle-btn');
    if (shuffleBtn) shuffleBtn.addEventListener('click', () => this.randomize());

    document.querySelectorAll('.etdrs-letter').forEach((el) => {
      el.addEventListener('click', () => this._toggleLetter(el, total));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          this._toggleLetter(el, total);
        }
      });
    });

    // Phím tắt: 0–5 chọn số chữ đúng, S lưu (mobile/remote không có chuột).
    if (this._keyHandler) document.removeEventListener('keydown', this._keyHandler);
    this._keyHandler = (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-5]$/.test(e.key)) {
        e.preventDefault();
        this._setCorrectCount(Math.min(total, parseInt(e.key, 10)), total);
      } else if ((e.key === 's' || e.key === 'S') && !e.repeat) {
        e.preventDefault();
        this._saveScore();
      }
    };
    document.addEventListener('keydown', this._keyHandler);
  },

  /** Có điểm chấm chưa lưu (dòng hiện tại hoặc lịch sử) → phải hỏi trước khi xóa. */
  _hasUnsavedScoring() {
    if (this._saved) return false;
    return this._correctCount !== null || this._history.size > 0;
  },

  /** Đổi mắt: cập nhật segmented + reset phiên chấm của mắt trước. */
  _setEye(eye) {
    this._selectedEye = ['OD', 'OS', 'OU'].includes(eye) ? eye : 'OD';
    this._syncEyeButtons();
    this._resetSession();
    this._letters = pick5();
    const idx = window.__state ? window.__state.stepIndex : 0;
    return this.render(idx);
  },

  /** Đồng bộ aria-pressed cho cụm OD | OS | OU (cả khi Remote đổi mắt). */
  _syncEyeButtons() {
    document.querySelectorAll('#etdrs-eye [data-eye]').forEach((btn) => {
      const active = btn.dataset.eye === this._selectedEye;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    });
  },

  _toggleLetter(el, total) {
    const idx = parseInt(el.dataset.letterIndex, 10);
    if (isNaN(idx)) return;
    this._toggleLetterIndex(idx, total);
  },

  /** Chấm/bỏ chấm 1 chữ theo index (dùng chung cho click và Remote). */
  _toggleLetterIndex(idx, total) {
    if (isNaN(idx) || idx < 0 || idx >= total) return;
    if (this._correctCount === null) {
      this._correctCount = total;
      this._wrong.clear();
    }
    if (this._wrong.has(idx)) this._wrong.delete(idx);
    else this._wrong.add(idx);
    this._correctCount = Math.max(0, total - this._wrong.size);
    this._afterScoreChange(total);
  },

  _setCorrectCount(k, total) {
    this._correctCount = Math.max(0, Math.min(total, k));
    this._wrong.clear();
    // Chọn số chữ đúng => các chữ sai là các chữ cuối hàng (hiển thị mờ).
    const wrongCount = total - this._correctCount;
    for (let i = total - wrongCount; i < total; i++) {
      if (i >= 0) this._wrong.add(i);
    }
    this._afterScoreChange(total);
  },

  _afterScoreChange(total) {
    this._lastScoredIndex = this._currentIndex;
    this._saved = false;
    const wrongCount = this._wrong.size;
    this._stopReached = wrongCount >= 2;
    if (this._currentIndex !== null) {
      this._history.set(this._currentIndex, {
        correct: this._correctCount,
        total,
        logmar: this._currentLogMAR,
      });
    }
    this._paintWrongLetters();
    this._updateScoreUI();
  },

  _paintWrongLetters() {
    document.querySelectorAll('.etdrs-letter').forEach((el) => {
      const idx = parseInt(el.dataset.letterIndex, 10);
      const wrong = this._wrong && this._wrong.has(idx);
      el.style.opacity = wrong ? '0.18' : '1';
      el.style.filter = wrong ? 'grayscale(1)' : 'none';
      el.setAttribute('aria-pressed', wrong ? 'true' : 'false');
    });
  },

  /** Tổng số chữ đúng từ dòng 1 tới dòng hiện tại (dòng dừng tính cả chữ đúng). */
  _totalCorrect() {
    let sum = 0;
    const upto = this._currentIndex === null ? Infinity : this._currentIndex;
    for (const [idx, row] of this._history.entries()) {
      if (idx <= upto) sum += (row.correct || 0);
    }
    return sum;
  },

  _updateScoreUI() {
    const total = this._total || LETTERS_PER_ROW;
    const logmarEl = document.getElementById('etdrs-logmar');
    const decimalEl = document.getElementById('etdrs-decimal');
    const saveBtn = document.getElementById('etdrs-save-btn');
    if (!logmarEl || !decimalEl) return;

    const scored = this._correctCount !== null;
    const totalCorrect = this._totalCorrect();
    // Công thức chấm chữ: mốc 1.1 khi 0 chữ đúng; mỗi chữ đúng = 0.02 LogMAR.
    const logmar = scored ? (1.1 - 0.02 * totalCorrect) : this._currentLogMAR;
    const decimal = Math.pow(10, -logmar);

    logmarEl.textContent = Math.max(-0.3, logmar).toFixed(2);
    decimalEl.textContent = decimal.toFixed(2);

    const rowIndicator = document.getElementById('etdrs-row-indicator');
    if (rowIndicator) rowIndicator.textContent = `Dòng ${(this._currentIndex ?? 0) + 1}/${LOGMAR_LEVELS.length}`;

    document.querySelectorAll('.etdrs-score-btn').forEach((btn) => {
      const active = scored && parseInt(btn.dataset.correct, 10) === this._correctCount;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    if (saveBtn) {
      // Trạng thái lưu nói bằng CHỮ ("Đã lưu ✓"), không chỉ bằng màu (B6).
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle', {
        idleLabel: 'Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: !scored || this._saved,
      });
    }

    // Banner "chưa mở phiên khám": hiện khi thật sự chưa có phiên và chưa lưu.
    const banner = document.getElementById('etdrs-no-session');
    if (banner) banner.hidden = !!window.__currentExam || this._saved;

    const note = document.getElementById('etdrs-score-note');
    if (note) {
      if (this._stopReached) {
        note.innerHTML = `<strong class="etdrs-note-strong">Đã đạt ngưỡng dừng: sai ${this._wrong.size} chữ trên dòng này.</strong> Đây là dòng dừng cuối cùng — bấm “Lưu kết quả” (hoặc phím S).`;
      } else {
        note.textContent = 'LogMAR = 1.1 − 0.02 × tổng số chữ đúng (kể cả chữ đúng trên dòng dừng). Sai 2 chữ/dòng 5 chữ → dừng tại dòng đó. Phím 0–5 chọn số chữ đúng, S để lưu.';
      }
    }

    this._scoredResult = scored ? {
      logmar: parseFloat(Math.max(-0.3, logmar).toFixed(2)),
      decimal: parseFloat(decimal.toFixed(2)),
      correct: this._correctCount,
      total,
      totalCorrect,
      rowLogmar: this._currentLogMAR,
      stopped: this._stopReached,
    } : null;

    this._notifyMirror();
  },

  // ================================================================
  //  Remote v2.1.0 — mirror & lệnh từ điện thoại (chỉ ETDRS)
  // ================================================================

  /** Trạng thái công khai cho Remote — KHÔNG chứa PHI. */
  getMirrorState() {
    const totalShown = this._total || LETTERS_PER_ROW;
    const scored = this._correctCount !== null;
    const totalCorrect = this._totalCorrect();
    const provisional = scored ? Math.max(-0.3, 1.1 - 0.02 * totalCorrect) : null;
    const hasRow = this._currentIndex !== null;
    return {
      rowIndex: hasRow ? this._currentIndex : null,
      rowTotal: LOGMAR_LEVELS.length, // 14
      rowLogmar: hasRow ? this._currentLogMAR : null,
      letters: hasRow ? this._letters.slice(0, totalShown) : [],
      wrongIndices: hasRow ? Array.from(this._wrong).sort((a, b) => a - b) : [],
      correctCount: this._correctCount,
      totalShown,
      totalCorrect,
      provisionalLogmar: provisional === null ? null : parseFloat(provisional.toFixed(2)),
      provisionalDecimal: provisional === null ? null : parseFloat(Math.pow(10, -provisional).toFixed(2)),
      eye: this._selectedEye,
      lens: this._lens,
      stopReached: !!this._stopReached,
      saved: !!this._saved,
      insufficientRow: !!this._insufficientRow,
      demo: !!this._demo,
      loadError: !!this._loadError,
      scored,
    };
  },

  /**
   * Thực thi lệnh chuyên biệt ETDRS từ Remote (đã đi qua UniversalInput.inject).
   * @param {{type:string, payload?:Object}} cmd
   * @returns {{ok:boolean, message?:string}}
   */
  handleRemoteCommand(cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const total = this._total || LETTERS_PER_ROW;

    switch (type) {
      case 'SCORE_SET': {
        const k = Math.max(0, Math.min(total, parseInt(payload.correct, 10) || 0));
        this._setCorrectCount(k, total);
        return { ok: true, message: `Đã chấm ${k}/${total}` };
      }
      case 'LETTER_TOGGLE': {
        const idx = parseInt(payload.index, 10);
        if (isNaN(idx) || idx < 0 || idx >= total) {
          return { ok: false, message: 'Chữ không hợp lệ' };
        }
        this._toggleLetterIndex(idx, total);
        return { ok: true, message: 'Đã chấm chữ' };
      }
      case 'SET_EYE': {
        const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
        if (!eye) return { ok: false, message: 'Mắt không hợp lệ' };
        // Remote: thao tác đã là hành động chủ động, 2 bước trên điện thoại
        // (mở nhóm Mắt → chạm OD/OS/OU) nên áp dụng ngay; hộp xác nhận P0-3
        // chỉ đặt trên Host để không chặn luồng điều khiển từ xa đang chạy.
        this._setEye(eye);
        return { ok: true, message: `Đã đổi mắt ${eye}` };
      }
      case 'SET_LENS': {
        const lens = ['UCVA', 'BCVA', 'Kính lỗ'].includes(payload.lens) ? payload.lens : null;
        if (!lens) return { ok: false, message: 'Tình trạng kính không hợp lệ' };
        this._lens = lens;
        const sel = document.getElementById('etdrs-lens');
        if (sel) sel.value = lens;
        this._saved = false;
        this._updateScoreUI();
        return { ok: true, message: `Đã đổi kính ${lens}` };
      }
      case 'SAVE': {
        if (!this._scoredResult) return { ok: false, message: 'Chưa chấm điểm' };
        this._saveScore();
        return { ok: !!this._saved, message: this._saved ? 'Đã lưu kết quả' : 'Chưa lưu được' };
      }
      default:
        return { ok: false, message: 'Lệnh không hỗ trợ' };
    }
  },

  /** Đẩy mirror sang Host (nếu Remote đang bật). Hook: _updateScoreUI + cleanup. */
  _notifyMirror() {
    try {
      if (typeof window !== 'undefined' && window.__remoteHost &&
          typeof window.__remoteHost.publishMirror === 'function') {
        window.__remoteHost.publishMirror(this.getMirrorState());
      }
    } catch (e) { /* Remote là tuỳ chọn — không được phá luồng khám */ }
  },

  _saveScore() {
    if (this._saved) return; // khóa double-save
    if (!this._scoredResult) return;

    // Kiểm tra phiên khám TRƯỚC khi lưu: không có phiên → cảnh báo + nút
    // "Bắt đầu khám", tuyệt đối không toast thành công giả.
    if (!window.__currentExam) {
      const warn = document.getElementById('etdrs-no-session');
      if (warn) warn.hidden = false;
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả ETDRS chưa được lưu.', 'warning');
      }
      return;
    }

    const r = this._scoredResult;
    const eyeKey = EYE_LABELS[this._selectedEye] || EYE_LABELS.OD;
    const clinical_metrics = {
      'Thị lực LogMAR': r.logmar.toFixed(2),
      'Hệ thập phân': r.decimal.toFixed(2),
      [eyeKey]: r.logmar.toFixed(2),
      'Mắt đo': this._selectedEye,
      'Tình trạng kính': this._lens,
      'Số chữ đúng': String(r.totalCorrect),
      'Dòng dừng': `LogMAR ${r.rowLogmar.toFixed(2)}`,
      'Khoảng cách (m)': this._appliedDistanceM ?? window.__calibrator?.distanceM ?? 'N/A',
    };
    if (this._insufficientRow) clinical_metrics['Lưu ý hiển thị'] = this._displayNote();

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        test_type: 'ETDRS Distance VA',
        clinical_metrics,
      },
      bubbles: true,
    }));

    this._saved = true;
    this._updateScoreUI();
    // Không toast tại đây: examSessionManager đã phát đúng 1 toast
    // "Đã lưu kết quả ETDRS Distance VA" khi nhận visionTestCompleted.
  },

  /** Gắn listener resize (debounce) để tính lại số chữ/dòng trên màn hẹp. */
  _ensureResizeListener() {
    if (this._resizeAttached) return;
    this._resizeHandler = () => {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = setTimeout(() => {
        if (this._currentIndex === null) return;
        if (typeof document === 'undefined') return;
        if (!document.getElementById('etdrs-root')) return;
        // Resize cũng phải đi qua applyDistanceGroup() như mọi đường vào khác:
        // nếu active distance bị đổi khi đang đứng ở ETDRS, trả lại khoảng cách
        // Nhìn Xa trước khi tính lại cỡ chữ (không render với khoảng cách chưa
        // kiểm chứng).
        if (typeof window.__applyDistanceGroup === 'function') {
          window.__applyDistanceGroup(this.id);
        }
        if (typeof window.updateDistanceIndicator === 'function') {
          window.updateDistanceIndicator();
        }
        // Giữ nguyên điểm đang chấm khi re-render (xem render()).
        this.render(this._currentIndex);
      }, 250);
    };
    window.addEventListener('resize', this._resizeHandler);
    this._resizeAttached = true;
  },

  async randomize() {
    // Shuffle: đổi chữ tại chỗ, xóa điểm của dòng hiện tại, giữ nguyên LogMAR.
    this._resetSession();
    this._letters = pick5();
    const idx = window.__state ? window.__state.stepIndex : 0;
    await this.render(idx);
  },

  /** Huỷ render đang chờ + dọn listener/phiên khi chuyển bài test khác. */
  cleanup() {
    this._renderToken++;
    this._resetSession();
    this._insufficientRow = false;
    this._insufficientWidth = false;
    this._tooTall = false;
    this._loadError = false;
    this._appliedDistanceM = null;
    // Remote: phát trạng thái rỗng ngay khi rời bài (xóa hàng/chữ cũ).
    this._notifyMirror();
    if (this._keyHandler) {
      document.removeEventListener('keydown', this._keyHandler);
      this._keyHandler = null;
    }
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      clearTimeout(this._resizeTimer);
      this._resizeAttached = false;
    }
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
  },
};

/* Handlers resize được gắn theo từng instance trong render() — không gắn cấp
   module để tránh bản sao chồng lên far-vision-etdrs. */

export default etdrsChart;
export { etdrsChart, LOGMAR_LEVELS };
