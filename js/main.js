/**
 * main.js — Application entry point.
 *
 * Responsibilities:
 *   - Centralised State Management
 *   - Sidebar menu click → dynamic test loading
 *   - Wire UniversalInput NEXT / PREV / BACK into active test
 *   - Initialise Settings
 */

import UniversalInput     from './controller.js';
import RemoteHost          from './remote_host.js';
import DisplayManager     from './settings.js';
import DisplayCalibrator  from './calibration.js';
import CreditCardCalibrator from './credit_card_calibration.js';
import etdrsChart         from '../modules/etdrs_chart.js';
import snellenChart       from '../modules/snellen_chart.js';
import { farVaChart, nearVaChart } from '../modules/va_chart_unified.js';
import autoBcvaCrowdingModule from '../modules/auto_BCVA_tumbling_e_for_amblyopia.js';
import autoDistanceVaModule from '../modules/auto_distance_va.js';
import autoNearVaModule from '../modules/auto_near_va.js';
import autoContrastEModule from '../modules/auto_contrast_e.js';
import worth4dot          from '../modules/worth4dot.js';
import astigmatism        from '../modules/astigmatism.js';
import amslerGrid from '../modules/retina_amsler.js';
import ishiharaTest from '../modules/retina_ishihara.js';
import hrrColorTest from '../modules/retina_hrr.js';
import colorVisionD15 from '../modules/color_vision_d15.js';
import pelliRobson from '../modules/retina_pelli_robson.js';

// ----- Near vision modules -----
import nearNpointModule   from '../modules/near_npoint.js';

// ----- Neuro-ophthalmology modules -----
import neuroOknModule from '../modules/neuro_okn.js';
import redDesatModule from '../modules/red_desat.js';
import duochromeModule from '../modules/duochrome_test.js';
import jccSimulationModule from '../modules/astigmatism_jcc.js';
import stereoAnaglyphModule from '../modules/stereo_anaglyph.js';
import autoStereoRandomDotModule from '../modules/auto_stereo_random_dot.js';
import schoberTestModule from '../modules/schober_test.js';
import dynamicFixationModule from '../modules/dynamic_fixation.js';
import hidingHeidiModule from '../modules/hiding_heidi.js';
import dynamicVergence from '../modules/dynamic_vergence.js';
import accommodationModule from '../modules/accommodation_test.js';

// ----- Maddox Grid (Heterophoria) -----
import { MaddoxGridModule } from '../modules/maddox_grid_module.js';
import { loadAnaglyphColors } from '../modules/crosstalk.js';

// ================================================================
//  State Management
// ================================================================

const state = {
  /** Currently active test ID (matches menu item `data-test`). */
  currentTest: 'far-vision-etdrs',

  /** Ordered list of steps for the active test. */
  steps: [],

  /** Index into `steps`. */
  stepIndex: 0,

  /** Navigation history stack for BACK support. */
  history: [],
};

/**
 * Reset test state and load new steps.
 * @param {string} testId
 * @param {Array}  steps
 */
function loadTest(testId, steps) {
  // [CHẶN MỀM HIỆU CHUẨN] Bài test THUỘC NHÓM ĐO (FAR/NEAR) bắt buộc hiệu
  // chỉnh thẻ tín dụng hợp lệ (pxPerMm > 0, đúng màn hình). Bấm "Hiệu chỉnh
  // ngay" → mở modal hiệu chuẩn; bấm "Xem demo" → vẫn mở test (kết quả sẽ được
  // đánh dấu "chưa hiệu chỉnh" trên báo cáo) nhưng chỉ lần đầu.
  let isDemoUncalibrated = false;
  try { isDemoUncalibrated = sessionStorage.getItem('vision-demo-uncalibrated') === '1'; } catch (e) { /* ignore */ }
  if (!isDemoUncalibrated &&
      typeof window.isCalibrationValid === 'function' &&
      TEST_DISTANCE_GROUPS[testId] &&
      !window.isCalibrationValid()) {
    const msg = 'Bài test ' + (testId || '') + ' cần hiệu chuẩn màn hình (thẻ tín dụng) để cho kết quả đo chính xác.\n\n'
      + 'Vui lòng đặt thẻ tín dụng/CCCD lên màn hình và hiệu chỉnh kích thước. Quá trình chỉ mất ~30 giây.';
    if (typeof window.showGlobalConfirm === 'function') {
      // Đánh dấu đã có cổng hiệu chuẩn mềm → popup chào mừng lúc boot không
      // mở chồng thêm một dialog thứ hai (tránh 2 overlay chặn click nhau).
      window.__calibrationGateShown = true;
      window.showGlobalConfirm(msg, {
        title: 'Bắt buộc hiệu chuẩn trước khi đo',
        confirmText: '▶ Hiệu chỉnh ngay',
        cancelText: '⏭ Xem demo (bỏ qua trong phiên này)',
        type: 'warning',
        onConfirm: () => {
          // Sau khi lưu hiệu chuẩn, mở lại ĐÚNG bài test vừa chọn.
          // Trước đây loadTest() return sớm nên state.currentTest vẫn là bài
          // cũ → người dùng phải bấm lại menu lần nữa.
          window.__afterCalibration = () => loadTest(testId, steps);
          if (window.__ccCal) window.__ccCal.showModal();
        },
        onCancel: () => {
          // Cho xem demo: gắn cờ để báo cáo đánh dấu "chưa hiệu chỉnh"
          try { sessionStorage.setItem('vision-demo-uncalibrated', '1'); } catch (e) { /* ignore */ }
          loadTest(testId, steps);
        }
      });
    } else {
      alert('Bắt buộc hiệu chuẩn màn hình trước khi đo.');
    }
    return; // chặn lần đầu, chờ user chọn
  }

  // Cleanup previous module (e.g., OKN render loop)
  const prevMod = getTestModule(state.currentTest);
  if (prevMod && typeof prevMod.cleanup === 'function') {
    prevMod.cleanup();
  }

  // Ensure UniversalInput is always resumed when loading a test.
  // Đồng thời tắt module-switching: menu đã đóng sau khi chọn bài; nếu cờ này
  // còn bật, UniversalInput sẽ bỏ qua toàn bộ phím mũi tên (lỗi "liệt phím"
  // sau khi chọn bài từ Sidebar).
  if (universalInput) {
    universalInput.resume();
    universalInput.disableModuleSwitching();
  }

  state.history.push({ test: state.currentTest, index: state.stepIndex });
  state.currentTest = testId;
  state.steps       = steps;
  state.stepIndex   = 0;
  // Áp khoảng cách đúng nhóm ngay cả khi vào bài từ boot/deep-link
  // (không chỉ khi bấm menu) — tránh kế thừa khoảng cách Nhìn Gần 0.4m.
  applyDistanceGroup(testId);
  renderStep();
  // Remote: renderStep() tự publish mirror sau khi render xong (tránh mirror
  // rỗng ngay sau khi đổi bài).
}

/**
 * Advance to the next step (NEXT).
 */
function nextStep() {
  if (state.steps.length === 0) return;
  if (state.stepIndex < state.steps.length - 1) {
    state.stepIndex++;
    renderStep();
  }
}

/**
 * Go back to the previous step (PREV).
 */
function prevStep() {
  if (state.steps.length === 0) return;
  if (state.stepIndex > 0) {
    state.stepIndex--;
    renderStep();
  }
}

/**
 * Shuffle — randomise letters/symbols, keep current LogMAR.
 * Gọi mod.randomize() nếu module hỗ trợ, fallback renderStep().
 */
function shuffleStep() {
  if (state.steps.length === 0) return;
  const mod = getTestModule(state.currentTest);
  if (mod && typeof mod.randomize === 'function') {
    const p = mod.randomize();
    if (p && typeof p.then === 'function') {
      p.then(() => publishRemoteMirror(), () => publishRemoteMirror());
    }
  } else {
    renderStep();
  }
}

/**
 * Navigate back (BACK) — restore previous test from history.
 */
function back() {
  if (state.history.length === 0) return;

  // Dọn module đang rời (gỡ listener, dừng render loop, resume UniversalInput).
  // Trước đây back() bỏ qua bước này nên listener/toàn bộ trạng thái module cũ
  // vẫn sống và có thể đè lên bài mới.
  const leavingMod = getTestModule(state.currentTest);
  if (leavingMod && typeof leavingMod.cleanup === 'function') {
    try { leavingMod.cleanup(); } catch (e) { console.warn('[Main] cleanup on back failed:', e); }
  }

  const prev = state.history.pop();
  state.currentTest = prev.test;
  state.stepIndex   = prev.index;
  const test = getTestModule(state.currentTest);
  state.steps = test ? test.steps : [];

  // Khôi phục khoảng cách khám đúng nhóm của bài test trước đó
  applyDistanceGroup(state.currentTest);

  // Resume UniversalInput when returning to previous module
  if (universalInput) {
    if (test && test.customControls === true) {
      // Previous module also has custom controls - keep suspended
      universalInput.suspend();
    } else {
      // Previous module uses standard controls - resume UniversalInput
      universalInput.resume();
    }
    // Back luôn đưa menu về trạng thái đóng → trả phím điều hướng cho bài test.
    universalInput.disableModuleSwitching();
  }

  renderStep();
  highlightMenuItem(state.currentTest);
}

// ================================================================
//  Combo Test Engine — Chuỗi 4 bài test định kỳ (Nhược thị)
// ================================================================

const COMBO_TEST_IDS = [
  'far-vision-auto-distance-va',
  'near-vision-auto-near-va',
  'retina-auto-contrast-e',
  'binocular-auto-stereo-random-dot'
];

window.__comboQueue = null;
window.__comboResults = {};

/**
 * Ánh xạ nhóm khoảng cách theo ID bài test (Map thay vì Prefix).
 * - FAR : bài đo Nhìn Xa   → áp window.__calibrator.distanceFarM
 * - NEAR: bài đo Nhìn Gần  → áp window.__calibrator.distanceNearM
 * Bài test không có trong map → fallback nhóm FAR mặc định.
 */
const TEST_DISTANCE_GROUPS = {
  // ----- Nhìn Xa -----
  'far-vision-etdrs': 'FAR',
  'far-vision-snellen': 'FAR',
  'far-vision-unified': 'FAR',
  'far-vision-lea': 'FAR',
  'far-vision-landolt': 'FAR',
  'far-vision-tumbling-e': 'FAR',
  'far-vision-auto-bcva-crowding': 'FAR',
  'far-vision-auto-distance-va': 'FAR',
  'far-vision-numbers': 'FAR',
  'far-vision-auckland': 'FAR',
  'far-vision-hotv': 'FAR',
  'retina-auto-contrast-e': 'FAR',
  'neuro-duochrome': 'FAR',
  'astigmatism': 'FAR',
  'jcc-simulation': 'FAR',
  'maddox-grid': 'FAR',
  // ----- Nhìn Gần -----
  'near-vision-logmar': 'NEAR',
  'near-vision-npoint': 'NEAR',
  'near-vision-lea': 'NEAR',
  'near-vision-auto-near-va': 'NEAR',
  'neuro-okn': 'NEAR',
  'binocular-auto-stereo-random-dot': 'NEAR',
  // Schober, Stereo Anaglyph, Red Desaturation đều đo ở cự ly gần 40cm.
  // Schober/Stereo đọc distanceM để đổi prism→mm và disparity → nếu để FAR 4m
  // số liệu sẽ lệch 10 lần.
  'schober-heterophoria': 'NEAR',
  'binocular-stereo': 'NEAR',
  'neuro-red-desat': 'NEAR',
  // D-15 là nghiệm pháp sắp xếp ở cự ly gần (mặc định 40 cm).
  'color-vision-d15': 'NEAR',
  // HRR-Style đọc ở cự ly gần 40–75 cm (không kế thừa 4 m của Nhìn Xa).
  'retina-hrr': 'NEAR',
  // Hợp thị động đo ở cự ly gần (40cm): độ lệch prism→mm tỷ lệ với distanceM,
  // nên phải áp distanceNearM thay vì mặc định FAR 4m.
  'dynamic-vergence': 'NEAR',
};

/**
 * Cự ly riêng của một số bài không dùng 2 preset chung (Xa 4m / Gần 0.4m).
 * Tra SAU khi xác định nhóm; chỉ đổi distanceM đang active cho bài đó, không
 * sửa preset chung nên không ảnh hưởng bài khác.
 * - Ishihara chuẩn đọc ở 75cm theo hướng dẫn test.
 */
const TEST_DISTANCE_M = {
  'retina-ishihara': 0.75,
};

/**
 * Các bài test CÓ ĐỌC biến khoảng cách (window.__calibrator.distanceM) →
 * đủ điều kiện hiển thị chip "Đo tại: X m". Bài nào không dùng khoảng cách
 * (vd maddox-grid chỉ dùng pxPerMm) sẽ KHÔNG hiển thị chip. Gồm cả bài FAR
 * lẫn bài NEAR đọc distanceM (dynamic-vergence).
 */
const DISTANCE_INDICATOR_IDS = new Set([
  'far-vision-etdrs',
  'far-vision-snellen',
  'far-vision-unified',
  'far-vision-lea',
  'far-vision-landolt',
  'far-vision-tumbling-e',
  'far-vision-auto-bcva-crowding',
  'far-vision-auto-distance-va',
  'far-vision-numbers',
  'far-vision-auckland',
  'far-vision-hotv',
  'retina-auto-contrast-e',
  'neuro-duochrome',
  'schober-heterophoria',
  // Bài nhìn gần có đọc window.__calibrator.distanceM (prism→mm, disparity)
  // hoặc cần ghi nhận đúng cự ly đã đo → hiện chip "Đo tại: X m".
  'dynamic-vergence',
  'binocular-stereo',
  'retina-ishihara',
  'neuro-red-desat',
  'color-vision-d15',
]);

/**
 * Áp dụng khoảng cách khám đúng nhóm của bài test (Nhìn Xa / Nhìn Gần).
 * Giá trị được lấy từ window.__calibrator.distanceFarM / distanceNearM
 * (2 cấu hình độc lập, lưu vĩnh viễn trong localStorage).
 * @param {string} testId
 * @returns {boolean} true nếu đã đổi khoảng cách active
 */
function applyDistanceGroup(testId) {
  if (!testId) return;
  const cal = window.__calibrator;
  if (!cal) return;

  // Đọc nhóm từ Map ID; không có trong map → nhóm FAR mặc định
  const group = TEST_DISTANCE_GROUPS[testId] || 'FAR';

  let changed = false;

  // Cự ly riêng theo từng bài (vd Ishihara 0.75m): áp thẳng distanceM đang
  // active, KHÔNG đổi preset chung 0.4m/4m nên không ảnh hưởng bài khác.
  const overrideM = TEST_DISTANCE_M[testId];
  if (overrideM > 0) {
    if (Math.abs(cal.distanceM - overrideM) > 0.001) {
      cal.setDistance(overrideM);
      changed = true;
    }
    return changed;
  }

  if (group === 'NEAR') {
    const near = cal.distanceNearM || 0.4;
    if (Math.abs(cal.distanceM - near) > 0.001) {
      cal.applyNearVisionPreset();
      changed = true;
    }
  } else {
    const far = cal.distanceFarM || 4;
    if (Math.abs(cal.distanceM - far) > 0.001) {
      cal.applyDistanceVisionPreset();
      changed = true;
    }
  }
  return changed;
}

/**
 * Toast GLOBAL DUY NHẤT của toàn app — hợp nhất 3 hệ toast cũ
 * (exam_session_manager, PWA, calibration). Dùng chung CSS
 * `.toast-container` / `.toast-notification` (exam_session.css).
 *
 * @param {string}  message
 * @param {'info'|'success'|'error'|'warning'} [type='info']
 * @param {Object}  [options] { duration=3000, actionText, onAction }
 */
