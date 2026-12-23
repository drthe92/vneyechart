#!/usr/bin/env node
/**
 * tests/test-fcc-near-grid.js
 * A1.3 — FCC Grid gần 40 cm (near-fcc-grid):
 * - Bề dày nét ngang == dọc từng pixel, tọa độ nguyên + crispEdges.
 * - Kích thước mm theo pxPerMm (30 mm, 0.60 mm, bước 6.0/10.0 mm).
 * - Khóa cự ly 0.4 m (main.js + payload), không fallback FAR.
 * - Phản hồi lag/lead/equal + gợi ý lâm sàng + giới hạn công suất.
 * - Lưu EMR thật, chặn fake-save; không tự gắn phím S; docs/ui_helpers/CSS.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} ≠ ${expected} ±${tol}`);
}

(async () => {
  const mod = await import('../modules/fcc_near_grid.js');
  const fcc = mod.default;
  const ui = await import('../js/ui_helpers.js');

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

  const parseRects = (svg) => [...svg.matchAll(/<rect\b[^>]*>/g)].map((m) => {
    const tag = m[0];
    const attr = (name) => {
      const hit = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
      return hit ? hit[1] : '';
    };
    return {
      tag,
      cls: attr('class'),
      orientation: attr('data-orientation'),
      x: Number(attr('x')),
      y: Number(attr('y')),
      width: Number(attr('width')),
      height: Number(attr('height')),
      fill: attr('fill'),
      crisp: /shape-rendering="crispEdges"/.test(tag),
    };
  });

  // ---------- 1) Hình học lưới: ngang == dọc từng pixel ----------
  ok('strokePx = Math.max(2, Math.round(0.6 * pxPerMm)); ngang == dọc trên nhiều pxPerMm', () => {
    [1.2, 2.5, 3.78, 4.2, 5.2, 8].forEach((pxPerMm) => {
      const expectStroke = Math.max(2, Math.round(0.6 * pxPerMm));
      assert.strictEqual(mod.getFccStrokePx(pxPerMm), expectStroke);
      const built = mod.buildFccGridSvg({ gridType: '5x5', pxPerMm });
      const rects = parseRects(built.svg);
      const h = rects.filter((r) => r.orientation === 'h');
      const v = rects.filter((r) => r.orientation === 'v');
      assert.strictEqual(h.length, 5, '5 thanh ngang');
      assert.strictEqual(v.length, 5, '5 thanh dọc');
      h.forEach((r) => {
        assert.strictEqual(r.height, expectStroke, 'bề dày thanh ngang');
        assert.strictEqual(r.width, built.metrics.lineLengthPx, 'chiều dài thanh ngang');
        assert.strictEqual(r.x, h[0].x, 'các thanh ngang cùng x');
        assert.ok(Number.isInteger(r.y) && Number.isInteger(r.x), 'tọa độ nguyên');
        assert.strictEqual(r.crisp, true, 'crispEdges');
        assert.strictEqual(r.fill, '#000000');
      });
      v.forEach((r) => {
        assert.strictEqual(r.width, expectStroke, 'bề dày thanh dọc');
        assert.strictEqual(r.height, built.metrics.lineLengthPx, 'chiều dài thanh dọc');
        assert.strictEqual(r.y, v[0].y, 'các thanh dọc cùng y');
        assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y), 'tọa độ nguyên');
        assert.strictEqual(r.crisp, true, 'crispEdges');
        assert.strictEqual(r.fill, '#000000');
      });
      assert.strictEqual(h[0].height, v[0].width, 'độ dày ngang == dọc');
      assert.strictEqual(h[0].width, v[0].height, 'chiều dài ngang == dọc');
      const stepY = h[1].y - h[0].y;
      const stepX = v[1].x - v[0].x;
      assert.strictEqual(stepX, stepY, 'bước ngang == bước dọc');
    });
  });

  ok('Kích thước vật lý mm theo pxPerMm: vạch 30 mm, nét 0.60 mm, bước 6.0/10.0 mm', () => {
    const pxPerMm = 4;
    const m5 = mod.getFccGridMetrics({ gridType: '5x5', pxPerMm });
    near(m5.lineLengthMm, 30, 1 / pxPerMm, 'dài vạch 30 mm');
    near(m5.strokeMm, 0.6, 0.5 / pxPerMm, 'nét 0.60 mm');
    near(m5.stepMm, 6.0, 1 / pxPerMm, 'bước 5×5 6.0 mm');
    assert.strictEqual(m5.linesPerAxis, 5);
    const m3 = mod.getFccGridMetrics({ gridType: '3x3', pxPerMm });
    near(m3.lineLengthMm, 30, 1 / pxPerMm, 'dài vạch 3×3 30 mm');
    near(m3.stepMm, 10.0, 1 / pxPerMm, 'bước 3×3 10.0 mm');
    assert.strictEqual(m3.linesPerAxis, 3);
    assert.strictEqual(m3.strokePx, m5.strokePx, 'cùng bề dày nét theo pxPerMm');

    const built3 = mod.buildFccGridSvg({ gridType: '3x3', pxPerMm, background: 'dim' });
    const rects3 = parseRects(built3.svg);
    assert.strictEqual(rects3.filter((r) => r.orientation === 'h').length, 3);
    assert.strictEqual(rects3.filter((r) => r.orientation === 'v').length, 3);
    assert.ok(built3.svg.includes('fill="#D9D9D9"'), 'nền Dịu sáng #D9D9D9');
    const builtW = mod.buildFccGridSvg({ gridType: '5x5', pxPerMm, background: 'white' });
    assert.ok(builtW.svg.includes('fill="#FFFFFF"'), 'nền Trắng chuẩn #FFFFFF');
  });

  ok('Lưới vuông tuyệt đối, SVG pixel tuyệt đối, không co giãn viewBox', () => {
    const built = mod.buildFccGridSvg({ gridType: '5x5', pxPerMm: 3.78 });
    const svg = built.svg;
    const width = Number((svg.match(/(?:^|\s)width="([\d.]+)"/) || [])[1]);
    const height = Number((svg.match(/(?:^|\s)height="([\d.]+)"/) || [])[1]);
    assert.ok(width > 0 && width === height, 'SVG vuông');
    assert.ok(svg.includes(`viewBox="0 0 ${width} ${width}"`), 'viewBox khớp width/height');
    assert.ok(svg.includes('data-calibrated="true"'));
  });

  ok('Chưa hiệu chuẩn: fallback ước lượng PPI + cảnh báo minh họa', () => {
    const resolved = mod.resolveFccCalibration();
    assert.ok(resolved.pxPerMm > 0, 'vẫn có pxPerMm ước lượng');
    const src = read('modules', 'fcc_near_grid.js');
    assert.ok(src.includes('Chưa hiệu chuẩn thẻ — kích thước lưới chỉ mang tính minh họa'));
    assert.ok(src.includes('getValidPxPerMm'));
  });

  // ---------- 2) Cự ly khóa 0.425 ----------
  ok('Khóa cự ly 0.4 m: module + main.js (NEAR, 0.4, DISTANCE_INDICATOR_IDS)', () => {
    assert.strictEqual(mod.FCC_TEST_DISTANCE_M, 0.4);
    assert.strictEqual(fcc.id, 'near-fcc-grid');
    assert.strictEqual(fcc._getDistanceM(), 0.4);
    const main = read('js', 'main.js');
    const groupBlock = main.match(/const TEST_DISTANCE_GROUPS = Object\.freeze\(\{([\s\S]*?)\}\);/);
    assert.ok(groupBlock, 'thiếu TEST_DISTANCE_GROUPS');
    assert.ok(/'near-fcc-grid':\s*'NEAR'/.test(groupBlock[1]), 'thiếu nhóm NEAR');
    const lockBlock = main.match(/const TEST_DISTANCE_M = Object\.freeze\(\{([\s\S]*?)\}\);/);
    assert.ok(lockBlock, 'thiếu TEST_DISTANCE_M');
    assert.ok(/'near-fcc-grid':\s*0\.4/.test(lockBlock[1]), 'thiếu khóa 0.4 m');
    const indicatorBlock = main.match(/const DISTANCE_INDICATOR_IDS = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(indicatorBlock, 'thiếu DISTANCE_INDICATOR_IDS');
    assert.ok(indicatorBlock[1].includes("'near-fcc-grid'"), 'thiếu chip khoảng cách');
  });

  // ---------- 3) Phản hồi lag/lead/equal + công suất ----------
  ok('Phản hồi lag/lead/equal: nhãn đúng + gợi ý lâm sàng', () => {
    assert.strictEqual(mod.getFccResponseInfo('horizontal').label, 'Ngang rõ hơn');
    assert.strictEqual(mod.getFccResponseInfo('equal').label, 'Ngang – Dọc rõ bằng nhau');
    assert.strictEqual(mod.getFccResponseInfo('vertical').label, 'Dọc rõ hơn');
    assert.ok(/Lag điều tiết/.test(mod.getFccClinicalHint('horizontal')));
    assert.ok(/\+0\.25 D/.test(mod.getFccClinicalHint('horizontal')));
    assert.ok(/lead/i.test(mod.getFccClinicalHint('vertical')));
    assert.ok(/trung hòa/i.test(mod.getFccClinicalHint('equal')));
  });

  ok('Mặc định OU / 5×5 / nền Trắng; đổi state + nudge công suất trong dải [-2, +4]', () => {
    fcc.cleanup();
    assert.strictEqual(fcc._eye, 'OU');
    assert.strictEqual(fcc._gridType, '5x5');
    assert.strictEqual(fcc._background, 'white');
    assert.strictEqual(fcc._response, null);
    assert.strictEqual(fcc._powerD, 1.0);
    fcc._setEye('OS');
    fcc._setGridType('3×3');
    fcc._setBackground('dim');
    fcc._setResponse('horizontal');
    fcc._nudgePower(-0.25);
    assert.strictEqual(fcc._eye, 'OS');
    assert.strictEqual(fcc._gridType, '3x3');
    assert.strictEqual(fcc._background, 'dim');
    assert.strictEqual(fcc._response, 'horizontal');
    near(fcc._powerD, 0.75, 1e-9, 'giảm 0.25 D');
    fcc._setPower(99);
    assert.strictEqual(fcc._powerD, 4, 'clamp +4.00 D');
    fcc._setPower(-99);
    assert.strictEqual(fcc._powerD, -2, 'clamp -2.00 D');
    fcc.cleanup();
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
      __calibrator: { distanceM: 4.2, pxPerMm: 3.78 },
      showGlobalToast(msg, type) { toasts.push([type, msg]); },
    };
    fcc.cleanup();
    fcc._eye = 'OD';
    fcc._gridType = '3x3';
    fcc._response = 'vertical';
    fcc._powerD = 1.5;
    const snapshot = JSON.stringify([fcc._eye, fcc._gridType, fcc._response, fcc._powerD]);
    const saved = fcc._saveResult();
    assert.strictEqual(saved, false);
    assert.strictEqual(events.length, 0, 'không phát visionTestCompleted');
    assert.strictEqual(fcc._saved, false);
    assert.strictEqual(JSON.stringify([fcc._eye, fcc._gridType, fcc._response, fcc._powerD]), snapshot);
    assert.ok(toasts.some(([t, m]) => t === 'warning' && /Chưa mở phiên khám/.test(m)));
  });

  ok('Có phiên: lưu đúng payload EMR thật (khoảng cách luôn 0.4 m, không theo calibrator 4.2 m)', () => {
    const events = [];
    global.document = stubDoc(events);
    global.window = {
      __currentExam: { patientId: 'TEST' },
      __calibrator: { distanceM: 4.2, pxPerMm: 3.78 },
      showGlobalToast() {},
    };
    fcc._saved = false;
    const saved = fcc._saveResult();
    assert.strictEqual(saved, true);
    assert.strictEqual(events.length, 1);
    const ev = events[0];
    const d = ev.detail;
    assert.strictEqual(ev.type, 'visionTestCompleted');
    assert.strictEqual(d.testId, 'near-fcc-grid');
    assert.strictEqual(d.test_type, 'FCC Near Cross Cylinder (40cm)');
    assert.strictEqual(d.eye_tested, 'OD');
    assert.strictEqual(d.clinical_metrics['Mắt'], 'OD');
    assert.strictEqual(d.clinical_metrics['Khoảng cách (m)'], 0.4);
    assert.strictEqual(d.clinical_metrics['Phản hồi lưới'], 'Dọc rõ hơn');
    assert.strictEqual(d.clinical_metrics['Công suất FCC / Add (D)'], 1.5);
    assert.strictEqual(d.clinical_metrics['Kiểu lưới'], '3×3');
    assert.ok(/lead/i.test(d.clinical_metrics['Gợi ý lâm sàng']));
    assert.strictEqual(fcc._saved, true);
  });

  ok('Phản hồi bằng nhau + mắt OU: payload chuẩn trung hòa', () => {
    const events = [];
    global.document = stubDoc(events);
    fcc._eye = 'OU';
    fcc._gridType = '5x5';
    fcc._response = 'equal';
    fcc._powerD = 1.25;
    fcc._saved = false;
    assert.strictEqual(fcc._saveResult(), true);
    const m = events[0].detail.clinical_metrics;
    assert.strictEqual(events[0].detail.eye_tested, 'OU');
    assert.strictEqual(m['Phản hồi lưới'], 'Ngang – Dọc rõ bằng nhau');
    assert.strictEqual(m['Kiểu lưới'], '5×5');
    assert.strictEqual(m['Công suất FCC / Add (D)'], 1.25);
    assert.ok(/trung hòa/i.test(m['Gợi ý lâm sàng']));
  });

  if (origWindow === undefined) delete global.window; else global.window = origWindow;
  if (origDocument === undefined) delete global.document; else global.document = origDocument;
  if (origCustomEvent === undefined) delete global.CustomEvent; else global.CustomEvent = origCustomEvent;
  fcc.cleanup();

  // ---------- 5) Wiring docs / CSS / HUD / phím ----------
  ok('ui_helpers: VT_DOCS_HREF.fccNearGrid + map near-fcc-grid; docs tồn tại', () => {
    assert.strictEqual(ui.VT_DOCS_HREF.fccNearGrid, '/docs/near_fcc_grid.html');
    assert.strictEqual(ui.getDocsHrefForTest('near-fcc-grid'), '/docs/near_fcc_grid.html');
    const doc = read('docs', 'near_fcc_grid.html');
    ['FCC', '40 cm', '0.4', '0,50 D', '5×5', '3×3', '30 mm', '0,60 mm', '6.0 mm', '10.0 mm',
      '#FFFFFF', '#D9D9D9', 'Lag', 'lead', 'Khẩu lệnh'].forEach((needle) => {
      assert.ok(doc.includes(needle), `docs thiếu "${needle}"`);
    });
  });

  ok('HUD chuẩn Khuôn A: top chỉ đọc 0 control, dưới có 2 dòng + nút lưu + docs', () => {
    fcc.cleanup();
    const top = fcc._hudTopHtml();
    assert.ok(top.includes('FCC gần 40 cm (Trụ chéo cố định ±0.50 D)'));
    assert.ok(top.includes('40 cm'));
    assert.ok(top.includes('Phản hồi'));
    assert.ok(!/<(button|input|select)\b/i.test(top), 'HUD trên không có phần tử thao tác');
    const bottom = fcc._hudBottomHtml();
    assert.ok(bottom.includes('fcc-row--primary') && bottom.includes('fcc-row--secondary'));
    assert.ok(bottom.includes('vt-btn--save') && bottom.includes('data-vt-save-label'));
    assert.ok(bottom.includes('fcc-doc-link') && bottom.includes('/docs/near_fcc_grid.html'));
    assert.ok(bottom.includes('fcc-no-session'));
    const stage = fcc._stageHtml();
    assert.ok(stage.includes('fcc-grid-svg') && stage.includes('fcc-calib-warning'));
  });

  ok('Module không tự gắn phím S; CSS .fcc-* dùng token, không z-index cứng', () => {
    const src = read('modules', 'fcc_near_grid.js');
    assert.ok(!/case\s+'s'\s*:/i.test(src), 'không tự xử lý phím S');
    assert.ok(!/key.*toLowerCase\(\)\s*===\s*'s'/.test(src), 'không tự xử lý phím S');
    const css = read('css', 'ui_kit.css');
    const block = (css.match(/A1\.3 — FCC Grid gần 40 cm[\s\S]*?\/\* =+\s*Pre-B9 B1/) || [''])[0];
    assert.ok(block.includes('.fcc-shell') && block.includes('.fcc-stage'), 'thiếu style .fcc-*');
    assert.ok(!/z-index\s*:\s*\d/i.test(block), 'không thêm z-index số cứng');
    assert.ok(block.includes('min-height: 44px'), 'nút chạm ≥ 44px');
  });

  console.log(`\nRESULT: ${passed}/${total} PASS`);
  if (passed !== total) process.exitCode = 1;
})();
