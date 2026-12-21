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
import fccNearGridModule  from '../modules/fcc_near_grid.js';

// ----- Neuro-ophthalmology modules -----
import neuroOknModule from '../modules/neuro_okn.js';
import redDesatModule from '../modules/red_desat.js';
import duochromeModule from '../modules/duochrome_test.js';
import jccSimulationModule from '../modules/astigmatism_jcc.js';
import binocularBalanceModule from '../modules/binocular_balance.js';
import refractionSummaryModule from '../modules/refraction_summary.js';
import autoStereoRandomDotModule from '../modules/auto_stereo_random_dot.js';
import schoberTestModule from '../modules/schober_test.js';
import dynamicFixationModule from '../modules/dynamic_fixation.js';
import hidingHeidiModule from '../modules/hiding_heidi.js';
import dynamicVergence from '../modules/dynamic_vergence.js';
import accommodationModule from '../modules/accommodation_test.js';
import binocularNearAssessmentModule from '../modules/binocular_near_assessment.js';
import aniseikoniaCyclotorsionModule from '../modules/aniseikonia_cyclotorsion.js';
import oculomotorDemModule from '../modules/oculomotor_dem.js';

// ----- Maddox Grid (Heterophoria) -----
import { MaddoxGridModule } from '../modules/maddox_grid_module.js';
import { loadAnaglyphColors } from '../modules/crosstalk.js';
import { generateTherapyReportHTML } from './therapy_report.js';
// B8 phần 7: sidebar menu + D-pad/focus trap Modal (tách từ main.js)
import { setupSidebar, highlightMenuItem } from './sidebar_nav.js';
import { isEditableKeyboardTarget, hasOpenModalOrMenu, findVisibleSaveButton, applyDialogStacking } from './ui_helpers.js';
import { isValidRemoteTestId, getRemoteTest } from './remote_catalog.js';
// Đợt 4: adapter Remote cho 23 bài Khám còn lại (tự đăng ký window.__remoteAdapters).
import './remote_adapters.js';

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
  const calibrated = typeof window.isCalibrationValid === 'function' ? window.isCalibrationValid() : true;
  const testRegistered = Object.prototype.hasOwnProperty.call(TEST_DISTANCE_GROUPS, testId);
  const noCalibrationGate = CALIBRATION_NO_GATE_IDS.has(testId);
  if (testRegistered && !noCalibrationGate && !calibrated) {
    // Cổng cứng: Amsler/Pelli-Robson bắt buộc hiệu chuẩn, không có
    // đường "Xem demo" (kích thước vật lý sai sẽ làm kết quả vô nghĩa).
    if (CALIBRATION_HARD_GATE_IDS.has(testId)) {
      const locked = TEST_DISTANCE_M[testId];
      const msg = 'Bài test ' + (testId || '') + ' bắt buộc hiệu chuẩn màn hình (thẻ tín dụng/CCCD)'
        + (locked ? ' vì cự ly khóa ' + locked + ' m.' : '.')
        + '\n\nVui lòng hiệu chỉnh kích thước trước khi đo. Quá trình chỉ mất ~30 giây.';
      if (typeof window.showGlobalConfirm === 'function') {
        window.__calibrationGateShown = true;
        window.showGlobalConfirm(msg, {
          title: 'Bắt buộc hiệu chuẩn trước khi đo',
          confirmText: '▶ Hiệu chỉnh ngay',
          cancelText: '↩ Quay lại',
          type: 'warning',
          onConfirm: () => {
            window.__afterCalibration = () => loadTest(testId, steps);
            if (window.__ccCal) window.__ccCal.showModal();
          }
        });
      } else {
        alert('Bắt buộc hiệu chuẩn màn hình trước khi đo bài ' + (testId || '') + '.');
      }
      return; // gate cứng: không cho vào test khi chưa hiệu chuẩn
    }
    // Cổng mềm (vd Ishihara khóa 0.75 m): vẫn cho xem demo một lần trong phiên.
    if (!isDemoUncalibrated) {
      const locked = TEST_DISTANCE_M[testId];
      const msg = 'Bài test ' + (testId || '') + ' cần hiệu chuẩn màn hình (thẻ tín dụng) để cho kết quả đo chính xác.'
        + (locked ? '\nCự ly khóa của bài: ' + locked + ' m.' : '')
        + '\n\nVui lòng đặt thẻ tín dụng/CCCD lên màn hình và hiệu chỉnh kích thước. Quá trình chỉ mất ~30 giây.';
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
            // Cho xem demo: gắn cờ để báo cáo đánh dấu "chưa hiệu chuẩn"
            try { sessionStorage.setItem('vision-demo-uncalibrated', '1'); } catch (e) { /* ignore */ }
            loadTest(testId, steps);
          }
        });
      } else {
        alert('Bắt buộc hiệu chuẩn màn hình trước khi đo.');
      }
      return; // chặn lần đầu, chờ user chọn
    }
  }

  // Cleanup previous module (e.g., OKN render loop)
  const prevMod = getTestModule(state.currentTest);
  if (prevMod && typeof prevMod.cleanup === 'function') {
    prevMod.cleanup();
  }

  // Xóa DOM bài cũ trước khi render bài mới: tránh test/người dùng thấy link
  // docs hoặc nội dung của bài trước trong lúc module async đang tải.
  const boardBeforeRender = document.getElementById('display-board');
  if (boardBeforeRender) boardBeforeRender.innerHTML = '';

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
 * Đăng ký ĐỦ 27/27 test trong menu (kèm alias cũ). KHÔNG còn fallback FAR
 * im lặng: testId không đăng ký sẽ báo lỗi rõ và từ chối áp khoảng cách.
 */