function showGlobalToast(message, type = 'info', options = {}) {
  if (typeof document === 'undefined' || !document.body) return;

  const { duration = 3000, actionText = null, onAction = null } = options;

  let container = document.getElementById('global-toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'global-toast-container';
    container.className = 'toast-container';
    container.style.zIndex = 'var(--z-toast)'; /* Đợt 1: thang token 300 */
    // A11y: công bố nội dung toast cho screen reader
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('role', 'status');
    document.body.appendChild(container);
  }

  const BACKGROUNDS = {
    info: 'linear-gradient(135deg, rgba(31, 41, 55, 0.96) 0%, rgba(55, 65, 81, 0.96) 100%)',
    success: 'linear-gradient(135deg, #15803d 0%, #16a34a 100%)',
    error: 'linear-gradient(135deg, #b91c1c 0%, #dc2626 100%)',
    warning: 'linear-gradient(135deg, #b45309 0%, #d97706 100%)',
  };

  const toast = document.createElement('div');
  toast.className = 'toast-notification';
  toast.textContent = message;
  toast.style.background = BACKGROUNDS[type] || BACKGROUNDS.info;

  const dismiss = () => {
    toast.classList.remove('show');
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 350);
  };

  if (actionText && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.textContent = actionText;
    btn.style.cssText =
      'margin-left:12px;background:rgba(255,255,255,0.22);color:#fff;border:1px solid rgba(255,255,255,0.5);' +
      'border-radius:6px;padding:6px 12px;font-weight:600;cursor:pointer;white-space:nowrap;';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismiss();
      onAction();
    });
    toast.appendChild(btn);
  }

  container.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  if (duration > 0) setTimeout(dismiss, duration);
}

// Expose global cho mọi script (exam_session_manager, calibration, modules)
if (typeof window !== 'undefined') {
  window.showGlobalToast = showGlobalToast;
}

/**
 * Dialog thông báo (thay thế alert()) — modal chuyên nghiệp, nền sáng đồng bộ
 * .exam-modal, nút OK duy nhất. KHÔNG dùng alert()/confirm() trình duyệt thô.
 * @param {string} message - Nội dung thông báo
 * @param {Object} [options] - { title, type: 'info'|'success'|'error'|'warning', onClose }
 * @returns {HTMLElement} overlay vừa tạo
 */
function showGlobalDialog(message, options = {}) {
  if (typeof document === 'undefined' || !document.body) return null;
  const { title = 'Thông báo', type = 'info', onClose = null } = options;

  const overlay = document.createElement('div');
  overlay.className = 'vt-dialog-overlay global-dialog-overlay';

  const COLORS = {
    info:    { icon: 'ℹ️' },
    success: { icon: '✅' },
    error:   { icon: '⚠️' },
    warning: { icon: '⚠️' },
  };
  const c = COLORS[type] || COLORS.info;

  const box = document.createElement('div');
  box.className = 'vt-dialog vt-dialog--info';
  box.dataset.type = COLORS[type] ? type : 'info';
  box.innerHTML = `
    <div class="vt-dialog__header">
      <span class="vt-dialog__icon">${c.icon}</span><span>${title}</span>
    </div>
    <div class="vt-dialog__body">${message.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
    <div class="vt-dialog__actions">
      <button type="button" class="vt-btn vt-btn--primary global-dialog-ok">OK</button>
    </div>
  `;
  overlay.appendChild(box);

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', escHandler);
    if (typeof onClose === 'function') onClose();
  };
  const escHandler = (e) => { if (e.key === 'Escape') close(); };
  box.querySelector('.global-dialog-ok').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', escHandler);

  document.body.appendChild(overlay);
  const okBtn = box.querySelector('.global-dialog-ok');
  setTimeout(() => okBtn && okBtn.focus(), 10);
  return overlay;
}

/**
 * Xác nhận (thay thế confirm()) — modal OK/Hủy chuyên nghiệp, nền sáng.
 * @param {string} message
 * @param {Object} [options] - { title, onConfirm, onCancel, confirmText, cancelText, type }
 */
function showGlobalConfirm(message, options = {}) {
  if (typeof document === 'undefined' || !document.body) return null;
  const { title = 'Xác nhận', onConfirm = null, onCancel = null,
          confirmText = 'OK', cancelText = 'Hủy', type = 'warning' } = options;

  const overlay = document.createElement('div');
  overlay.className = 'vt-dialog-overlay global-dialog-overlay';

  const COLORS = {
    info:    { icon: 'ℹ️' },
    success: { icon: '✅' },
    error:   { icon: '⚠️' },
    warning: { icon: '⚠️' },
  };
  const c = COLORS[type] || COLORS.warning;
  const dialogType = COLORS[type] ? type : 'warning';
  // Chỉ hành động nguy hiểm mới dùng đỏ; còn lại 1 nút chính xanh dương.
  const confirmVariant = dialogType === 'error' ? 'vt-btn--danger' : 'vt-btn--primary';

  const box = document.createElement('div');
  box.className = 'vt-dialog vt-dialog--confirm';
  box.dataset.type = dialogType;
  box.innerHTML = `
    <div class="vt-dialog__header">
      <span class="vt-dialog__icon">${c.icon}</span><span>${title}</span>
    </div>
    <div class="vt-dialog__body">${message.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
    <div class="vt-dialog__actions">
      <button type="button" class="vt-btn vt-btn--secondary global-dialog-cancel">${cancelText}</button>
      <button type="button" class="vt-btn ${confirmVariant} global-dialog-confirm">${confirmText}</button>
    </div>
  `;
  overlay.appendChild(box);

  const close = (result) => {
    overlay.remove();
    document.removeEventListener('keydown', escHandler);
    if (result && typeof onConfirm === 'function') onConfirm();
    else if (!result && typeof onCancel === 'function') onCancel();
  };
  const escHandler = (e) => { if (e.key === 'Escape') close(false); };
  box.querySelector('.global-dialog-cancel').addEventListener('click', () => close(false));
  box.querySelector('.global-dialog-confirm').addEventListener('click', () => close(true));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(false); });
  document.addEventListener('keydown', escHandler);

  document.body.appendChild(overlay);
  const okBtn = box.querySelector('.global-dialog-confirm');
  setTimeout(() => okBtn && okBtn.focus(), 10);
  return overlay;
}

// Expose dialog/confirm cho mọi script
if (typeof window !== 'undefined') {
  window.showGlobalDialog = showGlobalDialog;
  window.showGlobalConfirm = showGlobalConfirm;
}

/**
 * Bóc tách giá trị số (parseFloat) từ clinical_metrics theo danh sách key.
 */
function _parseFloatMetric(metrics, keys) {
  for (const k of keys) {
    if (metrics && metrics[k] !== undefined && metrics[k] !== null) {
      const v = parseFloat(String(metrics[k]));
      if (!isNaN(v)) return v;
    }
  }
  return null;
}

/**
 * Thu thập chỉ số số học từ từng bài test vào __comboResults (7 thông số OD/OS + Stereo).
 */
function collectComboResult(detail) {
  if (!window.__comboResults) window.__comboResults = {};
  const metrics = detail.clinical_metrics || {};
  const type = detail.test_type;

  if (type === 'Auto Distance VA') {
    const od = _parseFloatMetric(metrics, ['OD (Mắt phải)']);
    const os = _parseFloatMetric(metrics, ['OS (Mắt trái)']);
    if (od !== null) window.__comboResults.distance_OD = od;
    if (os !== null) window.__comboResults.distance_OS = os;
  } else if (type === 'Auto Near VA') {
    const od = _parseFloatMetric(metrics, ['OD (Thị lực nhìn gần mắt phải)']);
    const os = _parseFloatMetric(metrics, ['OS (Thị lực nhìn gần mắt trái)']);
    if (od !== null) window.__comboResults.near_OD = od;
    if (os !== null) window.__comboResults.near_OS = os;
  } else if (type === 'Auto Contrast E') {
    const od = _parseFloatMetric(metrics, ['OD (Mắt phải)']);
    const os = _parseFloatMetric(metrics, ['OS (Mắt trái)']);
    if (od !== null) window.__comboResults.contrast_OD = od;
    if (os !== null) window.__comboResults.contrast_OS = os;
  } else if (type === 'Auto Stereo Random Dot') {
    // 'Có (100 giây cung)' → 100 ; 'Không đạt (Trượt 800 arcsec)' → 800
    const m = String(metrics['Stereo (Hình nổi)'] || '').match(/(\d+)\s*giây cung/);
    window.__comboResults.stereo = m ? parseInt(m[1], 10) : 800;
  }
}

/**
 * Đóng gói record EMR tập trung "Combo Đánh Giá Nhược Thị"
 * khi bài cuối (Stereo) hoàn thành & queue rỗng.
 */
function persistComboRecord() {
  if (!window.__comboResults) return;
  const durationSeconds = Math.round((Date.now() - (window.__comboStartTime || Date.now())) / 1000) || 0;
  const comboRecord = {
    id: Date.now().toString(),
    timestamp: Date.now(),
    gameName: 'Combo Đánh Giá Nhược Thị',
    test_id: 'combo-amblyopia-assessment',
    sub_test_ids: COMBO_TEST_IDS.slice(),
    durationSeconds: durationSeconds,
    metrics: { customData: window.__comboResults },
    opticalSettings: 'N/A'
  };
  if (window.examSessionManager && typeof window.examSessionManager.addTherapyRecord === 'function') {
    const ok = window.examSessionManager.addTherapyRecord(comboRecord);
    if (!ok) {
      console.warn('[Combo] Chưa có phiên khám đang mở — record Combo chưa được ghi vào EMR.');
    }
    // Refresh Notification Banner: chốt chặng đã đổi → chuyển trạng thái "Đánh giá lại sau Y phiên"
    if (typeof window.examSessionManager.updateComboBanner === 'function') {
      window.examSessionManager.updateComboBanner();
    }
  } else {
    console.error('[Combo] Không tìm thấy ExamSessionManager.');
  }
}

/**
 * Hủy combo an toàn (khi thoát ngang / chọn menu khác).
 */
function cancelCombo() {
  window.__comboQueue = null;
}

/**
 * Bắt đầu Combo: Master Lobby trước khi vào bài đầu tiên.
 */
function startCombo() {
  window.__comboQueue = [...COMBO_TEST_IDS];
  window.__comboResults = {};
  window.__comboStartTime = Date.now();
  renderComboMasterLobby();
}

/**
 * Master Lobby UI — danh sách chuẩn bị trước khi vào test đầu tiên.
 */
function renderComboMasterLobby() {
  const board = document.getElementById('display-board');
  if (!board) return;

  board.innerHTML = `
    <div style="display:flex;flex-direction:column;justify-content:center;align-items:center;height:100%;padding:32px;box-sizing:border-box;text-align:center;">
      <h1 style="margin:0 0 8px; font-size:1.6em; color:#111;">🔬 Combo Test — Nhược thị (4 bài)</h1>
      <p style="max-width:680px; margin:4px 0; color:#333; line-height:1.6;">Trước khi bắt đầu, vui lòng chuẩn bị:</p>
      <ul style="list-style:none; padding:0; margin:16px 0; text-align:left; max-width:560px; width:100%;">
        <li style="padding:10px 14px; margin:6px 0; background:#f0f6ff; border:1px solid #cfe0f5; border-radius:8px; color:#333;">
          <strong>1️⃣ Hiệu chuẩn khoảng cách thẻ tín dụng</strong> — mở Settings → Hiệu chuẩn thẻ tín dụng (85.6mm)
        </li>
        <li style="padding:10px 14px; margin:6px 0; background:#f0f6ff; border:1px solid #cfe0f5; border-radius:8px; color:#333;">
          <strong>2️⃣ Điều khiển TV / Người hỗ trợ</strong> — trả lời bằng phím mũi tên (↑ ↓ ← →)
        </li>
        <li style="padding:10px 14px; margin:6px 0; background:#f0f6ff; border:1px solid #cfe0f5; border-radius:8px; color:#333;">
          <strong>3️⃣ Kính Anaglyph Xanh-Đỏ</strong> — dùng cho bài Stereo Random Dot cuối cùng (Mắt phải kính ĐỎ)
        </li>
      </ul>
      <div style="display:flex; gap:12px; margin-top:16px;">
        <button id="combo-start-btn" style="padding:12px 32px; font-size:1.05em; cursor:pointer; border:none; border-radius:8px; background:#0056b3; color:#fff;">
          ▶ Bắt đầu bài 1: Auto Distance VA
        </button>
        <button id="combo-cancel-btn" style="padding:12px 24px; font-size:1.05em; cursor:pointer; border:1px solid #999; border-radius:8px; background:#fff; color:#555;">
          Hủy
        </button>
      </div>
    </div>
  `;

  const startBtn = board.querySelector('#combo-start-btn');
  if (startBtn) startBtn.addEventListener('click', () => advanceCombo());

  const cancelBtn = board.querySelector('#combo-cancel-btn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      cancelCombo();
      const mod = getTestModule(state.currentTest);
      state.steps = mod ? mod.steps : [];
      renderStep();
    });
  }
}

/**
 * Chuyển sang bài tiếp theo trong queue (tự động sau khi đóng Result Modal).
 */
function advanceCombo() {
  if (!window.__comboQueue || window.__comboQueue.length === 0) {
    window.__comboQueue = null;
    return;
  }
  const nextId = window.__comboQueue.shift();
  const mod = getTestModule(nextId);
  if (!mod) {
    window.__comboQueue = null;
    return;
  }

  // Auto‑switch calibrator distance theo nhóm test (Nhìn Xa / Nhìn Gần)
  applyDistanceGroup(nextId);

  highlightMenuItem(nextId);
  loadTest(nextId, mod.steps);

  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.add('sidebar-hidden');
  if (universalInput) universalInput.disableModuleSwitching();
  updateDistanceIndicator();
}

// ================================================================
//  Test Module Registry
// ================================================================

const testModules = {};

/**
 * Register a test module.
 * @param {Object} mod  Must have { id, label, steps, render() }
 */
function registerTestModule(mod) {
  testModules[mod.id] = mod;
}

/**
 * Get a test module by ID.
 * @param {string} id
 * @returns {Object|undefined}
 */
function getTestModule(id) {
  return testModules[id];
}

// ================================================================
//  Test module registrations
// ================================================================

// ----- Far‑vision sub‑modules (accordion) -----
registerTestModule(etdrsChart);            // id: 'far-vision-etdrs'
registerTestModule(snellenChart);          // id: 'far-vision-snellen' (module riêng, 2 phần)
registerTestModule(farVaChart);            // id: 'far-vision-unified' (6 bộ Xa, không kim tự tháp)
// Alias testId cũ → cùng engine (deep-link / EMR cũ đọc được 100%).
farVaChart.aliases.forEach((id) => { testModules[id] = farVaChart; });

// New standardised optotype modules
registerTestModule(autoBcvaCrowdingModule); // id: 'far-vision-auto-bcva-crowding'
registerTestModule(autoDistanceVaModule);    // id: 'far-vision-auto-distance-va'
registerTestModule(autoNearVaModule);        // id: 'near-vision-auto-near-va'

// ----- Other modules -----
registerTestModule(worth4dot);             // id: 'binocular'
registerTestModule(astigmatism);           // id: 'astigmatism'
registerTestModule(stereoAnaglyphModule);  // id: 'binocular-stereo'
registerTestModule(autoStereoRandomDotModule); // id: 'binocular-auto-stereo-random-dot'

// ----- Retina sub‑modules -----
registerTestModule(amslerGrid);            // id: 'retina-amsler'
registerTestModule(ishiharaTest);          // id: 'retina-ishihara'
registerTestModule(hrrColorTest);          // id: 'retina-hrr'
registerTestModule(colorVisionD15);        // id: 'color-vision-d15'
registerTestModule(pelliRobson);           // id: 'retina-pelli-robson'
registerTestModule(autoContrastEModule);   // id: 'retina-auto-contrast-e'

// ----- Near‑vision sub‑modules (accordion) -----
registerTestModule(nearVaChart);           // id: 'near-vision-logmar' (hợp nhất 2 bảng Gần)
// Alias testId cũ → cùng engine.
nearVaChart.aliases.forEach((id) => { testModules[id] = nearVaChart; });
registerTestModule(nearNpointModule);      // id: 'near-vision-npoint'

