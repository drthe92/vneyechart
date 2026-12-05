#!/usr/bin/env node
/**
 * tests/test-d15-scoring.js
 * ------------------------------------------------------------
 * Unit test Node thuần cho lõi chấm điểm Farnsworth–Munsell D-15.
 * Chạy: npm run test:unit   (node tests/test-d15-scoring.js)
 *
 * 8 nhóm case theo PLAN-D15.md §7.1:
 *  1. Chuỗi chuẩn 1..15
 *  2. Chuỗi đảo ngược lành tính 15..1
 *  3. Một hoán vị kề
 *  4. Protan kinh điển (+ ca zích-zắc song song, 0 giao điểm hình học)
 *  5. Deutan kinh điển (zích-zắc song song, 0 giao điểm hình học)
 *  6. Tritan kinh điển
 *  7. Chuỗi ngẫu nhiên seed cố định → nonspecific
 *  8. evaluateReliability (high/medium/low) + visualAngleToPx
 */
'use strict';

const assert = require('assert');

const CASES = {
  normal: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'],
  reversed: ['15', '14', '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1'],
  minor: ['1', '2', '4', '3', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'],
  // Farnsworth (1974) / typicalD15 — protanope, zích-zắc song song.
  protan: ['15', '1', '14', '2', '13', '12', '3', '4', '11', '10', '5', '9', '6', '8', '7'],
  // Farnsworth (1974) / typicalD15 — deuteranope, zích-zắc song song.
  deutan: ['1', '15', '2', '3', '14', '13', '4', '12', '5', '11', '6', '7', '10', '9', '8'],
  // Farnsworth (1974) / typicalD15 — tritanope.
  tritan: ['1', '2', '3', '4', '5', '6', '7', '15', '8', '14', '9', '13', '10', '11', '12'],
  // Chuỗi ngẫu nhiên cố định (đã sinh bằng seed 1, giữ nguyên để deterministic).
  randomSeed1: ['15', '11', '1', '14', '7', '6', '4', '9', '8', '12', '5', '2', '13', '10', '3'],
};

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const scoring = await import('../modules/color_vision_d15_scoring.js');
  const { scoreD15, evaluateReliability, visualAngleToPx, cyclicDistance } = scoring;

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

  // 1. Chuỗi chuẩn 1..15
  ok('1. Chuỗi chuẩn 1..15: step=0, major=0, C=1.00, normal', () => {
    const r = scoreD15(CASES.normal);
    assert.strictEqual(r.step_error_score, 0);
    assert.strictEqual(r.major_crossings_count, 0);
    assert.strictEqual(r.major_jumps_count, 0);
    assert.strictEqual(r.minor_errors, 0);
    near(r.c_index, 1.0, 0.005, 'C-index');
    near(r.s_index, 1.38, 0.03, 'S-index');
    near(r.tes, 11.4, 0.2, 'TES');
    near(r.cci, 1.0, 0.001, 'Bowman CCI');
    assert.strictEqual(r.classification, 'normal_or_mild');
    assert.strictEqual(r.is_reversed_normal, false);
    assert.strictEqual(r.crossing_count, 0);
  });

  // 2. Đảo ngược lành tính
  ok('2. Đảo ngược 15..1: is_reversed_normal=true, không chấm oan', () => {
    const r = scoreD15(CASES.reversed);
    assert.strictEqual(r.is_reversed_normal, true);
    assert.strictEqual(r.major_crossings_count, 0);
    assert.strictEqual(r.step_error_score, 0);
    assert.strictEqual(r.classification, 'normal_or_mild');
  });

  // 3. Một hoán vị kề
  ok('3. Một hoán vị kề: minor_errors=1, major=0, normal', () => {
    const r = scoreD15(CASES.minor);
    assert.strictEqual(r.minor_errors, 1);
    assert.strictEqual(r.major_crossings_count, 0);
    assert.strictEqual(r.major_jumps_count, 0);
    assert.strictEqual(r.classification, 'normal_or_mild');
  });

  // 4. Protan + zích-zắc song song
  ok('4. Protan kinh điển: đúng trục, major≥2, C≥1.60, 0 giao điểm hình học', () => {
    const r = scoreD15(CASES.protan);
    assert.strictEqual(r.classification, 'protan');
    assert.ok(r.major_crossings_count >= 2, 'major crossings');
    assert.ok(r.c_index >= 1.60, 'C-index');
    assert.ok(r.confusion_angle_deg >= 1 && r.confusion_angle_deg <= 18, 'angle');
    assert.ok(r.s_index >= 1.8, 'S-index');
    assert.strictEqual(r.crossing_count, 0, 'không có giao điểm hình học');
  });

  // 5. Deutan + bẫy crossing_count=0
  ok('5. Deutan kinh điển: đúng trục (bọc −20..−1), major≥2, 0 giao điểm hình học', () => {
    const r = scoreD15(CASES.deutan);
    assert.strictEqual(r.classification, 'deutan');
    assert.ok(r.major_crossings_count >= 2, 'major crossings');
    assert.ok(r.c_index >= 1.60, 'C-index');
    assert.ok(r.confusion_angle_deg >= -20 && r.confusion_angle_deg <= -1, 'angle');
    assert.strictEqual(r.crossing_count, 0, 'không có giao điểm hình học');
  });

  // 6. Tritan
  ok('6. Tritan kinh điển: đúng trục |α|≥70, major≥2', () => {
    const r = scoreD15(CASES.tritan);
    assert.strictEqual(r.classification, 'tritan');
    assert.ok(r.major_crossings_count >= 2, 'major crossings');
    assert.ok(Math.abs(r.confusion_angle_deg) >= 70, 'angle');
  });

  // 7. Ngẫu nhiên seed cố định
  ok('7. Chuỗi ngẫu nhiên seed cố định: R<0.55, S thấp → nonspecific', () => {
    const r = scoreD15(CASES.randomSeed1);
    assert.ok(r.axis_concentration_r < 0.55, `R=${r.axis_concentration_r}`);
    assert.ok(r.s_index < 1.8, `S=${r.s_index}`);
    assert.strictEqual(r.classification, 'nonspecific_or_mixed');
  });

  // 8a. evaluateReliability đủ 3 nhánh + zoom luôn low
  ok('8a. evaluateReliability: high / medium / low / zoom→low', () => {
    assert.strictEqual(evaluateReliability({
      size_calibrated: true, luminance_check: 'passed',
      zoom_changed_during_test: false, environment_checklist_confirmed: true,
    }), 'high');
    assert.strictEqual(evaluateReliability({
      size_calibrated: false, luminance_check: 'passed',
      zoom_changed_during_test: false, environment_checklist_confirmed: true,
    }), 'medium');
    assert.strictEqual(evaluateReliability({
      size_calibrated: true, luminance_check: 'warn_low_contrast',
      zoom_changed_during_test: false, environment_checklist_confirmed: true,
    }), 'medium');
    assert.strictEqual(evaluateReliability({
      size_calibrated: false, luminance_check: 'warn_low_contrast',
      zoom_changed_during_test: false, environment_checklist_confirmed: true,
    }), 'low');
    assert.strictEqual(evaluateReliability({
      size_calibrated: true, luminance_check: 'passed',
      zoom_changed_during_test: true, environment_checklist_confirmed: true,
    }), 'low');
  });

  // 8b. visualAngleToPx
  ok('8b. visualAngleToPx: 1.5° ở 400 mm, 3.78 px/mm ≈ 39.6 px', () => {
    const expected = 2 * 400 * Math.tan((1.5 * Math.PI / 180) / 2) * 3.78;
    near(visualAngleToPx(1.5, 400, 3.78), expected, 1e-9, 'visualAngleToPx');
    near(visualAngleToPx(1.5, 400, 3.78), 39.58, 0.2, 'px thực tế');
    assert.strictEqual(visualAngleToPx(0, 400, 3.78), 0);
    assert.strictEqual(visualAngleToPx(1.5, 0, 3.78), 0);
  });

  // Bổ sung: cyclicDistance
  ok('9. cyclicDistance: Δcyc(P,15)=1, Δcyc(1,15)=2, Δcyc(1,9)=8', () => {
    assert.strictEqual(cyclicDistance('P', '15'), 1);
    assert.strictEqual(cyclicDistance('15', 'P'), 1);
    assert.strictEqual(cyclicDistance('1', '15'), 2);
    assert.strictEqual(cyclicDistance('1', '9'), 8);
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (!process.exitCode) console.log('D-15 scoring: ALL PASS');
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
