#!/usr/bin/env node
/**
 * tests/test-start-exam-modal-flow.js
 * Hồi quy 19/12: confirm "Tạo hồ sơ mới?" phải nổi TRÊN modal Bắt đầu khám
 * (--z-modal-top) và modal Bắt đầu khám phải đóng ngay khi xác nhận tạo hồ sơ,
 * không nằm lại che dialog/lặp submit trong lúc chờ Firestore.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
function ok(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

function makeStyle(overrides) {
  return Object.assign({ display: 'flex', visibility: 'visible', zIndex: 'auto' }, overrides || {});
}

(async () => {
  const ui = await import('../js/ui_helpers.js');

  // ---- 1) Phân tầng dialog: chỉ nâng khi có modal ở tầng --z-modal-top ----
  ok('xếp tầng dialog: modal 200 không nâng, modal 250/251 mới nâng', () => {
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, [200]), false);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, [200, 100]), false);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, [200, 250]), true);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, [251]), true);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, ['250']), true);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(250, null), false);
    assert.strictEqual(ui.shouldStackDialogOverTopLayer(NaN, [250]), false);
  });

  ok('applyDialogStacking: #start-exam-modal đang mở 250 → gắn class --top', () => {
    const root = {};
    const startModal = { _style: makeStyle({ zIndex: '250' }) };
    const baseModal = { _style: makeStyle({ zIndex: '200' }) };
    const doc = {
      documentElement: root,
      querySelectorAll: () => [startModal, baseModal],
    };
    const win = {
      getComputedStyle: (el) => (el === root
        ? { getPropertyValue: (name) => (name === '--z-modal-top' ? '250' : '') }
        : el._style),
    };
    const added = [];
    const overlay = { classList: { add: (cls) => added.push(cls) } };
    ui.applyDialogStacking(overlay, doc, win);
    assert.deepStrictEqual(added, ['vt-dialog-overlay--top']);

    // Modal top đang ẩn hoặc chỉ có modal nền 200 → giữ nguyên z 200.
    const hiddenStart = { _style: makeStyle({ display: 'none', zIndex: '250' }) };
    const added2 = [];
    const overlay2 = { classList: { add: (cls) => added2.push(cls) } };
    ui.applyDialogStacking(overlay2, {
      documentElement: root,
      querySelectorAll: () => [hiddenStart, baseModal],
    }, win);
    assert.deepStrictEqual(added2, []);

    // .cc-modal-overlay cũng ở --z-modal-top → cũng phải nâng dialog.
    const cc = { _style: makeStyle({ zIndex: '250' }) };
    const added3 = [];
    ui.applyDialogStacking({ classList: { add: (cls) => added3.push(cls) } }, {
      documentElement: root,
      querySelectorAll: () => [cc],
    }, win);
    assert.deepStrictEqual(added3, ['vt-dialog-overlay--top']);
  });

  // ---- 2) CSS + wiring: lớp dialog nằm trên modal Bắt đầu khám ----
  const css = fs.readFileSync(path.join(ROOT, 'css/exam_session.css'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');

  ok('CSS: dialog base 200, class --top dùng token modal-top + 1, modal Bắt đầu khám 250', () => {
    const baseRule = css.match(/\.vt-dialog-overlay\s*\{[^}]*\}/);
    const topRule = css.match(/\.vt-dialog-overlay\.vt-dialog-overlay--top\s*\{[^}]*\}/);
    const startRule = css.match(/#start-exam-modal\s*\{[^}]*\}/);
    assert.ok(baseRule, 'thiếu rule .vt-dialog-overlay');
    assert.ok(topRule, 'thiếu rule .vt-dialog-overlay--top');
    assert.ok(startRule, 'thiếu rule #start-exam-modal');
    assert.ok(/z-index\s*:\s*var\(--z-modal\)/.test(baseRule[0]), 'dialog base phải là --z-modal');
    assert.ok(/z-index\s*:\s*calc\(var\(--z-modal-top\)\s*\+\s*1\)/.test(topRule[0]),
      'dialog --top phải nằm trên --z-modal-top');
    assert.ok(/z-index\s*:\s*var\(--z-modal-top\)/.test(startRule[0]),
      '#start-exam-modal phải dùng --z-modal-top');
  });

  ok('main.js: cả showGlobalDialog và showGlobalConfirm đều gọi applyDialogStacking trước khi append', () => {
    const calls = mainSrc.match(/applyDialogStacking\(overlay,\s*document,\s*window\);/g) || [];
    assert.strictEqual(calls.length, 2, `mong đợi 2 lời gọi, có ${calls.length}`);
    assert.ok(/import\s*\{[^}]*applyDialogStacking[^}]*\}\s*from\s*'\.\/ui_helpers\.js'/.test(mainSrc),
      'main.js chưa import applyDialogStacking');
    const dialogStart = mainSrc.indexOf('function showGlobalDialog');
    const dialogAppend = mainSrc.indexOf('document.body.appendChild(overlay)', dialogStart);
    const dialogStack = mainSrc.indexOf('applyDialogStacking(overlay, document, window);', dialogStart);
    assert.ok(dialogStack > dialogStart && dialogStack < dialogAppend, 'showGlobalDialog xếp tầng sau append');
    const confirmStart = mainSrc.indexOf('function showGlobalConfirm');
    const confirmAppend = mainSrc.indexOf('document.body.appendChild(overlay)', confirmStart);
    const confirmStack = mainSrc.indexOf('applyDialogStacking(overlay, document, window);', confirmStart);
    assert.ok(confirmStack > confirmStart && confirmStack < confirmAppend, 'showGlobalConfirm xếp tầng sau append');
  });

  // ---- 3) Luồng thật exam_session_flow.js: confirm đúng, modal đóng trước khi ghi ----
  ok('flow: confirm tạo hồ sơ giữ modal dưới, xác nhận thì đóng modal ngay trước khi chờ Firestore', async () => {
    const elements = {
      'patient-name': { value: 'Nguyễn Văn A', disabled: false },
      'input_phone': { value: '0901234567' },
      'patient-yob': { value: '1990', disabled: false },
      'input_protocol': { value: 'exam' },
      'anonymous-check': { checked: false },
      'start-exam-form': { reset() { elements['start-exam-form'].resetCalls += 1; }, resetCalls: 0 },
      'exam-status-container': { style: {} },
    };
    const modal = { style: { display: 'flex' }, querySelector: () => null };
    const storage = new Map();
    const localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };
    let setCalled = false;
    let modalDisplayAtSet = null;
    let resolveSet = null;
    const patientRef = {
      get: () => Promise.resolve({ exists: false }),
      set: () => {
        setCalled = true;
        modalDisplayAtSet = modal.style.display;
        return new Promise((resolve) => { resolveSet = resolve; });
      },
    };
    const fakeDb = {
      collection: () => ({ doc: () => patientRef }),
    };

    const windowObj = {
      SettingsStore: {
        set: (k, v) => { localStorage.setItem(k, v); return true; },
        remove: (k) => { localStorage.removeItem(k); },
      },
      NetworkMonitor: { isOnline: () => true },
      __currentExam: null,
    };
    const sandbox = {
      window: windowObj,
      document: {
        getElementById: (id) => elements[id] || null,
        dispatchEvent: () => true,
        documentElement: {},
        fullscreenElement: null,
      },
      localStorage,
      navigator: { onLine: true },
      db: fakeDb,
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      alert: () => {},
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/exam_session_flow.js'), 'utf8'), sandbox, {
      filename: 'js/exam_session_flow.js',
    });
    const flow = windowObj.ExamSessionFlow;
    assert.ok(flow && typeof flow.handleSessionStart === 'function');

    flow.create({
      showModal: (m) => { if (m) m.style.display = 'flex'; },
      hideModal: (m) => { if (m) m.style.display = 'none'; },
      showToast: () => {},
      saveToHistory: () => true,
      updateComboBanner: () => {},
      compactHistory: () => {},
      vacuumSessions: () => 0,
      getStartExamBtn: () => null,
      getExamStatusText: () => null,
      getStartExamModal: () => modal,
    });

    let confirmOpts = null;
    windowObj.showGlobalConfirm = (msg, opts) => {
      confirmOpts = opts;
      return {};
    };

    await flow.handleSessionStart({ preventDefault() {} });
    assert.ok(confirmOpts, 'phải mở hộp thoại xác nhận tạo hồ sơ');
    assert.strictEqual(confirmOpts.title, 'Tạo hồ sơ mới?');
    assert.strictEqual(modal.style.display, 'flex', 'chưa xác nhận thì modal Bắt đầu khám còn nguyên để sửa');

    const creating = confirmOpts.onConfirm();
    assert.strictEqual(modal.style.display, 'none', 'vừa xác nhận phải đóng modal Bắt đầu khám ngay');
    assert.strictEqual(setCalled, true, 'phải gọi Firestore set');
    assert.strictEqual(modalDisplayAtSet, 'none', 'modal phải đóng TRƯỚC khi chờ set()');
    assert.strictEqual(windowObj.__currentExam, null, 'chưa xong set() thì chưa mở phiên');

    resolveSet();
    await creating;
    assert.ok(windowObj.__currentExam && /^0901234567_/.test(windowObj.__currentExam.patientId),
      `patientId sai: ${windowObj.__currentExam && windowObj.__currentExam.patientId}`);
    assert.strictEqual(elements['start-exam-form'].resetCalls, 1, 'mở phiên xong phải reset form');
  });

  ok('flow: tạo hồ sơ lỗi quyền → mở dialog lỗi, đóng dialog thì mở lại modal để sửa', async () => {
    const elements = {
      'patient-name': { value: 'Nguyễn Văn B', disabled: false },
      'input_phone': { value: '0901234568' },
      'patient-yob': { value: '1991', disabled: false },
      'input_protocol': { value: 'exam' },
      'anonymous-check': { checked: false },
      'start-exam-form': { reset() {} },
      'exam-status-container': { style: {} },
    };
    const modal = { style: { display: 'none' }, querySelector: () => null };
    const storage = new Map();
    const localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };
    const denyErr = new Error('Missing or insufficient permissions.');
    denyErr.code = 'permission-denied';
    const patientRef = {
      get: () => Promise.resolve({ exists: false }),
      set: () => Promise.reject(denyErr),
    };
    const windowObj = {
      SettingsStore: {
        set: (k, v) => { localStorage.setItem(k, v); return true; },
        remove: (k) => { localStorage.removeItem(k); },
      },
      NetworkMonitor: { isOnline: () => true },
      __currentExam: null,
      showGlobalDialog: (message, opts) => { windowObj.lastDialog = opts || {}; return {}; },
    };
    const sandbox = {
      window: windowObj,
      document: {
        getElementById: (id) => elements[id] || null,
        dispatchEvent: () => true,
        documentElement: {},
        fullscreenElement: null,
      },
      localStorage,
      navigator: { onLine: true },
      db: { collection: () => ({ doc: () => patientRef }) },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      alert: () => {},
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/exam_session_flow.js'), 'utf8'), sandbox, {
      filename: 'js/exam_session_flow.js',
    });
    const flow = windowObj.ExamSessionFlow;
    flow.create({
      showModal: (m) => { if (m) m.style.display = 'flex'; },
      hideModal: (m) => { if (m) m.style.display = 'none'; },
      showToast: () => {},
      saveToHistory: () => true,
      updateComboBanner: () => {},
      compactHistory: () => {},
      vacuumSessions: () => 0,
      getStartExamBtn: () => null,
      getExamStatusText: () => null,
      getStartExamModal: () => modal,
    });

    await flow.createNewPatientRecord();
    assert.ok(windowObj.lastDialog, 'phải báo dialog lỗi kết nối/quyền');
    assert.strictEqual(modal.style.display, 'none', 'trong lúc dialog lỗi mở, modal chưa bật lại');
    assert.strictEqual(typeof windowObj.lastDialog.onClose, 'function', 'dialog lỗi phải có onClose mở lại modal');
    windowObj.lastDialog.onClose();
    assert.strictEqual(modal.style.display, 'flex', 'đóng dialog lỗi phải mở lại modal Bắt đầu khám');
    assert.strictEqual(windowObj.__currentExam, null, 'lỗi quyền không được mở phiên giả');
  });

  console.log(`\nRESULT: ${passed}/6 PASS`);
  console.log('Start-exam modal/confirm flow: ALL PASS');
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