const TEST_DISTANCE_GROUPS = Object.freeze({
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
  'binocular': 'FAR',
  'binocular-balance': 'FAR',
  // A6: biểu mẫu tổng hợp Xa (4 m) + Gần (40 cm) — giữ preset Xa khi quay lại ETDRS/Snellen.
  'emr-refraction-summary': 'FAR',
  // ----- Nhìn Gần -----
  'near-vision-logmar': 'NEAR',
  'near-vision-lea': 'NEAR',
  'near-vision-npoint': 'NEAR',
  'near-fcc-grid': 'NEAR',
  'near-vision-auto-near-va': 'NEAR',
  'neuro-okn': 'NEAR',
  'binocular-auto-stereo-random-dot': 'NEAR',
  // Schober, Stereo (auto), Red Desaturation đều đo ở cự ly gần 40cm.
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
  // Điều tiết & Flipper đo ở cự ly gần (NPA/Tiêu bản nhìn gần ~40 cm).
  'accommodation': 'NEAR',
  // A2: CISS · NPC · NRA/PRA — tiêu bản nhìn gần/NPC chuẩn 40 cm (khóa 0.4 m).
  'binocular-near-assessment': 'NEAR',
  // A4: Aniseikonia & Cyclotorsion — mặc định Gần (Awaya / Double Maddox gần).
  'binocular-aniseikonia-cyclotorsion': 'NEAR',
  // A5: Vận nhãn đọc số kiểu DEM — chuẩn đọc gần 40 cm.
  'binocular-oculomotor-dem': 'NEAR',
  // Võng mạc: Amsler/Pelli-Robson/Ishihara có override cự ly khóa bên dưới.
  'retina-amsler': 'NEAR',
  'retina-ishihara': 'NEAR',
  'retina-pelli-robson': 'NEAR',
  // Nhi khoa: Định thị & Hiding Heidi chỉ hiện chip khoảng cách, không gate.
  'dynamic-fixation': 'NEAR',
  'hiding-heidi': 'NEAR',
});

/**
 * Cự ly khóa cứng của một số bài không dùng 2 preset chung (Xa 4m / Gần 0.4m).
 * Tra TRƯỚC nhóm; chỉ đổi distanceM đang active cho bài đó, không sửa preset
 * chung nên không ảnh hưởng bài khác. Object.freeze để không bị ghi đè.
 * - Pelli-Robson: chữ 49 mm tại cự ly khóa 1 m.
 * - Amsler: lưới vật lý 100 mm tại cự ly khóa 0.33 m.
 * - Điều tiết: tiêu bản nhìn gần 40 cm (0.4 m).
 * - Ishihara: chuẩn đọc ở 75 cm (0.75 m) theo hướng dẫn test.
 */