// ----- Neuro‑ophthalmology sub‑modules (accordion) -----
registerTestModule(redDesatModule);        // id: 'neuro-red-desat'
registerTestModule(neuroOknModule);        // id: 'neuro-okn'
registerTestModule(duochromeModule);       // id: 'neuro-duochrome'

registerTestModule(jccSimulationModule);   // id: 'jcc-simulation'

// ----- Schober Test (Heterophoria) -----
registerTestModule(schoberTestModule);     // id: 'schober-heterophoria'

// ----- Dynamic Fixation Target (Pediatric) -----
registerTestModule(dynamicFixationModule); // id: 'dynamic-fixation'

// ----- Hiding Heidi (Pediatric Face Contrast Test) -----
registerTestModule(hidingHeidiModule);     // id: 'hiding-heidi'

// ----- Dynamic Vergence (Specialized Test) -----
registerTestModule(dynamicVergence);      // id: 'dynamic-vergence'

// ----- Maddox Grid (Heterophoria / AC-A) -----
// 3-Priority Calibration Data Pipeline:
//   Priority 1: Credit Card Calibration (localStorage 'vision-therapy-cc-pxpermm')
//   Priority 2: DisplayCalibrator (window.__calibrator.pxPerMm)
//   Priority 3: Hardcoded fallback (3.78 px/mm)
const _getMaddoxCalibration = () => {
    const savedPPM = localStorage.getItem('vision-therapy-cc-pxpermm');
    return {
        pixelsPerMm: savedPPM ? parseFloat(savedPPM) : (window.__calibrator?.pxPerMm || 3.78)
    };
};

const maddoxGridModule = {
    id: 'maddox-grid',
    label: 'Maddox Grid (Heterophoria)',
    steps: ['ready'],
    _instance: null,

    render() {
        if (this._instance && this._instance.isRunning) return;
        const cal = _getMaddoxCalibration();
        this._instance = new MaddoxGridModule(cal);
        this._instance.start();
    },

    cleanup() {
        if (this._instance && this._instance.isRunning) {
            this._instance.stop();
        }
    },

    randomize() {
        // No-op for Maddox Grid — no shuffle needed
    }
};

registerTestModule(maddoxGridModule);

// ----- Fallback modules -----
const DEFAULT_STEPS = ['▲', '▶', '●', '◆', '★', '⬟'];

function makeModule(id, label, steps = DEFAULT_STEPS) {
  return {
    id,
    label,
    steps,
    render(idx) {
      const board = document.getElementById('display-board');
      if (!board) return;
      const step = this.steps[idx];
      board.innerHTML = `
        <div class="test-symbol">${step}</div>
        <div class="test-label">${label}</div>
        <div class="test-counter">${idx + 1} / ${this.steps.length}</div>
      `;
    },
  };
}

registerTestModule(accommodationModule); // id: 'accommodation'

// ================================================================
//  Render
// ================================================================

/**
 * Chỉ báo lâm sàng: thẻ nhỏ mờ góc màn hình hiển thị khoảng cách đang đo.
 * Chỉ hiển thị khi:
 *   - Đang ở workspace Khám (diagnostic).
 *   - Sidebar menu ĐANG ĐÓNG (chỉ xuất hiện ở vùng đo, không lấn menu).
 *   - Bài test hiện tại CÓ ĐỌC biến khoảng cách (DISTANCE_INDICATOR_IDS).
 * Bấm vào thẻ → mở ngay Modal cài đặt khoảng cách.
 */
function updateDistanceIndicator() {
  let chip = document.getElementById('distance-indicator');
  const testId = state.currentTest;
  const cal = window.__calibrator;
  const distanceM = cal ? parseFloat(cal.distanceM) : NaN;

  // Ẩn khi sidebar menu đang mở
  const sidebar = document.getElementById('sidebar');
  const sidebarVisible = sidebar && !sidebar.classList.contains('sidebar-hidden');

  const showChip =
    currentWorkspace === 'diagnostic' &&
    !sidebarVisible &&
    DISTANCE_INDICATOR_IDS.has(testId) &&
    !isNaN(distanceM) && distanceM > 0;

  if (showChip) {
    if (!chip) {
      chip = document.createElement('div');
      chip.id = 'distance-indicator';
      chip.setAttribute('role', 'button');
      chip.setAttribute('title', 'Bấm để mở cài đặt khoảng cách');
      chip.addEventListener('click', () => {
        if (window.__calibrator && typeof window.__calibrator.showModal === 'function') {
          window.__calibrator.showModal();
        }
      });
      document.body.appendChild(chip);
    }
    chip.textContent = `Đo tại: ${distanceM} m`;
    chip.style.display = 'block';
  } else if (chip) {
    chip.style.display = 'none';
  }
}

function renderStep() {
  const mod = getTestModule(state.currentTest);
  if (!mod) return;

  // Phòng hờ: nếu bài hiện tại dùng điều khiển chuẩn mà UniversalInput đang bị
  // kẹt suspend từ module trước, trả lại phím ngay trước khi render.
  if (universalInput && mod.customControls !== true) {
    universalInput.resume();
  }

  const board = document.getElementById('display-board');
  if (board) {
    board.style.background = '';
    board.style.color = '';
  }

  if (state.stepIndex >= mod.steps.length) state.stepIndex = mod.steps.length - 1;
  if (state.stepIndex < 0) state.stepIndex = 0;

  // [FIX ETDRS] Mọi lần render đều bảo đảm khoảng cách active đúng nhóm bài
  // test. Nếu game Nhìn Gần (M1–M13) đã đặt 0.4m, bài Nhìn Xa phải trả lại
  // khoảng cách Nhìn Xa trước khi tính cỡ optotype.
  applyDistanceGroup(state.currentTest);

  const rendered = mod.render(state.stepIndex);
  updateDistanceIndicator();
  // Remote: chỉ publish mirror SAU khi render (fetch optotype/dựng hàng) xong;
  // nếu publish ngay, getMirrorState() còn rowIndex null → điện thoại nháy.
  if (rendered && typeof rendered.then === 'function') {
    return rendered.then(() => publishRemoteMirror(), () => publishRemoteMirror());
  }
  publishRemoteMirror();
}

// ================================================================
//  Sidebar Menu
// ================================================================

function highlightMenuItem(testId) {
  document.querySelectorAll('.menu-item').forEach(el => {
    el.classList.toggle('active', el.dataset.test === testId);
  });
}

