/**
 * UniversalInput — Hệ thống nhận diện tín hiệu chuẩn y khoa.
 *
 * Hỗ trợ đồng thời:
 *   - Bàn phím  (KeyboardEvent)
 *   - Chuột     (MouseEvent + WheelEvent)
 *   - Cảm ứng   (TouchEvent — swipe)
 *
 * Phát CustomEvent lên document:  'app:next' | 'app:prev' | 'app:back' | 'app:shuffle'
 * để tách biệt hoàn toàn khỏi logic module test.
 *
 * Usage:
 *   const input = new UniversalInput();
 *   input.attach();
 *   // Lắng nghe ở main.js:
 *   document.addEventListener('app:next', (e) => nextStep(e.detail.source));
 */

// ================================================================
//  Throttle utility
// ================================================================

/**
 * Tạo phiên bản throttle của hàm `fn`.
 * Trong khoảng thời gian `cooldown` (ms) hàm chỉ được gọi tối đa 1 lần.
 * Lần gọi cuối cùng trong khoảng sẽ được lưu và chạy sau khi hết cooldown.
 *
 * @param {Function} fn
 * @param {number}   cooldown  Thời gian chờ (ms)
 * @returns {Function}
 */
function throttle(fn, cooldown) {
  let lastCall = 0;
  let timeoutId = null;

  return function throttled(...args) {
    const now = Date.now();
    const remaining = cooldown - (now - lastCall);

    if (remaining <= 0) {
      // Đã đủ thời gian chờ → gọi ngay (leading edge)
      // Hủy timeout trễ (nếu có) để không gọi thừa
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      lastCall = now;
      fn.apply(this, args);
    } else if (!timeoutId) {
      // Chưa đủ → lên lịch gọi ĐÚNG 1 LẦN sau khi hết cooldown (trailing edge)
      // lastCall sẽ được cập nhật tại thời điểm thực thi thực tế
      timeoutId = setTimeout(() => {
        lastCall = Date.now();
        timeoutId = null;
        fn.apply(this, args);
      }, remaining);
    }
  };
}

// ================================================================
//  UniversalInput
// ================================================================

class UniversalInput {
  /**
   * @param {Object} [options]
   * @param {number} [options.swipeThreshold=50]  Pixel tối thiểu để nhận swipe.
   * @param {number} [options.wheelCooldown=250]  Throttle wheel (ms).
   * @param {boolean} [options.logToConsole=true] Log action ra console.
   */
  constructor(options = {}) {
    this.swipeThreshold = options.swipeThreshold ?? 50;
    this.wheelCooldown  = options.wheelCooldown  ?? 250;
    this.logToConsole   = options.logToConsole   ?? true;

    /** @type {'NEXT'|'PREV'|'BACK'|null} */
    this.lastAction = null;

    /** Callback cũ (optional) — giữ tương thích. */
    this.onAction = null;

    /** @type {boolean} - Flag to suspend/resume input handling */
    this.isSuspended = false;

    /**
     * @type {boolean} - Module switching: bật khi menu chính đang mở.
     * Khi bật, các phím điều hướng (mũi tên, Enter, Space) thuộc về menu,
     * UniversalInput không phát tín hiệu NEXT/PREV/SHUFFLE nữa.
     * LƯU Ý: cờ này chỉ là gợi ý — quyết định cuối cùng đọc DOM trực tiếp
     * (_isMenuOpen) vì nhiều đường code hiện/ẩn sidebar mà không qua toggle.
     */
    this.moduleSwitchingEnabled = false;

    // --- Bound handlers ---
    this._boundKeydown      = this._onKeydown.bind(this);
    this._boundMouseDown    = this._onMouseDown.bind(this);
    this._boundContextMenu  = this._onContextMenu.bind(this);
    this._boundWheel        = throttle(this._onWheel.bind(this), this.wheelCooldown);
    this._boundTouchStart   = this._onTouchStart.bind(this);
    this._boundTouchMove    = this._onTouchMove.bind(this);
    this._boundTouchEnd     = this._onTouchEnd.bind(this);
    this._boundPopState     = this._onPopState.bind(this);

    /** @private */
    this._touchStartX = 0;
    this._touchStartY = 0;
    this._isAttached = false;

    // --- Gamepad support for flying mouse ---
    this._gamepadCheckInterval = null;
  }

