/**
 * ui_helpers.js — 3 helper UI dùng chung cho mọi module.
 *
 * Đợt 0: file mới, CHƯA module nào gọi. Không có side effect lên DOM.
 * ES module thuần (vanilla, không framework). Đồng thời gắn `window.VTUI`
 * để các script không-module có thể dùng sau này.
 *
 * Quy ước chung:
 * - renderNoSessionBanner  → HTML banner "Chưa mở phiên khám" (chuỗi thuần).
 * - confirmDestructiveAction → Promise<boolean>, ưu tiên window.showGlobalConfirm.
 * - setSaveButtonState     → cập nhật 1 nút Lưu theo trạng thái chuẩn.
 */

const DEFAULT_NO_SESSION_MESSAGE =
  '⚠️ Chưa mở phiên khám. Bắt đầu khám để lưu kết quả vào hồ sơ bệnh án.';

const SAVE_STATE_LABELS = {
  idle: 'Lưu kết quả',
  saving: 'Đang lưu…',
  saved: 'Đã lưu ✓',
  blocked: 'Lưu kết quả',
};

/** Escape chuỗi khi chèn vào HTML. */
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Chỉ giữ class an toàn (chữ, số, gạch ngang/gạch dưới, khoảng trắng). */
function sanitizeClassList(value) {
  return String(value || '')
    .split(/\s+/)
    .filter((name) => /^[A-Za-z0-9_-]+$/.test(name))
    .join(' ');
}

/**
 * Sinh HTML banner "Chưa mở phiên khám" (kèm nút Bắt đầu khám tùy chọn).
 * Hàm thuần: chỉ trả chuỗi, không chạm DOM.
 *
 * @param {Object} [options]
 * @param {string} [options.message]          Nội dung banner.
 * @param {string} [options.startLabel]       Nhãn nút mở phiên.
 * @param {boolean} [options.showStartButton] Hiện nút Bắt đầu khám (mặc định true).
 * @param {string} [options.bannerId]         id cho banner (tùy chọn).
 * @param {string} [options.startButtonId]    id cho nút bắt đầu (tùy chọn).
 * @param {string} [options.startButtonTestId] data-test cho nút bắt đầu (tùy chọn).
 * @param {string} [options.extraClass]       class bổ sung cho banner (tùy chọn).
 * @param {boolean} [options.hidden]          Ẩn banner bằng thuộc tính hidden (tùy chọn).
 * @returns {string} HTML string.
 */
export function renderNoSessionBanner(options = {}) {
  const {
    message = DEFAULT_NO_SESSION_MESSAGE,
    startLabel = 'Bắt đầu khám',
    showStartButton = true,
    bannerId = '',
    startButtonId = '',
    startButtonTestId = '',
    extraClass = '',
    hidden = false,
  } = options;

  const classes = ['vt-banner', 'vt-banner--warning', 'vt-no-session-banner'];
  const extra = sanitizeClassList(extraClass);
  if (extra) classes.push(extra);

  const idAttr = bannerId ? ` id="${escapeHtml(bannerId)}"` : '';
  const textIdAttr = bannerId ? ` id="${escapeHtml(bannerId)}-text"` : '';
  const buttonIdAttr = startButtonId ? ` id="${escapeHtml(startButtonId)}"` : '';
  const buttonTestAttr = startButtonTestId
    ? ` data-test="${escapeHtml(startButtonTestId)}"`
    : '';

  const actionButton = showStartButton
    ? `<button type="button" class="vt-btn vt-btn--primary"${buttonIdAttr}${buttonTestAttr} data-vt-action="start-exam">${escapeHtml(startLabel)}</button>`
    : '';

  return (
    `<div class="${classes.join(' ')}"${idAttr} role="status"${hidden ? ' hidden' : ''}>` +
    `<span class="vt-banner__text"${textIdAttr}>${escapeHtml(message)}</span>` +
    (actionButton ? `<span class="vt-banner__actions">${actionButton}</span>` : '') +
    '</div>'
  );
}

/**
 * Hỏi xác nhận trước thao tác phá hủy dữ liệu (xóa/reset/đổi hướng).
 * Ưu tiên `window.showGlobalConfirm`; hỗ trợ cả bản callback và bản Promise.
 * Không có UI nào khả dụng → trả false (an toàn, không tự xóa dữ liệu).
 *
 * @param {Object} [options]
 * @param {string} [options.title='Xác nhận thao tác']  Tiêu đề modal.
 * @param {string} [options.message]                    Câu hỏi xác nhận.
 * @param {string} [options.confirmLabel='Đồng ý']      Nhãn nút đồng ý.
 * @param {string} [options.cancelLabel='Hủy']          Nhãn nút hủy.
 * @param {string} [options.type='warning']             info | success | warning | error.
 * @returns {Promise<boolean>}
 */
