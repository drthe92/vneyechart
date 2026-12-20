/**
 * remote_host.js — Phía màn chính (Host) của Remote v3 (kiosk cố định).
 *
 * Kiến trúc:
 *  - Định danh kiosk lưu bền trong localStorage (remote_kiosk_store.js):
 *    kioskId, hostMasterKey, pairSecret, keyVersion, revoked, enabled.
 *  - Chạy SONG SONG 2 transport cùng bộ khoá (kioskId, activeChannelId, hostProof):
 *      1) LAN Relay B9 (ws://127.0.0.1:<port>) — tự dò lúc boot + retry nền 5s→30s.
 *      2) Firestore (Internet) — tự gắn khi có WAN/UID, tự nghỉ khi mất WAN.
 *  - Không đóng/huỷ kênh khi F5 (pagehide/beforeunload KHÔNG đánh dấu revoked).
 *  - Dedup lệnh theo Map<senderUid, lastSeq> + Set<cmdId> (giới hạn 500).
 *  - Không chứa PHI: mirror do module/adapter cung cấp + sanitizeMirror().
 */

import {
  REMOTE_COMMANDS, COMMAND_WHITELIST, NAV_COMMANDS,
  HOST_HEARTBEAT_MS, COMMAND_MAX_AGE_MS,
  LAN_RELAY_HOST, LAN_PROBE_TIMEOUT_MS,
  deriveChannelId, deriveHostProof,
  buildKioskRemoteUrl, buildKioskLanRemoteUrl,
  createTransport, createLanWebSocketTransport, lanRelayPort,
  toMillis, sanitizeMirror, emptyMirror,
} from './remote_protocol.js';
import { getKioskStore } from './remote_kiosk_store.js';
import { isValidRemoteTestId } from './remote_catalog.js';
import { LegacyRemoteHost } from './remote_host_legacy.js';

const PANEL_ID = 'remote-panel-overlay';
const OP_TIMEOUT_MS = 4000;
const LAN_RETRY_MIN_MS = 5000;
const LAN_RETRY_MAX_MS = 30000;
const FS_RETRY_MIN_MS = 5000;
const FS_RETRY_MAX_MS = 30000;
const DEDUP_CMD_LIMIT = 500;

function nowTs(transport, ms = Date.now()) {
  return transport && typeof transport.timestamp === 'function'
    ? transport.timestamp(ms) : ms;
}

function defaultUid(transport) {
  try {
    if (transport && typeof transport.getUid === 'function') {
      const uid = transport.getUid();
      if (uid) return uid;
    }
  } catch (e) { /* ignore */ }
  if (typeof window !== 'undefined' && window.__remoteUid) return window.__remoteUid;
  return 'HOST';
}

function safeGetUid(transport) {
  try {
    if (transport && typeof transport.getUid === 'function') return transport.getUid() || null;
  } catch (e) { /* ignore */ }
  return null;
}

