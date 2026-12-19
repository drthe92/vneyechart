#!/usr/bin/env node
/**
 * tests/test-duochrome-svg.js
 * Kiểm tra SVG Duochrome không bị viewBox cắt hình (đặc biệt vòng tròn O)
 * và hai nửa đỏ/xanh có diện tích bằng nhau; màu và kích thước vật tiêu giữ nguyên.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
  const mod = await import('../modules/duochrome_test.js');
  const duo = mod.default;
  const ct = await import('../modules/crosstalk.js');

  let passed = 0;
  const ok = (name, fn) => {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  };

  const origWindow = global.window;
  const origDocument = global.document;
  const origRandom = Math.random;

  try {
    // ---- 1) ViewBox nới đủ chứa glyph kể cả khi hàng rộng > 800px ----
    const pxSize = 300; // hàng 2 chữ đã rộng 900px > mốc cũ 800px
    global.window = {
      __calibrator: { distanceM: 4, getOptotypeSize: () => pxSize },
    };

    const rows = [
      { label: '20/100', logmar: 0.70, count: 2, letters: ['O', 'O'] },
      { label: '20/70',  logmar: 0.54, count: 3, letters: ['O', 'O', 'O'] },
      { label: '20/50',  logmar: 0.40, count: 4, letters: ['O', 'O', 'O', 'O'] },
      { label: '20/40',  logmar: 0.30, count: 5, letters: ['O', 'O', 'O', 'O', 'O'] },
    ];
    duo._chartData = rows;
    duo._rowGaps = [];
    const html = duo._buildRowsHtml();
    const rowBlocks = html.match(/<div class="duo-row duo-row-\d+">[\s\S]*?<\/div>/g) || [];
    assert.strictEqual(rowBlocks.length, rows.length, 'phải có đủ 4 hàng SVG');

    ok('SVG Duochrome: viewBox/width nới đủ chứa chữ, không cắt vòng tròn O, giữ cỡ vật tiêu', () => {
      rowBlocks.forEach((block, i) => {
        const n = rows[i].letters.length;
        const rowWidth = pxSize * n + pxSize * (n - 1);
        const svgTag = block.match(/<svg\b[^>]*>/)?.[0] || '';
        const getAttr = (name) => (svgTag.match(new RegExp(`${name}="([^"]+)"`)) || [])[1];
        const vb = getAttr('viewBox').trim().split(/\s+/).map(Number);
        const widthAttr = Number(getAttr('width'));
        const heightAttr = Number(getAttr('height'));
        assert.deepStrictEqual(vb.slice(0, 2), [0, 0]);
        assert.ok(vb[2] >= rowWidth - 1e-6, `hàng ${i}: viewBox rộng ${vb[2]} < ${rowWidth} (cắt chữ)`);
        assert.ok(widthAttr >= rowWidth - 1e-6, `hàng ${i}: width ${widthAttr} < ${rowWidth}`);
        assert.ok(Math.abs(heightAttr - pxSize) < 1e-6, 'chiều cao SVG giữ đúng pxSize');

        const groups = [...block.matchAll(/<g transform="translate\(([-\d.]+),\s*0\) scale\(([-\d.]+)\)">/g)];
        assert.strictEqual(groups.length, n, `hàng ${i}: đủ ${n} glyph`);
        groups.forEach((m, li) => {
          const tx = Number(m[1]);
          const scale = Number(m[2]);
          const left = tx;
          const right = tx + 5 * scale;
          assert.ok(left >= vb[0] - 1e-6, `glyph ${li} tràn trái viewBox`);
          assert.ok(right <= vb[0] + vb[2] + 1e-6, `glyph ${li} bị cắt phải (${right} > ${vb[0] + vb[2]})`);
          assert.ok(0 >= vb[1] - 1e-6 && 5 * scale <= vb[1] + vb[3] + 1e-6,
            `glyph ${li} bị cắt trên/dưới viewBox`);
          // Kích thước vật tiêu hiển thị (px) không đổi so với pxSize chuẩn.
          const renderedPx = (heightAttr / vb[3]) * (5 * scale);
          assert.ok(Math.abs(renderedPx - pxSize) < 1e-6,
            `glyph ${li}: cỡ hiển thị ${renderedPx} ≠ ${pxSize}`);
        });
      });
    });

    // ---- 2) Hai nửa đỏ/xanh bằng diện tích + giữ đúng màu crosstalk ----
    const nodes = { 'display-board': { innerHTML: '' } };
    global.document = {
      getElementById: (id) => nodes[id] || null,
      createElement: () => ({}),
      head: {
        appendChild(el) {
          if (el && el.id) nodes[el.id] = el;
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    global.window = {
      __calibrator: { distanceM: 4, getOptotypeSize: () => 60 },
      __currentExam: null,
    };
    Math.random = () => 0.5;
    duo._rowGaps = [];
    duo.render();
    const boardHtml = nodes['display-board'].innerHTML;
    const styleText = nodes['duo-dynamic-style']?.textContent || '';

    ok('Duochrome: hai nửa đỏ/xanh bằng diện tích (flex 1 1 0, cùng nội dung), không đổi màu', () => {
      const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'ui_kit.css'), 'utf8');
      const halfRule = (css.match(/\.duo-half\s*\{([^}]*)\}/) || [])[1] || '';
      const containerRule = (css.match(/\.duo-container\s*\{([^}]*)\}/) || [])[1] || '';
      assert.ok(/display:\s*flex/.test(containerRule) && /width:\s*100%/.test(containerRule));
      assert.ok(/flex:\s*1\s+1\s+0/.test(halfRule), 'hai nửa phải cùng flex-basis 0 → chia đều');
      assert.ok(/min-width:\s*0/.test(halfRule) && /height:\s*100%/.test(halfRule));
      assert.strictEqual((boardHtml.match(/class="duo-half duo-red"/g) || []).length, 1);
      assert.strictEqual((boardHtml.match(/class="duo-half duo-green"/g) || []).length, 1);

      const svgs = [...boardHtml.matchAll(/<svg\b[\s\S]*?<\/svg>/g)].map((m) => m[0]);
      assert.strictEqual(svgs.length, 8, 'mỗi nửa có 4 hàng SVG');
      assert.deepStrictEqual(svgs.slice(0, 4), svgs.slice(4), 'nội dung 2 nửa phải đối xứng');

      assert.ok(styleText.includes(`.duo-red { background: ${ct.RED_BG_COMP}; }`), 'màu nền đỏ giữ nguyên');
      assert.ok(styleText.includes(`.duo-green { background: ${ct.GREEN_BG_COMP}; }`), 'màu nền xanh giữ nguyên');
      assert.ok(!styleText.includes('stroke="#ff4444"') && !styleText.includes('fill="#44cc44"'));
    });

    console.log(`\nRESULT: ${passed}/2 PASS`);
    console.log('Duochrome SVG crop: ALL PASS');
  } finally {
    global.window = origWindow;
    global.document = origDocument;
    Math.random = origRandom;
  }
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