export function confirmDestructiveAction(options = {}) {
  const {
    title = 'Xác nhận thao tác',
    message = 'Thao tác này có thể xóa kết quả đang đo dở. Bạn có chắc muốn tiếp tục?',
    confirmLabel = 'Đồng ý',
    cancelLabel = 'Hủy',
    type = 'warning',
  } = options;

  if (typeof window === 'undefined') return Promise.resolve(false);

  const showGlobalConfirm = window.showGlobalConfirm;
  if (typeof showGlobalConfirm === 'function') {
    return new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        resolve(Boolean(result));
      };

      let returned;
      try {
        returned = showGlobalConfirm(message, {
          title,
          confirmText: confirmLabel,
          cancelText: cancelLabel,
          type,
          onConfirm: () => done(true),
          onCancel: () => done(false),
        });
      } catch (_err) {
        done(false);
        return;
      }

      // Tương thích phiên bản showGlobalConfirm trả Promise thay vì overlay.
      if (returned && typeof returned.then === 'function') {
        returned.then(done, () => done(false));
      }
    });
  }

  if (typeof window.confirm === 'function') {
    try {
      return Promise.resolve(Boolean(window.confirm(message)));
    } catch (_err) {
      return Promise.resolve(false);
    }
  }

  return Promise.resolve(false);
}

/**
 * true khi có modal đang mở ở tầng --z-modal-top trở lên → dialog/confirm toàn
 * cục phải được nâng lên trên modal đó (tránh bị che như #start-exam-modal).
 * Hàm thuần, không chạm DOM.
 *
 * @param {number} topZIndex
 * @param {Array<number|string>} openModalZIndexes
 * @returns {boolean}
 */
export function shouldStackDialogOverTopLayer(topZIndex, openModalZIndexes) {
  const top = Number(topZIndex);
  if (!Number.isFinite(top) || top <= 0 || !Array.isArray(openModalZIndexes)) return false;
  return openModalZIndexes.some((value) => {
    const z = Number(value);
    return Number.isFinite(z) && z >= top;
  });
}

/**
 * Gắn class nâng dialog/confirm lên trên modal đang mở nếu modal đó ở tầng
 * --z-modal-top (vd #start-exam-modal, #day-detail-modal, .cc-modal-overlay).
 * Base .vt-dialog-overlay vẫn giữ --z-modal 200 để không đổi thứ tự thông thường.
 *
 * @param {HTMLElement|null} overlay
 * @param {Document} [doc]
 * @param {Window} [win]
 * @returns {HTMLElement|null}
 */
export function applyDialogStacking(overlay, doc, win) {
  if (!overlay || !overlay.classList) return overlay || null;
  const d = doc || (typeof document !== 'undefined' ? document : null);
  const w = win || (typeof window !== 'undefined' ? window : null);
  if (!d || !w || typeof w.getComputedStyle !== 'function') return overlay;
  const root = d.documentElement;
  if (!root) return overlay;
  const rootStyle = w.getComputedStyle(root);
  const topZ = rootStyle && typeof rootStyle.getPropertyValue === 'function'
    ? parseFloat(rootStyle.getPropertyValue('--z-modal-top'))
    : NaN;
  if (!Number.isFinite(topZ) || topZ <= 0) return overlay;

  const nodes = typeof d.querySelectorAll === 'function'
    ? Array.from(d.querySelectorAll('.exam-modal, .home-modal, .vt-dialog-overlay, .cc-modal-overlay'))
    : [];
  const openZ = [];
  for (const el of nodes) {
    const st = w.getComputedStyle(el);
    if (!st || st.display === 'none' || st.visibility === 'hidden') continue;
    const z = parseFloat(st.zIndex);
    if (Number.isFinite(z)) openZ.push(z);
  }
  if (shouldStackDialogOverTopLayer(topZ, openZ)) {
    overlay.classList.add('vt-dialog-overlay--top');
  }
  return overlay;
}

/**
 * Cập nhật trạng thái 1 nút Lưu theo chuẩn chung.
 * Trạng thái: 'idle' | 'saving' | 'saved' | 'blocked'.
 *
 * Ưu tiên cập nhật phần tử `[data-vt-save-label]` bên trong nút (giữ icon);
 * nếu không có thì cập nhật textContent của nút.
 *
 * @param {HTMLElement|null} button
 * @param {'idle'|'saving'|'saved'|'blocked'} [state='idle']
 * @param {Object} [options]
 * @param {string} [options.idleLabel]     Nhãn khi chưa lưu.
 * @param {string} [options.savingLabel]   Nhãn khi đang lưu.
 * @param {string} [options.savedLabel]    Nhãn khi đã lưu.
 * @param {string} [options.blockedLabel]  Nhãn khi bị chặn (chưa mở phiên).
 * @param {boolean} [options.disabled]     Ép trạng thái disabled (tùy chọn).
 * @returns {HTMLElement|null}
 */