  /**
   * Check for gamepad input (some flying mice appear as gamepads)
   * @private
   */
  _checkGamepads() {
    if (!navigator.getGamepads) return;

    const gamepads = navigator.getGamepads();
    for (let i = 0; i < gamepads.length; i++) {
      const gp = gamepads[i];
      if (gp && gp.connected) {
        for (let j = 0; j < gp.buttons.length; j++) {
          if (gp.buttons[j].pressed && gp.buttons[j].value > 0.5) {
            // Map gamepad button 0 (A) or 1 (B) to NEXT action
            if (j === 0 || j === 1) {
              this._emit('NEXT', { source: 'gamepad', button: j });
            }
          }
        }
      }
    }
  }

  /**
   * Suspend input handling - all events will be ignored until resume() is called.
   */
  suspend() {
    this.isSuspended = true;
  }

  /**
   * Resume input handling - events will be processed again.
   */
  resume() {
    this.isSuspended = false;
  }

  /**
   * Cửa công khai cho nguồn ngoài (Remote điện thoại) bơm lệnh vào cùng luồng.
   * Tôn trọng isSuspended; mặc định gắn detail.source = 'phone-remote'.
   *
   * @param {'NEXT'|'PREV'|'BACK'|'SHUFFLE'|'REMOTE_COMMAND'} action
   * @param {Object} [detail]
   * @returns {boolean} false nếu đang suspend (lệnh không được phát).
   */
  inject(action, detail = {}) {
    if (this.isSuspended) return false;
    if (!action) return false;
    const payload = { ...detail, source: detail.source || 'phone-remote' };
    this._emit(action, payload);
    return true;
  }

  /**
   * Menu có đang mở thật không (nguồn sự thật duy nhất: DOM).
   * @returns {boolean}
   * @private
   */
  _isMenuOpen() {
    try {
      const sb = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
      if (!sb || sb.classList.contains('sidebar-hidden')) return false;
      const r = sb.getBoundingClientRect();
      return (r.width > 0 && r.height > 0) || sb.offsetParent !== null;
    } catch (e) {
      return false;
    }
  }

  /**
   * Bật module switching: menu chính đang mở, menu sở hữu các phím điều hướng.
   */
  enableModuleSwitching() {
    this.moduleSwitchingEnabled = true;
  }

  /**
   * Tắt module switching: menu chính đã đóng, trả phím điều hướng cho test.
   */
  disableModuleSwitching() {
    this.moduleSwitchingEnabled = false;
  }

  // ================================================================
  //  Lifecycle
  // ================================================================

  /**
   * Bắt đầu lắng nghe (gắn listener vào document / window).
   * An toàn khi gọi nhiều lần.
   */
  attach() {
    if (this._isAttached) return;
    this._isAttached = true;

    const doc = document;
    const win = window;

    // Keyboard - with capture to catch all
    doc.addEventListener('keydown', this._boundKeydown, true);

    // Mouse
    doc.addEventListener('mousedown', this._boundMouseDown);
    win.addEventListener('contextmenu', this._boundContextMenu);

    // Wheel (passive:false để có thể gọi e.preventDefault() chặn scroll trang)
    doc.addEventListener('wheel', this._boundWheel, { passive: false });

    // Touch (passive:false để có thể gọi e.preventDefault() chặn swipe Back/Forward)
    doc.addEventListener('touchstart', this._boundTouchStart, { passive: false });
    doc.addEventListener('touchmove',  this._boundTouchMove,  { passive: false });
    doc.addEventListener('touchend',   this._boundTouchEnd);

    // Android TV Box Kiosk: khóa nút Back cứng của hệ điều hành.
    // Push một state "mồi" để mọi lần Back đều nổ popstate trong app; sau đó
    // push lại ngay và phát BACK cho app thay vì để WebView thoát ra Home.
    try {
      window.history.pushState({ kioskLock: true }, '');
      win.addEventListener('popstate', this._boundPopState);
    } catch (e) { /* history API không khả dụng */ }
  }

  /**
   * Dừng lắng nghe và dọn dẹp.
   */
  detach() {
    if (!this._isAttached) return;
    this._isAttached = false;

    const doc = document;
    const win = window;

    doc.removeEventListener('keydown',    this._boundKeydown);
    doc.removeEventListener('mousedown',  this._boundMouseDown);
    win.removeEventListener('contextmenu', this._boundContextMenu);
    doc.removeEventListener('wheel',      this._boundWheel);
    doc.removeEventListener('touchstart', this._boundTouchStart);
    doc.removeEventListener('touchmove',  this._boundTouchMove);
    doc.removeEventListener('touchend',   this._boundTouchEnd);
    win.removeEventListener('popstate',   this._boundPopState);
  }

