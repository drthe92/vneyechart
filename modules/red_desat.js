/**
 * red_desat.js — Red Desaturation Test (Bão hoà màu đỏ)
 * =======================================================
 *
 * Module id: 'neuro-red-desat'
 *
 * Thiết kế: Split-Screen Septum Comparison
 * - Màn hình chia đôi: ngăn TRÁI = OS, ngăn PHẢI = OD.
 * - Vách ngăn dọc ở giữa để bác sĩ đặt tấm che từ sống mũi tới màn hình.
 * - Mỗi ngăn có ô đỏ HSL(0, S%, 50%) và thanh trượt riêng 0–100%.
 * - Quy trình: giữ ô của mắt nhìn XỈN ở 100%, hạ ô của mắt nhìn TƯƠI
 *   xuống đến khi hai bên trông giống nhau.
 * - Kết quả cảm nhận: mắt tươi = 100% (tham chiếu); mắt xỉn =
 *   round(S_xỉn / S_tươi × 100)%; chênh lệch = 100 − cảm nhận mắt xỉn.
 *
 * Lưu ý: đây là so sánh tương đối giữa 2 mắt, không phải đo tuyệt đối.
 */

// ================================================================
//  HSL → RGB (HSL 0°, S%, 50%)
// ================================================================

function hslToRgb(h, s, l) {
  const sNorm = Math.max(0, Math.min(100, s)) / 100;
  const lNorm = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0, g1 = 0, b1 = 0;
  if (hp >= 0 && hp < 1) { r1 = c; g1 = x; b1 = 0; }
  else if (hp >= 1 && hp < 2) { r1 = x; g1 = c; b1 = 0; }
  else if (hp >= 2 && hp < 3) { r1 = 0; g1 = c; b1 = x; }
  else if (hp >= 3 && hp < 4) { r1 = 0; g1 = x; b1 = c; }
  else if (hp >= 4 && hp < 5) { r1 = x; g1 = 0; b1 = c; }
  else { r1 = c; g1 = 0; b1 = x; }
  const m = lNorm - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function rgbCss(rgb) {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

// ================================================================
//  Module
// ================================================================

const redDesatModule = {
  id: 'neuro-red-desat',
  label: 'Bão hoà màu đỏ',
  steps: [0],

  // Mức phát màn hình từng ngăn (0–100)
  _sLeft: 100,
  _sRight: 100,
  _gap: 140,
  _activeSide: 'left',
  _result: null,
  _resultsPid: null,
  _boundKeydown: null,
  _prevBoardPadding: '',
  _prevBoardOverflow: '',

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    // Reset khi đổi bệnh nhân, giữ giá trị khi re-render cùng bệnh nhân.
    const pid = localStorage.getItem('currentPatientId') || 'anonymous';
    if (this._resultsPid !== pid) {
      this._resultsPid = pid;
      this._sLeft = 100;
      this._sRight = 100;
      this._gap = 140;
      this._activeSide = 'left';
    }

    // Nền xám phủ toàn vùng đo (bỏ padding trắng của display-board).
    this._prevBoardPadding = board.style.padding;
    this._prevBoardOverflow = board.style.overflow;
    board.style.padding = '0';
    board.style.overflow = 'hidden';

    board.innerHTML = `
      <div class="rds-root">
        <div class="rds-badge">
          Vạch đặt tấm che dọc giữa 2 mắt — Hãy giảm thanh trượt của bên nhìn <b>ĐỎ TƯƠI HƠN</b>
          cho đến khi 2 bên giống màu nhau
        </div>

        <div class="rds-stage">
          <div class="rds-pair" id="rds-pair" style="--rds-gap:${this._gap}px;">
            <section class="rds-side ${this._activeSide === 'left' ? 'active' : ''}" data-side="left">
              <h3 class="rds-title">MẮT TRÁI (OS) — Ngăn Trái</h3>
              <div class="rds-square" id="rds-square-left" aria-label="Ô đỏ mắt trái"></div>
              <div class="rds-controls">
                <div class="rds-slider-row">
                  <button type="button" class="rds-step-btn" data-side="left" data-delta="-5" title="Giảm 5%">▼ (-5%)</button>
                  <input type="range" id="rds-slider-left" min="0" max="100" step="1" value="${this._sLeft}" aria-label="Độ bão hoà màn hình mắt trái">
                  <button type="button" class="rds-step-btn" data-side="left" data-delta="5" title="Tăng 5%">▲ (+5%)</button>
                </div>
                <div class="rds-readout">Mức phát màn hình OS: <strong id="rds-value-left">${this._sLeft}%</strong></div>
              </div>
            </section>

            <section class="rds-side ${this._activeSide === 'right' ? 'active' : ''}" data-side="right">
              <h3 class="rds-title">MẮT PHẢI (OD) — Ngăn Phải</h3>
              <div class="rds-square" id="rds-square-right" aria-label="Ô đỏ mắt phải"></div>
              <div class="rds-controls">
                <div class="rds-slider-row">
                  <button type="button" class="rds-step-btn" data-side="right" data-delta="-5" title="Giảm 5%">▼ (-5%)</button>
                  <input type="range" id="rds-slider-right" min="0" max="100" step="1" value="${this._sRight}" aria-label="Độ bão hoà màn hình mắt phải">
                  <button type="button" class="rds-step-btn" data-side="right" data-delta="5" title="Tăng 5%">▲ (+5%)</button>
                </div>
                <div class="rds-readout">Mức phát màn hình OD: <strong id="rds-value-right">${this._sRight}%</strong></div>
              </div>
            </section>
          </div>

          <div class="rds-septum" aria-hidden="true"></div>
        </div>

        <div class="rds-gap-row">
          <label for="rds-gap">Khoảng cách 2 ô đỏ (Septum Gap): <strong id="rds-gap-value">${this._gap}px</strong></label>
          <input type="range" id="rds-gap" min="40" max="320" step="10" value="${this._gap}" aria-label="Khoảng cách giữa hai ô đỏ">
        </div>

        <div class="rds-result" id="rds-result">
          <div class="rds-result-title">Kết quả cảm nhận bão hoà đỏ</div>
          <div class="rds-screen-line" id="rds-screen-line"></div>
          <div class="rds-result-grid">
            <div class="rds-eye-card">
              <div class="rds-eye-name">Mắt Phải (OD)</div>
              <div class="rds-eye-value" id="rds-od-perceived">100%</div>
              <div class="rds-eye-note" id="rds-od-note">Tham chiếu</div>
            </div>
            <div class="rds-eye-card">
              <div class="rds-eye-name">Mắt Trái (OS)</div>
              <div class="rds-eye-value" id="rds-os-perceived">100%</div>
              <div class="rds-eye-note" id="rds-os-note">Tham chiếu</div>
            </div>
            <div class="rds-eye-card rds-delta-card">
              <div class="rds-eye-name">Chênh lệch OD/OS</div>
              <div class="rds-eye-value" id="rds-delta">0%</div>
              <div class="rds-eye-note" id="rds-weaker">Không (Cân bằng)</div>
            </div>
          </div>
          <div class="rds-warning" id="rds-warning"></div>
          <div class="rds-actions">
            <button type="button" class="rds-btn rds-btn-reset" id="rds-reset">↺ Đặt lại 100%</button>
            <button type="button" class="rds-btn rds-btn-save" id="rds-save">Lưu kết quả vào bệnh án</button>
          </div>
          <div class="rds-hint">← → chọn ngăn · ↑ ↓ giảm/tăng 5% (Shift: 1%) · R đặt lại · Enter lưu</div>
        </div>
      </div>

      <style>
        .rds-root {
          width: 100%;
          height: 100%;
          min-height: 0;
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 12px 16px 16px;
          box-sizing: border-box;
          background: #808080;
          color: #f8fafc;
          font-family: 'Segoe UI', system-ui, sans-serif;
          overflow-y: auto;
        }
        .rds-badge {
          flex-shrink: 0;
          align-self: center;
          max-width: 96%;
          background: rgba(255, 255, 255, 0.94);
          color: #0f172a;
          border: 1px solid #e5e7eb;
          border-radius: 999px;
          padding: 7px 16px;
          font-size: 0.82rem;
          line-height: 1.35;
          text-align: center;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.15);
        }
        .rds-stage {
          position: relative;
          flex: 1;
          min-height: 390px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .rds-pair {
          display: flex;
          align-items: flex-start;
          justify-content: center;
          gap: var(--rds-gap, 140px);
          width: 100%;
        }
        .rds-side {
          --rds-square: clamp(150px, 22vw, 280px);
          width: max(var(--rds-square), 220px);
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          padding: 10px;
          border-radius: 14px;
          box-sizing: border-box;
          transition: background 0.15s, box-shadow 0.15s;
        }
        .rds-side.active {
          background: rgba(255, 255, 255, 0.08);
          box-shadow: 0 0 0 2px #93c5fd;
        }
        .rds-title {
          margin: 0;
          font-size: 0.92rem;
          font-weight: 800;
          letter-spacing: 0.02em;
          color: #ffffff;
          text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
          text-align: center;
        }
        .rds-square {
          width: var(--rds-square);
          height: var(--rds-square);
          border-radius: 20px;
          border: 2px solid rgba(0, 0, 0, 0.2);
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.2);
          background: #ff0000;
          pointer-events: none;
        }
        .rds-side.active .rds-square {
          outline: 4px solid #93c5fd;
          outline-offset: 4px;
        }
        .rds-controls {
          width: 100%;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .rds-slider-row {
          display: flex;
          align-items: center;
          gap: 6px;
          width: 100%;
        }
        .rds-slider-row input[type="range"] {
          flex: 1;
          min-width: 70px;
          accent-color: #b91c1c;
          cursor: pointer;
        }
        .rds-step-btn {
          flex-shrink: 0;
          padding: 6px 7px;
          border: 1px solid rgba(255, 255, 255, 0.5);
          border-radius: 7px;
          background: rgba(255, 255, 255, 0.12);
          color: #fff;
          font-size: 0.72rem;
          font-weight: 700;
          cursor: pointer;
        }
        .rds-step-btn:hover { background: rgba(255, 255, 255, 0.24); }
        .rds-readout {
          font-size: 0.8rem;
          color: #f1f5f9;
          text-align: center;
          font-weight: 600;
        }
        .rds-readout strong { color: #fff; font-variant-numeric: tabular-nums; }
        .rds-septum {
          position: absolute;
          left: 50%;
          top: 0;
          bottom: 0;
          width: 0;
          border-left: 4px dashed #e5e7eb;
          transform: translateX(-2px);
          pointer-events: none;
          z-index: 1;
        }
        .rds-gap-row {
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          flex-wrap: wrap;
          color: #f8fafc;
          font-size: 0.8rem;
        }
        .rds-gap-row input[type="range"] {
          width: min(360px, 50vw);
          accent-color: #f8fafc;
          cursor: pointer;
        }
        .rds-result {
          flex-shrink: 0;
          width: min(980px, 100%);
          align-self: center;
          background: rgba(255, 255, 255, 0.97);
          color: #0f172a;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
          padding: 12px 16px;
          box-shadow: 0 8px 26px rgba(0, 0, 0, 0.18);
        }
        .rds-result-title {
          font-size: 0.82rem;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #475569;
          margin-bottom: 4px;
        }
        .rds-screen-line {
          font-size: 0.8rem;
          color: #64748b;
          margin-bottom: 8px;
        }
        .rds-result-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
        }
        .rds-eye-card {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 7px 10px;
        }
        .rds-eye-name {
          font-size: 0.72rem;
          font-weight: 800;
          color: #64748b;
          text-transform: uppercase;
          letter-spacing: 0.04em;
        }
        .rds-eye-value {
          font-size: 1.35rem;
          font-weight: 800;
          line-height: 1.15;
          color: #0f172a;
          font-variant-numeric: tabular-nums;
        }
        .rds-eye-note {
          font-size: 0.72rem;
          color: #475569;
          line-height: 1.3;
        }
        .rds-delta-card .rds-eye-value { color: #b91c1c; }
        .rds-warning {
          margin-top: 8px;
          padding: 8px 10px;
          border-radius: 9px;
          font-size: 0.78rem;
          font-weight: 700;
          line-height: 1.4;
        }
        .rds-warning.ok { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
        .rds-warning.mild { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
        .rds-warning.danger { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; }
        .rds-actions {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
          margin-top: 10px;
          flex-wrap: wrap;
        }
        .rds-btn {
          padding: 8px 14px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          background: #fff;
          color: #334155;
          font-size: 0.82rem;
          font-weight: 700;
          cursor: pointer;
        }
        .rds-btn:hover { background: #f1f5f9; }
        .rds-btn-save { background: #15803d; border-color: #15803d; color: #fff; }
        .rds-btn-save:hover { background: #166534; }
        .rds-hint {
          margin-top: 6px;
          font-size: 0.7rem;
          color: #94a3b8;
          text-align: right;
        }
        @media (max-width: 760px) {
          .rds-result-grid { grid-template-columns: 1fr; }
          .rds-pair { gap: min(var(--rds-gap, 140px), 40px); }
        }
      </style>
    `;

    this._wireControls();
    this._bindKeydown();
    this._updateAll();
  },

  _wireControls() {
    const leftSlider = document.getElementById('rds-slider-left');
    const rightSlider = document.getElementById('rds-slider-right');
    const gapSlider = document.getElementById('rds-gap');
    const saveBtn = document.getElementById('rds-save');
    const resetBtn = document.getElementById('rds-reset');

    const setSide = (side) => {
      this._activeSide = side;
      document.querySelectorAll('.rds-side').forEach((el) => {
        el.classList.toggle('active', el.dataset.side === side);
      });
    };

    if (leftSlider) {
      leftSlider.addEventListener('input', () => {
        this._sLeft = parseInt(leftSlider.value, 10) || 0;
        setSide('left');
        this._updateAll();
      });
    }
    if (rightSlider) {
      rightSlider.addEventListener('input', () => {
        this._sRight = parseInt(rightSlider.value, 10) || 0;
        setSide('right');
        this._updateAll();
      });
    }
    if (gapSlider) {
      gapSlider.addEventListener('input', () => {
        this._gap = parseInt(gapSlider.value, 10) || 140;
        this._updateAll();
      });
    }
    if (saveBtn) saveBtn.addEventListener('click', () => this._saveResult());
    if (resetBtn) resetBtn.addEventListener('click', () => {
      this._sLeft = 100;
      this._sRight = 100;
      this._updateAll();
    });

    document.querySelectorAll('.rds-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const side = btn.dataset.side;
        const delta = parseInt(btn.dataset.delta, 10) || 0;
        if (side === 'left') this._sLeft = Math.max(0, Math.min(100, this._sLeft + delta));
        else this._sRight = Math.max(0, Math.min(100, this._sRight + delta));
        setSide(side);
        this._updateAll();
      });
    });

    document.querySelectorAll('.rds-side').forEach((sideEl) => {
      sideEl.addEventListener('pointerdown', () => setSide(sideEl.dataset.side));
      sideEl.addEventListener('focusin', () => setSide(sideEl.dataset.side));
    });
  },

  _computeResult() {
    const left = this._sLeft;
    const right = this._sRight;

    if (left === right) {
      return {
        od: 100,
        os: 100,
        delta: 0,
        weaker: 'Không (Cân bằng)',
        weakerValue: null,
        otherValue: null,
        left,
        right,
      };
    }

    if (left < right) {
      // Ngăn trái OS bị hạ → OS là mắt tươi (tham chiếu), OD là mắt xỉn.
      const od = Math.max(0, Math.min(100, Math.round((left / right) * 100)));
      return {
        od,
        os: 100,
        delta: 100 - od,
        weaker: 'Mắt Phải (OD)',
        weakerValue: od,
        otherValue: 100,
        left,
        right,
      };
    }

    // Ngăn phải OD bị hạ → OD là mắt tươi (tham chiếu), OS là mắt xỉn.
    const os = Math.max(0, Math.min(100, Math.round((right / left) * 100)));
    return {
      od: 100,
      os,
      delta: 100 - os,
      weaker: 'Mắt Trái (OS)',
      weakerValue: os,
      otherValue: 100,
      left,
      right,
    };
  },

  _warningFor(result) {
    if (result.delta === 0) {
      return {
        cls: 'ok',
        text: '✓ Hai mắt cảm nhận bão hòa màu đỏ cân bằng (OD: 100%, OS: 100%).',
      };
    }
    if (result.delta < 15) {
      return {
        cls: 'mild',
        text: `ℹ️ Chênh lệch nhẹ (${result.delta}%) tại ${result.weaker} — trong giới hạn theo dõi.`,
      };
    }
    return {
      cls: 'danger',
      text: `⚠️ ${result.weaker} suy giảm bão hòa màu đỏ ${result.delta}% (chỉ đạt ${result.weakerValue}% so với ${result.otherValue}%) — nghi ngờ tổn thương dẫn truyền dây thần kinh thị giác (Optic Neuropathy), khuyến nghị kiểm tra RAPD (Marcus Gunn).`,
    };
  },

  _updateAll() {
    const leftColor = rgbCss(hslToRgb(0, this._sLeft, 50));
    const rightColor = rgbCss(hslToRgb(0, this._sRight, 50));

    const leftSquare = document.getElementById('rds-square-left');
    const rightSquare = document.getElementById('rds-square-right');
    if (leftSquare) leftSquare.style.background = leftColor;
    if (rightSquare) rightSquare.style.background = rightColor;

    const leftVal = document.getElementById('rds-value-left');
    const rightVal = document.getElementById('rds-value-right');
    if (leftVal) leftVal.textContent = `${this._sLeft}%`;
    if (rightVal) rightVal.textContent = `${this._sRight}%`;

    const leftSlider = document.getElementById('rds-slider-left');
    const rightSlider = document.getElementById('rds-slider-right');
    const gapSlider = document.getElementById('rds-gap');
    if (leftSlider) leftSlider.value = this._sLeft;
    if (rightSlider) rightSlider.value = this._sRight;
    if (gapSlider) gapSlider.value = this._gap;

    const pair = document.getElementById('rds-pair');
    if (pair) pair.style.setProperty('--rds-gap', `${this._gap}px`);
    const gapVal = document.getElementById('rds-gap-value');
    if (gapVal) gapVal.textContent = `${this._gap}px`;

    const result = this._computeResult();
    const warning = this._warningFor(result);
    this._result = { ...result, warning: warning.text };

    const screenLine = document.getElementById('rds-screen-line');
    if (screenLine) {
      screenLine.textContent = `Mức phát màn hình: Ngăn Trái (OS) ${this._sLeft}% · Ngăn Phải (OD) ${this._sRight}%`;
    }
    const odEl = document.getElementById('rds-od-perceived');
    const osEl = document.getElementById('rds-os-perceived');
    const deltaEl = document.getElementById('rds-delta');
    const odNote = document.getElementById('rds-od-note');
    const osNote = document.getElementById('rds-os-note');
    const weakerEl = document.getElementById('rds-weaker');
    const warnEl = document.getElementById('rds-warning');

    if (odEl) odEl.textContent = `${result.od}%`;
    if (osEl) osEl.textContent = `${result.os}%`;
    if (deltaEl) deltaEl.textContent = `${result.delta}%`;
    if (weakerEl) weakerEl.textContent = result.weaker;

    if (odNote && osNote) {
      if (result.delta === 0) {
        odNote.textContent = 'Tham chiếu — cân bằng';
        osNote.textContent = 'Tham chiếu — cân bằng';
      } else if (result.weaker === 'Mắt Phải (OD)') {
        odNote.textContent = `Mắt nhìn xỉn hơn — giảm ${result.delta}%`;
        osNote.textContent = 'Mắt nhìn tươi hơn / Tham chiếu';
      } else {
        odNote.textContent = 'Mắt nhìn tươi hơn / Tham chiếu';
        osNote.textContent = `Mắt nhìn xỉn hơn — giảm ${result.delta}%`;
      }
    }

    if (warnEl) {
      warnEl.className = `rds-warning ${warning.cls}`;
      warnEl.textContent = warning.text;
    }
  },

  _bindKeydown() {
    if (this._boundKeydown) return;
    this._boundKeydown = (e) => {
      // Không xử lý khi đang gõ / menu / modal.
      // Range của 2 ngăn vẫn cho phím toàn cục điều khiển (active side + ±5%);
      // riêng slider khoảng cách để trình duyệt xử lý native.
      const t = e.target;
      const isRange = !!(t && t.tagName === 'INPUT' && t.type === 'range');
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ||
          (t.tagName === 'INPUT' && !isRange))) return;
      if (t && t.id === 'rds-gap') return;
      try {
        const sb = document.getElementById('sidebar');
        if (sb && !sb.classList.contains('sidebar-hidden')) return;
      } catch (err) { /* ignore */ }
      const blocking = Array.from(document.querySelectorAll(
        '.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay'
      )).some((el) => {
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
      });
      if (blocking) return;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        this._activeSide = e.key === 'ArrowLeft' ? 'left' : 'right';
        document.querySelectorAll('.rds-side').forEach((el) => {
          el.classList.toggle('active', el.dataset.side === this._activeSide);
        });
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 5;
        const delta = e.key === 'ArrowUp' ? step : -step;
        if (this._activeSide === 'left') this._sLeft = Math.max(0, Math.min(100, this._sLeft + delta));
        else this._sRight = Math.max(0, Math.min(100, this._sRight + delta));
        this._updateAll();
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        this._sLeft = 100;
        this._sRight = 100;
        this._updateAll();
        return;
      }
      if (e.key === 'Enter' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this._saveResult();
      }
    };
    document.addEventListener('keydown', this._boundKeydown);
  },

  _saveResult() {
    const result = this._result || this._computeResult();
    const warning = result.warning || this._warningFor(result).text;
    const value = `OD: ${result.od}% | OS: ${result.os}% (Chênh lệch: ${result.delta}%)`;
    const cal = window.__calibrator;
    const distanceM = (cal && cal.distanceM > 0) ? cal.distanceM : null;
    const metrics = {
      // Cự ly đã đo (bài Nhìn Gần 0.4m) — ghi rõ để báo cáo không hiểu nhầm.
      'Khoảng cách (m)': distanceM,
      'Cảm nhận Mắt Phải (OD)': `${result.od}%`,
      'Cảm nhận Mắt Trái (OS)': `${result.os}%`,
      'Mắt nhìn xỉn hơn': result.weaker,
      'Chênh lệch OD/OS': `${result.delta}%`,
      'Mức phát màn hình (Trái OS / Phải OD)': `${this._sLeft}% / ${this._sRight}%`,
      'Cảnh báo lâm sàng': warning,
    };

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: {
        test_type: 'Red Desaturation (Bão hoà màu đỏ)',
        eye: 'OU (So sánh 2 mắt qua vách ngăn)',
        value,
        clinical_metrics: metrics,
        metrics,
        is_manual_entry: false,
      },
      bubbles: true,
    }));

    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast(`Đã lưu Red Desaturation: ${value}`, 'success');
    }
  },

  cleanup() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown);
      this._boundKeydown = null;
    }
    const board = document.getElementById('display-board');
    if (board) {
      board.style.padding = this._prevBoardPadding || '';
      board.style.overflow = this._prevBoardOverflow || '';
    }
    this._canvas = null;
    this._ctx = null;
  },

  randomize() {
    // Không dùng Space để đổi ngẫu nhiên; giữ nguyên kết quả đang chỉnh.
  },
};

export default redDesatModule;
export { redDesatModule, hslToRgb };
