#!/usr/bin/env node
/**
 * tests/test-binocular-distance-a3.js
 * SPEC A3 Đợt 2 — Khám hai mắt nhìn xa & tách Worth 4 Dot Xa/Gần:
 *  - Lõi UMD BinocularDistanceModel (Schober, Hợp thị động, Worth 4 Dot).
 *  - 3 module: mặc định Gần/Gần/Xa + getDistanceGroup động.
 *  - Remote adapters: đổi Xa/Gần, D-Pad/bước dịch, SAVE tách test_type, Zero-PHI < 4096 B.
 *  - buildHistoryCSV xuất rõ 2 dòng Worth 4 Dot (Xa)/(Gần) + Chế độ cự ly.
 *  - CSS gate: css/binocular_distance_a3.css không có z-index số cứng.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const model = require('../js/binocular_distance_model.js');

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

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  // ================================================================
  // 1. Schober
  // ================================================================
  ok('Schober: bước dịch Gần 1px/10px, Xa 0.25Δ/1Δ + Alt 1px', () => {
    assert.strictEqual(model.getSchoberStepPx(0.4, 3.78), 1);
    assert.strictEqual(model.getSchoberStepPx(0.4, 3.78, { shift: true }), 10);
    assert.strictEqual(model.getSchoberStepPx(0.4, 3.78, { alt: true }), 1);
    assert.strictEqual(model.getSchoberStepPx(4.0, 3.78), Math.round(0.25 * 10 * 4 * 3.78));
    assert.strictEqual(model.getSchoberStepPx(4.0, 3.78, { shift: true }), Math.round(1.0 * 10 * 4 * 3.78));
    assert.strictEqual(model.getSchoberStepPx(3.0, 3.78), Math.round(0.25 * 10 * 3 * 3.78));
    assert.strictEqual(model.getSchoberStepPx(6.0, 3.78), Math.round(0.25 * 10 * 6 * 3.78));
    assert.strictEqual(model.getSchoberStepPx(4.0, 3.78, { alt: true }), 1);
  });

  ok('Schober: công thức px↔Δ nhất quán (0.4m 100mm = 25Δ; 4m 400mm = 10Δ)', () => {
    const ppm = 3.78;
    near(model.calcSchoberPrism(ppm * 100, 0.4, ppm), 25, 1e-9, 'near 25Δ');
    near(model.calcSchoberPrism(ppm * 400, 4.0, ppm), 10, 1e-9, 'far 10Δ');
    near(model.calcSchoberPrism(ppm * 10, 1.0, ppm), 1, 1e-9, '1Δ tại 1m');
  });

  ok('Schober: kẹp biên vùng vẽ + cờ chạm trần (hitCap)', () => {
    const lim = model.getSchoberViewportLimits({
      canvasWidth: 1000, canvasHeight: 600, distanceM: 4.0, pxPerMm: 3.78,
    });
    assert.strictEqual(lim.maxOffsetX, 500 - 30 - 8);
    assert.strictEqual(lim.maxOffsetY, 300 - 30 - 8);
    assert.ok(lim.maxPrismH > 0 && lim.maxPrismV > 0);
    const first = model.nudgeSchoberOffset({
      offsetX: 0, offsetY: 0, dx: 1, dy: 0,
      distanceM: 4.0, pxPerMm: 3.78, canvasWidth: 1000, canvasHeight: 600,
    });
    assert.strictEqual(first.offsetX, Math.round(0.25 * 10 * 4 * 3.78));
    assert.strictEqual(first.hitCap, false);
    const edge = model.nudgeSchoberOffset({
      offsetX: lim.maxOffsetX, offsetY: 0, dx: 1, dy: 0,
      distanceM: 4.0, pxPerMm: 3.78, canvasWidth: 1000, canvasHeight: 600,
    });
    assert.strictEqual(edge.offsetX, lim.maxOffsetX);
    assert.strictEqual(edge.hitX, true);
    assert.strictEqual(edge.hitCap, true);
  });

  ok('Schober: hướng Exo/Eso chuẩn hóa không phụ thuộc _isInverted', () => {
    assert.strictEqual(model.getSchoberDirectionLabels(2, 0, false).horizontalKind, 'exo');
    assert.strictEqual(model.getSchoberDirectionLabels(2, 0, true).horizontalKind, 'eso');
    assert.strictEqual(model.getSchoberDirectionLabels(-2, 0, true).horizontalKind, 'exo');
    assert.strictEqual(model.getSchoberDirectionLabels(-2, 0, false).horizontalKind, 'eso');
    assert.strictEqual(model.getSchoberDirectionLabels(0, 0, false).horizontal, 'Chính thị');
    assert.strictEqual(model.getSchoberDirectionLabels(0, -1, false).verticalKind, 'hyper');
    assert.strictEqual(model.getSchoberDirectionLabels(0, 1, false).verticalKind, 'hypo');
  });

  ok('Schober: payload EMR có distance_mode + Chế độ cự ly + Hướng lệch', () => {
    const ppm = 3.78;
    const far = model.buildSchoberPayload({
      distanceMode: 'far', distanceM: 4.0, pxPerMm: ppm,
      offsetX: ppm * 100, offsetY: 0, isInverted: false,
      maxPrismH: 3, maxPrismV: 2, hitCap: true,
    });
    assert.strictEqual(far.test_type, 'Schober_Heterophoria');
    assert.strictEqual(far.distance_mode, 'far');
    assert.strictEqual(far.fixing_eye, 'OS');
    assert.strictEqual(far.deviating_eye, 'OD');
    assert.strictEqual(far.clinical_metrics['Chế độ cự ly'], 'Nhìn xa');
    assert.strictEqual(far.clinical_metrics['Khoảng cách (m)'], 4.0);
    assert.strictEqual(far.clinical_metrics['Hướng lệch ngang'], 'Lác ẩn ngoài (Exo)');
    assert.strictEqual(far.clinical_metrics['Hướng lệch đứng'], 'Chính thị');
    assert.strictEqual(far.clinical_metrics['Giới hạn màn hình'], 'Chạm trần ±3.0Δ');
    const inv = model.buildSchoberPayload({
      distanceMode: 'near', distanceM: 0.4, pxPerMm: ppm,
      offsetX: ppm * 10, offsetY: 0, isInverted: true,
    });
    assert.strictEqual(inv.distance_mode, 'near');
    assert.strictEqual(inv.clinical_metrics['Chế độ cự ly'], 'Nhìn gần');
    assert.strictEqual(inv.clinical_metrics['Hướng lệch ngang'], 'Lác ẩn trong (Eso)');
  });

  ok('Schober: ngưỡng Morgan Xa (Exo ≤3, Eso ≤1, đứng <1) vs Gần (Exo ≤6, Eso ≤2)', () => {
    const ppm = 3.78;
    const mk = (mode, d, hPrism, vPrism = 0) => model.buildSchoberPayload({
      distanceMode: mode, distanceM: d, pxPerMm: ppm,
      offsetX: hPrism * 10 * d * ppm, offsetY: vPrism * 10 * d * ppm, isInverted: false,
    });
    const farExo4 = model.interpretSchober(mk('far', 4, 4));
    assert.ok(/⚠️/.test(farExo4) && /Exo 4Δ > 3Δ/.test(farExo4), farExo4);
    const nearExo4 = model.interpretSchober(mk('near', 0.4, 4));
    assert.ok(/✅/.test(nearExo4), nearExo4);
    const nearExo7 = model.interpretSchober(mk('near', 0.4, 7));
    assert.ok(/⚠️/.test(nearExo7) && /Exo 7Δ > 6Δ/.test(nearExo7), nearExo7);
    const farEso2 = model.interpretSchober(mk('far', 4, -2));
    assert.ok(/⚠️/.test(farEso2) && /Eso 2Δ > 1Δ/.test(farEso2), farEso2);
    const nearEso2 = model.interpretSchober(mk('near', 0.4, -2));
    assert.ok(/✅/.test(nearEso2), nearEso2);
    const farVert1 = model.interpretSchober(mk('far', 4, 0, -1));
    assert.ok(/⚠️/.test(farVert1) && /lệch đứng/.test(farVert1), farVert1);
  });

  ok('Schober: bản ghi cũ thiếu hướng lệch giữ fallback theo độ lớn', () => {
    const small = model.interpretSchober({
      test_type: 'Schober_Heterophoria',
      clinical_metrics: { horizontal_prism: 0.5, vertical_prism: 0 },
    });
    assert.ok(/Không có lệch đáng kể/.test(small), small);
    const big = model.interpretSchober({
      test_type: 'Schober_Heterophoria',
      clinical_metrics: { horizontal_prism: 3.2, vertical_prism: 0 },
    });
    assert.ok(/⚠️ Lệch 3\.20Δ/.test(big), big);
  });

  // ================================================================
  // 2. Hợp thị động
  // ================================================================
  ok('Hợp thị động: vật tiêu 20/45 tại 0.4m (1.309mm) và 4m (13.09mm)', () => {
    near(model.getDynamicVergenceTargetHeightMm(0.4), 1.309, 0.002, '0.4m');
    near(model.getDynamicVergenceTargetHeightMm(4.0), 13.09, 0.02, '4m');
    near(model.getDynamicVergenceTargetFontPx(4.0, 3.78), 13.09 * 3.78, 0.1, '4m px');
    near(model.getDynamicVergenceChannelOffsetPx(1, 4.0, 3.78), 10 * 4.0 * 3.78 / 2, 1e-9, 'channel offset');
  });

  ok('Hợp thị động: trần màn hình theo bề rộng stage (4m rộng ~7Δ, màn hẹp ~2Δ)', () => {
    const wide = model.getDynamicVergenceMaxPrism({
      drawWidth: 1200, distanceM: 4.0, pxPerMm: 3.78,
      fontSizePx: model.getDynamicVergenceTargetFontPx(4.0, 3.78),
    });
    assert.strictEqual(wide, 7);
    const narrow = model.getDynamicVergenceMaxPrism({
      drawWidth: 400, distanceM: 4.0, pxPerMm: 3.78,
      fontSizePx: model.getDynamicVergenceTargetFontPx(4.0, 3.78),
    });
    assert.ok(narrow < 4 && narrow >= 0, `narrow=${narrow}`);
    const nearMax = model.getDynamicVergenceMaxPrism({
      drawWidth: 1200, distanceM: 0.4, pxPerMm: 3.78,
      fontSizePx: model.getDynamicVergenceTargetFontPx(0.4, 3.78),
    });
    assert.ok(nearMax > wide * 5, `near=${nearMax}, far=${wide}`);
  });

  ok('Hợp thị động: payload có distance_mode + Chế độ cự ly', () => {
    const far = model.buildDynamicVergencePayload({
      direction: 'BI', distanceMode: 'far', distanceM: 4.0,
      results: { blur: null, break: 10, recovery: 8 },
    });
    assert.strictEqual(far.test_type, 'Dynamic_Fusional_Vergence');
    assert.strictEqual(far.direction, 'BI');
    assert.strictEqual(far.distance_mode, 'far');
    assert.strictEqual(far.clinical_metrics['Chế độ cự ly'], 'Nhìn xa');
    assert.strictEqual(far.clinical_metrics['Hướng đo'], 'BI');
    assert.strictEqual(far.clinical_metrics['Khoảng cách (m)'], 4.0);
    assert.strictEqual(far.clinical_metrics.break, 10);
  });

  ok('Hợp thị động Xa: BI/BO ngưỡng Morgan xa + ghi chú BI có Blur', () => {
    const interp = (m) => model.interpretDynamicVergence({
      test_type: 'Dynamic_Fusional_Vergence',
      distance_mode: 'far',
      clinical_metrics: m,
    });
    const biLow = interp({ 'Hướng đo': 'BI', 'Khoảng cách (m)': 4, blur: null, break: 3, recovery: 2 });
    assert.ok(/⚠️/.test(biLow) && /Break 3Δ < 4Δ/.test(biLow) && /NFV xa/.test(biLow), biLow);
    const biWatch = interp({ 'Hướng đo': 'BI', 'Khoảng cách (m)': 4, blur: null, break: 5, recovery: 4 });
    assert.ok(/✅/.test(biWatch) && /giới hạn dưới/.test(biWatch), biWatch);
    const biBlur = interp({ 'Hướng đo': 'BI', 'Khoảng cách (m)': 4, blur: 2, break: 10, recovery: 8 });
    assert.ok(/có ghi Blur/.test(biBlur) && /quá độ trừ/.test(biBlur), biBlur);
    const boLow = interp({ 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, blur: 4, break: 12, recovery: 8 });
    assert.ok(/⚠️/.test(boLow) && /PFV xa/.test(boLow) && /Blur 4Δ < 5Δ/.test(boLow), boLow);
    const boGood = interp({ 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, blur: null, break: 12, recovery: 6 });
    assert.ok(/✅/.test(boGood), boGood);
    const boRecBad = interp({ 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, blur: null, break: 12, recovery: 3 });
    assert.ok(/⚠️/.test(boRecBad) && /phục hồi xa kém/.test(boRecBad), boRecBad);
  });

  ok('Hợp thị động Gần: giữ ngưỡng cũ BI 13/21/13, BO 17/21/11', () => {
    const interp = (m) => model.interpretDynamicVergence({
      test_type: 'Dynamic_Fusional_Vergence',
      clinical_metrics: m,
    });
    const biLow = interp({ 'Hướng đo': 'BI', blur: null, break: 12, recovery: 8 });
    assert.ok(/⚠️/.test(biLow) && /Break < 13Δ/.test(biLow), biLow);
    const boLow = interp({ 'Hướng đo': 'BO', blur: 14, break: 20, recovery: 12 });
    assert.ok(/⚠️/.test(boLow) && /< 15Δ/.test(boLow), boLow);
    const boGood = interp({ 'Hướng đo': 'BO', blur: 16, break: 24, recovery: 14 });
    assert.ok(/✅/.test(boGood), boGood);
  });

  ok('Hợp thị động: giá trị chạm trần "> XΔ" không bị cảnh báo giảm dự trữ oan', () => {
    const capped = model.interpretDynamicVergence({
      test_type: 'Dynamic_Fusional_Vergence',
      distance_mode: 'far',
      clinical_metrics: { 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, blur: '> 6Δ', break: '> 12Δ', recovery: '> 8Δ' },
    });
    assert.ok(/✅/.test(capped), capped);
    assert.ok(/đạt giới hạn màn hình/.test(capped), capped);
    assert.ok(!/dự trữ quy tụ nhìn xa thấp/.test(capped), capped);
    const biCap = model.interpretDynamicVergence({
      test_type: 'Dynamic_Fusional_Vergence',
      distance_mode: 'far',
      clinical_metrics: { 'Hướng đo': 'BI', 'Khoảng cách (m)': 4, blur: null, break: '> 10Δ', recovery: '> 8Δ' },
    });
    assert.ok(/✅/.test(biCap) && /đạt giới hạn màn hình/.test(biCap), biCap);
  });

  ok('Hợp thị động: không cộng nhầm BI gần + BO xa khi tính biên độ tổng', () => {
    const prevExam = globalThis.__currentExam;
    try {
      const boFar = {
        test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'far',
        clinical_metrics: { 'Chế độ cự ly': 'Nhìn xa', 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, break: 20 },
      };
      const biNear = {
        test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'near',
        clinical_metrics: { 'Chế độ cự ly': 'Nhìn gần', 'Hướng đo': 'BI', 'Khoảng cách (m)': 0.4, break: 10, recovery: 9 },
      };
      globalThis.__currentExam = { results: [boFar, biNear] };
      const nearInterp = model.interpretDynamicVergence(biNear);
      assert.ok(!/biên độ tổng/.test(nearInterp), nearInterp);

      const boFar2 = {
        test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'far',
        clinical_metrics: { 'Chế độ cự ly': 'Nhìn xa', 'Hướng đo': 'BO', 'Khoảng cách (m)': 4, break: 12, recovery: 9 },
      };
      const biFar2 = {
        test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'far',
        clinical_metrics: { 'Chế độ cự ly': 'Nhìn xa', 'Hướng đo': 'BI', 'Khoảng cách (m)': 4, break: 10, recovery: 9 },
      };
      globalThis.__currentExam = { results: [boFar2, biFar2] };
      const farInterp = model.interpretDynamicVergence(biFar2);
      assert.ok(/biên độ tổng Break xa 22Δ/.test(farInterp), farInterp);
    } finally {
      if (prevExam === undefined) delete globalThis.__currentExam;
      else globalThis.__currentExam = prevExam;
    }
  });

  // ================================================================
  // 3. Worth 4 Dot
  // ================================================================
  ok('Worth 4 Dot: RESULT_OPTIONS giữ nguyên 4 chuỗi + test_type tách Xa/Gần', () => {
    assert.deepStrictEqual(Array.from(model.W4D_RESULT_OPTIONS), [
      'Hợp thị (4 hình)',
      'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)',
      'Ức chế Mắt Trái (OS) – 2 hình (mất 2 hình bên)',
      'Song thị (5 hình)',
    ]);
    assert.strictEqual(model.resolveWorth4DotTestType('far'), 'Worth 4 Dot (Xa)');
    assert.strictEqual(model.resolveWorth4DotTestType('near'), 'Worth 4 Dot (Gần)');
    const far = model.buildWorth4DotPayload({
      distanceMode: 'far', distanceM: 4, spacing: 400,
      visualAngle: '22.6', result: model.W4D_RESULT_OPTIONS[0], isInverted: false,
    });
    assert.strictEqual(far.testId, 'binocular');
    assert.strictEqual(far.test_type, 'Worth 4 Dot (Xa)');
    assert.strictEqual(far.distance_mode, 'far');
    assert.strictEqual(far.clinical_metrics['Cự ly khám'], 'Nhìn xa');
    assert.strictEqual(far.clinical_metrics['Khoảng cách (m)'], 4);
    assert.strictEqual(far.clinical_metrics['Kết quả'], 'Hợp thị (4 hình)');
    assert.strictEqual(far.clinical_metrics['Khoảng cách'], 400);
    assert.strictEqual(far.clinical_metrics['Góc thị giác'], '22.6°');
    assert.strictEqual(far.clinical_metrics['Đảo kênh'], 'Không');
    const nearP = model.buildWorth4DotPayload({
      distanceMode: 'near', distanceM: 0.4, spacing: 40,
      result: model.W4D_RESULT_OPTIONS[3], isInverted: true,
    });
    assert.strictEqual(nearP.test_type, 'Worth 4 Dot (Gần)');
    assert.strictEqual(nearP.distance_mode, 'near');
    assert.strictEqual(nearP.clinical_metrics['Cự ly khám'], 'Nhìn gần');
    assert.strictEqual(nearP.clinical_metrics['Khoảng cách (m)'], 0.4);
    assert.strictEqual(nearP.clinical_metrics['Đảo kênh'], 'Có');
  });

  ok('Worth 4 Dot: nhận định từng dòng theo cự ly + bản ghi cũ giữ nguyên', () => {
    const farFusion = model.interpretWorth4Dot({
      test_type: 'Worth 4 Dot (Xa)',
      clinical_metrics: { 'Kết quả': 'Hợp thị (4 hình)' },
    });
    assert.ok(/Hợp thị trung tâm/.test(farFusion) && /nhìn xa/.test(farFusion), farFusion);
    const nearFusion = model.interpretWorth4Dot({
      test_type: 'Worth 4 Dot (Gần)',
      clinical_metrics: { 'Kết quả': 'Hợp thị (4 hình)' },
    });
    assert.ok(/Hợp thị ngoại vi/.test(nearFusion) && /nhìn gần/.test(nearFusion), nearFusion);
    const farSupp = model.interpretWorth4Dot({
      test_type: 'Worth 4 Dot (Xa)',
      clinical_metrics: { 'Kết quả': 'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)' },
    });
    assert.ok(/⚠️/.test(farSupp) && /Ức chế Mắt Phải \(OD\)/.test(farSupp), farSupp);
    const legacy = model.interpretWorth4Dot({
      test_type: 'Worth 4 Dot',
      clinical_metrics: { 'Kết quả': 'Hợp thị (4 hình)' },
    });
    assert.strictEqual(legacy, 'Hợp thị bình thường (4 hình)');
  });

  ok('Worth 4 Dot: đối chiếu chéo Xa/Gần (Monofixation, mất hợp thị gần, song thị xa, ổn định)', () => {
    const prevExam = globalThis.__currentExam;
    const mk = (type, result) => ({
      test_type: type,
      clinical_metrics: { 'Kết quả': result, 'Khoảng cách (m)': /Xa/.test(type) ? 4 : 0.4 },
    });
    try {
      const nearFusion = mk('Worth 4 Dot (Gần)', 'Hợp thị (4 hình)');
      const farSupp = mk('Worth 4 Dot (Xa)', 'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)');
      globalThis.__currentExam = { results: [nearFusion, farSupp] };
      assert.ok(/Monofixation/.test(model.interpretWorth4Dot(farSupp)), 'Monofixation far');
      assert.ok(/Monofixation/.test(model.interpretWorth4Dot(nearFusion)), 'Monofixation near');

      const farFusion = mk('Worth 4 Dot (Xa)', 'Hợp thị (4 hình)');
      const nearSupp = mk('Worth 4 Dot (Gần)', 'Ức chế Mắt Trái (OS) – 2 hình (mất 2 hình bên)');
      globalThis.__currentExam = { results: [farFusion, nearSupp] };
      assert.ok(/Mất hợp thị khi nhìn gần/.test(model.interpretWorth4Dot(farFusion)), 'mất hợp thị gần');

      const nearFusion2 = mk('Worth 4 Dot (Gần)', 'Hợp thị (4 hình)');
      const farDiplopia = mk('Worth 4 Dot (Xa)', 'Song thị (5 hình)');
      globalThis.__currentExam = { results: [nearFusion2, farDiplopia] };
      assert.ok(/Song thị nhìn xa nhưng hợp thị gần/.test(model.interpretWorth4Dot(farDiplopia)), 'song thị xa');

      const farFusion2 = mk('Worth 4 Dot (Xa)', 'Hợp thị (4 hình)');
      globalThis.__currentExam = { results: [nearFusion2, farFusion2] };
      assert.ok(/Hợp thị ổn định cả nhìn xa và nhìn gần/.test(model.interpretWorth4Dot(farFusion2)), 'ổn định');
    } finally {
      if (prevExam === undefined) delete globalThis.__currentExam;
      else globalThis.__currentExam = prevExam;
    }
  });

  ok('Báo cáo Phần I: gắn hậu tố (Xa)/(Gần) cho Schober & Hợp thị động', () => {
    assert.strictEqual(model.getReportTestTypeLabel({
      test_type: 'Schober_Heterophoria', distance_mode: 'far',
    }), 'Schober_Heterophoria (Xa)');
    assert.strictEqual(model.getReportTestTypeLabel({
      test_type: 'Schober_Heterophoria', clinical_metrics: { 'Chế độ cự ly': 'Nhìn gần' },
    }), 'Schober_Heterophoria (Gần)');
    assert.strictEqual(model.getReportTestTypeLabel({
      test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'far',
    }), 'Dynamic_Fusional_Vergence (Xa)');
    assert.strictEqual(model.getReportTestTypeLabel({
      test_type: 'Worth 4 Dot (Xa)',
    }), 'Worth 4 Dot (Xa)');
  });

  ok('CSV lịch sử: xuất rõ Worth 4 Dot (Xa)/(Gần) và Chế độ cự ly', () => {
    const prevWindow = global.window;
    try {
      global.window = {};
      require('../js/emr_history_viewer.js');
      const csv = global.window.EMRHistoryViewer.buildCSV([{
        startTime: Date.UTC(2026, 11, 21, 8, 0, 0),
        patientName: 'Smoke A3',
        patientYOB: '1990',
        patientAge: 36,
        results: [
          {
            test_type: 'Worth 4 Dot (Xa)', distance_mode: 'far',
            clinical_metrics: {
              'Cự ly khám': 'Nhìn xa', 'Khoảng cách (m)': 4,
              'Kết quả': 'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)',
              'Khoảng cách': 400, 'Góc thị giác': '22.6°', 'Đảo kênh': 'Không',
            },
          },
          {
            test_type: 'Worth 4 Dot (Gần)', distance_mode: 'near',
            clinical_metrics: {
              'Cự ly khám': 'Nhìn gần', 'Khoảng cách (m)': 0.4,
              'Kết quả': 'Hợp thị (4 hình)', 'Khoảng cách': 40,
              'Góc thị giác': '2.3°', 'Đảo kênh': 'Không',
            },
          },
          {
            test_type: 'Schober_Heterophoria', distance_mode: 'far',
            clinical_metrics: { 'Chế độ cự ly': 'Nhìn xa', 'Khoảng cách (m)': 4, horizontal_prism: 1 },
          },
          {
            test_type: 'Dynamic_Fusional_Vergence', distance_mode: 'near',
            clinical_metrics: { 'Chế độ cự ly': 'Nhìn gần', 'Hướng đo': 'BI', break: 20 },
          },
        ],
      }]);
      assert.ok(csv.includes('[Worth 4 Dot (Xa)]'), 'thiếu dòng Worth 4 Dot (Xa)');
      assert.ok(csv.includes('[Worth 4 Dot (Gần)]'), 'thiếu dòng Worth 4 Dot (Gần)');
      assert.ok(csv.includes('Chế độ cự ly: Nhìn xa'), 'thiếu Chế độ cự ly xa');
      assert.ok(csv.includes('Chế độ cự ly: Nhìn gần'), 'thiếu Chế độ cự ly gần');
    } finally {
      if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    }
  });

  // ================================================================
  // 4. 3 module: mặc định + getDistanceGroup động
  // ================================================================
  const schoberMod = (await import('../modules/schober_test.js')).default;
  const dvMod = (await import('../modules/dynamic_vergence.js')).default;
  const w4dMod = (await import('../modules/worth4dot.js')).default;

  ok('Module mặc định: Schober Gần, Hợp thị động Gần, Worth 4 Dot Xa + getDistanceGroup', () => {
    assert.strictEqual(schoberMod._distanceMode, 'near');
    assert.strictEqual(schoberMod.getDistanceGroup(), 'NEAR');
    assert.strictEqual(dvMod._distanceMode, 'near');
    assert.strictEqual(dvMod.getDistanceGroup(), 'NEAR');
    assert.strictEqual(w4dMod._distanceMode, 'far');
    assert.strictEqual(w4dMod.getDistanceGroup(), 'FAR');
    assert.deepStrictEqual(w4dMod._savedByMode, { far: false, near: false });
  });

  ok('Module: _getDistanceM theo chế độ Xa/Gần + fallback preset', () => {
    const prevWindow = global.window;
    try {
      global.window = {
        __calibrator: { pxPerMm: 3.78, distanceM: 0.4, distanceNearM: 0.4, distanceFarM: 4 },
        BinocularDistanceModel: model,
      };
      assert.strictEqual(schoberMod._getDistanceM(), 0.4);
      schoberMod._distanceMode = 'far';
      assert.strictEqual(schoberMod.getDistanceGroup(), 'FAR');
      assert.strictEqual(schoberMod._getDistanceM(), 4);
      schoberMod._distanceMode = 'near';

      assert.strictEqual(dvMod._getDistanceM(), 0.4);
      dvMod._distanceMode = 'far';
      assert.strictEqual(dvMod._getDistanceM(), 4);
      dvMod._distanceMode = 'near';

      global.window.__calibrator.distanceM = 3;
      w4dMod._distanceMode = 'far';
      assert.strictEqual(w4dMod._getDistanceM(), 3);
      w4dMod._distanceMode = 'near';
      assert.strictEqual(w4dMod._getDistanceM(), 0.4);
      w4dMod._distanceMode = 'far';
    } finally {
      if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    }
  });

  // ================================================================
  // 5. Remote adapters
  // ================================================================
  const adapters = await import('../js/remote_adapters.js');
  const protocol = await import('../js/remote_protocol.js');

  ok('Remote Schober: metrics Cự ly/Trần, choices Gần/Xa, actions đổi theo cự ly, guard đang đo', () => {
    const calls = [];
    const fake = {
      id: 'schober-heterophoria', label: 'Schober',
      _isLocked: false, _testActive: false, _isInverted: false,
      _offsetX: 0, _offsetY: 0, _distanceMode: 'near', _savedToSession: false,
      _getDistanceM() { return this._distanceMode === 'far' ? 4 : 0.4; },
      _getViewportLimits() { return { maxPrismH: 3.2, maxPrismV: 2.1 }; },
      _calcPrismDiopter() { return 0; },
      _setDistanceMode(mode, opts) { calls.push(['mode', mode, opts]); this._distanceMode = mode; },
      _nudge(dx, dy, opts) { calls.push(['nudge', dx, dy, opts]); },
      _draw() {},
      _updateHUD() {},
      _updateSessionUI() {},
    };
    const ad = adapters.getRemoteAdapter('schober-heterophoria');
    let st = ad.getMirrorState(fake);
    const metricVal = (state, k) => (state.metrics.find((m) => m.k === k) || {}).v;
    assert.strictEqual(metricVal(st, 'Cự ly'), 'Gần 0.4 m');
    assert.strictEqual(metricVal(st, 'Trần màn hình'), undefined);
    assert.ok(st.choices.some((c) => c.action === 'set_distance_mode' && c.value === 'near' && c.active));
    assert.ok(st.actions.some((a) => a.name === 'move_right5' && a.label === '→ 5px'));

    let res = ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'set_distance_mode', value: 'far' } });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(fake._distanceMode, 'far');
    assert.strictEqual(calls[calls.length - 1][1], 'far');
    assert.strictEqual(calls[calls.length - 1][2].skipConfirm, true);
    st = ad.getMirrorState(fake);
    assert.strictEqual(metricVal(st, 'Cự ly'), 'Xa 4 m');
    assert.strictEqual(metricVal(st, 'Trần màn hình'), '±3.2Δ');
    assert.ok(st.actions.some((a) => a.name === 'move_right_half' && a.label === '→ 0.5Δ'));

    fake._testActive = true;
    res = ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'set_distance_mode', value: 'near' } });
    assert.strictEqual(res.ok, false);
    assert.ok(/Kết thúc đo/.test(res.message), res.message);

    calls.length = 0;
    res = ad.handleCommand(fake, { type: 'DPAD', payload: { dir: 'left', step: 1 } });
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(calls[0], ['nudge', -1, 0, { count: 1 }]);
    calls.length = 0;
    ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'move_right_half' } });
    assert.deepStrictEqual(calls[0], ['nudge', 1, 0, { count: 2 }]);
  });

  ok('Remote Hợp thị động: metrics Cự ly/Trần, choices BI/BO giữ nguyên, actions set_dist_near/far', () => {
    const calls = [];
    const fake = {
      id: 'dynamic-vergence', label: 'Hợp thị động',
      _stepIndex: 0, _direction: 'BI', _currentPrism: 0, _atCap: false,
      _results: {}, _sidebarHidden: false, _notice: null,
      _distanceMode: 'near',
      _getDistanceM() { return this._distanceMode === 'far' ? 4 : 0.4; },
      _calcMaxPrism() { return this._distanceMode === 'far' ? 8 : 24; },
      _setDistanceMode(mode, opts) { calls.push([mode, opts]); this._distanceMode = mode; },
      _resetTest() {},
      render() {},
      saveResults() { return true; },
    };
    const ad = adapters.getRemoteAdapter('dynamic-vergence');
    let st = ad.getMirrorState(fake);
    const metricVal = (state, k) => (state.metrics.find((m) => m.k === k) || {}).v;
    assert.strictEqual(metricVal(st, 'Cự ly'), 'Gần 0.4 m');
    assert.strictEqual(metricVal(st, 'Trần màn hình'), '24Δ');
    assert.deepStrictEqual(st.choices.map((c) => c.id), ['BI', 'BO']);
    assert.ok(st.actions.some((a) => a.name === 'set_dist_near' && a.active === true));
    assert.ok(st.actions.some((a) => a.name === 'set_dist_far' && a.active === false));

    const res = ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'set_dist_far' } });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(fake._distanceMode, 'far');
    assert.deepStrictEqual(calls[0], ['far', { skipConfirm: true }]);
    st = ad.getMirrorState(fake);
    assert.strictEqual(metricVal(st, 'Cự ly'), 'Xa 4 m');
    assert.strictEqual(metricVal(st, 'Trần màn hình'), '8Δ');
  });

  ok('Remote Worth 4 Dot: metrics Cự ly/Trạng thái lưu, choices giữ 4 kết quả, actions Xa/Gần, SAVE tách test_type', () => {
    const prevExam = globalThis.window;
    const calls = [];
    const savedPayloads = [];
    try {
      globalThis.window = { __currentExam: { results: [] }, __state: { stepIndex: 0 } };
      const fake = {
        id: 'binocular', label: 'Worth 4 Dot', steps: [400, 360, 320, 280, 240, 200, 160, 120, 80, 40],
        _lastIndex: 0, _flickerTimer: null, _selectedRes: null, _saved: false,
        _saveAttempted: false, _isInverted: false, _distanceMode: 'far',
        _savedByMode: { far: false, near: false },
        _getDistanceM() { return this._distanceMode === 'far' ? 4 : 0.4; },
        _setDistanceMode(mode, opts) { calls.push([mode, opts]); this._distanceMode = mode; },
        _updateSaveUI() {},
        _saveResult() {
          const mode = this._distanceMode;
          savedPayloads.push(mode === 'far' ? 'Worth 4 Dot (Xa)' : 'Worth 4 Dot (Gần)');
          this._saved = !!globalThis.window.__currentExam;
          if (this._saved) this._savedByMode[mode] = true;
        },
      };
      const ad = adapters.getRemoteAdapter('binocular');
      let st = ad.getMirrorState(fake);
      const metricVal = (state, k) => (state.metrics.find((m) => m.k === k) || {}).v;
      assert.strictEqual(metricVal(st, 'Cự ly khám'), 'Nhìn xa 4 m');
      assert.strictEqual(metricVal(st, 'Trạng thái lưu'), 'Xa: — · Gần: —');
      assert.strictEqual(st.choices.length, 4);
      assert.ok(st.actions.some((a) => a.name === 'set_dist_far' && a.active === true));
      assert.ok(st.actions.some((a) => a.name === 'set_dist_near' && a.active === false));
      assert.ok(st.actions.some((a) => a.name === 'toggle_flicker'));

      let res = ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'set_dist_near' } });
      assert.strictEqual(res.ok, true);
      assert.strictEqual(fake._distanceMode, 'near');
      assert.deepStrictEqual(calls[0], ['near', { skipConfirm: true }]);
      st = ad.getMirrorState(fake);
      assert.strictEqual(metricVal(st, 'Cự ly khám'), 'Nhìn gần 0.4 m');

      res = ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'choose_result', value: 'Hợp thị (4 hình)' } });
      assert.strictEqual(res.ok, true);
      res = ad.handleCommand(fake, { type: 'SAVE' });
      assert.strictEqual(res.ok, true);
      assert.ok(/Worth 4 Dot \(Gần\)/.test(res.message), res.message);
      st = ad.getMirrorState(fake);
      assert.strictEqual(metricVal(st, 'Trạng thái lưu'), 'Xa: — · Gần: ✓');

      ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'set_dist_far' } });
      fake._saved = false;
      ad.handleCommand(fake, { type: 'ACTION', payload: { action: 'choose_result', value: 'Hợp thị (4 hình)' } });
      res = ad.handleCommand(fake, { type: 'SAVE' });
      assert.strictEqual(res.ok, true);
      assert.ok(/Worth 4 Dot \(Xa\)/.test(res.message), res.message);
      assert.deepStrictEqual(savedPayloads, ['Worth 4 Dot (Gần)', 'Worth 4 Dot (Xa)']);
    } finally {
      if (prevExam === undefined) delete globalThis.window; else globalThis.window = prevExam;
    }
  });

  ok('Remote adapters: Zero-PHI qua sanitizeMirror() + payload < 4096 B', () => {
    const states = [
      {
        view: 'generic', testId: 'schober-heterophoria', label: 'Schober',
        patientName: 'Nguyen Van A', patientId: 'BN-001',
        metrics: [{ k: 'Cự ly', v: 'Xa 4 m' }], actions: [{ name: 'set_distance_mode', label: 'Xa' }],
      },
      {
        view: 'generic', testId: 'dynamic-vergence', label: 'Hợp thị động',
        patientName: 'Nguyen Van A',
        metrics: [{ k: 'Trần màn hình', v: '8Δ' }], choices: [{ id: 'BI', label: 'BI' }],
      },
      {
        view: 'generic', testId: 'binocular', label: 'Worth 4 Dot',
        patientName: 'Nguyen Van A',
        metrics: [{ k: 'Cự ly khám', v: 'Nhìn xa 4 m' }], choices: [{ id: '0', label: 'Hợp thị (4 hình)' }],
      },
    ];
    for (const raw of states) {
      const clean = protocol.sanitizeMirror(raw);
      const json = JSON.stringify(clean);
      assert.ok(Buffer.byteLength(json, 'utf8') <= protocol.MIRROR_MAX_BYTES, `${raw.testId} > 4096 B`);
      assert.ok(!('patientName' in clean) && !('patientId' in clean), `${raw.testId} còn PHI`);
      assert.ok(!json.includes('Nguyen Van A') && !json.includes('BN-001'), `${raw.testId} lọt PHI`);
      assert.ok(clean.actions || clean.choices || clean.metrics, `${raw.testId} mất nội dung`);
    }
  });

  // ================================================================
  // 6. CSS gate
  // ================================================================
  ok('CSS A3: 0 z-index số cứng + có đủ segmented 3 bài', () => {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'binocular_distance_a3.css'), 'utf8');
    assert.ok(!/(?:^|[;{\s])z-index\s*:\s*-?\d/i.test(css), 'có z-index số cứng trong CSS A3');
    assert.ok(/\.sch-mode-seg/.test(css) && /\.dv-mode-seg/.test(css) && /\.w4d-mode-seg/.test(css));
    assert.ok(/\.w4d-saved-summary/.test(css) && /\.dv-narrow-warning/.test(css));
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  console.log('Binocular distance A3: ALL PASS');
})();
