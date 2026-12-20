/**
 * sidebar_nav.js — Sidebar menu + D-pad/focus trap Modal (Remote-friendly).
 *
 * Tách từ js/main.js — B8 phần 7 (pure refactor, hành vi giữ nguyên):
 *   - highlightMenuItem(): tô đậm bài đang mở trên menu.
 *   - setupSidebar(deps): click menu, nút toggle (#menu-toggle-btn), D-pad 2D,
 *     focus trap + auto-focus Modal, close Modal bằng Escape/Backspace,
 *     phím/nút chuột phụ toggle menu, nút fullscreen, window.enhanceModalUX.
 *
 * Vì sao sidebar và D-pad/focus trap Modal nằm chung MỘT file: hai phần dùng
 * chung getMenuItems/menuFocusIndex/updateMenuFocus/findClosestElementInDirection/
 * toggleSidebar và cùng một document keydown handler. Tách đôi sẽ phải lộ 5
 * trạng thái nội bộ qua global hoặc dựng event bus mới — trái yêu cầu "không
 * đổi API toàn cục". Ranh giới: file này KHÔNG chứa logic đo/chấm điểm,
 * schema EMR, optotype, giao thức Remote hay Offline/Outbox.
 *
 * Phụ thuộc tiêm từ main.js qua deps (không import ngược để tránh vòng lặp):
 *   getState, getUniversalInput, getTestModule, applyDistanceGroup,
 *   renderStep, updateDistanceIndicator, cancelCombo, loadTest.
 * UniversalInput dùng GETTER vì setupSidebar() chạy trước setupInput() trong
 * init() — lúc đó biến còn null.
 *
 * Giữ nguyên global window.enhanceModalUX cho các module kiểu classic
 * (exam_session_manager.js, clinic_settings.js...) gọi lúc runtime.
 */

function highlightMenuItem(testId) {
  document.querySelectorAll('.menu-item').forEach(el => {
    el.classList.toggle('active', el.dataset.test === testId);
  });
}