const TEST_DISTANCE_M = Object.freeze({
  'retina-pelli-robson': 1,
  'retina-amsler': 0.33,
  'accommodation': 0.4,
  'near-fcc-grid': 0.4,
  'binocular-near-assessment': 0.4,
  'binocular-oculomotor-dem': 0.4,
  'retina-ishihara': 0.75,
});

/** Cổng hiệu chuẩn cứng — bắt buộc, không cho "Xem demo". */
const CALIBRATION_HARD_GATE_IDS = new Set([
  'retina-amsler',
  'retina-pelli-robson',
]);

/** Chỉ hiện chip khoảng cách, không mở cổng hiệu chuẩn. */
const CALIBRATION_NO_GATE_IDS = new Set([
  'dynamic-fixation',
  'hiding-heidi',
  'emr-refraction-summary',
  'binocular-near-assessment',
]);

/**
 * Các bài test CÓ ĐỌC biến khoảng cách (window.__calibrator.distanceM) hoặc
 * cần ghi nhận đúng cự ly đã đo → hiển thị chip "Đo tại: X m".
 * Bài không dùng khoảng cách (astigmatism/jcc/maddox/binocular) sẽ KHÔNG hiện chip.
 * Dynamic Fixation & Hiding Heidi: chỉ chip (không gate hiệu chuẩn).
 */
const DISTANCE_INDICATOR_IDS = new Set([
  'far-vision-etdrs',
  'far-vision-snellen',
  'far-vision-unified',
  'far-vision-lea',
  'far-vision-landolt',
  'far-vision-tumbling-e',
  'far-vision-numbers',
  'far-vision-auckland',
  'far-vision-hotv',
  'far-vision-auto-bcva-crowding',
  'far-vision-auto-distance-va',
  'near-vision-logmar',
  'near-vision-lea',
  'near-vision-npoint',
  'near-fcc-grid',
  'near-vision-auto-near-va',
  'retina-auto-contrast-e',
  'neuro-duochrome',
  'jcc-simulation',
  'binocular-balance',
  'schober-heterophoria',
  'binocular',
  // Bài nhìn gần có đọc window.__calibrator.distanceM (prism→mm, disparity)
  // hoặc cần ghi nhận đúng cự ly đã đo → hiện chip "Đo tại: X m".
  'dynamic-vergence',
  'binocular-stereo',
  // Điểm vào Stereo duy nhất (alias 'binocular-stereo' vẫn trỏ về engine này).
  'binocular-auto-stereo-random-dot',
  'retina-ishihara',
  'retina-pelli-robson',
  'retina-amsler',
  'retina-hrr',
  'neuro-red-desat',
  'neuro-okn',
  'color-vision-d15',
  'accommodation',
  'binocular-near-assessment',
  'binocular-aniseikonia-cyclotorsion',
  'binocular-oculomotor-dem',
  'dynamic-fixation',
  'hiding-heidi',
]);

/**
 * Nhóm khoảng cách động của bài test: module có `getDistanceGroup()` trả
 * 'FAR' | 'NEAR' theo chế độ Xa/Gần đang chọn thì ưu tiên dùng; ngược lại
 * giữ nhóm tĩnh trong TEST_DISTANCE_GROUPS. Vẫn từ chối testId chưa đăng ký.
 * @param {string} testId
 * @returns {'FAR'|'NEAR'|null}
 */
function resolveDistanceGroup(testId) {
  if (!Object.prototype.hasOwnProperty.call(TEST_DISTANCE_GROUPS, testId)) return null;
  const mod = getTestModule(testId);
  if (mod && typeof mod.getDistanceGroup === 'function') {
    try {
      const dynamicGroup = mod.getDistanceGroup();
      if (dynamicGroup === 'FAR' || dynamicGroup === 'NEAR') return dynamicGroup;
    } catch (e) { /* fallback nhóm tĩnh */ }
  }
  return TEST_DISTANCE_GROUPS[testId];
}

