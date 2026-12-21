/**
 * remote_adapters.js — Lớp adapter Remote v3 cho các bài Khám còn lại.
 *
 * - Chuẩn hóa mirror Generic View (metrics, eyes, nav, shuffle, dpad, choices,
 *   actions, save, note) — không PHI, Host sẽ sanitizeMirror().
 * - Điều khiển bài test thật trên màn chính bằng hàm/DOM công khai sẵn có;
 *   KHÔNG sửa modules/maddox_grid_module.js, calibration hay offline queue.
 * - OKN: lệnh bắt đầu kích thích chỉ chạy sau khi điện thoại xác nhận cảnh báo
 *   động kinh nhạy sáng (ACTION start kèm payload.confirmed === true).
 * - Mọi lệnh SAVE đi qua đúng hàm lưu EMR của module; chưa mở phiên khám thì
 *   từ chối lưu giả và giữ nguyên số đo.
 */

import '../js/emr_refraction_model.js';
import '../js/binocular_distance_model.js';
import '../js/aniseikonia_cyclotorsion_model.js';
import '../js/oculomotor_dem_model.js';
import { buildDynamicVergenceMirrorState } from '../modules/dynamic_vergence.js';
import { buildSchoberMirrorState } from '../modules/schober_test.js';
import { buildWorth4DotMirrorState } from '../modules/worth4dot.js';

const T = Object.freeze({
  NEXT: 'NEXT', PREV: 'PREV', SHUFFLE: 'SHUFFLE', BACK: 'BACK',
  SET_EYE: 'SET_EYE', SET_LENS: 'SET_LENS', SET_OPTOTYPE: 'SET_OPTOTYPE',
  SCORE_SET: 'SCORE_SET', LETTER_TOGGLE: 'LETTER_TOGGLE', SAVE: 'SAVE',
  ACTION: 'ACTION', DPAD: 'DPAD',
});

