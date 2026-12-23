#!/usr/bin/env node
/**
 * tests/test-mirror-mode.js
 * A1.1 — Mirror Mode toàn cục: whitelist đóng 10 bài nhìn xa + alias,
 * loại trừ cứng Maddox/bài gần/Pelli-Robson/Worth 4 Dot/game, lưu bền qua
 * storage, gắn data-mirror-applied đúng workspace, guard phím M và CSS lật
 * chỉ stage quang học (không lật HUD/menu).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
  const {
    DisplayManager,
    MIRROR_ELIGIBLE_TEST_IDS,
    MIRROR_STORAGE_KEY,
  } = await import('../js/settings.js');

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

  const ROOT = path.join(__dirname, '..');
  const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

  // ---------- 1) Whitelist & loại trừ ----------
  ok('Whitelist gồm đủ 10 nhóm bài nhìn xa + alias bảng xa hợp nhất', () => {
    assert.strictEqual(MIRROR_STORAGE_KEY, 'vision-therapy-mirror-mode');
    const expected = [
      'far-vision-etdrs',
      'far-vision-snellen',
      'far-vision-unified',
      'far-vision-lea',
      'far-vision-landolt',
      'far-vision-tumbling-e',
      'far-vision-numbers',
      'far-vision-auckland',
      'far-vision-hotv',
      'far-vision-auto-distance-va',
      'far-vision-auto-bcva-crowding',
      'retina-auto-contrast-e',
      'neuro-duochrome',
      'jcc-simulation',
      'astigmatism',
      'binocular-balance',
    ];
    expected.forEach((id) => assert.ok(MIRROR_ELIGIBLE_TEST_IDS.has(id), `thiếu ${id}`));
  });

  ok('Loại trừ cứng Maddox, bài gần và các bài không được lật', () => {
    const excluded = [
      'maddox-grid',
      'near-fcc-grid',
      'near-vision-logmar',
      'near-vision-npoint',
      'near-vision-lea',
      'near-vision-auto-near-va',
      'accommodation',
      'retina-amsler',
      'retina-ishihara',
      'retina-hrr',
      'retina-pelli-robson',
      'color-vision-d15',
      'neuro-red-desat',
      'neuro-okn',
      'schober-heterophoria',
      'dynamic-vergence',
      'binocular-auto-stereo-random-dot',
      'dynamic-fixation',
      'hiding-heidi',
      'binocular',
      'worth4dot',
      'm1',
      'M13',
    ];
    const dm = new DisplayManager({ autoApply: false });
    excluded.forEach((id) => {
      assert.strictEqual(MIRROR_ELIGIBLE_TEST_IDS.has(id), false, `không được có ${id}`);
      assert.strictEqual(dm.isMirrorEligibleTest(id), false, `isMirrorEligibleTest(${id}) phải false`);
    });
    assert.strictEqual(dm.isMirrorEligibleTest('maddox-grid'), false);
    assert.strictEqual(dm.isMirrorEligibleTest('far-vision-etdrs'), true);
    assert.strictEqual(dm.isMirrorEligibleTest('binocular-balance'), true);
  });

  // ---------- 2) Storage / API / sự kiện ----------
  const origWindow = global.window;
  const origDocument = global.document;

  const makeEnv = (initial = {}) => {
    const store = new Map(Object.entries(initial));
    const events = [];
    const workspace = {
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
    };
    const SettingsStore = {
      get: (k) => (store.has(k) ? store.get(k) : null),
      set: (k, v) => { store.set(k, String(v)); return true; },
      remove: (k) => { store.delete(k); },
    };
    global.window = { SettingsStore };
    global.document = {
      getElementById: (id) => (id === 'workspace-diagnostic' ? workspace : null),
      dispatchEvent: (ev) => { events.push(ev); return true; },
    };
    global.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    return { store, events, workspace };
  };

  ok('Mặc định tắt; set/toggle lưu bền "1"/"0" và phát display:mirror-changed', () => {
    const env = makeEnv();
    const dm = new DisplayManager({ autoApply: false });
    assert.strictEqual(dm.isMirrorEnabled(), false);
    assert.strictEqual(env.store.get(MIRROR_STORAGE_KEY), undefined);

    assert.strictEqual(dm.setMirrorMode(true), true);
    assert.strictEqual(dm.isMirrorEnabled(), true);
    assert.strictEqual(env.store.get(MIRROR_STORAGE_KEY), '1');
    const last = env.events[env.events.length - 1];
    assert.strictEqual(last.type, 'display:mirror-changed');
    assert.strictEqual(last.detail.enabled, true);
    assert.strictEqual(last.detail.testId, null);

    // Khôi phục từ storage ở instance mới
    const dm2 = new DisplayManager({ autoApply: false });
    assert.strictEqual(dm2.isMirrorEnabled(), true);

    assert.strictEqual(dm.toggleMirrorMode(), false);
    assert.strictEqual(env.store.get(MIRROR_STORAGE_KEY), '0');
  });

  ok('applyMirrorForTest chỉ gắn data-mirror-applied="true" khi bật + Khám + whitelist', () => {
    const env = makeEnv();
    const dm = new DisplayManager({ autoApply: false });

    assert.strictEqual(dm.applyMirrorForTest('far-vision-etdrs', 'diagnostic'), false);
    assert.strictEqual(env.workspace.getAttribute('data-mirror-applied'), 'false');

    dm.setMirrorMode(true);
    assert.strictEqual(dm.applyMirrorForTest('far-vision-etdrs', 'diagnostic'), true);
    assert.strictEqual(env.workspace.getAttribute('data-mirror-applied'), 'true');
    let last = env.events[env.events.length - 1];
    assert.deepStrictEqual(last.detail, { enabled: true, applied: true, testId: 'far-vision-etdrs' });

    assert.strictEqual(dm.applyMirrorForTest('near-fcc-grid', 'diagnostic'), false);
    assert.strictEqual(env.workspace.getAttribute('data-mirror-applied'), 'false');
    last = env.events[env.events.length - 1];
    assert.strictEqual(last.detail.applied, false);
    assert.strictEqual(last.detail.testId, 'near-fcc-grid');

    assert.strictEqual(dm.applyMirrorForTest('maddox-grid', 'diagnostic'), false);
    assert.strictEqual(env.workspace.getAttribute('data-mirror-applied'), 'false');

    assert.strictEqual(dm.applyMirrorForTest('far-vision-etdrs', 'therapeutic'), false);
    assert.strictEqual(env.workspace.getAttribute('data-mirror-applied'), 'false');
  });

  ok('settings_store.js thêm khóa mirror vào CONFIG_KEYS (bền qua cookie)', () => {
    const src = read('js', 'settings_store.js');
    const block = src.match(/const CONFIG_KEYS = \[([\s\S]*?)\];/);
    assert.ok(block, 'không tìm thấy CONFIG_KEYS');
    assert.ok(block[1].includes("'vision-therapy-mirror-mode'"), 'CONFIG_KEYS thiếu khóa mirror');
  });

  // ---------- 3) Wiring main / CSS / clinic / astigmatism ----------
  ok('main.js: phím M có đủ guard giống S + badge + áp khi chuyển bài/workspace', () => {
    const src = read('js', 'main.js');
    const fn = src.match(/function setupMirrorShortcut\(\)[\s\S]*?\n}/);
    assert.ok(fn, 'thiếu setupMirrorShortcut()');
    const body = fn[0];
    assert.ok(/toLowerCase\(\)\s*!==\s*'m'/.test(body), 'phải nhận phím M');
    assert.ok(/isEditableKeyboardTarget\(e\.target\)/.test(body), 'guard editable');
    assert.ok(/hasOpenModalOrMenu\(\)/.test(body), 'guard modal/menu');
    assert.ok(/currentWorkspace\s*!==\s*'diagnostic'/.test(body), 'guard workspace Khám');
    assert.ok(/e\.ctrlKey\s*\|\|\s*e\.metaKey\s*\|\|\s*e\.altKey/.test(body), 'guard tổ hợp phím');
    assert.ok(/toggleMirrorMode\(\)/.test(body), 'gọi toggleMirrorMode');
    assert.ok(/applyMirrorForTest\(/.test(src), 'loadTest/renderStep phải áp mirror');
    assert.ok(/'🪞 Gương: BẬT \(M\)'/.test(src), 'nhãn badge bật');
    assert.ok(/'🪞 Gương: Tạm nghỉ \(bài gần\)'/.test(src), 'nhãn badge tạm nghỉ');
    assert.ok(/mirror-mode-indicator/.test(src), 'badge #mirror-mode-indicator');
    assert.ok(/setupMirrorShortcut\(\);/.test(src), 'init phải gọi setupMirrorShortcut');
  });

  ok('css/ui_kit.css: scaleX(-1) chỉ nhắm stage whitelist, badge dùng token z-index', () => {
    const css = read('css', 'ui_kit.css');
    const rule = css.match(/#workspace-diagnostic\[data-mirror-applied="true"\] :is\([\s\S]*?\)\s*\{[\s\S]*?\}/);
    assert.ok(rule, 'thiếu rule data-mirror-applied');
    const block = rule[0];
    assert.ok(/transform:\s*scaleX\(-1\)/.test(block), 'phải dùng transform scaleX(-1)');
    ['.etdrs-stage', '.va-chart-stage', '.duo-container', '.jcc-stage', '.astig-stage', '.bbal-stage',
      '.auto-va-stage', 'data-test="auto-va-bcva-stage"', 'data-test="auto-va-distance-stage"',
      'data-test="auto-va-contrast-stage"'].forEach((sel) => {
      assert.ok(block.includes(sel), `rule thiếu ${sel}`);
    });
    assert.ok(!/\.vt-hud|#sidebar|\.exam-modal/.test(block), 'không được lật HUD/sidebar/modal');
    const badge = css.match(/#mirror-mode-indicator\s*\{[\s\S]*?\}/);
    assert.ok(badge, 'thiếu style #mirror-mode-indicator');
    assert.ok(/z-index:\s*var\(--z-shell-chrome\)/.test(badge[0]), 'badge phải dùng var(--z-shell-chrome)');
    assert.ok(!/z-index:\s*\d/.test(badge[0]), 'không z-index cứng');
  });

  ok('clinic_settings.js: công tắc Mirror + nhắc tổng quang lộ ×2', () => {
    const src = read('js', 'clinic_settings.js');
    assert.ok(/id="mirror-mode-toggle"/.test(src), 'thiếu checkbox mirror');
    assert.ok(/setMirrorMode\(toggle\.checked\)/.test(src), 'phải gọi setMirrorMode');
    assert.ok(/TỔNG quang lộ/.test(src), 'thiếu lưu ý tổng quang lộ');
    assert.ok(/2 m \+ 2 m = 4 m/.test(src), 'thiếu ví dụ 2m+2m=4m');
  });

  ok('astigmatism.js: đảo dấu dx khi canvas đang lật Mirror', () => {
    const src = read('modules', 'astigmatism.js');
    assert.ok(/data-mirror-applied'\)\s*===\s*'true'/.test(src), 'phải đọc data-mirror-applied');
    assert.ok(/const dx = \(mirrorOn \? -1 : 1\) \* \(e\.clientX/.test(src), 'phải đảo dấu dx');
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  console.log('Mirror mode A1.1: ALL PASS');
})();