  /**
   * Android hardware Back (popstate): giữ app trong Kiosk và phát BACK.
   * Bỏ qua khi đang có modal chặn (dialog/CC calibration) để không điều hướng
   * bài test phía sau modal.
   * @private
   */
  _onPopState() {
    try { window.history.pushState({ kioskLock: true }, ''); } catch (e) { /* ignore */ }
    if (this.isSuspended) return;
    // Chỉ chặn khi có modal THỰC SỰ đang hiển thị. Các .exam-modal được tạo
    // sẵn trong DOM từ lúc boot (display:none) nên không được kiểm tra bằng
    // querySelector đơn thuần — nếu không, Back sẽ không bao giờ hoạt động.
    const blocking = Array.from(document.querySelectorAll(
      '.cc-modal-overlay, .global-dialog-overlay, .exam-modal, .calib-modal-overlay, .remote-modal-overlay'
    )).some((el) => {
      const cs = window.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
    });
    if (blocking) return;
    this._emit('BACK', { source: 'android-hardware-back' });
  }

  // ================================================================
  //  1. Bàn phím (KeyboardEvent)
  // ================================================================

  /**
   * @param {KeyboardEvent} e
   * @private
   */
  _onKeydown(e) {
    // 0. Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    // 1. Bảo vệ nhập liệu / modal.
    //    - INPUT/TEXTAREA: nhường phím cho việc gõ và di chuyển con trỏ.
    //    - BUTTON/SELECT: nếu là phím mũi tên, blur rồi điều hướng bài test
    //      (tránh lỗi "click nút chấm điểm ETDRS xong mũi tên chết").
    //    - Modal: không điều hướng bài test phía sau.
    const t = e.target;
    const tag = t && t.tagName;
    const inModal = !!(t && typeof t.closest === 'function' &&
      t.closest('.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, .remote-modal-overlay'));
    if (inModal) return;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) {
      return;
    }
    // Enter/Space trên control đang focus chỉ kích hoạt control đó (vd. chấm
    // chữ ETDRS sai); không được phát app:next/app:shuffle làm nhảy dòng/đổi chữ.
    const focusedActivator = (t && typeof t.closest === 'function')
      ? t.closest('[role="button"], .etdrs-letter')
      : null;
    if (focusedActivator && (e.key === 'Enter' || e.key === ' ')) return;
    const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    if (tag === 'BUTTON' || tag === 'SELECT') {
      if (!ARROW_KEYS.includes(e.key)) return; // Enter/Space vẫn kích hoạt control
      try { t.blur(); } catch (err) { /* ignore */ }
    }

    // 2. Chặn key spam: bỏ qua mọi phím khi người dùng giữ (e.repeat)
    if (e.repeat) return;

    // 2.5 Khi menu chính đang mở (module switching), các phím điều hướng thuộc
    // về menu (điều hướng mục, kích hoạt mục). Không phát tín hiệu test.
    // Riêng Escape/Backspace vẫn được phép (BACK) để giữ hành vi cũ.
    // [FIX REMOTE CHẾT PHÍM] Đọc trạng thái menu TRỰC TIẾP từ DOM thay vì chỉ
    // tin cờ moduleSwitchingEnabled — hotzone chuột, therapeutic controller và
    // nhiều chỗ add/remove 'sidebar-hidden' mà không đồng bộ cờ, khiến phím vừa
    // đổi bài test vừa cướp focus menu (nhấn sau viên đầu tiên "chết" hẳn).
    if (this.moduleSwitchingEnabled || this._isMenuOpen()) {
      const navKeys = ['ArrowRight', 'ArrowDown', 'PageDown', 'Enter',
                       'ArrowLeft', 'ArrowUp', 'PageUp', ' '];
      if (navKeys.includes(e.key)) return;
    }

    // 3. Phím đặc thù của remote/chuột bay GS10.
    //    - F12 (123) trên một số firmware GS10
    //    - DPAD_CENTER của Android TV WebView (23)
    //    - Enter / Select
    //    Phát thêm OK (cho module cần "xác nhận") nhưng vẫn giữ NEXT để
    //    tương thích với toàn bộ module cũ.
    if (e.keyCode === 123 || e.keyCode === 23 || e.key === 'Enter' || e.key === 'Select') {
      e.preventDefault();
      this._emit('OK', { source: 'gs10', key: e.key, keyCode: e.keyCode });
      if (e.key !== 'Enter') {
        this._emit('NEXT', { source: 'gs10', key: e.key || 'OK', keyCode: e.keyCode });
      } else {
        this._emit('NEXT', { source: 'gs10', key: 'Enter', keyCode: e.keyCode });
      }
      return;
    }

