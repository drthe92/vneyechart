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
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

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
  _sessionStartedHandler: null,
  _activeTab: 'targets',
  _saved: false,
  _lastCalc: null,
  _lastFlipper: null,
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
    this._saved = false;
    const _cal = window.__calibrator;
    const _activeM = parseFloat(_cal && _cal.distanceM);
    const _distM = (!isNaN(_activeM) && _activeM > 0)
      ? _activeM
      : ((_cal && _cal.distanceNearM) || 0.4);
    const distanceCm = Math.round(_distM * 100);

    board.innerHTML = `
      <div class="acc-wrap">
        <div class="acc-inner">
          <header class="acc-header vt-hud--top">
            <div class="acc-header__text">
              <h1 class="acc-title">Điều tiết &amp; Flipper ±2.00 D</h1>
              <p class="acc-subtitle">6 tiêu bản nhìn gần + Máy tính Hofstetter + Đồng hồ Flipper 60 giây.</p>
            </div>
            <span class="acc-distance-chip">Khoảng cách gần: ${distanceCm} cm</span>
          </header>

          <div class="vt-segmented acc-tabs" role="tablist" aria-label="Phần đo điều tiết">
            <button type="button" id="acc-tab-targets" class="acc-tab-btn" role="tab"
              aria-selected="true" aria-pressed="true" aria-controls="acc-panel-targets" data-tab="targets">Tiêu bản + Hofstetter</button>
            <button type="button" id="acc-tab-flipper" class="acc-tab-btn" role="tab"
              aria-selected="false" aria-pressed="false" aria-controls="acc-panel-flipper" data-tab="flipper">Flipper ±2.00 D</button>
          </div>

          <div id="acc-panel-targets" class="acc-panel" role="tabpanel" aria-labelledby="acc-tab-targets">
            <div class="acc-grid">
              <section class="acc-card">
                <div class="acc-card__head">
                  <h3 class="acc-card__title">Tiêu bản nhìn gần</h3>
                  <span id="acc-target-index" class="acc-pill">1 / 6</span>
                </div>
                <div id="acc-target-letters" class="acc-target-letters" aria-label="Tiêu bản nhìn gần hiện tại"></div>
                <div class="acc-target-nav">
                  <button id="acc-target-prev" class="vt-btn vt-btn--secondary" type="button" title="Tiêu bản trước (← / ↑)">← Trước</button>
                  <span class="acc-hint">Dùng ← ↑ / → ↓ hoặc chạm</span>
                  <button id="acc-target-next" class="vt-btn vt-btn--secondary" type="button" title="Tiêu bản sau (→ / ↓)">Sau →</button>
                </div>
              </section>

              <section class="acc-card">
                <h3 class="acc-card__title">1) Biên độ điều tiết (Hofstetter)</h3>
                <div class="acc-fields">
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
                <button id="acc-calc-btn" class="vt-btn vt-btn--primary" type="button">Tính &amp; đánh giá</button>
                <div id="acc-result" class="acc-result" hidden></div>
              </section>
            </div>
          </div>

          <div id="acc-panel-flipper" class="acc-panel" role="tabpanel" aria-labelledby="acc-tab-flipper" hidden>
            <section class="acc-card acc-card--flipper">
              <h3 class="acc-card__title">2) Linh hoạt điều tiết — Flipper ±2.00 D (60 giây)</h3>
              <div class="acc-flipper-target">
                <div class="acc-card__head">
                  <span class="acc-card__title acc-card__title--target">Tiêu bản nhìn gần</span>
                  <span id="acc-flipper-target-index" class="acc-pill">1 / 6</span>
                </div>
                <div id="acc-flipper-target-letters" class="acc-target-letters" aria-label="Tiêu bản nhìn gần hiện tại cho Flipper"></div>
                <div class="acc-target-nav">
                  <button id="acc-flipper-target-prev" class="vt-btn vt-btn--secondary" type="button" title="Tiêu bản trước (← / ↑)">← Trước</button>
                  <span class="acc-hint">Dùng ← ↑ / → ↓ hoặc chạm để đổi tiêu bản</span>
                  <button id="acc-flipper-target-next" class="vt-btn vt-btn--secondary" type="button" title="Tiêu bản sau (→ / ↓)">Sau →</button>
                </div>
              </div>
              <div class="acc-flipper-controls">
                <label class="acc-field acc-field--mode">Chế độ
                  <select id="acc-flipper-mode" class="acc-input">
                    <option value="mono">Đơn thị (OD/OS) — ngưỡng ≥ 11 cpm</option>
                    <option value="bino">Hai mắt (OU) — ngưỡng ≥ 8 cpm</option>
                  </select>
                </label>
                <button id="acc-flipper-start" class="vt-btn vt-btn--primary" type="button">▶ Bắt đầu 60 giây</button>
                <button id="acc-flipper-reset" class="vt-btn vt-btn--secondary" type="button">↺ Đặt lại</button>
              </div>
              <div class="acc-flipper-live-row">
                <button id="acc-flip-btn" class="vt-btn acc-flip" type="button" disabled>
                  Lật kính / +0.5 chu kỳ <span class="acc-flip__hint">[Space / OK]</span>
                </button>
                <div id="acc-flipper-live" class="acc-live">
                  60s · Số lần lật: 0 · 0.0 cpm
                </div>
              </div>
              <div id="acc-flipper-result" class="acc-flipper-result"></div>
              <p class="acc-note">
                Cách tính: 2 lần lật = 1 chu kỳ. Tốc độ (cpm) = số lần lật / 2 trong 60 giây.
                Ngưỡng tham chiếu: Đơn thị ≥ ${MONO_THRESHOLD_CPM} cpm; Hai mắt ≥ ${BINO_THRESHOLD_CPM} cpm.
              </p>
            </section>
          </div>

          <div class="acc-footer vt-hud-bottom">
            <div class="acc-banner">
              ${renderNoSessionBanner({
                bannerId: 'acc-no-session',
                startButtonId: 'acc-start-exam-btn',
                startButtonTestId: 'acc-start-exam-btn',
                hidden: !!window.__currentExam,
              })}
            </div>
            <p id="acc-status" class="acc-status" role="status"></p>
            <div class="acc-footer__actions vt-hud-bottom__actions">
              <button id="acc-save-btn" class="vt-btn vt-btn--save" type="button">
                <span data-vt-save-label>Lưu &amp; gửi kết quả</span>
              </button>
              ${renderVtDocsLink({ href: VT_DOCS_HREF.accommodation, testId: 'acc-doc-link' })}
            </div>
            <div class="vt-hud-bottom__foot">
              <p class="vt-hud-bottom__hint">S lưu kết quả · Phím Space lật kính ở tab Flipper</p>
            </div>
          </div>
        </div>
      </div>
    `;

    this._bindUI();
    this._bindKeydown();
    this._bindSessionWatcher();
    this._setTab(this._activeTab);
    this._renderTarget();
    this._updateSessionUI();
  },

  _bindSessionWatcher() {
    if (this._sessionStartedHandler) return;
    this._sessionStartedHandler = () => this._updateSessionUI();
    document.addEventListener('exam:session-started', this._sessionStartedHandler);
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
    const flipperTargetPrev = document.getElementById('acc-flipper-target-prev');
    const flipperTargetNext = document.getElementById('acc-flipper-target-next');

    if (calcBtn) calcBtn.addEventListener('click', () => this._calculate());
    if (targetPrev) targetPrev.addEventListener('click', () => this._changeTarget(-1));
    if (targetNext) targetNext.addEventListener('click', () => this._changeTarget(1));
    if (flipperTargetPrev) flipperTargetPrev.addEventListener('click', () => this._changeTarget(-1));
    if (flipperTargetNext) flipperTargetNext.addEventListener('click', () => this._changeTarget(1));
    if (saveBtn) saveBtn.addEventListener('click', () => this._save());
    if (startBtn) startBtn.addEventListener('click', () => this._startTimer());
    if (resetBtn) resetBtn.addEventListener('click', () => this._resetTimer());
    if (flipBtn) flipBtn.addEventListener('click', () => this._countFlip());
    if (modeSel) modeSel.addEventListener('change', () => {
      this._mode = modeSel.value === 'bino' ? 'bino' : 'mono';
      this._saved = false;
      this._updateTimerUI();
      this._updateSessionUI();
    });

    document.querySelectorAll('.acc-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._setTab(btn.dataset.tab));
    });

    ['acc-age', 'acc-npa-od', 'acc-npa-os', 'acc-npa-ou'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        this._saved = false;
        this._lastCalc = null;
        this._updateSessionUI();
      });
    });

    const startExamBtn = document.getElementById('acc-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        const btn = document.getElementById('start-exam-btn');
        if (btn) btn.click();
      });
    }
  },

  _setTab(tab) {
    this._activeTab = tab === 'flipper' ? 'flipper' : 'targets';
    const isFlipper = this._activeTab === 'flipper';
    const targetsPanel = document.getElementById('acc-panel-targets');
    const flipperPanel = document.getElementById('acc-panel-flipper');
    if (targetsPanel) targetsPanel.hidden = isFlipper;
    if (flipperPanel) flipperPanel.hidden = !isFlipper;
    document.querySelectorAll('.acc-tab-btn').forEach((btn) => {
      const active = btn.dataset.tab === this._activeTab;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    });
  },

  _targetHTML(index) {
    const triplet = this._targets[index] || this._targets[0];
    return triplet.map((letter) => {
      const path = SLOAN[letter] || '';
      return `<svg viewBox="0 0 5 5" width="96" height="96" xmlns="http://www.w3.org/2000/svg" aria-label="${letter}">${path}</svg>`;
    }).join('');
  },

  _renderTarget() {
    const html = this._targetHTML(this._targetIndex);
    const idxText = `${this._targetIndex + 1} / ${this._targets.length}`;
    ['acc-target-letters', 'acc-flipper-target-letters'].forEach((id) => {
      const box = document.getElementById(id);
      if (box) box.innerHTML = html;
    });
    ['acc-target-index', 'acc-flipper-target-index'].forEach((id) => {
      const idxEl = document.getElementById(id);
      if (idxEl) idxEl.textContent = idxText;
    });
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
    this._saved = false;
    out.hidden = false;

    if (age === null) {
      out.innerHTML = '<div class="acc-sub">Vui lòng nhập Tuổi (5–100) để tính ngưỡng Hofstetter.</div>';
      this._updateSessionUI();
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

    out.innerHTML = `
      <div class="acc-summary-chips">
        <span class="acc-chip acc-chip--info">Hofstetter TB: <b>${expected.toFixed(1)} D</b></span>
        <span class="acc-chip acc-chip--warn">Hofstetter Min: <b>${minAA.toFixed(1)} D</b></span>
        <span class="acc-chip">Cảnh báo nếu AA &lt; Min − 2.0 D = <b>${Math.max(0, minAA - 2).toFixed(1)} D</b></span>
      </div>
      <div class="acc-table-wrap">
        <table class="acc-aa-table">
          <thead><tr><th>Mắt</th><th>NPA (cm)</th><th>AA đo (D)</th><th>Đánh giá</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((r) => `<tr><td><b>${r.label}</b></td><td>${r.npa}</td><td><b>${r.aa.toFixed(1)}</b></td><td class="${r.cls} acc-assess-cell">${r.assessment}</td></tr>`).join('') : '<tr><td colspan="4" class="acc-empty">Chưa nhập NPA cho mắt nào.</td></tr>'}
          </tbody>
        </table>
      </div>
      ${rows.some((r) => r.cls === 'acc-warn') ? '<div class="acc-warn">⚠️ Có mắt dưới ngưỡng tối thiểu − 2.0 D. Đánh giá thêm triệu chứng mỏi mắt, nhìn mờ khi đọc gần và khả năng điều tiết lâu dài.</div>' : ''}
    `;
    this._updateSessionUI();
  },

  _startTimer() {
    if (this._running) return;
    this._running = true;
    this._remaining = FLIPPER_SECONDS;
    this._flips = 0;
    this._lastFlipper = null;
    this._saved = false;
    const startBtn = document.getElementById('acc-flipper-start');
    const flipBtn = document.getElementById('acc-flip-btn');
    if (startBtn) startBtn.disabled = true;
    if (flipBtn) flipBtn.disabled = false;
    this._updateTimerUI();
    this._updateSessionUI();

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
    this._updateSessionUI();
  },

  _resetTimer() {
    this._stopTimer(false);
    this._remaining = FLIPPER_SECONDS;
    this._flips = 0;
    this._lastFlipper = null;
    this._saved = false;
    this._updateTimerUI();
    this._updateSessionUI();
  },

  _countFlip() {
    if (!this._running) return;
    this._flips += 1;
    this._saved = false;
    this._changeTarget(1);
    this._updateTimerUI();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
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
      result.innerHTML = '<span class="acc-live-note">Đang đo… bấm Space / OK hoặc nút "Lật kính" mỗi lần bệnh nhân đọc rõ.</span>';
      return;
    }

    if (this._remaining === FLIPPER_SECONDS && this._flips === 0 && !finished) {
      result.innerHTML = '<span class="acc-muted">Bấm "Bắt đầu 60 giây" để đo.</span>';
      return;
    }

    const threshold = this._mode === 'bino' ? BINO_THRESHOLD_CPM : MONO_THRESHOLD_CPM;
    const pass = cpm >= threshold;
    this._lastFlipper = { mode: this._mode, flips: this._flips, cpm: round1(cpm), threshold, pass };
    result.innerHTML = `
      <div class="${pass ? 'acc-ok' : 'acc-warn'} acc-flipper-verdict">
        ${pass ? '✅ ĐẠT' : '⚠️ CHƯA ĐẠT'} — ${cpm.toFixed(1)} cpm / ngưỡng ${threshold} cpm
        (${this._mode === 'bino' ? 'Hai mắt' : 'Đơn thị'}, ${this._flips} lần lật = ${(this._flips / 2).toFixed(1)} chu kỳ)
      </div>`;
  },

  _updateSessionUI() {
    const hasSession = !!window.__currentExam;
    const banner = document.getElementById('acc-no-session');
    if (banner) banner.hidden = hasSession || this._saved;

    const saveBtn = document.getElementById('acc-save-btn');
    if (saveBtn) {
      const state = this._saved ? 'saved' : (hasSession ? 'idle' : 'blocked');
      setSaveButtonState(saveBtn, state, {
        idleLabel: 'Lưu & gửi kết quả',
        blockedLabel: 'Lưu & gửi kết quả',
        savedLabel: 'Đã lưu ✓',
        disabled: this._saved,
      });
    }

    const status = document.getElementById('acc-status');
    if (status) {
      if (this._saved) {
        status.removeAttribute('data-tone');
        status.textContent = 'Đã gửi kết quả Điều tiết vào hồ sơ bệnh án.';
      } else if (!hasSession) {
        status.setAttribute('data-tone', 'warning');
        status.textContent = 'Chưa mở phiên khám — kết quả chưa được lưu. Bấm “Bắt đầu khám” rồi lưu lại.';
      } else {
        status.removeAttribute('data-tone');
        status.textContent = 'Chưa lưu — bấm “Lưu & gửi kết quả” để ghi vào hồ sơ.';
      }
    }
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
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

    if (!window.__currentExam) {
      this._saved = false;
      this._updateSessionUI();
      if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Chưa mở phiên khám — kết quả Điều tiết chưa được lưu.', 'warning');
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
      detail: { testId: this.id, test_type: 'Accommodation & Flipper ±2.00D', clinical_metrics: metrics },
      bubbles: true,
    }));
    this._saved = true;
    this._updateSessionUI();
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

      // Space khi đang đo luôn là lật kính, kể cả focus đang ở nút (vd nút Sau).
      // Chặn native click để Space không kích hoạt nút gây nhảy tiêu bản 2 lần.
      if (e.key === ' ' && this._running) {
        if (tag === 'BUTTON' || tag === 'SELECT') {
          try { t.blur(); } catch (err) { /* ignore */ }
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        this._countFlip();
        return;
      }

      if (e.key === ' ' || e.key === 'Enter' || e.key === '0') {
        // Focus đang ở nút/select khác: để phím kích hoạt điều khiển đó thay vì
        // bị nuốt thành _countFlip (vd Enter trên nút Đặt lại khi đang đo).
        if (tag === 'BUTTON' || tag === 'SELECT') return;
        if (this._running) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this._countFlip();
          return;
        }
        // Khi chưa đo: nuốt Space để main.js không hiểu thành SHUFFLE và render lại module.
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
    if (this._sessionStartedHandler) {
      document.removeEventListener('exam:session-started', this._sessionStartedHandler);
      this._sessionStartedHandler = null;
    }
    this._saved = false;
    // Không còn suspend() nên không cần resume(); vẫn gọi phòng hờ nếu một
    // module khác để lại trạng thái suspend.
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },
};

export default accommodationModule;
export { accommodationModule, FLIPPER_SECONDS, MONO_THRESHOLD_CPM, BINO_THRESHOLD_CPM };
