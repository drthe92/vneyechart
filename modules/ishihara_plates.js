/**
 * ishihara_plates.js — Catalog + luật chấm điểm bộ bảng Ishihara v2
 * =================================================================
 *
 * Pure ES module (không DOM, không phụ thuộc app) để:
 *  - tách dữ liệu đáp án khỏi UI,
 *  - kiểm thử đơn vị / kiểm chứng trong tests/run-ui-smoke.js.
 *
 * Nguồn ảnh: xem generated/ishihara_color_test/LICENSES.md.
 *
 * Quy ước `type`:
 *   demo | transformation | vanishing | hidden | diagnostic | tracing
 *
 * Quy ước `mark` (do bác sĩ chấm):
 *   'correct' | 'rg' | 'none'                — bảng số/demo/hidden
 *   'both' | 'protan' | 'deutan' | 'none'    — bảng diagnostic
 *   'correct' | 'rg' | 'none'                — bảng tracing (không tính điểm)
 */

export const ISHIHARA_EYE_LABELS = {
  OD: 'OD — Mắt phải',
  OS: 'OS — Mắt trái',
  OU: 'OU — Hai mắt',
};

export const ISHIHARA_DISCLAIMER =
  'Sàng lọc trên màn hình — không thay thế sách in chuẩn / Anomaloscope. ' +
  'Không dùng làm căn cứ pháp lý duy nhất cho tuyển dụng hoặc cấp chứng nhận nghề nghiệp.';

const NUMERIC_OPTIONS = [
  { code: 'correct', label: 'Đúng', hintLabel: 'Đúng' },
  { code: 'rg', label: 'Nhầm Đỏ-Lục', hintLabel: 'Nhầm Đỏ-Lục' },
  { code: 'none', label: 'Không thấy', hintLabel: 'Không thấy' },
];

const HIDDEN_OPTIONS = [
  { code: 'correct', label: 'Không thấy số', hintLabel: 'Không thấy số (Đúng)' },
  { code: 'rg', label: 'Đọc được số', hintLabel: 'Đọc được số (nghi Đỏ-Lục)' },
  { code: 'none', label: 'Không rõ', hintLabel: 'Không rõ / không trả lời' },
];

const DIAGNOSTIC_OPTIONS = [
  { code: 'both', label: 'Đủ 2 số', hintLabel: 'Đủ 2 số' },
  { code: 'protan', label: 'Chỉ số phải (Protan)', hintLabel: 'Chỉ số phải (Protan)' },
  { code: 'deutan', label: 'Chỉ số trái (Deutan)', hintLabel: 'Chỉ số trái (Deutan)' },
  { code: 'none', label: 'Không thấy', hintLabel: 'Không thấy' },
];

const TRACING_OPTIONS = [
  { code: 'correct', label: 'Theo đúng đường', hintLabel: 'Theo đúng đường' },
  { code: 'rg', label: 'Không theo được', hintLabel: 'Không theo được' },
  { code: 'none', label: 'Không thấy', hintLabel: 'Không thấy' },
];

/** Helper tạo entry gọn, tránh lặp field. */
function plate(entry) {
  return {
    protan: null,
    deutan: null,
    rgDeficient: null,
    scored: true,
    presets: ['quick14', 'full24'],
    sourcePlate: entry.plateNo,
    ...entry,
  };
}

/**
 * 24 bảng của bộ v2 (thứ tự cố định theo preset full24).
 * `sourcePlate` = số bảng trong ấn bản 1937 dùng làm nguồn scan.
 * `normal` = đáp án người sắc giác bình thường; 'none' với bảng Hidden.
 */