    let action = null;

    switch (e.key) {
      // ----- NEXT / hướng độc lập -----
      case 'ArrowRight':
        e.preventDefault();
        this._emit('RIGHT', { source: 'gs10', key: e.key });
        action = 'NEXT';
        break;

      case 'ArrowDown':
        e.preventDefault();
        this._emit('DOWN', { source: 'gs10', key: e.key });
        action = 'NEXT';
        break;

      case 'PageDown':
        e.preventDefault();
        this._emit('PAGE_DOWN', { source: 'gs10', key: e.key });
        action = 'NEXT';
        break;

      // ----- PREV / hướng độc lập -----
      case 'ArrowLeft':
        e.preventDefault();
        this._emit('LEFT', { source: 'gs10', key: e.key });
        action = 'PREV';
        break;

      case 'ArrowUp':
        e.preventDefault();
        this._emit('UP', { source: 'gs10', key: e.key });
        action = 'PREV';
        break;

      case 'PageUp':
        e.preventDefault();
        this._emit('PAGE_UP', { source: 'gs10', key: e.key });
        action = 'PREV';
        break;

      // ----- BACK -----
      case 'Escape':
      case 'Backspace':
      case 'BrowserBack':
      case 'GoBack':
        action = 'BACK';
        e.preventDefault();
        break;

      // ----- MENU (nút chuột phải/ContextMenu trên một số firmware) -----
      case 'ContextMenu':
      case 'F1':
        e.preventDefault();
        this._emit('MENU', { source: 'gs10', key: e.key });
        return;

      // ----- SHUFFLE (đổi chữ tại chỗ, giữ nguyên LogMAR) -----
      case ' ':
        action = 'SHUFFLE';
        e.preventDefault();
        break;

      default:
        return;
    }