function setupSidebar() {
  // Flat menu: every .menu-item is a top‑level chart selector.
  document.querySelectorAll('.menu-item').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const testId = el.dataset.test;
      if (!testId) return;

      // Clicking the currently active test: just close the menu to reveal
      // the running test without resetting its progress.
      if (testId === state.currentTest) {
        const sidebar = document.getElementById('sidebar');
        if (sidebar) sidebar.classList.add('sidebar-hidden');
        // Cùng lỗi "phím chết": đóng menu bằng cách bấm lại bài đang mở cũng
        // phải tắt moduleSwitching, nếu không arrows bị UniversalInput bỏ qua.
        if (universalInput) universalInput.disableModuleSwitching();
        // Bấm lại đúng bài đang mở vẫn phải khôi phục khoảng cách đúng nhóm:
        // game Luyện tập có thể đã đổi active distance sang 0.4m và bài Nhìn Xa
        // (ETDRS) sẽ tính sai cỡ chữ/nhãn khoảng cách nếu không trả lại.
        if (applyDistanceGroup(testId)) renderStep();
        updateDistanceIndicator();
        return;
      }

      const mod = getTestModule(testId);
      if (!mod) return;

      // Thoát ngang combo → hủy queue an toàn
      cancelCombo();

      // Auto‑switch calibrator distance theo nhóm test (Nhìn Xa / Nhìn Gần)
      applyDistanceGroup(testId);

      highlightMenuItem(testId);
      loadTest(testId, mod.steps);

      // Rút gọn: ẩn menu sau khi chọn xong bảng thị lực, chỉ hiện vùng đo.
      const sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.classList.add('sidebar-hidden');
      if (universalInput) universalInput.disableModuleSwitching();
      blurSidebarFocus();
      updateDistanceIndicator();
    });
  });

  /**
   * [FIX REMOTE CHẾT PHÍM] Khi ẩn menu, focus có thể còn nằm trên nút/nav trong
   * sidebar; UniversalInput bỏ qua mọi phím khi focus ở BUTTON/INPUT → mũi tên
   * "chết" cho tới khi người dùng click vùng test. Trả focus về body khi ẩn.
   */
  function blurSidebarFocus() {
    const ae = document.activeElement;
    const sb = document.getElementById('sidebar');
    if (ae && sb && sb.contains(ae) && typeof ae.blur === 'function') {
      ae.blur();
    }
  }

  // Centralised sidebar toggle helper
  function toggleSidebar(forceShow) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    if (forceShow === true) {
      sidebar.classList.remove('sidebar-hidden');
      // Enable module switching when menu is visible
      if (universalInput) {
        universalInput.enableModuleSwitching();
      }
    } else if (forceShow === false) {
      sidebar.classList.add('sidebar-hidden');
      blurSidebarFocus();
      // Disable module switching when menu is hidden
      if (universalInput) {
        universalInput.disableModuleSwitching();
      }
    } else {
      sidebar.classList.toggle('sidebar-hidden');
      // Toggle module switching based on menu visibility
      if (universalInput) {
        if (sidebar.classList.contains('sidebar-hidden')) {
          blurSidebarFocus();
          universalInput.disableModuleSwitching();
        } else {
          universalInput.enableModuleSwitching();
        }
      }
    }
    // Đồng bộ chip chỉ báo khoảng cách với trạng thái menu
    updateDistanceIndicator();
  }

  // Persistent top-left toggle button — click to show/hide menu
  const toggleBtn = document.getElementById('menu-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleSidebar();
    });
  }

  // ---- Menu keyboard navigation state ----
  let menuFocusIndex = -1;
  // Mọi nút trên topmenu (sidebar-header) phải nằm trong danh sách này thì mới
  // chọn được bằng 4 phím điều hướng. querySelectorAll không trả phần tử trùng,
  // nên thêm [data-nav] làm lưới an toàn cho các nút tạo động chưa có .nav-btn.
  const getMenuItems = () => Array.from(
    document.querySelectorAll('.menu-item, .module-card, .nav-btn, [data-nav]')
  );

  function updateMenuFocus() {
    // Guard Clause: nếu có Modal đang mở (exam-modal hiển thị hoặc nội dung modal
    // đã được tối ưu hóa đang hiện trên màn hình), cấm hệ thống menu nền tự động
    // cập nhật hoặc giành lại focus.
    const openExamModal = document.querySelector(
      '.exam-modal[style*="display: flex"], .exam-modal[style*="display: block"]'
    );
    if (openExamModal) return;
    const openOptimizedModal = Array.from(document.querySelectorAll('.modal-optimized'))
      .find((el) => el.isConnected && el.offsetParent !== null);
    if (openOptimizedModal) return;

    const items = getMenuItems();
    items.forEach((el, i) => {
      el.classList.toggle('menu-focus', i === menuFocusIndex);
      // Add visual feedback for nav buttons
      if (el.classList.contains('nav-btn')) {
        el.style.outline = i === menuFocusIndex ? '3px solid var(--sidebar-accent)' : '';
        el.style.outlineOffset = i === menuFocusIndex ? '2px' : '';
      }
    });
    const focused = items[menuFocusIndex];
    if (focused) {
      focused.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focused.focus();
    }
  }

  function isMenuVisible() {
    const sidebar = document.getElementById('sidebar');
    return sidebar && !sidebar.classList.contains('sidebar-hidden');
  }

  // ---- 2D Spatial Navigation helper ----
  // Finds the element geometrically closest to items[currentIndex] in the given
  // direction ('up' | 'down' | 'left' | 'right') using getBoundingClientRect().
  // Returns the new index, or -1 if no candidate lies in that direction.
  function findClosestElementInDirection(currentIndex, direction, items) {
    if (currentIndex < 0 || currentIndex >= items.length) return -1;

    const currentRect = items[currentIndex].getBoundingClientRect();
    const currentCx = currentRect.left + currentRect.width / 2;
    const currentCy = currentRect.top + currentRect.height / 2;

    // Small tolerance (px) so elements aligned edge-to-edge still count
    const EPSILON = 4;

    let bestIndex = -1;
    let bestDist = Infinity;

    items.forEach((el, i) => {
      if (i === currentIndex) return;

      // Skip invisible/hidden elements (zero-size rects)
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // Directional filter: element must lie strictly in the pressed direction
      let inDirection = false;
      // Left/Right chỉ được phép di chuyển trong cùng một dải hàng (row).
      // Chặn việc chọn nhảy lên topmenu (sidebar-header) khi đang ở dòng 1.
      const verticalOverlap = (a, b) => a.top < b.bottom && a.bottom > b.top;
      switch (direction) {
        case 'up':
          inDirection = rect.bottom <= currentRect.top + EPSILON;
          break;
        case 'down':
          inDirection = rect.top >= currentRect.bottom - EPSILON;
          break;
        case 'left':
          inDirection = rect.right <= currentRect.left + EPSILON && verticalOverlap(rect, currentRect);
          break;
        case 'right':
          inDirection = rect.left >= currentRect.right - EPSILON && verticalOverlap(rect, currentRect);
          break;
      }
      if (!inDirection) return;

      // Geometric distance between element centers
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = cx - currentCx;
      const dy = cy - currentCy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    });

    return bestIndex;
  }

  // ================================================================
  //  Hybrid D-Pad Navigation for Popups / Modals (Remote-friendly)
  // ================================================================

  // ---- Focus Restoration state ----
  // Lưu phần tử (thường là nút trên menu chính) đang được focus NGAY TRƯỚC khi
  // một Modal mở ra, để có thể trả lại focus + tái lập vòng outline xanh
  // (.menu-focus) đúng vị trí điều hướng cũ khi Modal đóng.
  let lastFocusedElementBeforeModal = null;

  /**
   * Trả focus về phần tử đã lưu trước khi Modal mở (Focus Restoration).
   * - Gọi .focus() lên phần tử cũ để trình duyệt đặt lại vị trí focus.
   * - Nếu phần tử thuộc menu chính, đồng bộ menuFocusIndex và gọi
   *   updateMenuFocus() để class .menu-focus + outline xanh hiển thị lại mượt mà,
   *   giúp điều hướng Trái/Phải tiếp tục không bị đứt đoạn.
   * - Cuối cùng reset biến trạng thái về null.
   */
  function restoreFocusAfterModalClose() {
    const el = lastFocusedElementBeforeModal;
    lastFocusedElementBeforeModal = null;
    if (!el || !el.isConnected || typeof el.focus !== 'function') return;
    el.focus();
    // Tái lập đúng trạng thái điều hướng menu (class .menu-focus + outline)
    const items = getMenuItems();
    const idx = items.indexOf(el);
    if (idx !== -1 && idx !== menuFocusIndex) {
      menuFocusIndex = idx;
      updateMenuFocus();
    } else if (idx !== -1) {
      // Vẫn gọi để đảm bảo outline được vẽ lại nhất quán sau khi modal đóng
      updateMenuFocus();
    }
  }

  // Selectors that identify every popup/modal used across the project.
  // Fullscreen overlays created by game modules are also detected below from
  // their inline position/inset styles, so they receive the same keyboard UX.
  const MODAL_SELECTOR = [
    '.exam-modal',
    '.settings-modal-overlay',
    '.calib-modal-overlay',
    '.cc-modal-overlay',
    '.okn-warning-overlay',
    '.custom-modal',
    '.modal',
    '.vt-dialog-overlay',
    '[id$="-modal"]',
    '#global-result-modal'
  ].join(', ');

  /**
   * Modal visibility check. Focusable children use the stricter layout check
   * below; the modal itself may be a zero-size test double in unit tests.
   */
  function isModalVisible(modal) {
    if (!modal || !modal.isConnected) return false;
    const style = window.getComputedStyle(modal);
    return style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0';
  }

  /** Detect fullscreen overlays that do not carry a modal class or id. */
  function isFullscreenOverlay(element) {
    if (!element || !element.getAttribute) return false;
    const inlineStyle = element.getAttribute('style') || '';
    const style = window.getComputedStyle(element);
    const position = style.position || '';
    const hasInset = /\binset\s*:\s*0(?:px)?\b/i.test(inlineStyle);
    const hasViewportSize =
      /\bwidth\s*:\s*100vw\b/i.test(inlineStyle) &&
      /\bheight\s*:\s*100vh\b/i.test(inlineStyle);

    if (position === 'fixed' && (hasInset || hasViewportSize)) return true;

    // Dynamic fixation uses an absolute 100% overlay inside the test board.
    const isAbsoluteBoardOverlay =
      position === 'absolute' &&
      /\btop\s*:\s*0(?:px)?\b/i.test(inlineStyle) &&
      /\bleft\s*:\s*0(?:px)?\b/i.test(inlineStyle) &&
      /\bwidth\s*:\s*100%\b/i.test(inlineStyle) &&
      /\bheight\s*:\s*100%\b/i.test(inlineStyle) &&
      Number.parseInt(style.zIndex, 10) >= 1000;

    return isAbsoluteBoardOverlay;
  }

  /** Return modal roots, including dynamically-created fullscreen overlays. */
  function getModalCandidates() {
    const candidates = [];
    const seen = new Set();
    const add = (element) => {
      if (element && !seen.has(element)) {
        seen.add(element);
        candidates.push(element);
      }
    };

    document.querySelectorAll(MODAL_SELECTOR).forEach(add);
    document.querySelectorAll('[style*="position"]').forEach((element) => {
      if (isFullscreenOverlay(element)) add(element);
    });
    return candidates;
  }

  /**
   * Quét DOM tìm Modal đang hiển thị.
   * Một Modal được coi là "active" nếu nó khớp MODAL_SELECTOR và đang hiển thị
   * trên màn hình (display !== 'none' hoặc có class .active).
   * @returns {HTMLElement|null}
   */
  function getActiveModal() {
    let activeModal = null;
    let activeZIndex = -Infinity;

    getModalCandidates().forEach((el) => {
      if (!isModalVisible(el)) return;
      const zIndex = Number.parseInt(window.getComputedStyle(el).zIndex, 10);
      const normalizedZIndex = Number.isFinite(zIndex) ? zIndex : 0;
      if (!activeModal || normalizedZIndex >= activeZIndex) {
        activeModal = el;
        activeZIndex = normalizedZIndex;
      }
    });

    return activeModal;
  }

  /**
   * Find the scrollable panel without ever putting the optimization class on
   * a fullscreen backdrop. A single anonymous child is the common structure
   * used by dynamically-created game result overlays.
   */
  function getModalContentElement(modal) {
    if (!modal) return null;

    const contentSelector =
      '.exam-modal-content, .settings-modal-box, .calib-modal-box, ' +
      '.cc-modal-box, .okn-warning-box, .vt-dialog, .modal-content, .custom-modal-content';
    if (typeof modal.matches === 'function' && modal.matches(contentSelector)) {
      return modal;
    }

    const knownContent = modal.querySelector(contentSelector);
    if (knownContent) return knownContent;

    const isOverlayRoot = typeof modal.matches === 'function' && modal.matches(
      '.exam-modal, .settings-modal-overlay, .calib-modal-overlay, ' +
      '.cc-modal-overlay, .okn-warning-overlay, .custom-modal, .modal, .vt-dialog-overlay'
    );
    if (!isOverlayRoot && !isFullscreenOverlay(modal)) return modal;

    const directChildren = Array.from(modal.children);
    if (directChildren.length === 1) return directChildren[0];

    // An overlay without a panel still needs a bounded scrolling surface.
    // Wrap only its children, leaving the overlay itself fullscreen.
    if (isFullscreenOverlay(modal) && directChildren.length > 1) {
      if (modal.__modalUxContent && modal.__modalUxContent.isConnected) {
        return modal.__modalUxContent;
      }

      const content = document.createElement('div');
      content.className = 'modal-optimized';
      directChildren.forEach((child) => content.appendChild(child));
      modal.appendChild(content);
      modal.__modalUxContent = content;
      return content;
    }

    return modal;
  }

  /** A visible element must have layout before it can participate in Tab order. */
  function isVisibleFocusableElement(element) {
    if (!element || !isModalVisible(element)) return false;
    return element.offsetWidth > 0 || element.offsetHeight > 0;
  }

  /**
   * Kiểm tra phần tử có phải ô nhập văn bản hay không.
   * Với các ô này, ArrowLeft/ArrowRight phải được trả lại cho trình duyệt
   * để di chuyển con trỏ text (caret).
   */
  function isTextInput(el) {
    return !!el && el.tagName === 'INPUT' &&
      ['text', 'number', 'password', 'search', 'tel', 'email', 'url'].includes(el.type);
  }

  /**
   * Focus Trap: chỉ lấy các phần tử focusable BÊN TRONG modal đang mở,
   * chặn hoàn toàn việc điều hướng lọt ra ngoài menu chính.
   */
  function getFocusableItems(modal) {
    if (!modal) return [];
    const selector =
      'button:not([disabled]), a, ' +
      'input:not([type="hidden"]):not([disabled]), ' +
      'select:not([disabled]), textarea:not([disabled]), ' +
      '[tabindex]:not([tabindex="-1"])';
    return Array.from(modal.querySelectorAll(selector)).filter(isVisibleFocusableElement);
  }

  /** Focus vào một item trong modal + cuộn nhẹ để đảm bảo nhìn thấy. */
  function focusModalItem(items, index) {
    const el = items[index];
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    // Đặt caret về cuối chuỗi với ô nhập văn bản (trải nghiệm remote tốt hơn)
    if (isTextInput(el) && typeof el.setSelectionRange === 'function') {
      try {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      } catch (_) { /* input type number không hỗ trợ — bỏ qua */ }
    }
  }

  /**
   * Đóng modal hiện tại theo cách "tự nhiên" nhất:
   * ưu tiên click nút đóng/hủy có sẵn (để chạy đúng logic dọn dẹp của từng modal),
   * nếu không tìm thấy thì ẩn trực tiếp.
   */
  function closeActiveModal(modal) {
    if (!modal) return;
    const closeSelectors = [
      '.close-btn',
      '.exam-modal-close',
      '.settings-modal-close',
      '.calib-modal-close',
      '.cc-modal-close',
      '[data-dismiss="modal"]',
      '.modal-close',
      '.cancel-btn',
      '.close',
      '.btn-close',
      '.btn-secondary',
      '[aria-label="Close"]',
      '[aria-label="Đóng"]'
    ];
    for (const sel of closeSelectors) {
      const btn = modal.querySelector(sel);
      if (btn && isVisibleFocusableElement(btn)) {
        btn.click();
        // Modal đã được đóng thành công qua nút đóng/hủy của chính nó
        // → trả focus về phần tử trên menu trước khi modal mở ra
        restoreFocusAfterModalClose();
        return;
      }
    }
    // Fallback: ẩn TRIỆT ĐỂ modal...
    modal.classList.remove('active');
    modal.style.display = 'none';
    // ...và cả overlay cha (lớp phủ nền đen) nếu modal là con của overlay
    const parent = modal.parentElement;
    if (parent && parent !== document.body) {
      const isOverlay =
        /overlay/i.test(parent.className) ||
        window.getComputedStyle(parent).position === 'fixed';
      if (isOverlay) {
        parent.classList.remove('active');
        parent.style.display = 'none';
      }
    }
    // Modal đã ẩn triệt để → trả focus về phần tử trên menu trước khi modal mở
    restoreFocusAfterModalClose();
  }

  /** Locate the real close action for a modal, including inline legacy buttons. */
  function getModalCloseButton(modal) {
    if (!modal) return null;
    const selectors = [
      '.close-btn',
      '.exam-modal-close',
      '.settings-modal-close',
      '.calib-modal-close',
      '.cc-modal-close',
      '[data-dismiss="modal"]',
      '.modal-close',
      '.cancel-btn',
      '.close',
      '.btn-close',
      '.btn-secondary',
      '[aria-label="Close"]',
      '[aria-label="Đóng"]',
      '[data-close]'
    ];

    for (const selector of selectors) {
      const button = modal.querySelector(selector);
      if (button && isModalVisible(button)) return button;
    }

    const legacyClose = Array.from(modal.querySelectorAll('button, [role="button"]'))
      .find((button) => {
        if (!isModalVisible(button)) return false;
        const text = `${button.textContent || ''} ${button.getAttribute('aria-label') || ''} ${button.getAttribute('onclick') || ''}`;
        return /close|đóng|hủy|huỷ|cancel/i.test(text);
      });
    if (legacyClose) return legacyClose;

    // The global result dialog has one confirmation button which closes it.
    if (modal.id === 'global-result-modal') {
      return Array.from(modal.querySelectorAll('button')).find(isModalVisible) || null;
    }
    return null;
  }

  /**
   * Shared modal keyboard behavior. Return immediately for text editing so
   * Enter keeps textarea newlines and native form submission intact.
   */
  function handleModalUXKeydown(e, modal) {
    if (!modal || !isModalVisible(modal)) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const closeButton = getModalCloseButton(modal);
      if (closeButton) {
        closeButton.click();
      } else {
        modal.classList.remove('active');
        modal.style.display = 'none';
      }
      restoreFocusAfterModalClose();
      return;
    }

    if (e.key === 'Tab') {
      const items = getFocusableItems(modal);
      if (items.length === 0) return;

      const currentIndex = items.indexOf(document.activeElement);
      const shouldWrapForward = !e.shiftKey && currentIndex === items.length - 1;
      const shouldWrapBackward = e.shiftKey && (currentIndex === 0 || currentIndex === -1);
      const focusIndex = e.shiftKey ? items.length - 1 : 0;

      if (currentIndex === -1 || shouldWrapForward || shouldWrapBackward) {
        e.preventDefault();
        e.stopPropagation();
        items[shouldWrapBackward ? items.length - 1 : focusIndex].focus();
      }
      return;
    }

    if (e.key !== 'Enter') return;

    const target = e.target;
    // Guard must stay before any click/preventDefault logic.
    if (
      target &&
      (target.tagName === 'TEXTAREA' ||
        (target.tagName === 'INPUT' && ['text', 'number'].includes(target.type)) ||
        isTextInput(target))
    ) return;

    const action = target && typeof target.closest === 'function'
      ? target.closest('button, a, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"]')
      : null;
    if (!action || !modal.contains(action) || action.disabled) return;

    e.preventDefault();
    e.stopPropagation();
    action.click();
  }

  /**
   * Public modal enhancement utility. It is intentionally idempotent so a
   * modal can call it every time it is shown without stacking listeners.
   * @param {HTMLElement} modalElement
   * @returns {HTMLElement|null}
   */
  window.enhanceModalUX = function enhanceModalUX(modalElement) {
    if (!modalElement || typeof modalElement.querySelectorAll !== 'function') return null;

    const modalContent = getModalContentElement(modalElement);
    if (modalContent) modalContent.classList.add('modal-optimized');

    if (!modalElement.__modalUxKeydownHandler) {
      modalElement.__modalUxKeydownHandler = (e) => handleModalUXKeydown(e, modalElement);
      modalElement.addEventListener('keydown', modalElement.__modalUxKeydownHandler, true);
    }

    if (modalElement.__modalUxFocusTimer) {
      window.clearTimeout(modalElement.__modalUxFocusTimer);
      modalElement.__modalUxFocusTimer = null;
    }
    if (modalElement.__modalUxFocusPoller) {
      window.clearInterval(modalElement.__modalUxFocusPoller);
      modalElement.__modalUxFocusPoller = null;
    }

    const firstInput = Array.from(modalElement.querySelectorAll(
      'input:not([type="hidden"]):not([disabled]):not([type="checkbox"]):not([type="radio"]), ' +
      'textarea:not([disabled])'
    )).find(isVisibleFocusableElement);

    if (firstInput) {
      const currentActive = document.activeElement;
      if (
        currentActive &&
        currentActive !== document.body &&
        currentActive !== document.documentElement &&
        !modalElement.contains(currentActive) &&
        typeof currentActive.focus === 'function'
      ) {
        lastFocusedElementBeforeModal = currentActive;
      }
    }

    return modalElement;
  };

  /**
   * Xử lý phím khi một Modal đang mở (Hybrid algorithm):
   *  - Escape / Backspace (nút Back trên remote) → đóng modal.
   *  - Enter / OK → do enhanceModalUX xử lý click nút hoặc submit native.
   *  - Nếu đang focus <input type="text|number|password">:
   *      + ArrowLeft / ArrowRight → bỏ qua (trình duyệt di chuyển caret).
   *      + ArrowUp / ArrowDown    → nhảy tới item liền trước / liền sau (1D).
   *  - Nếu đang focus button / checkbox / select...:
   *      + Dùng findClosestElementInDirection (thuật toán 2D) theo cả 4 hướng.
   */
  function handleModalKeydown(e, modal) {
    // ---- Escape / Back (remote) → đóng modal ----
    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      closeActiveModal(modal);
      return;
    }

    // ---- Action keys: để hành vi native click nút / submit form ----
    // LƯU Ý: KHÔNG dùng e.keyCode === 18 (Alt) để mô phỏng Enter/OK,
    // tránh xung đột với tổ hợp hệ thống như Alt + Tab.
    if (
      e.key === 'Enter' || e.key === ' ' || e.key === 'OK' ||
      e.key === 'Accept'
    ) {
      return;
    }

    const items = getFocusableItems(modal);
    if (items.length === 0) return;

    let direction = null;
    if (e.key === 'ArrowUp') direction = 'up';
    else if (e.key === 'ArrowDown') direction = 'down';
    else if (e.key === 'ArrowLeft') direction = 'left';
    else if (e.key === 'ArrowRight') direction = 'right';
    if (!direction) return;

    const active = document.activeElement;
    const currentIndex = items.indexOf(active);

    // Chưa focus vào đâu trong modal → bắt đầu từ phần tử đầu tiên
    if (currentIndex === -1) {
      e.preventDefault();
      focusModalItem(items, 0);
      return;
    }

    // ---- Nhánh 1: Text input → hybrid 1D (chỉ Up/Down), Left/Right cho caret ----
    if (isTextInput(active)) {
      if (direction === 'left' || direction === 'right') {
        return; // Trả quyền cho trình duyệt di chuyển con trỏ text
      }
      e.preventDefault();
      const next = direction === 'down' ? currentIndex + 1 : currentIndex - 1;
      if (next >= 0 && next < items.length) {
        focusModalItem(items, next);
      }
      return;
    }

    // ---- Nhánh 2: Button / checkbox / select... → thuật toán 2D ----
    e.preventDefault();
    const newIndex = findClosestElementInDirection(currentIndex, direction, items);
    if (newIndex !== -1) {
      focusModalItem(items, newIndex);
    }
  }

  /**
   * Auto-focus: ngay khi một Modal hiện lên (DOM thay đổi hoặc style/class đổi),
   * tự động focus vào ô nhập liệu đầu tiên (ưu tiên) hoặc nút bấm đầu tiên.
   * Người dùng không cần click chuột lần đầu khi dùng remote.
   */
  function initModalAutoFocus() {
    let scheduled = false;
    const enhanceActiveModal = () => {
      scheduled = false;
      const modal = getActiveModal();
      if (modal && typeof window.enhanceModalUX === 'function') {
        window.enhanceModalUX(modal);
      }
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(enhanceActiveModal);
      } else {
        setTimeout(enhanceActiveModal, 0);
      }
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class']
    });
    schedule();

    // Run before document-level remote/menu handlers, including for overlays
    // whose focused element is not covered by the legacy modal selectors.
    document.addEventListener('keydown', (e) => {
      const modal = getActiveModal();
      if (modal) handleModalUXKeydown(e, modal);
    }, true);
  }

  // Keyboard: Backquote (`) / Tilde (~) / Home / ContextMenu to toggle menu.
  // Tab, Enter and Escape are handled by enhanceModalUX while a modal is open.
  // When menu is visible: Arrow keys navigate, Enter/OK selects
  initModalAutoFocus();

  document.addEventListener('keydown', (e) => {
    // ---- Hybrid D-Pad Navigation: khi một Modal đang mở, toàn bộ phím mũi tên
    // bị "bẫy focus" bên trong Modal đó, không cho lọt ra ngoài menu chính.
    // (Riêng phím backquote/tilde vẫn cho phép toggle menu.)
    const isMenuToggleKey =
      e.key === '`' || e.key === '~' || e.key === 'Home' || e.key === 'ContextMenu';
    const activeModal = getActiveModal();
    if (activeModal && !isMenuToggleKey) {
      handleModalKeydown(e, activeModal);
      return; // Chặn mọi xử lý điều hướng menu phía dưới
    }

    // Allow Enter and Space to work normally when any exam modal is open
    const startExamModal = document.getElementById('start-exam-modal');
    const manualEntryModal = document.getElementById('manual-entry-modal');
    const isInStartExamModal = startExamModal && startExamModal.style.display === 'flex';
    const isInManualModal = manualEntryModal && manualEntryModal.style.display === 'flex';
    const isInAnyExamModal = isInStartExamModal || isInManualModal;

    if ((e.key === 'Enter' || e.key === ' ') && isInAnyExamModal) {
      return; // Let browser handle Enter/Space for form submission in exam modals
    }

    // Toggle sidebar with backquote/tilde key (both Shift states for stability)
    if (e.key === '`' || e.key === '~' || e.key === 'Home' || e.key === 'ContextMenu') {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = 0;
        updateMenuFocus();
      }
      return;
    }

    // Keyboard navigation only when menu is visible
    if (isMenuVisible()) {
      const items = getMenuItems();
      if (items.length === 0) return;

      // ---- Action keys: OK / Accept / Enter / Space / keyCode 18 ----
      // These only click the currently focused item; they never move focus.
      const isActionKey =
        e.key === 'OK' ||
        e.key === 'Accept' ||
        e.key === 'Enter' ||
        e.key === ' ';

      if (isActionKey) {
        e.preventDefault();
        const focused = items[menuFocusIndex];
        if (focused) {
          focused.click();
          // If it's a nav button, trigger its action
          if (focused.dataset.nav === 'settings') {
            // Trigger settings
            const settingsBtn = document.getElementById('settings-btn');
            if (settingsBtn) settingsBtn.click();
          } else if (focused.dataset.nav === 'calibration') {
            // Trigger calibration
            const calibBtn = document.getElementById('cc-calib-btn');
            if (calibBtn) calibBtn.click();
          } else if (focused.dataset.nav === 'fullscreen') {
            // Trigger fullscreen
            const fsBtn = document.getElementById('fullscreen-btn');
            if (fsBtn) fsBtn.click();
          }
        }
        return;
      }

      // ---- Tab / Shift+Tab: move to next / previous item in DOM order ----
      if (e.key === 'Tab') {
        e.preventDefault();
        if (menuFocusIndex === -1) {
          menuFocusIndex = 0;
          updateMenuFocus();
          return;
        }
        const step = e.shiftKey ? -1 : 1;
        menuFocusIndex = (menuFocusIndex + step + items.length) % items.length;
        updateMenuFocus();
        return;
      }

      // ---- Arrow keys: 2D spatial navigation ----
      let direction = null;
      if (e.key === 'ArrowUp') direction = 'up';
      else if (e.key === 'ArrowDown') direction = 'down';
      else if (e.key === 'ArrowLeft') direction = 'left';
      else if (e.key === 'ArrowRight') direction = 'right';

      if (direction) {
        e.preventDefault();
        // If nothing is focused yet, start at the first element
        if (menuFocusIndex === -1) {
          menuFocusIndex = 0;
          updateMenuFocus();
          return;
        }
        const newIndex = findClosestElementInDirection(menuFocusIndex, direction, items);
        if (newIndex !== -1) {
          menuFocusIndex = newIndex;
          updateMenuFocus();
        }
      }
    }
  });

  // Mouse: Forward button (button 4) to toggle menu
  // Air mouse / universal remote: Backward button (button 3) to toggle menu
  document.addEventListener('mouseup', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = 0;
        updateMenuFocus();
      }
    }
  });

  // Also intercept mousedown for these buttons to suppress browser back/forward nav
  document.addEventListener('mousedown', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
    }
  }, true);

  // Fallback: auxclick fires on some browsers for non-primary mouse buttons
  document.addEventListener('auxclick', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = 0;
        updateMenuFocus();
      }
    }
  });

  // Mouse: KHÔNG tự mở menu khi rê chuột. Trước đây vùng 120×120 góc dưới-trái
  // tự bật sidebar → bác sĩ thao tác HUD dưới dễ mở menu nhầm. Menu nay chỉ mở
  // bằng nút #menu-toggle-btn (góc trên-trái), phím ~/`, Home, ContextMenu
  // hoặc nút chuột phụ.

  // ---- Fullscreen toggle button (top-right of sidebar header) ----
  const fsBtn = document.getElementById('fullscreen-btn');
  if (fsBtn) {
    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.();
      }
    });
  }
}

