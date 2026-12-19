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
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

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
  _rowGaps: [],
  _lastChoice: null,
  _selectedEye: 'OD',
  _saved: false,
  _saveAttempted: false,
  _sessionStartedHandler: null,

  // ================================================================
  //  Render
  // ================================================================

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    this._lastChoice = null;
    this._saved = false;
    this._saveAttempted = false;
    this._generateChartData();
    const rowsHtml = this._buildRowsHtml();
    this._applyDynamicStyles();

    board.innerHTML = `
      <div id="duo-root" class="duo-shell">
        <div class="duo-container">
          <div class="duo-half duo-red">
            <div class="duo-label">ĐỎ</div>
            <div class="duo-chart">${rowsHtml}</div>
          </div>
          <div class="duo-half duo-green">
            <div class="duo-label">XANH</div>
            <div class="duo-chart">${rowsHtml}</div>
          </div>
        </div>

        <div class="duo-panel vt-hud--top">
          <div class="duo-panel__top">
            <div class="duo-eye-wrap">
              <span class="duo-panel__label">Mắt đo</span>
              <div class="vt-segmented duo-eye" role="group" aria-label="Chọn mắt đo">
                <button type="button" class="duo-eye-btn" data-eye="OD" aria-pressed="${this._selectedEye === 'OD' ? 'true' : 'false'}">OD</button>
                <button type="button" class="duo-eye-btn" data-eye="OS" aria-pressed="${this._selectedEye === 'OS' ? 'true' : 'false'}">OS</button>
              </div>
            </div>
            <div class="duo-choices" role="group" aria-label="Ghi nhận kết quả Duochrome">
              <button type="button" class="vt-btn duo-choice-btn duo-choice-btn--red" data-choice="red" aria-pressed="false">🔴 Đỏ rõ hơn</button>
              <button type="button" class="vt-btn duo-choice-btn duo-choice-btn--equal" data-choice="equal" aria-pressed="false">⚖️ Đỏ – Xanh rõ bằng nhau</button>
              <button type="button" class="vt-btn duo-choice-btn duo-choice-btn--green" data-choice="green" aria-pressed="false">🟢 Xanh rõ hơn</button>
            </div>
          </div>

          <div id="duo-suggestion" class="duo-suggestion" aria-live="polite"></div>

          <div class="duo-banner">
            ${renderNoSessionBanner({
              bannerId: 'duo-no-session',
              startButtonId: 'duo-start-exam-btn',
              startButtonTestId: 'duo-start-exam-btn',
              hidden: !!window.__currentExam,
            })}
          </div>
          <p id="duo-status" class="duo-status" role="status"></p>

          <div class="duo-actions vt-hud-bottom">
            <div class="vt-hud-bottom__actions">
              <button type="button" id="duo-save-btn" class="vt-btn vt-btn--save" data-test="duo-save-btn" disabled>
                <span data-vt-save-label>Lưu kết quả</span>
              </button>
              ${renderVtDocsLink({ href: VT_DOCS_HREF.duochrome, testId: 'duo-doc-link' })}
            </div>
            <div class="vt-hud-bottom__foot">
              <p class="vt-hud-bottom__hint">Chọn 1 trong 3 kết quả · S lưu kết quả</p>
            </div>
          </div>
        </div>
      </div>
    `;

    this._bindChoices();
    this._updateSaveUI();
  },

  _applyDynamicStyles() {
    let style = document.getElementById('duo-dynamic-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'duo-dynamic-style';
      document.head.appendChild(style);
    }
    const rowRules = this._rowGaps
      .map((gap, i) => `.duo-row-${i} { margin-bottom: ${gap}px; }`)
      .join('\n');
    style.textContent = `.duo-red { background: ${RED_BG}; }\n.duo-green { background: ${GREEN_BG}; }\n${rowRules}`;
  },

  _bindChoices() {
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

    const root = document.getElementById('duo-root');
    if (!root) return;

    root.querySelectorAll('.duo-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = btn.dataset.choice;
        const data = choices[choice];
        if (!data) return;
        this._lastChoice = choice;
        this._saved = false;
        this._saveAttempted = false;
        const suggestion = document.getElementById('duo-suggestion');
        if (suggestion) suggestion.innerHTML = `<strong>${data.text}</strong>`;
        this._updateSaveUI();
      });
    });

    root.querySelectorAll('.duo-eye-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eye = btn.dataset.eye === 'OS' ? 'OS' : 'OD';
        if (eye !== this._selectedEye) {
          this._selectedEye = eye;
          this._saved = false;
          this._saveAttempted = false;
        }
        this._updateSaveUI();
      });
    });

    const saveBtn = document.getElementById('duo-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this._saveResult());
    }

    const startBtn = document.getElementById('duo-start-exam-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }

    if (!this._sessionStartedHandler) {
      this._sessionStartedHandler = () => this._updateSaveUI();
      document.addEventListener('exam:session-started', this._sessionStartedHandler);
    }
  },

  _updateSaveUI() {
    const root = document.getElementById('duo-root');
    if (!root) return;

    const selected = this._lastChoice;
    const hasSession = !!window.__currentExam;
    const labels = {
      red: 'Đỏ rõ hơn',
      green: 'Xanh rõ hơn',
      equal: 'Đỏ – Xanh rõ bằng nhau',
    };

    root.querySelectorAll('.duo-choice-btn').forEach((btn) => {
      const active = btn.dataset.choice === selected;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    root.querySelectorAll('.duo-eye-btn').forEach((btn) => {
      const active = btn.dataset.eye === this._selectedEye;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const banner = document.getElementById('duo-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('duo-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu kết quả',
        blockedLabel: 'Lưu kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: !selected || this._saved,
      });
    }

    const status = document.getElementById('duo-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã lưu kết quả Duochrome vào hồ sơ phiên khám.';
      } else if (!selected) {
        status.removeAttribute('data-tone');
        status.textContent = 'Chọn 1 trong 3 kết quả, sau đó bấm “Lưu kết quả”.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = `Đã chọn mắt ${this._selectedEye}: ${labels[selected] || selected} — bấm “Lưu kết quả” để ghi vào hồ sơ.`;
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _saveResult() {
    const choice = this._lastChoice;
    if (!choice) return;

    if (!window.__currentExam) {
      this._saveAttempted = true;
      this._updateSaveUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Duochrome chưa được lưu.', 'warning');
      }
      return;
    }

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
    const payload = {
      testId: this.id,
      test_type: 'Duochrome (Red-Green)',
      eye_tested: this._selectedEye,
      clinical_metrics: {
        'Mắt': this._selectedEye,
        'Kết quả': choiceLabels[choice] || choice,
        'Gợi ý chỉnh cầu': suggestions[choice] || '',
        'Trạng thái': choice === 'equal' ? 'Đã cân bằng' : 'Cần chỉnh cầu và kiểm tra lại',
      },
    };
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved = true;
    this._saveAttempted = false;
    this._updateSaveUI();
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
    this._rowGaps = [];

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

      // Tổng chiều rộng hàng — nới viewBox đủ chứa toàn bộ glyph, không cắt
      // hình tròn O hay ký tự cuối; giữ nguyên kích thước vật tiêu (scale 1:1).
      const rowWidth = pxSize * row.letters.length + gap * (row.letters.length - 1);
      const finalWidth = rowWidth;

      this._rowGaps.push(rowGap);
      html += `<div class="duo-row duo-row-${i}">`;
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
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    const style = document.getElementById('duo-dynamic-style');
    if (style) style.remove();
    this._chartData = [];
    this._rowGaps = [];
    this._lastChoice = null;
    this._selectedEye = 'OD';
    this._saved = false;
    this._saveAttempted = false;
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