export const ISHIHARA_PLATES = [
  plate({
    id: 'p01', plateNo: 1, file: 'plate_01_12.svg', type: 'demo',
    normal: '12', rgDeficient: '12', scored: false, sourcePlate: 1,
    options: NUMERIC_OPTIONS,
    note: 'Bảng mẫu — không tính vào mẫu số sàng lọc.',
  }),
  plate({
    id: 'p02', plateNo: 2, file: 'plate_02_8.svg', type: 'transformation',
    normal: '8', rgDeficient: '3', sourcePlate: 2, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p03', plateNo: 3, file: 'plate_03_29.svg', type: 'transformation',
    normal: '29', rgDeficient: '70', sourcePlate: 4, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p04', plateNo: 4, file: 'plate_04_5.svg', type: 'transformation',
    normal: '5', rgDeficient: '2', sourcePlate: 6, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p05', plateNo: 5, file: 'plate_05_3.svg', type: 'transformation',
    normal: '3', rgDeficient: '5', sourcePlate: 7, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p06', plateNo: 6, file: 'plate_06_15.svg', type: 'transformation',
    normal: '15', rgDeficient: '17', sourcePlate: 8, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p07', plateNo: 7, file: 'plate_07_74.svg', type: 'transformation',
    normal: '74', rgDeficient: '21', sourcePlate: 9, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p08', plateNo: 8, file: 'plate_08_6.svg', type: 'vanishing',
    normal: '6', rgDeficient: 'none', sourcePlate: 11, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p09', plateNo: 9, file: 'plate_09_45.svg', type: 'vanishing',
    normal: '45', rgDeficient: 'none', sourcePlate: 13, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p10', plateNo: 10, file: 'plate_10_5.svg', type: 'vanishing',
    normal: '5', rgDeficient: 'none', sourcePlate: 14, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p11', plateNo: 11, file: 'plate_11_7.svg', type: 'vanishing',
    normal: '7', rgDeficient: 'none', sourcePlate: 15, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p12', plateNo: 12, file: 'plate_12_16.svg', type: 'vanishing',
    normal: '16', rgDeficient: 'none', sourcePlate: 16, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p13', plateNo: 13, file: 'plate_13_73.svg', type: 'vanishing',
    normal: '73', rgDeficient: 'none', sourcePlate: 17, options: NUMERIC_OPTIONS,
  }),
  plate({
    id: 'p14', plateNo: 14, file: 'plate_14_5.svg', type: 'hidden',
    normal: 'none', rgDeficient: '5', sourcePlate: 18, options: HIDDEN_OPTIONS,
  }),
  plate({
    id: 'p15', plateNo: 15, file: 'plate_15_45.svg', type: 'hidden',
    normal: 'none', rgDeficient: '45', sourcePlate: 20, options: HIDDEN_OPTIONS,
  }),
  plate({
    id: 'p16', plateNo: 16, file: 'plate_16_26.svg', type: 'diagnostic',
    normal: '26', rgDeficient: null, protan: '6', deutan: '2', sourcePlate: 22,
    options: DIAGNOSTIC_OPTIONS,
  }),
  plate({
    id: 'p17', plateNo: 17, file: 'plate_17_42.svg', type: 'diagnostic',
    normal: '42', rgDeficient: null, protan: '2', deutan: '4', sourcePlate: 23,
    options: DIAGNOSTIC_OPTIONS,
  }),
  plate({
    id: 'p18', plateNo: 18, file: 'plate_18_35.svg', type: 'diagnostic',
    normal: '35', rgDeficient: null, protan: '5', deutan: '3', sourcePlate: 24,
    options: DIAGNOSTIC_OPTIONS,
  }),
  plate({
    id: 'p19', plateNo: 19, file: 'plate_19_96.svg', type: 'diagnostic',
    normal: '96', rgDeficient: null, protan: '6', deutan: '9', sourcePlate: 25,
    options: DIAGNOSTIC_OPTIONS,
  }),
  plate({
    id: 'p20', plateNo: 20, file: 'plate_20_trace1.svg', type: 'tracing',
    normal: 'trace', rgDeficient: 'trace', scored: false, sourcePlate: 26,
    options: TRACING_OPTIONS,
  }),
  plate({
    id: 'p21', plateNo: 21, file: 'plate_21_trace2.svg', type: 'tracing',
    normal: 'trace', rgDeficient: 'trace', scored: false, sourcePlate: 27,
    options: TRACING_OPTIONS,
  }),
  plate({
    id: 'p22', plateNo: 22, file: 'plate_22_trace3.svg', type: 'tracing',
    normal: 'trace', rgDeficient: 'trace', scored: false, sourcePlate: 28,
    options: TRACING_OPTIONS,
  }),
  plate({
    id: 'p23', plateNo: 23, file: 'plate_23_trace4.svg', type: 'tracing',
    normal: 'trace', rgDeficient: 'trace', scored: false, sourcePlate: 29,
    options: TRACING_OPTIONS,
  }),
  plate({
    id: 'p24', plateNo: 24, file: 'plate_24_trace5.svg', type: 'tracing',
    normal: 'trace', rgDeficient: 'trace', scored: false, sourcePlate: 30,
    options: TRACING_OPTIONS,
  }),
];

export const ISHIHARA_PLATES_BY_ID = Object.freeze(
  Object.fromEntries(ISHIHARA_PLATES.map((p) => [p.id, p]))
);

