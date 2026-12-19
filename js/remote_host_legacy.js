/**
 * remote_host_legacy.js — Phía màn chính (Host) của Remote v2.1.x (ETDRS + M1).
 * Giữ tương thích RemoteRooms cũ 1 bản phát hành; RemoteHost v3 ở remote_host.js
 * chọn đường này khi transport không hỗ trợ kiosk v3 hoặc là Firestore compat cũ.
 *
 * Vòng đời room:
 *   waiting (QR 15 phút) → paired (1 remoteUid) → closed (Ngắt / hết hạn / đổi QR)
 * Room sống qua nhiều bệnh nhân trong ca (2 giờ, tự gia hạn tối đa 8 giờ).
 *
 * Không chứa PHI: mirror do module cung cấp + sanitizeMirror() trước khi ghi.
 */

import {
  REMOTE_COMMANDS, COMMAND_WHITELIST, NAV_COMMANDS,
  ROOM_STATUS, ROOM_TTL_MS, ROOM_MAX_TTL_MS, ROOM_EXTEND_WINDOW_MS,
  QR_WAITING_TTL_MS, ROOM_IDLE_MS, HOST_HEARTBEAT_MS, COMMAND_MAX_AGE_MS,
  VA_CHART_TEST_IDS,
  generateRoomId, generatePairSecret, buildRemoteUrl, buildLanRemoteUrl,
  createTransport, createLanWebSocketTransport, lanRelayPort, LAN_RELAY_HOST,
  LAN_PROBE_TIMEOUT_MS,
  toMillis, sanitizeMirror, emptyMirror,
} from './remote_protocol.js';

const PANEL_ID = 'remote-panel-overlay';

/** Timeout tạo room — Firestore persistence có thể treo khi WAN rớt giữa chừng. */
const CREATE_ROOM_TIMEOUT_MS = 5000;

function nowTs(transport, ms = Date.now()) {
  return transport.timestamp ? transport.timestamp(ms) : ms;
}

/**
 * Online thật (WAN): ưu tiên NetworkMonitor vì navigator.onLine vẫn = true
 * khi router còn bật nhưng đường Internet đứt.
 */
