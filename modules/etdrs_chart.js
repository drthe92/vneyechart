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
      row.push(`<div class="etdrs-row" style="display:flex;flex-direction:row;flex-wrap:nowrap;justify-content:center;align-items:center;gap:${gap}px;width:100%;max-width:100%;overflow:hidden;box-sizing:border-box;">`);
      this._letters.slice(0, n).forEach((letter, i) => {
        const path = this._paths[letter] || '';
        const pressed = this._wrong.has(i) ? 'true' : 'false';
        row.push(`<svg data-letter-index="${i}" class="etdrs-letter" role="button" tabindex="0" aria-label="Chữ Sloan ${letter} — bấm nếu đọc sai" aria-pressed="${pressed}" viewBox="${DR_THE_VIEWBOX}" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg" style="flex-shrink:0;cursor:pointer;">${path}</svg>`);
      });
      row.push('</div>');
      return row.join('');
    };

    // HUD: LogMAR + hệ thập phân + chỉ báo hiệu chuẩn + dòng hiện tại.
    const hud = () => `
      <div id="etdrs-hud" data-test="etdrs-hud" style="flex-shrink:0;display:flex;gap:22px;align-items:baseline;justify-content:center;flex-wrap:wrap;background:rgba(255,255,255,0.96);border:1px solid #e2e8f0;border-radius:12px;padding:8px 18px;box-shadow:0 4px 14px rgba(0,0,0,0.06);font-family:'Segoe UI',system-ui,sans-serif;max-width:96%;">
        <div style="display:flex;align-items:baseline;gap:8px;">
          <span class="etdrs-hud-label" style="font-size:0.8rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">LogMAR</span>
          <strong id="etdrs-logmar" style="font-size:2.6rem;line-height:1;color:#0f172a;font-variant-numeric:tabular-nums;">${logmar.toFixed(2)}</strong>
        </div>
        <div class="etdrs-hud-sep" style="width:1px;height:36px;background:#e2e8f0;"></div>
        <div style="display:flex;align-items:baseline;gap:8px;">
          <span class="etdrs-hud-label" style="font-size:0.8rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Hệ thập phân</span>
          <strong id="etdrs-decimal" style="font-size:2.6rem;line-height:1;color:#15803d;font-variant-numeric:tabular-nums;">${Math.pow(10, -logmar).toFixed(2)}</strong>
        </div>
        <div style="display:flex;flex-direction:column;gap:2px;align-items:flex-start;">
          <span id="etdrs-row-indicator" style="font-size:0.78rem;color:#475569;font-weight:700;">Dòng ${index + 1}/${LOGMAR_LEVELS.length}</span>
          ${calibrated ? '' : '<span id="etdrs-calib-badge" data-test="etdrs-calib-badge" style="font-size:0.68rem;font-weight:500;color:#64748b;opacity:0.6;">Chưa hiệu chuẩn</span>'}
        </div>
      </div>`;

    const errorPanel = `
      <div id="etdrs-chart-error" style="max-width:620px;padding:18px 22px;border:2px solid #ef4444;border-radius:12px;background:#fef2f2;color:#991b1b;font-family:'Segoe UI',system-ui,sans-serif;text-align:center;">
        <strong style="font-size:1.05rem;">Không tải được hình optotype ETDRS (SVG).</strong>
        <p style="margin:8px 0 0 0;font-size:0.9rem;line-height:1.5;">Vui lòng kiểm tra kết nối mạng/asset <code>generated/drthe_optotype/sloan</code> rồi tải lại trang. Không chấm điểm khi hình chưa hiển thị đầy đủ.</p>
      </div>`;

    const scorePanel = (total) => `
      <div id="etdrs-score-panel" style="flex-shrink:0;background:rgba(255,255,255,0.97);border:1px solid #cbd5e1;border-radius:12px;padding:8px 12px;box-shadow:0 8px 24px rgba(0,0,0,0.12);display:flex;flex-direction:column;gap:6px;align-items:center;max-width:98%;font-family:'Segoe UI',system-ui,sans-serif;">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;font-size:0.78rem;color:#334155;font-weight:700;">
          <label for="etdrs-eye" style="display:flex;gap:4px;align-items:center;">Mắt:
            <select id="etdrs-eye" style="padding:4px 6px;border-radius:6px;border:1px solid #cbd5e1;font-size:0.8rem;">
              <option value="OD"${this._selectedEye === 'OD' ? ' selected' : ''}>OD — Mắt phải</option>
              <option value="OS"${this._selectedEye === 'OS' ? ' selected' : ''}>OS — Mắt trái</option>
              <option value="OU"${this._selectedEye === 'OU' ? ' selected' : ''}>OU — Hai mắt</option>
            </select>
          </label>
          <label for="etdrs-lens" style="display:flex;gap:4px;align-items:center;">Tình trạng kính:
            <select id="etdrs-lens" style="padding:4px 6px;border-radius:6px;border:1px solid #cbd5e1;font-size:0.8rem;">
              <option value="UCVA"${this._lens === 'UCVA' ? ' selected' : ''}>UCVA (không kính)</option>
              <option value="BCVA"${this._lens === 'BCVA' ? ' selected' : ''}>BCVA (kính tối ưu)</option>
              <option value="Kính lỗ"${this._lens === 'Kính lỗ' ? ' selected' : ''}>Kính lỗ (pinhole)</option>
            </select>
          </label>
          <a id="etdrs-doc-link" href="/docs/etdrs_va.html" target="_blank" rel="noopener" style="padding:3px 10px;border-radius:14px;background:rgba(56,189,248,0.15);border:1px solid #38bdf8;color:#0369a1;text-decoration:none;font-size:0.75rem;">📖 Tài liệu</a>
        </div>
        <div style="font-size:0.78rem;color:#475569;font-weight:700;text-align:center;">Chấm dòng ngưỡng: bấm chữ đọc SAI, hoặc chọn số chữ đúng</div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:center;">
          ${Array.from({ length: total + 1 }, (_, k) => `<button type="button" class="etdrs-score-btn" data-correct="${k}" style="min-width:44px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-weight:700;cursor:pointer;">${k}/${total}</button>`).join('')}
          <button type="button" class="etdrs-row-nav" data-dir="prev" aria-label="Dòng trước" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;color:#334155;font-weight:700;cursor:pointer;">◀</button>
          <button type="button" class="etdrs-row-nav" data-dir="next" aria-label="Dòng sau" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;color:#334155;font-weight:700;cursor:pointer;">▶</button>
          <button type="button" id="etdrs-shuffle-btn" aria-label="Đổi chữ" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;color:#334155;font-weight:700;cursor:pointer;">Đổi chữ</button>
          <button type="button" id="etdrs-save-btn" disabled style="margin-left:4px;padding:7px 14px;border:none;border-radius:8px;background:#94a3b8;color:#fff;font-weight:700;cursor:not-allowed;">Lưu kết quả</button>
        </div>
        <div id="etdrs-score-note" style="font-size:0.72rem;color:#64748b;text-align:center;">LogMAR = 1.1 − 0.02 × tổng số chữ đúng (kể cả chữ đúng trên dòng dừng). Sai 2 chữ/dòng 5 chữ → dừng tại dòng đó. Phím 0–5 chọn số chữ đúng, S để lưu.</div>
        <div id="etdrs-warning" style="display:none;font-size:0.75rem;color:#b91c1c;font-weight:700;text-align:center;"></div>
        <div id="etdrs-no-session" style="display:none;width:100%;padding:8px 10px;border:1px solid #f59e0b;border-radius:8px;background:#fffbeb;color:#92400e;font-size:0.78rem;text-align:center;">
          Chưa mở phiên khám — kết quả chưa được lưu.
          <button type="button" id="etdrs-start-exam-btn" style="margin-left:6px;padding:4px 10px;border:none;border-radius:6px;background:#b45309;color:#fff;font-weight:700;cursor:pointer;">Bắt đầu khám</button>
        </div>
      </div>`;

    const layout = (rowHtml, total, errorHtml = '') => `
      <style>
        #etdrs-root { font-family:'Segoe UI',system-ui,sans-serif; }
        @media (max-width: 768px) {
          /* Chừa vùng nút menu nổi (90px desktop / 72px mobile) ở góc dưới-trái
             để bảng điểm ETDRS không bị bấm nhầm vào nút menu. */
          #etdrs-root { padding-bottom: 80px !important; box-sizing: border-box; }
        }
        @media (max-width: 600px) {
          #etdrs-root { gap:5px !important; }
          #etdrs-hud { gap:8px !important; padding:5px 8px !important; border-radius:8px !important; }
          #etdrs-hud .etdrs-hud-label { font-size:0.6rem !important; }
          #etdrs-hud .etdrs-hud-sep { height:26px !important; }
          #etdrs-hud strong { font-size:1.6rem !important; }
          #etdrs-row-indicator { font-size:0.6rem !important; }
          #etdrs-calib-badge { font-size:0.56rem !important; }
          #etdrs-score-panel { padding:6px 6px !important; gap:4px !important; }
          #etdrs-score-panel .etdrs-score-btn { min-width:34px !important; padding:4px 4px !important; font-size:0.72rem !important; }
          #etdrs-score-panel select { font-size:0.72rem !important; }
        }
      </style>
      <div id="etdrs-root" style="display:flex;flex-direction:column;width:100%;height:100%;min-height:0;gap:8px;align-items:center;">
        ${hud()}
        <div id="etdrs-chart-area" style="flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;">
          ${errorHtml || rowHtml}
        </div>
        ${scorePanel(total)}
      </div>`;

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
    this._insufficientRow = (n < LETTERS_PER_ROW) || tooTall;

    this._total = n;
    board.innerHTML = layout(buildRow(n), n, this._loadError ? errorPanel : '');
    this._wireScorePanel(n);

    if (this._insufficientRow) {
      const warn = document.getElementById('etdrs-warning');
      if (warn) {
        warn.style.display = 'block';
        warn.textContent = `Cảnh báo lâm sàng: màn hình không đủ chỗ cho 5 chữ/dòng (hiển thị ${n}/5) — kết quả sẽ ghi “không đủ 5 chữ/dòng”.`;
      }
    }
    this._updateScoreUI();
  },

  _wireScorePanel(total) {
    const panel = document.getElementById('etdrs-score-panel');
    if (!panel) return;

    const eyeSel = document.getElementById('etdrs-eye');
    if (eyeSel) {
      eyeSel.addEventListener('change', () => {
        this._selectedEye = eyeSel.value === 'OS' ? 'OS' : (eyeSel.value === 'OU' ? 'OU' : 'OD');
        this._resetSession();
        this._letters = pick5();
        const idx = window.__state ? window.__state.stepIndex : 0;
        this.render(idx);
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
      btn.style.background = active ? '#1d4ed8' : '#fff';
      btn.style.color = active ? '#fff' : '#334155';
      btn.style.borderColor = active ? '#1d4ed8' : '#cbd5e1';
    });

    if (saveBtn) {
      saveBtn.disabled = !scored || this._saved;
      saveBtn.textContent = this._saved ? 'Đã lưu ✓' : 'Lưu kết quả';
      saveBtn.style.background = this._saved ? '#0f766e' : (scored ? '#15803d' : '#94a3b8');
      saveBtn.style.cursor = (scored && !this._saved) ? 'pointer' : 'not-allowed';
    }

    const note = document.getElementById('etdrs-score-note');
    if (note) {
      if (this._stopReached) {
        note.innerHTML = `<strong style="color:#b91c1c;">Đã đạt ngưỡng dừng: sai ${this._wrong.size} chữ trên dòng này.</strong> Đây là dòng dừng cuối cùng — bấm “Lưu kết quả” (hoặc phím S).`;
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
        this._selectedEye = eye;
        const sel = document.getElementById('etdrs-eye');
        if (sel) sel.value = eye;
        this._resetSession();
        this._letters = pick5();
        const idx = this._currentIndex !== null ? this._currentIndex
          : (window.__state ? window.__state.stepIndex : 0);
        this.render(idx);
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
      if (warn) warn.style.display = 'block';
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
    if (this._insufficientRow) clinical_metrics['Lưu ý hiển thị'] = 'không đủ 5 chữ/dòng';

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
  },
};

/* Handlers resize được gắn theo từng instance trong render() — không gắn cấp
   module để tránh bản sao far-vision chồng lên far-vision-etdrs. */

// Đồng bộ tham chiếu etdrsChartFarVision: mỗi instance tự gắn listener resize
// trong render() (tránh instance cũ re-render đè bài đang mở).
const etdrsChartFarVision = { ...etdrsChart, id: 'far-vision', label: 'Thị lực nhìn xa' };
etdrsChartFarVision._resizeHandler = null;
etdrsChartFarVision._resizeAttached = false;
etdrsChartFarVision._history = new Map();
etdrsChartFarVision._currentIndex = null;
etdrsChartFarVision._wrong = new Set();
etdrsChartFarVision._letters = pick5();

export default etdrsChart;
export { etdrsChart, etdrsChartFarVision, LOGMAR_LEVELS };
