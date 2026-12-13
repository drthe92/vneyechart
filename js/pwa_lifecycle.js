/**
 * pwa_lifecycle.js — Vòng đời PWA + khóa điều hướng Back/Forward.
 *
 * Tách từ main.js (B8 phần 2, pure refactor). Nạp SAU main.js để
 * window.showGlobalToast đã sẵn sàng; việc đăng ký SW vẫn nằm trong
 * sự kiện `load` như trước nên thời điểm chạy không đổi.
 *
 * Gồm 2 khối độc lập:
 *   1. initPWA(): đăng ký /sw.js; kiểm tra bản mới lúc boot/online/30 phút/
 *      kết thúc phiên khám; tự reload khi kiosk rảnh; chốt chống reload-loop
 *      5 phút; cờ window.__pwaReady.
 *   2. Khóa Back/Forward: history lock + chặn nút chuột 4/5 + chặn vuốt mép.
 *
 * Chống kẹt cập nhật: "kiosk bận" chỉ tính phiên khám THẬT đang dùng. Phiên
 * khám ẩn danh hoặc phiên cũ/quá hạn (khôi phục từ localStorage, mở máy nhiều
 * ngày) không chặn cập nhật vô hạn — chính sách nằm ở js/pwa_update_policy.js
 * (có unit test). Phiên thật vẫn tuyệt đối không bị reload cắt ngang; chỉ hiện
 * banner nhắc định kỳ để bác sĩ tự tải lại ở điểm an toàn.
 *
 * Không chứa logic đo/chấm điểm, schema EMR, optotype hay Remote.
 */

