#!/usr/bin/env node
/**
 * tests/test-binocular-balance.js
 * A1.4 — Cân bằng cầu hai mắt (binocular-balance):
 * - 3 phương pháp (Lăng kính / Luân phiên / Anaglyph dự phòng) + màu multiply.
 * - Sloan SVG chuẩn cỡ getOptotypeSize(logmar, calib), đủ 5 chữ/hàng.
 * - Tính bù cầu OD/OS theo bước 0.25 D, gợi ý lâm sàng theo phản hồi.
 * - Lưu EMR thật, chặn fake-save; không tự gắn phím S.
 * - Wiring ui_helpers/docs/CSS Khuôn A dọc.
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
  const mod = await import('../modules/binocular_balance.js');
  const { SLOAN } = await import('../modules/optotype_paths.js');
  const ui = await import('../js/ui_helpers.js');
  const bbal = mod.default;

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

  // ---------- 1) Sloan SVG & cỡ theo getOptotypeSize ----------
  ok('Hàng 5 chữ Sloan SVG: đủ 5 glyph thật, width/height = d theo getOptotypeSize', () => {
    const d = dAt(0.3);
    const built = mod.buildSloanRowSvg({ letters: ['H', 'V', 'Z', 'D', 'S'], logmar: 0.3, calib });
    near(built.d, d, 1e-9, 'd = getOptotypeSize(20/40)');
    assert.strictEqual(built.letters.length, 5);
    const width = Number((built.svg.match(/(?:^|\s)width="([\d.]+)"/) || [])[1]);
    const height = Number((built.svg.match(/(?:^|\s)height="([\d.]+)"/) || [])[1]);
    near(height, d, 0.02, 'height = d');
    near(width, 7 * d, 0.05, 'width = 5d + 4×0.5d gap');
    const glyphs = [...built.svg.matchAll(/<g class="bbal-glyph" data-letter="([A-Z])"/g)];
    assert.strictEqual(glyphs.length, 5, 'đúng 5 glyph');
    assert.deepStrictEqual(glyphs.map((m) => m[1]), ['H', 'V', 'Z', 'D', 'S']);
    assert.ok(built.svg.includes(SLOAN.H), 'dùng path Sloan H thật');
    assert.ok(built.svg.includes(SLOAN.S), 'dùng path Sloan S thật');
    assert.ok(built.svg.includes(`data-optotype-px="${Math.round(d * 100) / 100}"`));
  });

  ok('3 mức cỡ 20/40 > 20/30 > 20/25 khớp getOptotypeSize; mặc định 20/30', () => {
    const sizes = [0.3, 0.2, 0.1].map((lm) => mod.getBbalOptotypeSize(lm, calib));
    assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2]);
    near(sizes[1], dAt(0.2), 1e-9, '20/30');
    assert.strictEqual(mod.getBbalLogmarLevel('20/40').logmar, 0.3);
    assert.strictEqual(mod.getBbalLogmarLevel('20/30').logmar, 0.2);
    assert.strictEqual(mod.getBbalLogmarLevel('20/25').logmar, 0.1);
    assert.strictEqual(mod.getBbalLogmarLevel(999).label, '20/30');
  });

  // ---------- 2) 3 phương pháp & Anaglyph ----------
  ok('Phương pháp mặc định Lăng kính; stage 1 hàng Sloan đen', () => {
    bbal.cleanup();
    assert.strictEqual(bbal.id, 'binocular-balance');
    assert.strictEqual(bbal._method, 'prism');
    assert.strictEqual(bbal._logmar, 0.2);
    assert.strictEqual(bbal._response, null);
    assert.strictEqual(bbal._deltaOd, 0);
    assert.strictEqual(bbal._deltaOs, 0);
    const built = mod.buildBbalStageSvg({ method: 'prism', logmar: 0.2, calib });
    assert.strictEqual(built.method, 'prism');
    assert.strictEqual(built.rows.length, 1);
    assert.strictEqual(built.rows[0].color, '#000000');
    assert.strictEqual(built.rows[0].multiply, false);
    assert.strictEqual((built.svg.match(/<svg\b/g) || []).length, 1);
    assert.ok(mod.getBbalMethodInfo('prism').note.includes('3Δ BU (OD)'));
    assert.ok(mod.getBbalMethodInfo('prism').note.includes('3Δ BD (OS)'));
    assert.ok(mod.getBbalMethodInfo('prism').note.includes('+0.75 D'));
  });

  ok('Luân phiên / Humphriss: 1 hàng Sloan, đảo chữ Space', () => {
    const built = mod.buildBbalStageSvg({ method: 'alternate', logmar: 0.2, calib });
    assert.strictEqual(built.method, 'alternate');
    assert.strictEqual(built.rows.length, 1);
    assert.strictEqual(built.rows[0].color, '#000000');
    assert.ok(/Humphriss/i.test(mod.getBbalMethodInfo('alternate').fullLabel));
    bbal.cleanup();
    bbal._setLetters(['H', 'V', 'Z', 'D', 'S']);
    const e = { key: ' ', target: {}, preventDefault() {}, stopImmediatePropagation() {} };
    const before = bbal._letters.join('');
    bbal._onKeydown(e);
    assert.strictEqual(bbal._letters.length, 5, 'vẫn đủ 5 chữ sau Space');
    assert.ok(bbal._letters.every((ch) => mod.BBAL_SLOAN_KEYS.includes(ch)));
    // Có thể trùng ngẫu nhiên; chỉ khẳng định vẫn là hoán vị của 10 ký tự Sloan.
    assert.ok(before.length === 5);
  });

  ok('Anaglyph dự phòng: 2 hàng đỏ/lục lam, multiply, đọc window.__anaglyphColors', () => {
    const origWindow = global.window;
    global.window = { __anaglyphColors: { red: '#E00000', cyan: '#00C8C8' } };
    try {
      const colors = mod.getBbalAnaglyphColors();
      assert.strictEqual(colors.red, '#E00000');
      assert.strictEqual(colors.cyan, '#00C8C8');
      const built = mod.buildBbalStageSvg({ method: 'anaglyph', logmar: 0.2, calib });
      assert.strictEqual(built.method, 'anaglyph');
      assert.strictEqual(built.rows.length, 2, '2 hàng trên–dưới');
      const [top, bottom] = built.rows;
      assert.strictEqual(top.row, 'top');
      assert.strictEqual(top.eye, 'OS');
      assert.strictEqual(top.color, '#E00000');
      assert.strictEqual(bottom.row, 'bottom');
      assert.strictEqual(bottom.eye, 'OD');
      assert.strictEqual(bottom.color, '#00C8C8');
      assert.ok(top.svg.includes('#E00000') && !top.svg.includes('#000000'), 'hàng trên nhuộm đỏ');
      assert.ok(bottom.svg.includes('#00C8C8') && !bottom.svg.includes('#000000'), 'hàng dưới nhuộm lục lam');
      assert.ok(top.multiply && bottom.multiply);
      assert.ok(/mix-blend-mode:\s*multiply/.test(top.svg));
      assert.ok(/mix-blend-mode:\s*multiply/.test(bottom.svg));
      assert.ok(built.svg.includes('2.5') || built.svg.includes('gap:'), 'khoảng cách hàng 2.5 × H');
      assert.ok(/lệch ±0\.25 D/i.test(mod.getBbalMethodInfo('anaglyph').note));
    } finally {
      if (origWindow === undefined) delete global.window; else global.window = origWindow;
    }
    // Fallback màu chuẩn khi chưa hiệu chuẩn anaglyph.
    const origWindow2 = global.window;
    delete global.window;
    try {
      assert.deepStrictEqual(mod.getBbalAnaglyphColors(), { red: '#FF4D4D', cyan: '#4DFFFF' });
    } finally {
      if (origWindow2 !== undefined) global.window = origWindow2;
    }
  });

  ok('Module dùng loadOptotype("sloan", ch) đúng tài sản Sloan thật', () => {
    const src = read('modules', 'binocular_balance.js');
    assert.ok(/loadOptotype\('sloan'/.test(src), 'phải tải Sloan qua loadOptotype');
    assert.ok(/from '\.\/drthe_optotype_loader\.js'/.test(src));
    assert.ok(/from '\.\/optotype_paths\.js'/.test(src));
  });

  // ---------- 3) Phản hồi & bù cầu ----------
  ok('3 phản hồi OD/equal/OS + nhãn kết quả + gợi ý lâm sàng', () => {
    assert.strictEqual(mod.getBbalResponseInfo('od').label, 'Mắt phải (OD) rõ hơn');
    assert.strictEqual(mod.getBbalResponseInfo('equal').label, 'Hai mắt rõ bằng nhau');
    assert.strictEqual(mod.getBbalResponseInfo('os').label, 'Mắt trái (OS) rõ hơn');
    assert.ok(/OD rõ hơn/.test(mod.getBbalClinicalHint('od')) && /\+0\.25 D/.test(mod.getBbalClinicalHint('od')));
    assert.ok(/OS rõ hơn/.test(mod.getBbalClinicalHint('os')) && /\+0\.25 D/.test(mod.getBbalClinicalHint('os')));
    assert.ok(/cân bằng cầu hai mắt/i.test(mod.getBbalClinicalHint('equal')));
    assert.ok(/Chọn phản hồi/.test(mod.getBbalClinicalHint(null)));
  });

  ok('Đổi phương pháp/cỡ/phản hồi/bù cầu OD/OS; clamp ±3.00 D; đảo chữ', () => {
    bbal.cleanup();
    bbal._setMethod('anaglyph');
    assert.strictEqual(bbal._method, 'anaglyph');
    bbal._setMethod('alternate');
    assert.strictEqual(bbal._method, 'alternate');
    bbal._setLogmar('20/40');
    assert.strictEqual(bbal._logmar, 0.3);
    bbal._setResponse('od');
    assert.strictEqual(bbal._response, 'od');
    bbal._setResponse('os');
    assert.strictEqual(bbal._response, 'os');
    bbal._setResponse('equal');
    assert.strictEqual(bbal._response, 'equal');
    bbal._nudgeOd(0.25);
    bbal._nudgeOd(0.25);
    bbal._nudgeOs(-0.25);
    near(bbal._deltaOd, 0.5, 1e-9, 'OD +0.50 D');
    near(bbal._deltaOs, -0.25, 1e-9, 'OS -0.25 D');
    assert.strictEqual(mod.formatSignedDiopter(bbal._deltaOd), '+0.50 D');
    assert.strictEqual(mod.formatSignedDiopter(bbal._deltaOs), '-0.25 D');
    bbal._nudgeOs(1);
    bbal._resetDelta('OD');
    near(bbal._deltaOd, 0, 1e-9, 'reset OD');
    near(bbal._deltaOs, 0.75, 1e-9, 'OS +0.75 D');
    bbal._setDeltaOd(99);
    assert.strictEqual(bbal._deltaOd, 3, 'clamp +3.00 D');
    bbal._setDeltaOs(-99);
    assert.strictEqual(bbal._deltaOs, -3, 'clamp -3.00 D');
    const before = bbal._letters.join('');
    bbal._shuffleLetters();
    assert.strictEqual(bbal._letters.length, 5);
    assert.ok(before.length === 5);
    bbal._setMethod('prism');
    bbal._setLogmar(0.2);
    bbal._setResponse(null);
    bbal._resetDelta('OD');
    bbal._resetDelta('OS');
    bbal.cleanup();
  });

  // ---------- 4) EMR thật & chặn fake-save ----------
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

  ok('Chưa mở phiên: Lưu không phát EMR, giữ nguyên số đo, toast cảnh báo', () => {
    const events = [];
    const toasts = [];
    global.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; }
    };
    global.document = stubDoc(events);
    global.window = {
      __currentExam: null,
      __calibrator: { distanceM: 4.2, ppi: 96 },
      showGlobalToast(msg, type) { toasts.push([type, msg]); },
    };
    bbal.cleanup();
    bbal._setMethod('anaglyph');
    bbal._setResponse('os');
    bbal._setDeltaOd(0.5);
    bbal._setDeltaOs(-0.25);
    const snapshot = JSON.stringify([bbal._method, bbal._response, bbal._deltaOd, bbal._deltaOs]);
    const saved = bbal._saveResult();
    assert.strictEqual(saved, false);
    assert.strictEqual(events.length, 0, 'không phát visionTestCompleted');
    assert.strictEqual(bbal._saved, false);
    assert.strictEqual(JSON.stringify([bbal._method, bbal._response, bbal._deltaOd, bbal._deltaOs]), snapshot);
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Chưa mở phiên khám/.test(m)));
  });

  ok('Có phiên: lưu đúng payload EMR thật (OU, phương pháp, cỡ, kết quả, OD/OS, gợi ý)', () => {
    const events = [];
    global.document = stubDoc(events);
    global.window = {
      __currentExam: { patientId: 'TEST' },
      __calibrator: { distanceM: 4.2, ppi: 96 },
      showGlobalToast() {},
    };
    bbal._saved = false;
    const saved = bbal._saveResult();
    assert.strictEqual(saved, true);
    assert.strictEqual(events.length, 1);
    const ev = events[0];
    const d = ev.detail;
    assert.strictEqual(ev.type, 'visionTestCompleted');
    assert.strictEqual(d.testId, 'binocular-balance');
    assert.strictEqual(d.test_type, 'Binocular Spherical Balance');
    assert.strictEqual(d.eye_tested, 'OU');
    assert.ok(/Anaglyph/i.test(d.clinical_metrics['Phương pháp']));
    assert.strictEqual(d.clinical_metrics['Cỡ thị tiêu'], '20/30');
    assert.strictEqual(d.clinical_metrics['Khoảng cách (m)'], 4.2);
    assert.strictEqual(d.clinical_metrics['Kết quả'], 'Mắt trái (OS) rõ hơn');
    assert.strictEqual(d.clinical_metrics['Chỉnh cầu OD (D)'], '+0.50 D');
    assert.strictEqual(d.clinical_metrics['Chỉnh cầu OS (D)'], '-0.25 D');
    assert.ok(/OS rõ hơn/.test(d.clinical_metrics['Gợi ý lâm sàng']));
    assert.strictEqual(bbal._saved, true);
  });

  ok('Phản hồi Bằng nhau: kết quả + gợi ý đã cân bằng', () => {
    const events = [];
    global.document = stubDoc(events);
    bbal._setMethod('prism');
    bbal._setResponse('equal');
    bbal._setDeltaOd(0);
    bbal._setDeltaOs(0);
    bbal._saved = false;
    assert.strictEqual(bbal._saveResult(), true);
    const m = events[0].detail.clinical_metrics;
    assert.strictEqual(m['Phương pháp'], 'Phân tách lăng kính (Prism-Dissociated)');
    assert.strictEqual(m['Kết quả'], 'Hai mắt rõ bằng nhau');
    assert.ok(/cân bằng cầu hai mắt/i.test(m['Gợi ý lâm sàng']));
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origCustomEvent === undefined) delete global.CustomEvent; else global.CustomEvent = origCustomEvent;
  bbal.cleanup();

  // ---------- 5) Wiring HUD / docs / CSS / phím ----------
  ok('ui_helpers: VT_DOCS_HREF.binocularBalance + map binocular-balance; docs tồn tại', () => {
    assert.strictEqual(ui.VT_DOCS_HREF.binocularBalance, '/docs/binocular_balance.html');
    assert.strictEqual(ui.getDocsHrefForTest('binocular-balance'), '/docs/binocular_balance.html');
    const doc = read('docs', 'binocular_balance.html');
    ['Cân bằng cầu hai mắt', 'Lăng kính', 'Luân phiên', 'Anaglyph', '3Δ BU (OD)', '3Δ BD (OS)',
      '+0.75 D', '20/40', '20/30', '20/25', 'loadOptotype', 'multiply', 'OD rõ hơn', 'OS rõ hơn',
      'Bằng nhau', 'Khẩu lệnh', 'Khẩu lệnh mẫu', 'Mirror Mode'].forEach((needle) => {
      assert.ok(doc.includes(needle), `docs thiếu "${needle}"`);
    });
  });

  ok('HUD chuẩn Khuôn A: top chỉ đọc 0 control, dưới 2 dòng + nút lưu + docs + banner', () => {
    bbal.cleanup();
    const top = bbal._hudTopHtml();
    ['Cân bằng cầu hai mắt', 'PP', 'Lăng kính', '20/30', '+0.75 D', 'OD +0.00 D / OS +0.00 D', 'Chưa chọn'].forEach((needle) => {
      assert.ok(top.includes(needle), `HUD trên thiếu "${needle}"`);
    });
    assert.ok(!/<(button|input|select)\b/i.test(top), 'HUD trên không có phần tử thao tác');
    const bottom = bbal._hudBottomHtml();
    assert.ok(bottom.includes('bbal-row--primary') && bottom.includes('bbal-row--secondary'));
    ['bbal-method-prism', 'bbal-method-alternate', 'bbal-method-anaglyph',
      'bbal-logmar-20-40', 'bbal-logmar-20-30', 'bbal-logmar-20-25',
      '🔀 Đảo chữ', 'bbal-response-od', 'bbal-response-equal', 'bbal-response-os',
      'bbal-od-minus', 'bbal-od-zero', 'bbal-od-plus',
      'bbal-os-minus', 'bbal-os-zero', 'bbal-os-plus',
      '3Δ BU (OD)', 'vt-btn--save', 'data-vt-save-label', 'bbal-doc-link',
      '/docs/binocular_balance.html', 'bbal-no-session'].forEach((needle) => {
      assert.ok(bottom.includes(needle), `HUD dưới thiếu "${needle}"`);
    });
    const stage = bbal._stageHtml();
    assert.ok(stage.includes('bbal-row-svg') && stage.includes('bbal-rows--prism'));
    bbal._setMethod('anaglyph');
    const stageAna = bbal._stageHtml();
    assert.ok(stageAna.includes('bbal-rows--anaglyph'));
    assert.strictEqual((stageAna.match(/<svg\b/g) || []).length, 2, 'anaglyph 2 hàng');
    bbal.cleanup();
  });

  ok('Module không tự gắn phím S; CSS .bbal-* dùng token, nút ≥44px, không z-index cứng', () => {
    const src = read('modules', 'binocular_balance.js');
    assert.ok(!/case\s+'s'\s*:/i.test(src), 'không tự xử lý phím S');
    assert.ok(!/key.*toLowerCase\(\)\s*===\s*'s'/.test(src), 'không tự xử lý phím S');
    const css = read('css', 'ui_kit.css');
    const block = (css.match(/A1\.4 — Cân bằng cầu hai mắt[\s\S]*?\/\* =+\s*Pre-B9 B1/) || [''])[0];
    assert.ok(block.includes('.bbal-shell') && block.includes('.bbal-stage') && block.includes('.bbal-row'));
    assert.ok(!/z-index\s*:\s*\d/i.test(block), 'không thêm z-index số cứng');
    assert.ok(block.includes('min-height: 44px'), 'nút chạm ≥ 44px');
    assert.ok(block.includes('@media (max-width: 600px)'), 'responsive 390×844');
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (passed !== total) process.exitCode = 1;
})();
