/**
 * home_prescription_catalog.js — Danh mục metadata 13 bài M1–M13 cho form kê đơn
 * G3 (Tập tại nhà có giám sát) — Đợt 1.
 *
 * Hàm thuần, không đụng DOM/Remote. Tên bài khớp `this.gameName` của từng module
 * luyện tập để log tại nhà đồng nhất với EMR phòng khám.
 */

import {
  MODULE_IDS,
  MONOCULAR_MODULES,
  PHOTOSENSITIVE_MODULES,
  PHOTOSENSITIVE_SET,
} from './home_therapy_protocol.js';

const MONOCULAR_SET = new Set(MONOCULAR_MODULES);

const EYE_MODE_INSTRUCTION = {
  monocular: 'Bài đơn thị: BỊT MẮT LÀNH, KHÔNG đeo kính Đỏ–Xanh.',
  anaglyph: 'Bài phân thị: Đeo kính Phải Đỏ – Trái Xanh (mắt phải ĐỎ / mắt trái XANH).',
};

function levelParams() {
  return [
    {
      key: 'level', label: 'Cấp độ bắt đầu', type: 'number',
      min: 1, max: 10, step: 1, default: 1,
      help: 'Level 1–10 của bài tập.',
    },
    {
      key: 'allowAutoLevelUp', label: 'Cho phép tự lên level khi đạt', type: 'checkbox',
      default: true,
    },
    {
      key: 'maxLevelAllowed', label: 'Level tối đa cho phép', type: 'number',
      min: 1, max: 10, step: 1, default: 5,
      help: 'Chặn tự động mở level vượt quá giới hạn bác sĩ chỉ định.',
    },
  ];
}

function weakEyeParam() {
  return {
    key: 'weakEye', label: 'Mắt nhược thị', type: 'select',
    default: 'R',
    options: [
      { value: 'R', label: 'Mắt phải' },
      { value: 'L', label: 'Mắt trái' },
    ],
  };
}

function fellowContrastParam() {
  return {
    key: 'fellowContrast', label: 'Tương phản mắt lành (%)', type: 'number',
    min: 15, max: 100, step: 5, default: 30,
    help: '15–30% giúp phá ức chế mạnh hơn; 100% = tương phản đầy đủ.',
  };
}

function diopterParam(key, label, values, def) {
  return {
    key, label, type: 'select', default: String(def), advanced: true,
    options: values.map((v) => ({ value: String(v), label: `${v} Δ` })),
  };
}

