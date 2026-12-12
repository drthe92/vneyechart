/**
 * remote_client.js — Phía điện thoại của Remote v2.1.x (ETDRS + M1).
 *
 * - Ghép phòng bằng joinRequest + pairSecret trong URL fragment.
 * - Không bật enablePersistence (tránh phát lại lệnh cũ sau mất mạng).
 * - Tự reconnect qua sessionStorage khi remoteUid khớp + room còn hạn.
 * - Lệnh Lưu chỉ gửi SAVE; thực thi 100% ở Host.
 */

import {
  REMOTE_COMMANDS, ROOM_STATUS, ETDRS_TEST_ID, ETDRS_ROW_TOTAL, M1_TEST_ID,
  VA_CHART_TEST_IDS,
  parseRemoteHash, deviceLabel, toMillis, isExpired,
  createTransport, JOIN_REQUEST_TTL_MS, QR_WAITING_TTL_MS,
  HOST_STALE_MS, COMMAND_MAX_AGE_MS,
} from './remote_protocol.js';

const SESSION_ROOM_KEY = 'remote.roomId';
const STATUS = {
  CONNECTING: 'Đang kết nối…',
  WAITING: 'Chờ xác nhận trên màn chính…',
  CONNECTED: 'Đã kết nối',
  OFFLINE: 'Mất kết nối — đang nối lại',
  LOCKED: 'Đã ngắt kết nối',
};

function el(id) { return document.getElementById(id); }

class RemoteClient {
  constructor() {
    this.transport = createTransport();
    this.isLan = this.transport.kind === 'lan';
    this.roomId = null;
    this.secret = null;
    this.uid = null;
    this.room = null;
    this.mirror = null;
    this.locked = false;
    this.connected = false;
    this._unsubRoom = null;
    this._pollTimer = null;
    this._staleTimer = null;
    this._seq = 0;
    this._pendingSeq = 0;
    this._lastResultSeq = 0;
    this._pollStartedAt = 0;
    this._wired = false;
    this._waitingForApproval = false;
    this._initialized = false;
  }

