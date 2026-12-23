#!/usr/bin/env node
/**
 * tests/test-refraction-summary.js
 * A6 Đợt 1 — Tóm tắt Khúc xạ & Hai mắt (EMR):
 * - Parse/validate khúc xạ, PL/Plano, trục 0→180, clamp, Axis bắt buộc khi có Cyl.
 * - SE, bất đồng khúc xạ, Δ kính cũ–chủ quan (góc trục vòng 180°), PD + cảnh báo.
 * - Cover Test notation đủ tổ hợp + dấu ' gần + hiệu chỉnh; Mắt chủ đạo 5 phương pháp.
 * - Prefill từ exam.results không phá hủy, bỏ qua JCC mô phỏng.
 * - Fake-save chặn khi chưa phiên; payload EMR phẳng có đơn vị + payload cấu trúc.
 * - Report HTML escape XSS; interpret cờ ⚠️/✅.
 * - HUD trên/dưới Khuôn A, không tự nghe S, CSS .rsum-* không z-index cứng.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const model = require('../js/emr_refraction_model.js');
  assert.strictEqual(globalThis.EmrRefractionModel, model, 'UMD gắn globalThis.EmrRefractionModel');
  const mod = await import('../modules/refraction_summary.js');
  const rsum = mod.default;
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

  // ---------- 1) Khúc xạ & Validation ----------
  ok('Parse/format Sph/Cyl/Axis/Add: PL/Plano/0, clamp, 0° → 180°, bước 0.25', () => {
    assert.strictEqual(model.parseRefractionValue('PL', 'sph'), 0);
    assert.strictEqual(model.parseRefractionValue('plano', 'sph'), 0);
    assert.strictEqual(model.parseRefractionValue('0', 'sph'), 0);
    assert.strictEqual(model.parseRefractionValue('-1,50', 'sph'), -1.5);
    assert.strictEqual(model.parseRefractionValue('-1.63', 'sph'), -1.75, 'snap 0.25');
    assert.strictEqual(model.parseRefractionValue('-99', 'sph'), -25, 'clamp -25');
    assert.strictEqual(model.parseRefractionValue('99', 'sph'), 25, 'clamp +25');
    assert.strictEqual(model.parseRefractionValue('-0.50 D', 'cyl'), -0.5);
    assert.strictEqual(model.parseRefractionValue('-99', 'cyl'), -12);
    assert.strictEqual(model.parseRefractionValue('+2.00 D', 'add'), 2);
    assert.strictEqual(model.parseRefractionValue('9', 'add'), 4, 'clamp add max 4');
    assert.strictEqual(model.parseRefractionValue('', 'sph'), null);
    assert.strictEqual(model.parseRefractionValue('abc', 'sph'), null);
    assert.strictEqual(model.parseAxisValue('0'), 180, '0° quy về 180');
    assert.strictEqual(model.parseAxisValue('180°'), 180);
    assert.strictEqual(model.parseAxisValue('5'), 5);
    assert.strictEqual(model.parseAxisValue('999'), 180, 'clamp trục');
    assert.strictEqual(model.parseAxisValue('-20'), 1, 'clamp trục min 1');
    assert.strictEqual(model.parseAxisValue(''), null);
    assert.strictEqual(model.formatSignedDiopter(0.5), '+0.50 D');
    assert.strictEqual(model.formatSignedDiopter(-1.5), '-1.50 D');
    assert.strictEqual(model.formatDiopter(0), 'Plano');
    assert.strictEqual(model.formatRefractionCompact({ sph: -1.5, cyl: -0.75, axis: 180 }), '-1.50/-0.75×180');
    assert.strictEqual(model.formatRefractionCompact({ sph: null, cyl: null, axis: null }), '—');
  });

  ok('Normalize xóa Axis khi Cyl=0/null; validate bắt buộc Axis khi |Cyl| > 0', () => {
    const zeroCyl = model.normalizeEyeRefraction({ sph: -1, cyl: 0, axis: 180 });
    assert.strictEqual(zeroCyl.cyl, 0);
    assert.strictEqual(zeroCyl.axis, null, 'Cyl=0 xóa axis');
    const missingAxis = model.normalizeEyeRefraction({ sph: -1, cyl: -0.75, axis: '' });
    assert.strictEqual(missingAxis.axis, null);
    const s = model.emptyRefractionSummary();
    s.subjective.od = { sph: -1, cyl: -0.75, axis: null };
    const v = model.validateRefractionSummary(s);
    assert.strictEqual(v.valid, false);
    assert.ok(v.errors.some((e) => /trục/i.test(e)), v.errors.join('; '));
    s.subjective.od.axis = 180;
    assert.strictEqual(model.validateRefractionSummary(s).valid, true);
    const s2 = model.emptyRefractionSummary();
    s2.cover_test.far = { type: 'phoria', hDir: 'exo', hPrism: null };
    const v2 = model.validateRefractionSummary(s2);
    assert.strictEqual(v2.valid, false);
    assert.ok(v2.errors.some((e) => /lăng kính ngang/i.test(e)));
  });

  ok('SE, Anisometropia, Δ kính cũ–chủ quan và ΔAxis vòng 180°', () => {
    assert.strictEqual(model.computeSE({ sph: -1.5, cyl: -0.75 }), -1.88);
    assert.strictEqual(model.computeSE({ sph: 2, cyl: 0 }), 2);
    assert.strictEqual(model.computeSE({ sph: null, cyl: -1 }), null);
    const s = model.emptyRefractionSummary();
    s.subjective.od = { sph: -1.5, cyl: -0.75, axis: 180 };
    s.subjective.os = { sph: 0, cyl: 0, axis: null };
    const ani = model.computeAnisometropia(s);
    near(ani, 1.88, 1e-9, '|SE OD - SE OS|');
    const d = model.computeDelta(
      { sph: -1, cyl: -0.5, axis: 175 },
      { sph: -2, cyl: -1, axis: 5 }
    );
    assert.strictEqual(d.deltaSph, -1);
    assert.strictEqual(d.deltaCyl, -0.5);
    assert.strictEqual(d.deltaAxis, 10, '175° vs 5° = 10°, không phải 170°');
    const noCyl = model.computeDelta({ sph: -1, cyl: 0, axis: 180 }, { sph: -1, cyl: 0, axis: 5 });
    assert.strictEqual(noCyl.deltaAxis, null);
  });

  ok('PD hai mắt/đơn mắt + cảnh báo mềm near > far / chênh > 6 mm', () => {
    const bin = model.computePdSummary({ mode: 'binocular', far: 62, near: 60 });
    assert.strictEqual(bin.warnings.length, 0);
    assert.strictEqual(model.formatPdHud({ mode: 'binocular', far: 62, near: 60 }), '62/60 mm');
    const w1 = model.computePdSummary({ mode: 'binocular', far: 60, near: 62 });
    assert.ok(w1.warnings.some((w) => /gần lớn hơn/i.test(w)));
    const w2 = model.computePdSummary({ mode: 'binocular', far: 68, near: 60 });
    assert.ok(w2.warnings.some((w) => /> 6 mm/i.test(w)));
    const mono = model.computePdSummary({ mode: 'monocular', od: 31, os: 30.5 });
    assert.strictEqual(mono.total, 61.5);
    assert.strictEqual(model.parsePdValue('99', 'pdFar'), 80, 'clamp PD max');
    assert.strictEqual(model.parsePdValue('10', 'pdMono'), 22, 'clamp PD mono min');
  });

  // ---------- 2) Cover Test & Mắt chủ đạo ----------
  ok('Cover Test notation: Ortho, XP/EP, X(T)/E(T), XT/ET, RHT/LHT, dấu \' gần, mắt/hồi phục', () => {
    assert.strictEqual(model.formatCoverTestNotation({ type: 'ortho' }, false), 'Ortho');
    assert.strictEqual(model.formatCoverTestNotation({ type: 'not_done' }, false), 'Chưa đo');
    assert.strictEqual(model.formatCoverTestNotation({ type: 'phoria', hDir: 'exo', hPrism: 8 }, false), 'XP 8Δ');
    assert.strictEqual(model.formatCoverTestNotation({ type: 'phoria', hDir: 'eso', hPrism: 4 }, true), "EP' 4Δ");
    assert.strictEqual(model.formatCoverTestNotation({ type: 'intermittent', hDir: 'exo', hPrism: 20, eye: 'OS' }, false), 'X(T) 20Δ OS');
    assert.strictEqual(model.formatCoverTestNotation({ type: 'constant', hDir: 'eso', hPrism: 25, eye: 'OD' }, true), "ET' 25Δ OD");
    assert.strictEqual(model.formatCoverTestNotation({ type: 'phoria', vDir: 'rht', vPrism: 4 }, false), 'RHT 4Δ');
    assert.strictEqual(model.formatCoverTestNotation({ type: 'phoria', vDir: 'lht', vPrism: 3 }, true), "LHT' 3Δ");
    const summary = model.formatCoverTestSummary({
      far: { correction: 'CC', type: 'intermittent', hDir: 'exo', hPrism: 16, eye: 'OS', recovery: 'moderate' },
      near: { correction: 'CC', type: 'phoria', hDir: 'exo', hPrism: 8, recovery: 'fast' },
    });
    assert.ok(summary.includes('X(T) 16Δ OS') && summary.includes('hồi phục trung bình'));
    assert.ok(summary.includes("XP' 8Δ") && summary.includes('hồi phục nhanh'));
    assert.strictEqual(
      model.formatCoverHud({ far: { type: 'ortho' }, near: { type: 'phoria', hDir: 'exo', hPrism: 8 } }),
      "Xa Ortho · Gần XP' 8Δ"
    );
    assert.strictEqual(model.normalizeCoverTestEntry({ type: 'not_done', hDir: 'exo', hPrism: 10 }).hPrism, null);
  });

  ok('Mắt chủ đạo: OD/OS/undetermined/not_done + 5 phương pháp, Miles mặc định', () => {
    assert.strictEqual(model.emptyDominantEye().method, 'miles');
    assert.strictEqual(model.normalizeDominantEye({ eye: 'OD', method: 'dolman' }).eye, 'OD');
    assert.strictEqual(model.formatDominantEye({ eye: 'OD' }), 'OD');
    assert.strictEqual(model.formatDominantEye({ eye: 'OS' }), 'OS');
    assert.ok(/Không rõ/.test(model.formatDominantEye({ eye: 'undetermined' })));
    assert.strictEqual(model.formatDominantEye({ eye: 'not_done' }), '—');
    ['miles', 'dolman', 'sensory_plus', 'porta', 'other'].forEach((id) => {
      assert.ok(model.DOMINANT_METHODS.some((m) => m.id === id), id);
      assert.strictEqual(model.normalizeDominantEye({ method: id }).method, id);
    });
  });

  // ---------- 3) Auto Pre-fill không phá hủy ----------
  ok('Prefill trích ETDRS/Auto VA + JCC thật + FCC 40cm, bỏ qua JCC mô phỏng, không ghi đè tay', () => {
    const results = [
      {
        test_type: 'ETDRS Distance VA', timestamp: 100,
        clinical_metrics: { 'Mắt đo': 'OD', 'Thị lực LogMAR': '0.10' },
      },
      {
        test_type: 'Auto Distance VA', timestamp: 110,
        clinical_metrics: { 'OD (Mắt phải)': '0.5 (5/10)', 'OS (Mắt trái)': '0.4 (4/10)' },
      },
      {
        test_type: 'Auto Near VA', timestamp: 120,
        clinical_metrics: { 'OD (Thị lực nhìn gần mắt phải)': '0.5 (5/10)', 'OS (Thị lực nhìn gần mắt trái)': '0.4 (4/10)' },
      },
      {
        test_type: 'JCC (Jackson Cross Cylinder)', timestamp: 130, eye_tested: 'OD',
        clinical_metrics: { 'Chế độ': 'Mục tiêu JCC thật', 'Mắt': 'OD', 'Công suất trụ cuối (DC)': '-0.75 D', 'Trục trụ âm cuối': '180°' },
      },
      {
        test_type: 'JCC (Jackson Cross Cylinder)', timestamp: 135, eye_tested: 'OS',
        clinical_metrics: { 'Chế độ': 'Mô phỏng đào tạo', 'Mắt': 'OS', 'Công suất trụ cuối (DC)': '-2.00 D', 'Trục trụ âm cuối': '90°' },
      },
      {
        test_type: 'JCC (Jackson Cross Cylinder)', timestamp: 125, eye_tested: 'OS',
        clinical_metrics: { 'Chế độ': 'Mục tiêu JCC thật', 'Mắt': 'OS', 'Công suất trụ cuối (DC)': '+0.50 D', 'Trục trụ âm cuối': '5°' },
      },
      {
        test_type: 'FCC Near Cross Cylinder (40cm)', timestamp: 140,
        clinical_metrics: { 'Mắt': 'OU', 'Công suất FCC / Add (D)': 1.25 },
      },
    ];
    const prefill = model.extractPrefillFromSessionResults(results);
    assert.strictEqual(prefill.vaFar.od, '0.5 (5/10)', 'bản ghi mới nhất thắng');
    assert.strictEqual(prefill.vaFar.os, '0.4 (4/10)');
    assert.strictEqual(prefill.vaNear.od, '0.5 (5/10)');
    assert.strictEqual(prefill.subjective.od.cyl, -0.75);
    assert.strictEqual(prefill.subjective.od.axis, 180);
    assert.strictEqual(prefill.subjective.os.cyl, 0.5, 'lấy JCC thật, bỏ qua mô phỏng mới hơn');
    assert.strictEqual(prefill.subjective.os.axis, 5);
    assert.strictEqual(prefill.subjective.od.add, 1.25);
    assert.strictEqual(prefill.subjective.os.add, 1.25);

    const state = model.emptyRefractionSummary();
    state.subjective.od.vaFar = '20/20';
    state.subjective.od.sph = -1.5;
    const applied = model.applyPrefillToSummary(state, prefill);
    assert.strictEqual(applied.summary.subjective.od.vaFar, '20/20', 'không ghi đè ô đã nhập');
    assert.strictEqual(applied.summary.subjective.od.sph, -1.5);
    assert.strictEqual(applied.summary.subjective.os.vaFar, '0.4 (4/10)');
    assert.ok(applied.filledCount > 0);
  });

  // ---------- 4) EMR, Fake-save & Báo cáo ----------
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

  ok('Chưa mở phiên: _saveResult trả false, không phát EMR, giữ nguyên số liệu, toast cảnh báo', () => {
    const events = [];
    const toasts = [];
    global.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = stubDoc(events);
    global.window = { __currentExam: null, showGlobalToast(msg, type) { toasts.push([type, msg]); } };
    rsum.cleanup();
    rsum._setField('subjective.od.sph', '-1.50');
    rsum._setField('habitual.od.sph', '-1.00');
    const snap = JSON.stringify(rsum._summary);
    const saved = rsum._saveResult();
    assert.strictEqual(saved, false);
    assert.strictEqual(events.length, 0, 'không phát visionTestCompleted');
    assert.strictEqual(rsum._saved, false);
    assert.strictEqual(JSON.stringify(rsum._summary), snap, 'giữ nguyên số liệu form');
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Chưa mở phiên khám/.test(m)));
  });

  ok('Có phiên: payload đúng testId/test_type/OU + clinical_metrics phẳng giữ dấu + payload v1', () => {
    const events = [];
    global.document = stubDoc(events);
    global.window = { __currentExam: { patientId: 'P1', startTime: 1000, results: [] }, showGlobalToast() {} };
    rsum.cleanup();
    rsum._summary = model.emptyRefractionSummary();
    rsum._setField('habitual.od.sph', '-1.00');
    rsum._setField('subjective.od.sph', '-1.50');
    rsum._setField('subjective.od.cyl', '-0.75');
    rsum._setField('subjective.od.axis', '180');
    rsum._setField('subjective.os.sph', '-1.25');
    rsum._setField('subjective.os.cyl', '-0.50');
    rsum._setField('subjective.os.axis', '175');
    rsum._setField('subjective.od.vaFar', '20/20');
    rsum._setField('pd.far', '62');
    rsum._setField('pd.near', '60');
    rsum._setField('cover_test.far.type', 'ortho');
    rsum._setField('cover_test.near.type', 'phoria');
    rsum._setField('cover_test.near.hDir', 'exo');
    rsum._setField('cover_test.near.hPrism', '8');
    rsum._setField('dominant_eye.eye', 'OD');
    rsum._saved = false;
    const saved = rsum._saveResult();
    assert.strictEqual(saved, true, 'validation errors: ' + JSON.stringify(model.validateRefractionSummary(rsum._summary)));
    assert.strictEqual(events.length, 1);
    const ev = events[0];
    const d = ev.detail;
    assert.strictEqual(ev.type, 'visionTestCompleted');
    assert.strictEqual(d.testId, 'emr-refraction-summary');
    assert.strictEqual(d.test_type, 'Tóm tắt Khúc xạ & Hai mắt');
    assert.strictEqual(d.eye_tested, 'OU');
    assert.ok(Object.values(d.clinical_metrics).every((v) => typeof v !== 'object'), 'metrics phẳng');
    assert.strictEqual(d.clinical_metrics['Khúc xạ chủ quan OD'], '-1.50 D / -0.75 D × 180°');
    assert.ok(/^-1\.88 D$/.test(d.clinical_metrics['SE OD (D)']), d.clinical_metrics['SE OD (D)']);
    assert.ok(/[+-]\d+\.\d{2} D/.test(d.clinical_metrics['ΔSph OD (D)']), 'giữ dấu/đơn vị');
    assert.strictEqual(d.clinical_metrics['PD'], '62/60 mm');
    assert.ok(d.clinical_metrics['SE OD (D)'].includes('D'), 'có đơn vị tránh _sanitizeNumericMetrics ép số');
    assert.strictEqual(d.refraction_summary_payload.schemaVersion, 1);
    assert.strictEqual(d.refraction_summary_payload.subjective.od.axis, 180);
    assert.strictEqual(d.refraction_summary_payload.cover_test.near.hPrism, 8);
    assert.strictEqual(d.refraction_summary_payload.dominant_eye.eye, 'OD');
  });

  ok('Report HTML escape XSS + đủ bảng Kính cũ/Chủ quan, Cover Test, Mắt chủ đạo', () => {
    const s = model.emptyRefractionSummary();
    s.habitual.od = { sph: -1, cyl: -0.5, axis: 180 };
    s.subjective.od = { sph: -1.5, cyl: -0.75, axis: 180, vaFar: '<script>x()</script>', vaNear: 'N5" onmouseover="x' };
    s.subjective.os = { sph: 0, cyl: 0, axis: null };
    s.subjective.note = '<img src=x onerror=alert(1)>';
    s.cover_test.far = { correction: 'CC', type: 'phoria', hDir: 'exo', hPrism: 8, recovery: 'fast', note: '<b>note</b>' };
    s.cover_test.near = { correction: 'CC', type: 'ortho' };
    s.dominant_eye = { eye: 'OS', method: 'miles', note: '"><svg onload=1>' };
    const payload = model.buildRefractionEmrPayload(s);
    assert.ok(Object.values(payload.clinical_metrics).every((v) => typeof v === 'string'));
    assert.ok(payload.clinical_metrics['SE OD (D)'].startsWith('-1.88') || payload.clinical_metrics['SE OD (D)'].startsWith('-1.87'));
    const htmlModal = model.buildReportSummaryHTML(payload, false);
    const htmlPrint = model.buildReportSummaryHTML(payload, true);
    assert.ok(htmlModal.includes('emr-rsum-card') && htmlModal.includes('emr-rsum-table'));
    assert.ok(htmlPrint.includes('emr-rsum-card--print'));
    assert.ok(!/<script>x\(\)<\/script>/.test(htmlModal), 'escape script');
    assert.ok(!/<img src=x/.test(htmlModal), 'escape img');
    assert.ok(!/<svg onload/.test(htmlModal), 'escape svg');
    assert.ok(htmlModal.includes('&lt;script&gt;x()&lt;/script&gt;'));
    ['Kính đang đeo', 'Khúc xạ chủ quan', 'Cover Test', 'Mắt chủ đạo', 'PD', 'XP 8Δ'].forEach((needle) => {
      assert.ok(htmlModal.includes(needle), `report thiếu "${needle}"`);
    });
  });

  ok('interpretRefractionSummary: ✅ mặc định và ⚠️ bất đồng ≥1.50 D, đổi kính lớn, lác/phoria lớn', () => {
    const normal = model.emptyRefractionSummary();
    normal.subjective.od = { sph: -1, cyl: -0.5, axis: 180 };
    normal.subjective.os = { sph: -1, cyl: -0.5, axis: 180 };
    normal.cover_test.far = { type: 'ortho' };
    normal.cover_test.near = { type: 'phoria', hDir: 'exo', hPrism: 6 };
    const okMsg = model.interpretRefractionSummary(normal);
    assert.ok(okMsg.startsWith('✅'), okMsg);

    const aniso = model.emptyRefractionSummary();
    aniso.subjective.od = { sph: -1, cyl: 0 };
    aniso.subjective.os = { sph: 1, cyl: 0 };
    assert.ok(model.interpretRefractionSummary(aniso).includes('⚠️'));
    assert.ok(/Bất đồng khúc xạ/.test(model.interpretRefractionSummary(aniso)));

    const change = model.emptyRefractionSummary();
    change.habitual.od = { sph: -1, cyl: 0 };
    change.subjective.od = { sph: -2, cyl: 0 };
    assert.ok(/Thay đổi cầu OD/.test(model.interpretRefractionSummary(change)));

    const tropia = model.emptyRefractionSummary();
    tropia.cover_test.far = { type: 'intermittent', hDir: 'exo', hPrism: 16, eye: 'OS' };
    assert.ok(/lác hiện/i.test(model.interpretRefractionSummary(tropia)));
    const phoria = model.emptyRefractionSummary();
    phoria.cover_test.near = { type: 'phoria', hDir: 'eso', hPrism: 7 };
    assert.ok(/Eso|nội thị/i.test(model.interpretRefractionSummary(phoria)));
    const slow = model.emptyRefractionSummary();
    slow.cover_test.far = { type: 'phoria', hDir: 'exo', hPrism: 2, recovery: 'slow' };
    assert.ok(/Hồi phục chậm/.test(model.interpretRefractionSummary(slow)));
  });

  ok('Hydrate bản ghi mới nhất đúng phiên; đổi patientId/startTime reset sạch 100%', () => {
    global.document = stubDoc([]);
    const savedPayload = model.buildRefractionEmrPayload((() => {
      const s = model.emptyRefractionSummary();
      s.subjective.od = { sph: -2, cyl: -0.5, axis: 90, vaFar: '20/25' };
      s.dominant_eye = { eye: 'OS', method: 'dolman' };
      return s;
    })());
    const exam = {
      patientId: 'P-A', startTime: 2000,
      results: [
        { testId: 'emr-refraction-summary', timestamp: 1500, refraction_summary_payload: { schemaVersion: 1, habitual: {}, subjective: { od: { sph: 9 } } } },
        { testId: 'emr-refraction-summary', timestamp: 2100, refraction_summary_payload: savedPayload.refraction_summary_payload },
        { testId: 'emr-refraction-summary', timestamp: 2200, refraction_summary_payload: (() => {
          const p = model.emptyRefractionSummary(); p.subjective.od.sph = -3; return p;
        })() },
      ],
    };
    global.window = { __currentExam: exam };
    rsum.cleanup();
    rsum._syncSession();
    assert.strictEqual(rsum._summary.subjective.od.sph, -3, 'bản ghi mới nhất trong phiên');
    assert.strictEqual(rsum._summary.dominant_eye.eye, 'not_done');

    global.window.__currentExam = { patientId: 'P-B', startTime: 3000, results: [] };
    rsum._syncSession();
    const empty = model.emptyRefractionSummary();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rsum._summary)), empty, 'reset sạch giữa 2 bệnh nhân');

    global.window.__currentExam = exam;
    rsum._syncSession();
    assert.strictEqual(rsum._summary.subjective.od.sph, -3, 'hydrate lại đúng phiên cũ');
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origCustomEvent === undefined) delete global.CustomEvent; else global.CustomEvent = origCustomEvent;
  rsum.cleanup();

  // ---------- 5) HUD, phím tắt, CSS, wiring ----------
  ok('HUD trên đúng 1 hàng chỉ đọc (0 control) + 5 chip đọc nhanh', () => {
    rsum.cleanup();
    rsum._summary = model.emptyRefractionSummary();
    const top = rsum._hudTopHtml();
    ['Tóm tắt Khúc xạ (EMR)', 'Chủ quan OD', 'Chủ quan OS', 'PD', 'Cover', 'Chủ đạo', 'Chưa đo', '—'].forEach((needle) => {
      assert.ok(top.includes(needle), `HUD trên thiếu "${needle}"`);
    });
    assert.ok(!/<(button|input|select|textarea)\b/i.test(top), 'HUD trên không có phần tử thao tác');
    assert.ok(top.includes('id="rsum-hud"'));
  });

  ok('HUD dưới 2 hàng, filter/actions/save/docs/banner/hint + stage 3 khối + datalist', () => {
    rsum.cleanup();
    const bottom = rsum._hudBottomHtml();
    ['rsum-row--primary', 'rsum-row--secondary', 'rsum-filter-all', 'rsum-filter-refraction',
      'rsum-filter-cover', 'rsum-filter-dominant', '📥 Nạp từ phiên', 'Chép Kính cũ → Chủ quan',
      '↺ Đặt lại', 'vt-btn--save', 'data-vt-save-label', 'Lưu vào EMR (S)',
      'rsum-doc-link', '/docs/refraction_summary.html', 'rsum-no-session',
      'S lưu (khi không gõ ô) · Esc thoát'].forEach((needle) => {
      assert.ok(bottom.includes(needle), `HUD dưới thiếu "${needle}"`);
    });
    assert.ok(bottom.includes('id="rsum-controls"'));
    const stage = rsum._stageHtml();
    ['Khúc xạ Kính cũ vs Chủ quan', 'Cover Test Xa/Gần', 'Mắt chủ đạo',
      'rsum-va-far-list', 'rsum-va-near-list', 'Nhìn xa — 4 m', 'Nhìn gần — 40 cm',
      'data-rsum-field="habitual.od.sph"', 'data-rsum-field="subjective.os.vaFar"',
      'data-rsum-field="pd.mode"', 'data-rsum-field="cover_test.far.hPrism"',
      'data-rsum-field="dominant_eye.method"'].forEach((needle) => {
      assert.ok(stage.includes(needle), `Stage thiếu "${needle}"`);
    });
  });

  ok('ui_helpers: VT_DOCS_HREF.refractionSummary + map emr-refraction-summary', () => {
    assert.strictEqual(ui.VT_DOCS_HREF.refractionSummary, '/docs/refraction_summary.html');
    assert.strictEqual(ui.getDocsHrefForTest('emr-refraction-summary'), '/docs/refraction_summary.html');
  });

  ok('Module không tự nghe phím S; CSS .rsum-* dùng token, nút ≥44px, 0 z-index cứng', () => {
    const src = read('modules', 'refraction_summary.js');
    assert.ok(!/case\s+['"]s['"]\s*:/i.test(src), 'không tự xử lý phím S');
    assert.ok(!/key.*toLowerCase\(\)\s*===\s*['"]s['"]/i.test(src), 'không tự xử lý phím S');
    const css = read('css', 'ui_kit.css');
    const marker = css.indexOf('A6 — Tóm tắt Khúc xạ & Hai mắt');
    assert.ok(marker >= 0, 'thiếu block CSS A6');
    const block = css.slice(marker);
    assert.ok(block.includes('.rsum-shell') && block.includes('.rsum-stage') && block.includes('.rsum-row'));
    assert.ok(!/z-index\s*:\s*\d/i.test(block), 'không thêm z-index số cứng');
    assert.ok(block.includes('min-height: 44px'), 'nút chạm ≥ 44px');
    assert.ok(block.includes('@media (max-width: 600px)'), 'responsive 390×844');
    assert.ok(block.includes('font-size: 16px'), 'tránh auto-zoom iOS');
  });

  // ---------- 6) Wiring cuối Đợt 4: lối tắt, docs, Remote Zero-PHI, report/CSS ----------
  ok('Wiring Đợt 4: lối tắt Kết thúc khám + TEST_NAMES_LIST; docs 33 bài & link hướng dẫn', () => {
    const sessionMgr = read('js', 'exam_session_manager.js');
    assert.ok(/['"]Tóm tắt Khúc xạ & Hai mắt['"]/.test(sessionMgr), 'thiếu tên trong TEST_NAMES_LIST');
    assert.ok(sessionMgr.includes('📝 Tóm tắt Khúc xạ'), 'thiếu nút lối tắt trong #end-exam-modal');
    assert.ok(sessionMgr.includes('emr-refraction-summary'), 'nút lối tắt chưa trỏ emr-refraction-summary');
    const docsIndex = read('docs', 'index.html');
    assert.ok(/33 Test/.test(docsIndex) && /33 bài kiểm tra/.test(docsIndex), 'docs/index chưa cập nhật 33 bài');
    assert.ok(!/31 Test/.test(docsIndex) && !/31 bài kiểm tra/.test(docsIndex), 'docs/index còn số 31');
    assert.ok(docsIndex.includes('refraction_summary.html'), 'docs/index thiếu link refraction_summary.html');
    const docsOverview = read('docs', 'overview.html');
    assert.ok(/Khối Tóm tắt Khúc xạ/.test(docsOverview) && docsOverview.includes('refraction_summary.html'),
      'docs/overview thiếu hướng dẫn khối Tóm tắt Khúc xạ');
    const sidebar = read('docs', 'js', 'sidebar.js');
    assert.ok(sidebar.includes('2. 33 Test Nhãn khoa') && sidebar.includes('refraction_summary.html'),
      'sidebar docs chưa đủ 33 bài / link');
    const docPage = read('docs', 'refraction_summary.html');
    ['Cover Test', 'Mắt chủ đạo', 'Miles'].forEach((needle) => {
      assert.ok(docPage.includes(needle), `docs/refraction_summary thiếu "${needle}"`);
    });
  });

  ok('Remote catalog 33/33 + adapter Generic View Zero-PHI (không tên/SĐT/note, < 4096 bytes)', () => {
    assert.strictEqual(remoteCatalog.REMOTE_TEST_IDS.length, 33);
    const catalogEntry = remoteCatalog.getRemoteTest('emr-refraction-summary');
    assert.ok(catalogEntry && catalogEntry.group === 'binocular', 'catalog thiếu nhóm binocular');
    const adapter = remoteAdapters.getRemoteAdapter('emr-refraction-summary');
    assert.ok(adapter && typeof adapter.getMirrorState === 'function', 'thiếu adapter Remote');
    assert.ok(remoteAdapters.REMOTE_ADAPTER_IDS.includes('emr-refraction-summary'));

    const s = model.emptyRefractionSummary();
    s.habitual.od = { sph: -1, cyl: -0.5, axis: 180, note: 'Bệnh nhân Nguyễn Văn A' };
    s.habitual.os = { sph: -1, cyl: -0.5, axis: 175, note: 'SĐT 0912345678' };
    s.subjective.od = { sph: -1.5, cyl: -0.75, axis: 180, vaFar: '20/20', vaNear: 'N5' };
    s.subjective.os = { sph: -1.25, cyl: -0.5, axis: 175, vaFar: '20/25', vaNear: 'N6' };
    s.subjective.note = 'Tên bệnh nhân: Trần Thị B — 0987654321';
    s.pd = { mode: 'binocular', far: 62, near: 60, od: null, os: null };
    s.cover_test.far = { correction: 'CC', type: 'ortho', hDir: 'none', hPrism: null, vDir: 'none', vPrism: null, eye: 'OD', recovery: 'fast', note: 'ghi chú tên riêng' };
    s.cover_test.near = { correction: 'CC', type: 'phoria', hDir: 'exo', hPrism: 8, vDir: 'none', vPrism: null, eye: 'OD', recovery: 'fast', note: '0912345678' };
    s.dominant_eye = { eye: 'OS', method: 'miles', note: 'Nguyễn Văn A' };
    const fakeMod = {
      id: 'emr-refraction-summary',
      label: 'Tóm tắt Khúc xạ (EMR)',
      _summary: s,
      _saved: false,
      _remoteCoverTarget: 'near',
      _remoteEye: 'OS',
      _getSummary() { return this._summary; },
    };
    const rawMirror = adapter.getMirrorState(fakeMod);
    const mirror = remoteProtocol.sanitizeMirror(rawMirror);
    const json = JSON.stringify(mirror);
    assert.strictEqual(mirror.view, 'generic');
    assert.strictEqual(mirror.testId, 'emr-refraction-summary');
    assert.ok(Array.isArray(mirror.metrics) && mirror.metrics.length >= 8);
    const metricKeys = mirror.metrics.map((m) => m.k);
    ['Chủ quan OD', 'Chủ quan OS', 'Kính cũ OD', 'Kính cũ OS', 'PD', 'Cover Xa', 'Cover Gần', 'Mắt chủ đạo']
      .forEach((k) => assert.ok(metricKeys.includes(k), `mirror thiếu metric "${k}"`));
    assert.deepStrictEqual(mirror.eyes, ['OD', 'OS']);
    assert.deepStrictEqual(mirror.choices.map((c) => c.id), ['OD', 'OS', 'undetermined']);
    const actionNames = mirror.actions.map((a) => a.name);
    ['prefill_session', 'copy_habitual', 'cover_target_far', 'cover_target_near', 'cover_ortho',
      'cover_xp', 'cover_ep', 'cover_xt', 'cover_et', 'cover_prism_minus', 'cover_prism_plus']
      .forEach((name) => assert.ok(actionNames.includes(name), `mirror thiếu action "${name}"`));
    assert.strictEqual(mirror.save.supported, true);
    ['Nguyễn', 'Trần Thị', '0912345678', '0987654321', 'patientId', 'patientName', 'SĐT', 'ghi chú tên riêng']
      .forEach((needle) => assert.ok(!json.includes(needle), `mirror rò PHI/ghi chú: ${needle}`));
    assert.strictEqual(Object.prototype.hasOwnProperty.call(mirror, 'refraction_summary_payload'), false,
      'mirror không mang payload có ghi chú tự do');
    assert.ok(Buffer.byteLength(json, 'utf8') < 4096, 'mirror vượt 4096 bytes');
  });

  ok('Wiring báo cáo/nhận định/CSV + CSS .emr-rsum-* không z-index cứng, có @media print & 600px', () => {
    const report = read('js', 'clinical_report.js');
    assert.ok(report.includes('emr-rsum-card') && report.includes('buildReportSummaryHTML') &&
      report.includes('_isRefractionSummary'));
    assert.ok(read('js', 'clinical_interpretation.js').includes('interpretRefractionSummary'));
    assert.ok(read('js', 'emr_history_viewer.js').includes("typeof metricValue === 'object'"));
    const css = read('css', 'exam_session.css');
    const marker = css.indexOf('A6 — KHỐI TÓM TẮT KHÚC XẠ');
    assert.ok(marker >= 0, 'thiếu block CSS A6 trong exam_session.css');
    const block = css.slice(marker);
    assert.ok(block.includes('.emr-rsum-card') && block.includes('.emr-rsum-table') &&
      block.includes('.emr-rsum-card--print') && block.includes('@media print') &&
      block.includes('@media (max-width: 600px)'));
    assert.ok(!/z-index\s*:\s*\d/i.test(block), 'CSS .emr-rsum-* thêm z-index số cứng');
    const printHtml = model.buildReportSummaryHTML((() => {
      const s2 = model.emptyRefractionSummary();
      s2.subjective.od = { sph: -1, cyl: -0.5, axis: 180 };
      return s2;
    })(), true);
    assert.ok(printHtml.includes('emr-rsum-card--print') && printHtml.includes('emr-rsum-table'));
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (passed !== total) process.exitCode = 1;
})();