/** Metadata đầy đủ cho 13 module (thứ tự M1 → M13). */
export const HOME_MODULE_CATALOG = Object.freeze([
  {
    moduleId: 'M1',
    name: 'M1: Hứng hạt (Anti-suppression)',
    shortName: 'Hứng hạt',
    icon: '🍎',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 8,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: [...levelParams(), weakEyeParam(), fellowContrastParam()],
  },
  {
    moduleId: 'M2',
    name: 'M2: Khớp khung (Flat Fusion)',
    shortName: 'Khớp khung',
    icon: '🧩',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 8,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: [...levelParams(), weakEyeParam(), fellowContrastParam()],
  },
  {
    moduleId: 'M3',
    name: 'M3: Vận nhãn (Vergence Tracker)',
    shortName: 'Vận nhãn',
    icon: '🔀',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 6,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: levelParams(),
  },
  {
    moduleId: 'M4',
    name: 'M4: Vận nhãn nhanh (Saccadic)',
    shortName: 'Vận nhãn nhanh',
    icon: '⚡',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 6,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: levelParams(),
  },
  {
    moduleId: 'M5',
    name: 'M5: Huấn luyện Thị giác nổi (RDS)',
    shortName: 'Thị giác nổi RDS',
    icon: '🧊',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 8,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: levelParams(),
  },
  {
    moduleId: 'M6',
    name: 'M6: Tập Phân Kỳ',
    shortName: 'Phân kỳ (BI)',
    icon: '↔️',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 8,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: [
      ...levelParams(),
      diopterParam('startDiopter', 'Lăng kính xuất phát', [2, 4, 6, 8], 2),
      diopterParam('targetDiopter', 'Lăng kính mục tiêu', [8, 10, 12, 15], 8),
    ],
  },
  {
    moduleId: 'M7',
    name: 'M7: Kích thích Lưới quay CAM (Monocular)',
    shortName: 'Lưới quay CAM',
    icon: '🌀',
    group: 'monocular',
    photosensitive: true,
    defaultDurationMin: 5,
    mandatoryWarning: '⚠️ BẮT BUỘC bịt mắt lành, KHÔNG đeo kính Đỏ–Xanh. Chống chỉ định: động kinh nhạy sáng.',
    params: levelParams(),
  },
  {
    moduleId: 'M8',
    name: 'M8: Khử hiện tượng chen chúc (Anti-Crowding)',
    shortName: 'Anti-Crowding',
    icon: '🔠',
    group: 'monocular',
    photosensitive: false,
    defaultDurationMin: 6,
    mandatoryWarning: '⚠️ BẮT BUỘC bịt mắt lành, KHÔNG đeo kính Đỏ–Xanh.',
    params: levelParams(),
  },
  {
    moduleId: 'M9',
    name: 'M9: Kích thích tế bào nón hoàng điểm (RED-Cone Stimulator)',
    shortName: 'RED-Cone',
    icon: '🔴',
    group: 'monocular',
    photosensitive: true,
    defaultDurationMin: 5,
    mandatoryWarning: '⚠️ BẮT BUỘC bịt mắt lành, TẮT ĐÈN phòng. Chống chỉ định: động kinh nhạy sáng.',
    params: levelParams(),
  },
  {
    moduleId: 'M10',
    name: 'M10: Kích thích phản xạ OKN (Optokinetic Nystagmus)',
    shortName: 'OKN',
    icon: '🚆',
    group: 'monocular',
    photosensitive: true,
    defaultDurationMin: 5,
    mandatoryWarning: '⚠️ BẮT BUỘC bịt mắt lành. Chống chỉ định: động kinh nhạy sáng.',
    params: [
      ...levelParams(),
      {
        key: 'direction', label: 'Hướng trôi sọc', type: 'select', default: 'LTR',
        options: [
          { value: 'LTR', label: 'Trái → Phải' },
          { value: 'RTL', label: 'Phải → Trái' },
        ],
      },
    ],
  },
  {
    moduleId: 'M11',
    name: 'M11: Học tri giác Gabor (Gabor Perceptual Learning)',
    shortName: 'Học tri giác Gabor',
    icon: '🦓',
    group: 'monocular',
    photosensitive: false,
    defaultDurationMin: 6,
    mandatoryWarning: '⚠️ BẮT BUỘC bịt mắt lành, KHÔNG đeo kính Đỏ–Xanh.',
    params: levelParams(),
  },
  {
    moduleId: 'M12',
    name: 'M12: Bám đuôi phân thị (Dichoptic Smooth Pursuit)',
    shortName: 'Bám đuôi phân thị',
    icon: '🎢',
    group: 'anaglyph',
    photosensitive: true,
    defaultDurationMin: 6,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh. Chống chỉ định: động kinh nhạy sáng.',
    params: [...levelParams(), weakEyeParam(), fellowContrastParam()],
  },
  {
    moduleId: 'M13',
    name: 'M13: Tập Hội Tụ',
    shortName: 'Hội tụ (BO)',
    icon: '👉👈',
    group: 'anaglyph',
    photosensitive: false,
    defaultDurationMin: 8,
    mandatoryWarning: '⚠️ Đeo kính Phải Đỏ – Trái Xanh trước khi tập.',
    params: [
      ...levelParams(),
      diopterParam('startDiopter', 'Lăng kính xuất phát', [3, 6, 9, 12, 15], 3),
      diopterParam('targetDiopter', 'Lăng kính mục tiêu', [15, 18, 21, 24, 27, 30], 15),
    ],
  },
]);

const CATALOG_BY_ID = new Map(HOME_MODULE_CATALOG.map((m) => [m.moduleId, m]));

/** Mẫu phác đồ dựng sẵn cho form kê đơn. */
export const HOME_PROTOCOL_TEMPLATES = Object.freeze({
  amblyopia: Object.freeze({
    id: 'amblyopia',
    label: 'Nhược thị',
    protocolType: 'amblyopia',
    postOpNoPatching: false,
    defaultModules: ['M7', 'M8', 'M1', 'M2'],
    schedule: { sessionsPerWeek: 5, targetSessionMinutes: 15, maxDailyMinutes: 30 },
  }),
  strabismus_postop: Object.freeze({
    id: 'strabismus_postop',
    label: 'Hậu phẫu Lác (Không bịt mắt)',
    protocolType: 'strabismus_postop',
    postOpNoPatching: true,
    defaultModules: ['M1', 'M2', 'M3', 'M4', 'M6', 'M13'],
    schedule: { sessionsPerWeek: 5, targetSessionMinutes: 15, maxDailyMinutes: 30 },
  }),
});