function isWanOnline() {
  if (typeof window !== 'undefined' && window.NetworkMonitor &&
      typeof window.NetworkMonitor.isOnline === 'function') {
    try { return window.NetworkMonitor.isOnline() !== false; } catch (e) { /* ignore */ }
  }
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Đua promise với timeout → reject để UI không kẹt trạng thái chờ. */
function withTimeout(promise, ms, message) {
  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export class LegacyRemoteHost {
  /**
   * @param {Object} opts
   * @param {UniversalInput} opts.input
   * @param {Function} opts.getTestId
   * @param {Function} opts.getModule
   * @param {Function} opts.getWorkspace
   * @param {Function} opts.hasExamSession
   * @param {Object}   [opts.transport]
   * @param {string}   [opts.origin]
   */
  constructor(opts = {}) {
    this.input = opts.input || null;
    this.getTestId = opts.getTestId || (() => null);
    this.getModule = opts.getModule || (() => null);
    this.getWorkspace = opts.getWorkspace || (() => 'diagnostic');
    this.hasExamSession = opts.hasExamSession || (() => false);
    this.origin = opts.origin || (typeof location !== 'undefined' ? location.origin : '');
    // WAN transport (Firestore/mock) giữ nguyên; LAN transport (B9) chọn khi mất WAN.
    this.wanTransport = opts.transport || createTransport();
    this.transport = this.wanTransport;
    this.mode = 'wan';          // 'wan' | 'lan' — transport đang dùng cho room
    this._lanTransport = null;
    this._lanBaseUrl = '';
    this._lanLinkOpen = false;
    this._unsubLanState = null;

    this.uid = null;
    this.room = null;           // { id, secret, createdAt, status, ... }
    this._unsubRoom = null;
    this._unsubJoin = null;
    this._unsubCommands = null;
    this._heartbeatTimer = null;
    this._qrTimer = null;
    this._publishTimer = null;
    this._pendingState = undefined;
    this._pendingCleared = false;
    this._approvalPending = false;
    this._processedIds = new Set();
    this._lastProcessedSeq = 0;
    this._lastResult = null;
    this._lastMirror = null;
    this._subscribed = false;
    this._lastCommandAt = Date.now();
    this._unloading = false;
  }

  // ================================================================
  //  Khởi tạo
  // ================================================================
  init() {
    if (typeof document === 'undefined') return this;
    const btn = document.getElementById('remote-qr-btn');
    if (btn && !btn.__remoteBound) {
      btn.__remoteBound = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openPanel();
      });
    }
    document.addEventListener('exam:session-started', () => {
      this.publishMirror(undefined, { force: true });
    });
    document.addEventListener('exam:session-ended', () => {
      this.publishMirror(undefined, { cleared: true, force: true });
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this._updateBadge());
      window.addEventListener('offline', () => this._updateBadge());
      // Mất WAN nhưng navigator.onLine vẫn true → NetworkMonitor phát sự kiện.
      window.addEventListener('network:online', () => this._updateBadge());
      window.addEventListener('network:offline', () => this._updateBadge());
      // Đóng room khi đóng tab Host (SPEC §6). pagehide phủ cả mobile Safari;
      // beforeunload là lớp dự phòng. Lưu ý: F5 cũng kích hoạt → phải tạo lại QR.
      window.addEventListener('pagehide', () => this._closeOnUnload());
      window.addEventListener('beforeunload', () => this._closeOnUnload());
    }
    this._updateBadge();
    return this;
  }

  async _resolveUid() {
    if (this.uid) return this.uid;
    // Transport tự biết danh tính: Firestore = uid ẩn danh, LAN = uid cục bộ.
    let uid = this.transport.getUid ? this.transport.getUid() : null;
    if (!uid && typeof window !== 'undefined' && window.__remoteUid) {
      uid = window.__remoteUid;
    }
    if (uid) { this.uid = uid; return uid; }
    // App gọi signInAnonymously lúc boot; chờ tối đa 6s.
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      uid = this.transport.getUid ? this.transport.getUid() : null;
      if (uid) { this.uid = uid; return uid; }
    }
    return null;
  }

  // ================================================================
  //  Panel QR
  // ================================================================
  async openPanel() {
    // Chọn transport theo trạng thái mạng (B9):
    //  - Có WAN → Remote Firestore như cũ.
    //  - Mất WAN còn LAN (relay trên chính máy này) → Remote LAN + QR LAN.
    //  - Không có cả hai → báo không khả dụng ngay (không treo chờ Firestore).
    if (isWanOnline()) {
      await this._useTransport(this.wanTransport, 'wan');
    } else {
      const lan = await this._ensureLanTransport();
      if (!lan) {
        this._toast(
          'Remote điện thoại qua Internet tạm không khả dụng khi mất mạng. ' +
          'Không thấy relay LAN trên máy chính — hãy điều khiển trực tiếp bằng bàn phím/chuột/màn cảm ứng.',
          'warning'
        );
        this._updateBadge();
        return;
      }
      await this._useTransport(lan, 'lan');
      const urls = lan.getLanUrls ? lan.getLanUrls() : [];
      this._lanBaseUrl = urls[0] || '';
      if (!this._lanBaseUrl) {
        this._toast('Relay LAN chưa có địa chỉ mạng nội bộ — kiểm tra cáp/Wi-Fi của máy chính.', 'warning');
        this._updateBadge();
        return;
      }
    }
    const uid = await this._resolveUid();
    if (!uid) {
      this._toast(this.mode === 'lan'
        ? 'Relay LAN chưa sẵn sàng — thử lại sau vài giây.'
        : 'Chưa sẵn sàng đăng nhập ẩn danh — thử lại sau vài giây.', 'warning');
      return;
    }
    // QR waiting quá 15 phút → tự đóng và tạo room mới khi mở lại.
    if (this.room && this.room.status === ROOM_STATUS.WAITING &&
        Date.now() - this.room.createdAt > QR_WAITING_TTL_MS) {
      const expiredId = this.room.id;
      await this._closeRoom(expiredId).catch(() => {});
      await this._clearRemoteData(expiredId).catch(() => {});
      this.room = null;
    }
    if (!this.room || this.room.status === ROOM_STATUS.CLOSED) {
      const ok = await this._createRoom();
      if (!ok) return;
    }
    this._renderPanel();
    if (this.room.status === ROOM_STATUS.WAITING) this._watchJoinRequests();
    if (this.room.status === ROOM_STATUS.PAIRED) this._startPairedLoops();
    this._startQrTimer();
  }

  /**
   * Dò relay LAN qua localhost (ws://127.0.0.1:<cổng>).
   * Relay trả địa chỉ LAN thật trong hello (lanUrls) để Host tạo QR — không
   * ghi cứng IP. Hết ~1.2s không thấy relay → coi như LAN không khả dụng.
   */
  async _ensureLanTransport() {
    if (this._lanTransport && this._lanTransport.isOpen && this._lanTransport.isOpen()) {
      return this._lanTransport;
    }
    if (!this._lanTransport) {
      try {
        this._lanTransport = createLanWebSocketTransport({
          host: LAN_RELAY_HOST,
          port: lanRelayPort(),
          role: 'host',
        });
      } catch (e) {
        this._lanTransport = null;
        return null;
      }
    }
    try {
      await withTimeout(this._lanTransport.ready, LAN_PROBE_TIMEOUT_MS + 300, 'LAN_PROBE_TIMEOUT');
    } catch (e) {
      try { this._lanTransport.dispose(); } catch (err) { /* ignore */ }
      this._lanTransport = null;
      return null;
    }
    return this._lanTransport;
  }

  /** Đổi transport đang dùng cho room; đóng room cũ trước để không trộn 2 nơi. */
  async _useTransport(next, mode) {
    if (!next) return false;
    if (this.transport === next && this.mode === mode) return true;
    const previous = this.transport;
    if (this.room) {
      const oldId = this.room.id;
      try {
        await withTimeout(previous.updateRoom(oldId, {
          status: ROOM_STATUS.CLOSED,
          remoteUid: null,
        }), 1500, 'REMOTE_CLOSE_SWITCH_TIMEOUT');
      } catch (e) { /* transport cũ đã mất mạng — bỏ qua */ }
      try {
        await Promise.allSettled([
          previous.clearCommands(oldId),
          previous.clearJoinRequests(oldId),
        ]);
      } catch (e) { /* best-effort */ }
      this.room = null;
      this._lastMirror = null;
    }
    this._teardownLoops();
    this.transport = next;
    this.mode = mode;
    this.uid = null; // uid Firestore ≠ uid LAN
    this._bindLanState(mode === 'lan' ? next : null);
    if (mode === 'wan' && previous && previous !== next && typeof previous.dispose === 'function') {
      try { previous.dispose(); } catch (e) { /* ignore */ }
      this._lanTransport = null;
      this._lanBaseUrl = '';
    }
    this._updateBadge();
    return true;
  }

  /** Đồng bộ trạng thái LAN lên NetworkMonitor (tách khỏi WAN) + badge. */
  _bindLanState(transport) {
    if (this._unsubLanState) {
      try { this._unsubLanState(); } catch (e) { /* ignore */ }
      this._unsubLanState = null;
    }
    this._lanLinkOpen = transport ? !!transport.isOpen() : false;
    if (transport && typeof transport.onStateChange === 'function') {
      this._unsubLanState = transport.onStateChange((state) => {
        this._lanLinkOpen = state === 'open';
        this._publishLanStatus();
        this._updateBadge();
      });
    }
    this._publishLanStatus();
  }

  _publishLanStatus() {
    if (typeof window === 'undefined' || !window.NetworkMonitor ||
        typeof window.NetworkMonitor.setLanStatus !== 'function') return;
    try {
      window.NetworkMonitor.setLanStatus(this.mode === 'lan' ? this._lanLinkOpen : null);
    } catch (e) { /* ignore */ }
  }

  closePanel() {
    const overlay = document.getElementById(PANEL_ID);
    if (overlay) overlay.remove();
  }

  _ensurePanel() {
    let overlay = document.getElementById(PANEL_ID);
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = PANEL_ID;
    overlay.className = 'remote-modal-overlay';
    // Đợt 1: đưa lớp phủ về thang token --z-workspace-fs (100), không đổi
    // hành vi panel Remote (mở/đóng, QR, ghép điện thoại giữ nguyên).
    overlay.style.cssText = 'position:fixed;inset:0;z-index:var(--z-workspace-fs);display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.62);backdrop-filter:blur(2px);';
    document.body.appendChild(overlay);
    return overlay;
  }

  _renderPanel() {
    const overlay = this._ensurePanel();
    const room = this.room;
    if (!room) return;
    const isLan = this.mode === 'lan';
    const url = isLan
      ? buildLanRemoteUrl(this._lanBaseUrl, room.id, room.secret)
      : buildRemoteUrl(this.origin, room.id, room.secret);
    overlay.dataset.mode = this.mode;
    const paired = room.status === ROOM_STATUS.PAIRED;
    const closed = room.status === ROOM_STATUS.CLOSED;
    const statusText = paired ? (isLan ? 'Đã kết nối điện thoại qua LAN' : 'Đã kết nối điện thoại')
      : closed ? 'Đã ngắt kết nối'
        : (isLan ? 'Chờ điện thoại quét QR LAN…' : 'Chờ điện thoại quét QR…');
    const heading = isLan ? '📱 Remote LAN (cùng Wi-Fi)' : '📱 Remote điện thoại';
    const note = isLan
      ? 'QR mở trang <code>http://&lt;IP LAN&gt;:' + lanRelayPort() + '</code> do relay trên máy chính phục vụ — điện thoại nối WebSocket cùng host, không cần Internet. Mã phòng + khoá ghép chỉ nằm trong phần <code>#</code> của URL.'
      : 'Mã QR chỉ chứa mã phòng + khoá ghép trong phần <code>#</code> của URL. Không có tên/SĐT bệnh nhân. QR hết hiệu lực sau 15 phút nếu chưa quét.';

    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" aria-label="Remote QR" style="width:min(520px,calc(100vw - 28px));max-height:calc(100vh - 28px);overflow:auto;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:16px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,0.6);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;">
          <h2 style="margin:0;font-size:19px;color:#fff;">${heading}</h2>
          <button type="button" id="remote-close-btn" aria-label="Đóng" style="min-width:44px;min-height:44px;border:1px solid #475569;background:transparent;color:#cbd5e1;border-radius:10px;font-size:20px;cursor:pointer;">×</button>
        </div>
        <p id="remote-panel-status" data-test="remote-panel-status" data-mode="${this.mode}" style="margin:6px 0 16px;font-size:14px;color:${paired ? '#4ade80' : closed ? '#f87171' : '#fbbf24'};font-weight:700;">${statusText}</p>
        <div id="remote-qr-svg" data-test="remote-qr-svg" style="display:flex;justify-content:center;background:#fff;border-radius:12px;padding:12px;margin:0 auto 12px;max-width:280px;"></div>
        <div id="remote-qr-url" data-test="remote-qr-url" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;word-break:break-all;color:#94a3b8;background:#111c33;border:1px solid #1e293b;border-radius:8px;padding:8px 10px;margin-bottom:14px;">${url.replace(/</g, '&lt;')}</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;">
          <button type="button" id="remote-disconnect-btn" data-test="remote-disconnect" style="flex:1 1 160px;min-height:48px;border:none;border-radius:10px;background:#b91c1c;color:#fff;font-weight:700;font-size:15px;cursor:pointer;">Ngắt điện thoại</button>
          <button type="button" id="remote-new-qr-btn" data-test="remote-new-qr" style="flex:1 1 160px;min-height:48px;border:1px solid #475569;border-radius:10px;background:transparent;color:#e2e8f0;font-weight:700;font-size:15px;cursor:pointer;">Đổi mã QR</button>
        </div>
        <p style="margin:14px 0 0;font-size:12px;color:#64748b;line-height:1.5;">${note}</p>
      </div>`;

    const qrBox = overlay.querySelector('#remote-qr-svg');
    this._renderQr(qrBox, url);

    overlay.querySelector('#remote-close-btn').addEventListener('click', () => this.closePanel());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) this.closePanel(); });
    overlay.querySelector('#remote-disconnect-btn').addEventListener('click', () => this.disconnect());
    overlay.querySelector('#remote-new-qr-btn').addEventListener('click', () => this.rotateRoom());
    this._updateBadge();
  }

  _renderQr(container, url) {
    if (!container) return;
    try {
      const factory = (typeof window !== 'undefined') ? window.qrcode : null;
      if (typeof factory === 'function') {
        const qr = factory(0, 'M');
        qr.addData(url);
        qr.make();
        container.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
        const svg = container.querySelector('svg');
        if (svg) { svg.style.width = '100%'; svg.style.maxWidth = '256px'; svg.style.height = 'auto'; }
      } else {
        container.textContent = url;
      }
    } catch (e) {
      container.textContent = url;
    }
  }

  // ================================================================
  //  Tạo / đóng room
  // ================================================================
  async _createRoom() {
    if (this.mode !== 'lan' && !isWanOnline()) {
      this._toast('Remote qua Internet cần mạng — kiểm tra kết nối rồi thử lại.', 'warning');
      this._teardownLoops();
      this.room = null;
      if (typeof document !== 'undefined' && document.getElementById(PANEL_ID)) {
        this.closePanel();
      }
      this._updateBadge();
      return false;
    }
    const uid = await this._resolveUid();
    if (!uid) return false;
    const roomId = generateRoomId();
    const secret = generatePairSecret();
    const now = Date.now();
    const data = {
      hostUid: uid,
      remoteUid: null,
      pairSecret: secret,
      status: ROOM_STATUS.WAITING,
      createdAt: this.transport.serverTimestamp ? this.transport.serverTimestamp() : nowTs(this.transport, now),
      expiresAt: nowTs(this.transport, now + ROOM_TTL_MS),
      hostHeartbeatAt: nowTs(this.transport, now),
      lastAckSeq: 0,
      lastResult: null,
      mirror: null,
    };
    try {
      await withTimeout(
        this.transport.setRoom(roomId, data),
        CREATE_ROOM_TIMEOUT_MS,
        'REMOTE_CREATE_ROOM_TIMEOUT'
      );
    } catch (e) {
      const timedOut = /REMOTE_CREATE_ROOM_TIMEOUT/.test((e && e.message) || '');
      // Dọn trạng thái dở: không giữ room/badge/panel ở trạng thái "chờ QR".
      this.room = null;
      this._teardownLoops();
      if (typeof document !== 'undefined' && document.getElementById(PANEL_ID)) {
        this.closePanel();
      }
      this._updateBadge();
      this._toast(
        timedOut
          ? 'Không tạo được phòng Remote sau 5 giây (mạng chậm hoặc mất kết nối). Kiểm tra mạng rồi thử lại.'
          : 'Không tạo được phòng Remote (kiểm tra mạng/Firestore).',
        'error'
      );
      return false;
    }
    this.room = {
      id: roomId, secret, createdAt: now, status: ROOM_STATUS.WAITING,
      hostUid: uid, remoteUid: null, deviceLabel: '',
    };
    this._lastProcessedSeq = 0;
    this._lastResult = null;
    this._lastCommandAt = now;
    return true;
  }

  async _closeRoom(roomId) {
    try {
      await this.transport.updateRoom(roomId, {
        status: ROOM_STATUS.CLOSED,
        remoteUid: null,
        hostUpdatedAt: nowTs(this.transport),
      });
    } catch (e) { /* room có thể đã bị xóa */ }
    this._teardownLoops();
    if (this.room && this.room.id === roomId) {
      this.room.status = ROOM_STATUS.CLOSED;
      this.room.remoteUid = null;
    }
  }

  async _clearRemoteData(roomId) {
    try { await this.transport.clearCommands(roomId); } catch (e) { /* best-effort */ }
    try { await this.transport.clearJoinRequests(roomId); } catch (e) { /* best-effort */ }
  }

  /** Ngắt điện thoại: Rules chặn mọi lệnh tiếp theo ngay khi status=closed. */
  async disconnect(reason) {
    if (!this.room) return;
    const roomId = this.room.id;
    await this._closeRoom(roomId);
    await this._clearRemoteData(roomId);
    this._lastMirror = null;
    if (document.getElementById(PANEL_ID)) this._renderPanel();
    this._updateBadge();
    this._toast(reason || 'Đã ngắt kết nối điện thoại.', 'info');
  }

  /** Đổi mã QR: thu hồi room cũ rồi tạo room/QR mới. */
  async rotateRoom() {
    if (this.room) {
      const oldId = this.room.id;
      await this._closeRoom(oldId);
      await this._clearRemoteData(oldId);
    }
    this.room = null;
    this._lastMirror = null;
    const ok = await this._createRoom();
    if (ok) {
      this._renderPanel();
      this._watchJoinRequests();
      this._startQrTimer();
    }
    this._updateBadge();
  }

  // ================================================================
  //  Ghép phòng
  // ================================================================
  _watchJoinRequests() {
    if (!this.room || this.room.status !== ROOM_STATUS.WAITING) return;
    if (this._unsubJoin) { this._unsubJoin(); this._unsubJoin = null; }
    const roomId = this.room.id;
    this._unsubJoin = this.transport.onJoinRequests(roomId, (requests) => {
      if (!this.room || this.room.id !== roomId) return;
      if (this.room.status !== ROOM_STATUS.WAITING) return;
      const req = (requests || []).find((r) => r && r.uid && r.id);
      if (!req || this._approvalPending) return;
      this._askApprove(req);
    }, () => { /* Rules/kh mạng: giữ panel, không phá phiên khám */ });
  }

  _askApprove(req) {
    this._approvalPending = true;
    const label = String(req.deviceLabel || 'Thiết bị').slice(0, 60);
    const accept = async () => {
      try { await this._acceptJoin(req); } finally { this._approvalPending = false; }
    };
    const reject = async () => {
      this._approvalPending = false;
      try { await this.transport.deleteJoinRequest(this.room.id, req.uid); } catch (e) { /* ignore */ }
    };
    if (typeof window !== 'undefined' && typeof window.showGlobalConfirm === 'function') {
      window.showGlobalConfirm(
        `Điện thoại "${label}" xin điều khiển màn chính.\nChấp nhận chỉ khi đúng điện thoại của bác sĩ.`,
        {
          title: 'Ghép điện thoại Remote?',
          confirmText: 'Chấp nhận',
          cancelText: 'Từ chối',
          type: 'warning',
          onConfirm: accept,
          onCancel: reject,
        }
      );
    } else {
      // Không có modal toàn cục (trang tối giản) → từ chối an toàn.
      reject();
    }
  }

  async _acceptJoin(req) {
    if (!this.room || this.room.status !== ROOM_STATUS.WAITING) return;
    const roomId = this.room.id;
    if (req.secret !== this.room.secret) {
      try { await this.transport.deleteJoinRequest(roomId, req.uid); } catch (e) { /* ignore */ }
      return;
    }
    const now = Date.now();
    const mirror = this._composeMirror(undefined, false);
    try {
      await this.transport.updateRoom(roomId, {
        remoteUid: req.uid,
        status: ROOM_STATUS.PAIRED,
        hostHeartbeatAt: nowTs(this.transport, now),
        hostUpdatedAt: nowTs(this.transport, now),
        mirror,
        lastAckSeq: this._lastProcessedSeq,
        lastResult: this._lastResult,
      });
    } catch (e) {
      this._toast('Không ghép được điện thoại (Rules/mạng).', 'error');
      return;
    }
    this.room.status = ROOM_STATUS.PAIRED;
    this.room.remoteUid = req.uid;
    this.room.deviceLabel = req.deviceLabel || '';
    this._lastMirror = mirror;
    this._lastCommandAt = now;
    // Dọn TOÀN BỘ joinRequests của room (không chỉ req.uid): điện thoại khác
    // đang chờ sẽ nhận permission-denied và tự khóa ngay, không polling tiếp.
    try { await this.transport.clearJoinRequests(roomId); } catch (e) { /* ignore */ }
    if (this._unsubJoin) { this._unsubJoin(); this._unsubJoin = null; }
    this._startPairedLoops();
    if (document.getElementById(PANEL_ID)) this._renderPanel();
    this._updateBadge();
    this._toast('Đã kết nối điện thoại Remote.', 'success');
  }

  // ================================================================
  //  Vòng lặp paired: heartbeat + commands
  // ================================================================
  _startPairedLoops() {
    if (!this.room || this.room.status !== ROOM_STATUS.PAIRED) return;
    if (!this._subscribed) {
      this._subscribed = true;
      this._watchCommands();
    }
    if (!this._heartbeatTimer) {
      this._heartbeatTimer = setInterval(() => this._heartbeat(), HOST_HEARTBEAT_MS);
    }
  }

  _heartbeat() {
    if (!this.room || this.room.status !== ROOM_STATUS.PAIRED) return;
    const now = Date.now();
    const patch = { hostHeartbeatAt: nowTs(this.transport, now), hostUpdatedAt: nowTs(this.transport, now) };
    // Gia hạn tối đa 8 giờ kể từ lúc tạo room nếu đang dùng.
    const maxAt = this.room.createdAt + ROOM_MAX_TTL_MS;
    if (now + ROOM_EXTEND_WINDOW_MS > this.room.createdAt + ROOM_TTL_MS && now < maxAt) {
      patch.expiresAt = nowTs(this.transport, Math.min(now + ROOM_TTL_MS, maxAt));
    }
    this.transport.updateRoom(this.room.id, patch).catch(() => {});
  }

  _watchCommands() {
    if (!this.room) return;
    if (this._unsubCommands) { this._unsubCommands(); this._unsubCommands = null; }
    const roomId = this.room.id;
    this._unsubCommands = this.transport.onCommands(roomId, (cmds) => {
      if (!this.room || this.room.id !== roomId) return;
      this._handleCommands(cmds || []);
    }, () => {
      // permission-denied sau khi bị ngắt → coi như đã đóng.
      if (this.room && this.room.status === ROOM_STATUS.CLOSED) this._teardownLoops();
    });
  }

  async _handleCommands(cmds) {
    if (!this.room || this.room.status !== ROOM_STATUS.PAIRED) return;
    const list = [...cmds].sort((a, b) => Number(a.seq) - Number(b.seq));
    for (const cmd of list) {
      if (!cmd || !cmd.id) continue;
      if (this._processedIds.has(cmd.id)) continue;
      this._processedIds.add(cmd.id);
      if (this._processedIds.size > 500) this._processedIds.clear();

      const seq = Number(cmd.seq) || 0;
      const created = toMillis(cmd.createdAt);
      // Lưu ý đồng hồ: so sánh với giờ MÁY HOST. Nếu đồng hồ Host nhanh hơn
      // server > 15s thì lệnh vừa tạo có thể bị coi là quá hạn và bị bỏ qua
      // (Rules đã buộc createdAt là timestamp; không có server offset ở client).
      const tooOld = created > 0 && (Date.now() - created > COMMAND_MAX_AGE_MS);
      if (seq <= this._lastProcessedSeq || tooOld) {
        this._deleteCommand(cmd.id);
        continue;
      }
      if (!COMMAND_WHITELIST.includes(cmd.type)) {
        this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
        this._lastResult = { seq, ok: false, message: 'Lệnh không hợp lệ' };
        this._deleteCommand(cmd.id);
        continue;
      }

      // Điện thoại tự ngắt: đóng room (status closed, remoteUid null) + dọn
      // commands/joinRequests; Rules chặn mọi lệnh sau đó.
      if (cmd.type === REMOTE_COMMANDS.DISCONNECT) {
        this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
        this._lastResult = { seq, ok: true, message: 'Điện thoại đã ngắt' };
        this._deleteCommand(cmd.id);
        await this.disconnect();
        return;
      }

      this._lastCommandAt = Date.now();
      const result = this._executeCommand(cmd);
      this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
      this._lastResult = { seq, ok: result.ok, message: result.message };
      this._deleteCommand(cmd.id);
      // Chỉ publish mirror SAU khi render/ensurePaths xong — tránh đẩy mirror
      // rỗng (rowIndex null) ngay sau SET_EYE/SHUFFLE/NEXT/PREV.
      if (result.wait && typeof result.wait.then === 'function') {
        try { await result.wait; } catch (e) { /* render lỗi: vẫn publish trạng thái hiện có */ }
      }
      this.publishMirror(undefined, { force: true });
    }
  }

  /** Chờ render của module hiện tại xong (nếu module hỗ trợ whenSettled). */
  _moduleRenderWait() {
    try {
      const active = this._resolveActiveModule();
      const mod = active.module;
      if (mod && typeof mod.whenSettled === 'function') {
        const p = mod.whenSettled();
        if (p && typeof p.then === 'function') return p;
      }
    } catch (e) { /* module lỗi: không chặn publish */ }
    return null;
  }

  /**
   * Vùng Khám có đang thực sự hiển thị không? Dùng để phát hiện cờ workspace
   * bị lệch với bài đang mở. Lobby/game Huấn luyện luôn ẩn vùng này nên
   * guard P0 (không điều khiển ngầm ETDRS) vẫn được giữ nguyên.
   */
  _diagnosticVisible() {
    if (typeof document === 'undefined') return false;
    const diag = document.getElementById('workspace-diagnostic');
    if (!diag) return false;
    try {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(diag) : null;
      if (cs) return cs.display !== 'none' && cs.visibility !== 'hidden';
      return !(diag.style && diag.style.display === 'none');
    } catch (e) {
      return false;
    }
  }

  /**
   * Module đang thực sự hiển thị. Workspace Huấn luyện chạy game ngoài
   * testModules (state.currentTest không đổi) → lấy currentGame của
   * therapeuticMenu để routing M1 và mirror đúng bài đang chơi.
   *
   * Cờ toggle có thể còn 'therapeutic' sau khi rời game M1 trong khi bác sĩ đã
   * mở lại bảng thị lực ở vùng Khám → mirror Xa/Gần bị rỗng (module null).
   * Chỉ suy ra 'diagnostic' khi KHÔNG có game và vùng Khám thực sự hiển thị;
   * lobby Huấn luyện vẫn trả module null tuyệt đối.
   * @returns {{workspace:string, testId:string|null, module:Object|null}}
   */
  _resolveActiveModule() {
    const reported = this.getWorkspace ? this.getWorkspace() : 'diagnostic';
    const game = (reported === 'therapeutic' && typeof window !== 'undefined' && window.therapeuticMenu)
      ? window.therapeuticMenu.currentGame
      : null;
    let workspace = reported;
    if (reported === 'therapeutic' && !game && this._diagnosticVisible()) {
      workspace = 'diagnostic';
    }
    if (workspace === 'therapeutic') {
      // Workspace Huấn luyện: TUYỆT ĐỐI không fallback về testModules —
      // state.currentTest có thể còn là ETDRS từ workspace Khám, khiến điện
      // thoại điều khiển ngầm ETDRS ở Lobby hoặc khi chạy M2–M13.
      return { workspace, testId: game?.testId || null, module: game || null };
    }
    const testId = this.getTestId ? this.getTestId() : null;
    const module = this.getModule ? this.getModule(testId) : null;
    return { workspace, testId, module };
  }

  _executeCommand(cmd) {
    const result = this._executeCommandNow(cmd) || { ok: false, message: 'Không thực hiện được' };
    result.wait = this._moduleRenderWait();
    return result;
  }

  /** Các bảng thị lực (Snellen riêng / Xa hợp nhất / Gần) có handleRemoteCommand. */
  _isVaChartModule(mod) {
    if (!mod || typeof mod.handleRemoteCommand !== 'function') return false;
    return VA_CHART_TEST_IDS.includes(mod.id);
  }

  _executeCommandNow(cmd) {
    const input = this.input;
    if (!input || typeof input.inject !== 'function') {
      return { ok: false, message: 'UniversalInput chưa sẵn sàng' };
    }

    if (NAV_COMMANDS.includes(cmd.type)) {
      if (input.isSuspended) {
        return { ok: false, message: 'Màn chính đang tạm dừng nhận lệnh' };
      }
      const ok = input.inject(cmd.type, { source: 'phone-remote', seq: cmd.seq });
      return { ok, message: ok ? 'Đã chuyển bước' : 'Không thực hiện được' };
    }

    const active = this._resolveActiveModule();
    const testId = active.testId;
    const mod = active.module;
    if (!mod || typeof mod.handleRemoteCommand !== 'function') {
      return { ok: false, message: 'Module hiện tại chưa hỗ trợ Remote' };
    }
    const remoteCmd = { type: cmd.type, payload: cmd.payload || {}, seq: cmd.seq };

    // Bảng thị lực hợp nhất ở workspace Khám: gọi thẳng đúng module đang mở
    // (không rơi về ETDRS/event app:remote_command chỉ so state.currentTest).
    // Vẫn tôn trọng isSuspended như đường inject().
    if (active.workspace !== 'therapeutic' && this._isVaChartModule(mod)) {
      if (input.isSuspended) {
        return { ok: false, message: 'Màn chính đang tạm dừng nhận lệnh' };
      }
      let res;
      try {
        res = mod.handleRemoteCommand(remoteCmd);
      } catch (e) {
        return { ok: false, message: 'Không thực hiện được' };
      }
      res = res || { ok: false, message: 'Không thực hiện được' };
      return {
        ok: !!res.ok,
        message: res.message || (res.ok ? 'Đã thực hiện' : 'Không thực hiện được'),
      };
    }

    // Game trong workspace Huấn luyện tự xử lý input riêng và suspend
    // UniversalInput; app:remote_command của main.js chỉ nhận state.currentTest
    // nên với M1 phải gọi thẳng module (đúng testId đang chạy).
    // Chỉ gọi thẳng module khi đang ở workspace Huấn luyện. Ở workspace Khám
    // phải đi qua inject() để cơ chế chặn isSuspended vẫn có hiệu lực.
    if (active.workspace === 'therapeutic') {
      let res;
      try {
        res = mod.handleRemoteCommand(remoteCmd);
      } catch (e) {
        return { ok: false, message: 'Không thực hiện được' };
      }
      res = res || { ok: false, message: 'Không thực hiện được' };
      return {
        ok: !!res.ok,
        message: res.message || (res.ok ? 'Đã thực hiện' : 'Không thực hiện được'),
      };
    }

    const ok = input.inject('REMOTE_COMMAND', {
      source: 'phone-remote',
      testId,
      cmd: remoteCmd,
    });
    if (!ok) return { ok: false, message: 'Không thực hiện được' };

    const payload = cmd.payload || {};
    switch (cmd.type) {
      case REMOTE_COMMANDS.SCORE_SET:
        return { ok: true, message: `Đã chấm ${payload.correct ?? '?'} chữ đúng` };
      case REMOTE_COMMANDS.LETTER_TOGGLE:
        return { ok: true, message: `Đã chấm chữ #${Number(payload.index) + 1}` };
      case REMOTE_COMMANDS.SET_EYE:
        return { ok: true, message: `Đã đổi mắt ${payload.eye || ''}`.trim() };
      case REMOTE_COMMANDS.SET_LENS:
        return { ok: true, message: `Đã đổi kính ${payload.lens || ''}`.trim() };
      case REMOTE_COMMANDS.SAVE: {
        let saved = false;
        try {
          const st = mod.getMirrorState ? mod.getMirrorState() : null;
          saved = !!(st && st.saved);
        } catch (e) { /* ignore */ }
        return saved
          ? { ok: true, message: 'Đã lưu kết quả' }
          : { ok: false, message: this.hasExamSession() ? 'Chưa chấm điểm để lưu' : 'Chưa mở phiên khám' };
      }
      default:
        return { ok: true, message: 'Đã thực hiện' };
    }
  }

  _deleteCommand(cmdId) {
    if (!this.room) return;
    try { this.transport.deleteCommand(this.room.id, cmdId).catch(() => {}); } catch (e) { /* ignore */ }
  }

  // ================================================================
  //  Mirror
  // ================================================================
  _composeMirror(state, cleared) {
    const active = this._resolveActiveModule();
    const testId = active.testId;
    const mod = active.module;
    // Dùng workspace đã phân giải (khớp bài đang thực sự mở) thay vì cờ
    // toggle thô — tránh mirror Xa/Gần mang workspace='therapeutic' sai.
    const workspace = active.workspace;
    let base = {};
    if (cleared) {
      base = emptyMirror({
        testId,
        label: mod && mod.label ? mod.label : '',
        workspace,
        updatedAt: Date.now(),
      });
    } else {
      if (state === undefined) {
        try { base = (mod && typeof mod.getMirrorState === 'function') ? mod.getMirrorState() : {}; }
        catch (e) { base = {}; }
      } else {
        base = state || {};
      }
      base = {
        ...base,
        workspace,
        testId: base.testId || testId,
        label: base.label || (mod && mod.label) || '',
        hasExamSession: !!this.hasExamSession(),
        updatedAt: Date.now(),
      };
    }
    return sanitizeMirror(base);
  }

  /**
   * Gọi từ module (notifyMirror) hoặc main (loadTest/renderStep/workspace).
   * state = undefined → lấy getMirrorState() của module hiện tại.
   */
  publishMirror(state, opts = {}) {
    if (!this.room || this.room.status !== ROOM_STATUS.PAIRED) return;
    this._pendingState = state;
    this._pendingCleared = !!opts.cleared;
    if (opts.force) {
      clearTimeout(this._publishTimer);
      this._publishTimer = null;
      this._flushMirror();
      return;
    }
    if (this._publishTimer) return;
    this._publishTimer = setTimeout(() => {
      this._publishTimer = null;
      this._flushMirror();
    }, 60);
  }

  _flushMirror() {
    if (!this.room || this.room.status !== ROOM_STATUS.PAIRED) return;
    const mirror = this._composeMirror(this._pendingState, this._pendingCleared);
    this._pendingState = undefined;
    this._pendingCleared = false;
    this._lastMirror = mirror;
    const patch = {
      mirror,
      lastAckSeq: this._lastProcessedSeq,
      lastResult: this._lastResult,
      hostUpdatedAt: nowTs(this.transport),
      hostHeartbeatAt: nowTs(this.transport),
    };
    this.transport.updateRoom(this.room.id, patch).catch(() => {});
  }

  // ================================================================
  //  Badge / trạng thái
  // ================================================================
  _updateBadge() {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('remote-status-badge');
    const btn = document.getElementById('remote-qr-btn');
    if (!badge) return;
    const status = this.room ? this.room.status : null;
    const online = isWanOnline();
    const isLan = this.mode === 'lan';
    const lanOk = isLan && this._lanLinkOpen;
    let text = '';
    let color = '#94a3b8';
    if (status === ROOM_STATUS.PAIRED) {
      // LAN: mất WAN KHÔNG phải "Remote mất mạng" — chỉ báo link LAN thật.
      text = isLan ? (lanOk ? 'Remote LAN đã kết nối' : 'Remote LAN mất kết nối')
        : (online ? 'Remote đã kết nối' : 'Remote mất mạng');
      color = (isLan ? lanOk : online) ? '#4ade80' : '#fbbf24';
    } else if (status === ROOM_STATUS.WAITING) {
      text = isLan ? 'Chờ quét QR LAN' : 'Chờ quét QR'; color = '#fbbf24';
    }
    badge.textContent = text;
    badge.style.display = text ? 'inline-block' : 'none';
    badge.style.color = color;
    badge.style.borderColor = color;
    badge.dataset.state = status || 'off';
    badge.dataset.mode = this.mode;
    badge.dataset.lan = isLan ? (lanOk ? 'online' : 'offline') : 'off';
    if (btn) btn.classList.toggle('remote-active', status === ROOM_STATUS.PAIRED);
  }

  // ================================================================
  //  Timer / dọn dẹp
  // ================================================================
  _startQrTimer() {
    if (this._qrTimer) return;
    this._qrTimer = setInterval(() => {
      if (!this.room) return;
      // Paired nhưng 2 giờ không có lệnh nào → tự đóng (SPEC §3).
      if (this.room.status === ROOM_STATUS.PAIRED &&
          Date.now() - this._lastCommandAt > ROOM_IDLE_MS) {
        this.disconnect('Remote tự ngắt sau 2 giờ không có lệnh.');
        return;
      }
      if (this.room.status === ROOM_STATUS.WAITING &&
          Date.now() - this.room.createdAt > QR_WAITING_TTL_MS) {
        // QR hết hiệu lực: đóng room chờ, dọn joinRequests/commands rồi tạo
        // mã mới nếu panel còn mở.
        const oldId = this.room.id;
        this._closeRoom(oldId).catch(() => {});
        this._clearRemoteData(oldId).catch(() => {});
        this.room = null;
        this._updateBadge();
        if (document.getElementById(PANEL_ID)) {
          this._createRoom().then((ok) => {
            if (!ok) return;
            this._renderPanel();
            this._watchJoinRequests();
          });
        }
      }
    }, 15000);
  }

  _teardownLoops() {
    if (this._unsubJoin) { this._unsubJoin(); this._unsubJoin = null; }
    if (this._unsubCommands) { this._unsubCommands(); this._unsubCommands = null; }
    this._subscribed = false;
    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    if (this._publishTimer) { clearTimeout(this._publishTimer); this._publishTimer = null; }
  }

  /**
   * Đóng room khi đóng tab Host (best-effort: request có thể không kịp gửi).
   * Không phụ thuộc cảnh báo hostHeartbeatAt > 65s / TTL 2 giờ.
   */
  _closeOnUnload() {
    if (this._unloading) return;
    this._unloading = true;
    if (!this.room || this.room.status === ROOM_STATUS.CLOSED) return;
    try {
      this.transport.updateRoom(this.room.id, {
        status: ROOM_STATUS.CLOSED,
        remoteUid: null,
        hostUpdatedAt: nowTs(this.transport),
      }).catch(() => {});
    } catch (e) { /* ignore */ }
    this._teardownLoops();
    if (this._qrTimer) { clearInterval(this._qrTimer); this._qrTimer = null; }
  }

  destroy() {
    this._teardownLoops();
    if (this._qrTimer) { clearInterval(this._qrTimer); this._qrTimer = null; }
    if (this._unsubLanState) {
      try { this._unsubLanState(); } catch (e) { /* ignore */ }
      this._unsubLanState = null;
    }
    if (this._lanTransport) {
      try { this._lanTransport.dispose(); } catch (e) { /* ignore */ }
      this._lanTransport = null;
    }
    this.closePanel();
  }

  /** Debug cho smoke test (không render ra UI). */
  getDebugInfo() {
    if (!this.room) return null;
    const url = this.mode === 'lan'
      ? buildLanRemoteUrl(this._lanBaseUrl, this.room.id, this.room.secret)
      : buildRemoteUrl(this.origin, this.room.id, this.room.secret);
    return {
      roomId: this.room.id,
      secret: this.room.secret,
      status: this.room.status,
      remoteUid: this.room.remoteUid,
      mode: this.mode,
      transportKind: this.transport && this.transport.kind,
      lanBaseUrl: this._lanBaseUrl || null,
      lanUrls: this._lanTransport && this._lanTransport.getLanUrls
        ? this._lanTransport.getLanUrls() : [],
      lanLinkOpen: !!this._lanLinkOpen,
      url,
      lastAckSeq: this._lastProcessedSeq,
      lastMirror: this._lastMirror,
    };
  }

  _toast(message, type) {
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      try { window.showGlobalToast(message, type); return; } catch (e) { /* ignore */ }
    }
  }
}

export default LegacyRemoteHost;
