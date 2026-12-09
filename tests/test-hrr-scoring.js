#!/usr/bin/env node
/**
 * Unit test Node thuần cho modules/color_hrr_engine.js
 * Chạy: node tests/test-hrr-scoring.js
 *
 * Bao phủ:
 *  - Round-trip linear sRGB ↔ XYZ ↔ LMS sai số < 1e-6.
 *  - 100% màu sinh ở mọi bảng 1–24, mọi mức luminance jitter đều inGamut.
 *  - Bố cục chấm khung vuông [-1,1]² + ký hiệu nằm giữa 4 góc phần tư.
 *  - Ma trận scoreHrrSession theo SPEC-HRR.md mục 3.7.
 */

const assert = require('assert');

// ---- Đo màu: HSV saturation + ΔE2000 (CIE Lab D65) ----
function hsvSaturation(srgb) {
  const mx = Math.max(...srgb);
  const mn = Math.min(...srgb);
  return mx <= 0 ? 0 : (mx - mn) / mx;
}

function labFromLinearRgb(linear) {
  const [X, Y, Z] = [
    0.4124564 * linear[0] + 0.3575761 * linear[1] + 0.1804375 * linear[2],
    0.2126729 * linear[0] + 0.7151522 * linear[1] + 0.0721750 * linear[2],
    0.0193339 * linear[0] + 0.1191920 * linear[1] + 0.9503041 * linear[2],
  ];
  const white = [0.95047, 1.0, 1.08883];
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X / white[0]);
  const fy = f(Y / white[1]);
  const fz = f(Z / white[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE2000(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));
  const ap1 = (1 + G) * a1;
  const ap2 = (1 + G) * a2;
  const Cp1 = Math.hypot(ap1, b1);
  const Cp2 = Math.hypot(ap2, b2);
  const hue = (b, a) => {
    if (a === 0 && b === 0) return 0;
    let h = Math.atan2(b, a) * 180 / Math.PI;
    return h < 0 ? h + 360 : h;
  };
  const hp1 = hue(b1, ap1);
  const hp2 = hue(b2, ap2);
  const dLp = L2 - L1;
  const dCp = Cp2 - Cp1;
  let dhp = 0;
  if (Cp1 * Cp2 !== 0) {
    dhp = hp2 - hp1;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin(dhp * Math.PI / 360);
  const Lbar = (L1 + L2) / 2;
  const Cpbar = (Cp1 + Cp2) / 2;
  let hpbar;
  if (Cp1 * Cp2 === 0) hpbar = hp1 + hp2;
  else if (Math.abs(hp1 - hp2) <= 180) hpbar = (hp1 + hp2) / 2;
  else if (hp1 + hp2 < 360) hpbar = (hp1 + hp2 + 360) / 2;
  else hpbar = (hp1 + hp2 - 360) / 2;
  const T = 1 -
    0.17 * Math.cos((hpbar - 30) * Math.PI / 180) +
    0.24 * Math.cos(2 * hpbar * Math.PI / 180) +
    0.32 * Math.cos((3 * hpbar + 6) * Math.PI / 180) -
    0.20 * Math.cos((4 * hpbar - 63) * Math.PI / 180);
  const dTheta = 30 * Math.exp(-Math.pow((hpbar - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cpbar, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const SL = 1 + 0.015 * Math.pow(Lbar - 50, 2) / Math.sqrt(20 + Math.pow(Lbar - 50, 2));
  const SC = 1 + 0.045 * Cpbar;
  const SH = 1 + 0.015 * Cpbar * T;
  const RT = -Math.sin(2 * dTheta * Math.PI / 180) * RC;
  return Math.sqrt(
    Math.pow(dLp / SL, 2) +
    Math.pow(dCp / SC, 2) +
    Math.pow(dHp / SH, 2) +
    RT * (dCp / SC) * (dHp / SH)
  );
}

(async () => {
  const E = await import('../modules/color_hrr_engine.js');
  let checks = 0;
  const pass = (name, detail = '') => {
    checks += 1;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  };

  // ============================================================
  //  1. Round-trip
  // ============================================================
  let maxRoundTrip = 0;
  const samples = [
    [0, 0, 0], [1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [0.5, 0.5, 0.5], [0.2, 0.4, 0.8], [0.9, 0.1, 0.3],
  ];
  for (let i = 0; i < 400; i++) {
    samples.push([Math.random(), Math.random(), Math.random()]);
  }
  for (const rgb of samples) {
    const viaLms = E.lmsToLinearSrgb(E.linearSrgbToLms(rgb));
    for (let i = 0; i < 3; i++) {
      maxRoundTrip = Math.max(maxRoundTrip, Math.abs(viaLms[i] - rgb[i]));
    }
  }
  assert.ok(maxRoundTrip < 1e-6, `round-trip lỗi ${maxRoundTrip}`);
  pass('Round-trip linear sRGB ↔ XYZ ↔ LMS < 1e-6', `max=${maxRoundTrip.toExponential(2)}`);

  // Transfer function đúng từng mảnh (không dùng pow 2.2).
  assert.strictEqual(E.srgbDecode(0.04045), 0.04045 / 12.92);
  assert.ok(Math.abs(E.srgbDecode(0.5) - Math.pow((0.5 + 0.055) / 1.055, 2.4)) < 1e-15);
  assert.ok(Math.abs(E.srgbEncode(E.srgbDecode(0.5)) - 0.5) < 1e-12);
  pass('sRGB transfer function đúng từng mảnh');

  // ============================================================
  //  2. Cấu trúc 24 bảng
  // ============================================================
  assert.strictEqual(E.HRR_PLATES.length, 24);
  const defs = E.HRR_PLATE_BY_NUMBER;
  assert.strictEqual(defs[4].symbol_count, 0);
  assert.strictEqual(defs[4].axis_group, 'blank');
  const rgScreen = E.HRR_PLATES.filter((p) => p.group === 'SCREENING' && p.axis_group === 'rg');
  const byScreen = E.HRR_PLATES.filter((p) => p.group === 'SCREENING' && p.axis_group === 'by');
  assert.deepStrictEqual(rgScreen.map((p) => p.plate), [7, 8, 9, 10]);
  assert.deepStrictEqual(byScreen.map((p) => p.plate), [5, 6]);
  const rgDiag = E.HRR_PLATES.filter((p) => p.group === 'DIAGNOSTIC_RG');
  assert.strictEqual(rgDiag.filter((p) => p.level === 'mild').length, 5);
  assert.strictEqual(rgDiag.filter((p) => p.level === 'medium').length, 3);
  assert.strictEqual(rgDiag.filter((p) => p.level === 'strong').length, 2);
  const byDiag = E.HRR_PLATES.filter((p) => p.group === 'DIAGNOSTIC_BY');
  assert.strictEqual(byDiag.filter((p) => p.level === 'medium').length, 2);
  assert.strictEqual(byDiag.filter((p) => p.level === 'strong').length, 2);
  pass('Khung 24 bảng: Demo 4 (Blank #4), Screening 2 B-Y + 4 R-G, RG 5/3/2, BY 2/2');

  const sets = E.buildSessionPlates({ seed: 'unit-test-hrr' });
  assert.ok(sets.distinct, 'OD/OS trùng bộ hình');
  pass('OD và OS không trùng bộ hình/góc phần tư');

  // ============================================================
  //  3. Gamut 100% mọi bảng, mọi mức luminance
  // ============================================================
  let colorCount = 0;
  for (const eye of ['OD', 'OS']) {
    for (const plate of sets[eye]) {
      for (const sym of plate.symbols) {
        if (sym.axis === 'demo') continue;
        for (const polarity of [sym.polarity, -sym.polarity]) {
          for (const level of ['low', 'medium', 'strong']) {
            const result = E.computePlateColors(sym.axis, polarity, level, E.LUMINANCE_LEVELS);
            assert.strictEqual(result.inGamut, true);
            for (const levelData of result.levels) {
              assert.ok(E.inGamut(levelData.background.linear));
              assert.ok(E.inGamut(levelData.target.linear));
              colorCount += 2;
            }
          }
        }
      }
    }
  }
  pass('100% màu sinh ra trong gamut sRGB', `${colorCount} màu (2 mắt × 24 bảng × mọi chroma/polarity/L*)`);

  // Fail-fast nếu chroma vượt gamut.
  let threw = false;
  try {
    E.computePlateColors('protan', 1, { key: 'test', scale: 2.0 }, E.LUMINANCE_LEVELS);
  } catch (e) {
    threw = /gamut/i.test(String(e && e.message));
  }
  assert.ok(threw, 'computePlateColors phải throw khi vượt gamut');
  pass('Fail-fast khi màu vượt gamut (không silent-clip)');

  // ============================================================
  //  3b. Cổng màu bắt buộc: saturation ≥ 0.30, ΔE2000 ≥ 10, inGamut
  //      cho mọi trục × mức × cực × mức sáng L*.
  // ============================================================
  const levelOrder = ['low', 'medium', 'strong'];
  assert.ok(
    E.CHROMA_LEVELS.low.scale < E.CHROMA_LEVELS.medium.scale &&
    E.CHROMA_LEVELS.medium.scale < E.CHROMA_LEVELS.strong.scale,
    'Thang chroma phải giữ thứ tự low < medium < strong'
  );
  pass('Thang chroma low < medium < strong',
    levelOrder.map((k) => `${k}=${E.CHROMA_LEVELS[k].scale}`).join(', '));

  const colorGate = {};
  for (const level of levelOrder) {
    let minSat = Infinity;
    let minDE = Infinity;
    let worstSat = null;
    let worstDE = null;
    for (const axis of E.AXES) {
      for (const polarity of [1, -1]) {
        const colors = E.computePlateColors(axis, polarity, level, E.LUMINANCE_LEVELS);
        assert.strictEqual(colors.inGamut, true);
        for (const row of colors.levels) {
          assert.ok(E.inGamut(row.background.linear), `nền ngoài gamut: ${axis}/${level}/L${row.L}`);
          assert.ok(E.inGamut(row.target.linear), `đích ngoài gamut: ${axis}/${level}/L${row.L}`);
          const sat = hsvSaturation(row.target.srgb);
          const de = deltaE2000(
            labFromLinearRgb(row.background.linear),
            labFromLinearRgb(row.target.linear)
          );
          if (sat < minSat) { minSat = sat; worstSat = `${axis} ${polarity > 0 ? '+' : '-'} L${row.L}`; }
          if (de < minDE) { minDE = de; worstDE = `${axis} ${polarity > 0 ? '+' : '-'} L${row.L}`; }
          assert.ok(sat >= 0.30,
            `saturation ${sat.toFixed(4)} < 0.30 tại ${axis}/${level}/polarity ${polarity}/L*${row.L} (${row.target.hex})`);
          assert.ok(de >= 10,
            `ΔE2000 ${de.toFixed(2)} < 10 tại ${axis}/${level}/polarity ${polarity}/L*${row.L} (${row.target.hex})`);
        }
      }
    }
    colorGate[level] = { minSat, minDE };
    pass(`Cổng màu ${level}: saturation ≥0.30, ΔE2000 ≥10, inGamut (3 trục × 2 cực × 4 L*)`,
      `minSat=${minSat.toFixed(4)} @ ${worstSat}; minΔE=${minDE.toFixed(2)} @ ${worstDE}`);
  }

  // Demo 1–3: một màu hồng–magenta duy nhất, saturation ≥0.60 và tách khỏi cả
  // 3 trục nhầm lẫn (thành phần LMS chuẩn hoá không được gần 1 ở trục nào).
  const demo = E.DEMO_SYMBOL_COLOR;
  assert.ok(demo && /^#[0-9a-f]{6}$/i.test(demo.hex), 'DEMO_SYMBOL_COLOR.hex không hợp lệ');
  const demoSat = hsvSaturation(demo.srgb);
  assert.ok(demoSat >= 0.60, `Demo saturation ${demoSat.toFixed(3)} < 0.60`);
  assert.ok(E.inGamut(demo.srgb), 'Demo color ngoài gamut sRGB');
  const demoLin = demo.srgb.map(E.srgbDecode);
  const demoY = 0.2126729 * demoLin[0] + 0.7151522 * demoLin[1] + 0.0721750 * demoLin[2];
  const demoLms = E.linearSrgbToLms(demoLin);
  const grayLms = E.linearSrgbToLms([demoY, demoY, demoY]);
  const demoDelta = demoLms.map((v, i) => v - grayLms[i]);
  const demoNorm = Math.hypot(...demoDelta);
  const demoComp = demoDelta.map((v) => Math.abs(v) / demoNorm);
  for (const comp of demoComp) {
    assert.ok(comp <= 0.75,
      `Demo quá gần một trục nhầm lẫn (|LMS| chuẩn hoá ${comp.toFixed(3)} > 0.75)`);
  }
  pass('Demo 1–3: một màu magenta duy nhất, saturation ≥0.60, ngoài cả 3 trục nhầm lẫn',
    `${demo.hex} sat=${demoSat.toFixed(3)}, |LMS|=${demoComp.map((v) => v.toFixed(2)).join('/')}`);

  // ============================================================
  //  4. Bố cục chấm khung vuông + vị trí ký hiệu
  // ============================================================
  for (let i = 0; i < 5; i++) {
    const layout = E.generateDotLayout({ seed: `layout-${i}` });
    assert.ok(layout.points.length > 400, `quá ít chấm: ${layout.points.length}`);
    for (const d of layout.points) {
      assert.ok(d.x >= -1 && d.x <= 1 && d.y >= -1 && d.y <= 1,
        `tâm chấm vượt biên: (${d.x}, ${d.y})`);
      assert.ok(d.r > 0 && d.r < 0.06, `bán kính chấm bất thường: ${d.r}`);
    }
    // Chấm phủ kín 4 góc (tâm chấm cách góc ≤ bán kính).
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const covered = layout.points.some((d) => Math.hypot(sx - d.x, sy - d.y) <= d.r);
      assert.ok(covered, `góc (${sx}, ${sy}) không được chấm phủ`);
    }
  }
  pass('Bố cục khung vuông: mọi tâm chấm trong [-1,1], không vượt biên, phủ kín 4 góc');

  const quadCenters = { TL: [-0.5, -0.5], TR: [0.5, -0.5], BL: [-0.5, 0.5], BR: [0.5, 0.5] };
  // Mục 4 (cổng 4b-3a) — hình học chuẩn HRR đã được bác sĩ duyệt mẫu hình:
  // ○ rỗng, ✕ chéo 45°, △ viền rỗng bề dày nét w ≈ 0.135.
  const R = E.SYMBOL_RADIUS;
  const triOuterR = R * 1.1;
  const triStroke = 0.3553 * R; // bề dày nét vuông góc cạnh (≈0.135 khi R=0.38)
  const triBandMid = triOuterR / 2 - triStroke / 2; // giữa bề dày cạnh đáy
  for (const [q, [cx, cy]] of Object.entries(quadCenters)) {
    for (const shape of E.SHAPES) {
      assert.ok(!E.isPointInShape(0, 0, shape, cx, cy, R),
        `${shape}@${q}: tâm bảng (0, 0) không được nằm trong ký hiệu`);
    }
    assert.ok(!E.isPointInShape(cx, cy, 'circle', cx, cy, R),
      `circle@${q}: tâm ký hiệu phải là lỗ rỗng (vòng tròn rỗng)`);
    assert.ok(E.isPointInShape(cx + 0.78 * R, cy, 'circle', cx, cy, R),
      `circle@${q}: điểm trên vành (cx + 0.78R, cy) phải thuộc nét hình`);
    assert.ok(E.isPointInShape(cx, cy, 'cross', cx, cy, R),
      `cross@${q}: tâm phải thuộc nét hình`);
    assert.ok(E.isPointInShape(cx + 0.20, cy + 0.20, 'cross', cx, cy, R) &&
      E.isPointInShape(cx + 0.20, cy - 0.20, 'cross', cx, cy, R),
      `cross@${q}: hai điểm trên đường chéo 45° phải thuộc nét hình`);
    assert.ok(!E.isPointInShape(cx, cy + 0.30, 'cross', cx, cy, R),
      `cross@${q}: trục thẳng đứng ngoài giao tâm phải ngoài hình (✕ chéo 45°, không phải +)`);
    assert.ok(!E.isPointInShape(cx, cy, 'triangle', cx, cy, R),
      `triangle@${q}: tâm ký hiệu phải là lỗ rỗng (tam giác viền rỗng)`);
    // Trung điểm cạnh nằm đúng trên biên ngoài (dễ trượt do sai số dấu phẩy động
    // ở BL/BR), nên kiểm điểm giữa bề dày nét của chính cạnh đó.
    assert.ok(E.isPointInShape(cx, cy + triBandMid, 'triangle', cx, cy, R),
      `triangle@${q}: trung điểm bề dày cạnh đáy phải thuộc nét hình`);
  }
  pass('4b-3a: hình học chuẩn HRR — ○ rỗng, ✕ chéo 45°, △ viền rỗng (w≈0.135); tâm bảng ngoài mọi ký hiệu',
    `R=${R}, △ R_out=${triOuterR.toFixed(3)}, nét=${triStroke.toFixed(3)}, bậc giữa nét=${triBandMid.toFixed(3)}`);

  // ============================================================
  //  4b. Cổng độ rõ & chống lộ kết cấu (Giai đoạn 2 — chuẩn sách HRR)
  //      Chấm ký hiệu lấy từ CHÍNH ma trận chung generateDotLayout.
  // ============================================================

  // 4b-2a: cơ chế lưới chấm mịn riêng phải bị xóa sạch.
  assert.strictEqual(typeof E.generateSymbolDots, 'undefined',
    'generateSymbolDots phải bị xóa khỏi engine');
  assert.strictEqual(typeof E.SYMBOL_DOT_RADIUS, 'undefined',
    'SYMBOL_DOT_RADIUS phải bị xóa khỏi engine');
  pass('4b-2a: generateSymbolDots & SYMBOL_DOT_RADIUS đã xóa sạch (không còn lưới chấm mịn riêng)');

  const gateSeeds = Array.from({ length: 10 }, (_, i) => `gate4b-${i}`);
  const gateLayouts = gateSeeds.map((seed) => E.generateDotLayout({ seed }));

  // ----- 4b-1: độ phủ chấm từ ma trận chung (Legibility Gate) -----
  let minSymbolDots = Infinity;
  let worstCombination = '';
  let combinations = 0;
  const minByShape = { circle: Infinity, cross: Infinity, triangle: Infinity };
  for (let li = 0; li < gateLayouts.length; li++) {
    const layout = gateLayouts[li];
    for (const shape of E.SHAPES) {
      for (const [q, [cx, cy]] of Object.entries(quadCenters)) {
        const dots = layout.points.filter((d) =>
          E.isPointInShape(d.x, d.y, shape, cx, cy, R));
        for (const d of dots) {
          assert.ok(E.isPointInShape(d.x, d.y, shape, cx, cy, R),
            `${shape}@${q}: chấm lọt ngoài hình`);
        }
        combinations += 1;
        if (dots.length < minSymbolDots) {
          minSymbolDots = dots.length;
          worstCombination = `${gateSeeds[li]} ${shape}@${q}`;
        }
        minByShape[shape] = Math.min(minByShape[shape], dots.length);
      }
    }
  }
  assert.strictEqual(combinations, 120, `phải đủ 120 tổ hợp, thực tế ${combinations}`);
  assert.ok(minSymbolDots >= 35,
    `min chấm/ký hiệu ${minSymbolDots} < 35 @ ${worstCombination}`);
  pass('4b-1: độ phủ chấm từ ma trận chung ≥35 chấm/ký hiệu (min trên 120 tổ hợp)',
    `min=${minSymbolDots} @ ${worstCombination}; theo hình: ` +
    `circle=${minByShape.circle}, cross=${minByShape.cross}, triangle=${minByShape.triangle}`);

  // ----- 4b-2b: không chồng lấn (mọi cặp chấm: khoảng cách tâm ≥ r_i + r_j) -----
  let smallestGap = Infinity;
  let overlapPairs = 0;
  for (const layout of gateLayouts) {
    const pts = layout.points;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const gap = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) -
          (pts[i].r + pts[j].r);
        if (gap < smallestGap) smallestGap = gap;
        if (gap < 0) overlapPairs += 1;
      }
    }
  }
  assert.strictEqual(overlapPairs, 0, `có ${overlapPairs} cặp chấm chồng lấn`);
  pass('4b-2b: không chồng lấn — mọi cặp chấm có khoảng cách tâm ≥ r_i + r_j',
    `khe nhỏ nhất=${smallestGap.toFixed(5)} trên 10 seed × ~1.150 chấm`);

  // ----- 4b-2c: đồng nhất cỡ chấm nền/ký hiệu + đủ biến thiên độ sáng -----
  const seenRadiusClasses = new Set();
  let symRadiusSum = 0;
  let symRadiusCount = 0;
  let bgRadiusSum = 0;
  let bgRadiusCount = 0;
  let minLuminanceLevelsPerSymbol = Infinity;
  let worstLuminanceCase = '';
  for (let li = 0; li < gateLayouts.length; li++) {
    const layout = gateLayouts[li];
    const inSymbol = new Uint8Array(layout.points.length);
    for (const shape of E.SHAPES) {
      for (const [q, [cx, cy]] of Object.entries(quadCenters)) {
        const dots = [];
        for (let i = 0; i < layout.points.length; i++) {
          const d = layout.points[i];
          if (!E.isPointInShape(d.x, d.y, shape, cx, cy, R)) continue;
          inSymbol[i] = 1;
          dots.push(d);
        }
        const levels = new Set(dots.map((d) => d.luminanceIndex));
        if (levels.size < minLuminanceLevelsPerSymbol) {
          minLuminanceLevelsPerSymbol = levels.size;
          worstLuminanceCase = `${gateSeeds[li]} ${shape}@${q}`;
        }
        for (const d of dots) seenRadiusClasses.add(d.r);
      }
    }
    for (let i = 0; i < layout.points.length; i++) {
      const d = layout.points[i];
      if (inSymbol[i]) {
        symRadiusSum += d.r;
        symRadiusCount += 1;
      } else {
        bgRadiusSum += d.r;
        bgRadiusCount += 1;
      }
    }
  }
  const meanSymbolRadius = symRadiusSum / symRadiusCount;
  const meanBackgroundRadius = bgRadiusSum / bgRadiusCount;
  const symbolRadiusRatio = meanSymbolRadius / meanBackgroundRadius;
  assert.ok(Math.abs(symbolRadiusRatio - 1) <= 0.15,
    `mean(r_sym)/mean(r_bg) = ${symbolRadiusRatio.toFixed(4)} lệch quá ±15%`);
  assert.ok(seenRadiusClasses.size >= 3,
    `vùng ký hiệu chỉ xuất hiện ${seenRadiusClasses.size}/4 bậc bán kính`);
  assert.strictEqual(minLuminanceLevelsPerSymbol, E.LUMINANCE_LEVELS.length,
    `ký hiệu chỉ có ${minLuminanceLevelsPerSymbol}/${E.LUMINANCE_LEVELS.length} bậc sáng @ ${worstLuminanceCase}`);
  pass('4b-2c: chấm ký hiệu cùng phân bố cỡ với nền (±15%) + đủ bậc bán kính & bậc sáng',
    `mean(r_sym)=${meanSymbolRadius.toFixed(5)}, mean(r_bg)=${meanBackgroundRadius.toFixed(5)}, ` +
    `tỉ lệ=${symbolRadiusRatio.toFixed(4)}; bậc bán kính=${seenRadiusClasses.size}/4; ` +
    `bậc sáng tối thiểu/ký hiệu=${minLuminanceLevelsPerSymbol}/${E.LUMINANCE_LEVELS.length} @ ${worstLuminanceCase}`);

  // ----- 4b-3b: mọi chấm thuộc ký hiệu nằm gọn trong đúng góc phần tư -----
  let dotsInWrongQuadrant = 0;
  for (const layout of gateLayouts) {
    for (const shape of E.SHAPES) {
      for (const [q, [cx, cy]] of Object.entries(quadCenters)) {
        for (const d of layout.points) {
          if (!E.isPointInShape(d.x, d.y, shape, cx, cy, R)) continue;
          const inOwnQuadrant = q === 'TL' ? d.x < 0 && d.y < 0
            : q === 'TR' ? d.x > 0 && d.y < 0
              : q === 'BL' ? d.x < 0 && d.y > 0
                : d.x > 0 && d.y > 0;
          if (!inOwnQuadrant) dotsInWrongQuadrant += 1;
        }
      }
    }
  }
  assert.strictEqual(dotsInWrongQuadrant, 0,
    `có ${dotsInWrongQuadrant} chấm ký hiệu vượt trục sang góc phần tư khác`);
  pass('4b-3b: mọi chấm thuộc ký hiệu nằm gọn trong đúng góc phần tư (10 seed × 3 hình × 4 góc)');

  // ============================================================
  //  5. Ma trận chấm điểm
  // ============================================================
  const plates = sets.OD;
  const byNum = new Map(plates.map((p) => [p.plate, p]));
  const thirdShape = (used) => ['circle', 'cross', 'triangle'].find((s) => !used.includes(s)) || 'circle';
  const forPlate = (n) => byNum.get(n);

  function wrongFor(sym, plate) {
    const used = plate.symbols.map((s) => s.shape);
    return { shape: thirdShape(used), quadrant: sym.quadrant === 'TL' ? 'BR' : 'TL' };
  }

  function responses({ wrongColumns = {}, noShapePlates = [], seenBlank = false, platesToRun = null } = {}) {
    const out = [];
    const nums = platesToRun || plates.map((p) => p.plate);
    for (const n of nums) {
      const p = forPlate(n);
      if (!p) continue;
      if (n === 4) {
        out.push({
          plate: 4,
          symbols: [],
          answers: seenBlank ? [{ shape: 'circle', quadrant: 'TL' }] : [],
          no_shape: !seenBlank,
        });
        continue;
      }
      const cols = wrongColumns[n] || [];
      const noShape = noShapePlates.includes(n);
      out.push({
        plate: n,
        symbols: p.symbols.map((s) => ({ ...s })),
        answers: noShape ? [] : p.symbols.map((s) => (
          cols.includes(s.column) ? wrongFor(s, p) : { shape: s.shape, quadrant: s.quadrant }
        )),
        no_shape: noShape,
        response_time_ms: 1200,
      });
    }
    return out;
  }

  const allCorrect = responses();
  let r = E.scoreHrrSession(allCorrect);
  assert.strictEqual(r.classification, 'normal');
  assert.strictEqual(r.early_stopped, true);
  pass('Đúng 6/6 Screening → dừng sớm normal', `classification=${r.classification}`);

  r = E.scoreHrrSession(responses({ wrongColumns: { 1: [null] } }));
  assert.strictEqual(r.classification, 'invalid_demo');
  pass('Sai Demo → invalid_demo');

  r = E.scoreHrrSession(responses({ seenBlank: true }));
  assert.strictEqual(r.classification, 'invalid_demo');
  pass('Thấy hình ở Blank #4 → invalid_demo');

  // Protan tới Plate 14
  r = E.scoreHrrSession(responses({
    wrongColumns: { 7: ['protan'], 8: ['protan'], 9: ['protan'], 10: ['protan'], 11: ['protan'], 12: ['protan'], 13: ['protan'], 14: ['protan'] },
  }));
  assert.strictEqual(r.classification, 'protan');
  assert.strictEqual(r.severity_estimate, 'mild');
  assert.strictEqual(r.errors_by_column.protan, 4);
  assert.strictEqual(r.errors_by_column.deutan, 0);
  pass('Sai R-G + lỗi Protan tới Plate 14 → protan / mild',
    `P=${r.errors_by_column.protan}, D=${r.errors_by_column.deutan}, last=${r.last_plate_missed}`);

  // Deutan tới Plate 17
  r = E.scoreHrrSession(responses({
    wrongColumns: {
      7: ['deutan'], 8: ['deutan'], 9: ['deutan'], 10: ['deutan'],
      11: ['deutan'], 12: ['deutan'], 13: ['deutan'], 14: ['deutan'],
      15: ['deutan'], 16: ['deutan'], 17: ['deutan'],
    },
  }));
  assert.strictEqual(r.classification, 'deutan');
  assert.strictEqual(r.severity_estimate, 'medium');
  assert.ok(r.errors_by_column.deutan > r.errors_by_column.protan);
  pass('Lỗi Deutan tới Plate 17 → deutan / medium',
    `D=${r.errors_by_column.deutan}, last=${r.last_plate_missed}`);

  // Strong: lỗi tới Plate 19
  r = E.scoreHrrSession(responses({
    wrongColumns: {
      7: ['protan'], 8: ['protan'], 9: ['protan'], 10: ['protan'],
      11: ['protan'], 12: ['protan'], 13: ['protan'], 14: ['protan'],
      15: ['protan'], 16: ['protan'], 17: ['protan'], 18: ['protan'], 19: ['protan'],
    },
  }));
  assert.strictEqual(r.classification, 'protan');
  assert.strictEqual(r.severity_estimate, 'strong');
  assert.strictEqual(r.last_plate_missed, 19);
  pass('Sai tới Plate 19 → strong', `last=${r.last_plate_missed}`);

  // Tritan tới Plate 22
  r = E.scoreHrrSession(responses({
    wrongColumns: { 5: ['tritan'], 6: ['tritan'], 21: ['tritan'], 22: ['tritan'] },
  }));
  assert.strictEqual(r.classification, 'tritan');
  assert.strictEqual(r.severity_estimate, 'medium');
  assert.ok(r.errors_by_column.tritan >= 4);
  pass('Sai B-Y tới Plate 22 → tritan / medium',
    `T=${r.errors_by_column.tritan}, last=${r.last_plate_missed}`);

  // Protan = Deutan
  r = E.scoreHrrSession(responses({
    wrongColumns: {
      7: ['protan', 'deutan'], 8: ['protan', 'deutan'], 9: ['protan', 'deutan'], 10: ['protan', 'deutan'],
      11: ['protan', 'deutan'], 12: ['protan', 'deutan'], 13: ['protan', 'deutan'], 14: ['protan', 'deutan'],
    },
  }));
  assert.strictEqual(r.classification, 'red_green_unclassified');
  assert.strictEqual(r.errors_by_column.protan, r.errors_by_column.deutan);
  pass('Lỗi Protan = Deutan → red_green_unclassified',
    `P=${r.errors_by_column.protan}, D=${r.errors_by_column.deutan}`);

  // D-15 referral
  assert.strictEqual(E.scoreHrrSession(allCorrect).d15_referral.recommended, false);
  assert.strictEqual(r.d15_referral.recommended, true);
  pass('Gợi ý chuyển D-15 khi bất thường');

  console.log(`\nHRR engine: ALL PASS (${checks} nhóm kiểm tra)`);
})().catch((err) => {
  console.error('HRR engine: FAIL');
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
