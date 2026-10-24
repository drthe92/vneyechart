/**
 * duochrome_test.js — Duochrome (Bichrome) Test
 * ===============================================
 *
 * Module id: 'neuro-duochrome'
 *
 * Màn hình chia đôi: Trái = Đỏ (#FF0000), Phải = Xanh (#00FF00).
 * Hiển thị bảng thị lực Snellen với 4 dòng từ 20/100 đến 20/40.
 * Mỗi nửa chỉ hiển thị 4 dòng, không có nút điều khiển — chỉ thuần bảng thị lực.
 *
 * Sử dụng các hàng Snellen: 20/100, 20/70, 20/50, 20/40
 */

import { SLOAN } from './optotype_paths.js';
import { RED_BG_COMP as RED_BG, GREEN_BG_COMP as GREEN_BG } from './crosstalk.js';

// ================================================================
//  Constants
// ================================================================
//  Barrier 4: raw #FF0000 / #00FF00 are replaced by crosstalk-
//  compensated primaries (see modules/crosstalk.js) so the duochrome
//  equilibrium point is not shifted by panel channel leakage.

const SLOAN_LETTERS = Object.keys(SLOAN);

/** 4 hàng Snellen: [nhãn, logmar, số chữ] */
 const SNELLEN_LEVELS = [
   { label: '20/100', logmar: 0.70, count: 2 },
   { label: '20/70',  logmar: 0.54, count: 3 },
   { label: '20/50',  logmar: 0.40, count: 4 },
   { label: '20/40',  logmar: 0.30, count: 5 },
 ];

// ================================================================
//  Module
// ================================================================

