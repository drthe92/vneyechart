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
    `<div class="${classes.join(' ')}"${idAttr} role="status">` +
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

// Cho phép dùng từ script không-module (các module ES nên import trực tiếp).
if (typeof window !== 'undefined') {
  window.VTUI = {
    renderNoSessionBanner,
    confirmDestructiveAction,
    setSaveButtonState,
  };
}