export function setSaveButtonState(button, state = 'idle', options = {}) {
  if (!button || !button.classList || !button.dataset) return null;

  const {
    idleLabel = SAVE_STATE_LABELS.idle,
    savingLabel = SAVE_STATE_LABELS.saving,
    savedLabel = SAVE_STATE_LABELS.saved,
    blockedLabel = SAVE_STATE_LABELS.blocked,
    disabled,
  } = options;

  const labels = {
    idle: idleLabel,
    saving: savingLabel,
    saved: savedLabel,
    blocked: blockedLabel,
  };
  const nextState = Object.prototype.hasOwnProperty.call(labels, state)
    ? state
    : 'idle';
  const label = labels[nextState];

  button.classList.toggle('is-saved', nextState === 'saved');
  button.classList.toggle('is-saving', nextState === 'saving');
  button.classList.toggle('is-blocked', nextState === 'blocked');
  button.dataset.saveState = nextState;

  const labelTarget = button.querySelector('[data-vt-save-label]');
  if (labelTarget) {
    labelTarget.textContent = label;
  } else {
    button.textContent = label;
  }

  const shouldDisable =
    typeof disabled === 'boolean'
      ? disabled
      : nextState === 'saving' || nextState === 'saved';

  button.disabled = shouldDisable;
  if (shouldDisable) {
    button.setAttribute('aria-disabled', 'true');
  } else {
    button.removeAttribute('aria-disabled');
  }

  return button;
}

// ============================================================
//  Đợt 2 — khung dùng chung cho nhóm Đo thị lực (Auto VA)
//  Hàm thuần: chỉ trả chuỗi HTML hoặc gắn listener đơn giản.
// ============================================================

/**
 * Khung Intro chuẩn (.vt-intro) — 1 h1 + 1 nút chính .vt-btn--primary.
 *
 * @param {Object} options
 * @param {string} [options.title]
 * @param {string} [options.description]
 * @param {string} [options.startId]        id nút Bắt đầu (giữ hook cũ).
 * @param {string} [options.startLabel]
 * @param {string} [options.startTestId]    data-test nút Bắt đầu.
 * @param {string} [options.testId]         data-test cho cả khung.
 * @param {string} [options.extraClass]
 * @returns {string}
 */
export function renderVaIntro(options = {}) {
  const {
    title = '',
    description = '',
    startId = '',
    startLabel = '▶ Bắt đầu',
    startTestId = '',
    testId = '',
    extraClass = '',
  } = options;

  const classes = ['vt-intro'];
  const extra = sanitizeClassList(extraClass);
  if (extra) classes.push(extra);

  const idAttr = startId ? ` id="${escapeHtml(startId)}"` : '';
  const testAttr = startTestId ? ` data-test="${escapeHtml(startTestId)}"` : '';
  const rootTest = testId ? ` data-test="${escapeHtml(testId)}"` : '';

  return (
    `<section class="${classes.join(' ')}"${rootTest}>` +
    (title ? `<h1 class="vt-intro__title">${escapeHtml(title)}</h1>` : '') +
    (description ? `<p class="vt-intro__text">${description}</p>` : '') +
    `<div class="vt-intro__actions">` +
    `<button type="button" class="vt-btn vt-btn--primary"${idAttr}${testAttr}>${escapeHtml(startLabel)}</button>` +
    '</div></section>'
  );
}

/**
 * Khung Prep chuẩn (nhắc che mắt) — cùng .vt-intro, có minh hoạ tuỳ chọn.
 *
 * @param {Object} options
 * @param {string} [options.eyeLabel]
 * @param {string} [options.message]
 * @param {string} [options.illustrationHtml]  HTML minh hoạ (đã có class .vt-intro__eye).
 * @param {string} [options.startId]
 * @param {string} [options.startLabel]
 * @param {string} [options.startTestId]
 * @param {string} [options.testId]
 * @param {string} [options.extraClass]
 * @returns {string}
 */
export function renderVaPrep(options = {}) {
  const {
    eyeLabel = '',
    message = '',
    illustrationHtml = '',
    startId = '',
    startLabel = '▶ Bắt đầu đo',
    startTestId = '',
    testId = '',
    extraClass = '',
  } = options;

  const classes = ['vt-intro', 'vt-intro--prep'];
  const extra = sanitizeClassList(extraClass);
  if (extra) classes.push(extra);

  const idAttr = startId ? ` id="${escapeHtml(startId)}"` : '';
  const testAttr = startTestId ? ` data-test="${escapeHtml(startTestId)}"` : '';
  const rootTest = testId ? ` data-test="${escapeHtml(testId)}"` : '';

  return (
    `<section class="${classes.join(' ')}"${rootTest}>` +
    (illustrationHtml || '') +
    (eyeLabel ? `<h1 class="vt-intro__title">👁️ ${escapeHtml(eyeLabel)}</h1>` : '') +
    (message ? `<p class="vt-intro__text">${escapeHtml(message)}</p>` : '') +
    `<div class="vt-intro__actions">` +
    `<button type="button" class="vt-btn vt-btn--primary"${idAttr}${testAttr}>${escapeHtml(startLabel)}</button>` +
    '</div></section>'
  );
}