/**
 * Cự ly mục tiêu của bài test: override khóa cứng nếu có, ngược lại theo
 * preset nhóm FAR/NEAR. Trả null nếu testId chưa đăng ký.
 * @param {string} testId
 * @returns {number|null}
 */
function getExpectedDistanceForTest(testId) {
  if (!Object.prototype.hasOwnProperty.call(TEST_DISTANCE_GROUPS, testId)) return null;
  if (Object.prototype.hasOwnProperty.call(TEST_DISTANCE_M, testId)) {
    return TEST_DISTANCE_M[testId];
  }
  const cal = window.__calibrator;
  if (!cal) return null;
  const group = resolveDistanceGroup(testId);
  if (group === 'NEAR') return parseFloat(cal.distanceNearM) || 0.4;
  return parseFloat(cal.distanceFarM) || 4;
}

/**
 * Áp dụng khoảng cách khám đúng nhóm của bài test (Nhìn Xa / Nhìn Gần).
 * Giá trị được lấy từ window.__calibrator.distanceFarM / distanceNearM
 * (2 cấu hình độc lập, lưu vĩnh viễn trong localStorage).
 * Test chưa đăng ký → KHÔNG fallback FAR im lặng: log lỗi + trả false.
 * @param {string} testId
 * @returns {boolean} true nếu đã đổi khoảng cách active
 */
function applyDistanceGroup(testId) {
  if (!testId) return false;
  const cal = window.__calibrator;
  if (!cal) return false;

  if (!Object.prototype.hasOwnProperty.call(TEST_DISTANCE_GROUPS, testId)) {
    console.error(`[Main] Test "${testId}" chưa đăng ký trong TEST_DISTANCE_GROUPS — từ chối fallback FAR.`);
    return false;
  }
  const group = resolveDistanceGroup(testId);

  let changed = false;

  // Cự ly khóa cứng theo từng bài (Pelli 1m / Amsler 0.33m / Điều tiết 0.4m /
  // Ishihara 0.75m): áp thẳng distanceM, KHÔNG đổi preset chung 0.4m/4m.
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

  applyDialogStacking(overlay, document, window);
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

  applyDialogStacking(overlay, document, window);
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
    durationSeconds: durationSeconds,
    metrics: { customData: window.__comboResults }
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
registerTestModule(autoStereoRandomDotModule); // id: 'binocular-auto-stereo-random-dot'
// Gộp stereo (SPEC-STEREO-MERGE): 1 engine duy nhất. Alias testId cũ
// 'binocular-stereo' → cùng module để deep-link / bản ghi EMR cũ không gãy.
testModules['binocular-stereo'] = autoStereoRandomDotModule;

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
registerTestModule(fccNearGridModule);     // id: 'near-fcc-grid'

// ----- Neuro‑ophthalmology sub‑modules (accordion) -----
registerTestModule(redDesatModule);        // id: 'neuro-red-desat'
registerTestModule(neuroOknModule);        // id: 'neuro-okn'
registerTestModule(duochromeModule);       // id: 'neuro-duochrome'

registerTestModule(jccSimulationModule);   // id: 'jcc-simulation'
registerTestModule(binocularBalanceModule); // id: 'binocular-balance'

// ----- A6: Tóm tắt Khúc xạ & Hai mắt (EMR) — Khuôn A dọc -----
registerTestModule(refractionSummaryModule); // id: 'emr-refraction-summary'

// ----- A2: Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA) — Khuôn A dọc -----
registerTestModule(binocularNearAssessmentModule); // id: 'binocular-near-assessment'

// ----- A4: Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh) — Khuôn B 2 tab -----
registerTestModule(aniseikoniaCyclotorsionModule); // id: 'binocular-aniseikonia-cyclotorsion'

// ----- A5: Vận nhãn đọc số kiểu DEM (DEM-Style) — Khuôn B bảng số -----
registerTestModule(oculomotorDemModule); // id: 'binocular-oculomotor-dem'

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
      chip.addEventListener('click', () => {
        if (window.__calibrator && typeof window.__calibrator.showModal === 'function') {
          window.__calibrator.showModal();
        }
      });
      document.body.appendChild(chip);
    }
    const expectedM = getExpectedDistanceForTest(testId);
    const mismatch = expectedM !== null && Math.abs(distanceM - expectedM) > 0.001;
    chip.textContent = mismatch
      ? `Đo tại: ${distanceM} m ⚠️ lệch preset (${expectedM} m)`
      : `Đo tại: ${distanceM} m`;
    chip.dataset.presetMismatch = mismatch ? 'true' : 'false';
    chip.classList.toggle('is-preset-mismatch', mismatch);
    chip.setAttribute('title', mismatch
      ? `Khoảng cách đang áp dụng ${distanceM} m lệch mốc ${expectedM} m — bấm để chỉnh`
      : 'Bấm để mở cài đặt khoảng cách');
    chip.style.display = 'block';
  } else if (chip) {
    chip.style.display = 'none';
  }
  updateMirrorIndicator();
}