function isWanOnline() {
  if (typeof window !== 'undefined' && window.NetworkMonitor &&
      typeof window.NetworkMonitor.isOnline === 'function') {
    try { return window.NetworkMonitor.isOnline() !== false; } catch (e) { /* ignore */ }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return true;
}

function withTimeout(promise, ms, message) {
  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Dò relay LAN bằng HTTP /health trước khi mở WebSocket để tránh log
 * ERR_CONNECTION_REFUSED của trình duyệt khi kiosk không chạy relay.
 */
/**
 * Chỉ dò loopback relay khi môi trường thực sự có thể có relay: kiosk HTTPS
 * (production), origin LAN không phải loopback, hoặc cổng test chỉ định rõ.
 * Tránh fetch loopback trên dev localhost không relay (gây ERR_CONNECTION_REFUSED
 * rác console/audit).
 */
function isLanProbeExpected() {
  try {
    if (typeof window !== 'undefined' && (window.__lanRelayPort || window.__remoteLanConfig)) return true;
    if (typeof location !== 'undefined') {
      if (location.protocol === 'https:') return true;
      const host = String(location.hostname || '').toLowerCase();
      if (host && host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]') return true;
    }
  } catch (e) { /* ignore */ }
  return false;
}

async function probeLanRelay(port, timeoutMs = 800) {
  if (typeof fetch !== 'function') return false;
  let timer = null;
  try {
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        try { if (ctrl) ctrl.abort(); } catch (e) { /* ignore */ }
        resolve(false);
      }, timeoutMs);
    });
    const req = fetch(`http://${LAN_RELAY_HOST}:${port}/health`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined,
    }).then((res) => !!res, () => false);
    const ok = await Promise.race([req, timeout]);
    return ok === true;
  } catch (e) {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class RemoteHostV3 {
  /**
   * @param {Object} opts
   * @param {UniversalInput} [opts.input]
   * @param {Function} [opts.getTestId]
   * @param {Function} [opts.getModule]
   * @param {Function} [opts.getWorkspace]
   * @param {Function} [opts.hasExamSession]
   * @param {Object}   [opts.transport]          Firestore/WAN transport (tương thích cũ)
   * @param {Object}   [opts.firestoreTransport] Firestore/WAN transport
   * @param {Object}   [opts.lanTransport]       LAN transport (test/mock)
   * @param {Object}   [opts.kioskStore]         KioskStore (test)
   * @param {Function} [opts.selectTest]         (testId) => { ok, message }
   * @param {Function} [opts.getActiveAdapter]   (testId) => adapter
   * @param {string}   [opts.origin]
   */
  constructor(opts = {}) {
    this.input = opts.input || null;
    this.getTestId = opts.getTestId || (() => null);
    this.getModule = opts.getModule || (() => null);
    this.getWorkspace = opts.getWorkspace || (() => 'diagnostic');
    this.hasExamSession = opts.hasExamSession || (() => false);
    this.selectTest = typeof opts.selectTest === 'function' ? opts.selectTest : null;
    this.getActiveAdapter = typeof opts.getActiveAdapter === 'function'
      ? opts.getActiveAdapter : (() => null);
    this.origin = opts.origin || (typeof location !== 'undefined' ? location.origin : '');
    this.kioskStore = opts.kioskStore || getKioskStore();

    this.firestoreTransport = opts.firestoreTransport || opts.transport || createTransport();
    this.transport = this.firestoreTransport; // tương thích tham chiếu cũ
    this._injectedLanTransport = opts.lanTransport || null;
    this._ownsLanTransport = !opts.lanTransport;
    this.lanTransport = null;

    this.uid = null;
    this.kiosk = null;
    this.channelId = null;
    this.hostProof = null;

    this._started = false;
    this._startPromise = null;
    this.ready = null;
    this._uiBound = false;

    this._lanState = {
      online: false, connecting: false, registered: false, linkOpen: false,
      status: 'offline', lastError: null, lanUrls: [], lanBaseUrl: '',
    };
    this._fsState = {
      online: false, connecting: false, status: 'offline', lastError: null,
    };

    this._lanRetryTimer = null;
    this._lanRetryDelay = LAN_RETRY_MIN_MS;
    this._lanConnecting = false;
    this._lanStateBoundFor = null;
    this._fsRetryTimer = null;
    this._fsRetryDelay = FS_RETRY_MIN_MS;
    this._fsConnecting = false;

    this._unsubs = { lanCommands: null, fsCommands: null, lanState: null };
    this._heartbeatTimer = null;

    this._pendingState = undefined;
    this._pendingCleared = false;
    this._publishTimer = null;
    this._lastMirror = null;
    this._lastResult = null;
    this._lastCommandAt = Date.now();

    this._processedIds = new Set();
    this._processedBySender = new Map();
    this._lastProcessedSeq = 0;

    this._unloading = false;
    this._eventBindings = [];
    this._lastError = null;
  }

  // ================================================================
  //  Khởi tạo & auto-start
  // ================================================================
  init() {
    if (typeof document === 'undefined') return this;
    this._bindUiEvents();
    this._loadKioskAndAutoStart();
    return this;
  }

  _bindUiEvents() {
    if (this._uiBound) return;
    this._uiBound = true;
    const on = (target, type, fn, options) => {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, options);
      this._eventBindings.push([target, type, fn, options]);
    };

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
      on(window, 'online', () => this._onNetworkChange());
      on(window, 'offline', () => this._onNetworkChange());
      on(window, 'network:online', () => this._onNetworkChange());
      on(window, 'network:offline', () => this._onNetworkChange());
      // KHÔNG đóng/huỷ kênh khi pagehide/beforeunload: kiosk cố định F5 giữ nguyên.
    }
  }

  _loadKioskAndAutoStart() {
    // Chỉ auto-start khi kiosk đã được tạo và đang bật (enabled !== false).
    // Không tự sinh kiosk trên trang thường/điện thoại: tránh fetch/WebSocket
    // loopback → Chrome Local Network Access sẽ hỏi quyền mạng nội bộ.
    // Kiosk mới chỉ được tạo khi người dùng mở panel Remote/QR hoặc bấm Kết nối LAN.
    try {
      this.kiosk = this.kioskStore.read();
      if (this.kiosk) this._applyKioskDerived();
    } catch (e) {
      this.kiosk = null;
      this._lastError = e && e.message ? e.message : String(e);
    }
    if (!this.kiosk || this.kiosk.enabled === false) {
      this._updateUi();
      return;
    }
    this.ready = this.start().catch((e) => {
      this._lastError = e && e.message ? e.message : String(e);
      this._updateUi();
      return false;
    });
  }

  _applyKioskDerived() {
    if (!this.kiosk) {
      this.channelId = null;
      this.hostProof = null;
      return;
    }
    this.channelId = deriveChannelId(this.kiosk.kioskId, this.kiosk.pairSecret);
    this.hostProof = deriveHostProof(this.kiosk.kioskId, this.kiosk.hostMasterKey);
  }

  /** Auto-start nền: chạy song song LAN + Firestore, không chặn boot UI. */
  start() {
    if (this._startPromise) return this._startPromise;
    const run = (async () => {
      try {
        if (!this.kiosk) {
          this.kiosk = this.kioskStore.ensure();
        }
      } catch (e) {
        this._lastError = e && e.message ? e.message : String(e);
        return false;
      }
      this._applyKioskDerived();
      if (!this.kiosk || this.kiosk.enabled === false) {
        this._updateUi();
        return false;
      }
      this._started = true;
      this._startHeartbeat();
      const tasks = [];
      if (isWanOnline()) tasks.push(this._startFirestore());
      else this._setFirestoreOffline('Mất WAN');
      tasks.push(this._connectLanOnce());
      const settled = await Promise.allSettled(tasks);
      this._updateUi();
      return settled.some((r) => r.status === 'fulfilled' && r.value === true);
    })();
    this._startPromise = run.catch((e) => {
      this._lastError = e && e.message ? e.message : String(e);
      this._updateUi();
      return false;
    });
    return this._startPromise;
  }

  _isTransportOpen(tr) {
    try {
      return !!(tr && typeof tr.isOpen === 'function' && tr.isOpen());
    } catch (e) {
      return false;
    }
  }

  _uidFor(transport, kind) {
    if (kind === 'lan') return defaultUid(transport);
    if (this.uid) return this.uid;
    return defaultUid(transport);
  }

  async _resolveFirestoreUid(transport) {
    let uid = safeGetUid(transport);
    if (uid) return uid;
    if (typeof window !== 'undefined' && window.__remoteUid) return window.__remoteUid;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      uid = safeGetUid(transport);
      if (uid) return uid;
    }
    return null;
  }

  // ================================================================
  //  Network change
  // ================================================================
  _onNetworkChange() {
    if (!this._started || !this.kiosk || this.kiosk.enabled === false) {
      this._updateUi();
      return;
    }
    if (isWanOnline()) {
      if (!this._fsState.online && !this._fsConnecting) {
        this._restartFirestore();
      }
    } else {
      this._setFirestoreOffline('Mất WAN');
    }
    if (!this._lanState.online) {
      if (this._lanRetryTimer) {
        clearTimeout(this._lanRetryTimer);
        this._lanRetryTimer = null;
      }
      this._connectLanOnce();
    }
    this._updateUi();
  }

  // ================================================================
  //  Firestore transport
  // ================================================================
  _setFirestoreOffline(reason) {
    if (this._unsubs.fsCommands) {
      try { this._unsubs.fsCommands(); } catch (e) { /* ignore */ }
      this._unsubs.fsCommands = null;
    }
    this._fsState.online = false;
    this._fsState.connecting = false;
    this._fsState.status = 'offline';
    this._fsState.lastError = reason || null;
    this._updateUi();
  }

  _scheduleFirestoreRetry() {
    if (this._fsRetryTimer || !this._started || !this.kiosk || this.kiosk.enabled === false) return;
    const delay = this._fsRetryDelay;
    this._fsRetryDelay = Math.min(FS_RETRY_MAX_MS, this._fsRetryDelay * 2);
    this._fsRetryTimer = setTimeout(() => {
      this._fsRetryTimer = null;
      if (!this._started || !this.kiosk || this.kiosk.enabled === false) return;
      if (!isWanOnline()) return;
      this._startFirestore(true);
    }, delay);
  }

  _restartFirestore() {
    if (this._fsRetryTimer) {
      clearTimeout(this._fsRetryTimer);
      this._fsRetryTimer = null;
    }
    if (this._unsubs.fsCommands) {
      try { this._unsubs.fsCommands(); } catch (e) { /* ignore */ }
      this._unsubs.fsCommands = null;
    }
    this._fsState.online = false;
    this._fsState.connecting = false;
    this._fsRetryDelay = FS_RETRY_MIN_MS;
    return this._startFirestore(true);
  }

  async _startFirestore(force = false) {
    if (!this._started || !this.kiosk || this.kiosk.enabled === false) return false;
    if (!isWanOnline()) {
      this._setFirestoreOffline('Mất WAN');
      return false;
    }
    if (this._fsConnecting) return false;
    if (this._fsState.online && !force) return true;
    const tr = this.firestoreTransport;
    if (!tr || typeof tr.registerKiosk !== 'function' ||
        typeof tr.setChannel !== 'function') {
      this._setFirestoreOffline('Firestore chưa khả dụng');
      this._scheduleFirestoreRetry();
      return false;
    }

    this._fsConnecting = true;
    this._fsState.connecting = true;
    this._fsState.status = 'connecting';
    this._updateUi();
    try {
      const uid = await this._resolveFirestoreUid(tr);
      if (!uid) {
        this._setFirestoreOffline('Chưa sẵn sàng đăng nhập ẩn danh');
        this._scheduleFirestoreRetry();
        return false;
      }
      if (!isWanOnline()) {
        this._setFirestoreOffline('Mất WAN');
        return false;
      }
      this.uid = uid;
      const kioskId = this.kiosk.kioskId;
      const channelId = this.channelId;
      await withTimeout(
        Promise.resolve(tr.registerKiosk(kioskId, this._kioskDoc(tr, uid))),
        OP_TIMEOUT_MS, 'REMOTE_FS_REGISTER_TIMEOUT'
      );
      await withTimeout(
        Promise.resolve(tr.setChannel(kioskId, channelId, this._channelDoc(tr, uid))),
        OP_TIMEOUT_MS, 'REMOTE_FS_CHANNEL_TIMEOUT'
      );
      this._subscribeCommandsFor('firestore', tr, channelId);
      this._fsState.online = true;
      this._fsState.connecting = false;
      this._fsState.status = this.kiosk.revoked ? 'revoked' : 'online';
      this._fsState.lastError = null;
      this._fsRetryDelay = FS_RETRY_MIN_MS;
      this._updateUi();
      return true;
    } catch (e) {
      this._setFirestoreOffline(e && e.message ? e.message : 'FIRESTORE_ERROR');
      this._scheduleFirestoreRetry();
      return false;
    } finally {
      this._fsConnecting = false;
      this._fsState.connecting = false;
    }
  }

  // ================================================================
  //  LAN relay transport
  // ================================================================
  _bindLanState(tr) {
    if (this._unsubs.lanState) {
      try { this._unsubs.lanState(); } catch (e) { /* ignore */ }
      this._unsubs.lanState = null;
    }
    this._lanStateBoundFor = tr;
    if (tr && typeof tr.onStateChange === 'function') {
      try {
        this._unsubs.lanState = tr.onStateChange((state) => this._onLanState(state, tr));
      } catch (e) { /* ignore */ }
    }
  }

  _disposeOwnedLan() {
    if (this._unsubs.lanState) {
      try { this._unsubs.lanState(); } catch (e) { /* ignore */ }
      this._unsubs.lanState = null;
    }
    if (this._unsubs.lanCommands) {
      try { this._unsubs.lanCommands(); } catch (e) { /* ignore */ }
      this._unsubs.lanCommands = null;
    }
    if (this._ownsLanTransport && this.lanTransport) {
      try {
        if (typeof this.lanTransport.dispose === 'function') this.lanTransport.dispose();
      } catch (e) { /* ignore */ }
      this.lanTransport = null;
      this._lanStateBoundFor = null;
    }
  }

  _scheduleLanRetry() {
    if (this._lanRetryTimer || !this._started || !this.kiosk || this.kiosk.enabled === false) return;
    const delay = this._lanRetryDelay;
    this._lanRetryDelay = Math.min(LAN_RETRY_MAX_MS, this._lanRetryDelay * 2);
    this._lanRetryTimer = setTimeout(() => {
      this._lanRetryTimer = null;
      if (!this._started || !this.kiosk || this.kiosk.enabled === false) return;
      this._connectLanOnce();
    }, delay);
  }

  async _connectLanOnce() {
    if (!this._started || !this.kiosk || this.kiosk.enabled === false) return false;
    if (this._lanConnecting) return false;
    if (this._lanState.online && this._isTransportOpen(this.lanTransport)) return true;

    this._lanConnecting = true;
    this._lanState.connecting = true;
    this._lanState.status = 'connecting';
    this._updateUi();
    try {
      let tr = this.lanTransport;
      if (!tr) {
        if (this._injectedLanTransport) {
          tr = this._injectedLanTransport;
        } else {
          if (typeof WebSocket === 'undefined') throw new Error('LAN_WEBSOCKET_UNAVAILABLE');
          if (!isLanProbeExpected()) throw new Error('LAN_RELAY_ABSENT');
          const lanPort = lanRelayPort();
          const relayAlive = await probeLanRelay(lanPort);
          if (!relayAlive) throw new Error('LAN_RELAY_ABSENT');
          tr = createLanWebSocketTransport({
            host: LAN_RELAY_HOST,
            port: lanPort,
            role: 'host',
          });
        }
        this.lanTransport = tr;
      }
      if (this._lanStateBoundFor !== tr) this._bindLanState(tr);

      await withTimeout(
        Promise.resolve(tr.ready),
        LAN_PROBE_TIMEOUT_MS + 1500,
        'LAN_PROBE_TIMEOUT'
      );
      if (!this._isTransportOpen(tr)) throw new Error('LAN_NOT_OPEN');

      const kioskId = this.kiosk.kioskId;
      const channelId = this.channelId;
      const uid = this._uidFor(tr, 'lan');
      await withTimeout(
        Promise.resolve(tr.registerKiosk(kioskId, this._kioskDoc(tr, uid))),
        OP_TIMEOUT_MS, 'LAN_REGISTER_TIMEOUT'
      );
      await withTimeout(
        Promise.resolve(tr.setChannel(kioskId, channelId, this._channelDoc(tr, uid))),
        OP_TIMEOUT_MS, 'LAN_CHANNEL_TIMEOUT'
      );
      this._subscribeCommandsFor('lan', tr, channelId);
      this._refreshLanUrls(tr);

      this._lanState.online = true;
      this._lanState.registered = true;
      this._lanState.linkOpen = true;
      this._lanState.connecting = false;
      this._lanState.status = 'online';
      this._lanState.lastError = null;
      this._lanRetryDelay = LAN_RETRY_MIN_MS;
      if (this._lanRetryTimer) {
        clearTimeout(this._lanRetryTimer);
        this._lanRetryTimer = null;
      }
      this._publishLanStatus();
      this._updateUi();
      return true;
    } catch (e) {
      this._lanState.online = false;
      this._lanState.registered = false;
      this._lanState.connecting = false;
      this._lanState.linkOpen = this._isTransportOpen(this.lanTransport);
      this._lanState.status = 'offline';
      this._lanState.lastError = e && e.message ? e.message : 'LAN_ERROR';
      this._disposeOwnedLan();
      this._publishLanStatus();
      this._updateUi();
      this._scheduleLanRetry();
      return false;
    } finally {
      this._lanConnecting = false;
      this._lanState.connecting = false;
      this._updateUi();
    }
  }

  _onLanState(state, tr) {
    if (this.lanTransport && tr !== this.lanTransport) return;
    if (state === 'closed') {
      this._lanState.linkOpen = false;
      this._lanState.online = false;
      this._lanState.registered = false;
      this._lanState.status = 'offline';
      // Chủ động đóng transport cũ để tự kiểm soát backoff 5s→30s (không để
      // transport tự reconnect dày 1.2s khi relay tắt kéo dài).
      if (this._ownsLanTransport) this._disposeOwnedLan();
      this._publishLanStatus();
      this._updateUi();
      this._scheduleLanRetry();
      return;
    }
    if (state === 'open') {
      this._lanState.linkOpen = true;
      this._refreshLanUrls(tr);
      if (this._lanState.registered && this._started && this.kiosk && !this.kiosk.revoked) {
        this._resyncLanSession(tr).catch(() => {});
      }
      this._updateUi();
    }
  }

  async _resyncLanSession(tr) {
    try {
      const kioskId = this.kiosk.kioskId;
      const channelId = this.channelId;
      const uid = this._uidFor(tr, 'lan');
      await withTimeout(
        Promise.resolve(tr.registerKiosk(kioskId, this._kioskDoc(tr, uid))),
        OP_TIMEOUT_MS, 'LAN_REGISTER_TIMEOUT'
      );
      await withTimeout(
        Promise.resolve(tr.setChannel(kioskId, channelId, this._channelDoc(tr, uid))),
        OP_TIMEOUT_MS, 'LAN_CHANNEL_TIMEOUT'
      );
      this._lanState.online = true;
      this._lanState.linkOpen = true;
      this._lanState.status = 'online';
      this._lanState.lastError = null;
      this._lanRetryDelay = LAN_RETRY_MIN_MS;
      this._refreshLanUrls(tr);
      this._publishLanStatus();
      this._updateUi();
    } catch (e) {
      this._lanState.online = false;
      this._lanState.status = 'offline';
      this._lanState.lastError = e && e.message ? e.message : 'LAN_RESYNC_ERROR';
      this._publishLanStatus();
      this._updateUi();
      this._scheduleLanRetry();
    }
  }

  _refreshLanUrls(tr) {
    try {
      const urls = tr && typeof tr.getLanUrls === 'function' ? tr.getLanUrls() : [];
      this._lanState.lanUrls = Array.isArray(urls) ? urls.slice() : [];
      this._lanState.lanBaseUrl = this._lanState.lanUrls[0] || '';
    } catch (e) {
      this._lanState.lanUrls = [];
      this._lanState.lanBaseUrl = '';
    }
  }

  _publishLanStatus() {
    if (typeof window === 'undefined' || !window.NetworkMonitor ||
        typeof window.NetworkMonitor.setLanStatus !== 'function') return;
    try {
      window.NetworkMonitor.setLanStatus(this._started ? !!this._lanState.online : null);
    } catch (e) { /* ignore */ }
  }

  // ================================================================
  //  Tài liệu kiosk / channel
  // ================================================================
  _kioskDoc(tr, uid) {
    const now = Date.now();
    const k = this.kiosk;
    return {
      hostUid: uid,
      hostProof: this.hostProof,
      activeChannelId: this.channelId,
      revoked: !!k.revoked,
      keyVersion: k.keyVersion,
      updatedAt: nowTs(tr, now),
    };
  }

  _currentMirrorForPublish() {
    if (this._lastMirror) return this._lastMirror;
    try {
      const mirror = this._composeMirror(undefined, false);
      this._lastMirror = mirror;
      return mirror;
    } catch (e) {
      return emptyMirror();
    }
  }

  _channelDoc(tr, uid) {
    const now = Date.now();
    const revoked = !!(this.kiosk && this.kiosk.revoked);
    return {
      hostUid: uid,
      status: revoked ? 'revoked' : 'online',
      hostHeartbeatAt: nowTs(tr, now),
      hostUpdatedAt: nowTs(tr, now),
      lastAckSeq: this._lastProcessedSeq,
      lastResult: this._lastResult,
      mirror: revoked ? null : this._currentMirrorForPublish(),
    };
  }

  _writeTargets() {
    const targets = [];
    const fs = this.firestoreTransport;
    if (fs && (this._fsState.online || isWanOnline())) {
      targets.push({ kind: 'firestore', tr: fs });
    }
    const lan = this.lanTransport;
    if (lan && (this._lanState.online || this._isTransportOpen(lan))) {
      targets.push({ kind: 'lan', tr: lan });
    }
    return targets;
  }

  _cmdUnsubKey(kind) {
    return kind === 'lan' ? 'lanCommands' : 'fsCommands';
  }

  _subscribeCommandsFor(kind, tr, channelId) {
    const key = this._cmdUnsubKey(kind);
    const old = this._unsubs[key];
    if (old) {
      try { old(); } catch (e) { /* ignore */ }
      this._unsubs[key] = null;
    }
    if (!tr || typeof tr.onCommands !== 'function' || !this.kiosk) return null;
    const kioskId = this.kiosk.kioskId;
    try {
      const unsub = tr.onCommands(
        kioskId,
        channelId,
        (cmds) => {
          if (channelId !== this.channelId) return;
          this._handleCommands(cmds || [], tr, channelId);
        },
        (err) => this._onCommandsError(kind, tr, err, channelId)
      );
      this._unsubs[key] = typeof unsub === 'function' ? unsub : null;
      return unsub;
    } catch (e) {
      this._unsubs[key] = null;
      return null;
    }
  }

  _onCommandsError(kind, tr, error, channelId) {
    if (channelId !== this.channelId) return;
    if (this.kiosk && this.kiosk.revoked) return;
    if (kind === 'firestore') {
      if (!isWanOnline()) return;
      this._setFirestoreOffline(error && error.message ? error.message : 'FIRESTORE_COMMAND_ERROR');
      this._scheduleFirestoreRetry();
    }
  }

  // ================================================================
  //  Panel quản trị (2 link cố định + QR + copy + thu hồi/đổi khoá)
  // ================================================================
  async openPanel() {
    if (!this.kiosk) {
      try {
        const existing = this.kioskStore.read();
        if (existing) {
          this.kiosk = existing;
          this._applyKioskDerived();
        }
      } catch (e) { /* ignore */ }
    }
    // Offline + chưa có kiosk bật: báo ngay, không tạo kiosk/không dò LAN.
    if (!isWanOnline() && (!this.kiosk || this.kiosk.enabled === false)) {
      this._toast(
        'Remote điện thoại qua Internet tạm không khả dụng khi mất mạng. ' +
        'Không thấy relay LAN trên máy chính — hãy điều khiển trực tiếp bằng bàn phím/chuột/màn cảm ứng.',
        'warning'
      );
      this._updateBadge();
      return this;
    }
    if (!this.kiosk) {
      try {
        this.kiosk = this.kioskStore.ensure();
        this._applyKioskDerived();
      } catch (e) { /* ignore */ }
    }
    if (this.kiosk && this.kiosk.enabled !== false && !this._started && !this._startPromise) {
      this.ready = this.start().catch(() => false);
    }
    this._renderPanel();
    return this;
  }

  /**
   * Người dùng chủ động bấm "Kết nối LAN": bật kiosk nếu cần rồi dò relay
   * loopback NGAY. Trước đó trang thường chỉ dò LAN khi kiosk đang enabled.
   */
  async connectLan() {
    if (!this.kiosk) {
      try {
        this.kiosk = this.kioskStore.ensure();
      } catch (e) {
        this._updateUi();
        return false;
      }
      this._applyKioskDerived();
    }
    if (!this.kiosk) return false;
    if (this.kiosk.enabled === false) {
      try {
        this.kiosk = this.kioskStore.setEnabled(true);
        this._applyKioskDerived();
      } catch (e) { /* vẫn thử kết nối */ }
    }
    if (!this._started) {
      this._started = true;
      this._startHeartbeat();
    }
    if (this._lanRetryTimer) {
      clearTimeout(this._lanRetryTimer);
      this._lanRetryTimer = null;
    }
    this._lanRetryDelay = LAN_RETRY_MIN_MS;
    const ok = await this._connectLanOnce();
    this._updateUi();
    return ok;
  }

  closePanel() {
    if (typeof document === 'undefined') return;
    const overlay = document.getElementById(PANEL_ID);
    if (overlay) overlay.remove();
  }

  _ensurePanel() {
    if (typeof document === 'undefined' || !document.body) return null;
    let overlay = document.getElementById(PANEL_ID);
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = PANEL_ID;
    overlay.className = 'remote-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:var(--z-workspace-fs);display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.62);backdrop-filter:blur(2px);';
    document.body.appendChild(overlay);
    return overlay;
  }

  _links() {
    const k = this.kiosk;
    if (!k) return { lanUrl: '', firestoreUrl: '' };
    const lanBase = this._lanState.lanBaseUrl;
    return {
      lanUrl: lanBase ? buildKioskLanRemoteUrl(lanBase, k.kioskId, k.pairSecret) : '',
      firestoreUrl: buildKioskRemoteUrl(this.origin, k.kioskId, k.pairSecret),
    };
  }

  _panelStatusText() {
    const k = this.kiosk;
    if (!k) return { text: 'Remote chưa sẵn sàng', color: '#f87171' };
    if (k.enabled === false) return { text: 'Remote đang tắt', color: '#94a3b8' };
    if (k.revoked) return { text: 'Remote đã thu hồi — điện thoại bị khoá', color: '#f87171' };
    if (this._lanState.online && this._fsState.online) {
      return { text: 'Đang hoạt động — LAN + Internet song song', color: '#4ade80' };
    }
    if (this._lanState.online) {
      return { text: 'Đang hoạt động — kênh LAN nội bộ', color: '#4ade80' };
    }
    if (this._fsState.online) {
      return { text: 'Đang hoạt động — kênh Internet (Firestore)', color: '#4ade80' };
    }
    if (this._lanState.connecting || this._fsState.connecting || this._started) {
      return { text: 'Đang dò kết nối LAN / Internet…', color: '#fbbf24' };
    }
    return { text: 'Chưa kết nối', color: '#94a3b8' };
  }

  _lanStatusText() {
    if (this._lanState.online) return `Online · ${this._lanState.lanBaseUrl || 'LAN'}`;
    if (this._lanState.connecting) return 'Đang dò relay LAN…';
    return 'Offline — chưa thấy relay LAN trên máy chính';
  }

  _firestoreStatusText() {
    if (this._fsState.online) return 'Online · Firestore';
    if (this._fsState.connecting) return 'Đang kết nối Firestore…';
    if (!isWanOnline()) return 'Offline — mất kết nối Internet (WAN)';
    return 'Offline — chưa đồng bộ Firestore';
  }

  _renderPanel() {
    if (typeof document === 'undefined' || !document.body) return;
    const overlay = this._ensurePanel();
    if (!overlay) return;
    const k = this.kiosk;
    if (!k) {
      overlay.innerHTML = `
        <div role="dialog" aria-modal="true" aria-label="Remote" style="width:min(520px,calc(100vw - 28px));background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:16px;padding:20px;">
          <h2 style="margin:0 0 10px;font-size:18px;color:#fff;">📱 Remote điện thoại</h2>
          <p style="margin:0 0 14px;color:#fbbf24;">Chưa khởi tạo được định danh Kiosk.</p>
          <button type="button" id="remote-close-btn" style="min-width:44px;min-height:44px;border:1px solid #475569;background:transparent;color:#cbd5e1;border-radius:10px;font-size:15px;cursor:pointer;width:100%;">Đóng</button>
        </div>`;
      overlay.querySelector('#remote-close-btn')?.addEventListener('click', () => this.closePanel());
      return;
    }

    const rev = !!k.revoked;
    const lanOn = !!this._lanState.online;
    const fsOn = !!this._fsState.online;
    const { lanUrl, firestoreUrl } = this._links();
    const status = this._panelStatusText();
    const lanBase = this._lanState.lanBaseUrl;

    overlay.dataset.mode = 'dual';
    overlay.dataset.revoked = rev ? 'true' : 'false';
    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" aria-label="Remote QR và quản trị khoá" style="width:min(560px,calc(100vw - 28px));max-height:calc(100vh - 28px);overflow:auto;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:16px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,0.6);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px;">
          <h2 style="margin:0;font-size:19px;color:#fff;">📱 Remote điện thoại (LAN + Internet)</h2>
          <button type="button" id="remote-close-btn" aria-label="Đóng" style="min-width:44px;min-height:44px;border:1px solid #475569;background:transparent;color:#cbd5e1;border-radius:10px;font-size:20px;cursor:pointer;">×</button>
        </div>
        <p id="remote-panel-status" data-test="remote-panel-status" data-mode="dual" data-status="${rev ? 'revoked' : (lanOn || fsOn ? 'online' : 'connecting')}" style="margin:6px 0 6px;font-size:14px;color:${status.color};font-weight:700;">${escapeHtml(status.text)}</p>
        <p id="remote-key-version" data-test="remote-key-version" style="margin:0 0 14px;font-size:12px;color:#94a3b8;">Kiosk <code>${escapeHtml(k.kioskId)}</code> · Phiên bản khoá <strong>v${Number(k.keyVersion) || 1}</strong> · Kênh <code style="word-break:break-all;">${escapeHtml(this.channelId || '')}</code></p>

        <section data-channel="lan" style="border:1px solid #1e293b;border-radius:12px;padding:12px;margin-bottom:12px;background:#111c33;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
            <strong style="font-size:14px;color:#e2e8f0;">LAN nội bộ (relay B9)</strong>
            <span id="remote-lan-status" data-test="remote-lan-status" style="font-size:11px;font-weight:700;color:${lanOn ? '#4ade80' : '#fbbf24'};">${escapeHtml(this._lanStatusText())}</span>
          </div>
          <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap;">
            <div id="remote-lan-qr-svg" data-test="remote-lan-qr-svg" style="display:flex;justify-content:center;background:#fff;border-radius:10px;padding:8px;min-width:120px;min-height:120px;align-items:center;color:#334155;font-size:11px;"></div>
            <div style="flex:1 1 220px;min-width:0;">
              <div id="remote-lan-url" data-test="remote-lan-url" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;word-break:break-all;color:#94a3b8;background:#0b1220;border:1px solid #1e293b;border-radius:8px;padding:8px 10px;margin-bottom:8px;">${lanUrl ? escapeHtml(lanUrl) : (lanBase ? 'Đang tạo link LAN…' : 'Chưa có địa chỉ LAN — relay LAN chưa chạy')}</div>
              <button type="button" id="remote-lan-connect" data-test="remote-lan-connect" style="min-height:44px;width:100%;border:1px solid #0ea5e9;border-radius:9px;background:#0c4a6e;color:#e0f2fe;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:8px;">🔌 Kết nối LAN</button>
              <button type="button" id="remote-copy-lan" data-test="remote-copy-lan" ${lanUrl ? '' : 'disabled'} style="min-height:44px;width:100%;border:1px solid ${lanUrl ? '#3b82f6' : '#334155'};border-radius:9px;background:${lanUrl ? '#1d4ed8' : '#1e293b'};color:${lanUrl ? '#fff' : '#64748b'};font-weight:700;font-size:14px;cursor:${lanUrl ? 'pointer' : 'not-allowed'};">📋 Sao chép link LAN</button>
            </div>
          </div>
        </section>

        <section data-channel="firestore" style="border:1px solid #1e293b;border-radius:12px;padding:12px;margin-bottom:14px;background:#111c33;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
            <strong style="font-size:14px;color:#e2e8f0;">Internet (Firestore)</strong>
            <span id="remote-firestore-status" data-test="remote-firestore-status" style="font-size:11px;font-weight:700;color:${fsOn ? '#4ade80' : '#fbbf24'};">${escapeHtml(this._firestoreStatusText())}</span>
          </div>
          <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap;">
            <div id="remote-firestore-qr-svg" data-test="remote-firestore-qr-svg" style="display:flex;justify-content:center;background:#fff;border-radius:10px;padding:8px;min-width:120px;min-height:120px;align-items:center;color:#334155;font-size:11px;"></div>
            <div style="flex:1 1 220px;min-width:0;">
              <div id="remote-firestore-url" data-test="remote-firestore-url" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;word-break:break-all;color:#94a3b8;background:#0b1220;border:1px solid #1e293b;border-radius:8px;padding:8px 10px;margin-bottom:8px;">${escapeHtml(firestoreUrl)}</div>
              <button type="button" id="remote-copy-firestore" data-test="remote-copy-firestore" style="min-height:44px;width:100%;border:1px solid #3b82f6;border-radius:9px;background:#1d4ed8;color:#fff;font-weight:700;font-size:14px;cursor:pointer;">📋 Sao chép link Internet</button>
            </div>
          </div>
        </section>

        <div style="display:flex;flex-wrap:wrap;gap:10px;">
          <button type="button" id="remote-revoke-btn" data-test="remote-revoke" style="flex:1 1 160px;min-height:48px;border:none;border-radius:10px;background:${rev ? '#15803d' : '#b91c1c'};color:#fff;font-weight:700;font-size:15px;cursor:pointer;">${rev ? 'Bật lại Remote' : 'Thu hồi Remote'}</button>
          <button type="button" id="remote-rotate-btn" data-test="remote-rotate" style="flex:1 1 180px;min-height:48px;border:1px solid #f59e0b;border-radius:10px;background:#78350f;color:#fde68a;font-weight:700;font-size:15px;cursor:pointer;">🔑 Đổi khoá bí mật mới</button>
        </div>
        <p style="margin:14px 0 0;font-size:12px;color:#64748b;line-height:1.5;">Link cố định chỉ chứa <code>#kiosk=...&amp;k=...</code> trong phần <code>#</code> (không query, không PHI). F5 màn chính không đổi khoá. Thu hồi khoá điện thoại ngay; Đổi khoá làm chết link cũ và tạo link mới.</p>
      </div>`;

    this._renderQr(overlay.querySelector('#remote-lan-qr-svg'), lanUrl, lanBase ? 'Đang tạo QR…' : 'Relay LAN offline');
    this._renderQr(overlay.querySelector('#remote-firestore-qr-svg'), firestoreUrl, 'Đang tạo QR…');

    const closeBtn = overlay.querySelector('#remote-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => this.closePanel());
    overlay.onclick = (e) => { if (e.target === overlay) this.closePanel(); };

    const connectLanBtn = overlay.querySelector('#remote-lan-connect');
    if (connectLanBtn) connectLanBtn.addEventListener('click', () => {
      this.connectLan().catch(() => {});
    });
    const copyLan = overlay.querySelector('#remote-copy-lan');
    if (copyLan) copyLan.addEventListener('click', () => this._copyLink(lanUrl, 'link LAN'));
    const copyFs = overlay.querySelector('#remote-copy-firestore');
    if (copyFs) copyFs.addEventListener('click', () => this._copyLink(firestoreUrl, 'link Internet'));

    const revokeBtn = overlay.querySelector('#remote-revoke-btn');
    if (revokeBtn) revokeBtn.addEventListener('click', () => {
      if (this.kiosk && this.kiosk.revoked) this.reEnable();
      else this.revoke();
    });
    const rotateBtn = overlay.querySelector('#remote-rotate-btn');
    if (rotateBtn) rotateBtn.addEventListener('click', () => this._confirmRotate());
    this._updateBadge();
  }

  _renderQr(container, url, fallbackText) {
    if (!container) return;
    if (!url) {
      container.textContent = fallbackText || 'Chưa có link';
      return;
    }
    try {
      const factory = (typeof window !== 'undefined') ? window.qrcode : null;
      if (typeof factory === 'function') {
        const qr = factory(0, 'M');
        qr.addData(url);
        qr.make();
        container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        const svg = container.querySelector('svg');
        if (svg) {
          svg.style.width = '100%';
          svg.style.maxWidth = '190px';
          svg.style.height = 'auto';
        }
      } else {
        container.textContent = url;
      }
    } catch (e) {
      container.textContent = url;
    }
  }

  _copyLink(url, label) {
    if (!url) {
      this._toast(`Chưa có ${label} để sao chép.`, 'warning');
      return;
    }
    const done = () => this._toast(`Đã sao chép ${label}.`, 'success');
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard &&
          typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(url).then(done).catch(() => this._fallbackCopy(url, label));
        return;
      }
    } catch (e) { /* fallback bên dưới */ }
    this._fallbackCopy(url, label);
  }

  _fallbackCopy(url, label) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      this._toast(`Đã sao chép ${label}.`, 'success');
    } catch (e) {
      this._toast(`Không sao chép được ${label}.`, 'warning');
    }
  }

  _confirmRotate() {
    const message = 'Đổi khoá bí mật mới?\nToàn bộ điện thoại đang kết nối bằng link cũ sẽ bị khoá ngay. ' +
      'Bạn cần quét QR/link mới trên màn chính.';
    const run = () => { this.rotateKeySecret().catch(() => {}); };
    if (typeof window !== 'undefined' && typeof window.showGlobalConfirm === 'function') {
      let decided = false;
      try {
        const ret = window.showGlobalConfirm(message, {
          title: 'Đổi khoá Remote?',
          confirmText: 'Đổi khoá',
          cancelText: 'Huỷ',
          type: 'warning',
          onConfirm: () => {
            decided = true;
            run();
          },
          onCancel: () => { decided = true; },
        });
        if (ret && typeof ret.then === 'function') {
          ret.then((ok) => { if (!decided && ok) run(); }, () => {});
        }
      } catch (e) {
        run();
      }
      return;
    }
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm(message)) return;
    }
    run();
  }

  // ================================================================
  //  Quản trị khoá: Thu hồi / Bật lại / Đổi khoá
  // ================================================================
  async revoke() {
    if (!this.kiosk) {
      try { this.kiosk = this.kioskStore.ensure(); } catch (e) { /* ignore */ }
    }
    if (!this.kiosk) return false;
    try {
      this.kiosk = this.kioskStore.setRevoked(true);
      this._applyKioskDerived();
    } catch (e) { /* vẫn tiếp tục đồng bộ nếu có */ }
    this._fsState.status = 'revoked';
    this._lanState.status = 'revoked';
    this._updateUi();

    const kioskId = this.kiosk.kioskId;
    const channelId = this.channelId;
    const targets = this._writeTargets();
    await Promise.allSettled(targets.map(async ({ kind, tr }) => {
      const now = Date.now();
      await this._updateChannelOn(kind, tr, channelId, {
        status: 'revoked',
        mirror: null,
        hostUpdatedAt: nowTs(tr, now),
        hostHeartbeatAt: nowTs(tr, now),
      });
      await this._clearCommandsOn(kind, tr, channelId);
      await this._updateKioskOn(kind, tr, {
        revoked: true,
        activeChannelId: channelId,
        updatedAt: nowTs(tr, now),
      });
    }));
    this._updateUi();
    this._toast('Đã thu hồi Remote — điện thoại sẽ bị khoá ngay.', 'warning');
    return true;
  }

  async reEnable() {
    if (!this.kiosk) {
      try { this.kiosk = this.kioskStore.ensure(); } catch (e) { /* ignore */ }
    }
    if (!this.kiosk) return false;
    try {
      this.kiosk = this.kioskStore.setRevoked(false);
      this._applyKioskDerived();
    } catch (e) { /* ignore */ }
    this._fsState.status = this._fsState.online ? 'online' : this._fsState.status;
    this._lanState.status = this._lanState.online ? 'online' : this._lanState.status;
    this._updateUi();

    const kioskId = this.kiosk.kioskId;
    const channelId = this.channelId;
    const targets = this._writeTargets();
    await Promise.allSettled(targets.map(async ({ kind, tr }) => {
      const now = Date.now();
      const uid = this._uidFor(tr, kind);
      await this._updateKioskOn(kind, tr, {
        revoked: false,
        activeChannelId: channelId,
        keyVersion: this.kiosk.keyVersion,
        updatedAt: nowTs(tr, now),
      });
      await this._setChannelOn(kind, tr, channelId, this._channelDoc(tr, uid));
      this._subscribeCommandsFor(kind, tr, channelId);
    }));
    this.publishMirror(undefined, { force: true });
    this._updateUi();
    this._toast('Đã bật lại Remote.', 'success');
    return true;
  }

  /** Alias rõ nghĩa. */
  async unrevoke() { return this.reEnable(); }

  async rotateKeySecret() {
    if (!this.kiosk) {
      try { this.kiosk = this.kioskStore.ensure(); } catch (e) { /* ignore */ }
    }
    if (!this.kiosk) return false;
    const oldKiosk = this.kiosk;
    const oldChannelId = this.channelId || deriveChannelId(oldKiosk.kioskId, oldKiosk.pairSecret);
    try {
      this.kiosk = this.kioskStore.rotateSecret();
      this._applyKioskDerived();
    } catch (e) {
      return false;
    }
    const newChannelId = this.channelId;
    const kioskId = this.kiosk.kioskId;
    this._updateUi();

    const targets = this._writeTargets();
    await Promise.allSettled(targets.map(async ({ kind, tr }) => {
      const now = Date.now();
      const uid = this._uidFor(tr, kind);
      // 1) Đóng kênh cũ
      await this._updateChannelOn(kind, tr, oldChannelId, {
        status: 'revoked',
        mirror: null,
        hostUpdatedAt: nowTs(tr, now),
        hostHeartbeatAt: nowTs(tr, now),
      });
      await this._clearCommandsOn(kind, tr, oldChannelId);
      // 2) Cập nhật kiosk trỏ kênh mới + keyVersion tăng
      await this._updateKioskOn(kind, tr, {
        activeChannelId: newChannelId,
        revoked: false,
        keyVersion: this.kiosk.keyVersion,
        updatedAt: nowTs(tr, now),
      });
      // 3) Mở kênh mới với mirror hiện tại
      await this._setChannelOn(kind, tr, newChannelId, this._channelDoc(tr, uid));
      // 4) Nghe lệnh trên kênh mới
      this._subscribeCommandsFor(kind, tr, newChannelId);
    }));
    this.publishMirror(undefined, { force: true });
    this._updateUi();
    this._toast(`Đã đổi khoá bí mật (v${this.kiosk.keyVersion}) — link cũ đã chết.`, 'success');
    return true;
  }

  async rotateSecret() { return this.rotateKeySecret(); }
  async rotateKey() { return this.rotateKeySecret(); }
  async rotateRoom() { return this.rotateKeySecret(); }

  // ================================================================
  //  Ghi transport helpers
  // ================================================================
  async _updateChannelOn(kind, tr, channelId, patch) {
    if (!tr || !channelId || typeof tr.updateChannel !== 'function') return false;
    try {
      await withTimeout(
        Promise.resolve(tr.updateChannel(this.kiosk.kioskId, channelId, patch)),
        OP_TIMEOUT_MS, 'REMOTE_CHANNEL_UPDATE_TIMEOUT'
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  async _setChannelOn(kind, tr, channelId, data) {
    if (!tr || !channelId || typeof tr.setChannel !== 'function') return false;
    try {
      await withTimeout(
        Promise.resolve(tr.setChannel(this.kiosk.kioskId, channelId, data)),
        OP_TIMEOUT_MS, 'REMOTE_CHANNEL_SET_TIMEOUT'
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  async _updateKioskOn(kind, tr, patch) {
    if (!tr || typeof tr.updateKiosk !== 'function' || !this.kiosk) return false;
    try {
      await withTimeout(
        Promise.resolve(tr.updateKiosk(this.kiosk.kioskId, patch)),
        OP_TIMEOUT_MS, 'REMOTE_KIOSK_UPDATE_TIMEOUT'
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  async _clearCommandsOn(kind, tr, channelId) {
    if (!tr || typeof tr.clearCommands !== 'function' || !this.kiosk) return false;
    try {
      await withTimeout(
        Promise.resolve(tr.clearCommands(this.kiosk.kioskId, channelId)),
        OP_TIMEOUT_MS, 'REMOTE_CLEAR_COMMANDS_TIMEOUT'
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  async _deleteCommand(cmdId, transport, channelId) {
    if (!cmdId || !this.kiosk) return;
    const targets = transport
      ? [{ kind: 'one', tr: transport }]
      : this._writeTargets();
    const targetChannel = channelId || this.channelId;
    await Promise.allSettled(targets.map(async ({ tr }) => {
      if (!tr || typeof tr.deleteCommand !== 'function') return;
      try {
        await withTimeout(
          Promise.resolve(tr.deleteCommand(this.kiosk.kioskId, targetChannel, cmdId)),
          2500, 'REMOTE_DELETE_COMMAND_TIMEOUT'
        );
      } catch (e) { /* best-effort */ }
    }));
  }

  // ================================================================
  //  Xử lý lệnh
  // ================================================================
  async _handleCommands(cmds, transport, channelId) {
    if (!this.kiosk || this.kiosk.revoked) return;
    if (channelId && channelId !== this.channelId) return;
    const list = [...cmds].sort((a, b) => (Number(a && a.seq) || 0) - (Number(b && b.seq) || 0));
    for (const cmd of list) {
      if (!cmd || !cmd.id) continue;
      if (this._processedIds.has(cmd.id)) continue;
      this._processedIds.add(cmd.id);
      while (this._processedIds.size > DEDUP_CMD_LIMIT) {
        const oldest = this._processedIds.values().next().value;
        if (oldest === undefined) break;
        this._processedIds.delete(oldest);
      }

      const sender = String(cmd.senderUid || 'unknown');
      const seq = Number(cmd.seq) || 0;
      const lastSeq = this._processedBySender.get(sender) || 0;
      const created = toMillis(cmd.createdAt);
      const tooOld = created > 0 && (Date.now() - created > COMMAND_MAX_AGE_MS);
      if (seq <= lastSeq || tooOld) {
        await this._deleteCommand(cmd.id, transport, channelId);
        continue;
      }

      if (!COMMAND_WHITELIST.includes(cmd.type)) {
        this._processedBySender.set(sender, Math.max(lastSeq, seq));
        this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
        this._lastResult = { seq, ok: false, message: 'Lệnh không hợp lệ' };
        await this._deleteCommand(cmd.id, transport, channelId);
        continue;
      }

      // Đánh dấu seq trước khi await để 2 transport/2 lần giao đồng thời không xử lý kép.
      this._processedBySender.set(sender, Math.max(lastSeq, seq));

      if (cmd.type === REMOTE_COMMANDS.DISCONNECT) {
        this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
        this._lastResult = { seq, ok: true, message: 'Điện thoại đã ngắt' };
        await this._deleteCommand(cmd.id, transport, channelId);
        this.publishMirror(undefined, { force: true });
        continue;
      }

      this._lastCommandAt = Date.now();
      let result;
      try {
        result = await Promise.resolve(this._executeCommand(cmd));
      } catch (e) {
        result = { ok: false, message: 'Không thực hiện được' };
      }
      if (!result) result = { ok: false, message: 'Không thực hiện được' };
      this._lastProcessedSeq = Math.max(this._lastProcessedSeq, seq);
      this._lastResult = {
        seq,
        ok: !!result.ok,
        message: result.message || (result.ok ? 'Đã thực hiện' : 'Không thực hiện được'),
      };
      await this._deleteCommand(cmd.id, transport, channelId);
      if (result.wait && typeof result.wait.then === 'function') {
        try { await result.wait; } catch (e) { /* render lỗi: vẫn publish trạng thái hiện có */ }
      }
      this.publishMirror(undefined, { force: true });
    }
  }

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
      return { workspace, testId: game && game.testId ? game.testId : null, module: game || null };
    }
    const testId = this.getTestId ? this.getTestId() : null;
    const module = this.getModule ? this.getModule(testId) : null;
    return { workspace, testId, module };
  }

  _hasBlockingModal() {
    if (typeof document === 'undefined') return false;
    const sel = '.exam-modal, .modal-optimized, .global-dialog-overlay, .cc-modal-overlay, ' +
      '.calib-modal-overlay, .okn-warning-overlay, .vt-dialog-overlay, .custom-modal, #global-result-modal';
    try {
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        if (!el || el.hidden) continue;
        if (el.id === PANEL_ID) continue;
        if (typeof el.closest === 'function' && el.closest('.remote-modal-overlay')) continue;
        if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) continue;
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  _getActiveAdapter(testId) {
    try {
      if (typeof this.getActiveAdapter === 'function') return this.getActiveAdapter(testId) || null;
    } catch (e) { /* ignore */ }
    return null;
  }

  _normalizeResult(res) {
    if (res == null) return { ok: false, message: 'Không thực hiện được' };
    if (typeof res === 'boolean') {
      return { ok: res, message: res ? 'Đã thực hiện' : 'Không thực hiện được' };
    }
    return {
      ok: !!res.ok,
      message: res.message || (res.ok ? 'Đã thực hiện' : 'Không thực hiện được'),
    };
  }

  _callAdapterCommand(adapter, mod, remoteCmd, testId) {
    if (!adapter) return null;
    try {
      let res;
      if (typeof adapter.handleCommand === 'function') {
        res = adapter.handleCommand(mod, remoteCmd);
      } else if (typeof adapter.handleRemoteCommand === 'function') {
        res = adapter.handleRemoteCommand(mod, remoteCmd);
      } else if (typeof adapter.execute === 'function') {
        res = adapter.execute(mod, remoteCmd, testId);
      } else {
        return null;
      }
      return this._normalizeResult(res);
    } catch (e) {
      return { ok: false, message: 'Không thực hiện được' };
    }
  }

  _injectNav(cmd) {
    const input = this.input;
    if (!input || typeof input.inject !== 'function') {
      return { ok: false, message: 'UniversalInput chưa sẵn sàng' };
    }
    if (input.isSuspended) {
      return { ok: false, message: 'Màn chính đang tạm dừng nhận lệnh' };
    }
    const ok = input.inject(cmd.type, { source: 'phone-remote', seq: cmd.seq });
    return { ok, message: ok ? 'Đã chuyển bước' : 'Không thực hiện được' };
  }

  _executeSelectTest(cmd) {
    const payload = (cmd && cmd.payload) || {};
    const testId = String(payload.testId || '').trim();
    if (!testId || !isValidRemoteTestId(testId)) {
      return { ok: false, message: 'Bài không có trong danh mục 27 bài' };
    }
    if (typeof this.selectTest !== 'function') {
      return { ok: false, message: 'Chọn bài trên màn chính chưa sẵn sàng' };
    }
    try {
      const res = this.selectTest(testId);
      if (res && typeof res.then === 'function') {
        return res.then((r) => this._normalizeResult(r));
      }
      return this._normalizeResult(res);
    } catch (e) {
      return { ok: false, message: 'Không mở được bài test' };
    }
  }

  _executeCommand(cmd) {
    let result;
    try {
      result = this._executeCommandNow(cmd);
    } catch (e) {
      result = { ok: false, message: 'Không thực hiện được' };
    }
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).then((r) => {
        const rr = this._normalizeResult(r);
        rr.wait = this._moduleRenderWait();
        return rr;
      }, () => ({ ok: false, message: 'Không thực hiện được', wait: null }));
    }
    const rr = this._normalizeResult(result);
    rr.wait = this._moduleRenderWait();
    return rr;
  }

  _executeCommandNow(cmd) {
    if (!cmd || !cmd.type) return { ok: false, message: 'Lệnh không hợp lệ' };
    if (this._hasBlockingModal()) {
      return { ok: false, message: 'Màn chính đang mở hộp thoại — hãy đóng trên màn chính' };
    }
    if (cmd.type === REMOTE_COMMANDS.SELECT_TEST) {
      return this._executeSelectTest(cmd);
    }

    const active = this._resolveActiveModule();
    const testId = active.testId;
    const mod = active.module;
    const adapter = this._getActiveAdapter(testId);
    const remoteCmd = { type: cmd.type, payload: cmd.payload || {}, seq: cmd.seq };

    if (active.workspace === 'therapeutic') {
      if (NAV_COMMANDS.includes(cmd.type)) return this._injectNav(cmd);
      if (mod && typeof mod.handleRemoteCommand === 'function') {
        let res = null;
        try { res = mod.handleRemoteCommand(remoteCmd); }
        catch (e) { res = { ok: false, message: 'Không thực hiện được' }; }
        return this._normalizeResult(res);
      }
      if (adapter) {
        const ares = this._callAdapterCommand(adapter, mod, remoteCmd, testId);
        if (ares) return ares;
      }
      return { ok: false, message: 'Module hiện tại chưa hỗ trợ Remote' };
    }

    // Workspace Khám (diagnostic): gọi thẳng handler/adapter, KHÔNG bị chặn bởi
    // universalInput.isSuspended (các bài customControls: true).
    let res = null;
    if (mod && typeof mod.handleRemoteCommand === 'function') {
      try { res = this._normalizeResult(mod.handleRemoteCommand(remoteCmd)); }
      catch (e) { res = { ok: false, message: 'Không thực hiện được' }; }
      if (res.ok) return res;
    }
    if (adapter) {
      const ares = this._callAdapterCommand(adapter, mod, remoteCmd, testId);
      if (ares && (ares.ok || !res || (ares.message && ares.message !== 'Lệnh không hỗ trợ'))) {
        res = ares;
      }
      if (res && res.ok) return res;
    }
    if (NAV_COMMANDS.includes(cmd.type)) {
      const inj = this._injectNav(cmd);
      if (inj.ok) return inj;
      if (res && res.message && res.message !== 'Lệnh không hỗ trợ') return res;
      return inj;
    }
    if (res) return res;
    return { ok: false, message: 'Module hiện tại chưa hỗ trợ Remote' };
  }

  // ================================================================
  //  Mirror
  // ================================================================
  _composeMirror(state, cleared) {
    const active = this._resolveActiveModule();
    const testId = active.testId;
    const mod = active.module;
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
        try {
          if (mod && typeof mod.getMirrorState === 'function') {
            base = mod.getMirrorState() || {};
          } else {
            const adapter = this._getActiveAdapter(testId);
            if (adapter && typeof adapter.getMirrorState === 'function') {
              base = adapter.getMirrorState(mod) || {};
            } else {
              base = {};
            }
          }
        } catch (e) { base = {}; }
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

  publishMirror(state, opts = {}) {
    this._pendingState = state;
    this._pendingCleared = !!opts.cleared;
    if (opts.force) {
      if (this._publishTimer) {
        clearTimeout(this._publishTimer);
        this._publishTimer = null;
      }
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
    const mirror = this._composeMirror(this._pendingState, this._pendingCleared);
    this._pendingState = undefined;
    this._pendingCleared = false;
    this._lastMirror = mirror;
    if (!this.kiosk || this.kiosk.revoked) return;
    const now = Date.now();
    const targets = this._writeTargets();
    const tasks = targets.map(({ kind, tr }) => this._updateChannelOn(kind, tr, this.channelId, {
      mirror,
      lastAckSeq: this._lastProcessedSeq,
      lastResult: this._lastResult,
      hostUpdatedAt: nowTs(tr, now),
      hostHeartbeatAt: nowTs(tr, now),
    }));
    Promise.allSettled(tasks).catch(() => {});
  }

  // ================================================================
  //  Heartbeat
  // ================================================================
  _startHeartbeat() {
    if (this._heartbeatTimer) return;
    this._heartbeatTimer = setInterval(() => this._heartbeat(), HOST_HEARTBEAT_MS);
  }

  _heartbeat() {
    if (!this._started || !this.kiosk || this.kiosk.enabled === false || this.kiosk.revoked) return;
    const now = Date.now();
    const targets = this._writeTargets();
    const tasks = targets.map(({ kind, tr }) => this._updateChannelOn(kind, tr, this.channelId, {
      hostHeartbeatAt: nowTs(tr, now),
      hostUpdatedAt: nowTs(tr, now),
      lastAckSeq: this._lastProcessedSeq,
      lastResult: this._lastResult,
    }));
    Promise.allSettled(tasks).catch(() => {});
  }

  // ================================================================
  //  Badge / UI
  // ================================================================
  _anyOnline() {
    return !!(this._lanState.online || this._fsState.online);
  }

  _updateBadge() {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('remote-status-badge');
    const btn = document.getElementById('remote-qr-btn');
    if (!badge) return;
    const k = this.kiosk;
    const revoked = !!(k && k.revoked);
    const lan = !!this._lanState.online;
    const fs = !!this._fsState.online;
    let text = '';
    let color = '#94a3b8';
    let state = 'off';
    // Tương thích trạng thái room cũ (test/nâng cấp): nếu không có kiosk v3
    // nhưng có room legacy đang paired/waiting vẫn phản ánh đúng badge.
    const legacyStatus = this.room && this.room.status ? this.room.status : null;
    if (!k && legacyStatus) {
      const online = isWanOnline();
      if (legacyStatus === 'paired') {
        text = online ? 'Remote đã kết nối' : 'Remote mất mạng';
        color = online ? '#4ade80' : '#fbbf24';
        state = 'paired';
      } else if (legacyStatus === 'waiting') {
        text = 'Chờ quét QR';
        color = '#fbbf24';
        state = 'waiting';
      }
      badge.textContent = text;
      badge.style.display = text ? 'inline-block' : 'none';
      badge.style.color = color;
      badge.style.borderColor = color;
      badge.dataset.state = state;
      badge.dataset.mode = 'legacy';
      badge.dataset.lan = 'off';
      badge.dataset.wan = online ? 'online' : 'off';
      if (btn) btn.classList.toggle('remote-active', legacyStatus === 'paired');
      return;
    }
    if (!k) {
      text = '';
    } else if (k.enabled === false) {
      text = 'Remote tắt';
      color = '#94a3b8';
      state = 'disabled';
    } else if (revoked) {
      text = 'Remote đã thu hồi';
      color = '#f87171';
      state = 'revoked';
    } else if (lan && fs) {
      text = 'Remote LAN + Internet sẵn sàng';
      color = '#4ade80';
      state = 'online';
    } else if (lan) {
      text = 'Remote LAN sẵn sàng';
      color = '#4ade80';
      state = 'online';
    } else if (fs) {
      text = 'Remote Internet sẵn sàng';
      color = '#4ade80';
      state = 'online';
    } else if (this._lanState.connecting || this._fsState.connecting || this._started) {
      text = 'Remote đang dò kết nối';
      color = '#fbbf24';
      state = 'connecting';
    }
    badge.textContent = text;
    badge.style.display = text ? 'inline-block' : 'none';
    badge.style.color = color;
    badge.style.borderColor = color;
    badge.dataset.state = state;
    badge.dataset.mode = 'dual';
    badge.dataset.lan = lan ? 'online' : 'off';
    badge.dataset.wan = fs ? 'online' : 'off';
    if (btn) btn.classList.toggle('remote-active', state === 'online');
  }

  _updateUi() {
    this._updateBadge();
    if (typeof document !== 'undefined' && document.getElementById(PANEL_ID)) {
      this._renderPanel();
    }
  }

  _toast(message, type) {
    if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
      try { window.showGlobalToast(message, type); return; } catch (e) { /* ignore */ }
    }
  }

  // ================================================================
  //  Dọn dẹp
  // ================================================================
  destroy() {
    if (this._lanRetryTimer) { clearTimeout(this._lanRetryTimer); this._lanRetryTimer = null; }
    if (this._fsRetryTimer) { clearTimeout(this._fsRetryTimer); this._fsRetryTimer = null; }
    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    if (this._publishTimer) { clearTimeout(this._publishTimer); this._publishTimer = null; }
    for (const key of Object.keys(this._unsubs)) {
      if (this._unsubs[key]) {
        try { this._unsubs[key](); } catch (e) { /* ignore */ }
        this._unsubs[key] = null;
      }
    }
    for (const [target, type, fn, options] of this._eventBindings) {
      try { target.removeEventListener(type, fn, options); } catch (e) { /* ignore */ }
    }
    this._eventBindings = [];
    if (this._ownsLanTransport && this.lanTransport && typeof this.lanTransport.dispose === 'function') {
      try { this.lanTransport.dispose(); } catch (e) { /* ignore */ }
    }
    this.lanTransport = null;
    this._started = false;
    this.closePanel();
  }

  /** Debug cho kiểm thử (không render ra UI). */
  getDebugInfo() {
    const k = this.kiosk || (() => { try { return this.kioskStore.read(); } catch (e) { return null; } })();
    if (!k) return null;
    const channelId = this.channelId || deriveChannelId(k.kioskId, k.pairSecret);
    const hostProof = this.hostProof || deriveHostProof(k.kioskId, k.hostMasterKey);
    const { lanUrl, firestoreUrl } = this._links();
    const anyOnline = this._anyOnline();
    const status = k.revoked ? 'revoked'
      : (anyOnline ? 'online' : (this._started ? 'connecting' : 'offline'));
    const seqBySender = {};
    this._processedBySender.forEach((v, key) => { seqBySender[key] = v; });
    return {
      kioskId: k.kioskId,
      channelId,
      activeChannelId: channelId,
      hostProof,
      secret: k.pairSecret,
      pairSecret: k.pairSecret,
      keyVersion: k.keyVersion,
      revoked: !!k.revoked,
      enabled: k.enabled !== false,
      status,
      online: anyOnline && !k.revoked,
      mode: 'dual',
      transportKind: 'dual',
      lanUrl: lanUrl || null,
      firestoreUrl: firestoreUrl || null,
      wanUrl: firestoreUrl || null,
      url: lanUrl || firestoreUrl || null,
      links: { lan: lanUrl || null, firestore: firestoreUrl || null },
      lanBaseUrl: this._lanState.lanBaseUrl || null,
      lanUrls: this._lanState.lanUrls.slice(),
      lanLinkOpen: !!this._lanState.linkOpen,
      lanOnline: !!this._lanState.online,
      firestoreOnline: !!this._fsState.online,
      wanOnline: !!this._fsState.online,
      lanStatus: this._lanState.status,
      firestoreStatus: this._fsState.status,
      channels: {
        lan: {
          online: !!this._lanState.online,
          status: this._lanState.status,
          url: lanUrl || null,
          lastError: this._lanState.lastError,
        },
        firestore: {
          online: !!this._fsState.online,
          status: this._fsState.status,
          url: firestoreUrl || null,
          lastError: this._fsState.lastError,
        },
      },
      lastAckSeq: this._lastProcessedSeq,
      lastResult: this._lastResult,
      lastSeqBySender: seqBySender,
      lastMirror: this._lastMirror,
      mirror: this._lastMirror,
      // tương thích trường cũ (không còn room tạm)
      roomId: k.kioskId,
      remoteUid: null,
    };
  }

}

/**
 * Chọn transport kiosk v3 hay đường RemoteRooms cũ.
 * - Mock/test có API kiosk v3 (registerKiosk/setChannel/...) → dual-transport v3.
 * - Transport legacy (chỉ có setRoom/onJoinRequests) → RemoteRooms cũ.
 * - Firestore compat thật giữ RemoteRooms cũ trong giai đoạn chuyển đợt để
 *   không đứt client v2.1 đang chạy; bật v3 bằng opts.kioskV3/forceV3.
 */
function supportsKioskV3(tr) {
  return !!(tr && typeof tr.registerKiosk === 'function' &&
    typeof tr.updateKiosk === 'function' && typeof tr.setChannel === 'function' &&
    typeof tr.updateChannel === 'function' && typeof tr.onChannel === 'function');
}

function shouldUseKioskV3(opts = {}) {
  if (opts.forceV3 || opts.kioskV3) return true;
  if (opts.legacy === true) return false;
  const tr = opts.firestoreTransport || opts.transport || null;
  if (!supportsKioskV3(tr)) return false;
  // Firestore compat thật cũng dùng RemoteKiosks v3 (firestore.rules mới).
  // RemoteRooms cũ chỉ còn cho transport/client legacy (#r=&k=) 1 bản.
  return true;
}

export class RemoteHost {
  constructor(opts = {}) {
    const hasTransport = !!(opts.transport || opts.firestoreTransport);
    const resolved = hasTransport ? opts : { ...opts, transport: createTransport() };
    if (shouldUseKioskV3(resolved)) return new RemoteHostV3(resolved);
    return new LegacyRemoteHost(resolved);
  }
}

export { RemoteHostV3 };
export default RemoteHost;