/* ============================================================
   Pre-B9 B1 — HUD chuẩn dùng chung:
   - Trên (.vt-hud--top): thông tin 1 hàng ngang, màu nhạt.
   - Dưới (.vt-hud-bottom): thao tác 1–2 dòng + hướng dẫn tối thiểu
     + link docs (file docs phải có trong precache).
   ============================================================ */

/** Đường dẫn tài liệu nội bộ đã có trong sw-precache (offline không 404). */
export const VT_DOCS_HREF = {
  // Nhóm 1 — Thị lực nhìn xa
  etdrs: '/docs/etdrs_va.html',
  snellen: '/docs/snellen_va.html',
  farVaUnified: '/docs/far_va_unified.html',
  // Nhóm 2 — Thị lực nhìn gần
  nearVaLogmar: '/docs/near_va_logmar.html',
  nearNpoint: '/docs/near_npoint.html',
  fccNearGrid: '/docs/near_fcc_grid.html',
  // Nhóm 3 — Khúc xạ, điều tiết & hai mắt
  astigmatism: '/docs/astigmatism_dial.html',
  jcc: '/docs/jcc_simulation.html',
  binocularBalance: '/docs/binocular_balance.html',
  refractionSummary: '/docs/refraction_summary.html',
  binocularNear: '/docs/binocular_near_assessment.html',
  accommodation: '/docs/accommodation_test.html',
  worth4dot: '/docs/worth4dot.html',
  aniseikoniaCyclotorsion: '/docs/aniseikonia_cyclotorsion.html',
  oculomotorDem: '/docs/oculomotor_dem.html',
  dynamicVergence: '/docs/dynamic_vergence.html',
  // Nhóm 4 — Võng mạc, sắc giác & thần kinh
  amsler: '/docs/amsler_grid.html',
  pelliRobson: '/docs/pelli_robson.html',
  ishihara: '/docs/ishihara_clinical_guide.html',
  hrr: '/docs/hrr_color_vision.html',
  d15: '/docs/d15_clinical_guide.html',
  redDesat: '/docs/red_desat.html',
  okn: '/docs/okn_clinical_guide.html',
  duochrome: '/docs/duochrome_test.html',
  schober: '/docs/schober_test.html',
  maddox: '/docs/maddox_grid.html',
  // Nhóm 5 — Nhi khoa
  dynamicFixation: '/docs/dynamic_fixation.html',
  hidingHeidi: '/docs/hiding_heidi.html',
  // Nhóm 6 — Đo tự động (Auto)
  autoDistanceVa: '/docs/auto_distance_va.html',
  autoNearVa: '/docs/auto_near_va.html',
  autoBcvaCrowding: '/docs/auto_bcva_crowding.html',
  autoContrastE: '/docs/auto_contrast_e.html',
  autoStereoRds: '/docs/auto_stereo_rds.html',
  // Tài liệu chung & phác đồ
  overview: '/docs/overview.html',
  calibration: '/docs/calibration.html',
  shortcuts: '/docs/shortcuts.html',
  amblyopia: '/docs/amblyopia_protocol.html',
  postOpStrabismus: '/docs/post_op_strabismus_protocol.html',
};