  async init() {
    this._wireUi();
    const parsed = parseRemoteHash(location.hash);
    if (parsed) {
      this.roomId = parsed.roomId;
      this.secret = parsed.secret;
      try { sessionStorage.setItem(SESSION_ROOM_KEY, this.roomId); } catch (e) { /* ignore */ }
      // Xóa secret khỏi thanh địa chỉ sau khi đọc (giảm lộ qua ảnh chụp màn hình).
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    } else {
      try { this.roomId = sessionStorage.getItem(SESSION_ROOM_KEY) || null; } catch (e) { this.roomId = null; }
    }

    if (!this.roomId) {
      this._lock('Thiếu mã phòng', 'Hãy quét lại mã QR trên màn chính.');
      return;
    }

    // Remote LAN: trạng thái do WebSocket quyết định, KHÔNG phụ thuộc
    // navigator.onLine (điện thoại vào Wi-Fi phòng khám khi mất WAN vẫn có LAN).
    this._bindLanState();

    this.uid = await this._resolveUid();
    if (!this.uid) {
      this._lock('Chưa đăng nhập ẩn danh', 'Kiểm tra mạng rồi tải lại trang, sau đó quét lại QR.');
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
          createdAt: this.transport.serverTimestamp ? this.transport.serverTimestamp() : (this.transport.timestamp ? this.transport.timestamp(now) : now),
          expiresAt: this.transport.timestamp ? this.transport.timestamp(now + JOIN_REQUEST_TTL_MS) : now + JOIN_REQUEST_TTL_MS,
        });
      } catch (e) {
        this._lock('Không gửi được yêu cầu ghép', 'Mã QR có thể đã hết hiệu lực. Hãy quét lại mã mới trên màn chính.');
        return;
      }
    }

    this._setStatus('connecting', parsed ? STATUS.WAITING : STATUS.CONNECTING);
    this._initialized = true;
    this._startPolling();
    this._staleTimer = setInterval(() => this._checkHostStale(), 5000);
  }

  async _resolveUid() {
    if (typeof window !== 'undefined' && window.__remoteUid) return window.__remoteUid;
    if (typeof firebase === 'undefined' || !firebase.auth) return null;
    const auth = firebase.auth();
    if (auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
    return new Promise((resolve) => {
      let done = false;
      const finish = (uid) => { if (!done) { done = true; resolve(uid || null); } };
      try {
        const unsub = auth.onAuthStateChanged((u) => {
          if (u && u.uid) { try { unsub(); } catch (e) { /* ignore */ } finish(u.uid); }
        });
        auth.signInAnonymously().catch(() => {});
      } catch (e) { /* ignore */ }
      setTimeout(() => finish(auth.currentUser && auth.currentUser.uid), 7000);
    });
  }

  // ================================================================
  //  Ghép phòng / reconnect
  // ================================================================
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
    if (this.locked) return;
    // Chưa qua init (poll chưa bắt đầu) thì chưa được kết luận QR hết hạn.
    if (!this._pollStartedAt) return;
    try {
      const room = await this.transport.probeRoom(this.roomId);
      if (!room) return;
      this._applyRoom(room, true);
    } catch (e) {
      // permission-denied: joinRequest đã bị Host xóa (Từ chối) hoặc room đã
      // chuyển paired/closed → khóa NGAY, ngừng polling (không chờ hết TTL).
      const denied = (e && e.code === 'permission-denied') || /permission/i.test(String(e && e.message));
      if (denied) {
        if (this._waitingForApproval) {
          this._lock('Yêu cầu bị từ chối', 'Yêu cầu ghép đã bị từ chối, hoặc phòng đã đóng/ghép máy khác. Quét lại mã QR mới trên màn chính.');
        } else {
          this._lock('Đã ngắt kết nối', 'Phiên Remote đã kết thúc (bị ngắt hoặc hết hạn). Quét lại mã QR trên màn chính nếu cần.');
        }
      } else if (Date.now() - this._pollStartedAt > QR_WAITING_TTL_MS) {
        this._lock('Mã QR đã hết hiệu lực', 'Mã QR chỉ dùng trong 15 phút. Hãy quét mã mới trên màn chính.');
      }
    }
  }

  _applyRoom(room, fromProbe = false) {
    this.room = room;
    if (!room) return;
    if (isExpired(room.expiresAt)) {
      this._lock('Phiên Remote đã hết hạn', 'Phiên Remote đã quá hạn sử dụng. Hãy tạo mã mới trên màn chính.');
      return;
    }
    if (room.status === ROOM_STATUS.CLOSED) {
      this._lock('Đã ngắt kết nối', 'Phiên Remote đã kết thúc (bác sĩ hoặc điện thoại đã ngắt). Quét lại mã QR trên màn chính nếu cần.');
      return;
    }
    if (room.remoteUid && room.remoteUid !== this.uid) {
      this._lock('Phòng đã ghép điện thoại khác', 'Mỗi mã QR chỉ dùng cho đúng 1 điện thoại. Xin bác sĩ đổi mã QR mới.');
      return;
    }
    if (room.remoteUid === this.uid && room.status === ROOM_STATUS.PAIRED) {
      this._waitingForApproval = false;
      this._stopPolling();
      if (fromProbe) this._attachRoomListener();
      this.connected = true;
      this.locked = false;
      this._setStatus('connected', STATUS.CONNECTED);
      this.mirror = room.mirror || this.mirror;
      this._render();
      return;
    }
    // waiting: giữ trạng thái chờ duyệt.
    this._setStatus('connecting', STATUS.WAITING);
  }

  _attachRoomListener() {
    if (this._unsubRoom) return;
    this._unsubRoom = this.transport.onRoom(this.roomId, (room) => {
      if (this.locked) return;
      if (!room) return;
      this._applyRoom(room, false);
    }, (err) => {
      if (this.locked) return;
      // Host Ngắt / room đóng → Rules trả permission-denied: khóa UI ngay.
      const code = err && err.code;
      if (code === 'permission-denied' || /permission/i.test(String(err && err.message))) {
        this._lock('Đã ngắt kết nối', 'Bác sĩ đã ngắt điện thoại này. Quét lại mã QR trên màn chính nếu cần.');
      } else {
        this._setStatus('offline', STATUS.OFFLINE);
      }
    });
  }

  // ================================================================
  //  UI
  // ================================================================
  _wireUi() {
    if (this._wired) return;
    this._wired = true;

    el('remote-close')?.addEventListener('click', async () => {
      // Báo Host đóng room (lệnh DISCONNECT) rồi mới khóa phía điện thoại.
      if (this._canSend()) {
        try { await this._send(REMOTE_COMMANDS.DISCONNECT, {}); } catch (e) { /* ignore */ }
      }
      this._lock('Đã ngắt kết nối', 'Bạn đã ngắt Remote trên điện thoại. Quét lại mã QR nếu cần.');
      this._forgetRoom();
    });

    el('remote-prev')?.addEventListener('click', () => this._send(REMOTE_COMMANDS.PREV, {}));
    el('remote-next')?.addEventListener('click', () => this._send(REMOTE_COMMANDS.NEXT, {}));
    el('remote-shuffle')?.addEventListener('click', () => this._send(REMOTE_COMMANDS.SHUFFLE, {}));
    // Bảng hợp nhất: chuyển vòng bộ ký tự (cùng thứ tự phím O trên Host).
    el('remote-optotype')?.addEventListener('click', () => {
      if (!this._canSend()) return;
      const m = this.mirror || {};
      if (!VA_CHART_TEST_IDS.includes(m.testId)) return;
      this._send(REMOTE_COMMANDS.SET_OPTOTYPE, {});
    });
    el('remote-save')?.addEventListener('click', () => {
      if (!this._canSend()) return;
      const m = this.mirror || {};
      if (m.correctCount === null || m.correctCount === undefined || m.saved) return;
      this._send(REMOTE_COMMANDS.SAVE, {});
    });

    // M1: 3 nút giám sát/điều khiển. Dừng phải xác nhận trên điện thoại.
    el('m1-pause')?.addEventListener('click', () => {
      if (this._canSend()) this._send(REMOTE_COMMANDS.PAUSE, {});
    });
    el('m1-mute')?.addEventListener('click', () => {
      if (this._canSend()) this._send(REMOTE_COMMANDS.MUTE, {});
    });
    el('m1-stop')?.addEventListener('click', () => {
      if (!this._canSend()) return;
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = false;
    });
    el('m1-stop-cancel')?.addEventListener('click', () => {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
    });
    el('m1-stop-confirm')?.addEventListener('click', () => {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
      if (this._canSend()) this._send(REMOTE_COMMANDS.STOP_AND_SAVE, {});
    });

    el('quick-score')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-correct]') : null;
      if (!btn || !this._canSend()) return;
      this._send(REMOTE_COMMANDS.SCORE_SET, { correct: Number(btn.dataset.correct) });
    });

    el('eye-seg')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-eye]') : null;
      if (!btn || !this._canSend()) return;
      this._send(REMOTE_COMMANDS.SET_EYE, { eye: btn.dataset.eye });
    });

    el('lens-seg')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-lens]') : null;
      if (!btn || !this._canSend()) return;
      this._send(REMOTE_COMMANDS.SET_LENS, { lens: btn.dataset.lens });
    });

    el('mirror-letters')?.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-letter-index]') : null;
      if (!btn || !this._canSend()) return;
      this._send(REMOTE_COMMANDS.LETTER_TOGGLE, { index: Number(btn.dataset.letterIndex) });
    });

    window.addEventListener('online', () => this._syncConnectivity());
    window.addEventListener('offline', () => this._syncConnectivity());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !this.locked) this._probeOnce();
    });
  }

  _canSend() {
    if (this.locked || !this.connected) return false;
    if (this.isLan) {
      return !this.transport.isOpen || this.transport.isOpen();
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  }

  /** Remote LAN: mất WAN không khóa điều khiển; chỉ theo dõi socket LAN. */
  _bindLanState() {
    if (!this.isLan || typeof this.transport.onStateChange !== 'function') return;
    this.transport.onStateChange((state) => {
      if (this.locked) return;
      if (state === 'closed') {
        this.connected = false;
        this._setStatus('offline', STATUS.OFFLINE);
        this._render();
        return;
      }
      if (state === 'open') {
        if (this.connected) this._setStatus('connected', STATUS.CONNECTED);
        else this._setStatus('connecting', this._waitingForApproval ? STATUS.WAITING : STATUS.CONNECTING);
        if (this._initialized) this._probeOnce();
        this._render();
      }
    });
  }

  _syncConnectivity() {
    // LAN: navigator.onLine có thể = false dù Wi-Fi nội bộ vẫn tốt.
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
      this._setStatus('connecting', STATUS.WAITING);
    }
    this._render();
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

  _lock(title, text) {
    this.locked = true;
    this.connected = false;
    this._stopPolling();
    this._setStatus('locked', STATUS.LOCKED);
    const overlay = el('remote-lock');
    const titleEl = el('remote-lock-title');
    const textEl = el('remote-lock-text');
    if (titleEl) titleEl.textContent = title;
    if (textEl) textEl.textContent = text;
    if (overlay) overlay.hidden = false;
    if (this._unsubRoom) { try { this._unsubRoom(); } catch (e) { /* ignore */ } this._unsubRoom = null; }
    if (this.isLan && this.transport && typeof this.transport.dispose === 'function' && !this._lanDisposed) {
      this._lanDisposed = true;
      try { this.transport.dispose(); } catch (e) { /* ignore */ }
    }
    this._syncDisabled();
  }

  _forgetRoom() {
    try { sessionStorage.removeItem(SESSION_ROOM_KEY); } catch (e) { /* ignore */ }
    if (this._staleTimer) { clearInterval(this._staleTimer); this._staleTimer = null; }
  }

  _checkHostStale() {
    if (!this.connected || this.locked || !this.room) return;
    const last = toMillis(this.room.hostHeartbeatAt);
    const stale = last > 0 && Date.now() - last > HOST_STALE_MS;
    const warn = el('remote-warning-host');
    if (warn) warn.hidden = !stale;
  }

  _render() {
    const app = el('remote-app');
    if (app) app.classList.toggle('is-locked', this.locked);
    const m = this.mirror || {};
    const room = this.room || {};
    const total = Number(m.totalShown) || 5;
    const isM1 = m.testId === M1_TEST_ID;
    const isVa = VA_CHART_TEST_IDS.includes(m.testId);
    if (app) app.classList.toggle('is-m1', isM1);
    if (app) app.classList.toggle('is-va', isVa);

    // Module
    const moduleLabel = el('remote-module-label');
    if (moduleLabel) {
      moduleLabel.textContent = m.label
        || (isM1 ? 'M1'
          : (m.testId === ETDRS_TEST_ID ? 'ETDRS'
            : (isVa ? (m.vaGroup === 'near' ? 'Bảng Gần' : 'Bảng Xa') : (m.testId || 'Remote'))));
    }

    // ETDRS + bảng hợp nhất ở workspace chẩn đoán; M1 ở workspace Huấn luyện.
    // Bảng Xa/Gần được nhận diện trực tiếp qua testId: kể cả khi mirror còn
    // mang workspace cũ, điện thoại vẫn phải đánh giá lại supported/isVa và ẩn
    // banner (mirror đủ trường đã chứng minh Host đang mở đúng bảng).
    const supported = !isM1 && (isVa || (m.workspace !== 'therapeutic' &&
      (!m.testId || m.testId === ETDRS_TEST_ID)));
    const etdrsView = supported && !isVa;
    if (app) app.classList.toggle('is-unsupported', !supported && !isM1);
    if (isM1) this._renderM1(m);
    else {
      const bar = el('m1-stop-confirm-bar');
      if (bar) bar.hidden = true;
    }
    if (isVa) this._renderVa(m);
    // Banner thay cho khung ETDRS bị disable khi Host ở Lobby Huấn luyện
    // hoặc chạy bài chưa hỗ trợ Remote (M2–M13).
    const unsupportedBanner = el('remote-unsupported-banner');
    if (unsupportedBanner) {
      unsupportedBanner.hidden = supported || isM1;
      if (!supported && !isM1) {
        unsupportedBanner.textContent = (m.workspace === 'therapeutic' && !m.testId)
          ? 'Đang ở sảnh Huấn luyện — chọn bài M1 để điều khiển từ điện thoại.'
          : 'Bài này chưa hỗ trợ Remote.';
      }
    }
    // Chỉ số
    const rowLogmar = m.rowLogmar;
    const provisional = m.provisionalLogmar;
    const decimal = m.provisionalDecimal != null ? m.provisionalDecimal
      : (rowLogmar != null ? Math.pow(10, -rowLogmar) : null);
    const setText = (id, v, digits) => {
      const node = el(id);
      if (!node) return;
      node.textContent = (v == null || v === '' || Number.isNaN(Number(v)))
        ? '—' : (digits != null ? Number(v).toFixed(digits) : String(v));
    };
    setText('mirror-logmar', rowLogmar, 2);
    setText('mirror-provisional', provisional, 2);
    setText('mirror-decimal', decimal, 2);
    const rowEl = el('mirror-row');
    if (rowEl) {
      const rowNo = etdrsView && m.rowIndex != null ? Number(m.rowIndex) + 1 : null;
      rowEl.textContent = rowNo != null ? `Dòng ${rowNo}/${m.rowTotal || ETDRS_ROW_TOTAL}` : 'Dòng —/14';
    }

    // 5 ô chữ Sloan
    const lettersBox = el('mirror-letters');
    if (lettersBox) {
      const letters = etdrsView && Array.isArray(m.letters) ? m.letters.slice(0, total) : [];
      const wrong = new Set(etdrsView && Array.isArray(m.wrongIndices) ? m.wrongIndices.map(Number) : []);
      const cells = [];
      const count = etdrsView ? Math.max(letters.length, 1) : 5;
      for (let i = 0; i < count; i++) {
        const letter = letters[i] || '';
        const isWrong = wrong.has(i);
        const empty = !letter;
        cells.push(`<button type="button" class="remote-letter${isWrong ? ' is-wrong' : ''}${empty ? ' is-empty' : ''}" data-letter-index="${i}" data-letter="${letter}" aria-pressed="${isWrong ? 'true' : 'false'}" ${empty || !this._canSend() ? 'disabled' : ''} aria-label="${letter ? `Chữ Sloan ${letter}` : 'Không có chữ'}${isWrong ? ' — đã chấm sai' : ''}">${letter || '·'}</button>`);
      }
      lettersBox.innerHTML = cells.join('');
    }

    // Chấm nhanh 0..5
    const quick = el('quick-score');
    if (quick) {
      quick.querySelectorAll('[data-correct]').forEach((btn) => {
        const k = Number(btn.dataset.correct);
        const active = etdrsView && m.correctCount !== null && m.correctCount !== undefined && Number(m.correctCount) === k;
        btn.classList.toggle('is-active', active);
        btn.disabled = !etdrsView || k > total || this.locked || !this._canSend();
      });
    }

    // Mắt / kính
    const eye = m.eye || 'OD';
    const lens = m.lens || 'UCVA';
    el('eye-seg')?.querySelectorAll('[data-eye]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.eye === eye ? 'true' : 'false');
      btn.disabled = this.locked || !this._canSend() || !supported;
    });
    el('lens-seg')?.querySelectorAll('[data-lens]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.lens === lens ? 'true' : 'false');
      btn.disabled = this.locked || !this._canSend() || !supported;
    });

    // Banner
    const examWarn = el('remote-warning-exam');
    if (examWarn) examWarn.hidden = !(m.hasExamSession === false);
    const stopBanner = el('remote-stop-banner');
    if (stopBanner) stopBanner.hidden = !(etdrsView && m.stopReached && !m.saved);

    // Lưu
    const saveBtn = el('remote-save');
    if (saveBtn) {
      const saved = !!m.saved;
      const canSave = etdrsView && m.correctCount !== null && m.correctCount !== undefined;
      saveBtn.textContent = saved ? 'Đã lưu ✓' : '💾 Lưu kết quả';
      saveBtn.disabled = saved || !canSave || this.locked || !this._canSend();
      saveBtn.classList.toggle('is-saved', saved);
    }

    // Ack / lỗi
    const resultEl = el('remote-last-result');
    const ack = Number(room.lastAckSeq) || 0;
    if (this._pendingSeq && ack < this._pendingSeq && !this.locked) {
      if (resultEl) resultEl.textContent = 'Đang gửi lệnh…';
    } else if (room.lastResult && Number(room.lastResult.seq) > this._lastResultSeq) {
      this._lastResultSeq = Number(room.lastResult.seq) || 0;
      if (resultEl) resultEl.textContent = (room.lastResult.ok ? '✓ ' : '⚠ ') + (room.lastResult.message || '');
    }

    // Nút điều hướng
    ['remote-prev', 'remote-next', 'remote-shuffle', 'remote-optotype'].forEach((id) => {
      const b = el(id);
      if (b) b.disabled = this.locked || !this._canSend() || !supported;
    });

    // Thanh trạng thái mất mạng (không đè trạng thái khóa). LAN không dùng
    // navigator.onLine vì Wi-Fi nội bộ vẫn chạy khi mất WAN.
    if (!this.isLan && !this.locked && typeof navigator !== 'undefined' && navigator.onLine === false) {
      this._setStatus('offline', STATUS.OFFLINE);
    }
  }

  /** Vẽ bảng mirror của bảng thị lực hợp nhất (Xa/Gần). */
  _renderVa(m) {
    const put = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };
    const groupLabel = m.vaGroupLabel || (m.vaGroup === 'near' ? 'Gần' : 'Xa');
    put('va-chart-name', `${m.label || 'Bảng thị lực'} · ${groupLabel}`);
    put('va-optotype', m.optotypeLabel || m.optotype || '—');
    put('va-layout', m.layoutLabel || m.layout || '—');
    const rowNo = m.rowIndex == null ? null : Number(m.rowIndex) + 1;
    put('va-row', rowNo != null ? `Dòng ${rowNo}/${m.rowTotal || 1}` : 'Dòng —');
    put('va-logmar', m.rowLogmar == null ? '—' : Number(m.rowLogmar).toFixed(2));

    const optBtn = el('remote-optotype');
    if (optBtn) {
      const name = m.optotypeLabel || m.optotype || '—';
      optBtn.textContent = `Đổi bảng · ${name}`;
      optBtn.setAttribute('aria-label', `Đổi bảng ký tự, đang dùng ${name}`);
    }
  }

  /** Vẽ bảng giám sát M1 (chỉ số liệu + trạng thái 3 nút). */
  _renderM1(m) {
    const fmtTime = (value) => {
      const n = Math.max(0, Math.floor(Number(value) || 0));
      return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    };
    const put = (id, text) => {
      const node = el(id);
      if (node) node.textContent = text;
    };
    const num = (value) => (value == null || Number.isNaN(Number(value)) ? '—' : String(value));

    put('m1-level', num(m.level));
    put('m1-eye', m.weakEye === 'L' ? 'OS (trái)' : (m.weakEye === 'R' ? 'OD (phải)' : '—'));
    put('m1-score', `${num(m.score)}/${num(m.targetScore)}`);
    put('m1-hits', num(m.hits));
    put('m1-misses', num(m.misses));
    put('m1-rate', m.completionRate == null ? '—'
      : `${Number(m.completionRate).toFixed(1).replace(/\.0$/, '')}%`);
    put('m1-contrast', m.healthyContrastPct == null ? '—' : `${num(m.healthyContrastPct)}%`);
    put('m1-drops', `${num(m.dropsSpawned)}/${num(m.maxDrops)}`);
    put('m1-time', `${fmtTime(m.elapsedSec)} / ${fmtTime(m.maxDurationSec)}`);

    const over = !!m.gameOver;
    put('m1-state', over ? 'Đã kết thúc'
      : m.paused ? 'Tạm dừng'
        : m.countdownActive ? 'Đếm ngược' : 'Đang chơi');

    const sendable = this._canSend();
    const pauseBtn = el('m1-pause');
    if (pauseBtn) {
      pauseBtn.textContent = m.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
      pauseBtn.disabled = over || !sendable;
    }
    const muteBtn = el('m1-mute');
    if (muteBtn) {
      muteBtn.textContent = m.muted ? '🔇' : '🔊';
      muteBtn.setAttribute('aria-pressed', m.muted ? 'true' : 'false');
      muteBtn.disabled = over || !sendable;
    }
    const stopBtn = el('m1-stop');
    if (stopBtn) stopBtn.disabled = over || !sendable;

    const bar = el('m1-stop-confirm-bar');
    if (bar && (over || !sendable)) bar.hidden = true;
  }

  _syncDisabled() {
    const app = el('remote-app');
    if (!app) return;
    app.querySelectorAll('button').forEach((btn) => {
      if (btn.id === 'remote-close') return;
      btn.disabled = true;
    });
  }

  // ================================================================
  //  Gửi lệnh
  // ================================================================
  _nextSeq() {
    this._seq = Math.max(this._seq + 1, Date.now());
    return this._seq;
  }

  async _send(type, payload) {
    if (!this._canSend()) return;
    const seq = this._nextSeq();
    const now = Date.now();
    this._pendingSeq = seq;
    const resultEl = el('remote-last-result');
    if (resultEl) resultEl.textContent = 'Đang gửi lệnh…';
    try {
      await this.transport.addCommand(this.roomId, {
        seq,
        type,
        payload: payload || {},
        senderUid: this.uid,
        createdAt: this.transport.serverTimestamp ? this.transport.serverTimestamp() : (this.transport.timestamp ? this.transport.timestamp(now) : now),
        expiresAt: this.transport.timestamp ? this.transport.timestamp(now + COMMAND_MAX_AGE_MS) : now + COMMAND_MAX_AGE_MS,
      });
    } catch (e) {
      this._pendingSeq = 0;
      if (resultEl) resultEl.textContent = '⚠ Không gửi được lệnh — kiểm tra kết nối';
    }
  }
}

const client = new RemoteClient();
if (typeof window !== 'undefined') window.__remoteClient = client;
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => client.init());
} else {
  client.init();
}

export default client;