// ================================================================
//  UniversalInput Wiring
// ================================================================

/** @type {UniversalInput|null} - Global reference to UniversalInput instance */
let universalInput = null;

/** @type {RemoteHost|null} - Remote v2.1.0 (ETDRS) */
let remoteHost = null;

/** Phát mirror hiện tại lên room Remote (nếu đã ghép). An toàn khi Remote tắt. */
function publishRemoteMirror(state) {
  if (!remoteHost) return;
  try { remoteHost.publishMirror(state); } catch (e) { /* Remote là tuỳ chọn */ }
}

function setupInput() {
  universalInput = new UniversalInput({ logToConsole: true });
  window.universalInput = universalInput;  // Expose cho therapeutic controller (suspend/resume khi game)

  document.addEventListener('app:next', () => nextStep());
  document.addEventListener('app:prev', () => prevStep());
  document.addEventListener('app:back', () => back());
  document.addEventListener('app:shuffle', () => shuffleStep());

  // Remote: lệnh chuyên biệt module đi qua inject() → event này → handleRemoteCommand.
  document.addEventListener('app:remote_command', (e) => {
    const detail = e.detail || {};
    const cmd = detail.cmd;
    if (!cmd || !cmd.type) return;
    const testId = detail.testId || state.currentTest;
    // Chỉ thực thi trên đúng bài đang mở — tránh lệnh cũ nhảy sang bài khác.
    if (testId !== state.currentTest) return;
    const mod = getTestModule(testId);
    if (mod && typeof mod.handleRemoteCommand === 'function') {
      mod.handleRemoteCommand(cmd);
    }
  });

  universalInput.attach();
  return universalInput;
}

/**
 * Khởi tạo Remote Host: nút QR trên sidebar-header, badge trạng thái,
 * và cầu nối module → mirror. Không gọi mạng cho tới khi bác sĩ bấm QR.
 */
function setupRemoteHost() {
  remoteHost = new RemoteHost({
    input: universalInput,
    getTestId: () => state.currentTest,
    getModule: (id) => getTestModule(id),
    getWorkspace: () => currentWorkspace,
    hasExamSession: () => !!window.__currentExam,
  });
  remoteHost.init();
  window.__remoteHost = remoteHost;
  window.__remotePublishMirror = publishRemoteMirror;
  return remoteHost;
}

// ================================================================
//  Display Manager
// ================================================================

let displayManager = null;

function setupDisplay() {
  displayManager = new DisplayManager({
    targetSelector: '#app',
    autoApply: true,
  });
  window.__displayManager = displayManager;

  // Nút Bánh răng trên Sidebar Header → mở thẳng màn hình "Hiệu chỉnh thước đo"
  // (không còn Menu Popup "Cài đặt hiển thị" trung gian nào nữa).
  function setupSettingsButton() {
    const settingsBtn = document.getElementById('settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.__calibrator && typeof window.__calibrator.showModal === 'function') {
          window.__calibrator.showModal();
        } else {
          console.error('[Main] window.__calibrator is not initialized!');
        }
      });
    } else {
      console.error('[Main] Settings button (#settings-btn) not found in DOM!');
    }
  }

  // Đợi DOM ready nếu cần
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupSettingsButton);
  } else {
    setupSettingsButton();
  }

  return displayManager;
}

// ================================================================
//  Display Calibrator
// ================================================================

let calibrator = null;

function setupCalibrator() {
  calibrator = new DisplayCalibrator({ autoLoad: true });
  // Rào cản #1: Hiệu chuẩn vật lý bằng thẻ tín dụng (chính xác nhất)
  const ccCal = new CreditCardCalibrator({
    calibrator,
    onSave: () => {
      const cb = window.__afterCalibration;
      window.__afterCalibration = null;
      if (typeof cb === 'function') {
        try { cb(); } catch (e) { console.warn('[Calibration] after-calibration callback failed:', e); }
      }
    },
    onClose: (reason) => {
      // Người dùng huỷ modal → bỏ yêu cầu mở lại bài test đang chờ.
      if (reason === 'cancel') window.__afterCalibration = null;
    }
  });

  // Nút riêng trên header sidebar — mở trực tiếp, không cần qua settings.
  // Đảm bảo DOM đã load xong
  function setupCCButton() {
    const ccBtn = document.getElementById('cc-calib-btn');
    if (ccBtn) {
      ccBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (window.__ccCal) {
          window.__ccCal.showModal();
        } else {
          console.error('[Main] window.__ccCal is not initialized!');
        }
      });
    } else {
      console.error('[Main] Credit card button (#cc-calib-btn) not found in DOM!');
    }
  }
  
  // Đợi DOM ready nếu cần
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupCCButton);
  } else {
    setupCCButton();
  }

  window.__calibrator = calibrator;
  window.__ccCal = ccCal;  // Expose for cross-module access (e.g., stereo_anaglyph warning)

  // Tự động khôi phục (hydrate) PPI từ hiệu chuẩn thẻ tín dụng khi tải lại trang
  const savedCcPxPerMm = localStorage.getItem('vision-therapy-cc-pxpermm');
  if (savedCcPxPerMm) {
    const savedPpi = parseFloat(savedCcPxPerMm) * 25.4;
    if (!isNaN(savedPpi) && savedPpi > 0) {
      window.__calibrator.ppi = savedPpi;
      window.__calibrator.pxPerMm = parseFloat(savedCcPxPerMm);
    }
  }

  return calibrator;
}

// ================================================================
//  Calibration State Helpers (dùng chung cho popup chặn đo / báo cáo)
// ================================================================

/** Lấy fingerprint màn hình hiện tại (dùng phát hiện đổi màn hình/TV). */
function getCalibrationScreenFingerprint() {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio
    ? Number(window.devicePixelRatio.toFixed(2))
    : 1;
  const w = (typeof screen !== 'undefined' && screen.width) ? screen.width : 0;
  const h = (typeof screen !== 'undefined' && screen.height) ? screen.height : 0;
  return `${w}x${h}@${dpr}`;
}

/** Đọc pxPerMm hiệu chuẩn thẻ tín dụng từ SettingsStore/localStorage. */
function getCalibrationPxPerMm() {
  try {
    if (typeof window !== 'undefined' && window.SettingsStore) {
      const v = window.SettingsStore.get('vision-therapy-cc-pxpermm');
      if (v != null && v !== '') return parseFloat(v);
    }
    const raw = localStorage.getItem('vision-therapy-cc-pxpermm');
    if (raw) return parseFloat(raw);
  } catch (e) { /* ignore */ }
  return 0;
}

/**
 * Trạng thái hiệu chuẩn: hợp lệ khi pxPerMm > 0 VÀ màn hình hiện tại trùng
 * với màn hình lúc hiệu chuẩn (nếu có ghi fingerprint).
 */
function isCalibrationValid() {
  const pxPerMm = getCalibrationPxPerMm();
  if (!(pxPerMm > 0)) return false;

  // Nếu đã lưu fingerprint lúc hiệu chuẩn → so khớp màn hình hiện tại
  try {
    const savedFp = localStorage.getItem('vision-therapy-cc-fingerprint');
    if (savedFp && savedFp !== '') {
      return savedFp === getCalibrationScreenFingerprint();
    }
  } catch (e) { /* ignore */ }
  return true;
}

// Expose global cho mọi script (exam_session_manager, modules, dashboard)
if (typeof window !== 'undefined') {
  window.isCalibrationValid = isCalibrationValid;
  window.getCalibrationScreenFingerprint = getCalibrationScreenFingerprint;
  window.getCalibrationPxPerMm = getCalibrationPxPerMm;
}

// ================================================================
//  Workspace Toggle — Diagnostic / Therapeutic Switching
// ================================================================

/**
 * Current workspace: 'diagnostic' | 'therapeutic'
 */
let currentWorkspace = 'diagnostic';

/**
 * Ép UI về khu vực Khám (Diagnostic) và đảm bảo #display-board hiển thị.
 * Dùng trước khi khởi động Combo để tránh màn hình trắng khi đang ở Luyện tập.
 */
function ensureDiagnosticWorkspace() {
  if (currentWorkspace !== 'diagnostic') {
    toggleWorkspace();
  }
  // Đảm bảo DOM sẵn sàng cho việc render test chẩn đoán
  const diagnosticEl = document.getElementById('workspace-diagnostic');
  if (diagnosticEl) {
    diagnosticEl.classList.add('active');
    diagnosticEl.style.display = 'flex';
  }
  const board = document.getElementById('display-board');
  if (board) {
    board.style.display = 'block';
    board.classList.remove('hidden');
  }
}

/**
 * Ép UI về khu vực Luyện tập (Therapeutic) và đảm bảo workspace hiển thị.
 * Dùng trước khi mở game trị liệu từ Sidebar khi người dùng đang ở màn Khám.
 */
function ensureTherapeuticWorkspace() {
  if (currentWorkspace !== 'therapeutic') {
    toggleWorkspace();
  }
  const therapeuticEl = document.getElementById('workspace-therapeutic');
  if (therapeuticEl) {
    therapeuticEl.classList.add('active');
    therapeuticEl.style.display = 'flex';
  }
}

/**
 * Icon inline SVG cho nút chuyển workspace (thay FontAwesome CDN đã gỡ ở B1).
 * Phải khớp markup SVG của #workspace-toggle-btn trong index.html.
 */
const WORKSPACE_ICON_SVG = {
  gamepad: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
    + '<line x1="6" y1="11" x2="10" y2="11"></line>'
    + '<line x1="8" y1="9" x2="8" y2="13"></line>'
    + '<line x1="15" y1="12" x2="15.01" y2="12"></line>'
    + '<line x1="18" y1="10" x2="18.01" y2="10"></line>'
    + '<rect x="2" y="6" width="20" height="12" rx="3"></rect>'
    + '</svg>',
  clinic: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
    + '<path d="M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16"></path>'
    + '<path d="M2 21h20"></path>'
    + '<path d="M12 8v6"></path>'
    + '<path d="M9 11h6"></path>'
    + '</svg>'
};

/** Đổi icon + data-workspace-icon (deep-link và test dựa vào attribute này). */
function setWorkspaceIcon(toggleBtn, iconName) {
  const svg = WORKSPACE_ICON_SVG[iconName];
  if (!toggleBtn || !svg) return;
  toggleBtn.innerHTML = svg;
  toggleBtn.dataset.workspaceIcon = iconName;
}

/**
 * Toggle between Diagnostic (Phòng khám) and Therapeutic (Huấn luyện) workspaces.
 * Dispatches CustomEvent 'onWorkspaceChanged' for modules to cleanup.
 */