const VT_TEST_DOCS_MAP = {
  'far-vision-etdrs': VT_DOCS_HREF.etdrs,
  'far-vision-snellen': VT_DOCS_HREF.snellen,
  'far-vision-unified': VT_DOCS_HREF.farVaUnified,
  'near-vision-logmar': VT_DOCS_HREF.nearVaLogmar,
  'near-vision-npoint': VT_DOCS_HREF.nearNpoint,
  'near-fcc-grid': VT_DOCS_HREF.fccNearGrid,
  'astigmatism': VT_DOCS_HREF.astigmatism,
  'jcc-simulation': VT_DOCS_HREF.jcc,
  'binocular-balance': VT_DOCS_HREF.binocularBalance,
  'emr-refraction-summary': VT_DOCS_HREF.refractionSummary,
  'binocular-near-assessment': VT_DOCS_HREF.binocularNear,
  'accommodation': VT_DOCS_HREF.accommodation,
  'binocular': VT_DOCS_HREF.worth4dot,
  'binocular-aniseikonia-cyclotorsion': VT_DOCS_HREF.aniseikoniaCyclotorsion,
  'binocular-oculomotor-dem': VT_DOCS_HREF.oculomotorDem,
  'dynamic-vergence': VT_DOCS_HREF.dynamicVergence,
  'retina-amsler': VT_DOCS_HREF.amsler,
  'retina-pelli-robson': VT_DOCS_HREF.pelliRobson,
  'retina-ishihara': VT_DOCS_HREF.ishihara,
  'retina-hrr': VT_DOCS_HREF.hrr,
  'color-vision-d15': VT_DOCS_HREF.d15,
  'neuro-red-desat': VT_DOCS_HREF.redDesat,
  'neuro-okn': VT_DOCS_HREF.okn,
  'neuro-duochrome': VT_DOCS_HREF.duochrome,
  'schober-heterophoria': VT_DOCS_HREF.schober,
  'maddox-grid': VT_DOCS_HREF.maddox,
  'dynamic-fixation': VT_DOCS_HREF.dynamicFixation,
  'hiding-heidi': VT_DOCS_HREF.hidingHeidi,
  'far-vision-auto-distance-va': VT_DOCS_HREF.autoDistanceVa,
  'near-vision-auto-near-va': VT_DOCS_HREF.autoNearVa,
  'far-vision-auto-bcva-crowding': VT_DOCS_HREF.autoBcvaCrowding,
  'retina-auto-contrast-e': VT_DOCS_HREF.autoContrastE,
  'binocular-auto-stereo-random-dot': VT_DOCS_HREF.autoStereoRds,
  'binocular-stereo': VT_DOCS_HREF.autoStereoRds,
};

/**
 * Tra cứu đường dẫn tài liệu hướng dẫn theo data-test ID của bài đo.
 * @param {string} testId
 * @returns {string}
 */
export function getDocsHrefForTest(testId) {
  return VT_TEST_DOCS_MAP[testId] || VT_DOCS_HREF.overview;
}

/**
 * Link tài liệu chuẩn đặt trong HUD dưới (nút ≥44px, tab mới).
 * @param {Object} options
 * @param {string} options.href
 * @param {string} [options.label]
 * @param {string} [options.testId]
 * @param {string} [options.id]
 * @param {string} [options.className]
 * @param {string} [options.title]
 * @returns {string}
 */
export function renderVtDocsLink(options = {}) {
  const {
    href = '',
    label = '📖 Hướng dẫn',
    testId = '',
    id = '',
    className = '',
    title = 'Mở hướng dẫn sử dụng (tab mới)',
  } = options;
  if (!href) return '';
  const classes = ['vt-btn', 'vt-btn--ghost', 'vt-hud-bottom__docs'];
  const extra = sanitizeClassList(className);
  if (extra) classes.push(extra);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const testAttr = testId ? ` data-test="${escapeHtml(testId)}"` : '';
  return (
    `<a${idAttr}${testAttr} class="${classes.join(' ')}" href="${escapeHtml(href)}" ` +
    `target="_blank" rel="noopener" title="${escapeHtml(title)}">${escapeHtml(label)}</a>`
  );
}

/**
 * HUD trên chuẩn: 1 hàng ngang thông tin, màu nhạt, không phần tử thao tác.
 *
 * @param {Object} options
 * @param {string} [options.id]
 * @param {string} [options.testId]
 * @param {string} [options.className]
 * @param {string} [options.title]
 * @param {string} [options.titleHtml]     HTML tiêu đề tùy biến (đã escape).
 * @param {string} [options.titleClass]
 * @param {string} [options.titleTag='h1']
 * @param {Array<{label?:string,value?:string,test?:string,id?:string,labelClass?:string,valueClass?:string}>} [options.items]
 * @param {string} [options.metaHtml]
 * @param {string} [options.extraHtml]
 * @param {string} [options.ariaLabel]
 * @returns {string}
 */
export function renderVtHudTop(options = {}) {
  const {
    id = '',
    testId = '',
    className = '',
    title = '',
    titleHtml = '',
    titleClass = '',
    titleTag = 'h1',
    items = [],
    metaHtml = '',
    extraHtml = '',
    ariaLabel = 'Thông số bài đo',
  } = options;
  const classes = ['vt-hud', 'vt-hud--top'];
  const extra = sanitizeClassList(className);
  if (extra) classes.push(extra);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const testAttr = testId ? ` data-test="${escapeHtml(testId)}"` : '';
  const titleNode = titleHtml
    ? titleHtml
    : (title
      ? `<${titleTag} class="vt-hud__title${titleClass ? ' ' + sanitizeClassList(titleClass) : ''}">${escapeHtml(title)}</${titleTag}>`
      : '');
  const chips = items.map((item) => {
    if (!item) return '';
    const itemTest = item.test ? ` data-test="${escapeHtml(item.test)}"` : '';
    const valueId = item.id ? ` id="${escapeHtml(item.id)}"` : '';
    const valueClass = `vt-hud__value${item.valueClass ? ' ' + sanitizeClassList(item.valueClass) : ''}`;
    const labelClass = `vt-hud__label${item.labelClass ? ' ' + sanitizeClassList(item.labelClass) : ''}`;
    return `<span class="vt-hud__chip"${itemTest}>` +
      (item.label ? `<span class="${labelClass}">${escapeHtml(item.label)}</span>` : '') +
      `<span${valueId} class="${valueClass}">${item.value == null ? '' : escapeHtml(item.value)}</span>` +
      '</span>';
  }).join('');
  return (
    `<div${idAttr}${testAttr} class="${classes.join(' ')}" role="group" aria-label="${escapeHtml(ariaLabel)}">` +
    titleNode + chips + (metaHtml || '') + (extraHtml || '') +
    '</div>'
  );
}

