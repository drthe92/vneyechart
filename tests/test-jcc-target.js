#!/usr/bin/env node
/**
 * tests/test-jcc-target.js
 * A1.2 — JCC mục tiêu thật (Dot Cluster / Honeycomb / Sloan O):
 * - Hình học đúng tỷ lệ theo getOptotypeSize (d, 1 MAR = d/5).
 * - Nhắc bù cầu SE khi đổi tích lũy ±0.50 D trụ.
 * - Mặc định Mục tiêu thật, giữ chế độ Mô phỏng; lưu EMR thật & chặn fake-save.
 * - Wiring main/EMR/nhận định/Remote/docs.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const cal = await import('../js/calibration.js');
  const mod = await import('../modules/astigmatism_jcc.js');
  const { SLOAN } = await import('../modules/optotype_paths.js');
  const jcc = mod.default;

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
  const calib = { distanceM: 4, ppi: 96 };
  const dAt = (logmar) => cal.getOptotypeSize(logmar, calib);

  // ---------- 1) Hình học mục tiêu ----------
  ok('Dot Cluster: 19 chấm tròn đen, kích thước & khoảng cách theo d', () => {
    const d = dAt(0.3);
    const built = mod.buildJccTargetSvg({ targetType: 'dots', logmar: 0.3, calib });
    near(built.d, d, 1e-9, 'd');
    const svg = built.svg;
    const width = Number((svg.match(/(?:^|\s)width="([\d.]+)"/) || [])[1]);
    const height = Number((svg.match(/(?:^|\s)height="([\d.]+)"/) || [])[1]);
    assert.ok(width >= d * 4, 'khung SVG chứa đủ cụm 19 chấm');
    assert.strictEqual(width, height, 'khung vuông tuyệt đối');
    const circles = [...svg.matchAll(/<circle cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.]+)" fill="#000000"/g)];
    assert.strictEqual(circles.length, 19, 'đúng 19 chấm tròn');
    const cx = width / 2;
    const cy = height / 2;
    const spacing = 0.95 * d;
    const dotR = 0.175 * d;
    const radii = circles.map((m) => {
      const x = Number(m[1]);
      const y = Number(m[2]);
      near(Number(m[3]), dotR, 0.02, 'bán kính chấm = 0.175d');
      return Math.hypot(x - cx, y - cy);
    });
    const centerCount = radii.filter((r) => r < 0.05).length;
    const ring1 = radii.filter((r) => Math.abs(r - spacing) < 0.05).length;
    const ring2 = radii.filter((r) => Math.abs(r - 2 * spacing) < 0.05).length;
    const mid = radii.filter((r) => Math.abs(r - Math.sqrt(3) * spacing) < 0.05).length;
    assert.strictEqual(centerCount, 1, '1 chấm tâm');
    assert.strictEqual(ring1, 6, '6 chấm vòng trong');
    assert.strictEqual(ring2 + mid, 12, '12 chấm vòng ngoài lục giác');
    assert.strictEqual(mid, 6, '6 chấm giữa cạnh vòng ngoài');
  });

  ok('Honeycomb: 7 lục giác đều, đường kính ngoại tiếp 1.2d, nét = d/5', () => {
    const d = dAt(0.3);
    const built = mod.buildJccTargetSvg({ targetType: 'honeycomb', logmar: 0.3, calib });
    assert.strictEqual(built.d, d);
    const svg = built.svg;
    const width = Number((svg.match(/(?:^|\s)width="([\d.]+)"/) || [])[1]);
    const polys = [...svg.matchAll(/<polygon points="([^"]+)" fill="none" stroke="#000000" stroke-width="([\d.]+)"/g)];
    assert.strictEqual(polys.length, 7, '1 tâm + 6 bao quanh');
    const R = 0.6 * d; // đường kính ngoại tiếp 1.2d
    const strokeExpect = d / 5;
    const centers = [];
    polys.forEach((p) => {
      const sw = Number(p[2]);
      near(sw, strokeExpect, 0.02, 'stroke-width = d/5 (1 MAR)');
      const pts = p[1].trim().split(/\s+/).map((pair) => pair.split(',').map(Number));
      assert.strictEqual(pts.length, 6, 'lục giác 6 đỉnh');
      const cx = pts.reduce((s, q) => s + q[0], 0) / 6;
      const cy = pts.reduce((s, q) => s + q[1], 0) / 6;
      pts.forEach((q) => near(Math.hypot(q[0] - cx, q[1] - cy), R, 0.03, 'ngoại tiếp bán kính = 0.6d'));
      for (let i = 0; i < 6; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % 6];
        near(Math.hypot(a[0] - b[0], a[1] - b[1]), R, 0.03, 'cạnh lục giác đều = R');
      }
      centers.push([cx, cy]);
    });
    const center = centers[0];
    near(center[0], width / 2, 0.03, 'tâm lưới giữa khung');
    near(center[1], width / 2, 0.03, 'tâm lưới giữa khung dọc');
    const neighborExpected = Math.sqrt(3) * R;
    for (let i = 1; i < 7; i++) {
      near(Math.hypot(centers[i][0] - center[0], centers[i][1] - center[1]), neighborExpected, 0.03, 'khoảng tâm–tâm kề');
    }
  });

  ok('Chữ O Sloan: đúng path Sloan thật, cỡ = d theo getOptotypeSize', () => {
    const built = mod.buildJccTargetSvg({ targetType: 'sloanO', logmar: 0.3, calib });
    const d = dAt(0.3);
    near(built.d, d, 1e-9, 'd chữ O');
    assert.ok(built.svg.includes(SLOAN.O), 'phải dùng path Sloan O thật');
    const w = Number((built.svg.match(/(?:^|\s)width="([\d.]+)"/) || [])[1]);
    near(w, d, 0.02, 'width = d');
    assert.ok(built.svg.includes('viewBox="0 0 5 5"'), 'giữ viewBox Sloan 5×5');
  });

  ok('Tỷ lệ cỡ theo 3 mức LogMAR: 20/50 > 20/40 > 20/30 và khớp getOptotypeSize', () => {
    const sizes = [0.4, 0.3, 0.2].map((lm) => mod.buildJccTargetSvg({ targetType: 'dots', logmar: lm, calib }).d);
    assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2], 'LogMAR nhỏ → mục tiêu nhỏ hơn');
    near(sizes[1], dAt(0.3), 1e-9, '20/40');
    near(sizes[0] / sizes[2], dAt(0.4) / dAt(0.2), 1e-9, 'tỷ lệ chuẩn');
  });

  // ---------- 2) SE note ----------
  ok('Nhắc bù cầu SE: -0.50 DC → +0.25 DS; chưa tới ngưỡng thì trống', () => {
    assert.strictEqual(mod.computeJccSeNote(-0.5), '');
    assert.strictEqual(mod.computeJccSeNote(-0.75), '');
    const note = mod.computeJccSeNote(-1.0);
    assert.ok(/-0\.50 DC/.test(note), `thiếu mức đổi: ${note}`);
    assert.ok(/\+0\.25 DS/.test(note), `thiếu bù cầu: ${note}`);
    const up = mod.computeJccSeNote(0.0);
    assert.ok(/\+0\.50 DC/.test(up) && /-0\.25 DS/.test(up), `chiều ngược: ${up}`);
  });

  // ---------- 3) Trạng thái module & thao tác ----------
  ok('Mặc định Mục tiêu thật / Dot Cluster / 20/40 / OD / trục 90° / trụ -0.50 D', () => {
    jcc.cleanup();
    assert.strictEqual(jcc.id, 'jcc-simulation');
    assert.strictEqual(jcc._mode, 'real');
    assert.strictEqual(jcc._targetType, 'dots');
    assert.strictEqual(jcc._logmar, 0.3);
    assert.strictEqual(jcc._selectedEye, 'OD');
    assert.strictEqual(jcc._axis, 90);
    assert.strictEqual(jcc._cylPower, -0.5);
    assert.strictEqual(jcc._step, 'axis');
  });

  ok('Đổi mục tiêu/cỡ/trục/trụ/bước/mắt/chế độ cập nhật đúng state', () => {
    jcc._setTargetType('honeycomb');
    jcc._setLogmar(0.4);
    jcc._setStep('power');
    jcc._setEye('OS');
    jcc._nudgeAxis(5);
    jcc._nudgeCyl(-0.25);
    assert.strictEqual(jcc._targetType, 'honeycomb');
    assert.strictEqual(jcc._logmar, 0.4);
    assert.strictEqual(jcc._step, 'power');
    assert.strictEqual(jcc._selectedEye, 'OS');
    assert.strictEqual(jcc._axis, 95);
    assert.strictEqual(jcc._cylPower, -0.75);
    jcc._nudgeCyl(-0.25);
    assert.ok(/\+0\.25 DS/.test(jcc._seNote()), 'tích lũy -0.50 D phải hiện nhắc SE');
    jcc._setMode('sim');
    assert.strictEqual(jcc._mode, 'sim');
    jcc._toggleLens();
    assert.strictEqual(jcc._isOption2, true);
    jcc._nudgeBlur(0.5);
    assert.strictEqual(jcc._blurPower, 2.5);
    jcc._setMode('real');
  });

  // ---------- 4) EMR thật & chặn fake-save ----------
  const origWindow = global.window;
  const origDocument = global.document;
  const origCustomEvent = global.CustomEvent;

  ok('Chưa mở phiên: Lưu không phát EMR, giữ nguyên số đo, toast cảnh báo', () => {
    const events = [];
    const toasts = [];
    global.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = {
      dispatchEvent(e) { events.push(e); return true; },
      getElementById() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
    };
    global.window = {
      __currentExam: null,
      __calibrator: { distanceM: 4.2, ppi: 96 },
      showGlobalToast(msg, type) { toasts.push([type, msg]); },
    };
    jcc._mode = 'real';
    jcc._targetType = 'honeycomb';
    jcc._logmar = 0.3;
    jcc._axis = 95;
    jcc._cylPower = -1.0;
    jcc._selectedEye = 'OD';
    const snapshot = JSON.stringify([jcc._axis, jcc._cylPower, jcc._targetType, jcc._logmar]);
    const saved = jcc._saveResult();
    assert.strictEqual(saved, false);
    assert.strictEqual(events.length, 0, 'không được phát visionTestCompleted');
    assert.strictEqual(jcc._saved, false);
    assert.strictEqual(JSON.stringify([jcc._axis, jcc._cylPower, jcc._targetType, jcc._logmar]), snapshot);
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Chưa mở phiên khám/.test(m)));
  });

  ok('Có phiên: lưu đúng payload EMR thật (mode, mục tiêu, cỡ, cự ly, trục/trụ, SE)', () => {
    const events = [];
    global.document = {
      dispatchEvent(e) { events.push(e); return true; },
      getElementById() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
    };
    global.window = {
      __currentExam: { patientId: 'TEST' },
      __calibrator: { distanceM: 4.2, ppi: 96 },
      showGlobalToast() {},
    };
    const saved = jcc._saveResult();
    assert.strictEqual(saved, true);
    assert.strictEqual(events.length, 1);
    const d = events[0].detail;
    assert.strictEqual(events[0].type, 'visionTestCompleted');
    assert.strictEqual(d.testId, 'jcc-simulation');
    assert.strictEqual(d.test_type, 'JCC (Jackson Cross Cylinder)');
    assert.strictEqual(d.eye_tested, 'OD');
    assert.strictEqual(d.clinical_metrics['Chế độ'], 'Mục tiêu JCC thật');
    assert.strictEqual(d.clinical_metrics['Mắt'], 'OD');
    assert.strictEqual(d.clinical_metrics['Mục tiêu'], 'Tổ ong (Honeycomb)');
    assert.strictEqual(d.clinical_metrics['Cỡ thị tiêu'], '20/40');
    assert.strictEqual(d.clinical_metrics['Khoảng cách (m)'], 4.2);
    assert.strictEqual(d.clinical_metrics['Trục trụ âm cuối'], '95°');
    assert.strictEqual(d.clinical_metrics['Công suất trụ cuối (DC)'], '-1.00 D');
    assert.ok(/-0\.50 DC/.test(d.clinical_metrics['Nhắc bù cầu SE']));
    assert.ok(/\+0\.25 DS/.test(d.clinical_metrics['Nhắc bù cầu SE']));
    assert.strictEqual(jcc._saved, true);
  });

  ok('Chế độ Mô phỏng vẫn lưu được với nhãn "Mô phỏng đào tạo"', () => {
    const events = [];
    global.document = {
      dispatchEvent(e) { events.push(e); return true; },
      getElementById() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
    };
    jcc._mode = 'sim';
    jcc._saved = false;
    const saved = jcc._saveResult();
    assert.strictEqual(saved, true);
    assert.strictEqual(events[0].detail.clinical_metrics['Chế độ'], 'Mô phỏng đào tạo');
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origCustomEvent === undefined) delete global.CustomEvent; else global.CustomEvent = origCustomEvent;

  // ---------- 5) Wiring ----------
  ok('main.js: jcc-simulation có trong DISTANCE_INDICATOR_IDS', () => {
    const src = read('js', 'main.js');
    const block = src.match(/const DISTANCE_INDICATOR_IDS = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(block, 'không tìm thấy DISTANCE_INDICATOR_IDS');
    assert.ok(block[1].includes("'jcc-simulation'"), 'thiếu jcc-simulation');
  });

  ok('EMR builder & nhận định lâm sàng có nhánh JCC', () => {
    const emr = read('js', 'emr_record_builder.js');
    const diagBlock = emr.match(/const B7_DIAGNOSTIC_TYPE_TARGETS = \{([\s\S]*?)\};/);
    assert.ok(diagBlock, 'thiếu B7_DIAGNOSTIC_TYPE_TARGETS');
    assert.ok(/'JCC \(Jackson Cross Cylinder\)': \{ test_id: 'jcc-simulation'/.test(diagBlock[1]),
      'B7_DIAGNOSTIC_TYPE_TARGETS thiếu JCC');
    const ci = read('js', 'clinical_interpretation.js');
    assert.ok(/jcc\|jackson cross/.test(ci), 'clinical_interpretation thiếu nhánh JCC');
    assert.ok(/trục trụ âm cuối/i.test(ci) && /nhắc bù cầu se/i.test(ci), 'nhận định JCC thiếu trục/SE');
  });

  ok('Remote adapter JCC có 2 chế độ + toggle_mirror, không sửa remote_host/protocol', () => {
    const src = read('js', 'remote_adapters.js');
    const start = src.indexOf('const jccAdapter = {');
    const end = src.indexOf('//  6) dynamic-vergence', start);
    assert.ok(start > 0 && end > start, 'không tìm thấy jccAdapter');
    const block = src.slice(start, end);
    ['toggle_mirror', 'set_mode', 'set_target', 'set_logmar', 'set_step', 'axis_plus', 'cyl_plus', 'SHUFFLE', "'Gương'"].forEach((needle) => {
      assert.ok(block.includes(needle), `jccAdapter thiếu ${needle}`);
    });
    assert.ok(/mod\._mode === 'sim'/.test(block), 'adapter phải phân biệt chế độ');
  });

  ok('Module không tự gắn phím S; docs JCC mô tả mục tiêu thật + quy tắc SE', () => {
    const src = read('modules', 'astigmatism_jcc.js');
    assert.ok(!/case\s+'s'\s*:/i.test(src), 'không được tự xử lý phím S');
    assert.ok(!/key.*toLowerCase\(\)\s*===\s*'s'/.test(src), 'không được tự xử lý phím S');
    const doc = read('docs', 'jcc_simulation.html');
    ['Dot Cluster', 'Honeycomb', 'Sloan O', '0,50 D', '0,25 DS', 'Mô phỏng', 'Khẩu lệnh'].forEach((needle) => {
      assert.ok(doc.includes(needle), `docs thiếu "${needle}"`);
    });
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (passed !== total) process.exitCode = 1;
})();
