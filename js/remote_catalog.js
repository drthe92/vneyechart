/**
 * remote_catalog.js — Single Source of Truth cho 33 bài Khám (khớp 100%
 * data-test của #menu-diagnostic trong index.html), chia 6 nhóm.
 * Không chứa logic đo, chỉ dữ liệu danh mục dùng chung Host/Remote.
 */

const RAW_GROUPS = [
  {
    id: 'far',
    label: 'Xa',
    title: 'Thị lực xa',
    items: [
      { id: 'far-vision-etdrs', label: 'ETDRS', title: 'ETDRS' },
      { id: 'far-vision-snellen', label: 'Snellen', title: 'Snellen' },
      { id: 'far-vision-unified', label: 'Bảng thị lực xa', title: 'Bảng thị lực xa' },
    ],
  },
  {
    id: 'near',
    label: 'Gần',
    title: 'Thị lực gần',
    items: [
      { id: 'near-vision-logmar', label: 'Bảng thị lực gần', title: 'Bảng thị lực gần' },
      { id: 'near-vision-npoint', label: 'N-points 40 cm', title: 'N-points 40 cm' },
      { id: 'near-fcc-grid', label: 'FCC gần 40 cm', title: 'FCC gần 40 cm (Lưới chữ thập)' },
    ],
  },
  {
    id: 'binocular',
    label: '2 mắt',
    title: 'Hai mắt & Điều tiết',
    items: [
      { id: 'astigmatism', label: 'Trục loạn thị', title: 'Trục loạn thị' },
      { id: 'binocular', label: 'Worth 4 Dot', title: 'Worth 4 Dot test (Chức năng hai mắt)' },
      { id: 'accommodation', label: 'Điều tiết', title: 'Điều tiết' },
      { id: 'jcc-simulation', label: 'JCC · Khúc xạ loạn thị', title: 'JCC · Khúc xạ loạn thị (Trụ chéo Jackson)' },
      { id: 'binocular-balance', label: 'Cân bằng cầu 2 mắt', title: 'Cân bằng cầu hai mắt (Binocular Balance)' },
      { id: 'emr-refraction-summary', label: 'Tóm tắt Khúc xạ', title: 'Tóm tắt Khúc xạ & Cover Test (EMR)' },
      { id: 'dynamic-vergence', label: 'Hợp thị Động', title: 'Biên độ Hợp thị Động' },
      { id: 'binocular-near-assessment', label: 'CISS · NPC · NRA/PRA', title: 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)' },
      { id: 'binocular-aniseikonia-cyclotorsion', label: 'Aniseikonia · Xoay trục', title: 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)' },
      { id: 'binocular-oculomotor-dem', label: 'Vận nhãn đọc số (DEM)', title: 'Vận nhãn đọc số kiểu DEM (DEM-Style)' },
    ],
  },
  {
    id: 'neuro',
    label: 'Võng mạc',
    title: 'Võng mạc & Thần kinh',
    items: [
      { id: 'retina-amsler', label: 'Amsler Grid', title: 'Amsler Grid' },
      { id: 'retina-ishihara', label: 'Ishihara Test', title: 'Ishihara Test' },
      { id: 'retina-hrr', label: 'Sắc giác HRR', title: 'Sắc giác HRR (Sàng lọc)' },
      { id: 'color-vision-d15', label: 'Sắc giác D-15', title: 'Sắc giác D-15 (Farnsworth–Munsell)' },
      { id: 'retina-pelli-robson', label: 'Pelli‑Robson', title: 'Pelli‑Robson' },
      { id: 'neuro-red-desat', label: 'Bão hoà màu đỏ', title: 'Bão hoà màu đỏ' },
      { id: 'neuro-okn', label: 'OKN Test', title: 'OKN Test' },
      { id: 'neuro-duochrome', label: 'Duochrome Test', title: 'Duochrome Test' },
      { id: 'schober-heterophoria', label: 'Schober Test', title: 'Schober Test (Heterophoria)' },
      { id: 'maddox-grid', label: 'Maddox Grid', title: 'Maddox Grid (Heterophoria)' },
    ],
  },
  {
    id: 'pediatric',
    label: 'Nhi',
    title: 'Nhi khoa',
    items: [
      { id: 'dynamic-fixation', label: 'Định thị Nhi khoa', title: 'Định thị Nhi khoa' },
      { id: 'hiding-heidi', label: 'Độ nhạy tương phản', title: 'Độ nhạy tương phản (Heidi)' },
    ],
  },
  {
    id: 'auto',
    label: 'Auto',
    title: 'Đo tự động (Auto)',
    items: [
      { id: 'far-vision-auto-distance-va', label: 'Auto Distance VA', title: 'Auto Distance VA' },
      { id: 'near-vision-auto-near-va', label: 'Auto Near VA', title: 'Auto Near VA' },
      { id: 'far-vision-auto-bcva-crowding', label: 'Auto BCVA (Nhược thị)', title: 'Auto BCVA (Nhược thị)' },
      { id: 'retina-auto-contrast-e', label: 'Auto Contrast E', title: 'Auto Contrast E' },
      { id: 'binocular-auto-stereo-random-dot', label: 'Auto Stereo Random Dot', title: 'Auto Stereo Random Dot' },
    ],
  },
];

export const REMOTE_TEST_GROUPS = Object.freeze(RAW_GROUPS.map((g) => Object.freeze({
  id: g.id,
  label: g.label,
  title: g.title,
  tests: Object.freeze(g.items.map((item) => Object.freeze({
    id: item.id,
    testId: item.id,
    label: item.label,
    title: item.title,
    group: g.id,
    groupLabel: g.label,
  }))),
})));

export const REMOTE_TEST_CATALOG = Object.freeze(
  REMOTE_TEST_GROUPS.flatMap((g) => g.tests)
);

export const REMOTE_TEST_IDS = Object.freeze(
  REMOTE_TEST_CATALOG.map((item) => item.id)
);

const BY_ID = new Map(REMOTE_TEST_CATALOG.map((item) => [item.id, item]));
const GROUP_BY_ID = new Map(REMOTE_TEST_GROUPS.map((g) => [g.id, g]));

export function isValidRemoteTestId(testId) {
  return BY_ID.has(String(testId || ''));
}

export function getRemoteTest(testId) {
  return BY_ID.get(String(testId || '')) || null;
}

export function getRemoteTestGroup(groupId) {
  return GROUP_BY_ID.get(String(groupId || '')) || null;
}

export function getRemoteTestsByGroup(groupId) {
  const group = getRemoteTestGroup(groupId);
  return group ? group.tests : Object.freeze([]);
}

export default REMOTE_TEST_CATALOG;