const duochromeModule = {
  id: 'neuro-duochrome',
  label: 'Duochrome Test',
  steps: [0],

  _chartData: [],

  // ================================================================
  //  Render
  // ================================================================

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    this._lastChoice = null;
    this._generateChartData();
    const rowsHtml = this._buildRowsHtml();

    board.innerHTML = `
      <style>
        .duo-container {
          display: flex;
          width: 100%;
          height: 100%;
          overflow: hidden;
        }
        .duo-half {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          height: 100%;
          position: relative;
          overflow: hidden;
        }
        .duo-red { background: ${RED_BG}; }
        .duo-green { background: ${GREEN_BG}; }
        .duo-label {
          position: absolute;
          top: 12px;
          font-family: 'Segoe UI', Arial, sans-serif;
          font-size: 0.75rem;
          font-weight: 700;
          letter-spacing: 2px;
          color: rgba(255,255,255,0.25);
          user-select: none;
          text-transform: uppercase;
        }
        .duo-chart {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
        }
        .duo-row {
          display: flex;
          justify-content: center;
          align-items: center;
        }
        .duo-row svg {
          display: block;
        }
        .duo-chart {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          width: 100%;
          height: 100%;
        }
        .duo-row {
          display: flex;
          justify-content: center;
          align-items: center;
          width: 100%;
        }
      </style>
      <div style="display:flex;flex-direction:column;width:100%;height:100%;min-height:0;">
        <div class="duo-container" style="flex:1;min-height:0;">
          <div class="duo-half duo-red">
            <div class="duo-label">ĐỎ</div>
            <div class="duo-chart">${rowsHtml}</div>
          </div>
          <div class="duo-half duo-green">
            <div class="duo-label">XANH</div>
            <div class="duo-chart">${rowsHtml}</div>
          </div>
        </div>

        <!-- Thanh ghi nhận nhanh + gợi ý chỉnh cầu -->
        <div style="flex-shrink:0;background:#f8fafc;border-top:1px solid #cbd5e1;padding:10px 14px;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;font-family:'Segoe UI',system-ui,sans-serif;">
          <button type="button" class="duo-choice-btn" data-choice="red" style="padding:10px 16px;border:2px solid #dc2626;border-radius:9px;background:#fff;color:#b91c1c;font-weight:700;font-size:0.92rem;cursor:pointer;">🔴 Đỏ rõ hơn</button>
          <button type="button" class="duo-choice-btn" data-choice="equal" style="padding:10px 16px;border:2px solid #0f766e;border-radius:9px;background:#fff;color:#0f766e;font-weight:700;font-size:0.92rem;cursor:pointer;">⚖️ Đỏ – Xanh rõ bằng nhau</button>
          <button type="button" class="duo-choice-btn" data-choice="green" style="padding:10px 16px;border:2px solid #15803d;border-radius:9px;background:#fff;color:#166534;font-weight:700;font-size:0.92rem;cursor:pointer;">🟢 Xanh rõ hơn</button>
          <button type="button" id="duo-save-btn" style="display:none;padding:10px 16px;border:none;border-radius:9px;background:#15803d;color:#fff;font-weight:700;font-size:0.92rem;cursor:pointer;">💾 Lưu kết quả</button>
        </div>
        <div id="duo-suggestion" aria-live="polite" style="flex-shrink:0;min-height:34px;padding:4px 14px 10px;background:#f8fafc;border-top:1px dashed #e2e8f0;color:#475569;font-size:0.86rem;text-align:center;font-family:'Segoe UI',system-ui,sans-serif;"></div>
      </div>
    `;

    this._bindChoices();
  },

  _bindChoices() {
    const suggestion = document.getElementById('duo-suggestion');
    const saveBtn = document.getElementById('duo-save-btn');
    const choices = {
      red: {
        label: 'Đỏ rõ hơn',
        text: '🔴 Đỏ rõ hơn → Tiêu điểm trước võng mạc (Nhược chỉnh cận / Quá chỉnh viễn). Gợi ý: thêm −0.25 D DS rồi kiểm tra lại.',
      },
      green: {
        label: 'Xanh rõ hơn',
        text: '🟢 Xanh rõ hơn → Tiêu điểm sau võng mạc (Quá chỉnh cận / Nhược chỉnh viễn). Gợi ý: thêm +0.25 D DS rồi kiểm tra lại.',
      },
      equal: {
        label: 'Đỏ – Xanh rõ bằng nhau',
        text: '⚖️ Đỏ – Xanh rõ bằng nhau → Đã cân bằng cầu tối ưu. Có thể lưu kết quả vào bệnh án.',
      },
    };

    document.querySelectorAll('.duo-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = btn.dataset.choice;
        const data = choices[choice];
        if (!data) return;
        this._lastChoice = choice;
        document.querySelectorAll('.duo-choice-btn').forEach((b) => {
          const active = b === btn;
          b.style.background = active ? '#e0f2fe' : '#fff';
          b.style.boxShadow = active ? '0 0 0 3px rgba(59,130,246,0.25)' : 'none';
        });
        if (suggestion) suggestion.innerHTML = `<strong>${data.text}</strong>`;
        if (saveBtn) saveBtn.style.display = choice === 'equal' ? 'inline-block' : 'none';
      });
    });

    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveResult());
    }
  },

  _saveResult() {
    const choiceLabels = {
      red: 'Đỏ rõ hơn',
      green: 'Xanh rõ hơn',
      equal: 'Đỏ – Xanh rõ bằng nhau',
    };
    const suggestions = {
      red: 'Thêm −0.25 D DS (tiêu điểm trước võng mạc)',
      green: 'Thêm +0.25 D DS (tiêu điểm sau võng mạc)',
      equal: 'Đã cân bằng cầu tối ưu',
    };
    const choice = this._lastChoice || 'equal';
    const payload = {
      test_type: 'Duochrome (Red-Green)',
      clinical_metrics: {
        'Kết quả': choiceLabels[choice] || choice,
        'Gợi ý chỉnh cầu': suggestions[choice] || '',
        'Trạng thái': choice === 'equal' ? 'Đã cân bằng' : 'Cần chỉnh cầu và kiểm tra lại',
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã lưu kết quả Duochrome vào bệnh án.', 'success');
    }
  },

  // ================================================================
  //  Chart Data
  // ================================================================

  /**
   * Sinh dữ liệu Sloan ngẫu nhiên cho 4 hàng.
   * @private
   */
  _generateChartData() {
    this._chartData = SNELLEN_LEVELS.map((level) => {
      const shuffled = [...SLOAN_LETTERS].sort(() => Math.random() - 0.5);
      const letters = [];
      for (let i = 0; i < level.count; i++) {
        letters.push(shuffled[i % shuffled.length]);
      }
      return { ...level, letters };
    });
  },

  /**
   * Xây dựng HTML cho 4 hàng chữ.
   * @returns {string}
   * @private
   */
  _buildRowsHtml() {
    const cal = window.__calibrator;
    let html = '';

    for (let i = 0; i < this._chartData.length; i++) {
      const row = this._chartData[i];

      // Kích thước chữ (px) từ calibration
      let pxSize = 60;
      if (cal && typeof cal.getOptotypeSize === 'function' && cal.distanceM > 0) {
        pxSize = cal.getOptotypeSize(row.logmar);
      } else {
        pxSize = 90 - i * 18;
      }

      // Khoảng cách giữa các chữ = chiều rộng chữ
      const gap = pxSize;

      // Khoảng cách giữa các hàng = chiều cao hàng dưới (nhỏ hơn)
      let rowGap = pxSize * 0.8;
      if (i < this._chartData.length - 1) {
        const nextRow = this._chartData[i + 1];
        if (cal && typeof cal.getOptotypeSize === 'function' && cal.distanceM > 0) {
          rowGap = cal.getOptotypeSize(nextRow.logmar) * 0.9;
        }
      }

      // Tổng chiều rộng hàng
      const rowWidth = pxSize * row.letters.length + gap * (row.letters.length - 1);
      // Đảm bảo chiều rộng không quá lớn
      const maxWidth = 800;
      const finalWidth = Math.min(rowWidth, maxWidth);
      const finalGap = gap * (finalWidth / rowWidth);

      html += `<div class="duo-row" style="margin-bottom:${rowGap}px;">`;
      html += `<svg viewBox="0 0 ${finalWidth} ${pxSize}" width="${finalWidth}" height="${pxSize}" xmlns="http://www.w3.org/2000/svg">`;

      row.letters.forEach((letter, li) => {
        const path = SLOAN[letter];
        if (!path) return;
        const x = li * (pxSize + gap);
        const scale = pxSize / 5;
        html += `<g transform="translate(${x}, 0) scale(${scale})">${path}</g>`;
      });

      html += `</svg>`;
      html += `</div>`;
    }

    return html;
  },

  // ================================================================
  //  Cleanup & Randomize
  // ================================================================

  cleanup() {
    this._chartData = [];
    this._lastChoice = null;
  },

  randomize() {
    this.render();
  },
};

// ================================================================
//  Export
// ================================================================
export default duochromeModule;
export { duochromeModule };