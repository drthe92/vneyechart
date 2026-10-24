/**
 * etdrs_chart.js — ETDRS Chart (LogMAR) with Real Sloan Optotype Paths
 * ================================================================
 *
 * Sử dụng các ký tự Sloan thực tế từ đường dẫn
 *   generated/drthe_optotype/sloan/{A,C,D,H,K,N,O,R,S,T,V,Z}.svg
 * (viewBox 0 0 500 500, fill="#000000") thông qua drthe_optotype_loader.
 *
 * Module id: 'far-vision-etdrs'
 */

import { getOptotypeSize } from '../js/calibration.js';
import { loadOptotype, DR_THE_VIEWBOX } from './drthe_optotype_loader.js';

const LOGMAR_LEVELS = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3];
const LETTERS_PER_ROW = 5;
// 10 ký tự Sloan chuẩn (A có sẵn trong thư mục nhưng không dùng trong bài chuẩn)
const SLOAN_KEYS = ['C', 'D', 'H', 'K', 'N', 'O', 'R', 'S', 'T', 'V', 'Z'];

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

  async _ensurePaths(letters) {
    const missing = letters.filter((l) => !this._paths[l]);
    if (missing.length === 0) return;
    await Promise.all(missing.map(async (l) => {
      this._paths[l] = await loadOptotype('sloan', l);
    }));
  },

  async render(index) {
    // Chống race: render() là async (fetch optotype). Nếu trong lúc chờ mà
    // người dùng đã chuyển bài test khác, kết quả cũ không được phép ghi đè
    // lên #display-board của bài mới.
    const token = ++this._renderToken;
    this._letters = pick5();
    const logmar = LOGMAR_LEVELS[index];
    let calib;
    const calibrator = window.__calibrator;
    if (calibrator && calibrator.ppi > 0) calib = { distanceM: calibrator.distanceM, ppi: calibrator.ppi };
    const pxSize = getOptotypeSize(logmar, calib);

    await this._ensurePaths(this._letters);
    if (token !== this._renderToken) return;

    this._currentLogMAR = logmar;
    this._correctCount = null;
    this._wrong = new Set();

    // Khoảng cách giữa các ký tự = đúng chiều rộng mỗi ký tự (pxSize)
    const gap = pxSize;
    const snellenDenom = Math.round(20 * Math.pow(10, logmar));
    const decimalAcuity = Math.pow(10, -logmar);

    const board = document.getElementById('display-board');

    // Hàm build hàng với n ký tự đầu tiên. Mỗi chữ có data-letter-index để
    // bác sĩ click trực tiếp chữ đọc SAI.
    const buildRow = (n) => {
      const row = [];
      row.push(`<div style="display:flex;flex-direction:row;flex-wrap:nowrap;justify-content:center;align-items:center;gap:${gap}px;width:100%;max-width:100%;overflow:hidden;box-sizing:border-box;">`);
      this._letters.slice(0, n).forEach((letter, i) => {
        const path = this._paths[letter] || '';
        row.push(`<svg data-letter-index="${i}" class="etdrs-letter" viewBox="${DR_THE_VIEWBOX}" width="${pxSize}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg" style="flex-shrink:0;cursor:pointer;">${path}</svg>`);
      });
      row.push('</div>');
      return row.join('');
    };

    // HUD trên cùng: chỉ LogMAR + hệ thập phân, chữ lớn cho kỹ thuật viên
    // nhìn từ xa. Đặt trong luồng flex (không absolute) để không bao giờ đè
    // lên hàng optotype — kể cả hàng 20/100 rất rộng.
    const hud = () => `
      <div id="etdrs-hud" style="flex-shrink:0;display:flex;gap:42px;align-items:baseline;justify-content:center;background:rgba(255,255,255,0.96);border:1px solid #e2e8f0;border-radius:12px;padding:10px 28px;box-shadow:0 4px 14px rgba(0,0,0,0.06);font-family:'Segoe UI',system-ui,sans-serif;max-width:96%;">
        <div style="display:flex;align-items:baseline;gap:10px;">
          <span style="font-size:0.9rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">LogMAR</span>
          <strong id="etdrs-logmar" style="font-size:2.2rem;line-height:1;color:#0f172a;font-variant-numeric:tabular-nums;">${logmar.toFixed(2)}</strong>
        </div>
        <div style="width:1px;height:34px;background:#e2e8f0;"></div>
        <div style="display:flex;align-items:baseline;gap:10px;">
          <span style="font-size:0.9rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Hệ thập phân</span>
          <strong id="etdrs-decimal" style="font-size:2.2rem;line-height:1;color:#15803d;font-variant-numeric:tabular-nums;">${decimalAcuity.toFixed(2)}</strong>
        </div>
      </div>`;

    const scorePanel = (total) => `
      <div id="etdrs-score-panel" style="flex-shrink:0;background:rgba(255,255,255,0.97);border:1px solid #cbd5e1;border-radius:12px;padding:10px 14px;box-shadow:0 8px 24px rgba(0,0,0,0.12);display:flex;flex-direction:column;gap:6px;align-items:center;max-width:96%;font-family:'Segoe UI',system-ui,sans-serif;">
        <div style="font-size:0.8rem;color:#475569;font-weight:700;">Chấm dòng ngưỡng: click chữ đọc SAI, hoặc chọn số chữ đúng</div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center;">
          ${Array.from({ length: total + 1 }, (_, k) => `<button type="button" class="etdrs-score-btn" data-correct="${k}" style="min-width:52px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-weight:700;cursor:pointer;">${k}/${total}</button>`).join('')}
          <button type="button" id="etdrs-save-btn" disabled style="margin-left:6px;padding:9px 16px;border:none;border-radius:8px;background:#94a3b8;color:#fff;font-weight:700;cursor:not-allowed;">Lưu kết quả</button>
        </div>
        <div id="etdrs-score-note" style="font-size:0.75rem;color:#64748b;">Mỗi chữ = 0.02 LogMAR. Điểm = LogMAR dòng + 0.02 × (số chữ sai).${total < 5 ? ` Dòng này chỉ hiển thị ${total}/5 chữ do giới hạn màn hình.` : ''}</div>
      </div>`;

    const layout = (rowHtml, total) => `
      <div style="display:flex;flex-direction:column;width:100%;height:100%;min-height:0;gap:10px;align-items:center;">
        ${hud()}
        <div id="etdrs-chart-area" style="flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;">
          ${rowHtml}
        </div>
        ${scorePanel(total)}
      </div>`;

    if (board) {
      // Render thử hàng đủ 5 chữ để đo bề rộng khả dụng.
      board.innerHTML = layout(buildRow(this._letters.length), this._letters.length);
      const chartArea = document.getElementById('etdrs-chart-area');
      const avail = (chartArea && chartArea.clientWidth) ? chartArea.clientWidth : board.clientWidth;
      let n = this._letters.length;
      // chiều rộng 1 chữ = pxSize, khoảng cách giữa = gap; tổng = n*pxSize + (n-1)*gap
      while (n > 1 && (n * pxSize + (n - 1) * gap) > avail) {
        n--;
      }

      this._total = n;
      board.innerHTML = layout(buildRow(n), n);
      this._wireScorePanel(n);
    }
  },

  _wireScorePanel(total) {
    const panel = document.getElementById('etdrs-score-panel');
    if (!panel) return;

    panel.querySelectorAll('.etdrs-score-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._correctCount = Math.max(0, Math.min(total, parseInt(btn.dataset.correct, 10) || 0));
        this._wrong.clear();
        this._paintWrongLetters();
        this._updateScoreUI();
      });
    });

    const saveBtn = document.getElementById('etdrs-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveScore());

    document.querySelectorAll('.etdrs-letter').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.letterIndex, 10);
        if (isNaN(idx)) return;
        if (this._correctCount === null) {
          this._correctCount = total;
          this._wrong.clear();
        }
        if (this._wrong.has(idx)) this._wrong.delete(idx);
        else this._wrong.add(idx);
        this._correctCount = Math.max(0, total - this._wrong.size);
        this._paintWrongLetters();
        this._updateScoreUI();
      });
    });

    this._updateScoreUI();
  },

  _paintWrongLetters() {
    document.querySelectorAll('.etdrs-letter').forEach((el) => {
      const idx = parseInt(el.dataset.letterIndex, 10);
      el.style.opacity = this._wrong && this._wrong.has(idx) ? '0.18' : '1';
      el.style.filter = this._wrong && this._wrong.has(idx) ? 'grayscale(1)' : 'none';
    });
  },

  _updateScoreUI() {
    const total = this._total || 5;
    const logmarEl = document.getElementById('etdrs-logmar');
    const decimalEl = document.getElementById('etdrs-decimal');
    const saveBtn = document.getElementById('etdrs-save-btn');
    if (!logmarEl || !decimalEl) return;

    const baseLogMAR = this._currentLogMAR;
    const correct = this._correctCount;
    const scored = correct !== null;

    const logmar = scored
      ? baseLogMAR + 0.02 * (total - correct)
      : baseLogMAR;
    const decimal = Math.pow(10, -logmar);

    logmarEl.textContent = logmar.toFixed(2);
    decimalEl.textContent = decimal.toFixed(2);

    document.querySelectorAll('.etdrs-score-btn').forEach((btn) => {
      const active = scored && parseInt(btn.dataset.correct, 10) === correct;
      btn.style.background = active ? '#1d4ed8' : '#fff';
      btn.style.color = active ? '#fff' : '#334155';
      btn.style.borderColor = active ? '#1d4ed8' : '#cbd5e1';
    });

    if (saveBtn) {
      saveBtn.disabled = !scored;
      saveBtn.style.background = scored ? '#15803d' : '#94a3b8';
      saveBtn.style.cursor = scored ? 'pointer' : 'not-allowed';
    }

    this._scoredResult = scored ? {
      logmar: parseFloat(logmar.toFixed(2)),
      decimal: parseFloat(decimal.toFixed(2)),
      correct,
      total,
    } : null;
  },

  _saveScore() {
    if (!this._scoredResult) return;
    const r = this._scoredResult;
    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        test_type: 'ETDRS Distance VA',
        clinical_metrics: {
          'Thị lực LogMAR': r.logmar.toFixed(2),
          'Hệ thập phân': r.decimal.toFixed(2),
          'Số chữ đúng dòng ngưỡng': `${r.correct}/${r.total}`,
          'Khoảng cách (m)': window.__calibrator?.distanceM || 'N/A',
        },
      },
      bubbles: true,
    }));
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu ETDRS ${r.logmar.toFixed(2)} LogMAR (${r.decimal.toFixed(2)} thập phân).`, 'success');
    }
  },

  async randomize() {
    this._letters = pick5();
    const idx = window.__state ? window.__state.stepIndex : 0;
    await this.render(idx);
  },

  /** Huỷ render đang chờ (nếu có) khi chuyển sang bài test khác. */
  cleanup() {
    this._renderToken++;
  },
};

const etdrsChartFarVision = { ...etdrsChart, id: 'far-vision', label: 'Thị lực nhìn xa' };

export default etdrsChart;
export { etdrsChart, etdrsChartFarVision, LOGMAR_LEVELS };
