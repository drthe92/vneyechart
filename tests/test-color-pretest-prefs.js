#!/usr/bin/env node
/**
 * tests/test-color-pretest-prefs.js
 * Unit test cho tùy chọn ẩn checklist môi trường 15 ngày (D-15/HRR) và khóa ca
 * giữ chọn kính theo phiên khám trong modules/color_pretest_helper.js.
 */
'use strict';

const assert = require('assert');

(async () => {
  const h = await import('../modules/color_pretest_helper.js');
  const NOW = 1_800_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  let passed = 0;
  const ok = (name, fn) => {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  };

  ok('pref ẩn checklist: hạn đúng 15 ngày', () => {
    const pref = h.buildChecklistHidePref(NOW, '1920x1080@1');
    assert.strictEqual(pref.until, NOW + 15 * DAY);
    assert.strictEqual(pref.fingerprint, '1920x1080@1');
  });

  ok('pref còn hiệu lực trước 15 ngày, hết hạn đúng mốc 15 ngày', () => {
    const pref = h.buildChecklistHidePref(NOW, '1920x1080@1');
    assert.strictEqual(h.isChecklistHideActive(pref, NOW + 15 * DAY - 1, '1920x1080@1'), true);
    assert.strictEqual(h.isChecklistHideActive(pref, NOW + 15 * DAY, '1920x1080@1'), false);
    assert.strictEqual(h.isChecklistHideActive(pref, NOW + 16 * DAY, '1920x1080@1'), false);
  });

  ok('pref bị bỏ khi đổi màn hình fingerprint hoặc dữ liệu hỏng', () => {
    const pref = h.buildChecklistHidePref(NOW, '1920x1080@1');
    assert.strictEqual(h.isChecklistHideActive(pref, NOW + DAY, '1366x768@1'), false);
    assert.strictEqual(h.isChecklistHideActive(null, NOW, '1920x1080@1'), false);
    assert.strictEqual(h.isChecklistHideActive({ until: NOW + DAY }, NOW, 'x'), false);
  });

  ok('localStorage: ẩn khi còn hạn, tự xóa + hiện lại khi hết hạn hoặc đổi màn hình', () => {
    const store = new Map();
    const ls = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    global.localStorage = ls;
    global.window = {
      localStorage: ls,
      devicePixelRatio: 1,
      getCalibrationScreenFingerprint: () => '1920x1080@1',
    };

    assert.strictEqual(h.isChecklistHiddenNow(NOW), false);
    h.writeChecklistHidePref(h.buildChecklistHidePref(NOW, '1920x1080@1'));
    assert.strictEqual(h.isChecklistHiddenNow(NOW + DAY), true);
    assert.strictEqual(h.isChecklistHiddenNow(NOW + 15 * DAY), false);
    assert.strictEqual(h.readChecklistHidePref(), null);

    h.writeChecklistHidePref(h.buildChecklistHidePref(NOW, '1920x1080@1'));
    global.window.getCalibrationScreenFingerprint = () => 'DIFFERENT@1';
    assert.strictEqual(h.isChecklistHiddenNow(NOW + DAY), false);
    assert.strictEqual(h.readChecklistHidePref(), null);
  });

  ok('khóa ca khám đổi theo bệnh nhân/startTime để reset kính, giữ nguyên trong cùng ca', () => {
    const a = h.getExamSessionKey({ patientId: 'A', startTime: 1 }, '');
    assert.strictEqual(a, 'A|1');
    const aSame = h.getExamSessionKey({ patientId: 'A', startTime: 1 }, '');
    assert.strictEqual(aSame, a);
    const b = h.getExamSessionKey({ patientId: 'B', startTime: 2 }, '');
    assert.notStrictEqual(b, a);
    assert.strictEqual(h.getExamSessionKey(null, 'P'), 'none|P');
  });

  console.log(`\nRESULT: ${passed}/5 PASS`);
  console.log('Color pretest prefs: ALL PASS');
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
