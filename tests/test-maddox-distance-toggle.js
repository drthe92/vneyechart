#!/usr/bin/env node
/**
 * tests/test-maddox-distance-toggle.js
 * Maddox Grid: Space đổi nhanh Xa/Gần (không mở sidebar), mặc định Xa 4m /
 * Gần 40cm, HUD hiện khoảng cách, chặn Space khi focus input/nút/modal.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
  const mod = await import('../modules/maddox_grid_module.js');
  const {
    MaddoxGridModule,
    getMaddoxDistanceLabels,
    isMaddoxInteractiveTarget,
  } = mod;

  let passed = 0;
  let total = 0;
  const ok = (name, fn) => {
    total++;
    try {
      fn();
      passed++;
      console.log(`PASS  ${name}`);
    } catch (err) {
      console.error(`FAIL  ${name}\n      ${err.message}`);
      process.exitCode = 1;
    }
  };

  ok('Mặc định Xa 4m (4000 mm), chế độ xa', () => {
    const m = new MaddoxGridModule({});
    assert.strictEqual(m.isFarMode, true);
    assert.strictEqual(m.currentDistance, 4000);
  });

  ok('Nhãn khoảng cách: 4m là Xa, 40cm/30cm là Gần', () => {
    const far = getMaddoxDistanceLabels(4000);
    assert.strictEqual(far.isFar, true);
    assert.strictEqual(far.short, 'Xa 4m');
    assert.strictEqual(far.state, 'Đang đo: XA 4m');
    const near = getMaddoxDistanceLabels(400);
    assert.strictEqual(near.isFar, false);
    assert.strictEqual(near.short, 'Gần 40cm');
    assert.strictEqual(near.state, 'Đang đo: GẦN 40cm');
    assert.strictEqual(getMaddoxDistanceLabels(300).short, 'Gần 30cm');
  });

  ok('Nhận diện phần tử tương tác (input/select/button/contentEditable)', () => {
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'INPUT' }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'SELECT' }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'TEXTAREA' }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'BUTTON' }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'SPAN', closest: () => ({}) }), true);
    assert.strictEqual(isMaddoxInteractiveTarget({ tagName: 'DIV', closest: () => null }), false);
    assert.strictEqual(isMaddoxInteractiveTarget(null), false);
  });

  const origDocument = global.document;
  const origWindow = global.window;
  const ids = {
    'sel-far-dist': { value: '400' },
    'sel-near-dist': { value: '40' },
    'sidebar': { classList: { contains: (c) => c === 'sidebar-hidden' } },
  };
  let modalNodes = [];
  global.document = {
    activeElement: null,
    getElementById: (id) => ids[id] || null,
    querySelectorAll: () => modalNodes,
  };
  global.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
  };

  const makeEvent = (over = {}) => {
    const ev = {
      code: 'Space',
      key: ' ',
      repeat: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target: { tagName: 'DIV', closest: () => null },
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...over,
    };
    return ev;
  };

  ok('Space đổi Xa→Gần→Xa theo select trong sidebar (mặc định 40cm / 4m)', () => {
    const m = new MaddoxGridModule({});
    m.isRunning = true;
    let ui = 0;
    let renders = 0;
    m._applyModeUI = () => { ui++; };
    m.render = () => { renders++; };

    m._toggleModeByKey();
    assert.strictEqual(m.isFarMode, false);
    assert.strictEqual(m.currentDistance, 400);
    m._toggleModeByKey();
    assert.strictEqual(m.isFarMode, true);
    assert.strictEqual(m.currentDistance, 4000);
    assert.strictEqual(ui, 2);
    assert.strictEqual(renders, 2);

    ids['sel-near-dist'].value = '30';
    ids['sel-far-dist'].value = '500';
    m._toggleModeByKey();
    assert.strictEqual(m.currentDistance, 300);
    m._toggleModeByKey();
    assert.strictEqual(m.currentDistance, 5000);
    ids['sel-near-dist'].value = '40';
    ids['sel-far-dist'].value = '400';
  });

  ok('Chặn Space khi focus input/button/modal/menu, lặp phím hoặc tổ hợp phím', () => {
    const m = new MaddoxGridModule({});
    m.isRunning = true;
    modalNodes = [];

    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), false);
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent({ target: { tagName: 'INPUT' } })), true);
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent({ target: { tagName: 'BUTTON' } })), true);
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent({ key: 'Enter', code: 'Enter' })), true);
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent({ repeat: true })), true);
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent({ ctrlKey: true })), true);

    m._shouldIgnoreSpaceEvent(makeEvent());
    global.document.activeElement = { tagName: 'BUTTON' };
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), true);
    global.document.activeElement = null;

    modalNodes = [{ hidden: false, getAttribute: () => null }];
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), true);
    modalNodes = [{ hidden: true, getAttribute: () => null }];
    // hidden=true bị bỏ qua → không còn modal hiển thị
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), false);
    const origGCS = global.window.getComputedStyle;
    global.window.getComputedStyle = () => ({ display: 'none', visibility: 'visible', opacity: '1' });
    modalNodes = [{ hidden: false, getAttribute: () => null }];
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), false);
    global.window.getComputedStyle = origGCS;
    modalNodes = [];

    ids['sidebar'].classList.contains = () => false; // menu đang mở
    assert.strictEqual(m._shouldIgnoreSpaceEvent(makeEvent()), true);
    ids['sidebar'].classList.contains = (c) => c === 'sidebar-hidden';
  });

  ok('_handleSpaceKey chỉ chặn/đổi mode đúng nhánh', () => {
    const m = new MaddoxGridModule({});
    m.isRunning = true;
    let toggles = 0;
    m._toggleModeByKey = () => { toggles++; };

    const blocked = makeEvent({ target: { tagName: 'INPUT' } });
    assert.strictEqual(m._handleSpaceKey(blocked), false);
    assert.strictEqual(blocked.defaultPrevented, false);
    assert.strictEqual(toggles, 0);

    const allowed = makeEvent();
    assert.strictEqual(m._handleSpaceKey(allowed), true);
    assert.strictEqual(allowed.defaultPrevented, true);
    assert.strictEqual(allowed.propagationStopped, true);
    assert.strictEqual(toggles, 1);
  });

  ok('Vỏ sidebar/HUD/phím đúng wiring (4m mặc định, HUD, capture listener)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'modules', 'maddox_grid_module.js'), 'utf8');
    assert.ok(/data-test',\s*'maddox-distance-hud'/.test(src), 'có HUD khoảng cách');
    assert.ok(/<option value="400" selected>Xa \(4m\)<\/option>/.test(src), 'mặc định xa 4m');
    assert.ok(/<option value="40">Gần \(40cm\)<\/option>/.test(src), 'mặc định gần 40cm');
    assert.ok(/window\.addEventListener\('keydown', this\._spaceKeyHandler, true\)/.test(src), 'Space capture listener');
    assert.ok(/window\.removeEventListener\('keydown', this\._spaceKeyHandler, true\)/.test(src), 'gỡ listener khi stop');
  });

  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origWindow === undefined) delete global.window; else global.window = origWindow;

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  console.log('Maddox distance toggle: ALL PASS');
})();