/** Preset đợt 1. Nhi khoa + Tritan tách sang đợt 2. */
export const ISHIHARA_PRESETS = Object.freeze({
  quick14: Object.freeze({
    id: 'quick14',
    label: 'Sàng lọc 14 bảng',
    description: 'Khoảng 60 giây/mắt · 11 bảng sàng lọc + 2 bảng phân loại',
    plateIds: ['p01', 'p02', 'p03', 'p04', 'p05', 'p07', 'p08', 'p09', 'p12', 'p13', 'p14', 'p15', 'p16', 'p17'],
    screeningTypes: ['transformation', 'vanishing', 'hidden'],
    diagnosticIds: ['p16', 'p17'],
    default: true,
  }),
  full24: Object.freeze({
    id: 'full24',
    label: 'Đầy đủ 24 bảng',
    description: '17 bảng số + 2 bảng phân loại mở rộng + 5 bảng tracing',
    plateIds: ISHIHARA_PLATES.map((p) => p.id),
    screeningTypes: ['transformation', 'vanishing', 'hidden'],
    diagnosticIds: ['p16', 'p17', 'p18', 'p19'],
    default: false,
  }),
});

export const ISHIHARA_DEFAULT_PRESET = 'quick14';

const SCREENING_TYPES = new Set(['transformation', 'vanishing', 'hidden']);

function platesOfPreset(presetId) {
  const preset = ISHIHARA_PRESETS[presetId] || ISHIHARA_PRESETS[ISHIHARA_DEFAULT_PRESET];
  return preset.plateIds.map((id) => ISHIHARA_PLATES_BY_ID[id]).filter(Boolean);
}

/** Danh sách bảng (object) của preset. */
export function ishiharaPresetPlates(presetId) {
  return platesOfPreset(presetId);
}

/**
 * Chấm một phiên đo.
 * @param {{presetId?:string, marks?:Object<string,string>}} input
 * @returns {{
 *   presetId:string, presetLabel:string, demo:Object|null, demoMark:string|null,
 *   demoOk:boolean, demoWarning:string,
 *   screenTotal:number, screenCorrect:number, screenAnswered:number,
 *   complete:boolean, wrongCount:number, wrongPlates:Array,
 *   classification:'normal'|'borderline'|'abnormal'|'incomplete',
 *   classificationLabel:string, summary:string,
 *   axis:'none'|'protan'|'deutan'|'unspecified',
 *   axisLabel:string, diagnosticVotes:{protan:number,deutan:number,other:number},
 *   scoredPlateIds:string[]
 * }}
 */