export function getModuleMeta(moduleId) {
  return CATALOG_BY_ID.get(moduleId) || null;
}

export function listModules() {
  return HOME_MODULE_CATALOG.slice();
}

export function isMonocularModule(moduleId) {
  return MONOCULAR_SET.has(moduleId);
}

export function isPhotosensitiveModule(moduleId) {
  return PHOTOSENSITIVE_SET.has(moduleId);
}

export function getProtocolTemplate(templateId) {
  return HOME_PROTOCOL_TEMPLATES[templateId] || HOME_PROTOCOL_TEMPLATES.amblyopia;
}

/** Giá trị mặc định cho params của một module. */
export function getDefaultParams(moduleId) {
  const meta = getModuleMeta(moduleId);
  const out = {};
  if (!meta) return out;
  meta.params.forEach((p) => {
    out[p.key] = p.default;
  });
  return out;
}

/**
 * Tạo danh sách items mặc định theo mẫu phác đồ (bỏ bài đơn thị nếu postOpNoPatching).
 */
export function buildTemplateItems(templateId, weakEye = 'R') {
  const tpl = getProtocolTemplate(templateId);
  return tpl.defaultModules
    .filter((m) => !(tpl.postOpNoPatching && isMonocularModule(m)))
    .map((moduleId, idx) => {
      const meta = getModuleMeta(moduleId);
      const params = getDefaultParams(moduleId);
      if ('weakEye' in params) params.weakEye = weakEye;
      return {
        itemId: `item-${idx + 1}`,
        moduleId,
        order: idx + 1,
        targetDurationMin: meta ? meta.defaultDurationMin : 8,
        sessionsPerWeek: tpl.schedule.sessionsPerWeek,
        params,
        note: '',
      };
    });
}

/** Hướng dẫn chế độ mắt cho phác đồ dựa trên danh sách bài đã chọn. */
export function buildEyeModeInstruction(items = [], weakEye = 'R') {
  const hasMono = items.some((it) => isMonocularModule(it && it.moduleId));
  const hasAna = items.some((it) => {
    const meta = getModuleMeta(it && it.moduleId);
    return meta && meta.group === 'anaglyph';
  });
  const parts = [];
  if (hasMono) parts.push(`Bài đơn thị: bịt mắt lành (mắt nhược thị: ${weakEye === 'L' ? 'trái' : 'phải'}), KHÔNG đeo kính Đỏ–Xanh.`);
  if (hasAna) parts.push('Bài phân thị: đeo kính Phải Đỏ – Trái Xanh.');
  if (!parts.length) return EYE_MODE_INSTRUCTION.anaglyph;
  return parts.join(' ');
}

/**
 * Hard gates an toàn lâm sàng (SPEC §3.2.2) dùng chung cho UI + test.
 * @returns {{ok:boolean, errors:string[], hasPhotosensitive:boolean, hasMonocular:boolean}}
 */
export function validateSafetyGate({
  protocolType = 'amblyopia',
  items = [],
  safety = {},
  postOpOverride = false,
} = {}) {
  const errors = [];
  const list = Array.isArray(items) ? items : [];
  const hasPhotosensitive = list.some((it) => isPhotosensitiveModule(it && it.moduleId));
  const hasMonocular = list.some((it) => isMonocularModule(it && it.moduleId));
  const postOpNoPatching = protocolType === 'strabismus_postop' || safety.postOpNoPatching === true;

  if (!list.length) errors.push('Chọn ít nhất 1 bài tập trong đơn.');
  if (hasPhotosensitive && safety.photosensitiveCleared !== true) {
    errors.push('Có bài nhạy sáng (M7/M9/M10/M12) nhưng chưa xác nhận sàng lọc động kinh nhạy sáng.');
  }
  if (postOpNoPatching && hasMonocular && !postOpOverride) {
    errors.push('Phác đồ Hậu phẫu Lác không bịt mắt: nhóm đơn thị M7–M11 bị khóa (cần bật ghi đè có xác nhận).');
  }
  return { ok: errors.length === 0, errors, hasPhotosensitive, hasMonocular };
}

export { MODULE_IDS, MONOCULAR_MODULES, PHOTOSENSITIVE_MODULES };
