/**
 * accommodation_test.js — Điều tiết (Accommodation) & Flipper ±2.00D
 * ======================================================================
 * Module id: 'accommodation'
 *
 * Công cụ lâm sàng:
 *  1. Nhập Tuổi + Điểm cận điều tiết (NPA, cm) cho OD / OS / OU.
 *     AA đo = 100 / NPA(cm)  (Diop)
 *  2. So sánh với phương trình Hofstetter:
 *       AA trung bình = 18.5 − 0.30 × Tuổi
 *       AA tối thiểu = 15.0 − 0.25 × Tuổi
 *     Cảnh báo Thiểu năng điều tiết khi AA đo < AA min − 2.00 D.
 *  3. Đồng hồ 60 giây đo Linh hoạt điều tiết bằng kính Flipper ±2.00 D:
 *       - Monocular: ngưỡng ≥ 11 cpm
 *       - Binocular: ngưỡng ≥ 8 cpm
 *       - Mỗi lần lật = 0.5 chu kỳ; 2 lần lật = 1 cpm.
 *
 * Không phụ thuộc WebGL. Nền trắng, chữ tương phản cao, nút lớn cho GS10.
 */

import { SLOAN } from './optotype_paths.js';

const FLIPPER_SECONDS = 60;
const MONO_THRESHOLD_CPM = 11;
const BINO_THRESHOLD_CPM = 8;

