#!/usr/bin/env node
/**
 * tests/test-dynamic-fixation-target.js
 * Kiểm tra Định thị Nhi khoa (dynamic_fixation.js):
 * - Cỡ vật tiêu 5×5 cm (user duyệt 20/12/2026) — thay spec cũ 2,5–3,0 cm; scale pxPerMm.
 * - 40 kiểu icon động vật ghép khối, path hợp lệ và phân biệt.
 * - Tự đổi icon + bíp mỗi 3s (user duyệt 20/12/2026 — thay 1,5s);
 *   interval clear khi sang Phase 3/cleanup/đóng phiên.
 * - Xoay nửa vòng 9 giờ (-180°) → 3 giờ (0°) trong 3 giây.
 * - Nút tắt tiếng chặn bíp nhưng icon vẫn đổi.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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
    FIXATION_MUTE_KEY,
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

  // Spec user đổi 20/12/2026: hình tổng thể cố định 5×5 cm (bỏ 2,5–3,0 cm + pulse).
  ok('Cỡ vật tiêu 5×5 cm (duyệt 20/12), thay cỡ cũ 2,5–3,0 cm', () => {
    assert.ok(Array.isArray(FIXATION_TARGET_RANGE_CM));
    assert.strictEqual(FIXATION_TARGET_RANGE_CM[0], 5.0);
    assert.strictEqual(FIXATION_TARGET_RANGE_CM[1], 5.0);
    assert.strictEqual(FIXATION_TARGET_SIZE_CM, 5.0);
    assert.ok(FIXATION_TARGET_SIZE_CM > 2.5, 'phải lớn hơn cận trên cỡ cũ 2,5 cm');
  });

  ok('Scale theo pxPerMm (5 cm → 50 × pxPerMm), px lỗi → fallback 60px', () => {
    const ppm = 3.78;
    const px = getFixationTargetPx(ppm);
    assert.strictEqual(px, Math.round(FIXATION_TARGET_SIZE_CM * 10 * ppm));
    near(px / ppm / 10, FIXATION_TARGET_SIZE_CM, 0.5 / (ppm * 10) + 1e-9, 'cm từ px (sai số làm tròn 0,5px)');
    assert.ok(px > Math.round(25 * ppm), 'phải lớn hơn cỡ cũ 2,5 cm = 25 × pxPerMm');
    assert.strictEqual(getFixationTargetPx(0), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(-2), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(NaN), FIXATION_FALLBACK_SIZE_PX);
    assert.strictEqual(getFixationTargetPx(undefined), FIXATION_FALLBACK_SIZE_PX);
  });

  ok('40 kiểu icon động vật ghép khối khác nhau, path SVG hợp lệ', () => {
    assert.ok(Array.isArray(FIXATION_TARGET_ICONS));
    assert.strictEqual(FIXATION_TARGET_ICONS.length, 40,
      `cần đúng 40 icon (spec 20/12), got ${FIXATION_TARGET_ICONS.length}`);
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

  // Spec user đổi 20/12/2026: đổi icon + bíp mỗi 3 giây (thay 1,5 giây).
  ok('Tự đổi icon + bíp mỗi 3 giây; callback dừng khi rời Phase 2/cleanup/đóng phiên', () => {
    assert.strictEqual(FIXATION_AUTO_INTERVAL_MS, 3000);
    fakeTimers((t) => {
      const fake = makeFake();
      let changes = 0;
      fake._changeTarget = () => { changes += 1; };
      fake._startAutoCycle();
      assert.strictEqual(t.ms, 3000);
      assert.notStrictEqual(fake._autoTimerId, null);
      const firstId = fake._autoTimerId;
      t.fn();
      assert.strictEqual(changes, 1, 'mỗi 3s phải đổi vật tiêu');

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

  ok('Xoay nửa vòng 9 giờ (-180°) → 3 giờ (0°) trong 3 giây, kẹp không quá 0°', () => {
    const fake = makeFake();
    fake._canvasWidth = 800;
    fake._canvasHeight = 600;
    const groupAttrs = {};
    fake._starGroup = { setAttribute(k, v) { groupAttrs[k] = String(v); } };
    const origRaf = global.requestAnimationFrame;
    const origCancel = global.cancelAnimationFrame;
    const origNow = performance.now;
    let rafCb = null;
    let now = 1000;
    global.requestAnimationFrame = (cb) => { rafCb = cb; return 42; };
    global.cancelAnimationFrame = () => {};
    performance.now = () => now;
    try {
      fake._startAnimation();
      assert.strictEqual(typeof rafCb, 'function');
      rafCb();
      assert.ok(/rotate\(-180\)/.test(groupAttrs.transform), `bắt đầu 9 giờ: ${groupAttrs.transform}`);
      now = 2500; // 1,5s / 3s → nửa vòng -90°
      rafCb();
      assert.ok(/rotate\(-90\)/.test(groupAttrs.transform), `nửa chu kỳ -90°: ${groupAttrs.transform}`);
      now = 4000; // đủ 3s → 3 giờ 0°
      rafCb();
      assert.ok(/rotate\(0\)/.test(groupAttrs.transform), `kết thúc 3 giờ: ${groupAttrs.transform}`);
      now = 7000; // quá 3s vẫn kẹp 0°, không vượt 3 giờ
      rafCb();
      assert.ok(/rotate\(0\)/.test(groupAttrs.transform), `kẹp 0°: ${groupAttrs.transform}`);
    } finally {
      global.requestAnimationFrame = origRaf;
      global.cancelAnimationFrame = origCancel;
      performance.now = origNow;
    }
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

  ok('Icon đổi ngẫu nhiên, không lặp liên tiếp, giữ cỡ vật tiêu 5cm', () => {
    const fake = makeFake();
    fake._changeColor = () => {};
    const origRandom = Math.random;
    try {
      fake._iconIndex = 0;
      Math.random = () => 0; // trùng icon hiện tại → phải chọn icon kế tiếp
      fake._changeTarget();
      assert.strictEqual(fake._iconIndex, 1, 'không được lặp lại icon hiện tại');
      assert.strictEqual(fake._star.attrs['data-icon'], FIXATION_TARGET_ICONS[1].id);

      Math.random = () => 0.5;
      const before = fake._iconIndex;
      fake._changeTarget();
      assert.notStrictEqual(fake._iconIndex, before);
      assert.strictEqual(fake._star.attrs['data-icon'], FIXATION_TARGET_ICONS[fake._iconIndex].id);

      Math.random = origRandom;
      let prev = fake._iconIndex;
      const seen = new Set();
      for (let i = 0; i < 120; i++) {
        fake._changeTarget();
        assert.ok(fake._iconIndex >= 0 && fake._iconIndex < FIXATION_TARGET_ICONS.length);
        assert.notStrictEqual(fake._iconIndex, prev, 'random không lặp liên tiếp');
        prev = fake._iconIndex;
        seen.add(fake._iconIndex);
      }
      assert.ok(seen.size >= 4, `phải thấy nhiều icon khác nhau (got ${seen.size})`);
    } finally {
      Math.random = origRandom;
    }
    assert.strictEqual(FIXATION_TARGET_SIZE_CM, 5.0);
    assert.strictEqual(fake._targetSizePx, getFixationTargetPx(3.78));
  });

  ok('Phím tắt T bật/tắt tiếng, hiện trên nút, không trùng Space/Enter/C/S/M', () => {
    const key = FIXATION_MUTE_KEY.toLowerCase();
    assert.ok(/^[a-z]$/.test(key));
    assert.ok(!['c', 's', 'm'].includes(key), 'không trùng C/S/M của Phase 3');
    const fake = makeFake();
    const attrs = {};
    const btn = {
      textContent: '',
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
    };
    fake._muteBtn = btn;
    fake._syncMuteButton();
    assert.strictEqual(attrs['aria-keyshortcuts'], 'T');
    assert.ok(btn.textContent.includes('(T)'), `nút phải hiện phím tắt: "${btn.textContent}"`);
    assert.ok(btn.textContent.includes('Tắt tiếng'));
    assert.strictEqual(attrs['aria-pressed'], 'false');

    const keyEvent = (k) => ({
      key: k,
      code: 'KeyT',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      repeat: false,
      target: null,
      preventDefault() { this.prevented = true; },
    });
    const pressT = keyEvent('T');
    fake._handlePhase2Keydown(pressT);
    assert.strictEqual(fake._muted, true);
    assert.strictEqual(pressT.prevented, true);
    assert.strictEqual(attrs['aria-pressed'], 'true');
    assert.ok(btn.textContent.includes('(T)'));
    assert.ok(btn.textContent.includes('Bật tiếng'));

    fake._handlePhase2Keydown(keyEvent('t'));
    assert.strictEqual(fake._muted, false);
    assert.ok(btn.textContent.includes('Tắt tiếng'));

    // Giữ phím / có modifier không đổi trạng thái
    fake._handlePhase2Keydown({ ...keyEvent('t'), repeat: true });
    fake._handlePhase2Keydown({ ...keyEvent('t'), ctrlKey: true });
    assert.strictEqual(fake._muted, false);

    // Space/Enter giữ nguyên hành vi Phase 2, không đụng mute
    let changed = 0;
    let phase3 = 0;
    fake._changeTarget = () => { changed += 1; };
    fake._startPhase3 = () => { phase3 += 1; };
    fake._handlePhase2Keydown({ ...keyEvent(' '), code: 'Space' });
    fake._handlePhase2Keydown({ ...keyEvent('Enter'), code: 'Enter' });
    assert.strictEqual(changed, 1);
    assert.strictEqual(phase3, 1);
    assert.strictEqual(fake._muted, false);
  });

  ok('Nút Kết thúc + tắt tiếng cùng góc dưới phải (không bị chip khoảng cách che)', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'ui_kit.css'), 'utf8');
    const shared = css.match(/\.dfx-finish-btn,\s*\.dfx-mute-btn\s*\{([^}]*)\}/);
    assert.ok(shared, 'thiếu rule chung cho 2 nút Phase 2');
    assert.ok(/right:\s*12px/.test(shared[1]), 'phải neo right:12px');
    assert.ok(!/(^|[\s;])top\s*:/.test(shared[1]), 'không còn neo top');
    assert.ok(!/(^|[\s;])left\s*:/.test(shared[1]), 'không còn neo left');
    const finish = css.match(/\.dfx-finish-btn\s*\{([^}]*)\}/);
    assert.ok(finish && /bottom:\s*12px/.test(finish[1]), 'nút Kết thúc phải ở đáy');
    const muteBlocks = [...css.matchAll(/\.dfx-mute-btn\s*\{([^}]*)\}/g)].map((m) => m[1]);
    assert.ok(muteBlocks.some((b) => /bottom:\s*64px/.test(b)),
      'nút tắt tiếng phải ở đáy, xếp trên nút Kết thúc');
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

  console.log(`\nRESULT: ${passed}/10 PASS`);
  console.log('Dynamic Fixation target: ALL PASS');
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