    this._emit(action, { source: 'keyboard', key: e.key });
  }

  // ================================================================
  //  2. Chuột (MouseEvent)
  // ================================================================

  /**
   * mousedown: left button → NEXT, right button → PREV, middle → SHUFFLE.
   * Chuột phải = PREV là thiết kế gốc của bảng thị lực (bác sĩ bấm để lùi
   * dòng / tăng cỡ chữ). KHÔNG dùng chuột phải làm BACK toàn cục — sẽ làm
   * bác sĩ thoát bài test ngoài ý muốn.
   * @param {MouseEvent} e
   * @private
   */
  _onMouseDown(e) {
    // Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    // Bỏ qua tương tác trên button, link, input, sidebar/modal/control panel.
    const tgt = e.target;
    const control = (tgt && typeof tgt.closest === 'function')
      ? tgt.closest('button, a, input, select, textarea, [role="button"], .etdrs-letter, #sidebar, .exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, .remote-modal-overlay, .modal-optimized, #etdrs-score-panel, #pelli-score-panel, #ishihara-score-panel, .ishihara-grid .ishihara-figure, .acc-wrap, .amsler-toolbar, .ishihara-toolbar, .duo-toolbar, #ac-e-pad, .astig-info, .d15-root, .hrr-root, .hrr-workspace')
      : null;
    if (control) return;

    // Một số module dùng chuột phải cho chức năng lâm sàng riêng.
    const activeId = (typeof window !== 'undefined' && window.__state)
      ? window.__state.currentTest
      : null;
    const CONTEXT_MENU_MODULES = ['hiding-heidi', 'dynamic-fixation'];

    if (e.button === 0) {
      // Chuột trái → NEXT
      this._emit('NEXT', { source: 'mouse', button: 'left' });
    } else if (e.button === 1) {
      // Chuột giữa (nút cuộn) → SHUFFLE (đổi chữ, giữ nguyên LogMAR)
      this._emit('SHUFFLE', { source: 'mouse', button: 'middle' });
    } else if (e.button === 2) {
      if (activeId && CONTEXT_MENU_MODULES.includes(activeId)) return;
      // Chuột phải → PREV (thiết kế gốc; không phải BACK)
      this._emit('PREV', { source: 'mouse', button: 'right' });
    }
  }

  /**
   * Chỉ chặn menu chuột phải native của trình duyệt.
   * Không phát BACK tại đây: chuột phải đã được xử lý thành PREV ở mousedown.
   * @param {MouseEvent} e
   * @private
   */
  _onContextMenu(e) {
    // Luôn chặn menu native trên Kiosk — kể cả khi UniversalInput đang suspend
    // (game trị liệu), tránh bung menu chuột phải giữa phòng khám.
    e.preventDefault();
  }

  // ================================================================
  //  3. Con lăn chuột (WheelEvent) — throttle 250ms
  // ================================================================

  /**
   * wheel: cuộn xuống → NEXT, cuộn lên → PREV.
   * Đã được bọc bằng throttle() trong constructor.
   * @param {WheelEvent} e
   * @private
   */
  _onWheel(e) {
    // Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    // Modal/sidebar đang mở: con lăn thuộc về nội dung đó (cuộn modal, chỉnh
    // slider hiệu chuẩn…), KHÔNG rò thành NEXT/PREV cho bài test phía sau và
    // KHÔNG chặn scroll của modal.
    const t = e.target;
    const inModal = !!(t && typeof t.closest === 'function' &&
      t.closest('.exam-modal, .global-dialog-overlay, .cc-modal-overlay, .calib-modal-overlay, .remote-modal-overlay, #sidebar'));
    if (inModal) return;

    if (e.deltaY > 0) {
      this._emit('NEXT', { source: 'wheel', deltaY: e.deltaY });
    } else if (e.deltaY < 0) {
      this._emit('PREV', { source: 'wheel', deltaY: e.deltaY });
    } else {
      return; // deltaY === 0 → không chặn scroll
    }

    // Chặn trang web bị cuộn lết khi bác sĩ lăn chuột đổi test
    e.preventDefault();
  }

  // ================================================================
  //  4. Cảm ứng (TouchEvent) — swipe left / right
  // ================================================================

  /**
   * @param {TouchEvent} e
   * @private
   */
  _onTouchStart(e) {
    // Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    const touch = e.changedTouches[0];
    if (!touch) return;
    this._touchStartX = touch.clientX;
    this._touchStartY = touch.clientY;
  }

  /**
   * Phát hiện swipe ngang.
   * @param {TouchEvent} e
   * @private
   */
  _onTouchEnd(e) {
    // Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    const touch = e.changedTouches[0];
    if (!touch) return;

    const dx = touch.clientX - this._touchStartX;
    const dy = touch.clientY - this._touchStartY;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (absDx < this.swipeThreshold || absDx < absDy) return;

    const action = dx < 0 ? 'NEXT' : 'PREV';
    this._emit(action, { source: 'touch', deltaX: dx });
  }

  /**
   * Chặn xung đột vuốt trình duyệt (Back/Forward) khi vuốt ngang.
   * Chỉ gọi preventDefault khi người dùng thực sự vuốt ngang
   * (|dx| > |dy|) để không cản trở cuộn dọc bình thường.
   * @param {TouchEvent} e
   * @private
   */
  _onTouchMove(e) {
    // Kiểm tra suspend - bỏ qua nếu đang bị tạm dừng
    if (this.isSuspended) return;

    const touch = e.changedTouches[0];
    if (!touch) return;

    const dx = touch.clientX - this._touchStartX;
    const dy = touch.clientY - this._touchStartY;

    // Vuốt ngang → chặn trình duyệt điều hướng Back/Forward trên mobile/tablet
    if (Math.abs(dx) > Math.abs(dy)) {
      e.preventDefault();
    }
  }

  // ================================================================
  //  Event Dispatching — CustomEvent
  // ================================================================

  /**
   * Phát tín hiệu: log console + dispatch CustomEvent + callback cũ.
   *
   * @param {'NEXT'|'PREV'|'BACK'|'SHUFFLE'} action
   * @param {Object} [detail={}]
   * @private
   */
  _emit(action, detail = {}) {
    this.lastAction = action;

    // 1. Dispatch CustomEvent lên document
    const eventName = `app:${action.toLowerCase()}`;  // app:next, app:prev, app:back, app:shuffle
    document.dispatchEvent(new CustomEvent(eventName, {
      bubbles: true,
      detail: detail,
    }));

    // 3. Callback cũ (optional)
    if (typeof this.onAction === 'function') {
      this.onAction(action, detail);
    }
  }
}

// ================================================================
//  Export
// ================================================================
export default UniversalInput;
export { UniversalInput, throttle };