// ================================================================
//  PWA: Đăng ký Service Worker + Trạng thái mạng + Kiểm soát cập nhật
// ================================================================
(function initPWA() {
    if (!('serviceWorker' in navigator)) return;

    const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 phút khi tab đang mở
    const IDLE_BEFORE_AUTO_RELOAD_MS = 60000;        // kiosk rảnh 60s mới tự cập nhật
    const RELOAD_LOOP_GUARD_MS = 5 * 60 * 1000;      // không tự reload quá 1 lần/5 phút
    const UPDATE_REMINDER_INTERVAL_MS = 10 * 60 * 1000; // nhắc lại khi phiên khám thật đang mở

    // [FIX "LOAD 2 LẦN"] Page CHỈ reload khi CÓ CỜ CẤP PHÉP: người dùng bấm
    // Update Toast, hoặc kiosk đã rảnh đủ 60 giây / vừa kết thúc phiên khám và
    // không còn modal. controllerchange do clients.claim() lần cài đầu KHÔNG
    // được phép làm boot lại toàn bộ app.
    let __pwaUpdateApproved = false;
    let __pwaRegistration = null;
    let __pwaPendingWorker = null;
    let __pwaUpdateToastShown = false;
    let __pwaReadyAnnounced = false;
    let __pwaIdleWatcher = null;
    let __pwaIdleSince = 0;
    let __pwaReminderWatcher = null;
    const __pwaWatchedWorkers = new WeakSet();

    /**
     * Phiên khám hiện tại có phải "phiên thật đang dùng" không.
     * Fail-safe: thiếu module chính sách hoặc lỗi bất ngờ → coi như ĐANG KHÁM
     * (không tự reload), thà kẹt còn hơn cắt ngang phiên đo.
     */
    function examBlocksUpdate() {
        const exam = window.__currentExam;
        if (!exam) return false;
        try {
            const policy = window.PwaUpdatePolicy;
            if (policy && typeof policy.shouldBlockAutoUpdate === 'function') {
                return !!policy.shouldBlockAutoUpdate(exam);
            }
        } catch (err) { /* rơi xuống fail-safe bên dưới */ }
        return true;
    }

    // --- Toast helper: delegate về showGlobalToast DUY NHẤT ---
    function showPwaToast(message, options = {}) {
        const { duration = 3000, actionText = null, onAction = null } = options;
        if (typeof window.showGlobalToast === 'function') {
            window.showGlobalToast(message, 'info', { duration, actionText, onAction });
        }
    }

    // --- Persistent storage: Chrome không tự thu hồi Cache/IndexedDB khi đầy đĩa ---
    function requestPersistentStorage() {
        try {
            const request = navigator.storage && typeof navigator.storage.persist === 'function'
                ? navigator.storage.persist()
                : null;
            if (request && typeof request.catch === 'function') request.catch(() => {});
        } catch (err) {
            /* trình duyệt không hỗ trợ — bỏ qua */
        }
    }

    function isPwaOnline() {
        try {
            if (window.NetworkMonitor && typeof window.NetworkMonitor.isOnline === 'function') {
                return !!window.NetworkMonitor.isOnline();
            }
        } catch (err) { /* bỏ qua, fallback navigator */ }
        return navigator.onLine !== false;
    }

    function outboxWriteInFlight() {
        const queue = window.OfflineSyncQueue;
        if (!queue) return false;
        try {
            if (typeof queue.isFlushing === 'function') return !!queue.isFlushing();
            if (typeof queue.isBusy === 'function') return !!queue.isBusy();
            if (typeof queue.isSyncing === 'function') return !!queue.isSyncing();
            if (queue.__flushing || queue._flushing || queue.flushing) return true;
        } catch (err) { /* bỏ qua */ }
        return false;
    }

    function hasOpenModal() {
        const nodes = document.querySelectorAll('.exam-modal, #global-result-modal, .global-dialog-overlay');
        for (const el of nodes) {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
            if (el.getClientRects().length > 0) return true;
        }
        return false;
    }

    function isKioskBusy() {
        // Chỉ phiên khám THẬT đang dùng mới chặn; phiên ẩn danh/quá hạn coi như rảnh.
        if (examBlocksUpdate()) return true;
        if (window.currentTherapy != null) return true;
        if (hasOpenModal()) return true;
        if (outboxWriteInFlight()) return true;
        return false;
    }

    function reloadedRecently() {
        try {
            const last = Number(sessionStorage.getItem('vt_sw_last_reload') || 0);
            return last > 0 && (Date.now() - last) < RELOAD_LOOP_GUARD_MS;
        } catch (err) {
            return false;
        }
    }

    function markReloadNow() {
        try { sessionStorage.setItem('vt_sw_last_reload', String(Date.now())); } catch (err) { /* bỏ qua */ }
    }

    function stopIdleWatcher() {
        if (__pwaIdleWatcher) {
            clearInterval(__pwaIdleWatcher);
            __pwaIdleWatcher = null;
        }
        __pwaIdleSince = 0;
    }

    function postSkipWaiting(reason) {
        const worker = __pwaPendingWorker || (__pwaRegistration && __pwaRegistration.waiting);
        if (!worker) return false;
        if (reloadedRecently()) {
            if (reason === 'user') {
                showPwaToast('Bản cập nhật sẽ được áp dụng ở lần mở sau (vừa cập nhật gần đây).', { duration: 4000 });
            }
            return false;
        }
        __pwaUpdateApproved = true;
        try {
            worker.postMessage({ type: 'SKIP_WAITING' });
        } catch (err) {
            __pwaUpdateApproved = false;
            return false;
        }
        return true;
    }

    function startIdleWatcher() {
        if (__pwaIdleWatcher) return;
        __pwaIdleSince = 0;
        __pwaIdleWatcher = setInterval(() => {
            if (!__pwaPendingWorker) {
                stopIdleWatcher();
                return;
            }
            /* Auto-update chỉ khi kiosk rảnh và đang có mạng. */
            if (!isPwaOnline() || isKioskBusy()) {
                __pwaIdleSince = 0;
                return;
            }
            if (!__pwaIdleSince) __pwaIdleSince = Date.now();
            if (Date.now() - __pwaIdleSince < IDLE_BEFORE_AUTO_RELOAD_MS) return;
            if (postSkipWaiting('idle')) stopIdleWatcher();
        }, 5000);
    }

    function stopUpdateReminder() {
        if (__pwaReminderWatcher) {
            clearInterval(__pwaReminderWatcher);
            __pwaReminderWatcher = null;
        }
    }

    /**
     * Banner nhắc định kỳ khi bản mới đang chờ nhưng phiên khám thật đang mở.
     * Tự cập nhật khi rảnh vẫn do idle watcher lo; nhắc để tình trạng "kẹt"
     * không im lặng: bác sĩ chủ động tải lại ở điểm an toàn (hết một bài đo).
     */
    function startUpdateReminder() {
        if (__pwaReminderWatcher) return;
        __pwaReminderWatcher = setInterval(() => {
            if (!__pwaPendingWorker) {
                stopUpdateReminder();
                return;
            }
            if (reloadedRecently()) return;
            if (!examBlocksUpdate()) return;
            showPwaToast('Có phiên bản mới — kết thúc phiên khám rồi bấm Tải lại', {
                duration: 8000,
                actionText: 'Tải lại',
                onAction: () => { postSkipWaiting('user'); },
            });
        }, UPDATE_REMINDER_INTERVAL_MS);
    }

    function onNewWorker(worker) {
        if (!worker) return;
        if (__pwaPendingWorker !== worker) {
            __pwaPendingWorker = worker;
            __pwaUpdateToastShown = false;
        }
        startIdleWatcher();
        startUpdateReminder();

        if (__pwaUpdateToastShown) return;
        __pwaUpdateToastShown = true;
        // Đang có phiên khám/game/modal → KHÔNG tự reload; bác sĩ bấm mới tải lại.
        showPwaToast('Có phiên bản mới — Bấm để tải lại', {
            duration: 0,
            actionText: 'Tải lại',
            onAction: () => { postSkipWaiting('user'); },
        });
    }

    function watchWorker(worker) {
        if (!worker || __pwaWatchedWorkers.has(worker)) return;
        __pwaWatchedWorkers.add(worker);
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                onNewWorker(worker);
            }
        });
    }

    async function updateRegistration(reason) {
        if (!__pwaRegistration || !isPwaOnline()) return;
        try {
            await __pwaRegistration.update();
        } catch (err) {
            /* mất mạng/chập chờn: lần kiểm tra sau sẽ thử lại */
        }
    }

    function tryAutoUpdateWhenIdle(reason) {
        if (!__pwaPendingWorker) return;
        if (!isPwaOnline() || isKioskBusy()) return;
        if (postSkipWaiting(reason)) stopIdleWatcher();
    }

    // --- Sự kiện: mạng online lại → kiểm tra bản mới ngay (plan §1.3 b) ---
    window.addEventListener('network:online', () => { updateRegistration('network-online'); });

    // --- Sự kiện: vừa kết thúc phiên khám → kiểm tra + tự cập nhật nếu rảnh ---
    document.addEventListener('exam:session-ended', () => {
        updateRegistration('exam-session-ended');
        if (!__pwaPendingWorker) return;
        [800, 2500].forEach((delay) => {
            setTimeout(() => tryAutoUpdateWhenIdle('exam-session-ended'), delay);
        });
    });

    // --- Đăng ký SW: toast sẵn sàng + Update Toast (chống mất session) ---
    window.addEventListener('load', () => {
        requestPersistentStorage();

        navigator.serviceWorker.register('/sw.js')
            .then((reg) => {
                __pwaRegistration = reg;

                // Bản mới đã tải sẵn nhưng chưa reload từ lần mở trước.
                if (reg.waiting) onNewWorker(reg.waiting);
                if (reg.installing) watchWorker(reg.installing);

                reg.addEventListener('updatefound', () => watchWorker(reg.installing));

                // (a) Kiểm tra bản mới lúc boot sau load (nếu đang online).
                updateRegistration('boot');

                navigator.serviceWorker.ready
                    .then((readyReg) => {
                        if (!readyReg || !readyReg.active) return;
                        // SW active nghĩa là precache nguyên tử đã xong (B2).
                        window.__pwaReady = true;
                        if (!__pwaReadyAnnounced) {
                            __pwaReadyAnnounced = true;
                            showPwaToast('Hệ thống đã sẵn sàng hoạt động ngoại tuyến');
                        }
                    })
                    .catch(() => { /* SW chưa sẵn sàng — không chặn app */ });
            })
            .catch((err) => console.error('Service Worker registration failed:', err));
    });

    // (c) Định kỳ mỗi 30 phút khi tab đang mở.
    setInterval(() => {
        if (isPwaOnline()) updateRegistration('periodic');
    }, UPDATE_CHECK_INTERVAL_MS);

    // Khi worker mới đã activate sau khi được cấp phép → tải lại đúng lúc.
    // Chỉ reload khi có cờ cấp phép + chống vòng lặp 5 phút.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!__pwaUpdateApproved) return;
        if (reloadedRecently()) {
            __pwaUpdateApproved = false;
            return;
        }
        markReloadNow();
        window.location.reload();
    });
})();

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Khóa Back/Forward của trình duyệt
//  -----------------------------------------------------------------
//  Alt+← / Alt+→, nút Back/Forward trên remote/chuột, vuốt mép màn
//  hình cảm ứng... nếu làm trình duyệt điều hướng lịch sử thì trang
//  rời đi → mất fullscreen + mất phiên. Chốt 1 entry lịch sử và tự
//  đẩy lại ngay khi popstate.
// ================================================================
(function historyLock() {
  try {
    if (window.history && history.pushState) {
      history.pushState({ __vtLocked: true }, '');
      window.addEventListener('popstate', () => {
        history.pushState({ __vtLocked: true }, '');
      });
    }
  } catch (e) { /* noop */ }
})();

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Chặn nút chuột Back/Forward (4/5)
//  -----------------------------------------------------------------
//  Chrome điều hướng lịch sử trên nút 4/5 — chặn ở cả mousedown
//  (trước khi điều hướng kịp kích hoạt) + auxclick (phòng hờ).
//  Giữ nguyên handler mouseup hiện có (bấm nút 4/5 = mở menu).
// ================================================================
document.addEventListener('mousedown', (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
}, { passive: false });
document.addEventListener('auxclick', (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
}, { passive: false });

// ================================================================
//  [CHỐNG THOÁT APP VÔ TÌNH] Chặn vuốt mép màn hình cảm ứng
//  -----------------------------------------------------------------
//  Back-gesture của Android/iOS khởi phát từ mép trái/phải màn hình.
//  Vuốt ngang bắt đầu ≤24px từ mép → preventDefault để trình duyệt
//  không điều hướng Back/Forward. Chạy ĐỘC LẬP với universalInput
//  (vẫn hiệu lực khi game đang chạy / universalInput bị suspend).
// ================================================================
(function edgeSwipeGuard() {
  let edgeTouch = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    if (!t) return;
    edgeTouch = {
      x: t.clientX,
      y: t.clientY,
      edge: t.clientX < 24 || t.clientX > window.innerWidth - 24,
    };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!edgeTouch || !edgeTouch.edge) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - edgeTouch.x;
    const dy = t.clientY - edgeTouch.y;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
      e.preventDefault(); // vuốt mép ngang = back gesture → chặn
    }
  }, { passive: false });
})();
