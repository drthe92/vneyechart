#!/usr/bin/env node
/**
 * tests/test-oculomotor-dem.js
 * A5 Đợt 1 — Vận nhãn đọc số kiểu DEM (DEM-Style):
 *  - Bộ sinh ma trận thuật toán (Mulberry32, algo-v1): determinism, khác seed,
 *    5 bất biến chữ số, khoảng cách ngang không đều có ràng buộc.
 *  - Công thức V_raw/V_adj/H_adj/Ratio + guard biên O clamp [0,79], A clamp [0,80].
 *  - Phân loại Type I–IV / borderline / incomplete / không áp mốc tuổi.
 *  - Payload EMR phẳng 100%, schemaVersion 1, CSV sạch [object Object].
 *  - Zero-PHI mirror, fake-save blocked, cổng tĩnh CSS 0 z-index & module không nghe S.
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

function makesState(overrides = {}) {
  const model = require('../js/oculomotor_dem_model.js');
  const s = model.emptyDemState({
    seed: overrides.seed || 123456,
    ageBand: overrides.ageBand || '8-9',
  });
  if (overrides.a) s.cards.a = Object.assign(model.emptyCardState(), overrides.a, {
    errors: Object.assign(model.emptyErrors(), overrides.a.errors || {}),
  });
  if (overrides.b) s.cards.b = Object.assign(model.emptyCardState(), overrides.b, {
    errors: Object.assign(model.emptyErrors(), overrides.b.errors || {}),
  });
  if (overrides.c) s.cards.c = Object.assign(model.emptyCardState(), overrides.c, {
    errors: Object.assign(model.emptyErrors(), overrides.c.errors || {}),
  });
  if (overrides.behaviors) Object.assign(s.behaviors, overrides.behaviors);
  if (overrides.fontScale) s.fontScale = overrides.fontScale;
  return s;
}

(async () => {
  const model = require('../js/oculomotor_dem_model.js');
  assert.strictEqual(globalThis.OculomotorDemModel, model,
    'UMD gắn globalThis.OculomotorDemModel');

  const uiMod = await import('../modules/oculomotor_dem.js');
  const dem = uiMod.default;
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
  // 1. Bộ sinh ma trận thuật toán
  // ================================================================
  ok('Sinh ma trận: cùng seed → cùng 100% ma trận & spacing; khác seed → khác bộ số', () => {
    const a = model.generateMatrix(20261221);
    const b = model.generateMatrix(20261221);
    assert.deepStrictEqual(a, b, 'cùng seed phải deterministic');
    const c = model.generateMatrix(20261222);
    assert.notDeepStrictEqual(a.verticalA.readingOrder, c.verticalA.readingOrder);
    assert.notDeepStrictEqual(a.horizontalC.readingOrder, c.horizontalC.readingOrder);
    assert.strictEqual(a.generatorVersion, 'algo-v1');
    assert.strictEqual(a.seed, 20261221);
    assert.strictEqual(a.pretest.digits.length, 10);
    assert.strictEqual(a.verticalA.readingOrder.length, 40);
    assert.strictEqual(a.verticalB.readingOrder.length, 40);
    assert.strictEqual(a.horizontalC.readingOrder.length, 80);
    assert.strictEqual(a.horizontalC.rowData.length, 16);
    a.horizontalC.rowData.forEach((r) => assert.strictEqual(r.digits.length, 5));
  });

  ok('Bất biến chữ số A/B/C: chỉ 1–9, cân bằng, không lặp/kẹp cột/chuỗi ±1', () => {
    const seeds = [1, 2, 42, 777, 20261221, 314159265];
    seeds.forEach((seed) => {
      const mat = model.generateMatrix(seed);
      const cards = [
        { name: 'A', seq: mat.verticalA.readingOrder, vertical: true },
        { name: 'B', seq: mat.verticalB.readingOrder, vertical: true },
        { name: 'C', seq: mat.horizontalC.readingOrder, horizontal: true },
      ];
      cards.forEach(({ name, seq, vertical }) => {
        const len = seq.length;
        const base = Math.floor(len / 9);
        const counts = {};
        for (let d = 1; d <= 9; d++) counts[d] = 0;
        seq.forEach((d) => {
          assert.ok(Number.isInteger(d) && d >= 1 && d <= 9, `${name}: chữ số lạ ${d}`);
          counts[d] += 1;
        });
        for (let d = 1; d <= 9; d++) {
          assert.ok(counts[d] === base || counts[d] === base + 1,
            `${name} seed ${seed}: tần suất số ${d} = ${counts[d]} (base ${base})`);
        }
        for (let i = 1; i < len; i++) {
          assert.notStrictEqual(seq[i], seq[i - 1],
            `${name} seed ${seed}: lặp liền kề tại ${i}`);
        }
        for (let i = 2; i < len; i++) {
          const a1 = seq[i - 1] - seq[i - 2];
          const a2 = seq[i] - seq[i - 1];
          assert.ok(!(Math.abs(a1) === 1 && a1 === a2),
            `${name} seed ${seed}: chuỗi ±1 dài ≥3 tại ${i}`);
        }
        if (vertical) {
          for (let r = 0; r < 20; r++) {
            assert.notStrictEqual(seq[r], seq[r + 20],
              `${name} seed ${seed}: trùng 2 cột cùng hàng ${r}`);
          }
        }
      });
      const cSeq = mat.horizontalC.readingOrder;
      for (let r = 1; r < 16; r++) {
        for (let c = 0; c < 5; c++) {
          const idx = r * 5 + c;
          assert.notStrictEqual(cSeq[idx], cSeq[idx - 5],
            `C seed ${seed}: trùng cùng cột 2 hàng kề tại hàng ${r} cột ${c}`);
        }
      }
      const pre = mat.pretest.digits;
      assert.strictEqual(pre.length, 10);
      for (let i = 1; i < pre.length; i++) assert.notStrictEqual(pre[i], pre[i - 1]);
      pre.forEach((d) => assert.ok(d >= 1 && d <= 9));
    });
  });

  ok('Khoảng cách ngang C: tổng 100%, mọi gap ≥ minGap, CV > 0.25, hàng kề khác mẫu', () => {
    const mat = model.generateMatrix(998877);
    let prev = null;
    mat.horizontalC.rowData.forEach((row, idx) => {
      assert.strictEqual(row.gaps.length, 4);
      assert.strictEqual(row.positions.length, 5);
      const sum = row.gaps.reduce((s, g) => s + g, 0);
      near(sum, 100, 0.05, `row ${idx} tổng gap`);
      row.gaps.forEach((g) => {
        assert.ok(g >= model.MIN_GAP_PCT, `row ${idx} gap ${g} < minGap ${model.MIN_GAP_PCT}`);
      });
      const mean = sum / 4;
      const variance = row.gaps.reduce((s, g) => s + ((g - mean) ** 2), 0) / 4;
      const cv = Math.sqrt(variance) / mean;
      assert.ok(cv > model.MIN_SPACING_CV, `row ${idx} CV ${cv} ≤ ${model.MIN_SPACING_CV}`);
      assert.strictEqual(row.positions[0], 0);
      assert.strictEqual(row.positions[4], 100);
      for (let i = 1; i < 5; i++) {
        near(row.positions[i] - row.positions[i - 1], row.gaps[i - 1], 0.05,
          `row ${idx} vị trí cột ${i}`);
      }
      assert.deepStrictEqual(row.weights.slice().sort((a, b) => a - b), [1, 2, 3, 5]);
      if (prev) {
        assert.notDeepStrictEqual(row.weights, prev.weights,
          `row ${idx} trùng mẫu spacing với hàng kề`);
        assert.notDeepStrictEqual(row.gaps, prev.gaps,
          `row ${idx} trùng gap với hàng kề`);
      }
      prev = row;
    });
  });

  ok('Cỡ chữ số: 2.4 mm chuẩn / 3.0 mm lớn × px/mm + fallback 3.78 + kẹp khung', () => {
    assert.strictEqual(model.getDigitSizeMm('normal'), 2.4);
    assert.strictEqual(model.getDigitSizeMm('large'), 3.0);
    const raw = 2.4 * 3.78 * model.DIGIT_FONT_EM_FACTOR;
    near(model.getDigitSizePx({ fontScale: 'normal', pxPerMm: 3.78 }), raw, 1e-9, 'raw chuẩn');
    near(model.getDigitSizePx({ fontScale: 'normal' }), raw, 1e-9, 'fallback px/mm');
    const largeRaw = 3.0 * 3.78 * model.DIGIT_FONT_EM_FACTOR;
    near(model.getDigitSizePx({ fontScale: 'large', pxPerMm: 3.78 }), largeRaw, 1e-9, 'raw lớn');
    const clamped = model.getDigitSizePx({
      fontScale: 'normal', pxPerMm: 3.78, stageW: 300, stageH: 260, cardId: 'c',
    });
    assert.ok(clamped < raw, 'phải kẹp mềm khi khung thấp');
    assert.ok(clamped > 0);
  });

  // ================================================================
  // 2. Công thức toán học & biên
  // ================================================================
  ok('Công thức V_raw/V_adj/H_adj/Ratio + S/T không sửa mẫu số thời gian', () => {
    const s = makesState({
      a: { recorded: true, rawSec: 21.4, errors: { s: 0, o: 1, a: 0, t: 0 } },
      b: { recorded: true, rawSec: 22.1, errors: { s: 1, o: 0, a: 0, t: 0 } },
      c: { recorded: true, rawSec: 66.2, errors: { s: 1, o: 2, a: 0, t: 1 } },
    });
    const c = model.computeDemScores(s);
    near(c.vRaw, 43.5, 1e-9, 'V_raw');
    near(c.vAdj, 44.1, 1e-9, 'V_adj (N_eff 79)');
    near(c.hRaw, 66.2, 1e-9, 'H_raw');
    near(c.hAdj, 67.9, 1e-9, 'H_adj (N_eff 78)');
    near(c.ratio, 1.54, 1e-9, 'Ratio');
    assert.strictEqual(c.errorsV, 2);
    assert.strictEqual(c.errorsH, 4);
    assert.strictEqual(c.errorsTotal, 6);
    assert.strictEqual(c.reliability, 'ok');

    // Chỉ S/T (không O/A): thời gian hiệu chỉnh giữ nguyên thô.
    const s2 = makesState({
      a: { recorded: true, rawSec: 10, errors: { s: 4, o: 0, a: 0, t: 2 } },
      b: { recorded: true, rawSec: 10, errors: { s: 1, o: 0, a: 0, t: 1 } },
      c: { recorded: true, rawSec: 20, errors: { s: 2, o: 0, a: 0, t: 3 } },
    });
    const c2 = model.computeDemScores(s2);
    near(c2.vAdj, 20, 1e-9, 'S/T không đổi V_adj');
    near(c2.hAdj, 20, 1e-9, 'S/T không đổi H_adj');
    assert.strictEqual(c2.errorsTotal, 13);

    // Có A (đọc thêm): thời gian được rút ngắn theo 80/(80+A).
    const s3 = makesState({
      a: { recorded: true, rawSec: 20, errors: { s: 0, o: 0, a: 2, t: 0 } },
      b: { recorded: true, rawSec: 20, errors: { s: 0, o: 0, a: 0, t: 0 } },
      c: { recorded: true, rawSec: 40, errors: { s: 0, o: 0, a: 4, t: 0 } },
    });
    const c3 = model.computeDemScores(s3);
    near(c3.vAdj, 40 * (80 / 82), 0.06, 'A_V=2 → V_adj');
    near(c3.hAdj, 40 * (80 / 84), 0.06, 'A_H=4 → H_adj');
  });

  ok('Guard biên: O=79/O=80 clamp, O/A cực đoan, V_raw=0 → không NaN/Infinity + invalid', () => {
    const o79 = model.computeDemScores(makesState({
      a: { recorded: true, rawSec: 20, errors: { o: 79 } },
      b: { recorded: true, rawSec: 20, errors: {} },
      c: { recorded: true, rawSec: 40, errors: {} },
    }));
    assert.strictEqual(o79.vAdj, null);
    assert.strictEqual(o79.reliability, 'invalid');
    assert.strictEqual(o79.nEffV, 1);

    const o80 = model.computeDemScores(makesState({
      a: { recorded: true, rawSec: 20, errors: { o: 80 } },
      b: { recorded: true, rawSec: 20, errors: {} },
      c: { recorded: true, rawSec: 40, errors: {} },
    }));
    assert.strictEqual(o80.vAdj, null, 'O=80 clamp 79 → nEff<10 → invalid');
    assert.strictEqual(o80.reliability, 'invalid');
    assert.ok(!Number.isNaN(o80.ratio) || o80.ratio === null);

    const a80 = model.computeDemScores(makesState({
      a: { recorded: true, rawSec: 20, errors: { a: 80 } },
      b: { recorded: true, rawSec: 20, errors: {} },
      c: { recorded: true, rawSec: 40, errors: {} },
    }));
    assert.strictEqual(a80.reliability, 'ok');
    near(a80.vAdj, 40 * 0.5, 1e-9, 'A clamp 80 → N_eff 160');

    const zero = model.computeDemScores(makesState({
      a: { recorded: true, rawSec: 0 },
      b: { recorded: true, rawSec: 0 },
      c: { recorded: true, rawSec: 0 },
    }));
    assert.strictEqual(zero.vAdj, null);
    assert.strictEqual(zero.hAdj, null);
    assert.strictEqual(zero.ratio, null);
    assert.strictEqual(zero.reliability, 'invalid');
    assert.strictEqual(zero.vAdj, null, 'không sinh NaN/Infinity khi raw=0');
    assert.strictEqual(zero.ratio, null);
  });

  // ================================================================
  // 3. Phân loại Type I–IV / borderline / incomplete / không mốc tuổi
  // ================================================================
  function cls(overrides) {
    const s = makesState(overrides);
    return model.classifyDemResult(s);
  }

  ok('Phân loại đủ Type I–IV, borderline, incomplete & Không áp mốc tuổi', () => {
    const base = {
      ageBand: 'adult',
      a: { recorded: true, rawSec: 15 },
      b: { recorded: true, rawSec: 15 },
      c: { recorded: true, rawSec: 30 },
    };
    assert.strictEqual(cls(base).code, 'type_1', 'V 30 ≤35, Ratio 1.00 ≤1.20');
    assert.strictEqual(cls(Object.assign({}, base, { c: { recorded: true, rawSec: 42 } })).code, 'type_2',
      'V đạt, Ratio 1.40 >1.20');
    assert.strictEqual(cls(Object.assign({}, base, {
      a: { recorded: true, rawSec: 20 }, b: { recorded: true, rawSec: 20 },
    })).code, 'type_3', 'V 40 >35, Ratio 1.00 đạt');
    assert.strictEqual(cls(Object.assign({}, base, {
      a: { recorded: true, rawSec: 20 }, b: { recorded: true, rawSec: 20 },
      c: { recorded: true, rawSec: 60 },
    })).code, 'type_4', 'V 40 >35, Ratio 1.50 >1.20');

    assert.strictEqual(cls(Object.assign({}, base, {
      a: { recorded: true, rawSec: 15, errors: { s: 3 } },
    })).code, 'borderline', 'lỗi cao bất thường dù V & Ratio đạt');
    assert.strictEqual(cls(Object.assign({}, base, { behaviors: { lineLoss: true } })).code, 'borderline',
      'mất dòng dù V & Ratio đạt');
    assert.strictEqual(cls(Object.assign({}, base, { ageBand: 'none' })).code, 'borderline',
      'không áp mốc tuổi chỉ báo Ratio');
    assert.strictEqual(cls({
      ageBand: 'adult',
      a: { recorded: true, rawSec: 15 },
      b: { recorded: true, rawSec: 15 },
    }).code, 'incomplete', 'thiếu thẻ C');

    // Ngưỡng lỗi cao theo bậc tuổi 6–7 (>=10) vs 8–11 (>=5) vs >=12 (>=3).
    const child = base.a ? { a: { recorded: true, rawSec: 15 }, b: { recorded: true, rawSec: 15 }, c: { recorded: true, rawSec: 30 } } : {};
    assert.strictEqual(cls(Object.assign({}, child, { ageBand: '6-7', a: { recorded: true, rawSec: 15, errors: { s: 6 } } })).code,
      'type_1', '6–7 tuổi lỗi 6 < 10 vẫn type_1');
    assert.strictEqual(cls(Object.assign({}, child, { ageBand: '6-7', a: { recorded: true, rawSec: 15, errors: { s: 10 } } })).code,
      'borderline', '6–7 tuổi lỗi 10 → borderline');
    assert.strictEqual(cls(Object.assign({}, child, { ageBand: '8-9', a: { recorded: true, rawSec: 15, errors: { s: 5 } } })).code,
      'borderline', '8–9 tuổi lỗi 5 → borderline');

    // Ngưỡng V_adj/Ratio theo 6–7 tuổi: V 60 ≤65, Ratio 1.50 ≤1.55 → type_1.
    const s67 = {
      ageBand: '6-7',
      a: { recorded: true, rawSec: 30 },
      b: { recorded: true, rawSec: 30 },
      c: { recorded: true, rawSec: 90 },
    };
    assert.strictEqual(cls(s67).code, 'type_1');
    assert.strictEqual(cls(Object.assign({}, s67, { c: { recorded: true, rawSec: 95 } })).code, 'type_2');
  });

  ok('Ngưỡng sàng lọc có hằng số tách riêng, ghi rõ chưa kiểm định', () => {
    ['6-7', '8-9', '10-11', '12-13', 'adult'].forEach((band) => {
      assert.ok(model.SCREENING_THRESHOLDS[band], `thiếu nhóm ${band}`);
      assert.ok(model.SCREENING_THRESHOLDS[band].vAdjSec > 0);
      assert.ok(model.SCREENING_THRESHOLDS[band].ratio > 0);
      assert.ok(model.SCREENING_THRESHOLDS[band].errorsHigh > 0);
    });
    assert.ok(/chưa kiểm định/i.test(model.THRESHOLD_NOTE));
    assert.ok(/không thay thế bộ công cụ DEM/i.test(model.DISCLAIMER));
    assert.strictEqual(model.inferAgeBand(9), '8-9');
    assert.strictEqual(model.inferAgeBand(6), '6-7');
    assert.strictEqual(model.inferAgeBand(15), 'adult');
    assert.strictEqual(model.inferAgeBand(4), 'none');
  });

  // ================================================================
  // 4. Payload EMR, CSV, Zero-PHI, module ES
  // ================================================================
  ok('Payload EMR: clinical_metrics phẳng 100%, đúng khóa, payload cấu trúc schemaVersion 1', () => {
    const s = makesState({
      seed: 20261221,
      ageBand: '8-9',
      fontScale: 'normal',
      a: { recorded: true, rawSec: 21.4, errors: { s: 0, o: 1, a: 0, t: 0 } },
      b: { recorded: true, rawSec: 22.1, errors: { s: 1, o: 0, a: 0, t: 0 } },
      c: { recorded: true, rawSec: 66.2, errors: { s: 1, o: 2, a: 0, t: 1 } },
      behaviors: { headMovement: true, lineLoss: true },
    });
    const p = model.buildDemEmrPayload(s, { timestamp: 1234567890 });
    assert.strictEqual(p.testId, 'binocular-oculomotor-dem');
    assert.strictEqual(p.test_type, 'Vận nhãn đọc số kiểu DEM (DEM-Style)');
    assert.strictEqual(p.timestamp, 1234567890);
    assert.strictEqual(p.eye_tested, 'OU');
    assert.strictEqual(p.distance_mode, 'near');
    assert.strictEqual(p.distance_m, 0.4);
    assert.strictEqual(p.duration_ms, Math.round((21.4 + 22.1 + 66.2) * 1000));
    const m = p.clinical_metrics;
    assert.strictEqual(m['Khoảng cách (m)'], 0.4);
    assert.strictEqual(m['Bộ số (thuật toán)'], 'DEM-Style algo-v1 #20261221');
    assert.strictEqual(m['Cỡ chữ hiển thị'], 'Chuẩn (~2.4 mm)');
    assert.strictEqual(m['Nhóm tuổi tham chiếu'], '8–9 tuổi');
    assert.strictEqual(m['Dọc A (40 số)'], '21.4 s (Lỗi: S0 O1 A0 T0)');
    assert.strictEqual(m['Dọc B (40 số)'], '22.1 s (Lỗi: S1 O0 A0 T0)');
    assert.strictEqual(m['Thời gian Dọc hiệu chỉnh (V_adj)'], '44.1 s (thô 43.5 s)');
    assert.strictEqual(m['Ngang C (80 số)'], '66.2 s (Lỗi: S1 O2 A0 T1)');
    assert.strictEqual(m['Thời gian Ngang hiệu chỉnh (H_adj)'], '67.9 s (thô 66.2 s)');
    assert.strictEqual(m['Tỷ lệ Ngang/Dọc (Ratio H/V)'], '1.54');
    assert.strictEqual(m['Tổng lỗi (S/O/A/T)'], '6 (S2 · O3 · A0 · T1)');
    assert.strictEqual(m['Quan sát hành vi'], 'Lắc đầu, Mất dòng');
    assert.ok(m['Phân loại tham chiếu'].includes('Type II'));
    assert.ok(Object.values(m).every((v) =>
      v !== null && v !== undefined && typeof v !== 'object' && !Array.isArray(v)),
    'clinical_metrics phải phẳng 100%');
    assert.strictEqual(p.dem_oculomotor_payload.schemaVersion, 1);
    assert.strictEqual(p.dem_oculomotor_payload.generatorVersion, 'algo-v1');
    assert.strictEqual(p.dem_oculomotor_payload.seed, 20261221);
    assert.strictEqual(p.dem_oculomotor_payload.cards.a.rawSec, 21.4);
    assert.strictEqual(p.dem_oculomotor_payload.computed.vAdj, 44.1);
    assert.strictEqual(p.dem_oculomotor_payload.computed.hAdj, 67.9);
    assert.strictEqual(p.dem_oculomotor_payload.computed.ratio, 1.54);
    assert.strictEqual(p.dem_oculomotor_payload.computed.errorsTotal, 6);
    assert.strictEqual(p.dem_oculomotor_payload.computed.reliability, 'ok');
    assert.strictEqual(p.dem_oculomotor_payload.classification.code, 'type_2');
    assert.strictEqual(p.dem_oculomotor_payload.behaviors.headMovement, true);

    // Lưu một phần: thiếu C → Ratio 'Chưa đủ 3 thẻ', vẫn giữ số đo Dọc.
    const partial = model.buildDemEmrPayload(makesState({
      a: { recorded: true, rawSec: 15 },
      b: { recorded: true, rawSec: 15 },
    }));
    assert.strictEqual(partial.clinical_metrics['Ngang C (80 số)'], 'Chưa đo');
    assert.strictEqual(partial.clinical_metrics['Tỷ lệ Ngang/Dọc (Ratio H/V)'], 'Chưa đủ 3 thẻ');
    assert.strictEqual(model.hasAnyData(makesState({ a: { recorded: true, rawSec: 15 } })), true);
    assert.strictEqual(model.hasCompleteData(makesState({ a: { recorded: true, rawSec: 15 } })), false);

    const interp = model.interpretDemResult(p);
    assert.ok(interp.includes('Type II') && interp.includes('DEM-Style'), interp);
    assert.ok(interp.includes('chưa kiểm định'), interp);
    assert.ok(interp.includes('không thay thế bộ công cụ DEM'), interp);
  });

  ok('CSV lịch sử sạch [object Object] và có dòng kết quả A5', () => {
    const source = read('js', 'emr_history_viewer.js');
    const sandbox = { window: {}, console };
    vm.runInNewContext(source, sandbox);
    const buildCSV = sandbox.window.EMRHistoryViewer && sandbox.window.EMRHistoryViewer.buildCSV;
    assert.strictEqual(typeof buildCSV, 'function');
    const payload = model.buildDemEmrPayload(makesState({
      a: { recorded: true, rawSec: 21.4, errors: { o: 1 } },
      b: { recorded: true, rawSec: 22.1, errors: { s: 1 } },
      c: { recorded: true, rawSec: 66.2, errors: { s: 1, o: 2, t: 1 } },
    }));
    payload.timestamp = Date.now();
    const csv = buildCSV([{
      startTime: payload.timestamp - 1000,
      patientName: 'TEST A5',
      patientYOB: 2017,
      patientAge: 9,
      results: [payload],
    }]);
    assert.ok(!csv.includes('[object Object]'), 'CSV không được có [object Object]');
    assert.ok(csv.includes('Vận nhãn đọc số kiểu DEM (DEM-Style)'));
    assert.ok(csv.includes('Tỷ lệ Ngang/Dọc (Ratio H/V)'));
    assert.ok(csv.includes('44.1 s (thô 43.5 s)'));
  });

  ok('Hydrate bản ghi mới nhất cùng phiên', () => {
    const p1 = model.buildDemEmrPayload(makesState({
      seed: 100,
      a: { recorded: true, rawSec: 10 },
    }), { timestamp: 2100 });
    p1.testId = model.TEST_ID;
    const exam = {
      patientId: 'P-A5',
      startTime: 2000,
      results: [
        Object.assign({}, p1, { timestamp: 1500, dem_oculomotor_payload: Object.assign({}, p1.dem_oculomotor_payload, { seed: 1 }) }),
        Object.assign({}, p1, { timestamp: 2500, dem_oculomotor_payload: Object.assign({}, p1.dem_oculomotor_payload, { seed: 100 }) }),
      ],
    };
    const hydrated = model.hydrateDemFromExam(exam);
    assert.ok(hydrated);
    assert.strictEqual(hydrated.seed, 100);
    assert.strictEqual(model.hydrateDemFromExam({ patientId: 'P', startTime: 3000, results: exam.results }), null);
  });

  ok('Module ES: metadata, mutators, timer/errors/undo, fake-save blocked, mirror Zero-PHI', () => {
    assert.strictEqual(uiMod.DEM_ID, 'binocular-oculomotor-dem');
    assert.strictEqual(dem.id, 'binocular-oculomotor-dem');
    assert.strictEqual(uiMod.DEM_TITLE, 'Vận nhãn đọc số kiểu DEM (DEM-Style)');
    assert.strictEqual(dem.getDistanceGroup(), 'NEAR');
    assert.strictEqual(dem._getDistanceM(), 0.4);

    ['render', 'cleanup', '_saveResult', 'saveResults', 'buildEmrPayload', '_setCard',
      '_startTimer', '_stopTimer', '_toggleTimer', '_addError', '_undoError',
      '_setManualTime', '_setAgeBand', '_setBehavior', '_shuffleSeed', '_setPanelHidden',
      '_togglePanelHidden', '_toggleFontScale', 'getMirrorState'].forEach((name) => {
      assert.strictEqual(typeof dem[name], 'function', `thiếu method ${name}`);
    });

    dem._resetAllState();
    dem._setCard('a');
    dem._setManualTime(21.4);
    dem._addError('o');
    dem._addError('s');
    assert.strictEqual(dem._getState().cards.a.errors.s, 1);
    assert.strictEqual(dem._getState().cards.a.errors.o, 1);
    dem._undoError();
    assert.strictEqual(dem._getState().cards.a.errors.s, 0, 'undo LIFO');
    assert.strictEqual(dem._getState().cards.a.errors.o, 1);
    dem._setCard('b');
    dem._setManualTime(22.1);
    dem._addError('s');
    dem._setCard('c');
    dem._setManualTime(66.2);
    dem._addError('s');
    dem._addError('o');
    dem._addError('o');
    dem._addError('t');
    dem._setAgeBand('8-9');
    dem._setBehavior('headMovement', true);
    assert.strictEqual(dem._getState().cards.c.errors.o, 2);

    const payload = dem.buildEmrPayload();
    assert.strictEqual(payload.clinical_metrics['Thời gian Dọc hiệu chỉnh (V_adj)'], '44.1 s (thô 43.5 s)');
    assert.strictEqual(payload.clinical_metrics['Thời gian Ngang hiệu chỉnh (H_adj)'], '67.9 s (thô 66.2 s)');
    assert.strictEqual(payload.clinical_metrics['Tỷ lệ Ngang/Dọc (Ratio H/V)'], '1.54');
    assert.strictEqual(payload.clinical_metrics['Tổng lỗi (S/O/A/T)'], '6 (S2 · O3 · A0 · T1)');
    assert.ok(payload.clinical_metrics['Phân loại tham chiếu'].includes('Type II'));

    const oldSeed = dem._getState().seed;
    const newSeed = dem._shuffleSeed({ skipConfirm: true });
    assert.notStrictEqual(newSeed, oldSeed);
    assert.strictEqual(dem._getState().seed, newSeed);
    assert.strictEqual(model.hasAnyData(dem._getState()), false, 'shuffle xóa số đo');

    // Mirror fallback Generic View + Zero-PHI qua sanitizeMirror.
    dem._setCard('a');
    dem._setManualTime(12.3);
    const rawMirror = dem.getMirrorState();
    assert.strictEqual(rawMirror.view, 'generic');
    assert.strictEqual(rawMirror.testId, 'binocular-oculomotor-dem');
    assert.ok(rawMirror.metrics.some((m) => m.k === 'Cự ly' && /0\.4 m/.test(m.v)));
    assert.strictEqual(rawMirror.choices.length, 4);
    assert.ok(rawMirror.actions.some((a) => a.name === 'toggle_timer'));
    assert.ok(rawMirror.nav && rawMirror.shuffle && rawMirror.save);
    const dirty = Object.assign({}, rawMirror, {
      patientName: 'Nguyễn Văn A', patientId: 'BN-A5', phone: '0912345678',
      nested: { patientName: 'Trần B' },
    });
    const clean = remoteProtocol.sanitizeMirror(dirty);
    const cleanJson = JSON.stringify(clean);
    ['Nguyễn Văn A', 'BN-A5', '0912345678', 'Trần B', 'patientName', 'patientId']
      .forEach((needle) => assert.ok(!cleanJson.includes(needle), `mirror rò PHI: ${needle}`));
    assert.ok(Buffer.byteLength(cleanJson, 'utf8') <= remoteProtocol.MIRROR_MAX_BYTES);

    // Fake-save khi chưa mở phiên: false, 0 event, giữ nguyên số đo.
    const prevExam = globalThis.__currentExam;
    const prevWindow = globalThis.window;
    const prevDoc = globalThis.document;
    let dispatched = 0;
    globalThis.__currentExam = null;
    globalThis.window = { __currentExam: null, OculomotorDemModel: model };
    globalThis.document = {
      dispatchEvent: () => { dispatched++; },
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
    try {
      assert.strictEqual(dem._saveResult(), false);
      assert.strictEqual(dispatched, 0, 'fake-save không được phát visionTestCompleted');
      assert.strictEqual(dem._getState().cards.a.rawSec, 12.3, 'giữ nguyên số đo');
      assert.strictEqual(dem._saved, false);

      // Có phiên: lưu thật đúng 1 lần.
      globalThis.window.__currentExam = { patientId: 'P-A5', startTime: 1000, results: [] };
      assert.strictEqual(dem._saveResult(), true);
      assert.strictEqual(dispatched, 1);
      assert.strictEqual(dem._saved, true);
    } finally {
      if (prevExam === undefined) delete globalThis.__currentExam; else globalThis.__currentExam = prevExam;
      if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  // ================================================================
  // 5. Cổng tĩnh
  // ================================================================
  ok('Cổng tĩnh: CSS 0 z-index cứng, token --vt-*, nút ≥44px, responsive; module không nghe phím S', () => {
    const css = read('css', 'oculomotor_dem.css');
    [
      '.dem-root', '.dem-shell', '.dem-stage', '.dem-panel', '.dem-paper',
      '.dem-digit', '.dem-vgrid', '.dem-hgrid', '.dem-hrow', '.dem-block',
      '.dem-timer-value', '.dem-errors-grid', '.dem-behaviors', '.dem-summary',
      '.dem-classification', '.dem-actions', '.dem-status', '.dem-show-panel',
      '.dem-testing-bar',
    ].forEach((sel) => assert.ok(css.includes(sel), `CSS thiếu selector ${sel}`));
    assert.ok(!/z-index\s*:/i.test(css), 'không có z-index cứng trong CSS mới');
    assert.ok(css.includes('var(--vt-'), 'dùng token --vt-*');
    assert.ok(css.includes('min-height: 44px') && css.includes('min-width: 44px'), 'nút chạm ≥44px');
    assert.ok(css.includes('font-variant-numeric: tabular-nums'));
    assert.ok(css.includes('overflow-x: hidden'));
    assert.ok(css.includes('@media (max-width: 900px)') && css.includes('@media (max-width: 600px)'));
    assert.ok(css.includes('.dem-shell.is-testing > .dem-panel'), 'ẩn sidepanel khi đo');
    assert.ok(css.includes('background: #ffffff'), 'stage nền trắng');

    const modSrc = read('modules', 'oculomotor_dem.js');
    assert.ok(!/key\s*===\s*['"]s['"]/i.test(modSrc), 'module không tự nghe phím S');
    assert.ok(modSrc.includes('getValidPxPerMm'), 'đọc px/mm động từ calibration');
    assert.ok(modSrc.includes('performance.now'), 'đo bằng performance.now()');
    assert.ok(modSrc.includes('data-vt-save-label'));
    assert.ok(modSrc.includes('renderNoSessionBanner'));
    assert.ok(modSrc.includes('is-testing'));
    assert.ok(modSrc.includes('CHROME_SELECTOR'));
  });

  console.log(`\n=== A5 Đợt 1: ${passed}/${total} PASS ===`);
  if (passed !== total) process.exitCode = 1;
})();