function ok(message) { return { ok: true, message: message || 'Đã thực hiện' }; }
function fail(message) { return { ok: false, message: message || 'Không thực hiện được' }; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function num(v, fallback = 0) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function hasSession() { return typeof window !== 'undefined' && !!window.__currentExam; }
function actionName(payload) { return String((payload && (payload.action || payload.name)) || '').toLowerCase(); }
function payloadValue(payload) { return payload && payload.value !== undefined ? payload.value : ''; }
function metric(k, v) {
  return { k: String(k), v: (v === null || v === undefined || v === '') ? '—' : String(v) };
}
function action(name, label, extra) {
  const out = { name, label };
  if (extra && typeof extra === 'object') Object.assign(out, extra);
  return out;
}
function nav(prevLabel, nextLabel, canPrev, canNext) {
  return {
    prevLabel: prevLabel || 'Trước',
    nextLabel: nextLabel || 'Sau',
    canPrev: canPrev !== false,
    canNext: canNext !== false,
  };
}
function saveInfo(supported, enabled, saved, label) {
  return {
    supported: supported !== false,
    enabled: enabled !== false,
    saved: !!saved,
    label: label || 'Lưu kết quả',
  };
}
function stepState() {
  return (typeof window !== 'undefined' && window.__state) ? window.__state : null;
}
function syncStepIndex(idx) {
  const st = stepState();
  if (st) st.stepIndex = idx;
}
function clickId(id) {
  if (typeof document === 'undefined') return false;
  const el = document.getElementById(id);
  if (!el || el.disabled) return false;
  try { el.click(); return true; } catch (e) { return false; }
}
function clickSelector(sel) {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector(sel);
  if (!el || el.disabled) return false;
  try { el.click(); return true; } catch (e) { return false; }
}
function setControlValue(el, value, eventName) {
  if (!el) return false;
  try {
    el.value = String(value);
    if (eventName && typeof Event === 'function') {
      el.dispatchEvent(new Event(eventName, { bubbles: true }));
    }
    return true;
  } catch (e) { return false; }
}
function setChecked(el, checked) {
  if (!el) return false;
  try {
    el.checked = !!checked;
    if (typeof Event === 'function') el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch (e) { return false; }
}
function syncValueInput(el, value) {
  if (!el) return;
  try { el.value = String(value); } catch (e) { /* ignore */ }
  try {
    if (typeof Event === 'function') el.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (e) { /* ignore */ }
}
function formatHour(h) {
  const whole = Math.floor(h);
  return h % 1 === 0 ? `${whole}h` : `${whole}h30`;
}
function requireSaveSession() {
  if (!hasSession()) return fail('Chưa mở phiên khám — kết quả chưa được lưu.');
  return null;
}
function mirrorEnabled() {
  const dm = (typeof window !== 'undefined')
    ? (window.__displayManager || window.displayManager || null)
    : null;
  return !!(dm && typeof dm.isMirrorEnabled === 'function' && dm.isMirrorEnabled());
}
function toggleMirrorResponse() {
  const dm = (typeof window !== 'undefined')
    ? (window.__displayManager || window.displayManager || null)
    : null;
  if (!dm || typeof dm.toggleMirrorMode !== 'function') return fail('Mirror Mode chưa sẵn sàng');
  const on = !!dm.toggleMirrorMode();
  try {
    if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
      window.__remotePublishMirror();
    }
  } catch (e) { /* ignore */ }
  return ok(on ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT');
}

// ================================================================
//  1) near-vision-npoint
// ================================================================
const nearNpointAdapter = {
  getMirrorState(mod) {
    const idx = clamp(num(mod._currentIndex), 0, (mod.steps || []).length - 1 || 6);
    const info = mod._lastRender || {};
    const level = info.level || {};
    const label = level.label || '';
    const h = info.heightMm != null ? Number(info.heightMm).toFixed(2) : '—';
    const pt = info.fontSizePt != null ? info.fontSizePt : '—';
    const cm = info.distanceCm != null ? info.distanceCm : '—';
    const total = (mod.steps || []).length || 7;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: `Cấp ${idx + 1}/${total}`,
      summary: `${label} · ${h} mm · ${pt} pt · ${cm} cm`,
      metrics: [
        metric('Cỡ chữ', label),
        metric('Chiều cao', `${h} mm`),
        metric('Font size', `${pt} pt`),
        metric('Khoảng cách', `${cm} cm`),
      ],
      nav: nav('Tăng cỡ', 'Giảm cỡ', idx > 0, idx < total - 1),
      shuffle: { label: 'Đổi đoạn' },
      save: saveInfo(true, !mod._saved, mod._saved, 'Lưu EMR'),
      note: 'Tăng/Giảm cỡ đổi cấp N-point · Đổi đoạn rút đoạn văn khác.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const total = (mod.steps || []).length || 7;
    const idx = clamp(num(mod._currentIndex), 0, total - 1);
    if (type === T.PREV) {
      if (idx <= 0) return fail('Đã ở cỡ lớn nhất');
      syncStepIndex(idx - 1);
      mod.render(idx - 1);
      return ok(`Cỡ ${mod._currentIndex + 1}/${total}`);
    }
    if (type === T.NEXT) {
      if (idx >= total - 1) return fail('Đã ở cỡ nhỏ nhất');
      syncStepIndex(idx + 1);
      mod.render(idx + 1);
      return ok(`Cỡ ${mod._currentIndex + 1}/${total}`);
    }
    if (type === T.SHUFFLE) {
      mod.randomize();
      return ok('Đã đổi đoạn văn');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả N-point') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  2) astigmatism
// ================================================================
const astigmatismAdapter = {
  getMirrorState(mod) {
    const eye = mod._selectedEye === 'OS' ? 'OS' : 'OD';
    const hasSel = mod._selectedAxis !== null && mod._selectedHour !== null;
    const axis = hasSel ? mod._selectedAxis : null;
    const hour = hasSel ? mod._selectedHour : null;
    const h2 = hour !== null ? hour + 6 : null;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: hasSel ? `Trục ${axis}°` : 'Chưa chọn vạch',
      summary: hasSel
        ? `Vạch đậm: ${formatHour(hour)}–${formatHour(h2)} · Trục trụ âm ${axis}°`
        : 'Nhấp vạch đậm nhất trên đồng hồ hoặc dùng ±15°/±5°.',
      metrics: [
        metric('Mắt', eye),
        metric('Vạch đậm nhất', hasSel ? `${formatHour(hour)}–${formatHour(h2)}` : '—'),
        metric('Trục trụ âm', hasSel ? `${axis}°` : '—'),
        metric('Nền', mod._isDuochrome ? 'Đỏ–Xanh' : 'Trắng'),
        metric('Gương', mirrorEnabled() ? 'BẬT' : 'TẮT'),
      ],
      eyes: ['OD', 'OS'],
      eye,
      actions: [
        action('axis_dec15', '−15°', { tone: 'secondary' }),
        action('axis_dec5', '−5°', { tone: 'secondary' }),
        action('axis_inc5', '+5°', { tone: 'secondary' }),
        action('axis_inc15', '+15°', { tone: 'secondary' }),
        action('toggle_duochrome', mod._isDuochrome ? 'Tắt nền Đỏ–Xanh' : 'Bật nền Đỏ–Xanh',
          { active: !!mod._isDuochrome, tone: 'secondary' }),
        action('toggle_mirror', mirrorEnabled() ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT',
          { active: mirrorEnabled(), tone: 'secondary' }),
        action('reset', '↺ Đặt lại', { tone: 'secondary' }),
      ],
      save: saveInfo(true, hasSel && !mod._saved, mod._saved, 'Lưu vào bệnh án'),
      note: 'Rule of 30: giờ × 30° = trục trụ âm.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const steps = mod.steps || [];
    const total = steps.length || 180;
    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OS' ? 'OS' : (payload.eye === 'OD' ? 'OD' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      mod._selectedEye = eye;
      if (!clickSelector(`.astig-eye-btn[data-eye="${eye}"]`)) {
        if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
      }
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_duochrome') {
        if (!clickId('astig-duo-btn')) {
          mod._isDuochrome = !mod._isDuochrome;
          mod._saved = false;
          mod._saveAttempted = false;
          mod.render(mod._currentIndex);
        }
        return ok(mod._isDuochrome ? 'Nền Đỏ–Xanh: Bật' : 'Nền Đỏ–Xanh: Tắt');
      }
      if (name === 'toggle_mirror') return toggleMirrorResponse();
      if (name === 'reset') {
        mod._resetAll();
        return ok('Đã đặt lại đồng hồ');
      }
      const deltaMap = { axis_dec15: -15, axis_inc15: 15, axis_dec5: -5, axis_inc5: 5 };
      if (Object.prototype.hasOwnProperty.call(deltaMap, name)) {
        const delta = deltaMap[name];
        const base = mod._selectedAxis !== null
          ? mod._selectedAxis
          : steps[clamp(num(mod._currentIndex), 0, total - 1)];
        let axis = (base + delta + 180) % 180;
        if (axis === 0) axis = 180;
        mod._selectedAxis = axis;
        mod._selectedHour = axis === 180 ? 6 : axis / 30;
        mod._currentIndex = axis % 180;
        mod._saved = false;
        mod._saveAttempted = false;
        mod.render(mod._currentIndex);
        return ok(`Trục ${axis}°`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.PREV || type === T.NEXT) {
      return astigmatismAdapter.handleCommand(mod, {
        type: T.ACTION,
        payload: { name: type === T.NEXT ? 'axis_inc15' : 'axis_dec15' },
      });
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._selectedAxis === null || mod._selectedHour === null) {
        return fail('Chưa chọn vạch đậm nhất');
      }
      if (mod._saved) return ok('Đã lưu');
      const rotation = mod._selectedAxis !== null
        ? mod._selectedAxis
        : steps[clamp(num(mod._currentIndex), 0, total - 1)];
      mod._saveResult(rotation);
      return mod._saved ? ok(`Đã lưu trục ${mod._selectedAxis}°`) : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  3) binocular (Worth 4 Dot)
// ================================================================
const W4D_STEPS = [400, 360, 320, 280, 240, 200, 160, 120, 80, 40];
const W4D_RESULTS = [
  'Hợp thị (4 hình)',
  'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)',
  'Ức chế Mắt Trái (OS) – 2 hình (mất 2 hình bên)',
  'Song thị (5 hình)',
];

const binocularAdapter = {
  getMirrorState(mod) {
    return buildWorth4DotMirrorState(mod);
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const steps = (mod.steps && mod.steps.length) ? mod.steps : W4D_STEPS;
    const st = stepState();
    const idx = clamp(num(st && st.stepIndex !== undefined ? st.stepIndex : mod._lastIndex, 0), 0, steps.length - 1);
    if (type === T.PREV || type === T.NEXT) {
      const next = clamp(idx + (type === T.NEXT ? 1 : -1), 0, steps.length - 1);
      if (next === idx) return fail(type === T.NEXT ? 'Đã ở bước cuối' : 'Đã ở bước đầu');
      syncStepIndex(next);
      mod.render(next);
      return ok(`Bước ${next + 1}/${steps.length} · ${steps[next]}`);
    }
    if (type === T.SHUFFLE) {
      mod.randomize();
      return ok(mod._isInverted ? 'Đã đảo kênh' : 'Đã trở lại kênh chuẩn');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_flicker' || name === 'flicker') {
        mod.toggleFlicker();
        return ok(mod._flickerTimer ? 'Nhấp nháy: Bật' : 'Nhấp nháy: Tắt');
      }
      if (name === 'set_dist_far' || name === 'set_dist_near' || name === 'set_distance_mode') {
        const raw = name === 'set_dist_far' ? 'far'
          : name === 'set_dist_near' ? 'near'
            : String(payloadValue(payload)).toLowerCase();
        const mode = raw === 'near' ? 'near' : 'far';
        if (typeof mod._setDistanceMode === 'function') mod._setDistanceMode(mode, { skipConfirm: true });
        else mod._distanceMode = mode;
        return ok(`Cự ly ${mode === 'far' ? 'Xa' : 'Gần'}`);
      }
      if (name === 'choose_result' || name === 'set_result' || name === 'choice') {
        const value = String(payloadValue(payload));
        if (!W4D_RESULTS.includes(value)) return fail('Kết quả không hợp lệ');
        mod._selectedRes = value;
        const spacing = steps[idx];
        mod._selectedSnapshot = {
          spacing,
          visualAngle: (2 * Math.atan(spacing / 1000) * 180 / Math.PI).toFixed(1),
        };
        mod._saved = false;
        mod._saveAttempted = false;
        if (typeof mod._updateSaveUI === 'function') mod._updateSaveUI();
        return ok(`Đã chọn: ${value}`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (!mod._selectedRes) return fail('Chưa chọn kết quả');
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      const modeLabel = mod._distanceMode === 'near' ? 'Worth 4 Dot (Gần)' : 'Worth 4 Dot (Xa)';
      return mod._saved ? ok(`Đã lưu kết quả ${modeLabel}`) : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  4) accommodation
// ================================================================
const accommodationAdapter = {
  getMirrorState(mod) {
    const tab = mod._activeTab === 'flipper' ? 'flipper' : 'targets';
    const cpm = (num(mod._flips) / 2).toFixed(1);
    const targetIdx = num(mod._targetIndex);
    const metrics = [
      metric('Tab', tab === 'flipper' ? 'Flipper ±2.00 D' : 'Tiêu bản + Hofstetter'),
      metric('Tiêu bản', `${targetIdx + 1}/${(mod._targets || []).length || 6}`),
      metric('Chế độ', mod._mode === 'bino' ? 'Hai mắt (OU)' : 'Đơn thị (OD/OS)'),
      metric('Còn lại', `${num(mod._remaining)}s`),
      metric('Số lần lật', num(mod._flips)),
      metric('Tốc độ', `${cpm} cpm`),
      metric('Kết quả', mod._lastFlipper ? `${mod._lastFlipper.cpm} cpm · ${mod._lastFlipper.pass ? 'ĐẠT' : 'CHƯA ĐẠT'}` : '—'),
    ];
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: tab === 'flipper'
        ? (mod._running ? `Đang đo Flipper (${num(mod._remaining)}s)` : 'Flipper ±2.00 D')
        : 'Tiêu bản & Hofstetter',
      summary: mod._running
        ? `Đang đo ${num(mod._remaining)}s · ${num(mod._flips)} lần lật · ${cpm} cpm`
        : 'Chọn tab Tiêu bản/Flipper, nhập số liệu hoặc bắt đầu 60 giây.',
      metrics,
      choices: [
        { id: 'targets', label: 'Tiêu bản + Hofstetter', active: tab === 'targets', action: 'set_tab', value: 'targets' },
        { id: 'flipper', label: 'Flipper ±2.00 D', active: tab === 'flipper', action: 'set_tab', value: 'flipper' },
      ],
      nav: nav('Tiêu bản trước', 'Tiêu bản sau', true, true),
      actions: [
        action('set_mode_mono', 'Đơn thị (OD/OS)', { active: mod._mode !== 'bino', tone: 'secondary' }),
        action('set_mode_bino', 'Hai mắt (OU)', { active: mod._mode === 'bino', tone: 'secondary' }),
        action('start_timer', '▶ Bắt đầu 60 giây', { disabled: !!mod._running, tone: 'primary' }),
        action('flip', 'Lật kính (+0.5 chu kỳ)', { disabled: !mod._running, tone: 'primary' }),
        action('reset_timer', '↺ Đặt lại', { tone: 'secondary' }),
        action('calc', 'Tính Hofstetter', { tone: 'secondary' }),
      ],
      save: saveInfo(true, !mod._saved && !!(mod._lastCalc || mod._lastFlipper), mod._saved, 'Lưu & gửi kết quả'),
      note: 'Flipper: 2 lần lật = 1 chu kỳ · ngưỡng đơn thị ≥ 11 cpm, hai mắt ≥ 8 cpm.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.PREV) {
      if (typeof mod._changeTarget === 'function') mod._changeTarget(-1);
      return ok(`Tiêu bản ${num(mod._targetIndex) + 1}`);
    }
    if (type === T.NEXT || type === T.SHUFFLE) {
      if (typeof mod._changeTarget === 'function') mod._changeTarget(1);
      return ok(`Tiêu bản ${num(mod._targetIndex) + 1}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_tab') {
        const tab = String(payloadValue(payload)) === 'flipper' ? 'flipper' : 'targets';
        mod._setTab(tab);
        return ok(tab === 'flipper' ? 'Tab Flipper' : 'Tab Tiêu bản');
      }
      if (name === 'set_mode_mono' || name === 'set_mode_bino') {
        const mode = name === 'set_mode_bino' ? 'bino' : 'mono';
        mod._mode = mode;
        setControlValue(typeof document !== 'undefined' ? document.getElementById('acc-flipper-mode') : null, mode);
        mod._saved = false;
        if (typeof mod._updateTimerUI === 'function') mod._updateTimerUI();
        if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
        return ok(mode === 'bino' ? 'Chế độ Hai mắt (OU)' : 'Chế độ Đơn thị (OD/OS)');
      }
      if (name === 'start_timer') {
        if (mod._running) return fail('Đang đo Flipper');
        mod._startTimer();
        return ok('Bắt đầu 60 giây');
      }
      if (name === 'flip') {
        if (!mod._running) return fail('Chưa bắt đầu đo Flipper');
        mod._countFlip();
        return ok(`Đã lật kính · ${num(mod._flips)} lần`);
      }
      if (name === 'reset_timer') {
        mod._resetTimer();
        return ok('Đã đặt lại Flipper');
      }
      if (name === 'calc') {
        mod._calculate();
        return ok('Đã tính Hofstetter');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      if (!mod._lastCalc && !mod._lastFlipper) return fail('Chưa có dữ liệu để lưu');
      mod._save();
      return mod._saved ? ok('Đã lưu kết quả Điều tiết') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  5) jcc-simulation
// ================================================================
function jccMirrorEnabled() {
  return mirrorEnabled();
}

// FCC gần 40 cm — lưới chữ thập ±0.50 D, khóa cứng 40 cm
const fccNearGridAdapter = {
  getMirrorState(mod) {
    const eye = ['OU', 'OD', 'OS'].includes(mod._eye) ? mod._eye : 'OU';
    const grid = typeof mod._getGridInfo === 'function'
      ? mod._getGridInfo()
      : { id: mod._gridType === '3x3' ? '3x3' : '5x5', label: mod._gridType === '3x3' ? '3×3' : '5×5' };
    const bg = typeof mod._getBackgroundInfo === 'function'
      ? mod._getBackgroundInfo()
      : { id: 'white', label: 'Trắng' };
    const respInfo = typeof mod._getResponseInfo === 'function' ? mod._getResponseInfo() : null;
    const respId = respInfo ? respInfo.id : (mod._response || null);
    const respLabel = typeof mod._getResponseLabel === 'function' ? mod._getResponseLabel() : 'Chưa chọn';
    const power = Number.isFinite(Number(mod._powerD)) ? Number(mod._powerD) : 1.0;
    const hint = typeof mod._getClinicalHint === 'function' ? mod._getClinicalHint() : '';
    const fmtPower = (v) => `${Number(v) >= 0 ? '+' : '-'}${Math.abs(Number(v)).toFixed(2)} D`;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: respLabel === 'Chưa chọn' ? 'Chọn phản hồi lưới' : respLabel,
      summary: `${grid.label} · Nền ${bg.label} · FCC/Add ${fmtPower(power)} · ${respLabel}`,
      metrics: [
        metric('Mắt', eye),
        metric('Cự ly', '40 cm'),
        metric('Lưới', grid.label),
        metric('Nền', bg.label),
        metric('Phản hồi', respLabel),
        metric('Công suất FCC / Add', fmtPower(power)),
        metric('Gợi ý lâm sàng', hint || '—'),
      ],
      eyes: ['OU', 'OD', 'OS'],
      eye,
      choices: [
        { id: 'horizontal', label: '═ Ngang rõ hơn', active: respId === 'horizontal', action: 'set_response', value: 'horizontal', tone: respId === 'horizontal' ? 'success' : 'default' },
        { id: 'equal', label: '╬ Bằng nhau', active: respId === 'equal', action: 'set_response', value: 'equal', tone: respId === 'equal' ? 'success' : 'default' },
        { id: 'vertical', label: '║ Dọc rõ hơn', active: respId === 'vertical', action: 'set_response', value: 'vertical', tone: respId === 'vertical' ? 'success' : 'default' },
      ],
      actions: [
        action('set_grid_5x5', 'Lưới 5×5', { active: grid.id === '5x5', tone: 'secondary' }),
        action('set_grid_3x3', 'Lưới 3×3', { active: grid.id === '3x3', tone: 'secondary' }),
        action('set_bg_white', 'Nền Trắng', { active: bg.id === 'white', tone: 'secondary' }),
        action('set_bg_dim', 'Nền Dịu sáng', { active: bg.id === 'dim', tone: 'secondary' }),
        action('power_minus', '−0.25 D', { tone: 'secondary' }),
        action('power_plus', '+0.25 D', { tone: 'secondary' }),
      ],
      save: saveInfo(true, !!respId && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: '1/2/3 chọn phản hồi · ↑/↓ chỉnh ±0.25 D · S lưu kết quả.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.SET_EYE) {
      const eye = ['OU', 'OD', 'OS'].includes(payload.eye) ? payload.eye : null;
      if (!eye) return fail('Mắt không hợp lệ');
      mod._setEye(eye);
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_response' || name === 'response' || name === 'choice') {
        const v = String(payloadValue(payload)).toLowerCase();
        if (!['horizontal', 'equal', 'vertical'].includes(v)) return fail('Phản hồi không hợp lệ');
        mod._setResponse(v);
        return ok(`Đã chọn: ${mod._getResponseLabel?.() || v}`);
      }
      if (name === 'set_grid' || name === 'grid' || name.startsWith('set_grid_')) {
        const raw = name.startsWith('set_grid_') ? name.replace('set_grid_', '') : String(payloadValue(payload));
        const grid = /3/.test(raw) ? '3x3' : '5x5';
        mod._setGridType(grid);
        return ok(`Lưới ${mod._getGridInfo?.().label || grid}`);
      }
      if (name === 'set_background' || name === 'background' || name === 'set_bg' || name.startsWith('set_bg_')) {
        let raw = String(payloadValue(payload));
        if (name.startsWith('set_bg_')) raw = name.replace('set_bg_', '');
        else if (name === 'set_bg_white') raw = 'white';
        else if (name === 'set_bg_dim') raw = 'dim';
        const bg = /dim|dịu/i.test(raw) ? 'dim' : 'white';
        mod._setBackground(bg);
        return ok(`Nền ${mod._getBackgroundInfo?.().label || bg}`);
      }
      if (name === 'power_minus' || name === 'power_plus') {
        mod._nudgePower(name === 'power_plus' ? 0.25 : -0.25);
        return ok(`FCC/Add ${Number(mod._powerD).toFixed(2)} D`);
      }
      if (name === 'set_power') {
        const v = num(payloadValue(payload), NaN);
        if (!Number.isFinite(v)) return fail('Công suất không hợp lệ');
        mod._setPower(v);
        return ok(`FCC/Add ${Number(mod._powerD).toFixed(2)} D`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (!mod._response) return fail('Chưa chọn phản hồi lưới');
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả FCC gần 40 cm') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

function jccModeLabel(mod) {
  return mod && mod._mode === 'sim' ? 'Mô phỏng đào tạo' : 'Mục tiêu JCC thật';
}

const jccAdapter = {
  getMirrorState(mod) {
    const eye = mod._selectedEye === 'OS' ? 'OS' : 'OD';
    const isSim = mod._mode === 'sim';
    const targetInfo = typeof mod._getTarget === 'function'
      ? mod._getTarget()
      : { id: mod._targetType || 'dots', label: mod._targetType || 'dots', fullLabel: mod._targetType || 'dots' };
    const levelInfo = typeof mod._getLevel === 'function'
      ? mod._getLevel()
      : { label: '20/40', logmar: 0.3 };
    const axis = Number(mod._axis) || 90;
    const cyl = Number.isFinite(Number(mod._cylPower)) ? Number(mod._cylPower) : -0.5;
    const blur = Number.isFinite(Number(mod._blurPower)) ? Number(mod._blurPower) : 2.0;
    const step = mod._step === 'power' ? '2. Công suất' : '1. Trục';
    const seNote = typeof mod._seNote === 'function' ? mod._seNote() : '';
    const mirrorOn = jccMirrorEnabled();
    const metrics = [
      metric('Chế độ', jccModeLabel(mod)),
      metric('Mắt', eye),
      metric('Mục tiêu', `${targetInfo.label || targetInfo.fullLabel || '—'} · ${levelInfo.label}`),
      metric('Bước', isSim ? `Lật kính: Mặt ${mod._isOption2 ? 2 : 1}` : step),
      metric('Trục', `${axis}°`),
      metric('Trụ', `${Number(cyl).toFixed(2)} D`),
      metric('Nhắc bù cầu SE', seNote || '—'),
      metric('Gương', mirrorOn ? 'BẬT' : 'TẮT'),
    ];
    if (isSim) {
      metrics.push(metric('Lựa chọn', mod._isOption2 ? '2' : '1'));
      metrics.push(metric('Công suất mô phỏng', blur.toFixed(1)));
    }
    const actions = [
      action('set_mode', isSim ? 'Mục tiêu thật' : 'Mô phỏng', { value: isSim ? 'real' : 'sim', tone: 'secondary' }),
      action('set_target_dots', 'Chấm tròn', { active: targetInfo.id === 'dots', tone: 'secondary' }),
      action('set_target_honeycomb', 'Tổ ong', { active: targetInfo.id === 'honeycomb', tone: 'secondary' }),
      action('set_target_sloanO', 'Chữ O', { active: targetInfo.id === 'sloanO', tone: 'secondary' }),
      action('set_logmar_045', '20/50', { active: Math.abs(levelInfo.logmar - 0.4) < 0.001, tone: 'secondary' }),
      action('set_logmar_03', '20/40', { active: Math.abs(levelInfo.logmar - 0.3) < 0.001, tone: 'secondary' }),
      action('set_logmar_02', '20/30', { active: Math.abs(levelInfo.logmar - 0.2) < 0.001, tone: 'secondary' }),
      action('step_axis', 'Bước 1: Trục', { active: mod._step !== 'power', tone: 'secondary' }),
      action('step_power', 'Bước 2: Công suất', { active: mod._step === 'power', tone: 'secondary' }),
      action('axis_minus', '−5°', { tone: 'secondary' }),
      action('axis_plus', '+5°', { tone: 'secondary' }),
      action('cyl_minus', '−0.25 D', { tone: 'secondary' }),
      action('cyl_plus', '+0.25 D', { tone: 'secondary' }),
      action('toggle_mirror', mirrorOn ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT', { active: mirrorOn, tone: 'secondary' }),
    ];
    if (isSim) {
      actions.push(action('flip', 'Lật kính (1/2)', { tone: 'primary', active: !!mod._isOption2 }));
      actions.push(action('power_plus', '+0.5 Nhòe', { tone: 'secondary' }));
      actions.push(action('power_minus', '−0.5 Nhòe', { tone: 'secondary' }));
    }
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: isSim ? `Lựa chọn ${mod._isOption2 ? 2 : 1}` : (mod._step === 'power' ? 'Bước 2: Công suất' : 'Bước 1: Trục'),
      summary: isSim
        ? `Mô phỏng · Trục ${axis}° · Nhòe ${blur.toFixed(1)} · Mặt ${mod._isOption2 ? 2 : 1}`
        : `${targetInfo.label || ''} · ${levelInfo.label} · Trục ${axis}° · Trụ ${Number(cyl).toFixed(2)} D`,
      metrics,
      eyes: ['OD', 'OS'],
      eye,
      choices: [
        { id: 'real', label: 'Mục tiêu thật', active: !isSim, action: 'set_mode', value: 'real' },
        { id: 'sim', label: 'Mô phỏng', active: isSim, action: 'set_mode', value: 'sim' },
      ],
      actions,
      save: saveInfo(true, !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'Mục tiêu thật: chọn chấm/tổ ong/chữ O, cỡ 20/50–20/30, bước trục → công suất; nhớ bù cầu SE khi đổi ±0.50 D trụ.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const okResult = (msg) => ok(msg);
    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OS' ? 'OS' : (payload.eye === 'OD' ? 'OD' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      mod._selectedEye = eye;
      mod._saved = false;
      mod._saveAttempted = false;
      if (!clickSelector(`.jcc-eye-btn[data-eye="${eye}"]`)) {
        if (typeof mod._refreshView === 'function') mod._refreshView();
        else if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
      }
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.SHUFFLE) {
      if (mod._mode === 'sim') {
        if (typeof mod._toggleLens === 'function') mod._toggleLens();
        else { mod._isOption2 = !mod._isOption2; mod._saved = false; mod._refreshView?.(); }
        return ok(`Lựa chọn ${mod._isOption2 ? 2 : 1}`);
      }
      const order = ['dots', 'honeycomb', 'sloanO'];
      const next = order[(order.indexOf(mod._targetType) + 1) % order.length];
      mod._setTargetType?.(next);
      return ok(`Mục tiêu ${mod._getTarget?.().label || next}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_mirror') {
        const dm = (typeof window !== 'undefined')
          ? (window.__displayManager || window.displayManager || null)
          : null;
        if (!dm || typeof dm.toggleMirrorMode !== 'function') return fail('Mirror Mode chưa sẵn sàng');
        const on = !!dm.toggleMirrorMode();
        try { window.__remotePublishMirror?.(); } catch (e) { /* ignore */ }
        return ok(on ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT');
      }
      if (name === 'set_mode') {
        const v = String(payloadValue(payload) || payload.value || '').toLowerCase();
        if (v !== 'real' && v !== 'sim') return fail('Chế độ không hợp lệ');
        mod._setMode?.(v);
        return ok(v === 'sim' ? 'Chế độ Mô phỏng' : 'Chế độ Mục tiêu thật');
      }
      if (name === 'set_target' || name === 'target') {
        const v = String(payloadValue(payload));
        if (!['dots', 'honeycomb', 'sloanO'].includes(v)) return fail('Mục tiêu không hợp lệ');
        mod._setTargetType?.(v);
        return ok(`Mục tiêu ${mod._getTarget?.().label || v}`);
      }
      if (name.startsWith('set_target_')) {
        const v = name.replace('set_target_', '');
        if (!['dots', 'honeycomb', 'sloanO'].includes(v)) return fail('Mục tiêu không hợp lệ');
        mod._setTargetType?.(v);
        return ok(`Mục tiêu ${mod._getTarget?.().label || v}`);
      }
      if (name === 'set_logmar' || name === 'size') {
        const v = String(payloadValue(payload));
        mod._setLogmar?.(v);
        return ok(`Cỡ ${mod._getLevel?.().label || v}`);
      }
      if (name.startsWith('set_logmar_')) {
        const raw = name.replace('set_logmar_', '');
        const map = { '045': 0.4, '03': 0.3, '02': 0.2 };
        const logmar = Object.prototype.hasOwnProperty.call(map, raw) ? map[raw] : Number(raw.replace('0', '0.'));
        if (!Number.isFinite(logmar)) return fail('Cỡ thị tiêu không hợp lệ');
        mod._setLogmar?.(logmar);
        return ok(`Cỡ ${mod._getLevel?.().label || logmar}`);
      }
      if (name === 'set_step' || name === 'step_axis' || name === 'step_power') {
        const v = name === 'set_step' ? String(payloadValue(payload)) : (name === 'step_power' ? 'power' : 'axis');
        mod._setStep?.(v === 'power' ? 'power' : 'axis');
        return ok(mod._step === 'power' ? 'Bước 2: Công suất' : 'Bước 1: Trục');
      }
      if (name === 'axis_plus' || name === 'axis_minus') {
        const delta = (name === 'axis_plus' ? 1 : -1) * (payload.fine ? 1 : 5);
        mod._nudgeAxis?.(delta);
        return ok(`Trục ${mod._axis}°`);
      }
      if (name === 'cyl_plus' || name === 'cyl_minus') {
        const delta = name === 'cyl_plus' ? 0.25 : -0.25;
        mod._nudgeCyl?.(delta);
        return ok(`Trụ ${Number(mod._cylPower).toFixed(2)} D`);
      }
      if (name === 'flip' || name === 'set_option') {
        if (mod._mode !== 'sim') return fail('Lật kính 1/2 chỉ có ở chế độ Mô phỏng');
        const want = name === 'set_option' ? String(payloadValue(payload)) : '';
        if (want === '1' || want === '2') mod._setOption?.(want);
        else mod._toggleLens?.();
        return ok(`Lựa chọn ${mod._isOption2 ? 2 : 1}`);
      }
      if (name === 'power_plus' || name === 'power_minus') {
        if (mod._mode !== 'sim') return fail('Chỉnh nhòe chỉ có ở chế độ Mô phỏng');
        mod._nudgeBlur?.(name === 'power_plus' ? 0.5 : -0.5);
        return ok(`Công suất nhòe ${Number(mod._blurPower).toFixed(1)}`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult?.();
      return mod._saved ? okResult('Đã lưu kết quả JCC') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
// ================================================================
//  Cân bằng cầu hai mắt (Binocular Spherical Balance)
// ================================================================
const binocularBalanceAdapter = {
  getMirrorState(mod) {
    const method = typeof mod._getMethod === 'function'
      ? mod._getMethod()
      : { id: 'prism', label: 'Lăng kính', fullLabel: 'Phân tách lăng kính (Prism-Dissociated)' };
    const level = typeof mod._getLevel === 'function'
      ? mod._getLevel()
      : { label: '20/30', logmar: 0.2 };
    const respInfo = typeof mod._getResponseInfo === 'function' ? mod._getResponseInfo() : null;
    const respId = respInfo ? respInfo.id : (mod._response || null);
    const respLabel = typeof mod._getResponseLabel === 'function' ? mod._getResponseLabel() : 'Chưa chọn';
    const od = Number.isFinite(Number(mod._deltaOd)) ? Number(mod._deltaOd) : 0;
    const os = Number.isFinite(Number(mod._deltaOs)) ? Number(mod._deltaOs) : 0;
    const hint = typeof mod._getClinicalHint === 'function' ? mod._getClinicalHint() : '';
    const fmt = (v) => `${Number(v) >= 0 ? '+' : '-'}${Math.abs(Number(v)).toFixed(2)} D`;
    const mirrorOn = mirrorEnabled();
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: respLabel === 'Chưa chọn' ? 'Chọn kết quả' : respLabel,
      summary: `${method.label} · ${level.label} · Bù cầu OD ${fmt(od)} / OS ${fmt(os)}`,
      metrics: [
        metric('Phương pháp', method.label),
        metric('Cỡ thị tiêu', level.label),
        metric('Làm mờ', '+0.75 D'),
        metric('Bù cầu', `OD ${fmt(od)} / OS ${fmt(os)}`),
        metric('Kết quả', respLabel),
        metric('Gương', mirrorOn ? 'BẬT' : 'TẮT'),
      ],
      choices: [
        { id: 'od', label: 'OD rõ hơn', active: respId === 'od', action: 'set_response', value: 'od', tone: respId === 'od' ? 'success' : 'default' },
        { id: 'equal', label: '⚖️ Bằng nhau', active: respId === 'equal', action: 'set_response', value: 'equal', tone: respId === 'equal' ? 'success' : 'default' },
        { id: 'os', label: 'OS rõ hơn', active: respId === 'os', action: 'set_response', value: 'os', tone: respId === 'os' ? 'success' : 'default' },
      ],
      shuffle: { label: 'Đảo chữ' },
      actions: [
        action('set_method_prism', 'Lăng kính', { active: method.id === 'prism', tone: 'secondary' }),
        action('set_method_alternate', 'Luân phiên', { active: method.id === 'alternate', tone: 'secondary' }),
        action('set_method_anaglyph', 'Anaglyph', { active: method.id === 'anaglyph', tone: 'secondary' }),
        action('set_logmar_03', '20/40', { active: Math.abs(level.logmar - 0.3) < 0.001, tone: 'secondary' }),
        action('set_logmar_02', '20/30', { active: Math.abs(level.logmar - 0.2) < 0.001, tone: 'secondary' }),
        action('set_logmar_01', '20/25', { active: Math.abs(level.logmar - 0.1) < 0.001, tone: 'secondary' }),
        action('od_minus', 'OD −0.25 D', { tone: 'secondary' }),
        action('od_plus', 'OD +0.25 D', { tone: 'secondary' }),
        action('os_minus', 'OS −0.25 D', { tone: 'secondary' }),
        action('os_plus', 'OS +0.25 D', { tone: 'secondary' }),
        action('toggle_mirror', mirrorOn ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT',
          { active: mirrorOn, tone: 'secondary' }),
      ],
      save: saveInfo(true, !!respId && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'OD rõ hơn → thêm +0.25 D vào OD · OS rõ hơn → thêm +0.25 D vào OS · Space đảo chữ.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.SHUFFLE) {
      mod._shuffleLetters();
      return ok('Đã đảo chữ');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_mirror') return toggleMirrorResponse();
      if (name === 'set_method' || name === 'method' || name.startsWith('set_method_')) {
        const raw = name.startsWith('set_method_')
          ? name.replace('set_method_', '')
          : String(payloadValue(payload)).toLowerCase();
        if (!['prism', 'alternate', 'anaglyph'].includes(raw)) return fail('Phương pháp không hợp lệ');
        mod._setMethod(raw);
        return ok(`Phương pháp ${mod._getMethod?.().label || raw}`);
      }
      if (name === 'set_logmar' || name === 'size' || name.startsWith('set_logmar_')) {
        let raw = String(payloadValue(payload));
        if (name.startsWith('set_logmar_')) {
          const suffix = name.replace('set_logmar_', '');
          const map = { '03': 0.3, '02': 0.2, '01': 0.1 };
          raw = Object.prototype.hasOwnProperty.call(map, suffix) ? map[suffix] : Number(suffix.replace('0', '0.'));
        }
        mod._setLogmar(raw);
        return ok(`Cỡ ${mod._getLevel?.().label || raw}`);
      }
      if (name === 'set_response' || name === 'response' || name === 'choice') {
        const v = String(payloadValue(payload)).toLowerCase();
        if (!['od', 'equal', 'os', 'right', 'left'].includes(v)) return fail('Kết quả không hợp lệ');
        mod._setResponse(v);
        return ok(`Đã chọn: ${mod._getResponseLabel?.() || v}`);
      }
      if (name === 'od_minus' || name === 'od_plus') {
        mod._nudgeOd(name === 'od_plus' ? 0.25 : -0.25);
        return ok(`Bù cầu OD ${Number(mod._deltaOd).toFixed(2)} D`);
      }
      if (name === 'os_minus' || name === 'os_plus') {
        mod._nudgeOs(name === 'os_plus' ? 0.25 : -0.25);
        return ok(`Bù cầu OS ${Number(mod._deltaOs).toFixed(2)} D`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (!mod._response) return fail('Chưa chọn kết quả cân bằng cầu');
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả Cân bằng cầu hai mắt') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  6) dynamic-vergence
// ================================================================
const DV_STEPS = ['blur', 'break', 'recovery'];
const DV_LABELS = { blur: 'Nhòe', break: 'Vỡ', recovery: 'Phục hồi' };

function dvMetricDisplay(value) {
  if (value === undefined) return '--';
  if (value === null) return 'X';
  const s = String(value);
  return /Δ$/.test(s) ? s : `${s}Δ`;
}

const dynamicVergenceAdapter = {
  getMirrorState(mod) {
    return buildDynamicVergenceMirrorState(mod);
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.PREV || type === T.NEXT) {
      if (num(mod._stepIndex) >= DV_STEPS.length) return fail('Đã ghi đủ 3 mốc');
      mod._adjustPrism(type === T.NEXT ? 1 : -1);
      return ok(`Lăng kính ${mod._atCap ? '> ' : ''}${num(mod._currentPrism)}Δ`);
    }
    if (type === T.SHUFFLE) {
      mod._toggleSidebar();
      return ok(mod._sidebarHidden ? 'Đã ẩn bảng điều khiển' : 'Đã hiện bảng điều khiển');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_dist_near' || name === 'set_dist_far' || name === 'set_distance_mode') {
        const raw = name === 'set_dist_near' ? 'near'
          : name === 'set_dist_far' ? 'far'
            : String(payloadValue(payload)).toLowerCase();
        const mode = raw === 'near' ? 'near' : 'far';
        if (typeof mod._setDistanceMode === 'function') {
          mod._setDistanceMode(mode, { skipConfirm: true });
        } else {
          mod._distanceMode = mode;
          mod._direction = 'BI';
          mod._currentPrism = 0;
          mod._stepIndex = 0;
          mod._results = {};
          mod._atCap = false;
          if (typeof mod.render === 'function') mod.render(0);
        }
        return ok(`Cự ly ${mode === 'far' ? 'Xa' : 'Gần'}`);
      }
      if (name === 'dec_prism' || name === 'inc_prism' || name === 'dec_prism5' || name === 'inc_prism5') {
        if (num(mod._stepIndex) >= DV_STEPS.length) return fail('Đã ghi đủ 3 mốc');
        const delta = name === 'inc_prism' ? 1 : name === 'dec_prism' ? -1
          : name === 'inc_prism5' ? 5 : -5;
        mod._adjustPrism(delta);
        return ok(`Lăng kính ${mod._atCap ? '> ' : ''}${num(mod._currentPrism)}Δ`);
      }
      if (name === 'record_step') {
        if (num(mod._stepIndex) >= DV_STEPS.length) return fail('Đã ghi đủ 3 mốc');
        mod._recordStep();
        return ok('Đã ghi nhận mốc');
      }
      if (name === 'skip_blur') {
        if (num(mod._stepIndex) !== 0) return fail('Chỉ bỏ qua Nhòe ở bước đầu');
        mod._skipBlur();
        return ok('Đã ghi Không Nhòe (X)');
      }
      if (name === 'set_direction' || name === 'toggle_direction') {
        const want = name === 'set_direction' ? String(payloadValue(payload)).toUpperCase() : null;
        const cur = mod._direction === 'BO' ? 'BO' : 'BI';
        const next = want ? (want === 'BO' ? 'BO' : 'BI') : (cur === 'BO' ? 'BI' : 'BO');
        if (next === cur) return ok(`Hướng ${cur}`);
        mod._toggleDirection();
        return ok(`Hướng ${mod._direction}`);
      }
      if (name === 'toggle_sidebar') {
        mod._toggleSidebar();
        return ok(mod._sidebarHidden ? 'Đã ẩn bảng điều khiển' : 'Đã hiện bảng điều khiển');
      }
      if (name === 'reset') {
        mod._resetTest();
        return ok('Đã làm lại');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (num(mod._stepIndex) < DV_STEPS.length) return fail('Chưa ghi đủ 3 mốc (Nhòe / Vỡ / Phục hồi)');
      const saved = mod.saveResults();
      return saved ? ok('Đã lưu kết quả Hợp thị Động') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  7) retina-amsler
// ================================================================
const amslerAdapter = {
  getMirrorState(mod) {
    const eye = mod._selectedEye === 'OS' ? 'OS' : 'OD';
    const marks = (mod._marksByEye && mod._marksByEye[eye]) || [];
    const distortion = marks.filter((m) => m.type === 'distortion').length;
    const scotoma = marks.filter((m) => m.type === 'scotoma').length;
    const modeLabel = { distortion: 'Méo hình', scotoma: 'Ám điểm', erase: 'Tẩy' }[mod._markMode] || mod._markMode;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: mod._darkMode ? 'Nền đen / Kẻ trắng' : 'Nền trắng / Kẻ đen',
      summary: `Mắt ${eye}: ${distortion} ô méo hình · ${scotoma} ô ám điểm · Bút ${modeLabel}`,
      metrics: [
        metric('Mắt', eye),
        metric('Nền lưới', mod._darkMode ? 'Đen/trắng' : 'Trắng/đen'),
        metric('Bút', modeLabel),
        metric('Ô méo hình', distortion),
        metric('Ô ám điểm', scotoma),
        metric('Tổng ô đánh dấu', marks.length),
      ],
      eyes: ['OD', 'OS'],
      eye,
      choices: [
        { id: 'distortion', label: '🟨 Méo hình', active: mod._markMode === 'distortion', action: 'set_mark', value: 'distortion' },
        { id: 'scotoma', label: '🟥 Ám điểm', active: mod._markMode === 'scotoma', action: 'set_mark', value: 'scotoma' },
        { id: 'erase', label: '🧽 Tẩy', active: mod._markMode === 'erase', action: 'set_mark', value: 'erase' },
      ],
      actions: [
        action('toggle_bg', mod._darkMode ? 'Đổi nền trắng' : 'Đổi nền đen', { tone: 'secondary' }),
        action('clear_marks', '↺ Xoá dấu', { tone: 'danger' }),
      ],
      save: saveInfo(true, !mod._saved && marks.length > 0, mod._saved, 'Lưu vùng'),
      note: 'Tô ô lưới trực tiếp trên màn chính; điện thoại chọn mắt/bút/nền.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OS' ? 'OS' : (payload.eye === 'OD' ? 'OD' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      if (typeof mod._selectEye === 'function') mod._selectEye(eye);
      else { mod._selectedEye = eye; mod._saved = false; mod._updateSaveUI(); }
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.SHUFFLE) {
      mod._toggle();
      return ok(mod._darkMode ? 'Nền đen/trắng' : 'Nền trắng/đen');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_bg') {
        mod._toggle();
        return ok(mod._darkMode ? 'Nền đen/trắng' : 'Nền trắng/đen');
      }
      if (name === 'set_mark') {
        const v = String(payloadValue(payload));
        if (!['distortion', 'scotoma', 'erase'].includes(v)) return fail('Bút không hợp lệ');
        mod._markMode = v;
        if (typeof document !== 'undefined') {
          document.querySelectorAll('.amsler-mark-btn').forEach((b) => {
            if (typeof mod._syncMarkButton === 'function') mod._syncMarkButton(b);
          });
        }
        return ok(`Bút ${v}`);
      }
      if (name === 'clear_marks') {
        mod._marksByEye[mod._selectedEye || 'OD'] = [];
        mod._saved = false;
        mod._drawGrid();
        mod._updateSaveUI();
        return ok('Đã xoá đánh dấu');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      mod._saveMarks();
      return mod._saved ? ok('Đã lưu vùng Amsler') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  8) retina-ishihara
// ================================================================
const ishiharaAdapter = {
  getMirrorState(mod) {
    const plates = typeof mod._currentPlates === 'function' ? mod._currentPlates() : [];
    const total = plates.length || 1;
    const idx = typeof mod._currentIndex === 'function' ? clamp(num(mod._currentIndex()), 0, total - 1) : 0;
    const plate = plates[idx] || null;
    const eye = mod._selectedEye || 'OD';
    const marks = typeof mod._marks === 'function' ? mod._marks() : {};
    const preset = (mod._preset && mod._preset()) || {};
    const markedCode = plate ? marks[plate.id] : null;
    const options = plate && Array.isArray(plate.options) ? plate.options : [];
    const chosenLabel = options.find((o) => o.code === markedCode)?.label || '—';
    const correctLabel = plate
      ? (plate.normal === 'none' ? 'Không thấy số' : `Số ${plate.normal}`)
      : '—';
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: `${idx + 1}/${total} · ${preset.label || mod._presetId || ''}`,
      summary: plate
        ? `Bảng ${plate.plateNo || idx + 1} (${plate.type}) · Đáp án: ${correctLabel} · Đã chấm: ${chosenLabel}`
        : 'Chưa có bảng',
      metrics: [
        metric('Mắt', eye),
        metric('Gói bảng', preset.label || mod._presetId || '—'),
        metric('Bảng', `${idx + 1}/${total}`),
        metric('Loại bảng', plate ? plate.type : '—'),
        metric('Đáp án (bác sĩ)', correctLabel),
        metric('Gợi ý chuẩn', plate ? (plate.rgDeficient && plate.rgDeficient !== plate.normal ? plate.rgDeficient : correctLabel) : '—'),
        metric('Đã chấm', chosenLabel),
        metric('Kiểu xem', mod._viewMode === 'grid' ? 'Lưới' : 'Từng bảng'),
        metric('Gợi ý', mod._hints ? 'Hiện' : 'Ẩn'),
      ],
      eyes: ['OD', 'OS', 'OU'],
      eye,
      nav: nav('Bảng trước', 'Bảng sau', idx > 0, idx < total - 1),
      shuffle: { label: 'Đảo bảng' },
      choices: options.map((o) => ({
        id: o.code,
        label: o.label || o.code,
        active: markedCode === o.code,
        action: 'set_mark',
        value: o.code,
        tone: markedCode === o.code ? 'success' : 'default',
      })),
      actions: [
        action('cycle_preset', 'Đổi gói bảng', { tone: 'secondary' }),
        action('toggle_view', mod._viewMode === 'grid' ? 'Xem từng bảng' : 'Xem lưới', { tone: 'secondary' }),
        action('toggle_hints', mod._hints ? 'Ẩn gợi ý Host' : 'Hiện gợi ý Host', { active: !!mod._hints, tone: 'secondary' }),
      ],
      save: saveInfo(true, !(typeof mod._isSavedForCurrent === 'function' && mod._isSavedForCurrent()), mod._isSavedForCurrent && mod._isSavedForCurrent(), 'Lưu kết quả'),
      note: 'Chấm theo đáp án chuẩn trên điện thoại (nếu bật gợi ý) — số liệu lưu qua đúng EMR Host.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.SET_EYE) {
      const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
      if (!eye) return fail('Mắt không hợp lệ');
      mod._selectedEye = eye;
      mod._saveWarning = '';
      mod._refreshUI();
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.PREV) {
      mod._go(-1);
      return ok('Bảng trước');
    }
    if (type === T.NEXT) {
      mod._go(1);
      return ok('Bảng sau');
    }
    if (type === T.SHUFFLE) {
      mod.randomize();
      return ok('Đã đảo bảng');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_mark' || name === 'choose' || name === 'score') {
        const code = String(payloadValue(payload));
        const plate = mod._currentPlate();
        if (plate && !plate.options.some((o) => o.code === code)) return fail('Lựa chọn không hợp lệ');
        mod._setMark(code);
        return ok('Đã chấm bảng');
      }
      if (name === 'cycle_preset' || name === 'next_preset') {
        const sel = typeof document !== 'undefined' ? document.getElementById('ishihara-preset') : null;
        if (sel) {
          const opts = Array.from(sel.options || []).map((o) => o.value);
          const next = opts[(opts.indexOf(sel.value) + 1) % Math.max(1, opts.length)];
          if (next) setControlValue(sel, next, 'change');
          return ok('Đã đổi gói bảng');
        }
        const keys = Object.keys(mod._preset ? { quick14: 1, full24: 1 } : {});
        const cur = keys.indexOf(mod._presetId);
        mod._presetId = keys[(cur + 1) % keys.length] || 'quick14';
        mod._resetOrder();
        mod.render(0);
        return ok('Đã đổi gói bảng');
      }
      if (name === 'toggle_view') {
        mod._viewMode = mod._viewMode === 'grid' ? 'slider' : 'grid';
        mod.render(mod._currentIndex());
        return ok(mod._viewMode === 'grid' ? 'Xem lưới' : 'Xem từng bảng');
      }
      if (name === 'toggle_hints') {
        mod._toggleHints();
        return ok(mod._hints ? 'Hiện gợi ý' : 'Ẩn gợi ý');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._isSavedForCurrent()) return ok('Đã lưu');
      mod._saveToEmr();
      return mod._isSavedForCurrent() ? ok('Đã lưu kết quả Ishihara') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  9) retina-hrr
// ================================================================
function hrrPlateAnswerText(plate) {
  if (!plate) return '—';
  if (!plate.symbols || !plate.symbols.length) return 'Không có hình';
  const shapeNames = { circle: 'Tròn', cross: 'Chữ X', triangle: 'Tam giác' };
  const quadNames = { TL: 'trên-trái', TR: 'trên-phải', BL: 'dưới-trái', BR: 'dưới-phải' };
  return plate.symbols.map((s) => `${shapeNames[s.shape] || s.shape} @ ${quadNames[s.quadrant] || s.quadrant}`).join('; ');
}
function hrrResultText(result) {
  if (!result || !result.score) return 'Chưa có';
  const sc = result.score;
  return sc.classificationLabel || sc.classification || 'Đã chấm';
}

const hrrAdapter = {
  getMirrorState(mod) {
    const phase = mod._phase || 'pretest';
    const eye = mod._eye || 'OD';
    const wiz = mod._wiz;
    const metrics = [metric('Mắt', eye)];
    const actions = [];
    let summary = '';
    let choices = [];
    if (phase === 'pretest') {
      summary = 'Tiền kiểm: xác nhận thang xám + checklist, chọn mắt/chế độ rồi Bắt đầu.';
      if (wiz) {
        metrics.push(metric('Chế độ', wiz.mode === 'direct' ? 'Trực tiếp' : 'Bác sĩ chấm'));
        metrics.push(metric('Khoảng cách', `${wiz.distanceCm} cm`));
        metrics.push(metric('Thang xám', wiz.luminance || 'Chưa xác nhận'));
        metrics.push(metric('Checklist', wiz._checksConfirmed() ? 'Đã xác nhận' : 'Chưa đủ'));
        metrics.push(metric('Tình trạng kính', wiz.correction || 'none'));
        actions.push(action('pretest_lum_pass', 'Phân biệt rõ tất cả', { tone: 'secondary' }));
        actions.push(action('pretest_lum_warn', 'Khó phân biệt / dính màu', { tone: 'secondary' }));
        actions.push(action('pretest_checks_all', 'Xác nhận checklist môi trường', { tone: 'secondary' }));
        actions.push(action('pretest_start', '▶ Bắt đầu làm bài', { disabled: !wiz.isReady(), tone: 'primary' }));
        const eyes = ['OD', 'OS', 'OU'];
        choices = eyes.map((e) => ({
          id: `eye_${e}`, label: `Mắt ${e}`, active: eye === e, action: 'pretest_eye', value: e,
        }));
        choices.push(
          { id: 'mode_clinician', label: 'Bác sĩ chấm', active: wiz.mode !== 'direct', action: 'pretest_mode', value: 'clinician' },
          { id: 'mode_direct', label: 'Trực tiếp', active: wiz.mode === 'direct', action: 'pretest_mode', value: 'direct' },
        );
      }
    } else if (phase === 'summary') {
      summary = `Tổng kết HRR · OD: ${hrrResultText(mod._results && mod._results.OD)} · OS: ${hrrResultText(mod._results && mod._results.OS)}`;
      if (mod._results && mod._results.OD) metrics.push(metric('OD', hrrResultText(mod._results.OD)));
      if (mod._results && mod._results.OS) metrics.push(metric('OS', hrrResultText(mod._results.OS)));
      if (mod._results && mod._results.OU) metrics.push(metric('OU', hrrResultText(mod._results.OU)));
      const ctx = mod._ctx || (wiz ? wiz.getContext() : {});
      metrics.push(metric('Độ tin cậy', ctx.reliability_level || '—'));
      const canOther = !(mod._results && mod._results.OS) || !(mod._results && mod._results.OD);
      if (canOther) actions.push(action('continue_other', 'Đo mắt còn lại', { tone: 'secondary' }));
      actions.push(action('retry', '↻ Làm lại mắt này', { tone: 'secondary' }));
      actions.push(action('restart', '↻ Làm lại từ đầu', { tone: 'secondary' }));
    } else {
      const plate = typeof mod._currentPlate === 'function' ? mod._currentPlate() : null;
      const total = 24;
      const plateNo = plate ? plate.plate : 0;
      summary = plate
        ? `Bảng ${plateNo}/${total} · Nhóm ${plate.group} · Đáp án: ${hrrPlateAnswerText(plate)}`
        : 'Đang hiển thị bảng';
      metrics.push(metric('Phase', phase));
      metrics.push(metric('Bảng', `${plateNo}/${total}`));
      if (plate) {
        metrics.push(metric('Nhóm', plate.group));
        metrics.push(metric('Đáp án (bác sĩ)', hrrPlateAnswerText(plate)));
        metrics.push(metric('Số ký hiệu', (plate.symbols || []).length));
      }
      metrics.push(metric('Đã chọn', mod._noShape ? 'Không thấy hình' : `${(mod._answers || []).length} ký hiệu`));
      metrics.push(metric('Chế độ', mod._mode === 'direct' ? 'Trực tiếp' : 'Bác sĩ chấm'));
      actions.push(action('hrr_correct', 'Đúng đủ →', { tone: 'primary' }));
      actions.push(action('hrr_none', 'Không đọc được', { tone: 'secondary' }));
      actions.push(action('hrr_detail_toggle', mod._detailOpen ? 'Ẩn chi tiết' : 'Chọn chi tiết hình & góc', { tone: 'secondary' }));
      if (mod._detailOpen) {
        const shapes = [['circle', 'Tròn'], ['cross', 'Chữ X'], ['triangle', 'Tam giác']];
        const quads = [['TL', 'Trên-trái'], ['TR', 'Trên-phải'], ['BL', 'Dưới-trái'], ['BR', 'Dưới-phải']];
        choices = shapes.map(([id, label]) => ({
          id: `shape_${id}`, label, active: mod._selectedShape === id,
          action: 'hrr_pick_shape', value: id,
        }));
        quads.forEach(([id, label]) => choices.push({
          id: `quad_${id}`, label, active: mod._activeQuadrant === id,
          action: 'hrr_pick_quad', value: id,
        }));
        actions.push(action('hrr_confirm', 'Xác nhận →', { disabled: !(mod._noShape || (mod._answers || []).length), tone: 'primary' }));
      }
    }
    const saved = !!mod._saved;
    const isSummary = phase === 'summary';
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase,
      summary,
      metrics,
      eyes: phase === 'pretest' ? undefined : ['OD', 'OS', 'OU'],
      eye,
      shuffle: phase === 'pretest' ? { label: 'Đổi seed bảng' } : undefined,
      choices: choices.length ? choices : undefined,
      actions: actions.length ? actions : undefined,
      save: saveInfo(true, isSummary && !saved, saved, 'Lưu vào hồ sơ'),
      note: 'HRR-Style sàng lọc sắc giác: chọn hình + góc phần tư hoặc bác sĩ chấm Đúng đủ / Không đọc được.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const phase = mod._phase || 'pretest';
    const wiz = mod._wiz;
    if (type === T.SHUFFLE) {
      if (phase !== 'pretest') return fail('Chỉ đổi seed ở màn tiền kiểm');
      mod.randomize();
      return ok('Đã đổi seed bảng');
    }
    if (type === T.SET_EYE) {
      const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
      if (!eye) return fail('Mắt không hợp lệ');
      if (phase === 'pretest' && wiz) {
        wiz.eye = eye;
        wiz.render();
        return ok(`Mắt ${eye}`);
      }
      if (phase === 'summary') {
        mod._startEye(eye, wiz ? wiz.getContext() : mod._ctx);
        return ok(`Bắt đầu đo mắt ${eye}`);
      }
      return fail('Chưa thể đổi mắt khi đang làm bài');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      const value = String(payloadValue(payload));
      if (phase === 'pretest') {
        if (name === 'pretest_lum_pass' || name === 'pretest_lum_warn') {
          if (!wiz) return fail('Tiền kiểm chưa sẵn sàng');
          wiz.luminance = name === 'pretest_lum_pass' ? 'passed' : 'warn_low_contrast';
          wiz.render();
          return ok(wiz.luminance === 'passed' ? 'Đã xác nhận phân biệt rõ' : 'Đã ghi nhận khó phân biệt');
        }
        if (name === 'pretest_checks_all') {
          if (!wiz) return fail('Tiền kiểm chưa sẵn sàng');
          wiz.checks = (wiz.checks || []).map(() => true);
          wiz.render();
          return ok('Đã xác nhận checklist môi trường');
        }
        if (name === 'pretest_eye') {
          if (!wiz) return fail('Tiền kiểm chưa sẵn sàng');
          wiz.eye = ['OD', 'OS', 'OU'].includes(value) ? value : 'OD';
          wiz.render();
          return ok(`Mắt ${wiz.eye}`);
        }
        if (name === 'pretest_mode') {
          if (!wiz) return fail('Tiền kiểm chưa sẵn sàng');
          wiz.mode = value === 'direct' ? 'direct' : 'clinician';
          wiz.render();
          return ok(`Chế độ ${wiz.mode}`);
        }
        if (name === 'pretest_start' || name === 'start') {
          if (!wiz || !wiz.isReady()) return fail('Cần xác nhận thang xám và checklist trước');
          mod._startSession(wiz.getContext());
          return ok('Bắt đầu bài HRR');
        }
        return fail('Hành động không hỗ trợ');
      }
      if (phase === 'summary') {
        if (name === 'continue_other') {
          const next = !(mod._results && mod._results.OS) ? 'OS'
            : (!(mod._results && mod._results.OD) ? 'OD' : null);
          if (!next) return fail('Đã đo đủ 2 mắt');
          mod._startEye(next, wiz ? wiz.getContext() : mod._ctx);
          return ok(`Bắt đầu đo mắt ${next}`);
        }
        if (name === 'retry') {
          delete mod._results[mod._eye];
          mod._savedEyes.delete(mod._eye);
          mod._startEye(mod._eye, wiz ? wiz.getContext() : mod._ctx);
          return ok('Làm lại mắt này');
        }
        if (name === 'restart') {
          mod.render();
          return ok('Đã làm lại từ đầu');
        }
        return fail('Hành động không hỗ trợ');
      }
      // Đang làm bảng
      if (name === 'hrr_correct' || name === 'clin_correct') {
        mod._detailOpen = false;
        mod._confirmPlate({
          answers: (typeof mod._currentPlate === 'function' && mod._currentPlate()?.symbols || [])
            .map((s) => ({ shape: s.shape, quadrant: s.quadrant })),
          no_shape: false,
        });
        return ok('Đã ghi Đúng đủ');
      }
      if (name === 'hrr_none' || name === 'clin_none') {
        mod._confirmPlate({ answers: [], no_shape: true });
        return ok('Đã ghi Không đọc được');
      }
      if (name === 'hrr_detail_toggle' || name === 'detail') {
        mod._detailOpen = !mod._detailOpen;
        mod._refreshAnswers();
        return ok(mod._detailOpen ? 'Đã mở chi tiết' : 'Đã ẩn chi tiết');
      }
      if (name === 'hrr_pick_shape') {
        if (!['circle', 'cross', 'triangle'].includes(value)) return fail('Hình không hợp lệ');
        mod._selectedShape = value;
        mod._noShape = false;
        mod._refreshAnswers();
        return ok('Đã chọn hình');
      }
      if (name === 'hrr_pick_quad') {
        if (!['TL', 'TR', 'BL', 'BR'].includes(value)) return fail('Góc không hợp lệ');
        if (!mod._selectedShape) return fail('Chọn hình trước');
        mod._activeQuadrant = value;
        mod._assignQuadrant(value, mod._selectedShape);
        mod._selectedShape = null;
        mod._refreshAnswers();
        return ok('Đã ghi góc phần tư');
      }
      if (name === 'hrr_confirm' || name === 'confirm') {
        if (!mod._noShape && !(mod._answers || []).length) return fail('Chưa chọn đáp án');
        mod._confirmPlate();
        return ok('Đã xác nhận bảng');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.DPAD) {
      if (phase === 'pretest' || phase === 'summary') return fail('Không dùng D-Pad ở màn này');
      const dir = String(payload.dir || '');
      if (dir === 'ok') {
        if (!mod._noShape && !(mod._answers || []).length) return fail('Chưa chọn đáp án');
        mod._confirmPlate();
        return ok('Đã xác nhận bảng');
      }
      const keyMap = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
      if (!keyMap[dir]) return fail('Hướng không hợp lệ');
      mod._moveQuadrant(keyMap[dir]);
      return ok('Đã di chuyển ô chọn');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (phase !== 'summary') return fail('Chỉ lưu ở màn tổng kết');
      if (mod._savedEyes.has(mod._eye)) return ok('Đã lưu');
      mod._saveToEmr();
      return mod._savedEyes.has(mod._eye) ? ok('Đã lưu kết quả HRR') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  10) color-vision-d15
// ================================================================
const d15Adapter = {
  getMirrorState(mod) {
    const phase = mod._phase || 'pretest';
    const eye = mod._eye || 'OD';
    const placed = Array.isArray(mod._slots) ? mod._slots.filter(Boolean).length : 0;
    const metrics = [metric('Mắt', eye)];
    let summary = '';
    const actions = [];
    let choices;
    if (phase === 'pretest') {
      summary = 'Tiền kiểm D-15: xác nhận thang xám + checklist, chọn mắt/khoảng cách rồi Bắt đầu.';
      metrics.push(metric('Khoảng cách', `${mod._distanceCm} cm`));
      metrics.push(metric('Thang xám', mod._luminance || 'Chưa xác nhận'));
      metrics.push(metric('Checklist', (mod._checks || []).every(Boolean) ? 'Đã xác nhận' : 'Chưa đủ'));
      metrics.push(metric('Kính', mod._correction || 'none'));
      actions.push(action('pretest_lum_pass', 'Phân biệt rõ tất cả các bậc', { tone: 'secondary' }));
      actions.push(action('pretest_lum_warn', 'Khó phân biệt / bị dính màu', { tone: 'secondary' }));
      actions.push(action('pretest_checks_all', 'Xác nhận checklist môi trường', { tone: 'secondary' }));
      actions.push(action('pretest_start', '▶ Bắt đầu làm bài', {
        disabled: !(mod._luminance && (mod._checks || []).every(Boolean)), tone: 'primary',
      }));
      choices = ['OD', 'OS', 'OU'].map((e) => ({
        id: `eye_${e}`, label: `Mắt ${e}`, active: eye === e, action: 'pretest_eye', value: e,
      }));
      choices.push(
        { id: 'corr_none', label: 'Không kính', active: mod._correction === 'none', action: 'pretest_correction', value: 'none' },
        { id: 'corr_glasses', label: 'Kính gọng', active: mod._correction === 'glasses', action: 'pretest_correction', value: 'glasses' },
        { id: 'corr_contact', label: 'Kính áp tròng', active: mod._correction === 'contact_lens', action: 'pretest_correction', value: 'contact_lens' },
      );
    } else if (phase === 'result') {
      const res = typeof mod._currentResult === 'function' ? mod._currentResult() : null;
      const d = res && res.d15_result ? res.d15_result : null;
      summary = d
        ? `C-index ${d.c_index.toFixed(2)} · S-index ${d.s_index.toFixed(2)} · Góc ${d.confusion_angle_deg.toFixed(1)}°`
        : 'Chưa có kết quả';
      if (d) {
        metrics.push(metric('Phân loại', d.classificationLabel || d.classification || '—'));
        metrics.push(metric('C-index', d.c_index.toFixed(2)));
        metrics.push(metric('S-index', d.s_index.toFixed(2)));
        metrics.push(metric('Góc trục', `${d.confusion_angle_deg.toFixed(1)}°`));
        metrics.push(metric('Major crossings', d.major_crossings_count));
        metrics.push(metric('Độ tin cậy', res.pretest_context ? res.pretest_context.reliability_level : '—'));
      }
      const other = typeof mod._otherEyeFor === 'function' ? mod._otherEyeFor(res) : null;
      if (other) actions.push(action('continue_other', `Tiếp tục đo mắt ${other}`, {
        value: other, tone: 'primary',
      }));
      actions.push(action('restart', '↻ Làm lại', { tone: 'secondary' }));
      choices = ['OD', 'OS'].map((e) => ({
        id: `eye_${e}`, label: `Mắt ${e}`, active: eye === e, action: 'result_eye', value: e,
      }));
    } else {
      summary = `Đã xếp ${placed}/15 mảnh`;
      metrics.push(metric('Đã xếp', `${placed}/15`));
      metrics.push(metric('Còn lại', 15 - placed));
      metrics.push(metric('Kính', mod._correction || 'none'));
      actions.push(action('undo', '↶ Hoàn tác', { tone: 'secondary' }));
      actions.push(action('shuffle', '🔀 Xáo lại', { tone: 'secondary' }));
      actions.push(action('review', 'Kiểm tra lại thứ tự', { tone: 'secondary' }));
      actions.push(action('finish', 'Hoàn tất bài test', { disabled: placed < 15, tone: 'primary' }));
    }
    const savedNow = phase === 'result' && typeof mod._currentResult === 'function' && mod._currentResult()
      ? mod._saved.has(mod._currentResult().eye) : false;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase,
      summary,
      metrics,
      eyes: phase === 'pretest' ? undefined : ['OD', 'OS'],
      eye,
      shuffle: phase === 'test' ? { label: 'Xáo trộn' } : undefined,
      choices: choices && choices.length ? choices : undefined,
      actions: actions.length ? actions : undefined,
      save: saveInfo(true, phase === 'result' && !savedNow, savedNow, 'Lưu vào hồ sơ'),
      note: 'Kéo thả mảnh màu trực tiếp trên màn chính; điện thoại điều khiển hoàn tác/xáo trộn/lưu.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const phase = mod._phase || 'pretest';
    const value = String(payloadValue(payload));

    if (type === T.SHUFFLE) {
      if (phase !== 'test') return fail('Chỉ xáo trộn khi đang làm bài');
      mod.randomize();
      return ok('Đã xáo lại');
    }
    if (type === T.SET_EYE) {
      const eye = payload.eye;
      if (phase === 'pretest') {
        if (!['OD', 'OS', 'OU'].includes(eye)) return fail('Mắt không hợp lệ');
        mod._eye = eye;
        setControlValue(typeof document !== 'undefined' ? document.getElementById('d15-eye') : null, eye, 'change');
        return ok(`Mắt ${eye}`);
      }
      if (phase === 'result') {
        if (!['OD', 'OS'].includes(eye)) return fail('Mắt không hợp lệ');
        if (mod._results && mod._results[eye]) {
          mod._eye = eye;
          mod._renderResult();
          return ok(`Xem kết quả mắt ${eye}`);
        }
        mod._startEye(eye);
        return ok(`Bắt đầu đo mắt ${eye}`);
      }
      return fail('Không đổi mắt khi đang xếp mảnh');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (phase === 'pretest') {
        if (name === 'pretest_lum_pass' || name === 'pretest_lum_warn') {
          mod._luminance = name === 'pretest_lum_pass' ? 'passed' : 'warn_low_contrast';
          if (typeof mod._refreshStart === 'function') mod._refreshStart();
          mod._renderPretestBoard();
          return ok(mod._luminance === 'passed' ? 'Đã xác nhận phân biệt rõ' : 'Đã ghi nhận khó phân biệt');
        }
        if (name === 'pretest_checks_all') {
          mod._checks = (mod._checks || []).map(() => true);
          if (typeof mod._refreshStart === 'function') mod._refreshStart();
          mod._renderPretestBoard();
          return ok('Đã xác nhận checklist');
        }
        if (name === 'pretest_eye') {
          if (!['OD', 'OS', 'OU'].includes(value)) return fail('Mắt không hợp lệ');
          mod._eye = value;
          setControlValue(typeof document !== 'undefined' ? document.getElementById('d15-eye') : null, value, 'change');
          mod._renderPretestBoard();
          return ok(`Mắt ${value}`);
        }
        if (name === 'pretest_correction') {
          if (!['none', 'glasses', 'contact_lens'].includes(value)) return fail('Tình trạng kính không hợp lệ');
          mod._correction = value;
          setControlValue(typeof document !== 'undefined' ? document.getElementById('d15-correction') : null, value, 'change');
          mod._renderPretestBoard();
          return ok(`Kính ${value}`);
        }
        if (name === 'pretest_start' || name === 'start') {
          if (!(mod._luminance && (mod._checks || []).every(Boolean))) {
            return fail('Cần xác nhận thang xám và checklist trước');
          }
          mod._startTest();
          return ok('Bắt đầu bài D-15');
        }
        return fail('Hành động không hỗ trợ');
      }
      if (phase === 'test') {
        if (name === 'undo') { mod._undo(); return ok('Đã hoàn tác'); }
        if (name === 'shuffle') { mod.randomize(); return ok('Đã xáo lại'); }
        if (name === 'review') { mod._review(); return ok('Đã kiểm tra thứ tự'); }
        if (name === 'finish') {
          if ((mod._slots || []).some((s) => !s)) return fail('Còn ô trống — chưa thể hoàn tất');
          mod._finish();
          return ok('Đã hoàn tất bài D-15');
        }
        return fail('Hành động không hỗ trợ');
      }
      if (phase === 'result') {
        if (name === 'continue_other') {
          const res = mod._currentResult();
          const other = typeof mod._otherEyeFor === 'function' ? mod._otherEyeFor(res) : null;
          if (!other) return fail('Đã đo đủ 2 mắt');
          mod._startEye(other);
          return ok(`Bắt đầu đo mắt ${other}`);
        }
        if (name === 'restart') { mod.render(); return ok('Đã làm lại'); }
        if (name === 'result_eye') {
          if (!mod._results || !mod._results[value]) return fail('Mắt này chưa có kết quả');
          mod._eye = value;
          mod._renderResult();
          return ok(`Xem kết quả mắt ${value}`);
        }
        return fail('Hành động không hỗ trợ');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (phase !== 'result') return fail('Chỉ lưu ở màn kết quả');
      const res = mod._currentResult();
      if (!res) return fail('Chưa có kết quả');
      if (mod._saved.has(res.eye)) return ok('Đã lưu');
      mod._saveToEmr();
      return mod._saved.has(res.eye) ? ok('Đã lưu kết quả D-15') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  11) retina-pelli-robson
// ================================================================
const PELLI_LOGCS = Array.from({ length: 16 }, (_, i) => +(i * 0.15).toFixed(2));

const pelliAdapter = {
  getMirrorState(mod) {
    const st = mod._scoreState || { tripletIdx: null, correct: 2, age: null };
    const stStep = stepState();
    const total = (mod.steps && mod.steps.length) ? mod.steps.length : 4;
    const idx = clamp(num(stStep && stStep.stepIndex), 0, total - 1);
    const layout = mod._layout || {};
    const perSlide = num(layout.perSlide, 4) || 4;
    const letters = typeof mod._getLetters === 'function' ? mod._getLetters() : [];
    const start = idx * perSlide;
    const tripletLines = [];
    for (let i = 0; i < perSlide; i++) {
      const ti = start + i;
      if (ti >= 16) break;
      const trip = (letters[ti] || []).join('');
      tripletLines.push(metric(`Bộ ba ${ti + 1}`, `${trip || '—'} · LogCS ${PELLI_LOGCS[ti].toFixed(2)}`));
    }
    const metrics = [
      metric('Mắt', mod._selectedEye || 'OD'),
      metric('Slide', `${idx + 1}/${total}`),
      ...tripletLines,
      metric('Bộ ba cuối', st.tripletIdx === null || st.tripletIdx === undefined ? 'Chưa chọn' : `#${st.tripletIdx + 1} · LogCS ${PELLI_LOGCS[st.tripletIdx].toFixed(2)}`),
      metric('Số chữ đúng', `${num(st.correct)}/3`),
      metric('LogCS', mod._lastPelli ? mod._lastPelli.score.toFixed(2) : '—'),
      metric('Nhận định', mod._lastPelli ? mod._lastPelli.assessment : '—'),
    ];
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: `Slide ${idx + 1}/${total}`,
      summary: mod._lastPelli
        ? `LogCS ${mod._lastPelli.score.toFixed(2)} · ${mod._lastPelli.assessment}`
        : 'Chọn bộ ba cuối cùng đọc được và số chữ đúng (0–3).',
      metrics,
      eyes: ['OD', 'OS', 'OU'],
      eye: mod._selectedEye || 'OD',
      nav: nav('Slide trước', 'Slide sau', idx > 0, idx < total - 1),
      shuffle: { label: 'Đảo chữ' },
      choices: [0, 1, 2, 3].map((n) => ({
        id: String(n), label: `${n} chữ đúng`, active: num(st.correct) === n,
        action: 'set_correct', value: String(n),
      })),
      actions: [
        action('triplet_prev', '− Bộ ba trước', { tone: 'secondary' }),
        action('triplet_next', '+ Bộ ba sau', { tone: 'secondary' }),
      ],
      save: saveInfo(true, !!mod._lastPelli && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'Bộ ba cuối cùng đọc được: LogCS nền + số chữ đúng (0–3) → LogCS chuẩn.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const total = (mod.steps && mod.steps.length) ? mod.steps.length : 4;
    if (!mod._scoreState) {
      mod._scoreState = { tripletIdx: null, correct: 2, age: typeof mod._defaultAge === 'function' ? mod._defaultAge() : null };
    }
    const st = mod._scoreState;
    const afterScore = () => {
      mod._saved = false;
      mod._saveAttempted = false;
      if (typeof mod._updatePelliScore === 'function') mod._updatePelliScore();
      else if (typeof mod._updateSaveUI === 'function') mod._updateSaveUI();
    };
    if (type === T.PREV || type === T.NEXT) {
      const cur = clamp(num(stepState() && stepState().stepIndex), 0, total - 1);
      const next = clamp(cur + (type === T.NEXT ? 1 : -1), 0, total - 1);
      if (next === cur) return fail(type === T.NEXT ? 'Đã ở slide cuối' : 'Đã ở slide đầu');
      syncStepIndex(next);
      mod.render(next);
      return ok(`Slide ${next + 1}/${total}`);
    }
    if (type === T.SHUFFLE) {
      mod.randomize();
      return ok('Đã đảo chữ');
    }
    if (type === T.SET_EYE) {
      const eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
      if (!eye) return fail('Mắt không hợp lệ');
      mod._selectedEye = eye;
      mod._saved = false;
      mod._saveAttempted = false;
      if (typeof mod._updateSaveUI === 'function') mod._updateSaveUI();
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      const value = String(payloadValue(payload));
      if (name === 'triplet_prev' || name === 'triplet_next') {
        const cur = st.tripletIdx === null || st.tripletIdx === undefined ? -1 : num(st.tripletIdx);
        const next = clamp(cur + (name === 'triplet_next' ? 1 : -1), 0, 15);
        st.tripletIdx = next;
        setControlValue(typeof document !== 'undefined' ? document.getElementById('pelli-triplet') : null, next, 'change');
        afterScore();
        return ok(`Bộ ba #${next + 1} · LogCS ${PELLI_LOGCS[next].toFixed(2)}`);
      }
      if (name === 'set_correct') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0 || n > 3) return fail('Số chữ đúng phải 0–3');
        st.correct = n;
        afterScore();
        return ok(`Đã chấm ${n}/3 chữ đúng`);
      }
      if (name === 'set_triplet') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0 || n > 15) return fail('Bộ ba không hợp lệ');
        st.tripletIdx = n;
        afterScore();
        return ok(`Đã chọn bộ ba #${n + 1}`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (!mod._lastPelli) return fail('Chưa chọn bộ ba cuối cùng');
      if (mod._saved) return ok('Đã lưu');
      mod._savePelliScore();
      return mod._saved ? ok('Đã lưu kết quả Pelli-Robson') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  12) neuro-red-desat
// ================================================================
const redDesatAdapter = {
  getMirrorState(mod) {
    const active = mod._activeSide === 'right' ? 'right' : 'left';
    const result = mod._result || (typeof mod._computeResult === 'function' ? mod._computeResult() : null) || {};
    const delta = num(result.delta);
    const warning = mod._result && mod._result.warning ? mod._result.warning : '';
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: `Ngăn đang chọn: ${active === 'left' ? 'Trái (OS)' : 'Phải (OD)'}`,
      summary: warning || `OS ${num(mod._sLeft)}% · OD ${num(mod._sRight)}% · Chênh lệch ${delta}%`,
      metrics: [
        metric('Ngăn đang chọn', active === 'left' ? 'Trái (OS)' : 'Phải (OD)'),
        metric('Phát OS (ngăn trái)', `${num(mod._sLeft)}%`),
        metric('Phát OD (ngăn phải)', `${num(mod._sRight)}%`),
        metric('Cảm nhận OD', `${num(result.od)}%`),
        metric('Cảm nhận OS', `${num(result.os)}%`),
        metric('Chênh lệch Δ', `${delta}%`),
        metric('Mắt xỉn hơn', result.weaker || '—'),
        metric('Khoảng cách 2 ô', `${num(mod._gap)}px`),
      ],
      choices: [
        { id: 'left', label: 'Ngăn trái (OS)', active: active === 'left', action: 'set_side', value: 'left' },
        { id: 'right', label: 'Ngăn phải (OD)', active: active === 'right', action: 'set_side', value: 'right' },
      ],
      actions: [
        action('pct_minus5', '▼ −5%', { tone: 'secondary' }),
        action('pct_plus5', '▲ +5%', { tone: 'secondary' }),
        action('pct_minus1', '−1%', { tone: 'secondary' }),
        action('pct_plus1', '+1%', { tone: 'secondary' }),
        action('gap_minus', 'Thu hẹp vách −10px', { tone: 'secondary' }),
        action('gap_plus', 'Mở vách +10px', { tone: 'secondary' }),
        action('reset', '↺ Đặt lại 100%', { tone: 'danger' }),
      ],
      save: saveInfo(true, !mod._saved, mod._saved, 'Lưu kết quả vào bệnh án'),
      note: 'Giảm mức phát của bên nhìn đỏ tươi hơn cho đến khi 2 bên bằng nhau.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const active = mod._activeSide === 'right' ? 'right' : 'left';
    const applyDelta = (delta) => {
      if (active === 'left') mod._sLeft = clamp(num(mod._sLeft, 100) + delta, 0, 100);
      else mod._sRight = clamp(num(mod._sRight, 100) + delta, 0, 100);
      mod._saved = false;
      mod._saveAttempted = false;
      if (typeof mod._updateAll === 'function') mod._updateAll();
    };
    if (type === T.PREV || type === T.NEXT) {
      applyDelta(type === T.NEXT ? 5 : -5);
      return ok(`${active === 'left' ? 'OS' : 'OD'} ${active === 'left' ? mod._sLeft : mod._sRight}%`);
    }
    if (type === T.SHUFFLE) {
      mod._activeSide = active === 'left' ? 'right' : 'left';
      if (typeof document !== 'undefined') {
        document.querySelectorAll('.rds-side').forEach((el) => {
          el.classList.toggle('active', el.dataset.side === mod._activeSide);
        });
      }
      if (typeof mod._updateAll === 'function') mod._updateAll();
      return ok(`Ngăn ${mod._activeSide === 'left' ? 'trái' : 'phải'}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_side') {
        const side = String(payloadValue(payload)) === 'right' ? 'right' : 'left';
        mod._activeSide = side;
        if (typeof document !== 'undefined') {
          document.querySelectorAll('.rds-side').forEach((el) => {
            el.classList.toggle('active', el.dataset.side === side);
          });
        }
        if (typeof mod._updateAll === 'function') mod._updateAll();
        return ok(`Ngăn ${side === 'left' ? 'trái' : 'phải'}`);
      }
      const stepMap = {
        pct_minus5: -5, pct_plus5: 5, pct_minus1: -1, pct_plus1: 1,
      };
      if (Object.prototype.hasOwnProperty.call(stepMap, name)) {
        applyDelta(stepMap[name]);
        return ok(`${active === 'left' ? 'OS' : 'OD'} ${active === 'left' ? mod._sLeft : mod._sRight}%`);
      }
      if (name === 'gap_minus' || name === 'gap_plus') {
        mod._gap = clamp(num(mod._gap, 140) + (name === 'gap_plus' ? 10 : -10), 40, 320);
        mod._saved = false;
        if (typeof mod._updateAll === 'function') mod._updateAll();
        return ok(`Khoảng cách ${mod._gap}px`);
      }
      if (name === 'reset') {
        mod._sLeft = 100;
        mod._sRight = 100;
        mod._saved = false;
        mod._saveAttempted = false;
        if (typeof mod._updateAll === 'function') mod._updateAll();
        return ok('Đã đặt lại 100%');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả Red Desaturation') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  13) neuro-okn
// ================================================================
const OKN_MODES = [
  ['infant', 'Nhũ nhi'], ['asymmetry', 'Bất đối xứng'], ['malingering', 'Vờ mù'],
  ['cogan', 'Cogan / COMA'], ['parinaud', 'Parinaud'],
];
const OKN_OUTCOMES = {
  infant: [
    'Có OKN — thị lực quy đổi đạt mức đã chọn',
    'Không có OKN — giảm/mất thị lực tương ứng',
    'OKN không đều/không đối xứng — cần đánh giá thêm',
  ],
  asymmetry: [
    'Đối xứng 2 chiều (Bình thường)',
    'Giảm/Mất chiều Mũi → Thái dương (Dương tính bất đối xứng Nasotemporal — gợi ý Lác trong bẩm sinh / Nhược thị sớm)',
  ],
  malingering: [
    'Có phản xạ OKN (+) — đường dẫn truyền V1 còn nguyên vẹn (gợi ý giảm thị lực chức năng / vờ mù)',
    'Không có phản xạ OKN (−)',
  ],
  cogan: [
    'Đối xứng 2 bên',
    'Giảm OKN khi sọc chạy sang Phải (gợi ý tổn thương thùy đỉnh Phải — Cogan +)',
    'Giảm OKN khi sọc chạy sang Trái (gợi ý tổn thương thùy đỉnh Trái — Cogan +)',
    'Mất pha nhanh, mắt kẹt ở góc hốc mắt (gợi ý COMA)',
  ],
  parinaud: [
    'Có rung giật quy tụ – rút nhãn cầu (Parinaud +)',
    'Không có dấu hiệu Parinaud',
  ],
};
const OKN_DIRS = {
  LTR: 'Trái → Phải', RTL: 'Phải → Trái', UP: 'Dưới → Lên', DOWN: 'Trên → Xuống',
};

function oknAcuityText(cpd) {
  const fs = clamp(num(cpd, 0.5), 0.5, 40);
  const mar = 30 / fs;
  const ft = Math.round(20 * mar);
  const m6 = Math.round(6 * mar);
  return `≈ 20/${ft} (6/${m6} · LogMAR ${Math.log10(mar).toFixed(2)})`;
}
function oknDirectionLabel(mod, dir) {
  if (mod._mode === 'asymmetry' && (mod._eye === 'OD' || mod._eye === 'OS')) {
    if (dir === 'RTL') return mod._eye === 'OD' ? 'Thái dương → Mũi (T→N)' : 'Mũi → Thái dương (N→T)';
    if (dir === 'LTR') return mod._eye === 'OD' ? 'Mũi → Thái dương (N→T)' : 'Thái dương → Mũi (T→N)';
  }
  return OKN_DIRS[dir] || dir;
}

const oknAdapter = {
  getMirrorState(mod) {
    const renderer = mod._renderer;
    const phase = renderer ? (renderer.paused ? 'paused' : 'running') : 'setup';
    const eye = mod._eye || 'OU';
    const cpd = num(mod._cpd, 1.5);
    const vel = num(mod._velocity, 4);
    const ft = cpd * vel;
    const mode = mod._mode || 'infant';
    const dirKey = renderer && renderer._currentDirKey ? renderer._currentDirKey : (mod._direction || 'LTR');
    const metrics = [
      metric('Chế độ', (OKN_MODES.find(([k]) => k === mode) || [mode, mode])[1]),
      metric('Mắt', eye),
      metric('Tần số f_s', `${cpd.toFixed(1)} cpd`),
      metric('Vận tốc góc', `${vel.toFixed(1)} °/s`),
      metric('Tần số f_t', `${ft.toFixed(1)} Hz`),
      metric('Thị lực quy đổi', oknAcuityText(cpd)),
      metric('Chiều kích thích', oknDirectionLabel(mod, dirKey)),
      metric('Khoảng cách', `${num(mod._distanceCm, 50)} cm`),
      metric('Kết luận', mod._outcome || 'Chưa chọn'),
    ];
    const actions = [];
    actions.push(action('start', '▶ Bắt đầu OKN Test', {
      disabled: phase === 'running' || phase === 'paused', tone: 'primary',
    }));
    if (renderer) {
      actions.push(action('pause_resume', renderer.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng', { tone: 'secondary' }));
      actions.push(action('stop', '■ Dừng', { tone: 'danger' }));
    }
    actions.push(action('cpd_minus', '− 0.5 cpd', { tone: 'secondary' }));
    actions.push(action('cpd_plus', '+ 0.5 cpd', { tone: 'secondary' }));
    actions.push(action('vel_minus', '− 0.5 °/s', { tone: 'secondary' }));
    actions.push(action('vel_plus', '+ 0.5 °/s', { tone: 'secondary' }));
    if (mode === 'asymmetry') {
      actions.push(action('set_anat', `↔ ${mod._anatomicalDir === 'TN' ? 'N→T' : 'T→N'}`, {
        value: mod._anatomicalDir === 'TN' ? 'NT' : 'TN', tone: 'secondary',
      }));
    }
    ['LTR', 'RTL', 'UP', 'DOWN'].forEach((d) => {
      if (mode === 'asymmetry' && d !== 'LTR' && d !== 'RTL') return;
      actions.push(action('set_dir', `Chiều: ${OKN_DIRS[d]}`, { value: d, tone: 'secondary' }));
    });
    (OKN_OUTCOMES[mode] || []).forEach((label, i) => {
      actions.push(action('set_outcome', label, {
        value: label, active: mod._outcome === label, tone: mod._outcome === label ? 'success' : 'secondary',
      }));
    });
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase,
      summary: `Chế độ ${(OKN_MODES.find(([k]) => k === mode) || [mode, mode])[1]} · ${cpd.toFixed(1)} cpd · ${vel.toFixed(1)} °/s · ${ft.toFixed(1)} Hz`,
      metrics,
      eyes: mode === 'asymmetry' ? ['OD', 'OS'] : ['OD', 'OS', 'OU'],
      eye,
      choices: OKN_MODES.map(([id, label]) => ({
        id, label, active: mode === id, action: 'set_mode', value: id,
      })),
      actions,
      save: saveInfo(true, !mod._saved, mod._saved, 'Lưu kết quả OKN'),
      note: '⚠️ Bắt đầu OKN phải xác nhận cảnh báo động kinh nhạy sáng trên điện thoại (không bỏ qua).',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const renderer = mod._renderer;
    const mode = mod._mode || 'infant';
    const applyLive = () => {
      if (renderer && typeof renderer.setParams === 'function') {
        renderer.setParams({
          cpd: mod._cpd,
          angVel: mod._velocity,
          direction: mod._direction,
        });
      }
    };
    if (type === T.SET_EYE) {
      let eye = ['OD', 'OS', 'OU'].includes(payload.eye) ? payload.eye : null;
      if (!eye) return fail('Mắt không hợp lệ');
      if (mode === 'asymmetry' && eye === 'OU') eye = 'OD';
      if (renderer) mod._stopOKN();
      mod._eye = eye;
      if (mode === 'asymmetry' && typeof mod._setAnatomicalDirection === 'function') {
        mod._setAnatomicalDirection(mod._anatomicalDir || 'TN');
      }
      setControlValue(typeof document !== 'undefined' ? document.getElementById('oknx-eye') : null, eye);
      mod._saved = false;
      mod._saveAttempted = false;
      if (typeof mod._refreshControls === 'function') mod._refreshControls();
      if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      const value = String(payloadValue(payload));
      if (name === 'set_mode') {
        if (!OKN_MODES.some(([k]) => k === value)) return fail('Chế độ không hợp lệ');
        if (renderer) mod._stopRenderer();
        mod._applyModeDefaults(value, true);
        return ok(`Chế độ ${value}`);
      }
      if (name === 'start') {
        if (payload.confirmed !== true) {
          return fail('Cần xác nhận cảnh báo động kinh nhạy sáng trước khi bắt đầu OKN');
        }
        if (renderer) return fail('OKN đang chạy');
        mod._startOKN();
        return ok('Đã bắt đầu kích thích OKN');
      }
      if (name === 'pause_resume' || name === 'pause') {
        if (!renderer) return fail('OKN chưa chạy');
        renderer.togglePause();
        if (typeof mod._updateLiveControls === 'function') mod._updateLiveControls();
        return ok(renderer.paused ? 'Đã tạm dừng' : 'Đã tiếp tục');
      }
      if (name === 'stop') {
        if (!renderer) return fail('OKN chưa chạy');
        mod._stopOKN();
        return ok('Đã dừng OKN');
      }
      if (name === 'cpd_minus' || name === 'cpd_plus') {
        const delta = name === 'cpd_plus' ? 0.5 : -0.5;
        mod._cpd = clamp(num(mod._cpd, 1.5) + delta, 0.5, 40);
        if (mod._autoLock) mod._velocity = clamp(6 / mod._cpd, 0.3, 20);
        if (renderer) { try { renderer.setParams({ cpd: mod._cpd }); } catch (e) { /* ignore */ } }
        if (typeof mod._refreshControls === 'function') mod._refreshControls();
        if (typeof mod._updateLiveControls === 'function') mod._updateLiveControls();
        return ok(`f_s ${mod._cpd.toFixed(1)} cpd`);
      }
      if (name === 'vel_minus' || name === 'vel_plus') {
        const delta = name === 'vel_plus' ? 0.5 : -0.5;
        mod._autoLock = false;
        mod._velocity = clamp(num(mod._velocity, 4) + delta, 0.3, 20);
        if (typeof mod._clampVelocityToSafety === 'function') mod._clampVelocityToSafety();
        if (renderer) { try { renderer.setParams({ angVel: mod._velocity }); } catch (e) { /* ignore */ } }
        if (typeof mod._refreshControls === 'function') mod._refreshControls();
        if (typeof mod._updateLiveControls === 'function') mod._updateLiveControls();
        return ok(`Vận tốc ${mod._velocity.toFixed(1)} °/s`);
      }
      if (name === 'set_dir') {
        const dir = ['LTR', 'RTL', 'UP', 'DOWN'].includes(value) ? value : null;
        if (!dir) return fail('Chiều không hợp lệ');
        if (mode === 'asymmetry' && !['LTR', 'RTL'].includes(dir)) return fail('Chế độ bất đối xứng chỉ dùng ngang');
        mod._direction = dir;
        if (renderer) { try { renderer.setParams({ direction: dir }); } catch (e) { /* ignore */ } }
        if (typeof mod._refreshControls === 'function') mod._refreshControls();
        return ok(`Chiều ${OKN_DIRS[dir]}`);
      }
      if (name === 'set_anat') {
        const anat = value === 'NT' ? 'NT' : 'TN';
        mod._setAnatomicalDirection(anat);
        if (renderer) { try { renderer.setParams({ direction: mod._direction }); } catch (e) { /* ignore */ } }
        if (typeof mod._refreshControls === 'function') mod._refreshControls();
        return ok(`Chiều giải phẫu ${anat === 'TN' ? 'T→N' : 'N→T'}`);
      }
      if (name === 'set_outcome') {
        mod._outcome = value;
        mod._saved = false;
        mod._saveAttempted = false;
        setControlValue(typeof document !== 'undefined' ? document.getElementById('oknx-outcome') : null, value);
        if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
        return ok(value ? `Kết luận: ${value}` : 'Bỏ chọn kết luận');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SHUFFLE) {
      if (!renderer) return fail('OKN chưa chạy');
      renderer.togglePause();
      return ok(renderer.paused ? 'Đã tạm dừng' : 'Đã tiếp tục');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả OKN') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  14) neuro-duochrome
// ================================================================
const DUO_CHOICES = { red: 'Đỏ rõ hơn', equal: 'Đỏ – Xanh rõ bằng nhau', green: 'Xanh rõ hơn' };

const duochromeAdapter = {
  getMirrorState(mod) {
    const eye = mod._selectedEye === 'OS' ? 'OS' : 'OD';
    const selected = mod._lastChoice || null;
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: selected ? `Đã chọn: ${DUO_CHOICES[selected]}` : 'Chọn kết quả',
      summary: selected
        ? (selected === 'equal' ? 'Đã cân bằng cầu tối ưu.' : (selected === 'red' ? 'Tiêu điểm trước võng mạc (nhược chỉnh cận).' : 'Tiêu điểm sau võng mạc (nhược chỉnh viễn).'))
        : 'So sánh chữ trên nền Đỏ và nền Xanh rồi chọn 1 trong 3 kết quả.',
      metrics: [
        metric('Mắt', eye),
        metric('Kết quả', selected ? DUO_CHOICES[selected] : '—'),
        metric('Gợi ý chỉnh cầu', selected === 'red' ? 'Thêm −0.25 D' : selected === 'green' ? 'Thêm +0.25 D' : selected === 'equal' ? 'Đã cân bằng' : '—'),
        metric('Gương', mirrorEnabled() ? 'BẬT' : 'TẮT'),
      ],
      eyes: ['OD', 'OS'],
      eye,
      choices: ['red', 'equal', 'green'].map((id) => ({
        id, label: DUO_CHOICES[id], active: selected === id, action: 'set_choice', value: id,
        tone: selected === id ? 'success' : 'default',
      })),
      actions: [
        action('toggle_mirror', mirrorEnabled() ? '🪞 Gương: BẬT' : '🪞 Gương: TẮT',
          { active: mirrorEnabled(), tone: 'secondary' }),
      ],
      shuffle: { label: 'Đảo chữ' },
      save: saveInfo(true, !!selected && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'Đỏ rõ hơn → thêm −0.25 D · Xanh rõ hơn → thêm +0.25 D.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OS' ? 'OS' : (payload.eye === 'OD' ? 'OD' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      mod._selectedEye = eye;
      mod._saved = false;
      mod._saveAttempted = false;
      if (typeof mod._updateSaveUI === 'function') mod._updateSaveUI();
      return ok(`Đã đổi mắt ${eye}`);
    }
    if (type === T.SHUFFLE) {
      mod.randomize();
      return ok('Đã đảo chữ');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_mirror') return toggleMirrorResponse();
      if (name === 'set_choice' || name === 'choice' || name === 'choose') {
        const choice = String(payloadValue(payload));
        if (!DUO_CHOICES[choice]) return fail('Lựa chọn không hợp lệ');
        mod._lastChoice = choice;
        mod._saved = false;
        mod._saveAttempted = false;
        const suggestions = {
          red: '🔴 Đỏ rõ hơn → Tiêu điểm trước võng mạc (Nhược chỉnh cận / Quá chỉnh viễn). Gợi ý: thêm −0.25 D DS rồi kiểm tra lại.',
          green: '🟢 Xanh rõ hơn → Tiêu điểm sau võng mạc (Quá chỉnh cận / Nhược chỉnh viễn). Gợi ý: thêm +0.25 D DS rồi kiểm tra lại.',
          equal: '⚖️ Đỏ – Xanh rõ bằng nhau → Đã cân bằng cầu tối ưu. Có thể lưu kết quả vào bệnh án.',
        };
        if (typeof document !== 'undefined') {
          const sug = document.getElementById('duo-suggestion');
          if (sug) sug.innerHTML = `<strong>${suggestions[choice]}</strong>`;
        }
        if (typeof mod._updateSaveUI === 'function') mod._updateSaveUI();
        return ok(`Đã chọn: ${DUO_CHOICES[choice]}`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (!mod._lastChoice) return fail('Chưa chọn kết quả');
      if (mod._saved) return ok('Đã lưu');
      mod._saveResult();
      return mod._saved ? ok('Đã lưu kết quả Duochrome') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  15) schober-heterophoria
// ================================================================
function schoberPrism(mod, offsetPx) {
  try {
    if (typeof mod._calcPrismDiopter === 'function') return num(mod._calcPrismDiopter(offsetPx));
  } catch (e) { /* ignore */ }
  return 0;
}

const schoberAdapter = {
  getMirrorState(mod) {
    return buildSchoberMirrorState(mod);
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const redraw = () => { if (typeof mod._draw === 'function') mod._draw(); };
    const mode = mod._distanceMode === 'far' ? 'far' : 'near';
    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OD' ? 'OD' : (payload.eye === 'OS' ? 'OS' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      if (mod._isLocked) return fail('Đã chốt kết quả');
      const wantInverted = eye === 'OD';
      if (!!mod._isInverted !== wantInverted) {
        mod._isInverted = wantInverted;
        if (typeof mod._updateHUD === 'function') mod._updateHUD();
        redraw();
      }
      return ok(`Mắt định thị ${eye}`);
    }
    if (type === T.DPAD) {
      const dir = String(payload.dir || '');
      const count = clamp(num(payload.step, 1), 1, 20);
      if (dir === 'ok') {
        if (mod._isLocked) return fail('Đã chốt kết quả');
        if (mod._testActive) mod._endTest(true);
        else { mod._startTest(); return ok('Bắt đầu đo (ẩn HUD)'); }
        return ok('Đã chốt kết quả đo');
      }
      if (!mod._testActive) return fail('Bấm Bắt đầu đo trước');
      if (mod._isLocked) return fail('Đã chốt kết quả');
      const sign = {
        left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1],
      }[dir];
      if (!sign) return fail('Hướng không hợp lệ');
      if (typeof mod._nudge === 'function') {
        mod._nudge(sign[0], sign[1], { count });
      } else {
        mod._offsetX = num(mod._offsetX) + sign[0] * count;
        mod._offsetY = num(mod._offsetY) + sign[1] * count;
        redraw();
      }
      return ok(`Offset (${num(mod._offsetX)}, ${num(mod._offsetY)}) px`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_distance_mode' || name === 'set_dist_near' || name === 'set_dist_far') {
        if (mod._testActive) return fail('Kết thúc đo trước khi đổi cự ly');
        const raw = name === 'set_dist_near' ? 'near'
          : name === 'set_dist_far' ? 'far'
            : String(payloadValue(payload)).toLowerCase();
        const target = raw === 'near' ? 'near' : 'far';
        if (typeof mod._setDistanceMode === 'function') mod._setDistanceMode(target, { skipConfirm: true });
        else if (typeof mod._applyDistanceMode === 'function') mod._applyDistanceMode(target);
        else mod._distanceMode = target;
        return ok(`Cự ly ${target === 'far' ? 'Xa' : 'Gần'}`);
      }
      if (name === 'toggle_test') {
        if (mod._isLocked) return fail('Đã chốt kết quả');
        if (mod._testActive) { mod._endTest(false); return ok('Đã kết thúc đo'); }
        mod._startTest();
        return ok('Bắt đầu đo (ẩn HUD)');
      }
      if (name === 'flip_eye' || name === 'toggle_inv') {
        if (mod._isLocked) return fail('Đã chốt kết quả');
        mod._flipFixingEye();
        if (typeof mod._updateHUD === 'function') mod._updateHUD();
        redraw();
        return ok(`Mắt định thị ${mod._isInverted ? 'OD' : 'OS'}`);
      }
      if (name === 'reset') {
        mod._resetTest();
        return ok('Đã đặt lại tọa độ');
      }
      const moveMap = {
        move_left5: [-1, 0], move_right5: [1, 0], move_up5: [0, -1], move_down5: [0, 1],
        move_left_half: [-1, 0], move_right_half: [1, 0], move_up_half: [0, -1], move_down_half: [0, 1],
      };
      if (Object.prototype.hasOwnProperty.call(moveMap, name)) {
        if (!mod._testActive) return fail('Bấm Bắt đầu đo trước');
        if (mod._isLocked) return fail('Đã chốt kết quả');
        const [sx, sy] = moveMap[name];
        const count = mode === 'far' ? 2 : 5;
        if (typeof mod._nudge === 'function') {
          mod._nudge(sx, sy, { count });
        } else {
          mod._offsetX = num(mod._offsetX) + sx * count;
          mod._offsetY = num(mod._offsetY) + sy * count;
          redraw();
        }
        return ok(`Offset (${num(mod._offsetX)}, ${num(mod._offsetY)}) px`);
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._savedToSession) return ok('Đã lưu');
      if (mod._isLocked) {
        mod._savedToSession = !!window.__currentExam;
        if (typeof mod._updateSessionUI === 'function') mod._updateSessionUI();
        return mod._savedToSession ? ok('Đã lưu kết quả Schober') : fail('Chưa lưu được kết quả');
      }
      if (mod._testActive) mod._endTest(true);
      else mod._lockResult();
      return mod._savedToSession ? ok('Đã chốt & lưu kết quả Schober') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  16) maddox-grid — bọc ngoài, KHÔNG sửa maddox_grid_module.js
// ================================================================
function maddoxInstance(mod) {
  return mod && mod._instance ? mod._instance : null;
}
function maddoxInputValue(id) {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById(id);
  if (!el) return null;
  const v = parseFloat(el.value);
  return Number.isFinite(v) ? v : null;
}
function maddoxSetInput(id, value) {
  if (typeof document === 'undefined') return false;
  const el = document.getElementById(id);
  if (!el) return false;
  syncValueInput(el, value);
  return true;
}
function maddoxValidationOk() {
  if (typeof document === 'undefined') return false;
  const status = document.getElementById('maddox-status');
  if (!status) return false;
  return status.dataset && status.dataset.tone === 'ok';
}

const maddoxAdapter = {
  getMirrorState(mod) {
    const inst = maddoxInstance(mod);
    const far = inst ? !!inst.isFarMode : true;
    const distMm = inst ? num(inst.currentDistance, far ? 4000 : 400) : (far ? 4000 : 400);
    const short = distMm >= 1000
      ? `Xa ${Math.round(distMm / 100) / 10}m`
      : `Gần ${Math.round(distMm / 10)}cm`;
    const ipd = maddoxInputValue('maddox-ipd');
    const hdInput = maddoxInputValue('maddox-hd');
    const hnInput = maddoxInputValue('maddox-hn');
    const hd = inst && inst._hdValue !== null && inst._hdValue !== undefined ? inst._hdValue : hdInput;
    const hn = inst && inst._hnValue !== null && inst._hnValue !== undefined ? inst._hnValue : hnInput;
    const acaEl = typeof document !== 'undefined' ? document.getElementById('maddox-aca-result') : null;
    const aca = acaEl ? acaEl.textContent : '--';
    const panelHidden = inst && inst.sidebar ? !!inst.sidebar.hidden : true;
    const farVal = typeof document !== 'undefined' && document.getElementById('sel-far-dist')
      ? document.getElementById('sel-far-dist').value : '400';
    const nearVal = typeof document !== 'undefined' && document.getElementById('sel-near-dist')
      ? document.getElementById('sel-near-dist').value : '40';
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: far ? 'Chế độ Xa' : 'Chế độ Gần',
      summary: `Đang đo ${short} · IPD ${ipd != null ? ipd : '—'} mm · H_d ${hd != null ? hd : '—'}Δ · H_n ${hn != null ? hn : '—'}Δ`,
      metrics: [
        metric('Chế độ', far ? 'Xa' : 'Gần'),
        metric('Khoảng cách', short),
        metric('IPD', ipd != null ? `${ipd} mm` : '—'),
        metric('H_d xa', hd != null ? `${hd}Δ` : '—'),
        metric('H_n gần', hn != null ? `${hn}Δ` : '—'),
        metric('AC/A', aca || '--'),
        metric('Bảng Host', panelHidden ? 'Đang ẩn' : 'Hiện'),
      ],
      choices: [
        { id: 'far', label: 'Lưới Xa', active: far, action: 'set_mode', value: 'far' },
        { id: 'near', label: 'Lưới Gần', active: !far, action: 'set_mode', value: 'near' },
      ],
      actions: [
        action('far_300', 'Xa 3m', { active: far && farVal === '300', tone: 'secondary' }),
        action('far_400', 'Xa 4m', { active: far && farVal === '400', tone: 'secondary' }),
        action('far_500', 'Xa 5m', { active: far && farVal === '500', tone: 'secondary' }),
        action('far_600', 'Xa 6m', { active: far && farVal === '600', tone: 'secondary' }),
        action('near_30', 'Gần 30cm', { active: !far && nearVal === '30', tone: 'secondary' }),
        action('near_40', 'Gần 40cm', { active: !far && nearVal === '40', tone: 'secondary' }),
        action('near_50', 'Gần 50cm', { active: !far && nearVal === '50', tone: 'secondary' }),
        action('near_60', 'Gần 60cm', { active: !far && nearVal === '60', tone: 'secondary' }),
        action('ipd_minus', 'IPD −1mm', { tone: 'secondary' }),
        action('ipd_plus', 'IPD +1mm', { tone: 'secondary' }),
        action('hd_minus05', 'H_d −0.5Δ', { tone: 'secondary' }),
        action('hd_plus05', 'H_d +0.5Δ', { tone: 'secondary' }),
        action('hd_minus2', 'H_d −2Δ', { tone: 'secondary' }),
        action('hd_plus2', 'H_d +2Δ', { tone: 'secondary' }),
        action('hn_minus05', 'H_n −0.5Δ', { tone: 'secondary' }),
        action('hn_plus05', 'H_n +0.5Δ', { tone: 'secondary' }),
        action('hn_minus2', 'H_n −2Δ', { tone: 'secondary' }),
        action('hn_plus2', 'H_n +2Δ', { tone: 'secondary' }),
        action('toggle_panel', 'Hiện/Ẩn bảng Host', { active: !panelHidden, tone: 'secondary' }),
        action('calc_save', 'Tính & Lưu AC/A', { tone: 'primary' }),
      ],
      save: saveInfo(true, true, maddoxValidationOk(), 'Lưu kết quả'),
      note: 'Bọc ngoài Maddox Grid: nhập IPD/H_d/H_n rồi Tính & Lưu; kết quả AC/A hiển thị tại đây.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const inst = maddoxInstance(mod);
    if (!inst) return fail('Maddox Grid chưa sẵn sàng');
    const ensureInputs = () => {
      if (typeof document === 'undefined') return;
      ['maddox-ipd', 'maddox-hd', 'maddox-hn'].forEach((id) => {
        if (!document.getElementById(id)) return;
      });
    };
    const setMode = (far) => {
      const farBtn = typeof document !== 'undefined' ? document.getElementById('btn-mode-far') : null;
      const nearBtn = typeof document !== 'undefined' ? document.getElementById('btn-mode-near') : null;
      if (far && farBtn) farBtn.click();
      else if (!far && nearBtn) nearBtn.click();
      else {
        inst.isFarMode = !!far;
        const sel = document.getElementById(far ? 'sel-far-dist' : 'sel-near-dist');
        const val = sel ? parseInt(sel.value, 10) || (far ? 400 : 40) : (far ? 400 : 40);
        inst.currentDistance = val * 10;
        if (typeof inst._applyModeUI === 'function') inst._applyModeUI();
        if (typeof inst.render === 'function') inst.render();
      }
    };
    if (type === T.ACTION) {
      const name = actionName(payload);
      const modeMatch = /^(far|near)_(\d+)$/.exec(name);
      if (modeMatch) {
        const far = modeMatch[1] === 'far';
        const distCm = Number(modeMatch[2]);
        const selId = far ? 'sel-far-dist' : 'sel-near-dist';
        const sel = typeof document !== 'undefined' ? document.getElementById(selId) : null;
        if (sel) sel.value = String(distCm);
        setMode(far);
        return ok(`${far ? 'Xa' : 'Gần'} ${distCm}${far ? 'm' : 'cm'}`);
      }
      if (name === 'set_mode') {
        setMode(String(payloadValue(payload)) !== 'near');
        return ok(inst.isFarMode ? 'Chế độ Xa' : 'Chế độ Gần');
      }
      if (name === 'ipd_minus' || name === 'ipd_plus') {
        const cur = maddoxInputValue('maddox-ipd');
        if (cur === null) return fail('Chưa nhập IPD');
        const next = clamp(Math.round((cur + (name === 'ipd_plus' ? 1 : -1)) * 10) / 10, 40, 80);
        maddoxSetInput('maddox-ipd', next);
        return ok(`IPD ${next} mm`);
      }
      if (name.startsWith('hd_') || name.startsWith('hn_')) {
        const isHd = name.startsWith('hd_');
        const inputId = isHd ? 'maddox-hd' : 'maddox-hn';
        const raw = isHd
          ? (inst._hdValue !== null && inst._hdValue !== undefined ? inst._hdValue : maddoxInputValue(inputId))
          : (inst._hnValue !== null && inst._hnValue !== undefined ? inst._hnValue : maddoxInputValue(inputId));
        if (raw === null || !Number.isFinite(Number(raw))) return fail(`Chưa nhập ${isHd ? 'H_d' : 'H_n'}`);
        const delta = name.endsWith('2') ? 2 : 0.5;
        const sign = name.includes('_minus') ? -1 : 1;
        const next = Math.round((Number(raw) + sign * delta) * 10) / 10;
        maddoxSetInput(inputId, next);
        if (isHd) inst._hdValue = next;
        else inst._hnValue = next;
        return ok(`${isHd ? 'H_d' : 'H_n'} ${next}Δ`);
      }
      if (name === 'toggle_panel') {
        const btn = typeof document !== 'undefined' ? document.getElementById('btn-toggle-maddox-panel') : null;
        if (btn) btn.click();
        else if (inst.sidebar) inst._setPanelVisible(!!inst.sidebar.hidden);
        return ok(inst.sidebar && inst.sidebar.hidden ? 'Đã ẩn bảng Host' : 'Đã hiện bảng Host');
      }
      if (name === 'calc_save') {
        const btn = typeof document !== 'undefined' ? document.getElementById('btn-submit-maddox') : null;
        if (btn) btn.click();
        return ok('Đã tính AC/A');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      const ipd = maddoxInputValue('maddox-ipd');
      const hd = inst._hdValue !== null && inst._hdValue !== undefined ? inst._hdValue : maddoxInputValue('maddox-hd');
      const hn = inst._hnValue !== null && inst._hnValue !== undefined ? inst._hnValue : maddoxInputValue('maddox-hn');
      if (!ipd || hd === null || hn === null) return fail('Vui lòng nhập đủ IPD, H_d và H_n');
      const btn = typeof document !== 'undefined' ? document.getElementById('btn-submit-maddox') : null;
      if (btn) {
        btn.click();
        if (maddoxValidationOk()) return ok('Đã lưu kết quả Maddox Grid');
        return fail('Chưa lưu được kết quả (kiểm tra khoảng cách)');
      }
      return fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  17) dynamic-fixation
// ================================================================
function isDfxResultOpen() {
  if (typeof document === 'undefined') return false;
  return !!(document.getElementById('dfx-result-save-btn') ||
    document.querySelector('[data-test="dfx-result"]'));
}

const dynamicFixationAdapter = {
  getMirrorState(mod) {
    const resultOpen = isDfxResultOpen();
    const phase = mod._currentPhase === 1 ? 'guide'
      : mod._currentPhase === 2 ? 'active'
        : (resultOpen ? 'result' : 'grading');
    const grades = mod._csmGrades || { central: true, steady: true, maintained: true };
    const csmLabel = `C${grades.central ? '+' : '−'}S${grades.steady ? '+' : '−'}M${grades.maintained ? '+' : '−'}`;
    const iconList = mod._iconList || [];
    const iconIndex = num(mod._iconIndex);
    const icon = iconList[iconIndex];
    const iconLabel = icon && icon.id ? icon.id : `#${iconIndex + 1}`;
    const metrics = [
      metric('Phase', phase),
      metric('Icon hiện tại', iconLabel),
      metric('Âm thanh', mod._muted ? 'Tắt tiếng' : 'Bật tiếng'),
      metric('CSM', csmLabel),
    ];
    const actions = [];
    if (phase === 'guide') {
      actions.push(action('start_phase2', '▶ Bắt đầu Test', { tone: 'primary' }));
    } else if (phase === 'active') {
      actions.push(action('change_target', 'Đổi icon + bíp', { tone: 'primary' }));
      actions.push(action('toggle_mute', mod._muted ? '🔊 Bật tiếng' : '🔇 Tắt tiếng', { active: !!mod._muted, tone: 'secondary' }));
      actions.push(action('finish_grading', 'Kết thúc → Chấm CSM', { tone: 'secondary' }));
    } else if (phase === 'grading') {
      actions.push(action('toggle_c', `C Central: ${grades.central ? 'Đạt' : 'Không'}`, { active: !!grades.central, tone: 'secondary' }));
      actions.push(action('toggle_s', `S Steady: ${grades.steady ? 'Đạt' : 'Không'}`, { active: !!grades.steady, tone: 'secondary' }));
      actions.push(action('toggle_m', `M Maintained: ${grades.maintained ? 'Đạt' : 'Không'}`, { active: !!grades.maintained, tone: 'secondary' }));
    } else {
      actions.push(action('restart', '↻ Đo lại', { tone: 'secondary' }));
    }
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase,
      summary: phase === 'guide'
        ? 'Hướng dẫn: bấm Bắt đầu Test; Phase 2 chỉ có vật tiêu chuyển động.'
        : phase === 'active'
          ? `Đang định thị · Icon ${iconLabel} · ${mod._muted ? 'Tắt tiếng' : 'Có bíp'}`
          : (phase === 'grading' ? `Chấm CSM: ${csmLabel}` : `Kết quả CSM: ${csmLabel}`),
      metrics,
      actions,
      save: saveInfo(true, (phase === 'grading' || phase === 'result') && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'C · S · M tương ứng Central, Steady, Maintained. Không publish mirror trong vòng animation.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const resultOpen = isDfxResultOpen();
    const phase = mod._currentPhase === 1 ? 'guide'
      : mod._currentPhase === 2 ? 'active'
        : (resultOpen ? 'result' : 'grading');
    if (type === T.PAUSE || type === T.MUTE) {
      mod._setMuted(!mod._muted);
      return ok(mod._muted ? 'Đã tắt tiếng' : 'Đã bật tiếng');
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'start_phase2' || name === 'start') {
        if (phase !== 'guide') return fail('Đã qua Phase 1');
        mod._startPhase2();
        return ok('Bắt đầu Phase 2');
      }
      if (name === 'change_target') {
        if (phase !== 'active') return fail('Chỉ đổi vật tiêu ở Phase 2');
        mod._changeTarget();
        return ok('Đã đổi icon + bíp');
      }
      if (name === 'toggle_mute' || name === 'mute') {
        mod._setMuted(!mod._muted);
        return ok(mod._muted ? 'Đã tắt tiếng' : 'Đã bật tiếng');
      }
      if (name === 'finish_grading' || name === 'finish') {
        if (phase !== 'active') return fail('Chỉ kết thúc từ Phase 2');
        mod._startPhase3();
        return ok('Đã chuyển sang chấm CSM');
      }
      if (['toggle_c', 'toggle_s', 'toggle_m', 'toggle_central', 'toggle_steady', 'toggle_maintained'].includes(name)) {
        if (phase !== 'grading') return fail('Chỉ chấm CSM ở Phase 3');
        const map = {
          toggle_c: 'central', toggle_s: 'steady', toggle_m: 'maintained',
          toggle_central: 'central', toggle_steady: 'steady', toggle_maintained: 'maintained',
        };
        mod._toggleCSMGrade(map[name]);
        return ok(mod._csmLabel());
      }
      if (name === 'restart') {
        mod.render(0);
        return ok('Đã làm lại');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu');
      if (phase === 'grading') {
        mod._saveAndComplete();
        return mod._saved ? ok('Đã lưu kết quả Định thị') : fail('Chưa lưu được kết quả');
      }
      if (phase === 'result') {
        mod._saveFromResult();
        return mod._saved ? ok('Đã lưu kết quả Định thị') : fail('Chưa lưu được kết quả');
      }
      return fail('Chưa tới bước chấm điểm để lưu');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  18) hiding-heidi
// ================================================================
const HEIDI_LEVELS = [100, 25, 10, 5, 2.5, 1.25];
const HEIDI_POS = { q1: 'Trên trái', q2: 'Trên phải', q3: 'Dưới trái', q4: 'Dưới phải' };

const hidingHeidiAdapter = {
  getMirrorState(mod) {
    const state = mod._state || 'intro';
    const idx = clamp(num(mod._contrastIndex), 0, HEIDI_LEVELS.length - 1);
    const contrast = HEIDI_LEVELS[idx];
    const fails = num(mod._failCounts && mod._failCounts[idx]);
    const pos = HEIDI_POS[mod._facePosition] || mod._facePosition || '—';
    const threshold = mod._finalThreshold === null || mod._finalThreshold === undefined
      ? '—' : (typeof mod._finalThreshold === 'string' ? mod._finalThreshold : `${mod._finalThreshold}%`);
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase: state === 'test' ? 'Đang đo' : (state === 'result' ? 'Kết quả' : 'Chờ bắt đầu'),
      summary: state === 'test'
        ? `Tương phản ${contrast}% · Vị trí ${pos} · Sai tại mức ${fails}/2`
        : (state === 'result' ? `Ngưỡng độ nhạy tương phản: ${threshold}` : 'Đo độ nhạy tương phản bằng quan sát ưu thế (Heidi).'),
      metrics: [
        metric('Trạng thái', state),
        metric('Mức tương phản', state === 'test' ? `${contrast}%` : '—'),
        metric('Vị trí góc mặt', state === 'test' ? pos : '—'),
        metric('Sai tại mức', state === 'test' ? `${fails}/2` : '—'),
        metric('Ngưỡng cuối', state === 'result' ? threshold : '—'),
      ],
      actions: state === 'test' ? [
        action('correct', '✓ Đúng (giảm tương phản)', { tone: 'success' }),
        action('incorrect', '✗ Sai (tăng tương phản)', { tone: 'danger' }),
      ] : (state === 'result' ? [
        action('restart', '↻ Làm lại', { tone: 'secondary' }),
      ] : [
        action('start', '▶ Bắt đầu đo', { tone: 'primary' }),
      ]),
      save: saveInfo(true, state === 'result' && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'Trẻ nhìn thấy mặt Heidi ở góc nào → Đúng giảm tương phản, Sai tăng tương phản · Lưu sau khi có ngưỡng cuối.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const state = mod._state || 'intro';
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'start') {
        if (state === 'test') return fail('Đang đo');
        if (typeof mod._restart === 'function') mod._restart();
        else mod.render(0);
        return ok('Bắt đầu đo Heidi');
      }
      if (name === 'correct') {
        if (state !== 'test') return fail('Chưa ở vùng đo');
        mod._handleCorrect();
        return ok('Đã ghi Đúng');
      }
      if (name === 'incorrect' || name === 'wrong') {
        if (state !== 'test') return fail('Chưa ở vùng đo');
        mod._handleIncorrect();
        return ok('Đã ghi Sai');
      }
      if (name === 'restart') {
        mod._restart();
        return ok('Đã làm lại');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.DPAD) {
      const dir = String(payload.dir || '');
      if (state !== 'test') return fail('Chưa ở vùng đo');
      if (dir === 'ok' || dir === 'right') { mod._handleCorrect(); return ok('Đã ghi Đúng'); }
      if (dir === 'left' || dir === 'down') { mod._handleIncorrect(); return ok('Đã ghi Sai'); }
      return fail('Hướng không hợp lệ');
    }
    if (type === T.SHUFFLE) {
      if (state !== 'test') return fail('Chưa ở vùng đo');
      mod._handleCorrect();
      return ok('Đã ghi Đúng');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (state !== 'result') return fail('Chưa có kết quả để lưu');
      if (mod._saved) return ok('Đã lưu');
      mod._saveAndExit();
      return mod._saved ? ok('Đã lưu kết quả Heidi') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  19-23) Nhóm Auto (5 bài)
// ================================================================
function fmtDecimal(val) {
  if (val === null || val === undefined) return 'N/A';
  if (typeof val === 'string') return val;
  const decimal = Math.pow(10, -Number(val));
  const fraction = Math.round(decimal * 10);
  return `${decimal.toFixed(1)} (${fraction}/10)`;
}
function fmtLogCS(val) {
  if (val === null || val === undefined) return 'N/A';
  const n = parseFloat(val);
  if (!Number.isFinite(n)) return String(val);
  const pct = (Math.pow(10, -n) * 100).toFixed(1);
  return `${n.toFixed(2)} LogCS (~ ${pct}%)`;
}
function fmtLogmarRaw(val) {
  if (val === null || val === undefined) return 'N/A';
  if (typeof val === 'string') return val;
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(2) : 'N/A';
}

function autoPhaseOf(state) {
  const s = String(state || 'intro');
  if (s === 'intro') return 'intro';
  if (s.startsWith('prep')) return 'prep';
  if (s.startsWith('test')) return 'test';
  return 'done';
}
function autoMistakesAt(mod, level) {
  if (!mod._mistakesMap || level === null || level === undefined) return 0;
  const key = typeof level === 'number' ? level.toFixed(2) : String(level);
  return num(mod._mistakesMap[key]);
}

function makeAutoAdapter(cfg) {
  const adapter = {
    getMirrorState(mod) {
      const state = mod._state || 'intro';
      const phase = autoPhaseOf(state);
      const eye = mod._currentEye === 'OS' ? 'OS' : 'OD';
      const isContrast = cfg.kind === 'contrast';
      const levelVal = isContrast ? mod._currentLogCS : mod._currentLogmar;
      const doneMetrics = cfg.doneMetrics ? cfg.doneMetrics(mod) : [];
      const metrics = [
        metric('Phase', phase),
        metric('Mắt', eye),
      ];
      if (cfg.kind === 'bcva') metrics.push(metric('Vòng đo', `Phase ${num(mod._phase, 1)}`));
      if (phase === 'test' || phase === 'prep' || phase === 'done') {
        metrics.push(metric(isContrast ? 'LogCS' : 'LogMAR', isContrast
          ? Number(levelVal || 0).toFixed(2)
          : Number(levelVal || 0).toFixed(2)));
        metrics.push(metric('Lỗi tại mức', autoMistakesAt(mod, isContrast ? Number(levelVal || 0) : Number(levelVal || 0))));
      }
      doneMetrics.forEach((m) => metrics.push(m));
      let summary = '';
      if (phase === 'intro') summary = 'Chưa bắt đầu — bấm Bắt đầu (hoặc OK trên D-Pad).';
      else if (phase === 'prep') summary = `Chuẩn bị đo mắt ${eye} — che mắt còn lại rồi bấm Bắt đầu đo.`;
      else if (phase === 'test') {
        summary = `Đang đo mắt ${eye} · ${isContrast ? 'LogCS' : 'LogMAR'} ${Number(levelVal || 0).toFixed(2)} · `
          + (cfg.kind === 'bcva' ? `Phase ${num(mod._phase, 1)}` : 'Chọn hướng chữ E');
        if (cfg.kind === 'bcva') summary = `Đang đo mắt ${eye} · Phase ${num(mod._phase, 1)} · LogMAR ${Number(levelVal || 0).toFixed(2)}`;
      } else summary = cfg.doneSummary ? cfg.doneSummary(mod) : 'Hoàn thành — lưu hoặc làm lại.';

      const actions = [];
      if (phase === 'intro') actions.push(action('start', '▶ Bắt đầu', { tone: 'primary' }));
      else if (phase === 'prep') actions.push(action('start_test', '▶ Bắt đầu đo', { tone: 'primary' }));
      else if (phase === 'test') {
        if (cfg.kind === 'contrast') {
          actions.push(action('blank', 'Không thấy', { tone: 'secondary' }));
        }
      } else if (phase === 'done') {
        actions.push(action('restart', '↻ Làm lại', { tone: 'secondary' }));
      }
      return {
        view: 'generic', testId: mod.id, label: mod.label,
        phase,
        summary,
        metrics,
        dpad: { mode: 'arrows', okLabel: phase === 'intro' || phase === 'prep' ? 'Bắt đầu' : 'OK' },
        actions,
        save: saveInfo(true, phase === 'done' && !mod._saved, mod._saved, 'Lưu kết quả'),
        note: cfg.note || 'D-Pad 4 hướng trả lời hướng chữ E; OK để bắt đầu.',
      };
    },
    handleCommand(mod, cmd) {
      const type = cmd && cmd.type;
      const payload = (cmd && cmd.payload) || {};
      const state = mod._state || 'intro';
      const phase = autoPhaseOf(state);
      const startFromIntro = () => {
        if (typeof mod._renderPrepScreen === 'function') mod._renderPrepScreen('OD');
        else if (typeof mod._startTest === 'function') mod._startTest();
      };
      const startFromPrep = () => { if (typeof mod._startTest === 'function') mod._startTest(); };
      if (type === T.DPAD) {
        const dir = String(payload.dir || '');
        if (dir === 'ok') {
          if (phase === 'intro') { startFromIntro(); return ok('Chuẩn bị đo mắt OD'); }
          if (phase === 'prep') { startFromPrep(); return ok('Bắt đầu đo'); }
          return fail('Không dùng OK khi đang đo');
        }
        if (!['up', 'down', 'left', 'right'].includes(dir)) return fail('Hướng không hợp lệ');
        if (phase !== 'test') return fail('Chỉ trả lời hướng khi đang đo');
        const correct = mod._orientation === dir;
        mod._handleResponse(correct);
        return ok(correct ? 'Đúng hướng' : 'Sai hướng');
      }
      if (type === T.ACTION) {
        const name = actionName(payload);
        if (name === 'start') {
          if (phase !== 'intro') return fail('Đã qua màn giới thiệu');
          startFromIntro();
          return ok('Chuẩn bị đo mắt OD');
        }
        if (name === 'start_test') {
          if (phase !== 'prep') return fail('Chưa ở màn chuẩn bị');
          startFromPrep();
          return ok('Bắt đầu đo');
        }
        if (name === 'blank') {
          if (cfg.kind !== 'contrast') return fail('Chỉ bài Contrast E có nút Không thấy');
          if (phase !== 'test') return fail('Chỉ trả lời khi đang đo');
          mod._handleResponse(false);
          return ok('Đã trả lời Không thấy');
        }
        if (name === 'restart') {
          mod.render(0);
          return ok('Đã làm lại');
        }
        return fail('Hành động không hỗ trợ');
      }
      if (type === T.SHUFFLE) {
        if (phase !== 'test') return fail('Chỉ đổi hướng khi đang đo');
        mod._handleResponse(false);
        return ok('Đã trả lời Sai');
      }
      if (type === T.SAVE) {
        const noSession = requireSaveSession();
        if (noSession) return noSession;
        if (phase !== 'done') return fail('Chỉ lưu ở màn kết quả');
        if (mod._saved) return ok('Đã lưu');
        mod._saveResults();
        return mod._saved ? ok('Đã lưu kết quả') : fail('Chưa lưu được kết quả');
      }
      return fail('Lệnh không hỗ trợ');
    },
  };
  return adapter;
}

const autoDistanceVaAdapter = makeAutoAdapter({
  kind: 'va',
  doneMetrics(mod) {
    return [
      metric('Kết quả OD', fmtDecimal(mod._results && mod._results.OD)),
      metric('Kết quả OS', fmtDecimal(mod._results && mod._results.OS)),
    ];
  },
  doneSummary(mod) {
    return `OD ${fmtDecimal(mod._results && mod._results.OD)} · OS ${fmtDecimal(mod._results && mod._results.OS)}`;
  },
  note: 'Auto Distance VA: D-Pad 4 hướng trả lời hướng chữ E; OK bắt đầu.',
});

const autoNearVaAdapter = makeAutoAdapter({
  kind: 'va',
  doneMetrics(mod) {
    return [
      metric('Kết quả OD', fmtDecimal(mod._results && mod._results.OD)),
      metric('Kết quả OS', fmtDecimal(mod._results && mod._results.OS)),
    ];
  },
  doneSummary(mod) {
    return `OD ${fmtDecimal(mod._results && mod._results.OD)} · OS ${fmtDecimal(mod._results && mod._results.OS)}`;
  },
  note: 'Auto Near VA (40 cm): D-Pad 4 hướng trả lời hướng chữ E; OK bắt đầu.',
});

const autoBcvaCrowdingAdapter = makeAutoAdapter({
  kind: 'bcva',
  doneMetrics(mod) {
    const eyeLine = (eye) => {
      const r = mod._results && mod._results[eye];
      if (!r) return 'N/A';
      return `P1 ${fmtLogmarRaw(r.p1)} · P2 ${fmtLogmarRaw(r.p2)} · Crowding ${r.crowding || 'N/A'}`;
    };
    return [
      metric('Kết quả OD', eyeLine('OD')),
      metric('Kết quả OS', eyeLine('OS')),
    ];
  },
  doneSummary(mod) {
    const line = (eye) => {
      const r = mod._results && mod._results[eye];
      if (!r) return 'N/A';
      return `P1 ${fmtLogmarRaw(r.p1)} / P2 ${fmtLogmarRaw(r.p2)} (${r.crowding || 'N/A'})`;
    };
    return `OD ${line('OD')} · OS ${line('OS')}`;
  },
  note: 'Auto BCVA Crowding: Phase 1 (không crowding) → Phase 2 (crowding). D-Pad trả lời hướng chữ E.',
});

const autoContrastEAdapter = makeAutoAdapter({
  kind: 'contrast',
  doneMetrics(mod) {
    return [
      metric('Kết quả OD', fmtLogCS(mod._results && mod._results.OD)),
      metric('Kết quả OS', fmtLogCS(mod._results && mod._results.OS)),
    ];
  },
  doneSummary(mod) {
    return `OD ${fmtLogCS(mod._results && mod._results.OD)} · OS ${fmtLogCS(mod._results && mod._results.OS)}`;
  },
  note: 'Auto Contrast E: D-Pad 4 hướng trả lời hướng chữ E · nút "Không thấy" (blank).',
});

const autoStereoRandomDotAdapter = {
  getMirrorState(mod) {
    const state = mod._state || 'intro';
    const phase = state === 'test' ? 'test' : (state === 'done' ? 'done' : 'intro');
    const arcsecs = [800, 600, 400, 200, 100, 60, 40];
    const idx = clamp(num(mod._currentIndex), 0, arcsecs.length - 1);
    const arcsec = arcsecs[idx];
    const shapes = ['Tròn', 'Vuông', 'Tam giác'];
    const shapeName = shapes[num(mod._shapeType) % shapes.length];
    const wrong = num(mod._mistakesMap && mod._mistakesMap[idx]);
    const resultText = mod._resultText || '—';
    const summary = phase === 'test'
      ? `Mức ${arcsec} arcsec · Hình ${shapeName} · Sai ${wrong}/3 · Bước ${idx + 1}/${arcsecs.length}`
      : (phase === 'done' ? `Kết quả: ${resultText}` : 'Đeo kính đỏ mắt phải, xanh mắt trái rồi bắt đầu.');
    return {
      view: 'generic', testId: mod.id, label: mod.label,
      phase,
      summary,
      metrics: [
        metric('Phase', phase),
        metric('Mức hiện tại', phase === 'test' ? `${arcsec} arcsec` : '—'),
        metric('Hình', phase === 'test' ? shapeName : '—'),
        metric('Sai tại mức', phase === 'test' ? `${wrong}/3` : '—'),
        metric('Bước', phase === 'test' ? `${idx + 1}/${arcsecs.length}` : '—'),
        metric('Kết quả cuối', phase === 'done' ? resultText : '—'),
      ],
      actions: phase === 'intro'
        ? [action('start', '▶ Bắt đầu', { tone: 'primary' })]
        : (phase === 'test'
          ? [
            action('correct', '✓ Đúng / thấy hình nổi', { tone: 'success' }),
            action('skip', '↷ Bỏ qua (bác sĩ nhập hộ)', { tone: 'secondary' }),
          ]
          : [action('restart', '↻ Làm lại', { tone: 'secondary' })]),
      save: saveInfo(true, phase === 'done' && !mod._saved, mod._saved, 'Lưu kết quả'),
      note: 'Trong bài: bấm Đúng khi trẻ chỉ đúng hình nổi, hoặc Bỏ qua để tính là lượt không đạt.',
    };
  },
  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    const state = mod._state || 'intro';
    const phase = state === 'test' ? 'test' : (state === 'done' ? 'done' : 'intro');
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'start') {
        if (phase !== 'intro') return fail('Đã bắt đầu');
        mod._startTest();
        return ok('Bắt đầu Auto Stereo Random Dot');
      }
      if (name === 'correct') {
        if (phase !== 'test') return fail('Chưa ở màn đo');
        mod._handleResponse(true);
        return ok('Đã ghi Đúng');
      }
      if (name === 'skip' || name === 'incorrect') {
        if (phase !== 'test') return fail('Chưa ở màn đo');
        mod._handleResponse(false);
        return ok('Đã ghi Bỏ qua');
      }
      if (name === 'restart') {
        mod.render(0);
        return ok('Đã làm lại');
      }
      return fail('Hành động không hỗ trợ');
    }
    if (type === T.DPAD) {
      const dir = String(payload.dir || '');
      if (phase !== 'test') return fail('Chưa ở màn đo');
      if (dir === 'ok') { mod._handleResponse(true); return ok('Đã ghi Đúng'); }
      if (dir === 'left' || dir === 'down') { mod._handleResponse(false); return ok('Đã ghi Bỏ qua'); }
      if (dir === 'up' || dir === 'right') { mod._handleResponse(true); return ok('Đã ghi Đúng'); }
      return fail('Hướng không hợp lệ');
    }
    if (type === T.SHUFFLE) {
      if (phase !== 'test') return fail('Chưa ở màn đo');
      mod._handleResponse(false);
      return ok('Đã tính lượt không đạt');
    }
    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (phase !== 'done') return fail('Chỉ lưu ở màn kết quả');
      if (mod._saved) return ok('Đã lưu');
      mod._saveResults();
      return mod._saved ? ok('Đã lưu kết quả Stereo') : fail('Chưa lưu được kết quả');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  A6) emr-refraction-summary — Tóm tắt Khúc xạ & Hai mắt (Zero-PHI)
// ================================================================
function rsumModel() {
  if (typeof globalThis !== 'undefined' && globalThis.EmrRefractionModel) {
    return globalThis.EmrRefractionModel;
  }
  if (typeof window !== 'undefined' && window.EmrRefractionModel) {
    return window.EmrRefractionModel;
  }
  return null;
}

function rsumSummary(mod) {
  const m = rsumModel();
  if (!m || !mod) return null;
  const raw = (typeof mod._getSummary === 'function') ? mod._getSummary() : mod._summary;
  return m.normalizeRefractionSummary(raw);
}

function rsumTarget(mod) {
  return mod && mod._remoteCoverTarget === 'near' ? 'near' : 'far';
}

function rsumSetField(mod, path, value) {
  if (mod && typeof mod._setField === 'function') return mod._setField(path, value);
  return false;
}

function rsumRefresh(mod) {
  if (mod && typeof mod._refreshView === 'function') mod._refreshView();
}

const refractionSummaryAdapter = {
  getMirrorState(mod) {
    const m = rsumModel();
    const target = rsumTarget(mod);
    const targetLabel = target === 'near' ? 'Gần' : 'Xa';
    if (!m || !mod) {
      return {
        view: 'generic', testId: mod && mod.id ? mod.id : 'emr-refraction-summary',
        label: mod && mod.label ? mod.label : 'Tóm tắt Khúc xạ',
        phase: `Cover ${targetLabel}`,
        summary: 'Chưa sẵn sàng dữ liệu Tóm tắt Khúc xạ.',
        metrics: [],
        eyes: ['OD', 'OS'],
        choices: [],
        actions: [],
        save: saveInfo(false, false, false, 'Lưu vào EMR'),
        note: 'Chấm Cover Test Xa/Gần và Mắt chủ đạo; lưu qua EMR trên Host.',
      };
    }
    const s = rsumSummary(mod);
    const far = s.cover_test.far;
    const near = s.cover_test.near;
    const targetEntry = target === 'near' ? near : far;
    const dom = s.dominant_eye;
    const eyeCandidate = targetEntry.eye === 'OS' ? 'OS'
      : (targetEntry.eye === 'OD' ? 'OD' : (dom.eye === 'OS' ? 'OS' : 'OD'));
    const eye = mod._remoteEye === 'OS' || mod._remoteEye === 'OD' ? mod._remoteEye : eyeCandidate;
    const typeActive = (type, dir) => targetEntry.type === type && targetEntry.hDir === dir;

    return {
      view: 'generic',
      testId: mod.id,
      label: mod.label,
      phase: `Cover ${targetLabel}`,
      summary: `Cover ${targetLabel}: ${m.formatCoverTestNotation(targetEntry, target === 'near')} · ` +
        `Mắt chủ đạo: ${m.formatDominantEye(dom)}`,
      metrics: [
        metric('Chủ quan OD', m.formatRefractionCompact(s.subjective.od)),
        metric('Chủ quan OS', m.formatRefractionCompact(s.subjective.os)),
        metric('Kính cũ OD', m.formatRefractionCompact(s.habitual.od)),
        metric('Kính cũ OS', m.formatRefractionCompact(s.habitual.os)),
        metric('PD', m.formatPdHud(s.pd)),
        metric('Cover Xa', m.formatCoverTestNotation(far, false)),
        metric('Cover Gần', m.formatCoverTestNotation(near, true)),
        metric('Mắt chủ đạo', m.formatDominantEye(dom)),
      ],
      eyes: ['OD', 'OS'],
      eye,
      choices: [
        {
          id: 'OD', label: 'OD', active: dom.eye === 'OD',
          action: 'set_dominant', value: 'OD',
          tone: dom.eye === 'OD' ? 'success' : 'default',
        },
        {
          id: 'OS', label: 'OS', active: dom.eye === 'OS',
          action: 'set_dominant', value: 'OS',
          tone: dom.eye === 'OS' ? 'success' : 'default',
        },
        {
          id: 'undetermined', label: 'Không rõ', active: dom.eye === 'undetermined',
          action: 'set_dominant', value: 'undetermined',
          tone: dom.eye === 'undetermined' ? 'success' : 'default',
        },
      ],
      actions: [
        action('prefill_session', '📥 Nạp từ phiên', { tone: 'secondary' }),
        action('copy_habitual', '📋 Chép Kính cũ → Chủ quan', { tone: 'secondary' }),
        action('cover_target_far', 'Cover Xa (4 m)', { active: target === 'far', tone: 'secondary' }),
        action('cover_target_near', 'Cover Gần (40 cm)', { active: target === 'near', tone: 'secondary' }),
        action('cover_ortho', 'Ortho', { active: targetEntry.type === 'ortho', tone: 'secondary' }),
        action('cover_xp', 'XP', { active: typeActive('phoria', 'exo'), tone: 'secondary' }),
        action('cover_ep', 'EP', { active: typeActive('phoria', 'eso'), tone: 'secondary' }),
        action('cover_xt', 'X(T)/XT', {
          active: (typeActive('intermittent', 'exo') || typeActive('constant', 'exo')), tone: 'secondary',
        }),
        action('cover_et', 'E(T)/ET', {
          active: (typeActive('intermittent', 'eso') || typeActive('constant', 'eso')), tone: 'secondary',
        }),
        action('cover_prism_minus', '−2Δ', { tone: 'secondary' }),
        action('cover_prism_plus', '+2Δ', { tone: 'secondary' }),
      ],
      save: saveInfo(true, !mod._saved, mod._saved, 'Lưu vào EMR'),
      note: 'Chấm Cover Test Xa/Gần và Mắt chủ đạo; S lưu qua EMR trên Host.',
    };
  },

  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (!mod) return fail('Module Tóm tắt Khúc xạ chưa sẵn sàng');

    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu Tóm tắt Khúc xạ');
      const saved = typeof mod._saveResult === 'function' ? mod._saveResult() : false;
      return saved && mod._saved ? ok('Đã lưu Tóm tắt Khúc xạ & Hai mắt') : fail('Chưa lưu được Tóm tắt Khúc xạ');
    }

    if (type === T.SET_EYE) {
      const eye = payload.eye === 'OS' ? 'OS' : (payload.eye === 'OD' ? 'OD' : null);
      if (!eye) return fail('Mắt không hợp lệ');
      mod._remoteEye = eye;
      const s = rsumSummary(mod);
      const target = rsumTarget(mod);
      const entry = s.cover_test[target];
      if (entry.type === 'intermittent' || entry.type === 'constant') {
        rsumSetField(mod, `cover_test.${target}.eye`, eye);
      }
      if (s.dominant_eye.eye === 'not_done' || s.dominant_eye.eye === 'undetermined') {
        rsumSetField(mod, 'dominant_eye.eye', eye);
      }
      rsumRefresh(mod);
      return ok(`Đã chọn mắt ${eye}`);
    }

    if (type === T.ACTION) {
      const name = actionName(payload);
      const target = rsumTarget(mod);

      if (name === 'prefill_session' || name === 'prefill') {
        if (typeof mod._prefillFromSession !== 'function') return fail('Chưa hỗ trợ nạp từ phiên');
        const count = Number(mod._prefillFromSession()) || 0;
        return count > 0 ? ok(`Đã nạp ${count} trường từ phiên`) : fail('Không có dữ liệu mới để nạp');
      }

      if (name === 'copy_habitual' || name === 'copy_habitual_to_subjective') {
        if (typeof mod._copyHabitualToSubjective !== 'function') return fail('Chưa hỗ trợ chép Kính cũ');
        mod._copyHabitualToSubjective();
        return ok('Đã chép Kính cũ sang Khúc xạ chủ quan');
      }

      if (name === 'cover_target_far' || name === 'cover_target_near') {
        mod._remoteCoverTarget = name === 'cover_target_near' ? 'near' : 'far';
        rsumRefresh(mod);
        return ok(mod._remoteCoverTarget === 'near' ? 'Đang chấm Cover Gần — 40 cm' : 'Đang chấm Cover Xa — 4 m');
      }

      if (name === 'set_dominant' || name === 'dominant_eye' || name === 'dominant') {
        const raw = String(payloadValue(payload) || payload.eye || '').toLowerCase();
        const next = raw === 'od' ? 'OD'
          : (raw === 'os' ? 'OS'
            : ((raw === 'undetermined' || raw === 'khong_ro' || raw === 'không rõ' || raw === 'none')
              ? 'undetermined' : null));
        if (!next) return fail('Mắt chủ đạo không hợp lệ');
        rsumSetField(mod, 'dominant_eye.eye', next);
        return ok(`Mắt chủ đạo: ${next === 'undetermined' ? 'Không rõ' : next}`);
      }

      if (name === 'cover_ortho') {
        rsumSetField(mod, `cover_test.${target}.type`, 'ortho');
        return ok(`Cover ${target === 'near' ? 'Gần' : 'Xa'}: Ortho`);
      }

      if (name === 'cover_xp' || name === 'cover_ep') {
        rsumSetField(mod, `cover_test.${target}.type`, 'phoria');
        rsumSetField(mod, `cover_test.${target}.hDir`, name === 'cover_xp' ? 'exo' : 'eso');
        return ok(`Cover ${target === 'near' ? 'Gần' : 'Xa'}: ${name === 'cover_xp' ? 'XP' : 'EP'}`);
      }

      if (name === 'cover_xt' || name === 'cover_et') {
        const dir = name === 'cover_xt' ? 'exo' : 'eso';
        const s = rsumSummary(mod);
        const entry = s.cover_test[target];
        let nextType = 'intermittent';
        if (entry.hDir === dir && entry.type === 'intermittent') nextType = 'constant';
        else if (entry.hDir === dir && entry.type === 'constant') nextType = 'intermittent';
        rsumSetField(mod, `cover_test.${target}.type`, nextType);
        rsumSetField(mod, `cover_test.${target}.hDir`, dir);
        return ok(`Cover ${target === 'near' ? 'Gần' : 'Xa'}: ${nextType === 'constant' ? 'Lác hiện hằng định' : 'Lác hiện từng lúc'}`);
      }

      if (name === 'cover_prism_minus' || name === 'cover_prism_plus') {
        const s = rsumSummary(mod);
        const entry = s.cover_test[target];
        if (!entry.hDir || entry.hDir === 'none') {
          return fail('Chọn hướng ngang (XP/EP/X(T)/XT/E(T)/ET) trước khi chỉnh lăng kính');
        }
        if (typeof mod._nudgeCoverPrism === 'function') {
          mod._nudgeCoverPrism(target, 'h', name === 'cover_prism_plus' ? 2 : -2);
        }
        const updated = rsumSummary(mod).cover_test[target];
        return ok(`Lăng kính ngang ${updated.hPrism === null ? 0 : updated.hPrism}Δ`);
      }

      return fail('Hành động không hỗ trợ');
    }

    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  A2) binocular-near-assessment — CISS · NPC · NRA/PRA (Zero-PHI)
// ================================================================
function bnearModel() {
  if (typeof globalThis !== 'undefined' && globalThis.EmrBinocularNearModel) {
    return globalThis.EmrBinocularNearModel;
  }
  if (typeof window !== 'undefined' && window.EmrBinocularNearModel) {
    return window.EmrBinocularNearModel;
  }
  return null;
}

function bnearSummary(mod) {
  const m = bnearModel();
  const raw = (mod && typeof mod._getSummary === 'function') ? mod._getSummary() : (mod && mod._summary);
  if (!m) return raw || {};
  return m.normalizeBinocularNearAssessment(raw || {});
}

function bnearTab(mod) {
  const raw = String((mod && mod._tab) || 'ciss').trim().toLowerCase();
  if (raw === 'npc') return 'npc';
  if (raw === 'nra_pra' || raw === 'nrapra' || raw === 'nra-pra' || raw === 'nra/pra') return 'nra_pra';
  return 'ciss';
}

function bnearQuestionIndex(mod) {
  const n = Number(mod && mod._remoteCissQuestion);
  if (!Number.isFinite(n)) return 0;
  return clamp(Math.trunc(n), 0, 14);
}

function bnearNpcTrialIndex(mod) {
  const n = Number(mod && mod._remoteNpcTrial);
  if (!Number.isFinite(n)) return 0;
  return clamp(Math.trunc(n), 0, 2);
}

function bnearNpcField(mod) {
  return mod && mod._remoteNpcField === 'recoveryCm' ? 'recoveryCm' : 'breakCm';
}

const BNEAR_DIOPTER_FIELDS = Object.freeze([
  Object.freeze({ id: 'nra_blur', entry: 'nra', field: 'blurD', value: 'nra.blurD', label: 'NRA Blur' }),
  Object.freeze({ id: 'nra_break', entry: 'nra', field: 'breakD', value: 'nra.breakD', label: 'NRA Break' }),
  Object.freeze({ id: 'nra_recovery', entry: 'nra', field: 'recoveryD', value: 'nra.recoveryD', label: 'NRA Rec' }),
  Object.freeze({ id: 'pra_blur', entry: 'pra', field: 'blurD', value: 'pra.blurD', label: 'PRA Blur' }),
  Object.freeze({ id: 'pra_break', entry: 'pra', field: 'breakD', value: 'pra.breakD', label: 'PRA Break' }),
  Object.freeze({ id: 'pra_recovery', entry: 'pra', field: 'recoveryD', value: 'pra.recoveryD', label: 'PRA Rec' }),
]);

function bnearDiopterTarget(mod) {
  const raw = String((mod && mod._remoteNraField) || 'nra.blurD').trim();
  const byValue = BNEAR_DIOPTER_FIELDS.find((f) => f.value === raw || f.id === raw);
  if (byValue) return byValue;
  const norm = raw.replace(/\s+/g, '.').replace(/\.+/g, '.');
  const byNorm = BNEAR_DIOPTER_FIELDS.find((f) => f.value === norm);
  return byNorm || BNEAR_DIOPTER_FIELDS[0];
}

function bnearCissMetric(m, ciss) {
  const sum = m.computeCissSummary(ciss);
  if (sum.answeredCount === 0) return 'Chưa đo';
  if (!sum.complete) return `${sum.answeredCount}/15 câu`;
  return `${sum.totalScore}/60 · ≥${sum.threshold}`;
}

function bnearQuestionStatus(m, ciss, qIdx) {
  const ans = Array.isArray(ciss.answers) ? ciss.answers[qIdx] : null;
  if (ans === null || ans === undefined) return 'Chưa chọn';
  const sc = m.CISS_SCALE.find((s) => s.score === ans);
  return `${ans} · ${sc ? sc.label : ''}`.trim();
}

const binocularNearAdapter = {
  getMirrorState(mod) {
    const m = bnearModel();
    if (!m || !mod) {
      return {
        view: 'generic', testId: 'binocular-near-assessment',
        label: 'CISS · NPC · NRA/PRA', phase: 'Chưa sẵn sàng',
        summary: 'Module Khám Hai mắt & Điều tiết Gần chưa sẵn sàng.',
        metrics: [], choices: [], nav: nav('Câu trước', 'Câu sau', false, false),
        actions: [], save: saveInfo(false, false, false, 'Lưu vào EMR'),
        note: 'Chưa sẵn sàng.',
      };
    }
    const s = bnearSummary(mod);
    const tab = bnearTab(mod);
    const tabLabel = tab === 'npc' ? 'NPC' : (tab === 'nra_pra' ? 'NRA / PRA 40 cm' : 'CISS (15 câu)');
    const ciss = s.ciss;
    const npc = s.npc;
    const nraEntry = s.nra_pra.nra;
    const praEntry = s.nra_pra.pra;
    const qIdx = bnearQuestionIndex(mod);
    const trialIdx = bnearNpcTrialIndex(mod);
    const npcField = bnearNpcField(mod);
    const npcFieldLabel = npcField === 'recoveryCm' ? 'Recovery' : 'Break';
    const npcTrial = (npc.trials && npc.trials[trialIdx]) || { breakCm: null, recoveryCm: null, ttn: false };
    const target = bnearDiopterTarget(mod);
    const targetEntry = target.entry === 'pra' ? praEntry : nraEntry;
    const targetSize = s.nra_pra.targetSize || '20/30';
    const targetSet = ((Number(mod._targetIndex) || 0) % 6 + 6) % 6;

    const npcSum = m.computeNpcSummary(npc);
    const npcAvgText = npcSum.count === 0
      ? 'Chưa đo'
      : (npcSum.allTtn
        ? 'TTN'
        : `${m.formatNpcCm(npcSum.avgBreakCm)} / ${m.formatNpcCm(npcSum.avgRecoveryCm)} cm`);
    const cissText = bnearCissMetric(m, ciss);
    const qStatus = bnearQuestionStatus(m, ciss, qIdx);
    const nraText = m.formatNra(nraEntry);
    const praText = m.formatPra(praEntry);

    let summary = `CISS: ${cissText} · Câu ${qIdx + 1}/15: ${qStatus}`;
    if (tab === 'npc') summary = `NPC TB: ${npcAvgText} · Lần ${trialIdx + 1}/3 · ${npcFieldLabel}`;
    if (tab === 'nra_pra') summary = `NRA ${nraText} · PRA ${praText} · Tiêu bản ${targetSize} · Bộ ${targetSet + 1}/6`;

    const metrics = [
      metric('Tab', tabLabel),
      metric('CISS', cissText),
      metric('Câu CISS', `Câu ${qIdx + 1}/15: ${qStatus}`),
      metric('NPC TB', npcAvgText),
      metric('Lượt NPC', `Lần ${trialIdx + 1}/3 · ${npcFieldLabel}`),
      metric('NRA 40 cm', nraText),
      metric('PRA 40 cm', praText),
    ];

    let choices = [];
    if (tab === 'ciss') {
      const cur = ciss.answers[qIdx];
      choices = m.CISS_SCALE.map((sc) => ({
        id: `ciss_score_${sc.score}`,
        label: `${sc.score} · ${sc.label}`,
        active: cur === sc.score,
        action: 'ciss_score',
        value: String(sc.score),
        tone: cur === sc.score ? 'success' : 'default',
      }));
    } else if (tab === 'npc') {
      choices = [
        {
          id: 'npc_field_break', label: 'Break', active: npcField === 'breakCm',
          action: 'npc_field', value: 'breakCm',
          tone: npcField === 'breakCm' ? 'success' : 'default',
        },
        {
          id: 'npc_field_recovery', label: 'Recovery', active: npcField === 'recoveryCm',
          action: 'npc_field', value: 'recoveryCm',
          tone: npcField === 'recoveryCm' ? 'success' : 'default',
        },
        {
          id: 'npc_ttn', label: 'TTN (0 cm)', active: !!npcTrial.ttn,
          action: 'npc_ttn', value: '1',
          tone: npcTrial.ttn ? 'success' : 'default',
        },
      ];
    } else {
      choices = BNEAR_DIOPTER_FIELDS.map((f) => ({
        id: f.id,
        label: f.label,
        active: target.value === f.value,
        action: 'nrapra_field',
        value: f.value,
        tone: target.value === f.value ? 'success' : 'default',
      }));
    }

    let navInfo;
    if (tab === 'ciss') {
      navInfo = nav('Câu trước', 'Câu sau', qIdx > 0, qIdx < 14);
    } else if (tab === 'npc') {
      navInfo = nav('Lần trước', 'Lần sau', trialIdx > 0, trialIdx < 2);
    } else {
      navInfo = nav('Bộ chữ trước', 'Bộ chữ sau', true, true);
    }

    const actions = [
      action('tab_ciss', 'CISS (15 câu)', { active: tab === 'ciss', tone: 'secondary' }),
      action('tab_npc', 'NPC', { active: tab === 'npc', tone: 'secondary' }),
      action('tab_nrapra', 'NRA / PRA 40 cm', { active: tab === 'nra_pra', tone: 'secondary' }),
    ];
    if (tab === 'ciss') {
      actions.push(
        action('ciss_age_child', 'Trẻ em ≥16', { active: ciss.ageGroup === 'child', tone: 'secondary' }),
        action('ciss_age_adult', 'Người lớn ≥21', { active: ciss.ageGroup === 'adult', tone: 'secondary' })
      );
    } else if (tab === 'npc') {
      actions.push(
        action('npc_minus', '−0.5 cm', { tone: 'secondary' }),
        action('npc_plus', '+0.5 cm', { tone: 'secondary' }),
        action('npc_ttn', 'TTN', { tone: 'secondary' })
      );
    } else {
      actions.push(
        action('nrapra_minus', '−0.25 D', { tone: 'secondary' }),
        action('nrapra_plus', '+0.25 D', { tone: 'secondary' }),
        action('nrapra_blur_x', 'Không nhòe X', { active: !!targetEntry.blurAbsent, tone: 'secondary' })
      );
    }

    const hasAnyData = typeof m.hasAnyData === 'function' ? !!m.hasAnyData(s) : false;
    return {
      view: 'generic',
      testId: mod.id || 'binocular-near-assessment',
      label: mod.label || 'CISS · NPC · NRA/PRA',
      phase: tabLabel,
      summary,
      metrics,
      choices,
      nav: navInfo,
      actions,
      save: saveInfo(true, !mod._saved && hasAnyData, mod._saved, 'Lưu vào EMR'),
      note: 'Chọn tab, câu/lần/tiêu bản rồi chấm điểm hoặc chỉnh ± bước · Zero-PHI: không gửi ghi chú hay thông tin định danh.',
    };
  },

  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (!mod) return fail('Module Khám Hai mắt & Điều tiết Gần chưa sẵn sàng');

    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu Khám Hai mắt & Điều tiết Gần');
      const saved = typeof mod._saveResult === 'function' ? mod._saveResult() : false;
      return saved && mod._saved
        ? ok('Đã lưu Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)')
        : fail('Chưa lưu được Khám Hai mắt & Điều tiết Gần');
    }

    const tab = bnearTab(mod);
    if (type === T.PREV || type === T.NEXT) {
      const dir = type === T.NEXT ? 1 : -1;
      if (tab === 'ciss') {
        const next = clamp(bnearQuestionIndex(mod) + dir, 0, 14);
        mod._remoteCissQuestion = next;
        return ok(`Câu ${next + 1}/15`);
      }
      if (tab === 'npc') {
        const next = clamp(bnearNpcTrialIndex(mod) + dir, 0, 2);
        mod._remoteNpcTrial = next;
        return ok(`Lần ${next + 1}/3`);
      }
      if (typeof mod._changeTarget === 'function') mod._changeTarget(dir);
      else mod._targetIndex = (((Number(mod._targetIndex) || 0) + dir) % 6 + 6) % 6;
      const idx = (((Number(mod._targetIndex) || 0) % 6) + 6) % 6;
      return ok(`Bộ chữ ${idx + 1}/6`);
    }

    if (type === T.ACTION) {
      const name = actionName(payload);

      if (name === 'tab_ciss' || name === 'tab_npc' || name === 'tab_nrapra') {
        const nextTab = name === 'tab_npc' ? 'npc' : (name === 'tab_nrapra' ? 'nra_pra' : 'ciss');
        if (typeof mod._setTab === 'function') mod._setTab(nextTab);
        else mod._tab = nextTab;
        return ok(`Tab ${nextTab === 'npc' ? 'NPC' : (nextTab === 'nra_pra' ? 'NRA / PRA' : 'CISS')}`);
      }

      if (name === 'ciss_score') {
        if (tab !== 'ciss') return fail('Chuyển sang tab CISS trước khi chấm điểm');
        const raw = payloadValue(payload);
        const qIdx = bnearQuestionIndex(mod);
        const okSet = typeof mod._setCissScore === 'function' ? mod._setCissScore(qIdx, raw) : false;
        if (!okSet) return fail('Điểm CISS không hợp lệ');
        const m = bnearModel();
        const ciss = bnearSummary(mod).ciss;
        return ok(`Câu ${qIdx + 1}: ${m ? bnearQuestionStatus(m, ciss, qIdx) : raw}`);
      }

      if (name === 'ciss_age_child' || name === 'ciss_age_adult') {
        const group = name === 'ciss_age_adult' ? 'adult' : 'child';
        if (typeof mod._setCissAgeGroup === 'function') mod._setCissAgeGroup(group);
        else if (mod._summary && mod._summary.ciss) {
          mod._summary.ciss.ageGroup = group;
          mod._summary.ciss.threshold = group === 'adult' ? 21 : 16;
        }
        return ok(group === 'adult' ? 'CISS người lớn ≥21' : 'CISS trẻ em ≥16');
      }

      if (name === 'npc_field') {
        if (tab !== 'npc') return fail('Chuyển sang tab NPC trước khi chọn Break/Recovery');
        const raw = String(payloadValue(payload) || payload.field || '').trim();
        const field = (raw === 'recoveryCm' || raw === 'recovery') ? 'recoveryCm'
          : ((raw === 'breakCm' || raw === 'break') ? 'breakCm' : null);
        if (!field) return fail('Trường NPC không hợp lệ');
        mod._remoteNpcField = field;
        return ok(`Đang chỉnh ${field === 'recoveryCm' ? 'Recovery' : 'Break'}`);
      }

      if (name === 'npc_ttn') {
        if (tab !== 'npc') return fail('Chuyển sang tab NPC trước khi bật TTN');
        const trialIdx = bnearNpcTrialIndex(mod);
        if (typeof mod._toggleNpcTtn !== 'function') return fail('Chưa hỗ trợ TTN');
        mod._toggleNpcTtn(trialIdx);
        const trial = (bnearSummary(mod).npc.trials || [])[trialIdx];
        return ok(`Lần ${trialIdx + 1}: ${trial && trial.ttn ? 'TTN (0 cm)' : 'Bỏ TTN'}`);
      }

      if (name === 'npc_minus' || name === 'npc_plus') {
        if (tab !== 'npc') return fail('Chuyển sang tab NPC trước khi chỉnh ±0.5 cm');
        const trialIdx = bnearNpcTrialIndex(mod);
        const field = bnearNpcField(mod);
        const delta = name === 'npc_plus' ? 0.5 : -0.5;
        if (typeof mod._nudgeNpcField !== 'function') return fail('Chưa hỗ trợ chỉnh NPC');
        const changed = mod._nudgeNpcField(trialIdx, field, delta);
        if (!changed) return fail('Lượt TTN khóa 0 cm hoặc không chỉnh được');
        const trial = (bnearSummary(mod).npc.trials || [])[trialIdx] || {};
        const val = field === 'recoveryCm' ? trial.recoveryCm : trial.breakCm;
        const m = bnearModel();
        return ok(`Lần ${trialIdx + 1} ${field === 'recoveryCm' ? 'Recovery' : 'Break'} ${m ? m.formatNpcCm(val) : val} cm`);
      }

      if (name === 'nrapra_field') {
        if (tab !== 'nra_pra') return fail('Chuyển sang tab NRA / PRA trước khi chọn trường');
        const raw = String(payloadValue(payload) || payload.field || '').trim();
        const hit = BNEAR_DIOPTER_FIELDS.find((f) => f.value === raw || f.id === raw);
        if (!hit) return fail('Trường NRA/PRA không hợp lệ');
        mod._remoteNraField = hit.value;
        return ok(`Đang chỉnh ${hit.label}`);
      }

      if (name === 'nrapra_minus' || name === 'nrapra_plus') {
        if (tab !== 'nra_pra') return fail('Chuyển sang tab NRA / PRA trước khi chỉnh ±0.25 D');
        const target = bnearDiopterTarget(mod);
        const delta = name === 'nrapra_plus' ? 0.25 : -0.25;
        if (typeof mod._nudgeNraPraField !== 'function') return fail('Chưa hỗ trợ chỉnh NRA/PRA');
        const changed = mod._nudgeNraPraField(target.entry, target.field, delta);
        if (!changed) return fail('Không chỉnh được (Blur đang là Không nhòe X)');
        const s = bnearSummary(mod);
        const entry = target.entry === 'pra' ? s.nra_pra.pra : s.nra_pra.nra;
        const m = bnearModel();
        const formatted = m ? (target.entry === 'pra' ? m.formatPra(entry) : m.formatNra(entry)) : '';
        return ok(`${target.label}: ${formatted}`);
      }

      if (name === 'nrapra_blur_x') {
        if (tab !== 'nra_pra') return fail('Chuyển sang tab NRA / PRA trước khi bật Không nhòe X');
        const target = bnearDiopterTarget(mod);
        const s = bnearSummary(mod);
        const entryObj = target.entry === 'pra' ? s.nra_pra.pra : s.nra_pra.nra;
        const next = !entryObj.blurAbsent;
        const changed = typeof mod._setField === 'function'
          ? mod._setField(`nra_pra.${target.entry}.blurAbsent`, next)
          : false;
        if (!changed) return fail('Không bật/tắt được Không nhòe (X)');
        return ok(`${target.entry === 'pra' ? 'PRA' : 'NRA'} ${next ? 'Không nhòe (X)' : 'bỏ X'}`);
      }

      return fail('Hành động không hỗ trợ');
    }

    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  A4) binocular-aniseikonia-cyclotorsion — Aniseikonia & Cyclotorsion (Zero-PHI)
// ================================================================
function acModel() {
  if (typeof globalThis !== 'undefined' && globalThis.AniseikoniaCyclotorsionModel) {
    return globalThis.AniseikoniaCyclotorsionModel;
  }
  if (typeof window !== 'undefined' && window.AniseikoniaCyclotorsionModel) {
    return window.AniseikoniaCyclotorsionModel;
  }
  return null;
}

function acState(mod, m) {
  const raw = (mod && typeof mod._getState === 'function') ? mod._getState() : (mod && mod._state);
  return m ? m.normalizeAniseikoniaCyclotorsion(raw || {}) : (raw || {});
}

function acPublish() {
  try {
    if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
      window.__remotePublishMirror();
    }
  } catch (e) { /* Remote tuỳ chọn */ }
}

function acValueText(mod, tab, m) {
  const s = acState(mod, m);
  if (tab === 'cyclotorsion') {
    return `Xoay trục ${num(s.cyclotorsion && s.cyclotorsion.angleDeg).toFixed(1)}°`;
  }
  return `Aniseikonia ${num(s.aniseikonia && s.aniseikonia.valuePercent).toFixed(1)}%`;
}

const aniseikoniaCyclotorsionAdapter = {
  getMirrorState(mod) {
    const m = acModel();
    if (!m || !mod) {
      return {
        view: 'generic', testId: 'binocular-aniseikonia-cyclotorsion',
        label: 'Aniseikonia · Xoay trục', phase: 'Chưa sẵn sàng',
        summary: 'Module Aniseikonia & Xoay trục chưa sẵn sàng.',
        metrics: [], choices: [], nav: nav('Giảm 1 bước', 'Tăng 1 bước', false, false),
        actions: [], save: saveInfo(false, false, false, 'Lưu kết quả (S)'),
        note: 'Chưa sẵn sàng.',
      };
    }
    const s = acState(mod, m);
    const tab = mod._tab === 'cyclotorsion' ? 'cyclotorsion' : 'aniseikonia';
    const tabLabel = tab === 'aniseikonia' ? 'Aniseikonia (%)' : 'Xoay trục (°)';
    const mode = mod._distanceMode === 'far' ? 'far' : 'near';
    const distM = typeof mod._getDistanceM === 'function'
      ? num(mod._getDistanceM(), mode === 'far' ? 4 : 0.4)
      : (mode === 'far' ? 4 : 0.4);
    const hidden = !!mod._panelHidden;
    const an = m.describeAniseikonia(s.aniseikonia.valuePercent);
    const cy = m.describeCyclotorsion(s.cyclotorsion.testedEye, s.cyclotorsion.angleDeg);
    const st = m.getPartStatus(s);
    const summary = tab === 'aniseikonia'
      ? `${an.metricLabel} · ${an.label}`
      : `${cy.metricLabel} · ${cy.label}`;
    const currentValue = tab === 'aniseikonia'
      ? `${s.aniseikonia.valuePercent.toFixed(1)}% · ${an.label}`
      : `${s.cyclotorsion.angleDeg.toFixed(1)}° · ${cy.label}`;
    const metrics = [
      metric('Cự ly', `${mode === 'far' ? 'Xa' : 'Gần'} ${distM} m`),
      metric('Chế độ đang mở', tabLabel),
      metric('Giá trị hiện tại', currentValue),
      metric('Aniseikonia', st.aniseikonia),
      metric('Xoay trục', st.cyclotorsion),
      metric('Bảng điều khiển', hidden ? 'Đang ẩn' : 'Hiện'),
    ];
    const choices = tab === 'aniseikonia'
      ? [
        {
          id: 'tab_aniseikonia', label: 'Aniseikonia (%)', active: true,
          action: 'set_tab', value: 'aniseikonia', tone: 'success',
        },
        {
          id: 'tab_cyclotorsion', label: 'Xoay trục (°)', active: false,
          action: 'set_tab', value: 'cyclotorsion',
        },
        ...m.MERIDIANS.map((item) => ({
          id: `meridian_${item.id}`,
          label: item.shortLabel,
          active: s.aniseikonia.meridian === item.id,
          action: 'set_meridian',
          value: item.id,
          tone: s.aniseikonia.meridian === item.id ? 'success' : 'default',
        })),
      ]
      : [
        {
          id: 'tab_aniseikonia', label: 'Aniseikonia (%)', active: false,
          action: 'set_tab', value: 'aniseikonia',
        },
        {
          id: 'tab_cyclotorsion', label: 'Xoay trục (°)', active: true,
          action: 'set_tab', value: 'cyclotorsion', tone: 'success',
        },
        ...m.CYCLOTORSION_EYES.map((item) => ({
          id: `eye_${item.id}`,
          label: item.label,
          active: s.cyclotorsion.testedEye === item.id,
          action: 'set_cyclo_eye',
          value: item.id,
          tone: s.cyclotorsion.testedEye === item.id ? 'success' : 'default',
        })),
      ];
    const unit = tab === 'aniseikonia' ? '%' : '°';
    const actions = [
      action('set_dist_near', 'Gần', { active: mode === 'near', tone: 'secondary' }),
      action('set_dist_far', 'Xa', { active: mode === 'far', tone: 'secondary' }),
      action('step_minus_fast', `−2${unit}`, { tone: 'secondary' }),
      action('step_minus', `−0.5${unit}`, { tone: 'secondary' }),
      action('step_plus', `+0.5${unit}`, { tone: 'secondary' }),
      action('step_plus_fast', `+2${unit}`, { tone: 'secondary' }),
      action('toggle_hide_panel', hidden ? 'Hiện bảng' : 'Ẩn bảng', { tone: 'secondary' }),
      action('set_cyclo_layout', `Kiểu vạch: ${m.getCycloLayoutLabel(s.cyclotorsion.layout)}`, {
        active: s.cyclotorsion.layout === 'cross', tone: 'secondary',
      }),
      action('set_cyclo_axis', `Trục gốc: ${m.getCycloAxisLabel(s.cyclotorsion.axis)}`, {
        active: s.cyclotorsion.axis === 'vertical', tone: 'secondary',
      }),
      action('commit_part', 'Ghi nhận phần này', { tone: 'primary' }),
      action('reset_part', 'Đặt lại phần này', { tone: 'secondary' }),
    ];
    const hasRecorded = typeof m.hasRecordedData === 'function' ? !!m.hasRecordedData(s) : false;
    return {
      view: 'generic',
      testId: mod.id || 'binocular-aniseikonia-cyclotorsion',
      label: mod.label || 'Aniseikonia · Xoay trục',
      phase: tabLabel,
      summary,
      metrics,
      choices,
      nav: nav('Giảm 1 bước', 'Tăng 1 bước', true, true),
      actions,
      save: saveInfo(true, !mod._saved && hasRecorded, !!mod._saved, 'Lưu kết quả (S)'),
      note: 'Kính ĐỎ mắt PHẢI (OD) · XANH mắt TRÁI (OS) · Zero-PHI: không gửi thông tin định danh.',
    };
  },

  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (!mod) return fail('Module Aniseikonia & Xoay trục chưa sẵn sàng');
    const m = acModel();
    const tab = mod._tab === 'cyclotorsion' ? 'cyclotorsion' : 'aniseikonia';

    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu Aniseikonia & Xoay trục');
      const saved = typeof mod._saveResult === 'function' ? mod._saveResult() : false;
      acPublish();
      return saved && mod._saved
        ? ok('Đã lưu Aniseikonia & Xoay trục (Kính Đỏ–Xanh)')
        : fail('Chưa lưu được Aniseikonia & Xoay trục');
    }
    if (type === T.PREV || type === T.NEXT) {
      const dir = type === T.NEXT ? 1 : -1;
      if (typeof mod._step === 'function') mod._step(dir);
      acPublish();
      return ok(acValueText(mod, tab, m));
    }
    if (type === T.SHUFFLE) {
      if (typeof mod._flipReferenceEye === 'function') mod._flipReferenceEye();
      acPublish();
      if (tab === 'cyclotorsion') {
        const s = acState(mod, m);
        return ok(`Mắt xoay ${s.cyclotorsion.testedEye}`);
      }
      return ok(`Đảo OD ↔ OS (${acValueText(mod, tab, m).replace('Aniseikonia ', '')})`);
    }
    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'set_dist_near' || name === 'set_dist_far' || name === 'set_distance_mode') {
        const raw = name === 'set_dist_near' ? 'near'
          : name === 'set_dist_far' ? 'far'
            : String(payloadValue(payload)).toLowerCase();
        const mode = raw === 'far' ? 'far' : 'near';
        if (typeof mod._setDistanceMode === 'function') mod._setDistanceMode(mode, { skipConfirm: true });
        acPublish();
        return ok(`Cự ly ${mode === 'far' ? 'Xa' : 'Gần'}`);
      }
      if (name === 'set_tab') {
        const raw = String(payloadValue(payload) || payload.tab || '').trim().toLowerCase();
        if (typeof mod._setTab === 'function') mod._setTab(raw);
        acPublish();
        return ok(`Tab ${raw === 'cyclotorsion' ? 'Xoay trục (°)' : 'Aniseikonia (%)'}`);
      }
      if (name === 'set_meridian') {
        const raw = String(payloadValue(payload) || payload.meridian || '').trim();
        if (typeof mod._setMeridian === 'function') mod._setMeridian(raw);
        acPublish();
        const s = acState(mod, m);
        return ok(`Phương đo ${m ? m.getMeridianLabel(s.aniseikonia.meridian) : raw}`);
      }
      if (name === 'set_cyclo_eye' || name === 'shuffle_eye' || name === 'set_eye') {
        const raw = String(payloadValue(payload) || payload.eye || '').trim();
        if (raw && typeof mod._setCycloEye === 'function') mod._setCycloEye(raw);
        else if (typeof mod._toggleCycloEye === 'function') mod._toggleCycloEye();
        acPublish();
        const s = acState(mod, m);
        return ok(`Mắt xoay ${s.cyclotorsion.testedEye}`);
      }
      if (name === 'step_minus_fast' || name === 'step_minus' ||
          name === 'step_plus' || name === 'step_plus_fast') {
        const dir = (name === 'step_plus' || name === 'step_plus_fast') ? 1 : -1;
        const fast = name === 'step_minus_fast' || name === 'step_plus_fast';
        if (typeof mod._step === 'function') mod._step(dir, fast ? { shift: true } : {});
        acPublish();
        return ok(acValueText(mod, tab, m));
      }
      if (name === 'toggle_hide_panel') {
        if (typeof mod._togglePanelHidden === 'function') mod._togglePanelHidden();
        else if (typeof mod._setPanelHidden === 'function') mod._setPanelHidden(!mod._panelHidden);
        acPublish();
        return ok(mod._panelHidden ? 'Đã ẩn bảng điều khiển' : 'Đã hiện bảng điều khiển');
      }
      if (name === 'set_cyclo_layout') {
        const s = acState(mod, m);
        const requested = String(payloadValue(payload) || payload.layout || '').trim();
        let next = s.cyclotorsion.layout === 'cross' ? 'parallel' : 'cross';
        if (m && requested) next = m.normalizeCycloLayout(requested, next);
        if (typeof mod._setCycloLayout === 'function') mod._setCycloLayout(next);
        acPublish();
        return ok(`Kiểu vạch: ${m ? m.getCycloLayoutLabel(next) : next}`);
      }
      if (name === 'set_cyclo_axis') {
        const s = acState(mod, m);
        const requested = String(payloadValue(payload) || payload.axis || '').trim();
        let next = s.cyclotorsion.axis === 'vertical' ? 'horizontal' : 'vertical';
        if (m && requested) next = m.normalizeCycloAxis(requested, next);
        if (typeof mod._setCycloAxis === 'function') mod._setCycloAxis(next);
        acPublish();
        return ok(`Trục gốc: ${m ? m.getCycloAxisLabel(next) : next}`);
      }
      if (name === 'commit_part') {
        if (typeof mod._commitPart === 'function') mod._commitPart();
        else if (typeof mod._recordCurrentPart === 'function') mod._recordCurrentPart();
        acPublish();
        return ok(tab === 'cyclotorsion' ? 'Đã ghi nhận Xoay trục' : 'Đã ghi nhận Aniseikonia');
      }
      if (name === 'reset_part') {
        if (typeof mod._resetPart === 'function') mod._resetPart();
        else if (typeof mod._resetCurrentPart === 'function') mod._resetCurrentPart();
        acPublish();
        return ok(tab === 'cyclotorsion' ? 'Đã đặt lại Xoay trục' : 'Đã đặt lại Aniseikonia');
      }
      return fail('Hành động không hỗ trợ');
    }
    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  A5) binocular-oculomotor-dem — Vận nhãn đọc số kiểu DEM (Zero-PHI)
// ================================================================
function demModel() {
  if (typeof globalThis !== 'undefined' && globalThis.OculomotorDemModel) {
    return globalThis.OculomotorDemModel;
  }
  if (typeof window !== 'undefined' && window.OculomotorDemModel) {
    return window.OculomotorDemModel;
  }
  return null;
}

function demState(mod, m) {
  const raw = (mod && typeof mod._getState === 'function') ? mod._getState() : (mod && mod._state);
  return m ? m.normalizeDemState(raw || {}) : (raw || {});
}

function demPublish() {
  try {
    if (typeof window !== 'undefined' && typeof window.__remotePublishMirror === 'function') {
      window.__remotePublishMirror();
    }
  } catch (e) { /* Remote tuỳ chọn */ }
}

const oculomotorDemAdapter = {
  getMirrorState(mod) {
    const m = demModel();
    if (!m || !mod) {
      return {
        view: 'generic', testId: 'binocular-oculomotor-dem',
        label: 'Vận nhãn đọc số (DEM)', phase: 'Chưa sẵn sàng',
        summary: 'Module Vận nhãn đọc số kiểu DEM chưa sẵn sàng.',
        metrics: [], choices: [], nav: nav('Thẻ trước', 'Thẻ sau', false, false),
        actions: [], save: saveInfo(false, false, false, 'Lưu kết quả (S)'),
        note: 'Chưa sẵn sàng.',
      };
    }
    const s = demState(mod, m);
    const computed = m.computeDemScores(s);
    const cls = m.classifyFromComputed(s, computed);
    const cardId = m.normalizeCardId(mod._card || 'pretest');
    const cardLabel = m.getCardLabel(cardId);
    const card = cardId === 'pretest' ? null : (s.cards[cardId] || null);
    const timerRunning = !!(mod._timer && mod._timer.running);
    const cardRecorded = !!(card && card.recorded);
    const timerState = cardId === 'pretest'
      ? 'Mẫu thử'
      : (timerRunning ? 'Đang chạy' : (cardRecorded ? 'Đã chốt' : 'Sẵn sàng'));
    const errors = card ? card.errors : m.emptyErrors();
    const timerSec = timerRunning
      ? (Number(mod._timer.displaySec) || 0)
      : (card ? (Number(card.rawSec) || 0) : 0);
    const hasData = m.hasAnyData(s);
    const summary = computed.vAdj != null || computed.hAdj != null
      ? `V_adj: ${computed.vAdj != null ? computed.vAdj.toFixed(1) : '—'} s · ` +
        `H_adj: ${computed.hAdj != null ? computed.hAdj.toFixed(1) : '—'} s · ` +
        `Tỷ lệ: ${computed.ratio != null ? computed.ratio.toFixed(2) : '—'} · Lỗi: ${computed.errorsTotal}`
      : `${cardLabel} · ${timerState}`;
    const metrics = [
      metric('Cự ly', '0.4 m'),
      metric('Thẻ hiện tại', cardLabel),
      metric('Thời gian thẻ (giây)', Number(timerSec || 0).toFixed(1)),
      metric('Lỗi thẻ (S/O/A/T)', `S${errors.s} O${errors.o} A${errors.a} T${errors.t}`),
      metric('V_adj', computed.vAdj != null ? `${computed.vAdj.toFixed(1)} s` : '—'),
      metric('H_adj', computed.hAdj != null ? `${computed.hAdj.toFixed(1)} s` : '—'),
      metric('Tỷ lệ H/V', computed.ratio != null ? computed.ratio.toFixed(2) : '—'),
      metric('Phân loại tham chiếu', cls.label),
      metric('Mã bộ số', `#${s.seed}`),
    ];
    const choices = ['pretest', 'a', 'b', 'c'].map((id) => ({
      id: `card_${id}`,
      label: m.getCardLabel(id),
      active: cardId === id,
      action: 'set_card',
      value: id,
      tone: cardId === id ? 'success' : 'default',
    }));
    const hidden = !!mod._panelHidden;
    const actions = [
      action('toggle_timer', timerRunning ? '⏹ Dừng & Chốt' : '▶ Bắt đầu', {
        tone: timerRunning ? 'danger' : 'primary',
      }),
      action('err_s', '+Sai (S)', { tone: 'secondary' }),
      action('err_o', '+Sót (O)', { tone: 'secondary' }),
      action('err_a', '+Thêm (A)', { tone: 'secondary' }),
      action('err_t', '+Đảo (T)', { tone: 'secondary' }),
      action('undo_err', '↩ Hoàn tác lỗi', { tone: 'secondary' }),
      action('toggle_hide_panel', hidden ? 'Hiện bảng' : 'Ẩn bảng', { tone: 'secondary' }),
      action('toggle_font_scale', `Cỡ chữ: ${m.getFontScaleLabel(s.fontScale)}`, { tone: 'secondary' }),
      action('reset_card', '↺ Đo lại thẻ này', { tone: 'secondary' }),
    ];
    return {
      view: 'generic',
      testId: mod.id || 'binocular-oculomotor-dem',
      label: mod.label || 'Vận nhãn đọc số (DEM)',
      phase: `${cardLabel} · ${timerState}`,
      summary,
      metrics,
      choices,
      nav: nav('Thẻ trước', 'Thẻ sau', !timerRunning, !timerRunning),
      shuffle: { label: 'Đổi bộ số' },
      actions,
      save: saveInfo(true, !mod._saved && hasData, !!mod._saved, 'Lưu kết quả (S)'),
      note: 'Cự ly 40 cm · DEM-Style sinh thuật toán · Zero-PHI.',
    };
  },

  handleCommand(mod, cmd) {
    const type = cmd && cmd.type;
    const payload = (cmd && cmd.payload) || {};
    if (!mod) return fail('Module Vận nhãn đọc số kiểu DEM chưa sẵn sàng');
    const m = demModel();

    if (type === T.SAVE) {
      const noSession = requireSaveSession();
      if (noSession) return noSession;
      if (mod._saved) return ok('Đã lưu Vận nhãn đọc số (DEM)');
      const saved = typeof mod._saveResult === 'function' ? mod._saveResult() : false;
      demPublish();
      return saved && mod._saved
        ? ok('Đã lưu Vận nhãn đọc số kiểu DEM (DEM-Style)')
        : fail('Chưa lưu được Vận nhãn đọc số kiểu DEM');
    }

    if (type === T.PREV || type === T.NEXT) {
      if (mod._timer && mod._timer.running) return fail('Đang chạy giờ — dừng đồng hồ trước khi chuyển thẻ');
      const dir = type === T.NEXT ? 1 : -1;
      if (typeof mod._stepCard !== 'function') return fail('Chưa hỗ trợ chuyển thẻ');
      mod._stepCard(dir);
      demPublish();
      return ok(`Thẻ ${m ? m.getCardLabel(mod._card) : mod._card}`);
    }

    if (type === T.SHUFFLE) {
      if (typeof mod._shuffleSeed !== 'function') return fail('Chưa hỗ trợ đổi bộ số');
      const res = mod._shuffleSeed({});
      if (mod._confirmOpen) return ok('Đang chờ xác nhận đổi bộ số trên màn chính');
      demPublish();
      return ok(`Đã đổi bộ số mới #${Number.isFinite(res) ? res : (mod._state && mod._state.seed)}`);
    }

    if (type === T.ACTION) {
      const name = actionName(payload);
      if (name === 'toggle_timer') {
        if (typeof mod._toggleTimer !== 'function') return fail('Chưa hỗ trợ đồng hồ');
        mod._toggleTimer();
        demPublish();
        const running = !!(mod._timer && mod._timer.running);
        if (!running && mod._card === 'pretest') return ok('Mẫu thử — chuyển sang Thẻ Dọc A');
        return ok(running ? 'Đã bắt đầu bấm giờ' : 'Đã dừng & chốt thời gian');
      }
      if (name === 'err_s' || name === 'err_o' || name === 'err_a' || name === 'err_t') {
        if (typeof mod._addError !== 'function') return fail('Chưa hỗ trợ ghi lỗi');
        const code = name.slice(-1);
        const added = mod._addError(code);
        demPublish();
        if (!added) return fail('Không ghi được lỗi trên thẻ hiện tại');
        return ok(`+1 ${m ? m.getErrorLabelKey(code) : code}`);
      }
      if (name === 'undo_err') {
        if (typeof mod._undoError !== 'function') return fail('Chưa hỗ trợ hoàn tác lỗi');
        const done = mod._undoError();
        demPublish();
        return done ? ok('Đã hoàn tác lỗi vừa ghi') : fail('Không có lỗi để hoàn tác');
      }
      if (name === 'set_card' || name.startsWith('set_card_')) {
        if (mod._timer && mod._timer.running) return fail('Đang chạy giờ — dừng đồng hồ trước khi đổi thẻ');
        const raw = name === 'set_card'
          ? String(payloadValue(payload) || payload.card || '').trim()
          : name.slice('set_card_'.length);
        if (typeof mod._setCard !== 'function') return fail('Chưa hỗ trợ chọn thẻ');
        const changed = mod._setCard(raw);
        demPublish();
        if (!changed) return fail('Không chọn được thẻ');
        return ok(`Thẻ ${m ? m.getCardLabel(mod._card) : raw}`);
      }
      if (name === 'toggle_hide_panel') {
        if (typeof mod._togglePanelHidden !== 'function') return fail('Chưa hỗ trợ ẩn/hiện bảng');
        mod._togglePanelHidden();
        demPublish();
        return ok(mod._panelHidden ? 'Đã ẩn bảng điều khiển' : 'Đã hiện bảng điều khiển');
      }
      if (name === 'toggle_font_scale') {
        if (typeof mod._toggleFontScale !== 'function') return fail('Chưa hỗ trợ đổi cỡ chữ');
        mod._toggleFontScale();
        demPublish();
        const st = typeof mod._getState === 'function' ? (mod._getState() || {}) : (mod._state || {});
        return ok(`Cỡ chữ: ${m ? m.getFontScaleLabel(st.fontScale) : ''}`);
      }
      if (name === 'reset_card') {
        if (typeof mod._resetCard !== 'function') return fail('Chưa hỗ trợ đo lại thẻ');
        mod._resetCard(false);
        if (mod._confirmOpen) return ok('Đang chờ xác nhận đo lại thẻ trên màn chính');
        demPublish();
        return ok(`Đã đo lại ${m ? m.getCardLabel(mod._card) : 'thẻ'}`);
      }
      return fail('Hành động không hỗ trợ');
    }

    return fail('Lệnh không hỗ trợ');
  },
};

// ================================================================
//  Registry
// ================================================================
const ADAPTERS = new Map([
  ['near-vision-npoint', nearNpointAdapter],
  ['astigmatism', astigmatismAdapter],
  ['binocular', binocularAdapter],
  ['accommodation', accommodationAdapter],
  ['jcc-simulation', jccAdapter],
  ['near-fcc-grid', fccNearGridAdapter],
  ['binocular-balance', binocularBalanceAdapter],
  ['emr-refraction-summary', refractionSummaryAdapter],
  ['binocular-near-assessment', binocularNearAdapter],
  ['binocular-aniseikonia-cyclotorsion', aniseikoniaCyclotorsionAdapter],
  ['binocular-oculomotor-dem', oculomotorDemAdapter],
  ['dynamic-vergence', dynamicVergenceAdapter],
  ['retina-amsler', amslerAdapter],
  ['retina-ishihara', ishiharaAdapter],
  ['retina-hrr', hrrAdapter],
  ['color-vision-d15', d15Adapter],
  ['retina-pelli-robson', pelliAdapter],
  ['neuro-red-desat', redDesatAdapter],
  ['neuro-okn', oknAdapter],
  ['neuro-duochrome', duochromeAdapter],
  ['schober-heterophoria', schoberAdapter],
  ['maddox-grid', maddoxAdapter],
  ['dynamic-fixation', dynamicFixationAdapter],
  ['hiding-heidi', hidingHeidiAdapter],
  ['far-vision-auto-distance-va', autoDistanceVaAdapter],
  ['near-vision-auto-near-va', autoNearVaAdapter],
  ['far-vision-auto-bcva-crowding', autoBcvaCrowdingAdapter],
  ['retina-auto-contrast-e', autoContrastEAdapter],
  ['binocular-auto-stereo-random-dot', autoStereoRandomDotAdapter],
]);

export const REMOTE_ADAPTER_IDS = Object.freeze(Array.from(ADAPTERS.keys()));

export function getRemoteAdapter(testId) {
  return ADAPTERS.get(String(testId || '')) || null;
}

export function listRemoteAdapters() {
  return Array.from(ADAPTERS.entries()).map(([testId, adapter]) => ({ testId, adapter }));
}

/** Đối tượng tiêm vào window.__remoteAdapters (main.js đọc getAdapter/get). */
export const remoteAdaptersRegistry = {
  getAdapter: getRemoteAdapter,
  get: getRemoteAdapter,
  has: (testId) => ADAPTERS.has(String(testId || '')),
  ids: REMOTE_ADAPTER_IDS,
  list: listRemoteAdapters,
};

if (typeof window !== 'undefined') {
  window.__remoteAdapters = remoteAdaptersRegistry;
}