/**
 * HUD dưới chuẩn: hàng thao tác gọn (1–2 dòng) + hướng dẫn tối thiểu + link docs.
 *
 * @param {Object} options
 * @param {string} [options.id]
 * @param {string} [options.testId]
 * @param {string} [options.className]
 * @param {string} [options.actionsHtml]
 * @param {string} [options.actionsClassName]
 * @param {string} [options.hint]
 * @param {string} [options.hintHtml]
 * @param {string} [options.docsHref]
 * @param {string} [options.docsLabel]
 * @param {string} [options.docsId]
 * @param {string} [options.docsTestId]
 * @param {string} [options.docsTitle]
 * @param {string} [options.bannerHtml]
 * @param {string} [options.extraHtml]
 * @param {string} [options.ariaLabel]
 * @returns {string}
 */
export function renderVtHudBottom(options = {}) {
  const {
    id = '',
    testId = '',
    className = '',
    actionsHtml = '',
    actionsClassName = '',
    hint = '',
    hintHtml = '',
    docsHref = '',
    docsLabel = '📖 Hướng dẫn',
    docsId = '',
    docsTestId = '',
    docsTitle = '',
    bannerHtml = '',
    extraHtml = '',
    ariaLabel = 'Thao tác bài đo',
    footFirst = false,
  } = options;
  const classes = ['vt-hud-bottom'];
  const extra = sanitizeClassList(className);
  if (extra) classes.push(extra);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const testAttr = testId ? ` data-test="${escapeHtml(testId)}"` : '';
  const actionsClass = `vt-hud-bottom__actions${actionsClassName ? ' ' + sanitizeClassList(actionsClassName) : ''}`;
  const hintNode = hintHtml || (hint ? `<p class="vt-hud-bottom__hint">${escapeHtml(hint)}</p>` : '');
  const docs = renderVtDocsLink({
    href: docsHref,
    label: docsLabel,
    id: docsId,
    testId: docsTestId,
    title: docsTitle || undefined,
  });
  const foot = (hintNode || docs)
    ? `<div class="vt-hud-bottom__foot">${hintNode}${docs}</div>`
    : '';
  const actionsNode = `<div class="${actionsClass}">${actionsHtml || ''}</div>`;
  return (
    `<div${idAttr}${testAttr} class="${classes.join(' ')}" role="group" aria-label="${escapeHtml(ariaLabel)}">` +
    (footFirst ? foot + actionsNode : actionsNode + foot) +
    (bannerHtml || '') + (extraHtml || '') +
    '</div>'
  );
}

/**
 * HUD trên gọn cho nhóm Auto VA (đồng bộ ETDRS/VA).
 * Phần thao tác nằm ở renderVaHudBottom (HUD dưới).
 *
 * @param {Object} options
 * @param {string} [options.title]
 * @param {Array<{label:string,value:string,test?:string}>} [options.items]
 * @param {string} [options.statusLabel]
 * @param {string} [options.testId]
 * @returns {string}
 */
export function renderVaHud(options = {}) {
  const { title = '', items = [], statusLabel = '', testId = '' } = options;
  const normalized = items.map((item) => ({
    label: item && item.label,
    value: item && item.value,
    test: item && item.test,
  }));
  const metaHtml = statusLabel
    ? `<span class="vt-hud__meta">${escapeHtml(statusLabel)}</span>`
    : '';
  return renderVtHudTop({
    testId,
    className: 'vt-hud--auto',
    title,
    items: normalized,
    metaHtml,
    ariaLabel: 'Thông số bài đo',
  });
}

/**
 * HUD dưới nhóm Auto VA: nút ẩn/hiện pad + hướng dẫn ngắn + link docs.
 *
 * @param {Object} options
 * @param {string} [options.testId]
 * @param {string} [options.actionsHtml]
 * @param {string} [options.hint]
 * @param {string} [options.docsHref]
 * @param {string} [options.docsLabel]
 * @param {string} [options.docsTestId]
 * @returns {string}
 */