function toggleWorkspace() {
  const diagnosticEl = document.getElementById('workspace-diagnostic');
  const therapeuticEl = document.getElementById('workspace-therapeutic');
  const toggleBtn = document.getElementById('workspace-toggle-btn');
  
  // Menu elements for workspace switching
  const menuDiag = document.getElementById('menu-diagnostic');
  const menuTher = document.getElementById('menu-therapeutic');

  if (!diagnosticEl || !therapeuticEl || !toggleBtn) {
    console.warn('[Workspace] One or more elements not found!');
    return;
  }

  if (currentWorkspace === 'diagnostic') {
    // Switch TO Therapeutic
    // IMPORTANT: Dispatch event BEFORE changing visibility, so modules can cleanup
    document.dispatchEvent(new CustomEvent('onWorkspaceChanged', {
      detail: { fromWorkspace: 'diagnostic', toWorkspace: 'therapeutic', timestamp: Date.now() }
    }));

    // Switch main workspace area
    diagnosticEl.classList.remove('active');
    diagnosticEl.style.display = 'none';
    therapeuticEl.classList.add('active');
    therapeuticEl.style.display = 'flex';

    // Switch sidebar menu
    if (menuDiag) menuDiag.style.display = 'none';
    if (menuTher) {
      // [FIX "LOAD 2 LẦN"] Lobby ĐÃ được render bởi event onWorkspaceChanged
      // (therapeutic_menu_controller.js:1489) phát ở trên → KHÔNG gọi
      // refreshTherapeuticMenu trực tiếp nữa, chỉ đảm bảo menu hiển thị.
      // Trước đây gọi 2 đường cùng 1 hàm → menu render 2 lần ngay khi boot.
      menuTher.style.display = 'block';
    }

    // Update toggle button icon → clinic (return to diagnostic)
    setWorkspaceIcon(toggleBtn, 'clinic');
    toggleBtn.setAttribute('title', 'Quay lại Phòng khám');
    toggleBtn.setAttribute('aria-label', 'Quay lại Phòng khám');

    currentWorkspace = 'therapeutic';

    // Lưu vết workspace để F5 khôi phục đúng tab
    try { localStorage.setItem('currentWorkspace', currentWorkspace); } catch (e) { /* ignore */ }

  } else {
    // Switch TO Diagnostic
    document.dispatchEvent(new CustomEvent('onWorkspaceChanged', {
      detail: { fromWorkspace: 'therapeutic', toWorkspace: 'diagnostic', timestamp: Date.now() }
    }));

    // Switch main workspace area
    therapeuticEl.classList.remove('active');
    therapeuticEl.style.display = 'none';
    diagnosticEl.classList.add('active');
    diagnosticEl.style.display = 'flex';

    // Switch sidebar menu
    if (menuTher) menuTher.style.display = 'none';
    if (menuDiag) menuDiag.style.display = 'grid';

    // Update toggle button icon → gamepad (go to therapeutic)
    setWorkspaceIcon(toggleBtn, 'gamepad');
    toggleBtn.setAttribute('title', 'Huấn luyện thị giác');
    toggleBtn.setAttribute('aria-label', 'Chuyển đổi sang Huấn luyện thị giác');

    currentWorkspace = 'diagnostic';

    // Trở lại Khám: khôi phục khoảng cách đúng nhóm của bài đang mở. Game
    // Luyện tập (M1–M13) chạy ở cự ly gần và có thể đã đổi active distance
    // xuống 0.4m; ETDRS/Nhìn Xa phải quay lại khoảng cách Nhìn Xa.
    if (applyDistanceGroup(state.currentTest)) renderStep();

    // Lưu vết workspace để F5 khôi phục đúng tab
    try { localStorage.setItem('currentWorkspace', currentWorkspace); } catch (e) { /* ignore */ }
  }

  // Đồng bộ chỉ báo khoảng cách với workspace mới (ẩn khi sang Luyện tập)
  updateDistanceIndicator();
  publishRemoteMirror();
}

/**
 * Setup workspace toggle button event listener.
 * Must be called after DOM is ready.
 */
function setupWorkspaceToggle() {
  const toggleBtn = document.getElementById('workspace-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleWorkspace();
    });
  } else {
    console.warn('[Workspace] Toggle button #workspace-toggle-btn not found in DOM!');
  }
}

// ================================================================
//  Bootstrap
// ================================================================

