#!/usr/bin/env node
/**
 * tests/test-binocular-near-assessment.js
 * A2 Đợt 1 — Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA):
 * - Lõi model: 15 câu CISS + disclaimer, parse/clamp/validate, điểm/ngưỡng tuổi.
 * - NPC: 0..50 cm bước 0.5, TTN khóa 0/0, TB 1–3 lần, fatigue ≥ 3 cm, ngưỡng.
 * - NRA/PRA: chuẩn hóa dấu +/−, X không nhòe, validate |Break|/|Recovery|,
 *   tiêu bản 20/30 · 20/40 tại 40 cm + fallback 96 PPI, ngưỡng Morgan.
 * - Payload EMR phẳng + payload cấu trúc; nhận định ⚠️/✅ + chéo CI/AI.
 * - Report HTML escape XSS, disclaimer, class print; hydrate theo phiên.
 * - CSS riêng .bnear-* / .emr-bnear-card: 0 z-index cứng, nút ≥ 44px,
 *   font 16px mobile, @media print & 600px; docs có disclaimer.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const model = require('../js/emr_binocular_near_model.js');
  assert.strictEqual(globalThis.EmrBinocularNearModel, model, 'UMD gắn globalThis.EmrBinocularNearModel');
  const uiMod = await import('../modules/binocular_near_assessment.js');
  const bna = uiMod.default;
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

  const ROOT = path.join(__dirname, '..');
  const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

  // ---------- 1) CISS ----------
  ok('CISS: đúng 15 câu, khởi tạo null (không phải 0), thang 0–4 đủ 5 mức', () => {
    assert.strictEqual(model.CISS_QUESTIONS.length, 15);
    model.CISS_QUESTIONS.forEach((q, i) => {
      assert.ok(typeof q === 'string' && q.trim().length > 10, `câu ${i + 1} rỗng`);
    });
    assert.ok(/mệt mỏi/i.test(model.CISS_QUESTIONS[0]));
    assert.ok(/đọc đi đọc lại/i.test(model.CISS_QUESTIONS[14]));
    assert.deepStrictEqual(model.CISS_SCALE.map((s) => s.score), [0, 1, 2, 3, 4]);
    assert.deepStrictEqual(
      model.CISS_SCALE.map((s) => s.label),
      ['Không bao giờ', 'Hiếm khi', 'Đôi khi', 'Khá thường xuyên', 'Luôn luôn']
    );
    const empty = model.emptyCiss();
    assert.strictEqual(empty.answers.length, 15);
    assert.ok(empty.answers.every((a) => a === null), 'khởi tạo null, không phải 0');
    assert.strictEqual(empty.answeredCount, 0);
    assert.strictEqual(empty.totalScore, null);
    assert.strictEqual(empty.positive, null);
    assert.strictEqual(empty.translationValidated, false);
    assert.ok(model.CISS_TRANSLATION_DISCLAIMER.includes('chưa qua kiểm định tâm lý học chính thức'));
    assert.ok(model.CISS_TRANSLATION_DISCLAIMER.includes('unvalidated Vietnamese translation'));
  });

  ok('CISS: chấm dở 1..14 câu bị chặn kèm danh sách câu thiếu; parse/clamp 0..4', () => {
    const c = model.emptyCiss();
    c.answers[0] = 2;
    c.answers[1] = 3;
    const v = model.validateCiss(c);
    assert.strictEqual(v.valid, false);
    assert.ok(v.errors.some((e) => /CISS chưa hoàn thành \(2\/15 câu\)/.test(e)), v.errors.join('; '));
    assert.ok(/còn thiếu câu: 3, 4, 5/.test(v.errors[0]), v.errors[0]);
    assert.strictEqual(v.summary.answeredCount, 2);
    assert.strictEqual(v.summary.totalScore, null, 'chưa đủ 15 câu chưa chốt tổng');
    assert.strictEqual(v.summary.positive, null);
    assert.strictEqual(model.parseCissAnswer(''), null);
    assert.strictEqual(model.parseCissAnswer(null), null);
    assert.strictEqual(model.parseCissAnswer('abc'), null);
    assert.strictEqual(model.parseCissAnswer('4'), 4);
    assert.strictEqual(model.parseCissAnswer('9'), 4, 'clamp max 4');
    assert.strictEqual(model.parseCissAnswer('-3'), 0, 'clamp min 0');
    assert.strictEqual(model.parseCissAnswer(2), 2);
    assert.strictEqual(model.validateCiss(model.emptyCiss()).valid, true, '0 câu = chưa đụng tới, bỏ qua');
  });

  ok('CISS: tổng 0–60; trẻ em 15 âm / 16 dương; người lớn 20 âm / 21 dương', () => {
    const make = (ageGroup, answers) => {
      const c = model.emptyCiss({ ageGroup });
      c.answers = answers.slice();
      return model.computeCissSummary(c);
    };
    const a15 = new Array(15).fill(1);
    const a16 = new Array(14).fill(1).concat([2]);
    const child15 = make('child', a15);
    assert.strictEqual(child15.totalScore, 15);
    assert.strictEqual(child15.threshold, 16);
    assert.strictEqual(child15.positive, false);
    const child16 = make('child', a16);
    assert.strictEqual(child16.totalScore, 16);
    assert.strictEqual(child16.positive, true);
    const adult20 = make('adult', a16.concat()); // 14×1 + 2 = 16; tạo riêng 20
    assert.strictEqual(adult20.threshold, 21);
    const a20 = new Array(10).fill(1).concat(new Array(5).fill(2)); // 10 + 10 = 20
    const a21 = new Array(9).fill(1).concat(new Array(6).fill(2)); // 9 + 12 = 21
    assert.strictEqual(make('adult', a20).totalScore, 20);
    assert.strictEqual(make('adult', a20).positive, false, 'người lớn 20 âm tính');
    assert.strictEqual(make('adult', a21).totalScore, 21);
    assert.strictEqual(make('adult', a21).positive, true, 'người lớn 21 dương tính');
    const all4 = make('adult', new Array(15).fill(4));
    assert.strictEqual(all4.totalScore, 60, 'tối đa 60');
    assert.strictEqual(make('child', new Array(15).fill(0)).totalScore, 0, 'tối thiểu 0');
    assert.strictEqual(model.resolveCissAgeGroup(12), 'child');
    assert.strictEqual(model.resolveCissAgeGroup(18), 'child');
    assert.strictEqual(model.resolveCissAgeGroup(19), 'adult');
    assert.strictEqual(model.resolveCissAgeGroup(undefined), 'child');
    const c = make('child', a16);
    assert.strictEqual(model.formatCissHud(c), '16/60 ⚠️ (≥16)');
    assert.strictEqual(model.formatCissHud(model.emptyCiss()), 'Chưa đo');
    assert.ok(model.formatCissReport(c).includes('16/60 (Trẻ em, ngưỡng ≥16 — Dương tính)'));
  });

  // ---------- 2) NPC ----------
  ok('NPC: parse/clamp 0..50 cm bước 0.5, TTN khóa 0/0', () => {
    assert.strictEqual(model.parseNpcCm('5.3'), 5.5, 'bước 0.5');
    assert.strictEqual(model.parseNpcCm('6,5 cm'), 6.5);
    assert.strictEqual(model.parseNpcCm('99'), 50, 'clamp max 50');
    assert.strictEqual(model.parseNpcCm('-4'), 0, 'clamp min 0');
    assert.strictEqual(model.parseNpcCm(''), null);
    assert.strictEqual(model.parseNpcCm('abc'), null);
    const n = model.normalizeNpc({
      trials: [{ breakCm: 12, recoveryCm: 20, ttn: true }],
    });
    assert.deepStrictEqual(n.trials[0], { breakCm: 0, recoveryCm: 0, ttn: true }, 'TTN tự khóa 0/0');
    assert.strictEqual(n.trials.length, 3, 'luôn đủ 3 khung lần đo');
  });

  ok('NPC: validation Recovery < Break, thiếu Break, cần ≥ 1 lần khi đã ghi NPC', () => {
    const bad = model.normalizeNpc({
      trials: [{ breakCm: 10, recoveryCm: 8, ttn: false }],
    });
    const v = model.validateNpc(bad);
    assert.strictEqual(v.valid, false);
    assert.ok(v.errors.some((e) => /Recovery .* < Break/.test(e)), v.errors.join('; '));
    const missingBreak = model.validateNpc({ trials: [{ recoveryCm: 8 }] });
    assert.strictEqual(missingBreak.valid, false);
    assert.ok(missingBreak.errors.some((e) => /thiếu điểm Break/.test(e)), missingBreak.errors.join('; '));
    const noTrial = model.validateNpc({ deviatingEye: 'OS', trials: [] });
    assert.strictEqual(noTrial.valid, false);
    assert.ok(noTrial.errors.some((e) => /ít nhất 1 lần đo/.test(e)));
    const okTtn = model.validateNpc({ trials: [{ ttn: true }] });
    assert.strictEqual(okTtn.valid, true);
    const untouched = model.validateNpc(model.emptyNpc());
    assert.strictEqual(untouched.valid, true, 'chưa đụng tới thì bỏ qua');
  });

  ok('NPC: TB 1–3 lần, gap, fatigue khi Break tăng ≥ 3.0 cm, ngưỡng ≤ 5 / ≤ 7 cm', () => {
    const one = model.computeNpcSummary({ trials: [{ breakCm: 5, recoveryCm: 7 }] });
    assert.strictEqual(one.count, 1);
    assert.strictEqual(one.avgBreakCm, 5);
    assert.strictEqual(one.avgRecoveryCm, 7);
    assert.strictEqual(one.gapCm, 2);
    assert.strictEqual(one.fatigue, false);
    assert.strictEqual(one.normal, true);

    const two = model.computeNpcSummary({
      trials: [
        { breakCm: 6, recoveryCm: 9 },
        { breakCm: 9.5, recoveryCm: 13 },
        { breakCm: null, recoveryCm: null },
      ],
    });
    assert.strictEqual(two.count, 2, 'bỏ qua lần trống');
    assert.strictEqual(two.avgBreakCm, 7.8, 'TB 1 chữ số thập phân');
    near(two.avgRecoveryCm, 11, 1e-9, 'TB Recovery');
    assert.strictEqual(two.fatigue, true, '9.5 - 6 = 3.5 ≥ 3.0');
    assert.strictEqual(two.normal, false);
    assert.ok(two.warnings.some((w) => /Break TB/.test(w)));
    assert.ok(two.warnings.some((w) => /Recovery TB/.test(w)));
    assert.ok(two.warnings.some((w) => /Mệt quy tụ/.test(w)));

    const three = model.computeNpcSummary({
      trials: [
        { breakCm: 5, recoveryCm: 8 },
        { breakCm: 6.5, recoveryCm: 10 },
        { breakCm: 8, recoveryCm: 12 },
      ],
    });
    assert.strictEqual(three.count, 3);
    assert.strictEqual(three.avgBreakCm, 6.5);
    assert.strictEqual(three.avgRecoveryCm, 10);
    assert.strictEqual(three.fatigue, true, '8 - 5 = 3.0 đúng ngưỡng');
    assert.strictEqual(model.formatNpcHud({ trials: [
      { breakCm: 5.5, recoveryCm: 8.5 },
      { breakCm: 6.5, recoveryCm: 10 },
      { breakCm: 7.5, recoveryCm: 11.5 },
    ] }).startsWith('6.5 / 10.0 cm ⚠️'), true);
    assert.strictEqual(model.formatNpcHud({ trials: [{ ttn: true }] }), 'TTN');
    assert.strictEqual(model.formatNpcHud(model.emptyNpc()), 'Chưa đo');
    const rep = model.formatNpcReport(model.normalizeNpc({
      targetType: 'accommodative',
      trials: [
        { breakCm: 5.5, recoveryCm: 8.5 },
        { breakCm: 6.5, recoveryCm: 10 },
        { breakCm: 7.5, recoveryCm: 11.5 },
      ],
    }));
    assert.ok(rep.includes('6.5 / 10.0 cm') && rep.includes('3 lần') && rep.includes('Vật tiêu điều tiết'), rep);
    assert.ok(model.PENLIGHT_RED_NOTE.includes('kính lọc đỏ'));
  });

  // ---------- 3) NRA / PRA ----------
  ok('NRA/PRA: parse chuẩn hóa dấu (+ / −), bước 0.25, clamp, recovery 0.00', () => {
    assert.strictEqual(model.parseNraValue('2'), 2);
    assert.strictEqual(model.parseNraValue('-2.5'), 2.5, 'NRA luôn dương');
    assert.strictEqual(model.parseNraValue('2.38'), 2.5, 'snap 0.25');
    assert.strictEqual(model.parseNraValue('99'), 5, 'clamp NRA +5.00');
    assert.strictEqual(model.parseNraValue('0'), null);
    assert.strictEqual(model.parsePraValue('2.5'), -2.5, 'PRA nhập dương → âm');
    assert.strictEqual(model.parsePraValue('-2.5'), -2.5);
    assert.strictEqual(model.parsePraValue('2,25 D'), -2.25);
    assert.strictEqual(model.parsePraValue('99'), -9, 'clamp PRA -9.00');
    assert.strictEqual(model.parsePraValue('0'), null);
    assert.strictEqual(model.parsePraValue('0', { allowZero: true }), 0);
    const e = model.normalizeNraPraEntry({ blurD: 2, breakD: 2.5, recoveryD: 2 }, '+');
    assert.strictEqual(model.formatNra(e), '+2.00 / +2.50 / +2.00 D');
    const p = model.normalizeNraPraEntry({ blurD: 2.25, breakD: 3, recoveryD: 2.25 }, '-');
    assert.strictEqual(model.formatPra(p), '-2.25 / -3.00 / -2.25 D');
    const absent = model.normalizeNraPraEntry({ blurAbsent: true, blurD: 2, breakD: 2.5, recoveryD: 2 }, '+');
    assert.strictEqual(absent.blurD, null, 'X tự xóa Blur');
    assert.strictEqual(model.formatNra(absent), 'X / +2.50 / +2.00 D');
    assert.strictEqual(model.formatNra(model.emptyNraPraEntry()), 'Chưa đo');
  });

  ok('NRA/PRA: validation Break ≥ Blur và Recovery ≤ Break (theo |D| với PRA)', () => {
    const nraBad = model.validateNraPra({
      nra: { blurD: 2.5, breakD: 2, recoveryD: 2 },
    });
    assert.strictEqual(nraBad.valid, false);
    assert.ok(nraBad.errors.some((e) => /Break .* < Blur/.test(e)), nraBad.errors.join('; '));
    const nraRec = model.validateNraPra({
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2.75 },
    });
    assert.strictEqual(nraRec.valid, false);
    assert.ok(nraRec.errors.some((e) => /Recovery .* > Break/.test(e)));
    const praBad = model.validateNraPra({
      pra: { blurD: 2.25, breakD: 2, recoveryD: 2 },
    });
    assert.strictEqual(praBad.valid, false);
    assert.ok(praBad.errors.some((e) => /\|Break\| .* < \|Blur\|/.test(e)), praBad.errors.join('; '));
    const praRec = model.validateNraPra({
      pra: { blurD: 2.25, breakD: 3, recoveryD: 3.25 },
    });
    assert.strictEqual(praRec.valid, false);
    assert.ok(praRec.errors.some((e) => /\|Recovery\| .* > \|Break\|/.test(e)));
    const valid = model.validateNraPra({
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2 },
      pra: { blurD: 1.25, breakD: 1.75, recoveryD: 1.25 },
    });
    assert.strictEqual(valid.valid, true, valid.errors.join('; '));
    const absentOk = model.validateNraPra({
      nra: { blurAbsent: true, breakD: 2.5, recoveryD: 2 },
    });
    assert.strictEqual(absentOk.valid, true, 'blurAbsent bỏ qua so sánh Blur');
  });

  ok('Tiêu bản 20/30 · 20/40 tại 40 cm: 0.873 / 1.164 mm × pxPerMm; fallback 96 PPI cảnh báo mềm', () => {
    assert.strictEqual(model.NRA_PRA_DISTANCE_M, 0.4);
    near(model.NEAR_TARGETS[0].heightMm, 0.873, 0.001, '20/30 mm');
    near(model.NEAR_TARGETS[1].heightMm, 1.164, 0.001, '20/40 mm');
    near(model.NEAR_TARGETS[0].computedHeightMm, 0.87266, 0.001, 'công thức 7.5 arcmin');
    near(model.NEAR_TARGETS[1].computedHeightMm, 1.16355, 0.001, 'công thức 10 arcmin');
    const m = model.getNearTargetMetrics('20/30', 4);
    assert.strictEqual(m.targetSize, '20/30');
    assert.strictEqual(m.calibrated, true);
    near(m.px, 0.873 * 4, 1e-6, 'px 20/30 tại 4 px/mm');
    assert.strictEqual(m.warning, '');
    const m40 = model.getNearTargetMetrics('20/40', 3.7795);
    near(m40.px, 1.164 * 3.7795, 1e-6, 'px 20/40');
    const fb = model.resolveNearCalibration();
    assert.strictEqual(fb.calibrated, false);
    near(fb.pxPerMm, 96 / 25.4, 1e-9, 'fallback 96 PPI / 25.4');
    const mfb = model.getNearTargetMetrics('20/30');
    assert.strictEqual(mfb.calibrated, false);
    assert.ok(mfb.warning.length > 0 && /hiệu chuẩn/.test(mfb.warning), 'cảnh báo mềm');
    assert.strictEqual(model.getNearTargetInfo('20/40').arcmin, 10);
  });

  ok('Ngưỡng NRA +1.50..+2.50 D và PRA |PRA| ≥ 1.75 / cảnh báo < 1.50 D', () => {
    const eNra = (v) => model.normalizeNraPraEntry({ blurD: v, breakD: v, recoveryD: v }, '+');
    assert.strictEqual(model.evaluateNra(eNra(1.25)).status, 'low');
    assert.ok(/NRA thấp/.test(model.evaluateNra(eNra(1.25)).warning));
    assert.strictEqual(model.evaluateNra(eNra(1.5)).status, 'normal');
    assert.strictEqual(model.evaluateNra(eNra(2.0)).status, 'normal');
    assert.strictEqual(model.evaluateNra(eNra(2.5)).status, 'normal');
    assert.strictEqual(model.evaluateNra(eNra(2.75)).status, 'high');
    assert.ok(/NRA cao/.test(model.evaluateNra(eNra(2.75)).warning));
    const absent = model.normalizeNraPraEntry({ blurAbsent: true, breakD: 1.5, recoveryD: 1.5 }, '+');
    assert.strictEqual(model.evaluateNra(absent).value, 1.5, 'fallback Break khi X');
    assert.strictEqual(model.evaluateNra(absent).status, 'normal');

    const ePra = (v) => model.normalizeNraPraEntry({ blurD: v, breakD: v, recoveryD: 1 }, '-');
    assert.strictEqual(model.evaluatePra(ePra(1.25)).status, 'reduced');
    assert.ok(/PRA giảm/.test(model.evaluatePra(ePra(1.25)).warning));
    assert.strictEqual(model.evaluatePra(ePra(1.5)).status, 'watch');
    assert.strictEqual(model.evaluatePra(ePra(1.75)).status, 'normal');
    assert.strictEqual(model.evaluatePra(ePra(2.25)).status, 'normal');
    const pAbsent = model.normalizeNraPraEntry({ blurAbsent: true, breakD: 1.25, recoveryD: 1 }, '-');
    assert.strictEqual(model.evaluatePra(pAbsent).status, 'reduced', 'fallback Break khi X');
  });

  // ---------- 4) Payload, nhận định, báo cáo, hydrate ----------
  const sampleState = () => {
    const s = model.emptyBinocularNearAssessment({ ciss: { ageGroup: 'child' } });
    s.ciss.answers = [1, 1, 1, 1, 0, 1, 2, 1, 2, 1, 1, 2, 1, 1, 2]; // 18 điểm
    s.ciss = model.normalizeCiss(s.ciss);
    s.npc = model.normalizeNpc({
      targetType: 'accommodative',
      trials: [
        { breakCm: 6, recoveryCm: 9 },
        { breakCm: 9.5, recoveryCm: 13 },
      ],
      deviatingEye: 'OS',
      note: 'Ghi chú NPC <script>alert(1)</script>',
    });
    s.nra_pra = model.normalizeNraPra({
      targetSize: '20/30',
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2 },
      pra: { blurD: -1.25, breakD: -1.75, recoveryD: -1.25 },
      note: 'Ghi chú NRA/PRA <img src=x onerror=alert(1)>',
    });
    return s;
  };

  ok('Payload EMR: testId/test_type/OU, clinical_metrics phẳng không object lồng, payload v1 đúng schema', () => {
    const s = sampleState();
    const p = model.buildBinocularNearEmrPayload(s);
    assert.strictEqual(p.testId, 'binocular-near-assessment');
    assert.strictEqual(p.test_type, 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)');
    assert.strictEqual(p.eye_tested, 'OU');
    assert.ok(Object.values(p.clinical_metrics).every((v) => typeof v !== 'object' && v !== null), 'metrics phẳng');
    assert.strictEqual(p.clinical_metrics['CISS — Tổng điểm'], '18/60 (Trẻ em, ngưỡng ≥16 — Dương tính)');
    assert.ok(p.clinical_metrics['Lưu ý thang đo CISS'].includes('chưa qua kiểm định tâm lý học chính thức'));
    assert.strictEqual(p.clinical_metrics['NPC — Break / Recovery TB (cm)'], '7.8 / 11.0 cm (2 lần · Vật tiêu điều tiết)');
    assert.ok(/OS/.test(p.clinical_metrics['NPC — Mắt tách / Mệt quy tụ']));
    assert.ok(/Có mệt quy tụ/.test(p.clinical_metrics['NPC — Mắt tách / Mệt quy tụ']));
    assert.strictEqual(p.clinical_metrics['NRA 40 cm (Blur/Break/Rec)'], '+2.00 / +2.50 / +2.00 D');
    assert.strictEqual(p.clinical_metrics['PRA 40 cm (Blur/Break/Rec)'], '-1.25 / -1.75 / -1.25 D');
    assert.ok(p.clinical_metrics['Nhận định tham chiếu'].startsWith('⚠️'));
    assert.strictEqual(p.clinical_metrics['Ghi chú NPC'], 'Ghi chú NPC <script>alert(1)</script>');
    const pp = p.binocular_near_payload;
    assert.strictEqual(pp.schemaVersion, 1);
    assert.strictEqual(pp.ciss.ageGroup, 'child');
    assert.strictEqual(pp.ciss.threshold, 16);
    assert.strictEqual(pp.ciss.answers.length, 15);
    assert.strictEqual(pp.ciss.totalScore, 18);
    assert.strictEqual(pp.ciss.positive, true);
    assert.strictEqual(pp.ciss.translationValidated, false);
    assert.strictEqual(pp.npc.targetType, 'accommodative');
    assert.strictEqual(pp.npc.avgBreakCm, 7.8);
    assert.strictEqual(pp.npc.avgRecoveryCm, 11);
    assert.strictEqual(pp.npc.fatigue, true);
    assert.strictEqual(pp.nra_pra.distanceM, 0.4);
    assert.strictEqual(pp.nra_pra.targetSize, '20/30');
    assert.strictEqual(pp.nra_pra.nra.blurD, 2.0);
    assert.strictEqual(pp.nra_pra.pra.breakD, -1.75);
  });

  ok('validateBinocularNear: bỏ qua phần chưa đụng tới; lưu 1 phần OK; phần dở dang bị chặn', () => {
    const onlyCiss = model.emptyBinocularNearAssessment();
    for (let i = 0; i < 15; i++) onlyCiss.ciss.answers[i] = 1;
    const v1 = model.validateBinocularNear(onlyCiss);
    assert.strictEqual(v1.valid, true, v1.errors.join('; '));
    assert.deepStrictEqual(v1.parts, { ciss: true, npc: false, nra_pra: false });

    const partialCiss = model.emptyBinocularNearAssessment();
    partialCiss.ciss.answers[0] = 3;
    partialCiss.npc.trials[0].recoveryCm = 8;
    const v2 = model.validateBinocularNear(partialCiss);
    assert.strictEqual(v2.valid, false);
    assert.ok(v2.errors.some((e) => /CISS chưa hoàn thành/.test(e)));
    assert.ok(v2.errors.some((e) => /thiếu điểm Break/.test(e)));

    const onlyNpc = model.emptyBinocularNearAssessment();
    onlyNpc.npc = model.normalizeNpc({ trials: [{ breakCm: 4, recoveryCm: 6 }] });
    const s2 = model.buildBinocularNearEmrPayload(onlyNpc);
    assert.ok(s2.clinical_metrics['CISS — Tổng điểm'] === 'Chưa đo');
    assert.ok(s2.clinical_metrics['NRA 40 cm (Blur/Break/Rec)'] === 'Chưa đo');
    assert.strictEqual(model.hasAnyData(model.emptyBinocularNearAssessment()), false);
    assert.strictEqual(model.hasAnyData(onlyNpc), true);
  });

  ok('interpretBinocularNear: ✅ bình thường; ⚠️ chi tiết; tổng hợp chéo CI và AI', () => {
    const normal = model.emptyBinocularNearAssessment();
    assert.ok(model.interpretBinocularNear(normal).startsWith('✅'));
    normal.ciss.answers = new Array(15).fill(0);
    normal.npc = model.normalizeNpc({
      targetType: 'accommodative',
      trials: [{ breakCm: 4, recoveryCm: 6 }, { breakCm: 4, recoveryCm: 6 }],
    });
    normal.nra_pra = model.normalizeNraPra({
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2 },
      pra: { blurD: -2, breakD: -2.5, recoveryD: -2 },
    });
    assert.ok(model.interpretBinocularNear(normal).startsWith('✅'), model.interpretBinocularNear(normal));

    const ci = sampleState();
    const ciMsg = model.interpretBinocularNear(ci);
    assert.ok(ciMsg.includes('CISS dương tính'));
    assert.ok(ciMsg.includes('Thiểu năng quy tụ (CI)'));
    assert.ok(/Cover Test gần/.test(ciMsg) && /BO \(PFV\)/.test(ciMsg));

    const ai = model.emptyBinocularNearAssessment();
    ai.ciss.answers = [2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]; // 21 điểm
    ai.ciss = model.normalizeCiss(ai.ciss);
    ai.nra_pra = model.normalizeNraPra({
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2 },
      pra: { blurD: -1.25, breakD: -1.75, recoveryD: -1.25 },
    });
    const aiMsg = model.interpretBinocularNear(ai);
    assert.ok(aiMsg.includes('PRA giảm'));
    assert.ok(aiMsg.includes('Thiểu năng điều tiết (AI)'));
    assert.ok(/NPA Hofstetter & Flipper ±2\.00 D/.test(aiMsg));
  });

  ok('Report HTML: 1 khối .emr-bnear-card + print, disclaimer CISS, escape XSS note', () => {
    const s = sampleState();
    const payload = model.buildBinocularNearEmrPayload(s);
    const modal = model.buildReportSummaryHTML(payload, false);
    const print = model.buildReportSummaryHTML(payload, true);
    assert.ok(modal.includes('class="emr-bnear-card"') && modal.includes('data-test="emr-bnear-card"'));
    assert.ok(print.includes('emr-bnear-card--print'));
    assert.ok(modal.includes(model.CISS_TRANSLATION_DISCLAIMER.replace(/&/g, '&amp;')) ||
      modal.includes('chưa qua kiểm định tâm lý học chính thức'), 'disclaimer CISS trong báo cáo');
    assert.ok(modal.includes('emr-bnear-disclaimer'));
    ['CISS (15 câu)', 'NPC — Điểm gần quy tụ', 'NRA / PRA tại 40 cm', 'Lần 1', 'Lần 2',
      'Break TB', 'Recovery TB', 'NRA (+)', 'PRA (−)', '+2.00 / +2.50 / +2.00 D',
      '-1.25 / -1.75 / -1.25 D', 'Nhận định'].forEach((needle) => {
      assert.ok(modal.includes(needle), `report thiếu "${needle}"`);
    });
    assert.ok(!/<script>alert\(1\)<\/script>/.test(modal), 'escape script');
    assert.ok(!/<img src=x onerror=/.test(modal), 'escape img');
    assert.ok(modal.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(modal.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.strictEqual(model.buildReportSummaryHTML(null), '');
  });

  ok('Hydrate bản ghi mới nhất đúng phiên (timestamp >= startTime), bỏ qua phiên cũ', () => {
    const s1 = model.buildBinocularNearEmrPayload(sampleState());
    const older = model.buildBinocularNearEmrPayload((() => {
      const s = model.emptyBinocularNearAssessment();
      s.ciss.answers = new Array(15).fill(0);
      s.ciss = model.normalizeCiss(s.ciss);
      return s;
    })());
    const exam = {
      patientId: 'P-A',
      startTime: 2000,
      results: [
        { testId: 'binocular-near-assessment', timestamp: 1500, binocular_near_payload: older.binocular_near_payload },
        { testId: 'binocular-near-assessment', timestamp: 2100, binocular_near_payload: older.binocular_near_payload },
        { testId: 'binocular-near-assessment', timestamp: 2500, binocular_near_payload: s1.binocular_near_payload },
      ],
    };
    const hydrated = model.hydrateBinocularNearFromExam(exam);
    assert.ok(hydrated, 'phải hydrate được');
    assert.strictEqual(hydrated.ciss.totalScore, 18, 'lấy bản ghi mới nhất >= startTime');
    assert.strictEqual(hydrated.npc.trials[0].breakCm, 6);
    assert.strictEqual(hydrated.nra_pra.pra.breakD, -1.75);
    assert.strictEqual(model.hydrateBinocularNearFromExam({ patientId: 'P-B', startTime: 3000, results: exam.results }), null);
    assert.strictEqual(model.hydrateBinocularNearFromExam({ patientId: 'P-C', startTime: 1000, results: [] }), null);
    assert.strictEqual(model.isBinocularNearResult({ testId: 'other' }), false);
    assert.strictEqual(model.isBinocularNearResult({ test_type: model.TEST_TYPE }), true);
  });

  // ---------- 5) CSS static check & docs disclaimer ----------
  ok('CSS riêng .bnear-* + .emr-bnear-card: 0 z-index cứng, token --vt-*, nút 44px, mobile 16px', () => {
    const css = read('css', 'binocular_near_assessment.css');
    ['.bnear-shell', '.bnear-root', '.bnear-stage', '.bnear-hud', '.bnear-controls',
      '.bnear-row--primary', '.bnear-row--secondary', '.bnear-score-btn',
      '.bnear-trial', '.bnear-ttn-btn', '.bnear-target-letters', '.bnear-nrapra-card',
      '.emr-bnear-card', '.emr-bnear-card--print', '.emr-bnear-disclaimer', '.emr-bnear-table'].forEach((sel) => {
      assert.ok(css.includes(sel), `CSS thiếu selector ${sel}`);
    });
    assert.ok(!/z-index\s*:/i.test(css), 'không thêm z-index cứng (kể cả số)');
    assert.ok(css.includes('var(--vt-'), 'dùng token --vt-*');
    assert.ok(css.includes('min-height: 44px') && css.includes('min-width: 44px'), 'nút chạm ≥ 44px');
    assert.ok(css.includes('font-size: 16px'), 'input 16px trên mobile tránh auto-zoom iOS');
    assert.ok(css.includes('@media print') && css.includes('@media (max-width: 600px)'));
    assert.ok(css.includes('grid-template-columns: 1fr'), 'mobile chuyển 1 cột');
    assert.ok(css.includes('overflow-x: hidden'), 'chống tràn ngang');
    assert.ok(css.includes('background: #ffffff'), 'stage nền trắng');
  });

  ok('Docs binocular_near_assessment.html: đủ 7 mục, disclaimer CISS, ngưỡng, tiêu bản, link liên quan', () => {
    const doc = read('docs', 'binocular_near_assessment.html');
    assert.ok(doc.includes(model.CISS_TRANSLATION_DISCLAIMER), 'docs phải có nguyên văn disclaimer CISS');
    ['CISS', '15 câu', '0–4', '≥ 16', '≥ 21', 'chưa qua kiểm định tâm lý học chính thức',
      'NPC', 'Break', 'Recovery', '≤ 5.0 cm', '≤ 7.0 cm', 'TTN', '3 lần',
      'NRA', 'PRA', '40 cm', '0.4 m', 'NRA (+), PRA (−)', 'NRA (kính +) trước',
      'PRA (kính −) sau', '0.25 D', 'Blur', 'Không có Nhòe (X)', '+1.50', '+2.50',
      '1.75', '1.50', '20/30', '20/40', '0.873', '1.164', 'getValidPxPerMm',
      'accommodation_test.html', 'dynamic_vergence.html', 'refraction_summary.html',
      'Zero-PHI', 'EMR', '50 cm'].forEach((needle) => {
      assert.ok(doc.includes(needle), `docs thiếu "${needle}"`);
    });
    const sectionCount = (doc.match(/<h2>\d+\./g) || []).length;
    assert.strictEqual(sectionCount, 7, 'đủ 7 mục hướng dẫn');
    assert.ok(doc.includes('doc-callout--warn'), 'hộp cảnh báo bản dịch chưa kiểm định');
  });

  // ---------- 6) A2 Đợt 2 — Module UI, HUD, EMR/Report wiring ----------
  const origWindow = global.window;
  const origDocument = global.document;
  const origCustomEvent = global.CustomEvent;
  const stubDoc = (events) => ({
    dispatchEvent(e) { events.push(e); return true; },
    getElementById() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
  });

  ok('Đợt 2 — HUD trên đúng 1 hàng chỉ đọc (0 control) + 5 chip; HUD dưới 2 hàng + hint + lưu + docs + banner', () => {
    bna.cleanup();
    const top = bna._hudTopHtml();
    ['id="bnear-hud"', 'data-test="bnear-hud"', 'bnear-hud', 'CISS · NPC · NRA/PRA',
      'CISS', 'NPC', 'NRA', 'PRA', 'Cự ly', '40 cm',
      'bnear-hud-ciss', 'bnear-hud-npc', 'bnear-hud-nra', 'bnear-hud-pra', 'bnear-hud-distance']
      .forEach((needle) => assert.ok(top.includes(needle), `HUD trên thiếu "${needle}"`));
    assert.ok(!/<(button|input|select|textarea|a)\b/i.test(top), 'HUD trên 0 phần tử thao tác');

    const bottom = bna._hudBottomHtml();
    [
      'id="bnear-controls"', 'data-test="bnear-controls"', 'bnear-row--primary', 'bnear-row--secondary',
      'data-test="bnear-row-primary"', 'data-test="bnear-row-secondary"',
      'CISS (15 câu)', 'NRA / PRA 40 cm', '↺ Đặt lại', 'bnear-hint', 'role="status"',
      'bnear-spacer', 'bnear-save-btn', 'vt-btn--save', 'data-vt-save-label', 'Lưu vào EMR (S)',
      'bnear-doc-link', '/docs/binocular_near_assessment.html', 'bnear-no-session',
      'bnear-start-exam-btn', '1/2/3 chuyển tab · S lưu (khi không gõ ô) · Esc thoát',
    ].forEach((needle) => assert.ok(bottom.includes(needle), `HUD dưới thiếu "${needle}"`));
    assert.strictEqual((bottom.match(/class="bnear-row /g) || []).length, 2, 'HUD dưới đúng 2 hàng thao tác');
    assert.ok(/bnear-row--primary[\s\S]*↺ Đặt lại[\s\S]*bnear-row--secondary/.test(bottom));
    assert.ok(bottom.includes('id="bnear-no-session"') && bottom.includes('role="status"'));
  });

  ok('Đợt 2 — Stage 3 tab: CISS disclaimer/15 câu/ngưỡng; NPC 3 lần/TTN/ghi chú; NRA-PRA quy trình/tiêu bản/X', () => {
    bna.cleanup();
    const stage = bna._stageHtml();
    const panelCiss = stage.match(/<div id="bnear-panel-ciss"[^>]*>/);
    const panelNpc = stage.match(/<div id="bnear-panel-npc"[^>]*>/);
    const panelNra = stage.match(/<div id="bnear-panel-nra_pra"[^>]*>/);
    assert.ok(panelCiss && !/\bhidden\b/.test(panelCiss[0]), 'tab CISS mặc định mở');
    assert.ok(panelNpc && /\bhidden\b/.test(panelNpc[0]), 'tab NPC ẩn ban đầu');
    assert.ok(panelNra && /\bhidden\b/.test(panelNra[0]), 'tab NRA/PRA ẩn ban đầu');
    assert.ok(stage.includes('data-test="bnear-card-ciss"'));
    assert.ok(stage.includes(model.CISS_TRANSLATION_DISCLAIMER), 'banner disclaimer CISS đầy đủ');
    assert.ok(stage.includes('Lưu ý bản dịch (bắt buộc)'));
    assert.ok(stage.includes('Trẻ em &lt;19t (≥16)') && stage.includes('Người lớn ≥19t (≥21)'));
    assert.strictEqual((stage.match(/class="bnear-ciss-item"/g) || []).length, 15, 'đủ 15 câu CISS');
    assert.strictEqual((stage.match(/class="bnear-score-btn(?:\s|")/g) || []).length, 75, '15 × 5 mức điểm');
    assert.ok(stage.includes('Không bao giờ') && stage.includes('Hiếm khi') && stage.includes('Luôn luôn'));
    assert.ok(stage.includes('bnear-ciss-summary') && stage.includes('bnear-ciss-answered'));
    assert.ok(stage.includes('bnear-ciss-verdict'));
    assert.strictEqual((stage.match(/class="bnear-trial"/g) || []).length, 3, 'NPC đủ 3 lần đo');
    ['npc.trials.0.breakCm', 'npc.trials.0.recoveryCm', 'npc.trials.2.breakCm', 'npc.trials.2.recoveryCm']
      .forEach((p) => assert.ok(stage.includes(`data-bnear-field="${p}"`), `thiếu trường ${p}`));
    ['bnear-npc-ttn-0', 'bnear-npc-ttn-1', 'bnear-npc-ttn-2'].forEach((id) => {
      assert.ok(stage.includes(`id="${id}"`), `thiếu nút ${id}`);
    });
    assert.ok(/id="bnear-npc-red-note"[^>]*hidden/.test(stage), 'ghi chú đèn đỏ ẩn với vật tiêu điều tiết');
    assert.ok(stage.includes("data-bnear-field=\"npc.note\"") && stage.includes('id="bnear-npc-note"'));
    assert.ok(stage.includes(model.NRA_PRA_PROCEDURE_NOTE), 'nhắc quy trình NRA trước → PRA sau');
    assert.ok(stage.includes('data-test="bnear-target-size-20-30"') &&
      stage.includes('data-test="bnear-target-size-20-40"'));
    assert.strictEqual((stage.match(/class="bnear-target-letter"/g) || []).length, 3, '1 hàng 3 chữ Sloan');
    assert.ok(stage.includes('id="bnear-target-stage"') && stage.includes('id="bnear-target-toggle"'));
    assert.ok(stage.includes(model.CALIB_WARNING_TEXT));
    assert.strictEqual((stage.match(/class="bnear-nrapra-card(?:\s|")/g) || []).length, 2, '2 thẻ NRA/PRA');
    ['nra_pra.nra.blurD', 'nra_pra.nra.blurAbsent', 'nra_pra.nra.breakD', 'nra_pra.nra.recoveryD',
      'nra_pra.pra.blurD', 'nra_pra.pra.blurAbsent', 'nra_pra.pra.breakD', 'nra_pra.pra.recoveryD']
      .forEach((p) => assert.ok(stage.includes(`data-bnear-field="${p}"`), `thiếu trường ${p}`));
    assert.ok(stage.includes('Không có Nhòe (X)') && stage.includes('data-bnear-field="nra_pra.note"'));
    assert.ok(stage.includes('NRA (+)') && stage.includes('PRA (−)'));
    assert.ok(stage.includes('±0.00') === false && stage.includes('−0.25') && stage.includes('+0.25'));
  });

  ok('Đợt 2 — Mutators: CISS tuổi/điểm, NPC TTN khóa 0/0 & ±0.5, NRA/PRA ±0.25 & X, tiêu bản, tab 1/2/3', () => {
    bna.cleanup();
    bna._setCissAgeGroup('adult');
    assert.strictEqual(bna._summary.ciss.ageGroup, 'adult');
    assert.strictEqual(bna._summary.ciss.threshold, 21);
    const adultAnswers = new Array(9).fill(1).concat(new Array(6).fill(2)); // 9 + 12 = 21
    adultAnswers.forEach((v, i) => bna._setCissScore(i, v));
    assert.strictEqual(bna._summary.ciss.totalScore, 21);
    assert.strictEqual(bna._summary.ciss.positive, true);
    bna._setCissScore(0, 0);
    assert.strictEqual(bna._summary.ciss.totalScore, 20);
    assert.strictEqual(bna._summary.ciss.positive, false);

    bna._setField('npc.trials.0.ttn', true);
    assert.deepStrictEqual(bna._summary.npc.trials[0], { breakCm: 0, recoveryCm: 0, ttn: true });
    assert.strictEqual(bna._setField('npc.trials.0.breakCm', '5'), false, 'TTN khóa ô số');
    assert.strictEqual(bna._nudgeNpcField(0, 'breakCm', 0.5), false, 'TTN chặn bước ±0.5');
    bna._toggleNpcTtn(0);
    assert.deepStrictEqual(bna._summary.npc.trials[0], { breakCm: null, recoveryCm: null, ttn: false });
    bna._nudgeNpcField(0, 'breakCm', 0.5);
    assert.strictEqual(bna._summary.npc.trials[0].breakCm, 0.5);
    bna._setField('npc.trials.0.breakCm', '6');
    bna._setField('npc.trials.0.recoveryCm', '9');
    bna._nudgeNpcField(0, 'recoveryCm', 0.5);
    assert.strictEqual(bna._summary.npc.trials[0].recoveryCm, 9.5);
    assert.strictEqual(bna._summary.npc.avgBreakCm, 6);
    assert.strictEqual(bna._summary.npc.avgRecoveryCm, 9.5);
    bna._setField('npc.targetType', 'penlight_red');
    assert.ok(!/id="bnear-npc-red-note"[^>]*hidden/.test(bna._npcPanelHtml()), 'hiện ghi chú đèn đỏ');

    bna._setField('nra_pra.nra.blurD', '2');
    bna._nudgeNraPraField('nra', 'blurD', 0.25);
    assert.strictEqual(bna._summary.nra_pra.nra.blurD, 2.25);
    bna._setField('nra_pra.pra.blurD', '2.5');
    assert.strictEqual(bna._summary.nra_pra.pra.blurD, -2.5, 'PRA chuẩn hóa âm');
    bna._nudgeNraPraField('pra', 'blurD', 0.25);
    assert.strictEqual(bna._summary.nra_pra.pra.blurD, -2.25);
    bna._setField('nra_pra.nra.blurAbsent', true);
    assert.strictEqual(bna._summary.nra_pra.nra.blurD, null, 'X xóa Blur');
    assert.strictEqual(bna._nudgeNraPraField('nra', 'blurD', 0.25), false, 'X chặn bước Blur');
    bna._setField('nra_pra.nra.blurAbsent', false);

    bna._setTargetSize('20/40');
    assert.strictEqual(bna._summary.nra_pra.targetSize, '20/40');
    bna._setTargetIndex(2);
    bna._changeTarget(2);
    assert.strictEqual(bna._targetIndex, 4);
    bna._changeTarget(3);
    assert.strictEqual(bna._targetIndex, 1, '6 bộ xoay vòng');
    assert.strictEqual(bna._toggleTargetVisible(), false);
    const hiddenStage = bna._stageHtml();
    assert.ok(/id="bnear-target-letters"[^>]*hidden/.test(hiddenStage), 'ẩn tiêu bản');
    assert.ok(/id="bnear-target-hidden-note"[^>]*>Tiêu bản đang ẩn/.test(hiddenStage) &&
      !/id="bnear-target-hidden-note"[^>]*hidden/.test(hiddenStage), 'hiện ghi chú tiêu bản đang ẩn');

    const calls = [];
    const fakeEv = (key) => ({
      key, target: {}, ctrlKey: false, metaKey: false, altKey: false,
      preventDefault() { calls.push(`prevent:${key}`); },
      stopImmediatePropagation() {},
    });
    bna._onKeydown(fakeEv('2'));
    assert.strictEqual(bna._tab, 'npc');
    bna._onKeydown(fakeEv('3'));
    assert.strictEqual(bna._tab, 'nra_pra');
    bna._onKeydown(fakeEv('1'));
    assert.strictEqual(bna._tab, 'ciss');
    bna._onKeydown(fakeEv('s'));
    assert.ok(!calls.includes('prevent:s'), 'không tự nghe phím S');
    bna.cleanup();
  });

  ok('Đợt 2 — Tiêu bản 40 cm: đọc getValidPxPerMm (0.873 mm × px/mm) + fallback 96 PPI cảnh báo mềm', () => {
    global.window = { __calibrator: { pxPerMm: 10, reloadFromStorage() {} } };
    bna.cleanup();
    const cal = bna._getCalibration();
    assert.strictEqual(cal.calibrated, true);
    near(cal.pxPerMm, 10, 1e-9, 'pxPerMm hiệu chuẩn');
    let stage = bna._stageHtml();
    assert.ok(stage.includes('width="9" height="9"'), '20/30 ≈ 0.873×10 → 9 px');
    assert.ok(/id="bnear-calib-warning"[^>]*hidden/.test(stage), 'đã hiệu chuẩn ẩn cảnh báo');
    assert.ok(stage.includes('0.873 mm') && stage.includes('8.73 px'));

    global.window = {};
    bna.cleanup();
    const fb = bna._getCalibration();
    assert.strictEqual(fb.calibrated, false);
    near(fb.pxPerMm, 96 / 25.4, 1e-9, 'fallback 96 PPI / 25.4');
    stage = bna._stageHtml();
    assert.ok(!/id="bnear-calib-warning"[^>]*hidden/.test(stage), 'chưa hiệu chuẩn hiện cảnh báo mềm');
    assert.ok(stage.includes(model.CALIB_WARNING_TEXT));
    assert.ok(stage.includes('chưa hiệu chuẩn'));
    assert.ok(stage.includes('width="3" height="3"'), 'fallback 96 PPI làm tròn 3 px');
  });

  ok('Đợt 2 — Fake-save chặn khi chưa mở phiên; validation chặn dở dang; có phiên phát payload đúng', () => {
    const events = [];
    const toasts = [];
    global.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = stubDoc(events);
    global.window = { __currentExam: null, showGlobalToast(msg, type) { toasts.push([type, msg]); } };
    bna.cleanup();
    bna._setField('ciss.answers.0', 3);
    const snap = JSON.stringify(bna._summary);
    assert.strictEqual(bna._saveResult(), false);
    assert.strictEqual(events.length, 0, 'không phát visionTestCompleted');
    assert.strictEqual(bna._saved, false);
    assert.strictEqual(JSON.stringify(bna._summary), snap, 'giữ nguyên dữ liệu form');
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Chưa mở phiên khám/.test(m)));

    global.window = {
      __currentExam: { patientId: 'P1', startTime: 1000, results: [] },
      showGlobalToast(msg, type) { toasts.push([type, msg]); },
    };
    bna.cleanup();
    bna._setField('ciss.answers.0', 2);
    assert.strictEqual(bna._saveResult(), false, 'CISS dở dang bị chặn');
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /CISS chưa hoàn thành/.test(m)));
    assert.strictEqual(bna._summary.ciss.answers[0], 2, 'giữ câu đã chấm');

    bna.cleanup();
    bna._setField('npc.trials.0.breakCm', '10');
    bna._setField('npc.trials.0.recoveryCm', '8');
    assert.strictEqual(bna._saveResult(), false, 'NPC Recovery < Break bị chặn');
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Recovery .* < Break/.test(m)));

    const events2 = [];
    global.document = stubDoc(events2);
    bna.cleanup();
    bna._summary = model.normalizeBinocularNearAssessment(sampleState());
    bna._saved = false;
    bna._saveAttempted = false;
    bna._statusMessage = '';
    assert.strictEqual(bna._saveResult(), true, 'payload hợp lệ lưu được');
    assert.strictEqual(events2.length, 1);
    const ev = events2[0];
    const d = ev.detail;
    assert.strictEqual(ev.type, 'visionTestCompleted');
    assert.strictEqual(d.testId, 'binocular-near-assessment');
    assert.strictEqual(d.test_type, 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)');
    assert.strictEqual(d.eye_tested, 'OU');
    assert.ok(Object.values(d.clinical_metrics).every((v) => typeof v !== 'object' && v !== null));
    assert.ok(d.clinical_metrics['Lưu ý thang đo CISS'].includes('chưa qua kiểm định tâm lý học chính thức'));
    assert.strictEqual(d.binocular_near_payload.schemaVersion, 1);
    assert.strictEqual(d.binocular_near_payload.ciss.totalScore, 18);
    assert.strictEqual(d.binocular_near_payload.npc.trials.length, 3);
    assert.strictEqual(d.binocular_near_payload.nra_pra.distanceM, 0.4);
    assert.strictEqual(bna._saved, true);
    assert.ok(toasts.some(([t, m]) => t === 'success' && /Đã lưu/.test(m)));
  });

  ok('Đợt 2 — Hydrate bản ghi mới nhất đúng phiên; đổi bệnh nhân/phiên reset sạch 100%', () => {
    global.document = stubDoc([]);
    const oldState = model.emptyBinocularNearAssessment();
    oldState.ciss.answers = new Array(15).fill(0);
    oldState.ciss = model.normalizeCiss(oldState.ciss);
    const oldPayload = model.buildBinocularNearEmrPayload(oldState);
    const latestState = model.emptyBinocularNearAssessment({ ciss: { ageGroup: 'adult' } });
    latestState.ciss.answers = [2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1]; // 12+9=21
    latestState.ciss = model.normalizeCiss(latestState.ciss);
    latestState.npc = model.normalizeNpc({ trials: [{ breakCm: 4, recoveryCm: 6 }] });
    latestState.nra_pra = model.normalizeNraPra({
      targetSize: '20/40',
      nra: { blurD: 2, breakD: 2.5, recoveryD: 2 },
      pra: { blurD: -2, breakD: -2.5, recoveryD: -2 },
    });
    const latestPayload = model.buildBinocularNearEmrPayload(latestState);
    const examA = {
      patientId: 'P-A', startTime: 2000, patientAge: 12,
      results: [
        { testId: 'binocular-near-assessment', timestamp: 1500, binocular_near_payload: oldPayload.binocular_near_payload },
        { testId: 'binocular-near-assessment', timestamp: 2500, binocular_near_payload: latestPayload.binocular_near_payload },
        { testId: 'binocular-near-assessment', timestamp: 2100, binocular_near_payload: oldPayload.binocular_near_payload },
      ],
    };
    global.window = { __currentExam: examA, showGlobalToast() {} };
    bna.cleanup();
    bna._syncSession();
    assert.strictEqual(bna._summary.ciss.ageGroup, 'adult');
    assert.strictEqual(bna._summary.ciss.totalScore, 21);
    assert.strictEqual(bna._summary.ciss.positive, true);
    assert.strictEqual(bna._summary.npc.trials[0].breakCm, 4);
    assert.strictEqual(bna._summary.npc.trials[0].recoveryCm, 6);
    assert.strictEqual(bna._summary.nra_pra.targetSize, '20/40');
    assert.strictEqual(bna._summary.nra_pra.pra.breakD, -2.5);

    // Đổi bệnh nhân → reset sạch cả 3 tab.
    global.window.__currentExam = { patientId: 'P-B', startTime: 3000, results: [] };
    bna._syncSession();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(bna._summary)),
      JSON.parse(JSON.stringify(model.emptyBinocularNearAssessment())), 'reset sạch 3 tab');

    // Phiên mới cùng bệnh nhân (force) không hydrate bản ghi cũ < startTime.
    global.window.__currentExam = {
      patientId: 'P-B', startTime: 4000, patientAge: 30,
      results: [{ testId: 'binocular-near-assessment', timestamp: 3500, binocular_near_payload: latestPayload.binocular_near_payload }],
    };
    bna._syncSession(true);
    assert.strictEqual(bna._summary.ciss.ageGroup, 'adult', 'mặc định theo tuổi bệnh nhân hiện tại');
    assert.strictEqual(bna._summary.ciss.answeredCount, 0);
    assert.strictEqual(bna._summary.npc.count, undefined);
    assert.strictEqual(bna._summary.nra_pra.nra.blurD, null);
    bna.cleanup();
  });

  ok('Đợt 2 — Wiring EMR/Report/Interpret/Docs/Test names; report 1 khối .emr-bnear-card, không lặp, escape XSS', () => {
    assert.strictEqual(ui.VT_DOCS_HREF.binocularNear, '/docs/binocular_near_assessment.html');
    assert.strictEqual(ui.getDocsHrefForTest('binocular-near-assessment'), '/docs/binocular_near_assessment.html');
    assert.ok(read('js', 'exam_session_manager.js').includes('Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)'));
    const emr = read('js', 'emr_record_builder.js');
    assert.ok(emr.includes("test_id: 'binocular-near-assessment'") && emr.includes('binocular_near_payload'));
    const ciSrc = read('js', 'clinical_interpretation.js');
    assert.ok(ciSrc.includes('interpretBinocularNear') && ciSrc.includes('binocular-near-assessment'));
    const reportSrc = read('js', 'clinical_report.js');
    assert.ok(reportSrc.includes('_isBinocularNear') && reportSrc.includes('bnearCardHtml') &&
      reportSrc.includes('buildReportSummaryHTML') && reportSrc.includes('!rsumCardHtml && !bnearCardHtml'));
    const modSrc = read('modules', 'binocular_near_assessment.js');
    assert.ok(!/case\s+['"]s['"]\s*:/i.test(modSrc), 'không tự xử lý phím S');
    assert.ok(!/key.*toLowerCase\(\)\s*===\s*['"]s['"]/i.test(modSrc), 'không tự xử lý phím S');
    assert.ok(!/e\.key\s*===\s*['"]s['"]/i.test(modSrc), 'không tự xử lý phím S');

    // Chạy thật clinical_interpretation + clinical_report với DOM/model tối thiểu.
    const reportPath = require.resolve('../js/clinical_report.js');
    const interpPath = require.resolve('../js/clinical_interpretation.js');
    delete require.cache[reportPath];
    delete require.cache[interpPath];
    global.window = { EmrBinocularNearModel: model, EmrRefractionModel: null };
    global.window.addEventListener = function () {};
    require('../js/clinical_interpretation.js');
    require('../js/clinical_report.js');
    const payload = model.buildBinocularNearEmrPayload(sampleState());
    const result = Object.assign({ timestamp: 1500 }, payload);
    assert.strictEqual(global.window.ClinicalInterpretation.getClinicalInterpretation(payload),
      model.interpretBinocularNear(payload));
    assert.ok(/Thiểu năng quy tụ/.test(global.window.ClinicalInterpretation.getClinicalInterpretation(payload)));
    const examOnly = { patientId: 'P', startTime: 1000, results: [result] };
    const modal = global.window.ClinicalReport.generateReportHTML(false, examOnly);
    const print = global.window.ClinicalReport.generateReportHTML(true, examOnly);
    assert.ok(modal.includes('class="emr-bnear-card"') && !modal.includes('emr-bnear-card--print'));
    assert.ok(print.includes('emr-bnear-card emr-bnear-card--print'));
    assert.ok(!modal.includes('Chưa có kết quả bài test nào.'), 'chỉ có A2 vẫn không báo trống');
    assert.strictEqual((modal.match(/Khám Hai mắt &amp; Điều tiết Gần/g) || []).length, 1, '1 khối không lặp');
    assert.ok(!modal.includes('<script>alert(1)</script>') && modal.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!modal.includes('<img src=x onerror=') && modal.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(modal.includes('CISS (15 câu)') && modal.includes('NPC — Điểm gần quy tụ') &&
      modal.includes('NRA / PRA tại 40 cm') && modal.includes('Lưu ý thang đo CISS'));

    const examWithOther = {
      patientId: 'P', startTime: 1000,
      results: [
        result,
        { test_type: 'Ishihara Color Test', timestamp: 1600, clinical_metrics: { 'Kết quả': 'Bình thường' } },
      ],
    };
    const modalMixed = global.window.ClinicalReport.generateReportHTML(false, examWithOther);
    assert.ok(modalMixed.includes('results-table'), 'bài khác vẫn nằm bảng kết quả');
    assert.strictEqual((modalMixed.match(/Khám Hai mắt &amp; Điều tiết Gần/g) || []).length, 1,
      'A2 không lặp trong results-table');
    assert.ok(modalMixed.includes('data-test="emr-bnear-card"'));
  });

  ok('Đợt 4 — Wiring menu 33, main (NEAR/0.4/no-gate/chip/register), B7, Remote catalog 33 & docs nav 32', () => {
    const html = read('index.html');
    assert.ok(html.includes('css/binocular_near_assessment.css'), 'index thiếu link CSS riêng A2');
    assert.ok(html.includes('js/emr_binocular_near_model.js'), 'index thiếu script model A2');
    assert.ok(/<a\b[^>]*data-test="binocular-near-assessment"[^>]*data-group="binocular"/.test(html),
      'index thiếu menu item A2 nhóm binocular');
    assert.ok(html.includes('CISS · NPC · NRA/PRA'), 'index thiếu nhãn menu A2');

    const main = read('js', 'main.js');
    assert.ok(main.includes("from '../modules/binocular_near_assessment.js'"), 'main thiếu import A2');
    assert.ok(main.includes('registerTestModule(binocularNearAssessmentModule)'), 'main chưa register A2');
    assert.ok(/'binocular-near-assessment':\s*'NEAR'/.test(main), 'thiếu TEST_DISTANCE_GROUPS NEAR');
    assert.ok(/'binocular-near-assessment':\s*0\.4/.test(main), 'thiếu khóa cự ly 0.4 m');
    assert.ok(main.includes('binocular-near-assessment'), 'thiếu ID trong main');
    const noGateBlock = main.match(/const CALIBRATION_NO_GATE_IDS = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(noGateBlock && noGateBlock[1].includes("'binocular-near-assessment'"), 'thiếu no-gate A2');
    const indicatorBlock = main.match(/const DISTANCE_INDICATOR_IDS = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(indicatorBlock && indicatorBlock[1].includes("'binocular-near-assessment'"), 'thiếu chip A2');

    const emr = read('js', 'emr_record_builder.js');
    const b7Menu = emr.match(/const B7_MENU_TEST_IDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    assert.ok(b7Menu && b7Menu[1].includes("'binocular-near-assessment'"), 'B7_MENU_TEST_IDS thiếu A2');

    assert.strictEqual(remoteCatalog.REMOTE_TEST_IDS.length, 33);
    const entry = remoteCatalog.getRemoteTest('binocular-near-assessment');
    assert.ok(entry && entry.group === 'binocular' && entry.label === 'CISS · NPC · NRA/PRA');
    assert.ok(remoteAdapters.REMOTE_ADAPTER_IDS.includes('binocular-near-assessment'));

    const sidebar = read('docs', 'js', 'sidebar.js');
    assert.ok(sidebar.includes('2. 33 Test Nhãn khoa'), 'sidebar docs chưa cập nhật 33 Test');
    assert.ok(sidebar.includes('2.3. Khúc xạ & Hai mắt (10)'), 'sidebar nhóm 2.3 chưa lên (10)');
    assert.ok(sidebar.includes('binocular_near_assessment.html'), 'sidebar thiếu link A2');
    const docsIndex = read('docs', 'index.html');
    assert.ok(/33 Test/.test(docsIndex) && /33 bài kiểm tra/.test(docsIndex), 'docs/index chưa 33');
    assert.ok(!/31 Test/.test(docsIndex) && !/31 bài kiểm tra/.test(docsIndex), 'docs/index còn 31');
    assert.ok(docsIndex.includes('binocular_near_assessment.html'), 'docs/index thiếu link A2');
    const overview = read('docs', 'overview.html');
    assert.ok(/CISS · NPC · NRA\/PRA/.test(overview) && overview.includes('binocular_near_assessment.html'),
      'docs/overview thiếu khối A2');
    const precache = read('sw-precache.js');
    ['/css/binocular_near_assessment.css', '/js/emr_binocular_near_model.js',
      '/modules/binocular_near_assessment.js', '/docs/binocular_near_assessment.html'].forEach((p) => {
      assert.ok(precache.includes(`'${p}'`), `sw-precache thiếu ${p}`);
    });
  });

  ok('Đợt 4 — Remote adapter A2 Generic View: metrics/choices/nav/actions, điều khiển thật, SAVE chặn fake-save, Zero-PHI < 4096 bytes', () => {
    const adapter = remoteAdapters.getRemoteAdapter('binocular-near-assessment');
    assert.ok(adapter && typeof adapter.getMirrorState === 'function' && typeof adapter.handleCommand === 'function');
    const events = [];
    global.CustomEvent = global.CustomEvent || class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = stubDoc(events);
    global.window = { __currentExam: null, EmrBinocularNearModel: model, showGlobalToast() {}, addEventListener() {} };
    bna.cleanup();
    bna._summary = model.normalizeBinocularNearAssessment(sampleState());
    bna._summary.npc.note = 'Nguyễn Văn A — 0912345678';
    bna._summary.nra_pra.note = 'Trần Thị B — 0987654321';
    bna._saved = false;
    bna._tab = 'ciss';
    bna._remoteCissQuestion = 0;
    bna._remoteNpcTrial = 0;
    bna._remoteNpcField = 'breakCm';
    bna._remoteNraField = 'nra.blurD';

    const rawMirror = adapter.getMirrorState(bna);
    const mirror = remoteProtocol.sanitizeMirror(rawMirror);
    const json = JSON.stringify(mirror);
    assert.strictEqual(mirror.view, 'generic');
    assert.strictEqual(mirror.testId, 'binocular-near-assessment');
    const metricKeys = mirror.metrics.map((m) => m.k);
    ['Tab', 'CISS', 'Câu CISS', 'NPC TB', 'Lượt NPC', 'NRA 40 cm', 'PRA 40 cm']
      .forEach((k) => assert.ok(metricKeys.includes(k), `mirror thiếu metric "${k}"`));
    assert.ok(metricKeys.length <= 8, 'tối đa 7–8 thẻ gọn');
    assert.ok(/Câu 1\/15: 1 · Hiếm khi/.test(json), 'metric Câu CISS phải có thứ tự & trạng thái');
    assert.ok(/18\/60 · ≥16/.test(json), 'metric CISS dạng 18/60 · ≥16');
    assert.strictEqual(mirror.choices.length, 5);
    assert.deepStrictEqual(mirror.choices.map((c) => c.action), ['ciss_score', 'ciss_score', 'ciss_score', 'ciss_score', 'ciss_score']);
    assert.ok(mirror.choices[0].label === '0 · Không bao giờ' && mirror.choices[4].label === '4 · Luôn luôn');
    assert.strictEqual(mirror.nav.prevLabel, 'Câu trước');
    assert.strictEqual(mirror.nav.nextLabel, 'Câu sau');
    const actionNames = mirror.actions.map((a) => a.name);
    ['tab_ciss', 'tab_npc', 'tab_nrapra', 'ciss_age_child', 'ciss_age_adult']
      .forEach((n) => assert.ok(actionNames.includes(n), `mirror thiếu action "${n}"`));
    assert.strictEqual(mirror.save.supported, true);
    assert.strictEqual(mirror.save.enabled, true);
    ['Nguyễn', 'Trần Thị', '0912345678', '0987654321', 'patientId', 'patientName', 'SĐT']
      .forEach((needle) => assert.ok(!json.includes(needle), `mirror rò PHI/ghi chú: ${needle}`));
    assert.ok(Buffer.byteLength(json, 'utf8') <= 4096, 'mirror vượt 4096 bytes');

    // CISS: câu chưa chọn hiển thị "Chưa chọn"; đổi câu PREV/NEXT + chấm điểm + đổi nhóm tuổi.
    bna._remoteCissQuestion = 3;
    bna._summary.ciss.answers[3] = null;
    const mirrorQ = adapter.getMirrorState(bna);
    assert.ok(/Câu 4\/15: Chưa chọn/.test(JSON.stringify(mirrorQ)));
    adapter.handleCommand(bna, { type: 'NEXT' });
    assert.strictEqual(bna._remoteCissQuestion, 4);
    adapter.handleCommand(bna, { type: 'PREV' });
    assert.strictEqual(bna._remoteCissQuestion, 3);
    const scoreRes = adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'ciss_score', value: '2' } });
    assert.strictEqual(scoreRes.ok, true);
    assert.strictEqual(bna._summary.ciss.answers[3], 2);
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'ciss_age_adult' } }).ok, true);
    assert.strictEqual(bna._summary.ciss.ageGroup, 'adult');
    assert.strictEqual(bna._summary.ciss.threshold, 21);

    // NPC: chuyển tab, chọn Break/Recovery, ±0.5 cm, TTN khóa 0/0.
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'tab_npc' } }).ok, true);
    assert.strictEqual(bna._tab, 'npc');
    const npcState = adapter.getMirrorState(bna);
    const npcActionNames = npcState.actions.map((a) => a.name);
    ['tab_ciss', 'tab_npc', 'tab_nrapra', 'npc_minus', 'npc_plus', 'npc_ttn']
      .forEach((n) => assert.ok(npcActionNames.includes(n), `tab NPC thiếu action "${n}"`));
    assert.deepStrictEqual(npcState.choices.map((c) => c.action), ['npc_field', 'npc_field', 'npc_ttn']);
    assert.strictEqual(npcState.nav.prevLabel, 'Lần trước');
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'npc_field', value: 'recoveryCm' } }).ok, true);
    assert.strictEqual(bna._remoteNpcField, 'recoveryCm');
    const beforeRec = bna._summary.npc.trials[0].recoveryCm;
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'npc_plus' } }).ok, true);
    assert.strictEqual(bna._summary.npc.trials[0].recoveryCm, beforeRec + 0.5);
    adapter.handleCommand(bna, { type: 'NEXT' });
    assert.strictEqual(bna._remoteNpcTrial, 1);
    adapter.handleCommand(bna, { type: 'PREV' });
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'npc_ttn' } }).ok, true);
    assert.deepStrictEqual(bna._summary.npc.trials[0], { breakCm: 0, recoveryCm: 0, ttn: true });
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'npc_plus' } }).ok, false, 'TTN khóa ±0.5');

    // NRA/PRA: chọn trường, ±0.25 D, Không nhòe X, đổi bộ chữ.
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'tab_nrapra' } }).ok, true);
    assert.strictEqual(bna._tab, 'nra_pra');
    const npState = adapter.getMirrorState(bna);
    assert.deepStrictEqual(npState.choices.map((c) => c.label),
      ['NRA Blur', 'NRA Break', 'NRA Rec', 'PRA Blur', 'PRA Break', 'PRA Rec']);
    assert.strictEqual(npState.choices.length, 6);
    assert.strictEqual(npState.nav.prevLabel, 'Bộ chữ trước');
    const npActionNames = npState.actions.map((a) => a.name);
    ['tab_ciss', 'tab_npc', 'tab_nrapra', 'nrapra_minus', 'nrapra_plus', 'nrapra_blur_x']
      .forEach((n) => assert.ok(npActionNames.includes(n), `tab NRA/PRA thiếu action "${n}"`));
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'nrapra_field', value: 'pra.breakD' } }).ok, true);
    const beforePraBreak = bna._summary.nra_pra.pra.breakD;
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'nrapra_minus' } }).ok, true);
    assert.strictEqual(bna._summary.nra_pra.pra.breakD, beforePraBreak - 0.25);
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'nrapra_field', value: 'nra.blurD' } }).ok, true);
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'nrapra_blur_x' } }).ok, true);
    assert.strictEqual(bna._summary.nra_pra.nra.blurAbsent, true);
    assert.strictEqual(adapter.handleCommand(bna, { type: 'ACTION', payload: { action: 'nrapra_plus' } }).ok, false, 'X khóa Blur');
    const beforeIdx = bna._targetIndex;
    adapter.handleCommand(bna, { type: 'NEXT' });
    assert.strictEqual(bna._targetIndex, (beforeIdx + 1) % 6);
    adapter.handleCommand(bna, { type: 'PREV' });
    assert.strictEqual(bna._targetIndex, beforeIdx);

    // SAVE chặn khi chưa mở phiên; có phiên lưu thật đúng 1 lần.
    const blocked = adapter.handleCommand(bna, { type: 'SAVE' });
    assert.strictEqual(blocked.ok, false);
    assert.strictEqual(bna._saved, false);
    assert.strictEqual(events.length, 0);
    global.window = {
      __currentExam: { patientId: 'P-A2', startTime: 1000, results: [] },
      EmrBinocularNearModel: model, showGlobalToast() {}, addEventListener() {},
    };
    const saved = adapter.handleCommand(bna, { type: 'SAVE' });
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(bna._saved, true);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].detail.testId, 'binocular-near-assessment');
    assert.ok(Array.isArray(events[0].detail.binocular_near_payload.ciss.answers));
    bna.cleanup();
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origCustomEvent === undefined) delete global.CustomEvent; else global.CustomEvent = origCustomEvent;
  bna.cleanup();

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (passed !== total) process.exitCode = 1;
})();