export function renderVaHudBottom(options = {}) {
  const {
    testId = '',
    actionsHtml = '',
    hint = '',
    docsHref = VT_DOCS_HREF.overview,
    docsLabel = '📖 Hướng dẫn',
    docsTestId = '',
  } = options;
  return renderVtHudBottom({
    testId,
    className: 'vt-hud--auto-bottom',
    actionsHtml,
    hint,
    docsHref,
    docsLabel,
    docsTestId,
    ariaLabel: 'Thao tác bài đo',
    // Đặt foot trước actions để nút ẩn/hiện pad là focusable cuối cùng
    // trước khi Tab sang 4 nút mũi tên của pad (giữ flow bàn phím C1).
    footFirst: true,
  });
}

/**
 * Focus có đang ở trường nhập liệu không → phím tắt nghiệp vụ phải nhường.
 * @param {EventTarget|null} target
 * @returns {boolean}
 */
export function isEditableKeyboardTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  return !!target.isContentEditable;
}

/**
 * Có modal/dialog/menu đang mở che vùng test không (bỏ qua modal ẩn).
 * @returns {boolean}
 */
export function hasOpenModalOrMenu() {
  if (typeof document === 'undefined') return false;
  const sel = '.exam-modal, .modal-optimized, .global-dialog-overlay, .cc-modal-overlay, ' +
    '.calib-modal-overlay, .remote-modal-overlay, .okn-warning-overlay, .vt-dialog-overlay, ' +
    '.custom-modal, #sidebar:not(.sidebar-hidden)';
  const nodes = document.querySelectorAll(sel);
  for (const el of nodes) {
    if (!el || el.hidden) continue;
    if (el.id === 'sidebar' && el.classList.contains('sidebar-hidden')) continue;
    if (el.getClientRects().length === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    return true;
  }
  return false;
}

/**
 * Tìm nút Lưu đang hiển thị & bật trong vùng bài đo (ưu tiên .vt-btn--save).
 * @param {ParentNode} [root]
 * @returns {HTMLElement|null}
 */
export function findVisibleSaveButton(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return null;
  const nodes = root.querySelectorAll('.vt-btn--save');
  for (const el of nodes) {
    if (!el || el.disabled || el.hidden) continue;
    if (el.getAttribute('aria-disabled') === 'true') continue;
    if (el.closest && el.closest('.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, .remote-modal-overlay, #sidebar')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    return el;
  }
  return null;
}

/**
 * Pad cảm ứng 4 hướng (≥ 52×52 px) đặt ở đáy khung đo.
 *
 * @param {Object} options
 * @param {string} [options.testId]
 * @param {string} [options.padId]
 * @param {boolean} [options.withBlank]   Thêm nút "Không nhìn thấy".
 * @param {string} [options.blankId]
 * @param {string} [options.blankTestId]
 * @returns {string}
 */
export function renderTouchPad(options = {}) {
  const { testId = '', padId = '', withBlank = false, blankId = '', blankTestId = '' } = options;
  const idAttr = padId ? ` id="${escapeHtml(padId)}"` : '';
  const testAttr = testId ? ` data-test="${escapeHtml(testId)}"` : '';
  const dirs = [
    { dir: 'up', label: 'E hướng lên', glyph: '↑' },
    { dir: 'left', label: 'E hướng trái', glyph: '←' },
    { dir: 'right', label: 'E hướng phải', glyph: '→' },
    { dir: 'down', label: 'E hướng xuống', glyph: '↓' },
  ];
  const buttons = dirs.map((d) => (
    `<button type="button" class="vt-touch-pad__btn" data-dir="${d.dir}" ` +
    `aria-label="${escapeHtml(d.label)}">${d.glyph}</button>`
  )).join('');
  const blank = withBlank
    ? `<button type="button" class="vt-touch-pad__btn vt-touch-pad__btn--wide"` +
      (blankId ? ` id="${escapeHtml(blankId)}"` : '') +
      (blankTestId ? ` data-test="${escapeHtml(blankTestId)}"` : '') +
      ` title="Không nhìn thấy / đoán không được (Space, 0 hoặc Backspace)">Không nhìn thấy</button>`
    : '';

  return (
    `<div class="vt-touch-pad"${idAttr}${testAttr} role="group" aria-label="Chọn hướng chữ E">` +
    buttons + blank +
    '</div>'
  );
}

/**
 * Gắn 1 listener click cho pad (event delegation).
 * @param {HTMLElement|null} root
 * @param {(dir:string)=>void} onDirection
 */
export function bindTouchPad(root, onDirection) {
  if (!root || typeof onDirection !== 'function') return;
  root.addEventListener('click', (ev) => {
    const btn = ev.target && typeof ev.target.closest === 'function'
      ? ev.target.closest('[data-dir]')
      : null;
    if (!btn || !root.contains(btn)) return;
    ev.preventDefault();
    // Chỉ blur khi bấm bằng chuột/chạm: bàn phím phải giữ focus (C4).
    if (ev.detail > 0 && typeof btn.blur === 'function') btn.blur();
    onDirection(btn.dataset.dir);
  });
}

/**
 * Trang kết quả chuẩn cho nhóm Auto VA: Làm lại + trạng thái lưu/banner mở phiên.
 *
 * @param {Object} options
 * @param {string} options.testId            Tiền tố data-test.
 * @param {string} options.title
 * @param {Array<{label:string,value:string,test?:string}>} [options.metrics]
 * @param {boolean} [options.saved]          Đã lưu thật (có phiên khám).
 * @param {string} [options.sessionBannerId]
 * @param {string} [options.sessionStartButtonId]
 * @param {string} [options.restartId]
 * @param {string} [options.saveId]
 * @param {string} [options.docsHref]
 * @param {string} [options.docsLabel]
 * @param {string} [options.docsTestId]
 * @param {string} [options.disclaimer]
 * @returns {string}
 */
export function renderAutoVaResultPage(options = {}) {
  const {
    testId = 'auto-va',
    title = '',
    metrics = [],
    saved = false,
    sessionBannerId = '',
    sessionStartButtonId = '',
    restartId = '',
    saveId = '',
    docsHref = '',
    docsLabel = '📖 Hướng dẫn',
    docsTestId = '',
    disclaimer = '',
  } = options;

  const metricHtml = metrics.map((m) => {
    const t = m && m.test ? ` data-test="${escapeHtml(m.test)}"` : '';
    return `<div class="vt-result-page__metric">` +
      `<span class="vt-result-page__label">${escapeHtml(m && m.label)}</span>` +
      `<span class="vt-result-page__value"${t}>${escapeHtml(m && m.value)}</span>` +
      '</div>';
  }).join('');

  const restartAttr = restartId ? ` id="${escapeHtml(restartId)}"` : '';
  const saveAttr = saveId ? ` id="${escapeHtml(saveId)}"` : '';
  const banner = renderNoSessionBanner({
    bannerId: sessionBannerId,
    startButtonId: sessionStartButtonId,
    hidden: saved,
  });

  return (
    `<section class="vt-result-page" data-test="${escapeHtml(testId)}-result">` +
    '<header class="vt-result-page__header">' +
    `<h1 class="vt-result-page__title">${escapeHtml(title)}</h1>` +
    `<span class="vt-result-page__badge ${saved ? 'vt-result-page__badge--normal' : 'vt-result-page__badge--invalid'}" ` +
    `data-test="${escapeHtml(testId)}-save-state">${saved ? 'Đã lưu ✓' : 'Chưa lưu'}</span>` +
    '</header>' +
    `<div class="vt-result-page__metrics">${metricHtml}</div>` +
    `<div class="vt-result-page__banner" data-test="${escapeHtml(testId)}-session-banner"${saved ? ' hidden' : ''}>${banner}</div>` +
    '<div class="vt-result-page__actions">' +
    `<button type="button" class="vt-btn vt-btn--secondary"${restartAttr} data-test="${escapeHtml(testId)}-restart">↻ Làm lại</button>` +
    `<button type="button" class="vt-btn vt-btn--save"${saveAttr} data-test="${escapeHtml(testId)}-save">` +
    '<span data-vt-save-label>Lưu kết quả</span></button>' +
    (docsHref ? renderVtDocsLink({
      href: docsHref,
      label: docsLabel,
      testId: docsTestId || `${testId}-result-doc-link`,
    }) : '') +
    '</div>' +
    (disclaimer ? `<p class="vt-result-page__disclaimer">${escapeHtml(disclaimer)}</p>` : '') +
    '</section>'
  );
}

/**
 * Đưa focus vào hành động chính của khung vừa render (C4).
 * @param {ParentNode|null} root
 * @param {string} [selector]
 * @returns {HTMLElement|null}
 */
export function focusVtAction(root, selector = '.vt-btn--save, .vt-btn--primary') {
  if (!root || typeof root.querySelector !== 'function') return null;
  const target = root.querySelector(selector);
  if (target && typeof target.focus === 'function') {
    try { target.focus(); } catch (_err) { /* ignore */ }
  }
  return target || null;
}

// Cho phép dùng từ script không-module (các module ES nên import trực tiếp).
if (typeof window !== 'undefined') {
  window.VTUI = {
    renderNoSessionBanner,
    confirmDestructiveAction,
    shouldStackDialogOverTopLayer,
    applyDialogStacking,
    setSaveButtonState,
    renderVaIntro,
    renderVaPrep,
    VT_DOCS_HREF,
    getDocsHrefForTest,
    renderVtDocsLink,
    renderVtHudTop,
    renderVtHudBottom,
    renderVaHud,
    renderVaHudBottom,
    isEditableKeyboardTarget,
    hasOpenModalOrMenu,
    findVisibleSaveButton,
    renderTouchPad,
    bindTouchPad,
    renderAutoVaResultPage,
    focusVtAction,
  };
}