function setupSidebar(deps) {
  // Dependency injection: setupSidebar() chạy TRƯỚC setupInput() trong init()
  // nên không được chụp tham chiếu UniversalInput (khi đó còn null) — dùng getter.
  const {
    getState,
    getUniversalInput,
    getTestModule,
    applyDistanceGroup,
    renderStep,
    updateDistanceIndicator,
    cancelCombo,
    loadTest,
  } = deps;
  const ui = () => getUniversalInput();
  // Flat menu: every .menu-item is a top‑level chart selector.
  document.querySelectorAll('.menu-item').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const testId = el.dataset.test;
      if (!testId) return;

      // Ghi nhớ vị trí menu gần nhất: lần mở menu bằng bàn phím kế tiếp phải
      // bắt đầu tại đây thay vì nhảy về nút đầu tiên (bánh răng Cài đặt).
      const clickedIndex = getMenuItems().indexOf(el);
      if (clickedIndex !== -1) menuFocusIndex = clickedIndex;

      // Clicking the currently active test: just close the menu to reveal
      // the running test without resetting its progress.
      if (testId === getState().currentTest) {
        const sidebar = document.getElementById('sidebar');
        if (sidebar) sidebar.classList.add('sidebar-hidden');
        // Cùng lỗi "phím chết": đóng menu bằng cách bấm lại bài đang mở cũng
        // phải tắt moduleSwitching, nếu không arrows bị UniversalInput bỏ qua.
        if (ui()) ui().disableModuleSwitching();
        // Bấm lại đúng bài đang mở vẫn phải khôi phục khoảng cách đúng nhóm:
        // game Luyện tập có thể đã đổi active distance sang 0.4m và bài Nhìn Xa
        // (ETDRS) sẽ tính sai cỡ chữ/nhãn khoảng cách nếu không trả lại.
        if (applyDistanceGroup(testId)) renderStep();
        const activeMod = getTestModule(testId);
        if (activeMod && typeof activeMod.refreshSessionUI === 'function') {
          activeMod.refreshSessionUI();
        }
        updateDistanceIndicator();
        return;
      }

      const mod = getTestModule(testId);
      if (!mod) return;

      // Thoát ngang combo → hủy queue an toàn
      cancelCombo();

      // Auto‑switch calibrator distance theo nhóm test (Nhìn Xa / Nhìn Gần)
      applyDistanceGroup(testId);

      highlightMenuItem(testId);
      loadTest(testId, mod.steps);

      // Rút gọn: ẩn menu sau khi chọn xong bảng thị lực, chỉ hiện vùng đo.
      const sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.classList.add('sidebar-hidden');
      if (ui()) ui().disableModuleSwitching();
      blurSidebarFocus();
      updateDistanceIndicator();
    });
  });

  /**
   * [FIX REMOTE CHẾT PHÍM] Khi ẩn menu, focus có thể còn nằm trên nút/nav trong
   * sidebar; UniversalInput bỏ qua mọi phím khi focus ở BUTTON/INPUT → mũi tên
   * "chết" cho tới khi người dùng click vùng test. Trả focus về body khi ẩn.
   */
  function blurSidebarFocus() {
    const ae = document.activeElement;
    const sb = document.getElementById('sidebar');
    if (ae && sb && sb.contains(ae) && typeof ae.blur === 'function') {
      ae.blur();
    }
  }

  // Centralised sidebar toggle helper
  function toggleSidebar(forceShow) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    if (forceShow === true) {
      sidebar.classList.remove('sidebar-hidden');
      // Enable module switching when menu is visible
      if (ui()) {
        ui().enableModuleSwitching();
      }
    } else if (forceShow === false) {
      sidebar.classList.add('sidebar-hidden');
      blurSidebarFocus();
      // Disable module switching when menu is hidden
      if (ui()) {
        ui().disableModuleSwitching();
      }
    } else {
      sidebar.classList.toggle('sidebar-hidden');
      // Toggle module switching based on menu visibility
      if (ui()) {
        if (sidebar.classList.contains('sidebar-hidden')) {
          blurSidebarFocus();
          ui().disableModuleSwitching();
        } else {
          ui().enableModuleSwitching();
        }
      }
    }
    // Đồng bộ chip chỉ báo khoảng cách với trạng thái menu
    updateDistanceIndicator();
  }

  // Persistent top-left toggle button — click to show/hide menu
  const toggleBtn = document.getElementById('menu-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleSidebar();
    });
  }

  // ---- Menu keyboard navigation state ----
  let menuFocusIndex = -1;
  // Mọi nút trên topmenu (sidebar-header) phải nằm trong danh sách này thì mới
  // chọn được bằng 4 phím điều hướng. querySelectorAll không trả phần tử trùng,
  // nên thêm [data-nav] làm lưới an toàn cho các nút tạo động chưa có .nav-btn.
  const getMenuItems = () => Array.from(
    document.querySelectorAll('.menu-item, .module-card, .nav-btn, [data-nav]')
  );

  /** Phần tử menu thực sự đang hiển thị (workspace khác bị display:none). */
  function isMenuItemVisible(el) {
    if (!el || !el.isConnected || el.offsetParent === null) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  /**
   * Chỉ số khởi đầu khi mở menu bằng bàn phím / nút chuột phụ / phím ~.
   *
   * Trước đây mọi lần mở đều đặt menuFocusIndex = 0, mà getMenuItems() xếp
   * .nav-btn của #sidebar-header TRƯỚC .menu-item → mũi tên luôn bắt đầu ở
   * bánh răng "Cài đặt" dù bác sĩ đang mở ETDRS. Nay ưu tiên:
   *   1. ô đang có focus (nếu nằm trong danh sách),
   *   2. vị trí điều hướng gần nhất (menuFocusIndex — còn hiển thị),
   *   3. ô đang sáng .menu-focus còn sót lại,
   *   4. bài đang mở (.menu-item.active),
   *   5. ô bảng thị lực / module huấn luyện đầu tiên đang hiển thị,
   *   6. ô hiển thị đầu tiên.
   */
  function resolveMenuStartIndex(items) {
    if (!items || items.length === 0) return -1;

    const activeEl = document.activeElement;
    const activeElIndex = activeEl ? items.indexOf(activeEl) : -1;
    if (activeElIndex !== -1 && isMenuItemVisible(items[activeElIndex])) {
      return activeElIndex;
    }

    if (menuFocusIndex >= 0 && menuFocusIndex < items.length
      && isMenuItemVisible(items[menuFocusIndex])) {
      return menuFocusIndex;
    }

    const lastFocusedIndex = items.findIndex(
      (el) => el.classList.contains('menu-focus') && isMenuItemVisible(el)
    );
    if (lastFocusedIndex !== -1) return lastFocusedIndex;

    const openTestIndex = items.findIndex(
      (el) => el.classList.contains('menu-item')
        && el.classList.contains('active')
        && isMenuItemVisible(el)
    );
    if (openTestIndex !== -1) return openTestIndex;

    const firstChartIndex = items.findIndex(
      (el) => (el.classList.contains('menu-item') || el.classList.contains('module-card'))
        && isMenuItemVisible(el)
    );
    if (firstChartIndex !== -1) return firstChartIndex;

    const firstVisibleIndex = items.findIndex(isMenuItemVisible);
    return firstVisibleIndex !== -1 ? firstVisibleIndex : 0;
  }

  function updateMenuFocus() {
    // Guard Clause: nếu có Modal đang mở (exam-modal hiển thị hoặc nội dung modal
    // đã được tối ưu hóa đang hiện trên màn hình), cấm hệ thống menu nền tự động
    // cập nhật hoặc giành lại focus.
    const openExamModal = document.querySelector(
      '.exam-modal[style*="display: flex"], .exam-modal[style*="display: block"]'
    );
    if (openExamModal) return;
    const openOptimizedModal = Array.from(document.querySelectorAll('.modal-optimized'))
      .find((el) => el.isConnected && el.offsetParent !== null);
    if (openOptimizedModal) return;

    const items = getMenuItems();
    items.forEach((el, i) => {
      el.classList.toggle('menu-focus', i === menuFocusIndex);
      // Add visual feedback for nav buttons
      if (el.classList.contains('nav-btn')) {
        el.style.outline = i === menuFocusIndex ? '3px solid var(--sidebar-accent)' : '';
        el.style.outlineOffset = i === menuFocusIndex ? '2px' : '';
      }
    });
    const focused = items[menuFocusIndex];
    if (focused) {
      focused.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focused.focus();
    }
  }

  function isMenuVisible() {
    const sidebar = document.getElementById('sidebar');
    return sidebar && !sidebar.classList.contains('sidebar-hidden');
  }

  // ---- 2D Spatial Navigation helper ----
  // Finds the element geometrically closest to items[currentIndex] in the given
  // direction ('up' | 'down' | 'left' | 'right') using getBoundingClientRect().
  // Returns the new index, or -1 if no candidate lies in that direction.
  function findClosestElementInDirection(currentIndex, direction, items) {
    if (currentIndex < 0 || currentIndex >= items.length) return -1;

    const currentRect = items[currentIndex].getBoundingClientRect();
    const currentCx = currentRect.left + currentRect.width / 2;
    const currentCy = currentRect.top + currentRect.height / 2;

    // Small tolerance (px) so elements aligned edge-to-edge still count
    const EPSILON = 4;

    let bestIndex = -1;
    let bestDist = Infinity;

    items.forEach((el, i) => {
      if (i === currentIndex) return;

      // Skip invisible/hidden elements (zero-size rects)
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // Directional filter: element must lie strictly in the pressed direction
      let inDirection = false;
      // Left/Right chỉ được phép di chuyển trong cùng một dải hàng (row).
      // Chặn việc chọn nhảy lên topmenu (sidebar-header) khi đang ở dòng 1.
      const verticalOverlap = (a, b) => a.top < b.bottom && a.bottom > b.top;
      switch (direction) {
        case 'up':
          inDirection = rect.bottom <= currentRect.top + EPSILON;
          break;
        case 'down':
          inDirection = rect.top >= currentRect.bottom - EPSILON;
          break;
        case 'left':
          inDirection = rect.right <= currentRect.left + EPSILON && verticalOverlap(rect, currentRect);
          break;
        case 'right':
          inDirection = rect.left >= currentRect.right - EPSILON && verticalOverlap(rect, currentRect);
          break;
      }
      if (!inDirection) return;

      // Geometric distance between element centers
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = cx - currentCx;
      const dy = cy - currentCy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    });

    return bestIndex;
  }

  // ================================================================
  //  Hybrid D-Pad Navigation for Popups / Modals (Remote-friendly)
  // ================================================================

  // ---- Focus Restoration state ----
  // Lưu phần tử (thường là nút trên menu chính) đang được focus NGAY TRƯỚC khi
  // một Modal mở ra, để có thể trả lại focus + tái lập vòng outline xanh
  // (.menu-focus) đúng vị trí điều hướng cũ khi Modal đóng.
  let lastFocusedElementBeforeModal = null;

  /**
   * Trả focus về phần tử đã lưu trước khi Modal mở (Focus Restoration).
   * - Gọi .focus() lên phần tử cũ để trình duyệt đặt lại vị trí focus.
   * - Nếu phần tử thuộc menu chính, đồng bộ menuFocusIndex và gọi
   *   updateMenuFocus() để class .menu-focus + outline xanh hiển thị lại mượt mà,
   *   giúp điều hướng Trái/Phải tiếp tục không bị đứt đoạn.
   * - Cuối cùng reset biến trạng thái về null.
   */
  function restoreFocusAfterModalClose() {
    const el = lastFocusedElementBeforeModal;
    lastFocusedElementBeforeModal = null;
    if (!el || !el.isConnected || typeof el.focus !== 'function') return;
    el.focus();
    // Tái lập đúng trạng thái điều hướng menu (class .menu-focus + outline)
    const items = getMenuItems();
    const idx = items.indexOf(el);
    if (idx !== -1 && idx !== menuFocusIndex) {
      menuFocusIndex = idx;
      updateMenuFocus();
    } else if (idx !== -1) {
      // Vẫn gọi để đảm bảo outline được vẽ lại nhất quán sau khi modal đóng
      updateMenuFocus();
    }
  }

  // Selectors that identify every popup/modal used across the project.
  // Fullscreen overlays created by game modules are also detected below from
  // their inline position/inset styles, so they receive the same keyboard UX.
  const MODAL_SELECTOR = [
    '.exam-modal',
    '.settings-modal-overlay',
    '.calib-modal-overlay',
    '.cc-modal-overlay',
    '.okn-warning-overlay',
    '.custom-modal',
    '.modal',
    '.vt-dialog-overlay',
    '[id$="-modal"]',
    '#global-result-modal'
  ].join(', ');

  /**
   * Modal visibility check. Focusable children use the stricter layout check
   * below; the modal itself may be a zero-size test double in unit tests.
   */
  function isModalVisible(modal) {
    if (!modal || !modal.isConnected) return false;
    const style = window.getComputedStyle(modal);
    return style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0';
  }

  /** Detect fullscreen overlays that do not carry a modal class or id. */
  function isFullscreenOverlay(element) {
    if (!element || !element.getAttribute) return false;
    // Workspace Huấn luyện được game đặt fixed inset:0 khi chạy fullscreen;
    // đó là vùng nội dung chính, không phải modal/overlay chặn phím.
    if (element.id === 'workspace-therapeutic') return false;
    const inlineStyle = element.getAttribute('style') || '';
    const style = window.getComputedStyle(element);
    const position = style.position || '';
    const hasInset = /\binset\s*:\s*0(?:px)?\b/i.test(inlineStyle);
    const hasViewportSize =
      /\bwidth\s*:\s*100vw\b/i.test(inlineStyle) &&
      /\bheight\s*:\s*100vh\b/i.test(inlineStyle);

    if (position === 'fixed' && (hasInset || hasViewportSize)) return true;

    // Dynamic fixation uses an absolute 100% overlay inside the test board.
    const isAbsoluteBoardOverlay =
      position === 'absolute' &&
      /\btop\s*:\s*0(?:px)?\b/i.test(inlineStyle) &&
      /\bleft\s*:\s*0(?:px)?\b/i.test(inlineStyle) &&
      /\bwidth\s*:\s*100%\b/i.test(inlineStyle) &&
      /\bheight\s*:\s*100%\b/i.test(inlineStyle) &&
      Number.parseInt(style.zIndex, 10) >= 1000;

    return isAbsoluteBoardOverlay;
  }

  /** Return modal roots, including dynamically-created fullscreen overlays. */
  function getModalCandidates() {
    const candidates = [];
    const seen = new Set();
    const add = (element) => {
      if (element && !seen.has(element)) {
        seen.add(element);
        candidates.push(element);
      }
    };

    document.querySelectorAll(MODAL_SELECTOR).forEach(add);
    document.querySelectorAll('[style*="position"]').forEach((element) => {
      if (isFullscreenOverlay(element)) add(element);
    });
    return candidates;
  }

  /**
   * Quét DOM tìm Modal đang hiển thị.
   * Một Modal được coi là "active" nếu nó khớp MODAL_SELECTOR và đang hiển thị
   * trên màn hình (display !== 'none' hoặc có class .active).
   * @returns {HTMLElement|null}
   */
  function getActiveModal() {
    let activeModal = null;
    let activeZIndex = -Infinity;

    getModalCandidates().forEach((el) => {
      if (!isModalVisible(el)) return;
      const zIndex = Number.parseInt(window.getComputedStyle(el).zIndex, 10);
      const normalizedZIndex = Number.isFinite(zIndex) ? zIndex : 0;
      if (!activeModal || normalizedZIndex >= activeZIndex) {
        activeModal = el;
        activeZIndex = normalizedZIndex;
      }
    });

    return activeModal;
  }

  /**
   * Find the scrollable panel without ever putting the optimization class on
   * a fullscreen backdrop. A single anonymous child is the common structure
   * used by dynamically-created game result overlays.
   */
  function getModalContentElement(modal) {
    if (!modal) return null;

    const contentSelector =
      '.exam-modal-content, .settings-modal-box, .calib-modal-box, ' +
      '.cc-modal-box, .okn-warning-box, .vt-dialog, .modal-content, .custom-modal-content';
    if (typeof modal.matches === 'function' && modal.matches(contentSelector)) {
      return modal;
    }

    const knownContent = modal.querySelector(contentSelector);
    if (knownContent) return knownContent;

    const isOverlayRoot = typeof modal.matches === 'function' && modal.matches(
      '.exam-modal, .settings-modal-overlay, .calib-modal-overlay, ' +
      '.cc-modal-overlay, .okn-warning-overlay, .custom-modal, .modal, .vt-dialog-overlay'
    );
    if (!isOverlayRoot && !isFullscreenOverlay(modal)) return modal;

    const directChildren = Array.from(modal.children);
    if (directChildren.length === 1) return directChildren[0];

    // An overlay without a panel still needs a bounded scrolling surface.
    // Wrap only its children, leaving the overlay itself fullscreen.
    if (isFullscreenOverlay(modal) && directChildren.length > 1) {
      if (modal.__modalUxContent && modal.__modalUxContent.isConnected) {
        return modal.__modalUxContent;
      }

      const content = document.createElement('div');
      content.className = 'modal-optimized';
      directChildren.forEach((child) => content.appendChild(child));
      modal.appendChild(content);
      modal.__modalUxContent = content;
      return content;
    }

    return modal;
  }

  /** A visible element must have layout before it can participate in Tab order. */
  function isVisibleFocusableElement(element) {
    if (!element || !isModalVisible(element)) return false;
    return element.offsetWidth > 0 || element.offsetHeight > 0;
  }

  /**
   * Kiểm tra phần tử có phải ô nhập văn bản hay không.
   * Với các ô này, ArrowLeft/ArrowRight phải được trả lại cho trình duyệt
   * để di chuyển con trỏ text (caret).
   */
  function isTextInput(el) {
    return !!el && el.tagName === 'INPUT' &&
      ['text', 'number', 'password', 'search', 'tel', 'email', 'url'].includes(el.type);
  }

  /**
   * Focus Trap: chỉ lấy các phần tử focusable BÊN TRONG modal đang mở,
   * chặn hoàn toàn việc điều hướng lọt ra ngoài menu chính.
   */
  function getFocusableItems(modal) {
    if (!modal) return [];
    const selector =
      'button:not([disabled]), a, ' +
      'input:not([type="hidden"]):not([disabled]), ' +
      'select:not([disabled]), textarea:not([disabled]), ' +
      '[tabindex]:not([tabindex="-1"])';
    return Array.from(modal.querySelectorAll(selector)).filter(isVisibleFocusableElement);
  }

  /** Focus vào một item trong modal + cuộn nhẹ để đảm bảo nhìn thấy. */
  function focusModalItem(items, index) {
    const el = items[index];
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    // Đặt caret về cuối chuỗi với ô nhập văn bản (trải nghiệm remote tốt hơn)
    if (isTextInput(el) && typeof el.setSelectionRange === 'function') {
      try {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      } catch (_) { /* input type number không hỗ trợ — bỏ qua */ }
    }
  }

  /**
   * Đóng modal hiện tại theo cách "tự nhiên" nhất:
   * ưu tiên click nút đóng/hủy có sẵn (để chạy đúng logic dọn dẹp của từng modal),
   * nếu không tìm thấy thì ẩn trực tiếp.
   */
  function closeActiveModal(modal) {
    if (!modal) return;
    const closeSelectors = [
      '.close-btn',
      '.exam-modal-close',
      '.settings-modal-close',
      '.calib-modal-close',
      '.cc-modal-close',
      '[data-dismiss="modal"]',
      '.modal-close',
      '.cancel-btn',
      '.close',
      '.btn-close',
      '.btn-secondary',
      '[aria-label="Close"]',
      '[aria-label="Đóng"]'
    ];
    for (const sel of closeSelectors) {
      const btn = modal.querySelector(sel);
      if (btn && isVisibleFocusableElement(btn)) {
        btn.click();
        // Modal đã được đóng thành công qua nút đóng/hủy của chính nó
        // → trả focus về phần tử trên menu trước khi modal mở ra
        restoreFocusAfterModalClose();
        return;
      }
    }
    // Fallback: ẩn TRIỆT ĐỂ modal...
    modal.classList.remove('active');
    modal.style.display = 'none';
    // ...và cả overlay cha (lớp phủ nền đen) nếu modal là con của overlay
    const parent = modal.parentElement;
    if (parent && parent !== document.body) {
      const isOverlay =
        /overlay/i.test(parent.className) ||
        window.getComputedStyle(parent).position === 'fixed';
      if (isOverlay) {
        parent.classList.remove('active');
        parent.style.display = 'none';
      }
    }
    // Modal đã ẩn triệt để → trả focus về phần tử trên menu trước khi modal mở
    restoreFocusAfterModalClose();
  }

  /** Locate the real close action for a modal, including inline legacy buttons. */
  function getModalCloseButton(modal) {
    if (!modal) return null;
    const selectors = [
      '.close-btn',
      '.exam-modal-close',
      '.settings-modal-close',
      '.calib-modal-close',
      '.cc-modal-close',
      '[data-dismiss="modal"]',
      '.modal-close',
      '.cancel-btn',
      '.close',
      '.btn-close',
      '.btn-secondary',
      '[aria-label="Close"]',
      '[aria-label="Đóng"]',
      '[data-close]'
    ];

    for (const selector of selectors) {
      const button = modal.querySelector(selector);
      if (button && isModalVisible(button)) return button;
    }

    const legacyClose = Array.from(modal.querySelectorAll('button, [role="button"]'))
      .find((button) => {
        if (!isModalVisible(button)) return false;
        const text = `${button.textContent || ''} ${button.getAttribute('aria-label') || ''} ${button.getAttribute('onclick') || ''}`;
        return /close|đóng|hủy|huỷ|cancel/i.test(text);
      });
    if (legacyClose) return legacyClose;

    // The global result dialog has one confirmation button which closes it.
    if (modal.id === 'global-result-modal') {
      return Array.from(modal.querySelectorAll('button')).find(isModalVisible) || null;
    }
    return null;
  }

  /**
   * Shared modal keyboard behavior. Return immediately for text editing so
   * Enter keeps textarea newlines and native form submission intact.
   */
  function handleModalUXKeydown(e, modal) {
    if (!modal || !isModalVisible(modal)) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const closeButton = getModalCloseButton(modal);
      if (closeButton) {
        closeButton.click();
      } else {
        modal.classList.remove('active');
        modal.style.display = 'none';
      }
      restoreFocusAfterModalClose();
      return;
    }

    if (e.key === 'Tab') {
      const items = getFocusableItems(modal);
      if (items.length === 0) return;

      const currentIndex = items.indexOf(document.activeElement);
      const shouldWrapForward = !e.shiftKey && currentIndex === items.length - 1;
      const shouldWrapBackward = e.shiftKey && (currentIndex === 0 || currentIndex === -1);
      const focusIndex = e.shiftKey ? items.length - 1 : 0;

      if (currentIndex === -1 || shouldWrapForward || shouldWrapBackward) {
        e.preventDefault();
        e.stopPropagation();
        items[shouldWrapBackward ? items.length - 1 : focusIndex].focus();
      }
      return;
    }

    if (e.key !== 'Enter') return;

    const target = e.target;
    // Guard must stay before any click/preventDefault logic.
    if (
      target &&
      (target.tagName === 'TEXTAREA' ||
        (target.tagName === 'INPUT' && ['text', 'number'].includes(target.type)) ||
        isTextInput(target))
    ) return;

    const action = target && typeof target.closest === 'function'
      ? target.closest('button, a, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"]')
      : null;
    if (!action || !modal.contains(action) || action.disabled) return;

    e.preventDefault();
    e.stopPropagation();
    action.click();
  }

  /**
   * Public modal enhancement utility. It is intentionally idempotent so a
   * modal can call it every time it is shown without stacking listeners.
   * @param {HTMLElement} modalElement
   * @returns {HTMLElement|null}
   */
  window.enhanceModalUX = function enhanceModalUX(modalElement) {
    if (!modalElement || typeof modalElement.querySelectorAll !== 'function') return null;

    const modalContent = getModalContentElement(modalElement);
    if (modalContent) modalContent.classList.add('modal-optimized');

    if (!modalElement.__modalUxKeydownHandler) {
      modalElement.__modalUxKeydownHandler = (e) => handleModalUXKeydown(e, modalElement);
      modalElement.addEventListener('keydown', modalElement.__modalUxKeydownHandler, true);
    }

    if (modalElement.__modalUxFocusTimer) {
      window.clearTimeout(modalElement.__modalUxFocusTimer);
      modalElement.__modalUxFocusTimer = null;
    }
    if (modalElement.__modalUxFocusPoller) {
      window.clearInterval(modalElement.__modalUxFocusPoller);
      modalElement.__modalUxFocusPoller = null;
    }

    const firstInput = Array.from(modalElement.querySelectorAll(
      'input:not([type="hidden"]):not([disabled]):not([type="checkbox"]):not([type="radio"]), ' +
      'textarea:not([disabled])'
    )).find(isVisibleFocusableElement);

    if (firstInput) {
      const currentActive = document.activeElement;
      if (
        currentActive &&
        currentActive !== document.body &&
        currentActive !== document.documentElement &&
        !modalElement.contains(currentActive) &&
        typeof currentActive.focus === 'function'
      ) {
        lastFocusedElementBeforeModal = currentActive;
      }
    }

    return modalElement;
  };

  /**
   * Xử lý phím khi một Modal đang mở (Hybrid algorithm):
   *  - Escape / Backspace (nút Back trên remote) → đóng modal.
   *  - Enter / OK → do enhanceModalUX xử lý click nút hoặc submit native.
   *  - Nếu đang focus <input type="text|number|password">:
   *      + ArrowLeft / ArrowRight → bỏ qua (trình duyệt di chuyển caret).
   *      + ArrowUp / ArrowDown    → nhảy tới item liền trước / liền sau (1D).
   *  - Nếu đang focus button / checkbox / select...:
   *      + Dùng findClosestElementInDirection (thuật toán 2D) theo cả 4 hướng.
   */
  function handleModalKeydown(e, modal) {
    // ---- Escape / Back (remote) → đóng modal ----
    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      closeActiveModal(modal);
      return;
    }

    // ---- Action keys: để hành vi native click nút / submit form ----
    // LƯU Ý: KHÔNG dùng e.keyCode === 18 (Alt) để mô phỏng Enter/OK,
    // tránh xung đột với tổ hợp hệ thống như Alt + Tab.
    if (
      e.key === 'Enter' || e.key === ' ' || e.key === 'OK' ||
      e.key === 'Accept'
    ) {
      return;
    }

    const items = getFocusableItems(modal);
    if (items.length === 0) return;

    let direction = null;
    if (e.key === 'ArrowUp') direction = 'up';
    else if (e.key === 'ArrowDown') direction = 'down';
    else if (e.key === 'ArrowLeft') direction = 'left';
    else if (e.key === 'ArrowRight') direction = 'right';
    if (!direction) return;

    const active = document.activeElement;
    const currentIndex = items.indexOf(active);

    // Chưa focus vào đâu trong modal → bắt đầu từ phần tử đầu tiên
    if (currentIndex === -1) {
      e.preventDefault();
      focusModalItem(items, 0);
      return;
    }

    // ---- Nhánh 1: Text input → hybrid 1D (chỉ Up/Down), Left/Right cho caret ----
    if (isTextInput(active)) {
      if (direction === 'left' || direction === 'right') {
        return; // Trả quyền cho trình duyệt di chuyển con trỏ text
      }
      e.preventDefault();
      const next = direction === 'down' ? currentIndex + 1 : currentIndex - 1;
      if (next >= 0 && next < items.length) {
        focusModalItem(items, next);
      }
      return;
    }

    // ---- Nhánh 2: Button / checkbox / select... → thuật toán 2D ----
    e.preventDefault();
    const newIndex = findClosestElementInDirection(currentIndex, direction, items);
    if (newIndex !== -1) {
      focusModalItem(items, newIndex);
    }
  }

  /**
   * Auto-focus: ngay khi một Modal hiện lên (DOM thay đổi hoặc style/class đổi),
   * tự động focus vào ô nhập liệu đầu tiên (ưu tiên) hoặc nút bấm đầu tiên.
   * Người dùng không cần click chuột lần đầu khi dùng remote.
   */
  function initModalAutoFocus() {
    let scheduled = false;
    const enhanceActiveModal = () => {
      scheduled = false;
      const modal = getActiveModal();
      if (modal && typeof window.enhanceModalUX === 'function') {
        window.enhanceModalUX(modal);
      }
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(enhanceActiveModal);
      } else {
        setTimeout(enhanceActiveModal, 0);
      }
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class']
    });
    schedule();

    // Run before document-level remote/menu handlers, including for overlays
    // whose focused element is not covered by the legacy modal selectors.
    document.addEventListener('keydown', (e) => {
      const modal = getActiveModal();
      if (modal) handleModalUXKeydown(e, modal);
    }, true);
  }

  // Keyboard: Backquote (`) / Tilde (~) / Home / ContextMenu to toggle menu.
  // Tab, Enter and Escape are handled by enhanceModalUX while a modal is open.
  // When menu is visible: Arrow keys navigate, Enter/OK selects
  initModalAutoFocus();

  document.addEventListener('keydown', (e) => {
    // ---- Hybrid D-Pad Navigation: khi một Modal đang mở, toàn bộ phím mũi tên
    // bị "bẫy focus" bên trong Modal đó, không cho lọt ra ngoài menu chính.
    // (Riêng phím backquote/tilde vẫn cho phép toggle menu.)
    const isMenuToggleKey =
      e.key === '`' || e.key === '~' || e.key === 'Home' || e.key === 'ContextMenu';
    const activeModal = getActiveModal();
    if (activeModal && !isMenuToggleKey) {
      handleModalKeydown(e, activeModal);
      return; // Chặn mọi xử lý điều hướng menu phía dưới
    }

    // Allow Enter and Space to work normally when any exam modal is open
    const startExamModal = document.getElementById('start-exam-modal');
    const manualEntryModal = document.getElementById('manual-entry-modal');
    const isInStartExamModal = startExamModal && startExamModal.style.display === 'flex';
    const isInManualModal = manualEntryModal && manualEntryModal.style.display === 'flex';
    const isInAnyExamModal = isInStartExamModal || isInManualModal;

    if ((e.key === 'Enter' || e.key === ' ') && isInAnyExamModal) {
      return; // Let browser handle Enter/Space for form submission in exam modals
    }

    // Toggle sidebar with backquote/tilde key (both Shift states for stability)
    if (e.key === '`' || e.key === '~' || e.key === 'Home' || e.key === 'ContextMenu') {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = resolveMenuStartIndex(getMenuItems());
        updateMenuFocus();
      }
      return;
    }

    // Keyboard navigation only when menu is visible
    if (isMenuVisible()) {
      const items = getMenuItems();
      if (items.length === 0) return;

      // ---- Action keys: OK / Accept / Enter / Space / keyCode 18 ----
      // These only click the currently focused item; they never move focus.
      const isActionKey =
        e.key === 'OK' ||
        e.key === 'Accept' ||
        e.key === 'Enter' ||
        e.key === ' ';

      if (isActionKey) {
        e.preventDefault();
        const focused = items[menuFocusIndex];
        if (focused) {
          focused.click();
          // If it's a nav button, trigger its action
          if (focused.dataset.nav === 'settings') {
            // Trigger settings
            const settingsBtn = document.getElementById('settings-btn');
            if (settingsBtn) settingsBtn.click();
          } else if (focused.dataset.nav === 'calibration') {
            // Trigger calibration
            const calibBtn = document.getElementById('cc-calib-btn');
            if (calibBtn) calibBtn.click();
          } else if (focused.dataset.nav === 'fullscreen') {
            // Trigger fullscreen
            const fsBtn = document.getElementById('fullscreen-btn');
            if (fsBtn) fsBtn.click();
          }
        }
        return;
      }

      // ---- Tab / Shift+Tab: move to next / previous item in DOM order ----
      if (e.key === 'Tab') {
        e.preventDefault();
        if (menuFocusIndex === -1) {
          menuFocusIndex = resolveMenuStartIndex(items);
          updateMenuFocus();
          return;
        }
        const step = e.shiftKey ? -1 : 1;
        menuFocusIndex = (menuFocusIndex + step + items.length) % items.length;
        updateMenuFocus();
        return;
      }

      // ---- Arrow keys: 2D spatial navigation ----
      let direction = null;
      if (e.key === 'ArrowUp') direction = 'up';
      else if (e.key === 'ArrowDown') direction = 'down';
      else if (e.key === 'ArrowLeft') direction = 'left';
      else if (e.key === 'ArrowRight') direction = 'right';

      if (direction) {
        e.preventDefault();
        // If nothing is focused yet, start at the active/nearest item
        if (menuFocusIndex === -1) {
          menuFocusIndex = resolveMenuStartIndex(items);
          updateMenuFocus();
          return;
        }
        const newIndex = findClosestElementInDirection(menuFocusIndex, direction, items);
        if (newIndex !== -1) {
          menuFocusIndex = newIndex;
          updateMenuFocus();
        }
      }
    }
  });

  // Mouse: Forward button (button 4) to toggle menu
  // Air mouse / universal remote: Backward button (button 3) to toggle menu
  document.addEventListener('mouseup', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = resolveMenuStartIndex(getMenuItems());
        updateMenuFocus();
      }
    }
  });

  // Also intercept mousedown for these buttons to suppress browser back/forward nav
  document.addEventListener('mousedown', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
    }
  }, true);

  // Fallback: auxclick fires on some browsers for non-primary mouse buttons
  document.addEventListener('auxclick', (e) => {
    if (e.button === 4 || e.button === 3) {
      e.preventDefault();
      toggleSidebar();
      if (isMenuVisible()) {
        menuFocusIndex = resolveMenuStartIndex(getMenuItems());
        updateMenuFocus();
      }
    }
  });

  // Mouse: KHÔNG tự mở menu khi rê chuột. Trước đây vùng 120×120 góc dưới-trái
  // tự bật sidebar → bác sĩ thao tác HUD dưới dễ mở menu nhầm. Menu nay chỉ mở
  // bằng nút #menu-toggle-btn (góc trên-trái), phím ~/`, Home, ContextMenu
  // hoặc nút chuột phụ.

  // ---- Fullscreen toggle button (top-right of sidebar header) ----
  const fsBtn = document.getElementById('fullscreen-btn');
  if (fsBtn) {
    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.();
      }
    });
  }
}

export { highlightMenuItem, setupSidebar };
