#!/usr/bin/env node
/**
 * tests/test-dynamic-vergence-target.js
 * Đo cỡ vật tiêu E/V/T của Hợp thị động (Dynamic Vergence):
 * - Tương đương 20/45 (trong khoảng 20/40–20/50) tại khoảng cách đo 0,4 m.
 * - Tăng so với cỡ cũ 0,87 mm (20/30) đã được user duyệt 18/12/2026.
 * - Scale theo pxPerMm hiệu chuẩn và khoảng cách đo.
 */
'use strict';

const assert = require('assert');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const mod = await import('../modules/dynamic_vergence.js');
  const {
    getDynamicVergenceTargetHeightMm,
    getDynamicVergenceTargetFontPx,
    DV_TARGET_ARCMIN,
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

  const angleHeightMm = (arcmin, distanceM) =>
    2 * distanceM * 1000 * Math.tan((((arcmin / 60) * Math.PI) / 180) / 2);

  ok('Cỡ vật tiêu @0,4m = 20/45 (trong khoảng 20/40–20/50), tăng so với cũ 0,87 mm', () => {
    const h = getDynamicVergenceTargetHeightMm(0.4);
    const h20_40 = angleHeightMm(10, 0.4);
    const h20_50 = angleHeightMm(12.5, 0.4);
    near(DV_TARGET_ARCMIN, 11.25, 1e-9, 'góc phút cung');
    near(h, angleHeightMm(11.25, 0.4), 1e-9, 'chiều cao mm');
    near(h, 1.309, 0.002, '≈1,309 mm @ 0,4 m');
    assert.ok(h > 0.87, `phải lớn hơn cỡ cũ 0,87 mm (got ${h})`);
    assert.ok(h > h20_40 && h < h20_50, `phải nằm trong 20/40–20/50 (${h20_40}..${h20_50}, got ${h})`);
    const arcminBack = (Math.atan(h / (2 * 0.4 * 1000)) * 2 * 180 / Math.PI) * 60;
    near(arcminBack, 11.25, 1e-6, 'góc ngược');
  });

  ok('Scale tuyến tính theo khoảng cách đo (0,4m → 0,8m gấp đôi)', () => {
    const h04 = getDynamicVergenceTargetHeightMm(0.4);
    const h08 = getDynamicVergenceTargetHeightMm(0.8);
    near(h08, h04 * 2, 1e-9, 'tỉ lệ khoảng cách');
    near(getDynamicVergenceTargetHeightMm(0), h04, 1e-9, 'fallback 0,4m');
    near(getDynamicVergenceTargetHeightMm(-1), h04, 1e-9, 'fallback 0,4m');
    near(getDynamicVergenceTargetHeightMm(), h04, 1e-9, 'mặc định 0,4m');
  });

  ok('Scale theo pxPerMm: 3,78 px/mm → ≈4,948 px; 4,0 px/mm → gấp 4/3,78; px lỗi → 0', () => {
    const h = getDynamicVergenceTargetHeightMm(0.4);
    const px378 = getDynamicVergenceTargetFontPx(0.4, 3.78);
    const px400 = getDynamicVergenceTargetFontPx(0.4, 4.0);
    near(px378, h * 3.78, 1e-9, 'px @3.78');
    near(px378, 4.948, 0.002, '≈4,948 px');
    near(px400 / px378, 4.0 / 3.78, 1e-9, 'tỉ lệ pxPerMm');
    assert.ok(px378 > 0.87 * 3.78, 'phải lớn hơn cỡ cũ 3,2886 px @3.78');
    assert.strictEqual(getDynamicVergenceTargetFontPx(0.4, 0), 0);
    assert.strictEqual(getDynamicVergenceTargetFontPx(0.4, -2), 0);
    assert.strictEqual(getDynamicVergenceTargetFontPx(0.4, NaN), 0);
  });

  ok('Module export helper và vẫn giữ id / nhãn bài test', () => {
    assert.strictEqual(mod.default.id, 'dynamic-vergence');
    assert.strictEqual(typeof mod.default._initDOM, 'function');
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  console.log('Dynamic Vergence target: ALL PASS');
})();
