/**
 * remote_client.js — Phía điện thoại của Remote v3 (kiosk cố định).
 *
 * - Link cố định #kiosk=<kioskId>&k=<pairSecret>: lưu pairSecret vào
 *   localStorage['vt.remote.phone.cred.v3'] theo map { [kioskId]: secret },
 *   ẩn k= khỏi thanh địa chỉ, subscribe thẳng channelId (0 xác nhận trên Host).
 * - Reload (còn #kiosk=... hoặc mất hash) tự lấy secret đã lưu → kết nối lại ngay.
 * - 3 trạng thái rõ ràng: waiting_host / Host quá 65s → banner vàng chờ kết nối;
 *   mất mạng cục bộ → tự nối lại; revoked / permission-denied → khóa + xóa secret.
 * - Không dùng joinRequests / polling chờ duyệt. Lệnh Lưu chỉ gửi SAVE; thực thi ở Host.
 */

import {
  REMOTE_COMMANDS, ROOM_STATUS,
  parseRemoteHash, deriveChannelId, toMillis, isExpired, deviceLabel,
  createTransport, HOST_STALE_MS, COMMAND_MAX_AGE_MS,
  JOIN_REQUEST_TTL_MS, QR_WAITING_TTL_MS,
} from './remote_protocol.js';
import { RemoteUI } from './remote_ui.js';

const PHONE_CRED_KEY = 'vt.remote.phone.cred.v3';
const SESSION_ROOM_KEY = 'remote.roomId';
const STATUS = {
  CONNECTING: 'Đang kết nối…',
  WAITING: 'Đang chờ màn chính…',
  WAITING_LEGACY: 'Chờ xác nhận trên màn chính…',
  CONNECTED: 'Đã kết nối',
  OFFLINE: 'Mất kết nối — đang nối lại',
  HOST_OFFLINE: 'Màn chính ngoại tuyến',
  LOCKED: 'Đã ngắt kết nối',
};

