#!/usr/bin/env node
/**
 * tests/test-aniseikonia-cyclotorsion.js
 * A4 Đợt 1 — Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh Anaglyph):
 *  - Lõi UMD AniseikoniaCyclotorsionModel: công thức đối xứng r = S_OD/S_OS,
 *    3 phương đo, cỡ thị tiêu góc thị giác 4.5° + kẹp [18%, 55%], fallback 3.78.
 *  - Cyclotorsion: khóa luật dấu OD/OS (OD +5 Excyclo, OS -5 Excyclo...),
 *    bước 0.5/2/0.25, clamp ±25°, 4 bậc ngưỡng.
 *  - State/validate/payload EMR phẳng + payload cấu trúc schemaVersion 1,
 *    nhận định chỉ 1 phần / đủ 2 phần, hydrate phiên, CSV sạch [object Object].
 *  - Cổng tĩnh: CSS 0 z-index cứng, module đọc window.__anaglyphColors động.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

const ROOT = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

(async () => {
  const model = require('../js/aniseikonia_cyclotorsion_model.js');
  assert.strictEqual(globalThis.AniseikoniaCyclotorsionModel, model,
    'UMD gắn globalThis.AniseikoniaCyclotorsionModel');

  const uiMod = await import('../modules/aniseikonia_cyclotorsion.js');
  const ac = uiMod.default;
  const ui = await import('../js/ui_helpers.js');
  const remoteCatalog = await import('../js/remote_catalog.js');
  const remoteAdapters = await import('../js/remote_adapters.js');
  const remoteProtocol = await import('../js/remote_protocol.js');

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

  // ================================================================
  // 1. Aniseikonia mathematical core
  // ================================================================
  ok('Aniseikonia: công thức đối xứng r = S_OD/S_OS đúng hai nhánh δ ≥ 0 và δ < 0', () => {
    near(model.getAniseikoniaRatio(0), 1, 1e-12, 'δ=0');
    near(model.getAniseikoniaRatio(10), 1.1, 1e-12, 'δ=+10');
    near(model.getAniseikoniaRatio(25), 1.25, 1e-12, 'δ=+25');
    near(model.getAniseikoniaRatio(-10), 1 / 1.1, 1e-12, 'δ=-10');
    near(model.getAniseikoniaRatio(-25), 1 / 1.25, 1e-12, 'δ=-25');

    const pos = model.getAniseikoniaScaleFactors(10);
    near(pos.odScale / pos.osScale, 1.1, 1e-12, 'S_OD/S_OS = r');
    near(pos.odScale * pos.osScale, 1, 1e-12, 'tích tỉ lệ = 1 (đối xứng)');
    const neg = model.getAniseikoniaScaleFactors(-10);
    near(neg.odScale / neg.osScale, 1 / 1.1, 1e-12, 'S_OD/S_OS = r (δ<0)');
    near(neg.odScale * neg.osScale, 1, 1e-12, 'đối xứng giữ tích = 1');

    const sizes = model.getAniseikoniaSizes(10, 100);
    near(sizes.odSize / sizes.osSize, 1.1, 1e-12, 'odSize/osSize');
    near(sizes.odSize, 100 * Math.sqrt(1.1), 1e-9, 'odSize');
    near(sizes.osSize, 100 / Math.sqrt(1.1), 1e-9, 'osSize');
  });

  ok('Aniseikonia: parse/clamp ±25%, bước 0.5 / Shift 2.0 / Alt 0.25', () => {
    assert.strictEqual(model.parseAniseikoniaValue('3,5%'), 3.5);
    assert.strictEqual(model.parseAniseikoniaValue('99'), 25);
    assert.strictEqual(model.parseAniseikoniaValue('-99'), -25);
    assert.strictEqual(model.parseAniseikoniaValue(''), null);
    assert.strictEqual(model.parseAniseikoniaValue('abc'), null);
    assert.strictEqual(model.clampAniseikonia(-30), -25);
    assert.strictEqual(model.clampAniseikonia(30), 25);

    assert.strictEqual(model.nudgeAniseikonia(0, 1), 0.5);
    assert.strictEqual(model.nudgeAniseikonia(0, -1), -0.5);
    assert.strictEqual(model.nudgeAniseikonia(0, 1, { shift: true }), 2.0);
    assert.strictEqual(model.nudgeAniseikonia(0, 1, { alt: true }), 0.25);
    assert.strictEqual(model.nudgeAniseikonia(24.5, 1, { shift: true }), 25);
    assert.strictEqual(model.nudgeAniseikonia(-24.5, -1, { shift: true }), -25);
  });

  ok('Aniseikonia: quy ước diễn giải tường minh + 4 bậc ngưỡng', () => {
    const plus = model.describeAniseikonia(3.5);
    assert.strictEqual(plus.direction, 'od_smaller');
    assert.ok(plus.description.includes('Ảnh cảm nhận OD nhỏ hơn OS 3.5% (Micropsia OD / Macropsia OS)'), plus.description);
    assert.strictEqual(plus.metricLabel, '3.5% (OD nhỏ hơn OS)');
    assert.strictEqual(plus.severity, 'moderate');
    assert.strictEqual(plus.label, '⚠️ Trung bình');
    assert.ok(plus.note.includes('asthenopia') && plus.note.includes('kính iseikonic'));

    const minus = model.describeAniseikonia(-2.5);
    assert.strictEqual(minus.direction, 'os_smaller');
    assert.ok(minus.description.includes('Ảnh cảm nhận OS nhỏ hơn OD 2.5% (Micropsia OS / Macropsia OD)'), minus.description);
    assert.strictEqual(minus.metricLabel, '2.5% (OS nhỏ hơn OD)');
    assert.strictEqual(minus.severity, 'mild');
    assert.strictEqual(minus.label, 'ℹ️ Chênh lệch nhẹ');

    const balanced = model.describeAniseikonia(0.5);
    assert.strictEqual(balanced.direction, 'balanced');
    assert.ok(balanced.description.includes('Cân bằng kích thước ảnh (< 1.0%)'), balanced.description);
    assert.strictEqual(balanced.severity, 'normal');
    assert.strictEqual(balanced.label, '✅ Bình thường');

    assert.strictEqual(model.describeAniseikonia(1.0).severity, 'mild');
    assert.strictEqual(model.describeAniseikonia(2.9).severity, 'mild');
    assert.strictEqual(model.describeAniseikonia(3.0).severity, 'moderate');
    assert.strictEqual(model.describeAniseikonia(4.9).severity, 'moderate');
    assert.strictEqual(model.describeAniseikonia(5.0).severity, 'severe');
    assert.strictEqual(model.describeAniseikonia(-5.0).label, '⚠️ Nặng');
    assert.ok(model.describeAniseikonia(5.0).note.includes('Amsler/OCT'));
  });

  ok('Aniseikonia: 3 phương overall/vertical/horizontal co giãn đúng trục', () => {
    const base = 200;
    const overall = model.getAniseikoniaGeometry(10, { baseSize: base, meridian: 'overall' });
    near(overall.odWidth, overall.osWidth * 1.1, 1e-9, 'overall width');
    near(overall.odHeight, overall.osHeight * 1.1, 1e-9, 'overall height');
    near(overall.gapPx, base * model.ANISEIKONIA_GAP_RATIO, 1e-9, 'gap');

    const vertical = model.getAniseikoniaGeometry(10, { baseSize: base, meridian: 'vertical' });
    assert.strictEqual(vertical.odWidth, base, 'dọc 90°: ngang không đổi');
    assert.strictEqual(vertical.osWidth, base);
    near(vertical.odHeight, base * Math.sqrt(1.1), 1e-9, 'dọc 90°: dọc co giãn OD');
    near(vertical.osHeight, base / Math.sqrt(1.1), 1e-9, 'dọc 90°: dọc co giãn OS');

    const horizontal = model.getAniseikoniaGeometry(10, { baseSize: base, meridian: 'horizontal' });
    assert.strictEqual(horizontal.odHeight, base, 'ngang 180°: dọc không đổi');
    assert.strictEqual(horizontal.osHeight, base);
    near(horizontal.odWidth, base * Math.sqrt(1.1), 1e-9, 'ngang 180°: ngang co giãn OD');
    near(horizontal.osWidth, base / Math.sqrt(1.1), 1e-9, 'ngang 180°: ngang co giãn OS');
    assert.strictEqual(model.normalizeMeridian('dọc'), 'vertical');
    assert.strictEqual(model.normalizeMeridian('ngang'), 'horizontal');
    assert.strictEqual(model.getMeridianLabel('overall'), 'Tổng thể (Overall)');
  });

  ok('Cỡ thị tiêu: 4.5° tại 0.4 m × fallback 3.78 px/mm + kẹp [18%, 55%]', () => {
    const expectedRaw = 2 * 400 * Math.tan((2.25 * Math.PI) / 180) * 3.78;
    near(model.getTargetAngleSizePx({ distanceM: 0.4, pxPerMm: 3.78 }), expectedRaw, 1e-9, 'raw 4.5°');
    near(model.getTargetAngleSizePx({ distanceM: 0.4 }), expectedRaw, 1e-9, 'fallback 3.78');
    near(model.getAniseikoniaBaseSizePx({ distanceM: 0.4, stageW: 1200, stageH: 600 }), expectedRaw, 1e-9, 'không kẹp khi vừa');

    near(model.getAniseikoniaBaseSizePx({ distanceM: 0.4, pxPerMm: 3.78, stageW: 2000, stageH: 2000 }),
      2000 * 0.18, 1e-9, 'kẹp tối thiểu 18%');
    near(model.getAniseikoniaBaseSizePx({ distanceM: 4, pxPerMm: 3.78, stageW: 400, stageH: 400 }),
      400 * 0.55, 1e-9, 'kẹp tối đa 55%');
  });

  // ================================================================
  // 2. Cyclotorsion sign lock + thresholds
  // ================================================================
  ok('Cyclotorsion: KHÓA luật dấu OD/OS (OD +5 Excyclo, OD -5 Incyclo, OS -5 Excyclo, OS +5 Incyclo)', () => {
    assert.strictEqual(model.isExcyclotorsion('OD', 5), true, 'OD +5 = Excyclo');
    assert.strictEqual(model.isExcyclotorsion('OD', -5), false, 'OD -5 = Incyclo');
    assert.strictEqual(model.isExcyclotorsion('OS', -5), true, 'OS -5 = Excyclo');
    assert.strictEqual(model.isExcyclotorsion('OS', 5), false, 'OS +5 = Incyclo');
    assert.strictEqual(model.isExcyclotorsion('OD', 0.25), false, 'dưới 0.5° chưa tính');
    assert.strictEqual(model.isExcyclotorsion('OD', 0.5), true, 'đúng 0.5° bắt đầu tính');

    const odPos = model.describeCyclotorsion('OD', 4.5);
    assert.strictEqual(odPos.code, 'excyclotorsion');
    assert.strictEqual(odPos.shortLabel, 'Excyclotorsion');
    assert.strictEqual(odPos.metricLabel, '4.5° Excyclotorsion (Xoay ngoài OD)');
    assert.ok(odPos.directionLabel.includes('Xoay ngoài OD'));
    assert.strictEqual(odPos.label, '⚠️ Xoay trục trung bình');

    const odNeg = model.describeCyclotorsion('OD', -4.5);
    assert.strictEqual(odNeg.code, 'incyclotorsion');
    assert.strictEqual(odNeg.metricLabel, '4.5° Incyclotorsion (Xoay trong OD)');

    const osNeg = model.describeCyclotorsion('OS', -4.5);
    assert.strictEqual(osNeg.code, 'excyclotorsion');
    assert.strictEqual(osNeg.metricLabel, '4.5° Excyclotorsion (Xoay ngoài OS)');

    const osPos = model.describeCyclotorsion('OS', 4.5);
    assert.strictEqual(osPos.code, 'incyclotorsion');
    assert.strictEqual(osPos.metricLabel, '4.5° Incyclotorsion (Xoay trong OS)');

    const zero = model.describeCyclotorsion('OD', 0);
    assert.strictEqual(zero.code, 'none');
    assert.strictEqual(zero.shortLabel, 'Không xoay');
    assert.strictEqual(zero.isExcyclo, false);
    assert.strictEqual(zero.isIncyclo, false);
  });

  ok('Cyclotorsion: bước 0.5 / Shift 2.0 / Alt 0.25, clamp ±25°, 4 bậc ngưỡng', () => {
    assert.strictEqual(model.parseCyclotorsionValue('-3,5°'), -3.5);
    assert.strictEqual(model.parseCyclotorsionValue('99'), 25);
    assert.strictEqual(model.parseCyclotorsionValue('-99'), -25);
    assert.strictEqual(model.parseCyclotorsionValue(''), null);
    assert.strictEqual(model.nudgeCyclotorsion(0, 1), 0.5);
    assert.strictEqual(model.nudgeCyclotorsion(0, -1), -0.5);
    assert.strictEqual(model.nudgeCyclotorsion(0, 1, { shift: true }), 2.0);
    assert.strictEqual(model.nudgeCyclotorsion(0, 1, { alt: true }), 0.25);
    assert.strictEqual(model.nudgeCyclotorsion(24.5, 1), 25);
    assert.strictEqual(model.nudgeCyclotorsion(-25, -1), -25);

    assert.strictEqual(model.getCyclotorsionClassification(0.5, 'OD').severity, 'normal');
    assert.strictEqual(model.getCyclotorsionClassification(1.0, 'OD').severity, 'mild');
    assert.strictEqual(model.getCyclotorsionClassification(2.9, 'OD').severity, 'mild');
    assert.strictEqual(model.getCyclotorsionClassification(3.0, 'OD').severity, 'moderate');
    assert.strictEqual(model.getCyclotorsionClassification(9.9, 'OD').severity, 'moderate');
    const severe = model.getCyclotorsionClassification(10.0, 'OD');
    assert.strictEqual(severe.severity, 'severe');
    assert.strictEqual(severe.label, '⚠️ Xoay trục nặng');
    assert.ok(severe.note.includes('dây IV hai bên'), severe.note);
    assert.ok(model.getCyclotorsionClassification(3.0, 'OD').note.includes('Parks 3-step'));

    const sep = model.getCyclotorsionSeparationPx({ distanceM: 0.4, pxPerMm: 3.78 });
    assert.ok(sep > 0 && sep < 120, `sep=${sep}`);
    assert.ok(model.getCyclotorsionSeparationPx({ distanceM: 4, pxPerMm: 3.78 }) > sep);
    assert.ok(model.normalizeCycloLayout('giao cắt') === 'cross');
    assert.ok(model.normalizeCycloAxis('dọc') === 'vertical');
    assert.strictEqual(model.normalizeCycloEye('right'), 'OD');
    assert.strictEqual(model.normalizeCycloEye('left'), 'OS');
  });

  // ================================================================
  // 3. Anaglyph color getters (động) + state + validate
  // ================================================================
  ok('Anaglyph: getter đọc window.__anaglyphColors động, fallback chuẩn', () => {
    const mock = { __anaglyphColors: { cyan: '#11EEEE', red: '#EE1111' } };
    assert.strictEqual(model.getAnaglyphColors(mock).od, '#11EEEE');
    assert.strictEqual(model.getAnaglyphColors(mock).os, '#EE1111');
    mock.__anaglyphColors.cyan = '#22DDDD';
    mock.__anaglyphColors.red = '#DD2222';
    assert.strictEqual(model.getAnaglyphColors(mock).od, '#22DDDD', 'không cache màu cũ');
    assert.strictEqual(model.getAnaglyphColors(mock).os, '#DD2222');
    const fallback = model.getAnaglyphColors({});
    assert.strictEqual(fallback.od, '#4DFFFF');
    assert.strictEqual(fallback.os, '#FF4D4D');
    assert.strictEqual(fallback.fixation, '#000000');
  });

  ok('State: empty/normalize/clamp/hasAnyData/status/validate', () => {
    const empty = model.emptyAniseikoniaCyclotorsion();
    assert.strictEqual(empty.schemaVersion, 1);
    assert.strictEqual(empty.distanceMode, 'near');
    assert.deepStrictEqual(empty.aniseikonia, {
      recorded: false, valuePercent: 0, meridian: 'overall', fixationDot: true,
    });
    assert.deepStrictEqual(empty.cyclotorsion, {
      recorded: false, testedEye: 'OD', angleDeg: 0, layout: 'parallel', axis: 'horizontal',
    });
    assert.strictEqual(model.hasAnyData(empty), false);
    assert.strictEqual(model.hasRecordedData(empty), false);

    const normalized = model.normalizeAniseikoniaCyclotorsion({
      distanceMode: 'far',
      aniseikonia: { recorded: true, valuePercent: 80, meridian: 'dọc', fixationDot: false },
      cyclotorsion: { recorded: true, testedEye: 'os', angleDeg: -80, layout: 'giao cắt', axis: 'dọc' },
    });
    assert.strictEqual(normalized.distanceMode, 'far');
    assert.strictEqual(normalized.aniseikonia.valuePercent, 25);
    assert.strictEqual(normalized.aniseikonia.meridian, 'vertical');
    assert.strictEqual(normalized.aniseikonia.fixationDot, false);
    assert.strictEqual(normalized.cyclotorsion.testedEye, 'OS');
    assert.strictEqual(normalized.cyclotorsion.angleDeg, -25);
    assert.strictEqual(normalized.cyclotorsion.layout, 'cross');
    assert.strictEqual(normalized.cyclotorsion.axis, 'vertical');
    assert.strictEqual(model.hasAnyData(normalized), true);
    assert.strictEqual(model.hasRecordedData(normalized), true);
    assert.deepStrictEqual(model.getPartStatus(normalized), {
      aniseikonia: 'Đã ghi', cyclotorsion: 'Đã ghi',
    });

    const dirtyNotRecorded = model.emptyAniseikoniaCyclotorsion();
    dirtyNotRecorded.aniseikonia.valuePercent = 2;
    assert.strictEqual(model.hasAnyData(dirtyNotRecorded), true);
    assert.strictEqual(model.hasRecordedData(dirtyNotRecorded), false);

    assert.strictEqual(model.validateAniseikoniaCyclotorsion(normalized).valid, true);
    const invalid = model.validateAniseikoniaCyclotorsion({
      aniseikonia: { valuePercent: 30 },
      cyclotorsion: { angleDeg: -30 },
    });
    assert.strictEqual(invalid.valid, false);
    assert.ok(invalid.errors.some((e) => /Aniseikonia vượt phạm vi/.test(e)));
    assert.ok(invalid.errors.some((e) => /Xoay trục vượt phạm vi/.test(e)));
  });

  // ================================================================
  // 4. Payload, interpretation, CSV, report, hydrate
  // ================================================================
  ok('Payload EMR: phẳng 100%, đúng khóa, payload cấu trúc schemaVersion 1', () => {
    const s = model.emptyAniseikoniaCyclotorsion({ distanceMode: 'near' });
    s.aniseikonia.recorded = true;
    s.aniseikonia.valuePercent = 3.5;
    s.aniseikonia.meridian = 'overall';
    s.cyclotorsion.recorded = true;
    s.cyclotorsion.testedEye = 'OD';
    s.cyclotorsion.angleDeg = 4.5;
    s.cyclotorsion.layout = 'parallel';
    s.cyclotorsion.axis = 'horizontal';

    const p = model.buildAniseikoniaCyclotorsionEmrPayload(s);
    assert.strictEqual(p.testId, 'binocular-aniseikonia-cyclotorsion');
    assert.strictEqual(p.test_type, 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)');
    assert.strictEqual(p.distance_mode, 'near');
    assert.strictEqual(p.eye_tested, 'OU');
    assert.strictEqual(p.clinical_metrics['Chế độ cự ly'], 'Nhìn gần');
    assert.strictEqual(p.clinical_metrics['Khoảng cách (m)'], 0.4);
    assert.strictEqual(p.clinical_metrics['Aniseikonia — Phương đo'], 'Tổng thể (Overall)');
    assert.strictEqual(p.clinical_metrics['Aniseikonia (%)'], '3.5% (OD nhỏ hơn OS)');
    assert.strictEqual(p.clinical_metrics['Xoay trục — Mắt đo'], 'OD');
    assert.strictEqual(p.clinical_metrics['Xoay trục (°)'], '4.5° Excyclotorsion (Xoay ngoài OD)');
    assert.ok(p.clinical_metrics['Kiểu đo xoay trục'].includes('2 vạch song song'));
    assert.ok(p.clinical_metrics['Nhận định tham chiếu'].includes('Trung bình'));
    assert.ok(p.clinical_metrics['Nhận định tham chiếu'].includes('Xoay trục trung bình'));
    assert.ok(Object.values(p.clinical_metrics).every((v) =>
      v !== null && typeof v !== 'object' && !Array.isArray(v)), 'clinical_metrics phẳng 100%');
    assert.strictEqual(p.aniseikonia_cyclotorsion_payload.schemaVersion, 1);
    assert.strictEqual(p.aniseikonia_cyclotorsion_payload.aniseikonia.valuePercent, 3.5);
    assert.strictEqual(p.aniseikonia_cyclotorsion_payload.cyclotorsion.angleDeg, 4.5);

    const far = model.buildAniseikoniaCyclotorsionEmrPayload({
      distanceMode: 'far', cyclotorsion: { recorded: true, testedEye: 'OS', angleDeg: -10 },
    });
    assert.strictEqual(far.distance_mode, 'far');
    assert.strictEqual(far.clinical_metrics['Chế độ cự ly'], 'Nhìn xa');
    assert.strictEqual(far.clinical_metrics['Khoảng cách (m)'], 4);
    assert.ok(!('Aniseikonia (%)' in far.clinical_metrics), 'chưa ghi Aniseikonia thì không có khóa');
    assert.ok(far.clinical_metrics['Xoay trục (°)'].includes('10.0° Excyclotorsion (Xoay ngoài OS)'));
    assert.strictEqual(far.aniseikonia_cyclotorsion_payload.aniseikonia.recorded, false);

    const onlyAn = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: -2.5, meridian: 'horizontal' },
    });
    assert.ok(!('Xoay trục (°)' in onlyAn.clinical_metrics));
    assert.strictEqual(onlyAn.clinical_metrics['Aniseikonia — Phương đo'], 'Ngang (180°)');
    assert.strictEqual(onlyAn.clinical_metrics['Aniseikonia (%)'], '2.5% (OS nhỏ hơn OD)');
  });

  ok('Nhận định: chỉ đo 1 phần và đủ 2 phần; fallback từ clinical_metrics', () => {
    const onlyAn = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: 0.5 },
    });
    const onlyAnText = model.interpretAniseikoniaCyclotorsion(onlyAn);
    assert.ok(onlyAnText.includes('Bình thường') && onlyAnText.includes('Cân bằng'), onlyAnText);
    assert.ok(!onlyAnText.includes('Xoay trục'), onlyAnText);

    const onlyCy = model.buildAniseikoniaCyclotorsionEmrPayload({
      cyclotorsion: { recorded: true, testedEye: 'OS', angleDeg: 4.5 },
    });
    const onlyCyText = model.interpretAniseikoniaCyclotorsion(onlyCy);
    assert.ok(onlyCyText.includes('Xoay trục trung bình'), onlyCyText);
    assert.ok(onlyCyText.includes('Incyclotorsion'), onlyCyText);
    assert.ok(!onlyCyText.includes('Aniseikonia'), onlyCyText);

    const both = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: 5 },
      cyclotorsion: { recorded: true, testedEye: 'OD', angleDeg: -2 },
    });
    const bothText = model.interpretAniseikoniaCyclotorsion(both);
    assert.ok(bothText.includes('Nặng') && bothText.includes('Amsler/OCT'), bothText);
    assert.ok(bothText.includes('Xoay trục nhẹ') && bothText.includes('Incyclotorsion'), bothText);

    // Chỉ còn clinical_metrics (không payload cấu trúc) vẫn đọc lại được dấu.
    const fromMetrics = model.interpretAniseikoniaCyclotorsion({
      test_type: model.TEST_TYPE,
      clinical_metrics: {
        'Aniseikonia (%)': '3.5% (OD nhỏ hơn OS)',
        'Aniseikonia — Phương đo': 'Tổng thể (Overall)',
        'Xoay trục — Mắt đo': 'OS',
        'Xoay trục (°)': '10.0° Excyclotorsion (Xoay ngoài OS)',
        'Kiểu đo xoay trục': '2 vạch song song · Ngang 0°',
      },
    });
    assert.ok(fromMetrics.includes('OD nhỏ hơn OS 3.5%'), fromMetrics);
    assert.ok(fromMetrics.includes('Excyclotorsion') && fromMetrics.includes('nặng'), fromMetrics);

    const emptyInterp = model.interpretAniseikoniaCyclotorsion(model.emptyAniseikoniaCyclotorsion());
    assert.ok(/Chưa đo/.test(emptyInterp), emptyInterp);
  });

  ok('CSV lịch sử không có [object Object] và có dòng kết quả A4', () => {
    const source = read('js', 'emr_history_viewer.js');
    const sandbox = { window: {}, console };
    vm.runInNewContext(source, sandbox);
    const buildCSV = sandbox.window.EMRHistoryViewer &&
      sandbox.window.EMRHistoryViewer.buildCSV;
    assert.strictEqual(typeof buildCSV, 'function', 'EMRHistoryViewer.buildCSV phải có');

    const payload = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: 3.5 },
      cyclotorsion: { recorded: true, testedEye: 'OD', angleDeg: 4.5 },
    });
    payload.timestamp = Date.now();
    const csv = buildCSV([{
      startTime: payload.timestamp - 1000,
      patientName: 'TEST A4',
      patientYOB: 1990,
      patientAge: 36,
      results: [payload],
    }]);
    assert.ok(!csv.includes('[object Object]'), 'CSV không được có [object Object]');
    assert.ok(csv.includes('Aniseikonia & Cyclotorsion'), 'CSV có tên bài');
    assert.ok(csv.includes('Aniseikonia (%)'), 'CSV có Aniseikonia (%)');
    assert.ok(csv.includes('Xoay trục (°)'), 'CSV có Xoay trục (°)');
    assert.ok(csv.includes('4.5° Excyclotorsion (Xoay ngoài OD)'));
  });

  ok('Báo cáo HTML: .emr-ac-card + print + escape XSS', () => {
    const payload = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: -2.5, meridian: 'vertical' },
      cyclotorsion: { recorded: true, testedEye: 'OS', angleDeg: -4.5, layout: 'cross', axis: 'vertical' },
    });
    const modal = model.buildReportSummaryHTML(payload, false);
    const print = model.buildReportSummaryHTML(payload, true);
    assert.ok(modal.includes('class="emr-ac-card"') && modal.includes('data-test="emr-ac-card"'));
    assert.ok(print.includes('emr-ac-card--print'));
    assert.ok(modal.includes('Aniseikonia (%)') && modal.includes('Cyclotorsion'));
    assert.ok(modal.includes('2.5% (OS nhỏ hơn OD)') && modal.includes('Dọc (90°)'));
    assert.ok(modal.includes('4.5° Excyclotorsion (Xoay ngoài OS)'));
    assert.ok(modal.includes('Nhận định tham chiếu'));
    assert.strictEqual(model.buildReportSummaryHTML(null), '');
    // Dữ liệu lạ bị normalize nên không chèn HTML thô.
    const evil = model.buildReportSummaryHTML({
      aniseikonia: { recorded: true, valuePercent: '<script>alert(1)</script>' },
    });
    assert.ok(!/<script>alert\(1\)<\/script>/.test(evil));
  });

  ok('Hydrate bản ghi mới nhất cùng phiên (timestamp >= exam.startTime)', () => {
    const makePayload = (delta, angle) => model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: delta },
      cyclotorsion: { recorded: true, testedEye: 'OD', angleDeg: angle },
    });
    const exam = {
      patientId: 'P-A4',
      startTime: 2000,
      results: [
        { testId: model.TEST_ID, timestamp: 1500, aniseikonia_cyclotorsion_payload: makePayload(9, 9).aniseikonia_cyclotorsion_payload },
        { testId: model.TEST_ID, timestamp: 2100, aniseikonia_cyclotorsion_payload: makePayload(1.5, 1).aniseikonia_cyclotorsion_payload },
        { testId: model.TEST_ID, timestamp: 2500, aniseikonia_cyclotorsion_payload: makePayload(3.5, 4.5).aniseikonia_cyclotorsion_payload },
      ],
    };
    const hydrated = model.hydrateAniseikoniaCyclotorsionFromExam(exam);
    assert.ok(hydrated, 'phải hydrate được');
    assert.strictEqual(hydrated.aniseikonia.valuePercent, 3.5, 'lấy bản mới nhất >= startTime');
    assert.strictEqual(hydrated.cyclotorsion.angleDeg, 4.5);
    assert.strictEqual(hydrated.aniseikonia.recorded, true);
    assert.strictEqual(model.hydrateAniseikoniaCyclotorsionFromExam({
      patientId: 'P-B', startTime: 3000, results: exam.results,
    }), null);
    assert.strictEqual(model.hydrateAniseikoniaCyclotorsionFromExam({
      patientId: 'P-C', startTime: 1000, results: [],
    }), null);
    assert.strictEqual(model.isAniseikoniaCyclotorsionResult({ testId: 'other' }), false);
    assert.strictEqual(model.isAniseikoniaCyclotorsionResult({ test_type: model.TEST_TYPE }), true);
  });

  // ================================================================
  // 5. Module ES (API state dùng cho UI/Remote) + cổng tĩnh CSS/JS
  // ================================================================
  ok('Module ES: id/label/metadata + mutators + chặn fake-save khi chưa mở phiên', () => {
    assert.strictEqual(uiMod.AC_ID, 'binocular-aniseikonia-cyclotorsion');
    assert.strictEqual(ac.id, 'binocular-aniseikonia-cyclotorsion');
    assert.strictEqual(ac.label, 'Aniseikonia · Xoay trục');
    assert.strictEqual(uiMod.AC_TITLE, 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)');
    assert.strictEqual(uiMod.AC_SAVE_LABEL, 'Lưu kết quả (S)');
    assert.strictEqual(ac.getDistanceGroup(), 'NEAR');

    ['render', 'cleanup', '_saveResult', 'saveResults', 'buildEmrPayload',
      '_setTab', '_setDistanceMode', '_setMeridian', '_setAniseikoniaValue',
      '_setCycloEye', '_setCycloLayout', '_setCycloAxis', '_setCyclotorsionAngle',
      '_step', '_recordCurrentPart', '_resetCurrentPart', '_setPanelHidden',
      '_togglePanelHidden', 'getMirrorState'].forEach((name) => {
      assert.strictEqual(typeof ac[name], 'function', `thiếu method ${name}`);
    });

    ac._resetAllState();
    ac._setTab('aniseikonia');
    ac._setAniseikoniaValue(-2.5);
    ac._setMeridian('vertical');
    ac._recordCurrentPart();
    assert.strictEqual(ac._getState().aniseikonia.recorded, true);
    ac._setTab('cyclotorsion');
    ac._setCycloEye('OS');
    ac._setCycloAxis('vertical');
    ac._setCycloLayout('cross');
    ac._step(1, { shift: true }); // +2°
    assert.strictEqual(ac._getState().cyclotorsion.angleDeg, 2);
    assert.strictEqual(ac._getState().cyclotorsion.testedEye, 'OS');
    ac._flipReferenceEye();
    assert.strictEqual(ac._getState().cyclotorsion.testedEye, 'OD');
    ac._recordCurrentPart();
    const p = ac.buildEmrPayload();
    assert.strictEqual(p.clinical_metrics['Aniseikonia (%)'], '2.5% (OS nhỏ hơn OD)');
    assert.strictEqual(p.clinical_metrics['Aniseikonia — Phương đo'], 'Dọc (90°)');
    assert.ok(p.clinical_metrics['Xoay trục (°)'].includes('Excyclotorsion'));

    // Chưa mở phiên: _saveResult phải trả false, giữ nguyên số đo, không bắn event.
    const prevExam = globalThis.__currentExam;
    const prevDispatch = globalThis.document;
    let dispatched = 0;
    globalThis.__currentExam = null;
    globalThis.document = { dispatchEvent: () => { dispatched++; } };
    try {
      assert.strictEqual(ac._saveResult(), false);
      assert.strictEqual(dispatched, 0, 'fake-save không được phát visionTestCompleted');
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, -2.5, 'giữ nguyên số đo');
      assert.strictEqual(ac._getState().cyclotorsion.angleDeg, 2);
      assert.strictEqual(ac._saved, false);
    } finally {
      globalThis.__currentExam = prevExam;
      globalThis.document = prevDispatch;
      ac._resetAllState();
      ac._setTab('aniseikonia');
    }
  });

  ok('Cổng tĩnh module: đọc window.__anaglyphColors động, canvas multiply, ẩn bảng is-testing', () => {
    const src = read('modules', 'aniseikonia_cyclotorsion.js');
    assert.ok(/function getTargetRightEyeColor\(\)[\s\S]{0,220}window\.__anaglyphColors\?\.cyan/.test(src),
      'màu OD phải đọc window.__anaglyphColors động trong getter');
    assert.ok(/function getTargetLeftEyeColor\(\)[\s\S]{0,220}window\.__anaglyphColors\?\.red/.test(src),
      'màu OS phải đọc window.__anaglyphColors động trong getter');
    assert.ok(src.includes("globalCompositeOperation = 'multiply'"));
    assert.ok(src.includes("BG_COLOR = '#FFFFFF'"));
    assert.ok(src.includes('data-vt-save-label'));
    assert.ok(src.includes('renderNoSessionBanner'));
    assert.ok(src.includes('is-testing'));
    assert.ok(src.includes('CHROME_SELECTOR'));
    assert.ok(src.includes("target.closest('[data-ac-action]"));
    assert.ok(!/key\s*===\s*['"]s['"]/i.test(src), 'không tự gắn phím S');
  });

  ok('Cổng tĩnh CSS: 0 z-index cứng, token --vt-*, nút ≥44px, responsive & print', () => {
    const css = read('css', 'aniseikonia_cyclotorsion.css');
    [
      '.ac-root', '.ac-shell', '.ac-stage', '.ac-canvas', '.ac-panel',
      '.ac-head', '.ac-tab-seg', '.ac-mode-seg', '.ac-seg', '.ac-readout',
      '.ac-step-row', '.ac-toggle', '.ac-parts-actions', '.ac-pill',
      '.ac-actions', '.ac-status', '.ac-show-panel', '.emr-ac-card',
      '.emr-ac-card--print',
    ].forEach((sel) => {
      if (sel === '.ac-parts-actions') {
        assert.ok(css.includes('.ac-part-actions'), 'CSS thiếu selector .ac-part-actions');
      } else {
        assert.ok(css.includes(sel), `CSS thiếu selector ${sel}`);
      }
    });
    assert.ok(!/z-index\s*:/i.test(css), 'không thêm z-index cứng (kể cả số)');
    assert.ok(css.includes('var(--vt-'), 'dùng token --vt-*');
    assert.ok(css.includes('min-height: 44px') && css.includes('min-width: 44px'), 'nút chạm ≥ 44px');
    assert.ok(css.includes('@media print') && css.includes('@media (max-width: 600px)'));
    assert.ok(css.includes('.ac-shell.is-testing > .ac-panel'), 'ẩn sidepanel khi đo');
    assert.ok(css.includes('overflow-x: hidden'), 'chống tràn ngang');
    assert.ok(css.includes('background: #ffffff'), 'stage nền trắng');
    assert.ok(css.includes('grid-template-columns: 1fr'), 'mobile chuyển 1 cột cho phần thao tác');
  });

  // ================================================================
  // 6. Đợt 4 — Remote adapter, Zero-PHI, B7 registry, CSV, docs link
  // ================================================================
  ok('Đợt 4 — Remote adapter A4 Generic View: choices/actions, điều khiển thật, SAVE chặn fake-save, Zero-PHI < 4096 B', () => {
    const adapter = remoteAdapters.getRemoteAdapter('binocular-aniseikonia-cyclotorsion');
    assert.ok(adapter && typeof adapter.getMirrorState === 'function' && typeof adapter.handleCommand === 'function');
    assert.ok(remoteAdapters.REMOTE_ADAPTER_IDS.includes('binocular-aniseikonia-cyclotorsion'));
    const entry = remoteCatalog.getRemoteTest('binocular-aniseikonia-cyclotorsion');
    assert.ok(entry && entry.group === 'binocular' &&
      entry.label === 'Aniseikonia · Xoay trục' &&
      entry.title === 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)');

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevCustomEvent = globalThis.CustomEvent;
    const events = [];
    const toasts = [];
    global.CustomEvent = global.CustomEvent || class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = {
      dispatchEvent: (ev) => events.push(ev),
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
    global.window = {
      __currentExam: null,
      AniseikoniaCyclotorsionModel: model,
      showGlobalToast(msg, type) { toasts.push([type, msg]); },
      addEventListener() {},
      removeEventListener() {},
    };
    try {
      ac._resetAllState();
      ac._tab = 'aniseikonia';
      ac._distanceMode = 'near';
      ac._saved = false;
      ac._saveAttempted = false;
      ac._panelHidden = false;
      ac._statusMessage = '';
      ac._statusTone = '';

      const rawMirror = adapter.getMirrorState(ac);
      const mirror = remoteProtocol.sanitizeMirror(rawMirror);
      const json = JSON.stringify(mirror);
      assert.strictEqual(mirror.view, 'generic');
      assert.strictEqual(mirror.testId, 'binocular-aniseikonia-cyclotorsion');
      const metricKeys = mirror.metrics.map((m) => m.k);
      ['Cự ly', 'Chế độ đang mở', 'Giá trị hiện tại', 'Aniseikonia', 'Xoay trục', 'Bảng điều khiển']
        .forEach((k) => assert.ok(metricKeys.includes(k), `mirror thiếu metric "${k}"`));
      assert.ok(/Gần 0\.4 m/.test(json), 'metric Cự ly phải là Gần 0.4 m');
      assert.strictEqual(mirror.choices.length, 5, 'choices gồm 2 tab + 3 phương đo');
      assert.deepStrictEqual(mirror.choices.map((c) => c.action),
        ['set_tab', 'set_tab', 'set_meridian', 'set_meridian', 'set_meridian']);
      assert.deepStrictEqual(mirror.choices.map((c) => c.id),
        ['tab_aniseikonia', 'tab_cyclotorsion', 'meridian_overall', 'meridian_vertical', 'meridian_horizontal']);
      const actionNames = mirror.actions.map((a) => a.name);
      ['set_dist_near', 'set_dist_far', 'step_minus_fast', 'step_minus', 'step_plus', 'step_plus_fast',
        'toggle_hide_panel', 'set_cyclo_layout', 'set_cyclo_axis', 'commit_part', 'reset_part']
        .forEach((n) => assert.ok(actionNames.includes(n), `mirror thiếu action "${n}"`));
      assert.strictEqual(mirror.save.supported, true);
      assert.strictEqual(mirror.save.enabled, false, 'chưa ghi nhận phần nào → chưa bật lưu');
      assert.ok(Buffer.byteLength(json, 'utf8') <= 4096, 'mirror vượt 4096 bytes');

      // Zero-PHI qua sanitizeMirror: lọc cả khóa lồng nhau và giữ ≤ 4096 B.
      const dirty = Object.assign({}, rawMirror, {
        patientName: 'Nguyễn Văn A', patientId: 'BN-A4-001', phone: '0912345678',
        nested: { patientName: 'Trần Thị B', phone: '0987654321' },
      });
      const clean = remoteProtocol.sanitizeMirror(dirty);
      const cleanJson = JSON.stringify(clean);
      ['Nguyễn Văn A', 'Trần Thị B', '0912345678', '0987654321', 'BN-A4-001', 'patientName', 'patientId']
        .forEach((needle) => assert.ok(!cleanJson.includes(needle), `mirror rò PHI: ${needle}`));
      assert.ok(Buffer.byteLength(cleanJson, 'utf8') <= remoteProtocol.MIRROR_MAX_BYTES);

      // PREV/NEXT step 0.5%, SHUFFLE đảo dấu δ ở tab Aniseikonia.
      adapter.handleCommand(ac, { type: 'NEXT' });
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, 0.5);
      adapter.handleCommand(ac, { type: 'PREV' });
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, 0);
      adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'step_plus_fast' } });
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, 2);
      adapter.handleCommand(ac, { type: 'SHUFFLE' });
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, -2, 'SHUFFLE đảo OD ↔ OS');
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_meridian', value: 'vertical' } }).ok, true);
      assert.strictEqual(ac._getState().aniseikonia.meridian, 'vertical');

      // Chuyển tab Xoay trục: choices thành 2 tab + 2 mắt; SHUFFLE đổi mắt xoay.
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_tab', value: 'cyclotorsion' } }).ok, true);
      assert.strictEqual(ac._tab, 'cyclotorsion');
      const cycloMirror = adapter.getMirrorState(ac);
      assert.deepStrictEqual(cycloMirror.choices.map((c) => c.id),
        ['tab_aniseikonia', 'tab_cyclotorsion', 'eye_OD', 'eye_OS']);
      adapter.handleCommand(ac, { type: 'SHUFFLE' });
      assert.strictEqual(ac._getState().cyclotorsion.testedEye, 'OS');
      adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'step_plus' } });
      assert.strictEqual(ac._getState().cyclotorsion.angleDeg, 0.5);
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'step_minus_fast' } }).ok, true);
      assert.strictEqual(ac._getState().cyclotorsion.angleDeg, -1.5);
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_cyclo_layout' } }).ok, true);
      assert.strictEqual(ac._getState().cyclotorsion.layout, 'cross');
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_cyclo_axis' } }).ok, true);
      assert.strictEqual(ac._getState().cyclotorsion.axis, 'vertical');

      // Cự ly Gần ↔ Xa không hỏi confirm qua Remote.
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_dist_far' } }).ok, true);
      assert.strictEqual(ac._distanceMode, 'far');
      assert.ok(/Xa 4 m/.test(JSON.stringify(adapter.getMirrorState(ac))));
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_dist_near' } }).ok, true);
      assert.strictEqual(ac._distanceMode, 'near');

      // Ẩn/hiện bảng; commit_part ghi nhận; reset_part đặt lại.
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'toggle_hide_panel' } }).ok, true);
      assert.strictEqual(ac._panelHidden, true);
      assert.ok(/Đang ẩn/.test(JSON.stringify(adapter.getMirrorState(ac))));
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'toggle_hide_panel' } }).ok, true);
      assert.strictEqual(ac._panelHidden, false);
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'commit_part' } }).ok, true);
      assert.strictEqual(ac._getState().cyclotorsion.recorded, true);
      assert.strictEqual(adapter.getMirrorState(ac).save.enabled, true);
      assert.strictEqual(adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'reset_part' } }).ok, true);
      assert.strictEqual(ac._getState().cyclotorsion.recorded, false);
      assert.strictEqual(ac._getState().cyclotorsion.angleDeg, 0);

      // SAVE chặn fake-save khi chưa mở phiên; giữ nguyên số đo.
      adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'set_tab', value: 'aniseikonia' } });
      adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'step_plus_fast' } });
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, 2);
      adapter.handleCommand(ac, { type: 'ACTION', payload: { action: 'commit_part' } });
      const blocked = adapter.handleCommand(ac, { type: 'SAVE' });
      assert.strictEqual(blocked.ok, false);
      assert.strictEqual(ac._saved, false);
      assert.strictEqual(events.length, 0);
      assert.strictEqual(ac._getState().aniseikonia.valuePercent, 2, 'giữ nguyên số đo');

      // Có phiên → SAVE lưu thật đúng 1 lần.
      global.window.__currentExam = { patientId: 'P-A4', startTime: 1000, results: [] };
      const saved = adapter.handleCommand(ac, { type: 'SAVE' });
      assert.strictEqual(saved.ok, true);
      assert.strictEqual(ac._saved, true);
      assert.strictEqual(events.length, 1);
      assert.strictEqual(events[0].detail.testId, 'binocular-aniseikonia-cyclotorsion');
      assert.strictEqual(events[0].detail.aniseikonia_cyclotorsion_payload.schemaVersion, 1);
      assert.ok(!JSON.stringify(events[0].detail).includes('patientId'), 'payload không chứa PHI');
      assert.strictEqual(adapter.handleCommand(ac, { type: 'SAVE' }).ok, true, 'lưu lại không bắn thêm event');
      assert.strictEqual(events.length, 1);
    } finally {
      if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
      if (prevDocument === undefined) delete globalThis.document; else globalThis.document = prevDocument;
      if (prevCustomEvent === undefined) delete globalThis.CustomEvent; else globalThis.CustomEvent = prevCustomEvent;
      ac._resetAllState();
      ac._tab = 'aniseikonia';
      ac._distanceMode = 'near';
      ac._panelHidden = false;
      ac._saved = false;
    }
  });

  ok('Đợt 4 — B7 registry: menu A4 route diagnostic + bảo toàn payload cấu trúc trong metrics.customData', () => {
    const emrSrc = read('js', 'emr_record_builder.js');
    const b7Menu = emrSrc.match(/const B7_MENU_TEST_IDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    assert.ok(b7Menu && b7Menu[1].includes("'binocular-aniseikonia-cyclotorsion'"), 'B7_MENU_TEST_IDS thiếu A4');
    const b7Diag = emrSrc.match(/const B7_DIAGNOSTIC_TYPE_TARGETS = \{([\s\S]*?)\};/);
    assert.ok(b7Diag && b7Diag[1].includes("'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)': { test_id: 'binocular-aniseikonia-cyclotorsion'"),
      'B7_DIAGNOSTIC_TYPE_TARGETS thiếu A4');

    const queued = [];
    const sandbox = {
      window: {
        __currentExam: { patientId: 'P-A4-B7', startTime: 1000, results: [] },
        OfflineSyncQueue: {
          enqueueSession(pid, record) { queued.push({ pid, record }); return Promise.resolve(record); },
          flush() {},
        },
        addEventListener() {},
      },
      console,
      Date,
      Promise,
      WeakSet,
    };
    vm.runInNewContext(emrSrc, sandbox);
    const reg = sandbox.window.__b7SyncRegistry;
    assert.ok(reg && reg.routes['binocular-aniseikonia-cyclotorsion'] === 'diagnostic',
      'B7 route A4 phải là diagnostic');
    const payload = model.buildAniseikoniaCyclotorsionEmrPayload({
      aniseikonia: { recorded: true, valuePercent: 3.5, meridian: 'vertical' },
      cyclotorsion: { recorded: true, testedEye: 'OD', angleDeg: 4.5, layout: 'parallel', axis: 'horizontal' },
    });
    payload.timestamp = 5000;
    assert.strictEqual(sandbox.window.EmrRecordBuilder.syncDiagnosticResult(payload), true);
    assert.strictEqual(queued.length, 1);
    assert.strictEqual(queued[0].pid, 'P-A4-B7');
    assert.strictEqual(queued[0].record.id, 'diag-binocular-aniseikonia-cyclotorsion-5000');
    assert.strictEqual(queued[0].record.test_id, 'binocular-aniseikonia-cyclotorsion');
    const preserved = queued[0].record.metrics.customData.aniseikonia_cyclotorsion_payload;
    assert.strictEqual(preserved.schemaVersion, 1);
    assert.strictEqual(preserved.aniseikonia.valuePercent, 3.5);
    assert.strictEqual(preserved.cyclotorsion.angleDeg, 4.5);
    assert.ok(!JSON.stringify(queued[0].record).includes('[object Object]'));
  });

  ok('Đợt 4 — Docs link tồn tại & đồng bộ: docs/index, shortcuts 2d, sidebar, sw-precache', () => {
    assert.strictEqual(ui.VT_DOCS_HREF.aniseikoniaCyclotorsion, '/docs/aniseikonia_cyclotorsion.html');
    assert.strictEqual(ui.getDocsHrefForTest('binocular-aniseikonia-cyclotorsion'), '/docs/aniseikonia_cyclotorsion.html');
    const docPath = path.join(ROOT, 'docs', 'aniseikonia_cyclotorsion.html');
    assert.ok(fs.existsSync(docPath), 'thiếu docs/aniseikonia_cyclotorsion.html');
    const doc = fs.readFileSync(docPath, 'utf8');
    ['doc-facts', 'Khẩu lệnh mẫu — Tab Aniseikonia', 'Khẩu lệnh mẫu — Tab Xoay trục',
      'Excyclotorsion ≥ 10°', 'Amsler / OCT', 'Không ẩn bảng điều khiển', 'Đeo ngược kính Đỏ–Xanh',
      'Bật Mirror Mode', 'schober_test.html', 'maddox_grid.html', 'worth4dot.html',
      'amsler_grid.html', 'calibration.html'].forEach((needle) => {
      assert.ok(doc.includes(needle), `docs A4 thiếu "${needle}"`);
    });

    const sidebar = read('docs', 'js', 'sidebar.js');
    assert.ok(sidebar.includes('2. 33 Test Nhãn khoa'), 'sidebar chưa 33 Test');
    assert.ok(sidebar.includes('2.3. Khúc xạ & Hai mắt (10)'), 'sidebar nhóm 2.3 chưa (10)');
    assert.ok(sidebar.includes('aniseikonia_cyclotorsion.html'), 'sidebar thiếu link A4');

    const docsIndex = read('docs', 'index.html');
    assert.ok(/33 Test/.test(docsIndex) && /33 bài kiểm tra/.test(docsIndex), 'docs/index chưa 33');
    assert.ok(!/31 Test/.test(docsIndex) && !/31 bài kiểm tra/.test(docsIndex), 'docs/index còn 31');
    const lacStart = docsIndex.indexOf('Đánh giá Lác');
    const lacEnd = docsIndex.indexOf('<div class="doc-related-card">', lacStart);
    const lacCard = lacStart >= 0 ? docsIndex.slice(lacStart, lacEnd > lacStart ? lacEnd : undefined) : '';
    assert.ok(lacCard.includes('aniseikonia_cyclotorsion.html'),
      'docs/index thiếu link A4 trong thẻ Lác/Hai mắt');

    const shortcuts = read('docs', 'shortcuts.html');
    assert.ok(shortcuts.includes('2d.') && /Aniseikonia[\s\S]{0,800}Xoay trục/.test(shortcuts),
      'docs/shortcuts thiếu mục 2d phím tắt A4');
    assert.ok(shortcuts.includes('±0.5%') && shortcuts.includes('±0.5°') && shortcuts.includes('<kbd>H</kbd>'),
      'docs/shortcuts thiếu phím/ bước A4');

    const precache = read('sw-precache.js');
    ['/css/aniseikonia_cyclotorsion.css', '/js/aniseikonia_cyclotorsion_model.js',
      '/modules/aniseikonia_cyclotorsion.js', '/docs/aniseikonia_cyclotorsion.html',
      '/docs/index.html', '/docs/shortcuts.html'].forEach((p) => {
      assert.ok(precache.includes(`'${p}'`), `sw-precache thiếu ${p}`);
    });
    const sw = read('sw.js');
    assert.ok(/^\/\/ SW_BUILD: [0-9a-f]+$/m.test(sw), 'sw.js thiếu stamp SW_BUILD');
    assert.ok(fs.existsSync(path.join(ROOT, 'version.json')), 'thiếu version.json');
  });

  console.log(`\n=== A4: ${passed}/${total} PASS ===`);
  if (passed !== total) process.exitCode = 1;
})();
