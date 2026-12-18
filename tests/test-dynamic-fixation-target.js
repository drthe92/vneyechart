#!/usr/bin/env node
/**
 * tests/test-dynamic-fixation-target.js
 * Kiểm tra Định thị Nhi khoa (dynamic_fixation.js):
 * - Cỡ vật tiêu 2,5–3,0 cm (user duyệt 18/12/2026) — cũ 1,5 cm; scale pxPerMm.
 * - Nhiều kiểu icon khác nhau (sao/tim/hoa/bướm), path hợp lệ và phân biệt.
 * - Tự đổi icon + bíp mỗi 1,5s; interval clear khi sang Phase 3/cleanup/đóng phiên.
 * - Nút tắt tiếng chặn bíp nhưng icon vẫn đổi.
 */
'use strict';

const assert = require('assert');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const mod = await import('../modules/dynamic_fixation.js');
  const {
    FIXATION_TARGET_SIZE_CM,
    FIXATION_TARGET_RANGE_CM,
    FIXATION_AUTO_INTERVAL_MS,
    FIXATION_FALLBACK_SIZE_PX,
    FIXATION_TARGET_ICONS,
    getFixationTargetPx,
  } = mod;
  const dfx = mod.default;

  let passed = 0;
  const ok = (name, fn) => {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  };

  function makeFake() {
    const fake = Object.create(dfx);
    const attrs = {};
    fake._star = {
      attrs,
      setAttribute(k, v) { attrs[k] = String(v); },
    };
    fake._targetSizePx = getFixationTargetPx(3.78);
    fake._iconIndex = 0;
    fake._colorIndex = 0;
    fake._muted = false;
    fake._audioContext = null;
    fake._currentPhase = 2;
    fake._autoTimerId = null;
    fake._svg = { isConnected: true };
    fake._animFrameId = null;
    fake._audioContextClose = 0;
    return fake;
  }

  const fakeTimers = (fn) => {
    const origSet = global.setInterval;
    const origClear = global.clearInterval;
    const captured = { fn: null, ms: null, cleared: [] };
    let nextId = 100;
    global.setInterval = (cb, ms) => {
      captured.fn = cb;
      captured.ms = ms;
      return ++nextId;
    };
    global.clearInterval = (id) => { captured.cleared.push(id); };
    try {
      fn(captured);
    } finally {
      global.setInterval = origSet;
      global.clearInterval = origClear;
    }
  };

  ok('Cỡ vật tiêu 2,5–3,0 cm (duyệt 18/12), lớn hơn cỡ cũ 1,5 cm', () => {
    assert.ok(Array.isArray(FIXATION_TARGET_RANGE_CM));
    assert.strictEqual(FIXATION_TARGET_RANGE_CM[0], 2.5);
    assert.strictEqual(FIXATION_TARGET_RANGE_CM[1], 3.0);
    assert.ok(FIXATION_TARGET_SIZE_CM >= 2.5 && FIXATION_TARGET_SIZE_CM <= 3.0,
      `phải trong 2,5–3,0 cm (got ${FIXATION_TARGET_SIZE_CM})`);
    assert.ok(FIXATION_TARGET_SIZE_CM > 1.5, 'phải lớn hơn cỡ cũ 1,5 cm');
    // Pulse ±8% vẫn nằm trong khoảng user duyệt
    assert.ok(FIXATION_TARGET_SIZE_CM * 1.08 <= 3.0 + 1e-9);
  });

  ok('Scale theo pxPerMm (2,5 cm → 25 × pxPerMm), px lỗi → fallback 60px', () => {
    const ppm = 3.78;
    const px = getFixationTargetPx(ppm);
    assert.strictEqual(px, Math.round(FIXATION_TARGET_SIZE_CM * 10 * ppm));
    near(px / ppm / 10, FIXATION_TARGET_SIZE_CM, 0.5 / (ppm * 10) + 1e-9, 'cm từ px (sai số làm tròn 0,5px)');
    assert.ok(px > Math.round(15 * ppm), 'phải lớn hơn cỡ cũ 15 × pxPerMm');
    assert.strictEqual(getFixationTargetPx(0), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(-2), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(NaN), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(undefined), FIXATION_FALLBACK_SIZE_PX);
  });

  ok('Nhiều kiểu icon trẻ em khác nhau, path SVG hợp lệ', () => {
    assert.ok(Array.isArray(FIXATION_TARGET_ICONS));
    assert.ok(FIXATION_TARGET_ICONS.length >= 4, `cần ≥4 icon, got ${FIXATION_TARGET_ICONS.length}`);
    const ids = new Set();
    const paths = new Set();
    for (const icon of FIXATION_TARGET_ICONS) {
      assert.ok(icon && typeof icon.id === 'string' && icon.id.length > 0);
      assert.strictEqual(typeof icon.build, 'function');
      assert.ok(!ids.has(icon.id), `id trùng ${icon.id}`);
      ids.add(icon.id);
      const d = icon.build(50);
      assert.strictEqual(typeof d, 'string');
      assert.ok(d.startsWith('M '), `${icon.id} phải bắt đầu bằng M`);
      assert.ok(/Z$/.test(d), `${icon.id} phải đóng path Z`);
      assert.ok(!/NaN|Infinity/.test(d), `${icon.id} chứa tọa độ lỗi: ${d}`);
      assert.ok(!paths.has(d), `${icon.id} path trùng icon khác`);
      paths.add(d);
    }
  });

  ok('Tự đổi icon + bíp mỗi 1,5 giây; callback dừng khi rời Phase 2/cleanup/đóng phiên', () => {
    assert.strictEqual(FIXATION_AUTO_INTERVAL_MS, 1500);
    fakeTimers((t) => {
      const fake = makeFake();
      let changes = 0;
      fake._changeTarget = () => { changes += 1; };
      fake._startAutoCycle();
      assert.strictEqual(t.ms, 1500);
      assert.notStrictEqual(fake._autoTimerId, null);
      const firstId = fake._autoTimerId;
      t.fn();
      assert.strictEqual(changes, 1, 'mỗi 1,5s phải đổi vật tiêu');

      // Rời Phase 2 → callback tự clear, không đổi/bíp nữa
      fake._currentPhase = 3;
      t.fn();
      assert.strictEqual(changes, 1, 'sau khi rời Phase 2 không đổi nữa');
      assert.strictEqual(fake._autoTimerId, null);
      assert.ok(t.cleared.includes(firstId));

      // Đóng phiên khám → clear interval
      const fake2 = makeFake();
      fake2._startAutoCycle();
      const id2 = fake2._autoTimerId;
      fake2._handleSessionEnded();
      assert.strictEqual(fake2._autoTimerId, null);
      assert.ok(t.cleared.includes(id2));

      // Rời bài (cleanup) → clear interval
      const fake3 = makeFake();
      fake3._startAutoCycle();
      const id3 = fake3._autoTimerId;
      const prevDoc = global.document;
      global.document = { getElementById: () => null };
      try {
        fake3._unbindAllEvents = () => {};
        fake3.cleanup();
      } finally {
        if (prevDoc === undefined) delete global.document;
        else global.document = prevDoc;
      }
      assert.strictEqual(fake3._autoTimerId, null);
      assert.ok(t.cleared.includes(id3));
    });
  });

  ok('Nút tắt tiếng chặn bíp nhưng icon vẫn tự đổi', () => {
    const fake = makeFake();
    let initCalls = 0;
    fake._initAudioContext = () => { initCalls += 1; };
    fake._setMuted(true);
    assert.strictEqual(fake._muted, true);
    fake._playBeep();
    assert.strictEqual(initCalls, 0, 'đã tắt tiếng thì không tạo/khởi động audio');
    const beforeIcon = fake._star.attrs.d;
    const beforeIconIdx = fake._iconIndex;
    fake._changeTarget();
    assert.notStrictEqual(fake._iconIndex, beforeIconIdx, 'icon vẫn phải đổi khi tắt tiếng');
    assert.notStrictEqual(fake._star.attrs.d, beforeIcon, 'path icon phải đổi');
    assert.ok(fake._star.attrs.fill, 'màu vẫn cập nhật');
    assert.strictEqual(initCalls, 0, 'không bíp khi tắt tiếng');
    fake._setMuted(false);
    assert.strictEqual(fake._muted, false);
  });

  ok('Giữ nguyên id, nhãn và S=Steady ở Phase 3', () => {
    assert.strictEqual(dfx.id, 'dynamic-fixation');
    assert.strictEqual(dfx.label, 'Định thị Nhi khoa');
    const prevDoc = global.document;
    global.document = { getElementById: () => null };
    try {
      assert.strictEqual(dfx.ownsSaveShortcut(), true);
    } finally {
      if (prevDoc === undefined) delete global.document;
      else global.document = prevDoc;
    }
  });

  console.log(`\nRESULT: ${passed}/6 PASS`);
  console.log('Dynamic Fixation target: ALL PASS');
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