function el(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

export class RemoteClient {
  constructor() {
    this.transport = createTransport();
    this.isLan = this.transport.kind === 'lan';
    this.protocol = 'v3';
    this.kioskId = null;
    this.roomId = null;
    this.secret = null;
    this.channelId = null;
    this.uid = null;
    this.channel = null;
    this.room = null;
    this.mirror = null;
    this.locked = false;
    this.connected = false;
    this.waitingHost = false;
    this.hostStale = false;
    this._unsubChannel = null;
    this._unsubRoom = null;
    this._pollTimer = null;
    this._pollStartedAt = 0;
    this._waitingForApproval = false;
    this._lastResultSeq = 0;
    this._staleTimer = null;
    this._seq = 0;
    this._pendingSeq = 0;
    this._wired = false;
    this._initialized = false;
    this._lanDisposed = false;
    this.ui = new RemoteUI({
      onCommand: (type, payload) => this._send(type, payload),
      onDisconnect: () => this._disconnect(),
    });
  }

  async init() {
    this._wireUi();
    const parsed = parseRemoteHash(location.hash);
    const cred = this._resolveCredential(parsed);
    // Link tương thích cũ #r=...&k=... → đường RemoteRooms (mock/LAN/WAN legacy).
    if (parsed && !parsed.isKiosk) {
      this.protocol = 'legacy';
      return this._initLegacy(parsed);
    }
    if (!cred) {
      let legacyRoom = null;
      try { legacyRoom = sessionStorage.getItem(SESSION_ROOM_KEY) || null; } catch (e) { /* ignore */ }
      if (!parsed && legacyRoom) {
        this.protocol = 'legacy';
        return this._initLegacy(null);
      }
      this._lock(
        'Thiếu mã kết nối',
        'Hãy mở link cố định hoặc quét lại mã QR trên màn chính.',
        { dispose: true }
      );
      return;
    }

    this.protocol = 'v3';
    this.kioskId = cred.kioskId;
    this.secret = cred.secret;
    this.channelId = deriveChannelId(this.kioskId, this.secret);
    this._rememberCred(this.kioskId, this.secret);

    // Ẩn secret khỏi thanh địa chỉ; giữ #kiosk để reload/bookmark vẫn nhận diện.
    try {
      history.replaceState(null, '', location.pathname + '#kiosk=' + encodeURIComponent(this.kioskId));
    } catch (e) { /* ignore */ }

    // LAN: trạng thái do WebSocket quyết định, không phụ thuộc navigator.onLine.
    this._bindLanState();

    this.uid = await this._resolveUid();
    if (!this.uid) {
      this._lock(
        'Chưa đăng nhập ẩn danh',
        'Kiểm tra mạng rồi tải lại trang, sau đó mở lại link cố định.',
        { dispose: true }
      );
      return;
    }

    this._setStatus('connecting', STATUS.CONNECTING);
    this._initialized = true;
    this._subscribeChannel();
    this._staleTimer = setInterval(() => this._checkHostStale(), 5000);
    this._render();
  }

  // ================================================================
  //  Tương thích legacy RemoteRooms (#r=...&k=...) — Host cũ/mock/LAN
  // ================================================================
  async _initLegacy(parsed) {
    if (parsed) {
      this.roomId = parsed.roomId;
      this.secret = parsed.secret;
      try { sessionStorage.setItem(SESSION_ROOM_KEY, this.roomId); } catch (e) { /* ignore */ }
      // Xóa secret khỏi thanh địa chỉ sau khi đọc.
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    } else {
      try { this.roomId = sessionStorage.getItem(SESSION_ROOM_KEY) || null; } catch (e) { this.roomId = null; }
    }

    if (!this.roomId) {
      this._lock('Thiếu mã phòng', 'Hãy quét lại mã QR trên màn chính.', { dispose: true });
      return;
    }

    // Remote LAN: trạng thái do WebSocket quyết định, không phụ thuộc navigator.onLine.
    this._bindLanState();

    this.uid = await this._resolveUid();
    if (!this.uid) {
      this._lock(
        'Chưa đăng nhập ẩn danh',
        'Kiểm tra mạng rồi tải lại trang, sau đó quét lại QR.',
        { dispose: true }
      );
      return;
    }

    if (parsed && this.secret) {
      this._waitingForApproval = true;
      try {
        const now = Date.now();
        await this.transport.createJoinRequest(this.roomId, this.uid, {
          uid: this.uid,
          secret: this.secret,
          deviceLabel: deviceLabel(),
          createdAt: this.transport.serverTimestamp
            ? this.transport.serverTimestamp()
            : (this.transport.timestamp ? this.transport.timestamp(now) : now),
          expiresAt: this.transport.timestamp
            ? this.transport.timestamp(now + JOIN_REQUEST_TTL_MS)
            : now + JOIN_REQUEST_TTL_MS,
        });
      } catch (e) {
        this._lock(
          'Không gửi được yêu cầu ghép',
          'Mã QR có thể đã hết hiệu lực. Hãy quét lại mã mới trên màn chính.',
          { dispose: true }
        );
        return;
      }
    }

    this._setStatus('connecting', parsed ? STATUS.WAITING_LEGACY : STATUS.CONNECTING);
    this._initialized = true;
    this._startPolling();
    this._staleTimer = setInterval(() => this._checkHostStale(), 5000);
    this._render();
  }

  _startPolling() {
    if (this._pollTimer) return;
    this._pollStartedAt = Date.now();
    this._probeOnce();
    this._pollTimer = setInterval(() => this._probeOnce(), 800);
  }

  _stopPolling() {
    if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
  }

  async _probeOnce() {
    if (this.locked || this.protocol !== 'legacy') return;
    if (!this._pollStartedAt) return;
    try {
      const room = await this.transport.probeRoom(this.roomId);
      if (!room) return;
      this._applyRoom(room, true);
    } catch (e) {
      const denied = (e && e.code === 'permission-denied') || /permission/i.test(String(e && e.message));
      if (denied) {
        if (this._waitingForApproval) {
          this._lock(
            'Yêu cầu bị từ chối',
            'Yêu cầu ghép đã bị từ chối, hoặc phòng đã đóng/ghép máy khác. Quét lại mã QR mới trên màn chính.',
            { dispose: true }
          );
        } else {
          this._lock(
            'Đã ngắt kết nối',
            'Phiên Remote đã kết thúc (bị ngắt hoặc hết hạn). Quét lại mã QR trên màn chính nếu cần.',
            { dispose: true }
          );
        }
      } else if (Date.now() - this._pollStartedAt > QR_WAITING_TTL_MS) {
        this._lock(
          'Mã QR đã hết hiệu lực',
          'Mã QR chỉ dùng trong 15 phút. Hãy quét mã mới trên màn chính.',
          { dispose: true }
        );
      }
    }
  }

  _applyRoom(room, fromProbe = false) {
    if (this.locked) return;
    this.room = room;
    if (!room) return;
    if (isExpired(room.expiresAt)) {
      this._lock('Phiên Remote đã hết hạn', 'Phiên Remote đã quá hạn sử dụng. Hãy tạo mã mới trên màn chính.', { dispose: true });
      return;
    }
    if (room.status === ROOM_STATUS.CLOSED) {
      this._lock('Đã ngắt kết nối', 'Phiên Remote đã kết thúc (bác sĩ hoặc điện thoại đã ngắt). Quét lại mã QR trên màn chính nếu cần.', { dispose: true });
      return;
    }
    if (room.remoteUid && room.remoteUid !== this.uid) {
      this._lock('Phòng đã ghép điện thoại khác', 'Mỗi mã QR chỉ dùng cho đúng 1 điện thoại. Xin bác sĩ đổi mã QR mới.', { dispose: true });
      return;
    }
    if (room.remoteUid === this.uid && room.status === ROOM_STATUS.PAIRED) {
      this._waitingForApproval = false;
      this._stopPolling();
      if (fromProbe) this._attachRoomListener();
      this.connected = true;
      this.locked = false;
      this.waitingHost = false;
      this._setStatus('connected', STATUS.CONNECTED);
      this.mirror = room.mirror || this.mirror;
      this._checkHostStale(room);
      this._render();
      return;
    }
    this._setStatus('connecting', STATUS.WAITING_LEGACY);
    this._render();
  }

  _attachRoomListener() {
    if (this._unsubRoom || typeof this.transport.onRoom !== 'function') return;
    this._unsubRoom = this.transport.onRoom(this.roomId, (room) => {
      if (this.locked) return;
      if (!room) return;
      this._applyRoom(room, false);
    }, (err) => {
      if (this.locked) return;
      const code = err && err.code;
      if (code === 'permission-denied' || /permission/i.test(String(err && err.message))) {
        this._lock('Đã ngắt kết nối', 'Bác sĩ đã ngắt điện thoại này. Quét lại mã QR trên màn chính nếu cần.', { dispose: true });
      } else {
        this._setStatus('offline', STATUS.OFFLINE);
        this._render();
      }
    });
  }

  // ================================================================
  //  Credential localStorage (map { [kioskId]: secret })
  // ================================================================
  _readCredMap() {
    try {
      const raw = localStorage.getItem(PHONE_CRED_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (e) {
      return {};
    }
  }

  _writeCredMap(map) {
    try { localStorage.setItem(PHONE_CRED_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
  }

  _rememberCred(kioskId, secret) {
    if (!kioskId || !secret) return;
    const map = this._readCredMap();
    delete map[kioskId];
    map[kioskId] = secret;
    this._writeCredMap(map);
  }

  _forgetCred(kioskId) {
    if (!kioskId) return;
    const map = this._readCredMap();
    if (Object.prototype.hasOwnProperty.call(map, kioskId)) {
      delete map[kioskId];
      this._writeCredMap(map);
    }
  }

  _resolveCredential(parsed) {
    const map = this._readCredMap();
    if (parsed && parsed.isKiosk) {
      if (parsed.secret) return { kioskId: parsed.kioskId, secret: parsed.secret };
      const saved = map[parsed.kioskId];
      return saved ? { kioskId: parsed.kioskId, secret: saved } : null;
    }
    if (parsed && !parsed.isKiosk) {
      // Link room cũ (#r=) không còn dùng trong v3.
      return null;
    }
    // Mất hash hoàn toàn: lấy kiosk ghi nhớ gần nhất của máy này.
    const keys = Object.keys(map);
    if (!keys.length) return null;
    const kioskId = keys[keys.length - 1];
    const secret = map[kioskId];
    return secret ? { kioskId, secret } : null;
  }

  async _resolveUid() {
    try {
      if (this.transport && typeof this.transport.getUid === 'function') {
        const uid = this.transport.getUid();
        if (uid) return uid;
      }
    } catch (e) { /* ignore */ }
    if (typeof window !== 'undefined' && window.__remoteUid) return window.__remoteUid;
    if (typeof firebase === 'undefined' || !firebase.auth) return null;
    const auth = firebase.auth();
    if (auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
    return new Promise((resolve) => {
      let done = false;
      const finish = (uid) => {
        if (done) return;
        done = true;
        resolve(uid || null);
      };
      try {
        const unsub = auth.onAuthStateChanged((u) => {
          if (u && u.uid) {
            try { unsub(); } catch (e) { /* ignore */ }
            finish(u.uid);
          }
        });
        auth.signInAnonymously().catch(() => {});
      } catch (e) { /* ignore */ }
      setTimeout(() => finish(auth.currentUser && auth.currentUser.uid), 7000);
    });
  }

  // ================================================================
  //  Kênh v3 — subscribe trực tiếp, không chờ duyệt
  // ================================================================
  _subscribeChannel() {
    if (this._unsubChannel) {
      try { this._unsubChannel(); } catch (e) { /* ignore */ }
      this._unsubChannel = null;
    }
    if (!this.transport || typeof this.transport.onChannel !== 'function') {
      this._onChannelError(new Error('Transport chưa hỗ trợ kênh v3'));
      return;
    }
    try {
      this._unsubChannel = this.transport.onChannel(
        this.kioskId,
        this.channelId,
        (ch) => this._applyChannel(ch),
        (err) => this._onChannelError(err)
      );
    } catch (e) {
      this._onChannelError(e);
    }
  }

  _refreshChannel() {
    if (this.locked || !this.transport || typeof this.transport.probeChannel !== 'function') return;
    try {
      const p = this.transport.probeChannel(this.kioskId, this.channelId);
      if (p && typeof p.then === 'function') {
        p.then((ch) => this._applyChannel(ch)).catch((e) => this._onChannelError(e));
      }
    } catch (e) {
      this._onChannelError(e);
    }
  }

  _applyChannel(ch) {
    if (this.locked) return;
    if (!ch) {
      this.channel = null;
      this.connected = false;
      this.waitingHost = true;
      this.hostStale = false;
      this._setStatus('connecting', STATUS.WAITING);
      this._render();
      return;
    }
    if (ch.waitingHost === true || ch.t === 'channel:waiting_host') {
      this.channel = null;
      this.connected = false;
      this.waitingHost = true;
      this.hostStale = false;
      this._setStatus('connecting', STATUS.WAITING);
      this._render();
      return;
    }
    if (ch.status === 'revoked') {
      this._lockRevoked();
      return;
    }

    this.channel = ch;
    this.waitingHost = false;
    this.connected = true;
    if (ch.mirror && typeof ch.mirror === 'object') this.mirror = ch.mirror;
    this._checkHostStale(ch);
    if (this.hostStale) {
      this._render();
      return;
    }
    this._setStatus('connected', STATUS.CONNECTED);
    this._render();
  }

  _onChannelError(err) {
    if (this.locked) return;
    const code = err && err.code;
    const msg = String((err && err.message) || '');
    if (code === 'permission-denied' || /permission|denied/i.test(msg)) {
      this._lockRevoked();
      return;
    }
    this._setStatus('offline', STATUS.OFFLINE);
    this._render();
  }

  _lockRevoked() {
    this._forgetCred(this.kioskId);
    this._lock(
      'Khóa Remote đã bị thu hồi hoặc thay đổi',
      'Khóa Remote đã bị thu hồi hoặc thay đổi — quét lại mã QR trên màn chính',
      { dispose: true }
    );
  }

  _bindLanState() {
    if (!this.isLan || !this.transport || typeof this.transport.onStateChange !== 'function') return;
    this.transport.onStateChange((state) => {
      if (this.locked) return;
      if (state === 'closed') {
        this.connected = false;
        this._setStatus('offline', STATUS.OFFLINE);
        this._render();
        return;
      }
      if (state === 'open') {
        if (this._initialized) {
          if (this.protocol === 'legacy') {
            if (this.connected) this._setStatus('connected', STATUS.CONNECTED);
            else this._setStatus('connecting', this._waitingForApproval ? STATUS.WAITING_LEGACY : STATUS.CONNECTING);
            this._probeOnce();
          } else {
            this._refreshChannel();
            if (!this.hostStale && this.connected) this._setStatus('connected', STATUS.CONNECTED);
          }
          this._render();
        }
      }
    });
  }

  _syncConnectivityLegacy() {
    if (this.isLan) {
      const appLan = el('remote-app');
      if (appLan) appLan.classList.remove('is-offline');
      return;
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const app = el('remote-app');
    if (app) app.classList.toggle('is-offline', offline);
    if (this.locked) return;
    if (offline) {
      this._setStatus('offline', STATUS.OFFLINE);
    } else if (this.connected) {
      this._setStatus('connected', STATUS.CONNECTED);
      this._probeOnce();
    } else {
      this._setStatus('connecting', STATUS.WAITING_LEGACY);
    }
    this._render();
  }

  _wireUi() {
    if (this._wired) return;
    this._wired = true;
    this.ui.init();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.locked) return;
        if (this.protocol === 'legacy') { this._syncConnectivityLegacy(); return; }
        if (!this.connected) {
          this._setStatus('connecting', STATUS.CONNECTING);
          this._refreshChannel();
          this._render();
        }
      });
      window.addEventListener('offline', () => {
        if (this.locked) return;
        if (this.protocol === 'legacy') { this._syncConnectivityLegacy(); return; }
        if (this.isLan) return;
        this._setStatus('offline', STATUS.OFFLINE);
        this._render();
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !this.locked && this._initialized) {
        if (this.protocol === 'legacy') this._probeOnce();
        else this._refreshChannel();
        this._checkHostStale();
      }
    });
  }

  _checkHostStale(channel) {
    if (this.locked) return;
    const ch = channel || (this.protocol === 'legacy' ? this.room : this.channel);
    if (!ch) return;
    if (this.protocol === 'legacy') {
      if (!this.connected) return;
      const lastLegacy = toMillis(ch.hostHeartbeatAt);
      const staleLegacy = lastLegacy > 0 && (Date.now() - lastLegacy > HOST_STALE_MS);
      if (staleLegacy !== this.hostStale) {
        this.hostStale = staleLegacy;
        this._render();
      }
      return;
    }
    const last = toMillis(ch.hostHeartbeatAt);
    const stale = last > 0 && (Date.now() - last > HOST_STALE_MS);
    const changed = stale !== this.hostStale;
    this.hostStale = stale;
    if (changed) {
      if (stale) {
        this._setStatus('offline', STATUS.HOST_OFFLINE);
      } else if (this.connected) {
        this._setStatus('connected', STATUS.CONNECTED);
      }
    }
    if (changed) this._render();
  }

  _canSend() {
    if (this.locked || !this.connected || this.waitingHost || this.hostStale) return false;
    if (this.isLan) {
      return typeof this.transport.isOpen !== 'function' || this.transport.isOpen();
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  }

  _setStatus(kind, text) {
    const app = el('remote-app');
    const statusText = el('remote-status-text');
    if (statusText && text) statusText.textContent = text;
    if (!app) return;
    app.classList.toggle('is-connected', kind === 'connected');
    app.classList.toggle('is-offline', kind === 'offline');
    app.classList.toggle('is-locked', this.locked);
    app.classList.toggle('is-connecting', kind === 'connecting');
  }

  _render() {
    const channel = this.protocol === 'legacy' ? (this.room || {}) : (this.channel || {});
    this.ui.render({
      mirror: this.mirror || {},
      channel,
      locked: this.locked,
      canSend: this._canSend(),
      pendingSeq: this._pendingSeq,
      waitingHost: this.protocol === 'legacy' ? false : this.waitingHost,
      hostStale: this.hostStale,
    });
  }

  // ================================================================
  //  Gửi lệnh / ngắt kết nối / khóa
  // ================================================================
  _nextSeq() {
    this._seq = Math.max(this._seq + 1, Date.now());
    return this._seq;
  }

  _ts(ms) {
    try {
      if (this.transport && typeof this.transport.timestamp === 'function') {
        return this.transport.timestamp(ms);
      }
    } catch (e) { /* ignore */ }
    return ms;
  }

  _serverTs(fallback) {
    try {
      if (this.transport && typeof this.transport.serverTimestamp === 'function') {
        return this.transport.serverTimestamp();
      }
    } catch (e) { /* ignore */ }
    return fallback;
  }

  async _send(type, payload) {
    if (!this._canSend()) return false;
    const seq = this._nextSeq();
    const now = Date.now();
    this._pendingSeq = seq;
    const resultEl = el('remote-last-result');
    if (resultEl) resultEl.textContent = 'Đang gửi lệnh…';
    const data = {
      seq,
      type,
      payload: payload || {},
      senderUid: this.uid,
      createdAt: this.protocol === 'legacy'
        ? (this.transport.serverTimestamp ? this.transport.serverTimestamp()
          : (this.transport.timestamp ? this.transport.timestamp(now) : now))
        : this._serverTs(this._ts(now)),
      expiresAt: this._ts(now + COMMAND_MAX_AGE_MS),
    };
    try {
      if (this.protocol === 'legacy') {
        await this.transport.addCommand(this.roomId, data);
      } else {
        await this.transport.addCommand(this.kioskId, this.channelId, data);
      }
      return true;
    } catch (e) {
      this._pendingSeq = 0;
      if (resultEl) resultEl.textContent = '⚠ Không gửi được lệnh — kiểm tra kết nối';
      return false;
    }
  }

  async _disconnect() {
    if (this._canSend()) {
      try { await this._send(REMOTE_COMMANDS.DISCONNECT, {}); } catch (e) { /* ignore */ }
    }
    if (this.protocol === 'legacy') this._forgetRoom();
    this._lock(
      'Đã ngắt kết nối',
      'Bạn đã ngắt Remote trên điện thoại. Mở lại link cố định hoặc quét lại mã QR nếu cần.',
      { dispose: true }
    );
  }

  _forgetRoom() {
    try { sessionStorage.removeItem(SESSION_ROOM_KEY); } catch (e) { /* ignore */ }
    if (this._unsubRoom) {
      try { this._unsubRoom(); } catch (e) { /* ignore */ }
      this._unsubRoom = null;
    }
    this._stopPolling();
  }

  _lock(title, text, opts = {}) {
    this.locked = true;
    this.connected = false;
    this.waitingHost = false;
    this.hostStale = false;
    this._stopPolling();
    this._setStatus('locked', STATUS.LOCKED);
    const overlay = el('remote-lock');
    const titleEl = el('remote-lock-title');
    const textEl = el('remote-lock-text');
    if (titleEl) titleEl.textContent = title;
    if (textEl) textEl.textContent = text;
    if (overlay) overlay.hidden = false;
    if (this._unsubChannel) {
      try { this._unsubChannel(); } catch (e) { /* ignore */ }
      this._unsubChannel = null;
    }
    if (this._unsubRoom) {
      try { this._unsubRoom(); } catch (e) { /* ignore */ }
      this._unsubRoom = null;
    }
    if (opts.dispose) this._disposeTransport();
    const app = el('remote-app');
    if (app) {
      app.querySelectorAll('button').forEach((btn) => {
        if (btn.id === 'remote-close') return;
        btn.disabled = true;
      });
    }
    this._render();
  }

  _disposeTransport() {
    if (this._staleTimer) { clearInterval(this._staleTimer); this._staleTimer = null; }
    this._stopPolling();
    if (this.isLan && this.transport && typeof this.transport.dispose === 'function' && !this._lanDisposed) {
      this._lanDisposed = true;
      try { this.transport.dispose(); } catch (e) { /* ignore */ }
    }
  }
}

const client = new RemoteClient();
if (typeof window !== 'undefined') window.__remoteClient = client;
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => client.init());
  } else {
    client.init();
  }
}

export default client;
