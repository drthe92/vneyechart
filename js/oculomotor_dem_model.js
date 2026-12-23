/**
 * oculomotor_dem_model.js — Lõi dữ liệu dùng chung cho A5:
 * Vận nhãn đọc số kiểu DEM (DEM-Style) — bản mô phỏng sinh thuật toán.
 *
 * UMD classic script: gắn globalThis.OculomotorDemModel (dùng cho
 * modules/oculomotor_dem.js, clinical_interpretation.js, clinical_report.js,
 * emr_record_builder.js, remote_adapters.js) và module.exports (unit test Node).
 *
 * LƯU Ý PHÁP LÝ: Không chứa bất kỳ dãy số/bảng chuẩn nào của bộ DEM thương mại.
 * Toàn bộ ma trận số và khoảng cách ngang được sinh xác định bằng PRNG
 * Mulberry32 từ seed 32-bit (generatorVersion 'algo-v1').
 *
 * NGƯỠNG SÀNG LỌC: SCREENING_THRESHOLDS là mốc tham chiếu nội bộ ước lượng,
 * CHƯA KIỂM ĐỊNH lâm sàng — bác sĩ có thể tinh chỉnh trực tiếp các hằng số
 * trong object bên dưới. Không thay thế bộ công cụ DEM có bản quyền.
 */