/**
 * Mirror Mode (A1.1): badge chỉ đọc ở góc màn hình khi bật gương và sidebar đóng.
 * Bài thuộc whitelist: "🪞 Gương: BẬT (M)"; bài ngoài whitelist: "Tạm nghỉ".
 */
function updateMirrorIndicator() {
  const dm = displayManager || (typeof window !== 'undefined' ? window.__displayManager : null);
  const enabled = !!(dm && typeof dm.isMirrorEnabled === 'function' && dm.isMirrorEnabled());
  const sidebar = document.getElementById('sidebar');
  const sidebarVisible = sidebar && !sidebar.classList.contains('sidebar-hidden');
  let badge = document.getElementById('mirror-mode-indicator');

  if (!enabled || sidebarVisible) {
    if (badge) badge.style.display = 'none';
    return;
  }
  if (!badge) {
    badge = document.createElement('div');
    badge.id = 'mirror-mode-indicator';
    badge.setAttribute('role', 'status');
    badge.setAttribute('aria-live', 'polite');
    document.body.appendChild(badge);
  }
  const eligible = !!(dm && typeof dm.isMirrorEligibleTest === 'function' && dm.isMirrorEligibleTest(state.currentTest));
  badge.textContent = eligible ? '🪞 Gương: BẬT (M)' : '🪞 Gương: Tạm nghỉ (bài gần)';
  badge.dataset.mirrorEligible = eligible ? 'true' : 'false';
  badge.style.display = 'block';
}

/** Áp trạng thái gương cho bài + workspace hiện tại và cập nhật badge. */
function applyMirrorForCurrentTest() {
  const dm = displayManager || (typeof window !== 'undefined' ? window.__displayManager : null);
  if (dm && typeof dm.applyMirrorForTest === 'function') {
    dm.applyMirrorForTest(state.currentTest, currentWorkspace);
  }
  updateMirrorIndicator();
}

/** Phím M (A1.1): bật/tắt Mirror Mode với đầy đủ guard giống phím S. */
function setupMirrorShortcut() {
  if (window.__vtMirrorShortcutBound) return;
  window.__vtMirrorShortcutBound = true;

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (String(e.key || '').toLowerCase() !== 'm') return;
    if (isEditableKeyboardTarget(e.target)) return;
    if (hasOpenModalOrMenu()) return;
    if (currentWorkspace !== 'diagnostic') return;
    const dm = displayManager || window.__displayManager;
    if (!dm || typeof dm.toggleMirrorMode !== 'function') return;
    dm.toggleMirrorMode();
    e.preventDefault();
  });

  // Toggle từ bất kỳ nguồn nào (phím M, modal Cài đặt) → áp lại cho bài hiện tại.
  // applyMirrorForTest() phát lại sự kiện kèm testId nên chỉ xử lý khi testId null.
  document.addEventListener('display:mirror-changed', (e) => {
    if (e.detail && e.detail.testId == null) applyMirrorForCurrentTest();
  });

  applyMirrorForCurrentTest();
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
  applyMirrorForCurrentTest();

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
//  UniversalInput Wiring
// ================================================================