export function scoreIshiharaSession({ presetId = ISHIHARA_DEFAULT_PRESET, marks = {} } = {}) {
  const preset = ISHIHARA_PRESETS[presetId] || ISHIHARA_PRESETS[ISHIHARA_DEFAULT_PRESET];
  const plates = platesOfPreset(preset.id);
  const demo = plates.find((p) => p.type === 'demo') || null;
  const demoMark = demo ? (marks[demo.id] || null) : null;
  const demoOk = demoMark === 'correct';
  const demoWarning = demoMark && demoMark !== 'correct'
    ? '⚠️ Sai bảng mẫu (12) — kiểm tra lại hiểu lệnh, thị lực quá thấp (< 20/200) hoặc nghi ngờ giả vờ (malingering); kết quả sàng lọc không đáng tin cậy'
    : '';

  const screening = plates.filter((p) => SCREENING_TYPES.has(p.type));
  const screenTotal = screening.length;
  const answered = screening.filter((p) => marks[p.id] != null);
  const screenCorrect = screening.filter((p) => marks[p.id] === 'correct').length;
  const wrongPlates = screening
    .filter((p) => marks[p.id] != null && marks[p.id] !== 'correct')
    .map((p) => ({
      id: p.id,
      plateNo: p.plateNo,
      mark: marks[p.id],
      label: (p.options.find((o) => o.code === marks[p.id]) || {}).label || marks[p.id],
    }));

  const complete = answered.length === screenTotal;
  let classification = 'incomplete';
  let classificationLabel = 'Chưa chấm đủ bảng sàng lọc';

  if (complete) {
    const thresholds = preset.id === 'full24'
      ? { normal: 13, borderline: 11 }
      : { normal: 10, borderline: 8 };
    if (screenCorrect >= thresholds.normal) {
      classification = 'normal';
      classificationLabel = 'Bình thường (trong giới hạn sàng lọc)';
    } else if (screenCorrect >= thresholds.borderline) {
      classification = 'borderline';
      classificationLabel = preset.id === 'full24'
        ? 'Giới hạn — cần đối chiếu bảng phân loại & khám lại'
        : 'Giới hạn / Nghi ngờ nhẹ — khuyến nghị khám lại bằng bộ 24 bảng';
    } else {
      classification = 'abnormal';
      classificationLabel = 'Bất thường — nghi ngờ rối loạn sắc giác Đỏ–Lục';
    }
  }

  const diagnostic = plates.filter((p) => p.type === 'diagnostic');
  let protanVotes = 0;
  let deutanVotes = 0;
  let otherVotes = 0;
  diagnostic.forEach((p) => {
    const m = marks[p.id];
    if (m === 'protan') protanVotes++;
    else if (m === 'deutan') deutanVotes++;
    else if (m != null && m !== 'both') otherVotes++;
  });

  let axis = 'none';
  let axisLabel = 'Không ghi nhận rối loạn Đỏ–Lục';
  if (protanVotes >= 2 && protanVotes > deutanVotes) {
    axis = 'protan';
    axisLabel = 'Gợi ý hướng Protan (đỏ)';
  } else if (deutanVotes >= 2 && deutanVotes > protanVotes) {
    axis = 'deutan';
    axisLabel = 'Gợi ý hướng Deutan (lục)';
  } else if (classification !== 'normal' || protanVotes + deutanVotes + otherVotes > 0) {
    axis = 'unspecified';
    axisLabel = 'Rối loạn Đỏ–Lục (chưa phân định rõ trục Protan/Deutan)';
  }

  const wrongText = wrongPlates.length
    ? wrongPlates.map((w) => `Bảng ${w.plateNo}`).join(', ')
    : 'Không có';

  let summary;
  if (!complete) {
    summary = `Chưa chấm đủ bảng sàng lọc (${answered.length}/${screenTotal}).`;
  } else if (classification === 'normal') {
    summary = `Bình thường — sắc giác Đỏ–Lục trong giới hạn sàng lọc (${screenCorrect}/${screenTotal} bảng sàng lọc đúng).`;
  } else if (classification === 'borderline') {
    summary = `Giới hạn (${screenCorrect}/${screenTotal}) — khuyến nghị khám lại bằng bộ 24 bảng.`;
  } else {
    summary = `Bất thường (${screenCorrect}/${screenTotal}) — nghi ngờ rối loạn sắc giác Đỏ–Lục.`;
  }
  if (demoWarning) summary = `${demoWarning}. ${summary}`;

  return {
    presetId: preset.id,
    presetLabel: preset.label,
    demo,
    demoMark,
    demoOk,
    demoWarning,
    screenTotal,
    screenCorrect,
    screenAnswered: answered.length,
    complete,
    wrongCount: wrongPlates.length,
    wrongPlates,
    wrongText,
    classification,
    classificationLabel,
    summary,
    axis,
    axisLabel,
    diagnosticVotes: { protan: protanVotes, deutan: deutanVotes, other: otherVotes },
    scoredPlateIds: screening.map((p) => p.id),
  };
}

/**
 * Cảnh báo bất đối xứng OD/OS.
 * @param {{screenCorrect:number,screenTotal:number,classification:string,presetId:string}} od
 * @param {same} os
 * @returns {{warning:string, diff:number, reason:string}|null}
 */
export function assessIshiharaAsymmetry(od, os) {
  if (!od || !os) return null;
  const diff = Math.abs(Number(od.screenCorrect) - Number(os.screenCorrect));
  const normalAbnormal =
    (od.classification === 'normal' && os.classification === 'abnormal') ||
    (od.classification === 'abnormal' && os.classification === 'normal');
  const samePreset = !od.presetId || !os.presetId || od.presetId === os.presetId;
  if ((samePreset && diff >= 3) || normalAbnormal) {
    return {
      diff,
      reason: normalAbnormal && diff < 3
        ? 'một mắt bình thường / một mắt bất thường'
        : `chênh ${diff} bảng đúng`,
      warning: '⚠️ Bất đối xứng sắc giác OD/OS — gợi ý rối loạn sắc giác mắc phải ' +
        '(bệnh lý dây thần kinh thị giác / hoàng điểm), khuyến nghị kiểm tra RAPD, ' +
        'Red Desaturation và OCT.',
    };
  }
  return null;
}