(function attachOculomotorDemModel(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OculomotorDemModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildModel(root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const GENERATOR_VERSION = 'algo-v1';
  const TEST_ID = 'binocular-oculomotor-dem';
  const TEST_TYPE = 'Vận nhãn đọc số kiểu DEM (DEM-Style)';
  const TEST_SHORT_LABEL = 'Vận nhãn đọc số (DEM)';
  const DISTANCE_M = 0.4;

  const DISCLAIMER =
    'Bản mô phỏng vận nhãn đọc số kiểu DEM sinh bằng thuật toán — kết quả và ngưỡng tham chiếu phục vụ sàng lọc, không thay thế bộ công cụ DEM có bản quyền.';
  const THRESHOLD_NOTE =
    'Mốc sàng lọc tham chiếu nội bộ — chưa kiểm định lâm sàng, bác sĩ có thể tinh chỉnh.';

  const DIGITS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const SPACING_WEIGHTS = Object.freeze([1, 2, 3, 5]);
  const MIN_GAP_RATIO = 1.6; // khoảng trống tối thiểu ≥ 1.6× bề rộng 1 chữ số
  const MIN_GAP_PCT = 8; // tương ứng tỷ trọng nhỏ nhất sau chuẩn hóa (~9.09%)
  const MIN_SPACING_CV = 0.25;

  const FALLBACK_PX_PER_MM = 3.78;
  const DIGIT_SIZE_MM = Object.freeze({ normal: 2.4, large: 3.0 });
  // Chiều cao chữ số (cap height) ≈ 0.74 × font-size → quy đổi font-size CSS.
  const DIGIT_FONT_EM_FACTOR = 1.35;

  const CARD_DEFS = Object.freeze([
    Object.freeze({ id: 'pretest', label: 'Mẫu', fullLabel: 'Mẫu thử', count: 10, rows: 1, cols: 10 }),
    Object.freeze({ id: 'a', matrixKey: 'verticalA', label: 'Dọc A', fullLabel: 'Thẻ Dọc A', count: 40, rows: 20, cols: 2 }),
    Object.freeze({ id: 'b', matrixKey: 'verticalB', label: 'Dọc B', fullLabel: 'Thẻ Dọc B', count: 40, rows: 20, cols: 2 }),
    Object.freeze({ id: 'c', matrixKey: 'horizontalC', label: 'Ngang C', fullLabel: 'Thẻ Ngang C', count: 80, rows: 16, cols: 5 }),
  ]);

  const AGE_BANDS = Object.freeze([
    Object.freeze({ id: '6-7', label: '6–7 tuổi', shortLabel: '6–7' }),
    Object.freeze({ id: '8-9', label: '8–9 tuổi', shortLabel: '8–9' }),
    Object.freeze({ id: '10-11', label: '10–11 tuổi', shortLabel: '10–11' }),
    Object.freeze({ id: '12-13', label: '12–13 tuổi', shortLabel: '12–13' }),
    Object.freeze({ id: 'adult', label: '≥ 14 tuổi (Người lớn)', shortLabel: '≥ 14' }),
    Object.freeze({ id: 'none', label: 'Không áp mốc tuổi (chỉ xem Ratio)', shortLabel: 'Không áp mốc tuổi' }),
  ]);

  // ================================================================
  //  NGƯỠNG SÀNG LỌC NỘI BỘ — CHƯA KIỂM ĐỊNH
  //  Bác sĩ tinh chỉnh trực tiếp: vAdjSec (giây), ratio, errorsHigh.
  // ================================================================
  const SCREENING_THRESHOLDS = Object.freeze({
    '6-7': Object.freeze({ vAdjSec: 65, ratio: 1.55, errorsHigh: 10 }),
    '8-9': Object.freeze({ vAdjSec: 50, ratio: 1.40, errorsHigh: 5 }),
    '10-11': Object.freeze({ vAdjSec: 42, ratio: 1.30, errorsHigh: 5 }),
    '12-13': Object.freeze({ vAdjSec: 38, ratio: 1.25, errorsHigh: 3 }),
    adult: Object.freeze({ vAdjSec: 35, ratio: 1.20, errorsHigh: 3 }),
  });

  const TYPE_LABELS = Object.freeze({
    type_1: 'Type I — Trong giới hạn tham chiếu (DEM-Style)',
    type_2: 'Type II — Gợi ý rối loạn vận nhãn ngang (DEM-Style)',
    type_3: 'Type III — Gợi ý chậm tự động hóa gọi tên (DEM-Style)',
    type_4: 'Type IV — Kết hợp vận nhãn & tự động hóa (DEM-Style)',
    borderline: 'Ranh giới — Cần đối chiếu thêm (DEM-Style)',
    incomplete: 'Chưa đủ 3 thẻ để tính Ratio',
  });

  // ================================================================
  //  Helpers cơ bản
  // ================================================================

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round1(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    const sign = n < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(n) + Number.EPSILON) * 10) / 10;
  }

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return n;
    const sign = n < 0 ? -1 : 1;
    return sign * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
  }

  function toNonNegativeInt(value, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.round(n));
  }

  function normalizeSeed(seed) {
    const n = Number(seed);
    if (!Number.isFinite(n)) return 20261221;
    const u = Math.floor(Math.abs(n)) >>> 0;
    return u > 0 ? u : 20261221;
  }

  function generateSeed(previousSeed) {
    const prev = previousSeed != null ? normalizeSeed(previousSeed) : 0;
    let next = 0;
    for (let i = 0; i < 16 && (next === 0 || next === prev); i++) {
      const t = (typeof Date !== 'undefined' ? Date.now() : 0) >>> 0;
      const r = Math.floor(Math.random() * 0xffffffff) >>> 0;
      next = ((t ^ r ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
    }
    return next || (prev === 1 ? 2 : 1);
  }

  function normalizeFontScale(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    return s === 'large' || s === 'lon' || s === 'lớn' ? 'large' : 'normal';
  }

  function getFontScaleLabel(value) {
    return normalizeFontScale(value) === 'large' ? 'Lớn (~3.0 mm)' : 'Chuẩn (~2.4 mm)';
  }

  function normalizeAgeBand(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (!s) return 'none';
    if (s === '6-7' || s === '6–7' || s === '6_7' || /^6\s*[-–]\s*7/.test(s)) return '6-7';
    if (s === '8-9' || s === '8–9' || s === '8_9' || /^8\s*[-–]\s*9/.test(s)) return '8-9';
    if (s === '10-11' || s === '10–11' || s === '10_11' || /^10\s*[-–]\s*11/.test(s)) return '10-11';
    if (s === '12-13' || s === '12–13' || s === '12_13' || /^12\s*[-–]\s*13/.test(s)) return '12-13';
    if (s === 'adult' || s === '>=14' || s === '≥14' || s === '≥ 14' || s.includes('người lớn') || s.includes('nguoi lon')) return 'adult';
    if (s === 'none' || s.includes('ratio') || s.includes('không áp') || s.includes('khong ap')) return 'none';
    return 'none';
  }

  function getAgeBandLabel(id) {
    const found = AGE_BANDS.find((b) => b.id === normalizeAgeBand(id));
    return found ? found.label : AGE_BANDS[AGE_BANDS.length - 1].label;
  }

  function getAgeBandShortLabel(id) {
    const found = AGE_BANDS.find((b) => b.id === normalizeAgeBand(id));
    return found ? found.shortLabel : AGE_BANDS[AGE_BANDS.length - 1].shortLabel;
  }

  function inferAgeBand(age) {
    const n = Number(age);
    if (!Number.isFinite(n) || n < 6) return 'none';
    if (n < 8) return '6-7';
    if (n < 10) return '8-9';
    if (n < 12) return '10-11';
    if (n < 14) return '12-13';
    return 'adult';
  }

  function normalizeCardId(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'pretest' || s === 'pre' || s === 'mẫu' || s === 'mau' || s === '0') return 'pretest';
    if (s === 'a' || s === 'vertical_a' || s === 'verticala' || s === 'dọc a' || s === 'doc a' || s === '1') return 'a';
    if (s === 'b' || s === 'vertical_b' || s === 'verticalb' || s === 'dọc b' || s === 'doc b' || s === '2') return 'b';
    if (s === 'c' || s === 'horizontal_c' || s === 'horizontalc' || s === 'ngang c' || s === 'ngang' || s === '3') return 'c';
    return 'pretest';
  }

  function getCardLabel(id) {
    const found = CARD_DEFS.find((c) => c.id === normalizeCardId(id));
    return found ? found.label : CARD_DEFS[0].label;
  }

  function normalizeErrorType(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 's' || s === 'substitution' || s === 'sai' || s === 'err_s') return 's';
    if (s === 'o' || s === 'omission' || s === 'sót' || s === 'sot' || s === 'err_o') return 'o';
    if (s === 'a' || s === 'addition' || s === 'thêm' || s === 'them' || s === 'err_a') return 'a';
    if (s === 't' || s === 'transposition' || s === 'đảo' || s === 'dao' || s === 'err_t') return 't';
    return '';
  }

  function getErrorLabelKey(type) {
    const t = normalizeErrorType(type);
    if (t === 's') return 'Sai (S)';
    if (t === 'o') return 'Sót (O)';
    if (t === 'a') return 'Thêm (A)';
    if (t === 't') return 'Đảo (T)';
    return '';
  }

  // ================================================================
  //  PRNG Mulberry32 + bộ sinh ma trận xác định
  // ================================================================

  function mulberry32(seed) {
    let a = normalizeSeed(seed) >>> 0;
    return function next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function deriveSeed(seed, salt) {
    let h = (normalizeSeed(seed) ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) || 1;
  }

  function shuffleWithRng(array, rng) {
    const arr = array.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function buildBalancedCounts(length, rng) {
    const base = Math.floor(length / 9);
    const extra = length - base * 9;
    const extraDigits = shuffleWithRng(DIGITS, rng).slice(0, extra);
    const counts = {};
    DIGITS.forEach((d) => {
      counts[d] = base + (extraDigits.includes(d) ? 1 : 0);
    });
    return counts;
  }

  function isMonotonicTriple(a, b, c) {
    return Math.abs(b - a) === 1 && Math.abs(c - b) === 1 &&
      ((b - a) === (c - b));
  }

  /**
   * Sinh chuỗi chữ số cân bằng có ràng buộc:
   *  - không lặp liền kề theo chiều đọc
   *  - không có chuỗi tăng/giảm liên tiếp ±1 dài ≥ 3
   *  - rejectExtra(idx, arr, digit) cho ràng buộc riêng từng thẻ.
   */
  function buildConstrainedSequence(length, rng, rejectExtra) {
    const counts = buildBalancedCounts(length, rng);
    const result = [];

    function place(idx) {
      if (idx === length) return true;
      const candidates = DIGITS.filter((d) => counts[d] > 0);
      // Ưu tiên chữ số còn nhiều lượt để tránh dồn cuối; hoà thì theo thứ tự rng.
      const randomized = shuffleWithRng(candidates, rng);
      randomized.sort((a, b) => counts[b] - counts[a]);
      for (let i = 0; i < randomized.length; i++) {
        const d = randomized[i];
        if (idx > 0 && result[idx - 1] === d) continue;
        if (idx >= 2 && isMonotonicTriple(result[idx - 2], result[idx - 1], d)) continue;
        if (typeof rejectExtra === 'function' && rejectExtra(idx, result, d)) continue;
        result.push(d);
        counts[d] -= 1;
        if (place(idx + 1)) return true;
        counts[d] += 1;
        result.pop();
      }
      return false;
    }

    if (!place(0)) {
      throw new Error(`[OculomotorDemModel] Không sinh được chuỗi ${length} chữ số`);
    }
    return result;
  }

  function generateVerticalCard(seed, salt) {
    const rng = mulberry32(deriveSeed(seed, salt));
    // Đọc theo cột: 20 số cột trái rồi 20 số cột phải.
    const seq = buildConstrainedSequence(40, rng, (idx, arr, d) => {
      // Không trùng số cùng hàng giữa 2 cột (vị trí đối xứng idx và idx-20).
      if (idx >= 20 && arr[idx - 20] === d) return true;
      return false;
    });
    const col1 = seq.slice(0, 20);
    const col2 = seq.slice(20, 40);
    const grid = [];
    for (let r = 0; r < 20; r++) grid.push([col1[r], col2[r]]);
    return {
      rows: 20,
      cols: 2,
      columns: [col1, col2],
      grid,
      readingOrder: seq.slice(),
    };
  }

  function generateHorizontalSpacing(rng, prevWeights) {
    let weights = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      weights = shuffleWithRng(SPACING_WEIGHTS, rng);
      const sameAsPrev = prevWeights &&
        weights.every((w, i) => w === prevWeights[i]);
      if (!sameAsPrev) break;
    }
    const total = weights.reduce((sum, w) => sum + w, 0);
    const gaps = weights.map((w) => round2((w / total) * 100));
    const diff = round2(100 - gaps.reduce((sum, g) => sum + g, 0));
    gaps[gaps.length - 1] = round2(gaps[gaps.length - 1] + diff);
    const positions = [0];
    let acc = 0;
    for (let i = 0; i < 4; i++) {
      acc += gaps[i];
      positions.push(round2(acc));
    }
    positions[positions.length - 1] = 100;
    return { weights, gaps, positions };
  }

  function generateHorizontalCard(seed, salt) {
    const rngDigits = mulberry32(deriveSeed(seed, salt));
    // Đọc theo hàng từ trái sang phải (16 hàng × 5 số).
    const seq = buildConstrainedSequence(80, rngDigits, (idx, arr, d) => {
      // Không trùng số cùng cột ở 2 hàng kề nhau.
      if (idx >= 5 && arr[idx - 5] === d) return true;
      return false;
    });
    const rngSpacing = mulberry32(deriveSeed(seed, salt + 101));
    const rows = [];
    let prevWeights = null;
    for (let r = 0; r < 16; r++) {
      const digits = seq.slice(r * 5, r * 5 + 5);
      const spacing = generateHorizontalSpacing(rngSpacing, prevWeights);
      prevWeights = spacing.weights;
      rows.push({
        digits,
        weights: spacing.weights,
        gaps: spacing.gaps,
        positions: spacing.positions,
      });
    }
    const grid = rows.map((row) => row.digits.slice());
    return {
      rows: 16,
      cols: 5,
      grid,
      rowData: rows,
      readingOrder: seq.slice(),
    };
  }

  function generatePretest(seed, salt) {
    const rng = mulberry32(deriveSeed(seed, salt));
    const digits = buildConstrainedSequence(10, rng, null);
    return { rows: 1, cols: 10, digits };
  }

  function generateMatrix(seedInput) {
    const seed = normalizeSeed(seedInput);
    return {
      generatorVersion: GENERATOR_VERSION,
      seed,
      pretest: generatePretest(seed, 11),
      verticalA: generateVerticalCard(seed, 23),
      verticalB: generateVerticalCard(seed, 37),
      horizontalC: generateHorizontalCard(seed, 53),
    };
  }

  // ================================================================
  //  Cỡ chữ số vật lý theo mm + góc thị giác / kẹp khung
  // ================================================================

  function getDigitSizeMm(fontScale) {
    return DIGIT_SIZE_MM[normalizeFontScale(fontScale)];
  }

  function getDigitSizePx(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const fontScale = normalizeFontScale(opts.fontScale);
    const pxPerMmRaw = Number(opts.pxPerMm);
    const pxPerMm = Number.isFinite(pxPerMmRaw) && pxPerMmRaw > 0
      ? pxPerMmRaw
      : FALLBACK_PX_PER_MM;
    const rawPx = getDigitSizeMm(fontScale) * pxPerMm * DIGIT_FONT_EM_FACTOR;

    const stageW = Number(opts.stageW);
    const stageH = Number(opts.stageH);
    const cardId = normalizeCardId(opts.cardId);
    if (!(stageW > 0) || !(stageH > 0)) return rawPx;

    const pad = 72;
    const usableW = Math.max(80, stageW - pad);
    const usableH = Math.max(80, stageH - pad);
    let rows = 20;
    let maxByW = usableW / 5;
    if (cardId === 'pretest') {
      rows = 1;
      maxByW = usableW / 11;
    } else if (cardId === 'c') {
      rows = 16;
      maxByW = usableW / 11.4;
    }
    const maxByH = usableH / (rows * 1.45);
    const fitMax = Math.max(10, Math.min(maxByW, maxByH));
    return Math.min(rawPx, fitMax);
  }

  // ================================================================
  //  State, normalize, hasAnyData / hasCompleteData
  // ================================================================

  function emptyErrors() {
    return { s: 0, o: 0, a: 0, t: 0 };
  }

  function emptyCardState() {
    return { recorded: false, rawSec: 0, errors: emptyErrors() };
  }

  function emptyBehaviors() {
    return { headMovement: false, fingerPointing: false, lineLoss: false };
  }

  function emptyDemState(options = {}) {
    const opts = (options && typeof options === 'object') ? options : {};
    const cal = Number(opts.calibratedPxPerMm);
    return {
      schemaVersion: SCHEMA_VERSION,
      generatorVersion: GENERATOR_VERSION,
      seed: normalizeSeed(opts.seed),
      fontScale: normalizeFontScale(opts.fontScale),
      distanceM: DISTANCE_M,
      ageBand: normalizeAgeBand(opts.ageBand),
      calibratedPxPerMm: Number.isFinite(cal) && cal > 0 ? cal : null,
      cards: {
        a: emptyCardState(),
        b: emptyCardState(),
        c: emptyCardState(),
      },
      behaviors: emptyBehaviors(),
    };
  }

  function normalizeCardState(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const errSrc = (src.errors && typeof src.errors === 'object') ? src.errors : src;
    const rawSecNum = Number(src.rawSec != null ? src.rawSec : src.raw_sec);
    const rawSec = Number.isFinite(rawSecNum) && rawSecNum > 0 ? round1(rawSecNum) : 0;
    return {
      recorded: src.recorded === true,
      rawSec,
      errors: {
        s: clamp(toNonNegativeInt(errSrc.s != null ? errSrc.s : errSrc.S, 0), 0, 80),
        o: clamp(toNonNegativeInt(errSrc.o != null ? errSrc.o : errSrc.O, 0), 0, 80),
        a: clamp(toNonNegativeInt(errSrc.a != null ? errSrc.a : errSrc.A, 0), 0, 80),
        t: clamp(toNonNegativeInt(errSrc.t != null ? errSrc.t : errSrc.T, 0), 0, 80),
      },
    };
  }

  function unwrapPayload(input) {
    if (input && typeof input === 'object' && input.dem_oculomotor_payload &&
        typeof input.dem_oculomotor_payload === 'object') {
      return input.dem_oculomotor_payload;
    }
    return input;
  }

  function normalizeDemState(input) {
    const unwrapped = unwrapPayload(input);
    const src = (unwrapped && typeof unwrapped === 'object') ? unwrapped : {};
    const cardsSrc = (src.cards && typeof src.cards === 'object') ? src.cards : {};
    const behSrc = (src.behaviors && typeof src.behaviors === 'object') ? src.behaviors : {};
    const cal = Number(src.calibratedPxPerMm != null ? src.calibratedPxPerMm : src.pxPerMm);
    const out = {
      schemaVersion: SCHEMA_VERSION,
      generatorVersion: src.generatorVersion ? String(src.generatorVersion) : GENERATOR_VERSION,
      seed: normalizeSeed(src.seed),
      fontScale: normalizeFontScale(src.fontScale),
      distanceM: DISTANCE_M,
      ageBand: normalizeAgeBand(src.ageBand || src.age_band),
      calibratedPxPerMm: Number.isFinite(cal) && cal > 0 ? cal : null,
      cards: {
        a: normalizeCardState(cardsSrc.a || cardsSrc.A),
        b: normalizeCardState(cardsSrc.b || cardsSrc.B),
        c: normalizeCardState(cardsSrc.c || cardsSrc.C),
      },
      behaviors: {
        headMovement: behSrc.headMovement === true,
        fingerPointing: behSrc.fingerPointing === true,
        lineLoss: behSrc.lineLoss === true,
      },
    };
    return out;
  }

  function cardHasData(card) {
    if (!card) return false;
    if (card.recorded === true || card.rawSec > 0) return true;
    const e = card.errors || {};
    return (Number(e.s) || 0) + (Number(e.o) || 0) + (Number(e.a) || 0) + (Number(e.t) || 0) > 0;
  }

  function hasAnyData(input) {
    const s = normalizeDemState(input);
    return cardHasData(s.cards.a) || cardHasData(s.cards.b) || cardHasData(s.cards.c);
  }

  function hasCompleteData(input) {
    const s = normalizeDemState(input);
    return s.cards.a.recorded === true && s.cards.b.recorded === true && s.cards.c.recorded === true;
  }

  // ================================================================
  //  Công thức chấm điểm & guard biên
  // ================================================================

  function sumErrorObjects(list) {
    const total = emptyErrors();
    list.forEach((e) => {
      if (!e) return;
      total.s += Number(e.s) || 0;
      total.o += Number(e.o) || 0;
      total.a += Number(e.a) || 0;
      total.t += Number(e.t) || 0;
    });
    return total;
  }

  function adjustTime(rawSec, errorTotals) {
    const raw = Number(rawSec);
    const safeRaw = Number.isFinite(raw) && raw > 0 ? round1(raw) : 0;
    const o = clamp(toNonNegativeInt(errorTotals.o, 0), 0, 79);
    const a = clamp(toNonNegativeInt(errorTotals.a, 0), 0, 80);
    const nEff = 80 - o + a;
    if (safeRaw <= 0 || nEff < 10) {
      return { rawSec: safeRaw, adjSec: null, nEff, reliability: 'invalid' };
    }
    return {
      rawSec: safeRaw,
      adjSec: round1(safeRaw * (80 / nEff)),
      nEff,
      reliability: 'ok',
    };
  }

  function computeDemScores(input) {
    const s = normalizeDemState(input);
    const errA = s.cards.a.errors;
    const errB = s.cards.b.errors;
    const errC = s.cards.c.errors;
    const verticalErrors = sumErrorObjects([errA, errB]);
    const horizontalErrors = sumErrorObjects([errC]);
    const totalErrors = sumErrorObjects([verticalErrors, horizontalErrors]);
    const errorsV = verticalErrors.s + verticalErrors.o + verticalErrors.a + verticalErrors.t;
    const errorsH = horizontalErrors.s + horizontalErrors.o + horizontalErrors.a + horizontalErrors.t;
    const errorsTotal = errorsV + errorsH;

    const hasA = s.cards.a.recorded === true;
    const hasB = s.cards.b.recorded === true;
    const hasC = s.cards.c.recorded === true;
    const complete = hasA && hasB && hasC;

    let vRaw = null;
    let vAdj = null;
    let vAdjDetail = null;
    if (hasA && hasB) {
      vRaw = round1(s.cards.a.rawSec + s.cards.b.rawSec);
      vAdjDetail = adjustTime(vRaw, verticalErrors);
      vAdj = vAdjDetail.adjSec;
    }

    let hRaw = null;
    let hAdj = null;
    let hAdjDetail = null;
    if (hasC) {
      hRaw = round1(s.cards.c.rawSec);
      hAdjDetail = adjustTime(hRaw, horizontalErrors);
      hAdj = hAdjDetail.adjSec;
    }

    let ratio = null;
    if (vAdj != null && hAdj != null && vAdj > 0) {
      ratio = round2(hAdj / vAdj);
    }

    let reliability = 'ok';
    if ((hasA && hasB && vAdj === null) || (hasC && hAdj === null)) {
      reliability = 'invalid';
    } else if (!complete) {
      reliability = 'incomplete';
    }

    return {
      vRaw,
      vAdj,
      hRaw,
      hAdj,
      ratio,
      errorsV,
      errorsH,
      errorsTotal,
      reliability,
      errorTotals: {
        vertical: verticalErrors,
        horizontal: horizontalErrors,
        total: totalErrors,
      },
      nEffV: vAdjDetail ? vAdjDetail.nEff : null,
      nEffH: hAdjDetail ? hAdjDetail.nEff : null,
      complete,
    };
  }

  // ================================================================
  //  Phân loại định hướng 4 Type + Borderline / Incomplete
  // ================================================================

  function classifyFromComputed(state, computed) {
    const s = state;
    const c = computed;
    if (!s.cards.a.recorded || !s.cards.b.recorded || !s.cards.c.recorded) {
      return {
        code: 'incomplete',
        label: TYPE_LABELS.incomplete,
        summary: 'Chưa đủ 3 thẻ để tính Ratio.',
        warning: '',
      };
    }
    if (c.reliability === 'invalid' || c.vAdj == null || c.hAdj == null || c.ratio == null) {
      return {
        code: 'borderline',
        label: TYPE_LABELS.borderline,
        summary: 'Bỏ sót quá nhiều hoặc thời gian không hợp lệ — cần đo lại trước khi kết luận.',
        warning: '',
      };
    }
    if (s.ageBand === 'none') {
      return {
        code: 'borderline',
        label: TYPE_LABELS.borderline,
        summary: `Chưa áp mốc tuổi — chỉ tham khảo Ratio ${c.ratio.toFixed(2)}; chọn nhóm tuổi để phân loại đầy đủ.`,
        warning: '',
      };
    }

    const t = SCREENING_THRESHOLDS[s.ageBand] || SCREENING_THRESHOLDS.adult;
    const slow = c.vAdj > t.vAdjSec;
    const elevated = c.ratio > t.ratio;
    const highErrors = c.errorsTotal >= t.errorsHigh;
    const lineLoss = s.behaviors.lineLoss === true;
    const abnormalObservation = highErrors || lineLoss;

    let code;
    if (slow && elevated) code = 'type_4';
    else if (!slow && elevated) code = 'type_2';
    else if (slow && !elevated) code = 'type_3';
    else code = abnormalObservation ? 'borderline' : 'type_1';

    const warningParts = [];
    if (highErrors) warningParts.push(`lỗi cao (${c.errorsTotal} ≥ ${t.errorsHigh})`);
    if (lineLoss) warningParts.push('ghi nhận mất dòng');
    if (s.behaviors.headMovement) warningParts.push('lắc đầu');
    if (s.behaviors.fingerPointing) warningParts.push('dùng ngón tay dò');

    const summary = `V_adj ${c.vAdj.toFixed(1)} s (${slow ? '>' : '≤'} ${t.vAdjSec} s), ` +
      `Ratio ${c.ratio.toFixed(2)} (${elevated ? '>' : '≤'} ${t.ratio.toFixed(2)}), ` +
      `tổng lỗi ${c.errorsTotal}.` +
      (warningParts.length ? ` Ghi nhận: ${warningParts.join(', ')}.` : '');

    return {
      code,
      label: TYPE_LABELS[code],
      summary,
      warning: warningParts.join(' · '),
    };
  }

  function classifyDemResult(input) {
    const s = normalizeDemState(input);
    return classifyFromComputed(s, computeDemScores(s));
  }

  // ================================================================
  //  Nhận định lâm sàng tham chiếu
  // ================================================================

  function interpretDemResult(result) {
    if (!result || typeof result !== 'object') {
      return `— Chưa đo Vận nhãn đọc số (DEM-Style). ${DISCLAIMER}`;
    }
    const hasStructured = !!(result.dem_oculomotor_payload || result.cards);
    if (hasStructured) {
      const s = normalizeDemState(result);
      if (!hasAnyData(s)) return `— Chưa đo Vận nhãn đọc số (DEM-Style). ${DISCLAIMER}`;
      const c = computeDemScores(s);
      const cls = classifyFromComputed(s, c);
      return `${cls.label}: ${cls.summary} ${THRESHOLD_NOTE} ${DISCLAIMER}`;
    }
    const metrics = result.clinical_metrics;
    if (metrics && typeof metrics === 'object') {
      const label = metrics['Phân loại tham chiếu'] || '';
      const ratio = metrics['Tỷ lệ Ngang/Dọc (Ratio H/V)'] || '';
      const errors = metrics['Tổng lỗi (S/O/A/T)'] || '';
      if (label) {
        let text = `${label}`;
        if (ratio) text += ` · Ratio: ${ratio}`;
        if (errors) text += ` · Lỗi: ${errors}`;
        return `${text}. ${THRESHOLD_NOTE} ${DISCLAIMER}`;
      }
    }
    return `— Chưa đo Vận nhãn đọc số (DEM-Style). ${DISCLAIMER}`;
  }

  // ================================================================
  //  Payload EMR phẳng + payload cấu trúc schemaVersion 1
  // ================================================================

  function formatCardMetric(card) {
    if (!card || card.recorded !== true) return 'Chưa đo';
    const e = card.errors;
    return `${card.rawSec.toFixed(1)} s (Lỗi: S${e.s} O${e.o} A${e.a} T${e.t})`;
  }

  function formatBehaviors(behaviors) {
    const labels = [];
    if (behaviors.headMovement) labels.push('Lắc đầu');
    if (behaviors.fingerPointing) labels.push('Dùng ngón tay dò');
    if (behaviors.lineLoss) labels.push('Mất dòng');
    return labels.length ? labels.join(', ') : 'Không ghi nhận';
  }

  function buildDemEmrPayload(input, options = {}) {
    const s = normalizeDemState(input);
    const opts = (options && typeof options === 'object') ? options : {};
    const computed = computeDemScores(s);
    const classification = classifyFromComputed(s, computed);
    const et = computed.errorTotals.total;
    const timestamp = opts.timestamp != null ? Number(opts.timestamp) : Date.now();
    const recordedRawSum =
      (s.cards.a.recorded ? s.cards.a.rawSec : 0) +
      (s.cards.b.recorded ? s.cards.b.rawSec : 0) +
      (s.cards.c.recorded ? s.cards.c.rawSec : 0);

    const metrics = {
      'Khoảng cách (m)': DISTANCE_M,
      'Bộ số (thuật toán)': `DEM-Style ${GENERATOR_VERSION} #${s.seed}`,
      'Cỡ chữ hiển thị': getFontScaleLabel(s.fontScale),
      'Nhóm tuổi tham chiếu': s.ageBand === 'none'
        ? 'Không áp mốc tuổi'
        : getAgeBandLabel(s.ageBand),
      'Dọc A (40 số)': formatCardMetric(s.cards.a),
      'Dọc B (40 số)': formatCardMetric(s.cards.b),
      'Thời gian Dọc hiệu chỉnh (V_adj)': computed.vAdj != null
        ? `${computed.vAdj.toFixed(1)} s (thô ${computed.vRaw.toFixed(1)} s)`
        : ((s.cards.a.recorded && s.cards.b.recorded)
          ? 'Không hợp lệ (bỏ sót quá nhiều hoặc thời gian không hợp lệ)'
          : 'Chưa đủ 2 thẻ Dọc'),
      'Ngang C (80 số)': formatCardMetric(s.cards.c),
      'Thời gian Ngang hiệu chỉnh (H_adj)': computed.hAdj != null
        ? `${computed.hAdj.toFixed(1)} s (thô ${computed.hRaw.toFixed(1)} s)`
        : (s.cards.c.recorded
          ? 'Không hợp lệ (bỏ sót quá nhiều hoặc thời gian không hợp lệ)'
          : 'Chưa đo'),
      'Tỷ lệ Ngang/Dọc (Ratio H/V)': computed.ratio != null
        ? computed.ratio.toFixed(2)
        : 'Chưa đủ 3 thẻ',
      'Tổng lỗi (S/O/A/T)': `${computed.errorsTotal} (S${et.s} · O${et.o} · A${et.a} · T${et.t})`,
      'Quan sát hành vi': formatBehaviors(s.behaviors),
      'Phân loại tham chiếu': classification.label,
    };

    const payload = {
      testId: TEST_ID,
      test_type: TEST_TYPE,
      timestamp,
      duration_ms: Math.round(recordedRawSum * 1000),
      eye_tested: 'OU',
      distance_mode: 'near',
      distance_m: DISTANCE_M,
      clinical_metrics: metrics,
      dem_oculomotor_payload: {
        schemaVersion: SCHEMA_VERSION,
        generatorVersion: GENERATOR_VERSION,
        seed: s.seed,
        fontScale: s.fontScale,
        distanceM: DISTANCE_M,
        ageBand: s.ageBand,
        calibratedPxPerMm: s.calibratedPxPerMm,
        cards: {
          a: normalizeCardState(s.cards.a),
          b: normalizeCardState(s.cards.b),
          c: normalizeCardState(s.cards.c),
        },
        computed: {
          vRaw: computed.vRaw,
          vAdj: computed.vAdj,
          hRaw: computed.hRaw,
          hAdj: computed.hAdj,
          ratio: computed.ratio,
          errorsV: computed.errorsV,
          errorsH: computed.errorsH,
          errorsTotal: computed.errorsTotal,
          reliability: computed.reliability,
        },
        behaviors: {
          headMovement: s.behaviors.headMovement === true,
          fingerPointing: s.behaviors.fingerPointing === true,
          lineLoss: s.behaviors.lineLoss === true,
        },
        classification: {
          code: classification.code,
          label: classification.label,
          summary: classification.summary,
        },
      },
    };
    return payload;
  }

  // ================================================================
  //  Hydrate bản ghi mới nhất đúng phiên
  // ================================================================

  function isDemResult(result) {
    if (!result || typeof result !== 'object') return false;
    return result.testId === TEST_ID || result.test_id === TEST_ID ||
      result.test_type === TEST_TYPE ||
      !!result.dem_oculomotor_payload;
  }

  function hydrateDemFromExam(exam) {
    if (!exam || typeof exam !== 'object') return null;
    const results = Array.isArray(exam.results) ? exam.results : [];
    if (!results.length) return null;
    const start = Number(exam.startTime) || 0;
    const matches = [];
    results.forEach((r, index) => {
      if (!isDemResult(r)) return;
      const tsRaw = r.timestamp != null ? new Date(r.timestamp).getTime() : NaN;
      const ts = Number.isFinite(tsRaw) ? tsRaw : index;
      if (start && (!Number.isFinite(tsRaw) || tsRaw < start)) return;
      matches.push({ r, index, ts });
    });
    if (!matches.length) return null;
    matches.sort((a, b) => (a.ts - b.ts) || (a.index - b.index));
    const latest = matches[matches.length - 1].r;
    const payload = latest.dem_oculomotor_payload || latest;
    return normalizeDemState(payload);
  }

  return {
    SCHEMA_VERSION,
    GENERATOR_VERSION,
    TEST_ID,
    TEST_TYPE,
    TEST_SHORT_LABEL,
    DISTANCE_M,
    DISCLAIMER,
    THRESHOLD_NOTE,
    DIGITS,
    SPACING_WEIGHTS,
    MIN_GAP_RATIO,
    MIN_GAP_PCT,
    MIN_SPACING_CV,
    FALLBACK_PX_PER_MM,
    DIGIT_SIZE_MM,
    DIGIT_FONT_EM_FACTOR,
    CARD_DEFS,
    AGE_BANDS,
    SCREENING_THRESHOLDS,
    TYPE_LABELS,
    clamp,
    round1,
    round2,
    normalizeSeed,
    generateSeed,
    normalizeFontScale,
    getFontScaleLabel,
    normalizeAgeBand,
    getAgeBandLabel,
    getAgeBandShortLabel,
    inferAgeBand,
    normalizeCardId,
    getCardLabel,
    normalizeErrorType,
    getErrorLabelKey,
    mulberry32,
    deriveSeed,
    generateMatrix,
    getDigitSizeMm,
    getDigitSizePx,
    emptyErrors,
    emptyCardState,
    emptyBehaviors,
    emptyDemState,
    normalizeCardState,
    normalizeDemState,
    cardHasData,
    hasAnyData,
    hasCompleteData,
    computeDemScores,
    classifyFromComputed,
    classifyDemResult,
    interpretDemResult,
    formatCardMetric,
    formatBehaviors,
    buildDemEmrPayload,
    isDemResult,
    hydrateDemFromExam,
  };
});
