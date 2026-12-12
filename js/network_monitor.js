/* network_monitor.js — Nguồn sự thật duy nhất về kết nối mạng (PWA plan §3.2)
 *
 * 3 lớp phát hiện Online/Offline:
 *   1) Tín hiệu OS: navigator.onLine + 'online'/'offline' (offline → ngay lập tức).
 *   2) Active WAN Probe: GET /version.json?ping=... timeout 3.5s (0 read Firestore).
 *      Kiosk cắm LAN vào router phòng khám: WAN đứt nhưng navigator.onLine vẫn true,
 *      nên lớp 2 mới là nguồn quyết định chính.
 *   3) Hook LAN: setLanStatus(boolean) độc lập với WAN cho Remote LAN (B9).
 *
 * UI: pill #pwa-network-pill với 4 trạng thái — ẩn khi online bình thường,
 * offline (hổ phách tối), đang đồng bộ (xanh dương), chờ đồng bộ/lỗi (đỏ cam).
 *
 * Không mở onSnapshot heartbeat giả lên Firestore (tốn read quota). Lỗi mạng
 * thật từ thao tác Firestore được báo qua reportFirestoreFailure().
 */
(function initNetworkMonitor() {
    'use strict';

    const PROBE_URL = '/version.json';
    const PROBE_TIMEOUT_MS = 3500;
    const PROBE_INTERVAL_ONLINE_MS = 120000;
    const PROBE_INTERVAL_OFFLINE_MS = 30000;
    const FIRESTORE_FAILURE_PROBE_GAP_MS = 5000;
    const PILL_ID = 'pwa-network-pill';
    const DIALOG_ID = 'pwa-network-dialog';

    const state = {
        wanOnline: navigator.onLine !== false,
        lanOnline: null, // null = chưa có thông tin LAN (chưa cấu hình WebSocket LAN)
        probing: false,
        lastProbeAt: 0,
        lastChangedAt: Date.now(),
        lastReason: 'boot',
        sync: {
            pendingCount: 0,
            failedCount: 0,
            syncing: false,
            syncingDone: 0,
            syncingTotal: 0,
            lastSyncedAt: null,
        },
    };

    const subscribers = new Set();
    let probeTimer = null;
    let activeProbeController = null;
    let currentProbePromise = null;
    let probeToken = 0;
    let lastFirestoreFailureProbeAt = 0;
    let pillEl = null;
    let dialogEl = null;
    let dialogKeyHandler = null;

    // ------------------------------------------------------------
    // Sự kiện & trạng thái
    // ------------------------------------------------------------
    function snapshot() {
        return {
            online: state.wanOnline,
            wanOnline: state.wanOnline,
            lanOnline: state.lanOnline,
            probing: state.probing,
            lastProbeAt: state.lastProbeAt,
            lastChangedAt: state.lastChangedAt,
            lastReason: state.lastReason,
            pendingCount: state.sync.pendingCount,
            failedCount: state.sync.failedCount,
            syncing: state.sync.syncing,
        };
    }

    function notifySubscribers() {
        const snap = snapshot();
        subscribers.forEach((cb) => {
            try {
                cb(snap.online, snap);
            } catch (err) {
                /* callback lỗi không được phá monitor */
            }
        });
    }

    function dispatchNetworkEvent(name) {
        try {
            window.dispatchEvent(new CustomEvent(name, { detail: snapshot() }));
        } catch (err) {
            /* môi trường cũ không hỗ trợ CustomEvent — bỏ qua */
        }
    }

    function setWanOnline(next, reason) {
        const value = !!next;
        const changed = state.wanOnline !== value;
        state.wanOnline = value;
        if (changed) {
            state.lastChangedAt = Date.now();
            state.lastReason = reason || 'unknown';
            renderPill();
            notifySubscribers();
            dispatchNetworkEvent(value ? 'network:online' : 'network:offline');
        }
        scheduleNextProbe();
    }

    // ------------------------------------------------------------
    // Lớp 2 — Active WAN Probe
    // ------------------------------------------------------------
    function cancelProbe() {
        probeToken += 1;
        if (activeProbeController) {
            try { activeProbeController.abort(); } catch (err) { /* ignore */ }
        }
        activeProbeController = null;
        currentProbePromise = null;
        state.probing = false;
    }

    function probe(reason) {
        if (currentProbePromise) return currentProbePromise;

        const token = ++probeToken;
        const controller = new AbortController();
        activeProbeController = controller;
        state.probing = true;

        const timer = setTimeout(() => {
            try { controller.abort(); } catch (err) { /* ignore */ }
        }, PROBE_TIMEOUT_MS);

        const promise = (async () => {
            try {
                const response = await fetch(PROBE_URL + '?ping=' + Date.now(), {
                    method: 'GET',
                    cache: 'no-store',
                    signal: controller.signal,
                });
                if (!response || !response.ok) throw new Error('PROBE_HTTP_' + (response ? response.status : 'NO_RESPONSE'));
                if (token !== probeToken) return state.wanOnline;
                state.lastProbeAt = Date.now();
                setWanOnline(true, reason || 'probe');
                return true;
            } catch (err) {
                if (token !== probeToken) return state.wanOnline;
                state.lastProbeAt = Date.now();
                /* navigator.onLine === false là sự thật OS tức thời — ưu tiên. */
                setWanOnline(false, navigator.onLine === false ? 'navigator-offline' : (reason || 'probe'));
                return false;
            } finally {
                clearTimeout(timer);
                if (token === probeToken) {
                    activeProbeController = null;
                    currentProbePromise = null;
                    state.probing = false;
                }
            }
        })();

        currentProbePromise = promise;
        return promise;
    }

    function checkNow(reason) {
        if (navigator.onLine === false) {
            cancelProbe();
            setWanOnline(false, 'navigator-offline');
            return Promise.resolve(false);
        }
        return probe(reason || 'manual');
    }

    // ------------------------------------------------------------
    // Lịch probe: 30s khi offline/có item chờ, 120s khi online bình thường
    // ------------------------------------------------------------
    function probeIntervalMs() {
        if (!state.wanOnline) return PROBE_INTERVAL_OFFLINE_MS;
        if (state.sync.pendingCount > 0 || state.sync.failedCount > 0) return PROBE_INTERVAL_OFFLINE_MS;
        return PROBE_INTERVAL_ONLINE_MS;
    }

    function scheduleNextProbe() {
        if (probeTimer) clearTimeout(probeTimer);
        probeTimer = setTimeout(() => {
            probeTimer = null;
            if (document.visibilityState === 'hidden') {
                /* Tab nền vẫn lên lịch lại; Chrome tự giãn timer của tab nền. */
                scheduleNextProbe();
                return;
            }
            checkNow('timer');
        }, probeIntervalMs());
    }

    // ------------------------------------------------------------
    // Lớp 3 — LAN hook (Remote LAN WebSocket, độc lập WAN)
    // ------------------------------------------------------------
    function setLanStatus(isConnected) {
        const next = isConnected == null ? null : !!isConnected;
        if (state.lanOnline === next) return;
        state.lanOnline = next;
        notifySubscribers();
    }

    // ------------------------------------------------------------
    // Lỗi Firestore báo về (unavailable / deadline-exceeded / timeout)
    // ------------------------------------------------------------
    function reportFirestoreFailure(error) {
        const code = typeof error === 'string'
            ? error
            : (error && (error.code || error.message)) || '';
        if (!/unavailable|deadline-exceeded|network-request-failed|timeout|TIMEOUT/i.test(String(code))) return;
        const now = Date.now();
        if (now - lastFirestoreFailureProbeAt < FIRESTORE_FAILURE_PROBE_GAP_MS) return;
        lastFirestoreFailureProbeAt = now;
        checkNow('firestore-failure');
    }

    // ------------------------------------------------------------
    // sync:status-changed (B4 phát ra) — chỉ lắng nghe, chưa có cũng không lỗi
    // ------------------------------------------------------------
    function numberOr(value, fallback) {
        const n = Number(value);
        return Number.isFinite(n) && n >= 0 ? n : fallback;
    }

    function applySyncStatus(detail) {
        const d = detail || {};
        const nested = d.stats && typeof d.stats === 'object' ? d.stats : null;
        const src = nested ? Object.assign({}, nested, d) : d;

        if (src.pendingCount !== undefined || src.pending !== undefined) {
            state.sync.pendingCount = numberOr(
                src.pendingCount !== undefined ? src.pendingCount : src.pending,
                state.sync.pendingCount
            );
        }
        if (src.failedCount !== undefined || src.failed !== undefined) {
            state.sync.failedCount = numberOr(
                src.failedCount !== undefined ? src.failedCount : src.failed,
                state.sync.failedCount
            );
        }
        if (src.syncing !== undefined) state.sync.syncing = !!src.syncing;
        if (src.syncingDone !== undefined || src.done !== undefined || src.current !== undefined) {
            state.sync.syncingDone = numberOr(
                src.syncingDone !== undefined ? src.syncingDone : (src.done !== undefined ? src.done : src.current),
                state.sync.syncingDone
            );
        }
        if (src.syncingTotal !== undefined || src.total !== undefined) {
            state.sync.syncingTotal = numberOr(
                src.syncingTotal !== undefined ? src.syncingTotal : src.total,
                state.sync.syncingTotal
            );
        }
        if (src.lastSyncedAt !== undefined) state.sync.lastSyncedAt = src.lastSyncedAt || null;

        /* Khi flush xong, B4 có thể chỉ gửi pendingCount=0 — đảm bảo tắt syncing. */
        if (state.sync.pendingCount === 0 && state.sync.failedCount === 0) {
            state.sync.syncing = false;
            state.sync.syncingDone = 0;
            state.sync.syncingTotal = 0;
        }

        renderPill();
        scheduleNextProbe();
        notifySubscribers();
    }

    function onSyncStatusEvent(event) {
        applySyncStatus(event && event.detail);
    }

    function refreshSyncFromQueue() {
        const queue = window.OfflineSyncQueue;
        if (!queue || typeof queue.getStats !== 'function') return;
        Promise.resolve()
            .then(() => queue.getStats())
            .then((stats) => { if (stats) applySyncStatus(stats); })
            .catch(() => { /* queue chưa sẵn sàng — bỏ qua */ });
    }

    // ------------------------------------------------------------
    // Pill #pwa-network-pill — đúng 4 trạng thái plan §3.2
    // ------------------------------------------------------------
    function totalPending() {
        return state.sync.pendingCount + state.sync.failedCount;
    }

    function pillState() {
        if (!state.wanOnline) return 'offline';
        if (state.sync.syncing) return 'syncing';
        if (totalPending() > 0) return 'pending';
        return 'hidden';
    }

    function pillLabel() {
        const total = totalPending();
        if (!state.wanOnline) {
            return '● Ngoại tuyến' + (total > 0 ? ' · Chờ đồng bộ: ' + total : '');
        }
        if (state.sync.syncing) {
            const done = state.sync.syncingDone;
            const all = Math.max(state.sync.syncingTotal, total, 1);
            return '↻ Đang đồng bộ (' + Math.min(done, all) + '/' + all + ')…';
        }
        // [B4] Bản ghi rules từ chối (failed_perm) → cảnh báo rõ, không lặp vô hạn.
        if (state.sync.failedCount > 0) {
            return '⚠ ' + state.sync.failedCount + ' bản ghi lỗi đồng bộ';
        }
        return '⚠ Chờ đồng bộ: ' + total;
    }

    function pillTitle() {
        if (!state.wanOnline) return 'Mất kết nối Internet — dữ liệu vẫn được lưu trên thiết bị này';
        if (state.sync.syncing) return 'Đang gửi bản ghi lên máy chủ';
        if (state.sync.failedCount > 0) return 'Có bản ghi bị máy chủ từ chối — bấm để xem và thử lại';
        return 'Có bản ghi chờ đồng bộ — bấm để xem chi tiết';
    }

    function createPill() {
        const el = document.createElement('button');
        el.type = 'button';
        el.id = PILL_ID;
        el.className = 'pwa-offline-badge pwa-network-pill';
        el.setAttribute('aria-live', 'polite');
        el.addEventListener('click', () => {
            if (!el.classList.contains('is-actionable')) return;
            openSyncDialog();
        });
        document.body.appendChild(el);
        return el;
    }

    function renderPill() {
        if (!document.body) return;
        const mode = pillState();

        if (mode === 'hidden') {
            if (pillEl) {
                pillEl.remove();
                pillEl = null;
            }
            return;
        }

        if (!pillEl || !pillEl.isConnected) pillEl = createPill();
        pillEl.dataset.state = mode;
        pillEl.textContent = pillLabel();
        pillEl.title = pillTitle();
        pillEl.setAttribute('aria-label', pillLabel());
        const actionable = totalPending() > 0;
        pillEl.classList.toggle('is-actionable', actionable);
        pillEl.style.pointerEvents = actionable ? 'auto' : 'none';
    }

    // ------------------------------------------------------------
    // Hộp thoại xem danh sách chờ + "Đồng bộ ngay"
    // B3 chưa có OfflineSyncQueue → hiển thị trạng thái trống đúng sự thật.
    // ------------------------------------------------------------
    function showToast(message, type, options) {
        if (typeof window.showGlobalToast === 'function') {
            window.showGlobalToast(message, type || 'info', options || {});
        }
    }

    function dialogSummaryText() {
        const total = totalPending();
        if (!state.wanOnline) {
            return total > 0
                ? 'Đang ngoại tuyến. ' + total + ' bản ghi đang chờ đồng bộ khi có mạng trở lại.'
                : 'Đang ngoại tuyến. Chưa có bản ghi chờ đồng bộ.';
        }
        if (state.sync.syncing) {
            return 'Đang đồng bộ ' + state.sync.syncingDone + '/' + Math.max(state.sync.syncingTotal, total, 1) + ' bản ghi…';
        }
        if (total > 0) return 'Có ' + total + ' bản ghi chờ đồng bộ lên máy chủ.';
        return 'Chưa có bản ghi chờ đồng bộ.';
    }

    function closeSyncDialog() {
        if (dialogKeyHandler) {
            document.removeEventListener('keydown', dialogKeyHandler);
            dialogKeyHandler = null;
        }
        if (dialogEl) {
            dialogEl.remove();
            dialogEl = null;
        }
    }

    function pendingItemLabel(item) {
        if (!item) return 'Bản ghi chờ đồng bộ';
        const suffix = item.status === 'failed_perm' ? ' (lỗi đồng bộ)' : '';
        if (item.gameName) return item.gameName + suffix;
        if (item.payload && item.payload.gameName) return item.payload.gameName + suffix;
        if (item.kind === 'patient_upsert') return 'Cập nhật hồ sơ bệnh nhân' + suffix;
        if (item.kind === 'session_create') return 'Kết quả đo / huấn luyện' + suffix;
        return 'Bản ghi chờ đồng bộ' + suffix;
    }

    function fillPendingList(listEl) {
        const total = totalPending();
        const queue = window.OfflineSyncQueue;

        const renderEmpty = () => {
            listEl.textContent = total > 0
                ? 'Chưa đọc được danh sách chi tiết trên thiết bị này.'
                : 'Chưa có bản ghi chờ đồng bộ.';
        };

        if (!queue || typeof queue.getPendingItems !== 'function') {
            if (Array.isArray(queue && queue.pendingItems)) {
                renderItems(queue.pendingItems);
            } else {
                renderEmpty();
            }
            return;
        }

        Promise.resolve()
            .then(() => queue.getPendingItems())
            .then((items) => {
                if (!listEl.isConnected) return;
                renderItems(Array.isArray(items) ? items : []);
            })
            .catch(() => {
                if (listEl.isConnected) renderEmpty();
            });

        function renderItems(items) {
            if (!items || items.length === 0) {
                renderEmpty();
                return;
            }
            listEl.textContent = '';
            const ul = document.createElement('ul');
            ul.style.cssText = 'margin:0;padding-left:18px;display:grid;gap:6px;color:#334155;font-size:13px;';
            items.forEach((item) => {
                const li = document.createElement('li');
                li.textContent = pendingItemLabel(item);
                ul.appendChild(li);
            });
            listEl.appendChild(ul);
        }
    }

    function refreshSyncDialog() {
        if (!dialogEl) return;
        const summary = dialogEl.querySelector('[data-test="network-dialog-summary"]');
        const list = dialogEl.querySelector('[data-test="network-pending-list"]');
        if (summary) summary.textContent = dialogSummaryText();
        if (list) fillPendingList(list);
        const syncBtn = dialogEl.querySelector('[data-test="network-sync-now"]');
        if (syncBtn) syncBtn.textContent = state.sync.failedCount > 0 ? 'Thử lại' : 'Đồng bộ ngay';
    }

    function openSyncDialog() {
        if (dialogEl || !document.body) return;

        const overlay = document.createElement('div');
        overlay.id = DIALOG_ID;
        overlay.className = 'exam-modal';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Bản ghi chờ đồng bộ');
        overlay.style.display = 'flex';

        const box = document.createElement('div');
        box.className = 'exam-modal-content';
        box.style.maxWidth = '520px';
        box.innerHTML =
            '<div class="exam-modal-header">' +
                '<h3>Bản ghi chờ đồng bộ</h3>' +
                '<button type="button" class="exam-modal-close" data-test="network-dialog-close" aria-label="Đóng">&times;</button>' +
            '</div>' +
            '<div class="exam-modal-body">' +
                '<p data-test="network-dialog-summary" style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.5;"></p>' +
                '<div data-test="network-pending-list" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;min-height:48px;color:#334155;font-size:13px;"></div>' +
                '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap;">' +
                    '<button type="button" data-test="network-dialog-close" style="border:1px solid #cbd5e1;background:#f1f5f9;color:#334155;border-radius:8px;padding:9px 16px;font-weight:600;">Đóng</button>' +
                    '<button type="button" data-test="network-sync-now" style="border:none;background:#2563eb;color:#fff;border-radius:8px;padding:9px 16px;font-weight:600;">Đồng bộ ngay</button>' +
                '</div>' +
            '</div>';

        overlay.appendChild(box);
        document.body.appendChild(overlay);
        dialogEl = overlay;

        overlay.querySelectorAll('[data-test="network-dialog-close"]').forEach((btn) => {
            btn.addEventListener('click', closeSyncDialog);
        });

        const syncBtn = overlay.querySelector('[data-test="network-sync-now"]');
        if (syncBtn) {
            syncBtn.addEventListener('click', async () => {
                const queue = window.OfflineSyncQueue;
                if (!queue || typeof queue.flush !== 'function') {
                    showToast('Chưa có bản ghi chờ đồng bộ', 'info', { duration: 3000 });
                    return;
                }
                syncBtn.disabled = true;
                try {
                    // [B4] Đang có item failed_perm → nút này là "Thử lại":
                    // đưa chúng về pending rồi đẩy lại một lần.
                    const result = await queue.flush({ retryFailed: state.sync.failedCount > 0 });
                    const stats = (typeof queue.getStats === 'function')
                        ? await Promise.resolve(queue.getStats()).catch(() => null)
                        : null;
                    const left = stats ? (stats.pendingCount || 0) + (stats.failedCount || 0) : 0;
                    if (left === 0) {
                        showToast('Chưa có bản ghi chờ đồng bộ', 'info', { duration: 3000 });
                    } else if (!result || result.synced === 0) {
                        showToast('Chưa thể đồng bộ — sẽ tự thử lại khi có mạng.', 'warning', { duration: 3500 });
                    }
                } catch (err) {
                    showToast('Chưa thể đồng bộ — sẽ tự thử lại khi có mạng.', 'warning', { duration: 3500 });
                } finally {
                    syncBtn.disabled = false;
                    refreshSyncDialog();
                }
            });
        }

        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) closeSyncDialog();
        });

        dialogKeyHandler = (event) => {
            if (event.key === 'Escape') closeSyncDialog();
        };
        document.addEventListener('keydown', dialogKeyHandler);

        refreshSyncDialog();
    }

    // ------------------------------------------------------------
    // Lớp 1 — Tín hiệu OS + visibility + khởi động
    // ------------------------------------------------------------
    function handleOfflineSignal() {
        cancelProbe();
        setWanOnline(false, 'navigator-offline');
    }

    function handleOnlineSignal() {
        checkNow('navigator-online');
    }

    function handleVisibilityChange() {
        if (document.visibilityState === 'visible') checkNow('visibility');
    }

    function bindEvents() {
        window.addEventListener('offline', handleOfflineSignal);
        window.addEventListener('online', handleOnlineSignal);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('sync:status-changed', onSyncStatusEvent);
        /* B4 có thể phát trên document; nghe cả hai để không lệch target. */
        document.addEventListener('sync:status-changed', onSyncStatusEvent);

        /* Khi mạng vừa có lại, đọc lại stats outbox (nếu B4 đã sẵn sàng). */
        window.addEventListener('network:online', refreshSyncFromQueue);
        window.addEventListener('load', refreshSyncFromQueue, { once: true });
    }

    function start() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', start, { once: true });
            return;
        }
        renderPill();
        bindEvents();
        refreshSyncFromQueue();
        if (navigator.onLine === false) {
            state.wanOnline = false;
            state.lastReason = 'boot-navigator-offline';
            renderPill();
        } else {
            /* Lạc quan online để UI không nháy offline; probe xác nhận ngay sau đó. */
            state.wanOnline = true;
            state.lastReason = 'boot';
            checkNow('boot');
        }
        scheduleNextProbe();
        notifySubscribers();
    }

    // ------------------------------------------------------------
    // Public API — dùng chung cho exam_session_manager, remote_host,
    // dashboard_controller, offline_sync_queue (B4).
    // ------------------------------------------------------------
    const NetworkMonitor = {
        isOnline() {
            return state.wanOnline;
        },
        checkNow(reason) {
            return checkNow(reason || 'manual');
        },
        onChange(callback) {
            if (typeof callback !== 'function') return function noop() {};
            subscribers.add(callback);
            try {
                const snap = snapshot();
                callback(snap.online, snap);
            } catch (err) {
                /* callback lỗi không được phá monitor */
            }
            return function unsubscribe() {
                subscribers.delete(callback);
            };
        },
        reportFirestoreFailure(error) {
            reportFirestoreFailure(error);
        },
        setLanStatus(isConnected) {
            setLanStatus(isConnected);
        },
    };

    window.NetworkMonitor = NetworkMonitor;

    start();
})();