/** @type {UniversalInput|null} - Global reference to UniversalInput instance */
let universalInput = null;

/** @type {RemoteHost|null} - Remote v3 (LAN + Firestore song song) */
let remoteHost = null;

/** Phát mirror hiện tại lên các kênh Remote v3. An toàn khi Remote tắt. */
function publishRemoteMirror(state, opts) {
  if (!remoteHost) return;
  try { remoteHost.publishMirror(state, opts); } catch (e) { /* Remote là tuỳ chọn */ }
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
  setupUnifiedSaveShortcut();
  return universalInput;
}

/**
 * Pre-B9 B1 #6 — Phím S = Lưu kết quả thống nhất mọi test.
 * Không kích hoạt khi focus INPUT/SELECT/TEXTAREA, khi modal/menu đang mở,
 * hoặc khi module tự giữ S cho phím chuyên môn (vd Định thị Phase 3: S=Steady).
 * ETDRS/Ishihara/Red Desat không còn listener S riêng → không bắn đúp.
 */
function setupUnifiedSaveShortcut() {
  if (window.__vtSaveShortcutBound) return;
  window.__vtSaveShortcutBound = true;

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (String(e.key || '').toLowerCase() !== 's') return;
    if (isEditableKeyboardTarget(e.target)) return;
    if (hasOpenModalOrMenu()) return;
    if (currentWorkspace !== 'diagnostic') return;

    const board = document.getElementById('display-board');
    if (!board || board.hidden || board.getClientRects().length === 0) return;
    const mod = getTestModule(state.currentTest);
    if (!mod) return;
    if (typeof mod.ownsSaveShortcut === 'function' && mod.ownsSaveShortcut(e)) return;

    let handled = false;
    if (typeof mod.handleSaveShortcut === 'function') {
      handled = mod.handleSaveShortcut(e) !== false;
    } else {
      const saveBtn = findVisibleSaveButton(board);
      if (saveBtn) {
        saveBtn.click();
        handled = true;
      }
    }
    if (handled) e.preventDefault();
  });
}

/**
 * Có modal/dialog chặn toàn cục đang mở trên màn chính không (bỏ qua panel Remote).
 * Dùng cho guard lệnh Remote v3 (SELECT_TEST + điều khiển bài).
 */
function hasBlockingHostModal() {
  if (typeof document === 'undefined') return false;
  const sel = '.exam-modal, .modal-optimized, .global-dialog-overlay, .cc-modal-overlay, ' +
    '.calib-modal-overlay, .okn-warning-overlay, .vt-dialog-overlay, .custom-modal, #global-result-modal';
  try {
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      if (!el || el.hidden) continue;
      if (el.id === 'remote-panel-overlay') continue;
      if (typeof el.closest === 'function' && el.closest('.remote-modal-overlay')) continue;
      if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) continue;
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
      return true;
    }
  } catch (e) { /* ignore */ }
  return false;
}

/**
 * SELECT_TEST từ Remote v3: chọn 1 trong 27 bài Khám trên Host.
 * Guard: danh mục 27 bài, game Huấn luyện chưa kết thúc, modal toàn cục,
 * cổng hiệu chuẩn mềm/cứng (loadTest không đổi state.currentTest).
 * @param {string} testId
 * @returns {{ok:boolean, message:string}}
 */