function clampNumber(v, min, max) {
  const n = parseFloat(v);
  if (isNaN(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

const accommodationModule = {
  id: 'accommodation',
  label: 'Điều tiết',
  customControls: true,
  steps: ['test'],

  _timer: null,
  _remaining: FLIPPER_SECONDS,
  _flips: 0,
  _running: false,
  _mode: 'mono',
  _boundKeydown: null,
  _targetIndex: 0,
  // 6 tiêu bản nhìn gần, mỗi tiêu bản 3 chữ Sloan (khôi phục dãy 1/6 của
  // module Điều tiết gốc, nay dùng chữ chuẩn thay vì ký hiệu).
  _targets: [
    ['C', 'D', 'H'],
    ['K', 'N', 'O'],
    ['R', 'S', 'V'],
    ['Z', 'C', 'D'],
    ['H', 'K', 'N'],
    ['O', 'R', 'S'],
  ],

  render() {
    const board = document.getElementById('display-board');
    if (!board) return;

    // Module dùng window-capture cho các phím của mình (Space/OK/arrows) nên
    // KHÔNG cần suspend UniversalInput toàn cục. Nhờ vậy 4 phím mũi tên vẫn
    // dùng để đổi 6 tiêu bản nhìn gần, và các bài test sau không bị kẹt phím.
    // Nếu back() từ bài khác để lại cờ suspend, trả lại ngay.
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
    board.innerHTML = `
      <div class="acc-wrap" style="width:100%;height:100%;overflow-y:auto;background:#FFFFFF;color:#0f172a;font-family:'Segoe UI',system-ui,sans-serif;box-sizing:border-box;padding:18px;">
        <div style="max-width:1180px;margin:0 auto;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <div>
              <h2 style="margin:0;font-size:1.45rem;color:#0056b3;">Điều tiết &amp; Flipper ±2.00 D</h2>
              <p style="margin:4px 0 0;color:#64748b;font-size:0.85rem;">6 tiêu bản nhìn gần + Máy tính Hofstetter + Đồng hồ Flipper 60 giây.</p>
            </div>
            <div style="font-size:0.8rem;background:#eff6ff;border:1px solid #bfdbfe;color:#1d4ed8;border-radius:999px;padding:6px 12px;font-weight:600;">Khoảng cách gần: ${Math.round((window.__calibrator?.distanceNearM || 0.4) * 100)} cm</div>
          </div>

          <div class="acc-grid">
            <!-- ===== TIÊU BẢN NHÌN GẦN 1/6 ===== -->
            <section style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <h3 style="margin:0;font-size:1rem;color:#0f172a;">Tiêu bản nhìn gần</h3>
                <span id="acc-target-index" style="font-size:0.85rem;font-weight:800;color:#0056b3;background:#eff6ff;border:1px solid #bfdbfe;border-radius:999px;padding:4px 12px;">1 / 6</span>
              </div>
              <div id="acc-target-letters" aria-label="Tiêu bản nhìn gần hiện tại"
                   style="display:flex;justify-content:center;align-items:center;gap:22px;min-height:230px;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:12px;"></div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <button id="acc-target-prev" class="acc-btn" type="button" title="Tiêu bản trước (← / ↑)">← Trước</button>
                <span style="font-size:0.75rem;color:#64748b;text-align:center;">Dùng ← ↑ / → ↓ hoặc click</span>
                <button id="acc-target-next" class="acc-btn" type="button" title="Tiêu bản sau (→ / ↓)">Sau →</button>
              </div>
            </section>

            <div class="acc-controls">
              <!-- ===== PHẦN 1: HOFSTETTER ===== -->
          <section style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin-bottom:16px;">
            <h3 style="margin:0 0 12px;font-size:1rem;color:#0f172a;">1) Biên độ điều tiết (Hofstetter)</h3>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px;">
              <label class="acc-field">Tuổi (năm)
                <input id="acc-age" class="acc-input" type="number" min="5" max="100" step="1" inputmode="numeric" placeholder="VD: 45">
              </label>
              <label class="acc-field">NPA OD (cm)
                <input id="acc-npa-od" class="acc-input" type="number" min="2" max="200" step="0.5" inputmode="decimal" placeholder="VD: 12">
              </label>
              <label class="acc-field">NPA OS (cm)
                <input id="acc-npa-os" class="acc-input" type="number" min="2" max="200" step="0.5" inputmode="decimal" placeholder="VD: 12">
              </label>
              <label class="acc-field">NPA OU (cm)
                <input id="acc-npa-ou" class="acc-input" type="number" min="2" max="200" step="0.5" inputmode="decimal" placeholder="VD: 11">
              </label>
            </div>
            <button id="acc-calc-btn" class="acc-btn acc-btn-primary" type="button">Tính &amp; đánh giá</button>
            <div id="acc-result" style="margin-top:14px;display:none;"></div>
          </section>

          <!-- ===== PHẦN 2: FLIPPER ===== -->
          <section style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;">
            <h3 style="margin:0 0 12px;font-size:1rem;color:#0f172a;">2) Linh hoạt điều tiết — Flipper ±2.00 D (60 giây)</h3>
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-bottom:12px;">
              <label class="acc-field" style="min-width:210px;">Chế độ
                <select id="acc-flipper-mode" class="acc-input">
                  <option value="mono">Đơn thị (OD/OS) — ngưỡng ≥ 11 cpm</option>
                  <option value="bino">Hai mắt (OU) — ngưỡng ≥ 8 cpm</option>
                </select>
              </label>
              <button id="acc-flipper-start" class="acc-btn acc-btn-primary" type="button">▶ Bắt đầu 60 giây</button>
              <button id="acc-flipper-reset" class="acc-btn" type="button">↺ Đặt lại</button>
            </div>
            <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:12px;">
              <button id="acc-flip-btn" class="acc-btn acc-flip" type="button" disabled>
                Lật kính / +0.5 chu kỳ <span style="font-size:0.8em;color:#64748b;">[Space / OK]</span>
              </button>
              <div id="acc-flipper-live" style="font-size:0.95rem;font-weight:700;color:#0f172a;">
                60s · Số lần lật: 0 · 0.0 cpm
              </div>
            </div>
            <div id="acc-flipper-result" style="font-size:0.9rem;color:#475569;"></div>
            <p style="font-size:0.78rem;color:#64748b;margin:10px 0 0;">
              Cách tính: 2 lần lật = 1 chu kỳ. Tốc độ (cpm) = số lần lật / 2 trong 60 giây.
              Ngưỡng tham chiếu: Đơn thị ≥ ${MONO_THRESHOLD_CPM} cpm; Hai mắt ≥ ${BINO_THRESHOLD_CPM} cpm.
            </p>
              </section>
            </div><!-- /acc-controls -->
          </div><!-- /acc-grid -->

          <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:16px;">
            <button id="acc-save-btn" class="acc-btn acc-btn-save" type="button">Lưu &amp; gửi kết quả</button>
          </div>
        </div>
      </div>
      <style>
        .acc-grid { display:grid;grid-template-columns:minmax(0,1.15fr) minmax(340px,0.85fr);gap:16px;align-items:start; }
        .acc-controls { display:flex;flex-direction:column;gap:16px;min-width:0; }
        @media (max-width: 900px) { .acc-grid { grid-template-columns: 1fr; } }
        .acc-field { display:flex;flex-direction:column;gap:6px;font-size:0.82rem;font-weight:600;color:#334155; }
        .acc-input { width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font-size:1rem;font-weight:500; }
        .acc-input:focus { outline:2px solid #93c5fd;border-color:#3b82f6; }
        .acc-btn { padding:10px 16px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#334155;font-size:0.92rem;font-weight:700;cursor:pointer; }
        .acc-btn:hover { background:#f1f5f9; }
        .acc-btn-primary { background:#0056b3;border-color:#0056b3;color:#fff; }
        .acc-btn-primary:hover { background:#004494; }
        .acc-btn-save { background:#15803d;border-color:#15803d;color:#fff; }
        .acc-btn-save:hover { background:#166534; }
        .acc-flip { min-width:280px;min-height:54px;border:2px solid #0056b3;color:#0056b3;background:#eff6ff;font-size:1rem; }
        .acc-flip:disabled { opacity:0.45;cursor:not-allowed; }
        .acc-aa-table { width:100%;border-collapse:collapse;font-size:0.85rem;background:#fff;border-radius:10px;overflow:hidden; }
        .acc-aa-table th,.acc-aa-table td { padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left; }
        .acc-aa-table th { background:#e2e8f0;color:#0f172a;font-size:0.78rem;text-transform:uppercase;letter-spacing:.03em; }
        .acc-warn { background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;padding:10px 12px;border-radius:9px;font-weight:700;margin-top:10px; }
        .acc-ok { background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:10px 12px;border-radius:9px;font-weight:700;margin-top:10px; }
        .acc-sub { background:#fffbeb;border:1px solid #fde68a;color:#92400e;padding:10px 12px;border-radius:9px;font-weight:600;margin-top:10px; }
      </style>
    `;

    this._bindUI();
    this._bindKeydown();
    this._renderTarget();
  },

  _bindUI() {
    const calcBtn = document.getElementById('acc-calc-btn');
    const saveBtn = document.getElementById('acc-save-btn');
    const startBtn = document.getElementById('acc-flipper-start');
    const resetBtn = document.getElementById('acc-flipper-reset');
    const flipBtn = document.getElementById('acc-flip-btn');
    const modeSel = document.getElementById('acc-flipper-mode');
    const targetPrev = document.getElementById('acc-target-prev');
    const targetNext = document.getElementById('acc-target-next');

    if (calcBtn) calcBtn.addEventListener('click', () => this._calculate());
    if (targetPrev) targetPrev.addEventListener('click', () => this._changeTarget(-1));
    if (targetNext) targetNext.addEventListener('click', () => this._changeTarget(1));
    if (saveBtn) saveBtn.addEventListener('click', () => this._save());
    if (startBtn) startBtn.addEventListener('click', () => this._startTimer());
    if (resetBtn) resetBtn.addEventListener('click', () => this._resetTimer());
    if (flipBtn) flipBtn.addEventListener('click', () => this._countFlip());
    if (modeSel) modeSel.addEventListener('change', () => {
      this._mode = modeSel.value === 'bino' ? 'bino' : 'mono';
      this._updateTimerUI();
    });
  },

  _targetHTML(index) {
    const triplet = this._targets[index] || this._targets[0];
    return triplet.map((letter) => {
      const path = SLOAN[letter] || '';
      return `<svg viewBox="0 0 5 5" width="96" height="96" xmlns="http://www.w3.org/2000/svg" aria-label="${letter}" style="flex-shrink:0;">${path}</svg>`;
    }).join('');
  },

  _renderTarget() {
    const box = document.getElementById('acc-target-letters');
    const idxEl = document.getElementById('acc-target-index');
    if (box) box.innerHTML = this._targetHTML(this._targetIndex);
    if (idxEl) idxEl.textContent = `${this._targetIndex + 1} / ${this._targets.length}`;
  },

  _changeTarget(delta) {
    const n = this._targets.length;
    this._targetIndex = ((this._targetIndex + delta) % n + n) % n;
    this._renderTarget();
  },

  _readInputs() {
    return {
      age: clampNumber(document.getElementById('acc-age')?.value, 5, 100),
      od: clampNumber(document.getElementById('acc-npa-od')?.value, 2, 200),
      os: clampNumber(document.getElementById('acc-npa-os')?.value, 2, 200),
      ou: clampNumber(document.getElementById('acc-npa-ou')?.value, 2, 200),
    };
  },

  _calculate() {
    const { age, od, os, ou } = this._readInputs();
    const out = document.getElementById('acc-result');
    if (!out) return;

    this._lastCalc = null;

    if (age === null) {
      out.style.display = 'block';
      out.innerHTML = '<div class="acc-sub">Vui lòng nhập Tuổi (5–100) để tính ngưỡng Hofstetter.</div>';
      return;
    }

    const expected = 18.5 - 0.30 * age;
    const minAA = Math.max(0, 15.0 - 0.25 * age);
    const rows = [];
    const pushEye = (label, npa) => {
      if (npa === null) return;
      const aa = 100 / npa;
      let assessment;
      let cls;
      if (aa < minAA - 2.0) {
        assessment = '⚠️ Thiểu năng điều tiết (Accommodative Insufficiency)';
        cls = 'acc-warn';
      } else if (aa < minAA) {
        assessment = 'Dưới ngưỡng tối thiểu sinh lý — cần theo dõi';
        cls = 'acc-sub';
      } else {
        assessment = 'Trong giới hạn tham chiếu';
        cls = 'acc-ok';
      }
      rows.push({ label, npa, aa, assessment, cls });
    };
    pushEye('OD', od);
    pushEye('OS', os);
    pushEye('OU', ou);

    this._lastCalc = {
      age,
      expected: round1(expected),
      minAA: round1(minAA),
      eyes: rows.map((r) => ({ label: r.label, npa: r.npa, aa: round1(r.aa), assessment: r.assessment })),
    };

    out.style.display = 'block';
    out.innerHTML = `
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:10px;font-size:0.85rem;">
        <span style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:6px 10px;">Hofstetter TB: <b>${expected.toFixed(1)} D</b></span>
        <span style="background:#fef3c7;border:1px solid #fde68a;border-radius:8px;padding:6px 10px;">Hofstetter Min: <b>${minAA.toFixed(1)} D</b></span>
        <span style="background:#f1f5f9;border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;">Cảnh báo nếu AA &lt; Min − 2.0 D = <b>${Math.max(0, minAA - 2).toFixed(1)} D</b></span>
      </div>
      <table class="acc-aa-table">
        <thead><tr><th>Mắt</th><th>NPA (cm)</th><th>AA đo (D)</th><th>Đánh giá</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map((r) => `<tr><td><b>${r.label}</b></td><td>${r.npa}</td><td><b>${r.aa.toFixed(1)}</b></td><td class="${r.cls}" style="padding:6px 8px;">${r.assessment}</td></tr>`).join('') : '<tr><td colspan="4" style="color:#64748b;">Chưa nhập NPA cho mắt nào.</td></tr>'}
        </tbody>
      </table>
      ${rows.some((r) => r.cls === 'acc-warn') ? '<div class="acc-warn">⚠️ Có mắt dưới ngưỡng tối thiểu − 2.0 D. Đánh giá thêm triệu chứng mỏi mắt, nhìn mờ khi đọc gần và khả năng điều tiết lâu dài.</div>' : ''}
    `;
  },

  _startTimer() {
    if (this._running) return;
    this._running = true;
    this._remaining = FLIPPER_SECONDS;
    this._flips = 0;
    this._lastFlipper = null;
    const startBtn = document.getElementById('acc-flipper-start');
    const flipBtn = document.getElementById('acc-flip-btn');
    if (startBtn) startBtn.disabled = true;
    if (flipBtn) flipBtn.disabled = false;
    this._updateTimerUI();

    this._timer = setInterval(() => {
      this._remaining = Math.max(0, this._remaining - 1);
      this._updateTimerUI();
      if (this._remaining <= 0) this._stopTimer(true);
    }, 1000);
  },

  _stopTimer(finished = false) {
    this._running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    const startBtn = document.getElementById('acc-flipper-start');
    const flipBtn = document.getElementById('acc-flip-btn');
    if (startBtn) startBtn.disabled = false;
    if (flipBtn) flipBtn.disabled = true;
    this._updateTimerUI(finished);
  },

  _resetTimer() {
    this._stopTimer(false);
    this._remaining = FLIPPER_SECONDS;
    this._flips = 0;
    this._lastFlipper = null;
    this._updateTimerUI();
  },

  _countFlip() {
    if (!this._running) return;
    this._flips += 1;
    this._updateTimerUI();
  },

  _updateTimerUI(finished = false) {
    const live = document.getElementById('acc-flipper-live');
    const result = document.getElementById('acc-flipper-result');
    const cpm = this._flips / 2; // 60 giây = 1 phút
    if (live) {
      live.textContent = `${this._remaining}s · Số lần lật: ${this._flips} · ${cpm.toFixed(1)} cpm`;
    }
    if (!result) return;

    if (this._running) {
      result.innerHTML = `<span style="color:#1d4ed8;font-weight:700;">Đang đo… bấm Space / OK hoặc nút "Lật kính" mỗi lần bệnh nhân đọc rõ.</span>`;
      return;
    }

    if (this._remaining === FLIPPER_SECONDS && this._flips === 0 && !finished) {
      result.innerHTML = '<span style="color:#64748b;">Bấm "Bắt đầu 60 giây" để đo.</span>';
      return;
    }

    const threshold = this._mode === 'bino' ? BINO_THRESHOLD_CPM : MONO_THRESHOLD_CPM;
    const pass = cpm >= threshold;
    this._lastFlipper = { mode: this._mode, flips: this._flips, cpm: round1(cpm), threshold, pass };
    result.innerHTML = `
      <div class="${pass ? 'acc-ok' : 'acc-warn'}" style="font-size:0.9rem;">
        ${pass ? '✅ ĐẠT' : '⚠️ CHƯA ĐẠT'} — ${cpm.toFixed(1)} cpm / ngưỡng ${threshold} cpm
        (${this._mode === 'bino' ? 'Hai mắt' : 'Đơn thị'}, ${this._flips} lần lật = ${(this._flips / 2).toFixed(1)} chu kỳ)
      </div>`;
  },

  _save() {
    // Tính lại từ input hiện tại để không lưu số cũ nếu bác sĩ sửa NPA/Tuổi.
    this._calculate();
    const calc = this._lastCalc;
    const flipper = this._lastFlipper;
    if (!calc && !flipper) {
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa có dữ liệu để lưu. Hãy nhập NPA hoặc đo Flipper trước.', 'warning');
      }
      return;
    }

    const metrics = {};
    if (calc) {
      metrics['Tuổi'] = calc.age;
      metrics['Hofstetter TB (D)'] = calc.expected;
      metrics['Hofstetter Min (D)'] = calc.minAA;
      calc.eyes.forEach((e) => {
        metrics[`NPA ${e.label} (cm)`] = e.npa;
        metrics[`AA ${e.label} (D)`] = e.aa;
        metrics[`Đánh giá ${e.label}`] = e.assessment;
      });
    }
    if (flipper) {
      metrics['Flipper ±2.00D — chế độ'] = flipper.mode === 'bino' ? 'Hai mắt (OU)' : 'Đơn thị (OD/OS)';
      metrics['Flipper — số lần lật'] = flipper.flips;
      metrics['Flipper — tốc độ (cpm)'] = flipper.cpm;
      metrics['Flipper — ngưỡng (cpm)'] = flipper.threshold;
      metrics['Flipper — kết luận'] = flipper.pass ? 'ĐẠT' : 'CHƯA ĐẠT';
    }

    document.dispatchEvent(new CustomEvent('visionTestCompleted', {
      detail: { test_type: 'Accommodation & Flipper ±2.00D', clinical_metrics: metrics },
      bubbles: true,
    }));
    if (typeof window.showGlobalToast === 'function') {
      window.showGlobalToast('Đã gửi kết quả Điều tiết vào hồ sơ bệnh án.', 'success');
    }
  },

  _bindKeydown() {
    if (this._boundKeydown) return;

    // Window-capture chạy TRƯỚC listener document-capture của UniversalInput,
    // nên có thể chặn Space (SHUFFLE) và arrows (NEXT/PREV) mà không cần
    // suspend toàn cục. Nhờ vậy chuyển sang bài khác không bị kẹt phím.
    this._boundKeydown = (e) => {
      if (e.repeat) return;

      const t = e.target;
      const tag = t && t.tagName;

      // Menu đang mở → phím thuộc menu.
      try {
        const sb = document.getElementById('sidebar');
        if (sb && !sb.classList.contains('sidebar-hidden')) return;
      } catch (err) { /* ignore */ }

      // Modal/dialog đang mở → không điều hướng bài phía sau.
      const blocking = Array.from(document.querySelectorAll(
        '.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay'
      )).some((el) => {
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
      });
      if (blocking) return;

      // ESC luôn thoát bài, kể cả khi con trỏ đang trong ô Tuổi/NPA.
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        document.dispatchEvent(new CustomEvent('app:back'));
        return;
      }

      // Đang gõ trong input/textarea → nhường phím cho form.
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;

      const isArrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ||
                      e.key === 'ArrowUp' || e.key === 'ArrowDown';
      if (isArrow) {
        if (tag === 'BUTTON' || tag === 'SELECT') {
          try { t.blur(); } catch (err) { /* ignore */ }
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        this._changeTarget((e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1);
        return;
      }

      if (e.key === ' ' || e.key === 'Enter' || e.key === '0') {
        if (this._running) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._countFlip();
          return;
        }
        // Khi chưa đo: để button đang focus tự kích hoạt; nếu không, nuốt
        // Space để main.js không hiểu thành SHUFFLE và render lại module.
        if (tag === 'BUTTON') return;
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };

    window.addEventListener('keydown', this._boundKeydown, true);
  },

  cleanup() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._running = false;
    if (this._boundKeydown) {
      window.removeEventListener('keydown', this._boundKeydown, true);
      this._boundKeydown = null;
    }
    // Không còn suspend() nên không cần resume(); vẫn gọi phòng hờ nếu một
    // module khác để lại trạng thái suspend.
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },
};

export default accommodationModule;
export { accommodationModule, FLIPPER_SECONDS, MONO_THRESHOLD_CPM, BINO_THRESHOLD_CPM };