function init() {
  window.__state = state;
  window.__getTestModule = getTestModule;
  // Cho module (vd ETDRS resize) đi qua cùng cơ chế khoảng cách như mọi đường vào.
  window.__applyDistanceGroup = applyDistanceGroup;
  window.updateDistanceIndicator = updateDistanceIndicator;

  setupSidebar();
  setupInput();
  setupRemoteHost();
  setupDisplay();
  setupCalibrator();
  setupWorkspaceToggle(); // Wire up workspace toggle button

  // ================================================================
  //  Phục hồi toàn bộ thông số hiệu chuẩn sau khi tải lại trang (F5)
  // ================================================================

  // 1. Khoảng cách khám — hydrate qua API của DisplayCalibrator
  //    (single source of truth: js/calibration.js → loadDistanceSettings)
  if (window.__calibrator && typeof window.__calibrator.loadDistanceSettings === 'function') {
    window.__calibrator.loadDistanceSettings();
  }

  // Cài đặt khoảng cách đổi (Modal Lưu & Đóng) → re-render tức thì bài test
  // đang active theo mốc vừa lưu, không cần tải lại trang.
  document.addEventListener('calibrator:distance-settings-changed', () => {
    if (currentWorkspace === 'diagnostic') {
      // Giữ đúng nhóm của bài đang mở (Xa/Gần) sau khi lưu cấu hình.
      applyDistanceGroup(state.currentTest);
      renderStep();
    }
  });

  // Sau khi hiệu chuẩn thẻ tín dụng thành công → re-render test đang active
  // (nếu có) để kích thước thị giác cập nhật đúng px/mm mới.
  document.addEventListener('app:calibration_updated', () => {
    // Xóa cờ demo (đã hiệu chỉnh đúng rồi)
    try { sessionStorage.removeItem('vision-demo-uncalibrated'); } catch (e) { /* ignore */ }
    if (currentWorkspace === 'diagnostic' && state.currentTest) {
      renderStep();
      if (typeof window.updateDistanceIndicator === 'function') window.updateDistanceIndicator();
    }
  });

  // 2. Màu kính Anaglyph (vision_color_calibration) — nạp tập trung từ
  //    crosstalk.js (SettingsStore + CSS vars). exam_session_manager.js cũng
  //    nạp khi khởi động; gọi lại ở đây để chắc chắn module test có màu đúng
  //    ngay cả khi thứ tự script thay đổi.
  loadAnaglyphColors();
  window.loadAnaglyphColors = loadAnaglyphColors;

  // 3. Khôi phục Workspace (Khám / Luyện tập) — không văng về mặc định
  const savedWorkspace = localStorage.getItem('currentWorkspace');
  if (savedWorkspace === 'therapeutic' && currentWorkspace === 'diagnostic') {
    toggleWorkspace();
  }

  // ================================================================
  //  Hiệu chuẩn thẻ tín dụng — Popup đầu tiên + tự nhắc khi đổi màn hình
  // ================================================================
  try {
    // Dùng setTimeout để DOM modal render SAU khi toàn bộ init xong
    setTimeout(() => {
      const pxPerMm = getCalibrationPxPerMm();
      const hasFingerprint = (function () {
        try { return !!localStorage.getItem('vision-therapy-cc-fingerprint'); } catch (e) { return false; }
      })();

      // Trường hợp có pxPerMm nhưng CHƯA ghi fingerprint (bản cũ) → ghi lại
      // ngay để lần sau so khớp được; không cần nhắc.
      const currentFp = getCalibrationScreenFingerprint();
      if (pxPerMm > 0 && !hasFingerprint) {
        try { localStorage.setItem('vision-therapy-cc-fingerprint', currentFp); } catch (e) { /* ignore */ }
      }

      // A. Đã từng hiệu chuẩn nhưng MÀN HÌNH ĐỔI (TV/máy khác) → cảnh báo
      if (pxPerMm > 0 && hasFingerprint) {
        const savedFp = (function () {
          try { return localStorage.getItem('vision-therapy-cc-fingerprint'); } catch (e) { return ''; }
        })();
        if (savedFp !== '' && savedFp !== currentFp) {
          if (typeof window.showGlobalDialog === 'function') {
            window.showGlobalDialog(
              `Trang bị đang dùng khác màn hình lúc hiệu chuẩn (${savedFp} → ${currentFp}).\n\n` +
              'Vui lòng hiệu chỉnh lại thẻ tín dụng để đảm bảo kết quả đo chính xác.',
              {
                title: 'Đổi màn hình — Cần hiệu chỉnh lại',
                type: 'warning',
                onClose: () => {
                  if (window.__ccCal) window.__ccCal.showModal();
                }
              }
            );
          }
          return;
        }
      }

      // B. Lần đầu (chưa từng hiệu chỉnh) → popup giới thiệu + nút hiệu chỉnh ngay
      // (bỏ qua nếu loadTest() đã mở cổng hiệu chuẩn mềm — tránh 2 dialog chồng nhau)
      if (!(pxPerMm > 0) && !window.__calibrationGateShown) {
        if (typeof window.showGlobalConfirm === 'function') {
          window.showGlobalConfirm(
            'Để đo thị lực và luyện tập chính xác, hệ thống cần hiệu chuẩn kích thước màn hình ' +
            'bằng thẻ tín dụng (85.6 mm) hoặc CCCD.\n\n' +
            'Quá trình này chỉ mất 30 giây và chỉ cần làm 1 lần cho mỗi màn hình.\n\n' +
            'Nếu người dùng đã có kính xanh - đỏ: cấu hình 1 lần trong "Cấu hình phòng khám" ' +
            '(Top Menu) để khám và luyện tập thị giác hai mắt.',
            {
              title: 'Chào mừng — Hiệu chuẩn màn hình',
              confirmText: '▶ Hiệu chỉnh ngay',
              cancelText: '⏭ Tạm bỏ qua',
              type: 'info',
              onConfirm: () => {
                if (window.__ccCal) window.__ccCal.showModal();
              },
              onCancel: () => {
                // Bỏ qua: chỉ xem/demo — các test đo sẽ bị chặn nhẹ.
                if (typeof window.showGlobalToast === 'function') {
                  window.showGlobalToast('Bạn có thể hiệu chỉnh bất cứ lúc nào qua nút 💳 trên thanh menu.', 'info');
                }
              }
            }
          );
        }
      }
    }, 600);
  } catch (e) { console.warn('[Calibration] Lỗi khởi động popup hiệu chuẩn:', e); }

  // [MADDOX] Đóng Maddox Grid → quay lại bài test trước đó (back) thay vì
  // để màn hình trống (module cũ gọi window.loadTest('dashboard') không tồn tại).
  document.addEventListener('maddox:closed', () => {
    if (state.history.length > 0) {
      back();
    } else {
      const fallback = getTestModule('far-vision-etdrs');
      if (fallback) loadTest('far-vision-etdrs', fallback.steps);
    }
  });

  // Listen for visionTestCompleted event to resume UniversalInput
  document.addEventListener('visionTestCompleted', (e) => {
    if (universalInput) {
      universalInput.resume();
    }
    // Combo: checkpoint (Auto Stereo Random Dot) có thể đã đổi → cập nhật banner
    if (typeof window.updateComboBanner === 'function') {
      window.updateComboBanner();
    }
    // Combo: thu thập chỉ số + hiển thị Global Result Modal giữa các bài
    if (window.__comboQueue) {
      const detail = e.detail || {};
      collectComboResult(detail);
      // Bài cuối cùng (Stereo) hoàn thành & queue rỗng → đóng gói record EMR
      if (window.__comboQueue.length === 0 && detail.test_type === 'Auto Stereo Random Dot') {
        persistComboRecord();
      }
      showComboResultModal(detail);
    }
  });

  /**
   * Hiển thị Global Result Modal cho từng bài trong Combo.
   */
  function showComboResultModal(detail) {
    const modal = document.getElementById('global-result-modal');
    if (!modal) return;
    const nameEl = document.getElementById('res-modal-name');
    const durationEl = document.getElementById('res-modal-duration');
    const scoreEl = document.getElementById('res-modal-score');
    if (nameEl) nameEl.innerText = detail.test_type || 'Combo Test';
    if (durationEl) durationEl.innerText = 'Vừa hoàn thành';
    if (scoreEl) {
      const metrics = detail.clinical_metrics || {};
      const html = Object.entries(metrics)
        .map(([k, v]) => `<div style="margin:4px 0;"><strong>${k}:</strong> ${v}</div>`)
        .join('');
      scoreEl.innerHTML = html || '-';
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    modal.style.display = 'flex';
    if (typeof window.enhanceModalUX === 'function') {
      window.enhanceModalUX(modal);
    }
  }

  // ================================================================
  //  Combo Test Engine — khởi động & chuyển tiếp tự động
  // ================================================================

  // Nút [Bắt đầu Combo] trên Notification Banner — delegation vì banner được
  // tạo động trong #menu-therapeutic bởi updateComboBanner()
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.id === 'amblyopia-combo-start-btn' ? e.target : null;
    if (!btn) return;
    // Ngăn chặn chạy combo 2 lần: disable ngay khi bấm
    btn.disabled = true;
    btn.style.opacity = '0.5';
    btn.style.cursor = 'not-allowed';

    // Ép chuyển workspace về Khám (Diagnostic) trước khi render Master Lobby,
    // tránh kẹt màn hình trắng nếu đang đứng ở khu vực Luyện tập.
    ensureDiagnosticWorkspace();

    startCombo();
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.add('sidebar-hidden');
    if (universalInput) universalInput.disableModuleSwitching();
    updateDistanceIndicator();
  });

  // Sau khi người dùng đóng Global Result Modal → tự động chuyển bài tiếp theo
  const _origCloseGlobalResultModal = window.closeGlobalResultModal;
  window.closeGlobalResultModal = function() {
    if (typeof _origCloseGlobalResultModal === 'function') {
      try {
        _origCloseGlobalResultModal();
      } catch (err) {
        const modal = document.getElementById('global-result-modal');
        if (modal) modal.style.display = 'none';
      }
    }
    if (window.__comboQueue && window.__comboQueue.length > 0) {
      setTimeout(advanceCombo, 150);
    } else {
      // Hết combo (đã xong bài cuối) → dọn queue an toàn
      window.__comboQueue = null;
    }
    if (typeof window.updateComboBanner === 'function') {
      window.updateComboBanner();
    }
  };

  // ================================================================
  //  Mini-EMR localStorage Integration — Therapeutic Session Logger
  //  Delegated to ExamSessionManager for unified storage management
  // ================================================================
  document.addEventListener('onTherapeuticSessionEnd', (e) => {
    // Build therapy record from event detail
    const therapyRecord = {
      id: 'THR-' + Date.now(),
      timestamp: e.detail.timestamp,
      gameName: e.detail.gameName,
      durationSeconds: Math.round(e.detail.durationMs / 1000),
      metrics: e.detail.metrics,
      opticalSettings: e.detail.opticalSettings
    };

    // Delegate to ExamSessionManager for storage
    let success = true;
    if (window.examSessionManager && typeof window.examSessionManager.addTherapyRecord === 'function') {
        success = window.examSessionManager.addTherapyRecord(therapyRecord);
        if (!success) {
            if (typeof window.showGlobalDialog === 'function') {
                window.showGlobalDialog('Vui lòng tạo phiên khám trước khi lưu kết quả!', { title: 'Chưa có phiên khám', type: 'warning' });
            } else {
                alert('Vui long tao phien kham truoc khi luu ket qua!');
            }
        }
    } else {
        console.error('[EMR CORE] Khong tim thay instance cua ExamSessionManager.');
        if (typeof window.showGlobalDialog === 'function') {
            window.showGlobalDialog('Lỗi hệ thống: Không tìm thấy quản lý phiên khám. Vui lòng refresh trang.', { title: 'Lỗi hệ thống', type: 'error' });
        } else {
            alert('Loi he thong: Khong tim thay quan ly phiem kham. Vui long refresh trang.');
        }
        success = false;
    }

    // [CHỈ HIỂN THỊ MODAL KHI ĐÃ LƯU THÀNH CÔNG] Nếu lưu thất bại, KHÔNG hiện
    // modal "Xác nhận & Lưu hồ sơ" (nút gây hiểu nhầm rằng đã lưu) — game phải
    // chặn sớm đã có alert; tránh người dùng bấm nút giữa lúc chưa có dữ liệu.
    if (!success) return;

    // Phát sự kiện kết thúc bài tập để Global Result Modal hiển thị
    // (Chuẩn hóa payload từ mọi game M1..M12 — chỉ hiển thị khi đã lưu thành công)
    const gameId = String(e.detail.gameName || '').match(/M\d+/);
    document.dispatchEvent(new CustomEvent('therapy_session_completed', {
        detail: {
            gameId: gameId ? gameId[0] : '',
            gameName: e.detail.gameName,
            duration: Math.round(e.detail.durationMs / 1000),
            score: (e.detail.metrics && e.detail.metrics.score) || 0,
            metrics: e.detail.metrics && e.detail.metrics.customData ? e.detail.metrics.customData : (e.detail.metrics || {})
        }
    }));
  });

  // Load default test — đi qua cổng hiệu chuẩn mềm loadTest() (không vòng qua
  // renderStep) để ETDRS không đo khi chưa hiệu chuẩn mà không cảnh báo.
  const mod = getTestModule(state.currentTest);
  if (mod) {
    loadTest(state.currentTest, mod.steps);
  }

  // [DEEP LINKING ROUTER] Kiểm tra tham số URL để mở trực tiếp module từ Docs
  const urlParams = new URLSearchParams(window.location.search);
  const action = urlParams.get('action');
  const moduleId = urlParams.get('module');

  if (action === 'practice' && moduleId) {
    // 1. Chuyển sang workspace Phòng tập (nếu đang ở màn hình chẩn đoán; icon
    //    gamepad trong data-workspace-icon do toggleWorkspace cập nhật)
    const workspaceBtn = document.getElementById('workspace-toggle-btn');
    if (workspaceBtn && workspaceBtn.dataset.workspaceIcon === 'gamepad') {
      workspaceBtn.click();
    }

    // 2. Trì hoãn nhẹ để DOM lưới Lobby kịp mount, sau đó bung Modal của Module
    setTimeout(() => {
      if (typeof window.startTherapyModule === 'function') {
        // Chuẩn hóa mã module: 'M01'/'M1'/'m01' → 'M1' (khớp khóa _moduleIdByM)
        let mId = String(moduleId || '').trim().toUpperCase();
        mId = mId.replace(/^M0+(\d+)$/, 'M$1');
        if (/^M\d+$/.test(mId)) {
          window.startTherapyModule(mId);
        } else {
          console.warn('[DeepLink] Mã module không hợp lệ:', moduleId);
        }
      }
    }, 300);

    // 3. Xóa query params trên thanh địa chỉ để chống kẹt luồng khi F5 (Refresh)
    const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
    window.history.replaceState({path: cleanUrl}, '', cleanUrl);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// ================================================================
//  Unified Report: Therapy Data Parser & Report Generator
// ================================================================

/**
 * Format clinical metrics string based on module type
 * @param {Object} metrics - The metrics object from therapy record
 * @returns {string} Formatted clinical result string
 */
function formatTherapyClinicalResult(input) {
    // Hỗ trợ truyền cả record (có .metrics) hoặc metrics trực tiếp
    const metrics = (input && input.metrics) ? input.metrics : input;
    const gameName = metrics?.gameName || input?.gameName || '';

    // Combo Đánh Giá Nhược Thị — 7 thông số OD/OS + Stereo (KHÔNG đánh giá ĐẠT/CHƯA ĐẠT)
    if (gameName === 'Combo Đánh Giá Nhược Thị') {
        const cd = metrics?.customData || {};
        const fmtVA = (v) => (v === undefined || v === null || isNaN(v))
            ? 'N/A'
            : `${Math.round(v * 10)}/10`;
        const fmtCS = (v) => (v === undefined || v === null || isNaN(v))
            ? 'N/A'
            : v.toFixed(2);
        const fmtStereo = (v) => {
            if (v === undefined || v === null || isNaN(v)) return 'N/A';
            return v >= 800 ? 'Trượt' : `${v} giây cung`;
        };
        const duration = input.durationSeconds != null ? `${input.durationSeconds} giây` : 'N/A';
        return `Xa: OD ${fmtVA(cd.distance_OD)}, OS ${fmtVA(cd.distance_OS)} | ` +
               `Gần: OD ${fmtVA(cd.near_OD)}, OS ${fmtVA(cd.near_OS)} | ` +
               `Tương phản: OD ${fmtCS(cd.contrast_OD)}, OS ${fmtCS(cd.contrast_OS)} | ` +
               `Hình nổi: ${fmtStereo(cd.stereo)} | Thời gian: ${duration}`;
    }

    // Ưu tiên xử lý M11 (chặn rơi vào khối C-Ratio mặc định của M1)
    if (gameName && gameName.includes('M11')) {
        let logCS = metrics?.customData?.finalLogCS || 0;
        let revs = metrics?.customData?.reversals || 0;
        let lv = metrics?.customData?.level;

        // Chuyển đổi LogCS sang % tương phản
        let contrastPct = (Math.pow(10, -logCS) * 100).toFixed(1);

        // Phân loại diễn giải theo mốc lâm sàng
        let interpretation = "";
        if (logCS >= 1.5) {
            interpretation = "Đạt mục tiêu nhược thị nhẹ (Tiệm cận mắt người bình thường)";
        } else if (logCS >= 1.3) {
            interpretation = "Đạt mục tiêu nhược thị trung bình";
        } else if (logCS >= 1.0) {
            interpretation = "Đạt mục tiêu nhược thị nặng";
        } else {
            interpretation = "Chưa đạt ngưỡng tối thiểu (Cần đạt ≥ 1.0 LogCS)";
        }

        return `LogCS: <b>${logCS.toFixed(2)}</b> (Tương phản: <b>${contrastPct}%</b>) | Đảo chiều: ${revs}${ lv ? ` | Level ${ lv }` : '' }<br><small><i>Diễn giải: ${interpretation}</i></small>`;
    }

    // Module 12: Dichoptic Smooth Pursuit — tracking accuracy & out-of-bounds
    if (gameName && gameName.includes('M12')) {
        let accuracy = metrics?.customData?.trackingAccuracy || 0;
        let outOfBounds = metrics?.customData?.outOfBoundsHits || 0;
        return `Chính xác bám đuôi: <b>${accuracy.toFixed(1)}%</b> | Chệch hướng: ${outOfBounds} lần`;
    }

    // Module 1: Contrast threshold fusion (C-Ratio) + tỷ lệ trúng
    if (gameName.startsWith('M1:') || metrics?.moduleType === 1) {
        const alpha = metrics.customData?.finalAlpha;
        const level = metrics.customData?.level;
        const rate = metrics.customData?.completionRate;
        const hits = metrics.customData?.hits;
        const misses = metrics.customData?.misses;
        if (alpha !== undefined && alpha !== null) {
            const levelStr = level !== undefined && level !== null ? ` | Level ${level}` : '';
            const rateStr = rate !== undefined && rate !== null
                ? ` | Tỷ lệ trúng: ${Number(rate).toFixed(1)}% (${hits ?? 0} trúng/${misses ?? 0} trượt)`
                : '';
            return `Ngưỡng tương phản dung hợp (C-Ratio): ${ (alpha * 100).toFixed(0) }%${rateStr}${levelStr}`;
        }
    }

    // Module 2: Foveal visual angle
    if (gameName.startsWith('M2:') || metrics?.moduleType === 2) {
        const angle = metrics.customData?.visualAngleDeg;
        const lv = metrics.customData?.level;
        const streak = metrics.customData?.streak;
        if (angle !== undefined && angle !== null) {
            return `Góc thị giác Foveal: ${ angle.toFixed(2) }°${ lv ? ` | Level ${ lv }` : '' }${ streak !== undefined ? ` | Chuỗi: ${ streak }/5` : '' }`;
        }
    }

    // Module 3: Vergence measurements (BO/BI)
    if (gameName.startsWith('M3:') || metrics?.moduleType === 3) {
        const bo = metrics.customData?.avgBaseOut;
        const bi = metrics.customData?.avgBaseIn;
        if (bo !== undefined && bo !== null && bi !== undefined && bi !== null) {
            return `Hội tụ (BO): ${ bo.toFixed(1) } Δ | Phân kỳ (BI): ${ bi.toFixed(1) } Δ`;
        }
    }

    // Module 4: Saccadic (reaction time)
    if (gameName.startsWith('M4:') || metrics?.moduleType === 4) {
        const latency = metrics.customData?.avgLatencyMs;
        const lv = metrics.customData?.level;
        if (latency !== undefined && latency !== null) {
            return `Thời gian phản xạ: ${ latency } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 5: Global Stereopsis (RDS) — Arcsec
    if (gameName.startsWith('M5:') || metrics?.moduleType === 5) {
        const finalArcsec = metrics.customData?.finalArcsec;
        const lv = metrics.customData?.level;
        if (finalArcsec !== undefined && finalArcsec !== null) {
            return `Ngưỡng thị giác nổi (Stereoacuity): ${ finalArcsec } Arcsec${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 13: Convergence Therapy (M13) — Dự trữ Hợp thị Hội tụ (PFV - Positive Fusional Vergence)
    // LƯU Ý: Phải đặt TRƯỚC khối M3 vì chuỗi 'M13' chứa 'M3'
    if (gameName && gameName.includes('M13')) {
        const diopter = metrics?.customData?.finalConvergenceDiopter ?? metrics?.finalConvergenceDiopter ?? metrics?.score;
        const lv = metrics?.customData?.level;
        if (diopter !== undefined && diopter !== null) {
            return `Dự trữ Hợp thị Hội tụ (PFV): <strong style="color: #00e676;">${diopter} &Delta;</strong>${lv ? ` | Level ${ lv }` : ''}`;
        }
    }

    // Module 6: Divergence Therapy (M6) — Dự trữ Hợp thị Phân kỳ (NFV - Negative Fusional Vergence)
    const gameId = input?.gameId || metrics?.gameId || '';
    if (gameId === 'M6' || (gameName && gameName.includes('M6'))) {
        const diopter = metrics?.customData?.finalDivergenceDiopter ?? metrics?.finalDivergenceDiopter ?? metrics?.score;
        const lv = metrics?.customData?.level;
        if (diopter !== undefined && diopter !== null) {
            return `Dự trữ Hợp thị Phân kỳ (NFV): <strong style="color: #00e676;">${diopter} &Delta;</strong>${lv ? ` | Level ${ lv }` : ''}`;
        }
    }

    // Module 7: CAM Visual Stimulator (Monocular) — accuracy & reaction time
    if (gameName.includes('M7')) {
        const acc = metrics.customData?.accuracyRate;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Tỷ lệ chính xác: ${ acc.toFixed(0) }% | Phản xạ: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 8: Anti-Crowding Tracker (Monocular) — accuracy & narrowest spacing
    if (gameName.includes('M8')) {
        const acc = metrics.customData?.accuracy;
        const minSpacing = metrics.customData?.minimumSpacingReached;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Khoảng cách hẹp nhất: ${ minSpacing !== undefined ? minSpacing : 'N/A' }${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 9: RED-Cone Stimulator (Monocular) — accuracy & avg reaction time
    if (gameName.includes('M9')) {
        const acc = metrics.customData?.accuracy;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Phản xạ trung bình: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 10: OKN Tracker (Monocular) — accuracy & avg reaction time
    if (gameName.includes('M10')) {
        const acc = metrics.customData?.accuracy;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Phản xạ trung bình: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Fallback: generic score
    const score = metrics?.score;
    if (score !== undefined && score !== null) {
        return `Hoàn thành bài tập: Score ${ score }`;
    }

    return 'Hoàn thành bài tập';
}

/**
 * Generate therapy report HTML for a given patient
 * @param {string} patientId - The patient identifier
 * @param {Array|null} recordsOverride - Nếu được truyền (Array), dùng đúng
 *        therapy_records của phiên khám đang xem (Lịch sử/EMR cũ) thay vì đọc
 *        session mới nhất trong localStorage.
 * @returns {string} HTML string for Part II of unified report
 */
function generateTherapyReportHTML(patientId, recordsOverride = null) {
    let sessions = [];
    try {
        sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
    } catch (e) {
        console.warn('[TherapyReport] Failed to parse emr_patient_sessions:', e);
        sessions = [];
    }

    // [FIX] Ưu tiên bản ghi của đúng phiên đang xem (tránh hiển thị
    // dữ liệu huấn luyện của phiên mới nhất khi xem lịch sử phiên cũ)
    let records;
    if (Array.isArray(recordsOverride)) {
        records = recordsOverride;
    } else {
        const activeSession = sessions.find(s => s.patientId === patientId);
        records = activeSession && Array.isArray(activeSession.therapy_records)
            ? activeSession.therapy_records
            : [];
    }
    
    if (records.length === 0) {
        return `<p style="font-style: italic; color: #64748b;">Không thực hiện huấn luyện thị giác trong phiên khám này.</p>`;
    }
    
    // Build table rows
    let rowsHTML = '';
    records.forEach((record, index) => {
        // D-15 / sàng lọc sắc giác đã hiển thị ở PHẦN I (Khám & Chẩn đoán).
        // Không lặp lại ở bảng Phần II (Huấn luyện thị giác) và không gán
        // ĐẠT/CHƯA ĐẠT sai ngữ cảnh.
        if (String(record.test_id || '').startsWith('color-vision-')) return;
        // Format timestamp
        let timeStr = '-';
        if (record.timestamp) {
            try {
                const ts = new Date(record.timestamp);
                timeStr = ts.toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit'
                });
            } catch (e) {
                timeStr = record.timestamp;
            }
        }
        
        // Game name
        const gameName = record.gameName || '-';
        
        // Duration in seconds
        const durationSec = record.durationSeconds != null ? record.durationSeconds : '-';
        
        // === LOGIC MỚI: Parse customData & đánh giá ĐẠT/CHƯA ĐẠT ===
        // === Sử dụng hàm định dạng tập trung formatTherapyClinicalResult ===
        const clinicalResultString = formatTherapyClinicalResult(record);

        // Tính isPassed (ĐẠT/CHƯA ĐẠT) theo từng module
        const cd = record.metrics?.customData || {};
        const isComboRecord = record.gameName === 'Combo Đánh Giá Nhược Thị';
        let isPassed = false;
        if (isComboRecord) {
            // Combo là bài đánh giá tổng hợp — không xét ĐẠT/CHƯA ĐẠT
            isPassed = false;
        } else if (record.gameName.startsWith('M1:')) {
            // M1: tiêu chí ĐẠT DUY NHẤT = tỷ lệ hứng trúng >= 80%.
            // Không dùng finalAlpha/C-Ratio để xét ĐẠT (chỉ là số liệu lâm sàng).
            const passApi = (typeof window !== 'undefined') ? window.__therapyPassCriterion : null;
            const rate = cd.completionRate;
            const computedRate = (rate !== undefined && rate !== null)
                ? Number(rate)
                : (passApi ? passApi.computeCompletionRate(cd.hits, cd.misses) : 0);
            isPassed = (cd.passed === true)
                || (cd.passed === undefined && (passApi ? passApi.isCatchPassed(computedRate) : computedRate >= 80));
        } else if (record.gameName.includes('M2')) {
            // M2: QUA MÀN khi khớp khung đủ 5 lần LIÊN TIẾP (passed=true)
            isPassed = cd.passed === true;
        } else if (record.gameName.includes('M3')) {
            isPassed = (cd.avgBaseOut ?? 0) >= 15 && (cd.avgBaseIn ?? 0) >= 8;
        } else if (record.gameName.includes('M4')) {
            // TIÊU CHÍ QUA MÀN ĐỘNG M4 theo Chặng (dựa trên Level đã lưu trong customData)
            const lvl = parseInt(cd.level ?? 1, 10) || 1;
            const acc = cd.accuracy ?? 0;
            const rt = cd.avgLatencyMs ?? 0;
            const isTouch = (cd.deviceType === 'Cảm ứng')
                || (navigator.maxTouchPoints > 0 && cd.deviceType !== 'Chuột');
            if (lvl <= 3) {
                isPassed = acc > 90;
            } else if (lvl <= 6) {
                isPassed = acc > 85 && rt > 0 && rt <= 1500;
            } else if (lvl <= 9) {
                isPassed = acc > 85 && rt > 0 && rt <= 1000;
            } else {
                const t = isTouch ? 600 : 800;
                isPassed = acc > 90 && rt > 0 && rt <= t;
            }
        } else if (record.gameName.includes('M5')) {
            // M5: QUA MÀN khi đạt ≥ 10 Hits VÀ chinh phục Đích arcsec của Level
            // (fallback bản ghi cũ: ngưỡng 40 arcsec)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.finalArcsec ?? 0) > 0 && (cd.finalArcsec ?? 0) <= 40);
        } else if (record.gameName.includes('M13')) {
            // M13: QUA MÀN khi ĐẠT Level (giữ hợp thị ở mức đích 20 giây) — `passed` có sẵn;
            // fallback bản ghi cũ (chưa có passed): đạt mục tiêu Δ do bác sĩ chỉ định
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.maxDiopter ?? 0) >= (cd.targetDiopter ?? 15));
        } else if (record.gameName.includes('M6')) {
            // M6: QUA MÀN khi ĐẠT Level (giữ hợp thị ở mức đích 20 giây) — `passed` có sẵn;
            // fallback bản ghi cũ (chưa có passed): đạt mục tiêu Δ do bác sĩ chỉ định
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.maxDiopter ?? 0) >= (cd.targetDiopter ?? 8));
        } else if (record.gameName.includes('M7')) {
            // M7: QUA MÀN khi đạt tiêu chí Level (≥ 85% chính xác + phản xạ theo Level)
            // (fallback bản ghi cũ: ≥ 80% chính xác + phản xạ ≤ 800ms)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.accuracyRate ?? 0) >= 80 && (cd.avgReactionTimeMs ?? 0) <= 800);
        } else if (record.gameName.includes('M8')) {
            // M8: QUA MÀN khi đạt tiêu chí Level (chính xác ≥ 85% + khoảng cách hẹp theo Level)
            // (fallback bản ghi cũ: chính xác ≥ 75%)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.accuracy ?? 0) >= 75);
        } else if (record.gameName.includes('M9')) {
            // M9: Chính xác > 85% VÀ Phản xạ < 1200ms (nới lỏng hơn M4 — mắt lười Giai đoạn 1)
            isPassed = (cd.accuracy ?? 0) > 85 && (cd.avgReactionTimeMs ?? 0) > 0 && (cd.avgReactionTimeMs ?? 0) < 1200;
        } else if (record.gameName.includes('M10')) {
            isPassed = (cd.accuracy ?? 0) >= 80;
        } else if (record.gameName.includes('M12')) {
            // M12: Accuracy bám đuôi > 85%
            isPassed = (cd.trackingAccuracy ?? 0) > 85;
        } else if (record.gameName.includes('M11')) {
            // M11: QUA MÀN khi hội tụ đủ đảo chiều Level + ngưỡng đạt mức xuất phát Level
            // (fallback bản ghi cũ: LogCS ≥ 1.0 và ≥ 4 đảo chiều)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.finalLogCS ?? 0) >= 1.0 && (cd.reversals ?? 0) >= 4);
        }

        const statusHTML = isComboRecord
            ? '<span style="color:#2563eb; font-weight:bold;">ĐÃ HOÀN THÀNH</span>'
            : (isPassed
                ? '<span style="color:#16a34a; font-weight:bold;">ĐẠT</span>'
                : '<span style="color:#dc2626; font-weight:bold;">CHƯA ĐẠT</span>');

        const resultHTML = `${clinicalResultString}<br>Đánh giá: ${statusHTML}`;
        
        rowsHTML += `
            <tr>
                <td style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">${ index + 1 }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ timeStr }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ gameName }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">${ durationSec }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ resultHTML }</td>
            </tr>`;
    });
    
    return `
        <table style="width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; margin-top: 10px;">
            <thead>
                <tr style="background-color: #f1f5f9;">
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center; width: 50px;">STT</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">Thời gian</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px;">Phác đồ</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">Thời lượng (giây)</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px;">Kết quả lâm sàng</th>
                </tr>
            </thead>
            <tbody>
                ${ rowsHTML }
            </tbody>
        </table>`;
}

export { state, loadTest, nextStep, prevStep, back, registerTestModule, testModules, generateTherapyReportHTML };

// Expose globally for non-module scripts (exam_session_manager.js)
if (typeof window !== 'undefined') {
    window.generateTherapyReportHTML = generateTherapyReportHTML;
    // [FIX THOÁT GAME] Cho phép therapeutic_menu_controller (module) chuyển hẳn
    // workspace về Phòng khám khi người dùng thoát game/đóng Lobby huấn luyện —
    // tránh màn hình "chỉ còn sảnh luyện tập, mất top menu, nền sáng".
    window.ensureDiagnosticWorkspace = ensureDiagnosticWorkspace;
    window.ensureTherapeuticWorkspace = ensureTherapeuticWorkspace;
}

// ================================================================
//  PWA: Đăng ký Service Worker + Trạng thái mạng + Kiểm soát cập nhật
// ================================================================
(function initPWA() {
    if (!('serviceWorker' in navigator)) return;

    const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 phút khi tab đang mở
    const IDLE_BEFORE_AUTO_RELOAD_MS = 60000;        // kiosk rảnh 60s mới tự cập nhật
    const RELOAD_LOOP_GUARD_MS = 5 * 60 * 1000;      // không tự reload quá 1 lần/5 phút

    // [FIX "LOAD 2 LẦN"] Page CHỈ reload khi CÓ CỜ CẤP PHÉP: người dùng bấm
    // Update Toast, hoặc kiosk đã rảnh đủ 60 giây / vừa kết thúc phiên khám và
    // không còn modal. controllerchange do clients.claim() lần cài đầu KHÔNG
    // được phép làm boot lại toàn bộ app.
    let __pwaUpdateApproved = false;
    let __pwaRegistration = null;
    let __pwaPendingWorker = null;
    let __pwaUpdateToastShown = false;
    let __pwaReadyAnnounced = false;
    let __pwaIdleWatcher = null;
    let __pwaIdleSince = 0;
    const __pwaWatchedWorkers = new WeakSet();

    // --- Toast helper: delegate về showGlobalToast DUY NHẤT ---
    function showPwaToast(message, options = {}) {
        const { duration = 3000, actionText = null, onAction = null } = options;
        if (typeof showGlobalToast === 'function') {
            showGlobalToast(message, 'info', { duration, actionText, onAction });
        }
    }

    // --- Persistent storage: Chrome không tự thu hồi Cache/IndexedDB khi đầy đĩa ---
    function requestPersistentStorage() {
        try {
            const request = navigator.storage && typeof navigator.storage.persist === 'function'
                ? navigator.storage.persist()
                : null;
            if (request && typeof request.catch === 'function') request.catch(() => {});
        } catch (err) {
            /* trình duyệt không hỗ trợ — bỏ qua */
        }
    }

    function isPwaOnline() {
        try {
            if (window.NetworkMonitor && typeof window.NetworkMonitor.isOnline === 'function') {
                return !!window.NetworkMonitor.isOnline();
            }
        } catch (err) { /* bỏ qua, fallback navigator */ }
        return navigator.onLine !== false;
    }

    function outboxWriteInFlight() {
        const queue = window.OfflineSyncQueue;
        if (!queue) return false;
        try {
            if (typeof queue.isFlushing === 'function') return !!queue.isFlushing();
            if (typeof queue.isBusy === 'function') return !!queue.isBusy();
            if (typeof queue.isSyncing === 'function') return !!queue.isSyncing();
            if (queue.__flushing || queue._flushing || queue.flushing) return true;
        } catch (err) { /* bỏ qua */ }
        return false;
    }

    function hasOpenModal() {
        const nodes = document.querySelectorAll('.exam-modal, #global-result-modal, .global-dialog-overlay');
        for (const el of nodes) {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
            if (el.getClientRects().length > 0) return true;
        }
        return false;
    }

    function isKioskBusy() {
        if (window.__currentExam != null) return true;
        if (window.currentTherapy != null) return true;
        if (hasOpenModal()) return true;
        if (outboxWriteInFlight()) return true;
        return false;
    }

    function reloadedRecently() {
        try {
            const last = Number(sessionStorage.getItem('vt_sw_last_reload') || 0);
            return last > 0 && (Date.now() - last) < RELOAD_LOOP_GUARD_MS;
        } catch (err) {
            return false;
        }
    }

    function markReloadNow() {
        try { sessionStorage.setItem('vt_sw_last_reload', String(Date.now())); } catch (err) { /* bỏ qua */ }
    }

    function stopIdleWatcher() {
        if (__pwaIdleWatcher) {
            clearInterval(__pwaIdleWatcher);
            __pwaIdleWatcher = null;
        }
        __pwaIdleSince = 0;
    }

    function postSkipWaiting(reason) {
        const worker = __pwaPendingWorker || (__pwaRegistration && __pwaRegistration.waiting);
        if (!worker) return false;
        if (reloadedRecently()) {
            if (reason === 'user') {
                showPwaToast('Bản cập nhật sẽ được áp dụng ở lần mở sau (vừa cập nhật gần đây).', { duration: 4000 });
            }
            return false;
        }
        __pwaUpdateApproved = true;
        try {
            worker.postMessage({ type: 'SKIP_WAITING' });
        } catch (err) {
            __pwaUpdateApproved = false;
            return false;
        }
        return true;
    }

    function startIdleWatcher() {
        if (__pwaIdleWatcher) return;
        __pwaIdleSince = 0;
        __pwaIdleWatcher = setInterval(() => {
            if (!__pwaPendingWorker) {
                stopIdleWatcher();
                return;
            }
            /* Auto-update chỉ khi kiosk rảnh và đang có mạng. */
            if (!isPwaOnline() || isKioskBusy()) {
                __pwaIdleSince = 0;
                return;
            }
            if (!__pwaIdleSince) __pwaIdleSince = Date.now();
            if (Date.now() - __pwaIdleSince < IDLE_BEFORE_AUTO_RELOAD_MS) return;
            if (postSkipWaiting('idle')) stopIdleWatcher();
        }, 5000);
    }

    function onNewWorker(worker) {
        if (!worker) return;
        if (__pwaPendingWorker !== worker) {
            __pwaPendingWorker = worker;
            __pwaUpdateToastShown = false;
        }
        startIdleWatcher();

        if (__pwaUpdateToastShown) return;
        __pwaUpdateToastShown = true;
        // Đang có phiên khám/game/modal → KHÔNG tự reload; bác sĩ bấm mới tải lại.
        showPwaToast('Có phiên bản mới — Bấm để tải lại', {
            duration: 0,
            actionText: 'Tải lại',
            onAction: () => { postSkipWaiting('user'); },
        });
    }

    function watchWorker(worker) {
        if (!worker || __pwaWatchedWorkers.has(worker)) return;
        __pwaWatchedWorkers.add(worker);
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                onNewWorker(worker);
            }
        });
    }

    async function updateRegistration(reason) {
        if (!__pwaRegistration || !isPwaOnline()) return;
        try {
            await __pwaRegistration.update();
        } catch (err) {
            /* mất mạng/chập chờn: lần kiểm tra sau sẽ thử lại */
        }
    }

    function tryAutoUpdateWhenIdle(reason) {
        if (!__pwaPendingWorker) return;
        if (!isPwaOnline() || isKioskBusy()) return;
        if (postSkipWaiting(reason)) stopIdleWatcher();
    }

    // --- Sự kiện: mạng online lại → kiểm tra bản mới ngay (plan §1.3 b) ---
    window.addEventListener('network:online', () => { updateRegistration('network-online'); });

    // --- Sự kiện: vừa kết thúc phiên khám → kiểm tra + tự cập nhật nếu rảnh ---
    document.addEventListener('exam:session-ended', () => {
        updateRegistration('exam-session-ended');
        if (!__pwaPendingWorker) return;
        [800, 2500].forEach((delay) => {
            setTimeout(() => tryAutoUpdateWhenIdle('exam-session-ended'), delay);
        });
    });

    // --- Đăng ký SW: toast sẵn sàng + Update Toast (chống mất session) ---
    window.addEventListener('load', () => {
        requestPersistentStorage();

        navigator.serviceWorker.register('/sw.js')
            .then((reg) => {
                __pwaRegistration = reg;

                // Bản mới đã tải sẵn nhưng chưa reload từ lần mở trước.
                if (reg.waiting) onNewWorker(reg.waiting);
                if (reg.installing) watchWorker(reg.installing);

                reg.addEventListener('updatefound', () => watchWorker(reg.installing));

                // (a) Kiểm tra bản mới lúc boot sau load (nếu đang online).
                updateRegistration('boot');

                navigator.serviceWorker.ready
                    .then((readyReg) => {
                        if (!readyReg || !readyReg.active) return;
                        // SW active nghĩa là precache nguyên tử đã xong (B2).
                        window.__pwaReady = true;
                        if (!__pwaReadyAnnounced) {
                            __pwaReadyAnnounced = true;
                            showPwaToast('Hệ thống đã sẵn sàng hoạt động ngoại tuyến');
                        }
                    })
                    .catch(() => { /* SW chưa sẵn sàng — không chặn app */ });
            })
            .catch((err) => console.error('Service Worker registration failed:', err));
    });

    // (c) Định kỳ mỗi 30 phút khi tab đang mở.
    setInterval(() => {
        if (isPwaOnline()) updateRegistration('periodic');
    }, UPDATE_CHECK_INTERVAL_MS);

    // Khi worker mới đã activate sau khi được cấp phép → tải lại đúng lúc.
    // Chỉ reload khi có cờ cấp phép + chống vòng lặp 5 phút.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!__pwaUpdateApproved) return;
        if (reloadedRecently()) {
            __pwaUpdateApproved = false;
            return;
        }
        markReloadNow();
        window.location.reload();
    });
})();

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Khóa Back/Forward của trình duyệt
//  -----------------------------------------------------------------
//  Alt+← / Alt+→, nút Back/Forward trên remote/chuột, vuốt mép màn
//  hình cảm ứng... nếu làm trình duyệt điều hướng lịch sử thì trang
//  rời đi → mất fullscreen + mất phiên. Chốt 1 entry lịch sử và tự
//  đẩy lại ngay khi popstate.
// ================================================================
(function historyLock() {
  try {
    if (window.history && history.pushState) {
      history.pushState({ __vtLocked: true }, '');
      window.addEventListener('popstate', () => {
        history.pushState({ __vtLocked: true }, '');
      });
    }
  } catch (e) { /* noop */ }
})();

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Chặn nút chuột Back/Forward (4/5)
//  -----------------------------------------------------------------
//  Chrome điều hướng lịch sử trên nút 4/5 — chặn ở cả mousedown
//  (trước khi điều hướng kịp kích hoạt) + auxclick (phòng hờ).
//  Giữ nguyên handler mouseup hiện có (bấm nút 4/5 = mở menu).
// ================================================================
document.addEventListener('mousedown', (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
}, { passive: false });
document.addEventListener('auxclick', (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
}, { passive: false });

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Chặn vuốt mép màn hình cảm ứng
//  -----------------------------------------------------------------
//  Back-gesture của Android/iOS khởi phát từ mép trái/phải màn hình.
//  Vuốt ngang bắt đầu ≤24px từ mép → preventDefault để trình duyệt
//  không điều hướng Back/Forward. Chạy ĐỘC LẬP với universalInput
//  (vẫn hiệu lực khi game đang chạy / universalInput bị suspend).
// ================================================================
(function edgeSwipeGuard() {
  let edgeTouch = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    if (!t) return;
    edgeTouch = {
      x: t.clientX,
      y: t.clientY,
      edge: t.clientX < 24 || t.clientX > window.innerWidth - 24,
    };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!edgeTouch || !edgeTouch.edge) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - edgeTouch.x;
    const dy = t.clientY - edgeTouch.y;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      e.preventDefault(); // vuốt mép ngang = back gesture → chặn
    }
  }, { passive: false });
})();