function selectTest(testId) {
  const id = String(testId || '').trim();
  if (!isValidRemoteTestId(id)) {
    return { ok: false, message: 'Bài không có trong danh mục 27 bài' };
  }
  const mod = getTestModule(id);
  if (!mod) {
    return { ok: false, message: 'Không tìm thấy bài test trên màn chính' };
  }

  if (currentWorkspace === 'therapeutic') {
    const game = (typeof window !== 'undefined' && window.therapeuticMenu)
      ? window.therapeuticMenu.currentGame : null;
    if (game && game.gameOver !== true) {
      return {
        ok: false,
        message: 'Đang chạy bài tập M1 — hãy Dừng & Lưu trước khi đổi bài',
      };
    }
    ensureDiagnosticWorkspace();
  }

  if (hasBlockingHostModal()) {
    return { ok: false, message: 'Màn chính đang mở hộp thoại — hãy đóng trên màn chính' };
  }

  cancelCombo();
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.add('sidebar-hidden');
  highlightMenuItem(id);
  applyDistanceGroup(id);
  loadTest(id, mod.steps);
  updateDistanceIndicator();

  if (state.currentTest !== id) {
    const msg = 'Màn chính cần hiệu chuẩn thẻ tín dụng trước khi mở bài này';
    try {
      const curMod = getTestModule(state.currentTest);
      let curState = {};
      if (curMod && typeof curMod.getMirrorState === 'function') {
        curState = curMod.getMirrorState() || {};
      }
      publishRemoteMirror({ ...curState, warning: msg }, { force: true });
    } catch (e) { /* không chặn luồng trả kết quả */ }
    return { ok: false, message: msg };
  }

  const info = getRemoteTest(id);
  return { ok: true, message: `Đã mở bài ${info ? info.label : (mod.label || id)}` };
}

/** Adapter Remote cho 27 bài (đợt 4 nối remote_adapters.js qua global). */
function getActiveAdapter(testId) {
  try {
    if (typeof window !== 'undefined' && window.__remoteAdapters) {
      const reg = window.__remoteAdapters;
      if (typeof reg.getAdapter === 'function') return reg.getAdapter(testId) || null;
      if (typeof reg.get === 'function') return reg.get(testId) || null;
    }
  } catch (e) { /* ignore */ }
  return null;
}

/**
 * Khởi tạo Remote Host v3: tự khởi động nền dual-transport LAN + Firestore.
 * Nút QR trên sidebar-header mở panel quản trị link/khoá.
 */
function setupRemoteHost() {
  remoteHost = new RemoteHost({
    input: universalInput,
    getTestId: () => state.currentTest,
    getModule: (id) => getTestModule(id),
    getWorkspace: () => currentWorkspace,
    hasExamSession: () => !!window.__currentExam,
    selectTest,
    getActiveAdapter,
  });
  remoteHost.init();
  window.__remoteHost = remoteHost;
  window.__remotePublishMirror = publishRemoteMirror;
  window.__remoteSelectTest = selectTest;
  window.__remoteGetActiveAdapter = getActiveAdapter;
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
  window.__ccCal = ccCal;  // Expose for cross-module access (e.g., Schober/Stereo warning)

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

  // Đồng bộ chỉ báo khoảng cách + badge gương với workspace mới
  applyMirrorForCurrentTest();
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
  window.__TEST_DISTANCE_GROUPS = TEST_DISTANCE_GROUPS;
  window.__TEST_DISTANCE_M = TEST_DISTANCE_M;
  window.__getExpectedDistanceForTest = getExpectedDistanceForTest;

  // B8 phần 7: deps tiêm từ closure main.js — getter cho universalInput vì
  // setupSidebar() chạy TRƯỚC setupInput() (lúc đó universalInput còn null).
  setupSidebar({
    getState: () => state,
    getUniversalInput: () => universalInput,
    getTestModule,
    applyDistanceGroup,
    renderStep,
    updateDistanceIndicator,
    cancelCombo,
    loadTest,
  });
  setupInput();
  setupRemoteHost();
  setupDisplay();
  setupMirrorShortcut();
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
          if (typeof window.showGlobalConfirm === 'function') {
            window.showGlobalConfirm(
              `Trang bị đang dùng khác màn hình lúc hiệu chuẩn (${savedFp} → ${currentFp}).\n\n` +
              'Vui lòng hiệu chỉnh lại thẻ tín dụng để đảm bảo kết quả đo chính xác.',
              {
                title: 'Đổi màn hình — Cần hiệu chỉnh lại',
                type: 'warning',
                confirmText: '▶ Hiệu chỉnh ngay',
                cancelText: 'Bỏ qua',
                onConfirm: () => {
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
      metrics: e.detail.metrics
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
