#!/usr/bin/env node
/**
 * UI smoke test — Vision Therapy WebApp
 * -------------------------------------
 * Chạy app tĩnh bằng python http.server rồi điều khiển Chromium headless
 * như người dùng thật (bàn phím remote, click menu, chuyển workspace).
 *
 * Cách chạy:
 *   npm install
 *   npx playwright install chromium
 *   npm run test:ui
 *
 * Yêu cầu: Node 18+, Python 3 (để serve tĩnh), Playwright.
 * Biến môi trường:
 *   TEST_BASE_URL — bỏ qua server nội bộ, test thẳng URL đang chạy
 *   TEST_CACHE_BUST=1 — thêm query đổi cache cho asset cùng origin (dùng khi
 *                       dev CDN còn cache bản cũ; vẫn test đúng code mới)
 *   TEST_PORT     — cổng server nội bộ (mặc định tự chọn cổng trống)
 *   HEADED=1      — hiện trình duyệt để xem
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');

/** Lấy cổng trống bất kỳ để không đụng server đang chạy. */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Lưu ý: không dùng PORT/BASE_URL chung — môi trường dev có thể đã đặt sẵn.
let PORT = Number(process.env.TEST_PORT || 0);
let BASE_URL = process.env.TEST_BASE_URL || '';
const ARTIFACTS = path.join(__dirname, 'artifacts');
const results = [];

/**
 * In-Memory Firestore Stub dùng chung 2 tab (cùng origin) qua localStorage +
 * BroadcastChannel. Chỉ phục vụ RemoteRooms; app EMR vẫn dùng window.db thật
 * (đã bị chặn route) — không ghi dữ liệu production.
 */
const REMOTE_MOCK_INIT = () => {
  if (window.__remoteMockInstalled) return;
  window.__remoteMockInstalled = true;

  const DB_KEY = '__remote_mock_db_v1';
  const BC_NAME = 'remote-mock-db';
  // Kiosk đã bật sẵn (enabled=true) → Host auto-start đúng hành vi kiosk thật.
  // Không seed ở context B5/B6 (không inject stub này) để kiểm tra offline không tạo kiosk.
  try {
    if (!localStorage.getItem('vt.remote.kiosk.v3')) {
      const seedNow = Date.now();
      localStorage.setItem('vt.remote.kiosk.v3', JSON.stringify({
        kioskId: 'SMOKEKIOSK',
        hostMasterKey: 'SMOKEHOSTMASTERKEY234567',
        pairSecret: 'SMOKEPAIRSECRET234567892',
        keyVersion: 1,
        revoked: false,
        enabled: true,
        createdAt: seedNow,
        rotatedAt: seedNow,
      }));
    }
  } catch (e) { /* ignore */ }
  const uid = (() => {
    try {
      const key = '__remote_test_uid';
      let u = sessionStorage.getItem(key);
      if (!u) {
        u = 'U' + Math.random().toString(36).slice(2, 12).toUpperCase();
        sessionStorage.setItem(key, u);
      }
      return u;
    } catch (e) {
      return 'U' + Math.random().toString(36).slice(2, 12).toUpperCase();
    }
  })();
  window.__remoteUid = uid;

  let bc = null;
  try { bc = new BroadcastChannel(BC_NAME); } catch (e) { bc = null; }

  const emptyDb = () => ({
    kiosks: {}, channels: {}, commands: {},
    rooms: {}, joinRequests: {},
  });
  const load = () => {
    try {
      const raw = localStorage.getItem(DB_KEY);
      const db = raw ? JSON.parse(raw) : emptyDb();
      db.kiosks = db.kiosks || {};
      db.channels = db.channels || {};
      db.commands = db.commands || {};
      db.rooms = db.rooms || {};
      db.joinRequests = db.joinRequests || {};
      return db;
    } catch (e) { return emptyDb(); }
  };
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const deny = (msg) => {
    const err = new Error(msg || 'permission-denied');
    err.code = 'permission-denied';
    return err;
  };
  const PHI_KEYS = new Set(['patientId', 'patientName', 'phone', 'yob', 'dob', 'address', 'email',
    'patientYOB', 'sessionId', 'examId', 'name', 'birthYear']);
  const hasPhiKeys = (value, parentKey = '') => {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) return value.some((v) => hasPhiKeys(v, parentKey));
    for (const [k, v] of Object.entries(value)) {
      const lk = String(k).toLowerCase();
      // Generic actions dùng trường "name" làm tên hành động (khớp sanitizeMirror), không phải PHI.
      if ((PHI_KEYS.has(k) || PHI_KEYS.has(lk)) && !(lk === 'name' && parentKey === 'actions')) return true;
      if (v && typeof v === 'object' && hasPhiKeys(v, lk)) return true;
    }
    return false;
  };
  const CMD_WHITELIST = ['SELECT_TEST', 'NEXT', 'PREV', 'SHUFFLE', 'BACK',
    'SET_EYE', 'SET_LENS', 'SET_OPTOTYPE', 'SCORE_SET', 'LETTER_TOGGLE', 'SAVE',
    'ACTION', 'DPAD', 'PAUSE', 'MUTE', 'STOP_AND_SAVE', 'DISCONNECT'];

  const listeners = [];
  const emitAll = () => {
    const db = load();
    listeners.slice().forEach((l) => {
      try {
        if (l.kind === 'channel') {
          const kiosk = db.kiosks[l.kioskId] || null;
          if (!kiosk) { l.cb(null); return; }
          const ch = db.channels[`${l.kioskId}/${l.channelId}`] || null;
          if (kiosk.hostUid === uid) { l.cb(ch ? clone(ch) : null); return; }
          if (ch && ch.status === 'online' && !kiosk.revoked &&
              kiosk.activeChannelId === l.channelId) {
            l.cb(clone(ch));
            return;
          }
          if (!ch && !kiosk.revoked && kiosk.activeChannelId === l.channelId) {
            l.cb(null);
            return;
          }
          if (l.onError) l.onError(deny());
          return;
        }
        if (l.kind === 'kioskCommands') {
          const kiosk = db.kiosks[l.kioskId] || null;
          if (kiosk && kiosk.hostUid === uid) {
            const map = db.commands[`${l.kioskId}/${l.channelId}`] || {};
            l.cb(Object.entries(map).map(([id, data]) => ({ id, ...clone(data) })));
          } else if (l.onError) l.onError(deny());
          return;
        }
        if (l.kind === 'room') {
          const room = db.rooms[l.roomId] || null;
          if (room && (room.hostUid === uid || room.remoteUid === uid ||
              (room.status === 'waiting' && room.remoteUid == null &&
                !!(db.joinRequests[l.roomId] || {})[uid]))) {
            l.cb(room ? clone(room) : null);
          } else if (l.onError) l.onError(deny());
          return;
        }
        if (l.kind === 'join') {
          const room = db.rooms[l.roomId] || null;
          if (room && room.hostUid === uid) {
            l.cb(Object.entries(db.joinRequests[l.roomId] || {}).map(([id, data]) => ({ id, ...clone(data) })));
          } else if (l.onError) l.onError(deny());
          return;
        }
        if (l.kind === 'roomCommands') {
          const room = db.rooms[l.roomId] || null;
          if (room && room.hostUid === uid) {
            l.cb(Object.entries(db.commands[l.roomId] || {}).map(([id, data]) => ({ id, ...clone(data) })));
          } else if (l.onError) l.onError(deny());
        }
      } catch (e) { /* listener lỗi không được phá tab khác */ }
    });
  };
  const save = (db) => {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    try { if (bc) bc.postMessage({ t: 'db' }); } catch (e) { /* ignore */ }
    setTimeout(emitAll, 0);
  };
  if (bc) {
    bc.addEventListener('message', (ev) => {
      const d = ev.data || {};
      if (d.t === 'db') emitAll();
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (ev) => {
      if (ev && ev.key === DB_KEY) emitAll();
    });
  }

  const kioskOf = (db, kioskId) => db.kiosks[kioskId] || null;
  const channelKey = (kioskId, channelId) => `${kioskId}/${channelId}`;
  const channelOf = (db, kioskId, channelId) => db.channels[channelKey(kioskId, channelId)] || null;

  const transport = {
    kind: 'mock',
    getUid: () => uid,
    timestamp: (ms) => ms,
    serverTimestamp: () => Date.now(),

    // ---- Kiosk v3 (mô phỏng firestore.rules RemoteKiosks) ----
    async registerKiosk(kioskId, data) {
      const db = load();
      if (!kioskId || !data || typeof data !== 'object') throw deny('invalid-argument');
      if (data.hostUid !== uid) throw deny();
      if (typeof data.hostProof !== 'string' || data.hostProof.length !== 32 ||
          typeof data.activeChannelId !== 'string' || data.activeChannelId.length !== 32) {
        throw deny('invalid-argument');
      }
      if (hasPhiKeys(data)) throw deny('PHI');
      const existing = kioskOf(db, kioskId);
      if (existing) {
        const isOwner = existing.hostUid === uid;
        const reclaim = data.hostProof === existing.hostProof && data.hostUid === uid;
        if (!isOwner && !reclaim) throw deny();
      }
      db.kiosks[kioskId] = {
        ...clone(data),
        hostUid: data.hostUid,
        hostProof: existing && existing.hostUid !== uid ? existing.hostProof : data.hostProof,
        updatedAt: Number(data.updatedAt || Date.now()),
      };
      if (db.kiosks[kioskId].revoked) {
        for (const key of Object.keys(db.channels)) {
          if (key.startsWith(`${kioskId}/`)) db.channels[key].status = 'revoked';
        }
      }
      save(db);
    },

    async updateKiosk(kioskId, patch) {
      const db = load();
      const kiosk = kioskOf(db, kioskId);
      if (!kiosk) throw deny('not-found');
      const p = clone(patch || {});
      const isOwner = kiosk.hostUid === uid;
      const reclaim = p.hostUid === uid && p.hostProof === kiosk.hostProof;
      if (!isOwner && !reclaim) throw deny();
      if (hasPhiKeys(p)) throw deny('PHI');
      if (p.hostProof !== undefined && p.hostProof !== kiosk.hostProof && !isOwner) throw deny();
      if (p.hostProof !== undefined && (typeof p.hostProof !== 'string' || p.hostProof.length !== 32)) throw deny();
      if (p.activeChannelId !== undefined &&
          (typeof p.activeChannelId !== 'string' || p.activeChannelId.length !== 32)) throw deny();
      const next = { ...kiosk, ...p };
      if (reclaim && !isOwner) next.hostUid = uid;
      next.updatedAt = Number(p.updatedAt !== undefined ? p.updatedAt : Date.now());
      db.kiosks[kioskId] = next;
      if (next.revoked) {
        for (const key of Object.keys(db.channels)) {
          if (key.startsWith(`${kioskId}/`)) {
            db.channels[key] = { ...db.channels[key], status: 'revoked', mirror: null };
          }
        }
        for (const key of Object.keys(db.commands)) {
          if (key.startsWith(`${kioskId}/`)) db.commands[key] = {};
        }
      }
      save(db);
    },

    async setChannel(kioskId, channelId, data) {
      const db = load();
      const kiosk = kioskOf(db, kioskId);
      if (!kiosk) throw deny('not-found');
      if (kiosk.hostUid !== uid) throw deny();
      if (!channelId || !data || typeof data !== 'object') throw deny('invalid-argument');
      if (data.hostUid !== uid) throw deny();
      if (!['online', 'revoked'].includes(data.status)) throw deny('invalid-argument');
      if (hasPhiKeys(data) || (data.mirror && hasPhiKeys(data.mirror))) throw deny('PHI');
      db.channels[channelKey(kioskId, channelId)] = { ...clone(data), hostUid: uid };
      save(db);
    },

    async updateChannel(kioskId, channelId, patch) {
      const db = load();
      const kiosk = kioskOf(db, kioskId);
      if (!kiosk) throw deny('not-found');
      if (kiosk.hostUid !== uid) throw deny();
      const key = channelKey(kioskId, channelId);
      if (!db.channels[key]) throw deny('not-found');
      const p = clone(patch || {});
      if (p.hostUid !== undefined && p.hostUid !== uid) throw deny();
      if (p.status !== undefined && !['online', 'revoked'].includes(p.status)) throw deny();
      if (hasPhiKeys(p) || (p.mirror && hasPhiKeys(p.mirror))) throw deny('PHI');
      db.channels[key] = { ...db.channels[key], ...p, hostUid: uid };
      if (p.status === 'revoked' && channelId === kiosk.activeChannelId) {
        db.commands[key] = {};
      }
      save(db);
    },

    async probeChannel(kioskId, channelId) {
      const db = load();
      const kiosk = kioskOf(db, kioskId);
      const ch = channelOf(db, kioskId, channelId);
      if (!kiosk) return null;
      if (kiosk.hostUid === uid) return ch ? clone(ch) : null;
      if (ch && ch.status === 'online' && !kiosk.revoked && kiosk.activeChannelId === channelId) {
        return clone(ch);
      }
      if (!ch && !kiosk.revoked && kiosk.activeChannelId === channelId) return null;
      throw deny();
    },

    onChannel(kioskId, channelId, cb, onError) {
      const entry = { kind: 'channel', kioskId, channelId, cb, onError };
      listeners.push(entry);
      setTimeout(() => {
        try {
          const db = load();
          const kiosk = kioskOf(db, kioskId);
          const ch = channelOf(db, kioskId, channelId);
          if (!kiosk) { cb(null); return; }
          if (kiosk.hostUid === uid) { cb(ch ? clone(ch) : null); return; }
          if (ch && ch.status === 'online' && !kiosk.revoked && kiosk.activeChannelId === channelId) {
            cb(clone(ch)); return;
          }
          if (!ch && !kiosk.revoked && kiosk.activeChannelId === channelId) { cb(null); return; }
          if (onError) onError(deny());
        } catch (e) { /* ignore */ }
      }, 0);
      return () => {
        const i = listeners.indexOf(entry);
        if (i >= 0) listeners.splice(i, 1);
      };
    },

    onCommands(kioskOrRoom, channelOrCb, cbOrOnError, maybeOnError) {
      if (typeof channelOrCb === 'string') {
        const kioskId = kioskOrRoom;
        const channelId = channelOrCb;
        const cb = cbOrOnError;
        const onError = maybeOnError;
        const entry = { kind: 'kioskCommands', kioskId, channelId, cb, onError };
        listeners.push(entry);
        setTimeout(() => {
          try {
            const db = load();
            const kiosk = kioskOf(db, kioskId);
            if (kiosk && kiosk.hostUid === uid) {
              const map = db.commands[channelKey(kioskId, channelId)] || {};
              cb(Object.entries(map).map(([id, data]) => ({ id, ...clone(data) })));
            } else if (onError) onError(deny());
          } catch (e) { /* ignore */ }
        }, 0);
        return () => {
          const i = listeners.indexOf(entry);
          if (i >= 0) listeners.splice(i, 1);
        };
      }
      const roomId = kioskOrRoom;
      const cb = channelOrCb;
      const onError = cbOrOnError;
      const entry = { kind: 'roomCommands', roomId, cb, onError };
      listeners.push(entry);
      setTimeout(() => {
        try {
          const db = load();
          const room = db.rooms[roomId] || null;
          if (room && room.hostUid === uid) {
            cb(Object.entries(db.commands[roomId] || {}).map(([id, data]) => ({ id, ...clone(data) })));
          } else if (onError) onError(deny());
        } catch (e) { /* ignore */ }
      }, 0);
      return () => {
        const i = listeners.indexOf(entry);
        if (i >= 0) listeners.splice(i, 1);
      };
    },

    async addCommand(kioskOrRoom, channelOrData, maybeData) {
      if (arguments.length >= 3 && typeof channelOrData === 'string') {
        const kioskId = kioskOrRoom;
        const channelId = channelOrData;
        const data = maybeData || {};
        const db = load();
        const kiosk = kioskOf(db, kioskId);
        if (!kiosk) throw deny('not-found');
        const ch = channelOf(db, kioskId, channelId);
        if (data.senderUid !== uid) throw deny();
        if (!CMD_WHITELIST.includes(data.type)) throw deny();
        if (!Number.isInteger(data.seq)) throw deny();
        if (!Number.isFinite(Number(data.createdAt)) || !Number.isFinite(Number(data.expiresAt))) throw deny();
        if (!data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload) ||
            Object.keys(data.payload).length > 6) throw deny();
        if (hasPhiKeys(data) || hasPhiKeys(data.payload)) throw deny('PHI');
        if (kiosk.revoked || kiosk.activeChannelId !== channelId || !ch || ch.status !== 'online') {
          throw deny();
        }
        const key = channelKey(kioskId, channelId);
        db.commands[key] = db.commands[key] || {};
        const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        db.commands[key][id] = clone(data);
        save(db);
        return id;
      }
      const roomId = kioskOrRoom;
      const data = channelOrData;
      const db = load();
      const room = db.rooms[roomId] || null;
      if (!room) throw deny('not-found');
      if (room.status !== 'paired') throw deny();
      if (room.remoteUid !== uid || data.senderUid !== uid) throw deny();
      if (room.expiresAt && Date.now() >= room.expiresAt) throw deny();
      if (!CMD_WHITELIST.includes(data.type)) throw deny();
      db.commands[roomId] = db.commands[roomId] || {};
      const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      db.commands[roomId][id] = clone(data);
      save(db);
    },

    async deleteCommand(kioskOrRoom, channelOrCmdId, maybeCmdId) {
      if (arguments.length >= 3 && typeof channelOrCmdId === 'string') {
        const kioskId = kioskOrRoom;
        const channelId = channelOrCmdId;
        const cmdId = maybeCmdId;
        const db = load();
        const kiosk = kioskOf(db, kioskId);
        if (!kiosk || kiosk.hostUid !== uid) throw deny();
        const key = channelKey(kioskId, channelId);
        if (db.commands[key]) delete db.commands[key][cmdId];
        save(db);
        return;
      }
      const roomId = kioskOrRoom;
      const cmdId = channelOrCmdId;
      const db = load();
      const room = db.rooms[roomId] || null;
      if (room && room.hostUid !== uid) throw deny();
      if (db.commands[roomId]) delete db.commands[roomId][cmdId];
      save(db);
    },

    async clearCommands(kioskOrRoom, maybeChannelId) {
      if (arguments.length >= 2 && typeof maybeChannelId === 'string') {
        const kioskId = kioskOrRoom;
        const channelId = maybeChannelId;
        const db = load();
        const kiosk = kioskOf(db, kioskId);
        if (!kiosk || kiosk.hostUid !== uid) throw deny();
        db.commands[channelKey(kioskId, channelId)] = {};
        save(db);
        return;
      }
      const roomId = kioskOrRoom;
      const db = load();
      const room = db.rooms[roomId] || null;
      if (room && room.hostUid !== uid) throw deny();
      db.commands[roomId] = {};
      save(db);
    },

    // ---- Legacy RemoteRooms (giữ tương thích nội bộ) ----
    async setRoom(roomId, data) {
      const db = load();
      if (db.rooms[roomId] && db.rooms[roomId].hostUid !== uid) throw deny();
      db.rooms[roomId] = { ...clone(data), hostUid: data.hostUid || uid };
      save(db);
    },
    async updateRoom(roomId, patch) {
      const db = load();
      const room = db.rooms[roomId] || null;
      if (!room) throw deny('not-found');
      if (room.hostUid !== uid) throw deny();
      db.rooms[roomId] = { ...room, ...clone(patch) };
      save(db);
    },
    async probeRoom(roomId) {
      const db = load();
      const room = db.rooms[roomId] || null;
      if (!room) throw deny();
      if (room.hostUid === uid || room.remoteUid === uid) return clone(room);
      throw deny();
    },
    onRoom(roomId, cb, onError) {
      const entry = { kind: 'room', roomId, cb, onError };
      listeners.push(entry);
      setTimeout(() => {
        try {
          const db = load();
          const room = db.rooms[roomId] || null;
          if (room && (room.hostUid === uid || room.remoteUid === uid)) cb(clone(room));
          else if (onError) onError(deny());
        } catch (e) { /* ignore */ }
      }, 0);
      return () => {
        const i = listeners.indexOf(entry);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    onJoinRequests(roomId, cb, onError) {
      const entry = { kind: 'join', roomId, cb, onError };
      listeners.push(entry);
      setTimeout(() => {
        try {
          const db = load();
          const room = db.rooms[roomId] || null;
          if (room && room.hostUid === uid) cb(Object.entries(db.joinRequests[roomId] || {}).map(([id, data]) => ({ id, ...clone(data) })));
          else if (onError) onError(deny());
        } catch (e) { /* ignore */ }
      }, 0);
      return () => {
        const i = listeners.indexOf(entry);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    async createJoinRequest(roomId, reqUid, data) {
      const db = load();
      const room = db.rooms[roomId] || null;
      if (!room) throw deny('not-found');
      if (reqUid !== uid || data.uid !== uid) throw deny();
      if (room.status !== 'waiting' || room.remoteUid != null) throw deny();
      if (data.secret !== room.pairSecret) throw deny();
      if (room.expiresAt && Date.now() >= room.expiresAt) throw deny();
      db.joinRequests[roomId] = db.joinRequests[roomId] || {};
      db.joinRequests[roomId][reqUid] = { ...clone(data), uid: reqUid };
      save(db);
    },
    async deleteJoinRequest(roomId, reqUid) {
      const db = load();
      const room = db.rooms[roomId] || null;
      if (!room) return;
      if (room.hostUid !== uid && reqUid !== uid) throw deny();
      if (db.joinRequests[roomId]) delete db.joinRequests[roomId][reqUid];
      save(db);
    },
    async clearJoinRequests(roomId) {
      const db = load();
      const room = db.rooms[roomId] || null;
      if (room && room.hostUid !== uid) throw deny();
      db.joinRequests[roomId] = {};
      save(db);
    },
  };

  // Tuần tự hoá đọc-sửa-ghi localStorage giữa các tab (Host heartbeat vs
  // phone addCommand): thiếu lock, một lần ghi đè cả DB có thể nuốt lệnh
  // SELECT_TEST khiến Host đứng ở bài trước (vd neuro-okn) và mirror lệch.
  const DB_LOCK = '__remote_mock_db_v1_lock';
  const withDbLock = (fn) => async (...args) => {
    if (typeof navigator !== 'undefined' && navigator.locks &&
        typeof navigator.locks.request === 'function') {
      return navigator.locks.request(DB_LOCK, () => fn(...args));
    }
    return fn(...args);
  };
  [
    'registerKiosk', 'updateKiosk', 'setChannel', 'updateChannel',
    'addCommand', 'deleteCommand', 'clearCommands',
    'setRoom', 'updateRoom', 'createJoinRequest', 'deleteJoinRequest', 'clearJoinRequests',
  ].forEach((name) => {
    if (typeof transport[name] === 'function') {
      const orig = transport[name].bind(transport);
      transport[name] = withDbLock(orig);
    }
  });
  window.__remoteTransportFactory = () => transport;
};
function check(name, pass, extra = '') {
  results.push({ name, pass: !!pass, extra });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
}

/**
 * [FLAKE-1] Chờ theo điều kiện thay cho waitForTimeout cố định.
 * Chỉ chờ đúng trạng thái mà assert ngay sau đó đọc; KHÔNG nới assert.
 * - polling theo ms (không dùng rAF): tab điện thoại hay ở nền, rAF bị treo.
 * - Hết giờ → log WAIT-TIMEOUT nêu rõ điều kiện + thời gian, trả false và để
 *   check ngay sau đó tự FAIL với extra như cũ (không ném lỗi làm chết suite).
 * - timeoutMs luôn ≥ giá trị waitForTimeout cũ tương ứng (không chặt hơn).
 */
async function waitForUi(target, label, fn, arg, timeoutMs) {
  const started = Date.now();
  try {
    await target.waitForFunction(fn, arg, { timeout: timeoutMs, polling: 100 });
    return true;
  } catch (e) {
    console.log(`WAIT-TIMEOUT  ${label} — không đạt điều kiện sau ${Date.now() - started}ms (timeout ${timeoutMs}ms)`);
    return false;
  }
}

/**
 * [FLAKE-1b] Như waitForUi nhưng cho mirror điện thoại: nếu hết giờ mà điện
 * thoại chưa hiện trạng thái, gọi đường reconnect có sẵn của app
 * (`__remoteClient._probeOnce`) đúng 1 lần rồi chờ tiếp — transport mock có
 * thể lỡ 1 sự kiện khi tab bị ẩn lâu (pattern đã dùng cho VA/NEXT-PREV).
 * KHÔNG đổi assert: chỉ đọc lại đúng trạng thái thật của room.
 */
async function waitPhoneMirror(target, label, fn, argOrTimeout, maybeTimeout) {
  // Hỗ trợ cả chữ ký 4 đối số (target, label, fn, timeoutMs) và 5 đối số
  // (target, label, fn, arg, timeoutMs) — truyền đúng arg vào waitForFunction.
  let arg = null;
  let timeoutMs;
  if (typeof argOrTimeout === 'number') {
    timeoutMs = argOrTimeout;
  } else {
    arg = argOrTimeout === undefined ? null : argOrTimeout;
    timeoutMs = maybeTimeout;
  }
  if (await waitForUi(target, label, fn, arg, timeoutMs)) return true;
  await target.evaluate(() => {
    const c = window.__remoteClient;
    if (!c) return;
    if (c.protocol === 'legacy') c._probeOnce && c._probeOnce();
    else c._refreshChannel && c._refreshChannel();
  });
  return waitForUi(target, `${label} (đọc lại room sau khi mirror bị lỡ)`, fn, arg, timeoutMs);
}

/**
 * [FLAKE-4] Retry đúng 1 lần cho check thuộc 2 họ flake đã biết.
 * `run()` phải idempotent: chỉ chờ lại + đọc lại trạng thái (không click lại
 * toggle, không tạo lại dữ liệu) để lần 2 không đảo ngược hành động lần 1.
 * Lần 1 fail + lần 2 pass → PASS nhưng đếm riêng FLAKY-PASS trong RESULT.
 */
let flakyPasses = 0;
async function checkRetry(name, flakeSig, run) {
  const first = await run();
  if (first.pass) {
    check(name, true, first.extra);
    return;
  }
  console.log(`FLAKY-RETRY  ${name} — lần 1 FAIL (${flakeSig})`);
  const second = await run();
  if (second.pass) {
    flakyPasses += 1;
    check(name, true, `FLAKY-PASS (chữ ký lần 1: ${flakeSig}) — lần 2: ${second.extra}`);
    return;
  }
  check(name, false, `lần 1: ${first.extra} | lần 2 (retry): ${second.extra}`);
}

async function waitServer(url, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      // Kiểm tra đúng app (tránh nhầm cổng đang có service khác, vd OpenChamber)
      const html = await res.text();
      if (res.ok && /Mắt Cầu Vồng|id="display-board"/.test(html)) return true;
    } catch (_) { /* chưa lên */ }
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

/** [B9] Chờ relay LAN thật lên (spawn python3) — chỉ đọc /health, không ghi gì. */
async function waitRelayHealth(port, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) return data;
      }
    } catch (_) { /* chưa lên */ }
    await new Promise(r => setTimeout(r, 150));
  }
  return null;
}

async function dismissCalibrationGate(page) {
  // Dialog chào mừng hiệu chuẩn (bản sạch) và gate "Xem demo" đều là confirm.
  const cancel = page.locator('.global-dialog-cancel:visible');
  if (await cancel.count()) {
    await cancel.first().click();
    await page.waitForTimeout(400);
    return true;
  }
  return false;
}

/**
 * [B6] Đọc manifest precache + tên 4 cache bucket từ CHÍNH mã nguồn SW.
 *
 * - `sw-precache.js` do `scripts/gen-sw-manifest.js` sinh (npm run sw:gen).
 * - `sw.js` khai báo tên bucket STATIC/ISHIHARA/VENDOR.
 *
 * Test B6 assert số file + nội dung cache theo manifest thật này, KHÔNG
 * hardcode 103/42/25/2: khi thêm/bớt file mà chạy lại `npm run sw:gen`,
 * test tự theo manifest mới (đúng tinh thần plan §1.2).
 */
function readSwExpectations() {
  const vm = require('vm');
  const manifestCtx = { self: {} };
  vm.createContext(manifestCtx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sw-precache.js'), 'utf8'), manifestCtx);
  const manifest = manifestCtx.self;
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const pick = (name) => {
    const m = new RegExp(`const\\s+${name}\\s*=\\s*'([^']+)'`).exec(swSrc);
    return m ? m[1] : null;
  };
  return {
    version: manifest.PRECACHE_VERSION,
    appCache: manifest.APP_CACHE,
    appShell: manifest.PRECACHE_APP_SHELL.slice(),
    staticAssets: manifest.PRECACHE_STATIC_ASSETS.slice(),
    ishihara: manifest.PRECACHE_ISHIHARA.slice(),
    vendor: manifest.PRECACHE_VENDOR.slice(),
    cacheNames: {
      static: pick('STATIC_ASSET_CACHE'),
      ishihara: pick('ISHIHARA_ASSET_CACHE'),
      vendor: pick('VENDOR_CACHE'),
    },
  };
}

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  let server = null;

  if (!BASE_URL) {
    if (!PORT) PORT = await getFreePort();
    BASE_URL = `http://localhost:${PORT}/`;
    server = spawn('python3', ['-m', 'http.server', String(PORT)], {
      cwd: ROOT, stdio: 'ignore', detached: true,
    });
    server.unref();
    if (!(await waitServer(BASE_URL))) {
      console.error('Không start được server tĩnh tại', BASE_URL);
      process.exit(1);
    }
  }

  // Multi-tab Remote: tắt throttle tab nền của Chromium — test cố tình chạy
  // Host/Remote ở tab nền; app thật luôn có ít nhất 1 tab foreground.
  const browser = await chromium.launch({
    headless: !process.env.HEADED,
    args: [
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      // [B9] Chrome 147+ chặn WebSocket HTTPS-public → loopback/LAN bằng
      // Local Network Access và KHÔNG hiện prompt cho WebSocket. Kiosk thật
      // được cài policy LoopbackNetworkAllowedForUrls (tools/lan-relay/chrome-policy);
      // test mô phỏng quyền đó bằng flag, không nới bất kỳ assert nào.
      '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets',
    ],
  });
  const cacheBust = process.env.TEST_CACHE_BUST === '1';
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  if (cacheBust) {
    // Dev CDN có thể còn cache asset cũ (max-age 4h). Bust query + vô hiệu SW
    // (stub, không chặn) để test đúng code mới mà không sinh lỗi console.
    await context.addInitScript(() => {
      try {
        // Stub TRUNG THỰC: không có SW thật (active=null) nên app không thể
        // __pwaReady; nhưng update() phải đi qua bộ đếm __pwaUpdateCalls và
        // addEventListener/dispatchEvent phải hoạt động thật (EventTarget nội
        // bộ) để test controllerchange kiểm chứng đúng guard của app.
        const regTarget = new EventTarget();
        const reg = {
          scope: '/',
          addEventListener: (...a) => regTarget.addEventListener(...a),
          removeEventListener: (...a) => regTarget.removeEventListener(...a),
          dispatchEvent: (e) => regTarget.dispatchEvent(e),
          update() {
            window.__pwaUpdateCalls = (Number(window.__pwaUpdateCalls) || 0) + 1;
            return Promise.resolve();
          },
          installing: null, waiting: null, active: null,
        };
        const swTarget = new EventTarget();
        Object.defineProperty(navigator, 'serviceWorker', {
          configurable: true,
          value: {
            register: () => Promise.resolve(reg),
            ready: Promise.resolve(reg),
            controller: null,
            addEventListener: (...a) => swTarget.addEventListener(...a),
            removeEventListener: (...a) => swTarget.removeEventListener(...a),
            dispatchEvent: (e) => swTarget.dispatchEvent(e),
            getRegistration: () => Promise.resolve(reg),
            getRegistrations: () => Promise.resolve([reg]),
          },
        });
        window.__testSwStubbed = true;
      } catch (e) { /* trình duyệt không cho ghi đè: bỏ qua */ }
    });
    const origin = new URL(BASE_URL).origin;
    const cb = `cb=${Date.now()}`;
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== origin) return route.continue();
      u.searchParams.set('__cb', cb);
      return route.continue({ url: u.toString() });
    });
  }
  // Stub Firestore trong bộ nhớ cho Remote (2 tab), KHÔNG ghi dữ liệu thật.
  await context.addInitScript(REMOTE_MOCK_INIT);
  // Đếm reg.update() của PWA (B3) mà không đổi hành vi app — chỉ instrumentation.
  await context.addInitScript(() => {
    try {
      const proto = window.ServiceWorkerRegistration && window.ServiceWorkerRegistration.prototype;
      window.__pwaUpdateCalls = 0;
      if (proto && typeof proto.update === 'function') {
        const originalUpdate = proto.update;
        proto.update = function patchedUpdate(...args) {
          window.__pwaUpdateCalls = (window.__pwaUpdateCalls || 0) + 1;
          return originalUpdate.apply(this, args);
        };
      }
    } catch (e) { /* môi trường không hỗ trợ — bỏ qua */ }
  });
  // Chặn Firebase: test không bao giờ ghi dữ liệu thật (khớp audit).
  await context.route('**/firestore.googleapis.com/**', r => r.abort());
  await context.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
  await context.route('**/securetoken.googleapis.com/**', r => r.abort());
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => consoleErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));

  try {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // [FLAKE-1] Chờ app boot xong (menu + UniversalInput + calibrator) thay vì ngủ 3500ms.
    await waitForUi(page, 'Boot: menu ≥20 + UniversalInput + calibrator sẵn sàng',
      () => document.querySelectorAll('.menu-item').length >= 20 && !!window.universalInput && !!window.__calibrator,
      null, 15000);
    await dismissCalibrationGate(page);

    // [UX 13/12] Bàn phím menu: mở menu bằng ~ / Home / ContextMenu / nút chuột
    // phụ phải bắt đầu tại ô đang sáng (bài đang mở) hoặc vị trí gần nhất —
    // KHÔNG nhảy về bánh răng "Cài đặt" (index 0 của nhóm .nav-btn trên header).
    const menuFocusState = () => page.evaluate(() => {
      const el = document.activeElement;
      const belongs = el && typeof el.closest === 'function'
        ? el.closest('.menu-item, .module-card, .nav-btn, [data-nav]')
        : null;
      const activeItem = document.querySelector('.menu-item.active');
      return {
        activeTest: activeItem ? activeItem.dataset.test || null : null,
        focusedId: el ? el.id || null : null,
        focusedTest: belongs && belongs.dataset ? belongs.dataset.test || null : null,
        focusedNav: belongs && belongs.dataset ? belongs.dataset.nav || null : null,
        rings: document.querySelectorAll('.menu-focus').length,
      };
    });
    const hideMenuAndBlur = () => page.evaluate(() => {
      const sidebar = document.getElementById('sidebar');
      if (sidebar) sidebar.classList.add('sidebar-hidden');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });

    await hideMenuAndBlur();
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(400);
    await page.keyboard.press('Backquote'); // đóng menu default, giữ trạng thái sạch
    await page.waitForTimeout(300);

    // Mở sẵn một bài KHÔNG phải bài đầu tiên để chắc chắn không phải "may mắn"
    // trùng index 0 (bánh răng Cài đặt) hay trùng bài mặc định ETDRS.
    await page.evaluate(() => document.querySelector('[data-test="near-vision-logmar"]').click());
    await page.waitForTimeout(600);
    await dismissCalibrationGate(page);
    await page.waitForFunction(
      () => !!document.querySelector('.menu-item.active[data-test="near-vision-logmar"]'),
      null, { timeout: 5000 }
    );

    await hideMenuAndBlur();
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(400);
    const openAtActive = await menuFocusState();
    check('BƯỚC 1 Mục 3: mở menu bằng phím ~ bắt đầu tại bài đang mở, không nhảy về bánh răng Cài đặt',
      openAtActive.activeTest === 'near-vision-logmar' &&
      openAtActive.focusedTest === openAtActive.activeTest &&
      openAtActive.focusedId !== 'settings-btn' && openAtActive.rings === 1,
      `active=${openAtActive.activeTest}, focusId=${openAtActive.focusedId}, ` +
      `focusTest=${openAtActive.focusedTest}, rings=${openAtActive.rings}`);

    // Đi sang ô bên cạnh → đóng → mở lại: phải ở đúng "vị trí gần nhất", không reset.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
    let movedFocus = await menuFocusState();
    if (!movedFocus.focusedTest || movedFocus.focusedTest === openAtActive.activeTest) {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(250);
      movedFocus = await menuFocusState();
    }
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(300);
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(400);
    const reopenedFocus = await menuFocusState();
    check('BƯỚC 1 Mục 3: đóng rồi mở lại menu bằng phím vẫn ở vị trí gần nhất (không reset về đầu)',
      !!movedFocus.focusedTest && reopenedFocus.focusedTest === movedFocus.focusedTest &&
      reopenedFocus.focusedId !== 'settings-btn',
      `moved=${movedFocus.focusedTest || movedFocus.focusedNav}, ` +
      `reopened=${reopenedFocus.focusedTest || reopenedFocus.focusedNav}`);

    // 390×844: menu overlay toàn màn hình vẫn phải bắt đầu đúng bài đang mở.
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(300);
    // Bấm lại đúng bài đang mở = đưa "vị trí gần nhất" về ô active một cách xác định.
    await page.evaluate(() => document.querySelector('[data-test="near-vision-logmar"]').click());
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await hideMenuAndBlur();
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(400);
    const open390 = await menuFocusState();
    check('BƯỚC 1 Mục 3 @390×844: mở menu bằng phím ~ vẫn bắt đầu tại bài đang mở',
      open390.activeTest === 'near-vision-logmar' &&
      open390.focusedTest === open390.activeTest &&
      open390.focusedId !== 'settings-btn',
      `active=${open390.activeTest}, focusId=${open390.focusedId}, focusTest=${open390.focusedTest}`);
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);

    const boot = await page.evaluate(() => ({
      title: document.title,
      menuItems: document.querySelectorAll('.menu-item').length,
      inputReady: !!window.universalInput,
      calibrator: !!window.__calibrator,
    }));
    check('Boot: menu + UniversalInput + calibrator sẵn sàng',
      boot.menuItems >= 20 && boot.inputReady && boot.calibrator, `${boot.menuItems} menu`);

    // Mở ETDRS (click bằng JS để không phụ thuộc layout sidebar)
    await page.evaluate(() => document.querySelector('[data-test="far-vision-etdrs"]').click());
    await page.waitForTimeout(600);
    await dismissCalibrationGate(page);
    // [FLAKE-1] Chờ ETDRS render xong thay vì ngủ 1200ms.
    await waitForUi(page, 'ETDRS: bảng chữ render trong #display-board',
      () => window.__state.currentTest === 'far-vision-etdrs' &&
        document.querySelectorAll('#display-board svg').length > 0, null, 8000);

    const render1 = await page.evaluate(() => ({
      svg: document.querySelectorAll('#display-board svg').length,
      step: window.__state.stepIndex,
    }));
    check('ETDRS render được (qua gate Xem demo)', render1.svg > 0, `${render1.svg} SVG`);

    // ================================================================
    // Đợt A #3 — ETDRS Host: chữ không chấm điểm click; click chữ/nền = chuyển bảng
    // ================================================================
    const readLetters = () => page.evaluate(() => Array.from(
      document.querySelectorAll('.etdrs-letter')
    ).map(el => el.getAttribute('aria-label')));
    const etdrsLetterAttrs = await page.evaluate(() => {
      const letters = Array.from(document.querySelectorAll('.etdrs-letter'));
      return {
        count: letters.length,
        roleButtons: letters.filter((el) => el.getAttribute('role') === 'button').length,
        tabbable: letters.filter((el) => el.hasAttribute('tabindex')).length,
        ariaPressed: letters.filter((el) => el.hasAttribute('aria-pressed')).length,
      };
    });
    check('ETDRS Host: chữ không còn role button/tabindex/aria-pressed (không chấm điểm bằng click)',
      etdrsLetterAttrs.count > 0 && etdrsLetterAttrs.roleButtons === 0 &&
      etdrsLetterAttrs.tabbable === 0 && etdrsLetterAttrs.ariaPressed === 0,
      `letters=${etdrsLetterAttrs.count}, roleBtn=${etdrsLetterAttrs.roleButtons}, tab=${etdrsLetterAttrs.tabbable}, ariaPressed=${etdrsLetterAttrs.ariaPressed}`);

    // Click chuột trái trên chữ → NEXT (như click nền), không chấm chữ sai.
    const letterClickBefore = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      letters: window.__getTestModule('far-vision-etdrs')._letters.slice(0, window.__getTestModule('far-vision-etdrs')._total).join(''),
    }));
    await page.locator('.etdrs-letter').first().click();
    await page.waitForTimeout(700);
    const letterClickAfter = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      return {
        step: window.__state.stepIndex,
        letters: m._letters.slice(0, m._total).join(''),
        wrong: document.querySelectorAll('.etdrs-letter[data-wrong="true"]').length,
        correct: m._correctCount,
      };
    });
    check('ETDRS Host: chuột trái trên chữ → chuyển bảng như nền, không đánh dấu sai',
      letterClickAfter.step === letterClickBefore.step + 1 &&
      letterClickAfter.letters !== letterClickBefore.letters &&
      letterClickAfter.wrong === 0 && letterClickAfter.correct === null,
      `step ${letterClickBefore.step}→${letterClickAfter.step}, letters ${letterClickBefore.letters}→${letterClickAfter.letters}, wrong=${letterClickAfter.wrong}, correct=${letterClickAfter.correct}`);

    // Chuột phải trên chữ → PREV (như click nền).
    const etdrsRightBefore = await page.evaluate(() => window.__state.stepIndex);
    await page.evaluate(() => {
      const el = document.querySelector('.etdrs-letter');
      el?.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, view: window, button: 2, buttons: 2,
      }));
    });
    await page.waitForTimeout(700);
    const etdrsRightAfter = await page.evaluate(() => window.__state.stepIndex);
    check('ETDRS Host: chuột phải trên chữ → PREV (lùi bảng)',
      etdrsRightAfter === etdrsRightBefore - 1,
      `step ${etdrsRightBefore}→${etdrsRightAfter}`);

    // Click chuột trái trên nền trống vùng bảng ETDRS → NEXT.
    const etdrsBlankPoint = await page.evaluate(() => {
      const area = document.getElementById('etdrs-chart-area');
      if (!area) return null;
      const r = area.getBoundingClientRect();
      const pts = [
        [r.left + 8, r.top + 8], [r.right - 8, r.top + 8],
        [r.left + 8, r.bottom - 8], [r.right - 8, r.bottom - 8],
      ];
      for (const [x, y] of pts) {
        const el = document.elementFromPoint(x, y);
        if (el && area.contains(el) && !el.closest('.etdrs-letter') && !el.closest('button')) {
          return { x, y, tag: el.tagName };
        }
      }
      return null;
    });
    const etdrsBlankBefore = await page.evaluate(() => window.__state.stepIndex);
    if (etdrsBlankPoint) {
      await page.mouse.click(etdrsBlankPoint.x, etdrsBlankPoint.y);
      await page.waitForTimeout(700);
    }
    const etdrsBlankAfter = await page.evaluate(() => window.__state.stepIndex);
    check('ETDRS Host: chuột trái trên nền trống → NEXT',
      !!etdrsBlankPoint && etdrsBlankAfter === etdrsBlankBefore + 1,
      etdrsBlankPoint
        ? `target=${etdrsBlankPoint.tag}, step ${etdrsBlankBefore}→${etdrsBlankAfter}`
        : 'không tìm được điểm nền trống');

    // ================================================================
    // UI 30/11 — chuyển hàng đổi 5 chữ + xóa dấu chữ sai (đường Remote)
    // ================================================================
    const rowA = await readLetters();
    await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      m._toggleLetterIndex(1, m._total || 5);
    });
    await page.waitForTimeout(150);
    const markedA = await page.evaluate(() => document.querySelectorAll('.etdrs-letter[data-wrong="true"]').length);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const rowB = await readLetters();
    // Chấm 1 chữ sai ở hàng mới rồi lùi lên — dấu sai không được mang sang hàng khác
    await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      m._toggleLetterIndex(0, m._total || 5);
    });
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(800);
    const rowBack = await readLetters();
    const marksBack = await page.evaluate(() => document.querySelectorAll('.etdrs-letter[data-wrong="true"]').length);
    check('ETDRS: chuyển xuống rồi lên đều random lại bộ chữ + xóa điểm hàng cũ',
      markedA > 0 && rowA.join('|') !== rowB.join('|') &&
      rowB.join('|') !== rowBack.join('|') && marksBack === 0,
      `marked=${markedA}, A≠B=${rowA.join('') !== rowB.join('')}, B≠Lên=${rowB.join('') !== rowBack.join('')}, marksBack=${marksBack}`);

    // Remote: mũi tên đổi hàng khi menu đóng
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const render2 = await page.evaluate(() => ({ step: window.__state.stepIndex }));
    check('Menu đóng: mũi tên đổi hàng thị lực', render2.step > render1.step,
      `step ${render1.step} → ${render2.step}`);

    // Mở menu bằng phím ` — mũi tên thuộc menu, không đổi bài
    await page.keyboard.press('`');
    await page.waitForTimeout(400);
    const openState = await page.evaluate(() => ({
      open: !document.getElementById('sidebar').classList.contains('sidebar-hidden'),
      step: window.__state.stepIndex,
    }));
    check('Phím ` mở menu', openState.open);
    check('Menu mở: mũi tên KHÔNG đổi bài test', openState.step === render2.step);

    // Đóng menu — phím phải hoạt động lại ngay (regression remote focus)
    await page.keyboard.press('`');
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const render4 = await page.evaluate(() => ({ step: window.__state.stepIndex }));
    check('Đóng menu: mũi tên đổi bài lại ngay (không kẹt focus)',
      render4.step > render2.step, `step ${render2.step} → ${render4.step}`);

    // ================================================================
    // P0 ETDRS — HUD dưới gọn 1–2 dòng, phiên khám, lưu OD/OS
    // ================================================================
    // 1) HUD dưới ETDRS: 1 hàng thao tác + 1 dòng ghi chú ngắn; bỏ hướng dẫn click chữ sai
    const etdrsPanelCompact = await page.evaluate(() => {
      const panel = document.getElementById('etdrs-score-panel');
      const bar = panel?.querySelector('.etdrs-panel__bar');
      const note = document.getElementById('etdrs-score-note');
      const hint = panel?.querySelector('.etdrs-panel__hint');
      const r = (el) => (el ? el.getBoundingClientRect() : null);
      const br = r(bar);
      const nr = r(note);
      const eye = r(document.getElementById('etdrs-eye'));
      const save = r(document.getElementById('etdrs-save-btn'));
      return {
        barH: br ? br.height : 999,
        noteH: nr ? nr.height : 999,
        // Cùng hàng: chồng theo trục dọc và cùng nằm trong thanh thao tác
        // (không so giao ngang vì eye ở đầu trái, save ở cuối phải của bar).
        sameRow: !!(eye && save && br) &&
          eye.right <= save.left + 1 &&
          eye.top >= br.top - 2 && save.bottom <= br.bottom + 2 &&
          !(eye.bottom <= save.top || save.bottom <= eye.top),
        noteText: note?.textContent.trim() || '',
        hint: !!hint,
        doc: !!document.getElementById('etdrs-doc-link'),
      };
    });
    check('Đợt A #3: HUD dưới ETDRS 2 dòng gọn (1 hàng thao tác + ghi chú ngắn), bỏ hướng dẫn click chữ sai',
      etdrsPanelCompact.barH <= 70 && etdrsPanelCompact.noteH <= 24 &&
      etdrsPanelCompact.sameRow && !etdrsPanelCompact.hint &&
      !/bấm chữ/i.test(etdrsPanelCompact.noteText) &&
      etdrsPanelCompact.noteText.length <= 60 && etdrsPanelCompact.doc,
      `bar=${etdrsPanelCompact.barH?.toFixed(0)}px, note=${etdrsPanelCompact.noteH?.toFixed(0)}px, sameRow=${etdrsPanelCompact.sameRow}, ` +
      `note="${etdrsPanelCompact.noteText}", hint=${etdrsPanelCompact.hint}, doc=${etdrsPanelCompact.doc}`);

    // 2) Chưa mở phiên khám → cảnh báo + nút Bắt đầu khám, KHÔNG toast thành công
    await page.evaluate(() => {
      window.__currentExam = null;
      const btn4 = document.querySelector('.etdrs-score-btn[data-correct="4"]');
      if (btn4) btn4.click();
    });
    await page.waitForTimeout(200);
    await page.evaluate(() => document.getElementById('etdrs-save-btn').click());
    await page.waitForTimeout(400);
    const noSession = await page.evaluate(() => ({
      warningVisible: (() => {
        const el = document.getElementById('etdrs-no-session');
        return !!el && !el.hidden && el.getBoundingClientRect().height > 0;
      })(),
      startBtn: !!document.getElementById('etdrs-start-exam-btn'),
      savedLabel: document.getElementById('etdrs-save-btn')?.textContent.trim(),
      successToast: /Đã lưu kết quả ETDRS/i.test(document.body.innerText),
    }));
    check('ETDRS: chưa mở phiên → cảnh báo + nút Bắt đầu khám, không toast giả',
      noSession.warningVisible && noSession.startBtn && !/^Đã lưu/.test(noSession.savedLabel || '') && !noSession.successToast,
      `warning=${noSession.warningVisible}, btn=${noSession.startBtn}, label=${noSession.savedLabel}, fakeToast=${noSession.successToast}`);

    // 3) Đã mở phiên → lưu đúng key OS/OD, nút "Đã lưu", khóa double-save
    await page.evaluate(() => {
      window.__smokeCaptures = [];
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') {
          window.__smokeCaptures.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
    });
    // --- P0-3: chọn mắt bằng .vt-segmented; đổi mắt khi còn điểm chưa lưu
    //     phải hỏi xác nhận (Hủy → giữ nguyên mắt + điểm; Đồng ý → đổi).
    const clickEye = (eye) => page.evaluate((e) => {
      const btn = document.querySelector(`#etdrs-eye [data-eye="${e}"]`);
      if (btn) btn.click();
    }, eye);
    // Chấm chắc chắn 1 dòng (không phụ thuộc số chữ hiển thị trên màn hẹp).
    await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      m._setCorrectCount(1, m._total || 5);
    });
    await clickEye('OS');
    await page.waitForTimeout(400);
    const eyeConfirm = page.locator('.global-dialog-confirm:visible');
    const hasConfirm = await eyeConfirm.count();
    let keepEye = null;
    if (hasConfirm) {
      await page.locator('.global-dialog-cancel:visible').first().click();
      await page.waitForTimeout(400);
      keepEye = await page.evaluate(() => ({
        eye: window.__getTestModule('far-vision-etdrs')._selectedEye,
        pressed: document.querySelector('#etdrs-eye [data-eye="OS"]')?.getAttribute('aria-pressed'),
        score: document.querySelectorAll('.etdrs-score-btn[aria-pressed="true"]').length,
      }));
    }
    check('P0-3 ETDRS: đổi mắt khi có điểm chưa lưu → hỏi xác nhận; Hủy giữ nguyên mắt + điểm',
      hasConfirm === 1 && keepEye && keepEye.eye === 'OD' &&
      keepEye.pressed === 'false' && keepEye.score === 1,
      `dialog=${hasConfirm}, eye=${keepEye?.eye}, pressedOS=${keepEye?.pressed}, score=${keepEye?.score}`);

    await clickEye('OS');
    await page.waitForTimeout(300);
    const confirmAgain = page.locator('.global-dialog-confirm:visible');
    if (await confirmAgain.count()) {
      await confirmAgain.first().click();
      await page.waitForTimeout(600);
    }
    const eyeAfter = await page.evaluate(() => ({
      eye: window.__getTestModule('far-vision-etdrs')._selectedEye,
      pressed: document.querySelector('#etdrs-eye [data-eye="OS"]')?.getAttribute('aria-pressed'),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    check('P0-3 ETDRS: xác nhận đổi mắt → segmented OS active, không tràn ngang',
      eyeAfter.eye === 'OS' && eyeAfter.pressed === 'true' && eyeAfter.overflowX <= 2,
      `eye=${eyeAfter.eye}, pressedOS=${eyeAfter.pressed}, overflowX=${eyeAfter.overflowX}`);

    await page.evaluate(() => document.querySelector('.etdrs-score-btn[data-correct="4"]')?.click());
    await page.evaluate(() => document.getElementById('etdrs-save-btn').click());
    await page.waitForTimeout(300);
    // Đổi mắt → randomize lại chữ, mở khóa lưu cho mắt OD (đã lưu OS nên
    // không còn điểm chưa lưu → không hỏi lại).
    await clickEye('OD');
    await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('.etdrs-score-btn[data-correct="5"]')?.click());
    await page.evaluate(() => document.getElementById('etdrs-save-btn').click());
    await page.waitForTimeout(300);
    const saves = await page.evaluate(() => ({
      captures: window.__smokeCaptures || [],
      label: document.getElementById('etdrs-save-btn')?.textContent.trim(),
      disabled: document.getElementById('etdrs-save-btn')?.disabled,
    }));
    const osCap = saves.captures.find(c => c.clinical_metrics && c.clinical_metrics['OS (Mắt trái)']);
    const odCap = saves.captures.find(c => c.clinical_metrics && c.clinical_metrics['OD (Mắt phải)']);
    check('ETDRS: lưu đúng key OS (Mắt trái) và OD (Mắt phải)',
      !!osCap && !!odCap && saves.captures.length === 2,
      `captures=${saves.captures.length}, OS=${!!osCap}, OD=${!!odCap}`);
    check('ETDRS: sau lưu nút "Đã lưu ✓" + khóa double-save',
      saves.label === 'Đã lưu ✓' && saves.disabled === true,
      `label=${saves.label}, disabled=${saves.disabled}`);

    // ================================================================
    // P1#3 — _saved reset khi đổi kính / đổi dòng
    // ================================================================
    await page.selectOption('#etdrs-lens', 'BCVA');
    await page.waitForTimeout(200);
    const afterLens = await page.evaluate(() => ({
      label: document.getElementById('etdrs-save-btn')?.textContent.trim(),
      disabled: document.getElementById('etdrs-save-btn')?.disabled,
    }));
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const afterRowMove = await page.evaluate(() => ({
      label: document.getElementById('etdrs-save-btn')?.textContent.trim(),
      disabled: document.getElementById('etdrs-save-btn')?.disabled,
    }));
    check('ETDRS: đổi kính/đổi dòng mở khóa nút lưu (bỏ nhãn Đã lưu)',
      afterLens.label === 'Lưu kết quả' && afterLens.disabled === false &&
      afterRowMove.label === 'Lưu kết quả' && afterRowMove.disabled === true,
      `kính=${afterLens.label}/${afterLens.disabled}, dòng=${afterRowMove.label}/${afterRowMove.disabled}`);
    await page.selectOption('#etdrs-lens', 'UCVA');
    await page.waitForTimeout(150);

    // ================================================================
    // P0#2 — ETDRS LogMAR 0.00 (20/20) phải lưu được cho CẢ OD lẫn OS
    // ================================================================
    await page.evaluate(() => {
      window.__smokeCaptures = [];
      window.__firestorePayloads = [];
      window.__toastLog = [];
      const origToast = window.showGlobalToast;
      window.showGlobalToast = (msg, type) => {
        window.__toastLog.push(msg);
        return origToast ? origToast.call(window, msg, type) : undefined;
      };
      window.__origDb = window.db;
      window.__origFirebase = window.firebase;
      window.__origEnsureAuth = window.__ensureFirebaseAuth;
      // [B4] Ghi Sessions đi qua Outbox → stub đúng các method flush dùng
      // (doc().get/set) + Auth để kiểm tra payload thật sự tới Firestore.
      window.firebase = {
        firestore: {
          FieldValue: { serverTimestamp: () => 'stub-ts' },
          Timestamp: { fromMillis: (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0, __ms: ms }) },
        },
      };
      window.__ensureFirebaseAuth = () => Promise.resolve('smoke-uid');
      const stubSessionRef = () => ({
        get: () => Promise.resolve({ exists: false }),
        set: (p) => {
          window.__firestorePayloads.push(JSON.parse(JSON.stringify(p)));
          return Promise.resolve();
        },
      });
      window.db = {
        collection: () => ({
          doc: () => ({
            get: () => Promise.resolve({ exists: true }),
            set: (p) => {
              window.__firestorePayloads.push(JSON.parse(JSON.stringify(p)));
              return Promise.resolve();
            },
            collection: () => ({
              doc: () => stubSessionRef(),
              add: (p) => {
                window.__firestorePayloads.push(JSON.parse(JSON.stringify(p)));
                return Promise.resolve();
              },
            }),
          }),
        }),
      };
      localStorage.setItem('currentPatientId', 'SMOKE_LOCAL');
      // Bỏ bản ghi ETDRS cũ trong ngày để điểm 20/20 không bị gộp trung bình
      // với lần đo khác — kiểm tra đúng phép đổi LogMAR→Decimal trên Dashboard.
      const sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
      sessions.forEach((s) => {
        if (s && s.patientId === 'SMOKE_LOCAL' && Array.isArray(s.therapy_records)) {
          s.therapy_records = s.therapy_records.filter(r => !r || r.test_id !== 'far-vision-etdrs');
        }
      });
      localStorage.setItem('emr_patient_sessions', JSON.stringify(sessions));
      // Purge cả RAM phiên hiện tại — addTherapyRecord merge ngược từ __currentExam.
      if (window.__currentExam) {
        window.__currentExam.therapy_records = (window.__currentExam.therapy_records || [])
          .filter(r => !r || r.test_id !== 'far-vision-etdrs');
        window.__currentExam.results = (window.__currentExam.results || [])
          .filter(r => !r || r.test_type !== 'ETDRS Distance VA');
      }
    });
    await page.evaluate(async () => {
      const mod = window.__getTestModule('far-vision-etdrs');
      const saveZero = async (eye) => {
        mod._selectedEye = eye;
        mod._syncEyeButtons();
        mod._resetSession();
        // 10 hàng trước đều 5/5 = 50 chữ; hàng LogMAR 0.00 thêm 5 chữ = 55.
        for (let i = 0; i < 10; i++) mod._history.set(i, { correct: 5, total: 5, logmar: 1.0 - i * 0.1 });
        window.__state.stepIndex = 10;
        await mod.render(10);
        document.querySelector('.etdrs-score-btn[data-correct="5"]')?.click();
        document.getElementById('etdrs-save-btn')?.click();
        await new Promise(r => setTimeout(r, 150));
      };
      await saveZero('OD');
      await saveZero('OS');
      // [B4] Payload đi qua IndexedDB Outbox → chờ flush xả lên "Firestore".
      for (let i = 0; i < 40; i++) {
        if (typeof window.OfflineSyncQueue?.flush === 'function') {
          await window.OfflineSyncQueue.flush();
        }
        if ((window.__firestorePayloads || []).length >= 2) break;
        await new Promise(r => setTimeout(r, 100));
      }
    });
    // Thử lưu lặp: nút disabled + phím S không được phát thêm bản ghi/toast
    await page.evaluate(() => document.getElementById('etdrs-save-btn')?.click());
    await page.keyboard.press('s');
    await page.waitForTimeout(350);
    const zero = await page.evaluate(() => {
      const caps = window.__smokeCaptures || [];
      const sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
      const entry = sessions.find(s => s && s.patientId === 'SMOKE_LOCAL');
      const recs = entry && Array.isArray(entry.therapy_records) ? entry.therapy_records : [];
      const etdrsRecs = recs.filter(r => r && r.test_id === 'far-vision-etdrs');
      const fs = window.__firestorePayloads || [];
      return {
        captures: caps.length,
        odCap: caps.some(c => c.clinical_metrics && c.clinical_metrics['OD (Mắt phải)'] === '0.00'),
        osCap: caps.some(c => c.clinical_metrics && c.clinical_metrics['OS (Mắt trái)'] === '0.00'),
        odLocal: etdrsRecs.some(r => r.metrics?.customData?.['OD (Mắt phải)'] === 0),
        osLocal: etdrsRecs.some(r => r.metrics?.customData?.['OS (Mắt trái)'] === 0),
        odFs: fs.some(p => p.test_id === 'far-vision-etdrs' && p.metrics?.['OD (Mắt phải)'] === 0),
        osFs: fs.some(p => p.test_id === 'far-vision-etdrs' && p.metrics?.['OS (Mắt trái)'] === 0),
        // [B4] Giờ đo phải là Timestamp.fromMillis(giờ đo lúc lưu), KHÔNG phải
        // serverTimestamp (tránh dời giờ đo lâm sàng sang giờ đồng bộ).
        tsFromMillis: fs.filter(p => p.test_id === 'far-vision-etdrs')
          .every(p => p.timestamp && typeof p.timestamp.__ms === 'number') &&
          fs.filter(p => p.test_id === 'far-vision-etdrs').length === 2,
        tsKeptClinical: fs.filter(p => p.test_id === 'far-vision-etdrs')
          .every(p => etdrsRecs.some(r => r.timestamp === p.timestamp.__ms)),
        updatedAtServer: fs.filter(p => p.test_id === 'far-vision-etdrs')
          .every(p => p.updatedAt === 'stub-ts'),
        toastCount: (window.__toastLog || []).filter(m => /ETDRS Distance VA/.test(m)).length,
      };
    });
    check('ETDRS: LogMAR 0.00 lưu được OD+OS vào emr_patient_sessions + payload Firestore',
      zero.captures === 2 && zero.odCap && zero.osCap &&
      zero.odLocal && zero.osLocal && zero.odFs && zero.osFs,
      `captures=${zero.captures}, capOD=${zero.odCap}, capOS=${zero.osCap}, localOD=${zero.odLocal}, localOS=${zero.osLocal}, fsOD=${zero.odFs}, fsOS=${zero.osFs}`);
    check('B4 outbox: payload gửi Firestore giữ giờ đo Timestamp.fromMillis + updatedAt serverTimestamp',
      zero.tsFromMillis === true && zero.tsKeptClinical === true && zero.updatedAtServer === true,
      `fromMillis=${zero.tsFromMillis}, giữGiờĐo=${zero.tsKeptClinical}, updatedAtServer=${zero.updatedAtServer}`);
    check('ETDRS: mỗi lần lưu đúng 1 toast; lưu lặp (nút/S) không phát thêm',
      zero.toastCount === 2,
      `toast=${zero.toastCount} cho 2 lần lưu, captures=${zero.captures}`);
    await page.evaluate(() => {
      window.db = window.__origDb;
      window.firebase = window.__origFirebase;
      window.__ensureFirebaseAuth = window.__origEnsureAuth;
    });

    // ================================================================
    // P0#3 — ETDRS lên Dashboard: Decimal hoá LogMAR, không rơi nhánh generic
    // ================================================================
    await page.evaluate(() => window.openDashboard());
    // [FLAKE-1] Chờ thẻ dashboard + Chart instance sẵn sàng thay vì ngủ 1200ms.
    await waitForUi(page, 'Dashboard: thẻ chart + Chart.js instance sẵn sàng',
      () => {
        const cards = Array.from(document.querySelectorAll('.dashboard-chart-card'));
        return cards.length > 0 && cards.every((c) => {
          const cv = c.querySelector('canvas');
          return !!(window.Chart && window.Chart.getChart && window.Chart.getChart(cv));
        });
      }, null, 8000);
    const dash = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.dashboard-chart-card'));
      return cards.map((card) => {
        const canvas = card.querySelector('canvas');
        const chart = (window.Chart && window.Chart.getChart) ? window.Chart.getChart(canvas) : null;
        return {
          title: (card.querySelector('h4')?.textContent || '').trim(),
          datasets: chart ? chart.data.datasets.map(d => ({ label: d.label, data: d.data })) : [],
        };
      });
    });
    const vaCard = dash.find(c => /Thị lực Xa \(Decimal\)/.test(c.title));
    const vaOD = vaCard && vaCard.datasets.find(d => /Thị lực Xa OD/.test(d.label));
    const genericDash = dash.some(c => /OD \(Mắt phải\)|OS \(Mắt trái\)/.test(c.title) ||
      c.datasets.some(d => /OD \(Mắt phải\)|OS \(Mắt trái\)/.test(d.label)));
    check('ETDRS: Dashboard vẽ đúng series Thị lực Xa OD (Decimal), không rơi nhánh generic',
      !!vaCard && !!vaOD && vaOD.data.includes(1) && !genericDash,
      `card=${vaCard ? vaCard.title : 'none'}, ODdata=${vaOD ? JSON.stringify(vaOD.data.slice(-2)) : 'none'}, generic=${genericDash}`);
    await page.evaluate(() => window.closeDashboard());
    await page.waitForTimeout(400);

    // ================================================================
    // P1#2 — ETDRS 390x844: HUD lớn vừa, nút Đổi chữ, tránh nút menu 90x90
    // ================================================================
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(900);
    const etdrs390 = await page.evaluate(() => {
      const hud = document.getElementById('etdrs-hud');
      const toggle = document.getElementById('menu-toggle-btn');
      const panel = document.getElementById('etdrs-score-panel');
      const shuffle = document.getElementById('etdrs-shuffle-btn');
      const logmarEl = document.getElementById('etdrs-logmar');
      const r = (el) => (el ? el.getBoundingClientRect() : null);
      const hr = r(hud), tr = r(toggle), pr = r(panel);
      const overlap = (a, b) => !!(a && b &&
        !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      return {
        hudVisible: !!hud && hr.top >= 0 && hr.bottom <= window.innerHeight + 1,
        hudOverflow: hud ? hud.scrollWidth - hud.clientWidth : 999,
        fontSize: logmarEl ? parseFloat(getComputedStyle(logmarEl).fontSize) : 0,
        shuffleVisible: !!shuffle && shuffle.offsetParent !== null,
        overlap: overlap(pr, tr),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    const lettersBeforeShuffle = await readLetters();
    await page.evaluate(() => document.getElementById('etdrs-shuffle-btn')?.click());
    await page.waitForTimeout(800);
    const lettersAfterShuffle = await readLetters();
    check('ETDRS 390x844: HUD lớn không tràn, có nút Đổi chữ, không đè nút menu',
      etdrs390.hudVisible && etdrs390.hudOverflow <= 2 && etdrs390.fontSize >= 24 &&
      etdrs390.shuffleVisible && !etdrs390.overlap && etdrs390.overflowX <= 2,
      `hud=${etdrs390.hudVisible}, overflowHUD=${etdrs390.hudOverflow}, font=${etdrs390.fontSize}px, shuffle=${etdrs390.shuffleVisible}, overlapMenu=${etdrs390.overlap}, overflowX=${etdrs390.overflowX}`);
    check('ETDRS mobile: nút Đổi chữ random lại bộ 5 chữ',
      lettersBeforeShuffle.length > 0 &&
      lettersAfterShuffle.join('|') !== lettersBeforeShuffle.join('|'),
      `${lettersBeforeShuffle.join('')} → ${lettersAfterShuffle.join('')}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'etdrs-390.png') });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(600);
    await page.evaluate(() => { window.__currentExam = null; });

    // ================================================================
    // Khoảng cách ETDRS — bài NHÌN XA phải dùng 4m, không kế thừa 0.4m
    // ================================================================
    await page.evaluate(() => {
      localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
      localStorage.setItem('vision_distance_far_m', '4');
      localStorage.setItem('vision_distance_near_m', '0.4');
      window.__calibrator.loadDistanceSettings();
      window.__calibrator.reloadFromStorage();
      window.__distCaps = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') {
          window.__distCaps.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
    });
    const openTest = async (testId) => {
      await page.evaluate((tid) => document.querySelector(`[data-test="${tid}"]`).click(), testId);
      // [FLAKE-1] Chờ bài render (#display-board có nội dung) thay vì ngủ 1100ms.
      await waitForUi(page, `Mở bài ${testId}: #display-board render xong`,
        (tid) => window.__state.currentTest === tid &&
          !!document.getElementById('display-board') &&
          document.getElementById('display-board').childElementCount > 0, testId, 8000);
      const gate = page.locator('.global-dialog-cancel:visible');
      if (await gate.count()) { await gate.first().click(); await page.waitForTimeout(600); }
    };

    // Trước đó đang mở ETDRS → chạy test Nhìn Gần (active 0.4m) → quay lại ETDRS.
    await openTest('near-vision-logmar');
    const nearDist = await page.evaluate(() => window.__calibrator.distanceM);
    await openTest('far-vision-etdrs');
    const etdrsFar = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('far-vision-etdrs');
      const letter = document.querySelector('.etdrs-letter');
      const letterW = letter ? parseFloat(letter.getAttribute('width')) : NaN;
      const arcMin = 5 * Math.pow(10, mod._currentLogMAR);
      const expected = cal.distanceM * 1000 * Math.tan((arcMin / 60) * (Math.PI / 180)) * (cal.ppi / 25.4);
      return {
        active: cal.distanceM,
        hudDistance: !!document.querySelector('[data-test="etdrs-distance"]'),
        rowIndicator: (document.getElementById('etdrs-row-indicator')?.textContent || '').trim(),
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        letterW, expected, logmar: mod._currentLogMAR,
      };
    });
    check('ETDRS dùng khoảng cách Nhìn Xa 4m sau test Nhìn Gần (HUD bỏ dòng khoảng cách + chip)',
      Math.abs(nearDist - 0.4) < 1e-6 && Math.abs(etdrsFar.active - 4) < 1e-6 &&
      etdrsFar.hudDistance === false && /Dòng\s*\d+\/14/.test(etdrsFar.rowIndicator) &&
      /4\s*m/.test(etdrsFar.chip),
      `near=${nearDist}, active=${etdrsFar.active}, hudDistance=${etdrsFar.hudDistance}, row="${etdrsFar.rowIndicator}", chip="${etdrsFar.chip}"`);
    check('ETDRS: cỡ optotype khớp công thức với 4m (không phải 0.4m)',
      Number.isFinite(etdrsFar.letterW) && Math.abs(etdrsFar.letterW - etdrsFar.expected) < 0.05 &&
      etdrsFar.expected > 100,
      `letter=${etdrsFar.letterW?.toFixed(2)}, expected(4m)=${etdrsFar.expected.toFixed(2)}, logMAR=${etdrsFar.logmar}`);

    // Active distance bị game Luyện tập đổi 0.4m SAU khi ETDRS đã render:
    // bản ghi EMR vẫn phải lưu khoảng cách đã áp dụng (4m).
    await page.evaluate(() => {
      window.__distCaps = [];
      window.__calibrator.distanceM = 0.4;
      const mod = window.__getTestModule('far-vision-etdrs');
      mod._saved = false;
      const total = mod._total || 5;
      const btn = Array.from(document.querySelectorAll('.etdrs-score-btn'))
        .find((b) => Number(b.dataset.correct) === total);
      btn?.click();
      document.getElementById('etdrs-save-btn')?.click();
    });
    await page.waitForTimeout(300);
    const savedFar = await page.evaluate(() => {
      const cap = (window.__distCaps || [])[0];
      return {
        saved: cap ? cap.clinical_metrics['Khoảng cách (m)'] : null,
        hudDistance: !!document.querySelector('[data-test="etdrs-distance"]'),
      };
    });
    check('ETDRS: bản ghi EMR lưu đúng khoảng cách Nhìn Xa đã áp dụng (4m), HUD không còn dòng khoảng cách',
      Number(savedFar.saved) === 4 && savedFar.hudDistance === false,
      `saved=${savedFar.saved}, hudDistance=${savedFar.hudDistance}`);

    // Bấm lại đúng bài đang mở (menu) sau khi active bị đổi 0.4m → phải trả 4m;
    // rồi render lại (mũi tên) cũng phải tính cỡ chữ theo 4m.
    await page.evaluate(() => { window.__calibrator.distanceM = 0.4; });
    await page.evaluate(() => document.querySelector('[data-test="far-vision-etdrs"]').click());
    await page.waitForTimeout(600);
    const sameTest = await page.evaluate(() => ({
      active: window.__calibrator.distanceM,
      chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
    }));
    await page.evaluate(() => { window.__calibrator.distanceM = 0.4; });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(900);
    const rerendered = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('far-vision-etdrs');
      const letter = document.querySelector('.etdrs-letter');
      const letterW = letter ? parseFloat(letter.getAttribute('width')) : NaN;
      const arcMin = 5 * Math.pow(10, mod._currentLogMAR);
      const expected = 4000 * Math.tan((arcMin / 60) * (Math.PI / 180)) * (cal.ppi / 25.4);
      return { active: cal.distanceM, letterW, expected };
    });
    check('ETDRS: bấm lại bài đang mở + render lại đều khôi phục khoảng cách 4m',
      Math.abs(sameTest.active - 4) < 1e-6 && /4\s*m/.test(sameTest.chip) &&
      Math.abs(rerendered.active - 4) < 1e-6 &&
      Math.abs(rerendered.letterW - rerendered.expected) < 0.05,
      `reclick=${sameTest.active}m "${sameTest.chip}", rerender=${rerendered.active}m, letter=${rerendered.letterW?.toFixed(2)} vs ${rerendered.expected.toFixed(2)}`);

    // ================================================================
    // P2#1 — resize khi active distance bị đổi 0.4m trong lúc ở ETDRS:
    // handler resize phải đi qua applyDistanceGroup() trước khi render lại.
    // ================================================================
    await page.evaluate(() => { window.__calibrator.distanceM = 0.4; });
    await page.setViewportSize({ width: 1440, height: 860 });
    // [FLAKE-1] Chờ handler resize áp lại khoảng cách Nhìn Xa 4m (qua
    // applyDistanceGroup) thay vì ngủ 1000ms.
    await waitForUi(page, 'Resize ETDRS: handler resize khôi phục 4m sau debounce',
      () => Math.abs(window.__calibrator.distanceM - 4) < 1e-6 &&
        Number(window.__getTestModule('far-vision-etdrs')?._appliedDistanceM) === 4, null, 5000);
    const resizeFar = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('far-vision-etdrs');
      const letter = document.querySelector('.etdrs-letter');
      const letterW = letter ? parseFloat(letter.getAttribute('width')) : NaN;
      const arcMin = 5 * Math.pow(10, mod._currentLogMAR);
      const expected = 4000 * Math.tan((arcMin / 60) * (Math.PI / 180)) * (cal.ppi / 25.4);
      return {
        active: cal.distanceM,
        applied: mod._appliedDistanceM,
        hudDistance: !!document.querySelector('[data-test="etdrs-distance"]'),
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        letterW, expected,
      };
    });
    check('ETDRS: resize khôi phục khoảng cách Nhìn Xa 4m qua applyDistanceGroup (không giữ 0.4m)',
      Math.abs(resizeFar.active - 4) < 1e-6 && Number(resizeFar.applied) === 4 &&
      resizeFar.hudDistance === false && /4\s*m/.test(resizeFar.chip) &&
      Number.isFinite(resizeFar.letterW) &&
      Math.abs(resizeFar.letterW - resizeFar.expected) < 0.05,
      `active=${resizeFar.active}m, applied=${resizeFar.applied}, hudDistance=${resizeFar.hudDistance}, chip="${resizeFar.chip}", letter=${resizeFar.letterW?.toFixed(2)} vs ${resizeFar.expected.toFixed(2)}`);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(800);

    // ================================================================
    // P2#2 — Demo chưa hiệu chuẩn: cỡ chữ + HUD + EMR phải cùng dùng
    // đúng distanceFarM đang cấu hình (2m), không lệch về fallback 4m.
    // ================================================================
    await page.evaluate(() => {
      try { sessionStorage.setItem('vision-demo-uncalibrated', '1'); } catch (e) { /* ignore */ }
      // Xóa cả localStorage lẫn cookie dự phòng (SettingsStore.remove).
      window.SettingsStore.remove('vision-therapy-cc-pxpermm');
      localStorage.setItem('vision_distance_far_m', '2');
      localStorage.setItem('vision_distance_near_m', '0.4');
      const cal = window.__calibrator;
      cal.loadDistanceSettings();
      cal.ppi = 0;
      cal.pxPerMm = 0;
      // Ép active lệch để lần bấm lại bài đang mở kích hoạt applyDistanceGroup
      // (nhóm FAR → 2m) + render lại ở chế độ demo.
      cal.distanceM = 0.4;
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
      window.__demoCaps = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') {
          window.__demoCaps.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
    });
    await openTest('far-vision-etdrs');
    const demo2m = await page.evaluate(() => {
      const mod = window.__getTestModule('far-vision-etdrs');
      const letter = document.querySelector('.etdrs-letter');
      const letterW = letter ? parseFloat(letter.getAttribute('width')) : NaN;
      // PPI ước lượng giống _estimatePPI() khi chưa hiệu chuẩn.
      const estPPI = Math.sqrt(screen.width * screen.width + screen.height * screen.height) / 24;
      const arcMin = 5 * Math.pow(10, mod._currentLogMAR);
      const expected = 2000 * Math.tan((arcMin / 60) * (Math.PI / 180)) * (estPPI / 25.4);
      return {
        calibrated: !!(window.__calibrator.ppi > 0),
        active: window.__calibrator.distanceM,
        applied: mod._appliedDistanceM,
        hudDistance: !!document.querySelector('[data-test="etdrs-distance"]'),
        badge: !!document.getElementById('etdrs-calib-badge'),
        letterW, expected,
      };
    });
    check('ETDRS demo (ppi=0, far=2m): cỡ chữ tính theo 2m, HUD không còn dòng "Đo tại"',
      demo2m.calibrated === false && Number(demo2m.applied) === 2 &&
      demo2m.hudDistance === false && demo2m.badge &&
      Number.isFinite(demo2m.letterW) &&
      Math.abs(demo2m.letterW - demo2m.expected) < 0.05,
      `active=${demo2m.active}, applied=${demo2m.applied}, hudDistance=${demo2m.hudDistance}, badge=${demo2m.badge}, letter=${demo2m.letterW?.toFixed(2)} vs expected(2m)=${demo2m.expected.toFixed(2)}`);
    await page.evaluate(() => {
      window.__demoCaps = [];
      const mod = window.__getTestModule('far-vision-etdrs');
      mod._saved = false;
      const total = mod._total || 5;
      Array.from(document.querySelectorAll('.etdrs-score-btn'))
        .find((b) => Number(b.dataset.correct) === total)?.click();
      document.getElementById('etdrs-save-btn')?.click();
    });
    await page.waitForTimeout(300);
    const demoSaved = await page.evaluate(() => {
      const cap = (window.__demoCaps || [])[0];
      return {
        saved: cap ? cap.clinical_metrics['Khoảng cách (m)'] : null,
        hudDistance: !!document.querySelector('[data-test="etdrs-distance"]'),
      };
    });
    check('ETDRS demo (far=2m): bản ghi EMR lưu đúng khoảng cách đã dùng trong công thức (2m), HUD không còn dòng khoảng cách',
      Number(demoSaved.saved) === 2 && demoSaved.hudDistance === false,
      `saved=${demoSaved.saved}, hudDistance=${demoSaved.hudDistance}`);

    // Khôi phục hiệu chuẩn + khoảng cách mặc định 4m cho các flow sau.
    await page.evaluate(() => {
      window.SettingsStore.set('vision-therapy-cc-pxpermm', '3.78');
      localStorage.setItem('vision_distance_far_m', '4');
      localStorage.setItem('vision_distance_near_m', '0.4');
      const cal = window.__calibrator;
      cal.reloadFromStorage();
      cal.loadDistanceSettings();
      cal.distanceM = 0.4; // để lần bấm lại bài dưới đây kích hoạt applyDistanceGroup + render
    });
    await page.evaluate(() => document.querySelector('[data-test="far-vision-etdrs"]').click());
    await page.waitForTimeout(800);

    // ================================================================
    // Dynamic vergence distance — Hợp thị động đo Nhìn Gần 0.4m,
    // không được kế thừa mặc định FAR 4m (prism→mm sai 10 lần).
    // ================================================================
    await openTest('dynamic-vergence');
    const dvNear = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('dynamic-vergence');
      const sidebar = document.getElementById('dv-sidebar');
      const red = mod && mod._redLayer;
      const cyan = mod && mod._cyanLayer;
      const marker = (sel) => getComputedStyle(document.querySelector(sel)).borderLeftColor;
      return {
        active: cal.distanceM,
        rendered: !!mod && !!sidebar,
        sidebar: (sidebar?.textContent || '').replace(/\s+/g, ' ').trim(),
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        direction: mod ? mod._direction : null,
        toggleText: (document.getElementById('btn-toggle-dir')?.textContent || '').trim(),
        pxPerMm: cal.pxPerMm,
        redFont: red ? parseFloat(getComputedStyle(red).fontSize) : NaN,
        cyanFont: cyan ? parseFloat(getComputedStyle(cyan).fontSize) : NaN,
        redGap: red ? parseFloat(getComputedStyle(red).gap) : NaN,
        menuGroup: document.querySelector('[data-test="dynamic-vergence"]')?.dataset.group,
        sidebarClass: sidebar ? sidebar.className : '',
        sidebarInlineBackground: sidebar ? sidebar.style.background : 'inline-ok',
        sidebarScrollH: sidebar ? sidebar.scrollHeight : 0,
        sidebarClientH: sidebar ? sidebar.clientHeight : 0,
        markers: [marker('[data-test="dv-result-blur"]'), marker('[data-test="dv-result-break"]'), marker('[data-test="dv-result-recovery"]')],
        blurHint: (document.querySelector('[data-test="dv-result-blur"] .dv-result__hint')?.textContent || '').trim(),
        eyewear: (document.querySelector('.dv-eyewear')?.textContent || '').trim(),
      };
    });
    const dvExpectedHeightMm = 2 * 0.4 * 1000 * Math.tan((((11.25 / 60) * Math.PI) / 180) / 2);
    const dvExpectedFont = dvExpectedHeightMm * dvNear.pxPerMm;
    check('Dynamic vergence: mở bài mặc định đo BI (nút + HUD đúng BI trước BO)',
      dvNear.rendered && dvNear.direction === 'BI' && /Đáy Trong \(BI\)/.test(dvNear.toggleText),
      `direction=${dvNear.direction}, toggle="${dvNear.toggleText}"`);
    check('Dynamic vergence: cỡ mục tiêu 20/45 ≈1,31mm theo pxPerMm+0,4m (trong 20/40–20/50, tăng từ 0,87mm)',
      Number.isFinite(dvNear.redFont) && Number.isFinite(dvNear.cyanFont) &&
      Math.abs(dvNear.redFont - dvExpectedFont) < 0.01 &&
      Math.abs(dvNear.cyanFont - dvExpectedFont) < 0.01 &&
      Math.abs(dvNear.redFont / dvNear.pxPerMm - dvExpectedHeightMm) < 0.005 &&
      dvNear.redFont / dvNear.pxPerMm > 0.87 &&
      dvNear.redFont / dvNear.pxPerMm > 1.16 &&
      dvNear.redFont / dvNear.pxPerMm < 1.46 &&
      Math.abs(dvNear.redGap - dvExpectedFont * 0.3) < 0.02 &&
      dvNear.redFont < 10,
      `font=${dvNear.redFont}px/${dvNear.cyanFont}px (expected ${dvExpectedFont.toFixed(3)}px @ ${dvNear.pxPerMm}px/mm), gap=${dvNear.redGap}px, heightMm=${(dvNear.redFont / dvNear.pxPerMm).toFixed(3)}`);
    check('Dynamic vergence: sidebar gọn không cuộn ở desktop 1600×900',
      dvNear.sidebarScrollH <= dvNear.sidebarClientH + 1,
      `scrollH=${dvNear.sidebarScrollH} <= clientH=${dvNear.sidebarClientH}`);
    check('Dynamic vergence: menu item nằm trong nhóm binocular (không còn pediatric)',
      dvNear.menuGroup === 'binocular',
      `group=${dvNear.menuGroup}`);
    check('Dynamic vergence: HUD dùng class/token app, 3 mốc Nhòe/Vỡ/Gộp vẫn phân biệt rõ',
      /dv-sidebar/.test(dvNear.sidebarClass) && !dvNear.sidebarInlineBackground &&
      dvNear.markers[0] === 'rgb(217, 119, 6)' &&
      dvNear.markers[1] === 'rgb(220, 38, 38)' &&
      dvNear.markers[2] === 'rgb(5, 150, 105)',
      `class="${dvNear.sidebarClass}", inlineBg="${dvNear.sidebarInlineBackground}", markers=${dvNear.markers.join(' / ')}`);
    check('Dynamic vergence: chú thích Blur đúng sinh lý + nhắc ĐỎ MẮT PHẢI / XANH MẮT TRÁI',
      /vượt giới hạn hợp thị thuần/.test(dvNear.blurHint) &&
      /bắt đầu huy động điều tiết/.test(dvNear.blurHint) &&
      /vẫn giữ đơn thị/.test(dvNear.blurHint) &&
      /ĐỎ MẮT PHẢI/.test(dvNear.eyewear) && /XANH MẮT TRÁI/.test(dvNear.eyewear),
      `hint="${dvNear.blurHint.slice(0, 90)}...", eyewear="${dvNear.eyewear}"`);
    check('Dynamic vergence distance: mở Hợp thị động → distanceM = 0.4m (Nhìn Gần)',
      Math.abs(dvNear.active - 0.4) < 1e-6 && dvNear.rendered,
      `active=${dvNear.active}m, rendered=${dvNear.rendered}`);
    check('Dynamic vergence distance: HUD hiển thị khoảng cách 0.4m',
      /Khoảng cách:\s*0\.4m/.test(dvNear.sidebar),
      `sidebar="${dvNear.sidebar.slice(0, 120)}"`);

    const dvPrism = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('dynamic-vergence');
      mod._currentPrism = 10;
      mod._direction = 'BO';
      mod._updateLayers();
      mod._updateHUD();
      const tx = (el) => {
        const m = /translateX\((-?[\d.]+)px\)/.exec(el?.style.transform || '');
        return m ? parseFloat(m[1]) : NaN;
      };
      const redX = tx(mod._redLayer);
      const cyanX = tx(mod._cyanLayer);
      const pxPerMm = cal.pxPerMm > 0 ? cal.pxPerMm : NaN;
      const totalMm = (Math.abs(redX) + Math.abs(cyanX)) / pxPerMm;
      return {
        active: cal.distanceM, redX, cyanX, pxPerMm, totalMm,
        prismLabel: (document.getElementById('dv-prism-val')?.textContent || '').trim(),
      };
    });
    check('Dynamic vergence distance: prism 10Δ tại 0.4m → độ lệch 40mm (không phải 400mm)',
      Math.abs(dvPrism.totalMm - 40) < 0.01 && dvPrism.totalMm < 100 &&
      dvPrism.prismLabel === '10Δ',
      `distance=${dvPrism.active}m, translate=${dvPrism.redX}/${dvPrism.cyanX}px, pxPerMm=${dvPrism.pxPerMm}, deviation=${dvPrism.totalMm?.toFixed(2)}mm, label=${dvPrism.prismLabel}`);

    const dvFallback = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('dynamic-vergence');
      const saved = cal.distanceM;
      cal.distanceM = 0;
      mod._currentPrism = 10;
      const used = mod._getDistanceM();
      const offset = mod._calcChannelOffset();
      const expected = (10 * 10 * 0.4 * cal.pxPerMm) / 2;
      cal.distanceM = saved;
      return { used, offset, expected, pxPerMm: cal.pxPerMm };
    });
    check('Dynamic vergence distance: calibrator chưa sẵn sàng → fallback 0.4m (không phải 1.0m)',
      Math.abs(dvFallback.used - 0.4) < 1e-9 &&
      Math.abs(dvFallback.offset - dvFallback.expected) < 0.01 &&
      dvFallback.offset < 100,
      `used=${dvFallback.used}m, offset=${dvFallback.offset?.toFixed(2)}px, expected(0.4m)=${dvFallback.expected?.toFixed(2)}px, pxPerMm=${dvFallback.pxPerMm}`);
    check('Dynamic vergence distance: chip "Đo tại" hiển thị cự ly gần 0.4m',
      /Đo tại:\s*0\.4\s*m/.test(dvNear.chip),
      `chip="${dvNear.chip}"`);

    // ================================================================
    // Trần lăng kính theo vùng vẽ thực tế + ẩn/hiện sidebar (1920/390)
    // ================================================================
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);
    const dvMax1920 = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const sidebar = document.getElementById('dv-sidebar');
      return {
        max: mod._calcMaxPrism(), width: mod._layersContainer.clientWidth,
        sidebarScrollH: sidebar ? sidebar.scrollHeight : 0,
        sidebarClientH: sidebar ? sidebar.clientHeight : 0,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'dynamic-vergence-1920.png') });
    const dvMax1920Hidden = await page.evaluate(() => {
      document.getElementById('dv-toggle-sidebar').click();
      return { hidden: window.__getTestModule('dynamic-vergence')._sidebarHidden };
    });
    await page.waitForTimeout(350);
    const dvMax1920HiddenMetrics = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      return { max: mod._calcMaxPrism(), width: mod._layersContainer.clientWidth };
    });
    await page.evaluate(() => document.getElementById('dv-toggle-sidebar').click());
    await page.waitForTimeout(350);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    const dvMax390 = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const sidebar = document.getElementById('dv-sidebar');
      return {
        max: mod._calcMaxPrism(), width: mod._layersContainer.clientWidth,
        sidebarScrollH: sidebar ? sidebar.scrollHeight : 0,
        sidebarClientH: sidebar ? sidebar.clientHeight : 0,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'dynamic-vergence-sidebar-390.png') });
    const dvCap390 = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._resetTest();
      mod._adjustPrism(9999);
      const hud = (document.getElementById('dv-prism-val')?.textContent || '').trim();
      mod._recordStep();
      return {
        max: mod._calcMaxPrism(),
        hud,
        recorded: mod._results.blur,
        hudBlur: (document.getElementById('dv-res-blur')?.textContent || '').trim(),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'dynamic-vergence-cap-390.png') });
    const dvMax390Hidden = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._resetTest();
      document.getElementById('dv-toggle-sidebar').click();
      return { hidden: mod._sidebarHidden };
    });
    await page.waitForTimeout(350);
    const dvMax390HiddenMetrics = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      return { max: mod._calcMaxPrism(), width: mod._layersContainer.clientWidth };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'dynamic-vergence-390.png') });

    check('Dynamic vergence: trần prism theo vùng vẽ thực tế (1920/390), ẩn HUD mở rộng vùng đo',
      dvMax1920.max > 0 && dvMax1920Hidden.hidden === true &&
      dvMax1920HiddenMetrics.max > dvMax1920.max &&
      dvMax390.max >= 0 && dvMax390Hidden.hidden === true &&
      dvMax390HiddenMetrics.max > dvMax390.max,
      `1920: ${dvMax1920.max}Δ (${dvMax1920.width}px) → ẩn ${dvMax1920HiddenMetrics.max}Δ (${dvMax1920HiddenMetrics.width}px); ` +
      `390: ${dvMax390.max}Δ (${dvMax390.width}px) → ẩn ${dvMax390HiddenMetrics.max}Δ (${dvMax390HiddenMetrics.width}px)`);
    check('Dynamic vergence: sidebar gọn không cuộn ở 1920×1080 và 390×844',
      dvMax1920.sidebarScrollH <= dvMax1920.sidebarClientH + 1 &&
      dvMax390.sidebarScrollH <= dvMax390.sidebarClientH + 1,
      `1920: scrollH=${dvMax1920.sidebarScrollH}/clientH=${dvMax1920.sidebarClientH}; ` +
      `390: scrollH=${dvMax390.sidebarScrollH}/clientH=${dvMax390.sidebarClientH}`);
    check('Dynamic vergence: chạm trần màn hình → HUD và kết quả ghi "> XΔ"',
      dvCap390.max > 0 && /^> \d+Δ$/.test(dvCap390.hud) &&
      String(dvCap390.recorded) === dvCap390.hud && dvCap390.hudBlur === dvCap390.hud,
      `trần=${dvCap390.max}Δ, HUD="${dvCap390.hud}", recorded="${dvCap390.recorded}", HUD blur="${dvCap390.hudBlur}"`);

    await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._resetTest();
      if (mod._sidebarHidden) mod._toggleSidebar();
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);

    const dvEmr = await page.evaluate(() => {
      window.__dvCaps = [];
      if (!window.__dvListenerBound) {
        window.__dvListenerBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.test_type === 'Dynamic_Fusional_Vergence') {
            window.__dvCaps.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
      const mod = window.__getTestModule('dynamic-vergence');
      mod._results = { blur: 10, break: 12, recovery: 11 };
      mod._stepIndex = 3;
      mod._dispatchResult();
      return window.__dvCaps[0] || null;
    });
    const dvSavedDistance = dvEmr?.clinical_metrics?.['Khoảng cách (m)'];
    check('Dynamic vergence distance: payload EMR ghi cự ly 0.4m + hướng BO trong clinical_metrics (giữ direction ngoài)',
      !!dvEmr && Number(dvSavedDistance) === 0.4 &&
      dvEmr.direction === 'BO' &&
      dvEmr.clinical_metrics?.['Hướng đo'] === 'BO' &&
      dvEmr.clinical_metrics?.break === 12 &&
      dvEmr.clinical_metrics?.recovery === 11,
      `test_type=${dvEmr?.test_type}, distance=${dvSavedDistance}m, direction=${dvEmr?.direction}, metrics=${JSON.stringify(dvEmr?.clinical_metrics || {})}`);

    // Đổi hướng phải reset sạch số đo cũ (không trộn BI/BO).
    const dvReset = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._direction = 'BO';
      mod._currentPrism = 7;
      mod._updateLayers();
      mod._updateHUD();
      mod._recordStep(); // blur = 7
      const before = { step: mod._stepIndex, results: JSON.parse(JSON.stringify(mod._results)) };
      mod._toggleDirection();
      return {
        before,
        direction: mod._direction,
        step: mod._stepIndex,
        prism: mod._currentPrism,
        results: JSON.parse(JSON.stringify(mod._results)),
        hud: ['dv-res-blur', 'dv-res-break', 'dv-res-recovery']
          .map((id) => (document.getElementById(id)?.textContent || '').trim()),
        saveDisplay: document.getElementById('dv-save-btn')?.style.display,
        toggleText: (document.getElementById('btn-toggle-dir')?.textContent || '').trim(),
      };
    });
    check('Dynamic vergence: đổi hướng [Space] reset prism + 3 mốc + HUD về "--"',
      dvReset.before.step === 1 && dvReset.before.results.blur === 7 &&
      dvReset.direction === 'BI' && dvReset.step === 0 && dvReset.prism === 0 &&
      Object.keys(dvReset.results).length === 0 &&
      dvReset.hud.every((v) => v === '--') && dvReset.saveDisplay === 'none' &&
      /Đáy Trong \(BI\)/.test(dvReset.toggleText),
      `before=${JSON.stringify(dvReset.before)} → dir=${dvReset.direction}, step=${dvReset.step}, prism=${dvReset.prism}, hud=${dvReset.hud.join('/')}, toggle="${dvReset.toggleText}"`);

    // Lưu lượt BI để báo cáo/CSV có đủ 2 dòng BO + BI.
    const dvBi = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._direction = 'BI';
      mod._currentPrism = 0;
      mod._results = { blur: 9, break: 20, recovery: 12 };
      mod._stepIndex = 3;
      mod._updateHUD();
      mod._dispatchResult();
      return (window.__dvCaps || [])[(window.__dvCaps || []).length - 1] || null;
    });
    check('Dynamic vergence: lượt BI lưu đúng Hướng đo=BI trong clinical_metrics',
      !!dvBi && dvBi.direction === 'BI' && dvBi.clinical_metrics?.['Hướng đo'] === 'BI' &&
      dvBi.clinical_metrics?.break === 20,
      `direction=${dvBi?.direction}, metrics=${JSON.stringify(dvBi?.clinical_metrics || {})}`);

    const dvReport = await page.evaluate(() => {
      const results = (window.__currentExam?.results || [])
        .filter((r) => r && r.test_type === 'Dynamic_Fusional_Vergence');
      const exam = {
        patientName: 'Smoke', patientYOB: '1990', patientAge: 36,
        startTime: (results[0]?.timestamp || Date.now()) - 1000,
        results, therapy_records: [],
      };
      const html = window.examSessionManager.generateReportHTML(false, exam);
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      return {
        count: results.length,
        htmlBO: /Hướng đo:\s*BO/.test(html),
        htmlBI: /Hướng đo:\s*BI/.test(html),
        csvBO: /Hướng đo:\s*BO/.test(csv),
        csvBI: /Hướng đo:\s*BI/.test(csv),
        csvText: csv.replace(/\s+/g, ' ').slice(-260),
      };
    });
    check('Dynamic vergence: báo cáo HTML + CSV in rõ hướng từng dòng (BO và BI)',
      dvReport.count >= 2 && dvReport.htmlBO && dvReport.htmlBI && dvReport.csvBO && dvReport.csvBI,
      `results=${dvReport.count}, html(BO/BI)=${dvReport.htmlBO}/${dvReport.htmlBI}, csv(BO/BI)=${dvReport.csvBO}/${dvReport.csvBI}, csv="${dvReport.csvText}"`);

    const dvInterp = await page.evaluate(() => {
      const fn = (m) => window.examSessionManager.getClinicalInterpretation({
        test_type: 'Dynamic_Fusional_Vergence', clinical_metrics: m,
      });
      return {
        boLow: fn({ 'Hướng đo': 'BO', blur: 8, break: 12, recovery: 5 }),
        biNormal: fn({ 'Hướng đo': 'BI', blur: null, break: 20, recovery: 12 }),
        boNormal: fn({ 'Hướng đo': 'BO', blur: 16, break: 24, recovery: 14 }),
      };
    });
    check('Dynamic vergence: nhận định lâm sàng BO/BI theo Morgan–Scheiman (không còn "—")',
      dvInterp.boLow !== '—' && /BO/.test(dvInterp.boLow) && /⚠️/.test(dvInterp.boLow) && /15Δ/.test(dvInterp.boLow) &&
      dvInterp.biNormal !== '—' && /BI/.test(dvInterp.biNormal) && /X\/20\/12Δ/.test(dvInterp.biNormal) &&
      /✅/.test(dvInterp.boNormal) && /Sheard/.test(dvInterp.boNormal),
      `BO thấp="${dvInterp.boLow.slice(0, 110)}", BI="${dvInterp.biNormal.slice(0, 110)}", BO thường="${dvInterp.boNormal.slice(0, 80)}"`);

    // Skip Blur (X) + cảnh báo logic Blur>Break / Recovery>Break.
    const dvSkipWarn = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const toastText = () => (document.getElementById('global-toast-container')?.textContent || '').replace(/\s+/g, ' ').trim();
      const clearToast = () => {
        const box = document.getElementById('global-toast-container');
        if (box) box.innerHTML = '';
      };

      mod._resetTest();
      mod._skipBlur();
      const skip = {
        blur: mod._results.blur,
        blurText: (document.getElementById('dv-res-blur')?.textContent || '').trim(),
        step: mod._stepIndex,
        skipHidden: document.getElementById('dv-skip-blur-btn')?.hidden,
      };

      mod._resetTest();
      clearToast();
      mod._currentPrism = 12; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 10; mod._updateHUD(); mod._recordStep();
      const blurBreakToast = toastText();

      mod._resetTest();
      clearToast();
      mod._currentPrism = 5; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 10; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 15; mod._updateHUD(); mod._recordStep();
      const recBreakToast = toastText();

      mod._resetTest();
      return { skip, blurBreakToast, recBreakToast };
    });
    check('Dynamic vergence: bỏ qua Blur bằng nút/phím X → blur=null, HUD "X"',
      dvSkipWarn.skip.blur === null && dvSkipWarn.skip.blurText === 'X' &&
      dvSkipWarn.skip.step === 1 && dvSkipWarn.skip.skipHidden === true,
      `blur=${dvSkipWarn.skip.blur}, HUD="${dvSkipWarn.skip.blurText}", step=${dvSkipWarn.skip.step}, skipHidden=${dvSkipWarn.skip.skipHidden}`);
    check('Dynamic vergence: cảnh báo (không chặn) khi Blur>Break hoặc Recovery>Break',
      /Nhòe/.test(dvSkipWarn.blurBreakToast) && /Vỡ/.test(dvSkipWarn.blurBreakToast) &&
      /Phục Hồi/.test(dvSkipWarn.recBreakToast) && /Vỡ/.test(dvSkipWarn.recBreakToast),
      `Blur>Break="${dvSkipWarn.blurBreakToast.slice(0, 100)}", Rec>Break="${dvSkipWarn.recBreakToast.slice(0, 100)}"`);

    // Chưa mở phiên khám: toast cảnh báo + GIỮ số đo để lưu lại.
    const dvNoExam = await page.evaluate(() => {
      const savedExam = window.__currentExam;
      const mod = window.__getTestModule('dynamic-vergence');
      const clearToast = () => {
        const box = document.getElementById('global-toast-container');
        if (box) box.innerHTML = '';
      };

      clearToast();
      window.__currentExam = null;
      mod._resetTest();
      mod._direction = 'BO';
      mod._results = { blur: 8, break: 12, recovery: 9 };
      mod._stepIndex = 3;
      mod._updateHUD();
      const ret = mod._dispatchResult();
      const out = {
        ret,
        step: mod._stepIndex,
        results: JSON.parse(JSON.stringify(mod._results)),
        saveDisplay: document.getElementById('dv-save-btn')?.style.display,
        toast: (document.getElementById('global-toast-container')?.textContent || '').replace(/\s+/g, ' ').trim(),
      };
      window.__currentExam = savedExam;
      return out;
    });
    check('Dynamic vergence: lưu khi chưa mở phiên → toast rõ + KHÔNG xóa số đo',
      dvNoExam.ret === false && dvNoExam.step === 3 &&
      dvNoExam.results.blur === 8 && dvNoExam.results.break === 12 &&
      dvNoExam.saveDisplay === 'block' &&
      /Chưa mở phiên khám/.test(dvNoExam.toast) && /giữ/.test(dvNoExam.toast),
      `ret=${dvNoExam.ret}, step=${dvNoExam.step}, results=${JSON.stringify(dvNoExam.results)}, toast="${dvNoExam.toast.slice(0, 120)}"`);

    const dvRetry = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      window.__dvCaps = [];
      const ok = mod.saveResults();
      const cap = (window.__dvCaps || [])[0] || null;
      return {
        ok, cap,
        step: mod._stepIndex,
        results: JSON.parse(JSON.stringify(mod._results)),
      };
    });
    check('Dynamic vergence: mở phiên rồi lưu lại → lưu đủ số đo đã giữ và reset',
      dvRetry.ok === true && dvRetry.cap?.clinical_metrics?.blur === 8 &&
      dvRetry.cap?.clinical_metrics?.break === 12 && dvRetry.cap?.clinical_metrics?.['Hướng đo'] === 'BO' &&
      dvRetry.step === 0 && Object.keys(dvRetry.results).length === 0,
      `ok=${dvRetry.ok}, metrics=${JSON.stringify(dvRetry.cap?.clinical_metrics || {})}, step=${dvRetry.step}`);

    // Hook tích hợp thật: refreshTestViews không còn tìm #dv-red-layer/DynamicVergenceRefresh.
    const dvRefresh = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const old = window.__anaglyphColors;
      window.__anaglyphColors = { cyan: '#123456', red: '#654321' };
      window.refreshTestViews();
      const out = {
        red: mod._redLayer?.style.color || '',
        cyan: mod._cyanLayer?.style.color || '',
      };
      window.__anaglyphColors = old;
      mod.refreshColors();
      return out;
    });
    check('Dynamic vergence: refreshTestViews cập nhật đúng 2 lớp màu qua module thật',
      /#123456|rgb\(18,\s*52,\s*86\)/.test(dvRefresh.red) &&
      /#654321|rgb\(101,\s*67,\s*33\)/.test(dvRefresh.cyan),
      `rightEye/redLayer=${dvRefresh.red}, leftEye/cyanLayer=${dvRefresh.cyan}`);

    // F2 / Ctrl+Space phải tự lưu qua tryAutoDetectAndSave → saveResults().
    // F2 / Ctrl+Space phải tự lưu qua tryAutoDetectAndSave → module.saveResults().
    // Dùng spy để kiểm đúng hook, không ghi thêm bản ghi EMR (tránh nhiễu test Remote).
    const dvHookArmed = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      if (!mod || typeof mod.saveResults !== 'function') return false;
      window.__dvAutoSaveCalls = 0;
      window.__dvSaveResultsOriginal = mod.saveResults;
      mod.saveResults = () => { window.__dvAutoSaveCalls++; return true; };
      return true;
    });
    await page.keyboard.press('F2');
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+Space');
    await page.waitForTimeout(250);
    const dvHook = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const calls = window.__dvAutoSaveCalls;
      if (window.__dvSaveResultsOriginal) mod.saveResults = window.__dvSaveResultsOriginal;
      delete window.__dvSaveResultsOriginal;
      return {
        calls,
        step: mod._stepIndex,
        sidebar: !!document.getElementById('dv-sidebar'),
      };
    });
    check('Dynamic vergence: F2 và Ctrl+Space gọi đúng module.saveResults (hết dead code hook cũ)',
      dvHookArmed && dvHook.calls === 2 && dvHook.sidebar,
      `armed=${dvHookArmed}, calls=${dvHook.calls}, sidebar=${dvHook.sidebar}`);

    await openTest('far-vision-etdrs');
    const dvBackFar = await page.evaluate(() => ({
      active: window.__calibrator.distanceM,
      test: window.__state.currentTest,
      chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
    }));
    check('Dynamic vergence distance: mở lại bài Nhìn Xa → distanceM trở về 4m (không dính trạng thái)',
      Math.abs(dvBackFar.active - 4) < 1e-6 && dvBackFar.test === 'far-vision-etdrs' &&
      /4\s*m/.test(dvBackFar.chip),
      `active=${dvBackFar.active}m, test=${dvBackFar.test}, chip="${dvBackFar.chip}"`);

    // ================================================================
    // Schober + Stereo + Ishihara + RedDesat distance — 4 bài Nhìn Gần
    // phải đo đúng cự ly (0.4m; Ishihara riêng 0.75m), không kế thừa 4m.
    // ================================================================
    await openTest('schober-heterophoria');
    const schoberAt = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('schober-heterophoria');
      const pxPerMm = cal.pxPerMm;
      // 100mm = 10cm trên màn hình tại px/mm hiện tại.
      mod._offsetX = pxPerMm * 100;
      const actual = mod._calcPrismDiopter(mod._offsetX);
      mod._updateHUD();
      return {
        active: cal.distanceM,
        pxPerMm,
        actual,
        expectedNear: (mod._offsetX / pxPerMm / 10) / 0.4,
        wrongFar: (mod._offsetX / pxPerMm / 10) / 4,
        hudPrism: (document.getElementById('schober-prism-h')?.textContent || '').trim(),
        sidebar: (document.getElementById('schober-sidebar')?.textContent || '').replace(/\s+/g, ' ').trim(),
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
      };
    });
    check('Schober distance: mở bài → distanceM 0.4m, HUD + chip ghi 0.4m',
      Math.abs(schoberAt.active - 0.4) < 1e-6 &&
      /K\/cách:\s*0\.4m/.test(schoberAt.sidebar) &&
      /Đo tại:\s*0\.4\s*m/.test(schoberAt.chip),
      `active=${schoberAt.active}m, sidebar="${schoberAt.sidebar.slice(0, 90)}", chip="${schoberAt.chip}"`);
    check('Schober distance: prism tính đúng ở 0.4m (10cm → 25Δ), không phải giá trị 4m (2.5Δ)',
      Math.abs(schoberAt.actual - schoberAt.expectedNear) < 0.01 &&
      schoberAt.actual > schoberAt.wrongFar * 9 &&
      schoberAt.hudPrism === '25.00Δ',
      `offset=100mm, actual=${schoberAt.actual?.toFixed(2)}Δ, expectedNear=${schoberAt.expectedNear?.toFixed(2)}Δ, wrongFar=${schoberAt.wrongFar?.toFixed(2)}Δ, HUD=${schoberAt.hudPrism}`);

    const schoberEmr = await page.evaluate(() => {
      window.__schoberCaps = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'Schober_Heterophoria') {
          window.__schoberCaps.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
      const mod = window.__getTestModule('schober-heterophoria');
      mod._offsetX = window.__calibrator.pxPerMm * 100;
      mod._lockResult();
      return window.__schoberCaps[0] || null;
    });
    const schoberSaved = schoberEmr?.clinical_metrics?.['Khoảng cách (m)'];
    check('Schober distance: payload EMR ghi cự ly 0.4m',
      !!schoberEmr && Number(schoberSaved) === 0.4 &&
      Math.abs(schoberEmr.clinical_metrics?.horizontal_prism - 25) < 0.01,
      `test_type=${schoberEmr?.test_type}, distance=${schoberSaved}m, horizontal=${schoberEmr?.clinical_metrics?.horizontal_prism}Δ`);

    // ================================================================
    // A3 Đợt 3 — Schober / Hợp thị động / Worth 4 Dot Xa–Gần E2E
    // ================================================================
    await openTest('far-vision-etdrs');
    await openTest('schober-heterophoria');
    const a3SchNear = await page.evaluate(() => {
      const mod = window.__getTestModule('schober-heterophoria');
      return {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        group: typeof mod.getDistanceGroup === 'function' ? mod.getDistanceGroup() : null,
        nearPressed: document.querySelector('[data-test="schober-mode-near"]')?.getAttribute('aria-pressed'),
        farPressed: document.querySelector('[data-test="schober-mode-far"]')?.getAttribute('aria-pressed'),
        capHidden: document.querySelector('[data-test="schober-cap-chip"]')?.hidden,
      };
    });
    check('A3 Schober: mặc định Gần 0.4m, segmented Gần/Xa đúng trạng thái, chip trần ẩn',
      a3SchNear.mode === 'near' && Math.abs(a3SchNear.active - 0.4) < 1e-6 &&
      a3SchNear.group === 'NEAR' && a3SchNear.nearPressed === 'true' &&
      a3SchNear.farPressed === 'false' && a3SchNear.capHidden === true,
      JSON.stringify(a3SchNear));

    await page.click('[data-test="schober-mode-far"]');
    await waitForUi(page, 'A3 Schober: chuyển Xa 4m',
      () => {
        const mod = window.__getTestModule('schober-heterophoria');
        return !!mod && mod._distanceMode === 'far' &&
          Math.abs(window.__calibrator.distanceM - 4) < 1e-6;
      }, null, 5000);
    const a3SchFar = await page.evaluate(() => {
      const mod = window.__getTestModule('schober-heterophoria');
      const chip = document.getElementById('distance-indicator');
      const cap = document.querySelector('[data-test="schober-cap-chip"]');
      return {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        group: mod.getDistanceGroup(),
        nearPressed: document.querySelector('[data-test="schober-mode-near"]')?.getAttribute('aria-pressed'),
        farPressed: document.querySelector('[data-test="schober-mode-far"]')?.getAttribute('aria-pressed'),
        chip: (chip?.textContent || '').trim(),
        mismatch: chip?.dataset.presetMismatch,
        capHidden: cap?.hidden,
        cap: (cap?.textContent || '').trim(),
        hint: (document.getElementById('schober-shortcut-hint')?.textContent || '').trim(),
        pxPerMm: window.__calibrator.pxPerMm,
      };
    });
    check('A3 Schober: đổi Xa 4m → chip "Đo tại: 4 m" không báo lệch preset, hiện trần màn hình + gợi ý 0.25Δ/1Δ',
      a3SchFar.mode === 'far' && Math.abs(a3SchFar.active - 4) < 1e-6 &&
      a3SchFar.group === 'FAR' && a3SchFar.farPressed === 'true' &&
      /Đo tại:\s*4\s*m/.test(a3SchFar.chip) && !/lệch preset/.test(a3SchFar.chip) &&
      a3SchFar.mismatch === 'false' && a3SchFar.capHidden === false &&
      /Trần màn hình:\s*±[\d.]+Δ/.test(a3SchFar.cap) &&
      /0\.25Δ/.test(a3SchFar.hint) && /1Δ/.test(a3SchFar.hint),
      JSON.stringify(a3SchFar));

    const a3SchNudge = await page.evaluate(() => {
      const mod = window.__getTestModule('schober-heterophoria');
      const cal = window.__calibrator;
      mod._offsetX = 0;
      mod._offsetY = 0;
      mod._capNotice = null;
      mod._nudge(1, 0);
      const farStep = mod._offsetX;
      mod._offsetX = 0;
      mod._nudge(1, 0, { shift: true });
      const farFast = mod._offsetX;
      mod._offsetX = 0;
      mod._nudge(1, 0, { alt: true });
      const farFine = mod._offsetX;
      const expectedStep = Math.max(1, Math.round(0.25 * 10 * 4 * cal.pxPerMm));
      const expectedFast = Math.max(1, Math.round(1.0 * 10 * 4 * cal.pxPerMm));

      window.__schoberCaps = [];
      mod._offsetX = cal.pxPerMm * 20; // 20 mm tại 4 m → 0.5Δ
      mod._offsetY = 0;
      mod._isLocked = false;
      mod._savedToSession = false;
      mod._capNotice = null;
      mod._updateHUD();
      mod._lockResult();
      const emr = (window.__schoberCaps || [])[0] || null;
      return { farStep, farFast, farFine, expectedStep, expectedFast, emr };
    });
    const a3SchMetrics = a3SchNudge.emr?.clinical_metrics || {};
    check('A3 Schober: bước Xa 0.25Δ / Shift 1Δ / Alt 1px + chốt EMR có Chế độ cự ly Nhìn xa & hướng lệch chuẩn hóa',
      a3SchNudge.farStep === a3SchNudge.expectedStep &&
      a3SchNudge.farFast === a3SchNudge.expectedFast &&
      a3SchNudge.farFine === 1 &&
      a3SchNudge.emr?.distance_mode === 'far' &&
      a3SchMetrics['Chế độ cự ly'] === 'Nhìn xa' &&
      Number(a3SchMetrics['Khoảng cách (m)']) === 4 &&
      Math.abs(Number(a3SchMetrics.horizontal_prism) - 0.5) < 0.01 &&
      a3SchMetrics['Hướng lệch ngang'] === 'Lác ẩn ngoài (Exo)' &&
      a3SchMetrics['Hướng lệch đứng'] === 'Chính thị',
      `step=${a3SchNudge.farStep}/${a3SchNudge.expectedStep}px, fast=${a3SchNudge.farFast}/${a3SchNudge.expectedFast}px, fine=${a3SchNudge.farFine}px, emr=${JSON.stringify(a3SchMetrics)}`);

    await openTest('dynamic-vergence');
    const a3DvNear = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      return {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        group: mod.getDistanceGroup(),
        font: parseFloat(getComputedStyle(mod._redLayer).fontSize),
        capChip: (document.querySelector('[data-test="dv-max-prism"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        nearPressed: document.querySelector('[data-test="dv-mode-near"]')?.getAttribute('aria-pressed'),
        pxPerMm: window.__calibrator.pxPerMm,
      };
    });
    check('A3 Hợp thị động: mặc định Gần 0.4m + chip Trần màn hình hiển thị',
      a3DvNear.mode === 'near' && Math.abs(a3DvNear.active - 0.4) < 1e-6 &&
      a3DvNear.group === 'NEAR' && a3DvNear.nearPressed === 'true' &&
      /Trần:\s*\d+Δ/.test(a3DvNear.capChip),
      JSON.stringify(a3DvNear));

    await page.click('[data-test="dv-mode-far"]');
    await waitForUi(page, 'A3 Hợp thị động: chuyển Xa 4m',
      () => {
        const mod = window.__getTestModule('dynamic-vergence');
        return !!mod && mod._distanceMode === 'far' &&
          Math.abs(window.__calibrator.distanceM - 4) < 1e-6;
      }, null, 5000);
    const a3DvFar = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      const chip = document.getElementById('distance-indicator');
      return {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        group: mod.getDistanceGroup(),
        farPressed: document.querySelector('[data-test="dv-mode-far"]')?.getAttribute('aria-pressed'),
        font: parseFloat(getComputedStyle(mod._redLayer).fontSize),
        capChip: (document.querySelector('[data-test="dv-max-prism"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        maxVal: (document.getElementById('dv-max-prism-val')?.textContent || '').trim(),
        hintHidden: document.querySelector('[data-test="dv-far-bi-hint"]')?.hidden,
        hint: (document.querySelector('[data-test="dv-far-bi-hint"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        skipLabel: (document.getElementById('dv-skip-blur-btn')?.textContent || '').trim(),
        narrowHidden: document.querySelector('[data-test="dv-narrow-warning"]')?.hidden,
        indicator: (chip?.textContent || '').trim(),
        mismatch: chip?.dataset.presetMismatch,
        pxPerMm: window.__calibrator.pxPerMm,
      };
    });
    const a3DvExpectedFont = (2 * 4 * 1000 * Math.tan(((((11.25 / 60) * Math.PI) / 180) / 2))) * a3DvFar.pxPerMm;
    check('A3 Hợp thị động Xa: cỡ chữ 20/45 ~13.09mm (tăng ~10×), chip Trần, hint [X] Không Nhòe BI xa, chip "Đo tại: 4 m"',
      a3DvFar.mode === 'far' && a3DvFar.group === 'FAR' && a3DvFar.farPressed === 'true' &&
      Math.abs(a3DvFar.font - a3DvExpectedFont) < 0.05 &&
      a3DvFar.font / a3DvNear.font > 9 && a3DvFar.font / a3DvNear.font < 11 &&
      /Trần:\s*\d+Δ/.test(a3DvFar.capChip) &&
      a3DvFar.hintHidden === false && /Không Nhòe/.test(a3DvFar.skipLabel) &&
      /chuẩn BI xa/.test(a3DvFar.skipLabel) &&
      a3DvFar.narrowHidden === true &&
      /Đo tại:\s*4\s*m/.test(a3DvFar.indicator) && a3DvFar.mismatch === 'false',
      `font=${a3DvFar.font}px (near ${a3DvNear.font}px, expected ${a3DvExpectedFont.toFixed(2)}px), cap="${a3DvFar.capChip}", hint="${a3DvFar.hint.slice(0, 70)}", skip="${a3DvFar.skipLabel}", narrowHidden=${a3DvFar.narrowHidden}, indicator="${a3DvFar.indicator}"`);

    const a3DvEmr = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      window.__dvCaps = [];
      mod._resetTest();
      mod._skipBlur();
      mod._currentPrism = 7; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 4; mod._updateHUD(); mod._recordStep();
      const okBi = mod.saveResults();
      const bi = (window.__dvCaps || [])[0] || null;

      mod._toggleDirection();
      mod._currentPrism = 9; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 19; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 10; mod._updateHUD(); mod._recordStep();
      const okBo = mod.saveResults();
      const bo = (window.__dvCaps || [])[1] || null;
      return { okBi, okBo, bi, bo };
    });
    check('A3 Hợp thị động Xa: lưu BI xa (Blur=X) + BO xa đủ 3 mốc, distance_mode far + Chế độ cự ly Nhìn xa',
      a3DvEmr.okBi && a3DvEmr.okBo &&
      a3DvEmr.bi?.distance_mode === 'far' &&
      a3DvEmr.bi?.clinical_metrics?.['Chế độ cự ly'] === 'Nhìn xa' &&
      a3DvEmr.bi?.clinical_metrics?.['Hướng đo'] === 'BI' &&
      a3DvEmr.bi?.clinical_metrics?.blur === null &&
      a3DvEmr.bi?.clinical_metrics?.break === 7 &&
      a3DvEmr.bi?.clinical_metrics?.recovery === 4 &&
      a3DvEmr.bo?.distance_mode === 'far' &&
      a3DvEmr.bo?.clinical_metrics?.['Hướng đo'] === 'BO' &&
      a3DvEmr.bo?.clinical_metrics?.blur === 9 &&
      a3DvEmr.bo?.clinical_metrics?.break === 19 &&
      a3DvEmr.bo?.clinical_metrics?.recovery === 10,
      JSON.stringify({ bi: a3DvEmr.bi?.clinical_metrics, bo: a3DvEmr.bo?.clinical_metrics }));

    const a3DvReport = await page.evaluate(() => {
      const results = (window.__currentExam?.results || []).filter((r) =>
        r && r.test_type === 'Dynamic_Fusional_Vergence' && r.distance_mode === 'far');
      const exam = {
        patientName: 'Smoke', patientYOB: '1990', patientAge: 36,
        startTime: Date.now() - 1000, results, therapy_records: [],
      };
      const html = window.examSessionManager.generateReportHTML(false, exam);
      const bi = window.examSessionManager.getClinicalInterpretation(results.find((r) => r.direction === 'BI'));
      const bo = window.examSessionManager.getClinicalInterpretation(results.find((r) => r.direction === 'BO'));
      return { count: results.length, html, bi, bo };
    });
    check('A3 Hợp thị động: báo cáo hiển thị nhận định Xa (BI xa/BO xa, nhắc Sheard phoria xa) + nhãn (Xa)',
      a3DvReport.count >= 2 && /BI xa/.test(a3DvReport.bi) &&
      /BO xa/.test(a3DvReport.bo) && /phoria xa/.test(a3DvReport.bi) &&
      /\(Xa\)/.test(a3DvReport.html),
      `count=${a3DvReport.count}, bi="${a3DvReport.bi.slice(0, 130)}", bo="${a3DvReport.bo.slice(0, 110)}"`);

    await openTest('binocular');
    const a3W4dInit = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular');
      const chip = document.getElementById('distance-indicator');
      return {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        group: mod.getDistanceGroup(),
        farPressed: document.querySelector('[data-test="w4d-mode-far"]')?.getAttribute('aria-pressed'),
        nearPressed: document.querySelector('[data-test="w4d-mode-near"]')?.getAttribute('aria-pressed'),
        distanceChip: (document.querySelector('[data-test="worth4dot-distance"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        spacingChip: (document.querySelector('[data-test="worth4dot-spacing"]')?.textContent || '').trim(),
        summary: (document.querySelector('[data-test="w4d-saved-summary"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        indicator: (chip?.textContent || '').trim(),
        mismatch: chip?.dataset.presetMismatch,
      };
    });
    check('A3 Worth 4 Dot: mặc định Xa 4m, segmented Xa/Gần, chip Cự ly + Cỡ mẫu, dải trạng thái chưa lưu',
      a3W4dInit.mode === 'far' && Math.abs(a3W4dInit.active - 4) < 1e-6 &&
      a3W4dInit.group === 'FAR' && a3W4dInit.farPressed === 'true' &&
      a3W4dInit.nearPressed === 'false' &&
      /Cự ly:\s*Xa\s*4m/.test(a3W4dInit.distanceChip) &&
      a3W4dInit.spacingChip === '400' &&
      /Xa:\s*Chưa lưu/.test(a3W4dInit.summary) && /Gần:\s*Chưa lưu/.test(a3W4dInit.summary) &&
      /Đo tại:\s*4\s*m/.test(a3W4dInit.indicator) && a3W4dInit.mismatch === 'false',
      JSON.stringify(a3W4dInit));

    const a3W4dSave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular');
      const clickRes = (text) => {
        const btn = [...document.querySelectorAll('.w4d-res-btn')].find((b) => b.dataset.res === text);
        if (btn) btn.click();
      };
      const clickSave = () => document.getElementById('worth4dot-save-btn')?.click();

      clickRes('Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)');
      clickSave();
      const afterFar = {
        saved: mod._saved,
        savedByMode: JSON.parse(JSON.stringify(mod._savedByMode)),
        summary: (document.querySelector('[data-test="w4d-saved-summary"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
      };

      document.querySelector('[data-test="w4d-mode-near"]')?.click();
      const nearMode = {
        mode: mod._distanceMode,
        active: window.__calibrator.distanceM,
        distanceChip: (document.querySelector('[data-test="worth4dot-distance"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        indicator: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        mismatch: document.getElementById('distance-indicator')?.dataset.presetMismatch,
      };
      clickRes('Hợp thị (4 hình)');
      clickSave();
      const afterNear = {
        saved: mod._saved,
        savedByMode: JSON.parse(JSON.stringify(mod._savedByMode)),
        summary: (document.querySelector('[data-test="w4d-saved-summary"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
      };
      const worth = (window.__currentExam?.results || [])
        .filter((r) => /^Worth 4 Dot \((Xa|Gần)\)$/.test(r.test_type || ''))
        .slice(-2);
      return { afterFar, nearMode, afterNear, worth };
    });
    check('A3 Worth 4 Dot: lưu Xa (Ức chế OD) rồi chuyển Gần 0.4m lưu (Hợp thị) cùng phiên, dải trạng thái đủ 2 ✓',
      a3W4dSave.afterFar.saved === true && a3W4dSave.afterFar.savedByMode.far === true &&
      a3W4dSave.afterFar.savedByMode.near === false &&
      /Xa:\s*Đã lưu ✓/.test(a3W4dSave.afterFar.summary) &&
      /Gần:\s*Chưa lưu/.test(a3W4dSave.afterFar.summary) &&
      a3W4dSave.nearMode.mode === 'near' &&
      Math.abs(a3W4dSave.nearMode.active - 0.4) < 1e-6 &&
      /Cự ly:\s*Gần\s*0\.4m/.test(a3W4dSave.nearMode.distanceChip) &&
      /Đo tại:\s*0\.4\s*m/.test(a3W4dSave.nearMode.indicator) &&
      a3W4dSave.nearMode.mismatch === 'false' &&
      a3W4dSave.afterNear.saved === true &&
      a3W4dSave.afterNear.savedByMode.far === true && a3W4dSave.afterNear.savedByMode.near === true &&
      /Xa:\s*Đã lưu ✓/.test(a3W4dSave.afterNear.summary) &&
      /Gần:\s*Đã lưu ✓/.test(a3W4dSave.afterNear.summary),
      JSON.stringify({ far: a3W4dSave.afterFar, near: a3W4dSave.nearMode, afterNear: a3W4dSave.afterNear }));

    const a3W4dRecords = a3W4dSave.worth || [];
    const a3W4dFarRec = a3W4dRecords.find((r) => r.test_type === 'Worth 4 Dot (Xa)');
    const a3W4dNearRec = a3W4dRecords.find((r) => r.test_type === 'Worth 4 Dot (Gần)');
    check('A3 Worth 4 Dot: payload tách test_type (Xa)/(Gần), distance_mode + 6 clinical_metrics (giữ 4 khóa cũ + 4 chuỗi kết quả)',
      a3W4dRecords.length === 2 &&
      a3W4dFarRec?.distance_mode === 'far' &&
      a3W4dFarRec?.clinical_metrics?.['Cự ly khám'] === 'Nhìn xa' &&
      Number(a3W4dFarRec?.clinical_metrics?.['Khoảng cách (m)']) === 4 &&
      a3W4dFarRec?.clinical_metrics?.['Kết quả'] === 'Ức chế Mắt Phải (OD) – 3 hình (mất hình trên)' &&
      a3W4dFarRec?.clinical_metrics?.['Khoảng cách'] === 400 &&
      /^\d+\.\d°$/.test(a3W4dFarRec?.clinical_metrics?.['Góc thị giác'] || '') &&
      a3W4dFarRec?.clinical_metrics?.['Đảo kênh'] === 'Không' &&
      a3W4dNearRec?.distance_mode === 'near' &&
      a3W4dNearRec?.clinical_metrics?.['Cự ly khám'] === 'Nhìn gần' &&
      Number(a3W4dNearRec?.clinical_metrics?.['Khoảng cách (m)']) === 0.4 &&
      a3W4dNearRec?.clinical_metrics?.['Kết quả'] === 'Hợp thị (4 hình)',
      JSON.stringify({ far: a3W4dFarRec, near: a3W4dNearRec }));

    const a3W4dReport = await page.evaluate(() => {
      const results = (window.__currentExam?.results || []).filter((r) =>
        r && (/^Worth 4 Dot/.test(r.test_type || '') ||
          r.test_type === 'Schober_Heterophoria' ||
          r.test_type === 'Dynamic_Fusional_Vergence'));
      const exam = {
        patientName: 'Smoke', patientYOB: '1990', patientAge: 36,
        startTime: Date.now() - 1000, results, therapy_records: [],
      };
      const html = window.examSessionManager.generateReportHTML(false, exam);
      const htmlPrint = window.examSessionManager.generateReportHTML(true, exam);
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      const legacy = window.examSessionManager.getClinicalInterpretation({
        test_type: 'Worth 4 Dot',
        clinical_metrics: { 'Kết quả': 'Hợp thị (4 hình)' },
      });
      return { html, htmlPrint, csv, legacy };
    });
    check('A3 Worth 4 Dot: báo cáo Phần I + bản in đủ 2 dòng Worth 4 Dot (Xa)/(Gần) + nhận định chéo Monofixation; CSV rõ 2 dòng & Chế độ cự ly',
      /Worth 4 Dot \(Xa\)/.test(a3W4dReport.html) &&
      /Worth 4 Dot \(Gần\)/.test(a3W4dReport.html) &&
      /Worth 4 Dot \(Xa\)/.test(a3W4dReport.htmlPrint) &&
      /Worth 4 Dot \(Gần\)/.test(a3W4dReport.htmlPrint) &&
      /Monofixation/.test(a3W4dReport.html) &&
      /\[Worth 4 Dot \(Xa\)\]/.test(a3W4dReport.csv) &&
      /\[Worth 4 Dot \(Gần\)\]/.test(a3W4dReport.csv) &&
      /Chế độ cự ly: Nhìn xa/.test(a3W4dReport.csv) &&
      a3W4dReport.legacy === 'Hợp thị bình thường (4 hình)',
      `html=${/Monofixation/.test(a3W4dReport.html)}, csvXs=${/\[Worth 4 Dot \(Xa\)\]/.test(a3W4dReport.csv)}, legacy="${a3W4dReport.legacy}"`);

    // Responsive 390×844 cho cả 3 bài (chuyển sang chế độ Xa/Gần tương ứng).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const a3MobileResults = {};
    for (const [id, modeTest] of [
      ['schober-heterophoria', '[data-test="schober-mode-far"]'],
      ['dynamic-vergence', '[data-test="dv-mode-far"]'],
      ['binocular', '[data-test="w4d-mode-near"]'],
    ]) {
      await openTest(id);
      await page.evaluate((sel) => document.querySelector(sel)?.click(), modeTest);
      await page.waitForTimeout(200);
      const info = await page.evaluate((tid) => {
        const board = document.getElementById('display-board');
        const root = board?.querySelector('.vt-shell');
        const buttons = [...(root?.querySelectorAll('button') || [])].filter((b) => b.offsetParent !== null);
        const rects = buttons.map((b) => b.getBoundingClientRect());
        return {
          overflowX: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            root ? root.scrollWidth - root.clientWidth : 0
          ),
          minBtnW: rects.length ? Math.min(...rects.map((r) => r.width)) : 0,
          minBtnH: rects.length ? Math.min(...rects.map((r) => r.height)) : 0,
          mode: window.__getTestModule(tid)?._distanceMode || null,
          narrowHidden: document.querySelector('[data-test="dv-narrow-warning"]')?.hidden,
          narrowText: (document.querySelector('[data-test="dv-narrow-warning"]')?.textContent || '').replace(/\s+/g, ' ').trim(),
        };
      }, id);
      await page.screenshot({ path: path.join(ARTIFACTS, `a3-${id}-390.png`) });
      a3MobileResults[id] = info;
    }
    check('A3 390×844: cả 3 bài không tràn ngang (overflowX ≤ 2), nút ≥ 44×44, artifact a3-*-390.png',
      Object.values(a3MobileResults).every((m) => m.overflowX <= 2 && m.minBtnW >= 44 && m.minBtnH >= 44) &&
      a3MobileResults['schober-heterophoria'].mode === 'far' &&
      a3MobileResults['dynamic-vergence'].mode === 'far' &&
      a3MobileResults.binocular.mode === 'near' &&
      ['schober-heterophoria', 'dynamic-vergence', 'binocular']
        .every((id) => fs.existsSync(path.join(ARTIFACTS, `a3-${id}-390.png`))),
      JSON.stringify(a3MobileResults));
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(250);

    await openTest('binocular-auto-stereo-random-dot');
    await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-auto-stereo-random-dot');
      mod._startTest();
    });
    await waitForUi(page, 'Stereo: RDS vẽ xong (có _lastRender)', () => {
      const m = window.__getTestModule('binocular-auto-stereo-random-dot');
      return !!(m && m._lastRender);
    }, null, 8000);
    const stereoAt = await page.evaluate(() => {
      const cal = window.__calibrator;
      const mod = window.__getTestModule('binocular-auto-stereo-random-dot');
      const alias = window.__getTestModule('binocular-stereo');
      const last = mod._lastRender || {};
      return {
        active: cal.distanceM,
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        aliasSame: alias === mod,
        canvas: !!document.getElementById('auto-stereo-canvas'),
        arcsec: last.arcsec,
        drawDistanceM: last.distanceM,
        ppi: last.ppi,
        deltaXPx: last.deltaXPx,
        cellPx: last.cellPx,
      };
    });
    check('Stereo distance: mở bài → distanceM 0.4m + chip 0.4m + alias binocular-stereo cùng engine',
      Math.abs(stereoAt.active - 0.4) < 1e-6 &&
      Math.abs(stereoAt.drawDistanceM - 0.4) < 1e-6 &&
      /Đo tại:\s*0\.4\s*m/.test(stereoAt.chip) &&
      stereoAt.aliasSame && stereoAt.canvas,
      `active=${stereoAt.active}m, draw=${stereoAt.drawDistanceM}m, chip="${stereoAt.chip}", ` +
      `alias=${stereoAt.aliasSame}, canvas=${stereoAt.canvas}`);

    const stereoExpected = {
      delta: (stereoAt.arcsec / 3600) * (Math.PI / 180) * 400 * (stereoAt.ppi / 25.4),
      cell: Math.max(1.5, (4 / 60) * (Math.PI / 180) * 400 * (stereoAt.ppi / 25.4)),
    };
    check('Stereo distance: disparity + hạt nhiễu tính ở 0.4m (không lấy 4m, lệch 10 lần)',
      stereoAt.arcsec === 800 &&
      Math.abs(stereoAt.deltaXPx - stereoExpected.delta) < 1e-9 &&
      Math.abs(stereoAt.cellPx - stereoExpected.cell) < 1e-9 &&
      stereoAt.deltaXPx > 0,
      `arcsec=${stereoAt.arcsec}, delta=${stereoAt.deltaXPx?.toFixed(3)}px ` +
      `(0.4m=${stereoExpected.delta.toFixed(3)}, 4m=${(stereoExpected.delta * 10).toFixed(3)}), ` +
      `cell=${stereoAt.cellPx?.toFixed(3)}px (0.4m=${stereoExpected.cell.toFixed(3)})`);

    const stereoEmr = await page.evaluate(() => {
      window.__stereoCaps = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'Auto Stereo Random Dot') {
          window.__stereoCaps.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
      const mod = window.__getTestModule('binocular-auto-stereo-random-dot');
      mod._currentIndex = 2;
      mod._finishTest();
      return window.__stereoCaps[0] || null;
    });
    check('Stereo: payload EMR giữ nguyên (test_type + 1 khoá clinical_metrics), mức báo đúng arcsec',
      !!stereoEmr && stereoEmr.is_manual_entry === false &&
      Object.keys(stereoEmr.clinical_metrics || {}).join(',') === 'Stereo (Hình nổi)' &&
      stereoEmr.clinical_metrics['Stereo (Hình nổi)'] === 'Có (400 giây cung)',
      `test_type=${stereoEmr?.test_type}, keys=${Object.keys(stereoEmr?.clinical_metrics || {}).join(',')}, ` +
      `value=${stereoEmr?.clinical_metrics?.['Stereo (Hình nổi)']}`);

    await openTest('retina-ishihara');
    const ishiharaAt = await page.evaluate(() => ({
      active: window.__calibrator.distanceM,
      nearPreset: window.__calibrator.distanceNearM,
      farPreset: window.__calibrator.distanceFarM,
      chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
      plate: !!document.querySelector('.ishihara-grid, .ishihara-slider'),
    }));
    check('Ishihara distance: mở bài → distanceM 0.75m riêng, chip "Đo tại: 0.75 m", preset chung không đổi',
      Math.abs(ishiharaAt.active - 0.75) < 1e-6 &&
      Math.abs(ishiharaAt.nearPreset - 0.4) < 1e-6 &&
      Math.abs(ishiharaAt.farPreset - 4) < 1e-6 &&
      /Đo tại:\s*0\.75\s*m/.test(ishiharaAt.chip) &&
      ishiharaAt.plate,
      `active=${ishiharaAt.active}m, near=${ishiharaAt.nearPreset}m, far=${ishiharaAt.farPreset}m, chip="${ishiharaAt.chip}"`);

    await openTest('neuro-red-desat');
    const redDesatAt = await page.evaluate(() => ({
      active: window.__calibrator.distanceM,
      chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
      rendered: !!document.getElementById('rds-save'),
    }));
    check('Red Desaturation distance: mở bài → distanceM 0.4m + chip 0.4m',
      Math.abs(redDesatAt.active - 0.4) < 1e-6 &&
      /Đo tại:\s*0\.4\s*m/.test(redDesatAt.chip) &&
      redDesatAt.rendered,
      `active=${redDesatAt.active}m, chip="${redDesatAt.chip}", rendered=${redDesatAt.rendered}`);

    const redDesatEmr = await page.evaluate(() => {
      window.__rdCaps = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'Red Desaturation (Bão hoà màu đỏ)') {
          window.__rdCaps.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
      document.getElementById('rds-save')?.click();
      return window.__rdCaps[0] || null;
    });
    const redDesatSaved = redDesatEmr?.clinical_metrics?.['Khoảng cách (m)'];
    check('Red Desaturation distance: payload EMR ghi cự ly 0.4m',
      !!redDesatEmr && Number(redDesatSaved) === 0.4,
      `test_type=${redDesatEmr?.test_type}, distance=${redDesatSaved}m`);

    await openTest('far-vision-etdrs');
    const backFar = await page.evaluate(() => ({
      active: window.__calibrator.distanceM,
      test: window.__state.currentTest,
      chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
    }));
    check('Schober + Stereo + Ishihara + RedDesat: mở lại ETDRS → distanceM về 4m (không dính 0.4/0.75)',
      Math.abs(backFar.active - 4) < 1e-6 && backFar.test === 'far-vision-etdrs' &&
      /4\s*m/.test(backFar.chip),
      `active=${backFar.active}m, test=${backFar.test}, chip="${backFar.chip}"`);

    // ================================================================
    // Wave 4.1 — Nhi khoa: dynamic-fixation (EMR + cảm ứng) + hiding-heidi
    // ================================================================
    await page.evaluate(() => {
      localStorage.removeItem('hide-fixation-guide');
      // Hiding Heidi đã bỏ hộp Lobby/hướng dẫn (user duyệt 18/12/2026) → không còn khóa hide-heidi-guide.
    });
    await openTest('dynamic-fixation');
    const dfxGuide = await page.evaluate(() => ({
      rendered: window.__state.currentTest === 'dynamic-fixation',
      guide: !!document.querySelector('[data-test="dfx-guide"]'),
      start: !!document.getElementById('start-test-btn'),
      inlineHandler: /onmouseover|onmouseout/i.test(document.getElementById('display-board').innerHTML),
    }));
    check('Dynamic fixation: hướng dẫn dựng bằng class (không inline handler) + nút Bắt đầu',
      dfxGuide.rendered && dfxGuide.guide && dfxGuide.start && dfxGuide.inlineHandler === false,
      `rendered=${dfxGuide.rendered}, guide=${dfxGuide.guide}, start=${dfxGuide.start}, inlineHandler=${dfxGuide.inlineHandler}`);

    await page.evaluate(() => document.getElementById('start-test-btn').click());
    await waitForUi(page, 'Dynamic fixation: phase 2 (sao + nút Kết thúc)',
      () => !!document.querySelector('[data-test="dfx-finish-btn"]') &&
        !!document.querySelector('.dfx-stage-svg'), null, 5000);
    const dfxPhase2 = await page.evaluate(async () => {
      const mod = window.__getTestModule('dynamic-fixation');
      // Spec user đổi 20/12/2026: 5×5 cm (50×pxPerMm), 40 icon, đổi mỗi 3s.
      const dfx = await import('/modules/dynamic_fixation.js');
      const btn = document.querySelector('[data-test="dfx-finish-btn"]');
      const r = btn ? btn.getBoundingClientRect() : null;
      const mute = document.querySelector('[data-test="dfx-mute-btn"]');
      const mr = mute ? mute.getBoundingClientRect() : null;
      const pxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
      const path = document.querySelector('#display-board svg path');
      const iconId = path ? path.getAttribute('data-icon') : '';
      return {
        bg: getComputedStyle(document.getElementById('display-board')).backgroundColor,
        star: !!path,
        iconId,
        validIcon: dfx.FIXATION_TARGET_ICONS.some((ic) => ic.id === iconId),
        iconCount: dfx.FIXATION_TARGET_ICONS.length,
        intervalMs: dfx.FIXATION_AUTO_INTERVAL_MS,
        target: mod._targetSizePx,
        expectedTarget: Math.round(50 * pxPerMm),
        finishW: r ? r.width : 0,
        finishH: r ? r.height : 0,
        mute: !!mute,
        muteW: mr ? mr.width : 0,
        muteH: mr ? mr.height : 0,
        autoTimer: mod._autoTimerId !== null,
      };
    });
    check('Dynamic fixation: giữ nền #000000 + cỡ vật tiêu 5cm=50×ccPxPerMm, có nút Kết thúc cảm ứng ≥44px',
      dfxPhase2.bg === 'rgb(0, 0, 0)' && dfxPhase2.star &&
      dfxPhase2.target === dfxPhase2.expectedTarget &&
      dfxPhase2.finishW >= 44 && dfxPhase2.finishH >= 44,
      `bg=${dfxPhase2.bg}, star=${dfxPhase2.star}, target=${dfxPhase2.target}px (expected ${dfxPhase2.expectedTarget}px), finish=${Math.round(dfxPhase2.finishW)}×${Math.round(dfxPhase2.finishH)}`);
    check('Dynamic fixation: 40 icon động vật + tự đổi mỗi 3s + nút tắt tiếng ≥44px',
      dfxPhase2.validIcon && dfxPhase2.iconCount === 40 && dfxPhase2.intervalMs === 3000 &&
      dfxPhase2.autoTimer && dfxPhase2.mute &&
      dfxPhase2.muteW >= 44 && dfxPhase2.muteH >= 44,
      `icon=${dfxPhase2.iconId} valid=${dfxPhase2.validIcon}/${dfxPhase2.iconCount}, interval=${dfxPhase2.intervalMs}ms, ` +
      `timer=${dfxPhase2.autoTimer}, mute=${dfxPhase2.mute} ${Math.round(dfxPhase2.muteW)}×${Math.round(dfxPhase2.muteH)}`);
    const dfxMute = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-fixation');
      const mute = document.querySelector('[data-test="dfx-mute-btn"]');
      if (mute) mute.click();
      return {
        muted: !!mod._muted,
        pressed: mute ? mute.getAttribute('aria-pressed') : '',
        label: mute ? (mute.textContent || '').trim() : '',
      };
    });
    check('Dynamic fixation: bấm nút tắt tiếng → aria-pressed + nhãn "Bật tiếng"',
      dfxMute.muted && dfxMute.pressed === 'true' && /Bật tiếng/.test(dfxMute.label),
      `muted=${dfxMute.muted}, pressed=${dfxMute.pressed}, label="${dfxMute.label}"`);

    // Phase 3 phải vừa 390px — min-width:400px cũ tràn ngang.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector('[data-test="dfx-finish-btn"]').click());
    await waitForUi(page, 'Dynamic fixation: phase 3 (HUD chấm điểm CSM)',
      () => !!document.getElementById('save-grading-btn'), null, 5000);
    const dfxGrading = await page.evaluate(() => {
      const hud = document.querySelector('[data-test="dfx-grading"]');
      const r = hud ? hud.getBoundingClientRect() : null;
      return {
        hud: !!hud,
        width: r ? r.width : 0,
        left: r ? r.left : -1,
        viewport: window.innerWidth,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        save: !!document.getElementById('save-grading-btn'),
        autoTimerOff: window.__getTestModule('dynamic-fixation')._autoTimerId === null,
      };
    });
    check('Dynamic fixation 390×844: HUD CSM co giãn theo bề ngang (bỏ min-width 400px gây tràn)',
      dfxGrading.hud && dfxGrading.save && dfxGrading.width <= dfxGrading.viewport &&
      dfxGrading.left >= 0 && dfxGrading.overflowX <= 2 &&
      dfxGrading.autoTimerOff,
      `hud=${dfxGrading.hud}, width=${Math.round(dfxGrading.width)} <= viewport=${dfxGrading.viewport}, ` +
      `left=${Math.round(dfxGrading.left)}, overflowX=${dfxGrading.overflowX}, timerOff=${dfxGrading.autoTimerOff}`);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(200);

    const dfxSaved = await page.evaluate(() => {
      window.__dfxCaps = [];
      if (!window.__dfxWinListener) {
        window.__dfxWinListener = true;
        window.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (d.testId === 'dynamic-fixation') window.__dfxCaps.push(JSON.parse(JSON.stringify(d)));
        });
      }
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
      document.getElementById('save-grading-btn').click();
      const examResults = window.__currentExam.results || [];
      return {
        caps: window.__dfxCaps.slice(),
        exam: examResults
          .filter((r) => r.testId === 'dynamic-fixation')
          .map((r) => ({ testId: r.testId, test_type: r.test_type })),
        hudGone: !document.querySelector('[data-test="dfx-grading"]'),
        result: !!document.querySelector('[data-test="dfx-result"]'),
        badge: (document.querySelector('[data-test="dfx-save-state"]')?.textContent || '').trim(),
        savedFlag: window.__getTestModule('dynamic-fixation')._saved,
      };
    });
    const dfxPayload = dfxSaved.caps[0] || null;
    check('Dynamic fixation: lưu khi có phiên → EMR nhận qua window (bubbles) + testId/test_type/clinical_metrics',
      dfxSaved.caps.length === 1 && dfxSaved.exam.length === 1 &&
      !!dfxPayload && dfxPayload.test_type === 'Dynamic Fixation Stability' &&
      dfxPayload.testId === 'dynamic-fixation' &&
      dfxPayload.clinical_metrics?.['Định thị trung tâm (C)'] === 'PASS' &&
      dfxPayload.clinical_metrics?.['CSM'] === 'C+S+M+',
      `caps=${dfxSaved.caps.length}, exam=${JSON.stringify(dfxSaved.exam)}, test_type=${dfxPayload?.test_type}, CSM=${dfxPayload?.clinical_metrics?.['CSM']}`);
    check('Dynamic fixation: lưu xong gỡ HUD chấm điểm khỏi DOM + trang kết quả báo "Đã lưu ✓"',
      dfxSaved.hudGone && dfxSaved.result && dfxSaved.badge === 'Đã lưu ✓' && dfxSaved.savedFlag === true,
      `hudGone=${dfxSaved.hudGone}, result=${dfxSaved.result}, badge="${dfxSaved.badge}", saved=${dfxSaved.savedFlag}`);

    await page.waitForTimeout(250);
    const dfxStill = await page.evaluate(() => ({
      result: !!document.querySelector('[data-test="dfx-result"]'),
      csm: (document.querySelector('[data-test="dfx-csm-label"]')?.textContent || '').trim(),
    }));
    check('Dynamic fixation: trang kết quả giữ trên màn (không bị cleanup xóa trắng ngay)',
      dfxStill.result && dfxStill.csm === 'C+S+M+',
      `result=${dfxStill.result}, CSM=${dfxStill.csm}`);

    const dfxNoSession = await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-fixation');
      mod.render(0);
      document.getElementById('start-test-btn')?.click();
      document.querySelector('[data-test="dfx-finish-btn"]')?.click();
      window.__dfxCaps = [];
      window.__currentExam = null;
      document.getElementById('save-grading-btn')?.click();
      const badge = document.querySelector('[data-test="dfx-save-state"]');
      const banner = document.getElementById('dfx-result-no-session');
      return {
        caps: window.__dfxCaps.length,
        savedFlag: mod._saved,
        badge: (badge?.textContent || '').trim(),
        bannerVisible: !!banner && banner.hidden === false,
        saveState: document.getElementById('dfx-result-save-btn')?.dataset.saveState || '',
        result: !!document.querySelector('[data-test="dfx-result"]'),
      };
    });
    check('Dynamic fixation: chưa mở phiên → KHÔNG phát EMR, badge "Chưa lưu", banner mở phiên hiện',
      dfxNoSession.caps === 0 && dfxNoSession.savedFlag === false &&
      dfxNoSession.badge === 'Chưa lưu' && dfxNoSession.bannerVisible &&
      dfxNoSession.saveState === 'blocked' && dfxNoSession.result,
      `caps=${dfxNoSession.caps}, badge="${dfxNoSession.badge}", banner=${dfxNoSession.bannerVisible}, saveState=${dfxNoSession.saveState}`);

    // --- Hiding Heidi ---
    // Pre-B9 Đợt C (user duyệt 18/12/2026): bỏ hộp Lobby/hướng dẫn → vào thẳng vùng đo,
    // nên test cũ không còn đặt hide-heidi-guide để chờ bỏ qua modal intro.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await openTest('hiding-heidi');
    const hhd390 = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      const btns = ['hhd-wrong-btn', 'hhd-correct-btn'].map((id) => document.getElementById(id));
      const rects = btns.map((b) => (b ? b.getBoundingClientRect() : null));
      return {
        state: mod._state,
        intro: !!document.querySelector('#heidi-intro-modal, [data-test="hhd-intro"]'),
        bg: getComputedStyle(document.getElementById('display-board')).backgroundColor,
        face: !!document.querySelector('.hhd-face'),
        controls: !!document.querySelector('[data-test="hhd-controls"]'),
        hintCorrect: (document.querySelector('[data-test="hhd-hint-correct"]')?.textContent || '').trim(),
        hintWrong: (document.querySelector('[data-test="hhd-hint-wrong"]')?.textContent || '').trim(),
        minW: Math.min(...rects.map((r) => (r ? r.width : 0))),
        minH: Math.min(...rects.map((r) => (r ? r.height : 0))),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    check('Hiding Heidi 390×844: vào thẳng đo (không hộp Lobby), nền #808080 + mặt Heidi + 2 nút Đúng/Sai ≥44px, không tràn ngang',
      hhd390.state === 'test' && !hhd390.intro && hhd390.bg === 'rgb(128, 128, 128)' && hhd390.face &&
      hhd390.controls && hhd390.minW >= 44 && hhd390.minH >= 44 && hhd390.overflowX <= 2,
      `state=${hhd390.state}, intro=${hhd390.intro}, bg=${hhd390.bg}, face=${hhd390.face}, controls=${hhd390.controls}, ` +
      `min=${Math.round(hhd390.minW)}×${Math.round(hhd390.minH)}, overflowX=${hhd390.overflowX}`);

    check('Hiding Heidi: nhãn mũi tên phải=chuột trái cạnh Đúng, mũi tên trái=chuột phải cạnh Sai',
      /→/.test(hhd390.hintCorrect) && /chuột trái/i.test(hhd390.hintCorrect) &&
      /←/.test(hhd390.hintWrong) && /chuột phải/i.test(hhd390.hintWrong),
      `correct="${hhd390.hintCorrect}", wrong="${hhd390.hintWrong}"`);

    const hhdHintGuard = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      const before = { state: mod._state, idx: mod._contrastIndex, fail: JSON.stringify(mod._failCounts) };
      document.querySelector('[data-test="hhd-hint-wrong"]')?.click();
      document.querySelector('[data-test="hhd-hint-correct"]')?.click();
      return {
        before,
        after: { state: mod._state, idx: mod._contrastIndex, fail: JSON.stringify(mod._failCounts) },
      };
    });
    check('Hiding Heidi: bấm nhãn mũi tên không bắn nhầm trả lời Đúng/Sai',
      hhdHintGuard.before.state === hhdHintGuard.after.state &&
      hhdHintGuard.before.idx === hhdHintGuard.after.idx &&
      hhdHintGuard.before.fail === hhdHintGuard.after.fail,
      `state=${hhdHintGuard.before.state}→${hhdHintGuard.after.state}, idx=${hhdHintGuard.before.idx}→${hhdHintGuard.after.idx}`);

    const hhdMenuGuard = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      const before = mod._contrastIndex;
      const target = document.getElementById('menu-toggle-btn') || document.getElementById('sidebar');
      mod._onBodyClick({ button: 0, target });
      return { before, after: mod._contrastIndex, target: target ? target.id : '' };
    });
    check('Hiding Heidi: cú bấm #menu-toggle-btn/sidebar KHÔNG bị tính là câu trả lời ĐÚNG',
      hhdMenuGuard.before === hhdMenuGuard.after,
      `index ${hhdMenuGuard.before} → ${hhdMenuGuard.after} (target #${hhdMenuGuard.target})`);

    const hhdTransition = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      const testHandler = mod._boundKeydown;
      const removed = [];
      const origRemove = document.removeEventListener.bind(document);
      document.removeEventListener = function (type, fn, opts) {
        removed.push({ type, fn });
        return origRemove(type, fn, opts);
      };
      window.__hhdRemoved = removed;

      window.__hhdCaps = [];
      if (!window.__hhdWinListener) {
        window.__hhdWinListener = true;
        window.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (d.testId === 'hiding-heidi' || d.test_type === 'Preferential_Looking_Heidi') {
            window.__hhdCaps.push(JSON.parse(JSON.stringify(d)));
          }
        });
      }
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };

      // 6 lần ĐÚNG → chạm mức 1.25% → trang kết quả.
      for (let i = 0; i < 6; i++) document.getElementById('hhd-correct-btn')?.click();

      return {
        state: mod._state,
        result: !!document.querySelector('[data-test="hhd-result"]'),
        threshold: (document.querySelector('[data-test="hhd-threshold"]')?.textContent || '').trim(),
        oldKeydownRemoved: removed.some((r) => r.type === 'keydown' && r.fn === testHandler),
        newKeydownIsResult: mod._boundKeydown !== testHandler && typeof mod._boundKeydown === 'function',
        ctxMenuDetached: mod._boundContextMenu === null,
        bodyClickDetached: mod._boundClick === null,
        badge: (document.querySelector('[data-test="hhd-save-state"]')?.textContent || '').trim(),
        bannerHidden: document.getElementById('hhd-no-session')?.hidden,
      };
    });
    check('Hiding Heidi: test→result gỡ listener keydown cũ (không rò) + hiện .vt-result-page ngưỡng 1.25%',
      hhdTransition.state === 'result' && hhdTransition.result &&
      hhdTransition.threshold === '1.25%' && hhdTransition.oldKeydownRemoved &&
      hhdTransition.newKeydownIsResult && hhdTransition.ctxMenuDetached &&
      hhdTransition.bodyClickDetached && hhdTransition.badge === 'Chưa lưu',
      `state=${hhdTransition.state}, threshold="${hhdTransition.threshold}", oldKeydownRemoved=${hhdTransition.oldKeydownRemoved}, ` +
      `newKeydown=${hhdTransition.newKeydownIsResult}, ctx=${hhdTransition.ctxMenuDetached}, click=${hhdTransition.bodyClickDetached}`);

    await page.waitForTimeout(250);
    const hhdStill = await page.evaluate(() => ({
      result: !!document.querySelector('[data-test="hhd-result"]'),
      board: !!window.__getTestModule('hiding-heidi')._board,
      threshold: (document.querySelector('[data-test="hhd-threshold"]')?.textContent || '').trim(),
    }));
    check('Hiding Heidi: KHÔNG tự xóa display-board sau 100ms (trang kết quả còn nguyên)',
      hhdStill.result && hhdStill.board && hhdStill.threshold === '1.25%',
      `result=${hhdStill.result}, board=${hhdStill.board}, threshold="${hhdStill.threshold}"`);

    const hhdSave = await page.evaluate(() => {
      document.getElementById('hhd-save-btn')?.click();
      const caps = window.__hhdCaps || [];
      return {
        caps,
        badge: (document.querySelector('[data-test="hhd-save-state"]')?.textContent || '').trim(),
        saveState: document.getElementById('hhd-save-btn')?.dataset.saveState || '',
        sessionResults: (window.__currentExam?.results || [])
          .filter((r) => r.test_type === 'Preferential_Looking_Heidi').length,
        result: !!document.querySelector('[data-test="hhd-result"]'),
      };
    });
    const hhdPayload = hhdSave.caps[0] || null;
    check('Hiding Heidi: lưu khi có phiên → window nhận event (bubbles) + nút xanh "Đã lưu ✓", giữ trang',
      hhdSave.caps.length === 1 && !!hhdPayload &&
      hhdPayload.test_type === 'Preferential_Looking_Heidi' &&
      Number(hhdPayload.clinical_metrics?.contrast_threshold_percent) === 1.25 &&
      hhdSave.badge === 'Đã lưu ✓' && hhdSave.saveState === 'saved' &&
      hhdSave.sessionResults === 1 && hhdSave.result,
      `caps=${hhdSave.caps.length}, badge="${hhdSave.badge}", saveState=${hhdSave.saveState}, results=${hhdSave.sessionResults}`);

    const hhdNoSession = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      document.getElementById('hhd-restart-btn')?.click();
      window.__currentExam = null;
      window.__hhdCaps = [];
      for (let i = 0; i < 6; i++) document.getElementById('hhd-correct-btn')?.click();
      document.getElementById('hhd-save-btn')?.click();
      const badge = document.querySelector('[data-test="hhd-save-state"]');
      const bannerWrap = document.querySelector('[data-test="hhd-session-banner"]');
      return {
        caps: (window.__hhdCaps || []).length,
        savedFlag: mod._saved,
        badge: (badge?.textContent || '').trim(),
        bannerVisible: !!bannerWrap && bannerWrap.hidden === false,
        saveState: document.getElementById('hhd-save-btn')?.dataset.saveState || '',
        result: !!document.querySelector('[data-test="hhd-result"]'),
      };
    });
    check('Hiding Heidi: chưa mở phiên → không phát EMR, giữ trang kết quả + banner mở phiên',
      hhdNoSession.caps === 0 && hhdNoSession.savedFlag === false &&
      hhdNoSession.badge === 'Chưa lưu' && hhdNoSession.bannerVisible &&
      hhdNoSession.saveState === 'blocked' && hhdNoSession.result,
      `caps=${hhdNoSession.caps}, badge="${hhdNoSession.badge}", banner=${hhdNoSession.bannerVisible}, saveState=${hhdNoSession.saveState}`);

    const hhdCleanup = await page.evaluate(() => {
      const mod = window.__getTestModule('hiding-heidi');
      const resultHandler = mod._boundKeydown;
      const before = (window.__hhdRemoved || []).length;
      mod.cleanup();
      const removed = (window.__hhdRemoved || []).slice(before);
      return {
        resultKeydownRemoved: removed.some((r) => r.type === 'keydown' && r.fn === resultHandler),
        nullHandlers: mod._boundKeydown === null && mod._boundClick === null && mod._boundContextMenu === null,
        boardCleared: document.getElementById('display-board').childElementCount === 0,
        sessionListener: mod._sessionStartedHandler === null,
      };
    });
    await page.evaluate(() => {
      try { delete document.removeEventListener; } catch (e) { /* ignore */ }
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
    });
    check('Hiding Heidi: cleanup gỡ keydown màn kết quả + reset tham chiếu listener (không rò)',
      hhdCleanup.resultKeydownRemoved && hhdCleanup.nullHandlers &&
      hhdCleanup.sessionListener && hhdCleanup.boardCleared,
      `keydownRemoved=${hhdCleanup.resultKeydownRemoved}, nullHandlers=${hhdCleanup.nullHandlers}, ` +
      `session=${hhdCleanup.sessionListener}, boardCleared=${hhdCleanup.boardCleared}`);

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);

    // Chuyển workspace Huấn luyện
    await page.evaluate(() => document.getElementById('workspace-toggle-btn').click());
    // [FLAKE-1] Chờ workspace Huấn luyện hiện ra thay vì ngủ 1500ms.
    await waitForUi(page, 'Chuyển workspace: #workspace-therapeutic hiển thị',
      () => document.getElementById('workspace-therapeutic').style.display !== 'none', null, 8000);
    const ther = await page.evaluate(() => ({
      visible: document.getElementById('workspace-therapeutic').style.display !== 'none',
      lobbyText: (document.getElementById('menu-therapeutic').innerText || '').slice(0, 80),
    }));
    check('Chuyển workspace Huấn luyện + lobby hiển thị', ther.visible, ther.lobbyText.replace(/\s+/g, ' '));

    // ================================================================
    // P0 M1 — Lobby 390x844, thoát non-fullscreen, metrics khi ngắt
    // ================================================================
    await page.evaluate(() => window.startTherapyModule('M1'));
    await page.waitForTimeout(800);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const lobby390 = await page.evaluate(() => {
      const split = document.querySelector('.therapy-lobby-split');
      const close = document.getElementById('btn-close-lobby');
      const banner = document.querySelector('[data-test="lobby-banner"]');
      const lobby = document.getElementById('therapeutic-lobby');
      const sr = split ? split.getBoundingClientRect() : null;
      const cr = close ? close.getBoundingClientRect() : null;
      const br = banner ? banner.getBoundingClientRect() : null;
      // enhanceModalUX bọc nội dung lobby trong .modal-optimized — đó là vùng
      // cuộn thật (lớp ngoài overflow:auto nhưng con cao hơn sẽ cuộn trong wrapper).
      const scroller = lobby ? (lobby.querySelector(':scope > .modal-optimized') || lobby) : null;
      let startReachable = false;
      if (scroller) {
        const prevTop = scroller.scrollTop;
        scroller.scrollTop = scroller.scrollHeight;
        const startBtn = document.getElementById('btn-start-fullscreen');
        const stR = startBtn ? startBtn.getBoundingClientRect() : null;
        startReachable = !!stR && stR.top >= 0 && stR.top < window.innerHeight;
        scroller.scrollTop = prevTop;
      }
      return {
        direction: split ? getComputedStyle(split).flexDirection : '',
        closeLabel: close ? (close.getAttribute('aria-label') || '') : '',
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        closeBottom: cr ? cr.bottom : 0,
        splitTop: sr ? sr.top : 0,
        bannerTop: br ? br.top : -1,
        bannerVisible: !!br && br.top >= 0 && br.top < window.innerHeight && br.bottom > 0,
        lobbyScrollable: !!scroller && scroller.scrollHeight > scroller.clientHeight,
        startReachable,
      };
    });
    check('M1 Lobby 390x844: 1 cột dọc + banner tới được + cuộn tới nút Bắt đầu',
      lobby390.direction === 'column' && lobby390.closeLabel.length > 0 &&
      lobby390.overflowX <= 2 && lobby390.closeBottom <= lobby390.splitTop + 2 &&
      lobby390.bannerVisible && lobby390.startReachable,
      `direction=${lobby390.direction}, overflowX=${lobby390.overflowX}, closeLabel=${lobby390.closeLabel}, closeBottom=${Math.round(lobby390.closeBottom)} <= splitTop=${Math.round(lobby390.splitTop)}, bannerTop=${Math.round(lobby390.bannerTop)}, bannerVisible=${lobby390.bannerVisible}, scrollable=${lobby390.lobbyScrollable}, startReachable=${lobby390.startReachable}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'm1-lobby-390.png') });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);

    // ================================================================
    // Đợt 1 — Bất biến z-index: CC Calib mở TỪ CỔNG LOBBY phải nằm trên
    // Lobby và trên global dialog, hiển thị + click được (không bị che).
    // ================================================================
    const ccGate = await page.evaluate(async () => {
      window.ensureTherapeuticWorkspace?.();
      // Lobby M1 vẫn đang mở từ check phía trên.
      if (!document.getElementById('therapeutic-lobby')) {
        window.startTherapyModule('M1');
        await new Promise((r) => setTimeout(r, 700));
      }
      localStorage.setItem('currentPatientId', 'SMOKE_LOCAL');
      localStorage.setItem('currentPatientName', 'Smoke');
      // Ép trạng thái "chưa hiệu chuẩn" để mở đúng cổng cảnh báo của Lobby.
      window.__smokePrevGetCalPx = window.getCalibrationPxPerMm;
      window.getCalibrationPxPerMm = () => 0;
      const cal = window.__calibrator;
      window.__smokePrevPxPerMm = cal ? cal.pxPerMm : null;
      window.__smokePrevPpi = cal ? cal.ppi : null;
      if (cal) { cal.pxPerMm = 0; cal.ppi = 0; }
      const btn = document.getElementById('btn-start-fullscreen');
      if (btn) btn.click();
      await new Promise((r) => setTimeout(r, 500));
      const dlg = document.querySelector('.global-dialog-overlay .vt-dialog');
      const lobby = document.getElementById('therapeutic-lobby');
      return {
        dlg: !!dlg,
        dlgZ: dlg ? getComputedStyle(dlg.parentElement).zIndex : null,
        lobbyZ: lobby ? getComputedStyle(lobby).zIndex : null,
      };
    });
    check('Đợt 1 CC-gate: Lobby mở cổng cảnh báo bằng dialog sáng (Lobby 100 < dialog 200)',
      ccGate.dlg && ccGate.dlgZ === '200' && ccGate.lobbyZ === '100',
      `dialog=${ccGate.dlg}, dialogZ=${ccGate.dlgZ}, lobbyZ=${ccGate.lobbyZ}`);
    // Bấm "Hiệu chỉnh ngay" → mở modal CC từ chính cổng Lobby.
    const ccConfirm = page.locator('.global-dialog-confirm:visible');
    if (await ccConfirm.count()) {
      await ccConfirm.first().click();
      await page.waitForTimeout(500);
    }
    const ccOnLobby = await page.evaluate(() => {
      const overlay = document.querySelector('.cc-modal-overlay');
      const box = overlay ? overlay.querySelector('.cc-modal-box') : null;
      const r = box ? box.getBoundingClientRect() : null;
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(60, r.height / 2)) : null;
      return {
        overlay: !!overlay,
        z: overlay ? getComputedStyle(overlay).zIndex : null,
        hitInside: !!hit && !!hit.closest('.cc-modal-overlay'),
        saveBtn: !!(overlay && overlay.querySelector('.cc-btn-confirm')),
      };
    });
    check('Đợt 1 CC-trên-Lobby: modal hiệu chuẩn hiển thị, nằm trên Lobby (z 250) và click được nút trong modal',
      ccOnLobby.overlay && ccOnLobby.z === '250' && ccOnLobby.hitInside && ccOnLobby.saveBtn,
      `overlay=${ccOnLobby.overlay}, z=${ccOnLobby.z}, hitInside=${ccOnLobby.hitInside}, saveBtn=${ccOnLobby.saveBtn}`);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-cc-lobby-1920.png') });
    // Đóng modal bằng nút bên trong (chứng minh click được), rồi khôi phục hiệu chuẩn.
    const ccCloseBtn = page.locator('.cc-modal-close:visible');
    if (await ccCloseBtn.count()) {
      await ccCloseBtn.first().click();
      await page.waitForTimeout(300);
    }
    await page.evaluate(() => {
      const cal = window.__calibrator;
      if (typeof window.__smokePrevGetCalPx === 'function') {
        window.getCalibrationPxPerMm = window.__smokePrevGetCalPx;
      }
      if (cal && window.__smokePrevPxPerMm > 0) cal.pxPerMm = window.__smokePrevPxPerMm;
      if (cal && window.__smokePrevPpi > 0) cal.ppi = window.__smokePrevPpi;
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);

    // Khởi động M1 với fullscreen bị chặn (mô phỏng iOS/non-fullscreen)
    await page.evaluate(() => {
      localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
      localStorage.setItem('vision_distance_near_m', '0.4');
      localStorage.setItem('currentPatientId', 'SMOKE_LOCAL');
      localStorage.setItem('currentPatientName', 'Smoke');
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', patientYOB: '1990',
        startTime: Date.now(), results: [], therapy_records: []
      };
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('smoke-non-fullscreen'));
      window.__smokeTherapy = null;
      document.addEventListener('onTherapeuticSessionEnd', (e) => {
        if (e.detail && /M1:/.test(e.detail.gameName)) {
          window.__smokeTherapy = JSON.parse(JSON.stringify(e.detail));
        }
      });
    });
    await page.evaluate(() => document.getElementById('btn-start-fullscreen').click());
    // [FLAKE-1] Chờ game M1 chạy (canvas + currentGame) thay vì ngủ 1100ms.
    await waitForUi(page, 'M1: canvas hiện + currentGame khởi động',
      () => document.querySelectorAll('#workspace-therapeutic canvas').length > 0 &&
        !!(window.therapeuticMenu && window.therapeuticMenu.currentGame), null, 8000);
    const m1Started = await page.evaluate(() => ({
      canvas: document.querySelectorAll('#workspace-therapeutic canvas').length,
      countdown: !!(window.therapeuticMenu && window.therapeuticMenu.currentGame),
    }));
    // Staircase Hess: hứng trúng +5%, trượt −10% (gọi update đồng bộ, không đợi rAF)
    const staircase = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (!g) return null;
      g._paused = true;
      g._countdownActive = false;
      g.gameOver = false;
      g.startTime = Date.now();
      g.drops = [];
      g.hits = 0;
      g.misses = 0;
      g.score = 0;
      g.healthyAlpha = 0.5;
      g._mouseX = 260;
      g._paused = false;
      g.update(0.016); // cập nhật paddle.x theo _mouseX
      const px = g.paddle.x;
      g.drops = [{ x: px + 2, y: g.paddle.y + 2, width: g.dropSizePx, height: g.dropSizePx }];
      g.update(0.016);
      const afterHit = g.healthyAlpha;
      const hits = g.hits;
      g.drops = [{ x: 10, y: g.canvas.height + 5, width: g.dropSizePx, height: g.dropSizePx }];
      g.update(0.016);
      const afterMiss = g.healthyAlpha;
      g._paused = true;
      return { afterHit, afterMiss, hits, misses: g.misses };
    });
    check('M1: staircase Hess đúng chiều (trúng +5%, trượt −10%)',
      !!staircase && Math.abs(staircase.afterHit - 0.55) < 0.0001 &&
      Math.abs(staircase.afterMiss - 0.45) < 0.0001 &&
      staircase.hits === 1 && staircase.misses === 1,
      `hit 0.50→${staircase?.afterHit}, miss→${staircase?.afterMiss}, hits=${staircase?.hits}, misses=${staircase?.misses}`);

    // ================================================================
    // M1 — hàng dưới cùng chỉ dành cho gameplay; HUD/nút điều khiển ở TOP
    // ================================================================
    const m1LayoutCheck = () => page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (!g || !g.canvas) return null;
      const c = g.canvas;
      const wrap = document.getElementById('m1-game-controls');
      const exitBtn = document.querySelector('button[aria-label="Thoát bài tập"]');
      const cr = c.getBoundingClientRect();
      const wr = wrap ? wrap.getBoundingClientRect() : null;
      const er = exitBtn ? exitBtn.getBoundingClientRect() : null;
      const overlaps = (a, b) => !!(a && b &&
        !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      // Ghi lại toạ độ fillText của một lần render đồng bộ để phát hiện chữ ở đáy.
      const proto = CanvasRenderingContext2D.prototype;
      const origFillText = proto.fillText;
      const calls = [];
      proto.fillText = function (text, x, y, ...rest) {
        calls.push({ text: String(text), x, y, h: this.canvas.height });
        return origFillText.call(this, text, x, y, ...rest);
      };
      const wasPaused = g._paused;
      g._paused = true;
      g.render();
      g._paused = wasPaused;
      proto.fillText = origFillText;
      const label = c.getAttribute('aria-label') || '';
      const hudTop = ['Điểm số', 'Mắt tập', 'Tương phản mắt lành'].every((s) =>
        calls.some((k) => k.text.includes(s) && k.y < 110));
      return {
        canvasBottom: cr.bottom,
        wrapTop: wr ? wr.top : null,
        wrapBottom: wr ? wr.bottom : null,
        wrapLeft: wr ? wr.left : null,
        inBottomZone: !!(wr && cr && wr.top > cr.bottom - 100),
        overlapsExit: overlaps(wr, er),
        bottomText: calls.filter((k) => k.y > k.h - 100 && k.text.trim()).map((k) => k.text),
        hudOk: /Điểm số/.test(label) && /Level/.test(label) &&
          /Mắt tập/.test(label) && /Tương phản mắt lành/.test(label),
        hudTop,
        hintTop: calls.some((k) => /ESC để thoát/.test(k.text) && k.y < 130),
        wrapText: wrap ? wrap.innerText.replace(/\s+/g, ' ').trim() : '',
      };
    });

    const m1Desktop = await m1LayoutCheck();
    check('M1 desktop: không còn chữ/nút ở hàng dưới cùng; HUD đủ ở TOP',
      !!m1Desktop && !m1Desktop.inBottomZone && !m1Desktop.overlapsExit &&
      m1Desktop.bottomText.length === 0 && m1Desktop.hudOk && m1Desktop.hudTop && m1Desktop.hintTop,
      `wrapTop=${Math.round(m1Desktop?.wrapTop || 0)}/${Math.round(m1Desktop?.canvasBottom || 0)}, ` +
      `bottomText=${JSON.stringify(m1Desktop?.bottomText || [])}, hud=${m1Desktop?.hudOk}/${m1Desktop?.hudTop}, ` +
      `hintTop=${m1Desktop?.hintTop}, wrap="${m1Desktop?.wrapText}"`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(900);
    const m1Mobile = await m1LayoutCheck();
    check('M1 390x844: không còn chữ/nút ở hàng dưới cùng; HUD đủ ở TOP',
      !!m1Mobile && !m1Mobile.inBottomZone && !m1Mobile.overlapsExit &&
      m1Mobile.bottomText.length === 0 && m1Mobile.hudOk && m1Mobile.hudTop && m1Mobile.hintTop,
      `wrapTop=${Math.round(m1Mobile?.wrapTop || 0)} (left=${Math.round(m1Mobile?.wrapLeft || 0)}), ` +
      `bottomText=${JSON.stringify(m1Mobile?.bottomText || [])}, hud=${m1Mobile?.hudOk}/${m1Mobile?.hudTop}, ` +
      `hintTop=${m1Mobile?.hintTop}, wrap="${m1Mobile?.wrapText}"`);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(600);

    const passCrit = await page.evaluate(() => {
      const c = window.__therapyPassCriterion;
      return c ? {
        r80: c.computeCompletionRate(8, 2), p80: c.isCatchPassed(80),
        r799: c.computeCompletionRate(799, 201), p799: c.isCatchPassed(79.9),
      } : null;
    });
    check('M1: tiêu chí ĐẠT dùng chung đúng mốc 80%',
      !!passCrit && passCrit.r80 === 80 && passCrit.p80 === true && passCrit.p799 === false,
      `80%=${passCrit?.r80}/${passCrit?.p80}, 79.9%=${passCrit?.r799}/${passCrit?.p799}`);
    await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (g) { g._paused = false; g.hits = 5; g.misses = 3; g.healthyAlpha = 0.4; }
    });
    await page.evaluate(() => {
      const btn = document.querySelector('button[aria-label="Thoát bài tập"]');
      if (btn) btn.click();
    });
    await page.waitForTimeout(900);
    const afterExit = await page.evaluate(() => ({
      fullscreen: !!document.fullscreenElement,
      modal: (document.getElementById('global-result-modal')?.style.display || '') === 'flex',
      body: document.body.innerText.slice(0, 200),
      therapy: window.__smokeTherapy,
    }));
    const m1Metrics = afterExit.therapy?.metrics?.customData || {};
    check('M1: thoát non-fullscreen không kẹt màn trắng (modal/lobby hiển thị)',
      !afterExit.fullscreen && (afterExit.modal || /BẮT ĐẦU TẬP|Phác đồ/i.test(afterExit.body)),
      `fullscreen=${afterExit.fullscreen}, modal=${afterExit.modal}`);
    check('M1: ngắt giữa chừng vẫn lưu đủ metrics (hits/misses/C-Ratio/completionRate)',
      m1Metrics.hits === 5 && m1Metrics.misses === 3 &&
      Number(m1Metrics.completionRate) === 62.5 && Number(m1Metrics.finalAlpha) === 0.4 &&
      m1Metrics.passed === false && afterExit.therapy?.metrics?.interrupted === true,
      `hits=${m1Metrics.hits}, misses=${m1Metrics.misses}, rate=${m1Metrics.completionRate}, alpha=${m1Metrics.finalAlpha}, passed=${m1Metrics.passed}, interrupted=${afterExit.therapy?.metrics?.interrupted}`);

    // Đóng Global Result Modal → phải quay về Lobby (không còn canvas kẹt)
    await page.evaluate(() => { if (typeof window.closeGlobalResultModal === 'function') window.closeGlobalResultModal(); });
    await page.waitForTimeout(900);
    const backLobby = await page.evaluate(() => ({
      canvas: document.querySelectorAll('#workspace-therapeutic canvas').length,
      cards: document.querySelectorAll('#menu-therapeutic .module-card, #therapeutic-content .module-card').length,
      hasLobbyText: /BẮT ĐẦU TẬP|Phác đồ|Giai đoạn/i.test(document.body.innerText),
    }));
    check('M1: đóng kết quả → về Lobby, không còn canvas/màn trắng',
      backLobby.canvas === 0 && backLobby.hasLobbyText,
      `canvas=${backLobby.canvas}, cards=${backLobby.cards}`);

    // M1 kết thúc đạt 80%: game → Global Result Modal → EMR phải nhất quán
    await page.evaluate(() => window.startTherapyModule('M1'));
    await page.waitForTimeout(700);
    await page.evaluate(() => document.getElementById('btn-start-fullscreen').click());
    // [FLAKE-1] Chờ game M1 khởi động thay vì ngủ 1000ms.
    await waitForUi(page, 'M1 (đạt 80%): currentGame khởi động',
      () => !!(window.therapeuticMenu && window.therapeuticMenu.currentGame), null, 8000);
    await page.evaluate(() => {
      window.__smokeTherapy = null;
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (g) {
        g._countdownActive = false;
        g.hits = 8;
        g.misses = 2;
        g.score = 8;
        g.healthyAlpha = 0.8;
        g.gameOver = false;
        g._endGame('complete');
      }
    });
    await page.waitForTimeout(900);
    const pass80 = await page.evaluate(() => ({
      modalText: document.getElementById('res-modal-score')?.innerText || '',
      modalVisible: (document.getElementById('global-result-modal')?.style.display || '') === 'flex',
      metrics: window.__smokeTherapy?.metrics || null,
    }));
    const p80 = pass80.metrics?.customData || {};
    check('M1 80%: ĐẠT nhất quán ở game/modal/EMR (không lệch ngưỡng)',
      Number(p80.completionRate) === 80 && p80.passed === true &&
      pass80.modalVisible && /ĐẠT/.test(pass80.modalText) && !/CHƯA ĐẠT/.test(pass80.modalText),
      `rate=${p80.completionRate}, passed=${p80.passed}, modal=${pass80.modalVisible}, text=${pass80.modalText.slice(0, 60).replace(/\s+/g, ' ')}`);
    await page.evaluate(() => { if (typeof window.closeGlobalResultModal === 'function') window.closeGlobalResultModal(); });
    await page.waitForTimeout(600);

    // ================================================================
    // REMOTE v3 (Đợt 5) — Kiosk cố định, dual-transport, 29/29, M1
    // ================================================================
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', patientYOB: '1990',
        startTime: Date.now(), results: [], therapy_records: [],
      };
      window.__remoteCaptures = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') {
          window.__remoteCaptures.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
      try {
        if (window.SettingsStore) window.SettingsStore.set('vision-therapy-cc-pxpermm', '3.78');
        localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
        // Đồng bộ fingerprint với màn hình test hiện tại: các test trước đã đổi
        // viewport nhiều lần, fingerprint cũ sẽ khiến Amsler (cổng cứng) bị chặn
        // sau F5 dù fixture cố ý giả lập máy đã hiệu chuẩn.
        if (typeof window.getCalibrationScreenFingerprint === 'function') {
          localStorage.setItem('vision-therapy-cc-fingerprint', window.getCalibrationScreenFingerprint());
        }
        if (window.__calibrator && window.__calibrator.reloadFromStorage) window.__calibrator.reloadFromStorage();
      } catch (e) { /* ignore */ }
      if (document.getElementById('workspace-therapeutic')?.style.display !== 'none') {
        document.getElementById('workspace-toggle-btn').click();
      }
    });
    await page.waitForTimeout(700);
    await openTest('far-vision-etdrs');
    await page.evaluate(async () => {
      window.__state.stepIndex = 7;
      await window.__getTestModule('far-vision-etdrs').render(7);
    });
    // Tự khởi động dual-transport không cần bấm nút QR.
    await waitForUi(page, 'Remote v3 auto-start: Host online + mirror ETDRS',
      () => {
        const d = window.__remoteHost && window.__remoteHost.getDebugInfo
          ? window.__remoteHost.getDebugInfo() : null;
        return !!(d && d.kioskId && d.channelId && d.firestoreOnline &&
          d.online && d.mode === 'dual' && d.lastMirror &&
          d.lastMirror.testId === 'far-vision-etdrs');
      }, null, 15000);

    const hostInit = await page.evaluate(() => {
      const debug = window.__remoteHost.getDebugInfo();
      let kiosk = null;
      let channel = null;
      let cookie = '';
      try {
        kiosk = JSON.parse(localStorage.getItem('vt.remote.kiosk.v3') || 'null');
        const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
        channel = (db.channels || {})[`${debug.kioskId}/${debug.channelId}`] || null;
        cookie = document.cookie || '';
      } catch (e) { /* ignore */ }
      return { debug, kiosk, channel, cookie };
    });
    const kioskId = hostInit.debug.kioskId;
    const initialChannelId = hostInit.debug.channelId;
    const initialSecret = hostInit.kiosk && hostInit.kiosk.pairSecret;
    const link = hostInit.debug.links && hostInit.debug.links.firestore;
    const linkOk = !!(link &&
      new RegExp(`/remote\\.html#kiosk=${kioskId}&k=${initialSecret || '[A-Z2-9]{24}'}$`).test(link) &&
      !/\?/.test(link));
    check('Remote v3 auto-start: Host tự đăng ký kiosk + channel (không bấm QR), khoá lưu localStorage thuần (không cookie), link #kiosk/#k (không query)',
      hostInit.debug.mode === 'dual' && hostInit.debug.firestoreOnline === true &&
      hostInit.debug.online === true && hostInit.debug.keyVersion === 1 &&
      !!hostInit.kiosk && hostInit.kiosk.kioskId === kioskId &&
      hostInit.kiosk.pairSecret === initialSecret &&
      hostInit.kiosk.hostMasterKey.length === 24 &&
      !!hostInit.channel && hostInit.channel.status === 'online' &&
      typeof hostInit.channel.hostUid === 'string' && hostInit.channel.hostUid.length > 0 &&
      !hostInit.cookie.includes(initialSecret) && !hostInit.cookie.includes(kioskId) &&
      linkOk,
      `mode=${hostInit.debug.mode}/${hostInit.debug.firestoreOnline}, keyV=${hostInit.debug.keyVersion}, kiosk=${kioskId}, link=${link}, cookieLeak=${hostInit.cookie.includes(initialSecret || kioskId)}`);

    await page.evaluate(() => document.getElementById('remote-qr-btn').click());
    await page.waitForTimeout(400);
    const panelState = await page.evaluate(() => {
      const overlay = document.getElementById('remote-panel-overlay');
      return {
        overlay: !!overlay,
        mode: overlay?.dataset.mode || '',
        revoked: overlay?.dataset.revoked || '',
        fsUrl: (document.getElementById('remote-firestore-url')?.textContent || '').trim(),
        lanUrl: (document.getElementById('remote-lan-url')?.textContent || '').trim(),
        fsQr: !!document.querySelector('#remote-firestore-qr-svg svg'),
        statusMode: document.getElementById('remote-panel-status')?.dataset.mode || '',
        statusText: (document.getElementById('remote-panel-status')?.textContent || '').trim(),
        keyVersionText: (document.getElementById('remote-key-version')?.textContent || '').trim(),
        hasRevoke: !!document.getElementById('remote-revoke-btn'),
        hasRotate: !!document.getElementById('remote-rotate-btn'),
      };
    });
    await page.evaluate(() => window.__remoteHost.closePanel());
    check('Remote v3 Panel: 2 khối link LAN + Internet, QR, trạng thái dual, nút Thu hồi/Đổi khoá, keyVersion v1',
      panelState.overlay && panelState.mode === 'dual' &&
      panelState.fsUrl === link && panelState.fsQr &&
      panelState.statusMode === 'dual' && panelState.statusText &&
      /v1/.test(panelState.keyVersionText) &&
      panelState.hasRevoke && panelState.hasRotate,
      `overlay=${panelState.overlay}, mode=${panelState.mode}, qr=${panelState.fsQr}, url=${panelState.fsUrl}, text="${panelState.statusText}", kv="${panelState.keyVersionText}"`);

    const remote = await context.newPage();
    await remote.setViewportSize({ width: 390, height: 844 });
    const remoteErrors = [];
    remote.on('console', (m) => { if (m.type() === 'error') remoteErrors.push(m.text().slice(0, 200)); });
    remote.on('pageerror', (e) => remoteErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));
    await remote.goto(link, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForUi(remote, 'Remote v3: app điện thoại boot (protocol v3)',
      () => !!document.getElementById('remote-app') && !!window.__remoteClient &&
        window.__remoteClient.protocol === 'v3', null, 10000);
    await waitPhoneMirror(remote, 'Remote v3 zero-confirm: thấy mirror ETDRS + điều khiển ngay',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        !document.getElementById('remote-app')?.classList.contains('is-locked') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-etdrs' &&
        document.querySelectorAll('.remote-letter').length === 5, 12000);
    const phoneInit = await remote.evaluate((kid) => {
      let cred = {};
      try { cred = JSON.parse(localStorage.getItem('vt.remote.phone.cred.v3') || '{}'); } catch (e) { /* ignore */ }
      return {
        hash: location.hash,
        cred,
        status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
        locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
        protocol: window.__remoteClient?.protocol,
        channelId: window.__remoteClient?.channelId,
        mirrorTestId: window.__remoteClient?.mirror?.testId || null,
      };
    }, kioskId);
    const hostDialogCount = await page.locator('.global-dialog-confirm:visible').count();
    check('Remote v3 zero-confirm: mở link cố định #kiosk=&k= → kết nối ngay (0 popup), ẩn k khỏi URL, lưu cred localStorage, thấy mirror + điều khiển',
      /Đã kết nối/.test(phoneInit.status) && !phoneInit.locked &&
      phoneInit.protocol === 'v3' && phoneInit.channelId === initialChannelId &&
      phoneInit.hash === `#kiosk=${kioskId}` &&
      phoneInit.cred[kioskId] === initialSecret && hostDialogCount === 0 &&
      phoneInit.mirrorTestId === 'far-vision-etdrs',
      `status="${phoneInit.status}", locked=${phoneInit.locked}, hash=${phoneInit.hash}, credOk=${phoneInit.cred[kioskId] === initialSecret}, hostDialog=${hostDialogCount}, proto=${phoneInit.protocol}`);

    // Mirror ETDRS khớp Host + không PHI trong mock Firestore (kiosk/channel/commands).
    const hostMirror = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      return {
        letters: m._letters.slice(0, m._total),
        row: (document.getElementById('etdrs-row-indicator')?.textContent || '').trim(),
        step: window.__state.stepIndex,
      };
    });
    const remoteMirror = await remote.evaluate(() => ({
      letters: Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || ''),
      row: (document.getElementById('mirror-row')?.textContent || '').trim(),
      warningExam: document.getElementById('remote-warning-exam')?.hidden === false,
    }));
    const fsDocs = await page.evaluate(({ kid, ch }) => {
      try {
        const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
        return {
          kiosk: (db.kiosks || {})[kid] || null,
          channel: (db.channels || {})[`${kid}/${ch}`] || null,
          commands: (db.commands || {})[`${kid}/${ch}`] || {},
        };
      } catch (e) { return { kiosk: null, channel: null, commands: {} }; }
    }, { kid: kioskId, ch: initialChannelId });
    const fsJson = JSON.stringify(fsDocs);
    const noPhiFs = !/patientId|patientName|Smoke|SMOKE_LOCAL|1990|\bphone\b|\byob\b/i.test(fsJson);
    const mirrorBytes = Buffer.byteLength(JSON.stringify(fsDocs.channel?.mirror || {}), 'utf8');
    check('Remote v3 mirror ETDRS khớp 5 chữ Sloan + Dòng X/14; bản ghi mock Firestore (kiosk/channel) không PHI, mirror ≤ 4KB',
      !!fsDocs.kiosk && !!fsDocs.channel && !!fsDocs.channel.mirror &&
      hostMirror.letters.length === 5 && remoteMirror.letters.length === 5 &&
      remoteMirror.letters.join('') === hostMirror.letters.join('') &&
      remoteMirror.row === hostMirror.row && !remoteMirror.warningExam &&
      noPhiFs && mirrorBytes <= 4096,
      `host=${hostMirror.letters.join('')} "${hostMirror.row}", remote=${remoteMirror.letters.join('')} "${remoteMirror.row}", phi=${!noPhiFs}, bytes=${mirrorBytes}`);

    // Điện thoại thứ 2 cùng link cố định (kiosk cho phép nhiều thiết bị) — không cần xác nhận.
    const remoteSecond = await context.newPage();
    await remoteSecond.setViewportSize({ width: 390, height: 844 });
    await remoteSecond.goto(link, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitPhoneMirror(remoteSecond, 'Remote v3 thiết bị 2 cùng link: nhận mirror ngay',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        !document.getElementById('remote-app')?.classList.contains('is-locked') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-etdrs', 12000);
    const secondPhone = await remoteSecond.evaluate(() => ({
      locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
      status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
      letters: document.querySelectorAll('.remote-letter').length,
    }));
    await remoteSecond.close();
    check('Remote v3: thiết bị thứ 2 cùng link cố định kết nối trực tiếp (0 xác nhận), thấy mirror 5 chữ, không bị khoá',
      !secondPhone.locked && /Đã kết nối/.test(secondPhone.status) && secondPhone.letters === 5,
      `locked=${secondPhone.locked}, status="${secondPhone.status}", letters=${secondPhone.letters}`);

    // F5 Host: giữ nguyên kioskId/pairSecret/link, điện thoại vẫn kết nối.
    const beforeReloadHost = await page.evaluate(() => window.__remoteHost.getDebugInfo());
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForUi(page, 'Remote v3 F5 Host: app boot lại + RemoteHost online',
      () => !!(window.__remoteHost && window.__remoteHost.getDebugInfo && window.__remoteHost.getDebugInfo().firestoreOnline) &&
        !!window.__state, null, 20000);
    await dismissCalibrationGate(page);
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', patientYOB: '1990',
        startTime: Date.now(), results: [], therapy_records: [],
      };
      window.__remoteCaptures = [];
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') {
          window.__remoteCaptures.push(JSON.parse(JSON.stringify(e.detail)));
        }
      });
    });
    await page.evaluate(() => document.querySelector('[data-test="far-vision-etdrs"]').click());
    await waitForUi(page, 'Remote v3 F5 Host: ETDRS render lại',
      () => window.__state.currentTest === 'far-vision-etdrs' &&
        !!document.querySelector('#display-board .etdrs-letter'), null, 8000);
    await page.evaluate(async () => {
      window.__state.stepIndex = 7;
      await window.__getTestModule('far-vision-etdrs').render(7);
    });
    await waitForUi(page, 'Remote v3 F5 Host: mirror đẩy lại sau reload',
      () => {
        const d = window.__remoteHost?.getDebugInfo?.();
        return !!(d && d.firestoreOnline && d.lastMirror &&
          d.lastMirror.testId === 'far-vision-etdrs');
      }, null, 15000);
    const afterReloadHost = await page.evaluate(() => window.__remoteHost.getDebugInfo());
    await waitPhoneMirror(remote, 'Remote v3 F5 Host: điện thoại vẫn kết nối, nhận mirror mới',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-etdrs' &&
        /^[A-Z]{5}$/.test(Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join('')), 12000);
    check('Remote v3 F5 Host: kioskId/pairSecret/channelId/link giữ nguyên 100%, điện thoại không cần duyệt lại vẫn nhận mirror',
      afterReloadHost.kioskId === kioskId &&
      afterReloadHost.secret === beforeReloadHost.secret &&
      afterReloadHost.channelId === beforeReloadHost.channelId &&
      afterReloadHost.links.firestore === beforeReloadHost.links.firestore &&
      afterReloadHost.keyVersion === 1,
      `kiosk=${afterReloadHost.kioskId === kioskId}, secret=${afterReloadHost.secret === beforeReloadHost.secret}, channel=${afterReloadHost.channelId === beforeReloadHost.channelId}, link=${afterReloadHost.links.firestore === beforeReloadHost.links.firestore}`);

    // F5 Phone: URL chỉ còn #kiosk= (hoặc mất hash) → tự đọc localStorage cred → kết nối lại.
    await remote.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForUi(remote, 'Remote v3 F5 Phone: boot lại + tự dùng cred localStorage',
      () => !!window.__remoteClient && window.__remoteClient.protocol === 'v3' &&
        !document.getElementById('remote-app')?.classList.contains('is-locked'), null, 10000);
    await waitPhoneMirror(remote, 'Remote v3 F5 Phone: kết nối lại bằng cred đã lưu, thấy mirror',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-etdrs' &&
        document.querySelectorAll('.remote-letter').length === 5, 12000);
    const phoneAfterReload = await remote.evaluate(() => ({
      status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
      locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
      hash: location.hash,
      channelId: window.__remoteClient?.channelId,
      testId: window.__remoteClient?.mirror?.testId || null,
    }));
    check('Remote v3 F5 Phone: URL chỉ còn #kiosk=, tự lấy pairSecret từ localStorage → kết nối lại ngay, không khoá',
      /Đã kết nối/.test(phoneAfterReload.status) && !phoneAfterReload.locked &&
      phoneAfterReload.channelId === initialChannelId &&
      phoneAfterReload.testId === 'far-vision-etdrs' &&
      phoneAfterReload.hash === `#kiosk=${kioskId}`,
      `status="${phoneAfterReload.status}", locked=${phoneAfterReload.locked}, hash=${phoneAfterReload.hash}, channelOk=${phoneAfterReload.channelId === initialChannelId}`);

    // Picker 33 bài (6 nhóm + Tất cả) trên 390×844.
    await remote.click('#remote-picker-btn');
    await waitForUi(remote, 'Remote v3 picker: sheet mở đủ 33 bài',
      () => document.getElementById('remote-picker-overlay')?.hidden === false &&
        document.querySelectorAll('#remote-picker-list [data-test-id]').length === 33, null, 5000);
    const pickerInfo = await remote.evaluate(async () => {
      const ids = Array.from(document.querySelectorAll('#remote-picker-list [data-test-id]'))
        .map((b) => b.dataset.testId);
      const tabs = Array.from(document.querySelectorAll('#remote-picker-tabs [data-group]'))
        .map((b) => b.dataset.group);
      const cat = await import('/js/remote_catalog.js');
      const active = document.querySelector('#remote-picker-list .picker-item.is-active');
      const minH = Math.min(...Array.from(document.querySelectorAll('#remote-picker-overlay button'))
        .filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect().height));
      return {
        ids, tabs,
        catalog: cat.REMOTE_TEST_IDS.slice(),
        activeId: active ? active.dataset.testId : null,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minH,
      };
    });
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-picker-390.png') });
    check('Remote v3 Picker 390×844: đủ 33/XA/Gần/2 mắt/Võng mạc/Nhi/Auto, highlight bài đang mở, không tràn ngang, nút ≥ 44px, artifact remote-picker-390.png',
      pickerInfo.ids.length === 33 &&
      JSON.stringify(pickerInfo.ids) === JSON.stringify(pickerInfo.catalog) &&
      ['all', 'far', 'near', 'binocular', 'neuro', 'pediatric', 'auto'].every((g) => pickerInfo.tabs.includes(g)) &&
      pickerInfo.activeId === 'far-vision-etdrs' &&
      pickerInfo.overflowX <= 2 && pickerInfo.minH >= 44,
      `items=${pickerInfo.ids.length}, tabs=${pickerInfo.tabs.join(',')}, active=${pickerInfo.activeId}, overflow=${pickerInfo.overflowX}, minH=${pickerInfo.minH?.toFixed(1)}`);
    await remote.click('[data-test="remote-picker-tab-auto"]');
    const autoTabCount = await remote.evaluate(() => document.querySelectorAll('#remote-picker-list [data-test-id]').length);
    await remote.click('[data-test="remote-picker-tab-all"]');
    await remote.click('[data-test="remote-picker-item-far-vision-snellen"]');
    await waitForUi(page, 'Remote v3 SELECT_TEST từ picker: Host mở Snellen',
      () => window.__state.currentTest === 'far-vision-snellen' &&
        window.__remoteHost?.getDebugInfo?.()?.lastMirror?.testId === 'far-vision-snellen', null, 10000);
    await waitPhoneMirror(remote, 'Remote v3 SELECT_TEST: điện thoại chuyển view VA Snellen',
      () => document.getElementById('remote-app')?.classList.contains('is-va') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-snellen' &&
        !document.getElementById('remote-app')?.classList.contains('is-unsupported'), 10000);
    const pickerSelect = await remote.evaluate(() => ({
      isVa: document.getElementById('remote-app')?.classList.contains('is-va'),
      label: (document.getElementById('va-chart-name')?.textContent || '').trim(),
      testId: window.__remoteClient?.mirror?.testId || null,
      pickerHidden: document.getElementById('remote-picker-overlay')?.hidden !== false,
    }));
    const selectHostDialog = await page.locator('.global-dialog-confirm:visible').count();
    check('Remote v3 Picker lọc Auto = 5 bài; chạm Snellen → SELECT_TEST mở đúng bài trên Host + điện thoại chuyển view VA (0 popup)',
      autoTabCount === 5 && pickerSelect.isVa && /Snellen/.test(pickerSelect.label) &&
      pickerSelect.testId === 'far-vision-snellen' && pickerSelect.pickerHidden &&
      selectHostDialog === 0,
      `auto=${autoTabCount}, isVa=${pickerSelect.isVa}, label="${pickerSelect.label}", testId=${pickerSelect.testId}, dialog=${selectHostDialog}`);

    // Vòng lặp đủ 33/33 bài Khám trên Host + Remote 390×844.
    const catalogIds = await page.evaluate(async () => (await import('/js/remote_catalog.js')).REMOTE_TEST_IDS.slice());
    const loopFailures = [];
    const loopResults = [];
    for (const id of catalogIds) {
      const sent = await remote.evaluate((tid) => window.__remoteClient._send('SELECT_TEST', { testId: tid }), id);
      const hostOk = await waitForUi(page, `SELECT_TEST ${id}: Host mở bài + mirror`,
        (tid) => window.__state.currentTest === tid &&
          window.__remoteHost?.getDebugInfo?.()?.lastMirror?.testId === tid, id, 12000);
      const phoneOk = await waitPhoneMirror(remote, `Remote 33/33: ${id} nhận mirror + view hợp lệ`,
        (tid) => {
          const c = window.__remoteClient;
          const m = c && c.mirror;
          const app = document.getElementById('remote-app');
          if (!m || m.testId !== tid || !app) return false;
          if (app.classList.contains('is-unsupported') || app.classList.contains('is-locked')) return false;
          const view = app.classList.contains('is-etdrs') ? 'etdrs'
            : app.classList.contains('is-va') ? 'va'
              : app.classList.contains('is-generic') ? 'generic' : 'other';
          if (view === 'other') return false;
          if (view === 'generic') {
            return (document.querySelector('[data-test="generic-view"]')?.innerText || '').trim().length > 0;
          }
          if (view === 'va') {
            const name = (document.getElementById('va-chart-name')?.textContent || '').trim();
            return name.length > 0 && name !== '—';
          }
          return document.querySelectorAll('.remote-letter:not(.is-empty)').length > 0;
        }, id, 10000);
      const info = await remote.evaluate((tid) => {
        const app = document.getElementById('remote-app');
        const c = window.__remoteClient;
        const m = (c && c.mirror) || {};
        const buttons = Array.from(document.querySelectorAll('#remote-app button'))
          .filter((b) => b.offsetParent !== null);
        const heights = buttons.map((b) => b.getBoundingClientRect().height);
        const view = app?.classList.contains('is-etdrs') ? 'etdrs'
          : app?.classList.contains('is-va') ? 'va'
            : app?.classList.contains('is-generic') ? 'generic' : 'other';
        const json = JSON.stringify(m);
        return {
          tid,
          testId: m.testId || null,
          workspace: m.workspace || null,
          view,
          locked: !!app?.classList.contains('is-locked'),
          unsupported: !!app?.classList.contains('is-unsupported'),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          minButton: heights.length ? Math.min(...heights) : 0,
          bytes: new TextEncoder().encode(json).length,
          phi: /patientId|patientName|SMOKE_LOCAL|\byob\b|\bphone\b/i.test(json),
        };
      }, id);
      const ok = sent && hostOk && phoneOk && info.testId === id &&
        info.workspace === 'diagnostic' &&
        (info.view === 'etdrs' || info.view === 'va' || info.view === 'generic') &&
        !info.locked && !info.unsupported && info.overflowX <= 2 &&
        info.minButton >= 44 && info.bytes <= 4096 && !info.phi;
      loopResults.push({ id, ok, info });
      if (!ok) {
        loopFailures.push(`${id}: sent=${sent} host=${hostOk} phone=${phoneOk} ` +
          `view=${info.view}/${info.workspace}/${info.testId} lock=${info.locked} unsup=${info.unsupported} ` +
          `over=${info.overflowX} minBtn=${info.minButton?.toFixed(1)} bytes=${info.bytes} phi=${info.phi}`);
      }
    }
    check('Remote v3 33/33 bài Khám trên Host + Remote 390×844: mọi bài có mirror hợp lệ (≤4KB, không PHI), không trắng/unsupported, overflowX ≤ 2, nút ≥ 44px, SELECT_TEST chạy thật',
      loopFailures.length === 0 && loopResults.length === 33 &&
      new Set(loopResults.map((r) => r.id)).size === 33,
      loopFailures.length ? loopFailures.slice(0, 4).join(' | ') : `33/33 OK: ${loopResults.map((r) => `${r.id}:${r.info.view}`).join(', ')}`);
    const loopViews = loopResults.reduce((acc, r) => { acc[r.info.view] = (acc[r.info.view] || 0) + 1; return acc; }, {});
    check('Remote v3 33/33 phân bổ view: ETDRS + VA + Generic View Engine (không view nào trắng)',
      loopViews.etdrs === 1 && loopViews.va === 3 && loopViews.generic === 29,
      JSON.stringify(loopViews));

    // Thực thi ít nhất 1 lệnh thật cho mỗi nhóm bài (6 nhóm).
    const selectRemote = async (id) => {
      await remote.evaluate((tid) => window.__remoteClient._send('SELECT_TEST', { testId: tid }), id);
      await waitForUi(page, `Group setup ${id}: Host mở bài`,
        (tid) => window.__state.currentTest === tid &&
          window.__remoteHost?.getDebugInfo?.()?.lastMirror?.testId === tid, id, 12000);
      await waitPhoneMirror(remote, `Group setup ${id}: phone nhận mirror`,
        (tid) => window.__remoteClient?.mirror?.testId === tid, id, 10000);
    };
    const groupResults = {};
    // Nhóm Xa: ETDRS NEXT/PREV/SHUFFLE (trên thanh điều hướng ETDRS).
    await selectRemote('far-vision-etdrs');
    const stepFar = await page.evaluate(() => window.__state.stepIndex);
    const lettersFarBefore = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      return m._letters.slice(0, m._total).join('');
    });
    await remote.click('#remote-next');
    const farNext = await waitForUi(page, 'Nhóm Xa: ETDRS NEXT',
      (s) => window.__state.stepIndex === s + 1, stepFar, 8000);
    await remote.click('#remote-prev');
    const farPrev = await waitForUi(page, 'Nhóm Xa: ETDRS PREV',
      (s) => window.__state.stepIndex === s, stepFar, 8000);
    await remote.click('#remote-shuffle');
    const farShuffle = await waitForUi(page, 'Nhóm Xa: ETDRS SHUFFLE đổi bộ chữ',
      (before) => {
        const m = window.__getTestModule('far-vision-etdrs');
        return m._letters.slice(0, m._total).join('') !== before;
      }, lettersFarBefore, 8000);
    const lettersFarAfter = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      return m._letters.slice(0, m._total).join('');
    });
    await waitPhoneMirror(remote, 'Nhóm Xa: mirror điện thoại khớp 5 chữ sau SHUFFLE',
      (expected) => Array.from(document.querySelectorAll('.remote-letter'))
        .map((e) => e.dataset.letter || '').join('') === expected,
      lettersFarAfter, 8000);
    groupResults.far = farNext && farPrev && farShuffle;
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-etdrs-390.png') });

    // Nhóm Gần: N-point NEXT tăng cỡ.
    await selectRemote('near-vision-npoint');
    const npointBefore = await page.evaluate(() => Number(window.__getTestModule('near-vision-npoint')._currentIndex || 0));
    await remote.click('[data-test="generic-next"]');
    const npointOk = await waitForUi(page, 'Nhóm Gần: N-point NEXT đổi cấp',
      (b) => Number(window.__getTestModule('near-vision-npoint')._currentIndex || 0) !== b, npointBefore, 8000);
    await waitPhoneMirror(remote, 'Nhóm Gần: mirror N-point cập nhật',
      () => /Cấp 2\//.test(document.querySelector('[data-test="generic-summary"]')?.textContent || '') ||
        /Cấp 2\//.test(document.querySelector('[data-test="generic-phase"]')?.textContent || ''), 8000);
    groupResults.near = npointOk;

    // Nhóm Hai mắt: Astigmatism đổi mắt.
    await selectRemote('astigmatism');
    const astigEyeBefore = await page.evaluate(() => window.__getTestModule('astigmatism')._selectedEye || 'OD');
    const astigTargetEye = astigEyeBefore === 'OD' ? 'OS' : 'OD';
    await remote.click(`[data-test="generic-eyes"] [data-test="generic-eye-${astigTargetEye}"]`);
    const astigOk = await waitForUi(page, 'Nhóm Hai mắt: Astigmatism đổi mắt',
      ({ eye }) => window.__getTestModule('astigmatism')._selectedEye === eye, { eye: astigTargetEye }, 8000);
    await waitPhoneMirror(remote, 'Nhóm Hai mắt: mirror Astigmatism cập nhật mắt',
      ({ eye }) => document.querySelector(`[data-test="generic-eyes"] [data-test="generic-eye-${eye}"]`)?.getAttribute('aria-pressed') === 'true',
      { eye: astigTargetEye }, 8000);
    groupResults.binocular = astigOk;

    // Nhóm Võng mạc/Thần kinh: Ishihara NEXT sang bảng sau + artifact.
    await selectRemote('retina-ishihara');
    const ishBefore = await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      return Number(typeof m._currentIndex === 'function' ? m._currentIndex() : 0);
    });
    await remote.click('[data-test="generic-next"]');
    const ishOk = await waitForUi(page, 'Nhóm Võng mạc: Ishihara NEXT sang bảng sau',
      (b) => {
        const m = window.__getTestModule('retina-ishihara');
        return Number(typeof m._currentIndex === 'function' ? m._currentIndex() : 0) !== b;
      }, ishBefore, 8000);
    await waitPhoneMirror(remote, 'Nhóm Võng mạc: mirror Ishihara cập nhật bảng',
      () => /Bảng 2\//.test(document.querySelector('[data-test="generic-summary"]')?.textContent || '') ||
        /2\//.test(document.querySelector('[data-test="generic-phase"]')?.textContent || ''), 8000);
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-ishihara-390.png') });
    groupResults.neuro = ishOk;

    // Nhóm Nhi khoa: Hiding Heidi xử lý Đúng (giảm tương phản).
    await selectRemote('hiding-heidi');
    const heidiBefore = await page.evaluate(() => {
      const m = window.__getTestModule('hiding-heidi');
      return { state: m._state || 'intro', idx: Number(m._contrastIndex || 0) };
    });
    await remote.click('[data-test="generic-action-correct"]');
    const heidiOk = await waitForUi(page, 'Nhóm Nhi khoa: Hiding Heidi Đúng giảm tương phản',
      (b) => {
        const m = window.__getTestModule('hiding-heidi');
        return (m._state || 'intro') !== b.state || Number(m._contrastIndex || 0) !== b.idx;
      }, heidiBefore, 8000);
    await waitPhoneMirror(remote, 'Nhóm Nhi khoa: mirror Heidi cập nhật mức tương phản',
      () => /25%/.test(document.querySelector('[data-test="generic-summary"]')?.textContent || '') ||
        /25%/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || ''), 8000);
    groupResults.pediatric = heidiOk;

    // Nhóm Auto: Auto Distance VA D-Pad OK bắt đầu (intro → prep) + artifact.
    await selectRemote('far-vision-auto-distance-va');
    const autoBefore = await page.evaluate(() => window.__getTestModule('far-vision-auto-distance-va')._state || 'intro');
    const dpadVisible = await remote.evaluate(() => {
      const b = document.querySelector('[data-test="dpad-ok"]');
      return !!b && b.offsetParent !== null && b.getBoundingClientRect().height >= 44;
    });
    await remote.click('[data-test="dpad-ok"]');
    const autoOk = await waitForUi(page, 'Nhóm Auto: Auto Distance VA D-Pad OK bắt đầu',
      (b) => (window.__getTestModule('far-vision-auto-distance-va')._state || 'intro') !== b, autoBefore, 8000);
    await waitPhoneMirror(remote, 'Nhóm Auto: mirror Auto cập nhật phase',
      () => /prep/.test(document.querySelector('[data-test="generic-phase"]')?.textContent || '') ||
        /Chuẩn bị/.test(document.querySelector('[data-test="generic-summary"]')?.textContent || ''), 8000);
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-auto-dpad-390.png') });
    groupResults.auto = autoOk && dpadVisible;
    check('Remote v3 điều khiển thật mỗi nhóm: Xa (ETDRS ▶/◀/🔀), Gần (N-point NEXT), Hai mắt (Astigmatism đổi mắt), Võng mạc (Ishihara NEXT), Nhi (Heidi bắt đầu), Auto (D-Pad OK + click thật)',
      Object.values(groupResults).every(Boolean) && dpadVisible,
      `far=${groupResults.far}, near=${groupResults.near}, binocular=${groupResults.binocular}, neuro=${groupResults.neuro}, pediatric=${groupResults.pediatric}, auto=${groupResults.auto}/dpad=${dpadVisible}`);
    check('Remote v3 artifact 390×844: remote-picker-390.png, remote-etdrs-390.png, remote-ishihara-390.png, remote-auto-dpad-390.png',
      ['remote-picker-390.png', 'remote-etdrs-390.png', 'remote-ishihara-390.png', 'remote-auto-dpad-390.png']
        .every((f) => fs.existsSync(path.join(ARTIFACTS, f))),
      'đủ 4 artifact 390px');

    // ================================================================
    // A3 Remote v3 — đổi Xa/Gần + lưu trên cả 3 bài từ tab điện thoại
    // ================================================================
    await selectRemote('schober-heterophoria');
    await waitPhoneMirror(remote, 'A3 Remote Schober: mirror Gần + choice Xa',
      () => {
        const m = window.__remoteClient?.mirror || {};
        if (m.testId !== 'schober-heterophoria') return false;
        const ms = m.metrics || [];
        const cs = m.choices || [];
        return ms.some((x) => x.k === 'Cự ly' && /Gần/.test(x.v)) &&
          cs.some((x) => x.id === 'far' && x.action === 'set_distance_mode') &&
          !!document.querySelector('[data-test="generic-choice-far"]');
      }, 8000);
    await remote.click('[data-test="generic-choice-far"]');
    const a3RemSchHost = await waitForUi(page, 'A3 Remote Schober: Host Xa 4m',
      () => {
        const mod = window.__getTestModule('schober-heterophoria');
        return !!mod && mod._distanceMode === 'far' &&
          Math.abs(window.__calibrator.distanceM - 4) < 1e-6;
      }, null, 8000);
    await waitPhoneMirror(remote, 'A3 Remote Schober: mirror Xa có Trần + nút 0.5Δ',
      () => {
        const m = window.__remoteClient?.mirror || {};
        const ms = m.metrics || [];
        const as = m.actions || [];
        return ms.some((x) => x.k === 'Cự ly' && /Xa/.test(x.v)) &&
          ms.some((x) => x.k === 'Trần màn hình' && /Δ/.test(x.v)) &&
          as.some((a) => a.name === 'move_right_half' && /0\.5Δ/.test(a.label));
      }, 8000);
    const a3RemSchSaveEnabled = await remote.evaluate(() => {
      const b = document.querySelector('[data-test="generic-save"]');
      return !!b && !b.disabled;
    });
    if (a3RemSchSaveEnabled) await remote.click('[data-test="generic-save"]');
    const a3RemSchSaved = await waitForUi(page, 'A3 Remote Schober: lưu EMR Xa',
      () => (window.__currentExam?.results || []).some((r) =>
        r && r.test_type === 'Schober_Heterophoria' && r.distance_mode === 'far'), null, 8000);

    await selectRemote('dynamic-vergence');
    await waitPhoneMirror(remote, 'A3 Remote Hợp thị động: mirror Gần + Trần + nút Xa',
      () => {
        const m = window.__remoteClient?.mirror || {};
        if (m.testId !== 'dynamic-vergence') return false;
        const ms = m.metrics || [];
        return ms.some((x) => x.k === 'Cự ly' && /Gần/.test(x.v)) &&
          ms.some((x) => x.k === 'Trần màn hình' && /Δ/.test(x.v)) &&
          !!document.querySelector('[data-test="generic-action-set_dist_far"]');
      }, 8000);
    await remote.click('[data-test="generic-action-set_dist_far"]');
    const a3RemDvHost = await waitForUi(page, 'A3 Remote Hợp thị động: Host Xa 4m',
      () => {
        const mod = window.__getTestModule('dynamic-vergence');
        return !!mod && mod._distanceMode === 'far' &&
          Math.abs(window.__calibrator.distanceM - 4) < 1e-6;
      }, null, 8000);
    await waitPhoneMirror(remote, 'A3 Remote Hợp thị động: mirror Xa',
      () => {
        const m = window.__remoteClient?.mirror || {};
        const ms = m.metrics || [];
        return ms.some((x) => x.k === 'Cự ly' && /Xa/.test(x.v));
      }, 8000);
    await page.evaluate(() => {
      const mod = window.__getTestModule('dynamic-vergence');
      mod._resetTest();
      mod._skipBlur();
      mod._currentPrism = 7; mod._updateHUD(); mod._recordStep();
      mod._currentPrism = 4; mod._updateHUD(); mod._recordStep();
      mod._updateHUD();
    });
    await waitPhoneMirror(remote, 'A3 Remote Hợp thị động: mirror đủ 3 mốc + nút Lưu bật',
      () => {
        const b = document.querySelector('[data-test="generic-save"]');
        return !!b && !b.disabled;
      }, 8000);
    await remote.click('[data-test="generic-save"]');
    const a3RemDvSaved = await waitForUi(page, 'A3 Remote Hợp thị động: lưu EMR Xa BI',
      () => (window.__currentExam?.results || []).some((r) =>
        r && r.test_type === 'Dynamic_Fusional_Vergence' &&
        r.distance_mode === 'far' && r.direction === 'BI' &&
        r.clinical_metrics?.blur === null &&
        r.clinical_metrics?.break === 7 &&
        r.clinical_metrics?.recovery === 4), null, 8000);

    await selectRemote('binocular');
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: mirror Xa + trạng thái lưu',
      () => {
        const m = window.__remoteClient?.mirror || {};
        if (m.testId !== 'binocular') return false;
        const ms = m.metrics || [];
        return ms.some((x) => x.k === 'Cự ly khám' && /Nhìn xa/.test(x.v)) &&
          ms.some((x) => x.k === 'Trạng thái lưu' && /Xa:/.test(x.v)) &&
          !!document.querySelector('[data-test="generic-action-set_dist_near"]') &&
          !!document.querySelector('[data-test="generic-choice-1"]');
      }, 8000);
    await remote.click('[data-test="generic-choice-1"]');
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: chọn Ức chế OD + nút Lưu bật',
      () => {
        const b = document.querySelector('[data-test="generic-save"]');
        return !!b && !b.disabled;
      }, 8000);
    await remote.click('[data-test="generic-save"]');
    const a3RemW4dFar = await waitForUi(page, 'A3 Remote Worth 4 Dot: lưu Worth 4 Dot (Xa)',
      () => (window.__currentExam?.results || []).some((r) =>
        r && r.test_type === 'Worth 4 Dot (Xa)' && r.distance_mode === 'far'), null, 8000);
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: mirror Xa Đã lưu ✓',
      () => {
        const ms = window.__remoteClient?.mirror?.metrics || [];
        return ms.some((x) => x.k === 'Trạng thái lưu' && /Xa:\s*✓/.test(x.v));
      }, 8000);
    await remote.click('[data-test="generic-action-set_dist_near"]');
    const a3RemW4dHostNear = await waitForUi(page, 'A3 Remote Worth 4 Dot: Host Gần 0.4m',
      () => {
        const mod = window.__getTestModule('binocular');
        return !!mod && mod._distanceMode === 'near' &&
          Math.abs(window.__calibrator.distanceM - 0.4) < 1e-6;
      }, null, 8000);
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: mirror Gần',
      () => {
        const ms = window.__remoteClient?.mirror?.metrics || [];
        return ms.some((x) => x.k === 'Cự ly khám' && /Nhìn gần/.test(x.v)) &&
          ms.some((x) => x.k === 'Trạng thái lưu' && /Xa:\s*✓/.test(x.v) && /Gần:\s*—/.test(x.v));
      }, 8000);
    await remote.click('[data-test="generic-choice-0"]');
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: chọn Hợp thị + nút Lưu bật',
      () => {
        const b = document.querySelector('[data-test="generic-save"]');
        return !!b && !b.disabled;
      }, 8000);
    await remote.click('[data-test="generic-save"]');
    const a3RemW4dNear = await waitForUi(page, 'A3 Remote Worth 4 Dot: lưu Worth 4 Dot (Gần)',
      () => (window.__currentExam?.results || []).some((r) =>
        r && r.test_type === 'Worth 4 Dot (Gần)' && r.distance_mode === 'near'), null, 8000);
    await waitPhoneMirror(remote, 'A3 Remote Worth 4 Dot: mirror đã lưu cả 2 cự ly',
      () => {
        const ms = window.__remoteClient?.mirror?.metrics || [];
        return ms.some((x) => x.k === 'Trạng thái lưu' && /Xa:\s*✓/.test(x.v) && /Gần:\s*✓/.test(x.v));
      }, 8000);

    const a3RemState = await page.evaluate(() => {
      const results = window.__currentExam?.results || [];
      const mirrorJson = JSON.stringify(window.__remoteHost?.getDebugInfo?.()?.lastMirror || {});
      return {
        sch: results.filter((r) => r && r.test_type === 'Schober_Heterophoria' && r.distance_mode === 'far').length,
        dv: results.filter((r) => r && r.test_type === 'Dynamic_Fusional_Vergence' && r.distance_mode === 'far').length,
        w4dFar: results.filter((r) => r && r.test_type === 'Worth 4 Dot (Xa)').length,
        w4dNear: results.filter((r) => r && r.test_type === 'Worth 4 Dot (Gần)').length,
        mirrorJson,
        mirrorBytes: new TextEncoder().encode(mirrorJson).length,
        phi: /patientId|patientName|SMOKE_LOCAL|\byob\b|\bphone\b/i.test(mirrorJson),
      };
    });
    const a3RemPhone = await remote.evaluate(() => {
      const buttons = [...document.querySelectorAll('#remote-app button')].filter((b) => b.offsetParent !== null);
      const heights = buttons.map((b) => b.getBoundingClientRect().height);
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minBtnH: heights.length ? Math.min(...heights) : 0,
      };
    });
    check('Remote v3 A3: điện thoại đổi Xa/Gần + lưu thành công Schober (Xa), Hợp thị động (Xa BI), Worth 4 Dot (Xa)/(Gần)',
      a3RemSchHost && a3RemSchSaveEnabled && a3RemSchSaved &&
      a3RemDvHost && a3RemDvSaved &&
      a3RemW4dFar && a3RemW4dHostNear && a3RemW4dNear &&
      a3RemState.sch === 1 && a3RemState.dv === 1 &&
      a3RemState.w4dFar === 1 && a3RemState.w4dNear === 1,
      JSON.stringify({ a3RemSchHost, a3RemSchSaveEnabled, a3RemSchSaved, a3RemDvHost, a3RemDvSaved, a3RemW4dFar, a3RemW4dHostNear, a3RemW4dNear, a3RemState: { ...a3RemState, mirrorJson: undefined } }));
    check('Remote v3 A3 mirror Generic View Zero-PHI, ≤ 4096 B, 390×844 không tràn ngang, nút ≥ 44px',
      !a3RemState.phi && a3RemState.mirrorBytes < 4096 &&
      a3RemPhone.overflowX <= 2 && a3RemPhone.minBtnH >= 44,
      `phi=${a3RemState.phi}, bytes=${a3RemState.mirrorBytes}, overflowX=${a3RemPhone.overflowX}, minBtnH=${a3RemPhone.minBtnH?.toFixed(1)}`);

    // ================================================================
    // ETDRS controls: mirror writes, khóa UI, chấm sai + Lưu EMR
    // ================================================================
    await selectRemote('far-vision-etdrs');
    await page.evaluate(async () => {
      window.__state.stepIndex = 7;
      await window.__getTestModule('far-vision-etdrs').render(7);
    });
    await waitPhoneMirror(remote, 'ETDRS reset: mirror 5 chữ + Dòng X/14',
      () => /Dòng \d+\/14/.test(document.getElementById('mirror-row')?.textContent || '') &&
        document.querySelectorAll('.remote-letter').length === 5, 8000);
    // Mirror chỉ publish sau render — không ghi mirror rỗng.
    await page.evaluate(() => {
      window.__mirrorWrites = [];
      const t = window.__remoteHost && window.__remoteHost.firestoreTransport;
      if (t && !t.__mirrorRecorder) {
        t.__mirrorRecorder = true;
        const orig = t.updateChannel.bind(t);
        t.updateChannel = (kid, ch, patch) => {
          if (patch && patch.mirror) {
            window.__mirrorWrites.push({
              rowIndex: patch.mirror.rowIndex == null ? null : Number(patch.mirror.rowIndex),
              letters: Array.isArray(patch.mirror.letters) ? patch.mirror.letters.length : null,
            });
          }
          return orig(kid, ch, patch);
        };
      }
    });
    await remote.click('#eye-seg [data-eye="OU"]');
    await waitForUi(page, 'ETDRS SET_EYE: mirror ghi lần 1 sau render',
      () => (window.__mirrorWrites || []).length >= 1, null, 8000);
    await remote.click('#remote-shuffle');
    await waitForUi(page, 'ETDRS SHUFFLE: mirror ghi lần 2 sau render',
      () => (window.__mirrorWrites || []).length >= 2, null, 8000);
    const mirrorWrites = await page.evaluate(() => window.__mirrorWrites || []);
    check('Remote v3 ETDRS SET_EYE/SHUFFLE: chỉ publish mirror sau render, không có mirror rỗng',
      mirrorWrites.length >= 2 &&
      mirrorWrites.every((w) => w.rowIndex !== null && w.letters === 5),
      `writes=${mirrorWrites.length}, rows=${mirrorWrites.map((w) => w.rowIndex).join('/')}, letters=${mirrorWrites.map((w) => w.letters).join('/')}`);

    // Workspace Huấn luyện giả lập trên mirror → không cho điều khiển ETDRS.
    const therapeuticView = await remote.evaluate(() => {
      const c = window.__remoteClient;
      const orig = c.mirror;
      c.mirror = { ...(orig || {}), workspace: 'therapeutic' };
      c._render();
      const res = {
        row: (document.getElementById('mirror-row')?.textContent || '').trim(),
        saveDisabled: !!document.getElementById('remote-save')?.disabled,
        prevDisabled: !!document.getElementById('remote-prev')?.disabled,
        lettersDisabled: Array.from(document.querySelectorAll('.remote-letter')).every((b) => b.disabled),
      };
      c.mirror = orig;
      c._render();
      return res;
    });
    check('Remote v3: workspace Huấn luyện → ẩn/mờ điều khiển ETDRS, không chạy ngầm bài Khám',
      /—\/14/.test(therapeuticView.row) && therapeuticView.saveDisabled &&
      therapeuticView.prevDisabled && therapeuticView.lettersDisabled,
      `row="${therapeuticView.row}", save=${therapeuticView.saveDisabled}, prev=${therapeuticView.prevDisabled}, letters=${therapeuticView.lettersDisabled}`);

    // Host < 5 chữ / khóa → nút chấm nhanh vượt total + chữ Sloan khóa.
    const narrowView = await remote.evaluate(() => {
      const c = window.__remoteClient;
      const orig = c.mirror;
      c.mirror = {
        ...(orig || {}), workspace: 'diagnostic',
        totalShown: 3, letters: (orig?.letters || []).slice(0, 3),
      };
      c._render();
      const quick = Array.from(document.querySelectorAll('#quick-score [data-correct]'))
        .map((b) => ({ k: Number(b.dataset.correct), disabled: b.disabled }));
      const overflowLocked = quick.filter((b) => b.k > 3).every((b) => b.disabled);
      c.locked = true;
      c._render();
      const lettersLocked = Array.from(document.querySelectorAll('.remote-letter')).every((b) => b.disabled);
      c.locked = false;
      c.mirror = orig;
      c._render();
      return { overflowLocked, lettersLocked, enabled: quick.filter((b) => !b.disabled).map((b) => b.k) };
    });
    check('Remote v3: Host < 5 chữ → nút chấm nhanh vượt total khóa; khi khóa → chữ Sloan khóa',
      narrowView.overflowLocked && narrowView.lettersLocked,
      `enabled=${narrowView.enabled.join(',')}, overflowLocked=${narrowView.overflowLocked}, lettersLocked=${narrowView.lettersLocked}`);

    // Chấm sai & Lưu EMR (cảnh báo chưa phiên khám + double-save).
    await page.evaluate(() => {
      window.__currentExam = null;
      window.__remoteHost.publishMirror(undefined, { force: true });
    });
    await waitPhoneMirror(remote, 'Remote v3 chấm: cảnh báo chưa mở phiên khám',
      () => document.getElementById('remote-warning-exam')?.hidden === false, 10000);
    const examWarn = await remote.evaluate(() => document.getElementById('remote-warning-exam')?.hidden === false);
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', patientYOB: '1990',
        startTime: Date.now(), results: [], therapy_records: [],
      };
      window.__remoteHost.publishMirror(undefined, { force: true });
    });
    await waitPhoneMirror(remote, 'Remote v3 chấm: hết cảnh báo khi có phiên khám',
      () => document.getElementById('remote-warning-exam')?.hidden === true, 8000);
    await remote.click('.remote-letter[data-letter-index="0"]', { timeout: 10000 });
    await remote.click('.remote-letter[data-letter-index="1"]', { timeout: 10000 });
    await waitPhoneMirror(remote, 'Remote v3 chấm sai 2 chữ: banner dừng hiện',
      () => document.getElementById('remote-stop-banner')?.hidden === false, 15000);
    const wrongState = await page.evaluate(() => ({
      pressed: document.querySelectorAll('.etdrs-letter[data-wrong="true"]').length,
      note: (document.getElementById('etdrs-score-note')?.textContent || '').trim(),
    }));
    const stopBanner = await remote.evaluate(() => document.getElementById('remote-stop-banner')?.hidden === false);
    await remote.click('#eye-seg [data-eye="OS"]');
    await waitForUi(page, 'Remote v3 chấm: Host đổi mắt OS',
      () => window.__getTestModule('far-vision-etdrs')._selectedEye === 'OS', null, 8000);
    const eyeState = await page.evaluate(() => window.__getTestModule('far-vision-etdrs')._selectedEye);
    await remote.click('#quick-score [data-correct="4"]');
    await waitPhoneMirror(remote, 'Remote v3 Lưu: mirror correctCount về → nút Lưu bật',
      () => !document.getElementById('remote-save')?.disabled, 8000);
    await remote.click('#remote-save');
    await page.bringToFront();
    await waitForUi(page, 'Remote v3 Lưu: Host xử lý SAVE → "Đã lưu ✓"',
      () => (document.getElementById('etdrs-save-btn')?.textContent || '').trim() === 'Đã lưu ✓', null, 8000);
    await remote.bringToFront();
    await waitPhoneMirror(remote, 'Remote v3 Lưu: điện thoại hiện "Đã lưu ✓" + khóa nút',
      () => {
        const b = document.getElementById('remote-save');
        return !!b && (b.textContent || '').trim() === 'Đã lưu ✓' && b.disabled;
      }, 8000);
    const saveState = await page.evaluate(() => ({
      captures: (window.__remoteCaptures || []).length,
      osSaved: (window.__remoteCaptures || []).some((c) => c.clinical_metrics && c.clinical_metrics['OS (Mắt trái)']),
      hostLabel: (document.getElementById('etdrs-save-btn')?.textContent || '').trim(),
    }));
    const remoteSave = await remote.evaluate(() => {
      const b = document.getElementById('remote-save');
      return { label: (b?.textContent || '').trim(), disabled: !!b?.disabled };
    });
    await remote.evaluate(() => {
      const b = document.getElementById('remote-save');
      if (b) { b.disabled = false; b.click(); }
    });
    await page.waitForTimeout(700);
    const capturesAfterRetry = await page.evaluate(() => (window.__remoteCaptures || []).length);
    check('Remote v3 ETDRS: chạm 2 chữ sai → Host mờ 2 chữ + banner dừng; OS + Lưu → EMR 1 lần, 2 tab "Đã lưu ✓", khóa double-save',
      examWarn && wrongState.pressed === 2 && /ngưỡng dừng/i.test(wrongState.note) && stopBanner &&
      eyeState === 'OS' && saveState.osSaved && saveState.captures === 1 &&
      saveState.hostLabel === 'Đã lưu ✓' && remoteSave.label === 'Đã lưu ✓' && remoteSave.disabled &&
      capturesAfterRetry === 1,
      `warn=${examWarn}, wrong=${wrongState.pressed}, note="${wrongState.note.slice(0, 40)}", banner=${stopBanner}, eye=${eyeState}, os=${saveState.osSaved}, caps=${saveState.captures}→${capturesAfterRetry}, host="${saveState.hostLabel}", remote="${remoteSave.label}"/${remoteSave.disabled}`);

    // Responsive 390×844 artifact
    const resp = await remote.evaluate(() => {
      const app = document.getElementById('remote-app');
      const buttons = Array.from(document.querySelectorAll('#remote-app button'))
        .filter((b) => b.offsetParent !== null);
      const heights = buttons.map((b) => b.getBoundingClientRect().height);
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minButton: heights.length ? Math.min(...heights) : 0,
        width: window.innerWidth,
        appVisible: !!app && app.getBoundingClientRect().width > 0,
      };
    });
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-390.png') });
    check('Remote v3 390×844: không tràn ngang (overflowX ≤ 2), nút chạm ≥ 44px, artifact remote-390.png',
      resp.appVisible && resp.width === 390 && resp.overflowX <= 2 && resp.minButton >= 44,
      `overflowX=${resp.overflowX}, minButton=${resp.minButton?.toFixed(1)}px, viewport=${resp.width}`);

    // ================================================================
    // A6 Đợt 4 — Remote v3 Tóm tắt Khúc xạ: SELECT_TEST → Cover Xa/Gần +
    // Mắt chủ đạo + SAVE thật; mirror Generic View Zero-PHI (không ghi chú/tên/SĐT).
    // ================================================================
    await page.evaluate(() => {
      window.__a6RemotePrevExam = window.__currentExam;
      window.__a6RemoteEvents = [];
      if (!window.__a6RemoteCapBound) {
        window.__a6RemoteCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.testId === 'emr-refraction-summary') {
            window.__a6RemoteEvents.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
      window.__currentExam = {
        patientId: '0900000009_A6_Remote_1991', patientName: 'A6 Remote', patientYOB: '1991',
        startTime: Date.now(), results: [], therapy_records: [],
      };
    });
    await selectRemote('emr-refraction-summary');
    const a6RemotePhoneReady = await waitPhoneMirror(remote, 'A6 Remote: Generic View hiện metrics + actions Cover',
      () => document.getElementById('remote-app')?.classList.contains('is-generic') &&
        /Chủ quan OD/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || '') &&
        !!document.querySelector('[data-test="generic-action-cover_xp"]') &&
        !!document.querySelector('[data-test="generic-action-cover_prism_plus"]') &&
        !!document.querySelector('[data-test="generic-choice-OS"]'), 10000);
    await remote.click('[data-test="generic-action-cover_xp"]');
    await waitForUi(page, 'A6 Remote Cover Xa XP', () => {
      const m = window.__getTestModule('emr-refraction-summary');
      return !!(m && m._summary.cover_test.far.type === 'phoria' && m._summary.cover_test.far.hDir === 'exo');
    }, null, 8000);
    await remote.click('[data-test="generic-action-cover_prism_plus"]');
    await waitForUi(page, 'A6 Remote Cover Xa +2Δ', () => window.__getTestModule('emr-refraction-summary')?._summary.cover_test.far.hPrism === 2, null, 8000);
    await remote.click('[data-test="generic-action-cover_prism_plus"]');
    await waitForUi(page, 'A6 Remote Cover Xa +4Δ', () => window.__getTestModule('emr-refraction-summary')?._summary.cover_test.far.hPrism === 4, null, 8000);
    await remote.click('[data-test="generic-action-cover_target_near"]');
    await waitForUi(page, 'A6 Remote đổi đích Cover Gần', () => window.__getTestModule('emr-refraction-summary')?._remoteCoverTarget === 'near', null, 8000);
    await remote.click('[data-test="generic-action-cover_xt"]');
    await waitForUi(page, 'A6 Remote Cover Gần X(T)', () => {
      const m = window.__getTestModule('emr-refraction-summary');
      return !!(m && m._summary.cover_test.near.type === 'intermittent' && m._summary.cover_test.near.hDir === 'exo');
    }, null, 8000);
    await remote.click('[data-test="generic-action-cover_prism_plus"]');
    await waitForUi(page, 'A6 Remote Cover Gần +2Δ', () => window.__getTestModule('emr-refraction-summary')?._summary.cover_test.near.hPrism === 2, null, 8000);
    await remote.click('[data-test="generic-action-cover_prism_plus"]');
    await waitForUi(page, 'A6 Remote Cover Gần +4Δ', () => window.__getTestModule('emr-refraction-summary')?._summary.cover_test.near.hPrism === 4, null, 8000);
    await remote.click('[data-test="generic-choice-OS"]');
    await waitForUi(page, 'A6 Remote chọn Mắt chủ đạo OS', () => window.__getTestModule('emr-refraction-summary')?._summary.dominant_eye.eye === 'OS', null, 8000);
    await page.evaluate(() => {
      const m = window.__getTestModule('emr-refraction-summary');
      m._setField('subjective.note', 'Nguyễn Văn A 0912345678');
      m._setField('habitual.note', 'Trần Thị B 0987654321');
      m._setField('cover_test.far.note', 'tên bệnh nhân Nguyễn Văn A');
      m._setField('dominant_eye.note', 'SĐT 0912345678');
      window.__remoteHost.publishMirror(undefined, { force: true });
    });
    await waitPhoneMirror(remote, "A6 Remote mirror cập nhật XP 4Δ / X(T)' 4Δ OS + chủ đạo OS",
      () => /XP 4Δ/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || '') &&
        /Mắt chủ đạo/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || '') &&
        /OS/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || '') &&
        /X\(T\)' 4Δ/.test(document.querySelector('[data-test="generic-metrics"]')?.textContent || ''), 10000);
    const a6RemoteState = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      const mirror = window.__remoteHost.getDebugInfo().lastMirror || {};
      const json = JSON.stringify(mirror);
      const metricKeys = Array.isArray(mirror.metrics) ? mirror.metrics.map((m) => m.k) : [];
      const actionNames = Array.isArray(mirror.actions) ? mirror.actions.map((a) => a.name) : [];
      return {
        far: { type: mod._summary.cover_test.far.type, hDir: mod._summary.cover_test.far.hDir, hPrism: mod._summary.cover_test.far.hPrism },
        near: { type: mod._summary.cover_test.near.type, hDir: mod._summary.cover_test.near.hDir, hPrism: mod._summary.cover_test.near.hPrism },
        dom: mod._summary.dominant_eye.eye,
        view: mirror.view || null, testId: mirror.testId || null,
        metricKeys, actionNames,
        bytes: new TextEncoder().encode(json).length,
        phi: /Nguyễn|Trần Thị|0912345678|0987654321|0900000009|A6 Remote|patientName|patientId|refraction_summary_payload/i.test(json),
        notesLeaked: /SĐT|tên bệnh nhân/i.test(json),
      };
    });
    await remote.click('[data-test="generic-save"]');
    await page.bringToFront();
    const a6RemoteSavedHost = await waitForUi(page, 'A6 Remote SAVE: Host lưu EMR đúng 1 lần + nút Đã lưu ✓', () =>
      window.__getTestModule('emr-refraction-summary')?._saved === true &&
      (window.__a6RemoteEvents || []).length === 1 &&
      /Đã lưu ✓/.test(document.getElementById('rsum-save-btn')?.textContent || ''), null, 8000);
    await remote.bringToFront();
    const a6RemoteSavedPhone = await waitPhoneMirror(remote, 'A6 Remote SAVE: điện thoại hiện Đã lưu ✓ + khóa nút',
      () => {
        const b = document.getElementById('generic-save');
        return !!b && (b.textContent || '').trim() === 'Đã lưu ✓' && b.disabled;
      }, 8000);
    const a6RemoteSaved = await page.evaluate(() => {
      const ev = (window.__a6RemoteEvents || [])[0] || {};
      return {
        events: (window.__a6RemoteEvents || []).length,
        testId: ev.testId || null,
        testType: ev.test_type || null,
        schema: ev.refraction_summary_payload?.schemaVersion || null,
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'emr-refraction-summary').length,
        saveLabel: (document.getElementById('rsum-save-btn')?.textContent || '').trim(),
      };
    });
    check('A6 Remote v3: SELECT_TEST mở Tóm tắt Khúc xạ; chấm Cover Xa XP 4Δ + Gần X(T)\' 4Δ + chủ đạo OS + SAVE → EMR 1 lần, 2 tab "Đã lưu ✓"',
      a6RemotePhoneReady && a6RemoteState.far.type === 'phoria' && a6RemoteState.far.hDir === 'exo' &&
      a6RemoteState.far.hPrism === 4 && a6RemoteState.near.type === 'intermittent' &&
      a6RemoteState.near.hDir === 'exo' && a6RemoteState.near.hPrism === 4 && a6RemoteState.dom === 'OS' &&
      a6RemoteSavedHost && a6RemoteSavedPhone && a6RemoteSaved.events === 1 &&
      a6RemoteSaved.testId === 'emr-refraction-summary' && a6RemoteSaved.schema === 1 &&
      a6RemoteSaved.results === 1 && a6RemoteSaved.saveLabel === 'Đã lưu ✓',
      `ready=${a6RemotePhoneReady}, far=${JSON.stringify(a6RemoteState.far)}, near=${JSON.stringify(a6RemoteState.near)}, dom=${a6RemoteState.dom}, host=${a6RemoteSavedHost}, phone=${a6RemoteSavedPhone}, saved=${JSON.stringify(a6RemoteSaved)}`);
    check('A6 Remote mirror Generic View Zero-PHI: đủ metrics/actions, không tên/SĐT/ghi chú/payload, < 4096 bytes',
      a6RemoteState.view === 'generic' && a6RemoteState.testId === 'emr-refraction-summary' &&
      ['Chủ quan OD', 'Chủ quan OS', 'Kính cũ OD', 'Kính cũ OS', 'PD', 'Cover Xa', 'Cover Gần', 'Mắt chủ đạo']
        .every((k) => a6RemoteState.metricKeys.includes(k)) &&
      ['cover_ortho', 'cover_xp', 'cover_ep', 'cover_xt', 'cover_et', 'cover_prism_minus', 'cover_prism_plus', 'prefill_session', 'copy_habitual']
        .every((k) => a6RemoteState.actionNames.includes(k)) &&
      !a6RemoteState.phi && !a6RemoteState.notesLeaked && a6RemoteState.bytes < 4096,
      `view=${a6RemoteState.view}/${a6RemoteState.testId}, metrics=${a6RemoteState.metricKeys.length}, actions=${a6RemoteState.actionNames.length}, bytes=${a6RemoteState.bytes}, phi=${a6RemoteState.phi}, notes=${a6RemoteState.notesLeaked}`);
    await page.evaluate(() => {
      window.__currentExam = window.__a6RemotePrevExam || null;
    });
    await openTest('far-vision-etdrs');
    await page.evaluate(async () => {
      window.__state.stepIndex = 7;
      await window.__getTestModule('far-vision-etdrs').render(7);
    });
    await waitForUi(page, 'A6 Remote → trả lại ETDRS: mirror quay lại ETDRS',
      () => window.__remoteHost?.getDebugInfo?.()?.lastMirror?.testId === 'far-vision-etdrs', null, 8000);

    // ================================================================
    // M1 (catch) — giữ nguyên 100% luồng giám sát + PAUSE/MUTE/STOP
    // ================================================================
    const etdrsMirrorBefore = await page.evaluate(() => window.__remoteHost.getDebugInfo().lastMirror || null);

    await page.evaluate(() => {
      window.__m1RemoteSaves = [];
      if (!window.__m1RemoteSaveBound) {
        window.__m1RemoteSaveBound = true;
        document.addEventListener('onTherapeuticSessionEnd', (e) => {
          if (e.detail && /M1:/.test(e.detail.gameName)) {
            window.__m1RemoteSaves.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
    });
    const etdrsGuardBefore = await page.evaluate(() => ({
      stepIndex: window.__state?.stepIndex,
      eye: window.__getTestModule('far-vision-etdrs')?._selectedEye ?? null,
    }));
    await page.evaluate(() => window.startTherapyModule('M1'));
    await waitForUi(page, 'Remote Lobby M1: nút bắt đầu fullscreen hiện',
      () => !!document.getElementById('btn-start-fullscreen'), null, 8000);
    const lobbyResolve = await page.evaluate((guard) => {
      const h = window.__remoteHost;
      const cur = window.therapeuticMenu?.currentGame;
      const a = h._resolveActiveModule();
      const setEye = h._executeCommandNow({ type: 'SET_EYE', payload: { eye: 'OS' }, seq: 1 });
      const setLens = h._executeCommandNow({ type: 'SET_LENS', payload: { lens: 'BCVA' }, seq: 2 });
      const after = { stepIndex: window.__state?.stepIndex, eye: window.__getTestModule('far-vision-etdrs')?._selectedEye ?? null };
      h.publishMirror(undefined, { force: true });
      return {
        cur: !!cur, workspace: a.workspace, testId: a.testId, module: !!a.module,
        setEye, setLens, before: guard, after,
      };
    }, etdrsGuardBefore);
    await waitPhoneMirror(remote, 'Remote Lobby: điện thoại hiện banner không hỗ trợ (thay khung ETDRS)',
      () => document.getElementById('remote-unsupported-banner')?.hidden === false, 10000);
    const lobbyPhone = await remote.evaluate(() => ({
      isM1: document.getElementById('remote-app')?.classList.contains('is-m1'),
      unsupported: document.getElementById('remote-app')?.classList.contains('is-unsupported'),
      banner: document.getElementById('remote-unsupported-banner')?.hidden === false,
      bannerText: (document.getElementById('remote-unsupported-banner')?.textContent || '').trim(),
      mirrorCardHidden: getComputedStyle(document.getElementById('mirror-card')).display === 'none',
      m1CardHidden: getComputedStyle(document.getElementById('m1-card')).display === 'none',
      eyeDisabled: Array.from(document.querySelectorAll('#eye-seg [data-eye]')).every((b) => b.disabled),
      lensDisabled: Array.from(document.querySelectorAll('#lens-seg [data-lens]')).every((b) => b.disabled),
      lettersLive: document.querySelectorAll('.remote-letter:not(:disabled)').length,
    }));
    check('Remote v3 Lobby Huấn luyện: không fallback ETDRS, SET_EYE/SET_LENS bị từ chối, Host ETDRS không đổi, điện thoại hiện banner thay khung ETDRS',
      !lobbyResolve.cur && lobbyResolve.workspace === 'therapeutic' && lobbyResolve.testId === null && !lobbyResolve.module &&
      lobbyResolve.setEye.ok === false && lobbyResolve.setLens.ok === false &&
      lobbyResolve.before.stepIndex === lobbyResolve.after.stepIndex && lobbyResolve.before.eye === lobbyResolve.after.eye &&
      !lobbyPhone.isM1 && lobbyPhone.unsupported && lobbyPhone.banner &&
      lobbyPhone.mirrorCardHidden && lobbyPhone.m1CardHidden &&
      lobbyPhone.eyeDisabled && lobbyPhone.lensDisabled && lobbyPhone.lettersLive === 0,
      `cur=${lobbyResolve.cur}, resolve=${lobbyResolve.workspace}/${lobbyResolve.testId}/${lobbyResolve.module}, eye=${lobbyResolve.setEye?.ok}, lens=${lobbyResolve.setLens?.ok}, step ${lobbyResolve.before?.stepIndex}→${lobbyResolve.after?.stepIndex}, phone isM1=${lobbyPhone.isM1}, banner=${lobbyPhone.banner}/"${lobbyPhone.bannerText.slice(0, 30)}", eyeOff=${lobbyPhone.eyeDisabled}, lettersOn=${lobbyPhone.lettersLive}`);

    const otherGameResolve = await page.evaluate(() => {
      const h = window.__remoteHost;
      window.therapeuticMenu.currentGame = { testId: 'M2', label: 'M2: Khớp khung' };
      const a = h._resolveActiveModule();
      const setEye = h._executeCommandNow({ type: 'SET_EYE', payload: { eye: 'OS' }, seq: 3 });
      h.publishMirror(undefined, { force: true });
      window.therapeuticMenu.currentGame = null;
      return { workspace: a.workspace, testId: a.testId, setEye, hasHandler: typeof a.module?.handleRemoteCommand === 'function' };
    });
    await waitPhoneMirror(remote, 'Remote M2–M13: điện thoại báo bài chưa hỗ trợ Remote',
      () => /chưa hỗ trợ/.test(document.getElementById('remote-unsupported-banner')?.textContent || ''),
      10000);
    const otherPhone = await remote.evaluate(() => ({
      isM1: document.getElementById('remote-app')?.classList.contains('is-m1'),
      banner: document.getElementById('remote-unsupported-banner')?.hidden === false,
      bannerText: (document.getElementById('remote-unsupported-banner')?.textContent || '').trim(),
      eyeDisabled: Array.from(document.querySelectorAll('#eye-seg [data-eye]')).every((b) => b.disabled),
      mirrorCardHidden: getComputedStyle(document.getElementById('mirror-card')).display === 'none',
    }));
    check('Remote v3 M2–M13 (không có handleRemoteCommand): SET_EYE bị từ chối, điện thoại báo bài chưa hỗ trợ Remote',
      otherGameResolve.workspace === 'therapeutic' && otherGameResolve.testId === 'M2' &&
      otherGameResolve.setEye.ok === false && !otherGameResolve.hasHandler &&
      !otherPhone.isM1 && otherPhone.banner && /chưa hỗ trợ/.test(otherPhone.bannerText) &&
      otherPhone.eyeDisabled && otherPhone.mirrorCardHidden,
      `resolve=${otherGameResolve.workspace}/${otherGameResolve.testId}, eye=${otherGameResolve.setEye?.ok}, handler=${otherGameResolve.hasHandler}, phone banner=${otherPhone.banner}/"${otherPhone.bannerText.slice(0, 30)}", eyeOff=${otherPhone.eyeDisabled}`);

    await page.evaluate(() => window.startTherapyModule('M1'));
    await page.waitForTimeout(700);
    await page.evaluate(() => document.getElementById('btn-start-fullscreen')?.click());
    await waitForUi(page, 'Remote M1: Host currentGame chạy',
      () => !!(window.therapeuticMenu && window.therapeuticMenu.currentGame), null, 8000);
    await remote.bringToFront();
    await waitPhoneMirror(remote, 'Remote M1: điện thoại chuyển view M1 (is-m1)',
      () => document.getElementById('remote-app')?.classList.contains('is-m1'), 10000);
    const m1Host = await page.evaluate(async (kid) => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      const st = g && typeof g.getMirrorState === 'function' ? g.getMirrorState() : null;
      const d = window.__remoteHost.getDebugInfo();
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      const mirror = (db.channels || {})[`${kid}/${d.channelId}`]?.mirror || null;
      const fields = (await import('/js/remote_protocol.js')).M1_MIRROR_FIELDS;
      return {
        game: !!g, state: st, mirror, fields, json: JSON.stringify(mirror || {}),
      };
    }, kioskId);
    const missingFields = (m1Host.fields || []).filter((k) => !m1Host.state || m1Host.state[k] === undefined);
    const m1NoPhi = !/patientId|patientName|Smoke|SMOKE_LOCAL|1990|\bphone\b|\byob\b/i.test(m1Host.json);
    const m1Phone = await remote.evaluate(() => ({
      isM1: document.getElementById('remote-app')?.classList.contains('is-m1'),
      card: getComputedStyle(document.getElementById('m1-card')).display !== 'none',
      etdrsHidden: getComputedStyle(document.getElementById('mirror-card')).display === 'none',
      label: (document.getElementById('remote-module-label')?.textContent || '').trim(),
      level: (document.getElementById('m1-level')?.textContent || '').trim(),
      eye: (document.getElementById('m1-eye')?.textContent || '').trim(),
      score: (document.getElementById('m1-score')?.textContent || '').trim(),
      hits: (document.getElementById('m1-hits')?.textContent || '').trim(),
      rate: (document.getElementById('m1-rate')?.textContent || '').trim(),
      contrast: (document.getElementById('m1-contrast')?.textContent || '').trim(),
      drops: (document.getElementById('m1-drops')?.textContent || '').trim(),
      time: (document.getElementById('m1-time')?.textContent || '').trim(),
    }));
    check('Remote v3 M1: mirror đủ trường SPEC §5 (testId catch) + điện thoại hiện bảng giám sát, không PHI',
      m1Host.game && missingFields.length === 0 && m1NoPhi &&
      m1Host.mirror && m1Host.mirror.testId === 'catch' &&
      m1Host.mirror.workspace === 'therapeutic' &&
      m1Phone.isM1 && m1Phone.card && m1Phone.etdrsHidden &&
      /M1/.test(m1Phone.label) && m1Phone.level !== '—' && m1Phone.score.includes('/') &&
      m1Phone.rate.includes('%') && m1Phone.contrast.includes('%') && m1Phone.time.includes('/'),
      `missing=${missingFields.join(',')}, testId=${m1Host.mirror?.testId}, ws=${m1Host.mirror?.workspace}, phi=${!m1NoPhi}, view=${m1Phone.isM1}/${m1Phone.card}/${m1Phone.etdrsHidden}, label="${m1Phone.label}", level=${m1Phone.level}, score=${m1Phone.score}, rate=${m1Phone.rate}, contrast=${m1Phone.contrast}, time=${m1Phone.time}`);

    const m1Resp = await remote.evaluate(() => {
      const card = document.getElementById('m1-card');
      const buttons = Array.from(document.querySelectorAll('#m1-card button')).filter((b) => b.offsetParent !== null);
      const stop = document.getElementById('m1-stop')?.getBoundingClientRect();
      const head = document.getElementById('m1-level')?.getBoundingClientRect();
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minButton: buttons.length ? Math.min(...buttons.map((b) => b.getBoundingClientRect().height)) : 0,
        maxButton: buttons.length ? Math.max(...buttons.map((b) => b.getBoundingClientRect().height)) : 0,
        cardVisible: !!card && card.getBoundingClientRect().width > 0,
        cardDir: card ? getComputedStyle(card).flexDirection : '',
        headW: head ? head.width : 0,
        stopW: stop ? stop.width : 0,
        width: window.innerWidth,
      };
    });
    await remote.screenshot({ path: path.join(ARTIFACTS, 'remote-m1-390.png') });
    check('Remote v3 M1 390×844: bảng giám sát 1 cột không tràn ngang, nút 44–80px, artifact remote-m1-390.png',
      m1Resp.cardVisible && m1Resp.cardDir === 'column' && m1Resp.width === 390 &&
      m1Resp.overflowX <= 2 && m1Resp.minButton >= 44 && m1Resp.maxButton <= 80 &&
      m1Resp.headW >= 60 && m1Resp.stopW > 200,
      `width=${m1Resp.width}, overflowX=${m1Resp.overflowX}, dir=${m1Resp.cardDir}, button=${m1Resp.minButton?.toFixed(1)}–${m1Resp.maxButton?.toFixed(1)}px, headW=${m1Resp.headW?.toFixed(1)}, stopW=${m1Resp.stopW?.toFixed(1)}, card=${m1Resp.cardVisible}`);

    await remote.click('#m1-pause');
    const settleM1Pause = async () => {
      await waitForUi(page, 'M1 PAUSE: Host _paused + nút màn chính "Tiếp tục"', () => {
        const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
        return !!g && g._paused === true &&
          /Tiếp tục/.test((document.getElementById('m1-pause-btn')?.textContent || ''));
      }, null, 6000);
      await waitPhoneMirror(remote, 'M1 PAUSE: điện thoại mirror hiện "Tiếp tục"/"Tạm dừng"', () => {
        return /Tiếp tục/.test((document.getElementById('m1-pause')?.textContent || '')) &&
          /Tạm dừng/.test((document.getElementById('m1-state')?.textContent || ''));
      }, 8000);
      const pausedState = await page.evaluate(() => {
        const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
        return {
          paused: !!g?._paused,
          hostBtn: (document.getElementById('m1-pause-btn')?.textContent || '').trim(),
        };
      });
      const pausedPhone = await remote.evaluate(() => ({
        btn: (document.getElementById('m1-pause')?.textContent || '').trim(),
        state: (document.getElementById('m1-state')?.textContent || '').trim(),
      }));
      return {
        pass: pausedState.paused && /Tiếp tục/.test(pausedState.hostBtn) &&
          /Tiếp tục/.test(pausedPhone.btn) && /Tạm dừng/.test(pausedPhone.state),
        extra: `hostPaused=${pausedState.paused}, hostBtn="${pausedState.hostBtn}", phoneBtn="${pausedPhone.btn}", phoneState="${pausedPhone.state}"`,
      };
    };
    await checkRetry('Remote v3 M1: PAUSE → Host tạm dừng thật + nút màn chính/điện thoại đổi "Tiếp tục"',
      'phone mirror lag: Host _paused=true nhưng mirror điện thoại cập nhật chậm',
      settleM1Pause);

    await page.waitForTimeout(1400);
    await remote.click('#m1-mute');
    const settleM1Mute = async () => {
      await waitForUi(page, 'M1 MUTE: Host _muted + nút màn chính 🔇', () => {
        const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
        return !!g && g._muted === true &&
          (document.getElementById('m1-mute-btn')?.textContent || '').trim() === '🔇';
      }, null, 6000);
      await waitPhoneMirror(remote, 'M1 MUTE: điện thoại mirror hiện 🔇', () =>
        (document.getElementById('m1-mute')?.textContent || '').trim() === '🔇', 8000);
      const muteState = await page.evaluate(() => {
        const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
        return {
          muted: !!g?._muted,
          hostBtn: (document.getElementById('m1-mute-btn')?.textContent || '').trim(),
        };
      });
      const mutePhone = await remote.evaluate(() => (document.getElementById('m1-mute')?.textContent || '').trim());
      return {
        pass: muteState.muted && muteState.hostBtn === '🔇' && mutePhone === '🔇',
        extra: `muted=${muteState.muted}, host="${muteState.hostBtn}", phone="${mutePhone}"`,
      };
    };
    await checkRetry('Remote v3 M1: MUTE → Host tắt tiếng thật + cả 2 nút hiện 🔇',
      'phone mirror lag: Host _muted=true nhưng nút 🔇 trên điện thoại cập nhật chậm',
      settleM1Mute);

    const throttle = await page.evaluate(async () => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      const h = window.__remoteHost;
      if (!h || !g) return null;
      if (!h.__mirrorSpy) {
        h.__mirrorSpy = true;
        window.__mirrorPublishTimes = [];
        const orig = h.publishMirror.bind(h);
        h.publishMirror = (state, opts) => {
          window.__mirrorPublishTimes.push(Date.now());
          return orig(state, opts);
        };
      }
      window.__mirrorPublishTimes = [];
      g._paused = false;
      g._countdownActive = false;
      g.gameOver = false;
      g.drops = [];
      g.dropsSpawned = 0;
      g.lastSpawnTime = Date.now();
      g.score = 0;
      for (let i = 0; i < 30; i++) g.update(1 / 60);
      const duringFrames = window.__mirrorPublishTimes.length;
      g._paused = true;
      window.__mirrorPublishTimes = [];
      g._lastMirrorPushAt = 0;
      g._notifyMirror();
      g._notifyMirror();
      const burst = window.__mirrorPublishTimes.length;
      await new Promise((r) => setTimeout(r, 1050));
      g._notifyMirror();
      const times = window.__mirrorPublishTimes.slice();
      const gap = times.length >= 2 ? times[times.length - 1] - times[0] : -1;
      return { duringFrames, burst, gap, pushes: times.length };
    });
    check('Remote v3 M1: mirror chỉ publish ở sự kiện rời rạc, throttle thật: 2 lần liên tiếp cách ≥1000ms, 0 publish trong khung hình',
      !!throttle && throttle.duringFrames === 0 && throttle.burst === 1 &&
      throttle.pushes === 2 && throttle.gap >= 1000,
      `frames=${throttle?.duringFrames}, burst=${throttle?.burst}, pushes=${throttle?.pushes}, gap=${throttle?.gap}`);

    await remote.click('#m1-stop');
    await page.waitForTimeout(300);
    const confirmBefore = await remote.evaluate(() => ({
      bar: document.getElementById('m1-stop-confirm-bar')?.hidden === false,
    }));
    const hostOverBeforeConfirm = await page.evaluate(() => !!(window.therapeuticMenu?.currentGame?.gameOver));
    await remote.click('#m1-stop-confirm');
    await remote.waitForFunction(
      () => {
        const s = (document.getElementById('m1-state')?.textContent || '').trim();
        return /Đã kết thúc/.test(s) && !!document.getElementById('m1-stop')?.disabled;
      },
      { timeout: 6000 }
    ).catch(() => {});
    const stopState = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      return {
        over: !!g?.gameOver,
        saves: (window.__m1RemoteSaves || []).length,
        endReason: window.__m1RemoteSaves?.[0]?.metrics?.customData?.endReason || null,
        interrupted: window.__m1RemoteSaves?.[0]?.metrics?.customData?.interrupted,
        modal: (document.getElementById('global-result-modal')?.style.display || '') === 'flex',
      };
    });
    const stopPhone = await remote.evaluate(() => ({
      state: (document.getElementById('m1-state')?.textContent || '').trim(),
      disabled: !!document.getElementById('m1-stop')?.disabled,
    }));
    check('Remote v3 M1: STOP có hộp xác nhận trên điện thoại → dừng + lưu đúng 1 lần qua đường kết thúc sẵn có',
      confirmBefore.bar && !hostOverBeforeConfirm &&
      stopState.over && stopState.saves === 1 && stopState.endReason === 'remote_stop' &&
      stopState.interrupted === false && stopState.modal &&
      /Đã kết thúc/.test(stopPhone.state) && stopPhone.disabled,
      `confirm=${confirmBefore.bar}/${hostOverBeforeConfirm}, over=${stopState.over}, saves=${stopState.saves}, reason=${stopState.endReason}, interrupted=${stopState.interrupted}, modal=${stopState.modal}, phone="${stopPhone.state}"/${stopPhone.disabled}`);

    // P0#2 — đạt targetScore ngay sau hit: gameOver:true phải tới điện thoại.
    await page.evaluate(() => { if (typeof window.closeGlobalResultModal === 'function') window.closeGlobalResultModal(); });
    await page.waitForFunction(() => !document.fullscreenElement, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    await page.evaluate(() => window.startTherapyModule('M1'));
    await waitForUi(page, 'M1 (targetScore): nút bắt đầu fullscreen hiện',
      () => !!document.getElementById('btn-start-fullscreen'), null, 30000);
    await page.evaluate(() => document.getElementById('btn-start-fullscreen')?.click());
    await waitForUi(page, 'M1 (targetScore): currentGame khởi động',
      () => !!(window.therapeuticMenu && window.therapeuticMenu.currentGame), null, 30000);
    const targetEnd = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      const h = window.__remoteHost;
      if (!g || !h) return null;
      if (!h.__mirrorSpy) {
        h.__mirrorSpy = true;
        window.__mirrorPublishTimes = [];
        const orig = h.publishMirror.bind(h);
        h.publishMirror = (state, opts) => {
          window.__mirrorPublishTimes.push(Date.now());
          return orig(state, opts);
        };
      }
      g._paused = true;
      g.gameOver = false;
      g._countdownActive = false;
      g.score = g.targetScore - 1;
      g.drops = [];
      g.dropsSpawned = 0;
      g._mouseX = g.canvas.width / 2;
      g._paused = false;
      g.update(0.016);
      g._paused = true;
      g.drops = [{ x: g.paddle.x + 2, y: g.paddle.y + 2, width: g.dropSizePx, height: g.dropSizePx }];
      g._paused = false;
      g._lastMirrorPushAt = Date.now();
      g.update(0.016);
      const scoreAfterHit = g.score;
      const overAfterHit = g.gameOver;
      window.__mirrorPublishTimes = [];
      g.update(0.016);
      const pushes = window.__mirrorPublishTimes.length;
      g._paused = true;
      return { scoreAfterHit, target: g.targetScore, overAfterHit, pushes, endReason: g._endReason, stateOver: g.getMirrorState().gameOver };
    });
    await waitForUi(page, 'M1 gameOver: channel mirror có gameOver:true',
      (kid) => {
        try {
          const d = window.__remoteHost.getDebugInfo();
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const m = ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror;
          return !!m && m.gameOver === true && m.testId === 'catch';
        } catch (e) { return false; }
      }, kioskId, 10000);
    await waitPhoneMirror(remote, 'M1 gameOver: điện thoại rời "Đang chơi" (hiện "Đã kết thúc")',
      () => /Đã kết thúc/.test(document.getElementById('m1-state')?.textContent || ''), 8000);
    const targetRoomMirror = await page.evaluate((kid) => {
      const d = window.__remoteHost.getDebugInfo();
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      const m = ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror || null;
      return m ? { gameOver: m.gameOver === true, testId: m.testId } : null;
    }, kioskId);
    const targetPhone = await remote.evaluate(() => ({
      state: (document.getElementById('m1-state')?.textContent || '').trim(),
      pauseDisabled: !!document.getElementById('m1-pause')?.disabled,
      stopDisabled: !!document.getElementById('m1-stop')?.disabled,
    }));
    check('Remote v3 M1: đạt targetScore ngay sau hit → mirror đẩy gameOver:true, điện thoại rời "Đang chơi"',
      !!targetEnd && targetEnd.scoreAfterHit === targetEnd.target && targetEnd.overAfterHit === false &&
      targetEnd.pushes >= 1 && targetEnd.stateOver && targetEnd.endReason === 'target_score' &&
      !!targetRoomMirror && targetRoomMirror.gameOver && targetRoomMirror.testId === 'catch' &&
      /Đã kết thúc/.test(targetPhone.state) && targetPhone.pauseDisabled && targetPhone.stopDisabled,
      `score=${targetEnd?.scoreAfterHit}/${targetEnd?.target}, overAfterHit=${targetEnd?.overAfterHit}, pushes=${targetEnd?.pushes}, reason=${targetEnd?.endReason}, room=${targetRoomMirror?.gameOver}/${targetRoomMirror?.testId}, phone="${targetPhone.state}"/${targetPhone.pauseDisabled}/${targetPhone.stopDisabled}`);

    const muteAfterOver = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (!g) return null;
      const before = !!g._muted;
      const res = g.handleRemoteCommand({ type: 'MUTE' });
      return { before, after: !!g._muted, res };
    });
    check('Remote v3 M1: MUTE khi gameOver → { ok:false }, không đổi trạng thái Host',
      !!muteAfterOver && muteAfterOver.res?.ok === false && muteAfterOver.before === muteAfterOver.after,
      `ok=${muteAfterOver?.res?.ok}, muted=${muteAfterOver?.before}→${muteAfterOver?.after}, msg="${muteAfterOver?.res?.message || ''}"`);

    await page.evaluate(async () => {
      const lm = window.__remoteHost?.getDebugInfo?.()?.lastMirror;
      const endedAt = (lm && lm.updatedAt) || 0;
      const left = Math.max(0, endedAt + 900 - Date.now());
      if (left > 0) await new Promise((r) => setTimeout(r, left));
    });
    await page.evaluate(() => { if (typeof window.closeGlobalResultModal === 'function') window.closeGlobalResultModal(); });
    await page.waitForFunction(() => !document.fullscreenElement, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    await page.evaluate(() => window.startTherapyModule('M1'));
    await waitForUi(page, 'M1 (pause sau hit): nút bắt đầu fullscreen hiện',
      () => !!document.getElementById('btn-start-fullscreen'), null, 30000);
    const startM1Live = async () => {
      await page.evaluate(() => document.getElementById('btn-start-fullscreen')?.click());
      await waitForUi(page, 'M1 (pause sau hit): currentGame khởi động',
        () => !!(window.therapeuticMenu && window.therapeuticMenu.currentGame), null, 30000);
      return page.evaluate(() => {
        const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
        if (!g) return false;
        try { window.__remoteHost.publishMirror(undefined, { force: true }); } catch (e) { /* ignore */ }
        const last = window.__remoteHost.getDebugInfo && window.__remoteHost.getDebugInfo()?.lastMirror;
        return !!last && last.testId === 'catch';
      });
    };
    const m1Live = await startM1Live();
    if (!m1Live) {
      console.log('SETUP-WARN  M1 (pause sau hit): phiên M1 chưa sống (mirror chưa testId=catch) — assert bên dưới sẽ báo đúng trạng thái');
    }
    const pauseAfterHit = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (!g) return null;
      g._paused = true; g.gameOver = false; g._countdownActive = false;
      g.score = 0; g.drops = []; g.dropsSpawned = 0;
      g._mouseX = g.canvas.width / 2;
      g._paused = false; g.update(0.016);
      g._paused = true;
      g.drops = [{ x: g.paddle.x + 2, y: g.paddle.y + 2, width: g.dropSizePx, height: g.dropSizePx }];
      g._paused = false;
      window.__mirrorPublishTimes = [];
      g._lastMirrorPushAt = 0;
      g.update(0.016);
      const afterHit = window.__mirrorPublishTimes.length;
      g._setPaused(true);
      const afterPause = window.__mirrorPublishTimes.length;
      return { hit: g.hits >= 1, afterHit, afterPause, gap: (window.__mirrorPublishTimes[1] || 0) - (window.__mirrorPublishTimes[0] || 0), paused: g._paused };
    });
    await page.waitForTimeout(1300);
    const pausePhone = await remote.evaluate(() => ({
      state: (document.getElementById('m1-state')?.textContent || '').trim(),
      btn: (document.getElementById('m1-pause')?.textContent || '').trim(),
    }));
    check('Remote v3 M1: Host pause trong <1000ms sau hit → điện thoại vẫn nhận "Tạm dừng" (không bị throttle nuốt)',
      !!pauseAfterHit && pauseAfterHit.hit && pauseAfterHit.afterHit >= 1 &&
      pauseAfterHit.afterPause === pauseAfterHit.afterHit + 1 && pauseAfterHit.gap < 1000 &&
      pauseAfterHit.paused && /Tạm dừng/.test(pausePhone.state) && /Tiếp tục/.test(pausePhone.btn),
      `hit=${pauseAfterHit?.hit}, pushes=${pauseAfterHit?.afterHit}→${pauseAfterHit?.afterPause}, gap=${pauseAfterHit?.gap}ms, paused=${pauseAfterHit?.paused}, phone="${pausePhone.state}"/"${pausePhone.btn}"`);

    const muteAfterMiss = await page.evaluate(() => {
      const g = window.therapeuticMenu && window.therapeuticMenu.currentGame;
      if (!g) return null;
      g._setPaused(false);
      g._paused = true;
      g.drops = [{ x: 10, y: g.canvas.height + 5, width: g.dropSizePx, height: g.dropSizePx }];
      g._paused = false;
      window.__mirrorPublishTimes = [];
      g._lastMirrorPushAt = 0;
      g.update(0.016);
      const afterMiss = window.__mirrorPublishTimes.length;
      g._setMuted(true);
      const afterMute = window.__mirrorPublishTimes.length;
      return { miss: g.misses >= 1, afterMiss, afterMute, muted: !!g._muted };
    });
    await page.waitForTimeout(1300);
    const mutePhoneLate = await remote.evaluate(() => (document.getElementById('m1-mute')?.textContent || '').trim());
    check('Remote v3 M1: Host mute trong <1000ms sau miss → điện thoại vẫn nhận 🔇 (không bị throttle nuốt)',
      !!muteAfterMiss && muteAfterMiss.miss && muteAfterMiss.afterMiss >= 1 &&
      muteAfterMiss.afterMute === muteAfterMiss.afterMiss + 1 && muteAfterMiss.muted && mutePhoneLate === '🔇',
      `miss=${muteAfterMiss?.miss}, pushes=${muteAfterMiss?.afterMiss}→${muteAfterMiss?.afterMute}, muted=${muteAfterMiss?.muted}, phone="${mutePhoneLate}"`);

    const lobbyExit = await page.evaluate(() => {
      window.therapeuticMenu.stopCurrentGame();
      return { game: !!window.therapeuticMenu.currentGame };
    });
    await waitForUi(page, 'Remote M1 thoát Lobby: channel mirror có testId null',
      (kid) => {
        try {
          const d = window.__remoteHost.getDebugInfo();
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const m = ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror;
          return !!m && m.testId == null;
        } catch (e) { return false; }
      }, kioskId, 10000);
    await waitPhoneMirror(remote, 'Remote M1 thoát Lobby: điện thoại rời view M1 (is-m1=false)',
      () => !document.getElementById('remote-app')?.classList.contains('is-m1'), 8000);
    const lobbyExitMirror = await page.evaluate((kid) => {
      const d = window.__remoteHost.getDebugInfo();
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      return ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror || null;
    }, kioskId);
    const lobbyExitPhone = await remote.evaluate(() => ({
      isM1: document.getElementById('remote-app')?.classList.contains('is-m1'),
      banner: document.getElementById('remote-unsupported-banner')?.hidden === false,
      m1Hidden: getComputedStyle(document.getElementById('m1-card')).display === 'none',
    }));
    check('Remote v3 M1: thoát về Lobby Huấn luyện → mirror testId null + điện thoại rời view M1',
      !lobbyExit.game && !!lobbyExitMirror && lobbyExitMirror.workspace === 'therapeutic' &&
      lobbyExitMirror.testId == null && !lobbyExitPhone.isM1 && lobbyExitPhone.m1Hidden && lobbyExitPhone.banner,
      `game=${lobbyExit.game}, mirror=${lobbyExitMirror?.workspace}/${lobbyExitMirror?.testId}, phone isM1=${lobbyExitPhone.isM1}, m1Hidden=${lobbyExitPhone.m1Hidden}, banner=${lobbyExitPhone.banner}`);

    await page.evaluate(() => { if (typeof window.closeGlobalResultModal === 'function') window.closeGlobalResultModal(); });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      if (document.getElementById('workspace-therapeutic')?.style.display !== 'none') {
        document.getElementById('workspace-toggle-btn')?.click();
      }
    });
    await waitForUi(page, 'Remote M1→ETDRS: workspace Khám hiển thị lại',
      () => document.getElementById('workspace-diagnostic')?.style.display !== 'none' &&
        !!document.querySelector('[data-test="far-vision-etdrs"]'), null, 8000);
    await openTest('far-vision-etdrs');
    await page.evaluate(async () => {
      window.__state.stepIndex = 7;
      await window.__getTestModule('far-vision-etdrs').render(7);
    });
    await waitForUi(page, 'Remote M1→ETDRS: mirror quay lại ETDRS',
      (kid) => {
        try {
          const d = window.__remoteHost.getDebugInfo();
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const m = ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror;
          return !!m && m.testId === 'far-vision-etdrs';
        } catch (e) { return false; }
      }, kioskId, 10000);
    await waitPhoneMirror(remote, 'Remote M1→ETDRS: điện thoại rời M1 + hiện 5 chữ/Dòng X/14',
      () => !document.getElementById('remote-app')?.classList.contains('is-m1') &&
        /^[A-Z]{5}$/.test(Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join('')) &&
        /Dòng \d+\/14/.test((document.getElementById('mirror-row')?.textContent || '')), 8000);
    const backToEtdrs = await page.evaluate((kid) => {
      const d = window.__remoteHost.getDebugInfo();
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      return ((db.channels || {})[`${kid}/${d.channelId}`] || {}).mirror || null;
    }, kioskId);
    const backPhone = await remote.evaluate(() => ({
      isM1: document.getElementById('remote-app')?.classList.contains('is-m1'),
      letters: Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join(''),
      row: (document.getElementById('mirror-row')?.textContent || '').trim(),
    }));
    check('Remote v3 M1: Host đổi ETDRS → M1 → ETDRS thì mirror testId + view điện thoại đổi theo',
      etdrsMirrorBefore?.testId === 'far-vision-etdrs' &&
      m1Host.mirror?.testId === 'catch' && m1Phone.isM1 &&
      backToEtdrs?.testId === 'far-vision-etdrs' && !backPhone.isM1 &&
      /^[A-Z]{5}$/.test(backPhone.letters) && /Dòng \d+\/14/.test(backPhone.row),
      `before=${etdrsMirrorBefore?.testId}, m1=${m1Host.mirror?.testId}/${m1Phone.isM1}, back=${backToEtdrs?.testId}/${backPhone.isM1}/${backPhone.letters}/"${backPhone.row}"`);

    // ================================================================
    // Bảo mật khoá: sai secret, đổi khoá (rotate), thu hồi (revoke)
    // ================================================================
    const wrongSecret = initialSecret === 'BBBBBBBBBBBBBBBBBBBBBBBB' ? 'CCCCCCCCCCCCCCCCCCCCCCCC' : 'BBBBBBBBBBBBBBBBBBBBBBBB';
    const wrongUrl = link.replace(/k=[A-Z2-9]{24}$/, `k=${wrongSecret}`);
    const remoteWrong = await context.newPage();
    await remoteWrong.setViewportSize({ width: 390, height: 844 });
    await remoteWrong.goto(wrongUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForUi(remoteWrong, 'Remote v3 sai secret: bị khoá ngay',
      () => document.getElementById('remote-lock')?.hidden === false &&
        document.getElementById('remote-app')?.classList.contains('is-locked') &&
        /thu hồi|thay đổi/i.test(document.getElementById('remote-lock-title')?.textContent || ''), null, 10000);
    const wrongBefore = await page.evaluate(() => window.__state.stepIndex);
    const wrongSend = await remoteWrong.evaluate(async () => {
      try { return await window.__remoteClient._send('NEXT', {}); } catch (e) { return false; }
    });
    await page.waitForTimeout(400);
    const wrongSecretState = await remoteWrong.evaluate((kid) => {
      let cred = {};
      try { cred = JSON.parse(localStorage.getItem('vt.remote.phone.cred.v3') || '{}'); } catch (e) { /* ignore */ }
      return {
        locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
        lockVisible: document.getElementById('remote-lock')?.hidden === false,
        title: (document.getElementById('remote-lock-title')?.textContent || '').trim(),
        letters: document.querySelectorAll('.remote-letter:not(.is-empty)').length,
        mirrorTestId: window.__remoteClient?.mirror?.testId || null,
        credHasKiosk: Object.prototype.hasOwnProperty.call(cred, kid),
        nextDisabled: !!document.getElementById('remote-next')?.disabled,
      };
    }, kioskId);
    const wrongHostStep = await page.evaluate(() => window.__state.stepIndex);
    const wrongCmds = await page.evaluate((kid) => {
      try {
        const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
        return Object.values(db.commands || {}).reduce((n, m) =>
          n + (String(m && typeof m === 'object' ? JSON.stringify(m) : '').includes('"senderUid"') ? Object.keys(m).length : 0), 0);
      } catch (e) { return -1; }
    }, kioskId);
    await remoteWrong.close();
    check('Remote v3 sai secret: khoá ngay "thu hồi hoặc thay đổi", không thấy mirror, không gửi được lệnh, xoá cred đã lưu',
      wrongSecretState.locked && wrongSecretState.lockVisible &&
      /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(wrongSecretState.title) &&
      wrongSecretState.letters === 0 && wrongSecretState.credHasKiosk === false &&
      wrongSend === false && wrongHostStep === wrongBefore &&
      wrongSecretState.nextDisabled === true,
      `locked=${wrongSecretState.locked}, title="${wrongSecretState.title}", letters=${wrongSecretState.letters}, credHas=${wrongSecretState.credHasKiosk}, send=${wrongSend}, step=${wrongBefore}→${wrongHostStep}, disabled=${wrongSecretState.nextDisabled}, cmds=${wrongCmds}`);

    // Đổi khoá (rotate)
    await page.evaluate(() => document.getElementById('remote-qr-btn').click());
    await waitForUi(page, 'Remote v3 rotate: panel mở lại',
      () => !!document.getElementById('remote-panel-overlay'), null, 5000);
    const beforeRotate = await page.evaluate(() => {
      const d = window.__remoteHost.getDebugInfo();
      return { debug: d, oldLink: d.links.firestore, secret: d.secret, channelId: d.channelId, keyVersion: d.keyVersion };
    });
    await page.click('#remote-rotate-btn');
    const rotateConfirm = page.locator('.global-dialog-confirm:visible');
    await rotateConfirm.waitFor({ timeout: 5000 });
    await rotateConfirm.first().click();
    await waitForUi(page, 'Remote v3 rotate: keyVersion +1, channelId/link đổi',
      (old) => {
        const d = window.__remoteHost?.getDebugInfo?.();
        return !!(d && d.keyVersion === old.keyVersion + 1 &&
          d.channelId !== old.channelId && d.secret !== old.secret &&
          d.links.firestore !== old.oldLink);
      }, { keyVersion: beforeRotate.keyVersion, channelId: beforeRotate.channelId, secret: beforeRotate.secret, oldLink: beforeRotate.oldLink }, 10000);
    const afterRotate = await page.evaluate(() => window.__remoteHost.getDebugInfo());
    await waitForUi(page, 'Remote v3 rotate: kênh cũ revoked + kiosk trỏ kênh mới + kênh mới online',
      ({ kid, oldCh, newCh }) => {
        try {
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const k = (db.kiosks || {})[kid] || {};
          const oldDoc = (db.channels || {})[`${kid}/${oldCh}`] || {};
          const newDoc = (db.channels || {})[`${kid}/${newCh}`] || {};
          return k.activeChannelId === newCh && k.revoked === false &&
            oldDoc.status === 'revoked' && newDoc.status === 'online' &&
            !!newDoc.mirror && newDoc.mirror.testId === 'far-vision-etdrs';
        } catch (e) { return false; }
      }, { kid: kioskId, oldCh: beforeRotate.channelId, newCh: afterRotate.channelId }, 10000);
    await waitPhoneMirror(remote, 'Remote v3 rotate: điện thoại dùng link cũ bị khoá ngay',
      () => document.getElementById('remote-lock')?.hidden === false &&
        document.getElementById('remote-app')?.classList.contains('is-locked') &&
        /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(document.getElementById('remote-lock-title')?.textContent || ''), 12000);
    const oldPhoneState = await remote.evaluate(() => ({
      locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
      lockVisible: document.getElementById('remote-lock')?.hidden === false,
      title: (document.getElementById('remote-lock-title')?.textContent || '').trim(),
      nextDisabled: !!document.getElementById('remote-next')?.disabled,
    }));
    // Mở link cũ ở tab mới cũng phải chết.
    const oldLinkPage = await context.newPage();
    await oldLinkPage.setViewportSize({ width: 390, height: 844 });
    await oldLinkPage.goto(beforeRotate.oldLink, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForUi(oldLinkPage, 'Remote v3 rotate: link cũ mở tab mới bị khoá',
      () => document.getElementById('remote-lock')?.hidden === false &&
        document.getElementById('remote-app')?.classList.contains('is-locked'), null, 10000);
    const oldLinkLocked = await oldLinkPage.evaluate(() => document.getElementById('remote-app')?.classList.contains('is-locked'));
    await oldLinkPage.close();
    // Link mới sống ngay (0 popup) và điều khiển được.
    const newLink = afterRotate.links.firestore;
    const newPhone = await context.newPage();
    await newPhone.setViewportSize({ width: 390, height: 844 });
    const newPhoneErrors = [];
    newPhone.on('pageerror', (e) => newPhoneErrors.push(e.message.slice(0, 160)));
    await newPhone.goto(newLink, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitPhoneMirror(newPhone, 'Remote v3 rotate: link mới kết nối ngay + thấy mirror',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        !document.getElementById('remote-app')?.classList.contains('is-locked') &&
        window.__remoteClient?.mirror?.testId === 'far-vision-etdrs', 12000);
    const rotateDialogCount = await page.locator('.global-dialog-confirm:visible').count();
    const newPhoneState = await newPhone.evaluate(() => ({
      locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
      status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
      hash: location.hash,
      channelId: window.__remoteClient?.channelId,
      testId: window.__remoteClient?.mirror?.testId || null,
    }));
    const rotateStepBefore = await page.evaluate(() => window.__state.stepIndex);
    await newPhone.click('#remote-next');
    const newPhoneControl = await waitForUi(page, 'Remote v3 rotate: link mới điều khiển NEXT được',
      (s) => window.__state.stepIndex === s + 1, rotateStepBefore, 8000);
    check('Remote v3 rotate: keyVersion +1, kênh cũ đóng; link cũ (phiên cũ + tab mới) chết ngay, link mới sống + điều khiển được (0 popup)',
      afterRotate.keyVersion === beforeRotate.keyVersion + 1 &&
      afterRotate.channelId !== beforeRotate.channelId &&
      afterRotate.secret !== beforeRotate.secret &&
      oldPhoneState.locked && oldPhoneState.lockVisible && oldPhoneState.nextDisabled &&
      /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(oldPhoneState.title) &&
      oldLinkLocked && rotateDialogCount === 0 &&
      /Đã kết nối/.test(newPhoneState.status) && !newPhoneState.locked &&
      newPhoneState.channelId === afterRotate.channelId &&
      newPhoneState.testId === 'far-vision-etdrs' &&
      newPhoneState.hash === `#kiosk=${kioskId}` && newPhoneControl,
      `v${beforeRotate.keyVersion}→${afterRotate.keyVersion}, oldLocked=${oldPhoneState.locked}/${oldLinkLocked}, oldTitle="${oldPhoneState.title}", new="${newPhoneState.status}"/${newPhoneState.channelId === afterRotate.channelId}/hash=${newPhoneState.hash}/ctl=${newPhoneControl}, dialog=${rotateDialogCount}`);

    // Thu hồi (revoke)
    await page.evaluate(() => {
      const btn = document.getElementById('remote-revoke-btn');
      if (btn) btn.click();
    });
    await waitForUi(page, 'Remote v3 revoke: Host revoked true, channel status revoked',
      (kid) => {
        const d = window.__remoteHost?.getDebugInfo?.();
        if (!d || d.revoked !== true) return false;
        try {
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const k = (db.kiosks || {})[kid] || {};
          const ch = (db.channels || {})[`${kid}/${d.channelId}`] || {};
          return k.revoked === true && ch.status === 'revoked' && ch.mirror === null;
        } catch (e) { return false; }
      }, kioskId, 10000);
    await waitPhoneMirror(newPhone, 'Remote v3 revoke: điện thoại bị khoá ngay',
      () => document.getElementById('remote-lock')?.hidden === false &&
        document.getElementById('remote-app')?.classList.contains('is-locked') &&
        /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(document.getElementById('remote-lock-title')?.textContent || ''), 12000);
    const revokeState = await page.evaluate((kid) => {
      const d = window.__remoteHost.getDebugInfo();
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      const k = (db.kiosks || {})[kid] || {};
      const ch = (db.channels || {})[`${kid}/${d.channelId}`] || {};
      return { revoked: d.revoked, kioskRevoked: k.revoked, status: ch.status, mirror: ch.mirror };
    }, kioskId);
    const revokePhone = await newPhone.evaluate(async (kid) => {
      const locked = document.getElementById('remote-app')?.classList.contains('is-locked');
      const title = (document.getElementById('remote-lock-title')?.textContent || '').trim();
      const nextDisabled = !!document.getElementById('remote-next')?.disabled;
      const sendRes = await window.__remoteClient._send('NEXT', {});
      let addRejected = false;
      try {
        const tr = window.__remoteTransportFactory();
        await tr.addCommand(kid, window.__remoteClient.channelId, {
          seq: Date.now(), type: 'NEXT', payload: {}, senderUid: window.__remoteUid,
          createdAt: Date.now(), expiresAt: Date.now() + 60000,
        });
      } catch (e) { addRejected = true; }
      return { locked, title, nextDisabled, sendRes, addRejected };
    }, kioskId);
    check('Remote v3 revoke: Host đánh dấu revoked + đóng kênh; điện thoại khoá ngay, nút tắt, lệnh mới bị Rules/từ chối',
      revokeState.revoked && revokeState.kioskRevoked && revokeState.status === 'revoked' &&
      revokeState.mirror === null && revokePhone.locked &&
      /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(revokePhone.title) &&
      revokePhone.nextDisabled && revokePhone.sendRes === false && revokePhone.addRejected,
      `revoked=${revokeState.revoked}/${revokeState.kioskRevoked}/${revokeState.status}/mirror=${revokeState.mirror}, phone=${revokePhone.locked}/"${revokePhone.title}"/nextOff=${revokePhone.nextDisabled}/send=${revokePhone.sendRes}/addRejected=${revokePhone.addRejected}`);
    await newPhone.close();
    await remote.close();

    // Bật lại Remote sau thu hồi để các block VA/Remote phía sau dùng kiosk online.
    await page.evaluate(() => window.__remoteHost.reEnable());
    await waitForUi(page, 'Remote v3 reEnable sau thu hồi: kiosk/channel online + mirror trở lại',
      (kid) => {
        const d = window.__remoteHost?.getDebugInfo?.();
        if (!d || d.revoked !== false || d.online !== true) return false;
        try {
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const k = (db.kiosks || {})[kid] || {};
          const ch = (db.channels || {})[`${kid}/${d.channelId}`] || {};
          return k.revoked === false && ch.status === 'online' && !!ch.mirror;
        } catch (e) { return false; }
      }, kioskId, 10000);

    await page.bringToFront();
    await page.evaluate(() => {
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
    });
    await page.waitForTimeout(400);

    // ================================================================
    // Bảng thị lực hợp nhất v2.1.1 — menu, đổi optotype, 3 kiểu hiển thị,
    // mặc định Xa = 1 hàng, 2 lỗi hiển thị đã sửa, responsive 390×844.
    // ================================================================
    await page.bringToFront();
    await page.evaluate(() => {
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
    });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);

    const vaMenu = await page.evaluate(() => {
      const ids = ['far-vision-numbers', 'far-vision-lea', 'far-vision-landolt',
        'far-vision-tumbling-e', 'far-vision-hotv', 'far-vision-auckland', 'near-vision-lea',
        'binocular-stereo'];
      const labelOf = (id) => (document.querySelector(`[data-test="${id}"] .menu-item-label`)?.textContent || '').trim();
      const items = Array.from(document.querySelectorAll('.menu-item'));
      const divider = document.querySelector('[data-test="menu-divider-auto"]');
      return {
        count: items.length,
        vaItems: items
          .filter((el) => el.dataset.group === 'far-vision' || el.dataset.group === 'near-vision')
          .map((el) => el.dataset.test),
        autoItems: items.filter((el) => el.dataset.group === 'auto').map((el) => el.dataset.test),
        lastFive: items.slice(-5).map((el) => el.dataset.test),
        divider: !!divider,
        dividerText: (divider?.textContent || '').trim(),
        dividerIsMenuItem: !!divider && divider.classList.contains('menu-item'),
        aliasesOk: ids.every((id) => !!window.__getTestModule(id)),
        autoAliasesOk: ['far-vision-auto-distance-va', 'near-vision-auto-near-va',
          'far-vision-auto-bcva-crowding', 'retina-auto-contrast-e',
          'binocular-auto-stereo-random-dot'].every((id) => !!window.__getTestModule(id)),
        farLabel: labelOf('far-vision-unified'),
        snellenLabel: labelOf('far-vision-snellen'),
        nearLabel: labelOf('near-vision-logmar'),
      };
    });
    // Mục 5 (bác sĩ chốt 10/12): 5 bài Auto rời khỏi nhóm Xa/Gần → gom vào
    // nhóm data-group="auto" ở CUỐI menu. Tổng menu 33 sau khi thêm FCC gần
    // 40 cm + Cân bằng cầu hai mắt (A1.6) + Tóm tắt Khúc xạ (A6) + A2 Đợt 3 + A4 + A5; nhóm thủ công Xa/Gần còn 3 + 3 = 6 mục.
    check('Menu: Snellen riêng + Bảng thị lực xa 6 bộ, 6 mục Xa/Gần thủ công, 33 menu, alias cũ hoạt động',
      vaMenu.count === 33 && vaMenu.vaItems.length === 6 && vaMenu.aliasesOk &&
      vaMenu.vaItems.includes('far-vision-snellen') && vaMenu.vaItems.includes('far-vision-unified') &&
      vaMenu.snellenLabel === 'Snellen' &&
      vaMenu.farLabel === 'Bảng thị lực xa' && vaMenu.nearLabel === 'Bảng thị lực gần',
      `menu=${vaMenu.count}, va=${vaMenu.vaItems.join(',')}, aliases=${vaMenu.aliasesOk}, ` +
      `labels=${vaMenu.snellenLabel}/${vaMenu.farLabel}/${vaMenu.nearLabel}`);

    const autoExpected = ['far-vision-auto-distance-va', 'near-vision-auto-near-va',
      'far-vision-auto-bcva-crowding', 'retina-auto-contrast-e',
      'binocular-auto-stereo-random-dot'];
    // TEST_DISTANCE_GROUPS vẫn ánh xạ theo testId (không phụ thuộc data-group
    // DOM): Auto Near VA → Gần 0.4 m, Auto Distance VA → Xa 4 m.
    const autoDistance = await page.evaluate(() => {
      window.__applyDistanceGroup('near-vision-auto-near-va');
      const near = window.__calibrator.distanceM;
      window.__applyDistanceGroup('far-vision-auto-distance-va');
      const far = window.__calibrator.distanceM;
      window.__applyDistanceGroup('binocular-auto-stereo-random-dot');
      const stereo = window.__calibrator.distanceM;
      window.__applyDistanceGroup('far-vision-etdrs');
      return { near, far, stereo };
    });
    check('Menu Mục 5: 5 bài Auto ở CUỐI menu đúng thứ tự Distance→Near→BCVA→Contrast→Stereo, divider full-width, khoảng cách theo testId không đổi',
      vaMenu.autoItems.length === 5 &&
      JSON.stringify(vaMenu.autoItems) === JSON.stringify(autoExpected) &&
      JSON.stringify(vaMenu.lastFive) === JSON.stringify(autoExpected) &&
      vaMenu.divider && !vaMenu.dividerIsMenuItem && /Đo tự động \(Auto\)/.test(vaMenu.dividerText) &&
      vaMenu.autoAliasesOk &&
      Math.abs(autoDistance.near - 0.4) < 1e-6 &&
      Math.abs(autoDistance.far - 4) < 1e-6 &&
      Math.abs(autoDistance.stereo - 0.4) < 1e-6,
      `auto=${vaMenu.autoItems.join(',')}, last5=${vaMenu.lastFive.join(',')}, ` +
      `divider="${vaMenu.dividerText}"/${vaMenu.divider}, isItem=${vaMenu.dividerIsMenuItem}, ` +
      `dist near/far/stereo=${autoDistance.near}/${autoDistance.far}/${autoDistance.stereo}`);

    // Ảnh nghiệm thu: cụm Đo tự động nằm cuối menu.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const sb = document.getElementById('sidebar');
      if (sb) sb.classList.remove('sidebar-hidden');
      const last = document.querySelector('[data-test="binocular-auto-stereo-random-dot"]');
      if (last && last.scrollIntoView) last.scrollIntoView({ block: 'end' });
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'menu-auto-bottom-1920.png') });
    await page.evaluate(() => {
      const sb = document.getElementById('sidebar');
      if (sb) sb.classList.add('sidebar-hidden');
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);

    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    const farDefault = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-unified');
      const svgs = Array.from(document.querySelectorAll('#display-board svg'));
      return {
        layout: m._layout,
        optotype: m._optotype,
        steps: m.steps.length,
        stateSteps: window.__state.steps.length,
        optButtons: document.querySelectorAll('[data-action^="opt-"]').length,
        layoutButtons: document.querySelectorAll('[data-action^="layout-"]').length,
        pyramidButton: !!document.querySelector('[data-action="layout-pyramid"]'),
        pixelSvg: svgs.length > 0 && svgs.every((s) => parseFloat(s.getAttribute('width')) > 0 && parseFloat(s.getAttribute('height')) > 0),
      };
    });
    check('Bảng Xa hợp nhất: mặc định 1 hàng, 6 bộ (không Sloan), không còn layout kim tự tháp',
      farDefault.layout === 'row' && farDefault.optotype === 'numbers' &&
      farDefault.steps === 14 && farDefault.stateSteps === 14 &&
      farDefault.optButtons === 6 && farDefault.layoutButtons === 2 &&
      !farDefault.pyramidButton && farDefault.pixelSvg,
      `layout=${farDefault.layout}, opt=${farDefault.optotype}, steps=${farDefault.steps}, optBtns=${farDefault.optButtons}, ` +
      `layoutBtns=${farDefault.layoutButtons}, pyramidBtn=${farDefault.pyramidButton}, pixelSvg=${farDefault.pixelSvg}`);

    // Đổi đủ 6 bộ còn lại, giữ nguyên mức LogMAR (step 9 = 0.1).
    await page.evaluate(() => {
      window.__state.stepIndex = 9;
      return window.__getTestModule('far-vision-unified').render(9);
    });
    await page.waitForTimeout(500);
    const farOptResults = [];
    for (const key of ['numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland']) {
      await page.evaluate((k) => document.querySelector(`[data-action="opt-${k}"]`).click(), key);
      await page.waitForTimeout(550);
      farOptResults.push(await page.evaluate((k) => {
        const m = window.__getTestModule('far-vision-unified');
        const svgs = Array.from(document.querySelectorAll('#display-board svg'));
        return {
          key: k, opt: m._optotype, step: window.__state.stepIndex, level: m._levelIndex,
          svg: svgs.length, pixelSvg: svgs.length > 0 && svgs.every((s) => parseFloat(s.getAttribute('width')) > 0),
        };
      }, key));
    }
    check('Bảng Xa: đổi đủ 6 bộ optotype còn lại, giữ LogMAR 0.1, SVG pixel tuyệt đối',
      farOptResults.every((r) => r.opt === r.key && r.step === 9 && r.level === 9 && r.svg > 0 && r.pixelSvg),
      farOptResults.map((r) => `${r.key}:${r.opt}/${r.step}/${r.svg}svg`).join(' | '));

    // 2 kiểu hiển thị của bảng Xa hợp nhất: row (14 mức) + single (1 chữ + Bars).
    await page.evaluate(() => document.querySelector('[data-action="layout-row"]').click());
    await page.waitForTimeout(600);
    const farRow = await page.evaluate(() => ({
      layout: window.__getTestModule('far-vision-unified')._layout,
      steps: window.__state.steps.length,
      rowCount: document.querySelectorAll('.va-chart-row svg').length,
    }));
    await page.evaluate(() => document.querySelector('[data-action="layout-single"]').click());
    await page.waitForTimeout(600);
    const farSingle = await page.evaluate(() => ({
      layout: window.__getTestModule('far-vision-unified')._layout,
      single: !!document.querySelector('.va-chart-single'),
      barsBtn: !!document.querySelector('[data-action="toggle-bars"]'),
      width: parseFloat(document.querySelector('.va-chart-single')?.getAttribute('width')),
      pyramidDom: !!document.querySelector('.va-chart-pyramid'),
    }));
    check('Bảng Xa hợp nhất: chỉ còn 2 kiểu (1 hàng 14 mức / 1 chữ + Bars), không dựng kim tự tháp',
      farRow.layout === 'row' && farRow.steps === 14 && farRow.rowCount > 0 &&
      farSingle.layout === 'single' && farSingle.single && farSingle.barsBtn &&
      farSingle.width > 0 && !farSingle.pyramidDom,
      `row=${farRow.steps}/${farRow.rowCount}svg, single=${farSingle.width}px/bars=${farSingle.barsBtn}/pyramid=${farSingle.pyramidDom}`);

    // Chữ E / Vòng C ở chế độ 1 ký tự phải xoay 4 hướng.
    await page.evaluate(() => document.querySelector('[data-action="opt-tumbling-e"]').click());
    await page.waitForTimeout(500);
    const farRotate = await page.evaluate(() => {
      const g = document.querySelector('.va-chart-single .va-optotype-glyph g');
      return { layout: window.__getTestModule('far-vision-unified')._layout, rotate: g ? g.getAttribute('transform') : '' };
    });
    check('Bảng Xa: Chữ E ở chế độ 1 ký tự xoay theo 4 hướng',
      farRotate.layout === 'single' && /^rotate\((0|90|180|270),/.test(farRotate.rotate || ''),
      `layout=${farRotate.layout}, transform=${farRotate.rotate}`);

    // ---- Bảng Gần: 6 bộ + giữ 3 chế độ + giữ mức LogMAR ----
    await openTest('near-vision-logmar');
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      window.__state.stepIndex = 4;
      return window.__getTestModule('near-vision-logmar').render(4);
    });
    await page.waitForTimeout(500);
    const nearDefault = await page.evaluate(() => {
      const m = window.__getTestModule('near-vision-logmar');
      const svg = document.querySelector('.va-chart-full');
      return {
        layout: m._layout, steps: m.steps.length, stateSteps: window.__state.steps.length,
        optButtons: document.querySelectorAll('[data-action^="opt-"]').length,
        layoutButtons: document.querySelectorAll('[data-action^="layout-"]').length,
        width: parseFloat(svg?.getAttribute('width')),
        height: parseFloat(svg?.getAttribute('height')),
      };
    });
    const nearOptResults = [];
    for (const key of ['numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland', 'sloan']) {
      await page.evaluate((k) => document.querySelector(`[data-action="opt-${k}"]`).click(), key);
      await page.waitForTimeout(450);
      nearOptResults.push(await page.evaluate((k) => {
        const m = window.__getTestModule('near-vision-logmar');
        return { key: k, opt: m._optotype, step: window.__state.stepIndex, level: m._levelIndex };
      }, key));
    }
    check('Bảng Gần hợp nhất: 7 bộ optotype (có Auckland), giữ 3 chế độ + mức LogMAR, SVG pixel tuyệt đối',
      nearDefault.layout === 'full' && nearDefault.steps === 13 && nearDefault.stateSteps === 13 &&
      nearDefault.optButtons === 7 && nearDefault.layoutButtons === 3 &&
      nearDefault.width > 0 && nearDefault.height > 0 &&
      nearOptResults.every((r) => r.opt === r.key && r.step === 4 && r.level === 4),
      `layout=${nearDefault.layout}, steps=${nearDefault.steps}, optBtns=${nearDefault.optButtons}, ${nearDefault.width}x${nearDefault.height}px, ` +
      nearOptResults.map((r) => `${r.key}:${r.step}`).join(' | '));

    // 2 lỗi hiển thị: (a) căn giữa 1 ký tự + crowding bars; (b) SVG pixel tuyệt đối.
    await page.evaluate(() => document.querySelector('[data-action="layout-single"]').click());
    await page.waitForTimeout(600);
    const nearSingleGeometry = await page.evaluate(() => {
      const svg = document.querySelector('.va-chart-single');
      const g = svg?.querySelector('.va-optotype-glyph');
      const tr = g?.getAttribute('transform') || '';
      const m = tr.match(/translate\(([\d.]+),\s*([\d.]+)\)\s+scale\(([\d.]+)\)/);
      const bars = Array.from(svg?.querySelectorAll('.va-crowding-bar') || []).map((r) => ({
        bar: r.dataset.bar, x: parseFloat(r.getAttribute('x')), y: parseFloat(r.getAttribute('y')),
        w: parseFloat(r.getAttribute('width')), h: parseFloat(r.getAttribute('height')),
      }));
      if (!m || bars.length !== 4) return { ok: false, tr, bars: bars.length };
      const mx = parseFloat(m[1]);
      const my = parseFloat(m[2]);
      const px = parseFloat(m[3]) * 5;
      const top = bars.find((b) => b.bar === 'top');
      const left = bars.find((b) => b.bar === 'left');
      const viewSize = parseFloat(svg.getAttribute('width'));
      return {
        ok: Math.abs((top.x + top.w / 2) - (mx + px / 2)) < 0.5 &&
          Math.abs((left.y + left.h / 2) - (my + px / 2)) < 0.5 &&
          mx < viewSize / 2 && my < viewSize / 2,
        tr, mx, my, px, viewSize,
        topCenter: top.x + top.w / 2, glyphCx: mx + px / 2,
        leftCenter: left.y + left.h / 2, glyphCy: my + px / 2,
      };
    });
    const nearSvgPixel = await page.evaluate(() => {
      const svgs = Array.from(document.querySelectorAll('#display-board svg'));
      return svgs.length > 0 && svgs.every((s) => {
        const w = parseFloat(s.getAttribute('width'));
        const h = parseFloat(s.getAttribute('height'));
        return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0;
      });
    });
    check('Hiển thị: ký tự 1 chữ + Crowding bars căn đúng tâm 4 thanh (không lệch xuống-phải)',
      nearSingleGeometry.ok,
      `glyph=(${nearSingleGeometry.mx},${nearSingleGeometry.my}) px=${nearSingleGeometry.px}, topCx=${nearSingleGeometry.topCenter} vs glyphCx=${nearSingleGeometry.glyphCx}, view=${nearSingleGeometry.viewSize}`);
    check('Hiển thị: mọi SVG bảng Gần có width/height pixel tuyệt đối (không chỉ viewBox)',
      nearSvgPixel, `pixelSvg=${nearSvgPixel}`);

    // ---- Responsive 390×844: không tràn ngang, toolbar không đè nút menu ----
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('[data-action="layout-row"]')?.click());
    await page.waitForTimeout(600);
    const mobileFar = await page.evaluate(() => {
      const doc = document.documentElement;
      const board = document.getElementById('display-board');
      const tb = document.querySelector('.va-chart-toolbar')?.getBoundingClientRect();
      const mb = document.getElementById('menu-toggle-btn')?.getBoundingClientRect();
      const overlap = tb && mb
        ? !(tb.right < mb.left || tb.left > mb.right || tb.bottom < mb.top || tb.top > mb.bottom)
        : false;
      return {
        docOverflow: doc.scrollWidth - doc.clientWidth,
        boardOverflow: board.scrollWidth - board.clientWidth,
        toolbarInside: !!tb && tb.left >= -1 && tb.right <= 391 && tb.bottom <= 845,
        overlap,
      };
    });
    await openTest('near-vision-logmar');
    await page.waitForTimeout(600);
    const mobileNear = await page.evaluate(() => {
      const doc = document.documentElement;
      const board = document.getElementById('display-board');
      const tb = document.querySelector('.va-chart-toolbar')?.getBoundingClientRect();
      const mb = document.getElementById('menu-toggle-btn')?.getBoundingClientRect();
      const overlap = tb && mb
        ? !(tb.right < mb.left || tb.left > mb.right || tb.bottom < mb.top || tb.top > mb.bottom)
        : false;
      return {
        docOverflow: doc.scrollWidth - doc.clientWidth,
        boardOverflow: board.scrollWidth - board.clientWidth,
        toolbarInside: !!tb && tb.left >= -1 && tb.right <= 391 && tb.bottom <= 845,
        overlap,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'va-chart-390.png') });
    check('390×844: bảng Xa + Gần không tràn ngang, toolbar không đè nút menu',
      mobileFar.docOverflow <= 2 && mobileFar.boardOverflow <= 2 && mobileFar.toolbarInside && !mobileFar.overlap &&
      mobileNear.docOverflow <= 2 && mobileNear.boardOverflow <= 2 && mobileNear.toolbarInside && !mobileNear.overlap,
      `Xa doc=${mobileFar.docOverflow}/board=${mobileFar.boardOverflow}/in=${mobileFar.toolbarInside}/overlap=${mobileFar.overlap}, ` +
      `Gần doc=${mobileNear.docOverflow}/board=${mobileNear.boardOverflow}/in=${mobileNear.toolbarInside}/overlap=${mobileNear.overlap}`);

    // ================================================================
    // VA CHART v2 — 7 lỗi bố cục/tương tác bác sĩ chốt 05/12
    // ================================================================
    const vaSnapshot = async () => page.evaluate(() => {
      const r = (el) => {
        if (!el) return null;
        const x = el.getBoundingClientRect();
        return { top: x.top, bottom: x.bottom, left: x.left, right: x.right, width: x.width, height: x.height };
      };
      const hud = document.querySelector('[data-test="va-chart-hud"]');
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      const toolbar = document.querySelector('[data-test="va-chart-toolbar"]');
      const chip = document.getElementById('distance-indicator');
      const glyphs = Array.from(document.querySelectorAll(
        '.va-chart-stage .va-glyph-svg, .va-chart-stage .va-optotype-glyph, .va-chart-stage .va-chart-pyramid, .va-chart-stage .va-chart-full'
      )).map(r).filter(Boolean);
      const rawTops = toolbar
        ? Array.from(toolbar.querySelectorAll('button')).map((b) => Math.round(b.getBoundingClientRect().top)).sort((a, b) => a - b)
        : [];
      const btnRects = toolbar
        ? Array.from(toolbar.querySelectorAll('button')).map((b) => b.getBoundingClientRect())
        : [];
      const rowTops = [];
      rawTops.forEach((t) => {
        if (!rowTops.length || t - rowTops[rowTops.length - 1] > 8) rowTops.push(t);
      });
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        hud: r(hud), stage: r(stage), toolbar: r(toolbar), chip: r(chip), glyphs,
        warnHidden: warn ? warn.hidden : true,
        toolbarRows: rowTops.length,
        minBtnW: btnRects.length ? Math.min(...btnRects.map((b) => b.width)) : 0,
        minBtnH: btnRects.length ? Math.min(...btnRects.map((b) => b.height)) : 0,
        vw: window.innerWidth, vh: window.innerHeight,
      };
    });
    const vaSetLayout = async (layout, step) => {
      await page.evaluate(({ layout, step }) => {
        const m = window.__getTestModule('far-vision-unified');
        const btn = document.querySelector(`[data-action="layout-${layout}"]`);
        if (btn && !btn.disabled) btn.click();
        window.__state.stepIndex = step;
        return m.render(step);
      }, { layout, step });
      await page.waitForTimeout(750);
    };
    const openSnellenPart = async (part) => {
      await openTest('far-vision-snellen');
      await page.evaluate(async (p) => {
        const m = window.__getTestModule('far-vision-snellen');
        window.__state.stepIndex = p;
        await m.render(p);
      }, part);
      await page.waitForTimeout(650);
    };

    // 1) HUD ở DÒNG TRÊN CÙNG, không đè chữ ở single/row (Xa hợp nhất) và
    // kim tự tháp 2 phần (Snellen riêng) — 1920 + 390.
    const hudCases = [];
    for (const vp of [{ w: 1920, h: 1080 }, { w: 390, h: 844 }]) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.waitForTimeout(400);
      const cases = [
        { snellen: false, layout: 'single', step: 0, label: 'single' },
        { snellen: false, layout: 'row', step: 0, label: 'row' },
        { snellen: true, layout: 'pyramid', step: 0, label: 'snellen1' },
        { snellen: true, layout: 'pyramid', step: 1, label: 'snellen2' },
      ];
      for (const c of cases) {
        if (c.snellen) {
          await openSnellenPart(c.step);
        } else {
          await openTest('far-vision-unified');
          await vaSetLayout(c.layout, c.step);
        }
        const s = await vaSnapshot();
        const chipOverlap = s.hud && s.chip
          ? !(s.hud.right <= s.chip.left || s.chip.right <= s.hud.left || s.hud.bottom <= s.chip.top || s.chip.bottom <= s.hud.top)
          : false;
        const glyphFits = s.glyphs.length > 0 && s.glyphs.every((g) =>
          g.top >= s.stage.top - 1 && g.bottom <= s.stage.bottom + 1 && g.top >= -1);
        // v4 #28: khi SVG giữ nguyên kích thước hiệu chuẩn và vượt stage,
        // app phải hiện cảnh báo thay vì co nhỏ — chấp nhận tràn có báo.
        const glyphInStage = glyphFits || s.warnHidden === false;
        hudCases.push({
          vp: vp.w, layout: c.label, ok: !!(s.hud && s.stage && s.toolbar) &&
            s.hud.top >= -1 && s.hud.bottom <= s.vh + 1 &&
            s.hud.bottom <= s.stage.top + 1 &&
            s.stage.bottom <= s.toolbar.top + 1 &&
            !chipOverlap && glyphInStage,
          detail: `${vp.w}/${c.label}: hud=${s.hud && Math.round(s.hud.bottom)}-${s.stage && Math.round(s.stage.top)}, ` +
            `stage=${s.stage && Math.round(s.stage.bottom)}-${s.toolbar && Math.round(s.toolbar.top)}, ` +
            `glyphFit=${glyphFits}/warn=${!s.warnHidden}, chipOverlap=${chipOverlap}`,
        });
      }
    }
    check('v2: HUD ở DÒNG TRÊN CÙNG, không đè chữ (Xa single/row + Snellen 3 phần; 1920 + 390)',
      hudCases.every((c) => c.ok), hudCases.map((c) => c.detail).join(' | '));

    // 2) Toolbar quấn ỔN ĐỊNH qua 2 lần tải: 1 hàng ở màn rộng, 3 hàng ở 390.
    const reloadFarRow = async () => {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      // [FLAKE-1] Chờ app boot lại (menu + calibrator) thay vì ngủ 3200ms.
      await waitForUi(page, 'Reload: app boot lại (menu + calibrator)',
        () => document.querySelectorAll('.menu-item').length >= 20 && !!window.__calibrator, null, 15000);
      const gate = page.locator('.global-dialog-cancel:visible');
      if (await gate.count()) { await gate.first().click(); await page.waitForTimeout(400); }
      await openTest('far-vision-unified');
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const b = document.querySelector('[data-action="layout-row"]');
        if (b && !b.disabled) b.click();
      });
      await page.waitForTimeout(700);
      // Sau reload, dev CDN/service-worker có thể mất thêm vài trăm ms mới
      // phục vụ/khởi tạo xong module → toolbar có thể chưa kịp render. Chờ
      // toolbar có đủ nút rồi mới đo (không nới điều kiện quấn, vẫn đo cả 2
      // lần tải); hết thời gian chờ thì giữ nguyên kết quả đo để FAIL đúng.
      await page.waitForFunction(() => {
        const tb = document.querySelector('[data-test="va-chart-toolbar"]');
        return !!tb && tb.querySelectorAll('button').length >= 5;
      }, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(150);
      return await vaSnapshot();
    };
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await openTest('far-vision-unified');
    const snap1920a = await vaSnapshot();
    const snap1920b = await reloadFarRow();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const snap390a = await vaSnapshot();
    const snap390b = await reloadFarRow();
    const rows1920a = snap1920a.toolbarRows;
    const rows1920b = snap1920b.toolbarRows;
    const rows390a = snap390a.toolbarRows;
    const rows390b = snap390b.toolbarRows;
    check('v2: toolbar quấn cố định qua 2 lần tải (1920 = 1 hàng, 390 = 2–3 hàng, nút chạm ≥ 44px)',
      rows1920a === rows1920b && rows1920a === 1 &&
      rows390a === rows390b && rows390a >= 2 && rows390a <= 3 &&
      snap390a.minBtnW >= 44 && snap390a.minBtnH >= 44 &&
      snap390a.toolbar.left >= -1 && snap390a.toolbar.right <= snap390a.vw + 1 &&
      snap390b.minBtnW >= 44 && snap390b.minBtnH >= 44,
      `1920=${rows1920a}/${rows1920b}, 390=${rows390a}/${rows390b}, ` +
      `btn390=${snap390a.minBtnW.toFixed(1)}×${snap390a.minBtnH.toFixed(1)}px, ` +
      `toolbar=${Math.round(snap390a.toolbar.left)}→${Math.round(snap390a.toolbar.right)}/${snap390a.vw}`);

    // 3) 390×844 chế độ row: optotype LogMAR 1.0 không bị cắt mép trên.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await openTest('far-vision-unified');
    await vaSetLayout('row', 0);
    const row390 = await vaSnapshot();
    const rowGlyphTop = row390.glyphs.length ? Math.min(...row390.glyphs.map((g) => g.top)) : -999;
    const rowGlyphBottom = row390.glyphs.length ? Math.max(...row390.glyphs.map((g) => g.bottom)) : 9999;
    check('v2: 390×844 row dòng 1 (LogMAR 1.0) chữ không bị cắt mép trên',
      row390.glyphs.length > 0 && rowGlyphTop >= row390.stage.top - 1 && rowGlyphTop >= -1 &&
      rowGlyphBottom <= row390.stage.bottom + 1,
      `glyphTop=${Math.round(rowGlyphTop)} >= stageTop=${Math.round(row390.stage.top)}, glyphBottom=${Math.round(rowGlyphBottom)} <= stageBottom=${Math.round(row390.stage.bottom)}`);

    // 4) 390×844: nút menu (góc trên-trái) hiển thị đầy đủ, không đè toolbar.
    const menu390 = await page.evaluate(() => {
      const m = document.getElementById('menu-toggle-btn')?.getBoundingClientRect();
      const tb = document.querySelector('[data-test="va-chart-toolbar"]')?.getBoundingClientRect();
      const overlap = m && tb
        ? !(m.right <= tb.left || tb.right <= m.left || m.bottom <= tb.top || tb.bottom <= m.top)
        : false;
      return m ? { top: m.top, bottom: m.bottom, left: m.left, right: m.right, w: m.width, h: m.height, overlap, vw: innerWidth, vh: innerHeight } : null;
    });
    check('v2: 390×844 nút menu (trên-trái) đầy đủ trong viewport, không đè toolbar',
      !!menu390 && menu390.left >= 0 && menu390.top >= 0 &&
      menu390.right <= menu390.vw + 1 && menu390.bottom <= menu390.vh + 1 &&
      menu390.w >= 44 && menu390.h >= 44 && !menu390.overlap,
      menu390 ? `rect=${Math.round(menu390.left)},${Math.round(menu390.top)}→${Math.round(menu390.right)},${Math.round(menu390.bottom)} (${Math.round(menu390.w)}×${Math.round(menu390.h)}), overlap=${menu390.overlap}` : 'no button');

    // 5) Space sau khi bấm nút toolbar vẫn đảo chữ (không kích lại nút).
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);
    await openTest('far-vision-unified');
    await vaSetLayout('row', 0);
    // Giả lập đúng trạng thái lỗi: nút đang focus rồi được bấm (click chuột).
    await page.evaluate(() => {
      const b = document.querySelector('[data-action="layout-single"]');
      b.focus();
      b.click();
    });
    await page.waitForTimeout(700);
    const keysBeforeSpace = await page.evaluate(() => window.__getTestModule('far-vision-unified')._currentKeys().join(''));
    await page.keyboard.press(' ');
    await page.waitForTimeout(700);
    const spaceAfterClick = await page.evaluate(() => ({
      keys: window.__getTestModule('far-vision-unified')._currentKeys().join(''),
      layout: window.__getTestModule('far-vision-unified')._layout,
      step: window.__state.stepIndex,
      focus: document.activeElement ? document.activeElement.tagName : '',
    }));
    // Focus lại một nút điều hướng rồi bấm Space: phải đảo chữ, không chạy "next".
    await page.focus('[data-action="next"]');
    const keysBeforeFocusedSpace = spaceAfterClick.keys;
    const stepBeforeFocusedSpace = spaceAfterClick.step;
    await page.keyboard.press(' ');
    await page.waitForTimeout(700);
    const focusedSpace = await page.evaluate(() => ({
      keys: window.__getTestModule('far-vision-unified')._currentKeys().join(''),
      step: window.__state.stepIndex,
    }));
    check('v2: Space sau khi bấm/focus nút toolbar vẫn đảo chữ, không kích lại nút',
      keysBeforeSpace !== spaceAfterClick.keys && spaceAfterClick.layout === 'single' && spaceAfterClick.step === 0 &&
      keysBeforeFocusedSpace !== focusedSpace.keys && focusedSpace.step === stepBeforeFocusedSpace,
      `click: ${keysBeforeSpace}→${spaceAfterClick.keys} (${spaceAfterClick.layout}, step ${spaceAfterClick.step}); ` +
      `focus next + Space: ${keysBeforeFocusedSpace}→${focusedSpace.keys}, step ${stepBeforeFocusedSpace}→${focusedSpace.step}`);

    // 6) Đợt A #2: bấm nền trống của vùng bảng chuyển dòng như click chữ (ETDRS).
    await vaSetLayout('row', 5);
    const beforeBlankClick = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      keys: window.__getTestModule('far-vision-unified')._currentKeys().join(''),
    }));
    const stageBlank = await page.evaluate(() => {
      const s = document.querySelector('[data-test="va-chart-stage"]').getBoundingClientRect();
      return { x: s.left + 8, y: s.top + 8 };
    });
    await page.mouse.click(stageBlank.x, stageBlank.y);
    await page.waitForTimeout(700);
    const afterBlankClick = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      keys: window.__getTestModule('far-vision-unified')._currentKeys().join(''),
    }));
    check('Đợt A #2: bấm nền trống vùng bảng Xa chuyển dòng (NEXT)',
      afterBlankClick.step === beforeBlankClick.step + 1,
      `step ${beforeBlankClick.step}→${afterBlankClick.step}, keys ${beforeBlankClick.keys}→${afterBlankClick.keys}`);

    // 7) Module Snellen riêng mở từ menu: 3 trang cố định, viewBox vừa khít
    // nội dung (không còn 1000px cứng), vạch xanh 20/20 ở trang 3.
    await vaSetLayout('single', 8);
    const beforeSnellenOpen = await page.evaluate(() => ({
      layout: window.__getTestModule('far-vision-unified')._layout,
      level: window.__getTestModule('far-vision-unified')._levelIndex,
    }));
    await openTest('far-vision-snellen');
    await page.waitForTimeout(500);
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-snellen');
      window.__state.stepIndex = 2;
      await m.render(2);
    });
    await page.waitForTimeout(500);
    const afterSnellenOpen = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-snellen');
      const svg = document.querySelector('.snellen-chart.va-chart-pyramid');
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      return {
        test: window.__state.currentTest,
        steps: m.steps.length,
        part: window.__state.stepIndex,
        width: parseFloat(svg?.getAttribute('width') || 'NaN'),
        stageW: stage?.clientWidth,
        blue: !!document.querySelector('.snellen-chart line[stroke="#1e88e5"]'),
        pyramidDom: !!svg,
        unifiedSingle: window.__getTestModule('far-vision-unified')._layout,
      };
    });
    check('v2: menu Snellen mở module riêng (3 trang cố định, viewBox vừa khít màn, vạch xanh 20/20), không dùng layout kim tự tháp của bảng hợp nhất',
      beforeSnellenOpen.layout === 'single' && afterSnellenOpen.test === 'far-vision-snellen' &&
      afterSnellenOpen.steps === 3 && afterSnellenOpen.part === 2 &&
      afterSnellenOpen.width > 0 && afterSnellenOpen.width <= afterSnellenOpen.stageW + 1 &&
      afterSnellenOpen.blue && afterSnellenOpen.pyramidDom &&
      afterSnellenOpen.unifiedSingle === 'single',
      `unified trước=${beforeSnellenOpen.layout}/hàng ${beforeSnellenOpen.level + 1}, ` +
      `Snellen=${afterSnellenOpen.test}/phần ${afterSnellenOpen.part + 1}/${afterSnellenOpen.steps} bước/` +
      `${afterSnellenOpen.width?.toFixed(1)}px ≤ stage ${afterSnellenOpen.stageW}px/blue=${afterSnellenOpen.blue}`);

    // ================================================================
    // Mouse control — hồi quy dcd9472: stage chặn mọi mousedown làm chết
    // chuột trái/phải/giữa trong UniversalInput trên bảng hợp nhất.
    // ================================================================
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);
    await openTest('far-vision-unified');
    await vaSetLayout('row', 4);

    const mouseSnapshot = () => page.evaluate(() => {
      const m = window.__getTestModule('far-vision-unified');
      return {
        step: window.__state.stepIndex,
        level: m._levelIndex,
        keys: m._currentKeys().join(''),
        logmar: (document.querySelector('[data-test="va-hud-logmar"]')?.textContent || '').trim(),
        layout: m._layout,
      };
    });

    // Dispatch mousedown thật vào phần tử bên trong ký tự → nổi qua stage
    // tới document để UniversalInput xử lý (trái/phải/giữa).
    const glyphMouse = (button) => page.evaluate((button) => {
      const glyph = document.querySelector('.va-chart-stage .va-optotype-glyph');
      if (!glyph) return { ok: false, reason: 'no glyph' };
      const target = glyph.querySelector('path, rect, circle, polygon, polyline, text') || glyph;
      target.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, view: window, button,
        buttons: button === 0 ? 1 : (button === 1 ? 4 : 2),
      }));
      return {
        ok: true, tag: target.tagName,
        glyphClass: glyph.getAttribute('class') || '',
        inStage: !!(target.closest && target.closest('.va-chart-stage')),
      };
    }, button);

    // (1) Chuột trái trên ký tự → NEXT.
    const mouseBeforeNext = await mouseSnapshot();
    const mouseLeft = await glyphMouse(0);
    await page.waitForTimeout(700);
    const mouseAfterNext = await mouseSnapshot();
    check('Mouse: chuột trái trên ký tự bảng Xa → NEXT (chuyển dòng tới)',
      mouseLeft.ok && mouseLeft.inStage && /va-optotype-glyph/.test(mouseLeft.glyphClass) &&
      mouseAfterNext.step === mouseBeforeNext.step + 1 && mouseAfterNext.layout === 'row',
      `${mouseLeft.tag}@${mouseLeft.glyphClass}, step ${mouseBeforeNext.step}→${mouseAfterNext.step}, layout=${mouseAfterNext.layout}`);

    // (2) Chuột phải trên ký tự → PREV.
    const mouseBeforePrev = await mouseSnapshot();
    const mouseRight = await glyphMouse(2);
    await page.waitForTimeout(700);
    const mouseAfterPrev = await mouseSnapshot();
    check('Mouse: chuột phải trên ký tự → PREV (lùi dòng)',
      mouseRight.ok && mouseAfterPrev.step === mouseBeforePrev.step - 1,
      `step ${mouseBeforePrev.step}→${mouseAfterPrev.step}`);

    // (3) Chuột trái trên nền trống của stage → KHÔNG chuyển dòng.
    const blankPoint = await page.evaluate(() => {
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      if (!stage) return null;
      const r = stage.getBoundingClientRect();
      const pts = [
        [r.left + 6, r.top + 6], [r.right - 6, r.top + 6],
        [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6],
        [r.left + r.width / 2, r.top + 3], [r.left + r.width / 2, r.bottom - 3],
      ];
      for (const [x, y] of pts) {
        const el = document.elementFromPoint(x, y);
        if (el && !(el.closest && el.closest('.va-optotype-glyph'))) {
          return { x, y, tag: el.tagName };
        }
      }
      return null;
    });
    const mouseBeforeBlank = await mouseSnapshot();
    if (blankPoint) {
      await page.mouse.click(blankPoint.x, blankPoint.y);
      await page.waitForTimeout(700);
    }
    const mouseAfterBlank = await mouseSnapshot();
    check('Đợt A #2: chuột trái trên nền trống stage Xa → chuyển dòng (NEXT)',
      !!blankPoint && mouseAfterBlank.step === mouseBeforeBlank.step + 1,
      blankPoint
        ? `target=${blankPoint.tag}, step ${mouseBeforeBlank.step}→${mouseAfterBlank.step}, keys ${mouseBeforeBlank.keys}→${mouseAfterBlank.keys}`
        : 'không tìm được điểm nền trống');

    // (4) Chuột giữa trên ký tự → SHUFFLE: đổi chữ, giữ LogMAR + dòng.
    const mouseBeforeShuffle = await mouseSnapshot();
    const mouseMiddle = await glyphMouse(1);
    await page.waitForTimeout(800);
    const mouseAfterShuffle = await mouseSnapshot();
    check('Mouse: chuột giữa trên ký tự → SHUFFLE (đổi chữ, giữ LogMAR + dòng)',
      mouseMiddle.ok && mouseAfterShuffle.keys !== mouseBeforeShuffle.keys &&
      mouseAfterShuffle.logmar === mouseBeforeShuffle.logmar &&
      mouseAfterShuffle.step === mouseBeforeShuffle.step &&
      mouseAfterShuffle.level === mouseBeforeShuffle.level,
      `keys ${mouseBeforeShuffle.keys}→${mouseAfterShuffle.keys}, LogMAR ${mouseBeforeShuffle.logmar}, step ${mouseBeforeShuffle.step}→${mouseAfterShuffle.step}`);

    // (5) Nút toolbar đổi kiểu hiển thị vẫn bấm được sau khi sửa chuột.
    const mouseBeforeToolbar = await mouseSnapshot();
    await page.click('[data-action="layout-single"]');
    await page.waitForTimeout(900);
    const mouseAfterToolbar = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-unified');
      return {
        layout: m._layout, level: m._levelIndex, steps: m.steps.length,
        singleDom: !!document.querySelector('.va-chart-single'),
      };
    });
    check('Mouse: nút toolbar đổi kiểu hiển thị vẫn bấm được (không bị chặn mousedown)',
      mouseAfterToolbar.layout === 'single' && mouseAfterToolbar.singleDom &&
      mouseAfterToolbar.steps === 14 && mouseAfterToolbar.level === mouseBeforeToolbar.level,
      `layout=${mouseAfterToolbar.layout}, singleDom=${mouseAfterToolbar.singleDom}, ` +
      `bước=${mouseAfterToolbar.steps}, level ${mouseBeforeToolbar.level}→${mouseAfterToolbar.level}`);

    // (6) 390×844: click chuột thật trên ký tự bảng Xa chuyển dòng + artifact.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    await vaSetLayout('row', 4);
    await page.waitForTimeout(400);
    const mobileGlyphPoint = await page.evaluate(() => {
      const glyph = document.querySelector('.va-chart-stage .va-optotype-glyph');
      if (!glyph) return null;
      const r = glyph.getBoundingClientRect();
      for (let iy = 1; iy <= 9; iy++) {
        for (let ix = 1; ix <= 9; ix++) {
          const x = r.left + (r.width * ix) / 10;
          const y = r.top + (r.height * iy) / 10;
          const el = document.elementFromPoint(x, y);
          if (el && el.closest && el.closest('.va-optotype-glyph') === glyph) return { x, y };
        }
      }
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const mobileStepBefore = await page.evaluate(() => window.__state.stepIndex);
    if (mobileGlyphPoint) {
      await page.mouse.click(mobileGlyphPoint.x, mobileGlyphPoint.y);
      await page.waitForTimeout(800);
    }
    const mobileStepAfter = await page.evaluate(() => window.__state.stepIndex);
    await page.screenshot({ path: path.join(ARTIFACTS, 'mouse-fix-390.png') });
    check('Mouse: 390×844 click chuột trái trên ký tự bảng Xa chuyển dòng + artifact mouse-fix-390.png',
      !!mobileGlyphPoint && mobileStepAfter === mobileStepBefore + 1 &&
      fs.existsSync(path.join(ARTIFACTS, 'mouse-fix-390.png')),
      `step ${mobileStepBefore}→${mobileStepAfter}, artifact=${fs.existsSync(path.join(ARTIFACTS, 'mouse-fix-390.png'))}`);

    // ================================================================
    // Đợt A #2 — Vùng bấm chuột VA xa/gần + Snellen gồm cả nền và optotypes
    // ================================================================
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);
    const findClickableStagePoint = async (stageSel, glyphSel) => page.evaluate(({ stageSel, glyphSel }) => {
      const stage = document.querySelector(stageSel);
      if (!stage) return null;
      const r = stage.getBoundingClientRect();
      const pts = [
        [r.left + 6, r.top + 6], [r.right - 6, r.top + 6],
        [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6],
        [r.left + r.width / 2, r.top + 3], [r.left + r.width / 2, r.bottom - 3],
      ];
      for (const [x, y] of pts) {
        const el = document.elementFromPoint(x, y);
        if (el && stage.contains(el) &&
            !(glyphSel && el.closest(glyphSel)) &&
            !el.closest('button, a, .va-chart-hud, .va-chart-toolbar')) {
          return { x, y, tag: el.tagName };
        }
      }
      return null;
    }, { stageSel, glyphSel });

    // VA Gần: click nền trống vùng bảng → NEXT.
    await openTest('near-vision-logmar');
    await page.waitForTimeout(400);
    await page.evaluate(async () => {
      const m = window.__getTestModule('near-vision-logmar');
      window.__state.stepIndex = 0;
      await m.render(0);
    });
    await page.waitForTimeout(500);
    const nearBlankBefore = await page.evaluate(() => window.__state.stepIndex);
    const nearBlankPt = await findClickableStagePoint('[data-test="va-chart-stage"]', '.va-optotype-glyph');
    if (nearBlankPt) {
      await page.mouse.click(nearBlankPt.x, nearBlankPt.y);
      await page.waitForTimeout(700);
    }
    const nearBlankAfter = await page.evaluate(() => window.__state.stepIndex);
    check('Đợt A #2: VA Gần — click nền trống vùng bảng chuyển dòng (NEXT)',
      !!nearBlankPt && nearBlankAfter === nearBlankBefore + 1,
      nearBlankPt
        ? `target=${nearBlankPt.tag}, step ${nearBlankBefore}→${nearBlankAfter}`
        : 'không tìm được điểm nền trống');

    // Snellen: click nền trống và click chữ đều chuyển phần như nhau.
    await openTest('far-vision-snellen');
    await page.waitForTimeout(400);
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-snellen');
      window.__state.stepIndex = 0;
      await m.render(0);
    });
    await page.waitForTimeout(500);
    const snBlankBefore = await page.evaluate(() => window.__state.stepIndex);
    const snBlankPt = await findClickableStagePoint('[data-test="va-chart-stage"]', '.va-optotype-glyph');
    if (snBlankPt) {
      await page.mouse.click(snBlankPt.x, snBlankPt.y);
      await page.waitForTimeout(700);
    }
    const snBlankAfter = await page.evaluate(() => window.__state.stepIndex);
    const snGlyphPt = await page.evaluate(() => {
      const glyph = document.querySelector('.va-chart-stage .va-optotype-glyph');
      if (!glyph) return null;
      const r = glyph.getBoundingClientRect();
      for (let iy = 1; iy <= 9; iy++) {
        for (let ix = 1; ix <= 9; ix++) {
          const x = r.left + (r.width * ix) / 10;
          const y = r.top + (r.height * iy) / 10;
          const el = document.elementFromPoint(x, y);
          if (el && el.closest && el.closest('.va-optotype-glyph') === glyph) return { x, y };
        }
      }
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    if (snGlyphPt) {
      await page.mouse.click(snGlyphPt.x, snGlyphPt.y);
      await page.waitForTimeout(700);
    }
    const snGlyphAfter = await page.evaluate(() => window.__state.stepIndex);
    check('Đợt A #2: Snellen — click nền trống và click chữ đều chuyển phần (NEXT)',
      !!snBlankPt && snBlankAfter === snBlankBefore + 1 &&
      !!snGlyphPt && snGlyphAfter === snBlankAfter + 1,
      `blank ${snBlankBefore}→${snBlankAfter}, glyph ${snBlankAfter}→${snGlyphAfter}, ` +
      `blankPt=${!!snBlankPt}, glyphPt=${!!snGlyphPt}`);

    // ================================================================
    // VA CHART v3 — PEDIG ATS/Flom, Phase 2, EMR, phím O, Auckland Gần
    // ================================================================
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);

    // (a) Bảng thủ công: 4 thanh crowding đúng PEDIG ATS / Flom.
    await openTest('far-vision-unified');
    await vaSetLayout('single', 9);
    const pediGeo = await page.evaluate(() => {
      const svg = document.querySelector('.va-chart-single');
      if (!svg) return { ok: false, reason: 'no svg' };
      const width = parseFloat(svg.getAttribute('width'));
      const px = width / 2.6;
      const bars = {};
      svg.querySelectorAll('.va-crowding-bar').forEach((r) => {
        bars[r.dataset.bar] = {
          x: parseFloat(r.getAttribute('x')), y: parseFloat(r.getAttribute('y')),
          w: parseFloat(r.getAttribute('width')), h: parseFloat(r.getAttribute('height')),
        };
      });
      const tr = svg.querySelector('.va-optotype-glyph')?.getAttribute('transform') || '';
      const m = tr.match(/translate\(([\d.]+),\s*([\d.]+)\)/);
      if (!m || Object.keys(bars).length !== 4) return { ok: false, width, bars };
      const cx = parseFloat(m[1]);
      const cy = parseFloat(m[2]);
      const near = (a, b) => Math.abs(a - b) < 0.6;
      return {
        ok: near(bars.left.w, px * 0.2) && near(bars.left.h, px * 1.0) &&
          near(bars.right.w, px * 0.2) && near(bars.right.h, px * 1.0) &&
          near(bars.top.w, px * 1.0) && near(bars.top.h, px * 0.2) &&
          near(bars.bottom.w, px * 1.0) && near(bars.bottom.h, px * 0.2) &&
          near(cx - (bars.left.x + bars.left.w), px * 0.5) &&
          near(bars.right.x - (cx + px), px * 0.5) &&
          near(cy - (bars.top.y + bars.top.h), px * 0.5) &&
          near(bars.bottom.y - (cy + px), px * 0.5) &&
          near(width, px * 2.6) && bars.left.w < bars.left.h && bars.top.w > bars.top.h,
        width, px, cx, cy, bars,
      };
    });
    check('v3: Crowding bars bảng thủ công đúng PEDIG (gap 0.5H, dày 0.2H, dài 1.0H, khung 2.6H, left/right dọc)',
      pediGeo.ok,
      `H=${pediGeo.px?.toFixed(1)}px, view=${pediGeo.width?.toFixed(1)}, left=${pediGeo.bars?.left?.w}×${pediGeo.bars?.left?.h}, top=${pediGeo.bars?.top?.w}×${pediGeo.bars?.top?.h}`);

    // (b) 3 module Auto: cùng bộ số PEDIG trên lưới 5×5, viewBox 12.
    const autoGeo = [];
    for (const id of ['far-vision-auto-distance-va', 'far-vision-auto-bcva-crowding', 'near-vision-auto-near-va']) {
      await openTest(id);
      autoGeo.push(await page.evaluate(async (tid) => {
        const m = window.__getTestModule(tid);
        m._startTest();
        const svg = document.querySelector('#display-board svg');
        if (!svg) return { id: tid, ok: false };
        const vb = svg.getAttribute('viewBox');
        const w = parseFloat(svg.getAttribute('width'));
        const rects = Array.from(svg.querySelectorAll('rect')).map((r) => ({
          x: parseFloat(r.getAttribute('x')), y: parseFloat(r.getAttribute('y')),
          w: parseFloat(r.getAttribute('width')), h: parseFloat(r.getAttribute('height')),
        }));
        const { getOptotypeSize } = await import(new URL('js/calibration.js', location.href).href);
        const cal = window.__calibrator || {};
        const calib = { distanceM: cal.distanceM, ppi: cal.ppi > 0 ? cal.ppi : 96 };
        const cc = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
        if (!isNaN(cc) && cc > 0) calib.ppi = cc * 25.4;
        const px = getOptotypeSize(m._currentLogmar, calib);
        const hit = (x, y, ww, hh) => rects.some((b) => b.x === x && b.y === y && b.w === ww && b.h === hh);
        return {
          id: tid, vb, w, px,
          ok: vb === '-3.5 -3.5 12 12' && rects.length === 4 &&
            hit(-3.5, 0, 1, 5) && hit(7.5, 0, 1, 5) &&
            hit(0, -3.5, 5, 1) && hit(0, 7.5, 5, 1) &&
            Math.abs(w - px * 12 / 5) < 0.5,
        };
      }, id));
      await page.waitForTimeout(150);
    }
    check('v3: 3 module Auto dùng lưới 5×5 + viewBox 12 (gap 0.5H, dày 0.2H, dài 1.0H), E giữ đúng pxSize',
      autoGeo.every((r) => r.ok),
      autoGeo.map((r) => `${r.id.split('-').pop()}:${r.ok}/${r.vb}/${r.w?.toFixed(1)}px`).join(' | '));

    // (c) Phase 2: chỉ chạy khi P1 ≥ 0.20; target không âm; cần đúng 3 lần tại đích.
    await openTest('far-vision-auto-bcva-crowding');
    const phase2 = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-auto-bcva-crowding');
      const fresh = () => ({ OD: { p1: null, p2: null }, OS: { p1: null, p2: null } });

      m._results = fresh();
      m._currentEye = 'OD'; m._phase = 1; m._state = 'test_od';
      m._logmarPhase1 = 0.15; m._logmarPhase2 = null;
      m._startPhase2();
      const low = {
        phase: m._phase, p2: m._results.OD.p2, crowd: m._results.OD.crowding,
        target: m._phase2Target, state: m._state,
      };

      m._results = fresh();
      m._currentEye = 'OD'; m._phase = 1; m._state = 'test_od';
      m._logmarPhase1 = 0.20; m._logmarPhase2 = null;
      m._startPhase2();
      const run = { phase: m._phase, target: m._phase2Target, current: m._currentLogmar };

      m._currentLogmar = 0;
      m._firstMistakeMade = false;
      m._consecutiveCorrect = 0;
      m._mistakesMap = {};
      m._phase2Positive = false;
      m._phase2Negative = false;
      m._state = 'test_od';
      m._handleResponse(true);
      const one = { positive: m._phase2Positive, consec: m._consecutiveCorrect, p2: m._logmarPhase2 };
      m._handleResponse(true);
      m._handleResponse(true);
      const three = {
        positive: m._phase2Positive, p2: m._logmarPhase2,
        crowd: m._results.OD.crowding, p1: m._results.OD.p1, state: m._state,
      };
      return { low, run, one, three };
    });
    check('v3: Phase 2 chỉ chạy khi P1 ≥ 0.20 (P1=0.15 dừng âm tính; P1=0.20 target 0.00, không treo)',
      phase2.low.phase === 1 && phase2.low.p2 === null && phase2.low.crowd === 'ÂM TÍNH' &&
      phase2.run.phase === 2 && phase2.run.target === 0 && phase2.run.current === 0.2,
      `P1=0.15→phase ${phase2.low.phase}/p2=${phase2.low.p2}/${phase2.low.crowd}; ` +
      `P1=0.20→phase ${phase2.run.phase}/target ${phase2.run.target}`);
    check('v3: Phase 2 cần đúng 3 lần tại mức đích mới chốt DƯƠNG TÍNH, nhãn "≤ target"',
      phase2.one.positive === false && phase2.one.consec === 1 && phase2.one.p2 === null &&
      phase2.three.positive === true && phase2.three.p2 === '≤ 0.00' &&
      phase2.three.crowd === 'DƯƠNG TÍNH' && phase2.three.state === 'prep_os',
      `1 đúng→positive=${phase2.one.positive}/consec=${phase2.one.consec}; ` +
      `3 đúng→${phase2.three.positive}/${phase2.three.p2}/${phase2.three.crowd}`);

    // (d) Nút Bắt đầu Auto BCVA phải qua màn hình nhắc che mắt OD.
    await page.evaluate(() => window.__getTestModule('far-vision-auto-bcva-crowding').render(0));
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const btn = document.getElementById('bcva-start-btn');
      if (btn) btn.click();
    });
    await page.waitForTimeout(300);
    const prepGate = await page.evaluate(() => ({
      state: window.__getTestModule('far-vision-auto-bcva-crowding')._state,
      hasPrep: !!document.getElementById('bcva-prep-start-btn'),
      text: (document.querySelector('.bcva-prep p')?.textContent || '').trim(),
    }));
    check('v3: nút Bắt đầu Auto BCVA qua màn hình che mắt OD (không vào test thẳng)',
      prepGate.state === 'prep_od' && prepGate.hasPrep && /che mắt/i.test(prepGate.text),
      `state=${prepGate.state}, prep=${prepGate.hasPrep}, text="${prepGate.text}"`);

    // (e) LEA/HOTV nhìn xa: gap chữ = 0.5H theo giao thức nhi khoa
    // (VA-CHARTS-DOCS mục 24, ghi đè chuẩn hoá 1.0H trước đây).
    const gapRow = async (opt) => {
      await openTest('far-vision-unified');
      return page.evaluate(async (k) => {
        const m = window.__getTestModule('far-vision-unified');
        document.querySelector(`[data-action="opt-${k}"]`).click();
        await new Promise((r) => setTimeout(r, 400));
        const b = document.querySelector('[data-action="layout-row"]');
        if (b && !b.disabled) b.click();
        window.__state.stepIndex = 9;
        await m.render(9);
        const row = document.querySelector('.va-chart-row');
        const svg = row?.querySelector('svg');
        return {
          opt: m._optotype, gap: parseFloat(row?.style.gap || 'NaN'),
          px: parseFloat(svg?.getAttribute('width') || 'NaN'),
          count: row?.querySelectorAll('svg').length || 0,
        };
      }, opt);
    };
    const leaGap = await gapRow('lea');
    const hotvGap = await gapRow('hotv');
    const gapRatio = (r) => r.gap / r.px;
    check('v3: khoảng cách chữ LEA/HOTV nhìn xa = 0.5H (crowding nhi khoa, docs mục 24)',
      leaGap.count > 1 && hotvGap.count > 1 &&
      Math.abs(gapRatio(leaGap) - 0.5) < 0.02 && Math.abs(gapRatio(hotvGap) - 0.5) < 0.02,
      `LEA ${leaGap.gap?.toFixed(1)}/${leaGap.px?.toFixed(1)}=${gapRatio(leaGap).toFixed(2)}H, ` +
      `HOTV ${hotvGap.gap?.toFixed(1)}/${hotvGap.px?.toFixed(1)}=${gapRatio(hotvGap).toFixed(2)}H`);

    // (f) Phím O đổi đủ 7 bộ ký tự ở Xa + Gần, giữ nguyên LogMAR.
    const cycleByKey = async (testId, step, count, startKey) => {
      await page.evaluate(() => document.querySelector('.cc-modal-close')?.click());
      await page.waitForTimeout(200);
      await openTest(testId);
      await page.evaluate(({ tid, key }) => {
        const opt = document.querySelector(`[data-action="opt-${key}"]`);
        if (opt) opt.click();
      }, { tid: testId, key: startKey });
      await page.waitForTimeout(350);
      await page.evaluate(({ tid, st }) => {
        window.__state.stepIndex = st;
        return window.__getTestModule(tid).render(st);
      }, { tid: testId, st: step });
      await page.waitForTimeout(350);
      const seq = [];
      for (let i = 0; i < count; i++) {
        await page.keyboard.press('o');
        await page.waitForTimeout(450);
        seq.push(await page.evaluate((tid) => {
          const m = window.__getTestModule(tid);
          return {
            opt: m._optotype, step: window.__state.stepIndex,
            hud: (document.querySelector('[data-test="va-hud-optotype"]')?.textContent || '').trim(),
          };
        }, testId));
      }
      const titles = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-action^="opt-"]')).map((b) => b.getAttribute('title') || ''));
      return { seq, titles };
    };
    const farCycle = await cycleByKey('far-vision-unified', 9, 6, 'numbers');
    const nearCycle = await cycleByKey('near-vision-logmar', 6, 7, 'sloan');
    const expectFar = ['lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland', 'numbers'];
    const expectNear = ['numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland', 'sloan'];
    check('v3: phím O đổi đủ 6 bộ bảng Xa + 7 bộ bảng Gần, giữ nguyên LogMAR, HUD cập nhật',
      JSON.stringify(farCycle.seq.map((r) => r.opt)) === JSON.stringify(expectFar) &&
      JSON.stringify(nearCycle.seq.map((r) => r.opt)) === JSON.stringify(expectNear) &&
      farCycle.seq.every((r) => r.step === 9 && r.hud) &&
      nearCycle.seq.every((r) => r.step === 6 && r.hud) &&
      farCycle.titles.length === 6 && nearCycle.titles.length === 7 &&
      farCycle.titles.every((t) => /\(O\)/.test(t)),
      `Xa=${farCycle.seq.map((r) => `${r.opt}@${r.step}`).join(',')}, ` +
      `Gần=${nearCycle.seq.map((r) => `${r.opt}@${r.step}`).join(',')}`);

    // Auckland phải có trong bảng Gần (loader stroke-only như bảng Xa).
    await page.evaluate(() => document.querySelector('[data-action="opt-auckland"]').click());
    await page.waitForTimeout(700);
    const nearAuckland = await page.evaluate(() => {
      const m = window.__getTestModule('near-vision-logmar');
      return {
        opt: m._optotype,
        paths: document.querySelectorAll('.va-chart-stage svg path').length,
        step: window.__state.stepIndex,
      };
    });
    check('v3: Auckland có trong bảng Gần (đủ 7 bộ), giữ nguyên mức LogMAR',
      nearAuckland.opt === 'auckland' && nearAuckland.paths > 0 && nearAuckland.step === 6,
      `opt=${nearAuckland.opt}, paths=${nearAuckland.paths}, step=${nearAuckland.step}`);

    // (g) EMR: Auto BCVA (Crowding Eval) đọc được Phase 1 + Crowding.
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      document.dispatchEvent(new CustomEvent('visionTestCompleted', {
        detail: {
          test_type: 'Auto BCVA (Crowding Eval)',
          is_manual_entry: false,
          clinical_metrics: {
            'OD (Mắt phải)': 'Phase 1: [0.30] LogMAR | Phase 2: [≤ 0.10] LogMAR | Crowding: DƯƠNG TÍNH',
            'OS (Mắt trái)': 'Phase 1: [0.50] LogMAR | Phase 2: N/A | Crowding: N/A',
          },
        },
        bubbles: true,
      }));
    });
    await page.waitForTimeout(800);
    const emrBcva = await page.evaluate(() => {
      const sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
      const entry = sessions.find((s) => s && s.patientId === 'SMOKE_LOCAL');
      const recs = (entry && Array.isArray(entry.therapy_records) ? entry.therapy_records : [])
        .filter((r) => r && r.test_id === 'far-vision-auto-bcva-crowding');
      const rec = recs[recs.length - 1];
      const interp = window.examSessionManager.getClinicalInterpretation({
        test_type: 'Auto BCVA (Crowding Eval)',
        clinical_metrics: {
          'OD (Mắt phải)': 'Phase 1: [0.30] LogMAR | Phase 2: [≤ 0.10] LogMAR | Crowding: DƯƠNG TÍNH',
          'OS (Mắt trái)': 'Phase 1: [0.50] LogMAR | Phase 2: N/A | Crowding: N/A',
        },
      });
      return {
        has: !!rec,
        od: rec?.metrics?.customData?.['OD (Mắt phải)'],
        os: rec?.metrics?.customData?.['OS (Mắt trái)'],
        interp,
      };
    });
    check('v3: EMR Auto BCVA đọc Phase 1 + Crowding (Dashboard có số, nhận định không "—")',
      emrBcva.has && emrBcva.od === 0.3 && emrBcva.os === 0.5 &&
      emrBcva.interp && emrBcva.interp !== '—' && /DƯƠNG TÍNH|Crowding \+/.test(emrBcva.interp),
      `has=${emrBcva.has}, OD=${emrBcva.od}, OS=${emrBcva.os}, interp="${emrBcva.interp}"`);

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);

    // ================================================================
    // VA CHART v4 — Docs Neon
    // Các mục LỆCH đã duyệt: #12 số Gần, #28 bảo toàn kích thước,
    // #22 _fitCount, #13 LEA outline, #9 Sloan stroke, #19 Auckland TAO,
    // #21 perRow LEA/HOTV, #24 gap ISO/0.5H, #26 pyramid, #29 near full,
    // #6 nhãn Snellen chuẩn. Đo số thực từ DOM/SVG.
    // ================================================================
    const v4SetChart = async (testId, opt, layout, step) => {
      await openTest(testId);
      await page.evaluate(async ({ testId, opt, layout, step }) => {
        const m = window.__getTestModule(testId);
        m._optotype = opt;
        m._layout = layout;
        m._syncLayoutSteps();
        m._generateRows();
        window.__state.stepIndex = step;
        await m.render(step);
      }, { testId, opt, layout, step });
      await page.waitForTimeout(650);
    };

    // #12 — Số Gần: 10 chữ số cao thực 100% khung, nét 100/500 = 1/5.
    await v4SetChart('near-vision-logmar', 'numbers', 'row', 5);
    const v4Numbers = await page.evaluate(async () => {
      const mod = await import(new URL('modules/optotype_paths.js', location.href).href);
      const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      host.setAttribute('viewBox', '0 0 500 500');
      host.style.cssText = 'position:absolute;left:-10000px;top:0;width:500px;height:500px';
      document.body.appendChild(host);
      const shapes = {};
      for (const [key, inner] of Object.entries(mod.NUMBER_PATHS)) {
        host.innerHTML = inner;
        const el = host.firstElementChild;
        const b = el.getBBox();
        const sw = parseFloat(el.getAttribute('stroke-width')) || 0;
        shapes[key] = {
          h: b.height + sw, sw, fill: el.getAttribute('fill'),
          top: b.y - sw / 2, bottom: b.y + b.height + sw / 2,
          left: b.x - sw / 2, right: b.x + b.width + sw / 2,
        };
      }
      host.remove();
      const row = document.querySelector('.va-chart-row');
      return { shapes, count: row ? row.querySelectorAll('svg').length : 0 };
    });
    const v4NumVals = Object.values(v4Numbers.shapes);
    check('v4 #12 Số Gần: 10 chữ số cao thực 500/500 = 100% khung, nét 100/500 = 1/5, không tràn viewBox, đủ 5 chữ/hàng',
      v4Numbers.count === 5 && v4NumVals.length === 10 && v4NumVals.every((d) =>
        Math.abs(d.h - 500) < 0.6 && Math.abs(d.sw - 100) < 0.01 && d.fill === 'none' &&
        d.top >= -0.01 && d.bottom <= 500.01 && d.left >= -0.01 && d.right <= 500.01),
      `count=${v4Numbers.count}, heights=${v4NumVals.map((d) => d.h.toFixed(1)).join('/')}, sw=${v4NumVals[0]?.sw}`);

    // #13 — LEA: 4 hình circle/square/house/apple, outline, cao thực 5.0.
    const v4Lea = await page.evaluate(async () => {
      const mod = await import(new URL('modules/optotype_paths.js', location.href).href);
      const keys = Object.keys(mod.LEA);
      const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      host.setAttribute('viewBox', '0 0 5 5');
      host.style.cssText = 'position:absolute;left:-10000px;top:0;width:500px;height:500px';
      document.body.appendChild(host);
      const shapes = {};
      for (const [key, inner] of Object.entries(mod.LEA)) {
        host.innerHTML = inner;
        const el = host.firstElementChild;
        const b = el.getBBox();
        const sw = parseFloat(el.getAttribute('stroke-width')) || 0;
        shapes[key] = {
          h: b.height + sw, w: b.width + sw, sw,
          fill: el.getAttribute('fill'),
          top: b.y - sw / 2, bottom: b.y + b.height + sw / 2,
        };
      }
      host.remove();
      return { keys, shapes };
    });
    const v4LeaVals = Object.values(v4Lea.shapes);
    check('v4 #13 LEA: đúng circle/square/house/apple (bỏ heart), outline fill=none, nét 0.7/5, cao thực 5.0 bằng nhau',
      JSON.stringify(v4Lea.keys) === JSON.stringify(['circle', 'square', 'house', 'apple']) &&
      v4LeaVals.length === 4 && v4LeaVals.every((s) =>
        s.fill === 'none' && Math.abs(s.sw - 0.7) < 0.001 &&
        Math.abs(s.h - 5) < 0.01 && Math.abs(s.top) < 0.01 && Math.abs(s.bottom - 5) < 0.01),
      `keys=${v4Lea.keys.join(',')}, h=${v4LeaVals.map((s) => s.h.toFixed(3)).join('/')}, sw=${v4LeaVals[0]?.sw}`);
    await v4SetChart('far-vision-unified', 'lea', 'row', 10);
    const v4LeaFar = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('.va-chart-row .va-optotype-glyph > *'));
      return {
        count: document.querySelectorAll('.va-chart-row .va-optotype-glyph').length,
        allOutline: els.length > 0 && els.every((e) => e.getAttribute('fill') === 'none' && parseFloat(e.getAttribute('stroke-width')) > 0),
      };
    });
    await v4SetChart('near-vision-logmar', 'lea', 'full', 10);
    const v4LeaNear = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('.va-chart-full .va-optotype-glyph > *'));
      const rows = Array.from(document.querySelectorAll('.va-near-row'));
      return {
        count: els.length,
        allOutline: els.length > 0 && els.every((e) => e.getAttribute('fill') === 'none' && parseFloat(e.getAttribute('stroke-width')) > 0),
        perRow: rows[0] ? rows[0].querySelectorAll('.va-optotype-glyph').length : 0,
      };
    });
    check('v4 #13 LEA render đúng cả Xa lẫn Gần: outline, không fill đặc, 5 hình/hàng',
      v4LeaFar.count === 5 && v4LeaFar.allOutline && v4LeaNear.allOutline && v4LeaNear.perRow === 5,
      `Xa=${v4LeaFar.count} outline=${v4LeaFar.allOutline}, Gần=${v4LeaNear.count} rows=${v4LeaNear.perRow}`);

    // #21 — LEA/HOTV 5 ký tự/hàng (0.02 LogMAR/ký tự).
    await v4SetChart('far-vision-unified', 'lea', 'row', 10);
    const v4LeaCount = await page.evaluate(() => {
      const row = document.querySelector('.va-chart-row');
      return { n: row ? row.querySelectorAll('svg').length : 0, data: row?.dataset.count };
    });
    await v4SetChart('far-vision-unified', 'hotv', 'row', 10);
    const v4HotvCount = await page.evaluate(() => {
      const row = document.querySelector('.va-chart-row');
      return { n: row ? row.querySelectorAll('svg').length : 0, data: row?.dataset.count };
    });
    check('v4 #21 LEA + HOTV: perRow 5 (không còn 4), data-count=5',
      v4LeaCount.n === 5 && v4LeaCount.data === '5' && v4HotvCount.n === 5 && v4HotvCount.data === '5',
      `LEA=${v4LeaCount.n}/${v4LeaCount.data}, HOTV=${v4HotvCount.n}/${v4HotvCount.data}`);

    // #6 — Nhãn Snellen theo bảng mẫu số chuẩn (HUD của bảng Xa 6 bộ).
    await v4SetChart('far-vision-unified', 'numbers', 'row', 1);
    const v4Snellen = [];
    for (const [step, expected] of [[1, '20/160'], [2, '20/125'], [10, '20/20'], [12, '20/12.5']]) {
      v4Snellen.push(await page.evaluate(async ({ step, expected }) => {
        const m = window.__getTestModule('far-vision-unified');
        window.__state.stepIndex = step;
        await m.render(step);
        return { expected, text: (document.querySelector('[data-test="va-hud-snellen"]')?.textContent || '').trim() };
      }, { step, expected }));
    }
    check('v4 #6 Nhãn Snellen dùng mẫu số chuẩn (0.9→20/160, 0.8→20/125, 0.0→20/20, -0.2→20/12.5)',
      v4Snellen.every((r) => r.text === r.expected),
      v4Snellen.map((r) => `${r.expected}:${r.text}`).join(' | '));

    // #19 — Auckland: hiệu chỉnh TAO 7.6' (khung 1.52× Sloan), không dùng 41.14=5'.
    // Bảng Xa hợp nhất không còn Sloan → lấy cỡ Sloan chuẩn trực tiếp từ
    // calibration (cùng getOptotypeSize) làm mốc so sánh.
    const v4SloanPx = await page.evaluate(async () => {
      const mod = await import(new URL('js/calibration.js', location.href).href);
      const cal = window.__calibrator;
      return mod.getOptotypeSize(0.0, cal && cal.ppi > 0 ? { distanceM: cal.distanceM, ppi: cal.ppi } : null);
    });
    await v4SetChart('far-vision-unified', 'auckland', 'row', 10);
    const v4TaoGeo = await page.evaluate(() => {
      const svg = document.querySelector('.va-chart-row svg');
      const path = svg?.querySelector('path');
      return {
        px: parseFloat(svg?.getAttribute('height') || 'NaN'),
        width: parseFloat(svg?.getAttribute('width') || 'NaN'),
        vb: (svg?.getAttribute('viewBox') || '').split(/\s+/).map(Number),
        stroke: parseFloat(path?.getAttribute('stroke-width') || 'NaN'),
        paths: document.querySelectorAll('.va-chart-row .va-optotype-glyph').length,
      };
    });
    const v4TaoRatio = v4TaoGeo.px / v4SloanPx;
    const v4TaoStrokeRatio = v4TaoGeo.stroke / v4TaoGeo.vb[3];
    check('v4 #19 Auckland hiệu chỉnh TAO: khung 7.6′ = 1.52× Sloan (không gắn thô 41.14=5′), stroke 1/8.2',
      v4TaoGeo.paths === 5 && Math.abs(v4TaoRatio - 1.52) < 0.01 &&
      Math.abs(v4TaoStrokeRatio - 1 / 8.2) < 0.002,
      `ratio=${v4TaoRatio.toFixed(3)} (Sloan=${v4SloanPx.toFixed(1)}px, TAO=${v4TaoGeo.px.toFixed(1)}px), stroke/vb=${v4TaoStrokeRatio.toFixed(4)}`);

    // #24 — Landolt C theo ISO 8596 (1.0/1.5/2.0/3.0 D), LEA/HOTV 0.5H.
    await v4SetChart('near-vision-logmar', 'landolt-c', 'row', 0);
    const v4Iso = [];
    for (const [step, expected] of [[0, 1.0], [5, 1.5], [10, 2.0], [12, 3.0]]) {
      v4Iso.push(await page.evaluate(async ({ step, expected }) => {
        const m = window.__getTestModule('near-vision-logmar');
        window.__state.stepIndex = step;
        await m.render(step);
        const row = document.querySelector('.va-chart-row');
        const px = parseFloat(row?.querySelector('svg')?.getAttribute('width') || 'NaN');
        const gap = parseFloat(row?.style.gap || 'NaN');
        return { step, expected, ratio: gap / px, px, gap };
      }, { step, expected }));
    }
    const v4IsoOk = v4Iso.every((r) => Math.abs(r.ratio - r.expected) < 0.02);
    await v4SetChart('near-vision-logmar', 'lea', 'row', 10);
    const v4LeaGapNear = await page.evaluate(() => {
      const row = document.querySelector('.va-chart-row');
      const px = parseFloat(row?.querySelector('svg')?.getAttribute('width') || 'NaN');
      return { ratio: parseFloat(row?.style.gap || 'NaN') / px };
    });
    await v4SetChart('far-vision-unified', 'hotv', 'row', 10);
    const v4HotvGapFar = await page.evaluate(() => {
      const row = document.querySelector('.va-chart-row');
      const px = parseFloat(row?.querySelector('svg')?.getAttribute('width') || 'NaN');
      return { ratio: parseFloat(row?.style.gap || 'NaN') / px };
    });
    check('v4 #24 Gap: Landolt C theo ISO 8596 (1.0→1.0D, 0.5→1.5D, 0.0→2.0D, -0.2→3.0D), LEA/HOTV 0.5H',
      v4IsoOk && Math.abs(v4LeaGapNear.ratio - 0.5) < 0.02 && Math.abs(v4HotvGapFar.ratio - 0.5) < 0.02,
      `Landolt=${v4Iso.map((r) => `${r.step}:${r.ratio.toFixed(2)}`).join('/')}, LEA Gần=${v4LeaGapNear.ratio.toFixed(2)}H, HOTV Xa=${v4HotvGapFar.ratio.toFixed(2)}H`);

    // #26 — Pyramid (module Snellen riêng): khoảng dọc 1.0H của hàng nhỏ hơn.
    // Trang 3 (20/32 → 20/10) có 6 hàng nên đo được đủ 5 khoảng.
    await openSnellenPart(2);
    const v4Pyramid = await page.evaluate(() => {
      const glyphs = Array.from(document.querySelectorAll('.snellen-chart .va-optotype-glyph'))
        .map((g) => g.getBoundingClientRect());
      const rows = [];
      glyphs.forEach((r) => {
        let row = rows.find((x) => Math.abs(x.top - r.top) < 1.5);
        if (!row) { row = { top: r.top, bottom: r.bottom, height: r.height }; rows.push(row); }
        else { row.bottom = Math.max(row.bottom, r.bottom); row.height = Math.max(row.height, r.height); }
      });
      rows.sort((a, b) => a.top - b.top);
      const gaps = [];
      for (let i = 0; i < rows.length - 1; i++) {
        gaps.push({ gap: rows[i + 1].top - rows[i].bottom, nextH: rows[i + 1].height });
      }
      return { rows: rows.length, gaps };
    });
    check('v4 #26 Pyramid (Snellen riêng): khoảng dọc giữa các hàng = 1.0H của hàng nhỏ hơn bên dưới (không còn 0.5H)',
      v4Pyramid.rows >= 5 && v4Pyramid.gaps.length >= 4 &&
      v4Pyramid.gaps.every((g) => g.gap > 0 && Math.abs(g.gap - g.nextH) < 1.5),
      v4Pyramid.gaps.map((g) => `${g.gap.toFixed(1)}/${g.nextH.toFixed(1)}`).join(' | '));

    // #29 — Near full: khung cách mép chữ ≥0.5H, không làm mờ hàng khác, nhãn không chồng.
    await v4SetChart('near-vision-logmar', 'sloan', 'full', 10);
    const v4NearFull = await page.evaluate(() => {
      const hi = document.querySelector('[data-test="va-near-highlight"]');
      const rows = Array.from(document.querySelectorAll('.va-near-row'));
      const hiRow = rows.find((r) => r.dataset.rowIndex === hi?.dataset.row);
      const glyphRects = hiRow ? Array.from(hiRow.querySelectorAll('.va-optotype-glyph')).map((g) => g.getBoundingClientRect()) : [];
      const hb = hi ? hi.getBoundingClientRect() : null;
      const h = glyphRects.length ? glyphRects[0].height : NaN;
      const pads = hb && glyphRects.length ? {
        left: Math.min(...glyphRects.map((g) => g.left)) - hb.left,
        right: hb.right - Math.max(...glyphRects.map((g) => g.right)),
        top: Math.min(...glyphRects.map((g) => g.top)) - hb.top,
        bottom: hb.bottom - Math.max(...glyphRects.map((g) => g.bottom)),
      } : null;
      const labels = Array.from(document.querySelectorAll('.va-near-label')).map((t) => {
        const r = t.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, fs: parseFloat(t.getAttribute('font-size')), text: t.textContent };
      });
      labels.sort((a, b) => a.top - b.top);
      const labelsOverlap = labels.some((l, i) => i > 0 && labels[i - 1].bottom > l.top + 0.5);
      return {
        h,
        pads,
        isHighlightedRow: hiRow?.dataset.rowIndex,
        dimmed: rows.some((r) => {
          const v = r.getAttribute('opacity');
          return v !== null && parseFloat(v) < 0.99;
        }),
        labelCount: labels.length,
        labelsOverlap,
        distinctFontSizes: [...new Set(labels.map((l) => l.fs.toFixed(2)))].length,
      };
    });
    check('v4 #29 Near full: khung cách mép chữ ≥0.5H, không dim hàng khác, nhãn LogMAR không chồng',
      v4NearFull.isHighlightedRow === '10' &&
      v4NearFull.pads && v4NearFull.pads.left >= v4NearFull.h * 0.45 &&
      v4NearFull.pads.right >= v4NearFull.h * 0.45 &&
      v4NearFull.pads.top >= v4NearFull.h * 0.45 &&
      v4NearFull.pads.bottom >= v4NearFull.h * 0.45 &&
      v4NearFull.dimmed === false && v4NearFull.labelCount < 13 && v4NearFull.labelsOverlap === false &&
      v4NearFull.distinctFontSizes > 1,
      `H=${v4NearFull.h?.toFixed(1)}, pad L/R/T/B=${Object.values(v4NearFull.pads || {}).map((v) => v.toFixed(1)).join('/')}, ` +
      `dim=${v4NearFull.dimmed}, labels=${v4NearFull.labelCount}, overlap=${v4NearFull.labelsOverlap}, fontSizes=${v4NearFull.distinctFontSizes}`);

    // #9 — Sloan Gần: N/V/Z round join/cap, không bị cắt ở viewBox 5×5.
    const v4SloanGeo = await page.evaluate(async () => {
      const mod = await import(new URL('modules/optotype_paths.js', location.href).href);
      const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      host.setAttribute('viewBox', '0 0 5 5');
      host.style.cssText = 'position:absolute;left:-10000px;top:0;width:500px;height:500px';
      document.body.appendChild(host);
      const out = {};
      for (const key of ['N', 'V', 'Z']) {
        host.innerHTML = mod.SLOAN[key];
        const p = host.firstElementChild;
        const b = p.getBBox();
        const sw = parseFloat(p.getAttribute('stroke-width'));
        out[key] = {
          sw,
          cap: p.getAttribute('stroke-linecap'),
          join: p.getAttribute('stroke-linejoin'),
          top: b.y - sw / 2, bottom: b.y + b.height + sw / 2,
          left: b.x - sw / 2, right: b.x + b.width + sw / 2,
        };
      }
      host.remove();
      return out;
    });
    check('v4 #9 Sloan Gần: N/V/Z round cap+join, nét 1/5, đỉnh không bị cắt ngoài viewBox 0..5',
      Object.values(v4SloanGeo).every((g) =>
        g.sw === 1 && g.cap === 'round' && g.join === 'round' &&
        g.top >= -0.001 && g.bottom <= 5.001 && g.left >= -0.001 && g.right <= 5.001),
      Object.entries(v4SloanGeo).map(([k, g]) =>
        `${k}:${g.left.toFixed(2)}..${g.right.toFixed(2)}/${g.top.toFixed(2)}..${g.bottom.toFixed(2)}`).join(' | '));

    // #28 — 1600: chart Xa vừa thì KHÔNG cảnh báo; 390: Snellen vừa khít màn,
    // không cuộn ngang và giữ đúng px hiệu chuẩn (Mục 6).
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);
    await v4SetChart('far-vision-unified', 'numbers', 'row', 10);
    const v4Wide = await page.evaluate(() => {
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return { hidden: warn?.hidden, text: warn?.textContent || '' };
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await openSnellenPart(0);
    const v4NarrowPyramid = await page.evaluate(() => {
      const svg = document.querySelector('.va-chart-pyramid');
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        attrW: parseFloat(svg?.getAttribute('width') || 'NaN'),
        rectW: svg?.getBoundingClientRect().width,
        warnHidden: warn?.hidden,
        text: warn?.textContent || '',
        stageW: stage?.clientWidth,
        stageScrollW: stage?.scrollWidth,
      };
    });
    check('v4 #28 Bảo toàn kích thước: không co SVG (attr = rect), không cuộn ngang ở 390, cảnh báo chỉ khi màn hẹp',
      v4Wide.hidden === true &&
      Math.abs(v4NarrowPyramid.attrW - v4NarrowPyramid.rectW) < 0.5 &&
      v4NarrowPyramid.attrW <= v4NarrowPyramid.stageW + 1 &&
      v4NarrowPyramid.stageScrollW <= v4NarrowPyramid.stageW &&
      (v4NarrowPyramid.warnHidden === true || /màn hẹp/i.test(v4NarrowPyramid.text)),
      `wideHidden=${v4Wide.hidden}, attr=${v4NarrowPyramid.attrW?.toFixed(1)}=rect=${v4NarrowPyramid.rectW?.toFixed(1)}, ` +
      `stage=${v4NarrowPyramid.stageW}, scrollW=${v4NarrowPyramid.stageScrollW}, warn=${v4NarrowPyramid.warnHidden}/${v4NarrowPyramid.text.slice(0, 80)}`);

    // #22 — _fitCount (Mục 7): màn hẹp tự rút số ký tự theo bề rộng THỰC của
    // glyph + cảnh báo pill; kích thước góc hiệu chuẩn không đổi. Dùng bộ Số
    // vuông (gap 1.0H) và PPI 96 đúng bảng tham chiếu của plan.
    const prevPpi = await page.evaluate(() => window.__calibrator.ppi);
    await page.evaluate(() => { window.__calibrator.ppi = 96; window.__calibrator.distanceM = 4; });
    const setVa = async (opt, layout, step) => {
      await page.evaluate(async ({ opt, layout, step }) => {
        const m = window.__getTestModule('far-vision-unified');
        m._optotype = opt;
        m._layout = layout;
        m._syncLayoutSteps();
        m._generateRows();
        window.__state.stepIndex = step;
        await m.render(step);
      }, { opt, layout, step });
      await page.waitForTimeout(500);
    };
    const readRowFit = () => page.evaluate(() => {
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      const row = document.querySelector('.va-chart-row');
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      const svg = row?.querySelector('svg');
      const rects = row ? Array.from(row.children).map((el) => el.getBoundingClientRect()) : [];
      const stageCs = stage ? getComputedStyle(stage) : null;
      const availW = stage
        ? stage.clientWidth - (parseFloat(stageCs.paddingLeft) || 0) - (parseFloat(stageCs.paddingRight) || 0)
        : 0;
      const m = window.__getTestModule('far-vision-unified');
      const lm = m.steps[window.__state.stepIndex];
      return {
        n: row ? row.querySelectorAll('svg').length : 0,
        dataCount: row?.dataset.count,
        chartW: rects.length ? Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left)) : 0,
        availW,
        scrollW: stage?.scrollWidth,
        stageW: stage?.clientWidth,
        svgH: svg ? parseFloat(svg.getAttribute('height')) : NaN,
        expectH: m._pxSize(lm),
        warnHidden: warn?.hidden,
        warnText: warn?.textContent || '',
        warnClass: warn?.className || '',
      };
    });
    const fit390_10 = await (async () => { await setVa('numbers', 'row', 0); return readRowFit(); })();
    const fit390_05 = await (async () => { await setVa('numbers', 'row', 5); return readRowFit(); })();
    const fit390_02 = await (async () => { await setVa('numbers', 'row', 8); return readRowFit(); })();
    check('BƯỚC 3 Mục 7 (390): LogMAR 1.0 → n=1 + cảnh báo "không có crowding bars"; 0.5 → n=3; 0.2 → n=5 không cảnh báo',
      fit390_10.n === 1 && fit390_10.dataCount === '1' &&
      fit390_10.warnHidden === false && /không có crowding bars/i.test(fit390_10.warnText) &&
      /vt-hud__warning/.test(fit390_10.warnClass) &&
      fit390_05.n === 3 && fit390_05.dataCount === '3' &&
      fit390_05.warnHidden === false && /3\/5/.test(fit390_05.warnText) &&
      fit390_02.n === 5 && fit390_02.dataCount === '5' && fit390_02.warnHidden === true,
      `1.0: n=${fit390_10.n}/${fit390_10.dataCount} warn="${fit390_10.warnText.slice(0, 60)}"; ` +
      `0.5: n=${fit390_05.n}/${fit390_05.dataCount} warn="${fit390_05.warnText.slice(0, 50)}"; ` +
      `0.2: n=${fit390_02.n}/${fit390_02.dataCount} warnHidden=${fit390_02.warnHidden}`);
    check('BƯỚC 3 Mục 7: hàng ROW luôn vừa availW (không tràn ngang) và chiều cao <svg> = đúng cỡ góc hiệu chuẩn (không co)',
      [fit390_10, fit390_05, fit390_02].every((r) =>
        r.chartW <= r.availW + 1 && r.scrollW <= r.stageW &&
        Math.abs(r.svgH - r.expectH) < 0.6),
      [fit390_10, fit390_05, fit390_02].map((r) =>
        `n=${r.n}: chart=${r.chartW.toFixed(1)}≤${r.availW.toFixed(1)}, h=${r.svgH?.toFixed(2)}=${r.expectH?.toFixed(2)}`).join(' | '));

    // 1920×1080: hàng LogMAR 1.0 cần 5 chữ × 219.9 + 4 khoảng × 219.9
    // (gap 1.0H) = 1979px > availW 1896px → n=5 là KHÔNG THỂ, nên code rút
    // còn n=4 + pill cảnh báo (không cuộn ngang, không thu nhỏ chữ) là ĐÚNG.
    // LogMAR 0.9 trở xuống vừa đủ 5 chữ (0.9: 9 × 174.6 = 1572 ≤ 1896).
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(700);
    await page.evaluate((p) => { window.__calibrator.ppi = p; window.__calibrator.distanceM = 4; }, prevPpi);
    await setVa('numbers', 'row', 0);
    const fit1920_10 = await readRowFit();
    await setVa('numbers', 'row', 1);
    const fit1920_09 = await readRowFit();
    await setVa('numbers', 'row', 5);
    const fit1920_05 = await readRowFit();
    await setVa('numbers', 'row', 8);
    const fit1920_02 = await readRowFit();
    const fit1920Ok = (r) => r.chartW <= r.availW + 1 && r.scrollW <= r.stageW &&
      Math.abs(r.svgH - r.expectH) < 0.6;
    check('BƯỚC 3 Mục 7 (1920): LogMAR 1.0 → n=4 + pill cảnh báo rút chữ (5 chữ cần 1979px > 1896px); 0.9 trở xuống → đủ 5 ký tự, không cảnh báo; chiều cao giữ chuẩn hiệu chuẩn',
      fit1920_10.n === 4 && fit1920_10.dataCount === '4' &&
      fit1920_10.warnHidden === false && /4\/5/.test(fit1920_10.warnText) &&
      fit1920Ok(fit1920_10) &&
      [fit1920_09, fit1920_05, fit1920_02].every((r) =>
        r.n === 5 && r.dataCount === '5' && r.warnHidden === true && fit1920Ok(r)),
      `1.0: n=${fit1920_10.n}/${fit1920_10.dataCount}/warn=${fit1920_10.warnHidden}/"${fit1920_10.warnText.slice(0, 44)}"/chart=${fit1920_10.chartW.toFixed(0)}≤${fit1920_10.availW.toFixed(0)}/h=${fit1920_10.svgH?.toFixed(1)} | ` +
      [fit1920_09, fit1920_05, fit1920_02].map((r) =>
        `n=${r.n}/warn=${r.warnHidden}/chart=${r.chartW.toFixed(0)}≤${r.availW.toFixed(0)}/h=${r.svgH?.toFixed(1)}`).join(' | '));

    // Artifact bắt buộc: bảng LEA mới ở 390×844 (Xa + Gần).
    await v4SetChart('far-vision-unified', 'lea', 'row', 10);
    await page.waitForTimeout(400);
    const v4FarShot = path.join(ARTIFACTS, 'lea-new-far-390.png');
    await page.screenshot({ path: v4FarShot });
    await v4SetChart('near-vision-logmar', 'lea', 'full', 10);
    await page.waitForTimeout(400);
    const v4NearShot = path.join(ARTIFACTS, 'lea-new-near-390.png');
    await page.screenshot({ path: v4NearShot });
    check('v4 LEA 390×844: chụp được bảng LEA mới Xa + Gần (lea-new-far-390.png, lea-new-near-390.png)',
      fs.existsSync(v4FarShot) && fs.existsSync(v4NearShot) && fs.statSync(v4FarShot).size > 1000 && fs.statSync(v4NearShot).size > 1000,
      `far=${fs.existsSync(v4FarShot)}, near=${fs.existsSync(v4NearShot)}`);

    // #19 lỗi asset Auckland: trang mới, chặn tải Auckland → phải hiện lỗi, không LEA.circle.
    const v4ErrPage = await context.newPage();
    await v4ErrPage.setViewportSize({ width: 1200, height: 800 });
    await v4ErrPage.route('**/generated/drthe_optotype/Auckland/**', (r) => r.abort());
    v4ErrPage.on('pageerror', () => {});
    const v4DismissGateJS = () => v4ErrPage.evaluate(() => {
      // Click bằng JS: overlay có thể chặn pointer của Playwright click.
      Array.from(document.querySelectorAll('.global-dialog-cancel'))
        .filter((b) => b.offsetParent !== null)
        .forEach((b) => b.click());
    });
    await v4ErrPage.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // [FLAKE-1] Chờ app boot (menu + calibrator) thay vì ngủ 3200ms.
    await waitForUi(v4ErrPage, 'Auckland lỗi: app boot (menu + calibrator)',
      () => document.querySelectorAll('.menu-item').length >= 20 && !!window.__calibrator, null, 15000);
    await v4DismissGateJS();
    await v4ErrPage.waitForTimeout(400);
    // Chặn fetch Auckland ở tầng trang (không phụ thuộc service worker/cache).
    await v4ErrPage.evaluate(() => {
      const origFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const u = typeof input === 'string' ? input : ((input && input.url) || '');
        if (/\/Auckland\//i.test(u)) return Promise.reject(new Error('test: block Auckland'));
        return origFetch(input, init);
      };
    });
    await v4ErrPage.evaluate(() => document.querySelector('[data-test="far-vision-unified"]')?.click());
    await v4ErrPage.waitForTimeout(900);
    await v4DismissGateJS();
    await v4ErrPage.waitForTimeout(400);
    await v4ErrPage.evaluate(async () => {
      const m = window.__getTestModule('far-vision-unified');
      m._optotype = 'auckland';
      m._layout = 'row';
      m._syncLayoutSteps();
      m._generateRows();
      window.__state.stepIndex = 10;
      await m.render(10);
    });
    await v4ErrPage.waitForTimeout(900);
    const v4Err = await v4ErrPage.evaluate(() => {
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        placeholders: document.querySelectorAll('[data-test="va-asset-error"]').length,
        warnHidden: warn?.hidden,
        text: warn?.textContent || '',
        tone: warn?.dataset.tone || '',
        leaCircle: Array.from(document.querySelectorAll('.va-chart-row path')).some((p) =>
          /M 2\.5,0 A 2\.5,2\.5/.test(p.getAttribute('d') || '')),
      };
    });
    check('v4 #19 Lỗi tải Auckland: hiện ô lỗi + cảnh báo đỏ rõ ràng, KHÔNG fallback âm thầm sang LEA.circle',
      v4Err.placeholders > 0 && v4Err.warnHidden === false &&
      v4Err.tone === 'error' && /LỖI TẢI/.test(v4Err.text) && /Auckland/.test(v4Err.text) &&
      v4Err.leaCircle === false,
      `placeholders=${v4Err.placeholders}, warn=${v4Err.warnHidden}/${v4Err.tone}, leaCircle=${v4Err.leaCircle}, text="${v4Err.text.slice(0, 90)}"`);
    await v4ErrPage.close();

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);

    // ================================================================
    // REMOTE v2.1.2 — Bảng thị lực hợp nhất (Xa + Gần)
    // ================================================================
    await page.bringToFront();
    await page.evaluate(() => {
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
      // Đảm bảo chắc chắn ở workspace Khám (currentWorkspace có thể lệch DOM
      // sau các bài M1 trước đó — kiểm tra qua RemoteHost, không đoán style).
      const h = window.__remoteHost;
      if (h && h.getWorkspace && h.getWorkspace() === 'therapeutic') {
        document.getElementById('workspace-toggle-btn')?.click();
      }
    });
    await page.waitForTimeout(900);

    // Mở bảng Xa hợp nhất (6 bộ), đưa về 1 hàng, dòng 5 để kiểm tra mirror.
    await openTest('far-vision-unified');
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-unified');
      const opt = document.querySelector('[data-action="opt-numbers"]');
      if (opt) opt.click();
      await new Promise((r) => setTimeout(r, 400));
      const rowBtn = document.querySelector('[data-action="layout-row"]');
      if (rowBtn && !rowBtn.disabled) rowBtn.click();
      window.__state.stepIndex = 5;
      await m.render(5);
    });
    await page.waitForTimeout(800);

    await page.evaluate(() => document.getElementById('remote-qr-btn').click());
    await page.waitForTimeout(900);
    const qrVa = await page.evaluate(() => window.__remoteHost && window.__remoteHost.getDebugInfo
      ? window.__remoteHost.getDebugInfo() : null);

    const remoteVa = await context.newPage();
    await remoteVa.setViewportSize({ width: 390, height: 844 });
    const remoteVaErrors = [];
    remoteVa.on('console', (m) => { if (m.type() === 'error') remoteVaErrors.push(m.text().slice(0, 200)); });
    remoteVa.on('pageerror', (e) => remoteVaErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));
    let vaApproved = false;
    if (qrVa && qrVa.url) {
      await remoteVa.goto(qrVa.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      // [FLAKE-1] Chờ app điện thoại boot v3 thay vì ngủ 1500ms.
      await waitForUi(remoteVa, 'Remote bảng hợp nhất: app điện thoại boot (__remoteClient v3)',
        () => !!window.__remoteClient && window.__remoteClient.protocol === 'v3', null, 8000);
      // Zero-confirm: kiosk v3 nối thẳng, không có popup duyệt trên Host.
      await page.bringToFront();
      const vaDialogCount = await page.locator('.global-dialog-confirm:visible').count();
      const vaConnected = await waitPhoneMirror(remoteVa, 'Remote bảng hợp nhất: zero-confirm kết nối ngay + thấy mirror',
        () => /Đã kết nối/.test((document.getElementById('remote-status-text')?.textContent || '')) &&
          !document.getElementById('remote-app')?.classList.contains('is-locked') &&
          window.__remoteClient?.mirror?.testId === 'far-vision-unified', 12000);
      vaApproved = vaDialogCount === 0 && vaConnected;
      await remoteVa.bringToFront();
      await page.waitForTimeout(500);
      // Đảm bảo mirror của bảng hiện tại đã ghi vào channel sau khi kết nối.
      await page.bringToFront();
      await page.evaluate(() => window.__remoteHost.publishMirror(undefined, { force: true }));
      await page.waitForTimeout(700);
      await remoteVa.bringToFront();
    }

    const readVaMirror = async (testId) => page.evaluate(async ({ tid, kid, ch }) => {
      const mod = window.__getTestModule(tid);
      const state = mod.getMirrorState ? mod.getMirrorState() : null;
      const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
      const channel = (db.channels && db.channels[`${kid}/${ch}`]) || null;
      const mirror = (channel && channel.mirror) || null;
      const proto = await import('/js/remote_protocol.js');
      return {
        state,
        mirror,
        fields: proto.VA_MIRROR_FIELDS,
        json: JSON.stringify(mirror || {}),
        noPhi: !/patientId|patientName|Smoke|SMOKE_LOCAL|1990|\bphone\b|\byob\b/i.test(JSON.stringify(mirror || {})),
      };
    }, { tid: testId, kid: qrVa?.kioskId, ch: qrVa?.channelId });

    const phoneVaView = async () => remoteVa.evaluate(() => ({
      card: getComputedStyle(document.getElementById('va-card')).display !== 'none',
      banner: document.getElementById('remote-unsupported-banner')?.hidden === false,
      unsupported: document.getElementById('remote-app')?.classList.contains('is-unsupported'),
      name: (document.getElementById('va-chart-name')?.textContent || '').trim(),
      opt: (document.getElementById('va-optotype')?.textContent || '').trim(),
      layout: (document.getElementById('va-layout')?.textContent || '').trim(),
      row: (document.getElementById('va-row')?.textContent || '').trim(),
      logmar: (document.getElementById('va-logmar')?.textContent || '').trim(),
      btn: (document.getElementById('remote-optotype')?.textContent || '').trim(),
      btnDisabled: !!document.getElementById('remote-optotype')?.disabled,
    }));

    const farVa = await readVaMirror('far-vision-unified');
    const farPhone = await phoneVaView();
    const farMissing = (farVa.fields || []).filter((k) => !farVa.state || farVa.state[k] === undefined);
    const farMirrorMissing = (farVa.fields || []).filter((k) => !farVa.mirror || farVa.mirror[k] === undefined);

    await openTest('near-vision-logmar');
    await page.evaluate(async () => {
      const m = window.__getTestModule('near-vision-logmar');
      if (m._optotype !== 'sloan') {
        const b = document.querySelector('[data-action="opt-sloan"]');
        if (b) b.click();
      }
      await new Promise((r) => setTimeout(r, 400));
      window.__state.stepIndex = 4;
      await m.render(4);
    });
    await page.waitForTimeout(900);
    const nearVa = await readVaMirror('near-vision-logmar');
    const nearMissing = (nearVa.fields || []).filter((k) => !nearVa.state || nearVa.state[k] === undefined);
    const nearMirrorMissing = (nearVa.fields || []).filter((k) => !nearVa.mirror || nearVa.mirror[k] === undefined);
    const nearPhone = await phoneVaView();

    check('Remote bảng hợp nhất: mirror Xa + Gần đủ trường (bộ/layout/dòng/LogMAR), không PHI, điện thoại hiện đúng và không còn banner không hỗ trợ',
      vaApproved && farVa.state && farVa.mirror && nearVa.state && nearVa.mirror &&
      farMissing.length === 0 && nearMissing.length === 0 &&
      farMirrorMissing.length === 0 && nearMirrorMissing.length === 0 &&
      farVa.state.vaGroup === 'far' && nearVa.state.vaGroup === 'near' &&
      farVa.mirror.testId === 'far-vision-unified' && nearVa.mirror.testId === 'near-vision-logmar' &&
      farVa.noPhi && nearVa.noPhi &&
      farPhone.card && nearPhone.card && !farPhone.banner && !nearPhone.banner &&
      !farPhone.unsupported && !nearPhone.unsupported && !farPhone.btnDisabled &&
      /Xa/.test(farPhone.name) && /Gần/.test(nearPhone.name) &&
      farPhone.row === `Dòng ${Number(farVa.state.rowIndex) + 1}/${farVa.state.rowTotal}` &&
      nearPhone.row === `Dòng ${Number(nearVa.state.rowIndex) + 1}/${nearVa.state.rowTotal}` &&
      farPhone.logmar === Number(farVa.state.rowLogmar).toFixed(2) &&
      nearPhone.logmar === Number(nearVa.state.rowLogmar).toFixed(2),
      `approved=${vaApproved}, missing=${farMissing.join(',')}/${nearMissing.join(',')}, mirrorMissing=${farMirrorMissing.join(',')}/${nearMirrorMissing.join(',')}, ` +
      `far=${farVa.state?.vaGroup}/${farPhone.name}/"${farPhone.row}"/${farPhone.logmar}/"${farPhone.btn}", ` +
      `near=${nearVa.state?.vaGroup}/${nearPhone.name}/"${nearPhone.row}"/${nearPhone.logmar}, phi=${!(farVa.noPhi && nearVa.noPhi)}, banner=${farPhone.banner}/${nearPhone.banner}`);

    // ================================================================
    // Snellen separate — module riêng, 3 trang cố định, viewBox vừa màn 390
    // (không cuộn ngang), vạch cam/đỏ/xanh 1920, Remote mirror + NEXT 3 phần.
    // ================================================================
    const snellenExpectedPx = async (logmar) => page.evaluate(async (lm) => {
      const mod = await import(new URL('js/calibration.js', location.href).href);
      const cal = window.__calibrator;
      return mod.getOptotypeSize(lm, cal && cal.ppi > 0 ? { distanceM: cal.distanceM, ppi: cal.ppi } : null);
    }, logmar);

    // --- 390×844: 3 trang, viewBox động vừa màn (không còn 1000px), không
    // cuộn ngang, rút chữ 20/100 còn 1/2 + pill cảnh báo, giữ px hiệu chuẩn ---
    await page.bringToFront();
    await page.evaluate(() => {
      // Đóng overlay QR (nếu còn) để artifact chụp đúng bảng, room vẫn paired.
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
    });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await openSnellenPart(0);
    const snellenPxExpected = await snellenExpectedPx(1.0);
    const snellen390 = await page.evaluate(() => {
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      const svg = document.querySelector('.snellen-chart.va-chart-pyramid');
      const glyphs = Array.from(svg.querySelectorAll('.va-optotype-glyph')).map((g) => g.getBoundingClientRect());
      const rows = [];
      glyphs.forEach((r) => {
        let row = rows.find((x) => Math.abs(x.top - r.top) < 1.5);
        if (!row) { row = { top: r.top, h: r.height, n: 1 }; rows.push(row); }
        else { row.n += 1; row.h = Math.max(row.h, r.height); }
      });
      rows.sort((a, b) => a.top - b.top);
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        attrW: parseFloat(svg.getAttribute('width')),
        rectW: svg.getBoundingClientRect().width,
        steps: window.__getTestModule('far-vision-snellen').steps.length,
        hudMode: document.querySelector('[data-test="va-hud-mode"]')?.textContent || '',
        stageW: stage.clientWidth,
        stageScrollW: stage.scrollWidth,
        rowCounts: rows.map((r) => r.n),
        firstRowH: rows.length ? rows[0].h : -1,
        warnHidden: warn ? warn.hidden : true,
        warnText: warn ? warn.textContent : '',
      };
    });
    check('Snellen separate 390: 3 trang, viewBox động vừa màn (không còn 1000px), KHÔNG cuộn ngang, rút 20/100 còn 1/2 + pill cảnh báo, chữ giữ đúng px hiệu chuẩn',
      snellen390.steps === 3 && /Snellen 3 phần/.test(snellen390.hudMode) &&
      snellen390.attrW > 0 && snellen390.attrW < 1000 &&
      Math.abs(snellen390.attrW - snellen390.rectW) < 0.5 &&
      snellen390.attrW <= snellen390.stageW + 1 &&
      snellen390.stageScrollW <= snellen390.stageW &&
      snellen390.rowCounts.length === 2 && snellen390.rowCounts[0] === 1 && snellen390.rowCounts[1] === 1 &&
      Math.abs(snellen390.firstRowH - snellenPxExpected) < 2 &&
      snellen390.warnHidden === false &&
      /rút bớt/i.test(snellen390.warnText) && /20\/100 còn 1\/2/.test(snellen390.warnText) &&
      !/vuốt ngang/i.test(snellen390.warnText),
      `steps=${snellen390.steps}/hud="${snellen390.hudMode}", attr=${snellen390.attrW?.toFixed(1)}=${snellen390.rectW?.toFixed(1)}≤stage=${snellen390.stageW}, ` +
      `scrollW=${snellen390.stageScrollW}, rows=${snellen390.rowCounts.join('/')}, ` +
      `row1=${snellen390.firstRowH?.toFixed(2)}px vs chuẩn=${snellenPxExpected.toFixed(2)}px, warn="${snellen390.warnText.slice(0, 90)}"`);

    // Artifact: bảng Snellen 390 (không cuộn ngang — attr = rect) và 1920.
    await page.screenshot({ path: path.join(ARTIFACTS, 'snellen-390-left.png') });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(ARTIFACTS, 'snellen-390-right.png') });

    // --- 390×844: bảng Xa hợp nhất (hàng + 1 chữ) vẫn xem được ---
    await openTest('far-vision-unified');
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-unified');
      document.querySelector('[data-action="opt-lea"]')?.click();
      await new Promise((r) => setTimeout(r, 350));
      document.querySelector('[data-action="layout-row"]')?.click();
      window.__state.stepIndex = 0;
      await m.render(0);
    });
    await page.waitForTimeout(700);
    const unifiedRow390 = await page.evaluate(() => {
      const stage = document.querySelector('[data-test="va-chart-stage"]');
      const row = document.querySelector('.va-chart-row');
      const svg = row.querySelector('svg');
      const glyphs = Array.from(row.querySelectorAll('.va-optotype-glyph')).map((g) => g.getBoundingClientRect());
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        n: row.querySelectorAll('svg').length,
        dataCount: row.dataset.count,
        stageW: stage.clientWidth,
        scrollW: stage.scrollWidth,
        rowW: glyphs.length ? Math.max(...glyphs.map((r) => r.right)) - Math.min(...glyphs.map((r) => r.left)) : 0,
        firstH: glyphs.length ? glyphs[0].height : -1,
        svgH: svg ? parseFloat(svg.getAttribute('height')) : NaN,
        warnHidden: warn ? warn.hidden : true,
        warnText: warn ? warn.textContent : '',
      };
    });
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-unified');
      document.querySelector('[data-action="layout-single"]')?.click();
      window.__state.stepIndex = 10;
      await m.render(10);
    });
    await page.waitForTimeout(600);
    const unifiedSingle390 = await page.evaluate(() => {
      const svg = document.querySelector('.va-chart-single');
      const glyph = svg?.querySelector('.va-optotype-glyph');
      const r = glyph ? glyph.getBoundingClientRect() : null;
      const warn = document.querySelector('[data-test="va-chart-warning"]');
      return {
        hasSingle: !!svg,
        glyphW: r ? r.width : 0,
        glyphH: r ? r.height : 0,
        inViewport: r ? (r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1) : false,
        warnHidden: warn ? warn.hidden : true,
      };
    });
    check('Snellen separate 390: bảng Xa hợp nhất vẫn dùng được — hàng tự rút vừa availW (KHÔNG cuộn ngang, giữ px hiệu chuẩn, cảnh báo rõ), chế độ 1 chữ hiển thị trọn trong màn',
      unifiedRow390.n === 1 && unifiedRow390.dataCount === '1' &&
      unifiedRow390.scrollW <= unifiedRow390.stageW &&
      unifiedRow390.rowW <= unifiedRow390.stageW + 1 &&
      Math.abs(unifiedRow390.firstH - snellenPxExpected) < 2 &&
      Math.abs(unifiedRow390.svgH - snellenPxExpected) < 0.6 &&
      unifiedRow390.warnHidden === false && /không có crowding bars/i.test(unifiedRow390.warnText) &&
      unifiedSingle390.hasSingle && unifiedSingle390.glyphW > 0 && unifiedSingle390.glyphH > 0 &&
      unifiedSingle390.inViewport,
      `row n=${unifiedRow390.n}/${unifiedRow390.dataCount}, scroll=${unifiedRow390.scrollW}/${unifiedRow390.stageW}, ` +
      `rowW=${unifiedRow390.rowW?.toFixed(1)}, h1=${unifiedRow390.firstH?.toFixed(1)}px vs chuẩn=${snellenPxExpected.toFixed(1)}px, warn="${unifiedRow390.warnText.slice(0, 60)}", ` +
      `single=${unifiedSingle390.hasSingle}/${unifiedSingle390.glyphW?.toFixed(1)}×${unifiedSingle390.glyphH?.toFixed(1)}px/inViewport=${unifiedSingle390.inViewport}`);

    // --- 1920×1080: Snellen 3 trang; vạch cam 20/70 + đỏ 20/40 (trang 2),
    // xanh 20/20 (trang 3) là gạch chân NGẮN dưới nhãn 2 bên; Xa hợp nhất 6 bộ ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);
    const snellenProbe = () => page.evaluate(() => {
      const m = window.__getTestModule('far-vision-snellen');
      const svg = document.querySelector('.snellen-chart.va-chart-pyramid');
      const labelColW = (m._pageInfo && m._pageInfo.labelColW) || 0;
      const texts = Array.from(svg.querySelectorAll('text')).map((t) => ({
        text: t.textContent,
        x: parseFloat(t.getAttribute('x')),
        y: parseFloat(t.getAttribute('y')),
        fs: parseFloat(t.getAttribute('font-size')),
        end: t.getAttribute('text-anchor') === 'end',
      }));
      // Mỗi vạch phải nằm NGAY DƯỚI một nhãn (cùng hàng) và chỉ rộng bằng
      // đúng bề rộng nhãn đó → gạch chân ngắn, không kéo vào giữa bảng.
      const ownLabel = (l) => texts.find((t) => Math.abs(l.y1 - (t.y + t.fs * 0.65)) < 0.6
        && (t.end ? Math.abs(l.x2 - t.x) < 0.01 : Math.abs(l.x1 - t.x) < 0.01));
      const lines = Array.from(svg.querySelectorAll('line')).map((l) => {
        const o = {
          stroke: l.getAttribute('stroke'),
          x1: parseFloat(l.getAttribute('x1')), x2: parseFloat(l.getAttribute('x2')),
          y1: parseFloat(l.getAttribute('y1')), sw: parseFloat(l.getAttribute('stroke-width')),
        };
        const t = ownLabel(o);
        o.label = t ? t.text : '';
        o.labelEnd = t ? t.end : null;
        o.short = t ? (o.x2 - o.x1) <= t.text.length * t.fs * 0.61 : false;
        o.inLabelColumn = t ? (t.end ? o.x1 >= svg.getAttribute('viewBox').split(/\s+/)[2] - labelColW - 0.5
          : o.x2 <= labelColW + 0.5) : false;
        return o;
      });
      return {
        part: window.__state.stepIndex,
        steps: m.steps.length,
        width: parseFloat(svg.getAttribute('width')),
        stageW: document.querySelector('[data-test="va-chart-stage"]')?.clientWidth,
        labelColW,
        lines,
        strokes: [...new Set(lines.map((l) => l.stroke))].sort(),
        labels: [...new Set(lines.map((l) => l.label))].sort(),
        glyphs: svg.querySelectorAll('.va-optotype-glyph').length,
      };
    });
    const markerOk = (p, strokes, labels) =>
      p.lines.length === labels.length &&                       // mỗi vạch ứng đúng 1 nhãn
      p.strokes.length === strokes.length && p.strokes.every((s, i) => s === [...strokes].sort()[i]) &&
      p.labels.length === labels.length && p.labels.every((l, i) => l === [...labels].sort()[i]) &&
      p.lines.every((l) => l.label && l.short && l.inLabelColumn && l.sw <= 3.5) &&
      // mỗi hàng có 1 vạch dưới nhãn trái + 1 vạch dưới nhãn phải (anchor end)
      p.lines.filter((l) => l.labelEnd).length === labels.length / 2;

    await openSnellenPart(0);
    const snellen1920Part1 = await snellenProbe();
    await openSnellenPart(1);
    const snellen1920Part2 = await snellenProbe();
    await page.evaluate(() => {
      const s = document.querySelector('[data-test="va-chart-stage"]');
      if (s) { s.scrollLeft = 0; s.scrollTop = 0; }
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(ARTIFACTS, 'snellen-1920-part2.png') });
    await openSnellenPart(2);
    const snellen1920Part3 = await snellenProbe();
    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    const unified1920 = await page.evaluate(() => ({
      optButtons: document.querySelectorAll('[data-action^="opt-"]').length,
      pyramidButton: !!document.querySelector('[data-action="layout-pyramid"]'),
      pyramidDom: !!document.querySelector('.va-chart-pyramid'),
      test: window.__state.currentTest,
    }));
    check('Snellen separate 1920: 3 trang, viewBox động < 1000px; vạch cam 20/70 + đỏ 20/40 ở trang 2, xanh 20/20 ở trang 3 (gạch chân ngắn dưới nhãn 2 bên); Xa hợp nhất 6 bộ và không còn kim tự tháp',
      snellen1920Part1.steps === 3 && snellen1920Part1.part === 0 &&
      snellen1920Part1.width > 0 && snellen1920Part1.width < 1000 &&
      snellen1920Part1.width <= snellen1920Part1.stageW + 1 &&
      snellen1920Part1.lines.length === 0 &&
      snellen1920Part2.part === 1 && snellen1920Part2.glyphs === 12 &&
      markerOk(snellen1920Part2, ['#e53935', '#ea580c'], ['0.29', '0.50', '20/40', '20/70']) &&
      snellen1920Part3.part === 2 && snellen1920Part3.glyphs >= 5 &&
      markerOk(snellen1920Part3, ['#1e88e5'], ['1.00', '20/20']) &&
      unified1920.test === 'far-vision-unified' && unified1920.optButtons === 6 &&
      !unified1920.pyramidButton && !unified1920.pyramidDom,
      `p1=part${snellen1920Part1.part + 1}/${snellen1920Part1.steps} bước/${snellen1920Part1.width?.toFixed(1)}px≤stage=${snellen1920Part1.stageW}/lines=${snellen1920Part1.lines.length} | ` +
      `p2=part${snellen1920Part2.part + 1}/${snellen1920Part2.glyphs}glyph/strokes=${snellen1920Part2.strokes.join(',')}/labels=${snellen1920Part2.labels.join('+')}/` +
      `under=${snellen1920Part2.lines.filter((l) => l.label).length}/${snellen1920Part2.lines.length} | ` +
      `p3=part${snellen1920Part3.part + 1}/strokes=${snellen1920Part3.strokes.join(',')}/labels=${snellen1920Part3.labels.join('+')} | ` +
      `unified optBtns=${unified1920.optButtons}/pyramidBtn=${unified1920.pyramidButton}/dom=${unified1920.pyramidDom}`);

    const snellenShots = [
      'snellen-390-left.png', 'snellen-390-right.png', 'snellen-1920-part2.png',
    ].map((name) => path.join(ARTIFACTS, name));
    check('Snellen separate: artifact 390 (không cuộn ngang, viewBox vừa màn) + 1920 (trang 2: cam 20/70 + đỏ 20/40)',
      snellenShots.every((p) => fs.existsSync(p) && fs.statSync(p).size > 1000),
      snellenShots.map((p) => `${path.basename(p)}=${fs.existsSync(p) ? fs.statSync(p).size : 0}B`).join(', '));

    // --- Remote: mirror Snellen đủ trường, "Đổi bảng" không kẹt, NEXT qua UniversalInput ---
    await openSnellenPart(0);
    await page.evaluate(() => window.__remoteHost.publishMirror(undefined, { force: true }));
    await page.waitForTimeout(800);
    const snellenVa = await readVaMirror('far-vision-snellen');
    const snellenMissing = (snellenVa.fields || []).filter((k) => !snellenVa.state || snellenVa.state[k] === undefined);
    const snellenMirrorMissing = (snellenVa.fields || []).filter((k) => !snellenVa.mirror || snellenVa.mirror[k] === undefined);
    await remoteVa.bringToFront();
    await page.waitForTimeout(700);
    const snellenPhone = await phoneVaView();
    await remoteVa.click('#remote-optotype');
    await page.waitForTimeout(900);
    const snellenAfterOptBtn = await page.evaluate(() => ({
      test: window.__state.currentTest,
      opt: window.__getTestModule('far-vision-snellen')._optotype,
      step: window.__state.stepIndex,
    }));
    await remoteVa.click('#remote-next');
    // Cho mirror ve dien thoai theo trang thai (toi da 6s) thay vi ngu co
    // dinh 1400ms: duoi tai nang, mirror cham hon 1400ms va dien thoai van
    // hien "Dong 1/3" cu. Khang dinh giu nguyen.
    // [FLAKE-1] waitForUi polling 100ms (rAF treo khi tab ở nền).
    await waitForUi(remoteVa, 'Snellen Remote: điện thoại hiện "Dòng 2/3"',
      () => /Dòng 2\/3/.test((document.getElementById('va-row')?.textContent || '').trim()), null, 8000);
    const snellenAfterNext = await page.evaluate(() => ({
      test: window.__state.currentTest,
      step: window.__state.stepIndex,
      // Trang 2 (20/70 cam + 20/40 đỏ) — 20/20 xanh nằm ở trang 3.
      orange: !!document.querySelector('.snellen-chart line[stroke="#ea580c"]'),
      red: !!document.querySelector('.snellen-chart line[stroke="#e53935"]'),
    }));
    const snellenPhoneNext = await remoteVa.evaluate(() =>
      (document.getElementById('va-row')?.textContent || '').trim());
    await remoteVa.click('#remote-prev');
    // [FLAKE-1] Chờ Host lùi trang thay vì ngủ 1400ms.
    await waitForUi(page, 'Snellen Remote PREV: Host lùi về trang trước',
      (prevStep) => window.__state.stepIndex < prevStep, snellenAfterNext.step, 8000);
    const snellenAfterPrev = await page.evaluate(() => window.__state.stepIndex);
    check('Snellen separate Remote: mirror đủ trường/không PHI, "Đổi bảng" không kẹt, NEXT/PREV qua UniversalInput đổi 3 phần',
      snellenVa.state && snellenVa.mirror &&
      snellenMissing.length === 0 && snellenMirrorMissing.length === 0 &&
      snellenVa.mirror.testId === 'far-vision-snellen' && snellenVa.state.vaGroup === 'far' &&
      snellenVa.state.optotype === 'sloan' && snellenVa.state.layout === 'pyramid' &&
      snellenVa.state.rowTotal === 3 && snellenVa.state.levelTotal === 3 &&
      snellenVa.noPhi &&
      snellenPhone.card && !snellenPhone.banner && !snellenPhone.unsupported && !snellenPhone.btnDisabled &&
      /Snellen/.test(snellenPhone.name) && /Xa/.test(snellenPhone.name) &&
      snellenPhone.row === `Dòng ${Number(snellenVa.state.rowIndex) + 1}/3` &&
      snellenPhone.opt === 'Chữ (Sloan)' && snellenPhone.layout === 'Snellen 3 phần' &&
      snellenPhone.btn.includes('Chữ (Sloan)') &&
      snellenAfterOptBtn.test === 'far-vision-snellen' && snellenAfterOptBtn.opt === 'sloan' &&
      snellenAfterNext.test === 'far-vision-snellen' && snellenAfterNext.step === 1 &&
      snellenAfterNext.orange && snellenAfterNext.red &&
      /Dòng 2\/3/.test(snellenPhoneNext) && snellenAfterPrev === 0,
      `missing=${snellenMissing.join(',')}/${snellenMirrorMissing.join(',')}, ` +
      `phone=${snellenPhone.name}/"${snellenPhone.row}"/${snellenPhone.opt}/${snellenPhone.layout}/"${snellenPhone.btn}", ` +
      `btn→${snellenAfterOptBtn.test}/${snellenAfterOptBtn.opt}@${snellenAfterOptBtn.step}, ` +
      `next→${snellenAfterNext.test}@${snellenAfterNext.step}/cam=${snellenAfterNext.orange}/đỏ=${snellenAfterNext.red}/"${snellenPhoneNext}", prev→${snellenAfterPrev}`);

    // SET_OPTOTYPE: bảng Xa 6 bộ + Gần 7 bộ, cùng thứ tự phím O; Host và
    // điện thoại phải cùng tên bộ sau từng lần bấm "Đổi bảng".
    const cycleVa = async (testId, step, count, startKey) => {
      await openTest(testId);
      await page.evaluate(async ({ tid, st, key }) => {
        const m = window.__getTestModule(tid);
        const b = document.querySelector(`[data-action="opt-${key}"]`);
        if (b) b.click();
        await new Promise((r) => setTimeout(r, 450));
        window.__state.stepIndex = st;
        await m.render(st);
      }, { tid: testId, st: step, key: startKey });
      await page.waitForTimeout(750);
      await page.evaluate(() => window.__remoteHost.publishMirror(undefined, { force: true }));
      await page.waitForTimeout(800);
      const seq = [];
      for (let i = 0; i < count; i++) {
        await remoteVa.click('#remote-optotype');
        await page.waitForTimeout(900);
        const hostRow = await page.evaluate(({ tid, kid, ch }) => {
          const m = window.__getTestModule(tid);
          const st = m.getMirrorState();
          const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
          const channel = (db.channels && db.channels[`${kid}/${ch}`]) || null;
          const mirror = (channel && channel.mirror) || null;
          return {
            host: m._optotype, label: st.optotypeLabel, step: window.__state.stepIndex,
            mirrorOpt: mirror ? mirror.optotype : null,
          };
        }, { tid: testId, kid: qrVa?.kioskId, ch: qrVa?.channelId });
        // Chờ mirror về điện thoại (tab nền có thể trễ vài trăm ms).
        // [FLAKE-1] waitForUi polling 100ms (rAF treo khi tab ở nền).
        const phoneHas = () => waitForUi(remoteVa,
          `Remote SET_OPTOTYPE: điện thoại hiện bộ "${hostRow.label}"`,
          (label) => (document.getElementById('va-optotype')?.textContent || '').trim() === label,
          hostRow.label, 6000);
        const seen = await phoneHas();
        if (!seen) {
          // Transport mock chạy trên BroadcastChannel có thể lỡ 1 sự kiện khi
          // tab bị ẩn lâu: đọc lại channel đúng 1 lần qua đường reconnect của app
          // rồi chờ tiếp. Nếu Host/mirror sai thì vẫn FAIL như cũ.
          await remoteVa.evaluate(() => window.__remoteClient?._refreshChannel?.());
          await phoneHas();
        }
        const phone = await remoteVa.evaluate(() => ({
          opt: (document.getElementById('va-optotype')?.textContent || '').trim(),
          btn: (document.getElementById('remote-optotype')?.textContent || '').trim(),
        }));
        seq.push({ ...hostRow, phoneOpt: phone.opt, phoneBtn: phone.btn });
      }
      return seq;
    };

    const farCycleVa = await cycleVa('far-vision-unified', 9, 6, 'numbers');
    const nearCycleVa = await cycleVa('near-vision-logmar', 6, 7, 'sloan');
    const expectFarVa = ['lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland', 'numbers'];
    const expectNearVa = ['numbers', 'lea', 'hotv', 'tumbling-e', 'landolt-c', 'auckland', 'sloan'];
    const cycleOk = (seq, step, expected) => JSON.stringify(seq.map((r) => r.host)) === JSON.stringify(expected) &&
      seq.every((r) => r.step === step && r.phoneOpt === r.label && r.phoneBtn.includes(r.label));
    check('Remote SET_OPTOTYPE: chuyển đủ 6 bộ Xa + 7 bộ Gần (cùng thứ tự phím O), giữ dòng, Host và điện thoại đồng bộ tên bộ',
      cycleOk(farCycleVa, 9, expectFarVa) && cycleOk(nearCycleVa, 6, expectNearVa),
      `Xa=${farCycleVa.map((r) => `${r.host}@${r.step}/"${r.phoneOpt}"/db=${r.mirrorOpt}`).join(',')} | ` +
      `Gần=${nearCycleVa.map((r) => `${r.host}@${r.step}/"${r.phoneOpt}"/db=${r.mirrorOpt}`).join(',')}`);

    // NEXT/PREV qua Remote đổi dòng trên bảng hợp nhất (không đi qua ETDRS).
    await openTest('far-vision-unified');
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-unified');
      if (m._layout !== 'row') {
        const b = document.querySelector('[data-action="layout-row"]');
        if (b && !b.disabled) b.click();
      }
      window.__state.stepIndex = 6;
      await m.render(6);
    });
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__remoteHost.publishMirror(undefined, { force: true }));
    await page.waitForTimeout(800);
    const vaNavBefore = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      test: window.__state.currentTest,
      total: window.__state.steps.length,
    }));
    await remoteVa.click('#remote-next');
    // Cho dien thoai hien dung dong moi (rowIndex = step truoc + 1). Mirror
    // co the CHAM hoac MAT han khi tab dien thoai bi an (BroadcastChannel
    // mock lo su kien — dung loi cycleVa da gap): het 6s chua thay thi doc
    // lai channel 1 lan qua _refreshChannel roi cho tiep.
    const vaNextRowExp = `Dòng ${vaNavBefore.step + 2}/${vaNavBefore.total}`;
    // [FLAKE-1] waitForUi polling 100ms thay cho rAF (tab điện thoại ở nền).
    const vaPhoneHasRow = (exp) => waitForUi(remoteVa, `Bảng hợp nhất Remote: điện thoại hiện "${exp}"`,
      (e) => (document.getElementById('va-row')?.textContent || '').trim() === e, exp, 6000);
    if (!(await vaPhoneHasRow(vaNextRowExp))) {
      await remoteVa.evaluate(() => window.__remoteClient?._refreshChannel?.());
      await vaPhoneHasRow(vaNextRowExp);
    }
    const vaNavNext = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      mirror: window.__getTestModule('far-vision-unified').getMirrorState(),
    }));
    const vaNavNextPhone = await phoneVaView();
    await remoteVa.click('#remote-prev');
    // [FLAKE-1] Chờ Host lùi dòng thay vì ngủ 1000ms.
    await waitForUi(page, 'Bảng hợp nhất Remote PREV: Host về dòng cũ',
      (before) => window.__state.stepIndex === before, vaNavBefore.step, 8000);
    const vaNavPrev = await page.evaluate(() => window.__state.stepIndex);
    check('Remote NEXT/PREV trên bảng hợp nhất: Host đổi đúng dòng, mirror + điện thoại cập nhật Dòng X/N',
      vaNavBefore.test === 'far-vision-unified' &&
      vaNavNext.step === vaNavBefore.step + 1 && vaNavPrev === vaNavBefore.step &&
      vaNavNext.mirror.testId === 'far-vision-unified' &&
      vaNavNext.mirror.rowIndex === vaNavBefore.step + 1 &&
      vaNavNextPhone.row === `Dòng ${vaNavNext.mirror.rowIndex + 1}/${vaNavNext.mirror.rowTotal}`,
      `test=${vaNavBefore.test}, step ${vaNavBefore.step}→${vaNavNext.step}→${vaNavPrev}, ` +
      `mirror=${vaNavNext.mirror?.testId}/${vaNavNext.mirror?.rowIndex}, phone="${vaNavNextPhone.row}" (tổng ${vaNavBefore.total})`);

    // Lệnh ngoài whitelist: mock Firestore từ chối; rules/protocol chỉ chứa
    // đúng danh sách lệnh (không nới lỏng createdAt/payload/update).
    const rulesVa = await page.evaluate(async () => {
      const res = await fetch('/firestore.rules');
      return res.ok ? await res.text() : '';
    });
    const protoVa = await page.evaluate(async () => {
      const p = await import('/js/remote_protocol.js');
      return {
        hasSetOptotype: p.COMMAND_WHITELIST.includes('SET_OPTOTYPE'),
        hasUnknown: p.COMMAND_WHITELIST.includes('DROP_TABLE'),
        commands: p.COMMAND_WHITELIST.join(','),
      };
    });
    const badCommandRejected = await remoteVa.evaluate(async ({ kid, ch }) => {
      try {
        await window.__remoteTransportFactory().addCommand(kid, ch, {
          seq: Date.now(), type: 'DROP_TABLE', payload: {}, senderUid: window.__remoteUid,
          createdAt: Date.now(), expiresAt: Date.now() + 60000,
        });
        return false;
      } catch (e) { return true; }
    }, { kid: qrVa?.kioskId, ch: qrVa?.channelId });
    check('Remote SET_OPTOTYPE chỉ thêm vào whitelist: lệnh ngoài danh sách bị từ chối, rules giữ createdAt timestamp + payload ≤ 5 + update=false',
      protoVa.hasSetOptotype && !protoVa.hasUnknown && badCommandRejected &&
      /'SET_OPTOTYPE'/.test(rulesVa) && /createdAt is timestamp/.test(rulesVa) &&
      /payload\.keys\(\)\.size\(\) <= 5/.test(rulesVa) && /allow update: if false;/.test(rulesVa) &&
      !/DROP_TABLE/.test(rulesVa),
      `whitelist=${protoVa.commands}, badRejected=${badCommandRejected}, rulesSetOptotype=${/'SET_OPTOTYPE'/.test(rulesVa)}, ` +
      `createdAtTs=${/createdAt is timestamp/.test(rulesVa)}, payload<=5=${/payload\.keys\(\)\.size\(\) <= 5/.test(rulesVa)}, updateFalse=${/allow update: if false;/.test(rulesVa)}`);

    // Artifact bắt buộc: điện thoại 390×844 ở bảng Xa.
    await openTest('far-vision-unified');
    // [FLAKE-1] Chờ khung bảng Xa render xong thay vì ngủ 1100ms.
    await waitForUi(page, 'Bảng Xa hợp nhất: khung va-chart-stage sẵn sàng',
      () => !!document.querySelector('[data-test="va-chart-stage"]'), null, 8000);
    await page.evaluate(() => window.__remoteHost.publishMirror(undefined, { force: true }));
    await page.waitForTimeout(800);
    await remoteVa.bringToFront();
    await page.waitForTimeout(700);
    await remoteVa.screenshot({ path: path.join(ARTIFACTS, 'remote-unified-390.png') });

    await page.bringToFront();
    await page.evaluate(() => {
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
    });
    await page.waitForTimeout(500);
    await remoteVa.close();
    const realVaErrors = remoteVaErrors.filter(e =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|network-request-failed|ERR_FAILED|Failed to fetch|network|permission-denied/i.test(e));
    check('Remote bảng hợp nhất: không có lỗi console nghiêm trọng trên tab điện thoại',
      realVaErrors.length === 0, realVaErrors.slice(0, 2).join(' | ') || 'sạch');


    // ================================================================
    // D-15 Color Vision (v2.2)
    // ================================================================
    await page.evaluate(() => {
      // Dọn overlay/lobby còn mở từ các block Remote phía trên để thao tác
      // chuột thật trên D-15 không bị lớp phủ che (không ảnh hưởng app thật).
      const lobby = document.getElementById('therapeutic-lobby');
      const closeLobby = document.getElementById('btn-close-lobby');
      if (lobby && closeLobby && lobby.offsetParent !== null) closeLobby.click();
      if (window.__remoteHost && typeof window.__remoteHost.closePanel === 'function') {
        window.__remoteHost.closePanel();
      }
      if (typeof window.ensureDiagnosticWorkspace === 'function') window.ensureDiagnosticWorkspace();
      window.__currentExam = {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
      window.__d15Next = 0;
      window.__d15Prev = 0;
      document.addEventListener('app:next', () => { window.__d15Next++; });
      document.addEventListener('app:prev', () => { window.__d15Prev++; });
      // Bật filter để kiểm tra D-15 tạm tắt và cleanup khôi phục.
      window.__displayManager.applyPreset('highContrast');
    });
    await page.waitForTimeout(500);
    // Toolbar Ishihara đã bỏ nút mở D-15; D-15 vẫn mở từ menu.
    await openTest('retina-ishihara');
    const ishLink = await page.evaluate(() => ({
      exists: !!document.querySelector('[data-test="ishihara-d15-link"]'),
    }));
    check('Ishihara toolbar: đã bỏ nút "Mở D-15 →" (D-15 mở từ menu)',
      ishLink.exists === false,
      `exists=${ishLink.exists}`);

    await openTest('color-vision-d15');
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('display-board')?.scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(200);
    const d15Open = await page.evaluate(() => ({
      test: window.__state.currentTest,
      distance: window.__calibrator.distanceM,
      hasRoot: !!document.querySelector('.d15-root'),
      grays: document.querySelectorAll('.d15-gray').length,
      checks: document.querySelectorAll('.d15-check input').length,
      startDisabled: document.getElementById('d15-start-btn')?.disabled,
      filterApp: getComputedStyle(document.getElementById('app')).filter,
      filterMain: getComputedStyle(document.getElementById('main-area')).filter,
      badge: (document.querySelector('.d15-filter-badge')?.textContent || '').trim(),
      suspended: !!window.universalInput?.isSuspended,
    }));
    check('D-15: mở đúng module, áp NEAR 0.4 m, tạm tắt filter #app/#main-area, suspend UniversalInput',
      d15Open.test === 'color-vision-d15' &&
      Math.abs(d15Open.distance - 0.4) < 1e-6 &&
      d15Open.hasRoot && d15Open.grays === 8 && d15Open.checks === 4 &&
      d15Open.startDisabled === true &&
      d15Open.filterApp === 'none' && d15Open.filterMain === 'none' &&
      /tạm tắt/i.test(d15Open.badge) && d15Open.suspended,
      `test=${d15Open.test}, dist=${d15Open.distance}, grays=${d15Open.grays}, checks=${d15Open.checks}, ` +
      `filter=${d15Open.filterApp}/${d15Open.filterMain}, badge="${d15Open.badge}", suspended=${d15Open.suspended}`);

    // Chọn thang xám + tick đủ checklist + mắt OD rồi bắt đầu.
    await page.evaluate(() => {
      document.getElementById('d15-lum-pass').click();
      for (let i = 1; i <= 4; i++) {
        const cb = document.getElementById('d15-check-' + i);
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const eye = document.getElementById('d15-eye');
      eye.value = 'OD';
      eye.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const d15Ready = await page.evaluate(() => ({
      startDisabled: document.getElementById('d15-start-btn')?.disabled,
      lum: (document.getElementById('d15-lum-status')?.textContent || '').trim(),
    }));
    check('D-15 tiền kiểm: đủ thang xám + checklist + OD → nút Bắt đầu bật',
      d15Ready.startDisabled === false && /phân biệt rõ/i.test(d15Ready.lum),
      `startDisabled=${d15Ready.startDisabled}, lum="${d15Ready.lum}"`);

    await page.evaluate(() => document.getElementById('d15-start-btn').click());
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('display-board')?.scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(150);
    const d15Test = await page.evaluate(() => {
      const trayCaps = Array.from(document.querySelectorAll('#d15-tray [data-d15-cap]'));
      const p = document.querySelector('[data-slot="P"] [data-d15-cap="P"]');
      return {
        tray: trayCaps.length,
        slots: document.querySelectorAll('.d15-slots [data-slot]:not([data-slot="P"])').length,
        pFixed: !!p && p.getAttribute('draggable') !== 'true',
        trayDigits: trayCaps.filter((e) => /\d/.test(e.textContent || '')).length,
        finishDisabled: document.getElementById('d15-finish')?.disabled,
        next: window.__d15Next,
        prev: window.__d15Prev,
      };
    });
    check('D-15 làm bài: P cố định, 15 ô đích, 15 mảnh khay không nhãn số, Hoàn tất đang tắt',
      d15Test.tray === 15 && d15Test.slots === 15 && d15Test.pFixed &&
      d15Test.trayDigits === 0 && d15Test.finishDisabled === true &&
      d15Test.next === 0 && d15Test.prev === 0,
      `tray=${d15Test.tray}, slots=${d15Test.slots}, pFixed=${d15Test.pFixed}, ` +
      `digits=${d15Test.trayDigits}, finishDisabled=${d15Test.finishDisabled}, next/prev=${d15Test.next}/${d15Test.prev}`);

    // Màu neo P phải đúng #517FA5 (không lộ nền xám #777777), kiểm 1920 + 390.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    const d15Anchor1920 = await page.evaluate(() => {
      const p = document.querySelector('.d15-cap-fixed');
      const root = document.querySelector('.d15-root');
      const cs = getComputedStyle(p);
      return {
        bg: cs.backgroundColor,
        rootBg: getComputedStyle(root).backgroundColor,
        text: (p.textContent || '').trim(),
        cap: p.getAttribute('data-d15-cap'),
        border: cs.borderTopColor,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'd15-anchor-1920.png') });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const d15Anchor390 = await page.evaluate(() => {
      const p = document.querySelector('.d15-cap-fixed');
      const root = document.querySelector('.d15-root');
      const cs = getComputedStyle(p);
      return {
        bg: cs.backgroundColor,
        rootBg: getComputedStyle(root).backgroundColor,
        text: (p.textContent || '').trim(),
        cap: p.getAttribute('data-d15-cap'),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'd15-anchor-390.png') });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(400);

    check('D-15 neo P hiển thị đúng màu #517FA5 (không phải nền xám #777777) ở 1920 và 390',
      d15Anchor1920.bg === 'rgb(81, 127, 165)' && d15Anchor1920.rootBg === 'rgb(119, 119, 119)' &&
      d15Anchor1920.text === 'P' && d15Anchor1920.cap === 'P' &&
      d15Anchor390.bg === 'rgb(81, 127, 165)' && d15Anchor390.rootBg === 'rgb(119, 119, 119)' &&
      d15Anchor390.text === 'P' && d15Anchor390.cap === 'P',
      `1920 bg=${d15Anchor1920.bg}, root=${d15Anchor1920.rootBg}, text=${d15Anchor1920.text}; ` +
      `390 bg=${d15Anchor390.bg}, root=${d15Anchor390.rootBg}, text=${d15Anchor390.text}`);

    // Bàn phím: Enter chọn cap trong khay, Space trên ô đích đặt cap.
    await page.evaluate(() => document.querySelector('#d15-tray [data-d15-cap="1"]')?.focus());
    await page.keyboard.press('Enter');
    const d15KbSelect = await page.evaluate(() => ({
      selected: !!document.querySelector('#d15-tray [data-d15-cap="1"].is-selected'),
      count: document.querySelectorAll('.d15-cap.is-selected').length,
    }));
    await page.evaluate(() => document.querySelector('.d15-slots [data-slot="1"]')?.focus());
    await page.keyboard.press(' ');
    await page.waitForTimeout(100);
    const d15KbPlace = await page.evaluate(() => ({
      slot1: document.querySelector('.d15-slots [data-slot="1"] [data-d15-cap]')?.getAttribute('data-d15-cap'),
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
      tray: document.querySelectorAll('#d15-tray [data-d15-cap]').length,
    }));
    await page.evaluate(() => document.getElementById('d15-undo').click());
    await page.waitForTimeout(100);
    const d15KbUndo = await page.evaluate(() => ({
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
      tray: document.querySelectorAll('#d15-tray [data-d15-cap]').length,
    }));
    check('D-15 keyboard: Enter chọn cap, Space trên ô đích đặt cap (Undo trả lại khay)',
      d15KbSelect.selected && d15KbSelect.count === 1 &&
      d15KbPlace.slot1 === '1' && d15KbPlace.filled === 1 && d15KbPlace.tray === 14 &&
      d15KbUndo.filled === 0 && d15KbUndo.tray === 15,
      `select=${d15KbSelect.selected}/${d15KbSelect.count}, ` +
      `place=${d15KbPlace.slot1}/${d15KbPlace.filled}/${d15KbPlace.tray}, ` +
      `undo=${d15KbUndo.filled}/${d15KbUndo.tray}`);

    // Kéo-thả Pointer Events: cap 1 từ khay → ô 1.
    await page.locator('#d15-tray [data-d15-cap="1"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const dragBoxes = await page.evaluate(() => {
      const cap = document.querySelector('#d15-tray [data-d15-cap="1"]');
      const slot = document.querySelector('.d15-slots [data-slot="1"]');
      const c = cap.getBoundingClientRect();
      const s = slot.getBoundingClientRect();
      const cx = c.x + c.width / 2;
      const cy = c.y + c.height / 2;
      const top = document.elementFromPoint(cx, cy);
      const topSvg = top && top.closest ? top.closest('svg') : null;
      const topBtn = top && top.closest ? top.closest('button, a') : null;
      const topRect = top ? top.getBoundingClientRect() : null;
      return {
        cap: { x: cx, y: cy },
        slot: { x: s.x + s.width / 2, y: s.y + s.height / 2 },
        capRect: { x: c.x, y: c.y, w: c.width, h: c.height },
        topTag: top ? top.tagName : '',
        topClass: top ? String(top.className || '').slice(0, 60) : '',
        topCap: top && top.getAttribute ? top.getAttribute('data-d15-cap') : null,
        topSvgId: topSvg ? (topSvg.id || '') : '',
        topSvgClass: topSvg ? (topSvg.getAttribute('class') || '') : '',
        topBtnId: topBtn ? (topBtn.id || '') : '',
        topParent: top && top.parentElement ? `${top.parentElement.tagName}#${top.parentElement.id || ''}.${top.parentElement.className || ''}`.slice(0, 100) : '',
        topRect: topRect ? { x: Math.round(topRect.x), y: Math.round(topRect.y), w: Math.round(topRect.width), h: Math.round(topRect.height) } : null,
      };
    });
    await page.mouse.move(dragBoxes.cap.x, dragBoxes.cap.y);
    await page.mouse.down();
    await page.mouse.move(dragBoxes.slot.x, dragBoxes.slot.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const d15Dragged = await page.evaluate(() => ({
      cap1InSlot1: !!document.querySelector('.d15-slots [data-slot="1"] [data-d15-cap="1"]'),
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
      next: window.__d15Next,
      prev: window.__d15Prev,
      step: window.__state.stepIndex,
    }));
    check('D-15: kéo-thả Pointer Events từ khay vào ô, không kích hoạt app:next/app:prev',
      d15Dragged.cap1InSlot1 && d15Dragged.filled === 1 &&
      d15Dragged.next === 0 && d15Dragged.prev === 0 && d15Dragged.step === 0,
      `cap1=${d15Dragged.cap1InSlot1}, filled=${d15Dragged.filled}, ` +
      `next/prev=${d15Dragged.next}/${d15Dragged.prev}, step=${d15Dragged.step}, ` +
      `capRect=${JSON.stringify(dragBoxes.capRect)}, top=${dragBoxes.topTag}.${dragBoxes.topClass}/cap=${dragBoxes.topCap}, ` +
      `topSvg=${dragBoxes.topSvgId}/${dragBoxes.topSvgClass}, topBtn=${dragBoxes.topBtnId}, ` +
      `topParent=${dragBoxes.topParent}, topRect=${JSON.stringify(dragBoxes.topRect)}`);

    // Nếu môi trường CI không nhận drag (đã báo FAIL ở check trên), vẫn đặt
    // cap 1 bằng click để các bước sau kiểm tra được đầy đủ; không che FAIL.
    if (!d15Dragged.cap1InSlot1) {
      await page.evaluate(() => {
        const cap = document.querySelector('#d15-tray [data-d15-cap="1"]');
        if (cap) cap.click();
        const slot = document.querySelector('.d15-slots [data-slot="1"]');
        if (slot) slot.click();
      });
      await page.waitForTimeout(120);
    }

    // Click-to-place 14 mảnh còn lại theo thứ tự chuẩn.
    for (let i = 2; i <= 15; i++) {
      await page.evaluate((cap) => {
        const el = document.querySelector(`#d15-tray [data-d15-cap="${cap}"]`);
        if (el) el.click();
      }, String(i));
      await page.waitForTimeout(20);
      await page.evaluate((slot) => {
        const el = document.querySelector(`.d15-slots [data-slot="${slot}"]`);
        if (el) el.click();
      }, i);
      await page.waitForTimeout(20);
    }
    const d15Full = await page.evaluate(() => ({
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
      finishDisabled: document.getElementById('d15-finish')?.disabled,
      next: window.__d15Next,
      prev: window.__d15Prev,
    }));
    check('D-15 click-to-place: đủ 15/15 ô mới bật Hoàn tất, không kích hoạt NEXT/PREV',
      d15Full.filled === 15 && d15Full.finishDisabled === false &&
      d15Full.next === 0 && d15Full.prev === 0,
      `filled=${d15Full.filled}, finishDisabled=${d15Full.finishDisabled}, next/prev=${d15Full.next}/${d15Full.prev}`);

    // Kéo hoán đổi 2 ô đã có mảnh (slot 1 ↔ slot 2).
    const swapBoxes = await page.evaluate(() => {
      const a = document.querySelector('.d15-slots [data-slot="1"] [data-d15-cap]');
      const b = document.querySelector('.d15-slots [data-slot="2"]');
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return {
        from: { x: ra.x + ra.width / 2, y: ra.y + ra.height / 2 },
        to: { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 },
      };
    });
    await page.mouse.move(swapBoxes.from.x, swapBoxes.from.y);
    await page.mouse.down();
    await page.mouse.move(swapBoxes.to.x, swapBoxes.to.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const d15Swapped = await page.evaluate(() => ({
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
      slot1: document.querySelector('.d15-slots [data-slot="1"] [data-d15-cap]')?.getAttribute('data-d15-cap'),
      slot2: document.querySelector('.d15-slots [data-slot="2"] [data-d15-cap]')?.getAttribute('data-d15-cap'),
      next: window.__d15Next,
      prev: window.__d15Prev,
    }));
    check('D-15: kéo hoán đổi 2 mảnh trên rãnh, vẫn đủ 15/15 và không NEXT/PREV',
      d15Swapped.filled === 15 && d15Swapped.slot1 === '2' && d15Swapped.slot2 === '1' &&
      d15Swapped.next === 0 && d15Swapped.prev === 0,
      `filled=${d15Swapped.filled}, slot1=${d15Swapped.slot1}, slot2=${d15Swapped.slot2}, next/prev=${d15Swapped.next}/${d15Swapped.prev}`);

    // Hoàn tất OD → kết quả + biểu đồ 3 lớp + toggle trục + export + banner.
    await page.evaluate(() => document.getElementById('d15-finish').click());
    await page.waitForTimeout(500);
    const d15Result = await page.evaluate(() => ({
      hasResult: !!document.querySelector('[data-test="d15-result"]'),
      layers: Array.from(document.querySelectorAll('[data-test="d15-svg"] [data-layer]')).map((e) => e.getAttribute('data-layer')),
      axisToggles: document.querySelectorAll('.d15-axis-toggle input').length,
      disclaimer: (document.querySelector('[data-test="d15-disclaimer"]')?.textContent || '').trim(),
      continueOS: !!document.getElementById('d15-continue-os'),
      save: !!document.getElementById('d15-save'),
      saveStyle: (() => {
        const b = document.getElementById('d15-save');
        if (!b) return null;
        const cs = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        return { bg: cs.backgroundColor, height: r.height, cls: b.className };
      })(),
      classification: (document.querySelector('.d15-badge-class')?.textContent || '').trim(),
    }));
    check('D-15 nút Lưu xanh lá vt-btn--save, cao ≥44px',
      !!d15Result.saveStyle && /vt-btn--save/.test(d15Result.saveStyle.cls) &&
      d15Result.saveStyle.bg === 'rgb(6, 95, 70)' && d15Result.saveStyle.height >= 44,
      `cls="${d15Result.saveStyle?.cls}", bg=${d15Result.saveStyle?.bg}, h=${d15Result.saveStyle?.height}`);
    await page.evaluate(() => document.getElementById('d15-axis-protan').click());
    await page.waitForTimeout(100);
    const d15Axis = await page.evaluate(() => ({
      display: getComputedStyle(document.querySelector('[data-axis-line="protan"]')).display,
    }));
    await page.evaluate(() => document.getElementById('d15-export-svg').click());
    await page.waitForTimeout(250);
    await page.evaluate(() => document.getElementById('d15-export-png').click());
    // [FLAKE-1] Chờ xuất PNG hoàn tất thay vì ngủ 1500ms.
    await waitForUi(page, 'D-15: xuất PNG hoàn tất (__d15LastExport.png = true)',
      () => !!(window.__d15LastExport && window.__d15LastExport.png === true), null, 10000);
    const d15Export = await page.evaluate(() => window.__d15LastExport || {});
    check('D-15 kết quả: SVG 3 lớp + toggle 3 trục + xuất SVG/PNG + banner miễn trừ',
      d15Result.hasResult &&
      ['ring', 'path', 'axes'].every((l) => d15Result.layers.includes(l)) &&
      d15Result.axisToggles === 3 && d15Axis.display !== 'none' &&
      d15Result.continueOS && d15Result.save &&
      /Miễn trừ y khoa/i.test(d15Result.disclaimer) &&
      d15Export.svg === true && d15Export.png === true,
      `layers=${d15Result.layers.join(',')}, toggles=${d15Result.axisToggles}, ` +
      `axis=${d15Axis.display}, export=${JSON.stringify(d15Export)}, ` +
      `class="${d15Result.classification}", disclaimer=${/Miễn trừ y khoa/i.test(d15Result.disclaimer)}`);

    // Lưu OD vào EMR.
    await page.evaluate(() => document.getElementById('d15-save').click());
    await page.waitForTimeout(500);
    const d15SavedOD = await page.evaluate(() => ({
      results: window.__currentExam.results.filter((r) => r.test_type === 'Farnsworth D-15').length,
      records: window.__currentExam.therapy_records
        .filter((r) => String(r.test_id || '').startsWith('color-vision-'))
        .map((r) => ({ id: r.test_id, name: r.gameName, cat: r.category })),
      comboNames: window.__currentExam.therapy_records
        .filter((r) => String(r.test_id || '').startsWith('color-vision-'))
        .filter((r) => /Combo/i.test(r.gameName || '')).length,
    }));
    check('D-15 EMR: lưu OD đúng test_id color-vision-d15, không dính Combo Nhược Thị',
      d15SavedOD.results === 1 && d15SavedOD.records.length === 1 &&
      d15SavedOD.records[0].id === 'color-vision-d15' &&
      d15SavedOD.records[0].name === 'Khám sắc giác D-15' &&
      d15SavedOD.records[0].cat === 'diagnostic_color' &&
      d15SavedOD.comboNames === 0,
      `results=${d15SavedOD.results}, records=${JSON.stringify(d15SavedOD.records)}, combo=${d15SavedOD.comboNames}`);

    // Tiếp tục OS với mẫu Protan để kiểm tra so sánh song song + bất đối xứng.
    await page.evaluate(() => document.getElementById('d15-continue-os').click());
    await page.waitForTimeout(350);
    const d15OSStart = await page.evaluate(() => ({
      title: (document.querySelector('.d15-test-title')?.textContent || '').trim(),
      tray: document.querySelectorAll('#d15-tray [data-d15-cap]').length,
      filled: document.querySelectorAll('.d15-slot.is-filled').length,
    }));
    const d15Protan = ['15', '1', '14', '2', '13', '12', '3', '4', '11', '10', '5', '9', '6', '8', '7'];
    for (let i = 0; i < 15; i++) {
      await page.evaluate((cap) => {
        const el = document.querySelector(`#d15-tray [data-d15-cap="${cap}"]`);
        if (el) el.click();
      }, d15Protan[i]);
      await page.waitForTimeout(18);
      await page.evaluate((slot) => {
        const el = document.querySelector(`.d15-slots [data-slot="${slot}"]`);
        if (el) el.click();
      }, i + 1);
      await page.waitForTimeout(18);
    }
    await page.evaluate(() => document.getElementById('d15-finish').click());
    await page.waitForTimeout(600);
    const d15Compare = await page.evaluate(() => ({
      hasCompare: !!document.querySelector('[data-test="d15-compare"]'),
      svgs: document.querySelectorAll('[data-test="d15-compare"] [data-test="d15-svg"]').length,
      asym: (document.querySelector('[data-test="d15-asymmetry"]')?.textContent || '').trim(),
      osTitle: (document.querySelector('.d15-result-header h1')?.textContent || '').trim(),
      save: !!document.getElementById('d15-save'),
    }));
    await page.evaluate(() => document.getElementById('d15-save').click());
    await page.waitForTimeout(500);
    const d15Records = await page.evaluate(() => ({
      colorRecords: window.__currentExam.therapy_records
        .filter((r) => String(r.test_id || '').startsWith('color-vision-')).length,
      results: window.__currentExam.results.filter((r) => r.test_type === 'Farnsworth D-15').length,
      comboPlagued: window.__currentExam.therapy_records
        .filter((r) => String(r.test_id || '').startsWith('color-vision-'))
        .filter((r) => /Combo/i.test(r.gameName || '')).length,
    }));
    check('D-15 OD vs OS: đủ 2 biểu đồ song song + cảnh báo bất đối xứng, lưu đủ 2 mắt',
      d15OSStart.tray === 15 && d15OSStart.filled === 0 && /OS/.test(d15OSStart.title) &&
      d15Compare.hasCompare && d15Compare.svgs === 2 &&
      /Bất đối xứng/i.test(d15Compare.asym) && /OS/.test(d15Compare.osTitle) &&
      d15Records.colorRecords === 2 && d15Records.results === 2 && d15Records.comboPlagued === 0,
      `OS tray=${d15OSStart.tray}/${d15OSStart.filled}, compare=${d15Compare.hasCompare}, svgs=${d15Compare.svgs}, ` +
      `asym="${d15Compare.asym.slice(0, 40)}", records=${d15Records.colorRecords}, combo=${d15Records.comboPlagued}`);

    // Nhận định lâm sàng + lọc D-15 khỏi bảng Phần II (Huấn luyện thị giác).
    const d15Report = await page.evaluate(() => {
      const interp = window.examSessionManager.getClinicalInterpretation({
        test_type: 'Farnsworth D-15',
        clinical_metrics: {
          'Phân loại': 'protan', 'C-index': 2.7, 'S-index': 5.1,
          'Đường cắt lớn': 5, 'Độ tin cậy': 'medium',
        },
      });
      const now = Date.now();
      const html = window.generateTherapyReportHTML('SMOKE_LOCAL', [
        { test_id: 'color-vision-d15', gameName: 'Khám sắc giác D-15', timestamp: now, durationSeconds: 10, metrics: { customData: { 'Phân loại': 'protan' } } },
        { test_id: 'm1', gameName: 'M1: Hứng hạt', timestamp: now, durationSeconds: 10, metrics: { customData: { hits: 8, misses: 2, completionRate: 80, passed: true } } },
      ]);
      return {
        interp,
        hasD15: /Khám sắc giác D-15/.test(html),
        hasM1: /M1: Hứng hạt/.test(html),
      };
    });
    check('D-15 báo cáo: nhận định Farnsworth tự động + lọc khỏi bảng Phần II (không gán ĐẠT/CHƯA ĐẠT)',
      /Protan/i.test(d15Report.interp) && /C-index/.test(d15Report.interp) &&
      d15Report.hasD15 === false && d15Report.hasM1 === true,
      `interp="${d15Report.interp.slice(0, 80)}", hasD15=${d15Report.hasD15}, hasM1=${d15Report.hasM1}`);

    // Dashboard: nhóm riêng C-index, không rơi nhánh generic.
    await page.evaluate(() => window.openDashboard());
    // [FLAKE-1] Chờ thẻ dashboard + Chart instance thay vì ngủ 1300ms.
    await waitForUi(page, 'Dashboard D-15: thẻ chart + Chart.js instance sẵn sàng',
      () => {
        const cards = Array.from(document.querySelectorAll('.dashboard-chart-card'));
        return cards.length > 0 && cards.every((c) => {
          const cv = c.querySelector('canvas');
          return !!(window.Chart && window.Chart.getChart && window.Chart.getChart(cv));
        });
      }, null, 8000);
    await page.evaluate(() => window.renderDashboard('Khám sắc giác D-15'));
    await page.waitForTimeout(600);
    const d15Dash = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.dashboard-chart-card'));
      return cards.map((card) => {
        const canvas = card.querySelector('canvas');
        const chart = (window.Chart && window.Chart.getChart) ? window.Chart.getChart(canvas) : null;
        return {
          title: (card.querySelector('h4')?.textContent || '').trim(),
          datasets: chart ? chart.data.datasets.map((d) => ({ label: d.label, data: d.data })) : [],
        };
      });
    });
    const d15Card = d15Dash.find((c) => /Khám sắc giác D-15/.test(c.title));
    const d15C = d15Card && d15Card.datasets.find((d) => /C-index/i.test(d.label));
    const d15Generic = d15Dash.some((c) => /viewport|px_per_mm|width_px|device_pixel_ratio/i.test(c.title) ||
      c.datasets.some((d) => /viewport|px_per_mm|width_px|device_pixel_ratio/i.test(d.label)));
    check('D-15 Dashboard: nhóm riêng vẽ C-index theo thời gian, không rơi nhánh generic',
      !!d15Card && !!d15C && d15C.data.some((v) => Number.isFinite(Number(v))) && !d15Generic,
      `card=${d15Card ? d15Card.title : 'none'}, C=${d15C ? JSON.stringify(d15C.data) : 'none'}, generic=${d15Generic}`);
    await page.evaluate(() => window.closeDashboard());
    await page.waitForTimeout(400);

    // Regression: rời D-15 sang bảng thị lực Xa → filter khôi phục, resume input,
    // click glyph vẫn NEXT/PREV.
    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    const d15Reg = await page.evaluate(() => ({
      filter: getComputedStyle(document.getElementById('app')).filter,
      suspended: !!window.universalInput?.isSuspended,
      glyph: !!document.querySelector('.va-optotype-glyph'),
      test: window.__state.currentTest,
      step: window.__state.stepIndex,
    }));
    let d15GlyphStep = null;
    if (d15Reg.glyph) {
      const before = await page.evaluate(() => window.__state.stepIndex);
      await page.locator('.va-optotype-glyph').first().click({ button: 'left' });
      await page.waitForTimeout(450);
      const after = await page.evaluate(() => window.__state.stepIndex);
      d15GlyphStep = { before, after };
    }
    check('D-15 regression: rời bài khôi phục filter DisplayManager + resume UniversalInput, glyph vẫn NEXT',
      /contrast\(1\.35\)/.test(d15Reg.filter) && d15Reg.suspended === false &&
      d15Reg.test === 'far-vision-unified' && d15Reg.glyph &&
      d15GlyphStep && d15GlyphStep.after === d15GlyphStep.before + 1,
      `filter="${d15Reg.filter}", suspended=${d15Reg.suspended}, test=${d15Reg.test}, ` +
      `glyph=${d15GlyphStep ? `${d15GlyphStep.before}→${d15GlyphStep.after}` : 'none'}`);
    await page.evaluate(() => window.__displayManager.applyPreset('standard'));

    // D-15 mobile 390×844: không tràn ngang, nút chính không bị menu che.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(700);
    await openTest('color-vision-d15');
    const d15Mobile = await page.evaluate(() => {
      const start = document.getElementById('d15-start-btn')?.getBoundingClientRect();
      const menu = document.getElementById('menu-toggle-btn')?.getBoundingClientRect();
      const overlap = !!(start && menu &&
        start.left < menu.right && start.right > menu.left &&
        start.top < menu.bottom && start.bottom > menu.top);
      return {
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        startVisible: !!start && start.width > 0 && start.height > 0,
        overlap,
        root: !!document.querySelector('.d15-root'),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'd15-390.png') });
    check('D-15 390×844: không tràn ngang (≤2px), nút Bắt đầu hiện và không bị #menu-toggle-btn che',
      d15Mobile.root && d15Mobile.overflowX <= 2 && d15Mobile.startVisible && !d15Mobile.overlap,
      `overflowX=${d15Mobile.overflowX}, start=${d15Mobile.startVisible}, overlap=${d15Mobile.overlap}`);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);

    // Pre-B9 Đợt C #10 — D-15: tùy chọn ẩn checklist môi trường 15 ngày.
    await page.evaluate(() => {
      localStorage.removeItem('vision-color-pretest-hide-checklist');
      window.__prefOrigFp = window.getCalibrationScreenFingerprint;
      window.__currentExam = {
        patientId: 'SMOKE_PREF_D15', patientName: 'Pref D15', startTime: 1000,
        results: [], therapy_records: [],
      };
    });
    await openTest('color-vision-d15');
    await page.waitForTimeout(200);
    const d15PrefBefore = await page.evaluate(() => ({
      checks: document.querySelectorAll('.d15-check input').length,
      hasOpt: !!document.querySelector('[data-test="d15-hide-checklist"]'),
    }));
    await page.evaluate(() => {
      const cb = document.querySelector('[data-test="d15-hide-checklist"]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const d15Hidden = await page.evaluate(() => ({
      checks: document.querySelectorAll('.d15-check input').length,
      optChecked: !!document.querySelector('[data-test="d15-hide-checklist"]')?.checked,
      grays: document.querySelectorAll('.d15-gray').length,
      calib: !!document.getElementById('d15-calib-btn'),
      eye: !!document.getElementById('d15-eye'),
      correction: !!document.getElementById('d15-correction'),
      pref: JSON.parse(localStorage.getItem('vision-color-pretest-hide-checklist') || 'null'),
      fp: window.getCalibrationScreenFingerprint(),
      now: Date.now(),
    }));
    check('D-15: tùy chọn ẩn checklist 15 ngày chỉ ẩn checklist, vẫn chọn mắt/kính + lưu hạn 15 ngày',
      d15PrefBefore.checks === 4 && d15PrefBefore.hasOpt &&
      d15Hidden.checks === 0 && d15Hidden.optChecked && d15Hidden.grays === 8 &&
      d15Hidden.calib && d15Hidden.eye && d15Hidden.correction && d15Hidden.pref &&
      d15Hidden.pref.fingerprint === d15Hidden.fp &&
      Math.abs((d15Hidden.pref.until - d15Hidden.now) - 15 * 24 * 60 * 60 * 1000) < 60000,
      `before=${d15PrefBefore.checks}/${d15PrefBefore.hasOpt}, hidden=${d15Hidden.checks}, ` +
      `opt=${d15Hidden.optChecked}, grays=${d15Hidden.grays}, eye=${d15Hidden.eye}, corr=${d15Hidden.correction}, ` +
      `pref=${JSON.stringify(d15Hidden.pref)}`);

    await page.evaluate(() => {
      document.getElementById('d15-lum-pass')?.click();
      const eye = document.getElementById('d15-eye');
      eye.value = 'OS';
      eye.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const d15HiddenReady = await page.evaluate(() => ({
      disabled: document.getElementById('d15-start-btn')?.disabled,
      eye: document.getElementById('d15-eye')?.value,
    }));
    check('D-15: khi ẩn checklist vẫn chọn mắt + đủ thang xám là bắt đầu được',
      d15HiddenReady.disabled === false && d15HiddenReady.eye === 'OS',
      `disabled=${d15HiddenReady.disabled}, eye=${d15HiddenReady.eye}`);

    // Đổi màn hình fingerprint → checklist phải hiện lại.
    await page.evaluate(() => {
      window.getCalibrationScreenFingerprint = () => 'DIFFERENT-SCREEN@1';
    });
    await openTest('color-vision-d15');
    await page.waitForTimeout(200);
    const d15FpChanged = await page.evaluate(() => ({
      checks: document.querySelectorAll('.d15-check input').length,
      pref: localStorage.getItem('vision-color-pretest-hide-checklist'),
    }));
    check('D-15: đổi màn hình fingerprint → checklist hiện lại, xóa tùy chọn ẩn',
      d15FpChanged.checks === 4 && d15FpChanged.pref === null,
      `checks=${d15FpChanged.checks}, pref=${d15FpChanged.pref}`);

    // Hết 15 ngày → checklist phải hiện lại.
    await page.evaluate(() => {
      window.getCalibrationScreenFingerprint = window.__prefOrigFp;
      localStorage.setItem('vision-color-pretest-hide-checklist', JSON.stringify({
        until: Date.now() - 1000,
        fingerprint: window.getCalibrationScreenFingerprint(),
      }));
    });
    await openTest('color-vision-d15');
    await page.waitForTimeout(200);
    const d15Expired = await page.evaluate(() => ({
      checks: document.querySelectorAll('.d15-check input').length,
      pref: localStorage.getItem('vision-color-pretest-hide-checklist'),
    }));
    check('D-15: hết 15 ngày → checklist hiện lại và xóa tùy chọn hết hạn',
      d15Expired.checks === 4 && d15Expired.pref === null,
      `checks=${d15Expired.checks}, pref=${d15Expired.pref}`);
    await page.evaluate(() => localStorage.removeItem('vision-color-pretest-hide-checklist'));

    // ================================================================
    // HRR-Style Color Vision (v2.2) — SPEC-HRR.md
    // ================================================================
    await page.evaluate(() => {
      window.__hrrNext = 0;
      window.__hrrPrev = 0;
      window.__hrrSaved = 0;
      document.addEventListener('app:next', () => { window.__hrrNext++; });
      document.addEventListener('app:prev', () => { window.__hrrPrev++; });
      document.addEventListener('visionTestCompleted', (e) => {
        if (e.detail && e.detail.test_id === 'retina-hrr') window.__hrrSaved++;
      });
      // Dọn overlay từ block D-15 trước khi thao tác.
      const lobby = document.getElementById('therapeutic-lobby');
      const closeLobby = document.getElementById('btn-close-lobby');
      if (lobby && closeLobby && lobby.offsetParent !== null) closeLobby.click();
      if (typeof window.ensureDiagnosticWorkspace === 'function') window.ensureDiagnosticWorkspace();
      // Dọn module D-15 đang mở trước khi bật filter, tránh cleanup của nó
      // khôi phục preset cũ đè lên highContrast vừa đặt.
      const prevMod = window.__getTestModule && window.__getTestModule(window.__state.currentTest);
      if (prevMod && typeof prevMod.cleanup === 'function') {
        try { prevMod.cleanup(); } catch (e) { /* ignore */ }
      }
      // Bật filter để kiểm tra Color-Safety Guard tạm tắt + cleanup khôi phục.
      window.__displayManager.applyPreset('highContrast');
      window.__currentExam = {
        patientId: 'SMOKE_HRR', patientName: 'Smoke HRR', results: [], therapy_records: [],
      };
    });
    await page.waitForTimeout(400);
    await openTest('retina-hrr');
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('display-board')?.scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(300);

    const hrrOpen = await page.evaluate(() => ({
      test: window.__state.currentTest,
      distance: window.__calibrator.distanceM,
      root: !!document.querySelector('[data-test="hrr-root"]'),
      pretest: !!document.querySelector('[data-test="hrr-pretest"]'),
      grays: document.querySelectorAll('.hrr-gray').length,
      checks: document.querySelectorAll('.hrr-check input').length,
      mode: document.querySelector('.hrr-mode-btn.is-active')?.getAttribute('data-mode'),
      startDisabled: document.getElementById('hrr-start-btn')?.disabled,
      filterApp: getComputedStyle(document.getElementById('app')).filter,
      filterMain: getComputedStyle(document.getElementById('main-area')).filter,
      badge: (document.querySelector('[data-test="hrr-filter-badge"]')?.textContent || '').trim(),
      suspended: !!window.universalInput?.isSuspended,
    }));
    check('HRR: mở đúng module, áp NEAR 0.4 m (không kế thừa 4 m), tạm tắt filter, suspend UniversalInput',
      hrrOpen.test === 'retina-hrr' &&
      Math.abs(hrrOpen.distance - 0.4) < 1e-6 &&
      hrrOpen.root && hrrOpen.pretest && hrrOpen.grays === 8 && hrrOpen.checks === 4 &&
      hrrOpen.startDisabled === true && hrrOpen.mode === 'clinician' &&
      hrrOpen.filterApp === 'none' && hrrOpen.filterMain === 'none' &&
      /tạm tắt/i.test(hrrOpen.badge) && hrrOpen.suspended,
      `test=${hrrOpen.test}, dist=${hrrOpen.distance}, grays=${hrrOpen.grays}, checks=${hrrOpen.checks}, ` +
      `mode=${hrrOpen.mode}, filter=${hrrOpen.filterApp}/${hrrOpen.filterMain}, ` +
      `badge="${hrrOpen.badge}", suspended=${hrrOpen.suspended}`);

    // Chọn Direct Mode + thang xám + checklist → Bắt đầu.
    await page.evaluate(() => {
      document.querySelector('[data-test="hrr-mode-direct"]').click();
      document.getElementById('hrr-lum-pass').click();
      for (let i = 1; i <= 4; i++) {
        const cb = document.getElementById('hrr-check-' + i);
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const eye = document.getElementById('hrr-eye');
      eye.value = 'OD';
      eye.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(200);
    const hrrReady = await page.evaluate(() => ({
      startDisabled: document.getElementById('hrr-start-btn')?.disabled,
      mode: document.querySelector('.hrr-mode-btn.is-active')?.getAttribute('data-mode'),
      rel: (document.getElementById('hrr-reliability-preview')?.textContent || '').trim(),
    }));
    check('HRR tiền kiểm: Direct Mode + đủ thang xám + checklist → nút Bắt đầu bật, tin cậy Cao',
      hrrReady.startDisabled === false && hrrReady.mode === 'direct' && /Cao/i.test(hrrReady.rel),
      `startDisabled=${hrrReady.startDisabled}, mode=${hrrReady.mode}, rel="${hrrReady.rel}"`);

    await page.evaluate(() => document.getElementById('hrr-start-btn').click());
    await page.waitForTimeout(400);
    const hrrPlate1 = await page.evaluate(() => ({
      phase: document.querySelector('[data-test="hrr-root"]')?.getAttribute('data-phase'),
      plate: document.querySelector('[data-test="hrr-root"]')?.getAttribute('data-plate'),
      canvas: !!document.querySelector('[data-test="hrr-canvas"]'),
      direct: !!document.querySelector('[data-test="hrr-direct"]'),
      next: window.__hrrNext,
      prev: window.__hrrPrev,
    }));
    check('HRR làm bài: canvas HiDPI + khung 4 góc + nút ký hiệu, không kích hoạt NEXT/PREV',
      hrrPlate1.phase === 'demo' && hrrPlate1.plate === '1' && hrrPlate1.canvas &&
      hrrPlate1.direct && hrrPlate1.next === 0 && hrrPlate1.prev === 0,
      `phase=${hrrPlate1.phase}, plate=${hrrPlate1.plate}, canvas=${hrrPlate1.canvas}, ` +
      `direct=${hrrPlate1.direct}, next/prev=${hrrPlate1.next}/${hrrPlate1.prev}`);

    // P0: Backspace trong ô nhập (đang gõ tên bệnh nhân) không được rời bài.
    await page.evaluate(() => {
      window.__hrrBack = 0;
      window.__hrrBackHandler = () => { window.__hrrBack++; };
      document.addEventListener('app:back', window.__hrrBackHandler);
      const inp = document.createElement('input');
      inp.id = 'hrr-smoke-input';
      inp.value = 'Bệnh nhân';
      document.body.appendChild(inp);
      inp.focus();
    });
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(150);
    const hrrInputGuard = await page.evaluate(() => {
      const inp = document.getElementById('hrr-smoke-input');
      const out = {
        back: window.__hrrBack,
        phase: window.__getTestModule('retina-hrr')._phase,
        test: window.__state.currentTest,
        activeId: document.activeElement ? document.activeElement.id : '',
        value: inp ? inp.value : '',
      };
      document.removeEventListener('app:back', window.__hrrBackHandler);
      inp?.remove();
      return out;
    });
    check('HRR P0: Backspace trong INPUT không thoát bài / không mở confirm, vẫn gõ bình thường',
      hrrInputGuard.back === 0 && hrrInputGuard.phase === 'demo' &&
      hrrInputGuard.test === 'retina-hrr' && hrrInputGuard.activeId === 'hrr-smoke-input' &&
      hrrInputGuard.value === 'Bệnh nhâ',
      `back=${hrrInputGuard.back}, phase=${hrrInputGuard.phase}, test=${hrrInputGuard.test}, ` +
      `active="${hrrInputGuard.activeId}", value="${hrrInputGuard.value}"`);

    // Gate độ rõ ký hiệu — đo trên engine thật (cùng cổng 4b-1/4b-2 của unit test):
    // chấm ký hiệu lấy từ CHÍNH ma trận chung generateDotLayout, cùng phân bố cỡ với nền.
    const hrrEngine = await import('../modules/color_hrr_engine.js');
    const hrrShapeGate = (() => {
      const quads = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
      const radius = hrrEngine.SYMBOL_RADIUS;
      const seeds = Array.from({ length: 10 }, (_, i) => `ui-gate4b-${i}`);
      const layouts = seeds.map((seed) => hrrEngine.generateDotLayout({ seed }));
      const perShape = {};
      for (const shape of hrrEngine.SHAPES) perShape[shape] = Infinity;
      let symRadius = 0;
      let symCount = 0;
      let bgRadius = 0;
      let bgCount = 0;
      for (const layout of layouts) {
        const inSymbol = new Uint8Array(layout.points.length);
        for (const shape of hrrEngine.SHAPES) {
          for (const [qx, qy] of quads) {
            let count = 0;
            for (let i = 0; i < layout.points.length; i++) {
              const d = layout.points[i];
              if (!hrrEngine.isPointInShape(d.x, d.y, shape, qx, qy, radius)) continue;
              count += 1;
              inSymbol[i] = 1;
            }
            perShape[shape] = Math.min(perShape[shape], count);
          }
        }
        for (let i = 0; i < layout.points.length; i++) {
          const d = layout.points[i];
          if (inSymbol[i]) { symRadius += d.r; symCount += 1; }
          else { bgRadius += d.r; bgCount += 1; }
        }
      }
      const radiusRatio = (symRadius / symCount) / (bgRadius / bgCount);
      return { radiusRatio, perShape, minCount: Math.min(...Object.values(perShape)) };
    })();
    check('HRR ký hiệu rõ: ≥35 chấm/ký hiệu từ ma trận chung, cỡ chấm ký hiệu/nền trong ±15%',
      hrrShapeGate.minCount >= 35 && Math.abs(hrrShapeGate.radiusRatio - 1) <= 0.15 &&
      hrrShapeGate.perShape.circle >= 35 &&
      hrrShapeGate.perShape.cross >= 35 &&
      hrrShapeGate.perShape.triangle >= 35,
      `min chấm=${hrrShapeGate.minCount}, tỉ lệ bán kính=${hrrShapeGate.radiusRatio.toFixed(4)}, ` +
      `chấm=${Object.entries(hrrShapeGate.perShape).map(([k, v]) => `${k}:${v}`).join(', ')}`);

    // Thứ tự chọn: HÌNH TRƯỚC, GÓC PHẦN TƯ SAU. Góc bị vô hiệu hoá tới khi
    // chọn hình; chạm góc khi chưa chọn hình không ghi/không xoá đáp án.
    const hrrOrder = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const quad = (q) => document.querySelector(`[data-test="hrr-quad-${q}"]`);
      const shape = (s) => document.querySelector(`[data-test="hrr-shape-${s}"]`);
      const state = () => ({
        answers: m._answers.map((a) => ({ shape: a.shape, quadrant: a.quadrant })),
        selected: m._selectedShape,
        disabled: quad('TL') ? quad('TL').disabled : null,
        aria: quad('TL') ? quad('TL').getAttribute('aria-disabled') : null,
        status: (document.getElementById('hrr-answer-status')?.textContent || '').trim(),
      });
      const before = state();
      quad('TL')?.click(); // chưa chọn hình → không ghi gì
      const afterNoShape = state();
      shape('circle')?.click(); // chọn hình → góc bật
      const afterSelect = state();
      quad('TL')?.click(); // gán vào góc rồi reset lựa chọn
      const afterAssign = state();
      quad('TR')?.click(); // lựa chọn đã reset → không ghi thêm/không xoá TL
      const afterStray = state();
      const clear = document.querySelector('[data-test="hrr-quad-clear-TL"]');
      const hasClear = !!clear;
      clear?.click(); // nút × xoá đáp án rõ ràng
      const afterClear = state();
      return { before, afterNoShape, afterSelect, afterAssign, afterStray, afterClear, hasClear };
    });
    check('HRR thứ tự: hình trước → góc sau; góc disabled tới khi chọn hình; không xoá âm thầm; nút × xoá rõ ràng',
      hrrOrder.before.disabled === true && hrrOrder.before.aria === 'true' &&
      /Chọn hình trước/.test(hrrOrder.before.status) && !/ngược lại/.test(hrrOrder.before.status) &&
      hrrOrder.afterNoShape.answers.length === 0 &&
      hrrOrder.afterSelect.disabled === false &&
      hrrOrder.afterAssign.answers.length === 1 &&
      hrrOrder.afterAssign.answers[0].shape === 'circle' &&
      hrrOrder.afterAssign.answers[0].quadrant === 'TL' &&
      hrrOrder.afterAssign.selected === null &&
      hrrOrder.afterStray.answers.length === 1 &&
      hrrOrder.afterStray.answers[0].quadrant === 'TL' &&
      hrrOrder.hasClear && hrrOrder.afterClear.answers.length === 0,
      `before(disabled=${hrrOrder.before.disabled}, aria=${hrrOrder.before.aria}, status="${hrrOrder.before.status}"), ` +
      `noShape=${hrrOrder.afterNoShape.answers.length}, selectDisabled=${hrrOrder.afterSelect.disabled}, ` +
      `assign=${JSON.stringify(hrrOrder.afterAssign.answers)}, selected=${hrrOrder.afterAssign.selected}, ` +
      `stray=${JSON.stringify(hrrOrder.afterStray.answers)}, clear=${hrrOrder.hasClear}/${hrrOrder.afterClear.answers.length}`);

    // Bố cục: vùng chọn hình ở TRÊN, vùng chọn góc ở DƯỚI, tách rõ 2 khu.
    const hrrLayout = await page.evaluate(() => {
      const direct = document.querySelector('[data-test="hrr-direct"]');
      if (!direct) return null;
      const shape = direct.querySelector('[data-test="hrr-section-shape"]');
      const quad = direct.querySelector('[data-test="hrr-section-quad"]');
      if (!shape || !quad) return { shape: !!shape, quad: !!quad };
      return {
        shape: true,
        quad: true,
        shapeFirst: (shape.compareDocumentPosition(quad) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        shapeTitle: shape.querySelector('.hrr-answer-section-title')?.textContent?.trim() || '',
        quadTitle: quad.querySelector('.hrr-answer-section-title')?.textContent?.trim() || '',
      };
    });
    check('HRR bố cục: vùng chọn hình ở trên, vùng chọn góc ở dưới, tách rõ 2 khu',
      hrrLayout && hrrLayout.shapeFirst &&
      /1.*Chọn hình/.test(hrrLayout.shapeTitle) &&
      /2.*Chọn góc/.test(hrrLayout.quadTitle),
      `shapeFirst=${hrrLayout?.shapeFirst}, shapeTitle="${hrrLayout?.shapeTitle}", quadTitle="${hrrLayout?.quadTitle}"`);

    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-shape-demo-1920.png') });

    // Bảng vuông kiểu HRR: ký hiệu ở giữa góc phần tư (±0.5) + chấm phủ kín 4 góc.
    const hrrGeometry = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const plate = m._currentPlate();
      const quadPos = { TL: [-0.5, -0.5], TR: [0.5, -0.5], BL: [-0.5, 0.5], BR: [0.5, 0.5] };
      const canvas = document.querySelector('[data-test="hrr-canvas"]');
      const g = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      const px = g.getImageData(0, 0, W, H).data;
      // Centroid + saturation pixel của ký hiệu demo (magenta #d91a99; nền xám).
      const satOf = (i) => {
        const mx = Math.max(px[i], px[i + 1], px[i + 2]);
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        return mx <= 0 ? 0 : (mx - mn) / mx;
      };
      let sx = 0, sy = 0, n = 0, demoMaxSat = 0, demoSatPixels = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          const r = px[i], gg = px[i + 1], b = px[i + 2];
          const s = satOf(i);
          if (r > 120 && r - gg > 60 && b - gg > 30 && s >= 0.6) {
            sx += x; sy += y; n++;
            if (s > demoMaxSat) demoMaxSat = s;
            if (s >= 0.6) demoSatPixels++;
          }
        }
      }
      const symbol = plate.symbols[0] || null;
      const expected = symbol ? quadPos[symbol.quadrant] : null;
      const centroid = n ? { x: (sx / n - W / 2) / (W / 2), y: (sy / n - H / 2) / (H / 2) } : null;
      const box = Math.max(4, Math.round(W * 0.12));
      const corners = {};
      for (const [name, x0, y0] of [
        ['TL', 0, 0], ['TR', W - box, 0], ['BL', 0, H - box], ['BR', W - box, H - box],
      ]) {
        let diff = 0, total = 0;
        for (let y = y0; y < y0 + box; y++) {
          for (let x = x0; x < x0 + box; x++) {
            const i = (y * W + x) * 4;
            // Nền khe bảng giờ là trắng #ffffff (surround #808080 vẫn ở ngoài canvas).
            const d = Math.abs(px[i] - 255) + Math.abs(px[i + 1] - 255) + Math.abs(px[i + 2] - 255);
            if (d > 12) diff++;
            total++;
          }
        }
        corners[name] = diff / total;
      }
      return {
        plate: plate.plate,
        shape: symbol && symbol.shape,
        quadrant: symbol && symbol.quadrant,
        centroid,
        expected,
        darkPixels: n,
        demoMaxSat,
        demoSatPixels,
        dev: centroid && expected
          ? Math.max(Math.abs(centroid.x - expected[0]), Math.abs(centroid.y - expected[1]))
          : null,
        corners,
        minCorner: Math.min(...Object.values(corners)),
        square: W === H,
        note: (document.querySelector('[data-test="hrr-size-note"]')?.textContent || '').trim(),
      };
    });
    check('HRR bảng vuông: ký hiệu plate 1 nằm giữa góc phần tư (|centroid|≈0.5, lệch <0.08) + chấm phủ kín 4 góc',
      hrrGeometry.square && hrrGeometry.dev != null && hrrGeometry.dev < 0.08 &&
      hrrGeometry.darkPixels > 50 && hrrGeometry.minCorner > 0.30 &&
      /Bảng mục tiêu/.test(hrrGeometry.note) && !/Đĩa/i.test(hrrGeometry.note),
      `plate=${hrrGeometry.plate}, ${hrrGeometry.shape}@${hrrGeometry.quadrant}, ` +
      `centroid=(${hrrGeometry.centroid?.x.toFixed(3)},${hrrGeometry.centroid?.y.toFixed(3)}) ` +
      `exp=(${hrrGeometry.expected?.join(',')}), dev=${hrrGeometry.dev?.toFixed(3)}, ` +
      `corners=${Object.entries(hrrGeometry.corners).map(([k, v]) => `${k}:${v.toFixed(2)}`).join(',')}, ` +
      `note="${hrrGeometry.note}"`);

    check('HRR Demo 1–3: ký hiệu màu hồng magenta đậm, saturation pixel trên canvas ≥0.60',
      hrrGeometry.demoMaxSat >= 0.60 && hrrGeometry.demoSatPixels > 50,
      `demoMaxSat=${hrrGeometry.demoMaxSat?.toFixed(3)}, pixels≥0.60=${hrrGeometry.demoSatPixels}`);

    // Chuyển tới bảng Sàng lọc #7, chụp 1920×1080 và đo saturation ký hiệu.
    const hrrToScreening = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      let guard = 0;
      while (m._currentPlate() && m._currentPlate().plate < 7 && guard < 10) {
        const p = m._currentPlate();
        if (!p.symbols.length) m._confirmPlate({ answers: [], no_shape: true });
        else {
          m._confirmPlate({
            answers: p.symbols.map((s) => ({ shape: s.shape, quadrant: s.quadrant })),
            no_shape: false,
          });
        }
        guard++;
      }
      return { plate: m._currentPlate()?.plate, steps: guard };
    });
    await page.waitForTimeout(500);
    const hrrScreenSat = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const plate = m._currentPlate();
      const canvas = document.querySelector('[data-test="hrr-canvas"]');
      const g = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      const px = g.getImageData(0, 0, W, H).data;
      const pos = { TL: [-0.5, -0.5], TR: [0.5, -0.5], BL: [-0.5, 0.5], BR: [0.5, 0.5] };
      const satOf = (i) => {
        const mx = Math.max(px[i], px[i + 1], px[i + 2]);
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        return mx <= 0 ? 0 : (mx - mn) / mx;
      };
      const symbols = (plate?.symbols || []).map((s) => {
        const [qx, qy] = pos[s.quadrant];
        const cx = (qx + 1) / 2 * W;
        const cy = (qy + 1) / 2 * H;
        // Quét trọn vùng ký hiệu (R_out = 1.10 * 0.38 ≈ 0.42) để không lọt vào
        // lỗ rỗng xám bên trong vòng tròn ○ / tam giác △ rỗng.
        const r = 0.42 * (W / 2);
        const r2 = r * r;
        let maxSat = 0;
        let saturated = 0;
        for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(H, Math.ceil(cy + r)); y++) {
          for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(W, Math.ceil(cx + r)); x++) {
            const dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy > r2) continue;
            const i = (y * W + x) * 4;
            const sat = satOf(i);
            if (sat > maxSat) maxSat = sat;
            if (sat >= 0.30) saturated++;
          }
        }
        return { shape: s.shape, quadrant: s.quadrant, maxSat, saturated };
      });
      // Nền khe thực tế trên canvas phải là giấy sáng #ffffff (không còn #808080).
      let bgMaxMinChannel = 0;
      let bgLightPixels = 0;
      for (let i = 0; i < px.length; i += 4) {
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        if (mn > bgMaxMinChannel) bgMaxMinChannel = mn;
        if (mn >= 230) bgLightPixels++;
      }
      return {
        plate: plate?.plate,
        symbols,
        minMaxSat: symbols.length ? Math.min(...symbols.map((s) => s.maxSat)) : 0,
        saturated: symbols.reduce((sum, s) => sum + s.saturated, 0),
        bgMaxMinChannel,
        bgLightShare: bgLightPixels / (W * H),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-screening-1920.png') });
    check('HRR Sàng lọc #7 @1920: ký hiệu có màu, saturation pixel ≥0.30, nền khe sáng (artifact hrr-screening-1920.png)',
      hrrToScreening.plate === 7 && hrrScreenSat.plate === 7 &&
      hrrScreenSat.minMaxSat >= 0.30 && hrrScreenSat.saturated > 100 &&
      hrrScreenSat.bgMaxMinChannel >= 230 && hrrScreenSat.bgLightShare >= 0.01,
      `plate=${hrrScreenSat.plate}, minMaxSat=${hrrScreenSat.minMaxSat.toFixed(3)}, ` +
      `pixels≥0.30=${hrrScreenSat.saturated}, nền sáng max=${hrrScreenSat.bgMaxMinChannel}, ` +
      `tỉ lệ nền sáng=${hrrScreenSat.bgLightShare.toFixed(3)}, ` +
      `chi tiết=${hrrScreenSat.symbols.map((s) => `${s.shape}@${s.quadrant}:${s.maxSat.toFixed(2)}`).join(',')}`);

    // Screenshot bảng chẩn đoán #11 @1920 (tạm đổi flow rồi trả lại đúng bảng #7).
    const hrrDiagSaved1920 = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const saved = { flow: m._flow.slice(), index: m._flowIndex };
      m._flow = [11];
      m._flowIndex = 0;
      m._lastRenderedPlate = null;
      m._renderPlate();
      return { saved, plate: m._currentPlate()?.plate };
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-shape-diagnostic-1920.png') });
    await page.evaluate((saved) => {
      const m = window.__getTestModule('retina-hrr');
      m._flow = saved.flow;
      m._flowIndex = saved.index;
      m._lastRenderedPlate = null;
      m._renderPlate();
    }, hrrDiagSaved1920.saved);
    await page.waitForTimeout(300);
    check('HRR screenshot bảng chẩn đoán #11 @1920 (hrr-shape-diagnostic-1920.png)',
      hrrDiagSaved1920.plate === 11,
      `plate=${hrrDiagSaved1920.plate}`);

    // OD: Demo (Blank #4 = Không thấy hình) + Screening đúng 6/6 → dừng sớm Normal.
    const hrrOd = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const answer = () => {
        const plate = m._currentPlate();
        if (!plate) return false;
        if (plate.symbols.length === 0) {
          document.getElementById('hrr-no-shape').click();
        } else {
          for (const s of plate.symbols) {
            document.querySelector(`[data-test="hrr-shape-${s.shape}"]`).click();
            document.querySelector(`[data-test="hrr-quad-${s.quadrant}"]`).click();
          }
        }
        document.getElementById('hrr-confirm').click();
        return true;
      };
      let guard = 0;
      while (m._phase !== 'summary' && guard < 30) { if (!answer()) break; guard++; }
      const r = m._results.OD;
      return {
        phase: m._phase,
        summary: !!document.querySelector('[data-test="hrr-summary"]'),
        cls: r?.score.classification,
        early: r?.score.early_stopped,
        responses: r?.responses.length,
        diagnostic: !!r?.score.diagnostic_rg.performed,
        demoPassed: r?.score.demo_passed,
        steps: guard,
      };
    });
    check('HRR OD: Demo 1–4 (Blank #4 đúng) + Screening 6/6 → dừng sớm Normal, không mở Diagnostic',
      hrrOd.phase === 'summary' && hrrOd.summary && hrrOd.cls === 'normal' &&
      hrrOd.early === true && hrrOd.demoPassed === true &&
      hrrOd.responses === 10 && hrrOd.diagnostic === false,
      `phase=${hrrOd.phase}, cls=${hrrOd.cls}, early=${hrrOd.early}, ` +
      `responses=${hrrOd.responses}, diagnostic=${hrrOd.diagnostic}, steps=${hrrOd.steps}`);

    // EMR guard: chưa mở phiên → cảnh báo + nút Bắt đầu khám, KHÔNG toast giả.
    await page.evaluate(() => {
      window.__currentExam = null;
      document.getElementById('hrr-save-btn').click();
    });
    await page.waitForTimeout(200);
    const hrrGuard = await page.evaluate(() => ({
      warn: (document.querySelector('[data-test="hrr-save-status"]')?.textContent || '').trim(),
      startBtn: !!document.querySelector('[data-test="hrr-start-exam-btn"]'),
      savedEvents: window.__hrrSaved,
      disabled: document.getElementById('hrr-save-btn')?.disabled,
    }));
    check('HRR EMR guard: chưa mở phiên → cảnh báo + nút Bắt đầu khám, không toast/không lưu giả',
      /Chưa mở phiên khám/i.test(hrrGuard.warn) && hrrGuard.startBtn &&
      hrrGuard.savedEvents === 0 && hrrGuard.disabled === false,
      `warn="${hrrGuard.warn.slice(0, 50)}", start=${hrrGuard.startBtn}, ` +
      `events=${hrrGuard.savedEvents}, disabled=${hrrGuard.disabled}`);

    // Mở phiên → lưu OD, khóa double-save, payload đúng.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: 'SMOKE_HRR', patientName: 'Smoke HRR', results: [], therapy_records: [],
      };
      document.getElementById('hrr-save-btn').click();
    });
    await page.waitForTimeout(300);
    const hrrSavedOd = await page.evaluate(() => {
      const btn = document.getElementById('hrr-save-btn');
      const before = window.__currentExam.results.length;
      btn.click();
      const r = window.__currentExam.results[0] || {};
      const h = r.hrr_data || {};
      return {
        results: window.__currentExam.results.length,
        double: window.__currentExam.results.length - before,
        disabled: btn.disabled,
        text: (btn.textContent || '').trim(),
        testType: r.test_type,
        testId: r.test_id,
        version: h.algorithm_version,
        hasPre: !!h.pretest_context,
        od: h.od && h.od.classification,
        os: h.os,
        events: window.__hrrSaved,
        comboRecords: window.__currentExam.therapy_records.filter((x) => /Combo/i.test(x.gameName || '')).length,
      };
    });
    check('HRR EMR: lưu OD đúng test_type/test_id + hrr_data, khóa double-save "Đã lưu ✓"',
      hrrSavedOd.results === 1 && hrrSavedOd.double === 0 && hrrSavedOd.disabled === true &&
      /Đã lưu/.test(hrrSavedOd.text) &&
      hrrSavedOd.testType === 'HRR Color Vision (Screening)' &&
      hrrSavedOd.testId === 'retina-hrr' && hrrSavedOd.version === 'hrr-style-v1' &&
      hrrSavedOd.hasPre && hrrSavedOd.od === 'normal' && hrrSavedOd.os == null &&
      hrrSavedOd.events === 1 && hrrSavedOd.comboRecords === 0,
      `results=${hrrSavedOd.results}, double=${hrrSavedOd.double}, disabled=${hrrSavedOd.disabled}, ` +
      `text="${hrrSavedOd.text}", type=${hrrSavedOd.testType}, od=${hrrSavedOd.od}, ` +
      `os=${hrrSavedOd.os}, events=${hrrSavedOd.events}`);

    // OS: cố tình sai Screening #7 → mở Diagnostic; hoàn tất → bất đối xứng.
    await page.evaluate(() => document.getElementById('hrr-continue-other').click());
    await page.waitForTimeout(300);
    const hrrOs = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const osPlates = (m._plateSets && m._plateSets.OS) || [];
      const answer = (wrong) => {
        const plate = m._currentPlate();
        if (!plate) return false;
        if (plate.symbols.length === 0) {
          document.getElementById('hrr-no-shape').click();
        } else if (wrong) {
          document.getElementById('hrr-no-shape').click();
        } else {
          for (const s of plate.symbols) {
            document.querySelector(`[data-test="hrr-shape-${s.shape}"]`).click();
            document.querySelector(`[data-test="hrr-quad-${s.quadrant}"]`).click();
          }
        }
        document.getElementById('hrr-confirm').click();
        return true;
      };
      let guard = 0;
      let sawDiagnostic = false;
      let diagnosticPlate = null;
      while (m._phase !== 'summary' && guard < 40) {
        const p = m._currentPlate();
        if (p && p.plate >= 11 && p.plate <= 20) { sawDiagnostic = true; diagnosticPlate = p.plate; }
        if (!answer(p && p.plate === 7)) break;
        guard++;
      }
      const os = m._results.OS;
      const odSig = (m._plateSets && m._plateSets.signatures && m._plateSets.signatures.OD) || '';
      const osSig = (m._plateSets && m._plateSets.signatures && m._plateSets.signatures.OS) || '';
      return {
        phase: m._phase,
        sawDiagnostic,
        diagnosticPlate,
        cls: os?.score.classification,
        sev: os?.score.severity_estimate,
        asym: m._computeAsymmetry(),
        odSig,
        osSig,
        signaturesDiffer: odSig !== osSig,
        asymText: (document.querySelector('[data-test="hrr-asymmetry"]')?.textContent || '').trim(),
        d15: !!document.getElementById('hrr-d15-btn'),
        redDesat: !!document.getElementById('hrr-red-desat-btn'),
        steps: guard,
      };
    });
    check('HRR nhánh lỗi: sai Screening R-G mở Diagnostic; OS bất thường → cảnh báo bất đối xứng + nút D-15, OD/OS khác bộ hình',
      hrrOs.phase === 'summary' && hrrOs.sawDiagnostic && hrrOs.cls === 'red_green_unclassified' &&
      hrrOs.asym === true && /Bất đối xứng/i.test(hrrOs.asymText) &&
      hrrOs.signaturesDiffer && hrrOs.d15 && hrrOs.redDesat,
      `phase=${hrrOs.phase}, sawDiag=${hrrOs.sawDiagnostic}@${hrrOs.diagnosticPlate}, ` +
      `cls=${hrrOs.cls}, sev=${hrrOs.sev}, asym=${hrrOs.asym}, diff=${hrrOs.signaturesDiffer}, ` +
      `d15=${hrrOs.d15}, redDesat=${hrrOs.redDesat}, steps=${hrrOs.steps}`);

    // Lưu OS: payload thứ 2 có đủ OD + OS + asymmetry_detected; nhận định có ⚠️.
    await page.evaluate(() => document.getElementById('hrr-save-btn').click());
    await page.waitForTimeout(300);
    const hrrSavedOs = await page.evaluate(() => {
      const list = window.__currentExam.results || [];
      const r = list[list.length - 1] || {};
      const h = r.hrr_data || {};
      const interp = window.examSessionManager.getClinicalInterpretation(r);
      return {
        results: list.length,
        hasOd: !!h.od, hasOs: !!h.os,
        asym: h.asymmetry_detected,
        rel: h.pretest_context && h.pretest_context.reliability_level,
        interp,
        events: window.__hrrSaved,
        hrrRecords: window.__currentExam.therapy_records.filter((x) => x.test_id === 'retina-hrr').length,
      };
    });
    check('HRR EMR OD+OS: payload đủ 2 mắt + asymmetry_detected + getClinicalInterpretation cảnh báo ⚠️',
      hrrSavedOs.results === 2 && hrrSavedOs.hasOd && hrrSavedOs.hasOs &&
      hrrSavedOs.asym === true && hrrSavedOs.rel === 'high' &&
      /⚠️/.test(hrrSavedOs.interp) && /Bất đối xứng/i.test(hrrSavedOs.interp) &&
      hrrSavedOs.events === 2 && hrrSavedOs.hrrRecords === 0,
      `results=${hrrSavedOs.results}, od=${hrrSavedOs.hasOd}, os=${hrrSavedOs.hasOs}, ` +
      `asym=${hrrSavedOs.asym}, rel=${hrrSavedOs.rel}, events=${hrrSavedOs.events}, ` +
      `interp="${hrrSavedOs.interp.slice(0, 80)}"`);

    // Regression: rời HRR sang bảng Xa → filter highContrast khôi phục + input resumed.
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(600);
    const hrrReg = await page.evaluate(() => ({
      filter: getComputedStyle(document.getElementById('app')).filter,
      suspended: !!window.universalInput?.isSuspended,
      test: window.__state.currentTest,
      svg: document.querySelectorAll('#display-board svg').length,
    }));
    check('HRR regression: rời bài khôi phục filter highContrast + resume UniversalInput',
      /contrast\(1\.35\)/.test(hrrReg.filter) && hrrReg.suspended === false &&
      hrrReg.test === 'far-vision-etdrs' && hrrReg.svg > 0,
      `filter="${hrrReg.filter}", suspended=${hrrReg.suspended}, test=${hrrReg.test}, svg=${hrrReg.svg}`);

    // Mobile 390×844: không tràn, nút ký hiệu/góc ≥ 44×44, không bị menu che.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await openTest('retina-hrr');
    await page.evaluate(() => {
      document.querySelector('[data-test="hrr-mode-direct"]').click();
      document.getElementById('hrr-lum-pass').click();
      for (let i = 1; i <= 4; i++) {
        const cb = document.getElementById('hrr-check-' + i);
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.getElementById('hrr-start-btn').click();
    });
    await page.waitForTimeout(500);
    const hrrMobile = await page.evaluate(() => {
      const root = document.querySelector('[data-test="hrr-root"]');
      const buttons = [...document.querySelectorAll(
        '[data-test="hrr-shape-circle"], [data-test="hrr-shape-cross"], [data-test="hrr-shape-triangle"], ' +
        '[data-test="hrr-quad-TL"], [data-test="hrr-quad-TR"], [data-test="hrr-quad-BL"], [data-test="hrr-quad-BR"], ' +
        '#hrr-no-shape, #hrr-confirm'
      )];
      const rects = buttons.map((b) => b.getBoundingClientRect());
      const menu = document.getElementById('menu-toggle-btn')?.getBoundingClientRect();
      const overlap = !!(menu && rects.some((r) => r.left < menu.right && r.right > menu.left &&
        r.top < menu.bottom && r.bottom > menu.top));
      return {
        overflowX: Math.max(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
        ),
        buttons: rects.length,
        minW: Math.min(...rects.map((r) => r.width)),
        minH: Math.min(...rects.map((r) => r.height)),
        overlap,
        canvas: !!document.querySelector('[data-test="hrr-canvas"]'),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-390.png') });
    check('HRR 390×844: overflowX ≤ 2, nút ký hiệu/góc ≥ 44×44, không bị menu che, artifact hrr-390.png',
      hrrMobile.canvas && hrrMobile.overflowX <= 2 && hrrMobile.buttons === 9 &&
      hrrMobile.minW >= 44 && hrrMobile.minH >= 44 && !hrrMobile.overlap,
      `overflowX=${hrrMobile.overflowX}, buttons=${hrrMobile.buttons}, ` +
      `min=${hrrMobile.minW.toFixed(1)}×${hrrMobile.minH.toFixed(1)}, overlap=${hrrMobile.overlap}`);
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-shape-demo-390.png') });

    // 390×844: tới bảng Sàng lọc #7, chụp artifact và đo saturation ký hiệu.
    const hrrMobileToScreening = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      let guard = 0;
      while (m._currentPlate() && m._currentPlate().plate < 7 && guard < 10) {
        const p = m._currentPlate();
        if (!p.symbols.length) m._confirmPlate({ answers: [], no_shape: true });
        else {
          m._confirmPlate({
            answers: p.symbols.map((s) => ({ shape: s.shape, quadrant: s.quadrant })),
            no_shape: false,
          });
        }
        guard++;
      }
      return { plate: m._currentPlate()?.plate, steps: guard };
    });
    await page.waitForTimeout(500);
    const hrrMobileScreenSat = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      const plate = m._currentPlate();
      const canvas = document.querySelector('[data-test="hrr-canvas"]');
      const g = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      const px = g.getImageData(0, 0, W, H).data;
      const pos = { TL: [-0.5, -0.5], TR: [0.5, -0.5], BL: [-0.5, 0.5], BR: [0.5, 0.5] };
      const satOf = (i) => {
        const mx = Math.max(px[i], px[i + 1], px[i + 2]);
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        return mx <= 0 ? 0 : (mx - mn) / mx;
      };
      const symbols = (plate?.symbols || []).map((s) => {
        const [qx, qy] = pos[s.quadrant];
        const cx = (qx + 1) / 2 * W;
        const cy = (qy + 1) / 2 * H;
        // Quét trọn vùng ký hiệu (R_out ≈ 0.42) để không lọt vào lỗ rỗng xám.
        const r = 0.42 * (W / 2);
        const r2 = r * r;
        let maxSat = 0;
        let saturated = 0;
        for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(H, Math.ceil(cy + r)); y++) {
          for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(W, Math.ceil(cx + r)); x++) {
            const dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy > r2) continue;
            const i = (y * W + x) * 4;
            const sat = satOf(i);
            if (sat > maxSat) maxSat = sat;
            if (sat >= 0.30) saturated++;
          }
        }
        return { shape: s.shape, quadrant: s.quadrant, maxSat, saturated };
      });
      // Nền khe thực tế trên canvas phải là giấy sáng #ffffff ở cả màn hình nhỏ.
      let bgMaxMinChannel = 0;
      let bgLightPixels = 0;
      for (let i = 0; i < px.length; i += 4) {
        const mn = Math.min(px[i], px[i + 1], px[i + 2]);
        if (mn > bgMaxMinChannel) bgMaxMinChannel = mn;
        if (mn >= 230) bgLightPixels++;
      }
      return {
        plate: plate?.plate,
        symbols,
        minMaxSat: symbols.length ? Math.min(...symbols.map((s) => s.maxSat)) : 0,
        saturated: symbols.reduce((sum, s) => sum + s.saturated, 0),
        bgMaxMinChannel,
        bgLightShare: bgLightPixels / (W * H),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-screening-390.png') });
    check('HRR Sàng lọc #7 @390×844: ký hiệu có màu, saturation pixel ≥0.30, nền khe sáng (artifact hrr-screening-390.png)',
      hrrMobileToScreening.plate === 7 && hrrMobileScreenSat.plate === 7 &&
      hrrMobileScreenSat.minMaxSat >= 0.30 && hrrMobileScreenSat.saturated > 30 &&
      hrrMobileScreenSat.bgMaxMinChannel >= 200 && hrrMobileScreenSat.bgLightShare >= 0.005,
      `plate=${hrrMobileScreenSat.plate}, minMaxSat=${hrrMobileScreenSat.minMaxSat.toFixed(3)}, ` +
      `pixels≥0.30=${hrrMobileScreenSat.saturated}, nền sáng max=${hrrMobileScreenSat.bgMaxMinChannel}, ` +
      `tỉ lệ nền sáng=${hrrMobileScreenSat.bgLightShare.toFixed(3)}, ` +
      `chi tiết=${hrrMobileScreenSat.symbols.map((s) => `${s.shape}@${s.quadrant}:${s.maxSat.toFixed(2)}`).join(',')}`);

    // Screenshot bảng chẩn đoán #11 @390 (ngay sau đây chuyển sang Ishihara).
    const hrrMobileDiag = await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      m._flow = [11];
      m._flowIndex = 0;
      m._lastRenderedPlate = null;
      m._renderPlate();
      return m._currentPlate()?.plate;
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'hrr-shape-diagnostic-390.png') });
    check('HRR screenshot bảng chẩn đoán #11 @390 (hrr-shape-diagnostic-390.png)',
      hrrMobileDiag === 11, `plate=${hrrMobileDiag}`);

    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__displayManager.applyPreset('standard'));

    // Pre-B9 Đợt C #10 — HRR: ẩn checklist 15 ngày + giữ kính trong ca, reset
    // glasses_bluecut khi sang bệnh nhân/ca khác (không giữ người trước).
    await page.evaluate(() => {
      localStorage.removeItem('vision-color-pretest-hide-checklist');
      const m = window.__getTestModule('retina-hrr');
      if (m && typeof m.cleanup === 'function') m.cleanup();
      window.__currentExam = {
        patientId: 'SMOKE_PREF_HRR_A', patientName: 'Pref HRR A', startTime: 2000,
        results: [], therapy_records: [],
      };
    });
    await openTest('far-vision-etdrs');
    await openTest('retina-hrr');
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const corr = document.getElementById('hrr-correction');
      corr.value = 'glasses_bluecut';
      corr.dispatchEvent(new Event('change', { bubbles: true }));
      const cb = document.querySelector('[data-test="hrr-hide-checklist"]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const hrrPrefHidden = await page.evaluate(() => ({
      checks: document.querySelectorAll('.hrr-check input').length,
      optChecked: !!document.querySelector('[data-test="hrr-hide-checklist"]')?.checked,
      grays: document.querySelectorAll('.hrr-gray').length,
      eye: !!document.getElementById('hrr-eye'),
      correction: document.getElementById('hrr-correction')?.value,
      warn: getComputedStyle(document.getElementById('hrr-bluecut-warning')).display,
      correctionState: window.__getTestModule('retina-hrr')._correction,
    }));
    check('HRR: ẩn checklist 15 ngày chỉ ẩn checklist, vẫn chọn mắt/kính; chọn kính giữ trong ca',
      hrrPrefHidden.checks === 0 && hrrPrefHidden.optChecked && hrrPrefHidden.grays === 8 &&
      hrrPrefHidden.eye && hrrPrefHidden.correction === 'glasses_bluecut' &&
      hrrPrefHidden.warn === 'block' && hrrPrefHidden.correctionState === 'glasses_bluecut',
      `checks=${hrrPrefHidden.checks}, opt=${hrrPrefHidden.optChecked}, grays=${hrrPrefHidden.grays}, ` +
      `eye=${hrrPrefHidden.eye}, corr=${hrrPrefHidden.correction}, warn=${hrrPrefHidden.warn}, state=${hrrPrefHidden.correctionState}`);

    // Rời rồi mở lại cùng ca → vẫn giữ kính đã chọn (và checklist vẫn ẩn).
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-hrr');
      if (m && typeof m.cleanup === 'function') m.cleanup();
    });
    await openTest('far-vision-etdrs');
    await openTest('retina-hrr');
    await page.waitForTimeout(200);
    const hrrSameCa = await page.evaluate(() => ({
      checks: document.querySelectorAll('.hrr-check input').length,
      correction: document.getElementById('hrr-correction')?.value,
    }));
    check('HRR: cùng ca mở lại vẫn giữ chọn kính + checklist đang ẩn 15 ngày',
      hrrSameCa.checks === 0 && hrrSameCa.correction === 'glasses_bluecut',
      `checks=${hrrSameCa.checks}, corr=${hrrSameCa.correction}`);

    // Sang ca/bệnh nhân mới → KHÔNG giữ glasses_bluecut của bệnh nhân trước.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: 'SMOKE_PREF_HRR_B', patientName: 'Pref HRR B', startTime: 2001,
        results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    await page.waitForTimeout(150);
    const hrrNewPatient = await page.evaluate(() => ({
      correction: document.getElementById('hrr-correction')?.value,
      warn: getComputedStyle(document.getElementById('hrr-bluecut-warning')).display,
      correctionState: window.__getTestModule('retina-hrr')._correction,
    }));
    check('HRR: sang bệnh nhân/ca mới → reset kính về none, không giữ glasses_bluecut người trước',
      hrrNewPatient.correction === 'none' && hrrNewPatient.warn === 'none' &&
      hrrNewPatient.correctionState === 'none',
      `corr=${hrrNewPatient.correction}, warn=${hrrNewPatient.warn}, state=${hrrNewPatient.correctionState}`);
    await page.evaluate(() => localStorage.removeItem('vision-color-pretest-hide-checklist'));

    // ================================================================
    // ISHIHARA v2 — 7 ca theo SPEC-ISHIHARA.md mục 4.8
    // ================================================================
    const { scoreIshiharaSession: scoreIshiharaPure } = await import('../modules/ishihara_plates.js');
    const ishiharaErrStart = consoleErrors.length;
    const ishiharaMarksNormal = {
      p01: 'correct', p02: 'correct', p03: 'correct', p04: 'correct', p05: 'correct',
      p07: 'correct', p08: 'correct', p09: 'correct', p12: 'correct', p13: 'correct',
      p14: 'correct', p15: 'correct', p16: 'both', p17: 'both',
    };
    const ishiharaMarksAbnormal = {
      p01: 'correct', p02: 'rg', p03: 'rg', p04: 'rg', p05: 'rg',
      p07: 'correct', p08: 'correct', p09: 'correct', p12: 'correct', p13: 'correct',
      p14: 'correct', p15: 'correct', p16: 'protan', p17: 'protan',
    };

    await page.evaluate(() => {
      window.__ishiharaSaved = 0;
      document.addEventListener('visionTestCompleted', (event) => {
        if (event.detail && event.detail.test_type === 'Ishihara Color Test') {
          window.__ishiharaSaved += 1;
        }
      });
      window.__currentExam = {
        patientId: 'SMOKE_ISHIHARA', patientName: 'Smoke Ishihara',
        results: [], therapy_records: [],
      };
    });
    await openTest('retina-ishihara');
    await page.waitForTimeout(900);

    // ----- #1: gói mặc định tải đủ ảnh, 0 console error, 0 fallback -----
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._viewMode = 'grid';
      window.__state.stepIndex = 0;
      m.render(0);
    });
    // [FLAKE-1] Chờ ảnh Ishihara tải xong thay vì ngủ 1200ms.
    await waitForUi(page, 'Ishihara grid: ảnh trong gói mặc định tải xong',
      () => {
        const imgs = Array.from(document.querySelectorAll('img.ishihara-img'));
        return imgs.length > 0 && imgs.every((img) => img.complete);
      }, null, 10000);
    const ishiharaLoad = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll('img.ishihara-img')];
      await Promise.all(imgs.map((img) => (img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
        }))));
      return {
        count: imgs.length,
        allNatural: imgs.every((img) => img.naturalWidth > 0),
        fallback: document.querySelectorAll('[data-test="ishihara-img-error"]').length,
        preset: window.__getTestModule('retina-ishihara')._presetId,
      };
    });
    const ishiharaErrs1 = consoleErrors.slice(ishiharaErrStart).filter((e) =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|network-request-failed|ERR_FAILED|Failed to fetch|network/i.test(e));
    check('ISHIHARA v2 #1 Gói mặc định tải đủ 14 ảnh (naturalWidth>0), 0 console error, 0 fallback',
      ishiharaLoad.count === 14 && ishiharaLoad.allNatural && ishiharaLoad.fallback === 0 &&
      ishiharaLoad.preset === 'quick14' && ishiharaErrs1.length === 0,
      `imgs=${ishiharaLoad.count}, allNatural=${ishiharaLoad.allNatural}, fallback=${ishiharaLoad.fallback}, ` +
      `preset=${ishiharaLoad.preset}, errors=${ishiharaErrs1.length}`);

    // ----- #1b: Lưới 24 bảng đủ 24 trong stage (không cắt), bỏ tự chuyển 250ms,
    // dòng lưu ý nằm trong HUD dưới, HUD dưới + vùng trung tâm rộng 85% -----
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._presetId = 'full24';
      m._resetOrder();
      m._viewMode = 'grid';
      m._hints = false;
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await waitForUi(page, 'Ishihara grid full24: 24 ảnh tải xong',
      () => {
        const imgs = Array.from(document.querySelectorAll('.ishihara-grid img.ishihara-img'));
        return imgs.length === 24 && imgs.every((img) => img.complete);
      }, null, 10000);
    const ishLayout = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll('.ishihara-grid img.ishihara-img')];
      await Promise.all(imgs.map((img) => (img.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
        }))));
      const stageEl = document.querySelector('[data-test="ishihara-stage"]');
      const rootEl = document.querySelector('[data-test="ishihara-root"]');
      const panelEl = document.querySelector('[data-test="ishihara-score-panel"]');
      const warningEl = document.querySelector('[data-test="ishihara-visual-warning"]');
      const stage = stageEl.getBoundingClientRect();
      const root = rootEl.getBoundingClientRect();
      const panel = panelEl.getBoundingClientRect();
      const figs = [...document.querySelectorAll('.ishihara-grid .ishihara-figure')].map((f) => f.getBoundingClientRect());
      const imgRects = imgs.map((img) => img.getBoundingClientRect());
      return {
        count: figs.length,
        allInStage: figs.every((r) => r.top >= stage.top - 1 && r.bottom <= stage.bottom + 1 &&
          r.left >= stage.left - 1 && r.right <= stage.right + 1),
        imgsVisible: imgRects.every((r) => r.width > 0 && r.height > 0),
        stagePct: root.width ? (stage.width / root.width) * 100 : 0,
        panelPct: root.width ? (panel.width / root.width) * 100 : 0,
        warningInPanel: !!warningEl && !!warningEl.closest('[data-test="ishihara-score-panel"]'),
        warningOutsideStage: !!warningEl && !warningEl.closest('[data-test="ishihara-stage"]'),
      };
    });
    check('ISHIHARA #1b Lưới 24 bảng hiển thị đủ 24 trong stage; lưu ý ở HUD dưới; HUD + stage rộng 85%',
      ishLayout.count === 24 && ishLayout.allInStage && ishLayout.imgsVisible &&
      Math.abs(ishLayout.stagePct - 85) <= 1.5 && Math.abs(ishLayout.panelPct - 85) <= 1.5 &&
      ishLayout.warningInPanel && ishLayout.warningOutsideStage,
      `count=${ishLayout.count}, allInStage=${ishLayout.allInStage}, imgs=${ishLayout.imgsVisible}, ` +
      `stage=${ishLayout.stagePct.toFixed(1)}%, panel=${ishLayout.panelPct.toFixed(1)}%, ` +
      `warningInPanel=${ishLayout.warningInPanel}/${ishLayout.warningOutsideStage}`);

    // Bỏ tự động chuyển sau 250ms: chấm điểm không đổi bảng; không còn checkbox.
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._presetId = 'quick14';
      m._resetOrder();
      m._viewMode = 'slider';
      m._hints = false;
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.waitForTimeout(200);
    const ishNoAuto = await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      const checkbox = document.getElementById('ishihara-auto-advance');
      const plate = m._currentPlate();
      m._setMark(plate.options[0].code);
      return { hasCheckbox: !!checkbox, step: window.__state.stepIndex };
    });
    await page.waitForTimeout(400);
    const ishNoAutoAfter = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      d15: !!document.querySelector('[data-test="ishihara-d15-link"]'),
    }));
    check('ISHIHARA #1c Đã bỏ tự chuyển bảng sau 250ms + checkbox tự chuyển + nút Mở D-15',
      !ishNoAuto.hasCheckbox && ishNoAuto.step === 0 && ishNoAutoAfter.step === 0 && !ishNoAutoAfter.d15,
      `checkbox=${ishNoAuto.hasCheckbox}, step=${ishNoAuto.step}→${ishNoAutoAfter.step}, d15=${ishNoAutoAfter.d15}`);

    // ----- #2: Slider + Grid ↔ Slider giữ stepIndex; click Grid mở đúng đĩa -----
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._viewMode = 'slider';
      m._hints = false;
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(350);
    const ishStepRight = await page.evaluate(() => window.__state.stepIndex);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(350);
    const ishStepLeft = await page.evaluate(() => window.__state.stepIndex);
    await page.evaluate(() => document.getElementById('ishiharaNextBtn').click());
    await page.waitForTimeout(350);
    const ishStepBtnNext = await page.evaluate(() => window.__state.stepIndex);
    await page.evaluate(() => document.getElementById('ishiharaPrevBtn').click());
    await page.waitForTimeout(350);
    const ishStepBtnPrev = await page.evaluate(() => window.__state.stepIndex);

    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      window.__state.stepIndex = 5;
      m.render(5);
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('ishihara-view-toggle').click());
    await page.waitForTimeout(500);
    const ishGridStep = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      view: document.querySelector('[data-test="ishihara-root"]').dataset.view,
    }));
    await page.evaluate(() => document.getElementById('ishihara-view-toggle').click());
    await page.waitForTimeout(500);
    const ishSliderStep = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      view: document.querySelector('[data-test="ishihara-root"]').dataset.view,
    }));
    await page.evaluate(() => document.getElementById('ishihara-view-toggle').click());
    await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelectorAll('.ishihara-grid .ishihara-figure')[7].click());
    await page.waitForTimeout(500);
    const ishGridClick = await page.evaluate(() => ({
      step: window.__state.stepIndex,
      view: document.querySelector('[data-test="ishihara-root"]').dataset.view,
      plate: document.querySelector('.ishihara-caption')?.textContent?.trim(),
    }));
    check('ISHIHARA v2 #2 Slider Arrow/Prev/Next đúng; Grid↔Slider giữ stepIndex; click Grid mở đúng đĩa',
      ishStepRight === 1 && ishStepLeft === 0 && ishStepBtnNext === 1 && ishStepBtnPrev === 0 &&
      ishGridStep.step === 5 && ishGridStep.view === 'grid' &&
      ishSliderStep.step === 5 && ishSliderStep.view === 'slider' &&
      ishGridClick.step === 7 && ishGridClick.view === 'slider' && ishGridClick.plate === 'Bảng 9',
      `arrow=${ishStepRight}/${ishStepLeft}, btn=${ishStepBtnNext}/${ishStepBtnPrev}, ` +
      `grid=${ishGridStep.step}/${ishGridStep.view}, slider=${ishSliderStep.step}/${ishSliderStep.view}, ` +
      `click=${ishGridClick.step}/${ishGridClick.view}/${ishGridClick.plate}`);

    // ----- #3: mặc định ẩn đáp án; bật gợi ý mới lộ số -----
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._viewMode = 'slider';
      m._hints = false;
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.waitForTimeout(300);
    const ishHintsHidden = await page.evaluate(() => ({
      hints: document.querySelector('[data-test="ishihara-root"]').dataset.hints,
      labels: [...document.querySelectorAll('.ishihara-score-btn')].map((b) => b.textContent.trim()),
    }));
    await page.evaluate(() => document.getElementById('ishihara-hints-toggle').click());
    await page.waitForTimeout(300);
    const ishHintsShown = await page.evaluate(() => ({
      hints: document.querySelector('[data-test="ishihara-root"]').dataset.hints,
      labels: [...document.querySelectorAll('.ishihara-score-btn')].map((b) => b.textContent.trim()),
    }));
    check('ISHIHARA v2 #3 Mặc định ẩn đáp án số; bật "Hiện gợi ý" mới lộ số',
      ishHintsHidden.hints === 'hidden' &&
      !ishHintsHidden.labels.join(' ').match(/\b\d{2}\b/) &&
      ishHintsHidden.labels[0] === '[1] Đúng' &&
      ishHintsShown.hints === 'shown' &&
      /12 \(Đúng\)/.test(ishHintsShown.labels.join(' ')),
      `hidden=${ishHintsHidden.hints} "${ishHintsHidden.labels.join(' | ')}", ` +
      `shown=${ishHintsShown.hints} "${ishHintsShown.labels.join(' | ')}"`);
    await page.evaluate(() => {
      const btn = document.getElementById('ishihara-hints-toggle');
      if (btn && btn.dataset.hints === 'shown') btn.click();
    });

    // Phím tắt 1-4/h/s không được kích hoạt khi có modal đang mở — kể cả khi
    // phần tử .exam-modal ĐẦU TIÊN trong DOM là modal ẩn.
    const ishModalGuard = await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      const before = {
        hints: m._hints,
        marks: JSON.stringify(m._marksByEye),
        saved: window.__ishiharaSaved,
        plate: m._currentPlate()?.id,
      };
      const hidden = document.createElement('div');
      hidden.className = 'exam-modal';
      hidden.style.cssText = 'display:none;width:320px;height:240px;';
      const visible = document.createElement('div');
      visible.className = 'exam-modal';
      visible.style.cssText = 'position:fixed;top:0;left:0;display:block;width:320px;height:240px;z-index:200;background:rgba(0,0,0,.2);';
      document.body.appendChild(hidden);
      document.body.appendChild(visible);
      const fire = (key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      fire('1');
      fire('h');
      fire('s');
      const after = {
        hints: m._hints,
        marks: JSON.stringify(m._marksByEye),
        saved: window.__ishiharaSaved,
        plate: m._currentPlate()?.id,
      };
      const visibleRects = visible.getClientRects().length;
      hidden.remove();
      visible.remove();
      return { before, after, visibleRects };
    });
    check('ISHIHARA: phím tắt 1-4/h/s không kích hoạt khi modal khác đang mở (bỏ qua modal ẩn đầu tiên)',
      ishModalGuard.visibleRects > 0 &&
      ishModalGuard.before.hints === ishModalGuard.after.hints &&
      ishModalGuard.before.marks === ishModalGuard.after.marks &&
      ishModalGuard.before.saved === ishModalGuard.after.saved,
      `hints=${ishModalGuard.before.hints}→${ishModalGuard.after.hints}, ` +
      `saved=${ishModalGuard.before.saved}→${ishModalGuard.after.saved}, ` +
      `marksChanged=${ishModalGuard.before.marks !== ishModalGuard.after.marks}`);

    // ----- #4: ca bình thường + ca sai ≥4 + 2 diagnostic Protan khớp hàm thuần -----
    await page.evaluate((marks) => {
      const m = window.__getTestModule('retina-ishihara');
      m._selectedEye = 'OD';
      m._marksByEye.OD = { ...marks };
      m._viewMode = 'slider';
      window.__state.stepIndex = 0;
      m.render(0);
    }, ishiharaMarksNormal);
    await page.waitForTimeout(400);
    const ishPanelNormal = await page.evaluate(() => document.querySelector('[data-test="ishihara-score-panel"]').textContent);
    const pureNormal = scoreIshiharaPure({ presetId: 'quick14', marks: ishiharaMarksNormal });

    await page.evaluate((marks) => {
      const m = window.__getTestModule('retina-ishihara');
      m._marksByEye.OD = { ...marks };
      m.render(0);
    }, ishiharaMarksAbnormal);
    await page.waitForTimeout(400);
    const ishPanelAbnormal = await page.evaluate(() => ({
      text: document.querySelector('[data-test="ishihara-score-panel"]').textContent,
      score: document.querySelector('[data-test="ishihara-screen-score"]').textContent.trim(),
    }));
    const pureAbnormal = scoreIshiharaPure({ presetId: 'quick14', marks: ishiharaMarksAbnormal });
    check('ISHIHARA v2 #4 Chấm bình thường / sai ≥4 + 2 diagnostic Protan khớp scoreIshiharaSession()',
      pureNormal.classification === 'normal' && pureNormal.screenCorrect === 11 && pureNormal.axis === 'none' &&
      /Bình thường/.test(ishPanelNormal) && /11\/11/.test(ishPanelNormal) &&
      pureAbnormal.classification === 'abnormal' && pureAbnormal.screenCorrect === 7 &&
      pureAbnormal.diagnosticVotes.protan === 2 && pureAbnormal.axis === 'protan' &&
      /Bất thường/.test(ishPanelAbnormal.text) && ishPanelAbnormal.score === '7/11' &&
      /Protan/.test(pureAbnormal.axisLabel),
      `normal=${pureNormal.classification}/${pureNormal.screenCorrect}/${pureNormal.axis}, ` +
      `abnormal=${pureAbnormal.classification}/${pureAbnormal.screenCorrect}/` +
      `protan=${pureAbnormal.diagnosticVotes.protan}/${pureAbnormal.axis}, panelScore=${ishPanelAbnormal.score}`);

    // ----- #5: guard phiên khám + lưu OD/OS + bất đối xứng + khóa double-save + nhận định -----
    await page.evaluate(() => {
      delete window.__currentExam;
      const m = window.__getTestModule('retina-ishihara');
      m._selectedEye = 'OD';
      m.render(0);
    });
    await page.waitForTimeout(300);
    const ishGuard = await page.evaluate(() => {
      const box = document.getElementById('ishihara-no-session');
      return {
        exists: !!box,
        visible: !!box && box.offsetParent !== null,
        text: (box?.textContent || '').trim(),
        before: window.__ishiharaSaved,
      };
    });
    await page.evaluate(() => document.getElementById('ishihara-save-btn').click());
    await page.waitForTimeout(250);
    const ishGuardAfter = await page.evaluate(() => ({
      saved: window.__ishiharaSaved,
      hasExam: !!window.__currentExam,
    }));

    await page.evaluate((marks) => {
      window.__currentExam = {
        patientId: 'SMOKE_ISHIHARA', patientName: 'Smoke Ishihara',
        results: [], therapy_records: [],
      };
      const m = window.__getTestModule('retina-ishihara');
      m._selectedEye = 'OD';
      m._marksByEye.OD = { ...marks };
      m.render(0);
    }, ishiharaMarksNormal);
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('ishihara-save-btn').click());
    await page.waitForTimeout(400);
    const ishOdSaved = await page.evaluate(() => {
      const btn = document.getElementById('ishihara-save-btn');
      const result = window.__currentExam.results[0] || null;
      return {
        count: window.__ishiharaSaved,
        disabled: !!btn && btn.disabled,
        text: (btn?.textContent || '').trim(),
        type: result?.test_type,
        metrics: result?.clinical_metrics || {},
      };
    });
    await page.evaluate(() => document.getElementById('ishihara-save-btn').click());
    await page.waitForTimeout(250);
    const ishDouble = await page.evaluate(() => window.__ishiharaSaved);

    await page.evaluate(() => document.querySelector('.ishihara-eye-btn[data-eye="OS"]').click());
    await page.waitForTimeout(200);
    await page.evaluate((marks) => {
      const m = window.__getTestModule('retina-ishihara');
      m._marksByEye.OS = { ...marks };
      m.render(0);
    }, ishiharaMarksAbnormal);
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('ishihara-save-btn').click());
    await page.waitForTimeout(400);
    const ishOsSaved = await page.evaluate(() => {
      const banner = document.getElementById('ishihara-asymmetry-warning');
      const results = window.__currentExam.results || [];
      return {
        count: window.__ishiharaSaved,
        results: results.length,
        asym: !!banner && !banner.hidden && /Bất đối xứng/.test(banner.textContent || ''),
        odInterpretation: window.examSessionManager?.getClinicalInterpretation(results[0]) || '',
        osInterpretation: window.examSessionManager?.getClinicalInterpretation(results[1]) || '',
        osMetrics: results[1]?.clinical_metrics || {},
      };
    });
    await page.evaluate(() => document.querySelector('.ishihara-eye-btn[data-eye="OU"]').click());
    await page.waitForTimeout(250);
    const ishUnlockEye = await page.evaluate(() => ({
      disabled: document.getElementById('ishihara-save-btn')?.disabled,
      text: (document.getElementById('ishihara-save-btn')?.textContent || '').trim(),
    }));
    await page.evaluate(() => {
      const sel = document.getElementById('ishihara-preset');
      sel.value = 'full24';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(400);
    const ishUnlockPreset = await page.evaluate(() => ({
      preset: window.__getTestModule('retina-ishihara')._presetId,
      disabled: document.getElementById('ishihara-save-btn')?.disabled,
      counter: document.querySelector('[data-test="ishihara-counter"]')?.textContent,
    }));
    check('ISHIHARA v2 #5 Guard phiên khám + lưu OD/OS + cảnh báo bất đối xứng + khóa double-save + nhận định',
      ishGuard.exists && ishGuard.visible && /Chưa mở phiên khám/.test(ishGuard.text) &&
      ishGuardAfter.saved === ishGuard.before && !ishGuardAfter.hasExam &&
      ishOdSaved.count === 1 && ishOdSaved.disabled && /Đã lưu/.test(ishOdSaved.text) &&
      ishOdSaved.type === 'Ishihara Color Test' &&
      ishOdSaved.metrics['Điểm sàng lọc'] === '11/11' &&
      ishOdSaved.metrics['Bảng mẫu (Demo 12)'] === 'Đạt' &&
      !!ishOdSaved.metrics['Phân loại trục (gợi ý)'] &&
      ishDouble === 1 &&
      ishOsSaved.count === 2 && ishOsSaved.results === 2 && ishOsSaved.asym &&
      ishOsSaved.osMetrics['Điểm sàng lọc'] === '7/11' &&
      /Protan/.test(ishOsSaved.osMetrics['Phân loại trục (gợi ý)']) &&
      ishOsSaved.odInterpretation !== '—' && /Sắc giác Đỏ–Lục/.test(ishOsSaved.odInterpretation) &&
      ishOsSaved.osInterpretation !== '—' && /⚠️/.test(ishOsSaved.osInterpretation) &&
      !ishUnlockEye.disabled && !ishUnlockPreset.disabled && ishUnlockPreset.preset === 'full24',
      `guard=${ishGuard.visible}/${ishGuardAfter.saved}, od=${ishOdSaved.count}/` +
      `${ishOdSaved.metrics['Điểm sàng lọc']}/locked=${ishOdSaved.disabled}, double=${ishDouble}, ` +
      `os=${ishOsSaved.count}/${ishOsSaved.osMetrics['Điểm sàng lọc']}, asym=${ishOsSaved.asym}, ` +
      `interpOD="${ishOsSaved.odInterpretation.slice(0, 40)}", ` +
      `interpOS="${ishOsSaved.osInterpretation.slice(0, 40)}", ` +
      `unlock=${!ishUnlockEye.disabled}/${!ishUnlockPreset.disabled}`);

    // ----- #6: giả lập mất 1 ảnh → note cảnh báo, không crash -----
    // Dùng context riêng chặn Service Worker để page.route abort có hiệu lực
    // (SW Cache First sẽ phục vụ ảnh đã cache nếu chạy trong context chính).
    const ishMissCtx = await browser.newContext({
      viewport: { width: 1200, height: 800 },
      serviceWorkers: 'block',
    });
    const ishMissPage = await ishMissCtx.newPage();
    try {
      await ishMissPage.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      // [FLAKE-1] Chờ app boot (menu + calibrator) thay vì ngủ 2200ms.
      await waitForUi(ishMissPage, 'Ishihara mất ảnh: app boot (menu + calibrator)',
        () => document.querySelectorAll('.menu-item').length >= 20 && !!window.__calibrator, null, 15000);
      const missCancel = ishMissPage.locator('.global-dialog-cancel:visible');
      if (await missCancel.count()) { await missCancel.first().click(); await ishMissPage.waitForTimeout(400); }
      await ishMissPage.evaluate(() => document.querySelector('[data-test="retina-ishihara"]').click());
      // [FLAKE-1] Chờ module Ishihara mở thay vì ngủ 1200ms.
      await waitForUi(ishMissPage, 'Ishihara mất ảnh: module mở (retina-ishihara + root)',
        () => window.__state.currentTest === 'retina-ishihara' &&
          !!document.querySelector('[data-test="ishihara-root"]'), null, 8000);
      const missGate = ishMissPage.locator('.global-dialog-cancel:visible');
      if (await missGate.count()) { await missGate.first().click(); await ishMissPage.waitForTimeout(700); }
      await ishMissPage.route('**/plate_02_8.svg*', (route) => route.abort());
      await ishMissPage.evaluate(() => {
        const m = window.__getTestModule('retina-ishihara');
        m._viewMode = 'slider';
        window.__state.stepIndex = 1;
        m.render(1);
        const img = document.querySelector('.ishihara-slider-img');
        if (img) img.src = 'generated/ishihara_color_test/plate_02_8.svg?smoke_missing=1';
      });
      // [FLAKE-1] Chờ note "Không tải được hình" xuất hiện thay vì ngủ 1200ms.
      await waitForUi(ishMissPage, 'Ishihara mất ảnh: note "⚠️ Không tải được hình" xuất hiện',
        () => document.querySelectorAll('[data-test="ishihara-img-error"]').length === 1, null, 10000);
      const ishMissing = await ishMissPage.evaluate(() => ({
        note: [...document.querySelectorAll('[data-test="ishihara-img-error"]')].map((n) => n.textContent.trim()),
        test: window.__state.currentTest,
        root: !!document.querySelector('[data-test="ishihara-root"]'),
      }));
      check('ISHIHARA v2 #6 Mất 1 ảnh → note "⚠️ Không tải được hình", không crash',
        ishMissing.note.length === 1 && /⚠️ Không tải được hình/.test(ishMissing.note[0]) &&
        ishMissing.test === 'retina-ishihara' && ishMissing.root,
        `note=${JSON.stringify(ishMissing.note)}, test=${ishMissing.test}, root=${ishMissing.root}`);
    } finally {
      await ishMissCtx.close();
    }

    // ----- #7: 390×844 — overflowX ≤ 2, nút chấm ≥ 44×44, không bị menu che -----
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      // Trả về trạng thái sạch để artifact 390 không dính banner OD/OS của ca #5.
      m._presetId = 'quick14';
      m._resetOrder();
      m._selectedEye = 'OD';
      m._marksByEye = { OD: {}, OS: {}, OU: {} };
      m._eyeResults = {};
      m._savedKeys = new Set();
      m._viewMode = 'slider';
      m._hints = false;
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.waitForTimeout(700);
    const ishMobile = await page.evaluate(() => {
      const root = document.querySelector('[data-test="ishihara-root"]');
      const toggle = document.getElementById('menu-toggle-btn');
      const buttons = [...document.querySelectorAll('.ishihara-score-btn')];
      const rects = buttons.map((b) => b.getBoundingClientRect());
      const toggleRect = toggle ? toggle.getBoundingClientRect() : null;
      const overlap = toggleRect
        ? rects.some((r) => !(r.right < toggleRect.left || r.left > toggleRect.right ||
          r.bottom < toggleRect.top || r.top > toggleRect.bottom))
        : true;
      return {
        overflowX: Math.max(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
        ),
        minW: Math.min(...rects.map((r) => r.width)),
        minH: Math.min(...rects.map((r) => r.height)),
        buttons: rects.length,
        toggleVisible: !!toggle && toggle.getBoundingClientRect().width > 0,
        overlap,
        root: !!root,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'ishihara-390.png') });
    check('ISHIHARA v2 #7 390×844: overflowX ≤ 2, nút chấm ≥ 44×44, không bị menu che, artifact ishihara-390.png',
      ishMobile.root && ishMobile.overflowX <= 2 && ishMobile.buttons >= 3 &&
      ishMobile.minW >= 44 && ishMobile.minH >= 44 && ishMobile.toggleVisible && !ishMobile.overlap,
      `overflowX=${ishMobile.overflowX}, buttons=${ishMobile.buttons}, ` +
      `min=${ishMobile.minW.toFixed(1)}×${ishMobile.minH.toFixed(1)}, overlap=${ishMobile.overlap}`);

    // ----- #8: 390×844 lưới 24 bảng vẫn hiển thị đủ trong stage, không tràn ngang -----
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._presetId = 'full24';
      m._resetOrder();
      m._viewMode = 'grid';
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.waitForTimeout(500);
    const ishMobileGrid = await page.evaluate(() => {
      const root = document.querySelector('[data-test="ishihara-root"]');
      const stage = document.querySelector('[data-test="ishihara-stage"]').getBoundingClientRect();
      const figs = [...document.querySelectorAll('.ishihara-grid .ishihara-figure')].map((f) => f.getBoundingClientRect());
      return {
        count: figs.length,
        allInStage: figs.every((r) => r.top >= stage.top - 1 && r.bottom <= stage.bottom + 1 &&
          r.left >= stage.left - 1 && r.right <= stage.right + 1),
        overflowX: Math.max(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
        ),
      };
    });
    check('ISHIHARA #8 390×844: lưới 24 bảng hiển thị đủ 24 trong stage, không tràn ngang',
      ishMobileGrid.count === 24 && ishMobileGrid.allInStage && ishMobileGrid.overflowX <= 2,
      `count=${ishMobileGrid.count}, allInStage=${ishMobileGrid.allInStage}, overflowX=${ishMobileGrid.overflowX}`);
    await page.evaluate(() => {
      const m = window.__getTestModule('retina-ishihara');
      m._presetId = 'quick14';
      m._resetOrder();
      m._viewMode = 'slider';
      window.__state.stepIndex = 0;
      m.render(0);
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(500);

    // ================================================================
    // Đợt 1 — Header 3 nhóm, dialog nền sáng, modal Kết thúc khám 3 bậc
    // + ảnh nghiệm thu 1920×1080 và 390×844.
    // ================================================================
    const measureHeader = () => page.evaluate(() => {
      const hdr = document.getElementById('sidebar-header');
      const rectOf = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      // Nhóm giữa không bọc div (vì #sidebar-title phải là con trực tiếp để
      // các module chèn nút bằng insertBefore) → tính bao hình từ các nút giữa.
      const centerEls = ['#exam-session-container', '#clinic-settings-btn', '#history-viewer-btn']
        .map((sel) => document.querySelector(sel))
        .filter((el) => el && el.offsetWidth > 0);
      const center = centerEls.length
        ? {
          left: Math.min(...centerEls.map((el) => el.getBoundingClientRect().left)),
          right: Math.max(...centerEls.map((el) => el.getBoundingClientRect().right)),
          top: Math.min(...centerEls.map((el) => el.getBoundingClientRect().top)),
          height: Math.max(...centerEls.map((el) => el.getBoundingClientRect().height)),
        }
        : null;
      const buttons = [...hdr.querySelectorAll('button')]
        .filter((b) => b.offsetWidth > 0 && b.offsetHeight > 0)
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { id: b.id, w: r.width, h: r.height };
        });
      const groups = [...hdr.querySelectorAll('.sidebar-header__group')].map((g) => {
        const r = g.getBoundingClientRect();
        return { cls: g.className, left: r.left, right: r.right, top: r.top, height: r.height };
      });
      const titleEl = document.getElementById('sidebar-title');
      const titleSt = titleEl ? getComputedStyle(titleEl) : null;
      const toolIds = ['clinic-settings-btn', 'history-viewer-btn', 'top-dashboard-btn', 'docs-btn'];
      const tools = toolIds.map((id) => {
        const b = document.getElementById(id);
        if (!b) return null;
        const r = b.getBoundingClientRect();
        const st = getComputedStyle(b);
        const svg = b.querySelector('svg');
        const sr = svg ? svg.getBoundingClientRect() : null;
        return {
          id,
          w: r.width,
          h: r.height,
          bg: st.backgroundColor,
          color: st.color,
          border: st.borderTopColor,
          svgW: sr ? sr.width : 0,
          svgH: sr ? sr.height : 0,
          title: (b.getAttribute('title') || '').trim(),
          aria: (b.getAttribute('aria-label') || '').trim(),
        };
      });
      return {
        overflowX: hdr.scrollWidth - hdr.clientWidth,
        docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        groups,
        buttons,
        tools,
        title: titleEl ? {
          text: titleEl.textContent.trim(),
          fs: parseFloat(titleSt.fontSize),
          ws: titleSt.whiteSpace,
          overflow: titleSt.textOverflow,
        } : null,
        system: rectOf('[data-test="header-group-system"]'),
        session: center,
        remote: rectOf('[data-test="header-group-remote"]'),
      };
    });

    await page.evaluate(() => document.getElementById('sidebar').classList.remove('sidebar-hidden'));

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(600);
    const header1920 = await measureHeader();
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-header-1920.png') });
    const h1920Order = header1920.system && header1920.session && header1920.remote &&
      header1920.system.right <= header1920.session.left + 2 &&
      header1920.session.right <= header1920.remote.left + 2;
    const h1920Size = header1920.buttons.length >= 8 &&
      header1920.buttons.every((b) => b.w >= 44 && b.h >= 44);
    check('Đợt 1 Header 1920×1080: đủ 3 nhóm trái–giữa–phải, mọi nút ≥44×44, không tràn',
      header1920.groups.length === 2 && !!header1920.session && h1920Order && h1920Size &&
      header1920.overflowX <= 2 && header1920.docOverflowX <= 2,
      `groups=${header1920.groups.length}+center, order=${h1920Order}, buttons=${header1920.buttons.length}, min=${Math.min(...header1920.buttons.map(b => Math.min(b.w, b.h))).toFixed(0)}px, overflow=${header1920.overflowX}/${header1920.docOverflowX}`);

    const toolsUniform = header1920.tools.length === 4 && header1920.tools.every((t) => t &&
      t.w === 44 && t.h === 44 && t.svgW === 22 && t.svgH === 22 &&
      t.bg === header1920.tools[0].bg && t.color === header1920.tools[0].color &&
      t.border === header1920.tools[0].border && t.title && t.aria);
    const titleCompact = header1920.title &&
      header1920.title.text === 'Mắt Cầu Vồng — Eye Chart & Vision Therapy' &&
      header1920.title.fs <= 20 && header1920.title.ws === 'nowrap' && header1920.title.overflow === 'ellipsis';
    check('Top bar: tên app mới hiện gọn + 4 icon công cụ đồng nhất token tối, 44×44, có tooltip/nhãn',
      toolsUniform && titleCompact,
      `tools=${JSON.stringify(header1920.tools)}, title="${header1920.title && header1920.title.text}", fs=${header1920.title && header1920.title.fs}`);

    const patientChip = await page.evaluate(() => {
      const status = document.getElementById('exam-status-container');
      const text = document.getElementById('exam-status-text');
      const endBtn = document.getElementById('end-exam-btn');
      if (!status || !text || !endBtn) return null;
      const prevDisplay = status.style.display;
      const prevText = text.textContent;
      const prevTitle = text.getAttribute('title');
      status.style.display = 'flex';
      text.textContent = 'Bệnh nhân Kiểm Thử · SN: 1990';
      const sr = status.getBoundingClientRect();
      const tr = text.getBoundingClientRect();
      const br = endBtn.getBoundingClientRect();
      const ts = getComputedStyle(text);
      const es = getComputedStyle(endBtn);
      const res = {
        visible: sr.width > 0 && sr.height > 0,
        height: sr.height,
        oneLine: ts.whiteSpace === 'nowrap' && ts.overflow === 'hidden' &&
          tr.top >= sr.top - 1 && tr.bottom <= sr.bottom + 1 &&
          Math.abs((tr.top + tr.bottom) / 2 - (sr.top + sr.bottom) / 2) <= 3,
        endText: endBtn.textContent.trim(),
        endFont: parseFloat(es.fontSize),
        endW: br.width,
        endH: br.height,
        endInside: br.left >= sr.left - 1 && br.right <= sr.right + 1,
      };
      status.style.display = prevDisplay;
      text.textContent = prevText;
      if (prevTitle == null) text.removeAttribute('title'); else text.setAttribute('title', prevTitle);
      return res;
    });
    check('Top bar: chip bệnh nhân 1 dòng (tên + năm sinh + Kết thúc khám nhỏ, vùng chạm ≥44px)',
      !!patientChip && patientChip.visible && patientChip.height <= 48 && patientChip.oneLine &&
      patientChip.endText === 'Kết thúc khám' && patientChip.endFont <= 13 &&
      patientChip.endW >= 44 && patientChip.endH >= 44 && patientChip.endInside,
      `chip=${JSON.stringify(patientChip)}`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const header390 = await measureHeader();
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-header-390.png') });
    const h390Rows = header390.system && header390.session && header390.remote &&
      header390.system.top > header390.session.top + 4 &&
      header390.remote.top < header390.system.top;
    const h390Size = header390.buttons.length >= 8 &&
      header390.buttons.every((b) => b.w >= 44 && b.h >= 44);
    check('Đợt 1 Header 390×844: 2 hàng (phiên khám + Remote / công cụ hệ thống), không tràn, nút ≥44×44',
      header390.groups.length === 2 && !!header390.session && h390Rows && h390Size &&
      header390.overflowX <= 2 && header390.docOverflowX <= 2,
      `rows=${h390Rows}, buttons=${header390.buttons.length}, min=${Math.min(...header390.buttons.map(b => Math.min(b.w, b.h))).toFixed(0)}px, overflow=${header390.overflowX}/${header390.docOverflowX}, systemTop=${Math.round(header390.system.top)}, sessionTop=${Math.round(header390.session.top)}, remoteTop=${Math.round(header390.remote.top)}`);

    // ----- Dialog nền sáng + focus + phím tắt -----
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    const dialogInfo = await page.evaluate(() => {
      window.showGlobalConfirm('Bạn có chắc muốn kết thúc phiên khám hiện tại?',
        { title: 'Xác nhận kết thúc', type: 'warning', confirmText: 'Đồng ý', cancelText: 'Hủy' });
      return null;
    });
    await page.waitForTimeout(350);
    const dlgVisual = await page.evaluate(() => {
      const overlay = document.querySelector('.vt-dialog-overlay.global-dialog-overlay');
      const box = overlay ? overlay.querySelector('.vt-dialog') : null;
      const cancel = overlay ? overlay.querySelector('.global-dialog-cancel') : null;
      const st = box ? getComputedStyle(box) : null;
      return {
        overlay: !!overlay,
        z: overlay ? getComputedStyle(overlay).zIndex : null,
        light: !!st && /rgb\(255,\s*255,\s*255\)/.test(st.backgroundImage) &&
          /rgb\(248,\s*250,\s*252\)/.test(st.backgroundImage),
        darkText: !!st && /rgb\(15,\s*23,\s*42\)/.test(st.color),
        cancelVisible: !!cancel && cancel.offsetWidth > 0 &&
          !!(cancel.getClientRects().length) && getComputedStyle(cancel).visibility !== 'hidden',
        focusClass: document.activeElement ? document.activeElement.className : '',
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-dialog-1920.png') });
    check('Đợt 1 Dialog sáng: nền trắng, chữ tối, z 200, giữ .global-dialog-cancel:visible + focus nút xác nhận',
      dlgVisual.overlay && dlgVisual.z === '200' && dlgVisual.light && dlgVisual.darkText &&
      dlgVisual.cancelVisible && /global-dialog-confirm/.test(dlgVisual.focusClass),
      `z=${dlgVisual.z}, light=${dlgVisual.light}, darkText=${dlgVisual.darkText}, cancel=${dlgVisual.cancelVisible}, focus="${dlgVisual.focusClass}"`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-dialog-390.png') });
    const dlgMobileCancel = page.locator('.global-dialog-cancel:visible');
    const dlgMobileOk = await dlgMobileCancel.count();
    if (dlgMobileOk) {
      await dlgMobileCancel.first().click();
      await page.waitForTimeout(250);
    }
    const dlgClosed = await page.evaluate(() => !document.querySelector('.vt-dialog-overlay'));
    check('Đợt 1 Dialog 390×844: .global-dialog-cancel:visible bấm được và đóng dialog',
      dlgMobileOk === 1 && dlgClosed, `cancel=${dlgMobileOk}, closed=${dlgClosed}`);

    // ----- Modal Kết thúc khám: 3 bậc nút -----
    await page.evaluate(() => document.getElementById('end-exam-btn')?.click());
    await page.waitForTimeout(400);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(120);
    const endInfo = await page.evaluate(() => {
      const modal = document.getElementById('end-exam-modal');
      const visible = !!modal && getComputedStyle(modal).display !== 'none';
      const get = (sel) => {
        const b = modal ? modal.querySelector(sel) : null;
        if (!b) return null;
        const st = getComputedStyle(b);
        return {
          cls: b.className,
          bg: st.backgroundColor,
          h: b.getBoundingClientRect().height,
        };
      };
      return {
        visible,
        primary: get('#print-report-btn'),
        secondaryPdf: get('#btn-export-pdf'),
        secondaryView: get('#view-results-btn'),
        ghost: get('.cancel-btn'),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-end-exam-390.png') });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'design-d1-end-exam-1920.png') });
    const endOk = endInfo.visible &&
      /vt-btn--primary/.test(endInfo.primary.cls) && endInfo.primary.bg === 'rgb(37, 99, 235)' &&
      /vt-btn--secondary/.test(endInfo.secondaryPdf.cls) && /rgb\(25[0-5], 25[0-5], 25[0-5]\)/.test(endInfo.secondaryPdf.bg) &&
      /vt-btn--secondary/.test(endInfo.secondaryView.cls) && /rgb\(2(5[0-5]|4[0-9]), 2(5[0-5]|4[0-9]), 2(5[0-5]|4[0-9])\)/.test(endInfo.secondaryView.bg) &&
      /vt-btn--ghost/.test(endInfo.ghost.cls) && /rgba\(0, 0, 0, 0\)/.test(endInfo.ghost.bg) &&
      endInfo.primary.h >= 44 && endInfo.ghost.h >= 44;
    check('Đợt 1 Modal Kết thúc khám: 3 bậc Primary (In Hồ Sơ) / Secondary (Xuất PDF, Chỉ xem) / Ghost (Hủy), nút ≥44px',
      endOk,
      `primary=${endInfo.primary?.bg}, secondary=${endInfo.secondaryPdf?.bg}/${endInfo.secondaryView?.bg}, ghost=${endInfo.ghost?.bg}, h=${endInfo.primary?.h}/${endInfo.ghost?.h}`);
    await page.evaluate(() => document.querySelector('#end-exam-modal .cancel-btn')?.click());
    await page.waitForTimeout(300);

    // ================================================================
    // ĐỢT 2 — NHÓM ĐO THỊ LỰC: ETDRS / Snellen / VA hợp nhất / Auto VA
    // Checklist DESIGN-W2-UI-CHECKLIST: C1, C5, D1, D4, E1, E2, E4, E5, F5.
    // ================================================================
    const d2Artifact = (name) => path.join(ARTIFACTS, `design-d2-${name}.png`);
    const d2Overlap = (a, b) => !!(a && b &&
      !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));

    // ----- (1) ETDRS: HUD Khuôn A + segmented OD|OS|OU + chip an toàn -----
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
    });
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(500);
    await page.screenshot({ path: d2Artifact('etdrs-1920') });
    const etdrsD2Desk = await page.evaluate(() => {
      const hud = document.getElementById('etdrs-hud');
      const eye = document.getElementById('etdrs-eye');
      return {
        shell: document.getElementById('etdrs-root')?.className || '',
        hudCls: hud ? hud.className : '',
        eyeSegmented: eye ? eye.className : '',
        eyeBtns: document.querySelectorAll('#etdrs-eye button[data-eye]').length,
        inlineStyleChrome: Array.from(document.querySelectorAll('#etdrs-root .vt-hud, #etdrs-score-panel'))
          .some((el) => el.getAttribute('style')),
        ids: ['etdrs-hud', 'etdrs-logmar', 'etdrs-decimal', 'etdrs-row-indicator', 'etdrs-score-panel',
          'etdrs-lens', 'etdrs-shuffle-btn', 'etdrs-save-btn', 'etdrs-score-note', 'etdrs-warning',
          'etdrs-no-session', 'etdrs-start-exam-btn', 'etdrs-doc-link'].every((id) => !!document.getElementById(id)),
        remote: typeof window.__getTestModule('far-vision-etdrs').getMirrorState === 'function',
      };
    });
    check('Đợt 2 ETDRS: Khuôn A + .vt-hud + .vt-segmented OD|OS|OU, giữ đủ #etdrs-* id + Remote mirror, không style inline chrome',
      /vt-shell--vertical/.test(etdrsD2Desk.shell) && /vt-hud/.test(etdrsD2Desk.hudCls) &&
      /vt-segmented/.test(etdrsD2Desk.eyeSegmented) && etdrsD2Desk.eyeBtns === 3 &&
      etdrsD2Desk.ids && etdrsD2Desk.remote && !etdrsD2Desk.inlineStyleChrome,
      `shell=${etdrsD2Desk.shell}, hud=${etdrsD2Desk.hudCls}, eye=${etdrsD2Desk.eyeSegmented}/${etdrsD2Desk.eyeBtns}, ids=${etdrsD2Desk.ids}, remote=${etdrsD2Desk.remote}, inline=${etdrsD2Desk.inlineStyleChrome}`);

    // C1 — Tab đi hết HUD/thanh công cụ ETDRS. Chấm 1 dòng để nút Lưu
    // không ở trạng thái disabled (nút disabled không nhận Tab).
    await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      m._setCorrectCount(1, m._total || 5);
    });
    await page.focus('#etdrs-eye [data-eye="OD"]');
    const etdrsTabStops = [];
    for (let i = 0; i < 22; i++) {
      await page.keyboard.press('Tab');
      etdrsTabStops.push(await page.evaluate(() => {
        const a = document.activeElement;
        if (!a) return '';
        return a.id || a.getAttribute('data-test') || a.getAttribute('data-eye') || a.getAttribute('data-correct') || a.tagName;
      }));
    }
    const etdrsTabHas = (needle) => etdrsTabStops.some((s) => s && String(s).includes(needle));
    check('Đợt 2 ETDRS C1: Tab đi hết segmented OS/OU, chọn kính, nút chấm, đổi chữ và Lưu',
      etdrsTabHas('etdrs-eye-OS') && etdrsTabHas('etdrs-eye-OU') && etdrsTabHas('etdrs-lens') &&
      etdrsTabHas('etdrs-shuffle-btn') && etdrsTabHas('etdrs-save-btn') &&
      etdrsTabStops.filter((s) => /^\d+$/.test(String(s))).length >= 1,
      `stops=${etdrsTabStops.join(' > ')}`);

    // E5 — 390×844: HUD không bị chip #distance-indicator đè, không tràn ngang.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(700);
    // Ảnh nghiệm thu: trả ETDRS về trạng thái sạch (không dính dấu chấm của
    // các check bàn phím phía trên) trước khi chụp.
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-etdrs');
      window.__state.stepIndex = 0;
      m._resetSession();
      await m.render(0);
    });
    await page.waitForTimeout(700);
    await page.screenshot({ path: d2Artifact('etdrs-390') });
    const etdrsD2Mob = await page.evaluate(() => {
      const hud = document.getElementById('etdrs-hud');
      const chip = document.getElementById('distance-indicator');
      const panel = document.getElementById('etdrs-score-panel');
      const menu = document.getElementById('menu-toggle-btn');
      return {
        hud: hud ? hud.getBoundingClientRect().toJSON() : null,
        chip: chip && getComputedStyle(chip).display !== 'none' ? chip.getBoundingClientRect().toJSON() : null,
        hudOverflow: hud ? hud.scrollWidth - hud.clientWidth : 999,
        font: parseFloat(getComputedStyle(document.getElementById('etdrs-logmar')).fontSize),
        panel: panel ? panel.getBoundingClientRect().toJSON() : null,
        menu: menu ? menu.getBoundingClientRect().toJSON() : null,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    check('Đợt 2 ETDRS E5/E1 390×844: HUD không bị chip khoảng cách đè, không tràn, chữ LogMAR ≥ 24px',
      !!etdrsD2Mob.hud && !!etdrsD2Mob.chip &&
      !d2Overlap(etdrsD2Mob.hud, etdrsD2Mob.chip) &&
      etdrsD2Mob.hudOverflow <= 2 && etdrsD2Mob.font >= 24 && etdrsD2Mob.docOverflow <= 2 &&
      !d2Overlap(etdrsD2Mob.panel, etdrsD2Mob.menu),
      `hud=${JSON.stringify(etdrsD2Mob.hud && [Math.round(etdrsD2Mob.hud.top), Math.round(etdrsD2Mob.hud.bottom)])}, ` +
      `chip=${JSON.stringify(etdrsD2Mob.chip && [Math.round(etdrsD2Mob.chip.top), Math.round(etdrsD2Mob.chip.bottom)])}, ` +
      `overlapHUD=${d2Overlap(etdrsD2Mob.hud, etdrsD2Mob.chip)}, overflowHUD=${etdrsD2Mob.hudOverflow}, font=${etdrsD2Mob.font}px, doc=${etdrsD2Mob.docOverflow}`);

    // ----- (1b) Mục 2 (Bước 2): HUD chỉ thông số, chọn mắt xuống panel,
    // cảnh báo là pill gọn trong HUD và không nói câu vô lý "5/5 thiếu chữ".
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await page.evaluate(async () => {
      window.__state.stepIndex = 0;
      const m = window.__getTestModule('far-vision-etdrs');
      m._resetSession();
      await m.render(0);
    });
    await page.waitForTimeout(600);
    const etdrsHudOnly = await page.evaluate(() => {
      const hud = document.getElementById('etdrs-hud');
      const eye = document.getElementById('etdrs-eye');
      const lens = document.getElementById('etdrs-lens');
      const warn = document.getElementById('etdrs-warning');
      const m = window.__getTestModule('far-vision-etdrs');
      return {
        hudControls: document.querySelectorAll('#etdrs-hud button, #etdrs-hud select, #etdrs-hud input').length,
        eyeInPanel: !!document.querySelector('#etdrs-score-panel #etdrs-eye'),
        eyeBeforeLens: !!(eye && lens && (eye.compareDocumentPosition(lens) & Node.DOCUMENT_POSITION_FOLLOWING)),
        eyeBtns: document.querySelectorAll('#etdrs-eye button[data-eye]').length,
        warnInHud: !!warn && !!hud && warn.parentElement === hud,
        warnCls: warn ? warn.className : '',
        warnHidden: warn ? warn.hidden : null,
        hudOverflow: hud ? hud.scrollWidth - hud.clientWidth : 999,
        flags: { width: m._insufficientWidth, tall: m._tooTall, row: m._insufficientRow, n: m._total },
      };
    });
    await page.screenshot({
      path: path.join(ARTIFACTS, 'etdrs-hud-top-1920.png'),
      clip: { x: 0, y: 0, width: 1920, height: 300 },
    });
    check('BƯỚC 2 Mục 2: #etdrs-hud 0 control tương tác, #etdrs-eye 3 nút nằm trong #etdrs-score-panel trước #etdrs-lens, cảnh báo là pill trong HUD',
      etdrsHudOnly.hudControls === 0 && etdrsHudOnly.eyeInPanel && etdrsHudOnly.eyeBeforeLens &&
      etdrsHudOnly.eyeBtns === 3 && etdrsHudOnly.warnInHud &&
      /vt-hud__warning/.test(etdrsHudOnly.warnCls) && etdrsHudOnly.hudOverflow <= 2,
      `hudControls=${etdrsHudOnly.hudControls}, eyeInPanel=${etdrsHudOnly.eyeInPanel}, ` +
      `eyeBeforeLens=${etdrsHudOnly.eyeBeforeLens}, eyeBtns=${etdrsHudOnly.eyeBtns}, ` +
      `warnInHud=${etdrsHudOnly.warnInHud}/"${etdrsHudOnly.warnCls}"/hidden=${etdrsHudOnly.warnHidden}, ` +
      `overflow=${etdrsHudOnly.hudOverflow}`);

    // 390×844: pill cảnh báo gọn, không tràn ngang, không đè chip khoảng cách.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(700);
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-etdrs');
      m._resetSession();
      await m.render(0);
    });
    await page.waitForTimeout(700);
    await page.screenshot({
      path: path.join(ARTIFACTS, 'etdrs-hud-top-390.png'),
      clip: { x: 0, y: 0, width: 390, height: 360 },
    });
    const etdrsHudMob2 = await page.evaluate(() => {
      const hud = document.getElementById('etdrs-hud');
      const warn = document.getElementById('etdrs-warning');
      const chip = document.getElementById('distance-indicator');
      const m = window.__getTestModule('far-vision-etdrs');
      return {
        warnVisible: !!warn && !warn.hidden,
        warnText: warn ? (warn.textContent || '').trim() : '',
        warnOverflow: warn ? warn.scrollWidth - warn.clientWidth : 999,
        hudOverflow: hud ? hud.scrollWidth - hud.clientWidth : 999,
        warnRect: warn && !warn.hidden ? warn.getBoundingClientRect().toJSON() : null,
        chipRect: chip && getComputedStyle(chip).display !== 'none' ? chip.getBoundingClientRect().toJSON() : null,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        flags: { width: m._insufficientWidth, tall: m._tooTall, row: m._insufficientRow },
      };
    });
    check('BƯỚC 2 Mục 2 390×844: pill cảnh báo hiện gọn trong HUD, không tràn ngang/không đè chip khoảng cách',
      etdrsHudMob2.warnOverflow <= 1 && etdrsHudMob2.hudOverflow <= 2 && etdrsHudMob2.docOverflow <= 2 &&
      !d2Overlap(etdrsHudMob2.warnRect, etdrsHudMob2.chipRect) &&
      etdrsHudMob2.warnVisible && etdrsHudMob2.flags.row === true,
      `warnVisible=${etdrsHudMob2.warnVisible}, text="${etdrsHudMob2.warnText}", ` +
      `warnOverflow=${etdrsHudMob2.warnOverflow}, hudOverflow=${etdrsHudMob2.hudOverflow}, ` +
      `doc=${etdrsHudMob2.docOverflow}, flags=${JSON.stringify(etdrsHudMob2.flags)}`);

    // Case buộc: đủ 5 chữ ngang nhưng tràn dọc → pill KHÔNG được chứa "5/5",
    // EMR ghi lý do tràn chiều cao (kiểm qua chính helper đang dùng lúc lưu).
    const etdrsTallWarn = await page.evaluate(() => {
      const m = window.__getTestModule('far-vision-etdrs');
      const saved = { w: m._insufficientWidth, t: m._tooTall, r: m._insufficientRow };
      const el = document.getElementById('etdrs-warning');
      m._insufficientWidth = false;
      m._tooTall = true;
      m._insufficientRow = true;
      m._applyDisplayWarning(5);
      const tall = { text: (el?.textContent || '').trim(), hidden: el?.hidden, note: m._displayNote() };
      m._insufficientWidth = true;
      m._tooTall = false;
      m._applyDisplayWarning(3);
      const width = { text: (el?.textContent || '').trim(), note: m._displayNote() };
      m._insufficientWidth = true;
      m._tooTall = true;
      m._applyDisplayWarning(3);
      const both = { text: (el?.textContent || '').trim(), note: m._displayNote() };
      m._insufficientWidth = saved.w;
      m._tooTall = saved.t;
      m._insufficientRow = saved.r;
      m._applyDisplayWarning(m._total || 5);
      return { tall, width, both };
    });
    check('BƯỚC 2 Mục 2: tràn dọc khi đủ 5 chữ → pill nói chiều cao (KHÔNG có "5/5"), EMR ghi "chiều cao vượt khung hiển thị"; thiếu ngang giữ "không đủ 5 chữ/dòng"',
      !/5\/5/.test(etdrsTallWarn.tall.text) && /Chiều cao vượt khung/.test(etdrsTallWarn.tall.text) &&
      etdrsTallWarn.tall.hidden === false &&
      etdrsTallWarn.tall.note === 'chiều cao vượt khung hiển thị' &&
      /3\/5/.test(etdrsTallWarn.width.text) && !/chiều cao/i.test(etdrsTallWarn.width.text) &&
      etdrsTallWarn.width.note === 'không đủ 5 chữ/dòng' &&
      /3\/5/.test(etdrsTallWarn.both.text) && /chiều cao/i.test(etdrsTallWarn.both.text) &&
      /không đủ 5 chữ\/dòng/.test(etdrsTallWarn.both.note) && /chiều cao/i.test(etdrsTallWarn.both.note),
      `tall="${etdrsTallWarn.tall.text}"/${etdrsTallWarn.tall.note}, ` +
      `width="${etdrsTallWarn.width.text}"/${etdrsTallWarn.width.note}, ` +
      `both="${etdrsTallWarn.both.text}"/${etdrsTallWarn.both.note}`);


    await page.evaluate(() => { window.__currentExam = null; });
    await page.evaluate(async () => {
      const m = window.__getTestModule('far-vision-etdrs');
      await m.render(window.__state.stepIndex);
    });
    await page.waitForTimeout(500);
    const etdrsSessionBanner = await page.evaluate(() => {
      const b = document.getElementById('etdrs-no-session');
      return {
        cls: b ? b.className : '',
        visible: !!b && !b.hidden && b.getBoundingClientRect().height > 0,
        startExam: !!document.getElementById('etdrs-start-exam-btn'),
      };
    });
    check('Đợt 2 ETDRS D1: chưa mở phiên hiện .vt-no-session-banner (renderNoSessionBanner) + nút Bắt đầu khám',
      /vt-no-session-banner/.test(etdrsSessionBanner.cls) && etdrsSessionBanner.visible && etdrsSessionBanner.startExam,
      `cls="${etdrsSessionBanner.cls}", visible=${etdrsSessionBanner.visible}, start=${etdrsSessionBanner.startExam}`);
    await page.screenshot({ path: d2Artifact('etdrs-390-no-session') });
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
    });

    // ----- (2) Snellen + bảng hợp nhất: cùng token, nhãn "Đảo ký tự" -----
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
    });
    await openTest('far-vision-snellen');
    await page.waitForTimeout(600);
    await page.screenshot({ path: d2Artifact('snellen-1920') });
    const snellenTone = await page.evaluate(() => {
      const hud = document.querySelector('[data-test="va-chart-hud"]');
      const shuffle = document.querySelector('.snellen-toolbar [data-action="shuffle"]');
      return {
        hudBorder: hud ? getComputedStyle(hud).borderTopColor : '',
        hudLabel: (() => {
          const l = document.querySelector('.va-hud-label');
          return l ? getComputedStyle(l).color : '';
        })(),
        shuffleText: shuffle ? shuffle.textContent.trim() : '',
      };
    });
    await openTest('far-vision-unified');
    await page.waitForTimeout(600);
    await page.screenshot({ path: d2Artifact('va-unified-1920') });
    const unifiedTone = await page.evaluate(() => {
      const active = document.querySelector('.va-toolbar-btn.is-active');
      const shuffle = document.querySelector('[data-action="shuffle"]');
      return {
        activeBg: active ? getComputedStyle(active).backgroundColor : '',
        activeFg: active ? getComputedStyle(active).color : '',
        shuffleText: shuffle ? shuffle.textContent.trim() : '',
        toolbarLabel: document.querySelector('[data-test="va-chart-toolbar"]')?.getAttribute('aria-label') || '',
      };
    });
    check('Đợt 2 Snellen + VA hợp nhất: HUD dùng token --vt-* (viền #e2e8f0, nhãn #64748b), nhãn nút "Đảo ký tự", active #2563eb',
      /rgb\(226, 232, 240\)/.test(snellenTone.hudBorder) && /rgb\(100, 116, 139\)/.test(snellenTone.hudLabel) &&
      /Đảo ký tự/.test(snellenTone.shuffleText) && /Đảo ký tự/.test(unifiedTone.shuffleText) &&
      /rgb\(37, 99, 235\)/.test(unifiedTone.activeBg) && /rgb\(255, 255, 255\)/.test(unifiedTone.activeFg),
      `snellen hud=${snellenTone.hudBorder}/label=${snellenTone.hudLabel} đảo="${snellenTone.shuffleText}", ` +
      `unified đảo="${unifiedTone.shuffleText}" active=${unifiedTone.activeBg}/${unifiedTone.activeFg}`);

    // E1 — Snellen + hợp nhất ở 390 (HUD/toolbar vẫn đúng khung).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await openTest('far-vision-snellen');
    await page.waitForTimeout(600);
    await page.screenshot({ path: d2Artifact('snellen-390') });
    await openTest('far-vision-unified');
    await page.waitForTimeout(600);
    await page.screenshot({ path: d2Artifact('va-unified-390') });
    const va390D2 = await page.evaluate(() => {
      const hud = document.querySelector('[data-test="va-chart-hud"]');
      const chip = document.getElementById('distance-indicator');
      const tb = document.querySelector('[data-test="va-chart-toolbar"]');
      return {
        hud: hud ? hud.getBoundingClientRect().toJSON() : null,
        chip: chip && getComputedStyle(chip).display !== 'none' ? chip.getBoundingClientRect().toJSON() : null,
        tb: tb ? tb.getBoundingClientRect().toJSON() : null,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    check('Đợt 2 VA hợp nhất 390×844: HUD không bị chip đè, toolbar trong khung, không tràn ngang',
      !!va390D2.hud && (!va390D2.chip || !d2Overlap(va390D2.hud, va390D2.chip)) &&
      !!va390D2.tb && va390D2.tb.left >= -1 && va390D2.tb.right <= 391 && va390D2.docOverflow <= 2,
      `hud=${!!va390D2.hud}, chipOverlap=${d2Overlap(va390D2.hud, va390D2.chip)}, toolbar=${JSON.stringify(va390D2.tb && [Math.round(va390D2.tb.left), Math.round(va390D2.tb.right)])}, doc=${va390D2.docOverflow}`);

    // E2 — spot-check 320px: toolbar ETDRS / Snellen / hợp nhất không tràn ngang.
    await page.setViewportSize({ width: 320, height: 720 });
    await page.waitForTimeout(400);
    const overflow320 = {};
    for (const tid of ['far-vision-etdrs', 'far-vision-snellen', 'far-vision-unified']) {
      await openTest(tid);
      await page.waitForTimeout(600);
      overflow320[tid] = await page.evaluate(() => {
        const bar = document.querySelector('[data-test="va-chart-toolbar"], #etdrs-score-panel');
        return {
          doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          bar: bar ? bar.scrollWidth - bar.clientWidth : -1,
          barRight: bar ? Math.round(bar.getBoundingClientRect().right) : -1,
        };
      });
    }
    check('Đợt 2 E2 320px: thanh công cụ ETDRS / Snellen / VA hợp nhất không tràn ngang',
      Object.values(overflow320).every((r) => r.doc <= 2 && r.bar <= 2 && r.barRight <= 321),
      Object.entries(overflow320).map(([k, v]) => `${k.split('-').pop()}:doc=${v.doc}/bar=${v.bar}/right=${v.barRight}`).join(' | '));

    // ----- (3) Auto VA: Intro/Prep chuẩn, HUD trên cùng, pad cảm ứng, kết quả -----
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    const autoIds = ['far-vision-auto-distance-va', 'near-vision-auto-near-va',
      'far-vision-auto-bcva-crowding', 'retina-auto-contrast-e'];
    const autoIntros = [];
    for (const tid of autoIds) {
      await openTest(tid);
      await page.waitForTimeout(500);
      autoIntros.push(await page.evaluate(() => ({
        intro: !!document.querySelector('.vt-intro'),
        h1: document.querySelectorAll('#display-board h1').length,
        primary: (() => {
          const b = document.querySelector('.vt-intro .vt-btn--primary');
          return b ? getComputedStyle(b).backgroundColor : '';
        })(),
        startId: !!document.getElementById('bcva-start-btn'),
      })));
    }
    await page.screenshot({ path: d2Artifact('auto-intro-1920') });
    check('Đợt 2 Auto VA: 4 module dùng chung khung .vt-intro, 1 h1, nút chính .vt-btn--primary #2563eb',
      autoIntros.length === 4 && autoIntros.every((r) => r.intro && r.h1 === 1 && r.startId &&
        /rgb\(37, 99, 235\)/.test(r.primary)),
      autoIntros.map((r, i) => `${autoIds[i].split('-').pop()}:intro=${r.intro}/h1=${r.h1}/btn=${r.primary}`).join(' | '));

    // Pad + HUD ở màn đo (Auto Distance VA) — 1920 và 390.
    await openTest('far-vision-auto-distance-va');
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__getTestModule('far-vision-auto-distance-va')._startTest());
    await page.waitForTimeout(500);
    await page.screenshot({ path: d2Artifact('auto-hud-pad-1920') });
    const autoPadDesk = await page.evaluate(() => {
      const pad = document.getElementById('auto-va-distance-pad');
      const stage = document.querySelector('[data-test="auto-va-distance-stage"]');
      const btns = pad ? Array.from(pad.querySelectorAll('button')).map((b) => {
        const r = b.getBoundingClientRect();
        return { w: r.width, h: r.height, label: b.getAttribute('aria-label') || b.textContent.trim() };
      }) : [];
      return {
        hud: !!document.querySelector('[data-test="auto-va-distance-hud"]'),
        hudTop: (() => {
          const h = document.querySelector('[data-test="auto-va-distance-hud"]');
          return h ? Math.round(h.getBoundingClientRect().top) : -1;
        })(),
        pad: !!pad,
        padTop: pad ? Math.round(pad.getBoundingClientRect().top) : -1,
        stageBottom: stage ? Math.round(stage.getBoundingClientRect().bottom) : -1,
        btns,
        toggle: !!document.querySelector('[data-test="auto-va-distance-pad-toggle"]'),
      };
    });
    check('Đợt 2 Auto VA E4: HUD trên cùng + pad 4 mũi tên ≥52×52, aria-label, pad nằm dưới chữ E (không đè)',
      autoPadDesk.hud && autoPadDesk.pad && autoPadDesk.toggle &&
      autoPadDesk.btns.length === 4 &&
      autoPadDesk.btns.every((b) => b.w >= 52 && b.h >= 52 && b.label.length > 0) &&
      autoPadDesk.padTop >= autoPadDesk.stageBottom - 1,
      `hud=${autoPadDesk.hud}@${autoPadDesk.hudTop}, padTop=${autoPadDesk.padTop} >= stageBottom=${autoPadDesk.stageBottom}, ` +
      autoPadDesk.btns.map((b) => `${b.w}×${b.h}`).join('/'));

    // Ẩn/hiện pad + Tab tới được từng nút (C1).
    await page.click('[data-test="auto-va-distance-pad-toggle"]');
    await page.waitForTimeout(200);
    const padHidden = await page.evaluate(() => document.getElementById('auto-va-distance-pad')?.hidden === true);
    await page.click('[data-test="auto-va-distance-pad-toggle"]');
    await page.waitForTimeout(200);
    const padShown = await page.evaluate(() => document.getElementById('auto-va-distance-pad')?.hidden === false);
    await page.focus('[data-test="auto-va-distance-pad-toggle"]');
    const padTabStops = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      padTabStops.push(await page.evaluate(() => {
        const a = document.activeElement;
        return a ? (a.getAttribute('data-dir') || a.tagName) : '';
      }));
    }
    check('Đợt 2 Auto VA C1: nút ẩn/hiện pad hoạt động, Tab đi qua đủ 4 nút mũi tên',
      padHidden && padShown &&
      ['up', 'left', 'right', 'down'].every((d) => padTabStops.includes(d)),
      `hidden=${padHidden}, shown=${padShown}, tab=${padTabStops.join('>')}`);

    // 390×844: pad + HUD trong khung, không che E.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: d2Artifact('auto-hud-pad-390') });
    const autoPadMob = await page.evaluate(() => {
      const pad = document.getElementById('auto-va-distance-pad');
      const stage = document.querySelector('[data-test="auto-va-distance-stage"]');
      const hud = document.querySelector('[data-test="auto-va-distance-hud"]');
      const chip = document.getElementById('distance-indicator');
      const btns = pad ? Array.from(pad.querySelectorAll('button')).map((b) => {
        const r = b.getBoundingClientRect();
        return { w: r.width, h: r.height };
      }) : [];
      const rr = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
      return {
        pad: rr(pad), stage: rr(stage), hud: rr(hud), chip: rr(chip && chip.offsetParent !== null ? chip : null),
        btns,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        screenH: window.innerHeight,
      };
    });
    check('Đợt 2 Auto VA E4 390×844: pad ≥52×52 nằm trong viewport, không đè chữ E, HUD không bị chip đè',
      autoPadMob.btns.length === 4 && autoPadMob.btns.every((b) => b.w >= 52 && b.h >= 52) &&
      autoPadMob.pad.bottom <= autoPadMob.screenH + 1 &&
      autoPadMob.pad.top >= autoPadMob.stage.bottom - 1 &&
      (!autoPadMob.chip || !d2Overlap(autoPadMob.hud, autoPadMob.chip)) &&
      autoPadMob.docOverflow <= 2,
      `pad=${JSON.stringify(autoPadMob.pad && [Math.round(autoPadMob.pad.top), Math.round(autoPadMob.pad.bottom)])}, ` +
      `stageBottom=${Math.round(autoPadMob.stage.bottom)}, sizes=${autoPadMob.btns.map((b) => `${b.w}×${b.h}`).join('/')}, doc=${autoPadMob.docOverflow}`);

    // Auto Contrast E: pad có thêm nút "Không nhìn thấy" (390).
    await openTest('retina-auto-contrast-e');
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__getTestModule('retina-auto-contrast-e')._startTest());
    await page.waitForTimeout(400);
    await page.screenshot({ path: d2Artifact('auto-contrast-390') });
    const contrastPad = await page.evaluate(() => {
      const pad = document.getElementById('ac-e-pad');
      const blank = document.getElementById('ac-e-blank');
      const stage = document.querySelector('[data-test="auto-va-contrast-stage"]');
      return {
        buttons: pad ? pad.querySelectorAll('button').length : 0,
        blank: !!blank && blank.getBoundingClientRect().height >= 52,
        padTop: pad ? Math.round(pad.getBoundingClientRect().top) : -1,
        stageBottom: stage ? Math.round(stage.getBoundingClientRect().bottom) : -1,
        hud: !!document.querySelector('[data-test="auto-va-contrast-hud"]'),
      };
    });
    check('Đợt 2 Auto Contrast E 390×844: pad 4 hướng + nút "Không nhìn thấy" ≥52px, dưới vùng chữ E',
      contrastPad.hud && contrastPad.buttons === 5 && contrastPad.blank &&
      contrastPad.padTop >= contrastPad.stageBottom - 1,
      `hud=${contrastPad.hud}, buttons=${contrastPad.buttons}, blank=${contrastPad.blank}, padTop=${contrastPad.padTop}>=${contrastPad.stageBottom}`);

    // ----- (4) Màn kết quả Auto VA: chưa phiên → banner + Lưu; có phiên → Đã lưu ✓ -----
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__currentExam = null;
      window.__autoCaptures = [];
      if (!window.__autoCapBound) {
        window.__autoCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.test_type === 'Auto Distance VA') {
            window.__autoCaptures.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
      const m = window.__getTestModule('far-vision-auto-distance-va');
      m._results = { OD: 0.30, OS: 0.40 };
      m._finishTest();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: d2Artifact('auto-result-1920') });
    const autoResultNoSession = await page.evaluate(() => ({
      page: !!document.querySelector('.vt-result-page'),
      title: (document.querySelector('.vt-result-page__title')?.textContent || '').trim(),
      rows: document.querySelectorAll('.vt-result-page__metric').length,
      badge: (document.querySelector('[data-test="auto-va-distance-save-state"]')?.textContent || '').trim(),
      bannerVisible: document.querySelector('[data-test="auto-va-distance-session-banner"]')?.hidden === false,
      bannerCls: document.getElementById('auto-va-distance-no-session')?.className || '',
      focus: document.activeElement?.id,
      caps: (window.__autoCaptures || []).length,
      h1: document.querySelectorAll('#display-board h1').length,
    }));
    await page.evaluate(() => document.getElementById('auto-va-distance-save-btn')?.click());
    await page.waitForTimeout(300);
    const autoSaveBlocked = await page.evaluate(() => ({
      caps: (window.__autoCaptures || []).length,
      bannerVisible: document.querySelector('[data-test="auto-va-distance-session-banner"]')?.hidden === false,
      badge: (document.querySelector('[data-test="auto-va-distance-save-state"]')?.textContent || '').trim(),
    }));
    check('Đợt 2 Auto VA D4/B6: màn kết quả .vt-result-page đủ số đo + Làm lại + banner mở phiên; chưa phiên bấm Lưu không lưu giả',
      autoResultNoSession.page && /Hoàn thành/.test(autoResultNoSession.title) &&
      autoResultNoSession.rows === 2 && autoResultNoSession.badge === 'Chưa lưu' &&
      /vt-no-session-banner/.test(autoResultNoSession.bannerCls) && autoResultNoSession.bannerVisible &&
      autoResultNoSession.focus === 'auto-va-distance-save-btn' &&
      autoResultNoSession.caps === 0 && autoResultNoSession.h1 === 1 &&
      autoSaveBlocked.caps === 0 && autoSaveBlocked.bannerVisible && autoSaveBlocked.badge === 'Chưa lưu',
      `page=${autoResultNoSession.page}/${autoResultNoSession.rows} số, badge="${autoResultNoSession.badge}", ` +
      `banner=${autoResultNoSession.bannerVisible}, focus=${autoResultNoSession.focus}, caps=${autoResultNoSession.caps}→${autoSaveBlocked.caps}`);

    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
    });
    await page.evaluate(() => document.getElementById('auto-va-distance-save-btn')?.click());
    await page.waitForTimeout(400);
    const autoSaved = await page.evaluate(() => ({
      caps: (window.__autoCaptures || []).length,
      badge: (document.querySelector('[data-test="auto-va-distance-save-state"]')?.textContent || '').trim(),
      saveLabel: (document.getElementById('auto-va-distance-save-btn')?.textContent || '').trim(),
      saveDisabled: !!document.getElementById('auto-va-distance-save-btn')?.disabled,
      bannerHidden: document.querySelector('[data-test="auto-va-distance-session-banner"]')?.hidden === true,
      focus: document.activeElement?.id,
    }));
    await page.evaluate(() => document.getElementById('auto-va-distance-save-btn')?.click());
    await page.waitForTimeout(300);
    const autoDouble = await page.evaluate(() => (window.__autoCaptures || []).length);
    check('Đợt 2 Auto VA D4/B6: có phiên → "Đã lưu ✓" bằng CHỮ, khóa double-save, focus về Làm lại',
      autoSaved.caps === 1 && autoSaved.badge === 'Đã lưu ✓' && /Đã lưu ✓/.test(autoSaved.saveLabel) &&
      autoSaved.saveDisabled && autoSaved.bannerHidden && autoSaved.focus === 'auto-va-distance-restart-btn' &&
      autoDouble === 1,
      `caps=${autoSaved.caps}→${autoDouble}, badge="${autoSaved.badge}", save="${autoSaved.saveLabel}"/${autoSaved.saveDisabled}, ` +
      `bannerHidden=${autoSaved.bannerHidden}, focus=${autoSaved.focus}`);

    // Làm lại → quay về .vt-intro (không màn trắng).
    await page.evaluate(() => document.getElementById('auto-va-distance-restart-btn')?.click());
    await page.waitForTimeout(400);
    const autoRestart = await page.evaluate(() => ({
      intro: !!document.querySelector('.vt-intro'),
      start: !!document.getElementById('bcva-start-btn'),
    }));
    check('Đợt 2 Auto VA D4: "Làm lại" quay về khung Intro chuẩn (không màn trắng)',
      autoRestart.intro && autoRestart.start,
      `intro=${autoRestart.intro}, start=${autoRestart.start}`);

    // Ảnh màn kết quả 390×844 (dùng lại module Auto Distance VA).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      window.__currentExam = null;
      const m = window.__getTestModule('far-vision-auto-distance-va');
      m._results = { OD: 0.30, OS: 0.40 };
      m._finishTest();
    });
    await page.waitForTimeout(400);
    // Toast là thông báo tạm thời (3s) — chờ tự tắt để ảnh artifact chỉ còn
    // màn kết quả, không chồng 2 toast lên nút Làm lại/Lưu.
    await page.waitForTimeout(3400);
    await page.evaluate(() => document.querySelectorAll('.toast-notification').forEach((el) => el.remove()));
    await page.screenshot({ path: d2Artifact('auto-result-390') });
    const autoResultMob = await page.evaluate(() => {
      const pageEl = document.querySelector('.vt-result-page');
      const btns = Array.from(document.querySelectorAll('.vt-result-page__actions .vt-btn'))
        .map((b) => b.getBoundingClientRect());
      return {
        page: !!pageEl,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minBtn: btns.length ? Math.min(...btns.map((r) => Math.min(r.width, r.height))) : 0,
        actionsBottom: btns.length ? Math.max(...btns.map((r) => r.bottom)) : 0,
      };
    });
    check('Đợt 2 Auto VA E1 390×844: màn kết quả không tràn ngang, nút Làm lại/Lưu ≥44px',
      autoResultMob.page && autoResultMob.docOverflow <= 2 && autoResultMob.minBtn >= 44,
      `page=${autoResultMob.page}, doc=${autoResultMob.docOverflow}, minBtn=${autoResultMob.minBtn.toFixed(0)}px`);

    // Ảnh Intro Auto VA ở 390 (E1).
    await page.evaluate(() => window.__getTestModule('far-vision-auto-distance-va').render(0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: d2Artifact('auto-intro-390') });

    // Trả về trạng thái nền để artifact ui-smoke cuối không dính sidebar mở.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => document.getElementById('sidebar').classList.add('sidebar-hidden'));
    await page.waitForTimeout(400);

    // ================================================================
    // BƯỚC 1 (Mục 3 + Mục 4) — nút menu góc trên-trái; không tự mở menu
    // khi rê chuột góc dưới-trái; con lăn hiệu chuẩn không rò xuống bài test.
    // ================================================================
    const menuRect = () => page.evaluate(() => {
      const b = document.getElementById('menu-toggle-btn');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      const svg = b.querySelector('svg');
      return {
        top: r.top, left: r.left, w: r.width, h: r.height,
        opacity: parseFloat(cs.opacity),
        radius: parseFloat(cs.borderTopLeftRadius),
        icon: svg ? svg.getBoundingClientRect().width : 0,
      };
    });

    // Đo chồng chéo nút menu với các phần tử chrome đang hiện ở viewport.
    // .pwa-offline-badge chỉ có trong DOM khi offline → tạo tạm để đo vị trí CSS.
    const menuOverlaps = () => page.evaluate(() => {
      const b = document.getElementById('menu-toggle-btn');
      if (!b) return null;
      const br = b.getBoundingClientRect();
      const hit = (r) => !(r.right <= br.left || br.right <= r.left || r.bottom <= br.top || br.bottom <= r.top);
      const rect = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
      const probe = (sel, force) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const prev = el.style.display;
        if (force && getComputedStyle(el).display === 'none') el.style.display = 'block';
        const r = el.getBoundingClientRect();
        if (force) el.style.display = prev;
        if (!r.width || !r.height) return null;
        return { overlap: hit(r), rect: rect(r) };
      };
      const out = {
        etdrsHud: probe('#etdrs-hud'),
        vaChartHud: probe('.va-chart-hud'),
        autoHud: probe('.vt-hud--auto'),
        chip: probe('#distance-indicator', true),
      };
      let badge = document.querySelector('.pwa-offline-badge');
      let temp = false;
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'pwa-offline-badge';
        badge.textContent = 'Offline';
        document.body.appendChild(badge);
        temp = true;
      }
      const bdr = badge.getBoundingClientRect();
      out.badge = { overlap: hit(bdr), rect: rect(bdr) };
      if (temp) badge.remove();
      return out;
    });

    // (1) Vị trí/kích thước/độ mờ nút menu ở desktop.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    // Artifact chụp ở preset hiển thị mặc định (Standard) — tránh dính preset
    // "Tương phản cao" còn sót từ flow trước làm ảnh bị bạc màu.
    await page.evaluate(() => {
      if (window.__displayManager && window.__displayManager.applyPreset) {
        window.__displayManager.applyPreset('standard');
      }
    });
    await page.evaluate(() => document.getElementById('sidebar').classList.add('sidebar-hidden'));
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(700);
    const menu1920 = await menuRect();
    check('BƯỚC 1 Mục 3: #menu-toggle-btn ở góc trên-trái 44×44, icon 24px, mờ ≤0.25 khi nghỉ',
      !!menu1920 && menu1920.top <= 16 && menu1920.left <= 16 &&
      Math.abs(menu1920.w - 44) <= 1 && Math.abs(menu1920.h - 44) <= 1 &&
      Math.abs(menu1920.icon - 24) <= 1 && menu1920.opacity <= 0.25,
      menu1920 ? `top=${menu1920.top.toFixed(0)}, left=${menu1920.left.toFixed(0)}, ` +
        `${menu1920.w.toFixed(0)}×${menu1920.h.toFixed(0)}, icon=${menu1920.icon.toFixed(0)}px, ` +
        `opacity=${menu1920.opacity}, radius=${menu1920.radius}` : 'no button');

    // (2) Rê chuột góc dưới-trái KHÔNG được tự mở menu.
    await page.mouse.move(20, 1060);
    await page.waitForTimeout(150);
    await page.mouse.move(30, 1070);
    await page.waitForTimeout(300);
    const sidebarAfterHover = await page.evaluate(() => ({
      hidden: document.getElementById('sidebar').classList.contains('sidebar-hidden'),
      width: document.getElementById('sidebar').getBoundingClientRect().width,
    }));
    check('BƯỚC 1 Mục 3: rê chuột góc dưới-trái KHÔNG tự mở menu (#sidebar vẫn đóng)',
      sidebarAfterHover.hidden && sidebarAfterHover.width === 0,
      `hidden=${sidebarAfterHover.hidden}, width=${sidebarAfterHover.width}`);

    const overlap1920Etdrs = await menuOverlaps();
    await page.screenshot({ path: path.join(ARTIFACTS, 'menu-toggle-topleft-1920.png') });

    // 390×844: nút menu không đè HUD ETDRS / chip khoảng cách.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const menuBtn390 = await menuRect();
    const overlap390Etdrs = await menuOverlaps();
    await page.screenshot({ path: path.join(ARTIFACTS, 'menu-toggle-topleft-390.png') });

    // .va-chart-hud (bảng hợp nhất) ở 390 rồi 1920.
    await openTest('far-vision-unified');
    await page.waitForTimeout(500);
    const overlap390Va = await menuOverlaps();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(500);
    const overlap1920Va = await menuOverlaps();

    // .vt-hud--auto (nhóm Auto VA) ở 1920 rồi 390.
    await openTest('far-vision-auto-distance-va');
    await page.waitForTimeout(500);
    const overlap1920Auto = await menuOverlaps();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    const overlap390Auto = await menuOverlaps();

    const overlapGroups = {
      '1920 ETDRS': overlap1920Etdrs, '390 ETDRS': overlap390Etdrs,
      '1920 VA': overlap1920Va, '390 VA': overlap390Va,
      '1920 Auto': overlap1920Auto, '390 Auto': overlap390Auto,
    };
    const overlapFails = [];
    Object.entries(overlapGroups).forEach(([label, group]) => {
      if (!group) { overlapFails.push(`${label}:no-dom`); return; }
      Object.entries(group).forEach(([key, val]) => {
        if (val && val.overlap) overlapFails.push(`${label}:${key}`);
      });
    });
    const overlapMeasured = {
      etdrs: [overlap1920Etdrs, overlap390Etdrs].filter(Boolean).length,
      va: [overlap1920Va, overlap390Va].filter(Boolean).length,
      auto: [overlap1920Auto, overlap390Auto].filter(Boolean).length,
    };
    check('BƯỚC 1 Mục 3: nút menu không đè #etdrs-hud / .va-chart-hud / .vt-hud--auto / chip / badge ở 1920 và 390',
      overlapFails.length === 0 && menuBtn390 && menuBtn390.top <= 16 && menuBtn390.left <= 16 &&
      Math.abs(menuBtn390.w - 44) <= 1 && Math.abs(menuBtn390.h - 44) <= 1,
      `${overlapFails.length ? 'chồng=' + overlapFails.join(',') : 'không chồng'} | ` +
      `đo: etdrs=${overlapMeasured.etdrs}, va=${overlapMeasured.va}, auto=${overlapMeasured.auto} | ` +
      `390 button=${menuBtn390 ? `${menuBtn390.w.toFixed(0)}×${menuBtn390.h.toFixed(0)}@${menuBtn390.left.toFixed(0)},${menuBtn390.top.toFixed(0)}` : 'no'}`);

    // (4) Cả phím ~ (Shift+`) và ` đều toggle menu.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.getElementById('sidebar').classList.add('sidebar-hidden');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    const menuOpen = () => page.evaluate(() => !document.getElementById('sidebar').classList.contains('sidebar-hidden'));
    await page.keyboard.down('Shift');
    await page.keyboard.press('Backquote');
    await page.keyboard.up('Shift');
    await page.waitForTimeout(400);
    const tildeOpened = await menuOpen();
    const hintOpen = await page.evaluate(() => {
      const el = document.querySelector('.sidebar-key-hint');
      const k = document.querySelector('#menu-toggle-btn .menu-toggle-kbd');
      const r = el ? el.getBoundingClientRect() : null;
      return {
        hint: !!el && /~/.test(el.textContent) && !!r && r.width > 0 && r.height > 0,
        color: el ? getComputedStyle(el).color : '',
        kbd: !!k && k.textContent.trim() === '~',
      };
    });
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(400);
    const backtickClosed = !(await menuOpen());
    const hintClosed = await page.evaluate(() => {
      const el = document.querySelector('.sidebar-key-hint');
      return !!el && getComputedStyle(el).display === 'none';
    });
    check('BƯỚC 1 Mục 3: phím ~ mở menu và phím ` đóng menu (toggle)',
      tildeOpened && backtickClosed, `~→open=${tildeOpened}, \`→close=${backtickClosed}`);
    check('BƯỚC 1 Mục 3: có <kbd>~</kbd> trên nút menu + 1 dòng gợi ý chân sidebar khi mở, ẩn khi đóng',
      hintOpen.kbd && hintOpen.hint && hintClosed,
      `kbd=${hintOpen.kbd}, hintOpen=${hintOpen.hint}, hintClosed=${hintClosed}, color=${hintOpen.color}`);

    // (5)+(6) Modal hiệu chuẩn trên nền ETDRS: lăn chuột đổi cỡ thẻ theo bước,
    // stepIndex ETDRS phía sau KHÔNG đổi; đóng modal thì wheel đổi dòng lại.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(800);
    const stepBeforeCc = await page.evaluate(() => window.__state.stepIndex);
    await page.evaluate(() => document.getElementById('cc-calib-btn').click());
    await page.waitForTimeout(500);
    const ccInit = await page.evaluate(() => ({
      overlay: !!document.querySelector('.cc-modal-overlay'),
      value: parseFloat(document.getElementById('ccSlider')?.value),
      instruction: document.querySelector('.cc-instruction')?.textContent || '',
    }));
    const wheelOn = (sel, deltaY, shiftKey = false) => page.evaluate(({ sel, deltaY, shiftKey }) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.dispatchEvent(new WheelEvent('wheel', {
        deltaY, deltaMode: 0, shiftKey, bubbles: true, cancelable: true,
      }));
      return true;
    }, { sel, deltaY, shiftKey });

    const readCc = () => page.evaluate(() => {
      const slider = document.getElementById('ccSlider');
      const card = document.getElementById('ccCard');
      return {
        value: slider ? parseFloat(slider.value) : -1,
        cardW: card ? card.getBoundingClientRect().width : -1,
        step: window.__state.stepIndex,
      };
    });
    await wheelOn('#ccSlider', -100);            // cuộn lên → +1 px
    await page.waitForTimeout(120);
    const ccUp = await readCc();
    await wheelOn('#ccSlider', 100);             // cuộn xuống → −1 px
    await page.waitForTimeout(120);
    const ccDown = await readCc();
    await wheelOn('#ccSlider', -60, true);      // Shift + cuộn lên → +5 px
    await page.waitForTimeout(160);
    const ccShift = await readCc();
    await page.screenshot({ path: path.join(ARTIFACTS, 'cc-calib-wheel-1920.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(ARTIFACTS, 'cc-calib-wheel-390.png') });

    check('BƯỚC 1 Mục 4: lăn chuột trong modal hiệu chuẩn chỉnh +1 / −1 / Shift +5 px, thẻ cập nhật khớp',
      ccInit.overlay &&
      Math.abs(ccUp.value - (ccInit.value + 1)) < 0.01 &&
      Math.abs(ccDown.value - ccInit.value) < 0.01 &&
      Math.abs(ccShift.value - (ccInit.value + 5)) < 0.01 &&
      Math.abs(ccShift.cardW - ccShift.value) <= 1.5,
      `init=${ccInit.value}, up=${ccUp.value}, down=${ccDown.value}, shift=${ccShift.value}, ` +
      `cardW=${ccShift.cardW.toFixed(1)}`);
    check('BƯỚC 1 Mục 4: lăn chuột trong modal KHÔNG rò NEXT/PREV (stepIndex ETDRS giữ nguyên)',
      ccUp.step === stepBeforeCc && ccDown.step === stepBeforeCc && ccShift.step === stepBeforeCc,
      `step ${stepBeforeCc} → ${ccUp.step}/${ccDown.step}/${ccShift.step}`);
    check('BƯỚC 1 Mục 4: .cc-instruction có hướng dẫn cuộn chuột (Shift chỉnh nhanh)',
      /cuộn/i.test(ccInit.instruction) && /chuột/i.test(ccInit.instruction) && /Shift/i.test(ccInit.instruction),
      ccInit.instruction.replace(/\s+/g, ' ').slice(0, 120));

    // Đóng modal (nút X trong modal) rồi lăn chuột trên ETDRS → đổi dòng bình thường.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector('.cc-modal-close')?.click());
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
      if (window.__calibrator && window.__calibrator.reloadFromStorage) window.__calibrator.reloadFromStorage();
    });
    await page.waitForTimeout(500); // > throttle wheel 250ms của UniversalInput
    const stepClosedBefore = await page.evaluate(() => window.__state.stepIndex);
    await page.mouse.move(960, 620);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(600);
    const stepClosedAfter = await page.evaluate(() => window.__state.stepIndex);
    const windowRect = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const winRect = 960 <= windowRect.w && 620 <= windowRect.h;
    check('BƯỚC 1 Mục 4: đóng modal → lăn chuột trên ETDRS đổi dòng bình thường (không rò listener)',
      winRect && stepClosedAfter > stepClosedBefore,
      `step ${stepClosedBefore} → ${stepClosedAfter}, pointer=${winRect}`);

    // ================================================================
    // BƯỚC 2 Mục 1 — Mặt đồng hồ loạn thị: mở bài sạch (không V, không
    // highlight, nền trắng), phím R + nút ↺ Đặt lại, rời bài dọn state.
    // ================================================================
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await openTest('astigmatism');
    await page.waitForTimeout(700);
    const readAstig = () => page.evaluate(() => {
      const m = window.__getTestModule('astigmatism');
      const canvas = m._canvas;
      let blue = 0; // pixel highlight xanh rgba(0,86,179,0.55) pha trên trắng
      let bgWhite = false;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < img.length; i += 4) {
          const r = img[i]; const g = img[i + 1]; const b = img[i + 2];
          if (b - r > 30 && b > 150 && g > 60) blue++;
        }
        const p = ctx.getImageData(2, 2, 1, 1).data;
        bgWhite = p[0] > 250 && p[1] > 250 && p[2] > 250;
      }
      const saveBtn = document.getElementById('astig-save-btn');
      const resetBtn = document.getElementById('astig-reset-btn');
      return {
        axis: m._selectedAxis, hour: m._selectedHour, index: m._currentIndex,
        duochrome: m._isDuochrome, blue, bgWhite,
        saveDisabled: saveBtn ? saveBtn.disabled : null,
        hasReset: !!resetBtn,
        infoText: (document.querySelector('.astig-info')?.textContent || '').replace(/\s+/g, ' ').trim(),
      };
    });
    const astigOpen = await readAstig();
    check('BƯỚC 2 Mục 1: mở astigmatism sạch — _selectedAxis null, không khối V/highlight xanh, nền trắng, ẩn dòng Maddox V, có ↺ Đặt lại + [R]',
      astigOpen.axis === null && astigOpen.hour === null && astigOpen.blue === 0 &&
      astigOpen.bgWhite && astigOpen.duochrome === false && astigOpen.saveDisabled === true &&
      astigOpen.hasReset && /\[R\] đặt lại/.test(astigOpen.infoText) &&
      !/Maddox V:/.test(astigOpen.infoText),
      `axis=${astigOpen.axis}, hour=${astigOpen.hour}, bluePx=${astigOpen.blue}, white=${astigOpen.bgWhite}, ` +
      `saveDisabled=${astigOpen.saveDisabled}, reset=${astigOpen.hasReset}, info="${astigOpen.infoText.slice(0, 90)}"`);

    // drawDial chỉ vẽ khối V khi được yêu cầu (showMaddox) — chặn hồi quy
    // "mở bài đã thấy V ở 0°".
    const astigDraw = await page.evaluate(async () => {
      const { drawDial } = await import('/modules/astigmatism.js');
      const countDark = (show) => {
        const c = document.createElement('canvas');
        c.width = 400; c.height = 400;
        const ctx = c.getContext('2d');
        drawDial(ctx, 400, 400, 1, 0, false, null, show);
        const d = ctx.getImageData(0, 0, 400, 400).data;
        let dark = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
        }
        return dark;
      };
      return { off: countDark(false), on: countDark(true) };
    });
    check('BƯỚC 2 Mục 1: drawDial(false) không vẽ khối V — số điểm đen tăng rõ khi showMaddox=true',
      astigDraw.on > astigDraw.off * 1.03,
      `dark off=${astigDraw.off}, on=${astigDraw.on}`);

    // D bật Duochrome → R phải tắt về nền trắng + xóa trục.
    await page.keyboard.press('d');
    await page.waitForTimeout(300);
    const astigDuo = await readAstig();
    await page.keyboard.press('r');
    await page.waitForTimeout(300);
    const astigKeyReset = await readAstig();
    check('BƯỚC 2 Mục 1: phím R đặt lại — tắt Duochrome về nền trắng, _selectedAxis về null',
      astigDuo.duochrome === true && astigDuo.bgWhite === false &&
      astigKeyReset.duochrome === false && astigKeyReset.bgWhite === true &&
      astigKeyReset.axis === null && astigKeyReset.hour === null,
      `duo=${astigDuo.duochrome}/white=${astigDuo.bgWhite} → reset=${astigKeyReset.duochrome}/white=${astigKeyReset.bgWhite}/axis=${astigKeyReset.axis}`);

    // Click chọn trục 90° (3 giờ) → V + highlight cùng hiện, nút Lưu bật.
    await page.evaluate(() => {
      const m = window.__getTestModule('astigmatism');
      const c = m._canvas;
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        clientX: r.left + r.width / 2 + r.width * 0.3,
        clientY: r.top + r.height / 2,
      }));
    });
    await page.waitForTimeout(400);
    const astigSelected = await readAstig();
    check('BƯỚC 2 Mục 1: click chọn trục → khối V + highlight xanh cùng hiện, Maddox V hiện trong info, nút Lưu bật',
      astigSelected.axis === 90 && astigSelected.hour === 3 && astigSelected.blue > 0 &&
      astigSelected.saveDisabled === false && astigSelected.hasReset &&
      /Maddox V: 90°/.test(astigSelected.infoText),
      `axis=${astigSelected.axis}, hour=${astigSelected.hour}, bluePx=${astigSelected.blue}, ` +
      `saveDisabled=${astigSelected.saveDisabled}, info="${astigSelected.infoText.slice(0, 90)}"`);

    // Bật lại Duochrome rồi bấm nút ↺ Đặt lại → sạch + nền trắng.
    await page.keyboard.press('d');
    await page.waitForTimeout(250);
    const astigBeforeBtnReset = await readAstig();
    await page.evaluate(() => document.getElementById('astig-reset-btn')?.click());
    await page.waitForTimeout(400);
    const astigBtnReset = await readAstig();
    await page.screenshot({ path: path.join(ARTIFACTS, 'astig-reset-1920.png') });
    check('BƯỚC 2 Mục 1: nút ↺ Đặt lại xóa trục/highlight + tắt Duochrome về nền trắng, nút Lưu về disabled',
      astigBeforeBtnReset.duochrome === true && astigBeforeBtnReset.axis === 90 &&
      astigBtnReset.axis === null && astigBtnReset.hour === null &&
      astigBtnReset.blue === 0 && astigBtnReset.bgWhite === true &&
      astigBtnReset.duochrome === false && astigBtnReset.saveDisabled === true,
      `before=${astigBeforeBtnReset.duochrome}/axis=${astigBeforeBtnReset.axis} → after axis=${astigBtnReset.axis}, ` +
      `blue=${astigBtnReset.blue}, white=${astigBtnReset.bgWhite}, saveDisabled=${astigBtnReset.saveDisabled}`);

    // Rời bài sang bài khác rồi quay lại: cleanup() phải dọn state.
    await page.evaluate(() => {
      const m = window.__getTestModule('astigmatism');
      const c = m._canvas;
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        clientX: r.left + r.width / 2 + r.width * 0.3,
        clientY: r.top + r.height / 2,
      }));
    });
    await page.waitForTimeout(300);
    const astigBeforeLeave = await readAstig();
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(600);
    await openTest('astigmatism');
    await page.waitForTimeout(700);
    const astigReopen = await readAstig();
    check('BƯỚC 2 Mục 1: rời bài rồi quay lại — cleanup() dọn sạch trục/giờ/Duochrome (không V, không highlight, nền trắng)',
      astigBeforeLeave.axis === 90 && astigBeforeLeave.blue > 0 &&
      astigReopen.axis === null && astigReopen.hour === null &&
      astigReopen.blue === 0 && astigReopen.bgWhite === true && astigReopen.duochrome === false &&
      astigReopen.saveDisabled === true,
      `before=${astigBeforeLeave.axis}/${astigBeforeLeave.blue}px → reopen axis=${astigReopen.axis}, ` +
      `blue=${astigReopen.blue}, white=${astigReopen.bgWhite}, duo=${astigReopen.duochrome}`);

    // ================================================================
    // Wave 4.2 — Khúc xạ & Gần: astigmatism, duochrome, near-npoint, accommodation
    // ================================================================
    await page.evaluate(() => {
      window.__w42Caps = [];
      if (!window.__w42Listener) {
        window.__w42Listener = true;
        window.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (['astigmatism', 'neuro-duochrome', 'near-vision-npoint', 'accommodation'].includes(d.testId) ||
              /Astigmatism Dial|Duochrome|Near N-Point|Accommodation/.test(d.test_type || '')) {
            window.__w42Caps.push(JSON.parse(JSON.stringify(d)));
          }
        });
      }
    });

    // --- Astigmatism: panel không đè 5-7h, nút Duochrome cảm ứng, resize, OD/OS, lưu ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('astigmatism');
    await page.waitForTimeout(500);
    const astig42Ui = await page.evaluate(() => {
      const mod = window.__getTestModule('astigmatism');
      const canvas = mod._canvas;
      const stage = document.querySelector('.astig-stage');
      const info = document.querySelector('.astig-info');
      const cr = canvas ? canvas.getBoundingClientRect() : null;
      const ir = info ? info.getBoundingClientRect() : null;
      const sr = stage ? stage.getBoundingClientRect() : null;
      const duoBtn = document.getElementById('astig-duo-btn');
      const duoRect = duoBtn ? duoBtn.getBoundingClientRect() : null;
      const eyeBtns = [...document.querySelectorAll('.astig-eye-btn')];
      const eyeRects = eyeBtns.map((b) => b.getBoundingClientRect());
      const saveBtn = document.getElementById('astig-save-btn');
      const saveRect = saveBtn ? saveBtn.getBoundingClientRect() : null;
      return {
        inlineStyles: document.querySelectorAll('#display-board [style]').length,
        infoBelowStage: !!(ir && sr && ir.top >= sr.bottom - 1),
        infoRightOfStage: !!(ir && sr && ir.left >= sr.right - 1),
        noOverlap: !!(ir && cr && !(ir.left < cr.right && ir.right > cr.left && ir.top < cr.bottom && ir.bottom > cr.top)),
        duoBtn: !!duoBtn,
        duoMin: duoRect ? Math.min(duoRect.width, duoRect.height) : 0,
        eyeBtns: eyeBtns.length,
        eyeMin: eyeRects.length ? Math.min(...eyeRects.map((r) => Math.min(r.width, r.height))) : 0,
        saveMin: saveRect ? Math.min(saveRect.width, saveRect.height) : 0,
        saveBg: saveBtn ? getComputedStyle(saveBtn).backgroundColor : '',
        bannerVisible: document.getElementById('astig-no-session')?.hidden === false,
      };
    });
    check('Wave 4.2 → Pre-B9 B2 #5 astigmatism: HUD .astig-info nằm cạnh phải khung đo như Schober (không đè đồng hồ) + không inline style',
      astig42Ui.inlineStyles === 0 && astig42Ui.infoRightOfStage && astig42Ui.noOverlap,
      `inline=${astig42Ui.inlineStyles}, right=${astig42Ui.infoRightOfStage}, below=${astig42Ui.infoBelowStage}, noOverlap=${astig42Ui.noOverlap}`);
    check('Wave 4.2 astigmatism: nút Duochrome cảm ứng + chọn mắt OD/OS + nút Lưu xanh ≥44px + banner phiên',
      astig42Ui.duoBtn && astig42Ui.duoMin >= 44 && astig42Ui.eyeBtns === 2 &&
      astig42Ui.eyeMin >= 44 && astig42Ui.saveMin >= 44 &&
      astig42Ui.saveBg === 'rgb(6, 95, 70)' && astig42Ui.bannerVisible,
      `duo=${astig42Ui.duoMin.toFixed(0)}px, eye=${astig42Ui.eyeBtns}/${astig42Ui.eyeMin.toFixed(0)}px, ` +
      `save=${astig42Ui.saveMin.toFixed(0)}px bg=${astig42Ui.saveBg}, banner=${astig42Ui.bannerVisible}`);

    await page.evaluate(() => document.getElementById('astig-duo-btn')?.click());
    await page.waitForTimeout(200);
    const astigDuoTouch = await page.evaluate(() => ({
      duo: window.__getTestModule('astigmatism')._isDuochrome,
      pressed: document.getElementById('astig-duo-btn')?.getAttribute('aria-pressed'),
    }));
    check('Wave 4.2 astigmatism: nút chạm Duochrome bật/tắt đúng + aria-pressed',
      astigDuoTouch.duo === true && astigDuoTouch.pressed === 'true',
      `duo=${astigDuoTouch.duo}, pressed=${astigDuoTouch.pressed}`);

    const astigWBefore = await page.evaluate(() => window.__getTestModule('astigmatism')._canvas.width);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(350);
    const astigWAfter = await page.evaluate(() => window.__getTestModule('astigmatism')._canvas.width);
    check('Wave 4.2 astigmatism: resize listener vẽ lại canvas theo kích thước mới',
      astigWAfter > 0 && astigWAfter !== astigWBefore,
      `canvas.width ${astigWBefore} → ${astigWAfter}`);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(350);

    await page.evaluate(() => {
      document.querySelector('.astig-eye-btn[data-eye="OS"]')?.click();
      const m = window.__getTestModule('astigmatism');
      const c = m._canvas;
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        clientX: r.left + r.width / 2 + r.width * 0.3,
        clientY: r.top + r.height / 2,
      }));
    });
    await page.waitForTimeout(250);
    const astigNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w42Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('astig-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w42Caps || []).length,
        saved: window.__getTestModule('astigmatism')._saved,
        successToast: news.some((m) => /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('astig-no-session')?.hidden === false,
        saveState: document.getElementById('astig-save-btn')?.dataset.saveState || '',
        status: document.getElementById('astig-status')?.textContent || '',
        eye: window.__getTestModule('astigmatism')._selectedEye,
      };
    });
    check('Wave 4.2 astigmatism: chưa mở phiên → không lưu EMR, không toast xanh "Đã lưu", banner + trạng thái cảnh báo',
      astigNoSession.caps === 0 && astigNoSession.saved === false &&
      astigNoSession.successToast === false && astigNoSession.bannerVisible &&
      astigNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(astigNoSession.status) &&
      astigNoSession.eye === 'OS',
      `caps=${astigNoSession.caps}, saved=${astigNoSession.saved}, toast=${astigNoSession.successToast}, ` +
      `banner=${astigNoSession.bannerVisible}, state=${astigNoSession.saveState}, eye=${astigNoSession.eye}`);

    const astigSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w42Caps = [];
      document.getElementById('astig-save-btn')?.click();
      const cap = (window.__w42Caps || [])[0] || null;
      return {
        caps: (window.__w42Caps || []).length,
        testType: cap?.test_type || '',
        eyeTested: cap?.eye_tested || '',
        metricEye: cap?.clinical_metrics?.['Mắt'] || '',
        axis: cap?.clinical_metrics?.['Trục trụ âm dự kiến'] || '',
        saved: window.__getTestModule('astigmatism')._saved,
        saveState: document.getElementById('astig-save-btn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('astig-no-session')?.hidden === true,
      };
    });
    check('Wave 4.2 astigmatism: có phiên → lưu EMR kèm mắt OD/OS vào payload, nút "Đã lưu ✓"',
      astigSaved.caps === 1 && astigSaved.testType === 'Astigmatism Dial (Rule of 30)' &&
      astigSaved.eyeTested === 'OS' && astigSaved.metricEye === 'OS' &&
      /90°/.test(astigSaved.axis) && astigSaved.saved && astigSaved.saveState === 'saved' &&
      astigSaved.bannerHidden,
      `caps=${astigSaved.caps}, type=${astigSaved.testType}, eye=${astigSaved.eyeTested}/${astigSaved.metricEye}, ` +
      `axis=${astigSaved.axis}, saved=${astigSaved.saved}/${astigSaved.saveState}`);

    // --- Duochrome: lưu cả 3 lựa chọn (2 bước), chọn mắt OD/OS ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('neuro-duochrome');
    await page.waitForTimeout(400);
    const duo42Open = await page.evaluate(() => {
      const choiceBtns = [...document.querySelectorAll('.duo-choice-btn')];
      const choiceRects = choiceBtns.map((b) => b.getBoundingClientRect());
      const eyeBtns = [...document.querySelectorAll('.duo-eye-btn')];
      const eyeRects = eyeBtns.map((b) => b.getBoundingClientRect());
      const saveBtn = document.getElementById('duo-save-btn');
      const saveRect = saveBtn ? saveBtn.getBoundingClientRect() : null;
      const red = document.querySelector('.duo-red');
      const green = document.querySelector('.duo-green');
      const hud = document.querySelector('.duo-actions.vt-hud-bottom');
      const hudItems = [
        document.querySelector('.duo-eye-wrap'),
        ...document.querySelectorAll('.duo-choice-btn'),
        saveBtn,
        document.querySelector('[data-test="duo-doc-link"]'),
      ].filter(Boolean);
      const hudRects = hudItems.map((el) => el.getBoundingClientRect());
      const hudCenters = hudRects.map((r) => r.top + r.height / 2);
      const hudHints = hud
        ? [...hud.querySelectorAll('.vt-hud-bottom__hint')].map((el) => el.textContent.trim())
        : [];
      return {
        inlineStyles: document.querySelectorAll('#display-board [style]').length,
        choices: choiceBtns.length,
        choiceMin: choiceRects.length ? Math.min(...choiceRects.map((r) => Math.min(r.width, r.height))) : 0,
        eyeBtns: eyeBtns.length,
        eyeMin: eyeRects.length ? Math.min(...eyeRects.map((r) => Math.min(r.width, r.height))) : 0,
        saveDisabled: saveBtn ? saveBtn.disabled : null,
        saveVisible: !!saveBtn && getComputedStyle(saveBtn).display !== 'none',
        saveMin: saveRect ? Math.min(saveRect.width, saveRect.height) : 0,
        saveBg: saveBtn ? getComputedStyle(saveBtn).backgroundColor : '',
        bannerVisible: document.getElementById('duo-no-session')?.hidden === false,
        redBg: red ? getComputedStyle(red).backgroundColor : '',
        greenBg: green ? getComputedStyle(green).backgroundColor : '',
        hudItems: hudRects.length,
        hudSameRow: hudCenters.length === 6 && Math.max(...hudCenters) - Math.min(...hudCenters) <= 2,
        hudOrdered: hudRects.length === 6 && hudRects.every((r, i) => i === 0 || r.left >= hudRects[i - 1].right - 1),
        hudHintCount: hud ? hudHints.length : -1,
        hudHints,
        hudLongHint: hudHints.some((text) => /Chọn 1 trong 3 kết quả/.test(text)),
        hudShortHintOnly: hudHints.every((text) => /^S\b/.test(text)),
        hudHeight: hud ? hud.getBoundingClientRect().height : 999,
      };
    });
    check('Wave 4.2 duochrome: đủ 3 lựa chọn + nút Lưu xanh ≥44px (hiện sẵn), mắt OD/OS, không inline style',
      duo42Open.inlineStyles === 0 && duo42Open.choices === 3 && duo42Open.choiceMin >= 44 &&
      duo42Open.eyeBtns === 2 && duo42Open.eyeMin >= 44 &&
      duo42Open.saveDisabled === true && duo42Open.saveVisible &&
      duo42Open.saveMin >= 44 && duo42Open.saveBg === 'rgb(6, 95, 70)' &&
      duo42Open.bannerVisible && duo42Open.redBg && duo42Open.greenBg &&
      duo42Open.redBg !== duo42Open.greenBg,
      `inline=${duo42Open.inlineStyles}, choices=${duo42Open.choices}/${duo42Open.choiceMin.toFixed(0)}px, ` +
      `eye=${duo42Open.eyeBtns}/${duo42Open.eyeMin.toFixed(0)}px, save=${duo42Open.saveDisabled}/` +
      `${duo42Open.saveVisible}/${duo42Open.saveMin.toFixed(0)}px/${duo42Open.saveBg}, bg=${duo42Open.redBg}|${duo42Open.greenBg}`);

    check('Duochrome HUD dưới 1 hàng ở 1920: mắt OD/OS + 3 kết quả + Lưu + Hướng dẫn, chỉ hint S ngắn',
      duo42Open.hudItems === 6 && duo42Open.hudSameRow && duo42Open.hudOrdered &&
      duo42Open.hudHintCount <= 1 && !duo42Open.hudLongHint && duo42Open.hudShortHintOnly &&
      duo42Open.hudHeight <= 60,
      `items=${duo42Open.hudItems}, sameRow=${duo42Open.hudSameRow}, ordered=${duo42Open.hudOrdered}, ` +
      `hint=${duo42Open.hudHintCount}/${JSON.stringify(duo42Open.hudHints)}, long=${duo42Open.hudLongHint}, ` +
      `hudH=${duo42Open.hudHeight.toFixed(0)}px`);

    const duoStep1 = await page.evaluate(() => {
      window.__w42Caps = [];
      document.querySelector('.duo-choice-btn[data-choice="red"]')?.click();
      return {
        choice: window.__getTestModule('neuro-duochrome')._lastChoice,
        saveDisabled: document.getElementById('duo-save-btn')?.disabled,
        caps: (window.__w42Caps || []).length,
      };
    });
    check('Wave 4.2 duochrome: bước 1 chọn Đỏ/Xanh/Bằng nhau — chưa phát EMR, nút Lưu bật cho cả 3 lựa chọn',
      duoStep1.choice === 'red' && duoStep1.saveDisabled === false && duoStep1.caps === 0,
      `choice=${duoStep1.choice}, saveDisabled=${duoStep1.saveDisabled}, caps=${duoStep1.caps}`);

    const duoNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w42Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('duo-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w42Caps || []).length,
        saved: window.__getTestModule('neuro-duochrome')._saved,
        successToast: news.some((m) => /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('duo-no-session')?.hidden === false,
        saveState: document.getElementById('duo-save-btn')?.dataset.saveState || '',
        status: document.getElementById('duo-status')?.textContent || '',
      };
    });
    check('Wave 4.2 duochrome: chưa mở phiên → không lưu EMR, không toast xanh, banner + trạng thái cảnh báo',
      duoNoSession.caps === 0 && duoNoSession.saved === false &&
      duoNoSession.successToast === false && duoNoSession.bannerVisible &&
      duoNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(duoNoSession.status),
      `caps=${duoNoSession.caps}, saved=${duoNoSession.saved}, toast=${duoNoSession.successToast}, ` +
      `banner=${duoNoSession.bannerVisible}, state=${duoNoSession.saveState}`);

    const duoAll = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w42Caps = [];
      document.querySelector('.duo-eye-btn[data-eye="OS"]')?.click();
      document.getElementById('duo-save-btn')?.click();
      const redCap = (window.__w42Caps || [])[0] || null;
      const redState = document.getElementById('duo-save-btn')?.dataset.saveState || '';
      document.querySelector('.duo-choice-btn[data-choice="green"]')?.click();
      document.getElementById('duo-save-btn')?.click();
      const greenCap = (window.__w42Caps || [])[1] || null;
      document.querySelector('.duo-choice-btn[data-choice="equal"]')?.click();
      document.getElementById('duo-save-btn')?.click();
      const equalCap = (window.__w42Caps || [])[2] || null;
      return {
        caps: (window.__w42Caps || []).length,
        red: redCap?.clinical_metrics?.['Kết quả'] || '',
        green: greenCap?.clinical_metrics?.['Kết quả'] || '',
        equal: equalCap?.clinical_metrics?.['Kết quả'] || '',
        eyeTested: redCap?.eye_tested || '',
        metricEye: redCap?.clinical_metrics?.['Mắt'] || '',
        redState,
        finalState: document.getElementById('duo-save-btn')?.dataset.saveState || '',
        saved: window.__getTestModule('neuro-duochrome')._saved,
        bannerHidden: document.getElementById('duo-no-session')?.hidden === true,
      };
    });
    check('Wave 4.2 duochrome: có phiên → lưu được cả Đỏ/Xanh/Bằng nhau, payload kèm mắt OD/OS, trạng thái "Đã lưu ✓"',
      duoAll.caps === 3 && duoAll.red === 'Đỏ rõ hơn' &&
      duoAll.green === 'Xanh rõ hơn' && duoAll.equal === 'Đỏ – Xanh rõ bằng nhau' &&
      duoAll.eyeTested === 'OS' && duoAll.metricEye === 'OS' &&
      duoAll.redState === 'saved' && duoAll.finalState === 'saved' &&
      duoAll.saved && duoAll.bannerHidden,
      `caps=${duoAll.caps}, red="${duoAll.red}", green="${duoAll.green}", equal="${duoAll.equal}", ` +
      `eye=${duoAll.eyeTested}/${duoAll.metricEye}, state=${duoAll.redState}/${duoAll.finalState}`);

    // --- Near N-point: HUD dưới 1 hàng desktop, trạng thái rút gọn; nút cảm ứng; double _pickNewParagraph ---
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
    });
    await openTest('near-vision-npoint');
    await page.waitForTimeout(350);
    const nptDesktop = await page.evaluate(() => {
      const panel = document.querySelector('.npt-panel');
      const bar = panel?.querySelector('.npt-panel__bar');
      const meta = panel?.querySelector('.npt-meta');
      const status = document.getElementById('npt-status');
      const toolbar = panel?.querySelector('.npt-toolbar');
      const r = (el) => (el ? el.getBoundingClientRect() : null);
      const mr = r(meta);
      const sr = r(status);
      const tr = r(toolbar);
      // Cùng hàng: meta → status → toolbar nằm ngang, status không rơi xuống
      // dòng khác (kiểm tra thứ tự ngang thay vì giao diện tích 2 đầu bar).
      const sameRow = !!(mr && sr && tr) &&
        !(mr.bottom <= tr.top || tr.bottom <= mr.top) &&
        sr.top >= Math.min(mr.top, tr.top) - 2 && sr.bottom <= Math.max(mr.bottom, tr.bottom) + 2 &&
        sr.left >= mr.right - 2 && sr.right <= tr.left + 2;
      return {
        panelH: panel ? panel.getBoundingClientRect().height : 999,
        barH: bar ? bar.getBoundingClientRect().height : 999,
        sameRow,
        toolbarH: tr ? tr.height : 999,
        statusText: (status?.textContent || '').trim(),
        hintTitle: document.querySelector('[data-action="font-increase"]')?.getAttribute('title') || '',
      };
    });
    check('Đợt A #4: HUD dưới N-points 1 hàng ngang trên desktop, trạng thái rút gọn',
      nptDesktop.panelH <= 84 && nptDesktop.barH <= 60 && nptDesktop.toolbarH <= 52 &&
      nptDesktop.sameRow && /^Đang đo N\d+$/.test(nptDesktop.statusText) &&
      nptDesktop.statusText.length <= 20,
      `panel=${nptDesktop.panelH?.toFixed(0)}px, bar=${nptDesktop.barH?.toFixed(0)}px, toolbar=${nptDesktop.toolbarH?.toFixed(0)}px, ` +
      `sameRow=${nptDesktop.sameRow}, status="${nptDesktop.statusText}", title="${nptDesktop.hintTitle}"`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      try { sessionStorage.setItem('vision-demo-uncalibrated', '1'); } catch (e) { /* ignore */ }
      window.__currentExam = null;
    });
    await openTest('near-vision-npoint');
    await page.waitForTimeout(400);
    const npt390 = await page.evaluate(() => {
      const shell = document.querySelector('.npt-shell');
      const wrap = document.querySelector('.npt-stage');
      const btns = [...document.querySelectorAll('.npt-tool-btn, #near-npoint-save-btn')];
      const rects = btns.map((b) => b.getBoundingClientRect());
      const saveBtn = document.getElementById('near-npoint-save-btn');
      return {
        inlineStyles: document.querySelectorAll('#display-board [style]').length,
        buttons: btns.length,
        minW: rects.length ? Math.min(...rects.map((r) => r.width)) : 0,
        minH: rects.length ? Math.min(...rects.map((r) => r.height)) : 0,
        hasIncrease: !!document.querySelector('[data-action="font-increase"]'),
        hasDecrease: !!document.querySelector('[data-action="font-decrease"]'),
        overflowX: Math.max(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          shell ? shell.scrollWidth - shell.clientWidth : 0,
          wrap ? wrap.scrollWidth - wrap.clientWidth : 0,
        ),
        saveBg: saveBtn ? getComputedStyle(saveBtn).backgroundColor : '',
        bannerVisible: document.getElementById('npt-no-session')?.hidden === false,
        headStyle: !!document.getElementById('near-npoint-dynamic-style'),
      };
    });
    check('Wave 4.2 near-npoint 390×844: có nút cảm ứng tăng/giảm cỡ + Lưu EMR xanh ≥44px, không tràn ngang, không inline style',
      npt390.inlineStyles === 0 && npt390.buttons === 4 &&
      npt390.hasIncrease && npt390.hasDecrease &&
      npt390.minW >= 44 && npt390.minH >= 44 && npt390.overflowX <= 2 &&
      npt390.saveBg === 'rgb(6, 95, 70)' && npt390.bannerVisible && npt390.headStyle,
      `inline=${npt390.inlineStyles}, buttons=${npt390.buttons}, min=${npt390.minW.toFixed(0)}×${npt390.minH.toFixed(0)}, ` +
      `overflowX=${npt390.overflowX}, saveBg=${npt390.saveBg}, banner=${npt390.bannerVisible}`);

    const nptDouble = await page.evaluate(() => {
      const mod = window.__getTestModule('near-vision-npoint');
      mod.reset();
      const before = mod._history.length;
      document.querySelector('[data-action="shuffle"]')?.click();
      return { before, after: mod._history.length, textIdx: mod._currentTextIdx };
    });
    check('Wave 4.2 near-npoint: đổi đoạn chỉ _pickNewParagraph 1 lần (không nhảy 2 đoạn)',
      nptDouble.before === 0 && nptDouble.after === 1 && nptDouble.textIdx >= 0,
      `history ${nptDouble.before} → ${nptDouble.after}, textIdx=${nptDouble.textIdx}`);

    const nptFontBefore = await page.evaluate(() => {
      const mod = window.__getTestModule('near-vision-npoint');
      const el = document.getElementById('near-npoint-text');
      return { idx: mod._currentIndex, font: el ? parseFloat(getComputedStyle(el).fontSize) : 0 };
    });
    await page.evaluate(() => document.querySelector('[data-action="font-decrease"]')?.click());
    await page.waitForTimeout(200);
    const nptFontSmaller = await page.evaluate(() => {
      const mod = window.__getTestModule('near-vision-npoint');
      const el = document.getElementById('near-npoint-text');
      return { idx: mod._currentIndex, font: el ? parseFloat(getComputedStyle(el).fontSize) : 0 };
    });
    await page.evaluate(() => document.querySelector('[data-action="font-increase"]')?.click());
    await page.waitForTimeout(200);
    check('Wave 4.2 near-npoint: nút giảm/tăng cỡ đổi cấp N và cỡ chữ thực tế rồi quay lại',
      nptFontSmaller.idx === nptFontBefore.idx + 1 &&
      nptFontSmaller.font > 0 && nptFontSmaller.font < nptFontBefore.font,
      `idx ${nptFontBefore.idx}→${nptFontSmaller.idx}, font ${nptFontBefore.font}→${nptFontSmaller.font}`);

    const nptNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w42Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('near-npoint-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w42Caps || []).length,
        saved: window.__getTestModule('near-vision-npoint')._saved,
        successToast: news.some((m) => /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('npt-no-session')?.hidden === false,
        saveState: document.getElementById('near-npoint-save-btn')?.dataset.saveState || '',
        status: document.getElementById('npt-status')?.textContent || '',
      };
    });
    check('Wave 4.2 near-npoint: chưa mở phiên → không lưu EMR, không toast xanh, banner + trạng thái cảnh báo',
      nptNoSession.caps === 0 && nptNoSession.saved === false &&
      nptNoSession.successToast === false && nptNoSession.bannerVisible &&
      nptNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(nptNoSession.status),
      `caps=${nptNoSession.caps}, saved=${nptNoSession.saved}, toast=${nptNoSession.successToast}, ` +
      `banner=${nptNoSession.bannerVisible}, state=${nptNoSession.saveState}`);

    const nptSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w42Caps = [];
      document.getElementById('near-npoint-save-btn')?.click();
      const cap = (window.__w42Caps || [])[0] || null;
      return {
        caps: (window.__w42Caps || []).length,
        testType: cap?.test_type || '',
        level: cap?.clinical_metrics?.['Cỡ chữ'] || '',
        height: cap?.clinical_metrics?.['Chiều cao (mm)'] || 0,
        dist: cap?.clinical_metrics?.['Khoảng cách (cm)'] || '',
        saved: window.__getTestModule('near-vision-npoint')._saved,
        saveState: document.getElementById('near-npoint-save-btn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('npt-no-session')?.hidden === true,
      };
    });
    check('Wave 4.2 near-npoint: có phiên → lưu EMR "Near N-Point" + nút "Đã lưu ✓"',
      nptSaved.caps === 1 && nptSaved.testType === 'Near N-Point' &&
      /^N\d+$/.test(nptSaved.level) && nptSaved.height > 0 && nptSaved.dist === '40' &&
      nptSaved.saved && nptSaved.saveState === 'saved' && nptSaved.bannerHidden,
      `caps=${nptSaved.caps}, type=${nptSaved.testType}, level=${nptSaved.level}, ` +
      `height=${nptSaved.height}, dist=${nptSaved.dist}, saved=${nptSaved.saved}/${nptSaved.saveState}`);

    // --- Accommodation: 2 tab gọn 390×844, Enter không nuốt, NEAR, lưu EMR ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(200);
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(300);
    const farDist42 = await page.evaluate(() => window.__calibrator.distanceM);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('accommodation');
    await page.waitForTimeout(400);
    const acc390 = await page.evaluate(() => {
      const wrap = document.querySelector('.acc-wrap');
      const inner = document.querySelector('.acc-inner');
      const tabs = [...document.querySelectorAll('.acc-tab-btn')];
      const tabRects = tabs.map((b) => b.getBoundingClientRect());
      const saveBtn = document.getElementById('acc-save-btn');
      return {
        distance: window.__calibrator.distanceM,
        inlineStyles: document.querySelectorAll('#display-board [style]').length,
        tabs: tabs.length,
        tabMin: tabRects.length ? Math.min(...tabRects.map((r) => Math.min(r.width, r.height))) : 0,
        targetsHidden: document.getElementById('acc-panel-targets')?.hidden,
        flipperHidden: document.getElementById('acc-panel-flipper')?.hidden,
        overflowX: Math.max(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          wrap ? wrap.scrollWidth - wrap.clientWidth : 0,
          inner ? inner.scrollWidth - inner.clientWidth : 0,
        ),
        saveBg: saveBtn ? getComputedStyle(saveBtn).backgroundColor : '',
        bannerVisible: document.getElementById('acc-no-session')?.hidden === false,
        title: document.querySelector('.acc-title')?.textContent || '',
      };
    });
    check('Wave 4.2 accommodation 390×844: chia 2 tab gọn, không tràn ngang, nút Lưu xanh ≥44px, không inline style',
      acc390.inlineStyles === 0 && acc390.tabs === 2 && acc390.tabMin >= 44 &&
      acc390.targetsHidden === false && acc390.flipperHidden === true &&
      acc390.overflowX <= 2 && acc390.saveBg === 'rgb(6, 95, 70)' &&
      acc390.bannerVisible && /Điều tiết/.test(acc390.title),
      `inline=${acc390.inlineStyles}, tabs=${acc390.tabs}/${acc390.tabMin.toFixed(0)}px, ` +
      `hidden=${acc390.targetsHidden}/${acc390.flipperHidden}, overflowX=${acc390.overflowX}, ` +
      `saveBg=${acc390.saveBg}, banner=${acc390.bannerVisible}`);
    check('Wave 4.2 accommodation: đăng ký NEAR trong TEST_DISTANCE_GROUPS → mở từ ETDRS 4m tự chuyển 0.4m',
      Math.abs(farDist42 - 4) < 1e-6 && Math.abs(acc390.distance - 0.4) < 1e-6,
      `ETDRS=${farDist42}m → accommodation=${acc390.distance}m`);

    await page.evaluate(() => document.getElementById('acc-tab-flipper')?.click());
    await page.waitForTimeout(150);
    const accTab2 = await page.evaluate(() => {
      const t = document.getElementById('acc-flipper-target-letters');
      return {
        targetsHidden: document.getElementById('acc-panel-targets')?.hidden,
        flipperHidden: document.getElementById('acc-panel-flipper')?.hidden,
        flipperTargetSvg: t ? t.querySelectorAll('svg').length : 0,
        flipperTargetVisible: !!t && t.getBoundingClientRect().height > 20,
      };
    });
    check('Wave 4.2 accommodation: tab Flipper hiện đúng panel + tiêu bản nhìn gần, ẩn panel Tiêu bản + Hofstetter',
      accTab2.targetsHidden === true && accTab2.flipperHidden === false &&
      accTab2.flipperTargetSvg === 3 && accTab2.flipperTargetVisible,
      `targetsHidden=${accTab2.targetsHidden}, flipperHidden=${accTab2.flipperHidden}, ` +
      `flipperTarget=${accTab2.flipperTargetSvg}svg/${accTab2.flipperTargetVisible}`);

    // Hồi quy 18/12: Space lật kính + tự nhảy tiêu bản ngay từ đầu phiên đo,
    // không cần click "Sau" trước; focus ở nút Sau không được gây nhảy đôi.
    await page.evaluate(() => {
      const mod = window.__getTestModule('accommodation');
      mod._resetTimer();
      mod._targetIndex = 0;
      mod._renderTarget();
      document.getElementById('acc-flipper-start')?.click();
    });
    await page.waitForTimeout(80);
    await page.keyboard.press(' ');
    await page.waitForTimeout(120);
    const accSpaceImmediate = await page.evaluate(() => {
      const mod = window.__getTestModule('accommodation');
      return {
        running: mod._running,
        flips: mod._flips,
        index: mod._targetIndex,
        idxText: (document.getElementById('acc-flipper-target-index')?.textContent || '').trim(),
      };
    });
    await page.focus('#acc-flipper-target-next');
    await page.keyboard.press(' ');
    await page.waitForTimeout(120);
    const accSpaceFocused = await page.evaluate(() => {
      const mod = window.__getTestModule('accommodation');
      return {
        running: mod._running,
        flips: mod._flips,
        index: mod._targetIndex,
        idxText: (document.getElementById('acc-flipper-target-index')?.textContent || '').trim(),
        focused: document.activeElement?.id || '',
      };
    });
    await page.evaluate(() => document.getElementById('acc-flipper-reset')?.click());
    check('Hồi quy Flipper 18/12: Space ngay từ đầu phiên (chưa click Sau) → vật tiêu nhảy + đếm lật tăng; focus nút Sau không nhảy đôi',
      accSpaceImmediate.running === true && accSpaceImmediate.flips === 1 &&
      accSpaceImmediate.index === 1 && accSpaceImmediate.idxText === '2 / 6' &&
      accSpaceFocused.running === true && accSpaceFocused.flips === 2 &&
      accSpaceFocused.index === 2 && accSpaceFocused.idxText === '3 / 6',
      `immediate: running=${accSpaceImmediate.running}, flips=${accSpaceImmediate.flips}, ` +
      `target=${accSpaceImmediate.idxText} (#${accSpaceImmediate.index}); ` +
      `focused-next: flips=${accSpaceFocused.flips}, target=${accSpaceFocused.idxText} (#${accSpaceFocused.index}), ` +
      `focus=${accSpaceFocused.focused}`);

    await page.evaluate(() => {
      document.getElementById('acc-flipper-start')?.click();
      document.getElementById('acc-flipper-reset')?.focus();
    });
    await page.waitForTimeout(80);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    const accEnterOtherBtn = await page.evaluate(() => {
      const mod = window.__getTestModule('accommodation');
      return {
        running: mod._running,
        flips: mod._flips,
        remaining: mod._remaining,
        focused: document.activeElement?.id || '',
      };
    });
    check('Wave 4.2 accommodation: Enter khi focus nút Đặt lại KHÔNG bị nuốt thành _countFlip (nút vẫn được kích hoạt)',
      accEnterOtherBtn.running === false && accEnterOtherBtn.flips === 0 &&
      accEnterOtherBtn.remaining === 60,
      `running=${accEnterOtherBtn.running}, flips=${accEnterOtherBtn.flips}, remaining=${accEnterOtherBtn.remaining}, focused=${accEnterOtherBtn.focused}`);

    await page.evaluate(() => {
      document.getElementById('acc-flipper-start')?.click();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    await page.waitForTimeout(80);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const accEnterFlip = await page.evaluate(() => {
      const mod = window.__getTestModule('accommodation');
      return { running: mod._running, flips: mod._flips };
    });
    await page.evaluate(() => document.getElementById('acc-flipper-reset')?.click());
    check('Wave 4.2 accommodation: Enter khi không focus nút vẫn đếm lật kính trong lúc đo',
      accEnterFlip.running === true && accEnterFlip.flips === 1,
      `running=${accEnterFlip.running}, flips=${accEnterFlip.flips}`);

    const accNoSession = await page.evaluate(() => {
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal('acc-age', '45');
      setVal('acc-npa-od', '12');
      setVal('acc-npa-os', '13');
      window.__currentExam = null;
      window.__w42Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('acc-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w42Caps || []).length,
        saved: window.__getTestModule('accommodation')._saved,
        successToast: news.some((m) => /Đã gửi kết quả/.test(m) || /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('acc-no-session')?.hidden === false,
        saveState: document.getElementById('acc-save-btn')?.dataset.saveState || '',
        status: document.getElementById('acc-status')?.textContent || '',
      };
    });
    check('Wave 4.2 accommodation: chưa mở phiên → không lưu EMR, không toast xanh, banner + trạng thái cảnh báo',
      accNoSession.caps === 0 && accNoSession.saved === false &&
      accNoSession.successToast === false && accNoSession.bannerVisible &&
      accNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(accNoSession.status),
      `caps=${accNoSession.caps}, saved=${accNoSession.saved}, toast=${accNoSession.successToast}, ` +
      `banner=${accNoSession.bannerVisible}, state=${accNoSession.saveState}`);

    const accSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w42Caps = [];
      document.getElementById('acc-save-btn')?.click();
      const cap = (window.__w42Caps || [])[0] || null;
      return {
        caps: (window.__w42Caps || []).length,
        testType: cap?.test_type || '',
        age: cap?.clinical_metrics?.['Tuổi'],
        aaOd: cap?.clinical_metrics?.['AA OD (D)'],
        hof: cap?.clinical_metrics?.['Hofstetter TB (D)'],
        saved: window.__getTestModule('accommodation')._saved,
        saveState: document.getElementById('acc-save-btn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('acc-no-session')?.hidden === true,
      };
    });
    check('Wave 4.2 accommodation: có phiên → lưu EMR đủ Hofstetter/AA + nút "Đã lưu ✓"',
      accSaved.caps === 1 && accSaved.testType === 'Accommodation & Flipper ±2.00D' &&
      accSaved.age === 45 && accSaved.hof === 5 && accSaved.aaOd === 8.3 &&
      accSaved.saved && accSaved.saveState === 'saved' && accSaved.bannerHidden,
      `caps=${accSaved.caps}, type=${accSaved.testType}, age=${accSaved.age}, ` +
      `hof=${accSaved.hof}, aaOD=${accSaved.aaOd}, saved=${accSaved.saved}/${accSaved.saveState}`);

    // ================================================================
    // Wave 4.3 — Võng mạc & Thần kinh: amsler, red-desat, pelli, okn
    // ================================================================
    await page.evaluate(() => {
      window.__w43Caps = [];
      if (!window.__w43Listener) {
        window.__w43Listener = true;
        window.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (['retina-amsler', 'neuro-red-desat', 'retina-pelli-robson', 'neuro-okn'].includes(d.testId) ||
              /Amsler Grid|Red Desaturation|Retina Pelli-Robson|Neuro OKN/.test(d.test_type || '')) {
            window.__w43Caps.push(JSON.parse(JSON.stringify(d)));
          }
        });
      }
      localStorage.setItem('vision-therapy-cc-pxpermm', '4.1');
      if (window.SettingsStore) window.SettingsStore.set('vision-therapy-cc-pxpermm', '4.1');
      window.__calibrator.reloadFromStorage();
    });

    // --- Amsler: OD/OS, kích thước 100mm theo pxPerMm tại 0.33m, lưu 0 ô ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('retina-amsler');
    await page.waitForTimeout(350);
    const amsler43 = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const canvas = document.getElementById('amslerCanvas');
      const saveBtn = document.getElementById('amslerSaveBtn');
      const eyeBtns = [...document.querySelectorAll('.amsler-eye-btn')];
      const pxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
      return {
        inlineStyles: board.querySelectorAll('[style]').length,
        eyeCount: eyeBtns.length,
        eyeMin: eyeBtns.length
          ? Math.min(...eyeBtns.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
          : 0,
        saveMin: saveBtn ? Math.min(saveBtn.getBoundingClientRect().width, saveBtn.getBoundingClientRect().height) : 0,
        saveBg: saveBtn ? getComputedStyle(saveBtn).backgroundColor : '',
        bannerVisible: document.getElementById('amsler-no-session')?.hidden === false,
        calibHidden: document.getElementById('amsler-calib-warning')?.hidden === true,
        canvasW: canvas ? parseFloat(getComputedStyle(canvas).width) : 0,
        expectedW: Math.round(100 * pxPerMm),
        pxPerMm,
        dist: window.__calibrator.distanceM,
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
      };
    });
    check('Wave 4.3 amsler: không inline style, chọn OD/OS, nút Lưu xanh ≥44px, banner phiên + kích thước 100mm theo pxPerMm tại 0.33m',
      amsler43.inlineStyles === 0 && amsler43.eyeCount === 2 && amsler43.eyeMin >= 44 &&
      amsler43.saveMin >= 44 && amsler43.saveBg === 'rgb(6, 95, 70)' &&
      amsler43.bannerVisible && amsler43.calibHidden &&
      Math.abs(amsler43.canvasW - amsler43.expectedW) <= 1 &&
      Math.abs(amsler43.dist - 0.33) < 1e-6 && /Đo tại:\s*0\.33\s*m/.test(amsler43.chip),
      `inline=${amsler43.inlineStyles}, eye=${amsler43.eyeCount}/${amsler43.eyeMin.toFixed(0)}px, ` +
      `save=${amsler43.saveMin.toFixed(0)}px/${amsler43.saveBg}, banner=${amsler43.bannerVisible}, ` +
      `canvas=${amsler43.canvasW}/${amsler43.expectedW}px @${amsler43.pxPerMm}px/mm, dist=${amsler43.dist}m, chip="${amsler43.chip}"`);

    const amslerNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w43Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('amslerSaveBtn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w43Caps || []).length,
        saved: window.__getTestModule('retina-amsler')._saved,
        successToast: news.some((m) => /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('amsler-no-session')?.hidden === false,
        saveState: document.getElementById('amslerSaveBtn')?.dataset.saveState || '',
        status: document.getElementById('amsler-status')?.textContent || '',
      };
    });
    check('Wave 4.3 amsler: chưa mở phiên → không lưu EMR, không toast "Đã lưu", banner + trạng thái cảnh báo',
      amslerNoSession.caps === 0 && amslerNoSession.saved === false &&
      amslerNoSession.successToast === false && amslerNoSession.bannerVisible &&
      amslerNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(amslerNoSession.status),
      `caps=${amslerNoSession.caps}, saved=${amslerNoSession.saved}, toast=${amslerNoSession.successToast}, ` +
      `banner=${amslerNoSession.bannerVisible}, state=${amslerNoSession.saveState}`);

    const amslerSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w43Caps = [];
      document.querySelector('.amsler-eye-btn[data-eye="OS"]')?.click();
      document.getElementById('amslerSaveBtn')?.click();
      const cap = (window.__w43Caps || [])[0] || null;
      const mod = window.__getTestModule('retina-amsler');
      return {
        caps: (window.__w43Caps || []).length,
        testType: cap?.test_type || '',
        eyeTested: cap?.eye_tested || '',
        metricEye: cap?.clinical_metrics?.['Mắt'] || '',
        distortion: cap?.clinical_metrics?.['Số ô méo hình'],
        scotoma: cap?.clinical_metrics?.['Số ô ám điểm'],
        saved: mod._saved,
        saveState: document.getElementById('amslerSaveBtn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('amsler-no-session')?.hidden === true,
        eye: mod._selectedEye,
      };
    });
    check('Wave 4.3 amsler: có phiên → lưu 0 ô bình thường, chọn OS ghi đúng mắt, nút "Đã lưu ✓"',
      amslerSaved.caps === 1 && amslerSaved.testType === 'Amsler Grid (Macular Mapping)' &&
      amslerSaved.eyeTested === 'OS' && amslerSaved.metricEye === 'OS' &&
      amslerSaved.distortion === 0 && amslerSaved.scotoma === 0 &&
      amslerSaved.saved && amslerSaved.saveState === 'saved' &&
      amslerSaved.bannerHidden && amslerSaved.eye === 'OS',
      `caps=${amslerSaved.caps}, type=${amslerSaved.testType}, eye=${amslerSaved.eyeTested}/${amslerSaved.metricEye}/${amslerSaved.eye}, ` +
      `marks=${amslerSaved.distortion}/${amslerSaved.scotoma}, saved=${amslerSaved.saved}/${amslerSaved.saveState}`);

    // --- Red Desaturation: 390×844 không tràn ngang, customControls, chưa/có phiên ---
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('neuro-red-desat');
    await page.waitForTimeout(350);
    const rds43 = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const pair = document.getElementById('rds-pair');
      const save = document.getElementById('rds-save');
      const sides = [...document.querySelectorAll('.rds-side')];
      const stepBtns = [...document.querySelectorAll('.rds-step-btn')];
      const pr = pair ? pair.getBoundingClientRect() : null;
      return {
        inlineStyles: board.querySelectorAll('[style]').length,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        pairW: pr ? pr.width : 0,
        maxSideW: sides.length ? Math.max(...sides.map((e) => e.getBoundingClientRect().width)) : 0,
        viewport: window.innerWidth,
        saveMin: save ? Math.min(save.getBoundingClientRect().width, save.getBoundingClientRect().height) : 0,
        saveBg: save ? getComputedStyle(save).backgroundColor : '',
        stepMin: stepBtns.length
          ? Math.min(...stepBtns.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
          : 0,
        bannerVisible: document.getElementById('rds-no-session')?.hidden === false,
        customControls: !!window.__getTestModule('neuro-red-desat').customControls,
      };
    });
    check('Wave 4.3 red-desat 390×844: không tràn ngang, 2 ngăn co vừa, nút ≥44px xanh, customControls + banner phiên',
      rds43.inlineStyles === 0 && rds43.overflowX <= 2 &&
      rds43.pairW <= rds43.viewport + 1 && rds43.maxSideW <= rds43.viewport &&
      rds43.saveMin >= 44 && rds43.saveBg === 'rgb(6, 95, 70)' &&
      rds43.stepMin >= 44 && rds43.bannerVisible && rds43.customControls,
      `inline=${rds43.inlineStyles}, overflowX=${rds43.overflowX}, pair=${rds43.pairW.toFixed(0)}/${rds43.viewport}, ` +
      `side=${rds43.maxSideW.toFixed(0)}px, save=${rds43.saveMin.toFixed(0)}px/${rds43.saveBg}, step=${rds43.stepMin.toFixed(0)}px, ` +
      `banner=${rds43.bannerVisible}, custom=${rds43.customControls}`);

    const rdsNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w43Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('rds-save')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w43Caps || []).length,
        saved: window.__getTestModule('neuro-red-desat')._saved,
        successToast: news.some((m) => /Đã lưu Red Desaturation/.test(m)),
        bannerVisible: document.getElementById('rds-no-session')?.hidden === false,
        saveState: document.getElementById('rds-save')?.dataset.saveState || '',
        status: document.getElementById('rds-status')?.textContent || '',
      };
    });
    check('Wave 4.3 red-desat: chưa mở phiên → không lưu EMR, không toast "Đã lưu", banner + trạng thái cảnh báo',
      rdsNoSession.caps === 0 && rdsNoSession.saved === false &&
      rdsNoSession.successToast === false && rdsNoSession.bannerVisible &&
      rdsNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(rdsNoSession.status),
      `caps=${rdsNoSession.caps}, saved=${rdsNoSession.saved}, toast=${rdsNoSession.successToast}, ` +
      `banner=${rdsNoSession.bannerVisible}, state=${rdsNoSession.saveState}`);

    const rdsSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w43Caps = [];
      document.getElementById('rds-save')?.click();
      const cap = (window.__w43Caps || [])[0] || null;
      return {
        caps: (window.__w43Caps || []).length,
        testType: cap?.test_type || '',
        saved: window.__getTestModule('neuro-red-desat')._saved,
        saveState: document.getElementById('rds-save')?.dataset.saveState || '',
        bannerHidden: document.getElementById('rds-no-session')?.hidden === true,
      };
    });
    check('Wave 4.3 red-desat: có phiên → lưu EMR + nút "Đã lưu ✓"',
      rdsSaved.caps === 1 && rdsSaved.testType === 'Red Desaturation (Bão hoà màu đỏ)' &&
      rdsSaved.saved && rdsSaved.saveState === 'saved' && rdsSaved.bannerHidden,
      `caps=${rdsSaved.caps}, type=${rdsSaved.testType}, saved=${rdsSaved.saved}/${rdsSaved.saveState}`);

    // --- Pelli-Robson: OD/OS/OU, chữ 49mm theo pxPerMm tại 1m, chưa/có phiên ---
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('retina-pelli-robson');
    await page.waitForTimeout(350);
    const pelli43 = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const svgs = [...document.querySelectorAll('.pelli-triplet svg')];
      const pxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
      const expected = 49 * pxPerMm;
      const widths = svgs.map((s) => parseFloat(s.getAttribute('width')));
      const eyeBtns = [...document.querySelectorAll('.pelli-eye-btn')];
      const save = document.getElementById('pelli-save');
      return {
        inlineStyles: board.querySelectorAll('[style]').length,
        eyeCount: eyeBtns.length,
        eyeMin: eyeBtns.length
          ? Math.min(...eyeBtns.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
          : 0,
        saveMin: save ? Math.min(save.getBoundingClientRect().width, save.getBoundingClientRect().height) : 0,
        saveBg: save ? getComputedStyle(save).backgroundColor : '',
        bannerVisible: document.getElementById('pelli-no-session')?.hidden === false,
        calibHidden: document.getElementById('pelli-calib-warning')?.hidden === true,
        svgCount: svgs.length,
        widthErr: widths.length ? Math.max(...widths.map((w) => Math.abs(w - expected))) : 999,
        expected,
        dist: window.__calibrator.distanceM,
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
      };
    });
    check('Wave 4.3 pelli: không inline style, chọn OD/OS/OU, nút Lưu xanh ≥44px, chữ 49mm theo pxPerMm tại 1m',
      pelli43.inlineStyles === 0 && pelli43.eyeCount === 3 && pelli43.eyeMin >= 44 &&
      pelli43.saveMin >= 44 && pelli43.saveBg === 'rgb(6, 95, 70)' &&
      pelli43.bannerVisible && pelli43.calibHidden &&
      pelli43.svgCount >= 6 && pelli43.widthErr < 0.05 &&
      Math.abs(pelli43.dist - 1) < 1e-6 && /Đo tại:\s*1\s*m/.test(pelli43.chip),
      `inline=${pelli43.inlineStyles}, eye=${pelli43.eyeCount}/${pelli43.eyeMin.toFixed(0)}px, ` +
      `save=${pelli43.saveMin.toFixed(0)}px/${pelli43.saveBg}, svg=${pelli43.svgCount}, ` +
      `widthErr=${pelli43.widthErr.toFixed(3)}px (expected ${pelli43.expected.toFixed(2)}), dist=${pelli43.dist}m, chip="${pelli43.chip}"`);

    const pelli1920Layout = await page.evaluate(() => {
      const root = document.querySelector('.pelli-scroll-wrap');
      const hud = document.querySelector('.pelli-hud');
      const stage = document.querySelector('.pelli-stage');
      const actions = document.querySelector('.pelli-actions');
      const table = document.querySelector('.pelli-table');
      const svgs = [...document.querySelectorAll('.pelli-triplet svg')];
      const pxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
      const expected = 49 * pxPerMm;
      const widths = svgs.map((s) => parseFloat(s.getAttribute('width')));
      const overflow = (el) => el ? {
        x: el.scrollWidth - el.clientWidth,
        y: el.scrollHeight - el.clientHeight,
      } : { x: 999, y: 999 };
      return {
        root: overflow(root),
        hud: overflow(hud),
        stage: overflow(stage),
        actions: overflow(actions),
        table: overflow(table),
        docX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hudInteractive: hud ? hud.querySelectorAll('button, select, input, a, [role="button"]').length : -1,
        hudHeight: hud ? hud.getBoundingClientRect().height : 999,
        actionsHeight: actions ? actions.getBoundingClientRect().height : 999,
        svgCount: svgs.length,
        widthErr: widths.length ? Math.max(...widths.map((w) => Math.abs(w - expected))) : 999,
        overflowStyle: root ? getComputedStyle(root).overflow : '',
      };
    });
    check('Pelli 1920×1080: HUD 1 hàng không thao tác, vùng thao tác 1 hàng, không overflow scroll, giữ chữ 49mm',
      pelli1920Layout.root.x <= 2 && pelli1920Layout.root.y <= 2 &&
      pelli1920Layout.hud.x <= 2 && pelli1920Layout.hud.y <= 2 &&
      pelli1920Layout.stage.x <= 2 && pelli1920Layout.stage.y <= 2 &&
      pelli1920Layout.actions.x <= 2 && pelli1920Layout.actions.y <= 2 &&
      pelli1920Layout.table.x <= 2 && pelli1920Layout.table.y <= 2 &&
      pelli1920Layout.docX <= 2 &&
      pelli1920Layout.hudInteractive === 0 &&
      pelli1920Layout.hudHeight <= 40 &&
      pelli1920Layout.actionsHeight <= 84 &&
      pelli1920Layout.svgCount >= 6 &&
      pelli1920Layout.widthErr < 0.05 &&
      pelli1920Layout.overflowStyle !== 'auto' && pelli1920Layout.overflowStyle !== 'scroll',
      `root=${JSON.stringify(pelli1920Layout.root)}, hud=${JSON.stringify(pelli1920Layout.hud)}/${pelli1920Layout.hudHeight}px, ` +
      `stage=${JSON.stringify(pelli1920Layout.stage)}, actions=${JSON.stringify(pelli1920Layout.actions)}/${pelli1920Layout.actionsHeight.toFixed(0)}px, ` +
      `table=${JSON.stringify(pelli1920Layout.table)}, docX=${pelli1920Layout.docX}, hudInteractive=${pelli1920Layout.hudInteractive}, ` +
      `svg=${pelli1920Layout.svgCount}, widthErr=${pelli1920Layout.widthErr.toFixed(3)}, overflow=${pelli1920Layout.overflowStyle}`);

    const pelliNoSession = await page.evaluate(() => {
      const sel = document.getElementById('pelli-triplet');
      sel.value = '6';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      window.__currentExam = null;
      window.__w43Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('pelli-save')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w43Caps || []).length,
        saved: window.__getTestModule('retina-pelli-robson')._saved,
        successToast: news.some((m) => /Đã lưu/.test(m)),
        bannerVisible: document.getElementById('pelli-no-session')?.hidden === false,
        saveState: document.getElementById('pelli-save')?.dataset.saveState || '',
        status: document.getElementById('pelli-status')?.textContent || '',
      };
    });
    check('Wave 4.3 pelli: chưa mở phiên → không lưu EMR, không toast "Đã lưu", banner + trạng thái cảnh báo',
      pelliNoSession.caps === 0 && pelliNoSession.saved === false &&
      pelliNoSession.successToast === false && pelliNoSession.bannerVisible &&
      pelliNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(pelliNoSession.status),
      `caps=${pelliNoSession.caps}, saved=${pelliNoSession.saved}, toast=${pelliNoSession.successToast}, ` +
      `banner=${pelliNoSession.bannerVisible}, state=${pelliNoSession.saveState}`);

    const pelliSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w43Caps = [];
      document.querySelector('.pelli-eye-btn[data-eye="OS"]')?.click();
      document.getElementById('pelli-save')?.click();
      const cap = (window.__w43Caps || [])[0] || null;
      return {
        caps: (window.__w43Caps || []).length,
        testType: cap?.test_type || '',
        eyeTested: cap?.eye_tested || '',
        metricEye: cap?.clinical_metrics?.['Mắt'] || '',
        logcs: cap?.clinical_metrics?.['LogCS'] || '',
        saved: window.__getTestModule('retina-pelli-robson')._saved,
        saveState: document.getElementById('pelli-save')?.dataset.saveState || '',
        bannerHidden: document.getElementById('pelli-no-session')?.hidden === true,
      };
    });
    check('Wave 4.3 pelli: có phiên → lưu EMR kèm mắt OS + LogCS, nút "Đã lưu ✓"',
      pelliSaved.caps === 1 && pelliSaved.testType === 'Retina Pelli-Robson' &&
      pelliSaved.eyeTested === 'OS' && pelliSaved.metricEye === 'OS' &&
      pelliSaved.logcs !== '' && pelliSaved.saved &&
      pelliSaved.saveState === 'saved' && pelliSaved.bannerHidden,
      `caps=${pelliSaved.caps}, type=${pelliSaved.testType}, eye=${pelliSaved.eyeTested}/${pelliSaved.metricEye}, ` +
      `logcs=${pelliSaved.logcs}, saved=${pelliSaved.saved}/${pelliSaved.saveState}`);

    // Pelli 390×844: vẫn giữ chữ 49mm, giảm bộ ba/slide + xếp dọc, không cuộn.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('retina-pelli-robson');
    await page.waitForTimeout(350);
    const pelli390Layout = await page.evaluate(() => {
      const root = document.querySelector('.pelli-scroll-wrap');
      const hud = document.querySelector('.pelli-hud');
      const stage = document.querySelector('.pelli-stage');
      const actions = document.querySelector('.pelli-actions');
      const table = document.querySelector('.pelli-table');
      const svgs = [...document.querySelectorAll('.pelli-triplet svg')];
      const pxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
      const expected = 49 * pxPerMm;
      const widths = svgs.map((s) => parseFloat(s.getAttribute('width')));
      const overflow = (el) => el ? {
        x: el.scrollWidth - el.clientWidth,
        y: el.scrollHeight - el.clientHeight,
      } : { x: 999, y: 999 };
      return {
        root: overflow(root),
        hud: overflow(hud),
        stage: overflow(stage),
        actions: overflow(actions),
        table: overflow(table),
        docX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hudInteractive: hud ? hud.querySelectorAll('button, select, input, a, [role="button"]').length : -1,
        hudHeight: hud ? hud.getBoundingClientRect().height : 999,
        svgCount: svgs.length,
        tripletCells: document.querySelectorAll('.pelli-triplet-cell').length,
        widthErr: widths.length ? Math.max(...widths.map((w) => Math.abs(w - expected))) : 999,
        stacked: root ? root.classList.contains('pelli-shell--stacked') : false,
        overflowStyle: root ? getComputedStyle(root).overflow : '',
      };
    });
    check('Pelli 390×844: chữ 49mm giữ nguyên (giảm bộ ba/slide + xếp dọc), HUD 1 hàng, không overflow scroll',
      pelli390Layout.root.x <= 2 && pelli390Layout.root.y <= 2 &&
      pelli390Layout.hud.x <= 2 && pelli390Layout.hud.y <= 2 &&
      pelli390Layout.stage.x <= 2 && pelli390Layout.stage.y <= 2 &&
      pelli390Layout.actions.x <= 2 && pelli390Layout.actions.y <= 2 &&
      pelli390Layout.table.x <= 2 && pelli390Layout.table.y <= 2 &&
      pelli390Layout.docX <= 2 &&
      pelli390Layout.hudInteractive === 0 &&
      pelli390Layout.hudHeight <= 36 &&
      pelli390Layout.stacked === true &&
      pelli390Layout.tripletCells >= 1 && pelli390Layout.tripletCells <= 2 &&
      pelli390Layout.svgCount >= 3 &&
      pelli390Layout.widthErr < 0.05 &&
      pelli390Layout.overflowStyle !== 'auto' && pelli390Layout.overflowStyle !== 'scroll',
      `root=${JSON.stringify(pelli390Layout.root)}, hud=${JSON.stringify(pelli390Layout.hud)}/${pelli390Layout.hudHeight}px, ` +
      `stage=${JSON.stringify(pelli390Layout.stage)}, actions=${JSON.stringify(pelli390Layout.actions)}, ` +
      `table=${JSON.stringify(pelli390Layout.table)}, docX=${pelli390Layout.docX}, hudInteractive=${pelli390Layout.hudInteractive}, ` +
      `cells=${pelli390Layout.tripletCells}, svg=${pelli390Layout.svgCount}, widthErr=${pelli390Layout.widthErr.toFixed(3)}, ` +
      `stacked=${pelli390Layout.stacked}, overflow=${pelli390Layout.overflowStyle}`);

    // --- OKN: cảnh báo .vt-dialog Escape, HUD tránh menu, nút chạm 390, chưa/có phiên ---
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { window.__currentExam = null; });
    await openTest('neuro-okn');
    await page.waitForTimeout(400);
    const okn43Setup = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const save = document.getElementById('oknx-save-btn');
      const start = document.getElementById('oknx-start-btn');
      const liveIds = ['oknx-live-pause', 'oknx-live-dir', 'oknx-live-cpd-minus', 'oknx-live-cpd-plus'];
      const live = liveIds.map((id) => {
        const el = document.getElementById(id);
        return { id, exists: !!el, minH: el ? parseFloat(getComputedStyle(el).minHeight) : 0 };
      });
      const hud = document.getElementById('okn-hud');
      const hudCs = hud ? getComputedStyle(hud) : null;
      const lobby = document.getElementById('oknx-setup');
      const lobbyDocsBtn = document.getElementById('oknx-docs-btn');
      const lobbyDocLink = document.querySelector('#oknx-setup [data-test="oknx-doc-link"]');
      const lobbyDocsRect = lobbyDocsBtn?.getBoundingClientRect();
      const lobbyDocLinkRect = lobbyDocLink?.getBoundingClientRect();
      return {
        inlineStyles: board.querySelectorAll('[style]').length,
        saveMin: save ? Math.min(save.getBoundingClientRect().width, save.getBoundingClientRect().height) : 0,
        saveBg: save ? getComputedStyle(save).backgroundColor : '',
        startMin: start ? Math.min(start.getBoundingClientRect().width, start.getBoundingClientRect().height) : 0,
        live,
        bannerVisible: document.getElementById('oknx-no-session')?.hidden === false,
        customControls: !!window.__getTestModule('neuro-okn').customControls,
        hudLeft: hudCs ? parseFloat(hudCs.left) : 0,
        lobbyDocsInSetup: !!(lobby && lobbyDocsBtn && lobby.contains(lobbyDocsBtn)),
        lobbyDocsVisible: !!(lobbyDocsRect && lobbyDocsRect.width > 0 && lobbyDocsRect.height >= 44),
        lobbyDocsLabel: (lobbyDocsBtn?.textContent || '').trim(),
        lobbyDocLinkInSetup: !!(lobby && lobbyDocLink && lobby.contains(lobbyDocLink)),
        lobbyDocLinkVisible: !!(lobbyDocLinkRect && lobbyDocLinkRect.width > 0 && lobbyDocLinkRect.height > 0),
        lobbyDocLinkLabel: (lobbyDocLink?.textContent || '').trim(),
      };
    });
    check('Wave 4.3 okn: không inline style, nút Lưu xanh ≥44px, customControls, banner phiên, nút chạm Pause/Đổi hướng/cpd + HUD tránh menu, Lobby có nút Hướng dẫn',
      okn43Setup.inlineStyles === 0 && okn43Setup.saveMin >= 44 &&
      okn43Setup.saveBg === 'rgb(6, 95, 70)' && okn43Setup.startMin >= 44 &&
      okn43Setup.live.every((x) => x.exists && x.minH >= 44) &&
      okn43Setup.bannerVisible && okn43Setup.customControls &&
      okn43Setup.hudLeft >= 52 &&
      okn43Setup.lobbyDocsInSetup && okn43Setup.lobbyDocsVisible &&
      /Hướng dẫn/.test(okn43Setup.lobbyDocsLabel) &&
      okn43Setup.lobbyDocLinkInSetup && okn43Setup.lobbyDocLinkVisible &&
      /Hướng dẫn/.test(okn43Setup.lobbyDocLinkLabel),
      `inline=${okn43Setup.inlineStyles}, save=${okn43Setup.saveMin.toFixed(0)}px/${okn43Setup.saveBg}, ` +
      `start=${okn43Setup.startMin.toFixed(0)}px, live=${okn43Setup.live.map((x) => `${x.exists ? x.minH : 'no'}`).join('/')}, ` +
      `banner=${okn43Setup.bannerVisible}, custom=${okn43Setup.customControls}, hudLeft=${okn43Setup.hudLeft}px, ` +
      `lobbyDocs=${okn43Setup.lobbyDocsInSetup}/${okn43Setup.lobbyDocsVisible}/${okn43Setup.lobbyDocsLabel}, ` +
      `lobbyDocLink=${okn43Setup.lobbyDocLinkInSetup}/${okn43Setup.lobbyDocLinkVisible}/${okn43Setup.lobbyDocLinkLabel}`);

    await page.evaluate(() => document.getElementById('oknx-start-btn')?.click());
    await page.waitForTimeout(200);
    const oknWarnOpen = await page.evaluate(() => ({
      overlay: !!document.querySelector('.okn-warning-overlay'),
      vtDialog: !!document.querySelector('.okn-warning-overlay .vt-dialog'),
      checkbox: !!document.getElementById('okn-warning-check'),
      confirmDisabled: document.querySelector('.okn-warning-btn-confirm')?.disabled === true,
    }));
    check('Wave 4.3 okn: cảnh báo động kinh dùng .vt-dialog + checkbox an toàn bắt buộc',
      oknWarnOpen.overlay && oknWarnOpen.vtDialog && oknWarnOpen.checkbox && oknWarnOpen.confirmDisabled,
      `overlay=${oknWarnOpen.overlay}, dialog=${oknWarnOpen.vtDialog}, check=${oknWarnOpen.checkbox}, disabled=${oknWarnOpen.confirmDisabled}`);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const oknWarnClosed = await page.evaluate(() => ({
      overlays: document.querySelectorAll('.okn-warning-overlay').length,
      running: !!window.__getTestModule('neuro-okn')._renderer,
    }));
    check('Wave 4.3 okn: Escape đóng cảnh báo, chưa bắt đầu OKN',
      oknWarnClosed.overlays === 0 && oknWarnClosed.running === false,
      `overlays=${oknWarnClosed.overlays}, running=${oknWarnClosed.running}`);

    await page.evaluate(() => document.getElementById('oknx-start-btn')?.click());
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const chk = document.getElementById('okn-warning-check');
      if (chk) { chk.checked = true; chk.dispatchEvent(new Event('change', { bubbles: true })); }
      document.querySelector('.okn-warning-btn-confirm')?.click();
    });
    await page.waitForTimeout(400);
    const oknStart = await page.evaluate(() => {
      const mod = window.__getTestModule('neuro-okn');
      const stage = document.getElementById('oknx-stage');
      const hud = document.getElementById('okn-hud');
      const menu = document.getElementById('menu-toggle-btn');
      const hudR = hud.getBoundingClientRect();
      const menuR = menu ? menu.getBoundingClientRect() : null;
      const ids = ['oknx-live-pause', 'oknx-live-dir', 'oknx-live-cpd-minus', 'oknx-live-cpd-plus'];
      const touch = ids.map((id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return Math.min(r.width, r.height);
      });
      const liveActionIds = ['oknx-live-pause', 'oknx-live-dir', 'oknx-live-cpd-minus', 'oknx-live-cpd-plus', 'oknx-live-stop', 'oknx-live-save', 'oknx-live-hud-toggle'];
      const liveActions = document.querySelector('.oknx-live-actions');
      return {
        stageVisible: stage?.hidden === false,
        renderer: !!mod._renderer,
        disabled: mod._renderer?.disabled === true,
        touchMin: Math.min(...touch),
        hudHidden: hud ? hud.hidden === true : false,
        hudToggle: !!document.getElementById('oknx-live-hud-toggle'),
        hudTogglePressed: document.getElementById('oknx-live-hud-toggle')?.getAttribute('aria-pressed') ?? '',
        hudAvoidMenu: !menuR || hudR.left >= menuR.right - 1 || hudR.top >= menuR.bottom - 1,
        liveDocsAbsent: !document.getElementById('oknx-live-docs') &&
          !document.querySelector('[data-test="oknx-live-doc-link"]') &&
          !document.querySelector('.oknx-live-actions a[href*="/docs/"]'),
        liveActionButtons: liveActionIds.filter((id) => !!liveActions?.querySelector(`#${id}`)).length,
        liveActionAnchors: liveActions ? liveActions.querySelectorAll('a').length : -1,
      };
    });
    check('Wave 4.3 okn 390×844: bắt đầu OKN, HUD thông số mặc định ẩn + có nút KTV nhỏ, nút chạm ≥44px, HUD không còn nút Hướng dẫn',
      oknStart.stageVisible && oknStart.renderer && !oknStart.disabled &&
      oknStart.touchMin >= 44 && oknStart.hudHidden &&
      oknStart.hudToggle && oknStart.hudTogglePressed === 'false' &&
      oknStart.liveDocsAbsent && oknStart.liveActionButtons === 7 && oknStart.liveActionAnchors === 0,
      `stage=${oknStart.stageVisible}, renderer=${oknStart.renderer}, disabled=${oknStart.disabled}, ` +
      `touch=${oknStart.touchMin.toFixed(0)}px, hudHidden=${oknStart.hudHidden}, ` +
      `hudToggle=${oknStart.hudToggle}/${oknStart.hudTogglePressed}, liveDocsAbsent=${oknStart.liveDocsAbsent}, ` +
      `liveButtons=${oknStart.liveActionButtons}/7, liveAnchors=${oknStart.liveActionAnchors}`);

    await page.keyboard.press('h');
    await page.waitForTimeout(150);
    const oknHudByKey = await page.evaluate(() => {
      const hud = document.getElementById('okn-hud');
      const btn = document.getElementById('oknx-live-hud-toggle');
      const menu = document.getElementById('menu-toggle-btn');
      const r = hud.getBoundingClientRect();
      const mr = menu ? menu.getBoundingClientRect() : null;
      return {
        visible: hud.hidden === false,
        pressed: btn?.getAttribute('aria-pressed') ?? '',
        text: hud.textContent || '',
        avoidMenu: !mr || r.left >= mr.right - 1 || r.top >= mr.bottom - 1,
      };
    });
    check('Wave 4.3 okn: phím H hiện bảng thông số (f_s/f_t) + đồng bộ aria-pressed, không đè menu',
      oknHudByKey.visible && oknHudByKey.pressed === 'true' &&
      /f_s:/.test(oknHudByKey.text) && /f_t:/.test(oknHudByKey.text) && oknHudByKey.avoidMenu,
      `visible=${oknHudByKey.visible}, pressed=${oknHudByKey.pressed}, avoidMenu=${oknHudByKey.avoidMenu}, ` +
      `text="${oknHudByKey.text.replace(/\s+/g, ' ').trim().slice(0, 120)}"`);

    await page.keyboard.press('h');
    await page.waitForTimeout(150);
    const oknHudBtn = await page.evaluate(() => {
      const hud = document.getElementById('okn-hud');
      const btn = document.getElementById('oknx-live-hud-toggle');
      const hiddenAfterKey = hud.hidden;
      btn?.click();
      const afterBtn = { hidden: hud.hidden, pressed: btn?.getAttribute('aria-pressed') ?? '' };
      btn?.click();
      const r = btn ? btn.getBoundingClientRect() : null;
      return {
        hiddenAfterKey,
        afterBtn,
        hiddenAfterSecond: hud.hidden,
        pressedAfterSecond: btn?.getAttribute('aria-pressed') ?? '',
        btnHeight: r ? r.height : 0,
      };
    });
    check('Wave 4.3 okn: phím H ẩn lại; nút kỹ thuật viên nhỏ bật/tắt HUD đúng + aria-pressed',
      oknHudBtn.hiddenAfterKey && oknHudBtn.afterBtn.hidden === false &&
      oknHudBtn.afterBtn.pressed === 'true' && oknHudBtn.hiddenAfterSecond &&
      oknHudBtn.pressedAfterSecond === 'false' &&
      oknHudBtn.btnHeight > 0 && oknHudBtn.btnHeight < 44,
      `hiddenAfterKey=${oknHudBtn.hiddenAfterKey}, afterBtn=${JSON.stringify(oknHudBtn.afterBtn)}, ` +
      `hiddenAfterSecond=${oknHudBtn.hiddenAfterSecond}, pressed=${oknHudBtn.pressedAfterSecond}, btnH=${oknHudBtn.btnHeight.toFixed(0)}`);

    const oknTouch = await page.evaluate(() => {
      const r = window.__getTestModule('neuro-okn')._renderer;
      if (!r) return { ok: false };
      const dirBefore = r._currentDirKey;
      const cpdBefore = r.cpd;
      document.getElementById('oknx-live-cpd-plus')?.click();
      const cpdAfter = r.cpd;
      document.getElementById('oknx-live-dir')?.click();
      const dirAfter = r._currentDirKey;
      document.getElementById('oknx-live-pause')?.click();
      const paused1 = r.paused;
      const pauseLabel1 = document.getElementById('oknx-live-pause')?.textContent || '';
      document.getElementById('oknx-live-pause')?.click();
      const paused2 = r.paused;
      return {
        ok: true,
        dirChanged: dirAfter !== dirBefore,
        cpdChanged: cpdAfter > cpdBefore,
        paused1,
        pauseLabel1,
        paused2,
      };
    });
    check('Wave 4.3 okn: nút chạm Pause/Đổi hướng/cpd điều khiển renderer đúng',
      oknTouch.ok && oknTouch.dirChanged && oknTouch.cpdChanged &&
      oknTouch.paused1 === true && /Tiếp tục/.test(oknTouch.pauseLabel1) &&
      oknTouch.paused2 === false,
      `ok=${oknTouch.ok}, dir=${oknTouch.dirChanged}, cpd=${oknTouch.cpdChanged}, ` +
      `paused=${oknTouch.paused1}/${oknTouch.paused2}, label="${oknTouch.pauseLabel1}"`);

    await page.evaluate(() => document.getElementById('oknx-live-stop')?.click());
    await page.waitForTimeout(150);

    const oknNoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w43Caps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('oknx-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w43Caps || []).length,
        saved: window.__getTestModule('neuro-okn')._saved,
        successToast: news.some((m) => /Đã lưu OKN/.test(m)),
        bannerVisible: document.getElementById('oknx-no-session')?.hidden === false,
        saveState: document.getElementById('oknx-save-btn')?.dataset.saveState || '',
        status: document.getElementById('oknx-status')?.textContent || '',
      };
    });
    check('Wave 4.3 okn: chưa mở phiên → không lưu EMR, không toast "Đã lưu", banner + trạng thái cảnh báo',
      oknNoSession.caps === 0 && oknNoSession.saved === false &&
      oknNoSession.successToast === false && oknNoSession.bannerVisible &&
      oknNoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(oknNoSession.status),
      `caps=${oknNoSession.caps}, saved=${oknNoSession.saved}, toast=${oknNoSession.successToast}, ` +
      `banner=${oknNoSession.bannerVisible}, state=${oknNoSession.saveState}`);

    const oknSaved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w43Caps = [];
      document.getElementById('oknx-save-btn')?.click();
      const cap = (window.__w43Caps || [])[0] || null;
      return {
        caps: (window.__w43Caps || []).length,
        testType: cap?.test_type || '',
        saved: window.__getTestModule('neuro-okn')._saved,
        saveState: document.getElementById('oknx-save-btn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('oknx-no-session')?.hidden === true,
      };
    });
    check('Wave 4.3 okn: có phiên → lưu EMR + nút "Đã lưu ✓"',
      oknSaved.caps === 1 && oknSaved.testType === 'Neuro OKN (Rung giật nhãn cầu quang động)' &&
      oknSaved.saved && oknSaved.saveState === 'saved' && oknSaved.bannerHidden,
      `caps=${oknSaved.caps}, type=${oknSaved.testType}, saved=${oknSaved.saved}/${oknSaved.saveState}`);

    // ================================================================
    // Wave 4.5 — JCC + khoảng cách/dọn chéo
    // ================================================================
    const w45Dist = await page.evaluate(() => {
      const menuIds = [...document.querySelectorAll('#menu-diagnostic .menu-item[data-test]')]
        .map((el) => el.dataset.test);
      const groups = window.__TEST_DISTANCE_GROUPS || {};
      const missing = menuIds.filter((id) => !Object.prototype.hasOwnProperty.call(groups, id));
      const cal = window.__calibrator;
      const before = cal.distanceM;
      const errors = [];
      const origErr = console.error;
      console.error = (...args) => { errors.push(args.join(' ')); };
      let ret;
      try { ret = window.__applyDistanceGroup('__unregistered_w45_test__'); }
      catch (e) { ret = 'THREW:' + e.message; }
      console.error = origErr;
      return {
        menuCount: menuIds.length,
        missing,
        ret,
        errors,
        distanceUnchanged: Math.abs(cal.distanceM - before) < 1e-9,
        overrides: window.__TEST_DISTANCE_M || {},
      };
    });
    check('Wave 4.5 distance: đủ 33/33 test menu trong TEST_DISTANCE_GROUPS + override khóa cứng Pelli/Amsler/Điều tiết/Ishihara/A2',
      w45Dist.menuCount === 33 && w45Dist.missing.length === 0 &&
      w45Dist.overrides['near-fcc-grid'] === 0.4 &&
      w45Dist.overrides['binocular-near-assessment'] === 0.4 &&
      w45Dist.overrides['retina-pelli-robson'] === 1 &&
      w45Dist.overrides['retina-amsler'] === 0.33 &&
      w45Dist.overrides['accommodation'] === 0.4 &&
      w45Dist.overrides['retina-ishihara'] === 0.75,
      `menu=${w45Dist.menuCount}, missing=${JSON.stringify(w45Dist.missing)}, overrides=${JSON.stringify(w45Dist.overrides)}`);
    check('Wave 4.5 distance: test chưa đăng ký KHÔNG fallback FAR im lặng (báo lỗi, giữ nguyên distanceM)',
      w45Dist.ret === false && w45Dist.distanceUnchanged &&
      w45Dist.errors.some((m) => /chưa đăng ký|fallback FAR/.test(m)),
      `ret=${JSON.stringify(w45Dist.ret)}, unchanged=${w45Dist.distanceUnchanged}, errors=${JSON.stringify(w45Dist.errors.slice(0, 1))}`);

    await page.evaluate(() => {
      try { sessionStorage.setItem('vision-demo-uncalibrated', '1'); } catch (e) { /* ignore */ }
      window.__currentExam = null;
      window.__w45JccCaps = [];
      if (!window.__w45JccListener) {
        window.__w45JccListener = true;
        window.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (d.testId === 'jcc-simulation') window.__w45JccCaps.push(JSON.parse(JSON.stringify(d)));
        });
      }
    });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openTest('jcc-simulation');
    await page.waitForTimeout(400);
    const jccW45Open = await page.evaluate(() => {
      const mod = window.__getTestModule('jcc-simulation');
      const root = document.getElementById('jcc-root');
      const sidebar = document.getElementById('sidebar');
      const visibleBtnMin = () => {
        const rects = [...document.querySelectorAll('#jcc-root button')]
          .map((b) => b.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        return rects.length ? Math.min(...rects.map((r) => Math.min(r.width, r.height))) : 0;
      };
      const realAxisBefore = mod._axis;
      sidebar.classList.remove('sidebar-hidden');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      const realAxisAfter = mod._axis;
      sidebar.classList.add('sidebar-hidden');
      const realState = {
        mode: mod._mode === 'real' && root?.dataset.mode === 'real',
        vertical: !!root && root.classList.contains('vt-shell--vertical'),
        hasDots: !!root?.querySelector('#jcc-target .jcc-svg--dots'),
        rendererNull: mod._renderer === null,
        minBtn: visibleBtnMin(),
        keyBlocked: realAxisBefore === realAxisAfter,
      };
      // Mục tiêu thật: đổi Dot Cluster ↔ Honeycomb phải đổi SVG.
      document.querySelector('[data-test="jcc-target-honeycomb"]')?.click();
      const honeycombOk = !!document.querySelector('#jcc-target .jcc-svg--honeycomb');
      document.querySelector('[data-test="jcc-target-dots"]')?.click();
      const dotsOk = !!document.querySelector('#jcc-target .jcc-svg--dots');
      // Chuyển Mô phỏng: tạo canvas + renderer, lật kính đổi mặt 1→2.
      document.querySelector('[data-test="jcc-mode-sim"]')?.click();
      const simRendererView = mod._renderer;
      const simState = {
        mode: mod._mode === 'sim' && document.getElementById('jcc-root')?.dataset.mode === 'sim',
        hasCanvas: !!document.getElementById('jcc-canvas'),
        hasRenderer: !!simRendererView,
        minBtn: visibleBtnMin(),
      };
      const simAxisBefore = mod._axis;
      const simRendererAxisBefore = simRendererView?.baseAxis ?? null;
      sidebar.classList.remove('sidebar-hidden');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      const simAxisAfter = mod._axis;
      const simRendererAxisAfter = simRendererView?.baseAxis ?? null;
      sidebar.classList.add('sidebar-hidden');
      simState.keyBlocked = simAxisBefore === simAxisAfter &&
        simRendererAxisBefore !== null && simRendererAxisBefore === simRendererAxisAfter;
      document.querySelector('[data-test="jcc-flip"]')?.click();
      simState.flipped = mod._isOption2 === true && simRendererView?.isOption2 === true;
      // Trở lại Mục tiêu thật (mặc định) cho các bước lưu EMR.
      document.querySelector('[data-test="jcc-mode-real"]')?.click();
      const backToReal = mod._mode === 'real' &&
        !!document.querySelector('#jcc-target .jcc-svg--dots') && mod._renderer === null;
      return {
        customControls: mod.customControls === true,
        vertical: realState.vertical,
        inlineStyles: document.querySelectorAll('#display-board [style]').length,
        eyeBtns: document.querySelectorAll('.jcc-eye-btn').length,
        minBtn: Math.min(realState.minBtn, simState.minBtn),
        minBtnReal: realState.minBtn,
        minBtnSim: simState.minBtn,
        realMode: realState.mode,
        realHasDots: realState.hasDots,
        realRendererNull: realState.rendererNull,
        realTargetSwitch: honeycombOk && dotsOk,
        simMode: simState.mode,
        simHasCanvas: simState.hasCanvas,
        simHasRenderer: simState.hasRenderer,
        simFlipped: simState.flipped,
        backToReal,
        bannerVisible: document.getElementById('jcc-no-session')?.hidden === false,
        keyBlockedBySidebar: realState.keyBlocked && simState.keyBlocked,
        hasBannerCls: /vt-no-session-banner/.test(document.getElementById('jcc-no-session')?.className || ''),
      };
    });
    check('Wave 4.5 JCC: customControls + Khuôn A dọc token, không inline style, nút ≥44px cả 2 chế độ, OD/OS, banner phiên, chặn phím khi sidebar mở',
      jccW45Open.customControls && jccW45Open.vertical && jccW45Open.inlineStyles === 0 &&
      jccW45Open.eyeBtns === 2 && jccW45Open.minBtn >= 44 &&
      jccW45Open.bannerVisible && jccW45Open.hasBannerCls && jccW45Open.keyBlockedBySidebar,
      `custom=${jccW45Open.customControls}, vertical=${jccW45Open.vertical}, inline=${jccW45Open.inlineStyles}, ` +
      `eye=${jccW45Open.eyeBtns}, min=${jccW45Open.minBtn.toFixed(0)}px ` +
      `(${jccW45Open.minBtnReal.toFixed(0)}/${jccW45Open.minBtnSim.toFixed(0)}), banner=${jccW45Open.bannerVisible}, ` +
      `blocked=${jccW45Open.keyBlockedBySidebar}`);
    check('A1.2 JCC 2 chế độ: mặc định Mục tiêu thật (Dot Cluster/Honeycomb, không renderer) ↔ Mô phỏng (canvas + renderer + lật kính)',
      jccW45Open.realMode && jccW45Open.realHasDots && jccW45Open.realRendererNull &&
      jccW45Open.realTargetSwitch && jccW45Open.simMode &&
      jccW45Open.simHasCanvas && jccW45Open.simHasRenderer && jccW45Open.simFlipped &&
      jccW45Open.backToReal && jccW45Open.minBtnReal >= 44 && jccW45Open.minBtnSim >= 44,
      `real=${jccW45Open.realMode}/dots=${jccW45Open.realHasDots}/null=${jccW45Open.realRendererNull}/` +
      `targetSwap=${jccW45Open.realTargetSwitch}, sim=${jccW45Open.simMode}/canvas=${jccW45Open.simHasCanvas}/` +
      `renderer=${jccW45Open.simHasRenderer}/flip=${jccW45Open.simFlipped}, back=${jccW45Open.backToReal}`);

    const jccW45NoSession = await page.evaluate(() => {
      window.__currentExam = null;
      window.__w45JccCaps = [];
      const t0 = (window.__toastLog || []).length;
      document.getElementById('jcc-save-btn')?.click();
      const news = (window.__toastLog || []).slice(t0);
      return {
        caps: (window.__w45JccCaps || []).length,
        saved: window.__getTestModule('jcc-simulation')._saved,
        toast: (document.getElementById('global-toast-container')?.textContent || '').replace(/\s+/g, ' ').trim(),
        bannerVisible: document.getElementById('jcc-no-session')?.hidden === false,
        saveState: document.getElementById('jcc-save-btn')?.dataset.saveState || '',
        status: document.getElementById('jcc-status')?.textContent || '',
        successToast: news.some((m) => /Đã lưu/.test(m)),
      };
    });
    check('Wave 4.5 JCC: chưa mở phiên → không lưu EMR, banner + trạng thái cảnh báo, nút blocked',
      jccW45NoSession.caps === 0 && jccW45NoSession.saved === false &&
      jccW45NoSession.successToast === false && jccW45NoSession.bannerVisible &&
      jccW45NoSession.saveState === 'blocked' && /Chưa mở phiên khám/.test(jccW45NoSession.status),
      `caps=${jccW45NoSession.caps}, saved=${jccW45NoSession.saved}, state=${jccW45NoSession.saveState}, ` +
      `banner=${jccW45NoSession.bannerVisible}, status="${jccW45NoSession.status.slice(0, 70)}"`);

    const jccW45Saved = await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__w45JccCaps = [];
      document.getElementById('jcc-save-btn')?.click();
      const midState = document.getElementById('jcc-save-btn')?.dataset.saveState || '';
      document.querySelector('.jcc-eye-btn[data-eye="OS"]')?.click();
      document.getElementById('jcc-save-btn')?.click();
      const caps = (window.__w45JccCaps || []).slice();
      return {
        caps,
        midState,
        count: caps.length,
        odEye: caps[0]?.eye_tested || '',
        osEye: caps[1]?.eye_tested || '',
        odMetric: caps[0]?.clinical_metrics?.['Mắt'] || '',
        osMetric: caps[1]?.clinical_metrics?.['Mắt'] || '',
        testType: caps[1]?.test_type || '',
        saved: window.__getTestModule('jcc-simulation')._saved,
        saveState: document.getElementById('jcc-save-btn')?.dataset.saveState || '',
        bannerHidden: document.getElementById('jcc-no-session')?.hidden === true,
      };
    });
    check('Wave 4.5 JCC: có phiên → lưu EMR OD rồi OS (eye_tested + clinical_metrics Mắt), nút "Đã lưu ✓"',
      jccW45Saved.count === 2 && jccW45Saved.midState === 'saved' &&
      jccW45Saved.odEye === 'OD' && jccW45Saved.osEye === 'OS' &&
      jccW45Saved.odMetric === 'OD' && jccW45Saved.osMetric === 'OS' &&
      /JCC/.test(jccW45Saved.testType) && jccW45Saved.saved &&
      jccW45Saved.saveState === 'saved' && jccW45Saved.bannerHidden,
      `caps=${jccW45Saved.count}, eyes=${jccW45Saved.odEye}/${jccW45Saved.osEye}, ` +
      `metrics=${jccW45Saved.odMetric}/${jccW45Saved.osMetric}, type=${jccW45Saved.testType}, ` +
      `state=${jccW45Saved.midState}/${jccW45Saved.saveState}`);

    // ================================================================
    // A1.6 — Kích hoạt đồng bộ 29 bài: E2E Mirror Mode, JCC mục tiêu thật,
    // FCC gần 40 cm, Cân bằng cầu hai mắt (Remote thật) + 390×844.
    // ================================================================
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => {
      window.__currentExam = window.__currentExam || {
        patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [],
      };
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
      window.__displayManager?.setMirrorMode(false);
      window.__a16Caps = [];
      if (!window.__a16Listener) {
        window.__a16Listener = true;
        document.addEventListener('visionTestCompleted', (e) => {
          const d = e.detail || {};
          if (['jcc-simulation', 'near-fcc-grid', 'binocular-balance'].includes(d.testId)) {
            window.__a16Caps.push(JSON.parse(JSON.stringify(d)));
          }
        });
      }
    });

    // --- Mirror Mode: phím M, lật stage bài Xa, không lật HUD, tự nghỉ ở FCC/Maddox ---
    await openTest('far-vision-etdrs');
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('m');
    await waitForUi(page, 'A1 Mirror: phím M bật gương + gắn data-mirror-applied=true trên ETDRS',
      () => window.__displayManager?.isMirrorEnabled?.() === true &&
        document.getElementById('workspace-diagnostic')?.dataset.mirrorApplied === 'true', null, 4000);
    const a16MirrorOn = await page.evaluate(() => {
      const ws = document.getElementById('workspace-diagnostic');
      const badge = document.getElementById('mirror-mode-indicator');
      const topHud = document.querySelector('#display-board .vt-hud--top');
      const stage = document.querySelector('#display-board .etdrs-stage');
      return {
        enabled: window.__displayManager?.isMirrorEnabled?.() === true,
        applied: ws?.dataset.mirrorApplied || null,
        badgeVisible: !!badge && badge.style.display !== 'none' && badge.getBoundingClientRect().width > 0,
        badgeText: (badge?.textContent || '').trim(),
        badgeZ: badge ? getComputedStyle(badge).zIndex : '',
        topHudTransform: topHud ? getComputedStyle(topHud).transform : 'missing',
        stageTransform: stage ? getComputedStyle(stage).transform : 'missing',
        topInteractive: topHud ? topHud.querySelectorAll('button,input,select,textarea,a').length : -1,
      };
    });
    check('A1.6 Mirror Mode: phím M bật gương → badge "🪞 Gương: BẬT (M)", lật stage ETDRS (scaleX(-1)) nhưng HUD đứng yên',
      a16MirrorOn.enabled && a16MirrorOn.applied === 'true' &&
      a16MirrorOn.badgeVisible && /Gương:\s*BẬT/.test(a16MirrorOn.badgeText) &&
      a16MirrorOn.topHudTransform === 'none' &&
      /matrix\(-1,\s*0,\s*0,\s*1/.test(a16MirrorOn.stageTransform) &&
      a16MirrorOn.topInteractive === 0,
      `enabled=${a16MirrorOn.enabled}, applied=${a16MirrorOn.applied}, badge="${a16MirrorOn.badgeText}", ` +
      `hudT=${a16MirrorOn.topHudTransform}, stageT=${a16MirrorOn.stageTransform}, topCtl=${a16MirrorOn.topInteractive}`);

    await openTest('near-fcc-grid');
    await page.waitForTimeout(200);
    const a16MirrorFcc = await page.evaluate(() => {
      const ws = document.getElementById('workspace-diagnostic');
      const badge = document.getElementById('mirror-mode-indicator');
      const stage = document.querySelector('#display-board .fcc-stage');
      return {
        applied: ws?.dataset.mirrorApplied || null,
        badgeText: (badge?.textContent || '').trim(),
        badgeEligible: badge?.dataset.mirrorEligible || '',
        stageTransform: stage ? getComputedStyle(stage).transform : 'missing',
      };
    });
    check('A1.6 Mirror Mode: chuyển sang FCC 40 cm → tự tạm nghỉ, không lật stage, badge "Tạm nghỉ"',
      a16MirrorFcc.applied === 'false' && a16MirrorFcc.stageTransform === 'none' &&
      a16MirrorFcc.badgeEligible === 'false' && /Tạm nghỉ/.test(a16MirrorFcc.badgeText),
      `applied=${a16MirrorFcc.applied}, transform=${a16MirrorFcc.stageTransform}, badge="${a16MirrorFcc.badgeText}"`);

    await openTest('maddox-grid');
    await page.waitForTimeout(250);
    const a16MirrorMaddox = await page.evaluate(() => {
      const ws = document.getElementById('workspace-diagnostic');
      const badge = document.getElementById('mirror-mode-indicator');
      const stage = document.querySelector('#display-board .maddox-grid-stage, #display-board svg, #display-board canvas');
      return {
        applied: ws?.dataset.mirrorApplied || null,
        badgeText: (badge?.textContent || '').trim(),
        stageTransform: stage ? getComputedStyle(stage).transform : 'none',
      };
    });
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('m');
    await waitForUi(page, 'A1 Mirror: phím M tắt gương + gỡ badge',
      () => window.__displayManager?.isMirrorEnabled?.() === false &&
        document.getElementById('workspace-diagnostic')?.dataset.mirrorApplied === 'false', null, 4000);
    const a16MirrorOff = await page.evaluate(() => ({
      enabled: window.__displayManager?.isMirrorEnabled?.() === true,
      applied: document.getElementById('workspace-diagnostic')?.dataset.mirrorApplied || null,
      badgeHidden: !document.getElementById('mirror-mode-indicator') ||
        getComputedStyle(document.getElementById('mirror-mode-indicator')).display === 'none',
    }));
    check('A1.6 Mirror Mode: Maddox Grid bị loại trừ cứng (không lật) + phím M tắt gương, gỡ badge',
      a16MirrorMaddox.applied === 'false' && a16MirrorMaddox.stageTransform === 'none' &&
      /Tạm nghỉ/.test(a16MirrorMaddox.badgeText) &&
      !a16MirrorOff.enabled && a16MirrorOff.applied === 'false' && a16MirrorOff.badgeHidden,
      `maddox=${a16MirrorMaddox.applied}/${a16MirrorMaddox.stageTransform}/"${a16MirrorMaddox.badgeText}", off=${a16MirrorOff.enabled}/${a16MirrorOff.applied}/hidden=${a16MirrorOff.badgeHidden}`);

    // --- JCC mục tiêu thật: đổi Dot Cluster/Honeycomb + lưu bằng phím S toàn cục ---
    await openTest('jcc-simulation');
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__a16Caps = [];
      document.querySelector('[data-test="jcc-target-honeycomb"]')?.click();
      document.querySelector('[data-test="jcc-step-power"]')?.click();
      document.querySelector('[data-test="jcc-cyl-minus"]')?.click();
      document.querySelector('[data-test="jcc-cyl-minus"]')?.click();
      document.activeElement?.blur?.();
    });
    const a16JccTarget = await page.evaluate(() => ({
      honeycomb: !!document.querySelector('#jcc-target .jcc-svg--honeycomb'),
      dots: !!document.querySelector('#jcc-target .jcc-svg--dots'),
      mode: window.__getTestModule('jcc-simulation')?._mode,
      step: window.__getTestModule('jcc-simulation')?._step,
      cyl: Number(window.__getTestModule('jcc-simulation')?._cylPower),
    }));
    await page.keyboard.press('s');
    await waitForUi(page, 'A1 JCC: phím S lưu đúng 1 bản ghi EMR mục tiêu Tổ ong',
      () => window.__getTestModule('jcc-simulation')?._saved === true &&
        (window.__a16Caps || []).filter((c) => c.testId === 'jcc-simulation').length === 1, null, 4000);
    const a16JccSaved = await page.evaluate(() => {
      const cap = (window.__a16Caps || []).filter((c) => c.testId === 'jcc-simulation').slice(-1)[0] || null;
      return {
        saved: window.__getTestModule('jcc-simulation')?._saved,
        saveState: document.getElementById('jcc-save-btn')?.dataset.saveState || '',
        count: (window.__a16Caps || []).filter((c) => c.testId === 'jcc-simulation').length,
        target: cap?.clinical_metrics?.['Mục tiêu'] || '',
        level: cap?.clinical_metrics?.['Cỡ thị tiêu'] || '',
        mode: cap?.clinical_metrics?.['Chế độ'] || '',
        seNote: cap?.clinical_metrics?.['Nhắc bù cầu SE'] || '',
        cyl: cap?.clinical_metrics?.['Công suất trụ cuối (DC)'] || '',
      };
    });
    check('A1.6 JCC mục tiêu thật: đổi Honeycomb + phím S lưu đúng 1 EMR (có nhắc bù cầu SE), nút "Đã lưu ✓"',
      a16JccTarget.honeycomb && !a16JccTarget.dots && a16JccTarget.mode === 'real' &&
      a16JccSaved.saved && a16JccSaved.saveState === 'saved' && a16JccSaved.count === 1 &&
      /Tổ ong/.test(a16JccSaved.target) && /20\/\d+/.test(a16JccSaved.level) &&
      /Mục tiêu JCC thật/.test(a16JccSaved.mode) && /bù.*DS/i.test(a16JccSaved.seNote) &&
      /D$/.test(a16JccSaved.cyl),
      `target=${a16JccTarget.honeycomb}/${a16JccTarget.dots}, step=${a16JccTarget.step}, cyl=${a16JccTarget.cyl}, ` +
      `saved=${a16JccSaved.saved}/${a16JccSaved.saveState}/${a16JccSaved.count}, payload=${a16JccSaved.target}/"${a16JccSaved.seNote}"/${a16JccSaved.cyl}`);

    // --- FCC gần 40 cm: khóa 0.4 m không đè preset gần, không fake-save, lưu thật ---
    await openTest('far-vision-etdrs');
    const a16DistBefore = await page.evaluate(() => ({
      far: Number(window.__calibrator.distanceM),
      near: Number(window.__calibrator.distanceNearM),
    }));
    await openTest('near-fcc-grid');
    await page.waitForTimeout(250);
    const a16FccOpen = await page.evaluate(() => {
      const mod = window.__getTestModule('near-fcc-grid');
      const rects = [...document.querySelectorAll('#fcc-grid svg rect[data-orientation]')];
      const hFirst = rects.find((r) => r.dataset.orientation === 'h');
      const vFirst = rects.find((r) => r.dataset.orientation === 'v');
      const topHud = document.querySelector('#display-board .vt-hud--top');
      return {
        active: Number(window.__calibrator.distanceM),
        near: Number(window.__calibrator.distanceNearM),
        chip: (document.getElementById('distance-indicator')?.textContent || '').trim(),
        vertical: !!document.getElementById('fcc-root')?.classList.contains('vt-shell--vertical'),
        stageBg: getComputedStyle(document.getElementById('fcc-stage')).backgroundColor,
        rectCount: rects.length,
        hThick: hFirst ? Number(hFirst.getAttribute('height')) : NaN,
        vThick: vFirst ? Number(vFirst.getAttribute('width')) : NaN,
        crispAll: rects.length > 0 && rects.every((r) => r.getAttribute('shape-rendering') === 'crispEdges'),
        topInteractive: topHud ? topHud.querySelectorAll('button,input,select,textarea,a').length : -1,
        gridType: mod?._gridType,
      };
    });
    check('A1.6 FCC 40 cm: khóa 0.4 m + chip 0.4 m, không đổi preset gần, lưới 5×5 crisp/thickness ngang=dọc',
      Math.abs(a16DistBefore.far - 4) < 1e-6 &&
      Math.abs(a16FccOpen.active - 0.4) < 1e-6 &&
      Math.abs(a16FccOpen.near - a16DistBefore.near) < 1e-6 &&
      /0\.4\s*m/.test(a16FccOpen.chip) && a16FccOpen.vertical &&
      a16FccOpen.stageBg === 'rgb(255, 255, 255)' &&
      a16FccOpen.rectCount === 10 && a16FccOpen.crispAll &&
      a16FccOpen.hThick === a16FccOpen.vThick && a16FccOpen.hThick > 0 &&
      a16FccOpen.topInteractive === 0 && a16FccOpen.gridType === '5x5',
      `dist ${a16DistBefore.far}→${a16FccOpen.active} (near ${a16DistBefore.near}→${a16FccOpen.near}), chip="${a16FccOpen.chip}", ` +
      `rect=${a16FccOpen.rectCount}, thick=${a16FccOpen.hThick}/${a16FccOpen.vThick}, crisp=${a16FccOpen.crispAll}, bg=${a16FccOpen.stageBg}`);

    await page.evaluate(() => {
      document.querySelector('[data-test="fcc-grid-3x3"]')?.click();
      document.querySelector('[data-test="fcc-bg-dim"]')?.click();
    });
    const a16Fcc3 = await page.evaluate(() => ({
      gridType: window.__getTestModule('near-fcc-grid')?._gridType,
      bg: window.__getTestModule('near-fcc-grid')?._background,
      stageBg: getComputedStyle(document.getElementById('fcc-stage')).backgroundColor,
      rectCount: document.querySelectorAll('#fcc-grid svg rect[data-orientation]').length,
    }));
    // Chưa mở phiên → bấm Lưu không được fake-save, số đo còn nguyên.
    const a16FccBlocked = await page.evaluate(() => {
      window.__currentExam = null;
      window.__a16Caps = [];
      const mod = window.__getTestModule('near-fcc-grid');
      mod._setResponse('horizontal');
      mod._setPower(1.25);
      document.getElementById('fcc-save-btn')?.click();
      return {
        caps: (window.__a16Caps || []).filter((c) => c.testId === 'near-fcc-grid').length,
        saved: mod._saved,
        saveState: document.getElementById('fcc-save-btn')?.dataset.saveState || '',
        bannerVisible: document.getElementById('fcc-no-session')?.hidden === false,
        status: document.getElementById('fcc-status')?.textContent || '',
        response: mod._response,
        power: Number(mod._powerD),
      };
    });
    check('A1.6 FCC 40 cm: đổi 3×3 + nền dịu sáng; chưa mở phiên → không fake-save, giữ nguyên số đo + cảnh báo',
      a16Fcc3.gridType === '3x3' && a16Fcc3.bg === 'dim' &&
      a16Fcc3.stageBg === 'rgb(217, 217, 217)' && a16Fcc3.rectCount === 6 &&
      a16FccBlocked.caps === 0 && a16FccBlocked.saved === false &&
      a16FccBlocked.saveState === 'blocked' && a16FccBlocked.bannerVisible &&
      /Chưa mở phiên khám/.test(a16FccBlocked.status) &&
      a16FccBlocked.response === 'horizontal' && Math.abs(a16FccBlocked.power - 1.25) < 1e-9,
      `grid=${a16Fcc3.gridType}/${a16Fcc3.bg}/${a16Fcc3.stageBg}/rect=${a16Fcc3.rectCount}, ` +
      `blocked caps=${a16FccBlocked.caps} saved=${a16FccBlocked.saved}/${a16FccBlocked.saveState}, ` +
      `state=${a16FccBlocked.response}/${a16FccBlocked.power}, status="${a16FccBlocked.status.slice(0, 60)}"`);

    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
      window.__a16Caps = [];
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    await waitForUi(page, 'A1 FCC: phím S lưu thật 1 bản ghi EMR FCC 40 cm',
      () => window.__getTestModule('near-fcc-grid')?._saved === true &&
        (window.__a16Caps || []).filter((c) => c.testId === 'near-fcc-grid').length === 1, null, 4000);
    const a16FccPayload = await page.evaluate(() => {
      const cap = (window.__a16Caps || []).find((c) => c.testId === 'near-fcc-grid') || null;
      return {
        saved: window.__getTestModule('near-fcc-grid')?._saved,
        saveState: document.getElementById('fcc-save-btn')?.dataset.saveState || '',
        testType: cap?.test_type || '',
        eye: cap?.eye_tested || '',
        dist: cap?.clinical_metrics?.['Khoảng cách (m)'],
        response: cap?.clinical_metrics?.['Phản hồi lưới'] || '',
        power: cap?.clinical_metrics?.['Công suất FCC / Add (D)'],
        grid: cap?.clinical_metrics?.['Kiểu lưới'] || '',
        hint: cap?.clinical_metrics?.['Gợi ý lâm sàng'] || '',
      };
    });
    check('A1.6 FCC 40 cm: có phiên → phím S lưu đúng 1 EMR thật (0.4 m, Ngang rõ hơn, +1.25 D, 3×3, gợi ý lag)',
      a16FccPayload.saved && a16FccPayload.saveState === 'saved' &&
      a16FccPayload.testType === 'FCC Near Cross Cylinder (40cm)' && a16FccPayload.eye === 'OU' &&
      Number(a16FccPayload.dist) === 0.4 && /Ngang rõ hơn/.test(a16FccPayload.response) &&
      Number(a16FccPayload.power) === 1.25 && a16FccPayload.grid === '3×3' &&
      /Lag|thêm \+0\.25 D/i.test(a16FccPayload.hint),
      `saved=${a16FccPayload.saved}/${a16FccPayload.saveState}, type=${a16FccPayload.testType}, ` +
      `dist=${a16FccPayload.dist}, resp=${a16FccPayload.response}, power=${a16FccPayload.power}, ` +
      `grid=${a16FccPayload.grid}, hint="${a16FccPayload.hint}"`);

    await openTest('far-vision-etdrs');
    const a16DistAfter = await page.evaluate(() => ({
      far: Number(window.__calibrator.distanceM),
      near: Number(window.__calibrator.distanceNearM),
    }));
    check('A1.6 FCC 40 cm: quay lại ETDRS → cự ly về 4 m, preset gần không bị ghi đè',
      Math.abs(a16DistAfter.far - 4) < 1e-6 &&
      Math.abs(a16DistAfter.near - a16DistBefore.near) < 1e-6,
      `far=${a16DistAfter.far}, near=${a16DistAfter.near} (trước ${a16DistBefore.near})`);

    // --- Cân bằng cầu hai mắt: 3 phương pháp + Remote thật điều khiển + lưu thật ---
    await openTest('binocular-balance');
    await waitForUi(page, 'A1 Cân bằng cầu: Sloan SVG render xong',
      () => !!document.querySelector('#bbal-root') &&
        document.querySelectorAll('#bbal-stage .bbal-svg').length > 0, null, 5000);
    const a16BbalOpen = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-balance');
      const stage = document.getElementById('bbal-stage');
      const topHud = document.querySelector('#display-board .vt-hud--top');
      const rowsPrism = document.querySelectorAll('#bbal-stage .bbal-svg').length;
      document.querySelector('[data-test="bbal-method-alternate"]')?.click();
      const rowsAlt = document.querySelectorAll('#bbal-stage .bbal-svg').length;
      const methodAlt = mod?._method;
      document.querySelector('[data-test="bbal-method-anaglyph"]')?.click();
      const rowTop = document.querySelector('[data-test="bbal-row-top"]');
      const rowBottom = document.querySelector('[data-test="bbal-row-bottom"]');
      const result = {
        far: Number(window.__calibrator.distanceM),
        rowsPrism, rowsAlt,
        methodAlt,
        methodAna: mod?._method,
        anaRows: document.querySelectorAll('#bbal-stage .bbal-svg').length,
        topColor: rowTop?.dataset.color || '',
        bottomColor: rowBottom?.dataset.color || '',
        topEye: rowTop?.dataset.eye || '',
        bottomEye: rowBottom?.dataset.eye || '',
        topMultiply: rowTop?.dataset.multiply === 'true',
        bottomMultiply: rowBottom?.dataset.multiply === 'true',
        stageBg: stage ? getComputedStyle(stage).backgroundColor : '',
        vertical: !!document.getElementById('bbal-root')?.classList.contains('vt-shell--vertical'),
        topInteractive: topHud ? topHud.querySelectorAll('button,input,select,a').length : -1,
        lettersPrism: rowsPrism,
      };
      document.querySelector('[data-test="bbal-method-prism"]')?.click();
      return result;
    });
    check('A1.6 Cân bằng cầu: FAR 4 m, 3 phương pháp đổi đúng (Lăng kính/Luân phiên/Anaglyph 2 hàng Đỏ–Lục lam multiply), HUD trên 0 control',
      Math.abs(a16BbalOpen.far - 4) < 1e-6 && a16BbalOpen.rowsPrism === 1 &&
      a16BbalOpen.rowsAlt === 1 && a16BbalOpen.methodAlt === 'alternate' &&
      a16BbalOpen.methodAna === 'anaglyph' && a16BbalOpen.anaRows === 2 &&
      a16BbalOpen.topEye === 'OS' && a16BbalOpen.bottomEye === 'OD' &&
      a16BbalOpen.topMultiply && a16BbalOpen.bottomMultiply &&
      a16BbalOpen.topColor && a16BbalOpen.bottomColor && a16BbalOpen.topColor !== a16BbalOpen.bottomColor &&
      a16BbalOpen.stageBg === 'rgb(255, 255, 255)' && a16BbalOpen.vertical &&
      a16BbalOpen.topInteractive === 0,
      `far=${a16BbalOpen.far}, rows=${a16BbalOpen.rowsPrism}/${a16BbalOpen.rowsAlt}/${a16BbalOpen.anaRows}, ` +
      `method=${a16BbalOpen.methodAlt}/${a16BbalOpen.methodAna}, colors=${a16BbalOpen.topColor}/${a16BbalOpen.bottomColor}, ` +
      `eyes=${a16BbalOpen.topEye}/${a16BbalOpen.bottomEye}, bg=${a16BbalOpen.stageBg}`);

    // Remote thật (mở trang phone mới bằng link kiosk hiện hành) điều khiển Cân bằng cầu rồi Lưu.
    const a16RemoteLink = await page.evaluate(() => window.__remoteHost?.getDebugInfo?.()?.links?.firestore || null);
    const a16RemotePhone = await context.newPage();
    let a16RemoteState = null;
    try {
      await a16RemotePhone.setViewportSize({ width: 390, height: 844 });
      await a16RemotePhone.goto(a16RemoteLink, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await waitForUi(a16RemotePhone, 'A1 Remote Cân bằng cầu: phone nhận mirror',
        () => window.__remoteClient?.protocol === 'v3' &&
          window.__remoteClient?.mirror?.testId === 'binocular-balance' &&
          !!document.querySelector('[data-test="generic-view"]'), null, 12000);
      await page.evaluate(() => {
        window.__currentExam = { patientId: 'SMOKE_LOCAL', patientName: 'Smoke', results: [], therapy_records: [] };
        window.__a16Caps = [];
      });
      await a16RemotePhone.click('[data-test="generic-action-set_method_anaglyph"]');
      await waitForUi(page, 'A1 Remote Cân bằng cầu: ACTION đổi sang Anaglyph trên Host',
        () => window.__getTestModule('binocular-balance')?._method === 'anaglyph', null, 8000);
      await a16RemotePhone.click('[data-test="generic-choice-od"]');
      await waitForUi(page, 'A1 Remote Cân bằng cầu: chọn OD rõ hơn trên Host',
        () => window.__getTestModule('binocular-balance')?._response === 'od', null, 8000);
      await a16RemotePhone.click('[data-test="generic-action-od_plus"]');
      await waitForUi(page, 'A1 Remote Cân bằng cầu: bù cầu OD +0.25 D trên Host',
        () => Math.abs(Number(window.__getTestModule('binocular-balance')?._deltaOd) - 0.25) < 1e-9, null, 8000);
      await waitPhoneMirror(a16RemotePhone, 'A1 Remote Cân bằng cầu: phone cập nhật mirror Anaglyph/OD',
        () => /Anaglyph/.test(document.getElementById('generic-view')?.innerText || '') &&
          /OD \+0\.25/.test(document.getElementById('generic-view')?.innerText || ''), 6000);
      await a16RemotePhone.click('[data-test="generic-save"]');
      await waitForUi(page, 'A1 Remote Cân bằng cầu: SAVE ghi EMR thật 1 lần',
        () => window.__getTestModule('binocular-balance')?._saved === true &&
          (window.__a16Caps || []).filter((c) => c.testId === 'binocular-balance').length === 1, null, 5000);
      a16RemoteState = await page.evaluate(() => {
        const cap = (window.__a16Caps || []).find((c) => c.testId === 'binocular-balance') || null;
        const mod = window.__getTestModule('binocular-balance');
        return {
          method: mod?._method,
          response: mod?._response,
          deltaOd: Number(mod?._deltaOd),
          saved: mod?._saved,
          saveState: document.getElementById('bbal-save-btn')?.dataset.saveState || '',
          count: (window.__a16Caps || []).filter((c) => c.testId === 'binocular-balance').length,
          testType: cap?.test_type || '',
          methodLabel: cap?.clinical_metrics?.['Phương pháp'] || '',
          result: cap?.clinical_metrics?.['Kết quả'] || '',
          od: cap?.clinical_metrics?.['Chỉnh cầu OD (D)'] || '',
          os: cap?.clinical_metrics?.['Chỉnh cầu OS (D)'] || '',
          hint: cap?.clinical_metrics?.['Gợi ý lâm sàng'] || '',
        };
      });
    } finally {
      await a16RemotePhone.close();
    }
    check('A1.6 Cân bằng cầu + Remote: ACTION đổi Anaglyph/chọn OD rõ/bù OD +0.25 D + SAVE thật → EMR đúng, nút "Đã lưu ✓"',
      !!a16RemoteLink && !!a16RemoteState &&
      a16RemoteState.method === 'anaglyph' && a16RemoteState.response === 'od' &&
      Math.abs(a16RemoteState.deltaOd - 0.25) < 1e-9 && a16RemoteState.saved &&
      a16RemoteState.saveState === 'saved' && a16RemoteState.count === 1 &&
      a16RemoteState.testType === 'Binocular Spherical Balance' &&
      /Anaglyph/.test(a16RemoteState.methodLabel) &&
      /Mắt phải \(OD\) rõ hơn/.test(a16RemoteState.result) &&
      /\+0\.25 D/.test(a16RemoteState.od) && a16RemoteState.os === '+0.00 D' &&
      /OD rõ hơn.*\+0\.25 D/.test(a16RemoteState.hint),
      `link=${!!a16RemoteLink}, method=${a16RemoteState?.methodLabel}, result=${a16RemoteState?.result}, ` +
      `od/os=${a16RemoteState?.od}/${a16RemoteState?.os}, saved=${a16RemoteState?.saved}/${a16RemoteState?.saveState}/${a16RemoteState?.count}, ` +
      `hint="${a16RemoteState?.hint}"`);

    // --- 390×844: cả 3 bài Khuôn A dọc không tràn ngang, HUD trên 0 control, nút ≥ 44 px ---
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const a16Mobile = [];
    for (const tid of ['jcc-simulation', 'near-fcc-grid', 'binocular-balance']) {
      await openTest(tid);
      await page.waitForTimeout(300);
      a16Mobile.push(await page.evaluate((id) => {
        const board = document.getElementById('display-board');
        const root = board?.querySelector('.vt-shell');
        const top = board?.querySelector('.vt-hud--top');
        const docEl = document.documentElement;
        const btns = [...(board?.querySelectorAll('button') || [])]
          .filter((b) => b.offsetParent !== null)
          .map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height));
        const docLink = board?.querySelector('a[href*="/docs/"]');
        const docRect = docLink ? docLink.getBoundingClientRect() : null;
        return {
          id,
          rootVertical: !!root?.classList.contains('vt-shell--vertical'),
          overflowX: Math.max(docEl.scrollWidth - docEl.clientWidth,
            root ? root.scrollWidth - root.clientWidth : 0),
          topInteractive: top ? top.querySelectorAll('button,input,select,textarea,a').length : -1,
          minBtn: btns.length ? Math.min(...btns) : 0,
          docsVisible: !!docLink && docRect.width > 0 && docRect.height > 0 &&
            docLink.getAttribute('target') === '_blank',
        };
      }, tid));
      await page.screenshot({ path: path.join(ARTIFACTS, `a16-${tid}-390.png`) });
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    check('A1.6 390×844: JCC / FCC / Cân bằng cầu Khuôn A dọc, overflowX ≤ 2, HUD trên 0 control, nút ≥ 44 px, có link docs',
      a16Mobile.length === 3 && a16Mobile.every((m) =>
        m.rootVertical && m.overflowX <= 2 && m.topInteractive === 0 &&
        m.minBtn >= 44 && m.docsVisible),
      a16Mobile.map((m) => `${m.id}:vert=${m.rootVertical}/ov=${m.overflowX}/topCtl=${m.topInteractive}/min=${m.minBtn.toFixed(0)}/docs=${m.docsVisible}`).join(' | '));

    await page.evaluate(() => {
      localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
      if (window.SettingsStore) window.SettingsStore.set('vision-therapy-cc-pxpermm', '3.78');
      window.__calibrator.reloadFromStorage();
      window.__currentExam = null;
    });

    // Trả lại trạng thái nền cho artifact ui-smoke cuối.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => {
      document.getElementById('sidebar').classList.add('sidebar-hidden');
      document.querySelectorAll('.cc-modal-overlay').forEach((el) => el.remove());
      window.__getTestModule('far-vision-auto-distance-va').render(0);
    });
    await page.waitForTimeout(400);

    // ================================================================
    // B3 — PWA NetworkMonitor + vòng đời cập nhật Service Worker
    // ================================================================
    const pwaBoot = await page.evaluate(() => {
      const nm = window.NetworkMonitor;
      return {
        api: !!nm && ['isOnline', 'checkNow', 'onChange', 'reportFirestoreFailure', 'setLanStatus']
          .every((fn) => typeof nm[fn] === 'function'),
        online: nm ? nm.isOnline() : null,
        updateCalls: Number(window.__pwaUpdateCalls || 0),
        ready: window.__pwaReady === true,
        stubbed: window.__testSwStubbed === true,
      };
    });
    // __pwaReady chỉ có nghĩa khi có SW thật (cần readyReg.active). Chạy dev
    // bằng TEST_CACHE_BUST stub navigator.serviceWorker (active=null) thì app
    // đúng khi KHÔNG set cờ này — bỏ assert ready, giữ api/online/updateCalls.
    check('B3 PWA: NetworkMonitor đủ API + reg.update() lúc boot + window.__pwaReady',
      pwaBoot.api && pwaBoot.online === true && pwaBoot.updateCalls >= 1 &&
      (pwaBoot.stubbed || pwaBoot.ready),
      `api=${pwaBoot.api}, online=${pwaBoot.online}, updateCalls=${pwaBoot.updateCalls}, ` +
      `pwaReady=${pwaBoot.ready}${pwaBoot.stubbed ? ' (stub SW: bỏ assert ready — chỉ có nghĩa khi có SW thật)' : ''}`);

    // (b) network:online và (d) exam:session-ended đều phải gọi reg.update().
    const updateBefore = await page.evaluate(() => Number(window.__pwaUpdateCalls || 0));
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('network:online'));
      document.dispatchEvent(new CustomEvent('exam:session-ended'));
    });
    // [FLAKE-1] Chờ reg.update() được gọi 2 lần thay vì ngủ 1500ms.
    await waitForUi(page, 'B3 PWA: reg.update() chạy sau network:online + exam:session-ended',
      (before) => Number(window.__pwaUpdateCalls || 0) >= before + 2, updateBefore, 8000);
    const updateAfter = await page.evaluate(() => Number(window.__pwaUpdateCalls || 0));
    check('B3 PWA: reg.update() khi network:online và exam:session-ended',
      updateAfter >= updateBefore + 2,
      `before=${updateBefore}, after=${updateAfter}`);

    // controllerchange không được reload vô điều kiện (chưa có cờ cấp phép).
    const noReloadMarker = 'vt-pwa-no-reload-' + Date.now();
    let markerAfter = null;
    try {
      await page.evaluate((marker) => {
        window.__vtPwaNoReloadMarker = marker;
        navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
      }, noReloadMarker);
      await page.waitForTimeout(700);
      markerAfter = await page.evaluate(() => window.__vtPwaNoReloadMarker || null);
    } catch (e) {
      markerAfter = null;
    }
    check('B3 PWA: controllerchange không reload vô điều kiện khi chưa được cấp phép',
      markerAfter === noReloadMarker,
      `marker=${markerAfter ? 'giữ nguyên' : 'mất (đã reload)'}`);

    // Pill 4 trạng thái + probe timeout: context riêng chặn SW để route
    // /version.json có hiệu lực (request đi thẳng mạng, không qua cache SW).
    const netCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    });
    try {
      await netCtx.route('**/firestore.googleapis.com/**', r => r.abort());
      await netCtx.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
      await netCtx.route('**/securetoken.googleapis.com/**', r => r.abort());
      const netPage = await netCtx.newPage();
      await netPage.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await netPage.waitForFunction(() => !!(window.NetworkMonitor && window.showGlobalToast), null, { timeout: 15000 });
      await netPage.waitForTimeout(700);

      const pillOnline = await netPage.evaluate(() => ({
        online: window.NetworkMonitor.isOnline(),
        pill: !!document.getElementById('pwa-network-pill'),
      }));
      check('B3 pill: online bình thường (pending 0/failed 0) → ẩn hoàn toàn',
        pillOnline.online === true && pillOnline.pill === false,
        `online=${pillOnline.online}, pillInDom=${pillOnline.pill}`);

      const pillPending = await netPage.evaluate(async () => {
        window.dispatchEvent(new CustomEvent('sync:status-changed', {
          detail: { pendingCount: 2, failedCount: 0, syncing: false },
        }));
        await new Promise((r) => setTimeout(r, 260)); // chờ transition màu CSS
        const el = document.getElementById('pwa-network-pill');
        return el ? {
          text: el.textContent.trim(),
          state: el.dataset.state,
          actionable: el.classList.contains('is-actionable'),
          bg: getComputedStyle(el).backgroundColor,
        } : null;
      });
      check('B3 pill: online + pending 2 → "⚠ Chờ đồng bộ: 2", nền đỏ/cam, bấm được',
        !!pillPending && pillPending.text === '⚠ Chờ đồng bộ: 2' &&
        pillPending.state === 'pending' && pillPending.actionable &&
        /rgba?\(194, 65, 12/.test(pillPending.bg),
        pillPending ? `text="${pillPending.text}", state=${pillPending.state}, bg=${pillPending.bg}` : 'không có pill');

      const syncDialog = await netPage.evaluate(async () => {
        document.getElementById('pwa-network-pill').click();
        await new Promise((r) => setTimeout(r, 180));
        const d = document.getElementById('pwa-network-dialog');
        if (!d) return null;
        return {
          summary: d.querySelector('[data-test="network-dialog-summary"]')?.textContent || '',
          list: d.querySelector('[data-test="network-pending-list"]')?.textContent || '',
          hasSyncBtn: !!d.querySelector('[data-test="network-sync-now"]'),
        };
      });
      const syncToast = await netPage.evaluate(async () => {
        const btn = document.querySelector('#pwa-network-dialog [data-test="network-sync-now"]');
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 300));
        const toast = document.querySelector('#global-toast-container .toast-notification');
        return toast ? toast.textContent.trim() : '';
      });
      check('B3 pill: hộp thoại trạng thái trống đúng sự thật, không bịa danh sách; nút Đồng bộ ngay báo chưa có queue',
        !!syncDialog && syncDialog.hasSyncBtn &&
        /Chưa đọc được danh sách|Chưa có bản ghi/.test(syncDialog.list) &&
        !/ETDRS|Snellen|Ishihara|M1|Bệnh nhân/.test(syncDialog.list) &&
        /Chưa có bản ghi chờ đồng bộ/.test(syncToast),
        syncDialog ? `list="${syncDialog.list.trim().slice(0, 90)}", toast="${syncToast.slice(0, 60)}"` : 'không mở được hộp thoại');
      await netPage.evaluate(() => {
        document.querySelector('#pwa-network-dialog [data-test="network-dialog-close"]')?.click();
      });

      const pillSyncing = await netPage.evaluate(async () => {
        window.dispatchEvent(new CustomEvent('sync:status-changed', {
          detail: { pendingCount: 3, failedCount: 0, syncing: true, syncingDone: 1, syncingTotal: 3 },
        }));
        await new Promise((r) => setTimeout(r, 260)); // chờ transition màu CSS
        const el = document.getElementById('pwa-network-pill');
        return el ? { text: el.textContent.trim(), state: el.dataset.state, bg: getComputedStyle(el).backgroundColor } : null;
      });
      check('B3 pill: online + đang đồng bộ → "↻ Đang đồng bộ (1/3)…", nền xanh dương',
        !!pillSyncing && pillSyncing.text === '↻ Đang đồng bộ (1/3)…' && pillSyncing.state === 'syncing' &&
        /rgba?\(29, 78, 216/.test(pillSyncing.bg),
        pillSyncing ? `text="${pillSyncing.text}", state=${pillSyncing.state}, bg=${pillSyncing.bg}` : 'không có pill');

      await netPage.evaluate(() => {
        window.dispatchEvent(new CustomEvent('sync:status-changed', {
          detail: { pendingCount: 0, failedCount: 0, syncing: false },
        }));
      });
      await netPage.waitForTimeout(120);
      const pillHiddenAfterSync = await netPage.evaluate(() => !document.getElementById('pwa-network-pill'));
      check('B3 pill: đồng bộ xong (pending 0/failed 0) → tự ẩn',
        pillHiddenAfterSync === true, `hidden=${pillHiddenAfterSync}`);

      await netCtx.setOffline(true);
      await netPage.waitForFunction(() => navigator.onLine === false, null, { timeout: 5000 });
      await netPage.waitForTimeout(350);
      const pillOffline = await netPage.evaluate(() => {
        const el = document.getElementById('pwa-network-pill');
        return el ? { text: el.textContent.trim(), state: el.dataset.state, bg: getComputedStyle(el).backgroundColor } : null;
      });
      check('B3 pill: mất mạng → "● Ngoại tuyến", nền hổ phách tối',
        !!pillOffline && pillOffline.text === '● Ngoại tuyến' && pillOffline.state === 'offline' &&
        /rgba?\(120, 53, 15/.test(pillOffline.bg),
        pillOffline ? `text="${pillOffline.text}", state=${pillOffline.state}, bg=${pillOffline.bg}` : 'không có pill');

      const pillOfflinePending = await netPage.evaluate(() => {
        window.dispatchEvent(new CustomEvent('sync:status-changed', {
          detail: { pendingCount: 2, failedCount: 0, syncing: false },
        }));
        const el = document.getElementById('pwa-network-pill');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          state: el.dataset.state,
          left: r.left,
          right: r.right,
          width: r.width,
          height: r.height,
        };
      });
      check('B3 pill: offline + pending 2 → "● Ngoại tuyến · Chờ đồng bộ: 2", vừa 390×844',
        !!pillOfflinePending &&
        pillOfflinePending.text === '● Ngoại tuyến · Chờ đồng bộ: 2' &&
        pillOfflinePending.state === 'offline' &&
        pillOfflinePending.left >= 0 && pillOfflinePending.right <= 390.5 &&
        pillOfflinePending.width > 0 && pillOfflinePending.height > 0,
        pillOfflinePending
          ? `text="${pillOfflinePending.text}", rect=${Math.round(pillOfflinePending.left)}..${Math.round(pillOfflinePending.right)}/${Math.round(pillOfflinePending.width)}px`
          : 'không có pill');

      await netPage.evaluate(() => {
        window.dispatchEvent(new CustomEvent('sync:status-changed', {
          detail: { pendingCount: 0, failedCount: 0, syncing: false },
        }));
      });
      await netCtx.setOffline(false);
      await netPage.waitForFunction(() => window.NetworkMonitor.isOnline() === true, null, { timeout: 8000 });
      await netPage.waitForTimeout(250);
      const pillBackOnline = await netPage.evaluate(() => !document.getElementById('pwa-network-pill'));
      check('B3 pill: offline → online tự probe lại và ẩn pill',
        pillBackOnline === true, `hidden=${pillBackOnline}`);

      // Probe timeout 3.5s: /version.json bị giữ 6s → phải bỏ cuộc ~3.5s.
      await netCtx.route('**/version.json*', async (route) => {
        await new Promise((r) => setTimeout(r, 6000));
        try {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"smoke"}' });
        } catch (e) { /* request đã abort */ }
      });
      const probeTimeout = await netPage.evaluate(async () => {
        const started = performance.now();
        const online = await window.NetworkMonitor.checkNow();
        const el = document.getElementById('pwa-network-pill');
        return {
          online,
          ms: performance.now() - started,
          pill: el ? { text: el.textContent.trim(), state: el.dataset.state } : null,
        };
      });
      await netCtx.unroute('**/version.json*');
      const probeRecovered = await netPage.evaluate(async () => {
        const online = await window.NetworkMonitor.checkNow();
        await new Promise((r) => setTimeout(r, 150));
        return { online, hidden: !document.getElementById('pwa-network-pill') };
      });
      check('B3 probe: timeout 3.5s → báo offline, không treo; hết timeout tự hồi phục online',
        probeTimeout.online === false &&
        probeTimeout.ms >= 3300 && probeTimeout.ms <= 5200 &&
        probeTimeout.pill && probeTimeout.pill.state === 'offline' &&
        probeRecovered.online === true && probeRecovered.hidden === true,
        `timeout=${Math.round(probeTimeout.ms)}ms, online=${probeTimeout.online}, ` +
        `pill=${probeTimeout.pill ? probeTimeout.pill.state : 'none'}, recovered=${probeRecovered.online}/${probeRecovered.hidden}`);

      const lanApi = await netPage.evaluate(() => {
        const before = window.NetworkMonitor.isOnline();
        window.NetworkMonitor.setLanStatus(false);
        const lanOff = window.NetworkMonitor.isOnline();
        window.NetworkMonitor.setLanStatus(true);
        const lanOn = window.NetworkMonitor.isOnline();
        return { before, lanOff, lanOn };
      });
      check('B3 API: setLanStatus độc lập WAN (mất LAN không đổi isOnline)',
        lanApi.before === true && lanApi.lanOff === true && lanApi.lanOn === true,
        `before=${lanApi.before}, lanOff=${lanApi.lanOff}, lanOn=${lanApi.lanOn}`);
    } finally {
      await netCtx.close();
    }

    // ================================================================
    // B4 — IndexedDB Outbox: offline → online, chống trùng, đóng phiên
    // Context riêng (IndexedDB sạch) + stub Firestore trong bộ nhớ để kiểm
    // chứng đúng payload/thứ tự mà KHÔNG ghi dữ liệu thật.
    // ================================================================
    const syncCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    });
    try {
      await syncCtx.route('**/firestore.googleapis.com/**', r => r.abort());
      await syncCtx.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
      await syncCtx.route('**/securetoken.googleapis.com/**', r => r.abort());
      const syncPage = await syncCtx.newPage();
      await syncPage.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await syncPage.waitForFunction(
        () => !!(window.OfflineSyncQueue && window.NetworkMonitor && window.showGlobalToast && window.examSessionManager),
        null, { timeout: 15000 });
      await syncPage.waitForTimeout(600);
      await dismissCalibrationGate(syncPage);
      await syncPage.waitForTimeout(300);
      await dismissCalibrationGate(syncPage);

      // Stub Firestore (patients/sessions) + Auth cho flush.
      await syncPage.evaluate(() => {
        window.__syncMock = { patients: {}, sessions: {}, order: [], denyAll: false, denyOverwrite: false };
        window.__syncMock.expectedTs = null;
        window.__origDbB4 = window.db;
        window.__tsToMs = (v) => {
          if (v && typeof v.toMillis === 'function') return v.toMillis();
          if (v && typeof v.__ms === 'number') return v.__ms;
          if (v && typeof v.seconds === 'number') return v.seconds * 1000;
          return v;
        };
        window.__ensureFirebaseAuth = () => Promise.resolve('b4-uid');
        window.db = {
          collection: () => ({
            doc: (pid) => ({
              get: () => Promise.resolve({ exists: !!window.__syncMock.patients[pid] }),
              set: (p) => {
                window.__syncMock.patients[pid] = { phone: p.phone, patientName: p.patientName, yob: p.yob };
                window.__syncMock.order.push({ kind: 'patient', id: pid });
                return Promise.resolve();
              },
              collection: () => ({
                doc: (docId) => ({
                  get: () => Promise.resolve({ exists: !!window.__syncMock.sessions[pid + '/' + docId] }),
                  set: (p) => {
                    const key = pid + '/' + docId;
                    if (window.__syncMock.denyAll) {
                      const err = new Error('Missing or insufficient permissions.');
                      err.code = 'permission-denied';
                      return Promise.reject(err);
                    }
                    if (window.__syncMock.sessions[key] && window.__syncMock.denyOverwrite) {
                      const err = new Error('Missing or insufficient permissions.');
                      err.code = 'permission-denied';
                      return Promise.reject(err);
                    }
                    if (!window.__syncMock.sessions[key]) {
                      window.__syncMock.order.push({ kind: 'session', id: docId });
                    }
                    window.__syncMock.sessions[key] = {
                      test_id: p.test_id,
                      gameName: p.gameName,
                      timestampMs: window.__tsToMs(p.timestamp),
                      updatedAtIsServer: p.updatedAt === 'srv-ts' || (p.updatedAt && typeof p.updatedAt === 'object'),
                    };
                    return Promise.resolve();
                  },
                }),
              }),
            }),
          }),
        };
      });

      // --- Offline ---
      await syncCtx.setOffline(true);
      await syncPage.waitForFunction(() => window.NetworkMonitor.isOnline() === false, null, { timeout: 8000 });
      await syncPage.waitForTimeout(250);

      const openOfflineExam = await syncPage.evaluate(async () => {
        document.getElementById('start-exam-btn').click();
        await new Promise((r) => setTimeout(r, 200));
        document.getElementById('patient-name').value = 'Bệnh Nhân Kiểm Thử B4';
        document.getElementById('input_phone').value = '0900000001';
        document.getElementById('patient-yob').value = '1990';
        const startedAt = performance.now();
        document.getElementById('start-exam-form').requestSubmit();
        const started = await new Promise((resolve) => {
          const tick = () => {
            if (window.__currentExam && window.__currentExam.patientId) return resolve(true);
            if (performance.now() - startedAt > 6000) return resolve(false);
            setTimeout(tick, 50);
          };
          tick();
        });
        return {
          started,
          ms: Math.round(performance.now() - startedAt),
          patientId: window.__currentExam ? window.__currentExam.patientId : null,
        };
      });
      check('B4 offline: mở phiên khám khi mất mạng không treo (mở < 6s), có patientId',
        openOfflineExam.started === true && openOfflineExam.ms < 6000 && !!openOfflineExam.patientId,
        `started=${openOfflineExam.started}, ${openOfflineExam.ms}ms, pid=${openOfflineExam.patientId}`);

      // --- patient_upsert dedupe ---
      const dedupeState = await syncPage.evaluate(async () => {
        const pid = window.__currentExam.patientId;
        const profile = { phone: '0900000001', patientName: 'Bệnh Nhân Kiểm Thử B4', yob: '1990' };
        await window.OfflineSyncQueue.enqueuePatient(pid, profile);
        await window.OfflineSyncQueue.enqueuePatient(pid, profile);
        const items = await window.OfflineSyncQueue.getPendingItems();
        return {
          patientItems: items.filter((i) => i.kind === 'patient_upsert').length,
          total: items.length,
        };
      });
      check('B4 patient_upsert dedupe: gọi 3 lần cùng bệnh nhân vẫn chỉ giữ 1 lệnh tạo hồ sơ',
        dedupeState.patientItems === 1,
        `patient_upsert=${dedupeState.patientItems}, tổng item=${dedupeState.total}`);

      // --- 2 lần đo cùng id + cùng ms → 2 docId khác nhau, giờ đo gốc ---
      const recordState = await syncPage.evaluate(async () => {
        const ts = Date.now();
        window.__syncMock.expectedTs = ts;
        const rec = (v) => ({
          id: 'DUP-1',
          timestamp: ts,
          gameName: 'ETDRS Distance VA',
          test_id: 'far-vision-etdrs',
          durationSeconds: 10 + v,
          metrics: { customData: { 'OD (Mắt phải)': v } },
          opticalSettings: 'N/A',
        });
        window.examSessionManager.addTherapyRecord(rec(0.1));
        window.examSessionManager.addTherapyRecord(rec(0.2));

        const raw = await new Promise((resolve, reject) => {
          const req = indexedDB.open('vt_sync_db_v1', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('outbox', 'readonly');
            const all = tx.objectStore('outbox').getAll();
            all.onsuccess = () => resolve(all.result || []);
            all.onerror = () => reject(all.error);
          };
          req.onerror = () => reject(req.error);
        });
        const sessions = raw.filter((i) => i.kind === 'session_create');
        const patients = raw.filter((i) => i.kind === 'patient_upsert');
        const firstPriority = raw.length ? Math.min.apply(null, raw.map((i) => i.priority)) : null;
        return {
          sessionCount: sessions.length,
          docIds: sessions.map((s) => s.docId),
          distinctDocIds: new Set(sessions.map((s) => s.docId)).size,
          patientPriority: patients.map((p) => p.priority),
          sessionPriority: sessions.map((s) => s.priority),
          opIds: sessions.map((s) => s.opId),
          statuses: sessions.map((s) => s.status),
          attempts: sessions.map((s) => s.attempts),
          clientTs: sessions.map((s) => s.clientTimestampMs),
          payloadTs: sessions.map((s) => s.payload && s.payload.timestamp),
          payloadGame: sessions.map((s) => s.payload && s.payload.gameName),
          firstPriority: firstPriority,
        };
      });
      check('B4 outbox: 2 lần đo cùng id/cùng ms → 2 docId khác nhau, priority patient=1/session=2, status pending',
        recordState.sessionCount === 2 && recordState.distinctDocIds === 2 &&
        recordState.patientPriority.every((p) => p === 1) &&
        recordState.sessionPriority.every((p) => p === 2) &&
        recordState.statuses.every((s) => s === 'pending') &&
        recordState.attempts.every((a) => a === 0) &&
        new Set(recordState.opIds).size === 2,
        `sessions=${recordState.sessionCount}, distinctDocId=${recordState.distinctDocIds}, priority=${recordState.patientPriority.join('/')}-${recordState.sessionPriority.join('/')}, status=${recordState.statuses.join('/')}`);
      check('B4 outbox: clientTimestampMs + payload.timestamp giữ đúng giờ đo (ms), không phải giờ đồng bộ',
        recordState.clientTs.every((t) => t === recordState.clientTs[0]) &&
        recordState.payloadTs.every((t) => t === recordState.clientTs[0]),
        `ts=${JSON.stringify(recordState.clientTs)}, payloadTs=${JSON.stringify(recordState.payloadTs)}`);

      // --- Offline: flush phải không gửi/không xóa ---
      const offlineFlush = await syncPage.evaluate(async () => {
        const before = (await window.OfflineSyncQueue.getPendingItems()).length;
        await window.OfflineSyncQueue.flush();
        const after = (await window.OfflineSyncQueue.getPendingItems()).length;
        return { before, after, pushedSessions: Object.keys(window.__syncMock.sessions).length };
      });
      check('B4 offline: flush() không gửi lên Firestore và không xóa item khỏi outbox',
        offlineFlush.before === offlineFlush.after && offlineFlush.after >= 3 && offlineFlush.pushedSessions === 0,
        `before=${offlineFlush.before}, after=${offlineFlush.after}, đãGửi=${offlineFlush.pushedSessions}`);

      // --- Đóng phiên khi offline: không modal chặn ---
      const closeOffline = await syncPage.evaluate(async () => {
        const logs = [];
        const orig = window.showGlobalToast;
        window.showGlobalToast = (m, t, o) => {
          logs.push(String(m));
          return orig ? orig.call(window, m, t, o) : undefined;
        };
        document.getElementById('end-exam-btn').click();
        await new Promise((r) => setTimeout(r, 150));
        document.getElementById('view-results-btn').click();
        await new Promise((r) => setTimeout(r, 200));
        document.getElementById('reset-session-btn').click();
        await new Promise((r) => setTimeout(r, 350));
        const blocking = !!document.querySelector('.global-dialog-overlay');
        window.showGlobalToast = orig;
        return {
          examClosed: window.__currentExam === null,
          blocking,
          toast: logs.find((m) => /Đã lưu trên máy/.test(m)) || '',
        };
      });
      check('B4 offline: đóng phiên KHÔNG bị hộp thoại cảnh báo chặn, toast "Đã lưu trên máy (chờ đồng bộ: N)"',
        closeOffline.examClosed === true && closeOffline.blocking === false &&
        /Đã lưu trên máy \(chờ đồng bộ: \d+\)/.test(closeOffline.toast),
        `closed=${closeOffline.examClosed}, modalChặn=${closeOffline.blocking}, toast="${closeOffline.toast}"`);

      // --- Online lại: flush hết theo priority, không trùng ---
      await syncCtx.setOffline(false);
      await syncPage.waitForFunction(() => window.NetworkMonitor.isOnline() === true, null, { timeout: 12000 });
      const flushState = await syncPage.evaluate(async () => {
        const deadline = Date.now() + 15000;
        let stats = await window.OfflineSyncQueue.getStats();
        while (Date.now() < deadline && (stats.pendingCount > 0 || stats.failedCount > 0)) {
          await window.OfflineSyncQueue.flush();
          await new Promise((r) => setTimeout(r, 200));
          stats = await window.OfflineSyncQueue.getStats();
        }
        const mock = window.__syncMock;
        const sessions = Object.keys(mock.sessions);
        const tsList = sessions.map((k) => mock.sessions[k].timestampMs);
        const sessionPositions = mock.order
          .map((o, i) => (o.kind === 'session' ? i : -1)).filter((i) => i >= 0);
        const patientPositions = mock.order
          .map((o, i) => (o.kind === 'patient' ? i : -1)).filter((i) => i >= 0);
        return {
          pending: stats.pendingCount,
          failed: stats.failedCount,
          patientCount: Object.keys(mock.patients).length,
          sessionCount: sessions.length,
          distinctKeys: new Set(sessions).size,
          tsList,
          expectedTs: mock.expectedTs,
          patientFirst: patientPositions.length > 0 && sessionPositions.length > 0 &&
            Math.min.apply(null, patientPositions) < Math.min.apply(null, sessionPositions),
          remainingItems: (await window.OfflineSyncQueue.getPendingItems()).length,
        };
      });
      check('B4 online lại: flush xả hết outbox (pending 0), patient đẩy TRƯỚC session',
        flushState.pending === 0 && flushState.failed === 0 && flushState.remainingItems === 0 &&
        flushState.patientCount === 1 && flushState.patientFirst === true,
        `pending=${flushState.pending}, patient=${flushState.patientCount}, patientFirst=${flushState.patientFirst}, cònLại=${flushState.remainingItems}`);
      check('B4 online lại: đủ 2 session, không trùng; timestamp = giờ đo lúc offline',
        flushState.sessionCount === 2 && flushState.distinctKeys === 2 &&
        flushState.tsList.every((t) => t === flushState.expectedTs),
        `sessions=${flushState.sessionCount}, distinct=${flushState.distinctKeys}, ts=${JSON.stringify(flushState.tsList)}, expected=${flushState.expectedTs}`);

      const flushTwice = await syncPage.evaluate(async () => {
        await window.OfflineSyncQueue.flush();
        await window.OfflineSyncQueue.flush();
        const mock = window.__syncMock;
        return {
          sessionCount: Object.keys(mock.sessions).length,
          patientCount: Object.keys(mock.patients).length,
        };
      });
      check('B4 chống trùng: flush thêm 2 lần không sinh bản ghi mới',
        flushTwice.sessionCount === 2 && flushTwice.patientCount === 1,
        `sessions=${flushTwice.sessionCount}, patients=${flushTwice.patientCount}`);

      // --- permission-denied + doc đã có trên server = đã đồng bộ ---
      const permExisting = await syncPage.evaluate(async () => {
        const pid = Object.keys(window.__syncMock.patients)[0];
        const item = await window.OfflineSyncQueue.enqueueSession(pid, {
          id: 'PERM-OK',
          timestamp: Date.now(),
          gameName: 'Combo Đánh Giá Nhược Thị',
          test_id: 'combo-amblyopia-assessment',
          durationSeconds: 5,
          metrics: {},
          opticalSettings: 'N/A',
        });
        window.__syncMock.sessions[pid + '/' + item.docId] = {
          test_id: item.payload.test_id,
          gameName: item.payload.gameName,
          timestampMs: item.clientTimestampMs,
          updatedAtIsServer: true,
        };
        window.__syncMock.denyOverwrite = true;
        await window.OfflineSyncQueue.flush();
        window.__syncMock.denyOverwrite = false;
        const stats = await window.OfflineSyncQueue.getStats();
        const stillQueued = (await window.OfflineSyncQueue.getPendingItems()).some((i) => i.opId === item.opId);
        return { stillQueued, pending: stats.pendingCount, failed: stats.failedCount };
      });
      check('B4 permission-denied + doc đã có trên server → coi là đã đồng bộ, xóa khỏi outbox (không trùng)',
        permExisting.stillQueued === false && permExisting.failed === 0 && permExisting.pending === 0,
        `cònTrongQueue=${permExisting.stillQueued}, pending=${permExisting.pending}, failed=${permExisting.failed}`);

      // --- permission-denied thật (không có doc) → failed_perm + pill ---
      const permFail = await syncPage.evaluate(async () => {
        const pid = Object.keys(window.__syncMock.patients)[0];
        window.__syncMock.denyAll = true;
        const item = await window.OfflineSyncQueue.enqueueSession(pid, {
          id: 'PERM-FAIL',
          timestamp: Date.now(),
          gameName: 'Kết quả kiểm thử lỗi quyền',
          test_id: 'test-perm-fail',
          durationSeconds: 3,
          metrics: {},
          opticalSettings: 'N/A',
        });
        await window.OfflineSyncQueue.flush();
        await new Promise((r) => setTimeout(r, 300));
        const stats = await window.OfflineSyncQueue.getStats();
        const queued = (await window.OfflineSyncQueue.getPendingItems()).find((i) => i.opId === item.opId);
        const pill = document.getElementById('pwa-network-pill');
        return {
          status: queued ? queued.status : null,
          failed: stats.failedCount,
          pillText: pill ? pill.textContent.trim() : '',
          pillState: pill ? pill.dataset.state : '',
        };
      });
      check('B4 failed_perm: item đánh dấu lỗi, pill báo "⚠ 1 bản ghi lỗi đồng bộ" (không lặp vô hạn)',
        permFail.status === 'failed_perm' && permFail.failed === 1 &&
        /⚠ 1 bản ghi lỗi đồng bộ/.test(permFail.pillText),
        `status=${permFail.status}, failed=${permFail.failed}, pill="${permFail.pillText}" (${permFail.pillState})`);

      const permRetry = await syncPage.evaluate(async () => {
        window.__syncMock.denyAll = false;
        document.getElementById('pwa-network-pill')?.click();
        await new Promise((r) => setTimeout(r, 220));
        const btn = document.querySelector('#pwa-network-dialog [data-test="network-sync-now"]');
        const label = btn ? btn.textContent.trim() : '';
        const listText = (document.querySelector('#pwa-network-dialog [data-test="network-pending-list"]') || {}).textContent || '';
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 1200));
        const stats = await window.OfflineSyncQueue.getStats();
        document.querySelector('#pwa-network-dialog [data-test="network-dialog-close"]')?.click();
        return {
          label,
          listText: listText.trim(),
          failed: stats.failedCount,
          pending: stats.pendingCount,
          sessions: Object.keys(window.__syncMock.sessions).length,
        };
      });
      check('B4 failed_perm: hộp thoại liệt kê bản ghi lỗi + nút "Thử lại" đẩy lại thành công',
        permRetry.label === 'Thử lại' && /lỗi đồng bộ/.test(permRetry.listText) &&
        permRetry.failed === 0 && permRetry.pending === 0 && permRetry.sessions === 4,
        `label="${permRetry.label}", list="${permRetry.listText.slice(0, 60)}", failed=${permRetry.failed}, sessions=${permRetry.sessions}`);

      await syncPage.evaluate(() => { window.db = window.__origDbB4; });
    } finally {
      await syncCtx.close();
    }

    // ================================================================
    // B5 — Offline experience: Remote QR, Dashboard, Level Sync
    // Context riêng, chặn Firebase thật; context.setOffline(true) để mô phỏng
    // mất WAN thật (navigator.onLine=false + NetworkMonitor báo offline).
    // ================================================================
    const b5Ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    });
    try {
      await b5Ctx.route('**/firestore.googleapis.com/**', r => r.abort());
      await b5Ctx.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
      await b5Ctx.route('**/securetoken.googleapis.com/**', r => r.abort());
      const b5Page = await b5Ctx.newPage();
      await b5Page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await b5Page.waitForFunction(
        () => !!(window.__remoteHost && window.NetworkMonitor && window.showGlobalToast && window.openDashboard),
        null, { timeout: 15000 });
      await b5Page.waitForTimeout(500);
      await dismissCalibrationGate(b5Page);
      await b5Page.waitForTimeout(250);
      await dismissCalibrationGate(b5Page);

      await b5Ctx.setOffline(true);
      await b5Page.waitForFunction(() => window.NetworkMonitor.isOnline() === false, null, { timeout: 8000 });
      await b5Page.waitForTimeout(200);

      // --- 1. Remote QR offline: báo ngay, không chờ 6s, không tạo room ---
      const remoteOffline = await b5Page.evaluate(async () => {
        const logs = [];
        const orig = window.showGlobalToast;
        window.showGlobalToast = (m, t, o) => {
          logs.push({ message: String(m), type: t });
          return orig ? orig.call(window, m, t, o) : undefined;
        };
        const started = performance.now();
        document.getElementById('remote-qr-btn').click();
        await new Promise((r) => setTimeout(r, 150));
        const ms = performance.now() - started;
        const debug = window.__remoteHost.getDebugInfo ? window.__remoteHost.getDebugInfo() : null;
        window.showGlobalToast = orig;
        return {
          ms,
          logs,
          debug,
          panel: !!document.getElementById('remote-panel-overlay'),
        };
      });
      check('B5 offline: bấm Remote QR → báo ngay cần mạng (<1.5s), KHÔNG tạo room/panel (không treo 6s)',
        remoteOffline.ms < 1500 &&
        remoteOffline.logs.some((l) => /Remote điện thoại qua Internet tạm không khả dụng khi mất mạng/.test(l.message)) &&
        remoteOffline.debug === null && remoteOffline.panel === false,
        `ms=${Math.round(remoteOffline.ms)}, toast=${remoteOffline.logs.length ? remoteOffline.logs[0].type : 'none'}, ` +
        `room=${remoteOffline.debug ? remoteOffline.debug.roomId : 'null'}, panel=${remoteOffline.panel}`);

      // --- 2. Dashboard offline: local + cache Firestore, nhãn rõ ràng ---
      const dashboardOffline = await b5Page.evaluate(async () => {
        const pid = 'SMOKE_B5';
        const now = Date.now();
        localStorage.setItem('currentPatientId', pid);
        localStorage.setItem('emr_patient_sessions', JSON.stringify([{
          patientId: pid,
          therapy_records: [{
            id: 'B5-LOCAL-1',
            timestamp: now,
            gameName: 'M1: Hứng hạt',
            test_id: 'm1',
            durationSeconds: 60,
            metrics: { customData: { hits: 8, misses: 2 } },
          }],
        }]));
        const calls = [];
        const origDb = window.db;
        const cachedSnap = {
          forEach: (cb) => cb({
            data: () => ({
              id: 'B5-CACHE-1',
              gameName: 'M2: Căn chỉnh',
              test_id: 'm2',
              timestamp: { toDate: () => new Date(now - 86400000) },
              durationSeconds: 30,
              metrics: { accuracy: 70 },
            }),
          }),
        };
        window.db = {
          collection: () => ({
            doc: () => ({
              collection: () => ({
                get: (opts) => {
                  const source = (opts && opts.source) || 'default';
                  calls.push(source);
                  if (source === 'cache') return Promise.resolve(cachedSnap);
                  return new Promise(() => {}); // server treo: offline không được chờ
                },
              }),
            }),
          }),
        };
        const started = performance.now();
        await window.openDashboard();
        const ms = performance.now() - started;
        const note = document.getElementById('dashboard-offline-note');
        // Vẽ riêng từng module để xác nhận CẢ local lẫn bản cache đều vào series.
        const select = document.getElementById('dashboard-module-select');
        const options = select ? Array.from(select.options).map((o) => o.value) : [];
        const rendered = {};
        for (const key of ['1', '2']) {
          window.renderDashboard(key);
          const card = document.querySelector('.dashboard-chart-card');
          const canvas = card ? card.querySelector('canvas') : null;
          const chart = (canvas && window.Chart && window.Chart.getChart) ? window.Chart.getChart(canvas) : null;
          rendered[key] = {
            title: card ? (card.querySelector('h4')?.textContent || '').trim() : '',
            values: chart ? chart.data.datasets[0].data.map((v) => Number(v)) : [],
          };
        }
        window.db = origDb;
        return {
          ms,
          calls,
          options,
          noteText: note ? note.textContent.trim() : '',
          noteInModal: note ? note.closest('#progress-dashboard-modal') !== null : false,
          rendered,
        };
      });
      check('B5 dashboard offline: đọc cache Firestore ngay (không chờ server), hiện nhãn "ngoại tuyến" trong modal',
        dashboardOffline.calls.length === 1 && dashboardOffline.calls[0] === 'cache' &&
        dashboardOffline.noteInModal === true &&
        /Đang ngoại tuyến/.test(dashboardOffline.noteText) &&
        /dữ liệu lưu trên máy/.test(dashboardOffline.noteText) &&
        dashboardOffline.ms < 3000,
        `calls=${JSON.stringify(dashboardOffline.calls)}, ${Math.round(dashboardOffline.ms)}ms, note="${dashboardOffline.noteText}"`);

      const m1Rendered = dashboardOffline.rendered['1'];
      const m2Rendered = dashboardOffline.rendered['2'];
      check('B5 dashboard offline: vẫn vẽ dữ liệu local (M1) + bản cache gần nhất (M2)',
        dashboardOffline.options.includes('1') && dashboardOffline.options.includes('2') &&
        /M1 - Hứng hạt/.test(m1Rendered.title) && m1Rendered.values.some((v) => Number.isFinite(v)) &&
        /M2 - Khớp khung/.test(m2Rendered.title) && m2Rendered.values.some((v) => Number.isFinite(v)),
        `options=${JSON.stringify(dashboardOffline.options)}, ` +
        `M1="${m1Rendered.title}" ${JSON.stringify(m1Rendered.values)}, ` +
        `M2="${m2Rendered.title}" ${JSON.stringify(m2Rendered.values)}`);

      await b5Page.evaluate(() => window.closeDashboard());

      // --- 3. Level sync offline: cache nhanh, không treo __levelSyncPending ---
      const levelOfflineCache = await b5Page.evaluate(async () => {
        const pid = 'SMOKE_B5';
        localStorage.setItem('currentPatientId', pid);
        localStorage.setItem('vision-therapy-' + pid + '-m1-max-level', '3');
        const calls = [];
        window.db = {
          collection: () => ({
            doc: () => ({
              collection: () => ({
                get: (opts) => {
                  const source = (opts && opts.source) || 'default';
                  calls.push(source);
                  if (source === 'cache') {
                    return new Promise((resolve) => setTimeout(
                      () => resolve({ forEach: () => {} }), 250));
                  }
                  return new Promise(() => {}); // server treo
                },
              }),
            }),
          }),
        };
        const started = performance.now();
        const settled = await Promise.race([
          window.syncAllTherapyLevels(pid).then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), 8000)),
        ]);
        const ms = performance.now() - started;
        return {
          settled,
          ms,
          pending: window.__levelSyncPending,
          calls,
          levelM1: window.getTherapyMaxLevel('M1', 1, true),
        };
      });
      check('B5 level sync offline: đọc cache (source=cache) là xong nhanh, __levelSyncPending về false, level Math.max giữ 3',
        levelOfflineCache.settled === true && levelOfflineCache.ms < 5000 &&
        levelOfflineCache.pending === false &&
        levelOfflineCache.calls.length === 1 && levelOfflineCache.calls[0] === 'cache' &&
        levelOfflineCache.levelM1 === 3,
        `settled=${levelOfflineCache.settled}, ${Math.round(levelOfflineCache.ms)}ms, pending=${levelOfflineCache.pending}, ` +
        `calls=${JSON.stringify(levelOfflineCache.calls)}, M1=${levelOfflineCache.levelM1}`);

      const levelOfflineTimeout = await b5Page.evaluate(async () => {
        const pid = 'SMOKE_B5';
        window.invalidatePatientSessionsCache(pid);
        window.db = {
          collection: () => ({
            doc: () => ({
              collection: () => ({
                get: () => new Promise(() => {}), // cả cache cũng treo
              }),
            }),
          }),
        };
        const started = performance.now();
        const settled = await Promise.race([
          window.syncAllTherapyLevels(pid).then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), 8000)),
        ]);
        const ms = performance.now() - started;
        return {
          settled,
          ms,
          pending: window.__levelSyncPending,
          levelM1: window.getTherapyMaxLevel('M1', 1, true),
        };
      });
      check('B5 level sync offline: cache không phản hồi → timeout 3s thoát, __levelSyncPending false, giữ level local',
        levelOfflineTimeout.settled === true &&
        levelOfflineTimeout.ms >= 2500 && levelOfflineTimeout.ms < 6000 &&
        levelOfflineTimeout.pending === false && levelOfflineTimeout.levelM1 === 3,
        `settled=${levelOfflineTimeout.settled}, ${Math.round(levelOfflineTimeout.ms)}ms, ` +
        `pending=${levelOfflineTimeout.pending}, M1=${levelOfflineTimeout.levelM1}`);

      // --- 4. Badge PAIRED: mất WAN dù navigator.onLine vẫn true ---
      await b5Ctx.setOffline(false);
      await b5Page.waitForFunction(() => navigator.onLine === true, null, { timeout: 8000 });
      await b5Ctx.route('**/version.json*', (r) => r.abort());
      // setOffline(false) phát sự kiện 'online' → NetworkMonitor tự chạy 1 probe
      // /version.json TRƯỚC khi test kịp cài route abort. probe() dedupe theo
      // currentProbePromise nên checkNow() sẽ trả về chính probe đang bay đó
      // (thành công vì request đã đi trước route) — chờ nó settle rồi mới đo.
      // Đây là chờ trạng thái ổn định, không phải nới assert.
      const wanProbeSettled = await b5Page.evaluate(async () => {
        const started = performance.now();
        let attempts = 0;
        let online = true;
        while (performance.now() - started < 10000) {
          attempts += 1;
          online = await window.NetworkMonitor.checkNow();
          if (online === false) break;
          await new Promise((r) => setTimeout(r, 400));
        }
        return { online, attempts, ms: performance.now() - started };
      });
      const badgeWanDrop = await b5Page.evaluate(async (settled) => {
        const host = window.__remoteHost;
        host.room = { id: 'B5-BADGE', secret: 'smoke', status: 'paired', createdAt: Date.now(), remoteUid: 'U1' };
        host._updateBadge();
        const badge = document.getElementById('remote-status-badge');
        const out = {
          online: settled.online,
          monitorOnline: window.NetworkMonitor.isOnline(),
          navigatorOnline: navigator.onLine,
          text: badge ? badge.textContent.trim() : '',
          color: badge ? badge.style.color : '',
          attempts: settled.attempts,
          settleMs: settled.ms,
        };
        host.room = null;
        host._updateBadge();
        return out;
      }, wanProbeSettled);
      await b5Ctx.unroute('**/version.json*');
      check('B5 badge: navigator.onLine=true nhưng NetworkMonitor offline → PAIRED báo "Remote mất mạng" (vàng)',
        badgeWanDrop.online === false && badgeWanDrop.navigatorOnline === true &&
        badgeWanDrop.text === 'Remote mất mạng' &&
        /251,\s*191,\s*36|#fbbf24/i.test(badgeWanDrop.color),
        `online=${badgeWanDrop.online}, navigator=${badgeWanDrop.navigatorOnline}, ` +
        `badge="${badgeWanDrop.text}", color=${badgeWanDrop.color}, ` +
        `poll=${badgeWanDrop.attempts}/${Math.round(badgeWanDrop.settleMs)}ms`);
    } finally {
      await b5Ctx.close();
    }

    // ================================================================
    // B6 — PWA Offline end-to-end (plan §5.1 B6 + tiêu chí §5.2 mục 1–2)
    // Context MỚI với Service Worker THẬT (không stub navigator.serviceWorker,
    // không TEST_CACHE_BUST): cần Cache Storage + IndexedDB thật để chứng minh
    // app mở được khi mất mạng, outbox xả đúng và không ghi trùng.
    //
    // An toàn dữ liệu: route chặn Firebase thật; `window.db` được thay bằng
    // stub Firestore trong init script (chạy lại sau mỗi reload) để ĐẾM document
    // đã ghi / kiểm tra timestamp + chống trùng — không ghi dữ liệu thật.
    // Bệnh nhân thử nghiệm dùng mã SMOKE_B6 / SĐT 0900000006, không phải người thật.
    // ================================================================
    const swExpect = readSwExpectations();
    const b6Ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      // serviceWorkers mặc định 'allow' — nhánh test offline cần SW thật.
    });
    try {
      await b6Ctx.route('**/firestore.googleapis.com/**', (r) => r.abort());
      await b6Ctx.route('**/identitytoolkit.googleapis.com/**', (r) => r.abort());
      await b6Ctx.route('**/securetoken.googleapis.com/**', (r) => r.abort());

      // Instrumentation: hiệu chuẩn sẵn (không chặn mở bài/game), stub Firestore
      // đếm document + auth giả, và ghi lại toast để kiểm tra toast sẵn sàng offline.
      await b6Ctx.addInitScript(() => {
        try {
          localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
          localStorage.setItem('vision_distance_far_m', '4');
          localStorage.setItem('vision_distance_near_m', '0.4');
          sessionStorage.setItem('vision-demo-uncalibrated', '1');

          // Toast container có thể được tạo muộn (lần đầu showGlobalToast) →
          // theo dõi body tới khi gắn được observer vào container.
          window.__b6Toasts = [];
          document.addEventListener('DOMContentLoaded', () => {
            let attached = false;
            const attach = () => {
              if (attached) return true;
              const cont = document.getElementById('global-toast-container');
              if (!cont) return false;
              attached = true;
              const record = () => {
                const text = (cont.innerText || '').trim();
                if (text) window.__b6Toasts.push(text);
              };
              record();
              try {
                new MutationObserver(record).observe(cont, {
                  childList: true, subtree: true, characterData: true,
                });
              } catch (e) { /* ignore */ }
              return true;
            };
            if (attach()) return;
            try {
              const bodyObs = new MutationObserver(() => {
                if (attach()) bodyObs.disconnect();
              });
              bodyObs.observe(document.body, { childList: true, subtree: true });
            } catch (e) { /* ignore */ }
          });

          // Stub Firestore chỉ trong context test: patients/sessions/order/setCalls.
          // setCalls đếm MỌI lần set() để phát hiện ghi trùng khi flush lặp.
          window.__b6Mock = { patients: {}, sessions: {}, order: [], setCalls: [] };
          window.__b6TsToMs = (v) => {
            if (v && typeof v.toMillis === 'function') return v.toMillis();
            if (v && typeof v.__ms === 'number') return v.__ms;
            if (v && typeof v.seconds === 'number') return v.seconds * 1000;
            return v;
          };
          // Từ B6-FIX1 SDK Firebase 9.23.0 đã vendor nên nạp được CẢ khi offline →
          // js/firebase_config.js chạy hết và gán lại window.db + window.__ensureFirebaseAuth
          // (bản thật). Ghim 2 stub bằng accessor: outbox flush vẫn đi vào mock,
          // tuyệt đối không chạm Firestore/Auth thật trong test.
          const b6EnsureAuthStub = () => Promise.resolve('b6-test-uid');
          Object.defineProperty(window, '__ensureFirebaseAuth', {
            configurable: true,
            get: () => b6EnsureAuthStub,
            set: () => { /* app không được ghi đè stub test */ },
          });
          const b6MockDb = {
            collection: () => ({
              doc: (pid) => ({
                get: () => Promise.resolve({ exists: !!window.__b6Mock.patients[pid] }),
                set: (payload) => {
                  window.__b6Mock.patients[pid] = {
                    phone: payload.phone,
                    patientName: payload.patientName,
                    yob: payload.yob,
                  };
                  window.__b6Mock.order.push({ kind: 'patient', id: pid });
                  window.__b6Mock.setCalls.push('patient:' + pid);
                  return Promise.resolve();
                },
                collection: () => ({
                  doc: (docId) => ({
                    get: () => Promise.resolve({
                      exists: !!window.__b6Mock.sessions[pid + '/' + docId],
                    }),
                    set: (payload) => {
                      const key = pid + '/' + docId;
                      window.__b6Mock.sessions[key] = {
                        gameName: payload.gameName,
                        test_id: payload.test_id,
                        timestampMs: window.__b6TsToMs(payload.timestamp),
                      };
                      window.__b6Mock.order.push({ kind: 'session', id: key });
                      window.__b6Mock.setCalls.push('session:' + key);
                      return Promise.resolve();
                    },
                  }),
                }),
              }),
            }),
          };
          Object.defineProperty(window, 'db', {
            configurable: true,
            get: () => b6MockDb,
            set: () => { /* app không được ghi đè stub test */ },
          });
        } catch (e) { /* không chặn app nếu init script lỗi */ }
      });

      const b6Page = await b6Ctx.newPage();
      const b6Errors = [];
      b6Page.on('console', (m) => {
        if (m.type() !== 'error') return;
        let loc = '';
        try { loc = (m.location() && m.location().url) || ''; } catch (e) { /* ignore */ }
        b6Errors.push({ text: m.text().slice(0, 200), loc });
      });
      b6Page.on('pageerror', (e) => {
        b6Errors.push({ pageerror: String((e && e.message) || e).slice(0, 200), loc: '' });
      });

      // ---------- 1. Online: SW active + đủ 4 bucket theo manifest ----------
      await b6Page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await b6Page.waitForFunction(() => window.__pwaReady === true, null, { timeout: 120000 });

      const b6Sw = await b6Page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return {
          ready: window.__pwaReady === true,
          controller: !!navigator.serviceWorker.controller,
          activeState: reg && reg.active ? reg.active.state : null,
          toasts: (window.__b6Toasts || []).join(' | '),
        };
      });
      check('B6 online: SW active thật + controller + __pwaReady + toast "sẵn sàng ngoại tuyến"',
        b6Sw.ready === true && b6Sw.controller === true && b6Sw.activeState === 'activated' &&
        /sẵn sàng hoạt động ngoại tuyến/.test(b6Sw.toasts),
        `ready=${b6Sw.ready}, controller=${b6Sw.controller}, active=${b6Sw.activeState}, ` +
        `toasts="${b6Sw.toasts.slice(0, 90)}"`);

      const b6Cache = await b6Page.evaluate(async () => {
        const out = {};
        const names = await caches.keys();
        for (const name of names) {
          const cache = await caches.open(name);
          out[name] = (await cache.keys()).map((req) => new URL(req.url).pathname);
        }
        return out;
      });
      const b6VisionNames = Object.keys(b6Cache).filter((n) => n.startsWith('vision-emr-')).sort();
      const b6ExpectedNames = [
        swExpect.appCache,
        swExpect.cacheNames.static,
        swExpect.cacheNames.ishihara,
        swExpect.cacheNames.vendor,
      ].filter(Boolean).sort();
      const b6Bucket = (name) => b6Cache[name] || [];
      const b6Counts = {
        app: b6Bucket(swExpect.appCache).length,
        static: b6Bucket(swExpect.cacheNames.static).length,
        ishihara: b6Bucket(swExpect.cacheNames.ishihara).length,
        vendor: b6Bucket(swExpect.cacheNames.vendor).length,
      };
      const b6ExpectedCounts = {
        app: swExpect.appShell.length,
        static: swExpect.staticAssets.length,
        ishihara: swExpect.ishihara.length,
        vendor: swExpect.vendor.length,
      };
      check('B6 cache: đủ 4 bucket APP/STATIC/ISHIHARA/VENDOR, số file khớp sw-precache.js',
        JSON.stringify(b6VisionNames) === JSON.stringify(b6ExpectedNames) &&
        b6Counts.app === b6ExpectedCounts.app &&
        b6Counts.static === b6ExpectedCounts.static &&
        b6Counts.ishihara === b6ExpectedCounts.ishihara &&
        b6Counts.vendor === b6ExpectedCounts.vendor,
        `buckets=${b6VisionNames.join(',') || 'none'}, ` +
        `cache=${b6Counts.app}/${b6Counts.static}/${b6Counts.ishihara}/${b6Counts.vendor}, ` +
        `manifest=${b6ExpectedCounts.app}/${b6ExpectedCounts.static}/${b6ExpectedCounts.ishihara}/${b6ExpectedCounts.vendor} ` +
        `(assert theo sw-precache.js v${swExpect.version}, không hardcode)`);

      const b6SameSet = (actual, expected) => {
        const a = new Set(actual);
        const b = new Set(expected);
        if (a.size !== b.size) return false;
        for (const v of b) if (!a.has(v)) return false;
        return true;
      };
      const b6KeysOk =
        b6SameSet(b6Bucket(swExpect.appCache), swExpect.appShell) &&
        b6SameSet(b6Bucket(swExpect.cacheNames.static), swExpect.staticAssets) &&
        b6SameSet(b6Bucket(swExpect.cacheNames.ishihara), swExpect.ishihara) &&
        b6SameSet(b6Bucket(swExpect.cacheNames.vendor), swExpect.vendor);
      check('B6 cache: danh sách file từng bucket khớp 100% manifest (không thiếu/thừa)',
        b6KeysOk === true,
        `app=${b6Bucket(swExpect.appCache).length} khóa, static=${b6Bucket(swExpect.cacheNames.static).length}, ` +
        `ishihara=${b6Bucket(swExpect.cacheNames.ishihara).length}, vendor=${b6Bucket(swExpect.cacheNames.vendor).length}`);

      // ---------- 2. setOffline(true) → reload app từ cache ----------
      await b6Ctx.setOffline(true);
      await b6Page.waitForFunction(() => navigator.onLine === false, null, { timeout: 8000 });

      const b6OfflineT0 = Date.now();
      let b6NavError = null;
      try {
        await b6Page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      } catch (err) {
        b6NavError = String((err && err.message) || err).slice(0, 200);
      }
      let b6OfflineMs = null;
      try {
        await b6Page.waitForFunction(() => {
          const pill = document.getElementById('pwa-network-pill');
          return !!document.getElementById('display-board') &&
            !!window.NetworkMonitor &&
            !!pill &&
            /^\u25cf Ngoại tuyến/.test(pill.textContent || '');
        }, null, { timeout: 15000 });
        b6OfflineMs = Date.now() - b6OfflineT0;
      } catch (err) {
        b6OfflineMs = null;
      }

      const b6OfflineBoot = await b6Page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        const pill = document.getElementById('pwa-network-pill');
        return {
          title: document.title,
          board: !!document.getElementById('display-board'),
          bodyLen: (document.body.innerText || '').trim().length,
          pillText: pill ? pill.textContent.trim() : '',
          pillState: pill ? pill.dataset.state : '',
          online: window.NetworkMonitor ? window.NetworkMonitor.isOnline() : null,
          navOnline: navigator.onLine,
          controller: !!navigator.serviceWorker.controller,
          activeState: reg && reg.active ? reg.active.state : null,
          pwaReady: window.__pwaReady === true,
          // SDK Firebase phải nạp được từ precache khi offline (vendored).
          firebaseDefined: typeof window.firebase !== 'undefined',
          firebaseApp: !!(window.firebase && typeof window.firebase.app === 'function'),
          firebaseFirestore: !!(window.firebase && typeof window.firebase.firestore === 'function'),
          firebaseAuth: !!(window.firebase && typeof window.firebase.auth === 'function'),
        };
      });
      // Lỗi phát sinh ngay lúc boot offline (vd CDN ngoài không precache) được
      // ghi lại để báo cáo; phép đo "không lỗi console" của bước mở 7 bài bên
      // dưới chỉ tính lỗi phát sinh trong lúc mở bài.
      const b6BootErrors = b6Errors.slice();
      const b6BootPageErrors = b6BootErrors.filter((e) => !!e.pageerror).map((e) => e.pageerror);
      // [B6-FIX1] SDK Firebase đã vendor vào /js/vendor → boot offline KHÔNG được
      // còn pageerror "firebase is not defined" (CDN gstatic trước đây không precache).
      const b6FirebaseUndefinedErrors = b6BootPageErrors.filter((e) => /firebase is not defined/i.test(e));

      check('B6 offline reload: app mở từ cache, không ERR_INTERNET_DISCONNECTED/không trắng trang ' +
        '(<10s ngưỡng máy dev; plan kiosk <2s), KHÔNG lỗi "firebase is not defined" ' +
        'và SDK Firebase nạp được từ vendor precache',
        b6NavError === null && b6OfflineMs !== null && b6OfflineMs < 10000 &&
        b6OfflineBoot.board === true && b6OfflineBoot.title === 'Mắt Cầu Vồng — Eye Chart & Vision Therapy' &&
        b6OfflineBoot.bodyLen > 40 &&
        b6FirebaseUndefinedErrors.length === 0 &&
        b6OfflineBoot.firebaseDefined === true && b6OfflineBoot.firebaseApp === true &&
        b6OfflineBoot.firebaseFirestore === true && b6OfflineBoot.firebaseAuth === true,
        `navError=${b6NavError || 'none'}, open=${b6OfflineMs}ms, board=${b6OfflineBoot.board}, ` +
        `bodyLen=${b6OfflineBoot.bodyLen}, bootPageErrors=${b6BootPageErrors.length}` +
        (b6BootPageErrors.length ? ` [${b6BootPageErrors.join(' | ')}]` : '') +
        `, firebaseUndefined=${b6FirebaseUndefinedErrors.length}` +
        `, firebase=${b6OfflineBoot.firebaseDefined}/app=${b6OfflineBoot.firebaseApp}` +
        `/firestore=${b6OfflineBoot.firebaseFirestore}/auth=${b6OfflineBoot.firebaseAuth}`);

      check('B6 offline: pill "● Ngoại tuyến" + SW controller active + __pwaReady (navigator.onLine=false)',
        b6OfflineBoot.pillText === '\u25cf Ngoại tuyến' && b6OfflineBoot.pillState === 'offline' &&
        b6OfflineBoot.online === false && b6OfflineBoot.navOnline === false &&
        b6OfflineBoot.controller === true && b6OfflineBoot.activeState === 'activated' &&
        b6OfflineBoot.pwaReady === true,
        `pill="${b6OfflineBoot.pillText}" (${b6OfflineBoot.pillState}), online=${b6OfflineBoot.online}, ` +
        `controller=${b6OfflineBoot.controller}, active=${b6OfflineBoot.activeState}, ready=${b6OfflineBoot.pwaReady}`);

      await b6Page.waitForTimeout(500);
      await dismissCalibrationGate(b6Page);
      await b6Page.waitForTimeout(300);

      // Từ đây đo lỗi console CHỈ trong lúc mở 7 bài offline.
      b6Errors.length = 0;

      const openB6Test = async (testId) => {
        await b6Page.evaluate((tid) => {
          const mod = window.__getTestModule && window.__getTestModule(window.__state.currentTest);
          if (mod && typeof mod.cleanup === 'function') { try { mod.cleanup(); } catch (e) { /* ignore */ } }
          document.querySelector(`[data-test="${tid}"]`).click();
        }, testId);
        await b6Page.waitForTimeout(900);
        await dismissCalibrationGate(b6Page);
        await b6Page.waitForTimeout(450);
      };

      // ---------- 3. Mở 7 bài offline, assert phần tử đặc trưng ----------
      await openB6Test('far-vision-etdrs');
      const b6Etdrs = await b6Page.evaluate(() => ({
        test: window.__state ? window.__state.currentTest : null,
        svg: document.querySelectorAll('#display-board svg').length,
        letters: document.querySelectorAll('.etdrs-letter').length,
      }));
      check('B6 offline ETDRS: render chữ Sloan từ cache (không lỗi tải optotype)',
        b6Etdrs.test === 'far-vision-etdrs' && b6Etdrs.svg > 0 && b6Etdrs.letters > 0,
        `test=${b6Etdrs.test}, svg=${b6Etdrs.svg}, letters=${b6Etdrs.letters}`);

      await openB6Test('far-vision-snellen');
      const b6Snellen = await b6Page.evaluate(() => ({
        test: window.__state ? window.__state.currentTest : null,
        svg: document.querySelectorAll('#display-board svg').length,
        stage: !!document.querySelector('[data-test="va-chart-stage"]'),
      }));
      check('B6 offline Snellen: bảng chữ render từ cache',
        b6Snellen.test === 'far-vision-snellen' && b6Snellen.svg > 0 && b6Snellen.stage,
        `test=${b6Snellen.test}, svg=${b6Snellen.svg}, stage=${b6Snellen.stage}`);

      await openB6Test('far-vision-unified');
      const b6Auckland = await b6Page.evaluate(async () => {
        const btn = document.querySelector('[data-test="va-chart-toolbar"] button[data-action="opt-auckland"]');
        if (btn) btn.click();
        const started = performance.now();
        let glyphs = 0;
        let optotype = '';
        while (performance.now() - started < 8000) {
          const toolbar = document.querySelector('[data-test="va-chart-toolbar"]');
          glyphs = document.querySelectorAll('#display-board .va-optotype-glyph').length;
          optotype = (toolbar && toolbar.dataset.optotype) || '';
          if (optotype === 'auckland' && glyphs > 0) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        return {
          test: window.__state ? window.__state.currentTest : null,
          optotype,
          glyphs,
          assetErrors: document.querySelectorAll('[data-test="va-asset-error"]').length,
          hudOptotype: (document.querySelector('[data-test="va-hud-optotype"]') || {}).textContent || '',
        };
      });
      check('B6 offline Bảng thị lực xa (Auckland): đủ hình Auckland render từ cache, 0 lỗi asset',
        b6Auckland.test === 'far-vision-unified' && b6Auckland.optotype === 'auckland' &&
        b6Auckland.glyphs > 0 && b6Auckland.assetErrors === 0 &&
        /Auckland/.test(b6Auckland.hudOptotype),
        `test=${b6Auckland.test}, optotype=${b6Auckland.optotype}, glyphs=${b6Auckland.glyphs}, ` +
        `assetErrors=${b6Auckland.assetErrors}, hud="${b6Auckland.hudOptotype}"`);

      await openB6Test('retina-ishihara');
      const b6Ishihara = await b6Page.evaluate(async () => {
        const sel = document.getElementById('ishihara-preset');
        if (sel && sel.value !== 'full24') {
          sel.value = 'full24';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 300));
        }
        const toggle = document.querySelector('[data-test="ishihara-view-toggle"]');
        if (toggle && /Lưới/.test(toggle.textContent || '')) {
          toggle.click();
          await new Promise((r) => setTimeout(r, 300));
        }
        const started = performance.now();
        let imgs = [];
        let loaded = 0;
        while (performance.now() - started < 15000) {
          imgs = Array.from(document.querySelectorAll('#display-board img'));
          loaded = imgs.filter((img) => img.complete && img.naturalWidth > 0).length;
          if (imgs.length === 24 && loaded === 24) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        return {
          test: window.__state ? window.__state.currentTest : null,
          preset: sel ? sel.value : '',
          grid: !!document.querySelector('[data-test="ishihara-grid"]'),
          imgCount: imgs.length,
          loaded,
          plateImgs: imgs.filter((img) => /ishihara_color_test\/plate_/.test(img.getAttribute('src') || '')).length,
        };
      });
      check('B6 offline Ishihara: đủ 24 đĩa (preset full24) tải + render từ cache',
        b6Ishihara.test === 'retina-ishihara' && b6Ishihara.preset === 'full24' &&
        b6Ishihara.grid === true && b6Ishihara.imgCount === 24 &&
        b6Ishihara.loaded === 24 && b6Ishihara.plateImgs === 24,
        `test=${b6Ishihara.test}, preset=${b6Ishihara.preset}, grid=${b6Ishihara.grid}, ` +
        `img=${b6Ishihara.loaded}/${b6Ishihara.imgCount} loaded, plate=${b6Ishihara.plateImgs}`);

      await openB6Test('color-vision-d15');
      const b6D15 = await b6Page.evaluate(async () => {
        const pretest = !!document.querySelector('[data-test="d15-pretest"]');
        document.querySelector('[data-test="d15-lum-pass"]')?.click();
        document.querySelectorAll('[data-test^="d15-check-"]').forEach((el) => {
          if (!el.checked) el.click();
        });
        const btn = document.getElementById('d15-start-btn');
        const started = performance.now();
        while (btn && btn.disabled && performance.now() - started < 3000) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const enabled = !!(btn && !btn.disabled);
        if (btn) btn.click();
        const startedTest = performance.now();
        while (!document.querySelector('[data-test="d15-test"]') && performance.now() - startedTest < 5000) {
          await new Promise((r) => setTimeout(r, 50));
        }
        return {
          test: window.__state ? window.__state.currentTest : null,
          pretest,
          enabled,
          testView: !!document.querySelector('[data-test="d15-test"]'),
          trayCaps: document.querySelectorAll('[data-test="d15-tray"] [data-d15-cap]').length,
        };
      });
      check('B6 offline D-15: pretest render + vào được bàn xếp 15 mảnh màu',
        b6D15.test === 'color-vision-d15' && b6D15.pretest === true && b6D15.enabled === true &&
        b6D15.testView === true && b6D15.trayCaps === 15,
        `test=${b6D15.test}, pretest=${b6D15.pretest}, startEnabled=${b6D15.enabled}, ` +
        `testView=${b6D15.testView}, trayCaps=${b6D15.trayCaps}`);

      await openB6Test('far-vision-auto-distance-va');
      const b6AutoVa = await b6Page.evaluate(async () => {
        const intro = !!document.querySelector('[data-test="auto-va-distance-intro"]');
        document.querySelector('[data-test="auto-va-distance-start"]')?.click();
        const startedPrep = performance.now();
        while (!document.querySelector('[data-test="auto-va-distance-prep"]') && performance.now() - startedPrep < 5000) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const prep = !!document.querySelector('[data-test="auto-va-distance-prep"]');
        document.querySelector('[data-test="auto-va-distance-prep-start"]')?.click();
        const startedScreen = performance.now();
        let stageSvg = 0;
        while (performance.now() - startedScreen < 5000) {
          stageSvg = document.querySelectorAll('[data-test="auto-va-distance-stage"] svg').length;
          if (stageSvg > 0) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        return {
          test: window.__state ? window.__state.currentTest : null,
          intro,
          prep,
          screen: !!document.querySelector('[data-test="auto-va-distance-screen"]'),
          stageSvg,
        };
      });
      check('B6 offline Auto Distance VA: intro → prep → màn đo Tumbling E render từ cache',
        b6AutoVa.test === 'far-vision-auto-distance-va' && b6AutoVa.intro === true &&
        b6AutoVa.prep === true && b6AutoVa.screen === true && b6AutoVa.stageSvg > 0,
        `test=${b6AutoVa.test}, intro=${b6AutoVa.intro}, prep=${b6AutoVa.prep}, ` +
        `screen=${b6AutoVa.screen}, stageSvg=${b6AutoVa.stageSvg}`);

      const b6M1 = await b6Page.evaluate(async () => {
        window.startTherapyModule('M1');
        const started = performance.now();
        while (performance.now() - started < 8000) {
          if (document.getElementById('therapeutic-lobby') && document.getElementById('btn-start-fullscreen')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        const lobby = document.getElementById('therapeutic-lobby');
        return {
          lobby: !!lobby,
          split: !!document.querySelector('.therapy-lobby-split'),
          startBtn: !!document.getElementById('btn-start-fullscreen'),
          weakEye: !!document.querySelector('#catch-weak-eye, #align-weak-eye'),
          lobbyText: lobby ? (lobby.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '',
        };
      });
      check('B6 offline M1: lobby game Huấn luyện render từ cache (chọn mắt nhược thị + nút bắt đầu)',
        b6M1.lobby === true && b6M1.split === true && b6M1.startBtn === true &&
        b6M1.weakEye === true && b6M1.lobbyText.length > 20,
        `lobby=${b6M1.lobby}, split=${b6M1.split}, startBtn=${b6M1.startBtn}, ` +
        `weakEye=${b6M1.weakEye}, text="${b6M1.lobbyText.slice(0, 60)}"`);
      // Đóng lobby (chưa vào game: cần phiên khám để canvas khởi động — kiểm ở bước sau).
      await b6Page.evaluate(() => { try { document.getElementById('btn-close-lobby')?.click(); } catch (e) { /* ignore */ } });
      await b6Page.waitForTimeout(400);

      const b6SeriousModuleErrors = b6Errors.filter((e) => {
        const loc = e.loc || '';
        // Nhiễu mạng dự kiến khi offline: CDN ngoài không precache + probe /version.json.
        if (/gstatic\.com|cdnjs\.cloudflare\.com|firebasejs|html2pdf/.test(loc)) return false;
        if (/\/version\.json/.test(loc)) return false;
        return true;
      });
      check('B6 offline: mở 7 bài (ETDRS/Snellen/Auckland/Ishihara/D-15/AutoVA/M1) không lỗi console nghiêm trọng',
        b6SeriousModuleErrors.length === 0,
        b6SeriousModuleErrors.length
          ? b6SeriousModuleErrors.slice(0, 2).map((e) => e.pageerror || e.text).join(' | ')
          : 'sạch');

      // ---------- 4. Phiên khám offline + 1 kết quả qua addTherapyRecord ----------
      const b6Exam1 = await b6Page.evaluate(async () => {
        document.getElementById('start-exam-btn').click();
        await new Promise((r) => setTimeout(r, 250));
        document.getElementById('patient-name').value = 'Bệnh Nhân Kiểm Thử B6';
        document.getElementById('input_phone').value = '0900000006';
        document.getElementById('patient-yob').value = '1990';
        const startedAt = performance.now();
        document.getElementById('start-exam-form').requestSubmit();
        const started = await new Promise((resolve) => {
          const tick = () => {
            if (window.__currentExam && window.__currentExam.patientId) return resolve(true);
            if (performance.now() - startedAt > 6000) return resolve(false);
            setTimeout(tick, 50);
          };
          tick();
        });
        return {
          started,
          ms: Math.round(performance.now() - startedAt),
          patientId: window.__currentExam ? window.__currentExam.patientId : null,
        };
      });
      check('B6 offline: mở phiên khám cho bệnh nhân thử nghiệm SMOKE_B6 không treo (<6s)',
        b6Exam1.started === true && b6Exam1.ms < 6000 &&
        /^0900000006_/.test(b6Exam1.patientId || ''),
        `started=${b6Exam1.started}, ${b6Exam1.ms}ms, patientId=${b6Exam1.patientId}`);

      const b6Rec1 = await b6Page.evaluate(async () => {
        const ts = Date.now();
        const ok = window.examSessionManager.addTherapyRecord({
          id: 'B6-ETDRS-1',
          timestamp: ts,
          gameName: 'ETDRS Distance VA',
          test_id: 'far-vision-etdrs',
          durationSeconds: 12,
          metrics: { customData: { 'OD (Mắt phải)': 0.1 } },
          opticalSettings: 'N/A',
        });
        const started = performance.now();
        let raw = [];
        while (performance.now() - started < 8000) {
          raw = await new Promise((resolve, reject) => {
            const req = indexedDB.open('vt_sync_db_v1', 1);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('outbox', 'readonly');
              const all = tx.objectStore('outbox').getAll();
              all.onsuccess = () => resolve(all.result || []);
              all.onerror = () => reject(all.error);
            };
            req.onerror = () => reject(req.error);
          });
          if (raw.length >= 2) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        // Pill cập nhật qua sync:status-changed (async sau refreshStatus) → poll
        // trạng thái thay vì đọc 1 lần (bài học race probe dedupe B5-fix1).
        const pillStarted = performance.now();
        let pill = document.getElementById('pwa-network-pill');
        let pillText = pill ? pill.textContent.trim() : '';
        const expectedPill = '\u25cf Ngoại tuyến · Chờ đồng bộ: 2';
        while (performance.now() - pillStarted < 5000 && pillText !== expectedPill) {
          await new Promise((r) => setTimeout(r, 100));
          pill = document.getElementById('pwa-network-pill');
          pillText = pill ? pill.textContent.trim() : '';
        }
        return {
          ts,
          ok,
          raw,
          pillText,
          pillState: pill ? pill.dataset.state : '',
        };
      });
      const b6Rec1Sessions = b6Rec1.raw.filter((i) => i && i.kind === 'session_create');
      const b6Rec1Patients = b6Rec1.raw.filter((i) => i && i.kind === 'patient_upsert');
      const b6Pid = b6Exam1.patientId;
      const b6Doc1 = b6Rec1Sessions[0] && b6Rec1Sessions[0].docId;
      check('B6 outbox: 1 session_create đúng kind/docId/opId/clientTimestampMs + 1 patient_upsert dedupe',
        b6Rec1.ok === true && b6Rec1Sessions.length === 1 && b6Rec1Patients.length === 1 &&
        b6Doc1 === 'B6-ETDRS-1' &&
        b6Rec1Sessions[0].opId === `session:${b6Pid}:B6-ETDRS-1` &&
        b6Rec1Sessions[0].status === 'pending' &&
        b6Rec1Sessions[0].patientId === b6Pid &&
        b6Rec1Sessions[0].clientTimestampMs === b6Rec1.ts &&
        b6Rec1Sessions[0].payload &&
        b6Rec1Sessions[0].payload.timestamp === b6Rec1.ts &&
        b6Rec1Sessions[0].payload.test_id === 'far-vision-etdrs' &&
        b6Rec1Patients[0].patientId === b6Pid,
        `ok=${b6Rec1.ok}, items=${b6Rec1.raw.length}, sessions=${b6Rec1Sessions.length}/${b6Doc1}, ` +
        `patients=${b6Rec1Patients.length}, ts=${b6Rec1.ts}/${b6Rec1Sessions[0] && b6Rec1Sessions[0].clientTimestampMs}`);

      check('B6 offline: pill hiển thị đúng "● Ngoại tuyến · Chờ đồng bộ: 2"',
        b6Rec1.pillText === '\u25cf Ngoại tuyến · Chờ đồng bộ: 2' && b6Rec1.pillState === 'offline',
        `pill="${b6Rec1.pillText}" (${b6Rec1.pillState})`);

      const b6Close1 = await b6Page.evaluate(async () => {
        document.getElementById('end-exam-btn').click();
        await new Promise((r) => setTimeout(r, 150));
        document.getElementById('view-results-btn').click();
        await new Promise((r) => setTimeout(r, 200));
        document.getElementById('reset-session-btn').click();
        await new Promise((r) => setTimeout(r, 350));
        return {
          examClosed: window.__currentExam === null,
          blocking: !!document.querySelector('.global-dialog-overlay .global-dialog-confirm'),
          overlays: document.querySelectorAll('.global-dialog-overlay').length,
        };
      });
      check('B6 offline: đóng phiên khám KHÔNG bị modal cảnh báo chặn',
        b6Close1.examClosed === true && b6Close1.blocking === false && b6Close1.overlays === 0,
        `closed=${b6Close1.examClosed}, confirmModal=${b6Close1.blocking}, overlays=${b6Close1.overlays}`);

      // ---------- 5. Đo lặp lần 2 cùng bệnh nhân khi vẫn offline ----------
      const b6Rec2 = await b6Page.evaluate(async () => {
        document.getElementById('start-exam-btn').click();
        await new Promise((r) => setTimeout(r, 250));
        document.getElementById('patient-name').value = 'Bệnh Nhân Kiểm Thử B6';
        document.getElementById('input_phone').value = '0900000006';
        document.getElementById('patient-yob').value = '1990';
        const startedAt = performance.now();
        document.getElementById('start-exam-form').requestSubmit();
        const started = await new Promise((resolve) => {
          const tick = () => {
            if (window.__currentExam && window.__currentExam.patientId) return resolve(true);
            if (performance.now() - startedAt > 6000) return resolve(false);
            setTimeout(tick, 50);
          };
          tick();
        });
        const ts = Date.now();
        const ok = started ? window.examSessionManager.addTherapyRecord({
          id: 'B6-ETDRS-2',
          timestamp: ts,
          gameName: 'ETDRS Distance VA',
          test_id: 'far-vision-etdrs',
          durationSeconds: 9,
          metrics: { customData: { 'OS (Mắt trái)': 0.2 } },
          opticalSettings: 'N/A',
        }) : false;
        const pollStarted = performance.now();
        let raw = [];
        while (performance.now() - pollStarted < 8000) {
          raw = await new Promise((resolve, reject) => {
            const req = indexedDB.open('vt_sync_db_v1', 1);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('outbox', 'readonly');
              const all = tx.objectStore('outbox').getAll();
              all.onsuccess = () => resolve(all.result || []);
              all.onerror = () => reject(all.error);
            };
            req.onerror = () => reject(req.error);
          });
          if (raw.filter((i) => i.kind === 'session_create').length >= 2) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        // Poll pill tới N=3 (cùng lý do race async ở lần 1).
        const pillStarted = performance.now();
        let pill = document.getElementById('pwa-network-pill');
        let pillText = pill ? pill.textContent.trim() : '';
        const expectedPill = '\u25cf Ngoại tuyến · Chờ đồng bộ: 3';
        while (performance.now() - pillStarted < 5000 && pillText !== expectedPill) {
          await new Promise((r) => setTimeout(r, 100));
          pill = document.getElementById('pwa-network-pill');
          pillText = pill ? pill.textContent.trim() : '';
        }
        return {
          started,
          patientId: window.__currentExam ? window.__currentExam.patientId : null,
          ts,
          ok,
          raw,
          pillText,
          pillState: pill ? pill.dataset.state : '',
        };
      });
      const b6Rec2Sessions = b6Rec2.raw.filter((i) => i && i.kind === 'session_create');
      const b6Rec2Patients = b6Rec2.raw.filter((i) => i && i.kind === 'patient_upsert');
      const b6Doc2 = b6Rec2Sessions.map((i) => i.docId).find((id) => id !== b6Doc1);
      check('B6 offline lần 2: outbox tăng đúng 1 item (2→3), docId KHÁC lần 1, patient vẫn dedupe 1',
        b6Rec2.started === true && b6Rec2.patientId === b6Pid && b6Rec2.ok === true &&
        b6Rec2.raw.length === 3 && b6Rec2Sessions.length === 2 &&
        b6Rec2Patients.length === 1 &&
        new Set(b6Rec2Sessions.map((i) => i.docId)).size === 2 &&
        b6Doc2 === 'B6-ETDRS-2' && b6Doc2 !== b6Doc1 &&
        b6Rec2.ts > b6Rec1.ts,
        `started=${b6Rec2.started}, pid=${b6Rec2.patientId}, items=${b6Rec2.raw.length}, ` +
        `sessions=${b6Rec2Sessions.length}, docIds=${b6Doc1}/${b6Doc2}, patients=${b6Rec2Patients.length}, ` +
        `ts=${b6Rec1.ts}→${b6Rec2.ts}`);

      check('B6 offline lần 2: pill tăng đúng "● Ngoại tuyến · Chờ đồng bộ: 3"',
        b6Rec2.pillText === '\u25cf Ngoại tuyến · Chờ đồng bộ: 3' && b6Rec2.pillState === 'offline',
        `pill="${b6Rec2.pillText}" (${b6Rec2.pillState})`);

      // ---------- 6. Online lại: tự flush ≤30s, đúng document, không trùng ----------
      const b6Expected = b6Rec2.raw.map((i) => ({
        opId: i.opId,
        kind: i.kind,
        docId: i.docId,
        patientId: i.patientId,
        clientTimestampMs: i.clientTimestampMs,
      }));
      const b6FlushT0 = Date.now();
      await b6Ctx.setOffline(false);
      await b6Page.waitForFunction(() => window.NetworkMonitor.isOnline() === true, null, { timeout: 15000 });
      const b6ExpectedSessionKeys = b6Expected
        .filter((i) => i.kind === 'session_create')
        .map((i) => i.patientId + '/' + i.docId)
        .sort();
      const collectB6Flush = async () => {
        const data = await b6Page.evaluate(async () => {
          const started = performance.now();
          let stats = await window.OfflineSyncQueue.getStats();
          while (performance.now() - started < 30000 && (stats.pendingCount > 0 || stats.failedCount > 0)) {
            await new Promise((r) => setTimeout(r, 250));
            stats = await window.OfflineSyncQueue.getStats();
          }
          const mock = window.__b6Mock;
          const setCalls = mock.setCalls.slice();
          const pill = document.getElementById('pwa-network-pill');
          return {
            queueMs: Math.round(performance.now() - started),
            stats,
            patientKeys: Object.keys(mock.patients),
            sessionKeys: Object.keys(mock.sessions),
            sessionVals: mock.sessions,
            setCalls,
            distinctSetCalls: new Set(setCalls).size,
            order: mock.order.slice(),
            pillInDom: !!pill,
            pillText: pill ? pill.textContent.trim() : '',
          };
        });
        // [FLAKE-1] Outbox về 0 nhưng pill được gỡ ở nhịp render kế tiếp →
        // chờ pill rời DOM (tối đa 5000ms) rồi mới đọc pillInDom/pillText.
        await waitForUi(b6Page, 'B6 online lại: pill "Chờ đồng bộ" rời DOM sau khi outbox về 0',
          () => !document.getElementById('pwa-network-pill'), null, 5000);
        const pillNow = await b6Page.evaluate(() => {
          const pill = document.getElementById('pwa-network-pill');
          return { pillInDom: !!pill, pillText: pill ? pill.textContent.trim() : '' };
        });
        data.pillInDom = pillNow.pillInDom;
        data.pillText = pillNow.pillText;
        return data;
      };
      let b6Flush = null;
      let b6FlushTotalMs = 0;
      let b6ActualSessionKeys = [];
      const settleB6Flush = async () => {
        b6Flush = await collectB6Flush();
        b6FlushTotalMs = Date.now() - b6FlushT0;
        b6ActualSessionKeys = b6Flush.sessionKeys.slice().sort();
        const b6OrderOk = b6Flush.order.length === 3 &&
          b6Flush.order[0].kind === 'patient' &&
          b6Flush.order.slice(1).every((o) => o.kind === 'session');
        return {
          pass: b6Flush.stats.pendingCount === 0 && b6Flush.stats.failedCount === 0 &&
            b6FlushTotalMs <= 30000 &&
            b6Flush.patientKeys.length === 1 && b6Flush.patientKeys[0] === b6Pid &&
            JSON.stringify(b6ActualSessionKeys) === JSON.stringify(b6ExpectedSessionKeys) &&
            b6Flush.setCalls.length === 3 && b6Flush.distinctSetCalls === 3 &&
            b6OrderOk === true && b6Flush.pillInDom === false,
          extra: `pending=${b6Flush.stats.pendingCount}, failed=${b6Flush.stats.failedCount}, ` +
            `autoFlush=${b6FlushTotalMs}ms (queue=${b6Flush.queueMs}ms), ` +
            `patients=${b6Flush.patientKeys.length}, sessions=${b6Flush.sessionKeys.length}, ` +
            `setCalls=${b6Flush.setCalls.length}/distinct=${b6Flush.distinctSetCalls}, ` +
            `order=${b6Flush.order.map((o) => o.kind).join('>')}, pillInDom=${b6Flush.pillInDom}`,
        };
      };
      // [FLAKE-4] Retry 1 lần: flush xong pending 0 nhưng pill còn trong DOM
      // lúc assert (pillInDom=true) — lần 2 chờ pill rời DOM rồi đọc lại.
      await checkRetry('B6 online lại: tự động xả hết outbox (pending 0) ≤30s, đúng 1 patient + 2 session, patient trước session',
        'pillInDom=true: flush xong pending 0 nhưng pill "Chờ đồng bộ" còn trong DOM lúc assert',
        settleB6Flush);

      const b6TsPreserved = b6Expected
        .filter((i) => i.kind === 'session_create')
        .every((i) => {
          const saved = b6Flush.sessionVals[i.patientId + '/' + i.docId];
          return !!saved && saved.timestampMs === i.clientTimestampMs &&
            Number(saved.timestampMs) > 1700000000000;
        });
      check('B6 online lại: timestamp giữ đúng giờ đo lúc offline (không phải giờ đồng bộ), 0 bản ghi trùng',
        b6TsPreserved === true &&
        new Set(b6ActualSessionKeys).size === b6ActualSessionKeys.length &&
        b6Flush.sessionKeys.length === 2,
        `ts=${b6Expected.filter((i) => i.kind === 'session_create').map((i) => i.clientTimestampMs).join('/')}, ` +
        `saved=${b6Flush.sessionKeys.map((k) => b6Flush.sessionVals[k].timestampMs).join('/')}`);

      const b6Idem = await b6Page.evaluate(async () => {
        await window.OfflineSyncQueue.flush();
        await window.OfflineSyncQueue.flush();
        return {
          setCalls: window.__b6Mock.setCalls.length,
          sessions: Object.keys(window.__b6Mock.sessions).length,
          patients: Object.keys(window.__b6Mock.patients).length,
          pending: (await window.OfflineSyncQueue.getStats()).pendingCount,
        };
      });
      check('B6 chống trùng: flush thêm 2 lần → 0 document mới (idempotent)',
        b6Idem.setCalls === 3 && b6Idem.sessions === 2 && b6Idem.patients === 1 && b6Idem.pending === 0,
        `setCalls=${b6Idem.setCalls}, sessions=${b6Idem.sessions}, patients=${b6Idem.patients}, pending=${b6Idem.pending}`);

      // ---------- 7. Remote QR khi offline trong context SW thật ----------
      await b6Ctx.setOffline(true);
      await b6Page.waitForFunction(() => window.NetworkMonitor.isOnline() === false, null, { timeout: 10000 });
      const b6Remote = await b6Page.evaluate(async () => {
        const logs = [];
        const orig = window.showGlobalToast;
        window.showGlobalToast = (message, type, options) => {
          logs.push(String(message));
          return orig ? orig.call(window, message, type, options) : undefined;
        };
        const started = performance.now();
        document.getElementById('remote-qr-btn').click();
        await new Promise((r) => setTimeout(r, 150));
        const ms = performance.now() - started;
        const debug = window.__remoteHost && window.__remoteHost.getDebugInfo
          ? window.__remoteHost.getDebugInfo()
          : null;
        window.showGlobalToast = orig;
        return {
          ms: Math.round(ms),
          logs,
          debug,
          panel: !!document.getElementById('remote-panel-overlay'),
        };
      });
      check('B6 offline Remote QR (context SW thật): báo ngay cần mạng <1.5s, không tạo room/panel',
        b6Remote.ms < 1500 &&
        b6Remote.logs.some((m) => /Remote điện thoại qua Internet tạm không khả dụng khi mất mạng/.test(m)) &&
        b6Remote.debug === null && b6Remote.panel === false,
        `ms=${b6Remote.ms}, toast="${(b6Remote.logs[0] || '').slice(0, 60)}", ` +
        `room=${b6Remote.debug ? b6Remote.debug.roomId : 'null'}, panel=${b6Remote.panel}`);
    } finally {
      await b6Ctx.close();
    }

    // ================================================================
    // B7 — Đồng bộ đủ exam.results (28 bài chẩn đoán) qua Outbox B4
    // Context riêng: chặn Firebase thật, stub Firestore đếm document, đo
    // offline các nhóm bài trước B7 chỉ nằm local (Ishihara/HRR/Snellen/
    // Maddox) + ETDRS (đường addTherapyRecord cũ) để chứng minh KHÔNG ghi
    // đôi. Bệnh nhân thử nghiệm 0900000007, không phải người thật.
    // ================================================================
    const b7Ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    });
    try {
      await b7Ctx.route('**/firestore.googleapis.com/**', r => r.abort());
      await b7Ctx.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
      await b7Ctx.route('**/securetoken.googleapis.com/**', r => r.abort());
      const b7Page = await b7Ctx.newPage();
      await b7Page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await b7Page.waitForFunction(
        () => !!(window.OfflineSyncQueue && window.NetworkMonitor && window.examSessionManager &&
          window.__b7SyncRegistry && window.__currentExam === null),
        null, { timeout: 15000 });
      await b7Page.waitForTimeout(600);
      await dismissCalibrationGate(b7Page);
      await b7Page.waitForTimeout(300);
      await dismissCalibrationGate(b7Page);

      // --- 30 testId menu đều có đường đồng bộ (cũ hoặc B7), không rơi bài ---
      const b7Registry = await b7Page.evaluate(() => {
        const menu = Array.from(document.querySelectorAll('.menu-item[data-test]'))
          .map((el) => el.dataset.test).filter(Boolean);
        const reg = window.__b7SyncRegistry || null;
        const routes = reg ? reg.routes : {};
        const missing = reg
          ? reg.menuTestIds.filter((id) => !routes[id] || routes[id] === 'missing')
          : ['no-registry'];
        const outside = reg ? menu.filter((id) => reg.menuTestIds.indexOf(id) === -1) : [];
        return {
          menu,
          menuCount: menu.length,
          registered: reg ? reg.menuTestIds.length : 0,
          missing,
          outside,
          routes,
          therapy: reg ? reg.therapyTestIds.length : 0,
          diagnostic: reg ? reg.diagnosticTestIds.length : 0,
          manual: reg ? reg.manualTestIds.length : 0,
        };
      });
      const b7MenuSet = new Set(b7Registry.menu);
      const b7RegSet = new Set(Object.keys(b7Registry.routes));
      const b7SameMenu = b7MenuSet.size === b7RegSet.size &&
        Array.from(b7MenuSet).every((id) => b7RegSet.has(id));
      check('B7 registry: đủ 33 testId menu (khớp DOM) đều có đường đồng bộ therapy/diagnostic/manual, không testId rơi ngoài',
        b7Registry.menuCount === 33 && b7Registry.registered === 33 &&
        b7SameMenu === true && b7Registry.missing.length === 0 && b7Registry.outside.length === 0 &&
        b7Registry.therapy >= 8 && b7Registry.diagnostic >= 16 && b7Registry.manual >= 4,
        `menu=${b7Registry.menuCount}, registered=${b7Registry.registered}, ` +
        `missing=${JSON.stringify(b7Registry.missing)}, outside=${JSON.stringify(b7Registry.outside)}, ` +
        `therapy=${b7Registry.therapy}, diagnostic=${b7Registry.diagnostic}, manual=${b7Registry.manual}`);

      // Stub Firestore + Auth (chỉ trong context test) — ghi nhận đủ payload.
      await b7Page.evaluate(() => {
        window.__b7Mock = { patients: {}, sessions: {}, order: [], setCalls: [] };
        window.__b7TsToMs = (v) => {
          if (v && typeof v.toMillis === 'function') return v.toMillis();
          if (v && typeof v.__ms === 'number') return v.__ms;
          if (v && typeof v.seconds === 'number') return v.seconds * 1000;
          return v;
        };
        window.__ensureFirebaseAuth = () => Promise.resolve('b7-test-uid');
        window.db = {
          collection: () => ({
            doc: (pid) => ({
              get: () => Promise.resolve({ exists: !!window.__b7Mock.patients[pid] }),
              set: (p) => {
                window.__b7Mock.patients[pid] = { phone: p.phone, patientName: p.patientName, yob: p.yob };
                window.__b7Mock.order.push({ kind: 'patient', id: pid });
                window.__b7Mock.setCalls.push('patient:' + pid);
                return Promise.resolve();
              },
              collection: () => ({
                doc: (docId) => ({
                  get: () => Promise.resolve({ exists: !!window.__b7Mock.sessions[pid + '/' + docId] }),
                  set: (p) => {
                    const key = pid + '/' + docId;
                    if (!window.__b7Mock.sessions[key]) {
                      window.__b7Mock.order.push({ kind: 'session', id: key });
                    }
                    window.__b7Mock.sessions[key] = {
                      id: p.id == null ? null : String(p.id),
                      gameName: p.gameName,
                      test_id: p.test_id,
                      timestampMs: window.__b7TsToMs(p.timestamp),
                      durationSeconds: Number(p.durationSeconds) || 0,
                      metrics: p.metrics || {},
                      updatedAtIsServer: p.updatedAt && typeof p.updatedAt === 'object',
                    };
                    window.__b7Mock.setCalls.push('session:' + key);
                    return Promise.resolve();
                  },
                }),
              }),
            }),
          }),
        };
      });

      await b7Ctx.setOffline(true);
      await b7Page.waitForFunction(() => window.NetworkMonitor.isOnline() === false, null, { timeout: 8000 });
      await b7Page.waitForTimeout(250);

      const b7Exam = await b7Page.evaluate(async () => {
        document.getElementById('start-exam-btn').click();
        await new Promise((r) => setTimeout(r, 200));
        document.getElementById('patient-name').value = 'Bệnh Nhân Kiểm Thử B7';
        document.getElementById('input_phone').value = '0900000007';
        document.getElementById('patient-yob').value = '1985';
        const startedAt = performance.now();
        document.getElementById('start-exam-form').requestSubmit();
        const started = await new Promise((resolve) => {
          const tick = () => {
            if (window.__currentExam && window.__currentExam.patientId) return resolve(true);
            if (performance.now() - startedAt > 6000) return resolve(false);
            setTimeout(tick, 50);
          };
          tick();
        });
        return {
          started,
          patientId: window.__currentExam ? window.__currentExam.patientId : null,
        };
      });

      const b7Measured = await b7Page.evaluate(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const fire = (detail, both) => {
          if (both) window.dispatchEvent(new CustomEvent('visionTestCompleted', { detail }));
          document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail, bubbles: true }));
        };
        const readOutbox = () => new Promise((resolve, reject) => {
          const req = indexedDB.open('vt_sync_db_v1', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('outbox', 'readonly');
            const all = tx.objectStore('outbox').getAll();
            all.onsuccess = () => resolve(all.result || []);
            all.onerror = () => reject(all.error);
          };
          req.onerror = () => reject(req.error);
        });

        // 2 nhóm sắc giác + bảng thị lực nhập tay + vận nhãn (Maddox phát
        // CẢ window và document cùng 1 detail) + ETDRS (đường cũ).
        fire({ test_type: 'Ishihara Color Test', clinical_metrics: {
          'Mắt đo': 'OD', 'Điểm sàng lọc': '12/12', 'Số bảng sai': 0 } });
        await sleep(8);
        fire({ test_type: 'Ishihara Color Test', clinical_metrics: {
          'Mắt đo': 'OS', 'Điểm sàng lọc': '10/12', 'Số bảng sai': 2 } });
        await sleep(8);
        fire({ test_type: 'HRR Color Vision (Screening)', clinical_metrics: {
          'Mắt đo': 'OU', 'Phân loại sàng lọc': 'Bình thường' } });
        await sleep(8);
        fire({ test_type: 'Snellen Chart', is_manual_entry: true, clinical_metrics: {
          'OD (Mắt phải)': '20/20', 'OS (Mắt trái)': '20/25' } });
        await sleep(8);
        fire({
          testId: 'maddox-grid',
          name: 'AC/A (via Maddox Heterophoria)',
          gameName: 'AC/A (via Maddox Heterophoria)',
          clinical_metrics: { acaRatio: 4, phoriaDist: 2, phoriaNear: 6 },
        }, true);
        await sleep(8);
        fire({ test_type: 'ETDRS Distance VA', clinical_metrics: {
          'OD (Mắt phải)': 0.1, 'OS (Mắt trái)': 0.16 } });

        let raw = [];
        const started = performance.now();
        while (performance.now() - started < 10000) {
          raw = await readOutbox();
          if (raw.filter((i) => i && i.kind === 'session_create').length >= 6) break;
          await sleep(100);
        }
        return {
          patientId: window.__currentExam ? window.__currentExam.patientId : null,
          raw,
          results: (window.__currentExam && Array.isArray(window.__currentExam.results)
            ? window.__currentExam.results : []).map((r) => ({
            test_type: r.test_type,
            testId: r.testId || null,
            timestamp: r.timestamp,
          })),
        };
      });

      const b7Sessions = b7Measured.raw.filter((i) => i && i.kind === 'session_create');
      const b7Patients = b7Measured.raw.filter((i) => i && i.kind === 'patient_upsert');
      const b7Ids = b7Sessions.map((i) => i.payload && i.payload.test_id).sort();
      const b7Count = (tid) => b7Ids.filter((x) => x === tid).length;
      const b7DocIds = b7Sessions.map((i) => i.docId);
      const b7Pid = b7Measured.patientId;
      const b7MaddoxResults = b7Measured.results.filter((r) => r.testId === 'maddox-grid').length;
      check('B7 offline: Ishihara×2/HRR/Snellen/Maddox/ETDRS → đủ 6 session_create + 1 patient, docId riêng, ETDRS chỉ 1 (không nhân đôi addTherapyRecord)',
        b7Exam.started === true && /^0900000007_/.test(b7Pid || '') &&
        b7Sessions.length === 6 && b7Patients.length === 1 &&
        new Set(b7DocIds).size === 6 &&
        b7Count('retina-ishihara') === 2 && b7Count('retina-hrr') === 1 &&
        b7Count('far-vision-snellen') === 1 && b7Count('maddox-grid') === 1 &&
        b7Count('far-vision-etdrs') === 1 &&
        b7Sessions.every((i) => {
          const isOldTherapy = !!(i.payload && i.payload.test_id === 'far-vision-etdrs');
          return i.status === 'pending' && i.priority === 2 &&
            i.patientId === b7Pid && !!i.payload && !!i.payload.gameName &&
            i.payload.timestamp === i.clientTimestampMs &&
            (isOldTherapy || i.payload.gameName.indexOf('Khám chẩn đoán') === 0);
        }),
        `pid=${b7Pid}, sessions=${b7Sessions.length}, patients=${b7Patients.length}, ` +
        `docIds=${new Set(b7DocIds).size}, testIds=${JSON.stringify(b7Ids)}, ` +
        `maddoxResults=${b7MaddoxResults} (2 event, 1 document)`);

      const b7OfflineFlush = await b7Page.evaluate(async () => {
        const before = (await window.OfflineSyncQueue.getPendingItems()).length;
        await window.OfflineSyncQueue.flush();
        const after = (await window.OfflineSyncQueue.getPendingItems()).length;
        return { before, after, pushed: Object.keys(window.__b7Mock.sessions).length };
      });
      check('B7 offline: flush() không gửi document nào, outbox giữ nguyên (7 item)',
        b7OfflineFlush.before === b7OfflineFlush.after && b7OfflineFlush.after === 7 &&
        b7OfflineFlush.pushed === 0,
        `before=${b7OfflineFlush.before}, after=${b7OfflineFlush.after}, pushed=${b7OfflineFlush.pushed}`);

      const b7Expected = b7Sessions.map((i) => ({
        key: i.patientId + '/' + i.docId,
        test_id: i.payload.test_id,
        clientTimestampMs: i.clientTimestampMs,
      }));

      await b7Ctx.setOffline(false);
      await b7Page.waitForFunction(() => window.NetworkMonitor.isOnline() === true, null, { timeout: 15000 });
      const b7Flush = await b7Page.evaluate(async () => {
        const started = performance.now();
        let stats = await window.OfflineSyncQueue.getStats();
        while (performance.now() - started < 30000 &&
          (stats.pendingCount > 0 || stats.failedCount > 0)) {
          await new Promise((r) => setTimeout(r, 250));
          stats = await window.OfflineSyncQueue.getStats();
        }
        const mock = window.__b7Mock;
        return {
          queueMs: Math.round(performance.now() - started),
          stats,
          patientKeys: Object.keys(mock.patients),
          sessionKeys: Object.keys(mock.sessions),
          sessionVals: mock.sessions,
          setCalls: mock.setCalls.slice(),
          order: mock.order.slice(),
          remaining: (await window.OfflineSyncQueue.getPendingItems()).length,
        };
      });
      const b7ActualKeys = b7Flush.sessionKeys.slice().sort();
      const b7ExpectedKeys = b7Expected.map((e) => e.key).sort();
      check('B7 online lại: xả hết outbox (pending 0), đúng 6 document, patient trước session, không thừa/thiếu',
        b7Flush.stats.pendingCount === 0 && b7Flush.stats.failedCount === 0 &&
        b7Flush.remaining === 0 && b7Flush.queueMs < 30000 &&
        b7Flush.patientKeys.length === 1 && b7Flush.patientKeys[0] === b7Pid &&
        JSON.stringify(b7ActualKeys) === JSON.stringify(b7ExpectedKeys) &&
        new Set(b7ActualKeys).size === 6 &&
        b7Flush.setCalls.length === 7 &&
        b7Flush.order[0] && b7Flush.order[0].kind === 'patient',
        `pending=${b7Flush.stats.pendingCount}, failed=${b7Flush.stats.failedCount}, ` +
        `queueMs=${b7Flush.queueMs}, patients=${b7Flush.patientKeys.length}, ` +
        `sessions=${b7Flush.sessionKeys.length}, setCalls=${b7Flush.setCalls.length}, ` +
        `order=${b7Flush.order.map((o) => o.kind).join('>')}`);

      const b7TsOk = b7Expected.every((e) => {
        const saved = b7Flush.sessionVals[e.key];
        return !!saved && saved.timestampMs === e.clientTimestampMs &&
          Number(saved.timestampMs) > 1700000000000;
      });
      const b7Idem = await b7Page.evaluate(async () => {
        await window.OfflineSyncQueue.flush();
        await window.OfflineSyncQueue.flush();
        return {
          setCalls: window.__b7Mock.setCalls.length,
          sessions: Object.keys(window.__b7Mock.sessions).length,
          pending: (await window.OfflineSyncQueue.getStats()).pendingCount,
        };
      });
      check('B7 timestamp = giờ đo gốc + chống trùng: flush thêm 2 lần không sinh document mới',
        b7TsOk === true && b7Idem.setCalls === 7 && b7Idem.sessions === 6 &&
        b7Idem.pending === 0,
        `ts=${b7Expected.map((e) => e.clientTimestampMs).join('/')}, ` +
        `setCalls=${b7Idem.setCalls}, sessions=${b7Idem.sessions}`);

      // --- Dashboard: local + Firestore không nhân đôi; 2 lần Ishihara = 2 phiên ---
      const b7Dash = await b7Page.evaluate(async () => {
        const pid = localStorage.getItem('currentPatientId');
        const mock = window.__b7Mock;
        const docs = Object.keys(mock.sessions).map((key) => {
          const s = mock.sessions[key];
          return {
            id: s.id,
            gameName: s.gameName,
            test_id: s.test_id,
            timestamp: { toDate: () => new Date(s.timestampMs) },
            durationSeconds: s.durationSeconds,
            metrics: s.metrics,
          };
        });
        const ish = docs.find((d) => d.test_id === 'retina-ishihara');
        // Bản ghi ETDRS cũng nằm trong CẢ emr_patient_sessions lẫn EMR History
        // (snapshot "Kết thúc khám") — kiểm tra đúng seenRecordKeys chống trùng
        // giữa 2 cửa sổ lưu trữ local.
        let localEtdrs = null;
        try {
          const sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
          const entry = Array.isArray(sessions)
            ? sessions.find((s) => s && s.patientId === pid) : null;
          const recs = entry && Array.isArray(entry.therapy_records) ? entry.therapy_records : [];
          localEtdrs = recs.find((r) => r && r.test_id === 'far-vision-etdrs') || null;
        } catch (e) { /* ignore */ }
        // Kết quả đo cũng nằm trong EMR History (local) — Dashboard không được
        // vẽ thêm lần nữa cho cùng kết quả.
        try {
          localStorage.setItem('vision_emr_history_v1', JSON.stringify([{
            patientId: pid,
            startTime: ish.timestamp.toDate().getTime() - 1000,
            results: [{
              test_type: 'Ishihara Color Test',
              timestamp: ish.timestamp.toDate().getTime(),
              clinical_metrics: ish.metrics,
            }],
            therapy_records: localEtdrs ? [localEtdrs] : [],
          }]));
        } catch (e) { /* ignore */ }

        const origDb = window.db;
        const snap = { forEach: (cb) => docs.forEach((d) => cb({ data: () => d })) };
        window.db = {
          collection: () => ({
            doc: () => ({
              collection: () => ({
                get: () => Promise.resolve(snap),
                orderBy: () => ({ get: () => Promise.resolve(snap) }),
              }),
            }),
          }),
        };
        if (typeof window.invalidatePatientSessionsCache === 'function') {
          window.invalidatePatientSessionsCache(pid);
        }
        await window.openDashboard();
        const select = document.getElementById('dashboard-module-select');
        const options = select ? Array.from(select.options).map((o) => ({
          value: o.value, text: (o.textContent || '').trim(),
        })) : [];
        const keyOf = (needle) => {
          const found = options.find((o) => o.text.indexOf(needle) !== -1);
          return found ? found.value : null;
        };
        const measure = (moduleKey) => {
          if (!moduleKey) return { rows: -1, title: '', datasets: 0 };
          window.renderDashboard(moduleKey);
          const cards = Array.from(document.querySelectorAll('.dashboard-chart-card'));
          let chosen = null;
          for (const card of cards) {
            const canvas = card.querySelector('canvas');
            const chart = (canvas && window.Chart && window.Chart.getChart)
              ? window.Chart.getChart(canvas) : null;
            if (chart && chart.data && chart.data.datasets && chart.data.datasets.length) {
              chosen = { card, chart };
              break;
            }
          }
          if (!chosen) return { rows: -1, title: '', datasets: 0 };
          chosen.chart.options.onClick(null, [{ datasetIndex: 0, index: 0 }]);
          const rows = document.querySelectorAll('#day-detail-body .day-detail-row').length;
          document.getElementById('day-detail-close')?.click();
          return {
            rows,
            title: (chosen.card.querySelector('h4')?.textContent || '').trim(),
            datasets: chosen.chart.data.datasets.length,
          };
        };
        const ishKey = keyOf('Ishihara');
        const comboKey = keyOf('Combo Đánh Giá Nhược Thị');
        const ishMeasure = measure(ishKey);
        const comboMeasure = measure(comboKey);
        window.db = origDb;
        if (typeof window.closeDashboard === 'function') window.closeDashboard();
        return {
          pid,
          optionTexts: options.map((o) => o.text),
          ishKey,
          comboKey,
          ishMeasure,
          comboMeasure,
        };
      });
      check('B7 Dashboard: Ishihara có trong History + Firestore vẫn 2 phiên (2 lần đo, không nhân đôi); ETDRS local+Firestore dedup theo id = 1 phiên',
        b7Dash.ishKey !== null && b7Dash.comboKey !== null &&
        b7Dash.ishMeasure.rows === 2 && b7Dash.comboMeasure.rows === 1,
        `options=${JSON.stringify(b7Dash.optionTexts.slice(0, 6))}, ` +
        `ishiharaRows=${b7Dash.ishMeasure.rows} ("${b7Dash.ishMeasure.title}"), ` +
        `comboRows=${b7Dash.comboMeasure.rows} ("${b7Dash.comboMeasure.title}")`);
    } finally {
      await b7Ctx.close();
    }

    // ================================================================
    // B9 — Remote v3 dual-transport THẬT: LAN Relay (spawn python3) song song
    // Firestore mock. Phone LAN + phone Firestore cùng thấy mirror/điều khiển;
    // rút WAN (NetworkMonitor offline) → phone LAN vẫn điều khiển.
    // Không ghi Firestore thật, không dùng dữ liệu bệnh nhân thật.
    // ================================================================
    const LAN_RELAY_SCRIPT = path.join(ROOT, 'tools/lan-relay/lan-relay.py');
    const lanPort = await getFreePort();
    let lanRelayProc = null;
    let lanRelayLog = '';
    let b9Ctx = null;
    let b9Page = null;
    let phonePage = null;
    let wanPhone = null;
    try {
      lanRelayProc = spawn('python3', [LAN_RELAY_SCRIPT, '--port', String(lanPort), '--root', ROOT], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const relayOut = (chunk) => { lanRelayLog += chunk.toString(); };
      lanRelayProc.stdout.on('data', relayOut);
      lanRelayProc.stderr.on('data', relayOut);
      const lanHealth = await waitRelayHealth(lanPort);
      const lanBase = lanHealth && lanHealth.lanUrls && lanHealth.lanUrls[0];
      const lanPageRes = lanBase ? await fetch(`${lanBase}/remote-lan.html`) : null;
      const lanPageHtml = lanPageRes && lanPageRes.ok ? await lanPageRes.text() : '';
      const fetchOk = async (rel) => {
        if (!lanBase) return false;
        try { const r = await fetch(`${lanBase}${rel}`); return !!(r && r.ok); } catch (e) { return false; }
      };
      const assetsOk = (await Promise.all([
        fetchOk('/js/remote_client.js'), fetchOk('/js/remote_protocol.js'),
        fetchOk('/js/remote_catalog.js'), fetchOk('/js/remote_ui.js'),
        fetchOk('/css/remote.css'),
      ])).every(Boolean);
      const idsOf = (html) => new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g)).map((m) => m[1]));
      const sharedIds = idsOf(fs.readFileSync(path.join(ROOT, 'remote.html'), 'utf8'));
      const lanIds = idsOf(fs.readFileSync(path.join(ROOT, 'remote-lan.html'), 'utf8'));
      const idsEqual = sharedIds.size > 20 && lanIds.size === sharedIds.size &&
        Array.from(sharedIds).every((id) => lanIds.has(id));
      check('B9 v3 relay: /health OK, LAN URL tự dò (không 127.0.0.1), phục vụ remote-lan.html dùng chung markup + client/protocol/catalog/ui/css (không CDN Firebase)',
        !!lanHealth && !!lanBase && /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(lanBase) &&
        !/^http:\/\/(127\.|0\.0\.0\.0|localhost)/.test(lanBase) &&
        !!lanPageRes && lanPageRes.ok && assetsOk &&
        /js\/remote_client\.js/.test(lanPageHtml) && !/gstatic\.com|firebase-app-compat/.test(lanPageHtml) &&
        idsEqual,
        `health=${!!lanHealth}, base=${lanBase}, page=${lanPageRes?.status}, assets=${assetsOk}, ids=${lanIds.size}/${sharedIds.size}, equal=${idsEqual}`);

      // --- Policy Chrome bắt buộc cho kiosk (LNA chặn WS, không prompt) ---
      const policyPath = path.join(ROOT, 'tools/lan-relay/chrome-policy/vision-remote-lan.json');
      let lanPolicy = null;
      try { lanPolicy = JSON.parse(fs.readFileSync(policyPath, 'utf8')); } catch (e) { lanPolicy = null; }
      const policyOk = !!lanPolicy &&
        Array.isArray(lanPolicy.LoopbackNetworkAllowedForUrls) &&
        lanPolicy.LoopbackNetworkAllowedForUrls.includes('https://app.matcauvong.com') &&
        Array.isArray(lanPolicy.LocalNetworkAllowedForUrls) &&
        lanPolicy.LocalNetworkAllowedForUrls.includes('https://app.matcauvong.com') &&
        !JSON.stringify(lanPolicy).includes('"*"');
      check('B9 v3 kiosk policy: LoopbackNetworkAllowedForUrls chỉ mở đúng origin app (Chrome 147+ chặn WS tới loopback, không prompt)',
        policyOk,
        `file=${fs.existsSync(policyPath)}, keys=${lanPolicy ? Object.keys(lanPolicy).join(',') : 'none'}, wildcard=${JSON.stringify(lanPolicy || {}).includes('"*"')}`);

      b9Ctx = await browser.newContext({
        viewport: { width: 1600, height: 900 },
        serviceWorkers: 'block',
      });
      await b9Ctx.route('https://lan-mixed.test/**', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><title>mixed</title><script>
          window.__mc = { secure: window.isSecureContext, done: false };
          try {
            var ws = new WebSocket('ws://127.0.0.1:${lanPort}/ws');
            ws.onopen = function () { window.__mc.opened = true; window.__mc.done = true; ws.close(); };
            ws.onerror = function () { window.__mc.blocked = true; window.__mc.done = true; };
          } catch (e) { window.__mc.blocked = String(e); window.__mc.done = true; }
        </script>`,
      }));
      await b9Ctx.addInitScript((port) => { window.__lanRelayPort = Number(port); }, lanPort);
      await b9Ctx.addInitScript(REMOTE_MOCK_INIT);
      await b9Ctx.route('**/firestore.googleapis.com/**', r => r.abort());
      await b9Ctx.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
      await b9Ctx.route('**/securetoken.googleapis.com/**', r => r.abort());
      await b9Ctx.route('**/www.gstatic.com/**', r => r.abort());
      const mcPage = await b9Ctx.newPage();
      await mcPage.goto('https://lan-mixed.test/', { waitUntil: 'domcontentloaded', timeout: 20000 });
      const mc = await mcPage.waitForFunction(() => window.__mc && window.__mc.done, null, { timeout: 8000 })
        .then(() => mcPage.evaluate(() => window.__mc)).catch(() => null);
      await mcPage.close();
      check('B9 v3 mixed content: trang gốc HTTPS (isSecureContext) nối ws://127.0.0.1 relay không bị CHẶN MIXED CONTENT (quyền LNA mô phỏng bằng flag test)',
        !!mc && mc.secure === true && mc.opened === true && !mc.blocked,
        `secure=${mc?.secure}, opened=${mc?.opened}, blocked=${mc?.blocked || false}`);

      b9Page = await b9Ctx.newPage();
      const b9Errors = [];
      b9Page.on('console', m => { if (m.type() === 'error') b9Errors.push(m.text().slice(0, 200)); });
      b9Page.on('pageerror', e => b9Errors.push('PAGEERROR: ' + e.message.slice(0, 200)));
      await b9Page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await waitForUi(b9Page, 'B9 v3 Host boot: RemoteHost dual LAN + Firestore online',
        () => {
          const d = window.__remoteHost?.getDebugInfo?.();
          return !!(d && d.lanOnline === true && d.firestoreOnline === true &&
            d.mode === 'dual' && d.online === true && d.links && d.links.lan && d.links.firestore);
        }, null, 25000);
      await dismissCalibrationGate(b9Page);
      await b9Page.evaluate(() => {
        if (window.__state.currentTest !== 'far-vision-etdrs') {
          document.querySelector('[data-test="far-vision-etdrs"]')?.click();
        }
      });
      await waitForUi(b9Page, 'B9 v3 Host: ETDRS render',
        () => window.__state.currentTest === 'far-vision-etdrs' &&
          document.querySelectorAll('#display-board svg').length > 0, null, 10000);
      await b9Page.evaluate(async () => {
        window.__state.stepIndex = 7;
        await window.__getTestModule('far-vision-etdrs').render(7);
      });
      await waitForUi(b9Page, 'B9 v3 Host: mirror ETDRS đẩy cả 2 kênh',
        () => {
          const d = window.__remoteHost?.getDebugInfo?.();
          return !!(d && d.lastMirror && d.lastMirror.testId === 'far-vision-etdrs');
        }, null, 10000);
      await b9Page.evaluate(() => document.getElementById('remote-qr-btn').click());
      await waitForUi(b9Page, 'B9 v3 panel: hiện 2 khối link LAN + Internet',
        () => !!document.getElementById('remote-panel-overlay') &&
          /remote-lan\.html#kiosk=/.test(document.getElementById('remote-lan-url')?.textContent || '') &&
          /remote\.html#kiosk=/.test(document.getElementById('remote-firestore-url')?.textContent || ''), null, 8000);
      const b9Host = await b9Page.evaluate(() => {
        const d = window.__remoteHost.getDebugInfo();
        return {
          debug: d,
          panelMode: document.getElementById('remote-panel-overlay')?.dataset.mode || '',
          statusMode: document.getElementById('remote-panel-status')?.dataset.mode || '',
          statusText: (document.getElementById('remote-panel-status')?.textContent || '').trim(),
          lanUrlUi: (document.getElementById('remote-lan-url')?.textContent || '').trim(),
          fsUrlUi: (document.getElementById('remote-firestore-url')?.textContent || '').trim(),
          lanQr: !!document.querySelector('#remote-lan-qr-svg svg'),
          fsQr: !!document.querySelector('#remote-firestore-qr-svg svg'),
        };
      });
      await b9Page.evaluate(() => window.__remoteHost.closePanel());
      const b9KioskId = b9Host.debug.kioskId;
      const b9Secret = b9Host.debug.secret;
      const lanLink = b9Host.debug.links.lan;
      const fsLink = b9Host.debug.links.firestore;
      const lanLinkOk = !!(lanLink && lanLink.startsWith(`${lanBase}/remote-lan.html#kiosk=`) &&
        new RegExp(`#kiosk=${b9KioskId}&k=${b9Secret}$`).test(lanLink) && !/\?/.test(lanLink));
      const fsLinkOk = !!(fsLink && /\/remote\.html#kiosk=/.test(fsLink) &&
        new RegExp(`#kiosk=${b9KioskId}&k=${b9Secret}$`).test(fsLink) && !/\?/.test(fsLink));
      check('B9 v3 dual panel: cả 2 kênh online song song, link LAN http://<IP>:port/remote-lan.html#kiosk&k + link Internet /remote.html#kiosk&k (không query), QR đủ',
        b9Host.debug.lanOnline && b9Host.debug.firestoreOnline &&
        b9Host.panelMode === 'dual' && b9Host.statusMode === 'dual' &&
        /LAN \+ Internet|song song/i.test(b9Host.statusText) &&
        b9Host.lanUrlUi === lanLink && b9Host.fsUrlUi === fsLink &&
        b9Host.lanQr && b9Host.fsQr && lanLinkOk && fsLinkOk,
        `lan=${b9Host.debug.lanOnline}, fs=${b9Host.debug.firestoreOnline}, mode=${b9Host.panelMode}/${b9Host.statusMode}, text="${b9Host.statusText}", lanOk=${lanLinkOk}, fsOk=${fsLinkOk}, qr=${b9Host.lanQr}/${b9Host.fsQr}`);

      // --- Phone LAN: kết nối zero-confirm qua WebSocket relay thật ---
      phonePage = await b9Ctx.newPage();
      await phonePage.setViewportSize({ width: 390, height: 844 });
      const phoneErrors = [];
      phonePage.on('console', m => { if (m.type() === 'error') phoneErrors.push(m.text().slice(0, 200)); });
      phonePage.on('pageerror', e => phoneErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));
      await phonePage.goto(lanLink, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await waitPhoneMirror(phonePage, 'B9 v3 LAN phone: kết nối ngay, thấy mirror ETDRS',
        () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
          !document.getElementById('remote-app')?.classList.contains('is-locked') &&
          window.__remoteClient?.mirror?.testId === 'far-vision-etdrs' &&
          document.querySelectorAll('.remote-letter').length === 5, 15000);
      const lanPair = await phonePage.evaluate(() => ({
        status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
        locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
        isLan: !!window.__remoteClient?.isLan,
        protocol: window.__remoteClient?.protocol,
        transport: window.__remoteClient?.transport?.kind,
        wsUrl: window.__remoteClient?.transport?.url || '',
        pageProtocol: location.protocol,
        pageHost: location.host,
        hash: location.hash,
        letters: Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join(''),
      }));
      const wsSameHost = (() => {
        try {
          const u = new URL(lanPair.wsUrl);
          return u.protocol === 'ws:' && u.host === lanPair.pageHost && u.pathname === '/ws';
        } catch (e) { return false; }
      })();
      const lanDialogCount = await b9Page.locator('.global-dialog-confirm:visible').count();
      const hostLetters0 = await b9Page.evaluate(() => {
        const m = window.__getTestModule('far-vision-etdrs');
        return { letters: m._letters.slice(0, m._total).join(''), row: (document.getElementById('etdrs-row-indicator')?.textContent || '').trim() };
      });
      check('B9 v3 LAN phone: zero-confirm qua ws:// cùng host với trang http, thấy mirror đúng 5 chữ + Dòng X/14, hash ẩn k=',
        /Đã kết nối/.test(lanPair.status) && !lanPair.locked &&
        lanPair.isLan && lanPair.protocol === 'v3' && lanPair.transport === 'lan' &&
        lanPair.pageProtocol === 'http:' && wsSameHost && lanDialogCount === 0 &&
        lanPair.letters === hostLetters0.letters &&
        lanPair.hash === `#kiosk=${b9KioskId}`,
        `status="${lanPair.status}", lan=${lanPair.isLan}/${lanPair.transport}/${lanPair.protocol}, ws=${lanPair.wsUrl}, page=${lanPair.pageProtocol}//${lanPair.pageHost}, dialog=${lanDialogCount}, letters=${lanPair.letters} vs ${hostLetters0.letters}, hash=${lanPair.hash}`);

      // --- Phone Firestore (mock) cùng lúc: thấy mirror + điều khiển ---
      wanPhone = await b9Ctx.newPage();
      await wanPhone.setViewportSize({ width: 390, height: 844 });
      const wanPhoneErrors = [];
      wanPhone.on('console', m => { if (m.type() === 'error') wanPhoneErrors.push(m.text().slice(0, 200)); });
      wanPhone.on('pageerror', e => wanPhoneErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));
      await wanPhone.goto(fsLink, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await waitPhoneMirror(wanPhone, 'B9 v3 Firestore phone: kết nối đồng thời, thấy mirror ETDRS',
        () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
          !document.getElementById('remote-app')?.classList.contains('is-locked') &&
          window.__remoteClient?.mirror?.testId === 'far-vision-etdrs' &&
          document.querySelectorAll('.remote-letter').length === 5, 15000);
      const fsPair = await wanPhone.evaluate(() => ({
        status: (document.getElementById('remote-status-text')?.textContent || '').trim(),
        locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
        protocol: window.__remoteClient?.protocol,
        transport: window.__remoteClient?.transport?.kind,
        letters: Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join(''),
        row: (document.getElementById('mirror-row')?.textContent || '').trim(),
      }));
      const fsDialogCount = await b9Page.locator('.global-dialog-confirm:visible').count();
      check('B9 v3 dual-transport: phone Firestore mock kết nối đồng thời với phone LAN → cùng thấy mirror 5 chữ khớp Host (0 popup)',
        /Đã kết nối/.test(fsPair.status) && !fsPair.locked &&
        fsPair.protocol === 'v3' && fsPair.transport === 'mock' &&
        fsPair.letters === hostLetters0.letters && fsPair.row === hostLetters0.row &&
        fsDialogCount === 0,
        `status="${fsPair.status}", transport=${fsPair.transport}/${fsPair.protocol}, letters=${fsPair.letters} vs ${hostLetters0.letters}, row="${fsPair.row}", dialog=${fsDialogCount}`);

      // --- Điều khiển từng kênh: LAN NEXT, Firestore PREV ---
      const stepB9 = await b9Page.evaluate(() => window.__state.stepIndex);
      await phonePage.click('#remote-next');
      const lanNextOk = await waitForUi(b9Page, 'B9 v3 LAN NEXT: Host sang bước kế tiếp',
        (s) => window.__state.stepIndex === s + 1, stepB9, 8000);
      const hostAfterLanNext = await b9Page.evaluate(() => {
        const m = window.__getTestModule('far-vision-etdrs');
        return { letters: m._letters.slice(0, m._total).join(''), row: (document.getElementById('etdrs-row-indicator')?.textContent || '').trim(), step: window.__state.stepIndex };
      });
      await waitPhoneMirror(wanPhone, 'B9 v3 Firestore phone nhận mirror sau LAN NEXT',
        (exp) => Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join('') === exp.letters &&
          (document.getElementById('mirror-row')?.textContent || '').trim() === exp.row,
        hostAfterLanNext, 8000);
      await waitPhoneMirror(phonePage, 'B9 v3 LAN phone nhận mirror sau LAN NEXT',
        (exp) => Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join('') === exp.letters &&
          (document.getElementById('mirror-row')?.textContent || '').trim() === exp.row,
        hostAfterLanNext, 8000);
      await wanPhone.click('#remote-prev');
      const fsPrevOk = await waitForUi(b9Page, 'B9 v3 Firestore PREV: Host về bước cũ',
        (s) => window.__state.stepIndex === s, stepB9, 8000);
      check('B9 v3 dual control: LAN NEXT + Firestore PREV cùng thao tác đúng Host; mirror đồng bộ tới cả 2 điện thoại',
        lanNextOk && fsPrevOk && hostAfterLanNext.step === stepB9 + 1,
        `step ${stepB9}→${hostAfterLanNext.step}→${await b9Page.evaluate(() => window.__state.stepIndex)}, lanNext=${lanNextOk}, fsPrev=${fsPrevOk}, letters=${hostAfterLanNext.letters}`);

      // --- Không PHI + relay không log nội dung ---
      await b9Page.evaluate(() => {
        window.__currentExam = {
          patientId: 'SMOKE_B9', patientName: 'Bệnh Nhân Kiểm Thử B9',
          patientYOB: '1991', results: [], therapy_records: [],
        };
        window.__remoteHost.publishMirror(undefined, { force: true });
      });
      await b9Page.waitForTimeout(700);
      const lanNoPhi = await b9Page.evaluate((kid) => {
        const d = window.__remoteHost.getDebugInfo();
        const db = JSON.parse(localStorage.getItem('__remote_mock_db_v1') || '{}');
        const ch = (db.channels || {})[`${kid}/${d.channelId}`] || {};
        return { json: JSON.stringify(ch.mirror || {}), secret: d.secret };
      }, b9KioskId);
      const phoneText = await phonePage.evaluate(() => document.body.innerText);
      const fsPhoneText = await wanPhone.evaluate(() => document.body.innerText);
      const relayLeak = /SMOKE_B9|Bệnh Nhân Kiểm Thử B9|patientName|patientId/.test(lanRelayLog) ||
        (lanNoPhi.secret && lanRelayLog.includes(lanNoPhi.secret));
      check('B9 v3: mirror Firestore mock + LAN không PHI; relay không log pairSecret/mirror/commands (chỉ log khởi động)',
        !/SMOKE_B9|Bệnh Nhân Kiểm Thử B9|patientName|patientId/i.test(lanNoPhi.json) &&
        !/SMOKE_B9|Bệnh Nhân Kiểm Thử B9/.test(phoneText) &&
        !/SMOKE_B9|Bệnh Nhân Kiểm Thử B9/.test(fsPhoneText) && !relayLeak,
        `mirrorPhi=${/SMOKE_B9|patientName|patientId/i.test(lanNoPhi.json)}, phonePhi=${/Bệnh Nhân Kiểm Thử B9/.test(phoneText)}, fsPhonePhi=${/Bệnh Nhân Kiểm Thử B9/.test(fsPhoneText)}, relayLeak=${relayLeak}, relayLogLines=${lanRelayLog.trim().split('\n').length}`);

      // --- Sai secret qua LAN: relay từ chối, điện thoại khoá ngay ---
      const wrongLanSecret = b9Secret === 'BBBBBBBBBBBBBBBBBBBBBBBB' ? 'CCCCCCCCCCCCCCCCCCCCCCCC' : 'BBBBBBBBBBBBBBBBBBBBBBBB';
      const wrongLanPhone = await b9Ctx.newPage();
      await wrongLanPhone.goto(lanLink.replace(/k=[A-Z2-9]{24}$/, `k=${wrongLanSecret}`), { waitUntil: 'domcontentloaded', timeout: 20000 });
      await waitForUi(wrongLanPhone, 'B9 v3 LAN sai secret: khoá ngay',
        () => document.getElementById('remote-app')?.classList.contains('is-locked') &&
          /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(document.getElementById('remote-lock-title')?.textContent || ''), null, 12000);
      const wrongLanState = await wrongLanPhone.evaluate(() => ({
        locked: document.getElementById('remote-app')?.classList.contains('is-locked'),
        title: (document.getElementById('remote-lock-title')?.textContent || '').trim(),
        letters: document.querySelectorAll('.remote-letter:not(.is-empty)').length,
        nextDisabled: !!document.getElementById('remote-next')?.disabled,
      }));
      const wrongLanHost = await b9Page.evaluate(() => ({
        dlg: !!document.querySelector('.global-dialog-confirm'),
        lan: window.__remoteHost?.getDebugInfo?.()?.lanOnline === true,
        fs: window.__remoteHost?.getDebugInfo?.()?.firestoreOnline === true,
      }));
      await wrongLanPhone.close();
      check('B9 v3 LAN sai secret: relay từ chối, điện thoại khoá "thu hồi hoặc thay đổi", không thấy mirror, Host vẫn dual online (0 dialog)',
        wrongLanState.locked && /Khóa Remote đã bị thu hồi hoặc thay đổi/.test(wrongLanState.title) &&
        wrongLanState.letters === 0 && wrongLanState.nextDisabled &&
        wrongLanHost.lan && wrongLanHost.fs && !wrongLanHost.dlg,
        `locked=${wrongLanState.locked}, title="${wrongLanState.title}", letters=${wrongLanState.letters}, host lan/fs=${wrongLanHost.lan}/${wrongLanHost.fs}, dlg=${wrongLanHost.dlg}`);

      // --- Giả lập rút WAN (NetworkMonitor offline): LAN vẫn điều khiển bình thường ---
      await b9Ctx.route('**/version.json*', r => r.abort());
      await b9Page.evaluate(async () => { try { await window.NetworkMonitor.checkNow('b9-wan-off'); } catch (e) { /* ignore */ } });
      await waitForUi(b9Page, 'B9 v3 rút WAN: Host Firestore offline, LAN vẫn online',
        () => {
          const d = window.__remoteHost?.getDebugInfo?.();
          return !!(d && d.firestoreOnline === false && d.lanOnline === true);
        }, null, 12000);
      const wanOffHost = await b9Page.evaluate(() => {
        const d = window.__remoteHost.getDebugInfo();
        return { wan: window.NetworkMonitor.isOnline(), lan: d.lanOnline, fs: d.firestoreOnline };
      });
      const stepWanOff = await b9Page.evaluate(() => window.__state.stepIndex);
      await phonePage.click('#remote-next');
      const lanStillWorks = await waitForUi(b9Page, 'B9 v3 rút WAN: LAN phone NEXT vẫn đổi bước trên Host',
        (s) => window.__state.stepIndex !== s, stepWanOff, 8000);
      const hostAfterWanOff = await b9Page.evaluate(() => {
        const m = window.__getTestModule('far-vision-etdrs');
        return { letters: m._letters.slice(0, m._total).join(''), row: (document.getElementById('etdrs-row-indicator')?.textContent || '').trim(), step: window.__state.stepIndex };
      });
      await waitPhoneMirror(phonePage, 'B9 v3 rút WAN: LAN phone nhận mirror mới',
        (exp) => Array.from(document.querySelectorAll('.remote-letter')).map((e) => e.dataset.letter || '').join('') === exp.letters &&
          (document.getElementById('mirror-row')?.textContent || '').trim() === exp.row,
        hostAfterWanOff, 8000);
      // Có WAN lại → Firestore tự gắn lại song song LAN.
      await b9Ctx.unroute('**/version.json*');
      await b9Page.evaluate(async () => { try { await window.NetworkMonitor.checkNow('b9-wan-on'); } catch (e) { /* ignore */ } });
      const wanRestored = await waitForUi(b9Page, 'B9 v3 có WAN lại: Host Firestore online trở lại song song LAN',
        () => {
          const d = window.__remoteHost?.getDebugInfo?.();
          return !!(d && d.firestoreOnline === true && d.lanOnline === true);
        }, null, 20000);
      check('B9 v3 rút WAN thật: NetworkMonitor offline → Firestore offline nhưng LAN phone vẫn NEXT + mirror bình thường; có WAN lại tự đồng bộ song song',
        wanOffHost.wan === false && wanOffHost.fs === false && wanOffHost.lan === true &&
        lanStillWorks && hostAfterWanOff.step !== stepWanOff &&
        wanRestored,
        `wan=${wanOffHost.wan}, host lan/fs=${wanOffHost.lan}/${wanOffHost.fs}, step ${stepWanOff}→${hostAfterWanOff.step}, lanWorks=${lanStillWorks}, restored=${wanRestored}`);

      const realB9Errors = b9Errors.filter(e =>
        !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|network-request-failed|ERR_FAILED|Failed to fetch|network|permission-denied|Service Worker|serviceWorker|ERR_CONNECTION_REFUSED|WebSocket connection to .* failed|version\.json/i.test(e));
      const realPhoneErrors = phoneErrors.filter(e =>
        !/favicon|Deprecation|network|Failed to fetch|ERR_FAILED|ERR_CONNECTION_REFUSED|WebSocket connection to .* failed/i.test(e));
      const realWanPhoneErrors = wanPhoneErrors.filter(e =>
        !/favicon|Deprecation|network|Failed to fetch|ERR_FAILED|ERR_CONNECTION_REFUSED/i.test(e));
      check('B9 v3 LAN pages: không lỗi console nghiêm trọng (host + phone LAN + phone Firestore)',
        realB9Errors.length === 0 && realPhoneErrors.length === 0 && realWanPhoneErrors.length === 0,
        (realB9Errors.length || realPhoneErrors.length || realWanPhoneErrors.length)
          ? [...realB9Errors.slice(0, 2), ...realPhoneErrors.slice(0, 2), ...realWanPhoneErrors.slice(0, 2)].join(' | ')
          : 'sạch');
    } finally {
      try { if (wanPhone) await wanPhone.close(); } catch (e) { /* ignore */ }
      try { if (phonePage) await phonePage.close(); } catch (e) { /* ignore */ }
      try { if (b9Page) await b9Page.close(); } catch (e) { /* ignore */ }
      if (lanRelayProc && lanRelayProc.exitCode === null) {
        try { lanRelayProc.kill('SIGKILL'); } catch (e) { /* ignore */ }
      }
      if (b9Ctx) await b9Ctx.close().catch(() => {});
    }

    // ================================================================
    // Pre-B9 Đợt B1 — #1 HUD chuẩn dùng chung + #6 phím S lưu thống nhất
    // ================================================================
    await page.bringToFront();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      document.querySelectorAll('.global-dialog-overlay').forEach((el) => el.remove());
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
      if (typeof window.ensureDiagnosticWorkspace === 'function') window.ensureDiagnosticWorkspace();
      document.activeElement?.blur?.();
    });
    await page.waitForTimeout(200);

    // #1 — 4 bài Khuôn A đại diện: top thông tin 1 hàng nhạt (0 control),
    // dưới thao tác có hint tối thiểu + link docs; docs HTTP 200 & trong precache.
    const b1Hud = [];
    for (const tid of ['far-vision-etdrs', 'far-vision-snellen', 'retina-ishihara', 'far-vision-auto-distance-va']) {
      await openTest(tid);
      if (tid === 'far-vision-auto-distance-va') {
        await page.evaluate(() => window.__getTestModule('far-vision-auto-distance-va')._startTest());
      }
      await page.waitForTimeout(350);
      b1Hud.push(await page.evaluate((id) => {
        const top = document.querySelector('.vt-hud--top');
        const bottom = document.querySelector('.vt-hud-bottom');
        const docs = bottom
          ? Array.from(bottom.querySelectorAll('a[href]')).find((a) => /\/docs\//.test(a.getAttribute('href') || ''))
          : null;
        const hint = bottom
          ? (bottom.querySelector('.vt-hud-bottom__hint, .va-hud-hint, .etdrs-panel__note, .ishihara-score-note')?.textContent || '').trim()
          : '';
        const cs = top ? getComputedStyle(top) : null;
        return {
          id,
          top: !!top,
          bottom: !!bottom,
          topInteractive: top ? top.querySelectorAll('button, select, input, textarea, a').length : -1,
          topClass: top?.className || '',
          topBg: cs ? cs.backgroundColor : '',
          topColor: cs ? cs.color : '',
          bottomActions: bottom ? bottom.querySelectorAll('button, select, input, a').length : 0,
          hintLen: hint.length,
          docsHref: docs ? docs.getAttribute('href') : '',
          docsText: docs ? (docs.textContent || '').trim() : '',
        };
      }, tid));
    }
    const b1HudOk = b1Hud.length === 4 && b1Hud.every((r) =>
      r.top && r.bottom && /vt-hud--top/.test(r.topClass) &&
      r.topInteractive === 0 && r.bottomActions > 0 && r.hintLen > 0 &&
      r.topBg === 'rgb(248, 250, 252)' && r.topColor === 'rgb(71, 85, 105)' &&
      r.docsHref && /Hướng dẫn/.test(r.docsText));
    check('Pre-B9 B1 #1: 4 bài Khuôn A đại diện (ETDRS/Snellen/Ishihara/Auto VA) — HUD trên 1 hàng nhạt 0 control, HUD dưới thao tác + hint + link docs',
      b1HudOk,
      b1Hud.map((r) => `${r.id}:top=${r.top}/ctl=${r.topInteractive}/bg=${r.topBg}/bottom=${r.bottom}/act=${r.bottomActions}/hint=${r.hintLen}/docs=${r.docsHref}`).join(' | '));

    const b1DocHrefs = Array.from(new Set(b1Hud.map((r) => r.docsHref).filter(Boolean)));
    const b1Docs = await page.evaluate(async (hrefs) => {
      const statuses = {};
      for (const href of hrefs) {
        try {
          const res = await fetch(href, { cache: 'no-store' });
          statuses[href] = res.status;
        } catch (e) {
          statuses[href] = 0;
        }
      }
      let precache = '';
      try { precache = await (await fetch('/sw-precache.js', { cache: 'no-store' })).text(); } catch (e) { precache = ''; }
      return {
        statuses,
        all200: hrefs.every((h) => statuses[h] === 200),
        inPrecache: hrefs.every((h) => precache.includes(`'${h}'`)),
      };
    }, b1DocHrefs);
    check('Pre-B9 B1 #1: link docs trong HUD dưới trả HTTP 200 và có trong sw-precache (offline không 404)',
      b1DocHrefs.length >= 3 && b1Docs.all200 && b1Docs.inPrecache,
      `hrefs=${b1DocHrefs.join(', ')}, status=${JSON.stringify(b1Docs.statuses)}, inPrecache=${b1Docs.inPrecache}`);

    // #6 — Phím S lưu kết quả module thường (ETDRS), không kích hoạt khi
    // focus INPUT/SELECT/TEXTAREA hoặc modal mở, không lưu đúp.
    await openTest('far-vision-etdrs');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_B1', patientName: 'Smoke B1', results: [], therapy_records: [] };
      window.__b1EtdrsCaps = [];
      window.__b1EtdrsL = (e) => {
        if (e.detail && e.detail.test_type === 'ETDRS Distance VA') window.__b1EtdrsCaps.push(e.detail);
      };
      document.addEventListener('visionTestCompleted', window.__b1EtdrsL);
      const m = window.__getTestModule('far-vision-etdrs');
      m._resetSession();
      return m.render(0);
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      document.querySelector('.etdrs-score-btn[data-correct="3"]')?.click();
      ['input', 'select', 'textarea'].forEach((tag) => {
        const el = document.createElement(tag);
        el.id = `b1-guard-${tag}`;
        if (tag === 'select') {
          const o = document.createElement('option');
          o.value = 'x'; o.textContent = 'x'; el.appendChild(o);
        }
        el.style.cssText = 'position:fixed;left:4px;top:4px;width:80px;height:30px;z-index:9999;';
        document.body.appendChild(el);
      });
      document.getElementById('b1-guard-input')?.focus();
    });
    await page.keyboard.press('s');
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getElementById('b1-guard-select')?.focus());
    await page.keyboard.press('s');
    await page.waitForTimeout(150);
    await page.evaluate(() => document.getElementById('b1-guard-textarea')?.focus());
    await page.keyboard.press('s');
    await page.waitForTimeout(150);
    const b1EditableGuard = await page.evaluate(() => ({
      caps: (window.__b1EtdrsCaps || []).length,
      saved: !!window.__getTestModule('far-vision-etdrs')._saved,
    }));

    await page.evaluate(() => {
      ['input', 'select', 'textarea'].forEach((tag) => document.getElementById(`b1-guard-${tag}`)?.remove());
      const modal = document.createElement('div');
      modal.id = 'b1-temp-modal';
      modal.className = 'exam-modal';
      modal.style.cssText = 'position:fixed;inset:0;display:block;width:320px;height:240px;z-index:200;background:#fff;';
      document.body.appendChild(modal);
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    await page.waitForTimeout(200);
    const b1ModalGuard = await page.evaluate(() => ({
      caps: (window.__b1EtdrsCaps || []).length,
      saved: !!window.__getTestModule('far-vision-etdrs')._saved,
    }));
    await page.evaluate(() => {
      document.getElementById('b1-temp-modal')?.remove();
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    await page.waitForTimeout(300);
    const b1EtdrsSaved = await page.evaluate(() => ({
      caps: (window.__b1EtdrsCaps || []).length,
      saved: !!window.__getTestModule('far-vision-etdrs')._saved,
      label: (document.getElementById('etdrs-save-btn')?.textContent || '').trim(),
    }));
    await page.keyboard.press('s');
    await page.waitForTimeout(200);
    const b1EtdrsDouble = await page.evaluate(() => (window.__b1EtdrsCaps || []).length);
    await page.evaluate(() => {
      if (window.__b1EtdrsL) document.removeEventListener('visionTestCompleted', window.__b1EtdrsL);
      window.__b1EtdrsL = null;
    });
    check('Pre-B9 B1 #6: S không kích hoạt khi focus INPUT/SELECT/TEXTAREA hoặc modal mở (ETDRS chưa lưu)',
      b1EditableGuard.caps === 0 && !b1EditableGuard.saved &&
      b1ModalGuard.caps === 0 && !b1ModalGuard.saved,
      `editable=${JSON.stringify(b1EditableGuard)}, modal=${JSON.stringify(b1ModalGuard)}`);
    check('Pre-B9 B1 #6: phím S lưu kết quả module thường (ETDRS) đúng 1 lần, bấm lại không lưu đúp',
      b1EtdrsSaved.caps === 1 && b1EtdrsSaved.saved &&
      /Đã lưu/.test(b1EtdrsSaved.label) && b1EtdrsDouble === 1,
      `saved=${JSON.stringify(b1EtdrsSaved)}, afterSecondS=${b1EtdrsDouble}`);

    // #6 — customControls: Auto Distance VA màn kết quả dùng S để lưu.
    await openTest('far-vision-auto-distance-va');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__currentExam = null;
      window.__b1AutoCaps = [];
      window.__b1AutoL = (e) => {
        if (e.detail && e.detail.test_type === 'Auto Distance VA') window.__b1AutoCaps.push(e.detail);
      };
      document.addEventListener('visionTestCompleted', window.__b1AutoL);
      const m = window.__getTestModule('far-vision-auto-distance-va');
      m._results = { OD: 0.30, OS: 0.40 };
      m._finishTest();
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_B1', patientName: 'Smoke B1', results: [], therapy_records: [] };
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    await page.waitForTimeout(350);
    const b1AutoSaved = await page.evaluate(() => ({
      customControls: !!window.__getTestModule('far-vision-auto-distance-va').customControls,
      caps: (window.__b1AutoCaps || []).length,
      saved: !!window.__getTestModule('far-vision-auto-distance-va')._saved,
      badge: (document.querySelector('[data-test="auto-va-distance-save-state"]')?.textContent || '').trim(),
    }));
    await page.evaluate(() => {
      if (window.__b1AutoL) document.removeEventListener('visionTestCompleted', window.__b1AutoL);
      window.__b1AutoL = null;
    });
    check('Pre-B9 B1 #6: phím S lưu kết quả module customControls (Auto Distance VA) đúng 1 lần',
      b1AutoSaved.customControls && b1AutoSaved.caps === 1 && b1AutoSaved.saved &&
      b1AutoSaved.badge === 'Đã lưu ✓',
      JSON.stringify(b1AutoSaved));

    // #6 — Định thị Phase 3 giữ S=Steady; S chỉ lưu ở màn kết quả.
    await page.evaluate(() => { localStorage.removeItem('hide-fixation-guide'); });
    await openTest('dynamic-fixation');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_B1', patientName: 'Smoke B1', results: [], therapy_records: [] };
      window.__b1DfxCaps = [];
      window.__b1DfxL = (e) => {
        if (e.detail && e.detail.testId === 'dynamic-fixation') window.__b1DfxCaps.push(e.detail);
      };
      document.addEventListener('visionTestCompleted', window.__b1DfxL);
      document.getElementById('start-test-btn')?.click();
    });
    await waitForUi(page, 'Pre-B9 B1 Định thị: Phase 2 sẵn sàng',
      () => !!document.querySelector('[data-test="dfx-finish-btn"]'), null, 6000);
    await page.evaluate(() => document.querySelector('[data-test="dfx-finish-btn"]')?.click());
    await waitForUi(page, 'Pre-B9 B1 Định thị: Phase 3 chấm điểm sẵn sàng',
      () => !!document.getElementById('save-grading-btn'), null, 6000);
    await page.waitForTimeout(200);
    const b1DfxSteadyBefore = await page.evaluate(() => !!window.__getTestModule('dynamic-fixation')._csmGrades.steady);
    await page.keyboard.press('s');
    await page.waitForTimeout(200);
    const b1DfxPhase3 = await page.evaluate(() => ({
      steady: !!window.__getTestModule('dynamic-fixation')._csmGrades.steady,
      saved: !!window.__getTestModule('dynamic-fixation')._saved,
      caps: (window.__b1DfxCaps || []).length,
      grading: !!document.getElementById('save-grading-btn'),
      result: !!document.getElementById('dfx-result-save-btn'),
    }));
    await page.evaluate(() => {
      window.__currentExam = null;
      document.getElementById('save-grading-btn')?.click();
    });
    await page.waitForTimeout(300);
    const b1DfxResultReady = await page.evaluate(() => ({
      result: !!document.getElementById('dfx-result-save-btn'),
      saved: !!window.__getTestModule('dynamic-fixation')._saved,
    }));
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_B1', patientName: 'Smoke B1', results: [], therapy_records: [] };
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    await page.waitForTimeout(300);
    const b1DfxSaved = await page.evaluate(() => ({
      saved: !!window.__getTestModule('dynamic-fixation')._saved,
      caps: (window.__b1DfxCaps || []).length,
      badge: (document.querySelector('[data-test="dfx-save-state"]')?.textContent || '').trim(),
    }));
    await page.evaluate(() => {
      if (window.__b1DfxL) document.removeEventListener('visionTestCompleted', window.__b1DfxL);
      window.__b1DfxL = null;
    });
    check('Pre-B9 B1 #6: Định thị Phase 3 giữ S=Steady (không lưu), S chỉ lưu ở màn kết quả',
      b1DfxPhase3.steady !== b1DfxSteadyBefore && !b1DfxPhase3.saved &&
      b1DfxPhase3.caps === 0 && b1DfxPhase3.grading && !b1DfxPhase3.result &&
      b1DfxResultReady.result && !b1DfxResultReady.saved &&
      b1DfxSaved.saved && b1DfxSaved.caps === 1 && b1DfxSaved.badge === 'Đã lưu ✓',
      `phase3 before=${b1DfxSteadyBefore} after=${b1DfxPhase3.steady}/saved=${b1DfxPhase3.saved}/caps=${b1DfxPhase3.caps}/result=${b1DfxPhase3.result}, ` +
      `resultReady=${JSON.stringify(b1DfxResultReady)}, saved=${JSON.stringify(b1DfxSaved)}`);

    // ================================================================
    // Pre-B9 Đợt B2 — #5 Trục loạn thị HUD phải + #9 Ishihara kết quả khi lưu
    // + áp chuẩn HUD B1 / phím S cho các bài HUD/sidepanel còn lại
    // ================================================================

    // #5 — đồng hồ vuông (|w-h| ≤ 1), HUD cạnh phải desktop, xếp dọc 390×844.
    const b2Astig = [];
    for (const vp of [{ w: 1920, h: 1080 }, { w: 390, h: 844 }]) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.waitForTimeout(200);
      await openTest('astigmatism');
      await page.waitForTimeout(550);
      b2Astig.push(await page.evaluate((w) => {
        const stage = document.querySelector('.astig-stage');
        const canvas = document.querySelector('.astig-stage .astig-canvas');
        const info = document.querySelector('.astig-info');
        const cr = canvas ? canvas.getBoundingClientRect() : null;
        const sr = stage ? stage.getBoundingClientRect() : null;
        const ir = info ? info.getBoundingClientRect() : null;
        return {
          w,
          canvasW: cr ? cr.width : 0,
          canvasH: cr ? cr.height : 0,
          diff: cr ? Math.abs(cr.width - cr.height) : 999,
          rightOfStage: !!(ir && sr && ir.left >= sr.right - 1),
          belowStage: !!(ir && sr && ir.top >= sr.bottom - 1),
          noOverlap: !!(ir && cr && !(ir.left < cr.right && ir.right > cr.left && ir.top < cr.bottom && ir.bottom > cr.top)),
          topHud: !!document.querySelector('.astig-info .vt-hud--top'),
          docs: !!document.querySelector('[data-test="astig-doc-link"]'),
          hintS: /S\s*lưu/i.test((document.querySelector('.astig-info')?.textContent || '')),
        };
      }, vp.w));
    }
    const b2AstigDesktop = b2Astig[0];
    const b2AstigMobile = b2Astig[1];
    check('Pre-B9 B2 #5: Trục loạn thị HUD cạnh phải như Schober, đồng hồ tròn |w-h|≤1 ở desktop + 390×844',
      b2AstigDesktop.canvasW > 0 && b2AstigDesktop.diff <= 1.5 &&
      b2AstigDesktop.rightOfStage && b2AstigDesktop.noOverlap &&
      b2AstigMobile.canvasW > 0 && b2AstigMobile.diff <= 1.5 &&
      b2AstigMobile.belowStage && b2AstigMobile.noOverlap &&
      b2AstigDesktop.topHud && b2AstigDesktop.docs && b2AstigDesktop.hintS,
      `desktop=${b2AstigDesktop.canvasW.toFixed(0)}×${b2AstigDesktop.canvasH.toFixed(0)} diff=${b2AstigDesktop.diff.toFixed(2)} right=${b2AstigDesktop.rightOfStage} ` +
      `| 390=${b2AstigMobile.canvasW.toFixed(0)}×${b2AstigMobile.canvasH.toFixed(0)} diff=${b2AstigMobile.diff.toFixed(2)} below=${b2AstigMobile.belowStage} overlap=${!b2AstigMobile.noOverlap}`);

    // #9 — bấm Lưu Ishihara đồng thời hiện bảng điểm + phân loại + bảng sai.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(200);
    await openTest('retina-ishihara');
    await page.waitForTimeout(400);
    await page.evaluate((marks) => {
      window.__currentExam = { patientId: 'SMOKE_B2', patientName: 'Smoke B2', results: [], therapy_records: [] };
      const m = window.__getTestModule('retina-ishihara');
      m._selectedEye = 'OD';
      m._marksByEye.OD = { ...marks };
      m._viewMode = 'slider';
      m._savedKeys = new Set();
      window.__state.stepIndex = 0;
      m.render(0);
    }, ishiharaMarksAbnormal);
    await page.waitForTimeout(300);
    const b2IshBefore = await page.evaluate(() => ({
      summary: !!document.querySelector('[data-test="ishihara-saved-result"]'),
    }));
    await page.evaluate(() => document.getElementById('ishihara-save-btn')?.click());
    await page.waitForTimeout(450);
    const b2IshAfter = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-test="ishihara-saved-wrong-table"] tbody tr')]
        .map((tr) => (tr.textContent || '').replace(/\s+/g, ' ').trim());
      return {
        visible: !!document.querySelector('[data-test="ishihara-saved-result"]'),
        score: (document.querySelector('[data-test="ishihara-saved-score"]')?.textContent || '').trim(),
        cls: (document.querySelector('[data-test="ishihara-saved-class"]')?.textContent || '').trim(),
        axis: (document.querySelector('[data-test="ishihara-saved-axis"]')?.textContent || '').trim(),
        table: !!document.querySelector('[data-test="ishihara-saved-wrong-table"]'),
        rows,
      };
    });
    check('Pre-B9 B2 #9: Ishihara bấm Lưu đồng thời show kết quả (điểm 7/11 + phân loại + bảng sai) cho bác sĩ nhìn nhanh',
      !b2IshBefore.summary && b2IshAfter.visible && b2IshAfter.table &&
      b2IshAfter.score === '7/11' && /Bất thường/.test(b2IshAfter.cls) &&
      /Protan/.test(b2IshAfter.axis) && b2IshAfter.rows.length === 4 &&
      b2IshAfter.rows.some((r) => /Bảng 2/.test(r) && /Nhầm Đỏ-Lục/.test(r)) &&
      b2IshAfter.rows.some((r) => /Bảng 4/.test(r)),
      `before=${b2IshBefore.summary}, after=${JSON.stringify(b2IshAfter)}`);

    // Áp chuẩn HUD B1 (top/bottom + docs + hint S) cho các bài HUD/sidepanel còn lại.
    const b2Remaining = [
      'schober-heterophoria', 'binocular', 'astigmatism', 'jcc-simulation',
      'dynamic-vergence', 'near-vision-npoint', 'retina-pelli-robson',
      'retina-amsler', 'neuro-duochrome', 'accommodation', 'retina-hrr',
      'color-vision-d15', 'neuro-red-desat',
    ];
    const b2HudRows = [];
    for (const tid of b2Remaining) {
      await openTest(tid);
      await page.waitForTimeout(280);
      b2HudRows.push(await page.evaluate((id) => {
        const board = document.getElementById('display-board');
        const text = (board?.textContent || '').replace(/\s+/g, ' ');
        const docs = board ? board.querySelector('a[href*="/docs/"]') : null;
        return {
          id,
          rendered: !!board && board.childElementCount > 0,
          hud: !!board?.querySelector('.vt-hud--top, .vt-hud-bottom, .vt-hud-bottom--row'),
          docs: !!docs,
          docsHref: docs ? docs.getAttribute('href') : '',
          hintS: /S\s*lưu/i.test(text),
        };
      }, tid));
    }
    check('Pre-B9 B2: các bài HUD/sidepanel còn lại đã áp chuẩn B1 — có HUD class, link docs và hint phím S',
      b2HudRows.length === b2Remaining.length && b2HudRows.every((r) =>
        r.rendered && r.hud && r.docs && /\/docs\//.test(r.docsHref) && r.hintS),
      b2HudRows.map((r) => `${r.id}:hud=${r.hud}/docs=${r.docs}/S=${r.hintS}`).join(' | '));

    // Phím S lưu kết quả trên một bài sidepanel còn lại (Trục loạn thị).
    await openTest('astigmatism');
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      window.__currentExam = { patientId: 'SMOKE_B2', patientName: 'Smoke B2', results: [], therapy_records: [] };
      window.__b2AstigCaps = [];
      window.__b2AstigL = (e) => {
        if (e.detail && e.detail.testId === 'astigmatism') window.__b2AstigCaps.push(e.detail);
      };
      document.addEventListener('visionTestCompleted', window.__b2AstigL);
      const m = window.__getTestModule('astigmatism');
      const c = m._canvas;
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        clientX: r.left + r.width / 2 + r.width * 0.3,
        clientY: r.top + r.height / 2,
      }));
      document.activeElement?.blur?.();
    });
    await page.waitForTimeout(300);
    await page.keyboard.press('s');
    await page.waitForTimeout(350);
    const b2AstigSaved = await page.evaluate(() => ({
      caps: (window.__b2AstigCaps || []).length,
      saved: !!window.__getTestModule('astigmatism')._saved,
      state: document.getElementById('astig-save-btn')?.dataset.saveState || '',
      label: (document.getElementById('astig-save-btn')?.textContent || '').trim(),
    }));
    await page.evaluate(() => {
      if (window.__b2AstigL) document.removeEventListener('visionTestCompleted', window.__b2AstigL);
      window.__b2AstigL = null;
    });
    check('Pre-B9 B2: phím S lưu kết quả trên bài sidepanel còn lại (Trục loạn thị) đúng 1 lần + nút "Đã lưu ✓"',
      b2AstigSaved.caps === 1 && b2AstigSaved.saved &&
      b2AstigSaved.state === 'saved' && /Đã lưu/.test(b2AstigSaved.label),
      JSON.stringify(b2AstigSaved));

    // ================================================================
    // Pre-B9 Đợt D1 — #11 Maddox Grid: sidebar ẩn mặc định + nút góc dưới phải
    // ================================================================
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => {
      if (typeof window.getCalibrationScreenFingerprint === 'function') {
        localStorage.setItem('vision-therapy-cc-fingerprint', window.getCalibrationScreenFingerprint());
      }
    });
    await page.waitForTimeout(150);
    const maddoxErrStart = consoleErrors.length;
    await openTest('maddox-grid');
    await page.waitForTimeout(1150);
    const d1MaddoxHidden = await page.evaluate(() => {
      const panel = document.querySelector('[data-test="maddox-panel"]');
      const toggle = document.querySelector('[data-test="maddox-panel-toggle"]');
      const tr = toggle ? toggle.getBoundingClientRect() : null;
      return {
        panel: !!panel,
        hidden: !!panel && panel.hidden && getComputedStyle(panel).display === 'none',
        toggle: !!toggle,
        toggleRect: tr ? { right: tr.right, bottom: tr.bottom, w: tr.width, h: tr.height } : null,
        expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
        canvas: !!document.querySelector('#display-board canvas'),
      };
    });
    await page.evaluate(() => document.querySelector('[data-test="maddox-panel-toggle"]')?.click());
    await page.waitForTimeout(150);
    const d1MaddoxShown = await page.evaluate(() => {
      const panel = document.querySelector('[data-test="maddox-panel"]');
      const toggle = document.querySelector('[data-test="maddox-panel-toggle"]');
      const pr = panel ? panel.getBoundingClientRect() : null;
      const tr = toggle ? toggle.getBoundingClientRect() : null;
      return {
        visible: !!panel && !panel.hidden && getComputedStyle(panel).display !== 'none' && pr.width > 0 && pr.height > 0,
        expanded: toggle?.getAttribute('aria-expanded'),
        label: (toggle?.textContent || '').trim(),
        noOverlapToggle: !!(pr && tr && pr.bottom <= tr.top + 1),
      };
    });
    await page.evaluate(() => document.querySelector('[data-test="maddox-panel-toggle"]')?.click());
    await page.waitForTimeout(120);
    const d1MaddoxHideAgain = await page.evaluate(() => {
      const panel = document.querySelector('[data-test="maddox-panel"]');
      const toggle = document.querySelector('[data-test="maddox-panel-toggle"]');
      return {
        hidden: !!panel && panel.hidden && getComputedStyle(panel).display === 'none',
        expanded: toggle?.getAttribute('aria-expanded'),
        label: (toggle?.textContent || '').trim(),
      };
    });
    const d1MaddoxPollErrs = consoleErrors.slice(maddoxErrStart).filter((e) => /\[MaddoxGrid\]/.test(e));
    check('Pre-B9 D1 #11: Maddox Grid sidebar ẩn mặc định, nút hiện/ẩn góc dưới phải, không che lưới; polling IPD khi ẩn không lỗi',
      d1MaddoxHidden.panel && d1MaddoxHidden.hidden && d1MaddoxHidden.toggle && d1MaddoxHidden.canvas &&
      d1MaddoxHidden.toggleRect.right >= 1920 - 40 && d1MaddoxHidden.toggleRect.bottom >= 1080 - 40 &&
      d1MaddoxHidden.toggleRect.w >= 44 && d1MaddoxHidden.toggleRect.h >= 44 &&
      d1MaddoxShown.visible && d1MaddoxShown.expanded === 'true' && d1MaddoxShown.label === 'Ẩn bảng' &&
      d1MaddoxShown.noOverlapToggle &&
      d1MaddoxHideAgain.hidden && d1MaddoxHideAgain.expanded === 'false' && d1MaddoxHideAgain.label === 'Hiện bảng' &&
      d1MaddoxPollErrs.length === 0,
      `hidden=${JSON.stringify(d1MaddoxHidden)}, shown=${JSON.stringify(d1MaddoxShown)}, again=${JSON.stringify(d1MaddoxHideAgain)}, pollErrs=${d1MaddoxPollErrs.length}`);

    // Space đổi xa/gần không cần mở sidebar; HUD hiện khoảng cách; chặn khi focus input/nút.
    const mdxSpaceErrStart = consoleErrors.length;
    const mdxSpaceBefore = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
      panelHidden: document.querySelector('[data-test="maddox-panel"]')?.hidden === true,
    }));
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const mdxSpaceNear = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
      panelHidden: document.querySelector('[data-test="maddox-panel"]')?.hidden === true,
      nearPressed: document.getElementById('btn-mode-near')?.getAttribute('aria-pressed') === 'true',
      farPressed: document.getElementById('btn-mode-far')?.getAttribute('aria-pressed') === 'true',
    }));
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const mdxSpaceFar = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
      farPressed: document.getElementById('btn-mode-far')?.getAttribute('aria-pressed') === 'true',
    }));
    await page.evaluate(() => document.querySelector('[data-test="maddox-panel-toggle"]')?.click());
    await page.waitForTimeout(150);
    const mdxDefaults = await page.evaluate(() => ({
      far: document.getElementById('sel-far-dist')?.value,
      near: document.getElementById('sel-near-dist')?.value,
    }));
    await page.selectOption('#sel-near-dist', '30');
    await page.evaluate(() => document.getElementById('btn-mode-near')?.click());
    await page.waitForTimeout(150);
    const mdxNear30 = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
    }));
    await page.focus('#maddox-ipd');
    await page.keyboard.press('Space');
    await page.waitForTimeout(120);
    const mdxBlockedInput = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
      nearPressed: document.getElementById('btn-mode-near')?.getAttribute('aria-pressed') === 'true',
    }));
    await page.focus('[data-test="maddox-panel-toggle"]');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const mdxBlockedButton = await page.evaluate(() => ({
      hud: (document.querySelector('[data-test="maddox-distance-hud"]')?.textContent || '').trim(),
      panelHidden: document.querySelector('[data-test="maddox-panel"]')?.hidden === true,
    }));
    await page.evaluate(() => {
      const nearSel = document.getElementById('sel-near-dist');
      if (nearSel) nearSel.value = '40';
      document.getElementById('btn-mode-far')?.click();
      const farSel = document.getElementById('sel-far-dist');
      if (farSel) farSel.value = '400';
    });
    await page.waitForTimeout(120);
    const mdxSpaceErrs = consoleErrors.slice(mdxSpaceErrStart).filter((e) => /\[MaddoxGrid\]/.test(e));
    check('Maddox Space: đổi Xa 4m/Gần 40cm không mở sidebar, HUD cập nhật, chặn khi focus input/nút',
      /Xa 4m/.test(mdxSpaceBefore.hud) && mdxSpaceBefore.panelHidden &&
      /Gần 40cm/.test(mdxSpaceNear.hud) && mdxSpaceNear.panelHidden &&
      mdxSpaceNear.nearPressed && !mdxSpaceNear.farPressed &&
      /Xa 4m/.test(mdxSpaceFar.hud) && mdxSpaceFar.farPressed &&
      mdxDefaults.far === '400' && mdxDefaults.near === '40' &&
      /Gần 30cm/.test(mdxNear30.hud) &&
      /Gần 30cm/.test(mdxBlockedInput.hud) && mdxBlockedInput.nearPressed &&
      /Gần 30cm/.test(mdxBlockedButton.hud) && mdxBlockedButton.panelHidden &&
      mdxSpaceErrs.length === 0,
      `before=${JSON.stringify(mdxSpaceBefore)}, near=${JSON.stringify(mdxSpaceNear)}, far=${JSON.stringify(mdxSpaceFar)}, def=${JSON.stringify(mdxDefaults)}, near30=${JSON.stringify(mdxNear30)}, input=${JSON.stringify(mdxBlockedInput)}, button=${JSON.stringify(mdxBlockedButton)}`);

    // ================================================================
    // Docs 33/33 — Đủ 33 link "📖 Hướng dẫn" riêng, HTTP 200, trong precache,
    // không trỏ overview.html; 390×844 Pelli-Robson hiện nút & Heidi/Fixation không chấm nhầm.
    // A6 Đợt 4: nâng 29 → 30 (bổ sung bài thứ 30 emr-refraction-summary — Tóm tắt Khúc xạ & Hai mắt).
    // A2 Đợt 4: nâng 30 → 31 (bổ sung bài thứ 31 binocular-near-assessment — CISS · NPC · NRA/PRA).
    // A4 Đợt 3: nâng 31 → 32 (bổ sung bài thứ 32 binocular-aniseikonia-cyclotorsion — Aniseikonia · Xoay trục).
    // A5 Đợt 3: nâng 32 → 33 (bổ sung bài thứ 33 binocular-oculomotor-dem — Vận nhãn đọc số DEM).
    // ================================================================
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      // Đổi viewport làm screen fingerprint lệch → cổng hiệu chuẩn cứng sẽ
      // chặn Amsler/Pelli, khiến #display-board giữ link docs của bài trước.
      if (typeof window.getCalibrationScreenFingerprint === 'function') {
        localStorage.setItem('vision-therapy-cc-fingerprint', window.getCalibrationScreenFingerprint());
      }
    });
    await page.waitForTimeout(150);
    const all33Ids = [
      'far-vision-etdrs', 'far-vision-snellen', 'far-vision-unified',
      'near-vision-logmar', 'near-vision-npoint', 'near-fcc-grid',
      'astigmatism', 'jcc-simulation', 'binocular-balance', 'emr-refraction-summary', 'accommodation', 'binocular', 'dynamic-vergence',
      'binocular-near-assessment', 'binocular-aniseikonia-cyclotorsion', 'binocular-oculomotor-dem',
      'retina-amsler', 'retina-pelli-robson', 'retina-ishihara', 'retina-hrr',
      'color-vision-d15', 'neuro-red-desat', 'neuro-okn', 'neuro-duochrome',
      'schober-heterophoria', 'maddox-grid',
      'dynamic-fixation', 'hiding-heidi',
      'far-vision-auto-distance-va', 'near-vision-auto-near-va',
      'far-vision-auto-bcva-crowding', 'retina-auto-contrast-e',
      'binocular-auto-stereo-random-dot',
    ];
    const docsAuditRows = [];
    for (const tid of all33Ids) {
      await openTest(tid);
      if (tid === 'dynamic-fixation') {
        await page.evaluate(() => {
          document.getElementById('start-test-btn')?.click();
        });
      } else if (tid === 'maddox-grid') {
        await page.evaluate(() => {
          document.querySelector('[data-test="maddox-panel-toggle"]')?.click();
        });
      } else if (tid.startsWith('far-vision-auto-') || tid.startsWith('near-vision-auto-') ||
                 tid === 'retina-auto-contrast-e' || tid === 'binocular-auto-stereo-random-dot') {
        await page.evaluate((id) => {
          const m = window.__getTestModule(id);
          if (m && typeof m._startTest === 'function') m._startTest();
        }, tid);
      }
      await page.waitForTimeout(250);
      docsAuditRows.push(await page.evaluate((id) => {
        const board = document.getElementById('display-board');
        const link = board ? board.querySelector('a[href*="/docs/"]') : null;
        const rect = link ? link.getBoundingClientRect() : null;
        return {
          id,
          found: !!link,
          href: link ? link.getAttribute('href') : '',
          text: link ? (link.textContent || '').trim() : '',
          targetBlank: link ? link.getAttribute('target') === '_blank' : false,
          visible: !!(rect && rect.width > 0 && rect.height > 0),
        };
      }, tid));
      if (tid === 'maddox-grid') {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      }
    }
    const doc30Hrefs = Array.from(new Set(docsAuditRows.map((r) => r.href).filter(Boolean)));
    const docsFetchCheck = await page.evaluate(async (hrefs) => {
      const statuses = {};
      for (const h of hrefs) {
        try { statuses[h] = (await fetch(h, { cache: 'no-store' })).status; } catch (_) { statuses[h] = 0; }
      }
      let precache = '';
      try { precache = await (await fetch('/sw-precache.js', { cache: 'no-store' })).text(); } catch (_) { precache = ''; }
      return {
        statuses,
        all200: hrefs.every((h) => statuses[h] === 200),
        inPrecache: hrefs.every((h) => precache.includes(`'${h}'`)),
      };
    }, doc30Hrefs);
    const docs33Ok = docsAuditRows.length === 33 &&
      docsAuditRows.every((r) =>
        r.found && r.visible && r.targetBlank && /Hướng dẫn/.test(r.text) &&
        /^\/docs\/.+\.html$/.test(r.href) && r.href !== '/docs/overview.html') &&
      doc30Hrefs.length === 33 && docsFetchCheck.all200 && docsFetchCheck.inPrecache;
    check('Docs 33/33: tất cả 33 bài test có nút "📖 Hướng dẫn" riêng (không overview.html), target=_blank, HTTP 200 & trong sw-precache',
      docs33Ok,
      `unique=${doc30Hrefs.length}/33, all200=${docsFetchCheck.all200}, inPrecache=${docsFetchCheck.inPrecache}, ` +
      `missing=${docsAuditRows.filter((r) => !r.found || !r.visible || r.href === '/docs/overview.html').map((r) => `${r.id}:${r.href}`).join(',')}`);

    // 390×844 mobile: Pelli-Robson vẫn hiện nút Hướng dẫn + Heidi/Fixation không kích hoạt nhầm
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      if (typeof window.getCalibrationScreenFingerprint === 'function') {
        localStorage.setItem('vision-therapy-cc-fingerprint', window.getCalibrationScreenFingerprint());
      }
    });
    await page.waitForTimeout(200);
    await openTest('retina-pelli-robson');
    await page.waitForTimeout(300);
    const pelli390Doc = await page.evaluate(() => {
      const link = document.querySelector('[data-test="pelli-doc-link"]');
      const r = link ? link.getBoundingClientRect() : null;
      return {
        visible: !!(r && r.width > 0 && r.height >= 40),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    await openTest('hiding-heidi');
    await page.waitForTimeout(250);
    const hhdStageDocSafe = await page.evaluate(() => {
      const m = window.__getTestModule('hiding-heidi');
      const link = document.querySelector('[data-test="hhd-stage-doc-link"]');
      const r = link ? link.getBoundingClientRect() : null;
      const beforeIdx = m._contrastIndex;
      if (link) {
        link.addEventListener('click', (e) => e.preventDefault(), { once: true });
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
      return {
        visible: !!(r && r.width > 0 && r.height >= 44),
        afterIdx: m._contrastIndex,
        beforeIdx,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    check('Docs 390×844: Pelli-Robson hiện nút Hướng dẫn; Hiding Heidi bấm Hướng dẫn không chấm Đúng nhầm',
      pelli390Doc.visible && pelli390Doc.overflowX <= 2 &&
      hhdStageDocSafe.visible && hhdStageDocSafe.afterIdx === hhdStageDocSafe.beforeIdx &&
      hhdStageDocSafe.overflowX <= 2,
      `pelli=${JSON.stringify(pelli390Doc)}, heidi=${JSON.stringify(hhdStageDocSafe)}`);

    // ================================================================
    // A6 Đợt 4 — E2E Tóm tắt Khúc xạ & Hai mắt (EMR):
    // cổng hiệu chuẩn / chip / Mirror, lối tắt Kết thúc khám, HUD, gõ S/M
    // trong ô VA, chặn fake-save, Nạp từ phiên, phím S lưu + Outbox,
    // báo cáo Modal/In A4, CSV, reset đổi bệnh nhân, mobile 390×844.
    // ================================================================
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const dm = window.__displayManager;
      window.__a6SavedIsCal = window.isCalibrationValid;
      window.__a6SavedMirror = dm ? dm.isMirrorEnabled() : false;
      window.isCalibrationValid = () => false;
      if (dm) dm.setMirrorMode(true);
      window.__currentExam = null;
    });
    await openTest('hiding-heidi');
    await page.evaluate(() => document.getElementById('end-exam-btn')?.click());
    await waitForUi(page, 'A6 lối tắt: modal Kết thúc khám mở', () => {
      const m = document.getElementById('end-exam-modal');
      return !!m && getComputedStyle(m).display !== 'none' &&
        !!document.querySelector('#end-exam-modal [data-test="end-exam-rsum-btn"]');
    }, null, 5000);
    await page.evaluate(() => document.querySelector('#end-exam-modal [data-test="end-exam-rsum-btn"]')?.click());
    const a6ShortcutOpened = await waitForUi(page, 'A6 lối tắt: đóng modal → mở emr-refraction-summary',
      () => window.__state.currentTest === 'emr-refraction-summary' &&
        !!document.querySelector('[data-test="rsum-root"]') &&
        getComputedStyle(document.getElementById('end-exam-modal')).display === 'none', null, 8000);
    const a6OpenState = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="rsum-root"]');
      const top = board?.querySelector('#rsum-hud');
      const stage = board?.querySelector('#rsum-stage');
      const controls = board?.querySelector('#rsum-controls');
      const rows = controls ? [...controls.querySelectorAll('.rsum-row')] : [];
      const topEls = top ? [...top.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0) : [];
      const singleRow = topEls.length > 0 && topEls.every((r) => Math.abs((r.top + r.bottom) / 2 - (topEls[0].top + topEls[0].bottom) / 2) < 22);
      const chip = document.getElementById('distance-indicator');
      const overlay = document.querySelector('.global-dialog-overlay, .global-dialog-confirm, .cc-modal-overlay');
      const overlayVisible = !!overlay && getComputedStyle(overlay).display !== 'none' &&
        overlay.getBoundingClientRect().width > 0;
      return {
        shortcutLabel: (document.querySelector('#end-exam-modal [data-test="end-exam-rsum-btn"]')?.textContent || '').trim(),
        rendered: !!root && root.classList.contains('vt-shell--vertical'),
        overlayVisible,
        chipVisible: !!chip && getComputedStyle(chip).display !== 'none' && chip.getBoundingClientRect().width > 0,
        mirrorApplied: document.getElementById('workspace-diagnostic')?.getAttribute('data-mirror-applied'),
        stageTransform: stage ? getComputedStyle(stage).transform : '',
        topInteractive: top ? top.querySelectorAll('button,input,select,textarea,a').length : -1,
        singleRow,
        rowCount: rows.length,
        // Đếm dải dòng theo phần rect giao nhau dọc (bỏ spacer 0×0): các item
        // cùng hàng có thể cao/thấp khác nhau nhưng vẫn chồng nhau theo trục Y.
        rowLines: rows.map((r) => {
          const rects = [...r.children]
            .map((c) => c.getBoundingClientRect())
            .filter((x) => x.width > 0 && x.height > 0)
            .sort((a, b) => a.top - b.top);
          let lines = 0;
          let lineBottom = -Infinity;
          for (const x of rects) {
            if (x.top >= lineBottom - 1) {
              lines += 1;
              lineBottom = x.bottom;
            } else {
              lineBottom = Math.max(lineBottom, x.bottom);
            }
          }
          return lines;
        }),
        saveLabel: (board?.querySelector('[data-test="rsum-save-btn"]')?.textContent || '').trim(),
        saveLabelHook: !!board?.querySelector('[data-test="rsum-save-btn"] [data-vt-save-label]'),
        docHref: board?.querySelector('[data-test="rsum-doc-link"]')?.getAttribute('href') || '',
        bannerHidden: document.getElementById('rsum-no-session')?.hidden,
      };
    });
    check('A6 E2E #1–2: lối tắt 📝 Tóm tắt Khúc xạ mở bài; chưa hiệu chuẩn không bị chặn, không chip khoảng cách, Mirror không lật, HUD trên 1 hàng 0 control / dưới 2 hàng + docs',
      a6ShortcutOpened && a6OpenState.shortcutLabel === '📝 Tóm tắt Khúc xạ' &&
      a6OpenState.rendered && !a6OpenState.overlayVisible && !a6OpenState.chipVisible &&
      a6OpenState.mirrorApplied === 'false' && a6OpenState.stageTransform === 'none' &&
      a6OpenState.topInteractive === 0 && a6OpenState.singleRow &&
      a6OpenState.rowCount === 2 && a6OpenState.rowLines.every((n) => n <= 2) &&
      a6OpenState.saveLabelHook && a6OpenState.docHref === '/docs/refraction_summary.html' &&
      a6OpenState.bannerHidden === false,
      `opened=${a6ShortcutOpened}, label="${a6OpenState.shortcutLabel}", render=${a6OpenState.rendered}, overlay=${a6OpenState.overlayVisible}, chip=${a6OpenState.chipVisible}, mirror=${a6OpenState.mirrorApplied}/${a6OpenState.stageTransform}, topCtl=${a6OpenState.topInteractive}, singleRow=${a6OpenState.singleRow}, rows=${a6OpenState.rowCount}/${JSON.stringify(a6OpenState.rowLines)}, doc=${a6OpenState.docHref}, bannerHidden=${a6OpenState.bannerHidden}`);
    await page.evaluate(() => {
      window.isCalibrationValid = window.__a6SavedIsCal;
      const dm = window.__displayManager;
      if (dm) dm.setMirrorMode(!!window.__a6SavedMirror);
    });

    // Chưa mở phiên: gõ 's'/'m' trong ô VA không kích hoạt Lưu/Mirror; Lưu bị chặn fake-save, giữ dữ liệu.
    await page.evaluate(() => {
      window.__a6Events = [];
      if (!window.__a6HostCapBound) {
        window.__a6HostCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.testId === 'emr-refraction-summary') {
            window.__a6Events.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
      window.__currentExam = null;
      const mod = window.__getTestModule('emr-refraction-summary');
      mod._syncSession(true);
      mod._refreshView();
    });
    const a6VaInput = page.locator('[data-rsum-field="subjective.od.vaFar"]');
    await a6VaInput.fill('');
    await a6VaInput.click();
    await page.keyboard.type('ST+');
    await page.keyboard.type('sm');
    await page.waitForTimeout(120);
    const a6TypingGuard = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      return {
        value: document.querySelector('[data-rsum-field="subjective.od.vaFar"]')?.value || '',
        saved: mod._saved,
        events: (window.__a6Events || []).length,
        mirror: window.__displayManager?.isMirrorEnabled() === true,
      };
    });
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.locator('[data-test="rsum-save-btn"]').click();
    await page.waitForTimeout(200);
    const a6FakeSave = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      return {
        saved: mod._saved,
        attempted: mod._saveAttempted,
        events: (window.__a6Events || []).length,
        value: document.querySelector('[data-rsum-field="subjective.od.vaFar"]')?.value || '',
        status: mod._statusMessage || '',
        saveState: document.getElementById('rsum-save-btn')?.dataset.saveState || '',
      };
    });
    check('A6 E2E #3–4: gõ "s"/"m" trong ô VA không kích Lưu/Mirror; chưa mở phiên bấm Lưu bị chặn fake-save, giữ nguyên "ST+sm"',
      a6TypingGuard.value === 'ST+sm' && a6TypingGuard.saved === false &&
      a6TypingGuard.events === 0 && a6TypingGuard.mirror === false &&
      a6FakeSave.saved === false && a6FakeSave.events === 0 &&
      a6FakeSave.value === 'ST+sm' && /Chưa mở phiên khám/.test(a6FakeSave.status) &&
      a6FakeSave.saveState === 'blocked',
      `typing=${JSON.stringify(a6TypingGuard)}, fake=${JSON.stringify(a6FakeSave)}`);

    // Mở phiên có JCC thật + FCC 40 cm + Auto Distance/Near VA → Nạp từ phiên không ghi đè ô đã nhập.
    await page.evaluate(() => {
      const now = Date.now();
      window.__currentExam = {
        patientId: '0900000009_A6_1990', patientName: 'Bệnh Nhân Kiểm Thử A6', patientYOB: '1990',
        startTime: now - 1000,
        results: [
          {
            testId: 'far-vision-auto-distance-va', test_type: 'Auto Distance VA', timestamp: now - 900,
            clinical_metrics: { 'OD (Mắt phải)': '0.5 (5/10)', 'OS (Mắt trái)': '0.4 (4/10)' },
          },
          {
            testId: 'near-vision-auto-near-va', test_type: 'Auto Near VA', timestamp: now - 850,
            clinical_metrics: {
              'OD (Thị lực nhìn gần mắt phải)': '0.3 (3/10)', 'OS (Thị lực nhìn gần mắt trái)': '0.2 (2/10)',
            },
          },
          {
            testId: 'jcc-simulation', test_type: 'JCC (Jackson Cross Cylinder)', timestamp: now - 800,
            eye_tested: 'OD',
            clinical_metrics: {
              'Chế độ': 'Mục tiêu JCC thật', 'Mắt': 'OD',
              'Công suất trụ cuối (DC)': '-0.75 D', 'Trục trụ âm cuối': '180°',
            },
          },
          {
            testId: 'jcc-simulation', test_type: 'JCC (Jackson Cross Cylinder)', timestamp: now - 700,
            eye_tested: 'OD',
            clinical_metrics: {
              'Chế độ': 'Mô phỏng đào tạo', 'Mắt': 'OD',
              'Công suất trụ cuối (DC)': '-2.00 D', 'Trục trụ âm cuối': '90°',
            },
          },
          {
            testId: 'near-fcc-grid', test_type: 'FCC Near Cross Cylinder (40cm)', timestamp: now - 600,
            clinical_metrics: { 'Mắt': 'OU', 'Công suất FCC / Add (D)': 1.25 },
          },
        ],
        therapy_records: [],
      };
      const mod = window.__getTestModule('emr-refraction-summary');
      mod._syncSession();
      mod._refreshView();
    });
    await page.locator('[data-rsum-field="subjective.od.vaFar"]').fill('20/20');
    await page.locator('[data-test="rsum-prefill-btn"]').click();
    await waitForUi(page, 'A6 E2E #5: Nạp từ phiên điền các ô trống', () => {
      const s = window.__getTestModule('emr-refraction-summary')?._summary;
      return !!(s && s.subjective.os.vaFar === '0.4 (4/10)' &&
        s.subjective.od.vaNear === '0.3 (3/10)' &&
        s.subjective.od.cyl === -0.75 && s.subjective.od.axis === 180 &&
        s.subjective.od.add === 1.25);
    }, null, 5000);
    const a6Prefill = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      const s = mod._summary;
      return {
        odVaFar: s.subjective.od.vaFar,
        osVaFar: s.subjective.os.vaFar,
        odVaNear: s.subjective.od.vaNear,
        osVaNear: s.subjective.os.vaNear,
        odCyl: s.subjective.od.cyl,
        odAxis: s.subjective.od.axis,
        odAdd: s.subjective.od.add,
        osAdd: s.subjective.os.add,
        oscCyl: s.subjective.os.cyl,
      };
    });
    await page.locator('[data-rsum-field="habitual.od.sph"]').fill('-1.00');
    await page.locator('[data-rsum-field="habitual.od.cyl"]').fill('0');
    await page.locator('[data-rsum-field="habitual.os.sph"]').fill('-1.00');
    await page.locator('[data-rsum-field="pd.far"]').fill('62');
    await page.locator('[data-rsum-field="pd.near"]').fill('60');
    await page.selectOption('[data-rsum-field="cover_test.far.correction"]', 'CC');
    await page.selectOption('[data-rsum-field="cover_test.far.type"]', 'phoria');
    await page.selectOption('[data-rsum-field="cover_test.far.hDir"]', 'exo');
    await page.locator('[data-rsum-field="cover_test.far.hPrism"]').fill('8');
    await page.selectOption('[data-rsum-field="cover_test.far.recovery"]', 'fast');
    await page.selectOption('[data-rsum-field="cover_test.near.correction"]', 'CC');
    await page.selectOption('[data-rsum-field="cover_test.near.type"]', 'phoria');
    await page.selectOption('[data-rsum-field="cover_test.near.hDir"]', 'exo');
    await page.locator('[data-rsum-field="cover_test.near.hPrism"]').fill('8');
    await page.selectOption('[data-rsum-field="cover_test.near.recovery"]', 'fast');
    await page.selectOption('[data-rsum-field="dominant_eye.eye"]', 'OD');
    await page.selectOption('[data-rsum-field="dominant_eye.method"]', 'miles');
    await page.evaluate(() => {
      window.__a6Enqueued = [];
      const q = window.OfflineSyncQueue;
      if (q && typeof q.enqueueSession === 'function' && !q.__a6Wrap) {
        const orig = q.enqueueSession.bind(q);
        q.__a6Wrap = true;
        q.enqueueSession = (pid, rec) => {
          window.__a6Enqueued.push({
            pid, id: rec && rec.id, test_id: rec && rec.test_id, gameName: rec && rec.gameName,
          });
          return orig(pid, rec);
        };
      }
      if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
    });
    await page.keyboard.press('s');
    const a6SaveViaKey = await waitForUi(page, 'A6 E2E #5: phím S ngoài ô nhập lưu đúng 1 lần', () =>
      window.__getTestModule('emr-refraction-summary')?._saved === true &&
      (window.__a6Events || []).length === 1 &&
      /Đã lưu ✓/.test(document.getElementById('rsum-save-btn')?.textContent || ''), null, 5000);
    const a6Saved = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      const ev = (window.__a6Events || [])[0] || {};
      const btn = document.getElementById('rsum-save-btn');
      const queued = (window.__a6Enqueued || []).filter((q) => q && q.test_id === 'emr-refraction-summary');
      return {
        saved: mod._saved,
        label: (btn?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
        events: (window.__a6Events || []).length,
        testId: ev.testId || null,
        testType: ev.test_type || null,
        eye: ev.eye_tested || null,
        schema: ev.refraction_summary_payload?.schemaVersion || null,
        metricsFlat: !!ev.clinical_metrics && Object.values(ev.clinical_metrics).every((v) => typeof v !== 'object'),
        pd: ev.clinical_metrics?.['PD'] || '',
        coverFar: ev.clinical_metrics?.['Cover Test xa'] || '',
        coverNear: ev.clinical_metrics?.['Cover Test gần'] || '',
        seOd: ev.clinical_metrics?.['SE OD (D)'] || '',
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'emr-refraction-summary').length,
        queued,
      };
    });
    check('A6 E2E #5: Nạp từ phiên không ghi đè ("20/20", bỏ JCC mô phỏng, lấy JCC thật/FCC); phím S ngoài ô lưu đúng 1 lần, nút "Đã lưu ✓", Outbox nhận diag-emr-refraction-summary-*',
      a6Prefill.odVaFar === '20/20' && a6Prefill.osVaFar === '0.4 (4/10)' &&
      a6Prefill.odVaNear === '0.3 (3/10)' && a6Prefill.osVaNear === '0.2 (2/10)' &&
      a6Prefill.odCyl === -0.75 && a6Prefill.odAxis === 180 && a6Prefill.odAdd === 1.25 &&
      a6Prefill.osAdd === 1.25 &&
      a6SaveViaKey && a6Saved.saved && a6Saved.label === 'Đã lưu ✓' &&
      a6Saved.saveState === 'saved' && a6Saved.events === 1 &&
      a6Saved.testId === 'emr-refraction-summary' &&
      a6Saved.testType === 'Tóm tắt Khúc xạ & Hai mắt' && a6Saved.eye === 'OU' &&
      a6Saved.schema === 1 && a6Saved.metricsFlat &&
      a6Saved.pd === '62/60 mm' && /XP 8Δ/.test(a6Saved.coverFar) && /XP' 8Δ/.test(a6Saved.coverNear) &&
      a6Saved.results === 1 && a6Saved.queued.length === 1 &&
      /^diag-emr-refraction-summary-/.test(a6Saved.queued[0].id || ''),
      `prefill=${JSON.stringify(a6Prefill)}, key=${a6SaveViaKey}, saved=${JSON.stringify(a6Saved)}`);

    // Báo cáo Modal + In A4/PDF: khối .emr-rsum-card đầy đủ, không lặp trong .results-table, CSV sạch [object Object].
    const a6Report = await page.evaluate(() => {
      const results = (window.__currentExam?.results || []).slice();
      const rsumRes = results.find((r) => r && r.testId === 'emr-refraction-summary');
      const withNested = rsumRes ? {
        ...rsumRes,
        test_type: 'Tóm tắt Khúc xạ & Hai mắt',
        clinical_metrics: { ...rsumRes.clinical_metrics, refraction_summary_payload: rsumRes.refraction_summary_payload },
      } : null;
      const exam = { ...window.__currentExam, results: results.concat(withNested ? [withNested] : []) };
      const modalHtml = window.examSessionManager.generateReportHTML(false, exam);
      const printHtml = window.examSessionManager.generateReportHTML(true, exam);
      const parse = (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const text = doc.body.textContent || '';
        return {
          cards: doc.querySelectorAll('.emr-rsum-card').length,
          rowsWithRsum: Array.from(doc.querySelectorAll('.results-table tbody tr'))
            .filter((tr) => /Tóm tắt Khúc xạ/.test(tr.textContent || '')).length,
          hasHabitual: /Kính đang đeo/.test(text),
          hasSubjective: /Khúc xạ chủ quan/.test(text),
          hasCover: /Cover Test/.test(text),
          hasDominant: /Mắt chủ đạo/.test(text),
          hasPd: /62\/60 mm/.test(text),
          hasNotation: /XP/.test(text),
          hasEmptyMsg: /Chưa có kết quả bài test nào/.test(text),
        };
      };
      const modal = parse(modalHtml);
      const print = parse(printHtml);
      const onlyRsumHtml = window.examSessionManager.generateReportHTML(false, { ...window.__currentExam, results: [rsumRes] });
      const onlyRsumDoc = new DOMParser().parseFromString(onlyRsumHtml, 'text/html');
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      return {
        modal, print,
        modalCardClass: /emr-rsum-card/.test(modalHtml),
        printCardClass: /emr-rsum-card--print/.test(printHtml),
        onlyRsumNoEmptyMsg: !/Chưa có kết quả bài test nào/.test(onlyRsumDoc.body.textContent || ''),
        onlyRsumCard: onlyRsumDoc.querySelectorAll('.emr-rsum-card').length === 1,
        csvHasObject: csv.includes('[object Object]'),
        csvHasRsum: /Tóm tắt Khúc xạ & Hai mắt/.test(csv),
        csvHasXp: /XP 8Δ/.test(csv),
      };
    });
    check('A6 E2E #6: báo cáo Modal + In A4/PDF có 1 khối .emr-rsum-card đủ Kính cũ/Chủ quan/PD/Cover/Mắt chủ đạo, không lặp trong .results-table; CSV không có [object Object]',
      a6Report.modalCardClass && a6Report.printCardClass &&
      a6Report.modal.cards === 1 && a6Report.print.cards === 1 &&
      a6Report.modal.rowsWithRsum === 0 && a6Report.print.rowsWithRsum === 0 &&
      [a6Report.modal, a6Report.print].every((r) => r.hasHabitual && r.hasSubjective &&
        r.hasCover && r.hasDominant && r.hasPd && r.hasNotation && !r.hasEmptyMsg) &&
      a6Report.onlyRsumNoEmptyMsg && a6Report.onlyRsumCard &&
      !a6Report.csvHasObject && a6Report.csvHasRsum && a6Report.csvHasXp,
      `modal=${JSON.stringify(a6Report.modal)}, print=${JSON.stringify(a6Report.print)}, onlyRsum=${a6Report.onlyRsumCard}/${a6Report.onlyRsumNoEmptyMsg}, csv=${a6Report.csvHasObject}/${a6Report.csvHasRsum}/${a6Report.csvHasXp}`);

    // Đổi bệnh nhân → form reset sạch 100%; mobile 390×844 không tràn, nút ≥44px, thẻ xếp dọc, không che nút Lưu.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: '0900000010_A6_OTHER_1992', patientName: 'Bệnh Nhân Khác', patientYOB: '1992',
        startTime: Date.now() + 60000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    await page.waitForTimeout(150);
    const a6Reset = await page.evaluate(() => {
      const mod = window.__getTestModule('emr-refraction-summary');
      const empty = window.EmrRefractionModel.emptyRefractionSummary();
      const val = (f) => document.querySelector(`[data-rsum-field="${f}"]`)?.value || '';
      return {
        equalEmpty: JSON.stringify(mod._summary) === JSON.stringify(empty),
        saved: mod._saved,
        textEmpty: [val('habitual.od.sph'), val('subjective.od.vaFar'), val('subjective.os.vaFar'),
          val('cover_test.far.hPrism'), val('pd.far')].every((v) => v === ''),
        farType: val('cover_test.far.type'),
        domEye: val('dominant_eye.eye'),
        hudOd: (document.getElementById('rsum-hud-od')?.textContent || '').trim(),
        hudCover: (document.getElementById('rsum-hud-cover')?.textContent || '').trim(),
        notationFar: (document.getElementById('rsum-cover-far-notation')?.textContent || '').trim(),
        dominantPreview: (document.getElementById('rsum-dominant-preview')?.textContent || '').trim(),
      };
    });
    // Toast từ bước Nạp/Lưu trước đó (tạm thời ~3s) có thể còn nổi trên HUD
    // dưới và che nút Lưu — dọn toast trước khi đo layout 390×844 tĩnh.
    await page.evaluate(() => {
      document.querySelectorAll('.toast-notification').forEach((el) => el.remove());
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const a6Mobile = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="rsum-root"]');
      const top = board?.querySelector('#rsum-hud');
      const stage = board?.querySelector('#rsum-stage');
      const controls = board?.querySelector('#rsum-controls');
      const saveBtn = board?.querySelector('[data-test="rsum-save-btn"]');
      const docLink = board?.querySelector('[data-test="rsum-doc-link"]');
      const visibleButtons = [...(board?.querySelectorAll('button') || [])].filter((b) => b.offsetParent !== null);
      const minBtn = visibleButtons.length
        ? Math.min(...visibleButtons.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
        : 0;
      const saveRect = saveBtn?.getBoundingClientRect();
      const docRect = docLink?.getBoundingClientRect();
      const controlsRect = controls?.getBoundingClientRect();
      const cards = board ? [...board.querySelectorAll('.rsum-card')].map((c) => c.getBoundingClientRect()) : [];
      const stacked = cards.length === 3 && cards.every((r, i) => i === 0 || r.top >= cards[i - 1].bottom - 2);
      const hit = saveRect ? document.elementFromPoint(saveRect.left + saveRect.width / 2, saveRect.top + saveRect.height / 2) : null;
      const inputs = [...(board?.querySelectorAll('.rsum-input,.rsum-select') || [])].filter((e) => e.offsetParent !== null);
      const minInputH = inputs.length ? Math.min(...inputs.map((e) => e.getBoundingClientRect().height)) : 0;
      const maxInputFont = inputs.length ? Math.max(...inputs.map((e) => parseFloat(getComputedStyle(e).fontSize) || 0)) : 0;
      return {
        overflowX: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
          stage ? stage.scrollWidth - stage.clientWidth : 0),
        rootVertical: !!root?.classList.contains('vt-shell--vertical'),
        topInteractive: top ? top.querySelectorAll('button,input,select,textarea,a').length : -1,
        minBtn,
        minInputH,
        maxInputFont,
        saveH: saveRect?.height || 0,
        docH: docRect?.height || 0,
        saveVisible: !!saveRect && saveRect.width > 0 && saveRect.height > 0 && saveRect.bottom <= window.innerHeight + 1,
        saveHitInside: !!hit && (hit === saveBtn || !!hit.closest?.('[data-test="rsum-save-btn"]')),
        controlsInViewport: !!controlsRect && controlsRect.bottom <= window.innerHeight + 1,
        stacked,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'a6-refraction-summary-390.png') });
    check('A6 E2E #7 & #9: đổi bệnh nhân reset sạch 100%; 390×844 overflowX ≤ 2, nút ≥ 44px, ô nhập ≥ 44px/16px, 3 thẻ xếp dọc, không che nút Lưu',
      a6Reset.equalEmpty && a6Reset.saved === false && a6Reset.textEmpty &&
      a6Reset.farType === 'not_done' && a6Reset.domEye === 'not_done' &&
      a6Reset.hudOd === '—' && a6Reset.hudCover === 'Chưa đo' &&
      a6Reset.notationFar === 'Chưa đo' && a6Reset.dominantPreview === 'Chưa đo' &&
      a6Mobile.rootVertical && a6Mobile.overflowX <= 2 && a6Mobile.topInteractive === 0 &&
      a6Mobile.minBtn >= 44 && a6Mobile.minInputH >= 44 && a6Mobile.maxInputFont >= 16 &&
      a6Mobile.saveH >= 44 && a6Mobile.docH >= 44 && a6Mobile.saveVisible &&
      a6Mobile.saveHitInside && a6Mobile.controlsInViewport && a6Mobile.stacked,
      `reset=${JSON.stringify(a6Reset)}, mobile=${JSON.stringify(a6Mobile)}`);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.waitForTimeout(200);

    // ================================================================
    // A2 Đợt 4 — E2E Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA):
    // no-gate + chip 0.4 m + Mirror Tạm nghỉ; gõ S/M trong ô ghi chú;
    // chặn fake-save; chấm CISS trẻ em 18/60 dương tính + NPC 2 lần
    // (NPC giảm & mệt quy tụ) + NRA/PRA → phím S lưu 1 lần + Outbox;
    // báo cáo 1 khối .emr-bnear-card + CSV sạch; đổi bệnh nhân reset;
    // mobile 390×844 + artifact a2-binocular-near-390.png.
    // ================================================================
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const dm = window.__displayManager;
      window.__a2PrevExam = window.__currentExam;
      window.__a2SavedCal = window.isCalibrationValid;
      window.__a2SavedMirror = dm ? dm.isMirrorEnabled() : false;
      window.isCalibrationValid = () => false;
      if (dm) dm.setMirrorMode(true);
      window.__currentExam = null;
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });
    await openTest('binocular-near-assessment');
    await page.waitForTimeout(250);
    const a2Open = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="bnear-root"]');
      const top = board?.querySelector('#bnear-hud');
      const stage = board?.querySelector('#bnear-stage');
      const controls = board?.querySelector('#bnear-controls');
      const rows = controls ? [...controls.querySelectorAll('.bnear-row')] : [];
      const topEls = top
        ? [...top.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
        : [];
      const singleRow = topEls.length > 0 &&
        topEls.every((r) => Math.abs((r.top + r.bottom) / 2 - (topEls[0].top + topEls[0].bottom) / 2) < 22);
      const chip = document.getElementById('distance-indicator');
      const overlay = document.querySelector('.global-dialog-overlay, .global-dialog-confirm, .cc-modal-overlay');
      const overlayVisible = !!overlay && getComputedStyle(overlay).display !== 'none' &&
        overlay.getBoundingClientRect().width > 0;
      const badge = document.getElementById('mirror-mode-indicator');
      return {
        rendered: !!root && root.classList.contains('vt-shell--vertical'),
        overlayVisible,
        activeDistance: Number(window.__calibrator?.distanceM),
        chipVisible: !!chip && getComputedStyle(chip).display !== 'none' && chip.getBoundingClientRect().width > 0,
        chipText: (chip?.textContent || '').trim(),
        mirrorApplied: document.getElementById('workspace-diagnostic')?.getAttribute('data-mirror-applied'),
        stageTransform: stage ? getComputedStyle(stage).transform : '',
        badgeText: (badge?.textContent || '').trim(),
        topInteractive: top ? top.querySelectorAll('button,input,select,textarea,a').length : -1,
        singleRow,
        rowCount: rows.length,
        saveLabelHook: !!board?.querySelector('[data-test="bnear-save-btn"] [data-vt-save-label]'),
        docHref: board?.querySelector('[data-test="bnear-doc-link"]')?.getAttribute('href') || '',
      };
    });
    check('A2 E2E #1: chưa hiệu chuẩn + Mirror vẫn mở bài (no-gate), chip 0.4 m, Mirror Tạm nghỉ, HUD trên 1 hàng 0 control / dưới 2 hàng + docs',
      a2Open.rendered && !a2Open.overlayVisible && Math.abs(a2Open.activeDistance - 0.4) < 1e-6 &&
      a2Open.chipVisible && /0\.4\s*m/.test(a2Open.chipText) &&
      a2Open.mirrorApplied === 'false' && a2Open.stageTransform === 'none' &&
      /Tạm nghỉ/.test(a2Open.badgeText) && a2Open.topInteractive === 0 &&
      a2Open.singleRow && a2Open.rowCount === 2 && a2Open.saveLabelHook &&
      a2Open.docHref === '/docs/binocular_near_assessment.html',
      `open=${JSON.stringify(a2Open)}`);

    // Chưa mở phiên: gõ 's'/'m' trong ô ghi chú NPC & NRA/PRA không kích Lưu/Mirror; bấm Lưu bị chặn fake-save, giữ dữ liệu.
    await page.evaluate(() => {
      window.__a2Events = [];
      if (!window.__a2HostCapBound) {
        window.__a2HostCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.testId === 'binocular-near-assessment') {
            window.__a2Events.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
    });
    await page.locator('[data-test="bnear-tab-npc"]').click();
    await page.waitForTimeout(100);
    const a2NpcNote = page.locator('[data-test="bnear-npc-note"]');
    await a2NpcNote.click();
    await page.keyboard.type('sm');
    await page.waitForTimeout(120);
    await page.locator('[data-test="bnear-tab-nra_pra"]').click();
    await page.waitForTimeout(100);
    const a2NraNote = page.locator('[data-test="bnear-nrapra-note"]');
    await a2NraNote.click();
    await page.keyboard.type('sm');
    await page.waitForTimeout(120);
    const a2TypingGuard = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-near-assessment');
      return {
        npcNote: document.querySelector('[data-test="bnear-npc-note"]')?.value || '',
        nraNote: document.querySelector('[data-test="bnear-nrapra-note"]')?.value || '',
        stateNpcNote: mod?._summary?.npc?.note || '',
        stateNraNote: mod?._summary?.nra_pra?.note || '',
        saved: mod?._saved,
        events: (window.__a2Events || []).length,
        mirror: window.__displayManager?.isMirrorEnabled() === true,
      };
    });
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.locator('[data-test="bnear-save-btn"]').click();
    await page.waitForTimeout(200);
    const a2FakeSave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-near-assessment');
      return {
        saved: mod?._saved,
        attempted: mod?._saveAttempted,
        events: (window.__a2Events || []).length,
        npcNote: document.querySelector('[data-test="bnear-npc-note"]')?.value || '',
        nraNote: document.querySelector('[data-test="bnear-nrapra-note"]')?.value || '',
        status: mod?._statusMessage || '',
        saveState: document.getElementById('bnear-save-btn')?.dataset.saveState || '',
      };
    });
    check('A2 E2E #2: gõ "s"/"m" trong ghi chú NPC & NRA/PRA không kích Lưu/Mirror; chưa mở phiên bấm Lưu bị chặn fake-save, giữ nguyên ghi chú',
      a2TypingGuard.npcNote === 'sm' && a2TypingGuard.nraNote === 'sm' &&
      a2TypingGuard.stateNpcNote === 'sm' && a2TypingGuard.stateNraNote === 'sm' &&
      a2TypingGuard.saved === false && a2TypingGuard.events === 0 && a2TypingGuard.mirror === true &&
      a2FakeSave.saved === false && a2FakeSave.events === 0 &&
      a2FakeSave.npcNote === 'sm' && a2FakeSave.nraNote === 'sm' &&
      /Chưa mở phiên khám/.test(a2FakeSave.status) && a2FakeSave.saveState === 'blocked',
      `typing=${JSON.stringify(a2TypingGuard)}, fake=${JSON.stringify(a2FakeSave)}`);

    // Mở phiên bệnh nhân trẻ em 12 tuổi → tự ngưỡng ≥16; chấm đủ 15 câu = 18 điểm; NPC 2 lần; NRA/PRA 40 cm.
    await page.evaluate(() => {
      const now = Date.now();
      window.__currentExam = {
        patientId: '0900000011_A2_2014', patientName: 'Bệnh Nhân Kiểm Thử A2', patientAge: 12,
        patientYOB: '2014', startTime: now - 1000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    await page.waitForTimeout(200);
    await page.locator('[data-test="bnear-tab-ciss"]').click();
    await page.waitForTimeout(100);
    const a2ChildDefault = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-near-assessment');
      return {
        ageGroup: mod?._summary?.ciss?.ageGroup,
        threshold: mod?._summary?.ciss?.threshold,
        childPressed: document.querySelector('[data-test="bnear-ciss-age-child"]')?.getAttribute('aria-pressed'),
        noteCleared: (document.querySelector('[data-test="bnear-npc-note"]')?.value || '') === '',
      };
    });
    await page.evaluate(() => {
      const answers = [1, 1, 1, 1, 0, 1, 2, 1, 2, 1, 1, 2, 1, 1, 2]; // tổng 18
      answers.forEach((score, i) => {
        const btn = document.querySelector('[data-test="bnear-ciss-q' + (i + 1) + '-score' + score + '"]');
        if (btn) btn.click();
      });
    });
    const a2CissOk = await waitForUi(page, 'A2 E2E #3: CISS trẻ em 18/60 dương tính + disclaimer',
      () => {
        const mod = window.__getTestModule('binocular-near-assessment');
        return mod?._summary?.ciss?.answeredCount === 15 &&
          mod._summary.ciss.totalScore === 18 && mod._summary.ciss.positive === true &&
          (document.getElementById('bnear-ciss-total')?.textContent || '').trim() === '18' &&
          /Dương tính/.test(document.getElementById('bnear-ciss-verdict')?.textContent || '');
      }, null, 5000);
    await page.locator('[data-test="bnear-tab-npc"]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-test="bnear-npc-break-0"]').fill('6');
    await page.locator('[data-test="bnear-npc-recovery-0"]').fill('9');
    await page.locator('[data-test="bnear-npc-break-1"]').fill('9.5');
    await page.locator('[data-test="bnear-npc-recovery-1"]').fill('13');
    const a2NpcOk = await waitForUi(page, 'A2 E2E #3: NPC 2 lần — NPC giảm & mệt quy tụ',
      () => {
        const m = window.__getTestModule('binocular-near-assessment');
        const s = m?._summary?.npc;
        return s && s.trials[0].breakCm === 6 && s.trials[0].recoveryCm === 9 &&
          s.trials[1].breakCm === 9.5 && s.trials[1].recoveryCm === 13 &&
          /Có mệt quy tụ/.test(document.getElementById('bnear-npc-fatigue')?.textContent || '');
      }, null, 5000);
    await page.locator('[data-test="bnear-tab-nra_pra"]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-test="bnear-nra-blur"]').fill('2');
    await page.locator('[data-test="bnear-nra-break"]').fill('2.5');
    await page.locator('[data-test="bnear-nra-recovery"]').fill('2');
    await page.locator('[data-test="bnear-pra-blur"]').fill('-1.25');
    await page.locator('[data-test="bnear-pra-break"]').fill('-1.75');
    await page.locator('[data-test="bnear-pra-recovery"]').fill('-1.25');
    const a2NraPraOk = await waitForUi(page, 'A2 E2E #3: NRA/PRA 40 cm đủ Blur/Break/Recovery',
      () => {
        const mod = window.__getTestModule('binocular-near-assessment');
        const np = mod?._summary?.nra_pra;
        return !!np && np.nra.blurD === 2 && np.nra.breakD === 2.5 && np.nra.recoveryD === 2 &&
          np.pra.blurD === -1.25 && np.pra.breakD === -1.75 && np.pra.recoveryD === -1.25 &&
          /\+2\.00 \/ \+2\.50 \/ \+2\.00 D/.test(document.getElementById('bnear-nra-summary')?.textContent || '') &&
          /-1\.25 \/ -1\.75 \/ -1\.25 D/.test(document.getElementById('bnear-pra-summary')?.textContent || '');
      }, null, 5000);
    const a2CissPanel = await page.evaluate(() => {
      const m = window.__getTestModule('binocular-near-assessment');
      return {
        ageGroup: m?._summary?.ciss?.ageGroup,
        threshold: m?._summary?.ciss?.threshold,
        total: m?._summary?.ciss?.totalScore,
        positive: m?._summary?.ciss?.positive,
        disclaimer: document.querySelector('[data-test="bnear-ciss-disclaimer"]')?.textContent || '',
        npcAvgBreak: (document.getElementById('bnear-npc-avg-break')?.textContent || '').trim(),
        npcAvgRec: (document.getElementById('bnear-npc-avg-rec')?.textContent || '').trim(),
        fatigue: (document.getElementById('bnear-npc-fatigue')?.textContent || '').trim(),
        warnings: (document.getElementById('bnear-npc-warnings')?.textContent || '').trim(),
      };
    });
    await page.evaluate(() => {
      window.__a2Enqueued = [];
      const q = window.OfflineSyncQueue;
      if (q && typeof q.enqueueSession === 'function' && !q.__a2Wrap) {
        const orig = q.enqueueSession.bind(q);
        q.__a2Wrap = true;
        q.enqueueSession = (pid, rec) => {
          window.__a2Enqueued.push({
            pid, id: rec && rec.id, test_id: rec && rec.test_id, gameName: rec && rec.gameName,
          });
          return orig(pid, rec);
        };
      }
      if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
    });
    await page.keyboard.press('s');
    const a2SaveViaKey = await waitForUi(page, 'A2 E2E #3: phím S ngoài ô lưu đúng 1 lần',
      () => window.__getTestModule('binocular-near-assessment')?._saved === true &&
        (window.__a2Events || []).length === 1 &&
        (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-near-assessment').length === 1 &&
        (window.__a2Enqueued || []).filter((q) => q && q.test_id === 'binocular-near-assessment').length === 1 &&
        /Đã lưu ✓/.test(document.getElementById('bnear-save-btn')?.textContent || ''), null, 8000);
    const a2Saved = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-near-assessment');
      const ev = (window.__a2Events || [])[0] || {};
      const btn = document.getElementById('bnear-save-btn');
      const queued = (window.__a2Enqueued || []).filter((q) => q && q.test_id === 'binocular-near-assessment');
      const p = ev.binocular_near_payload || {};
      return {
        saved: mod?._saved,
        label: (btn?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
        events: (window.__a2Events || []).length,
        testId: ev.testId || null,
        testType: ev.test_type || null,
        eye: ev.eye_tested || null,
        schema: p.schemaVersion || null,
        cissTotal: p.ciss?.totalScore,
        cissPositive: p.ciss?.positive,
        cissThreshold: p.ciss?.threshold,
        npcAvgBreak: p.npc?.avgBreakCm,
        npcFatigue: p.npc?.fatigue,
        nraDistance: p.nra_pra?.distanceM,
        praBreak: p.nra_pra?.pra?.breakD,
        metricsFlat: !!ev.clinical_metrics && Object.values(ev.clinical_metrics).every((v) => typeof v !== 'object' && v !== null),
        metricsDisclaimer: ev.clinical_metrics?.['Lưu ý thang đo CISS'] || '',
        metricsNpc: ev.clinical_metrics?.['NPC — Break / Recovery TB (cm)'] || '',
        metricsNra: ev.clinical_metrics?.['NRA 40 cm (Blur/Break/Rec)'] || '',
        metricsPra: ev.clinical_metrics?.['PRA 40 cm (Blur/Break/Rec)'] || '',
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-near-assessment').length,
        queued,
      };
    });
    check('A2 E2E #3: phiên trẻ em 12t tự chọn ngưỡng ≥16; CISS 18/60 dương tính + disclaimer; NPC 7.8/11.0 cm mệt quy tụ; NRA/PRA 40 cm; phím S lưu 1 lần "Đã lưu ✓" + Outbox diag-binocular-near-assessment-*',
      a2ChildDefault.ageGroup === 'child' && a2ChildDefault.threshold === 16 &&
      a2ChildDefault.childPressed === 'true' && a2ChildDefault.noteCleared &&
      a2CissOk && a2NpcOk && a2NraPraOk && a2SaveViaKey &&
      a2CissPanel.ageGroup === 'child' && a2CissPanel.threshold === 16 &&
      a2CissPanel.total === 18 && a2CissPanel.positive === true &&
      /chưa qua kiểm định tâm lý học chính thức/.test(a2CissPanel.disclaimer) &&
      a2CissPanel.npcAvgBreak === '7.8' && a2CissPanel.npcAvgRec === '11.0' &&
      /Có mệt quy tụ/.test(a2CissPanel.fatigue) && /NPC giảm/.test(a2CissPanel.warnings) &&
      a2Saved.saved && a2Saved.label === 'Đã lưu ✓' && a2Saved.saveState === 'saved' &&
      a2Saved.events === 1 && a2Saved.testId === 'binocular-near-assessment' &&
      a2Saved.testType === 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)' &&
      a2Saved.eye === 'OU' && a2Saved.schema === 1 &&
      a2Saved.cissTotal === 18 && a2Saved.cissPositive === true && a2Saved.cissThreshold === 16 &&
      a2Saved.npcAvgBreak === 7.8 && a2Saved.npcFatigue === true && Math.abs(a2Saved.nraDistance - 0.4) < 1e-9 &&
      a2Saved.praBreak === -1.75 && a2Saved.metricsFlat &&
      /chưa qua kiểm định tâm lý học chính thức/.test(a2Saved.metricsDisclaimer) &&
      /7\.8 \/ 11\.0 cm/.test(a2Saved.metricsNpc) &&
      /\+2\.00 \/ \+2\.50 \/ \+2\.00 D/.test(a2Saved.metricsNra) &&
      /-1\.25 \/ -1\.75 \/ -1\.25 D/.test(a2Saved.metricsPra) &&
      a2Saved.results === 1 && a2Saved.queued.length === 1 &&
      /^diag-binocular-near-assessment-/.test(a2Saved.queued[0].id || ''),
      `default=${JSON.stringify(a2ChildDefault)}, ciss=${a2CissOk}/${JSON.stringify(a2CissPanel)}, npc=${a2NpcOk}, nra=${a2NraPraOk}, key=${a2SaveViaKey}, saved=${JSON.stringify(a2Saved)}`);

    // Báo cáo Modal + In A4/PDF: 1 khối .emr-bnear-card đủ 3 mục + disclaimer, 0 lặp; CSV sạch [object Object].
    const a2Report = await page.evaluate(() => {
      const exam = window.__currentExam || {};
      const modalHtml = window.examSessionManager.generateReportHTML(false, exam);
      const printHtml = window.examSessionManager.generateReportHTML(true, exam);
      const parse = (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const text = doc.body.textContent || '';
        return {
          cards: doc.querySelectorAll('.emr-bnear-card').length,
          rowsWithA2: Array.from(doc.querySelectorAll('.results-table tbody tr'))
            .filter((tr) => /Khám Hai mắt|CISS · NPC/.test(tr.textContent || '')).length,
          hasCiss: /CISS \(15 câu\)/.test(text),
          hasNpc: /NPC — Điểm gần quy tụ/.test(text),
          hasNrapra: /NRA \/ PRA tại 40 cm/.test(text),
          hasDisclaimer: /chưa qua kiểm định tâm lý học chính thức/.test(text),
          hasInterpret: /Nhận định tham chiếu/.test(text),
          hasEmptyMsg: /Chưa có kết quả bài test nào/.test(text),
        };
      };
      const modal = parse(modalHtml);
      const print = parse(printHtml);
      const onlyHtml = window.examSessionManager.generateReportHTML(false, { ...exam, results: [exam.results && exam.results[0]] });
      const onlyDoc = new DOMParser().parseFromString(onlyHtml, 'text/html');
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      return {
        modal, print,
        modalCardClass: /class="emr-bnear-card"/.test(modalHtml),
        printCardClass: /emr-bnear-card emr-bnear-card--print/.test(printHtml),
        onlyNoEmpty: !/Chưa có kết quả bài test nào/.test(onlyDoc.body.textContent || ''),
        onlyCard: onlyDoc.querySelectorAll('.emr-bnear-card').length === 1,
        csvHasObject: csv.includes('[object Object]'),
        csvHasCiss: /CISS — Tổng điểm/.test(csv),
        csvHasNpc: /NPC — Break/.test(csv),
        csvHasNra: /NRA 40 cm \(Blur\/Break\/Rec\)/.test(csv),
        csvHasPra: /PRA 40 cm \(Blur\/Break\/Rec\)/.test(csv),
      };
    });
    check('A2 E2E #4: báo cáo Modal + In A4/PDF có đúng 1 khối .emr-bnear-card đủ CISS/NPC/NRA-PRA + disclaimer, 0 lặp trong .results-table; CSV không có [object Object]',
      a2Report.modalCardClass && a2Report.printCardClass &&
      a2Report.modal.cards === 1 && a2Report.print.cards === 1 &&
      a2Report.modal.rowsWithA2 === 0 && a2Report.print.rowsWithA2 === 0 &&
      [a2Report.modal, a2Report.print].every((r) => r.hasCiss && r.hasNpc && r.hasNrapra &&
        r.hasDisclaimer && r.hasInterpret && !r.hasEmptyMsg) &&
      a2Report.onlyNoEmpty && a2Report.onlyCard &&
      !a2Report.csvHasObject && a2Report.csvHasCiss && a2Report.csvHasNpc &&
      a2Report.csvHasNra && a2Report.csvHasPra,
      `modal=${JSON.stringify(a2Report.modal)}, print=${JSON.stringify(a2Report.print)}, only=${a2Report.onlyCard}/${a2Report.onlyNoEmpty}, csv=${a2Report.csvHasObject}/${a2Report.csvHasCiss}/${a2Report.csvHasNpc}/${a2Report.csvHasNra}/${a2Report.csvHasPra}`);

    // Đổi bệnh nhân → reset sạch dữ liệu cả 3 tab; mobile 390×844.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: '0900000012_A2_OTHER', patientName: 'Bệnh Nhân Khác A2', patientAge: 30,
        patientYOB: '1996', startTime: Date.now() + 60000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    const a2ResetOk = await waitForUi(page, 'A2 E2E #5: đổi bệnh nhân reset sạch 3 tab',
      () => {
        const mod = window.__getTestModule('binocular-near-assessment');
        const s = mod && mod._summary;
        return !!s && s.ciss.answeredCount === 0 && s.ciss.totalScore === null &&
          s.npc.trials.every((t) => t.breakCm === null && t.recoveryCm === null && !t.ttn) &&
          s.nra_pra.nra.blurD === null && s.nra_pra.pra.blurD === null &&
          s.npc.note === '' && s.nra_pra.note === '';
      }, null, 5000);
    const a2Reset = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-near-assessment');
      const s = mod?._summary;
      const textInputs = Array.from(document.querySelectorAll('#bnear-root input[type="number"], #bnear-root textarea'))
        .map((el) => el.value);
      return {
        saved: mod?._saved,
        answered: (document.getElementById('bnear-ciss-answered')?.textContent || '').trim(),
        cissTotal: (document.getElementById('bnear-ciss-total')?.textContent || '').trim(),
        verdict: (document.getElementById('bnear-ciss-verdict')?.textContent || '').trim(),
        npcAvgBreak: (document.getElementById('bnear-npc-avg-break')?.textContent || '').trim(),
        npcAvgRec: (document.getElementById('bnear-npc-avg-rec')?.textContent || '').trim(),
        nraSummary: (document.getElementById('bnear-nra-summary')?.textContent || '').trim(),
        praSummary: (document.getElementById('bnear-pra-summary')?.textContent || '').trim(),
        hudCiss: (document.getElementById('bnear-hud-ciss')?.textContent || '').trim(),
        hudNpc: (document.getElementById('bnear-hud-npc')?.textContent || '').trim(),
        hudNra: (document.getElementById('bnear-hud-nra')?.textContent || '').trim(),
        hudPra: (document.getElementById('bnear-hud-pra')?.textContent || '').trim(),
        inputsEmpty: textInputs.length > 0 && textInputs.every((v) => v === ''),
        stateNotesEmpty: s?.npc?.note === '' && s?.nra_pra?.note === '',
      };
    });
    check('A2 E2E #5: đổi bệnh nhân (exam:session-started) reset sạch 100% cả 3 tab CISS/NPC/NRA-PRA (state + UI + HUD)',
      a2ResetOk && a2Reset.saved === false &&
      a2Reset.answered === '0' && a2Reset.cissTotal === '—' && a2Reset.verdict === 'Chưa đo' &&
      a2Reset.npcAvgBreak === '—' && a2Reset.npcAvgRec === '—' &&
      a2Reset.nraSummary.includes('Chưa đo') && a2Reset.praSummary.includes('Chưa đo') &&
      a2Reset.hudCiss === 'Chưa đo' && a2Reset.hudNpc === 'Chưa đo' &&
      a2Reset.hudNra === 'Chưa đo' && a2Reset.hudPra === 'Chưa đo' &&
      a2Reset.inputsEmpty && a2Reset.stateNotesEmpty,
      JSON.stringify(a2Reset));

    await page.evaluate(() => {
      document.querySelectorAll('.toast-notification').forEach((el) => el.remove());
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.locator('[data-test="bnear-tab-nra_pra"]').click();
    await page.waitForTimeout(120);
    const a2Mobile = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="bnear-root"]');
      const top = board?.querySelector('#bnear-hud');
      const stage = board?.querySelector('#bnear-stage');
      const controls = board?.querySelector('#bnear-controls');
      const saveBtn = board?.querySelector('[data-test="bnear-save-btn"]');
      const docLink = board?.querySelector('[data-test="bnear-doc-link"]');
      const visibleButtons = [...(board?.querySelectorAll('button') || [])].filter((b) => b.offsetParent !== null);
      const minBtn = visibleButtons.length
        ? Math.min(...visibleButtons.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
        : 0;
      const saveRect = saveBtn?.getBoundingClientRect();
      const docRect = docLink?.getBoundingClientRect();
      const controlsRect = controls?.getBoundingClientRect();
      const cards = board ? [...board.querySelectorAll('.bnear-nrapra-card')].map((c) => c.getBoundingClientRect()) : [];
      const stacked = cards.length === 2 && cards.every((r, i) => i === 0 || r.top >= cards[i - 1].bottom - 2);
      const hit = saveRect ? document.elementFromPoint(saveRect.left + saveRect.width / 2, saveRect.top + saveRect.height / 2) : null;
      const inputs = [...(board?.querySelectorAll('.bnear-input,.bnear-select,.bnear-note-input') || [])]
        .filter((e) => e.offsetParent !== null);
      const minInputH = inputs.length ? Math.min(...inputs.map((e) => e.getBoundingClientRect().height)) : 0;
      const maxInputFont = inputs.length ? Math.max(...inputs.map((e) => parseFloat(getComputedStyle(e).fontSize) || 0)) : 0;
      return {
        overflowX: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
          stage ? stage.scrollWidth - stage.clientWidth : 0),
        rootVertical: !!root?.classList.contains('vt-shell--vertical'),
        topInteractive: top ? top.querySelectorAll('button,input,select,textarea,a').length : -1,
        minBtn,
        minInputH,
        maxInputFont,
        saveH: saveRect?.height || 0,
        docH: docRect?.height || 0,
        saveVisible: !!saveRect && saveRect.width > 0 && saveRect.height > 0 && saveRect.bottom <= window.innerHeight + 1,
        saveHitInside: !!hit && (hit === saveBtn || !!hit.closest?.('[data-test="bnear-save-btn"]')),
        controlsInViewport: !!controlsRect && controlsRect.bottom <= window.innerHeight + 1,
        stacked,
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'a2-binocular-near-390.png') });
    check('A2 E2E #6: 390×844 overflowX ≤ 2, mọi nút ≥ 44px, ô nhập ≥ 44px/16px, 2 thẻ NRA/PRA xếp dọc, nút Lưu hiển thị & click được; artifact a2-binocular-near-390.png',
      a2Mobile.rootVertical && a2Mobile.overflowX <= 2 && a2Mobile.topInteractive === 0 &&
      a2Mobile.minBtn >= 44 && a2Mobile.minInputH >= 44 && a2Mobile.maxInputFont >= 16 &&
      a2Mobile.saveH >= 44 && a2Mobile.docH >= 44 && a2Mobile.saveVisible &&
      a2Mobile.saveHitInside && a2Mobile.controlsInViewport && a2Mobile.stacked,
      JSON.stringify(a2Mobile));

    await page.evaluate(() => {
      window.isCalibrationValid = window.__a2SavedCal;
      const dm = window.__displayManager;
      if (dm) dm.setMirrorMode(!!window.__a2SavedMirror);
      window.__currentExam = window.__a2PrevExam || null;
    });

    // ================================================================
    // A4 Đợt 4 — E2E Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh Anaglyph):
    // no-gate + canvas #FFFFFF + chip 0.4 m + Mirror Tạm nghỉ; đổi màu
    // anaglyph runtime; đo Aniseikonia (phím + phương) → tab Cyclotorsion
    // (OD/OS, Excyclo/Incyclo, H ẩn bảng + #menu-toggle-btn ẩn, Esc hiện);
    // D hỏi xác nhận khi có số đo dở; chưa mở phiên chặn fake-save; mở
    // phiên lưu S đúng 1 lần + Outbox B7; báo cáo Modal/Print + CSV;
    // đổi bệnh nhân reset sạch; mobile 390×844 + artifact a4-aniseikonia-390.png.
    // ================================================================
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const dm = window.__displayManager;
      window.__a4PrevExam = window.__currentExam;
      window.__a4SavedCal = window.isCalibrationValid;
      window.__a4SavedMirror = dm ? dm.isMirrorEnabled() : false;
      window.isCalibrationValid = () => false;
      if (dm) dm.setMirrorMode(true);
      window.__currentExam = null;
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });
    await openTest('binocular-aniseikonia-cyclotorsion');
    await page.waitForTimeout(250);
    const a4Open = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="ac-root"]');
      const canvas = board?.querySelector('#ac-canvas');
      const chip = document.getElementById('distance-indicator');
      const badge = document.getElementById('mirror-mode-indicator');
      let bgWhite = false;
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        try {
          const p = canvas.getContext('2d').getImageData(2, 2, 1, 1).data;
          bgWhite = p[0] > 250 && p[1] > 250 && p[2] > 250;
        } catch (_) { /* ignore */ }
      }
      return {
        rendered: !!root && root.classList.contains('ac-shell') &&
          root.classList.contains('vt-shell--split'),
        bgWhite,
        canvasW: canvas?.width || 0,
        canvasH: canvas?.height || 0,
        activeDistance: Number(window.__calibrator?.distanceM),
        chipVisible: !!chip && getComputedStyle(chip).display !== 'none' &&
          chip.getBoundingClientRect().width > 0,
        chipText: (chip?.textContent || '').trim(),
        acDistanceText: (document.getElementById('ac-distance-value')?.textContent || '').trim(),
        mirrorApplied: document.getElementById('workspace-diagnostic')?.getAttribute('data-mirror-applied'),
        badgeText: (badge?.textContent || '').trim(),
        badgeVisible: !!badge && getComputedStyle(badge).display !== 'none',
        tabDefault: document.querySelector('[data-test="ac-tab-aniseikonia"]')?.getAttribute('aria-pressed'),
        cycloPanelHidden: document.querySelector('[data-test="ac-panel-cyclotorsion"]')?.hidden,
        saveLabelHook: !!board?.querySelector('[data-test="ac-save-btn"] [data-vt-save-label]'),
        docHref: board?.querySelector('[data-test="ac-doc-link"]')?.getAttribute('href') || '',
        bannerVisible: document.getElementById('ac-no-session')?.hidden === false,
      };
    });
    check('A4 E2E #1: mở bài no-gate, canvas nền #FFFFFF, chip 0.4 m, Mirror Tạm nghỉ, tab Aniseikonia mặc định, nút Lưu + docs',
      a4Open.rendered && a4Open.bgWhite && a4Open.canvasW > 0 && a4Open.canvasH > 0 &&
      Math.abs(a4Open.activeDistance - 0.4) < 1e-6 &&
      a4Open.chipVisible && /0\.4\s*m/.test(a4Open.chipText) && a4Open.acDistanceText === '0.4m' &&
      a4Open.mirrorApplied === 'false' &&
      /Tạm nghỉ/.test(a4Open.badgeText) && a4Open.badgeVisible &&
      a4Open.tabDefault === 'true' && a4Open.cycloPanelHidden === true &&
      a4Open.saveLabelHook && a4Open.docHref === '/docs/aniseikonia_cyclotorsion.html' &&
      a4Open.bannerVisible,
      JSON.stringify(a4Open));

    // Đổi màu anaglyph runtime → canvas phải vẽ lại theo màu mới (không cache màu cũ).
    const a4Color = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const canvas = document.getElementById('ac-canvas');
      const ctx = canvas.getContext('2d');
      const count = () => {
        const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let cyan = 0, red = 0, green = 0, blue = 0;
        const stepX = Math.max(1, Math.floor(canvas.width / 240));
        const stepY = Math.max(1, Math.floor(canvas.height / 240));
        for (let y = 0; y < canvas.height; y += stepY) {
          for (let x = 0; x < canvas.width; x += stepX) {
            const i = (y * canvas.width + x) * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            if (g > 200 && b > 200 && r < 160) cyan++;
            else if (r > 200 && g < 160 && b < 160) red++;
            else if (g > 200 && r < 80 && b < 80) green++;
            else if (b > 200 && r < 80 && g < 80) blue++;
          }
        }
        return { cyan, red, green, blue };
      };
      const old = window.__anaglyphColors;
      const before = count();
      window.__anaglyphColors = { cyan: '#00FF00', red: '#0000FF' };
      mod._draw();
      const after = count();
      if (old === undefined) delete window.__anaglyphColors;
      else window.__anaglyphColors = old;
      mod._draw();
      return { before, after, restored: count() };
    });
    check('A4 E2E #2: đổi window.__anaglyphColors runtime → canvas vẽ lại đúng Lục/Đỏ mới',
      a4Color.before.cyan > 30 && a4Color.before.red > 30 &&
      a4Color.after.green > 30 && a4Color.after.blue > 30 &&
      a4Color.after.cyan === 0 && a4Color.after.red === 0 &&
      a4Color.restored.cyan > 30 && a4Color.restored.red > 30,
      JSON.stringify(a4Color));

    await page.evaluate(() => {
      window.__a4Events = [];
      if (!window.__a4HostCapBound) {
        window.__a4HostCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.testId === 'binocular-aniseikonia-cyclotorsion') {
            window.__a4Events.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
      document.activeElement?.blur?.();
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });

    // Aniseikonia: ↑/→ +0.5%, Shift+→ +2%, ↓ −0.5%; đổi phương Dọc 90°; Enter/ghi nhận.
    await page.keyboard.press('ArrowUp');            // +0.5%
    await page.keyboard.press('ArrowRight');         // +1.0%
    await page.keyboard.press('Shift+ArrowRight');   // +3.0%
    await page.keyboard.press('ArrowUp');            // +3.5%
    await page.keyboard.press('ArrowDown');          // +3.0%
    await page.keyboard.press('ArrowUp');            // +3.5%
    await page.waitForTimeout(120);
    await page.locator('[data-test="ac-meridian-vertical"]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-test="ac-an-record"]').click();
    await page.waitForTimeout(100);

    // Chuyển tab bằng phím 2 → Cyclotorsion: OD +4.5° = Excyclotorsion; Space sang OS = Incyclotorsion.
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('2');
    await page.waitForTimeout(100);
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight'); // 0.5 → 3.0
    await page.keyboard.press('Shift+ArrowRight'); // 5.0? (giữ lại kiểm bước nhanh rồi trả về 4.5)
    await page.keyboard.press('ArrowLeft'); // 4.5
    await page.waitForTimeout(120);
    const a4CycloOd = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod._getState();
      return {
        tab: mod._tab,
        eye: s.cyclotorsion.testedEye,
        angle: s.cyclotorsion.angleDeg,
        valueText: (document.getElementById('ac-cyclo-value')?.textContent || '').trim(),
        dir: (document.getElementById('ac-cyclo-dir')?.textContent || '').trim(),
        cls: (document.getElementById('ac-cyclo-class')?.textContent || '').trim(),
        odPressed: document.querySelector('[data-test="ac-cyclo-eye-OD"]')?.getAttribute('aria-pressed'),
        osPressed: document.querySelector('[data-test="ac-cyclo-eye-OS"]')?.getAttribute('aria-pressed'),
        cycloPanelVisible: document.querySelector('[data-test="ac-panel-cyclotorsion"]')?.hidden === false,
      };
    });
    await page.keyboard.press(' '); // Space → OS
    await page.waitForTimeout(100);
    const a4CycloOs = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod._getState();
      return {
        eye: s.cyclotorsion.testedEye,
        angle: s.cyclotorsion.angleDeg,
        dir: (document.getElementById('ac-cyclo-dir')?.textContent || '').trim(),
        cls: (document.getElementById('ac-cyclo-class')?.textContent || '').trim(),
        odPressed: document.querySelector('[data-test="ac-cyclo-eye-OD"]')?.getAttribute('aria-pressed'),
        osPressed: document.querySelector('[data-test="ac-cyclo-eye-OS"]')?.getAttribute('aria-pressed'),
      };
    });
    await page.keyboard.press(' '); // Space → OD
    await page.waitForTimeout(100);
    const a4Measure = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod._getState();
      return {
        anValue: s.aniseikonia.valuePercent,
        anRecorded: s.aniseikonia.recorded,
        meridian: s.aniseikonia.meridian,
        anValueText: (document.getElementById('ac-aniseikonia-value')?.textContent || '').trim(),
        anDesc: (document.getElementById('ac-aniseikonia-desc')?.textContent || '').trim(),
        anClass: (document.getElementById('ac-aniseikonia-class')?.textContent || '').trim(),
        meridianVerticalPressed: document.querySelector('[data-test="ac-meridian-vertical"]')?.getAttribute('aria-pressed'),
        anPill: (document.getElementById('ac-summary-aniseikonia')?.textContent || '').trim(),
        anRecordBtn: (document.getElementById('ac-an-record-btn')?.textContent || '').trim(),
        eye: s.cyclotorsion.testedEye,
        cycloDirNow: (document.getElementById('ac-cyclo-dir')?.textContent || '').trim(),
      };
    });
    check('A4 E2E #3: phím ↑/→/Shift+→/↓ đo Aniseikonia 3.5% + phương Dọc 90°; phím 2 chuyển tab; OD +4.5° Excyclo, Space OS Incyclo',
      a4CycloOd.tab === 'cyclotorsion' && a4CycloOd.eye === 'OD' &&
      Math.abs(a4CycloOd.angle - 4.5) < 1e-9 && a4CycloOd.valueText === '+4.5°' &&
      a4CycloOd.dir === 'Excyclotorsion' && /trung bình/.test(a4CycloOd.cls) &&
      a4CycloOd.odPressed === 'true' && a4CycloOd.osPressed === 'false' &&
      a4CycloOd.cycloPanelVisible &&
      a4CycloOs.eye === 'OS' && Math.abs(a4CycloOs.angle - 4.5) < 1e-9 &&
      a4CycloOs.dir === 'Incyclotorsion' && /trung bình/.test(a4CycloOs.cls) &&
      a4CycloOs.odPressed === 'false' && a4CycloOs.osPressed === 'true' &&
      Math.abs(a4Measure.anValue - 3.5) < 1e-9 && a4Measure.anRecorded === true &&
      a4Measure.meridian === 'vertical' && a4Measure.meridianVerticalPressed === 'true' &&
      a4Measure.anValueText === '+3.5%' &&
      a4Measure.anDesc === 'OD nhỏ hơn OS 3.5%' &&
      /Trung bình/.test(a4Measure.anClass) &&
      a4Measure.anPill === 'Aniseikonia: Đã ghi' && a4Measure.anRecordBtn === 'Đã ghi ✓' &&
      a4Measure.eye === 'OD' && a4Measure.cycloDirNow === 'Excyclotorsion',
      `od=${JSON.stringify(a4CycloOd)}, os=${JSON.stringify(a4CycloOs)}, measure=${JSON.stringify(a4Measure)}`);

    // H ẩn bảng (is-testing + #menu-toggle-btn/#distance-indicator ẩn) → Esc hiện lại → Enter chốt phần Xoay trục.
    await page.keyboard.press('h');
    await page.waitForTimeout(150);
    const a4Hidden = await page.evaluate(() => {
      const root = document.getElementById('ac-root');
      const panel = root?.querySelector('[data-test="ac-panel-aniseikonia"]')?.closest('.ac-panel');
      const showBtn = document.getElementById('ac-show-panel');
      const menuBtn = document.getElementById('menu-toggle-btn');
      const chip = document.getElementById('distance-indicator');
      return {
        testing: !!root && root.classList.contains('is-testing'),
        panelDisplay: panel ? getComputedStyle(panel).display : '',
        showBtnVisible: !!showBtn && !showBtn.hidden && showBtn.getBoundingClientRect().width > 0,
        menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : '',
        chipDisplay: chip ? getComputedStyle(chip).display : '',
        stageCursor: getComputedStyle(document.getElementById('ac-stage')).cursor,
      };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const a4Shown = await page.evaluate(() => {
      const root = document.getElementById('ac-root');
      const panel = root?.querySelector('[data-test="ac-panel-aniseikonia"]')?.closest('.ac-panel');
      const menuBtn = document.getElementById('menu-toggle-btn');
      const chip = document.getElementById('distance-indicator');
      return {
        testing: !!root && root.classList.contains('is-testing'),
        panelDisplay: panel ? getComputedStyle(panel).display : '',
        menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : '',
        chipDisplay: chip ? getComputedStyle(chip).display : '',
        stillCurrentTest: window.__state?.currentTest || '',
      };
    });
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    const a4CycloRecorded = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod._getState();
      return {
        recorded: s.cyclotorsion.recorded,
        angle: s.cyclotorsion.angleDeg,
        eye: s.cyclotorsion.testedEye,
        pill: (document.getElementById('ac-summary-cyclotorsion')?.textContent || '').trim(),
        recordBtn: (document.getElementById('ac-cy-record-btn')?.textContent || '').trim(),
      };
    });
    check('A4 E2E #4: H ẩn bảng + #menu-toggle-btn/#distance-indicator ẩn; Esc hiện lại; Enter chốt Xoay trục 4.5° Excyclo OD',
      a4Hidden.testing && a4Hidden.panelDisplay === 'none' && a4Hidden.showBtnVisible &&
      a4Hidden.menuDisplay === 'none' && a4Hidden.chipDisplay === 'none' &&
      a4Hidden.stageCursor === 'none' &&
      !a4Shown.testing && a4Shown.panelDisplay !== 'none' &&
      a4Shown.menuDisplay !== 'none' && a4Shown.chipDisplay !== 'none' &&
      a4Shown.stillCurrentTest === 'binocular-aniseikonia-cyclotorsion' &&
      a4CycloRecorded.recorded === true && a4CycloRecorded.eye === 'OD' &&
      Math.abs(a4CycloRecorded.angle - 4.5) < 1e-9 &&
      a4CycloRecorded.pill === 'Xoay trục: Đã ghi' && a4CycloRecorded.recordBtn === 'Đã ghi ✓',
      `hidden=${JSON.stringify(a4Hidden)}, shown=${JSON.stringify(a4Shown)}, rec=${JSON.stringify(a4CycloRecorded)}`);

    // D đổi cự ly khi có số đo dở → hỏi xác nhận; Hủy giữ nguyên số đo + Gần 0.4 m.
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('d');
    await page.waitForTimeout(220);
    const a4Dlg = await page.evaluate(() => {
      const overlay = document.querySelector('.global-dialog-overlay');
      const confirmBtn = overlay?.querySelector('.global-dialog-confirm');
      const cancelBtn = overlay?.querySelector('.global-dialog-cancel');
      return {
        open: !!overlay && !!confirmBtn && !!cancelBtn &&
          getComputedStyle(overlay).display !== 'none' &&
          overlay.getBoundingClientRect().width > 0,
        text: overlay?.textContent || '',
        activeDistance: Number(window.__calibrator?.distanceM),
        modMode: window.__getTestModule('binocular-aniseikonia-cyclotorsion')?._distanceMode,
      };
    });
    const a4DlgCancel = page.locator('.global-dialog-cancel:visible');
    if (await a4DlgCancel.count()) { await a4DlgCancel.first().click(); await page.waitForTimeout(180); }
    const a4DlgAfter = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod?._getState();
      return {
        overlayGone: !document.querySelector('.global-dialog-overlay'),
        activeDistance: Number(window.__calibrator?.distanceM),
        modMode: mod?._distanceMode,
        anValue: s?.aniseikonia.valuePercent,
        cyAngle: s?.cyclotorsion.angleDeg,
        anPill: (document.getElementById('ac-summary-aniseikonia')?.textContent || '').trim(),
        cyPill: (document.getElementById('ac-summary-cyclotorsion')?.textContent || '').trim(),
      };
    });
    check('A4 E2E #5: D đổi cự ly khi có số đo dở hỏi xác nhận; Hủy giữ Gần 0.4 m + nguyên số đo 2 phần',
      a4Dlg.open && /Đổi cự ly sang Xa/.test(a4Dlg.text) &&
      /Đổi cự ly & xóa số đo/.test(a4Dlg.text) &&
      Math.abs(a4Dlg.activeDistance - 0.4) < 1e-6 && a4Dlg.modMode === 'near' &&
      a4DlgAfter.overlayGone && Math.abs(a4DlgAfter.activeDistance - 0.4) < 1e-6 &&
      a4DlgAfter.modMode === 'near' &&
      Math.abs(a4DlgAfter.anValue - 3.5) < 1e-9 &&
      Math.abs(a4DlgAfter.cyAngle - 4.5) < 1e-9 &&
      a4DlgAfter.anPill === 'Aniseikonia: Đã ghi' && a4DlgAfter.cyPill === 'Xoay trục: Đã ghi',
      `dlg=${JSON.stringify(a4Dlg)}, after=${JSON.stringify(a4DlgAfter)}`);

    // Chưa mở phiên: bấm Lưu bị chặn fake-save, giữ nguyên số đo, không phát event.
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.locator('[data-test="ac-save-btn"]').click();
    await page.waitForTimeout(200);
    const a4FakeSave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod?._getState();
      const btn = document.getElementById('ac-save-btn');
      return {
        saved: mod?._saved,
        attempted: mod?._saveAttempted,
        events: (window.__a4Events || []).length,
        anValue: s?.aniseikonia.valuePercent,
        cyAngle: s?.cyclotorsion.angleDeg,
        status: (document.getElementById('ac-status')?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
        results: (window.__currentExam?.results || []).length,
      };
    });
    check('A4 E2E #6: chưa mở phiên bấm Lưu bị chặn fake-save (blocked), giữ nguyên 3.5% / 4.5°, 0 event',
      a4FakeSave.saved === false && a4FakeSave.events === 0 &&
      Math.abs(a4FakeSave.anValue - 3.5) < 1e-9 &&
      Math.abs(a4FakeSave.cyAngle - 4.5) < 1e-9 &&
      /Chưa mở phiên khám/.test(a4FakeSave.status) &&
      a4FakeSave.saveState === 'blocked' && a4FakeSave.results === 0,
      JSON.stringify(a4FakeSave));

    // Mở phiên mới → reset sạch 2 tab; nhập lại qua UI rồi phím S lưu đúng 1 lần + Outbox B7.
    await page.evaluate(() => {
      const now = Date.now();
      window.__currentExam = {
        patientId: '0900000014_A4', patientName: 'Bệnh Nhân Kiểm Thử A4', patientAge: 36,
        patientYOB: '1990', startTime: now - 1000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    await page.waitForTimeout(200);
    const a4OpenedReset = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod?._getState();
      return {
        anValue: s?.aniseikonia.valuePercent,
        anRecorded: s?.aniseikonia.recorded,
        cyAngle: s?.cyclotorsion.angleDeg,
        cyRecorded: s?.cyclotorsion.recorded,
        anPill: (document.getElementById('ac-summary-aniseikonia')?.textContent || '').trim(),
        cyPill: (document.getElementById('ac-summary-cyclotorsion')?.textContent || '').trim(),
        bannerHidden: document.getElementById('ac-no-session')?.hidden,
      };
    });
    check('A4 E2E #7: mở phiên (exam:session-started) reset sạch 2 tab, ẩn banner chưa mở phiên',
      a4OpenedReset.anValue === 0 && a4OpenedReset.anRecorded === false &&
      a4OpenedReset.cyAngle === 0 && a4OpenedReset.cyRecorded === false &&
      a4OpenedReset.anPill === 'Aniseikonia: Chưa đo' &&
      a4OpenedReset.cyPill === 'Xoay trục: Chưa đo' &&
      a4OpenedReset.bannerHidden === true,
      JSON.stringify(a4OpenedReset));

    await page.locator('[data-test="ac-tab-aniseikonia"]').click();
    await page.waitForTimeout(80);
    await page.locator('[data-test="ac-meridian-vertical"]').click();
    await page.locator('[data-test="ac-an-plus-2"]').click();
    await page.locator('[data-test="ac-an-plus-05"]').click();
    await page.locator('[data-test="ac-an-plus-05"]').click();
    await page.locator('[data-test="ac-an-plus-05"]').click();
    await page.locator('[data-test="ac-an-record"]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-test="ac-tab-cyclotorsion"]').click();
    await page.waitForTimeout(80);
    await page.locator('[data-test="ac-cy-plus-2"]').click();
    await page.locator('[data-test="ac-cy-plus-2"]').click();
    await page.locator('[data-test="ac-cy-plus-05"]').click();
    await page.locator('[data-test="ac-cy-record"]').click();
    await page.waitForTimeout(120);
    const a4ReadySave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod?._getState();
      return {
        anValue: s?.aniseikonia.valuePercent,
        anRecorded: s?.aniseikonia.recorded,
        meridian: s?.aniseikonia.meridian,
        cyAngle: s?.cyclotorsion.angleDeg,
        cyEye: s?.cyclotorsion.testedEye,
        cyRecorded: s?.cyclotorsion.recorded,
        saveState: document.getElementById('ac-save-btn')?.dataset.saveState || '',
        events: (window.__a4Events || []).length,
      };
    });
    await page.evaluate(() => {
      window.__a4Enqueued = [];
      const q = window.OfflineSyncQueue;
      if (q && typeof q.enqueueSession === 'function' && !q.__a4Wrap) {
        const orig = q.enqueueSession.bind(q);
        q.__a4Wrap = true;
        q.enqueueSession = (pid, rec) => {
          window.__a4Enqueued.push({
            pid, id: rec && rec.id, test_id: rec && rec.test_id, gameName: rec && rec.gameName,
          });
          return orig(pid, rec);
        };
      }
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    const a4SaveOk = await waitForUi(page, 'A4 E2E #8: phím S lưu đúng 1 lần + Outbox B7',
      () => window.__getTestModule('binocular-aniseikonia-cyclotorsion')?._saved === true &&
        (window.__a4Events || []).length === 1 &&
        (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-aniseikonia-cyclotorsion').length === 1 &&
        (window.__a4Enqueued || []).filter((q) => q && q.test_id === 'binocular-aniseikonia-cyclotorsion').length === 1 &&
        /Đã lưu ✓/.test(document.getElementById('ac-save-btn')?.textContent || ''), null, 8000);
    const a4Saved = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const ev = (window.__a4Events || [])[0] || {};
      const btn = document.getElementById('ac-save-btn');
      const queued = (window.__a4Enqueued || []).filter((q) => q && q.test_id === 'binocular-aniseikonia-cyclotorsion');
      const p = ev.aniseikonia_cyclotorsion_payload || {};
      return {
        saved: mod?._saved,
        label: (btn?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
        events: (window.__a4Events || []).length,
        testId: ev.testId || null,
        testType: ev.test_type || null,
        distanceMode: ev.distance_mode || null,
        eye: ev.eye_tested || null,
        schema: p.schemaVersion || null,
        anValue: p.aniseikonia?.valuePercent,
        anMeridian: p.aniseikonia?.meridian,
        anRecorded: p.aniseikonia?.recorded,
        cyAngle: p.cyclotorsion?.angleDeg,
        cyEye: p.cyclotorsion?.testedEye,
        cyRecorded: p.cyclotorsion?.recorded,
        metricsFlat: !!ev.clinical_metrics &&
          Object.values(ev.clinical_metrics).every((v) => v !== null && typeof v !== 'object'),
        metricDistanceMode: ev.clinical_metrics?.['Chế độ cự ly'] || '',
        metricDistanceM: ev.clinical_metrics?.['Khoảng cách (m)'],
        metricAn: ev.clinical_metrics?.['Aniseikonia (%)'] || '',
        metricMeridian: ev.clinical_metrics?.['Aniseikonia — Phương đo'] || '',
        metricCy: ev.clinical_metrics?.['Xoay trục (°)'] || '',
        metricCyEye: ev.clinical_metrics?.['Xoay trục — Mắt đo'] || '',
        metricCyLayout: ev.clinical_metrics?.['Kiểu đo xoay trục'] || '',
        metricInterpret: ev.clinical_metrics?.['Nhận định tham chiếu'] || '',
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-aniseikonia-cyclotorsion').length,
        queued,
      };
    });
    check('A4 E2E #8: nhập lại 3.5% Dọc 90° + 4.5° Excyclo OD; phím S lưu 1 lần "Đã lưu ✓", payload phẳng + Outbox diag-binocular-aniseikonia-cyclotorsion-*',
      a4ReadySave.anValue === 3.5 && a4ReadySave.anRecorded === true &&
      a4ReadySave.meridian === 'vertical' && a4ReadySave.cyAngle === 4.5 &&
      a4ReadySave.cyEye === 'OD' && a4ReadySave.cyRecorded === true &&
      a4ReadySave.events === 0 &&
      a4SaveOk && a4Saved.saved === true &&
      a4Saved.label === 'Đã lưu ✓' && a4Saved.saveState === 'saved' &&
      a4Saved.events === 1 && a4Saved.testId === 'binocular-aniseikonia-cyclotorsion' &&
      a4Saved.testType === 'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)' &&
      a4Saved.distanceMode === 'near' && a4Saved.eye === 'OU' && a4Saved.schema === 1 &&
      a4Saved.anValue === 3.5 && a4Saved.anMeridian === 'vertical' && a4Saved.anRecorded === true &&
      a4Saved.cyAngle === 4.5 && a4Saved.cyEye === 'OD' && a4Saved.cyRecorded === true &&
      a4Saved.metricsFlat && a4Saved.metricDistanceMode === 'Nhìn gần' &&
      Math.abs(Number(a4Saved.metricDistanceM) - 0.4) < 1e-9 &&
      a4Saved.metricAn === '3.5% (OD nhỏ hơn OS)' &&
      a4Saved.metricMeridian === 'Dọc (90°)' &&
      a4Saved.metricCy === '4.5° Excyclotorsion (Xoay ngoài OD)' &&
      a4Saved.metricCyEye === 'OD' &&
      /2 vạch song song/.test(a4Saved.metricCyLayout) && /Ngang 0°/.test(a4Saved.metricCyLayout) &&
      /Trung bình/.test(a4Saved.metricInterpret) && /Xoay trục trung bình/.test(a4Saved.metricInterpret) &&
      a4Saved.results === 1 && a4Saved.queued.length === 1 &&
      /^diag-binocular-aniseikonia-cyclotorsion-/.test(a4Saved.queued[0].id || ''),
      `ready=${JSON.stringify(a4ReadySave)}, ok=${a4SaveOk}, saved=${JSON.stringify(a4Saved)}`);

    // Báo cáo Modal + In A4/PDF có dòng kết quả + nhận định; CSV sạch [object Object].
    const a4Report = await page.evaluate(() => {
      const exam = window.__currentExam || {};
      const modalHtml = window.examSessionManager.generateReportHTML(false, exam);
      const printHtml = window.examSessionManager.generateReportHTML(true, exam);
      const parse = (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const text = doc.body.textContent || '';
        return {
          rowsWithA4: Array.from(doc.querySelectorAll('.results-table tbody tr'))
            .filter((tr) => /Aniseikonia & Cyclotorsion|Aniseikonia \(%\)/.test(tr.textContent || '')).length,
          hasName: /Aniseikonia & Cyclotorsion \(Kính Đỏ–Xanh\)/.test(text),
          hasAn: /Aniseikonia \(%\)/.test(text),
          hasAnValue: /3\.5% \(OD nhỏ hơn OS\)/.test(text),
          hasMeridian: /Dọc \(90°\)/.test(text),
          hasCy: /Xoay trục \(°\)/.test(text),
          hasCyValue: /4\.5° Excyclotorsion \(Xoay ngoài OD\)/.test(text),
          hasInterpret: /Nhận định/.test(text),
          hasModerate: /Xoay trục trung bình/.test(text),
          hasEmptyMsg: /Chưa có kết quả bài test nào/.test(text),
        };
      };
      const modal = parse(modalHtml);
      const print = parse(printHtml);
      const onlyRes = exam.results && exam.results[0];
      const onlyHtml = window.examSessionManager.generateReportHTML(false,
        { ...exam, results: onlyRes ? [onlyRes] : [] });
      const onlyDoc = new DOMParser().parseFromString(onlyHtml, 'text/html');
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      return {
        modal, print,
        onlyNoEmpty: !/Chưa có kết quả bài test nào/.test(onlyDoc.body.textContent || ''),
        csvHasObject: csv.includes('[object Object]'),
        csvHasName: csv.includes('Aniseikonia & Cyclotorsion'),
        csvHasAn: csv.includes('Aniseikonia (%)'),
        csvHasCy: csv.includes('Xoay trục (°)'),
        csvHasAnValue: csv.includes('3.5% (OD nhỏ hơn OS)'),
        csvHasCyValue: csv.includes('4.5° Excyclotorsion (Xoay ngoài OD)'),
      };
    });
    check('A4 E2E #9: báo cáo Modal + Print có dòng kết quả + nhận định; CSV sạch [object Object], có đủ khóa A4',
      a4Report.modal.rowsWithA4 === 1 && a4Report.print.rowsWithA4 === 1 &&
      [a4Report.modal, a4Report.print].every((r) => r.hasName && r.hasAn && r.hasAnValue &&
        r.hasMeridian && r.hasCy && r.hasCyValue && r.hasInterpret && r.hasModerate && !r.hasEmptyMsg) &&
      a4Report.onlyNoEmpty &&
      !a4Report.csvHasObject && a4Report.csvHasName && a4Report.csvHasAn &&
      a4Report.csvHasCy && a4Report.csvHasAnValue && a4Report.csvHasCyValue,
      JSON.stringify(a4Report));

    // Đổi bệnh nhân (exam:session-started) → reset sạch cả 2 tab (state + UI + pill).
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: '0900000015_A4_OTHER', patientName: 'Bệnh Nhân Khác A4', patientAge: 30,
        patientYOB: '1996', startTime: Date.now() + 60000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    const a4ResetOk = await waitForUi(page, 'A4 E2E #10: đổi bệnh nhân reset sạch cả 2 tab',
      () => {
        const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
        const s = mod && mod._getState();
        return !!s && s.aniseikonia.valuePercent === 0 && s.aniseikonia.recorded === false &&
          s.cyclotorsion.angleDeg === 0 && s.cyclotorsion.recorded === false;
      }, null, 5000);
    const a4Reset = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-aniseikonia-cyclotorsion');
      const s = mod?._getState();
      return {
        saved: mod?._saved,
        anValue: s?.aniseikonia.valuePercent,
        anRecorded: s?.aniseikonia.recorded,
        cyAngle: s?.cyclotorsion.angleDeg,
        cyRecorded: s?.cyclotorsion.recorded,
        anValueText: (document.getElementById('ac-aniseikonia-value')?.textContent || '').trim(),
        anDesc: (document.getElementById('ac-aniseikonia-desc')?.textContent || '').trim(),
        cyValueText: (document.getElementById('ac-cyclo-value')?.textContent || '').trim(),
        cyDir: (document.getElementById('ac-cyclo-dir')?.textContent || '').trim(),
        anPill: (document.getElementById('ac-summary-aniseikonia')?.textContent || '').trim(),
        cyPill: (document.getElementById('ac-summary-cyclotorsion')?.textContent || '').trim(),
        anRecordBtn: (document.getElementById('ac-an-record-btn')?.textContent || '').trim(),
        cyRecordBtn: (document.getElementById('ac-cy-record-btn')?.textContent || '').trim(),
        status: (document.getElementById('ac-status')?.textContent || '').trim(),
      };
    });
    check('A4 E2E #10: đổi bệnh nhân (exam:session-started) reset sạch 100% cả 2 tab (state + UI + pill + nút ghi nhận)',
      a4ResetOk && a4Reset.saved === false &&
      a4Reset.anValue === 0 && a4Reset.anRecorded === false &&
      a4Reset.cyAngle === 0 && a4Reset.cyRecorded === false &&
      a4Reset.anValueText === '0.0%' &&
      a4Reset.anDesc === 'Cân bằng kích thước ảnh (< 1.0%)' &&
      a4Reset.cyValueText === '0.0°' && a4Reset.cyDir === 'Không xoay' &&
      a4Reset.anPill === 'Aniseikonia: Chưa đo' &&
      a4Reset.cyPill === 'Xoay trục: Chưa đo' &&
      a4Reset.anRecordBtn === 'Ghi nhận phần này' &&
      a4Reset.cyRecordBtn === 'Ghi nhận phần này',
      JSON.stringify(a4Reset));

    // Mobile 390×844: overflowX ≤ 2, mọi nút ≥ 44px, nút Lưu hiển thị & click được; artifact.
    await page.evaluate(() => {
      document.querySelectorAll('.toast-notification').forEach((el) => el.remove());
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.locator('[data-test="ac-tab-aniseikonia"]').click();
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const saveBtn = document.getElementById('ac-save-btn');
      if (saveBtn) saveBtn.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(150);
    const a4Mobile = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="ac-root"]');
      const stage = board?.querySelector('#ac-stage');
      const panel = root?.querySelector('.ac-panel');
      const saveBtn = board?.querySelector('[data-test="ac-save-btn"]');
      const docLink = board?.querySelector('[data-test="ac-doc-link"]');
      const visibleButtons = [...(board?.querySelectorAll('button') || [])].filter((b) => b.offsetParent !== null);
      const minBtn = visibleButtons.length
        ? Math.min(...visibleButtons.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
        : 0;
      const saveRect = saveBtn?.getBoundingClientRect();
      const docRect = docLink?.getBoundingClientRect();
      const stageRect = stage?.getBoundingClientRect();
      const panelRect = panel?.getBoundingClientRect();
      const hit = saveRect ? document.elementFromPoint(saveRect.left + saveRect.width / 2, saveRect.top + saveRect.height / 2) : null;
      return {
        overflowX: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
          stage ? stage.scrollWidth - stage.clientWidth : 0,
          panel ? panel.scrollWidth - panel.clientWidth : 0),
        splitColumn: !!root?.classList.contains('vt-shell--split') &&
          !!stageRect && !!panelRect && panelRect.top >= stageRect.bottom - 2,
        minBtn,
        saveH: saveRect?.height || 0,
        docH: docRect?.height || 0,
        saveVisible: !!saveRect && saveRect.width > 0 && saveRect.height > 0 &&
          saveRect.top >= 0 && saveRect.bottom <= window.innerHeight + 1,
        docVisible: !!docRect && docRect.width > 0 && docRect.height > 0 &&
          docRect.top >= 0 && docRect.bottom <= window.innerHeight + 1,
        saveHitInside: !!hit && (hit === saveBtn || !!hit.closest?.('[data-test="ac-save-btn"]')),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'a4-aniseikonia-390.png') });
    check('A4 E2E #11: 390×844 overflowX ≤ 2, mọi nút ≥ 44px, nút Lưu + docs hiển thị & click được; artifact a4-aniseikonia-390.png',
      a4Mobile.splitColumn && a4Mobile.overflowX <= 2 &&
      a4Mobile.minBtn >= 44 && a4Mobile.saveH >= 44 && a4Mobile.docH >= 44 &&
      a4Mobile.saveVisible && a4Mobile.docVisible && a4Mobile.saveHitInside &&
      fs.existsSync(path.join(ARTIFACTS, 'a4-aniseikonia-390.png')),
      JSON.stringify(a4Mobile));

    await page.evaluate(() => {
      window.isCalibrationValid = window.__a4SavedCal;
      const dm = window.__displayManager;
      if (dm) dm.setMirrorMode(!!window.__a4SavedMirror);
      window.__currentExam = window.__a4PrevExam || null;
    });

    // ================================================================
    // A5 Đợt 3 — E2E Vận nhãn đọc số kiểu DEM (DEM-Style):
    // Khuôn B nền trắng + chip 0.4 m + Mirror Tạm nghỉ; Pretest 10 số,
    // A/B 2×20, C 16×5 spacing không đều; bấm giờ + phím Q/W/E/R/Z +
    // công thức V_adj/H_adj/Ratio/Type; SHUFFLE hỏi xác nhận; H/Esc;
    // chưa mở phiên chặn fake-save; mở phiên reset + gợi ý 8–9 tuổi;
    // phím S lưu 1 lần + payload phẳng + Outbox B7; báo cáo Modal/Print
    // + CSV; Remote v3 mock chọn thẻ/bấm giờ/lỗi/hoàn tác/SAVE + Zero-PHI;
    // đổi bệnh nhân reset sạch + mobile 390×844 artifact a5-dem-390.png.
    // ================================================================
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const dm = window.__displayManager;
      window.__a5PrevExam = window.__currentExam;
      window.__a5SavedCal = window.isCalibrationValid;
      window.__a5SavedMirror = dm ? dm.isMirrorEnabled() : false;
      window.isCalibrationValid = () => false;
      if (dm) dm.setMirrorMode(true);
      window.__currentExam = null;
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
      window.__a5Events = [];
      if (!window.__a5HostCapBound) {
        window.__a5HostCapBound = true;
        document.addEventListener('visionTestCompleted', (e) => {
          if (e.detail && e.detail.testId === 'binocular-oculomotor-dem') {
            window.__a5Events.push(JSON.parse(JSON.stringify(e.detail)));
          }
        });
      }
    });
    await openTest('binocular-oculomotor-dem');
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      try { window.__remoteHost?.publishMirror?.(undefined, { force: true }); } catch (e) { /* ignore */ }
    });
    const a5Open = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="dem-root"]');
      const stage = board?.querySelector('#dem-stage');
      const chip = document.getElementById('distance-indicator');
      const badge = document.getElementById('mirror-mode-indicator');
      const saveBtn = board?.querySelector('[data-test="dem-save-btn"]');
      const docLink = board?.querySelector('[data-test="dem-doc-link"]');
      return {
        rendered: !!root && root.classList.contains('dem-shell') &&
          root.classList.contains('vt-shell--split'),
        stageBg: stage ? getComputedStyle(stage).backgroundColor : '',
        activeDistance: Number(window.__calibrator?.distanceM),
        chipVisible: !!chip && getComputedStyle(chip).display !== 'none' &&
          chip.getBoundingClientRect().width > 0,
        chipText: (chip?.textContent || '').trim(),
        demDistanceText: (document.querySelector('[data-test="dem-distance"]')?.textContent || '').trim(),
        mirrorApplied: document.getElementById('workspace-diagnostic')?.getAttribute('data-mirror-applied'),
        badgeText: (badge?.textContent || '').trim(),
        badgeVisible: !!badge && getComputedStyle(badge).display !== 'none',
        saveLabelHook: !!saveBtn?.querySelector('[data-vt-save-label]'),
        docHref: docLink?.getAttribute('href') || '',
        disclaimer: (document.querySelector('[data-test="dem-disclaimer"]')?.textContent || '').trim(),
        bannerVisible: document.getElementById('dem-no-session')?.hidden === false,
        cardDefault: document.querySelector('[data-test="dem-card-pretest"]')?.getAttribute('data-card') || '',
      };
    });
    check('A5 E2E #1: mở từ menu, render Khuôn B nền #FFFFFF, chip 0.4 m, Mirror Tạm nghỉ, link docs, banner chưa mở phiên',
      a5Open.rendered && a5Open.stageBg === 'rgb(255, 255, 255)' &&
      Math.abs(a5Open.activeDistance - 0.4) < 1e-6 &&
      a5Open.chipVisible && /0\.4\s*m/.test(a5Open.chipText) &&
      /Gần 0\.4 m/.test(a5Open.demDistanceText) &&
      a5Open.mirrorApplied === 'false' &&
      /Tạm nghỉ/.test(a5Open.badgeText) && a5Open.badgeVisible &&
      a5Open.saveLabelHook && a5Open.docHref === '/docs/oculomotor_dem.html' &&
      /không thay thế bộ công cụ DEM có bản quyền/.test(a5Open.disclaimer) &&
      a5Open.bannerVisible && a5Open.cardDefault === 'pretest',
      JSON.stringify(a5Open));

    const a5Pretest = await page.evaluate(() => {
      const digits = [...document.querySelectorAll('#dem-card-container [data-test="dem-digit"]')]
        .map((el) => (el.textContent || '').trim());
      return { count: digits.length, digits, card: document.querySelector('[data-test="dem-card-pretest"]')?.getAttribute('data-card') || '' };
    });
    await page.locator('[data-test="dem-card-btn-a"]').click();
    await page.waitForTimeout(80);
    const a5CardA = await page.evaluate(() => {
      const cols = [...document.querySelectorAll('#dem-card-container [data-test="dem-vcol"]')];
      const digits = [...document.querySelectorAll('#dem-card-container [data-test="dem-digit"]')].map((el) => (el.textContent || '').trim());
      return { cols: cols.length, colCounts: cols.map((c) => c.querySelectorAll('[data-test="dem-digit"]').length), count: digits.length, digits };
    });
    await page.locator('[data-test="dem-card-btn-b"]').click();
    await page.waitForTimeout(80);
    const a5CardB = await page.evaluate(() => {
      const cols = [...document.querySelectorAll('#dem-card-container [data-test="dem-vcol"]')];
      const digits = [...document.querySelectorAll('#dem-card-container [data-test="dem-digit"]')].map((el) => (el.textContent || '').trim());
      return { cols: cols.length, colCounts: cols.map((c) => c.querySelectorAll('[data-test="dem-digit"]').length), count: digits.length, digits };
    });
    await page.locator('[data-test="dem-card-btn-c"]').click();
    await page.waitForTimeout(100);
    const a5CardC = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#dem-card-container [data-test="dem-hrow"]')];
      const digits = [...document.querySelectorAll('#dem-card-container [data-test="dem-digit"]')].map((el) => (el.textContent || '').trim());
      const rowInfo = rows.map((row) => {
        const cells = [...row.querySelectorAll('[data-test="dem-digit"]')];
        const gaps = String(row.dataset.gaps || '').split(',').map((x) => Number(x));
        return {
          count: cells.length,
          gaps,
          sum: gaps.reduce((a, b) => a + b, 0),
          minGap: gaps.length ? Math.min(...gaps) : 0,
          firstLeft: cells[0]?.style.left || '',
          lastLeft: cells[cells.length - 1]?.style.left || '',
        };
      });
      const allGaps = rowInfo.flatMap((r) => r.gaps);
      const mean = allGaps.reduce((a, b) => a + b, 0) / Math.max(1, allGaps.length);
      const variance = allGaps.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, allGaps.length);
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      const adjacentDifferent = rowInfo.every((r, i) => i === 0 ||
        r.gaps.join(',') !== rowInfo[i - 1].gaps.join(','));
      const rowPatterns = new Set(rowInfo.map((r) => r.gaps.join(',')));
      return {
        rows: rows.length,
        count: digits.length,
        digits,
        rowCounts: [...new Set(rowInfo.map((r) => r.count))],
        rowSums: [...new Set(rowInfo.map((r) => Math.round(r.sum * 100) / 100))],
        minGap: rowInfo.length ? Math.min(...rowInfo.map((r) => r.minGap)) : 0,
        firstLeftOk: rowInfo.every((r) => r.firstLeft === '0%'),
        lastLeftOk: rowInfo.every((r) => r.lastLeft === '100%'),
        cv,
        adjacentDifferent,
        patterns: rowPatterns.size,
      };
    });
    const a5DigitsValid = [a5Pretest.digits, a5CardA.digits, a5CardB.digits, a5CardC.digits]
      .every((arr) => arr.every((d) => /^[1-9]$/.test(d)));
    const a5ABDifferent = a5CardA.digits.join('') !== a5CardB.digits.join('');
    check('A5 E2E #2: Pretest 10 số, Dọc A/B 2×20 (40 số), Ngang C 16×5 (80 số, spacing không đều, lề 0–100%, CV > 0.25)',
      a5Pretest.count === 10 && a5Pretest.card === 'pretest' &&
      a5CardA.cols === 2 && a5CardA.colCounts.every((n) => n === 20) && a5CardA.count === 40 &&
      a5CardB.cols === 2 && a5CardB.colCounts.every((n) => n === 20) && a5CardB.count === 40 &&
      a5ABDifferent && a5CardC.rows === 16 && a5CardC.count === 80 &&
      a5CardC.rowCounts.length === 1 && a5CardC.rowCounts[0] === 5 &&
      a5CardC.rowSums.length === 1 && Math.abs(a5CardC.rowSums[0] - 100) < 0.01 &&
      a5CardC.minGap >= 8 && a5CardC.firstLeftOk && a5CardC.lastLeftOk &&
      a5CardC.cv > 0.25 && a5CardC.adjacentDifferent && a5CardC.patterns > 1 &&
      a5DigitsValid,
      JSON.stringify({ pretest: a5Pretest.count, a: [a5CardA.colCounts, a5CardA.count], b: [a5CardB.colCounts, a5CardB.count], c: [a5CardC.rows, a5CardC.count, a5CardC.minGap, a5CardC.cv, a5CardC.patterns] }));

    // Đo A/B/C bằng bấm giờ thật + nhập thời gian kiểm chứng, cộng lỗi Q/W/E/R + Z hoàn tác.
    const a5SetManualTime = async (value) => {
      await page.evaluate((v) => {
        const input = document.getElementById('dem-manual-time');
        if (!input) return;
        input.value = v;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      await page.waitForTimeout(50);
    };
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('2');
    await page.waitForTimeout(80);
    await page.keyboard.press(' ');
    await page.waitForTimeout(180);
    const a5TimerRunning = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const btn = document.getElementById('dem-start-stop');
      return {
        running: !!mod?._timer?.running,
        btn: (btn?.textContent || '').trim(),
        state: (document.getElementById('dem-timer-state')?.textContent || '').trim(),
      };
    });
    await page.keyboard.press(' ');
    await page.waitForTimeout(100);
    const a5TimerStopped = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      return {
        running: !!mod?._timer?.running,
        card: mod?._card,
        recorded: !!mod?._getState().cards.a.recorded,
        rawSec: mod?._getState().cards.a.rawSec,
        state: (document.getElementById('dem-timer-state')?.textContent || '').trim(),
      };
    });
    await a5SetManualTime('21.4');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    for (const k of ['q', 'w', 'z', 'w']) await page.keyboard.press(k);
    await page.keyboard.press('3');
    await page.waitForTimeout(80);
    await a5SetManualTime('22.1');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('q');
    await page.keyboard.press('4');
    await page.waitForTimeout(80);
    await a5SetManualTime('66.2');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    for (const k of ['q', 'w', 'w', 'r']) await page.keyboard.press(k);
    await page.locator('[data-test="dem-age-band"]').selectOption('adult');
    await page.waitForTimeout(150);
    const a5Measured = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const s = mod?._getState();
      return {
        card: mod?._card,
        a: s?.cards.a,
        b: s?.cards.b,
        c: s?.cards.c,
        ageBand: s?.ageBand,
        summaryV: (document.getElementById('dem-summary-v')?.textContent || '').trim(),
        summaryH: (document.getElementById('dem-summary-h')?.textContent || '').trim(),
        summaryRatio: (document.getElementById('dem-summary-ratio')?.textContent || '').trim(),
        summaryErrors: (document.getElementById('dem-summary-errors')?.textContent || '').trim(),
        classification: (document.getElementById('dem-classification')?.textContent || '').trim(),
        classificationCode: document.getElementById('dem-classification')?.getAttribute('data-code') || '',
        errS: (document.querySelector('[data-test="dem-err-s"]')?.textContent || '').trim(),
        errO: (document.querySelector('[data-test="dem-err-o"]')?.textContent || '').trim(),
        errA: (document.querySelector('[data-test="dem-err-a"]')?.textContent || '').trim(),
        errT: (document.querySelector('[data-test="dem-err-t"]')?.textContent || '').trim(),
      };
    });
    check('A5 E2E #3: bấm giờ Start/Stop + nhập 21.4/22.1/66.2; Q/W/E/R/Z → S/O/A/T; V_adj 44.1, H_adj 67.9, Ratio 1.54, 7 lỗi, Type IV',
      a5TimerRunning.running && /Dừng/.test(a5TimerRunning.btn) && a5TimerRunning.state === 'Đang chạy' &&
      !a5TimerStopped.running && a5TimerStopped.card === 'a' && a5TimerStopped.recorded &&
      a5TimerStopped.rawSec > 0 && a5TimerStopped.state === 'Đã chốt' &&
      a5Measured.a.rawSec === 21.4 && a5Measured.a.errors.s === 1 && a5Measured.a.errors.o === 1 &&
      a5Measured.a.errors.a === 0 && a5Measured.a.errors.t === 0 &&
      a5Measured.b.rawSec === 22.1 && a5Measured.b.errors.s === 1 && a5Measured.b.errors.o === 0 &&
      a5Measured.c.rawSec === 66.2 && a5Measured.c.errors.s === 1 && a5Measured.c.errors.o === 2 &&
      a5Measured.c.errors.a === 0 && a5Measured.c.errors.t === 1 &&
      a5Measured.ageBand === 'adult' &&
      /44\.1 s/.test(a5Measured.summaryV) && /67\.9 s/.test(a5Measured.summaryH) &&
      /1\.54/.test(a5Measured.summaryRatio) &&
      /Tổng lỗi: 7 \(S3 · O3 · A0 · T1\)/.test(a5Measured.summaryErrors) &&
      /Type IV/.test(a5Measured.classification) && a5Measured.classificationCode === 'type_4' &&
      a5Measured.errS === 'Sai (S): 1' && a5Measured.errO === 'Sót (O): 2' &&
      a5Measured.errA === 'Thêm (A): 0' && a5Measured.errT === 'Đảo (T): 1',
      `timer=${JSON.stringify(a5TimerRunning)}/${JSON.stringify(a5TimerStopped)}, measured=${JSON.stringify(a5Measured)}`);

    // SHUFFLE khi có số đo dở: hỏi xác nhận; Hủy giữ nguyên, đồng ý đổi seed + ma trận mới.
    const a5BeforeShuffle = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const m = mod._getMatrix();
      return {
        seed: mod._getState().seed,
        sig: JSON.stringify({ p: m.pretest.digits, a: m.verticalA.columns, c: m.horizontalC.rowData.map((r) => r.digits) }),
        cRecorded: mod._getState().cards.c.recorded,
      };
    });
    await page.locator('[data-test="dem-shuffle-btn"]').click();
    await page.waitForTimeout(200);
    const a5ShuffleDlg = await page.evaluate(() => {
      const overlay = document.querySelector('.global-dialog-overlay');
      return {
        open: !!overlay && !!overlay.querySelector('.global-dialog-confirm') &&
          !!overlay.querySelector('.global-dialog-cancel') &&
          getComputedStyle(overlay).display !== 'none' &&
          overlay.getBoundingClientRect().width > 0,
        text: overlay?.textContent || '',
      };
    });
    await page.locator('.global-dialog-cancel:visible').first().click();
    await page.waitForTimeout(150);
    const a5ShuffleCancel = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      return {
        overlayGone: !document.querySelector('.global-dialog-overlay'),
        seed: mod._getState().seed,
        cRecorded: mod._getState().cards.c.recorded,
        ratio: (document.getElementById('dem-summary-ratio')?.textContent || '').trim(),
      };
    });
    await page.locator('[data-test="dem-shuffle-btn"]').click();
    await page.waitForTimeout(200);
    await page.locator('.global-dialog-confirm:visible').first().click();
    await page.waitForTimeout(200);
    const a5ShuffleDone = await page.evaluate((beforeSig) => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const m = mod._getMatrix();
      const s = mod._getState();
      return {
        seed: s.seed,
        seedText: (document.querySelector('[data-test="dem-seed"]')?.textContent || '').trim(),
        card: mod._card,
        cRecorded: s.cards.c.recorded,
        aRecorded: s.cards.a.recorded,
        sig: JSON.stringify({ p: m.pretest.digits, a: m.verticalA.columns, c: m.horizontalC.rowData.map((r) => r.digits) }),
        beforeSig,
      };
    }, a5BeforeShuffle.sig);
    check('A5 E2E #4: SHUFFLE khi có số đo dở hỏi xác nhận; Hủy giữ nguyên seed/số đo; đồng ý đổi seed + ma trận mới',
      a5ShuffleDlg.open && /Đổi bộ số mới/.test(a5ShuffleDlg.text) &&
      /số đo dở/.test(a5ShuffleDlg.text) &&
      a5ShuffleCancel.overlayGone && a5ShuffleCancel.seed === a5BeforeShuffle.seed &&
      a5ShuffleCancel.cRecorded && /1\.54/.test(a5ShuffleCancel.ratio) &&
      a5ShuffleDone.seed !== a5BeforeShuffle.seed &&
      a5ShuffleDone.seedText === `#${a5ShuffleDone.seed}` &&
      a5ShuffleDone.card === 'pretest' && !a5ShuffleDone.cRecorded && !a5ShuffleDone.aRecorded &&
      a5ShuffleDone.sig !== a5ShuffleDone.beforeSig,
      JSON.stringify({ dlg: a5ShuffleDlg, cancel: a5ShuffleCancel, done: { ...a5ShuffleDone, sig: undefined, beforeSig: undefined } }));

    // Nhập lại nhanh A/B/C (đủ dữ liệu cho fake-save và H/Esc).
    await page.locator('[data-test="dem-card-btn-a"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('21.4');
    await page.locator('[data-test="dem-card-btn-b"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('22.1');
    await page.locator('[data-test="dem-card-btn-c"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('66.2');
    await page.evaluate(() => { document.activeElement?.blur?.(); });

    // H ẩn bảng + #menu-toggle-btn/#distance-indicator; Esc hiện lại không thoát bài.
    await page.keyboard.press('h');
    await page.waitForTimeout(150);
    const a5Hidden = await page.evaluate(() => {
      const root = document.getElementById('dem-root');
      const panel = root?.querySelector('.dem-panel');
      const showBtn = document.getElementById('dem-show-panel');
      const menuBtn = document.getElementById('menu-toggle-btn');
      const chip = document.getElementById('distance-indicator');
      return {
        testing: !!root && root.classList.contains('is-testing'),
        panelDisplay: panel ? getComputedStyle(panel).display : '',
        showBtnVisible: !!showBtn && !showBtn.hidden && showBtn.getBoundingClientRect().width > 0,
        menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : '',
        chipDisplay: chip ? getComputedStyle(chip).display : '',
        barVisible: !!document.getElementById('dem-testing-bar') && !document.getElementById('dem-testing-bar').hidden,
      };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const a5Shown = await page.evaluate(() => {
      const root = document.getElementById('dem-root');
      const panel = root?.querySelector('.dem-panel');
      const menuBtn = document.getElementById('menu-toggle-btn');
      const chip = document.getElementById('distance-indicator');
      return {
        testing: !!root && root.classList.contains('is-testing'),
        panelDisplay: panel ? getComputedStyle(panel).display : '',
        menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : '',
        chipDisplay: chip ? getComputedStyle(chip).display : '',
        stillCurrentTest: window.__state?.currentTest || '',
      };
    });
    check('A5 E2E #5: H ẩn sidepanel + #menu-toggle-btn/#distance-indicator; Esc hiện lại mà không thoát bài',
      a5Hidden.testing && a5Hidden.panelDisplay === 'none' && a5Hidden.showBtnVisible &&
      a5Hidden.menuDisplay === 'none' && a5Hidden.chipDisplay === 'none' && a5Hidden.barVisible &&
      !a5Shown.testing && a5Shown.panelDisplay !== 'none' &&
      a5Shown.menuDisplay !== 'none' && a5Shown.chipDisplay !== 'none' &&
      a5Shown.stillCurrentTest === 'binocular-oculomotor-dem',
      `hidden=${JSON.stringify(a5Hidden)}, shown=${JSON.stringify(a5Shown)}`);

    // Chưa mở phiên → bấm Lưu bị chặn fake-save, 0 event, giữ nguyên A/B/C.
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.locator('[data-test="dem-save-btn"]').click();
    await page.waitForTimeout(200);
    const a5FakeSave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const s = mod?._getState();
      const btn = document.getElementById('dem-save-btn');
      return {
        saved: mod?._saved,
        attempted: mod?._saveAttempted,
        events: (window.__a5Events || []).length,
        a: s?.cards.a.rawSec,
        b: s?.cards.b.rawSec,
        c: s?.cards.c.rawSec,
        status: (document.getElementById('dem-status')?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
      };
    });
    check('A5 E2E #6: chưa mở phiên bấm Lưu bị chặn fake-save (blocked), 0 event, giữ nguyên số đo A/B/C',
      a5FakeSave.saved === false && a5FakeSave.attempted === true && a5FakeSave.events === 0 &&
      a5FakeSave.a === 21.4 && a5FakeSave.b === 22.1 && a5FakeSave.c === 66.2 &&
      /Chưa mở phiên khám/.test(a5FakeSave.status) &&
      a5FakeSave.saveState === 'blocked',
      JSON.stringify(a5FakeSave));

    // Mở phiên khám patientAge 9 → reset sạch, gợi ý nhóm 8–9 tuổi, ẩn banner.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: '0900000015_A5', patientName: 'Bệnh Nhân Kiểm Thử A5', patientAge: 9,
        patientYOB: '2017', startTime: Date.now() - 1000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    await page.waitForTimeout(200);
    const a5OpenedReset = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const s = mod?._getState();
      const ageSel = document.getElementById('dem-age-band');
      return {
        card: mod?._card,
        saved: mod?._saved,
        aRec: s?.cards.a.recorded, aRaw: s?.cards.a.rawSec,
        bRec: s?.cards.b.recorded, bRaw: s?.cards.b.rawSec,
        cRec: s?.cards.c.recorded, cRaw: s?.cards.c.rawSec,
        errs: s?.cards.a.errors.s + s?.cards.b.errors.s + s?.cards.c.errors.s,
        behaviors: s?.behaviors,
        ageBand: s?.ageBand,
        ageSelect: ageSel?.value || '',
        ageLabel: ageSel?.selectedOptions?.[0]?.textContent || '',
        bannerHidden: document.getElementById('dem-no-session')?.hidden,
        summaryRatio: (document.getElementById('dem-summary-ratio')?.textContent || '').trim(),
      };
    });
    check('A5 E2E #7: mở phiên (exam:session-started, patientAge 9) reset sạch 3 thẻ, gợi ý 8–9 tuổi, ẩn banner',
      a5OpenedReset.card === 'pretest' && a5OpenedReset.saved === false &&
      !a5OpenedReset.aRec && a5OpenedReset.aRaw === 0 &&
      !a5OpenedReset.bRec && a5OpenedReset.bRaw === 0 &&
      !a5OpenedReset.cRec && a5OpenedReset.cRaw === 0 &&
      a5OpenedReset.errs === 0 &&
      a5OpenedReset.behaviors.headMovement === false &&
      a5OpenedReset.behaviors.fingerPointing === false &&
      a5OpenedReset.behaviors.lineLoss === false &&
      a5OpenedReset.ageBand === '8-9' && a5OpenedReset.ageSelect === '8-9' &&
      /8–9 tuổi/.test(a5OpenedReset.ageLabel) &&
      a5OpenedReset.bannerHidden === true &&
      /Chưa đủ 3 thẻ/.test(a5OpenedReset.summaryRatio),
      JSON.stringify(a5OpenedReset));

    // Đo lại A/B/C + lỗi + hành vi → phím S lưu đúng 1 lần + Outbox B7.
    await page.locator('[data-test="dem-card-btn-a"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('21.4');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    for (const k of ['q', 'w', 'z', 'w']) await page.keyboard.press(k);
    await page.locator('[data-test="dem-card-btn-b"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('22.1');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await page.keyboard.press('q');
    await page.locator('[data-test="dem-card-btn-c"]').click();
    await page.waitForTimeout(60);
    await a5SetManualTime('66.2');
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    for (const k of ['q', 'w', 'w', 'r']) await page.keyboard.press(k);
    await page.locator('[data-test="dem-behavior-head"]').check();
    await page.locator('[data-test="dem-behavior-line"]').check();
    await page.waitForTimeout(120);
    const a5ReadySave = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const s = mod?._getState();
      return {
        a: s?.cards.a, b: s?.cards.b, c: s?.cards.c,
        behaviors: s?.behaviors,
        saveState: document.getElementById('dem-save-btn')?.dataset.saveState || '',
        events: (window.__a5Events || []).length,
        classificationCode: document.getElementById('dem-classification')?.getAttribute('data-code') || '',
      };
    });
    await page.evaluate(() => {
      window.__a5Enqueued = [];
      const q = window.OfflineSyncQueue;
      if (q && typeof q.enqueueSession === 'function' && !q.__a5Wrap) {
        const orig = q.enqueueSession.bind(q);
        q.__a5Wrap = true;
        q.enqueueSession = (pid, rec) => {
          window.__a5Enqueued.push({
            pid, id: rec && rec.id, test_id: rec && rec.test_id, gameName: rec && rec.gameName,
          });
          return orig(pid, rec);
        };
      }
      document.activeElement?.blur?.();
    });
    await page.keyboard.press('s');
    const a5SaveOk = await waitForUi(page, 'A5 E2E #8: phím S lưu đúng 1 lần + Outbox B7',
      () => window.__getTestModule('binocular-oculomotor-dem')?._saved === true &&
        (window.__a5Events || []).length === 1 &&
        (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-oculomotor-dem').length === 1 &&
        (window.__a5Enqueued || []).filter((q) => q && q.test_id === 'binocular-oculomotor-dem').length === 1 &&
        /Đã lưu ✓/.test(document.getElementById('dem-save-btn')?.textContent || ''), null, 8000);
    const a5Saved = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const ev = (window.__a5Events || [])[0] || {};
      const btn = document.getElementById('dem-save-btn');
      const queued = (window.__a5Enqueued || []).filter((q) => q && q.test_id === 'binocular-oculomotor-dem');
      const p = ev.dem_oculomotor_payload || {};
      const cm = ev.clinical_metrics || {};
      return {
        saved: mod?._saved,
        label: (btn?.textContent || '').trim(),
        saveState: btn?.dataset.saveState || '',
        events: (window.__a5Events || []).length,
        testId: ev.testId || null,
        testType: ev.test_type || null,
        distanceMode: ev.distance_mode || null,
        distanceM: ev.distance_m,
        eye: ev.eye_tested || null,
        durationMs: ev.duration_ms,
        schema: p.schemaVersion || null,
        generator: p.generatorVersion || null,
        seed: p.seed,
        pAge: p.ageBand,
        pComputed: p.computed || {},
        pCards: p.cards || {},
        pBehaviors: p.behaviors || {},
        pClass: p.classification || {},
        metricsFlat: !!ev.clinical_metrics &&
          Object.values(ev.clinical_metrics).every((v) => v !== null && typeof v !== 'object'),
        metricDistanceM: cm['Khoảng cách (m)'],
        metricSeed: cm['Bộ số (thuật toán)'] || '',
        metricFont: cm['Cỡ chữ hiển thị'] || '',
        metricAge: cm['Nhóm tuổi tham chiếu'] || '',
        metricA: cm['Dọc A (40 số)'] || '',
        metricB: cm['Dọc B (40 số)'] || '',
        metricVAdj: cm['Thời gian Dọc hiệu chỉnh (V_adj)'] || '',
        metricC: cm['Ngang C (80 số)'] || '',
        metricHAdj: cm['Thời gian Ngang hiệu chỉnh (H_adj)'] || '',
        metricRatio: cm['Tỷ lệ Ngang/Dọc (Ratio H/V)'] || '',
        metricErrors: cm['Tổng lỗi (S/O/A/T)'] || '',
        metricBehaviors: cm['Quan sát hành vi'] || '',
        metricClass: cm['Phân loại tham chiếu'] || '',
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-oculomotor-dem').length,
        queued,
      };
    });
    check('A5 E2E #8: đo lại A/B/C + hành vi, phím S lưu 1 lần "Đã lưu ✓", payload phẳng + schemaVersion 1 + Outbox diag-binocular-oculomotor-dem-*',
      a5ReadySave.a.rawSec === 21.4 && a5ReadySave.a.errors.s === 1 && a5ReadySave.a.errors.o === 1 &&
      a5ReadySave.b.rawSec === 22.1 && a5ReadySave.b.errors.s === 1 &&
      a5ReadySave.c.rawSec === 66.2 && a5ReadySave.c.errors.s === 1 && a5ReadySave.c.errors.o === 2 &&
      a5ReadySave.c.errors.t === 1 && a5ReadySave.behaviors.headMovement === true &&
      a5ReadySave.behaviors.lineLoss === true && a5ReadySave.behaviors.fingerPointing === false &&
      a5ReadySave.events === 0 && a5ReadySave.classificationCode === 'type_2' &&
      a5SaveOk && a5Saved.saved === true &&
      a5Saved.label === 'Đã lưu ✓' && a5Saved.saveState === 'saved' &&
      a5Saved.events === 1 && a5Saved.testId === 'binocular-oculomotor-dem' &&
      a5Saved.testType === 'Vận nhãn đọc số kiểu DEM (DEM-Style)' &&
      a5Saved.distanceMode === 'near' && Math.abs(Number(a5Saved.distanceM) - 0.4) < 1e-9 &&
      a5Saved.eye === 'OU' && a5Saved.durationMs === 109700 &&
      a5Saved.schema === 1 && a5Saved.generator === 'algo-v1' && a5Saved.pAge === '8-9' &&
      a5Saved.metricsFlat &&
      Math.abs(Number(a5Saved.metricDistanceM) - 0.4) < 1e-9 &&
      new RegExp(`^DEM-Style algo-v1 #${a5Saved.seed}$`).test(a5Saved.metricSeed) &&
      a5Saved.metricFont === 'Chuẩn (~2.4 mm)' && a5Saved.metricAge === '8–9 tuổi' &&
      a5Saved.metricA === '21.4 s (Lỗi: S1 O1 A0 T0)' &&
      a5Saved.metricB === '22.1 s (Lỗi: S1 O0 A0 T0)' &&
      a5Saved.metricVAdj === '44.1 s (thô 43.5 s)' &&
      a5Saved.metricC === '66.2 s (Lỗi: S1 O2 A0 T1)' &&
      a5Saved.metricHAdj === '67.9 s (thô 66.2 s)' &&
      a5Saved.metricRatio === '1.54' &&
      a5Saved.metricErrors === '7 (S3 · O3 · A0 · T1)' &&
      a5Saved.metricBehaviors === 'Lắc đầu, Mất dòng' &&
      /Type II/.test(a5Saved.metricClass) &&
      a5Saved.pComputed.vAdj === 44.1 && a5Saved.pComputed.hAdj === 67.9 &&
      a5Saved.pComputed.ratio === 1.54 && a5Saved.pComputed.errorsTotal === 7 &&
      a5Saved.pCards.a?.rawSec === 21.4 && a5Saved.pCards.c?.errors?.o === 2 &&
      a5Saved.pBehaviors.headMovement === true && a5Saved.pBehaviors.lineLoss === true &&
      a5Saved.pClass.code === 'type_2' &&
      a5Saved.results === 1 && a5Saved.queued.length === 1 &&
      /^diag-binocular-oculomotor-dem-/.test(a5Saved.queued[0].id || ''),
      `ready=${JSON.stringify(a5ReadySave)}, ok=${a5SaveOk}, saved=${JSON.stringify({ ...a5Saved, queued: a5Saved.queued })}`);

    // Báo cáo Modal + In A4/PDF + CSV sạch [object Object].
    const a5Report = await page.evaluate(() => {
      const exam = window.__currentExam || {};
      const modalHtml = window.examSessionManager.generateReportHTML(false, exam);
      const printHtml = window.examSessionManager.generateReportHTML(true, exam);
      const parse = (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const text = doc.body.textContent || '';
        return {
          rowsWithA5: Array.from(doc.querySelectorAll('.results-table tbody tr'))
            .filter((tr) => /Vận nhãn đọc số/.test(tr.textContent || '')).length,
          hasName: /Vận nhãn đọc số kiểu DEM \(DEM-Style\)/.test(text),
          hasVAdj: /44\.1 s \(thô 43\.5 s\)/.test(text),
          hasHAdj: /67\.9 s \(thô 66\.2 s\)/.test(text),
          hasRatio: /1\.54/.test(text),
          hasErrors: /7 \(S3 · O3 · A0 · T1\)/.test(text),
          hasInterpret: /Nhận định/.test(text) && /Type II/.test(text) &&
            /không thay thế bộ công cụ DEM có bản quyền/.test(text),
          hasEmptyMsg: /Chưa có kết quả bài test nào/.test(text),
        };
      };
      const modal = parse(modalHtml);
      const print = parse(printHtml);
      const onlyRes = exam.results && exam.results[0];
      const onlyHtml = window.examSessionManager.generateReportHTML(false,
        { ...exam, results: onlyRes ? [onlyRes] : [] });
      const onlyDoc = new DOMParser().parseFromString(onlyHtml, 'text/html');
      const csv = window.examSessionManager.buildHistoryCSV([exam]);
      return {
        modal, print,
        onlyNoEmpty: !/Chưa có kết quả bài test nào/.test(onlyDoc.body.textContent || ''),
        csvHasObject: csv.includes('[object Object]'),
        csvHasName: csv.includes('Vận nhãn đọc số'),
        csvHasVAdj: csv.includes('44.1 s (thô 43.5 s)'),
        csvHasRatio: csv.includes('1.54'),
        csvHasClass: csv.includes('Type II'),
      };
    });
    check('A5 E2E #9: báo cáo Modal + Print có dòng chỉ số + nhận định DEM-Style; CSV sạch [object Object]',
      a5Report.modal.rowsWithA5 === 1 && a5Report.print.rowsWithA5 === 1 &&
      [a5Report.modal, a5Report.print].every((r) => r.hasName && r.hasVAdj && r.hasHAdj &&
        r.hasRatio && r.hasErrors && r.hasInterpret && !r.hasEmptyMsg) &&
      a5Report.onlyNoEmpty &&
      !a5Report.csvHasObject && a5Report.csvHasName &&
      a5Report.csvHasVAdj && a5Report.csvHasRatio && a5Report.csvHasClass,
      JSON.stringify(a5Report));

    // Remote v3 (kênh mock): chọn thẻ, bấm giờ, +lỗi, undo, SAVE trên Host; Zero-PHI.
    const a5Link = await page.evaluate(() => {
      const d = window.__remoteHost?.getDebugInfo?.();
      return d ? (d.links?.firestore || d.links?.lan || d.url || '') : '';
    });
    const a5Phone = await context.newPage();
    await a5Phone.setViewportSize({ width: 390, height: 844 });
    const a5PhoneErrors = [];
    a5Phone.on('pageerror', (e) => a5PhoneErrors.push(e.message.slice(0, 160)));
    await a5Phone.goto(a5Link, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitPhoneMirror(a5Phone, 'A5 Remote v3: kết nối + mirror Generic View DEM',
      () => /Đã kết nối/.test(document.getElementById('remote-status-text')?.textContent || '') &&
        !document.getElementById('remote-app')?.classList.contains('is-locked') &&
        window.__remoteClient?.mirror?.testId === 'binocular-oculomotor-dem' &&
        document.getElementById('remote-app')?.classList.contains('is-generic') &&
        document.querySelectorAll('[data-test="generic-choices"] .generic-choice').length === 4, 12000);
    const a5RemoteInit = await a5Phone.evaluate(() => {
      const app = document.getElementById('remote-app');
      const m = window.__remoteClient?.mirror || {};
      const json = JSON.stringify(m);
      const buttons = [...document.querySelectorAll('#remote-app button')].filter((b) => b.offsetParent !== null);
      const heights = buttons.map((b) => b.getBoundingClientRect().height);
      return {
        view: app?.classList.contains('is-generic') ? 'generic' : 'other',
        choices: document.querySelectorAll('[data-test="generic-choices"] .generic-choice').length,
        hasErrS: !!document.querySelector('[data-test="generic-action-err_s"]'),
        hasUndo: !!document.querySelector('[data-test="generic-action-undo_err"]'),
        hasTimer: !!document.querySelector('[data-test="generic-action-toggle_timer"]'),
        hasSave: !!document.querySelector('[data-test="generic-save"]'),
        metrics: (m.metrics || []).map((x) => `${x.k}:${x.v}`),
        phase: m.phase || '',
        phi: /patientId|patientName|0900000015_A5|Bệnh Nhân Kiểm Thử|\byob\b|\bphone\b/i.test(json),
        bytes: new TextEncoder().encode(json).length,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        minBtnH: heights.length ? Math.min(...heights) : 0,
      };
    });
    await a5Phone.click('[data-test="generic-choice-card_a"]');
    const a5RemoteCard = await waitForUi(page, 'A5 Remote: chọn thẻ Dọc A trên Host',
      () => window.__getTestModule('binocular-oculomotor-dem')?._card === 'a', null, 8000);
    const a5ErrBefore = await page.evaluate(() => window.__getTestModule('binocular-oculomotor-dem')._getState().cards.a.errors.s);
    await a5Phone.click('[data-test="generic-action-toggle_timer"]');
    const a5RemoteRun = await waitForUi(page, 'A5 Remote: toggle_timer bắt đầu trên Host',
      () => !!window.__getTestModule('binocular-oculomotor-dem')?._timer?.running, null, 8000);
    await a5Phone.click('[data-test="generic-action-toggle_timer"]');
    const a5RemoteStop = await waitForUi(page, 'A5 Remote: toggle_timer dừng & chốt trên Host',
      () => {
        const mod = window.__getTestModule('binocular-oculomotor-dem');
        return !!mod && !mod._timer?.running && mod._getState().cards.a.recorded === true;
      }, null, 8000);
    await a5Phone.click('[data-test="generic-action-err_s"]');
    const a5RemoteErr = await waitForUi(page, 'A5 Remote: +Sai (S) tăng lỗi trên Host',
      (before) => window.__getTestModule('binocular-oculomotor-dem')._getState().cards.a.errors.s === before + 1,
      a5ErrBefore, 8000);
    await a5Phone.click('[data-test="generic-action-undo_err"]');
    const a5RemoteUndo = await waitForUi(page, 'A5 Remote: undo_err hoàn tác lỗi trên Host',
      (before) => window.__getTestModule('binocular-oculomotor-dem')._getState().cards.a.errors.s === before,
      a5ErrBefore, 8000);
    await waitPhoneMirror(a5Phone, 'A5 Remote: mirror cập nhật nút Lưu bật sau khi dirty',
      () => {
        const b = document.querySelector('[data-test="generic-save"]');
        return !!b && !b.disabled;
      }, 8000);
    await a5Phone.click('[data-test="generic-save"]');
    const a5RemoteSave = await waitForUi(page, 'A5 Remote: SAVE lưu thật trên Host + Outbox',
      () => {
        const mod = window.__getTestModule('binocular-oculomotor-dem');
        return !!mod && mod._saved === true &&
          (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-oculomotor-dem').length === 2 &&
          (window.__a5Enqueued || []).filter((q) => q && q.test_id === 'binocular-oculomotor-dem').length === 2;
      }, null, 8000);
    const a5RemoteFinal = await page.evaluate(() => {
      const d = window.__remoteHost?.getDebugInfo?.() || {};
      const json = JSON.stringify(d.lastMirror || {});
      return {
        mirrorTestId: d.lastMirror?.testId || null,
        mirrorPhase: d.lastMirror?.phase || '',
        bytes: new TextEncoder().encode(json).length,
        phi: /patientId|patientName|0900000015_A5|Bệnh Nhân Kiểm Thử|\byob\b|\bphone\b/i.test(json),
        saved: window.__getTestModule('binocular-oculomotor-dem')?._saved,
        results: (window.__currentExam?.results || []).filter((r) => r && r.testId === 'binocular-oculomotor-dem').length,
        queued: (window.__a5Enqueued || []).filter((q) => q && q.test_id === 'binocular-oculomotor-dem').length,
        events: (window.__a5Events || []).length,
      };
    });
    await a5Phone.close();
    check('A5 E2E #10: Remote v3 mock chọn thẻ, toggle_timer, +lỗi, undo, SAVE hoạt động trên Host; mirror Generic View Zero-PHI',
      a5RemoteInit.view === 'generic' && a5RemoteInit.choices === 4 &&
      a5RemoteInit.hasErrS && a5RemoteInit.hasUndo && a5RemoteInit.hasTimer && a5RemoteInit.hasSave &&
      a5RemoteInit.metrics.some((x) => x === 'Cự ly:0.4 m') &&
      a5RemoteInit.metrics.some((x) => /^Mã bộ số:#\d+$/.test(x)) &&
      !a5RemoteInit.phi && a5RemoteInit.bytes <= 4096 &&
      a5RemoteInit.overflowX <= 2 && a5RemoteInit.minBtnH >= 44 &&
      a5RemoteCard && a5RemoteRun && a5RemoteStop && a5RemoteErr && a5RemoteUndo && a5RemoteSave &&
      a5RemoteFinal.mirrorTestId === 'binocular-oculomotor-dem' &&
      /Dọc A/.test(a5RemoteFinal.mirrorPhase) &&
      !a5RemoteFinal.phi && a5RemoteFinal.bytes <= 4096 &&
      a5RemoteFinal.saved === true && a5RemoteFinal.results === 2 &&
      a5RemoteFinal.queued === 2 && a5RemoteFinal.events === 2 && a5PhoneErrors.length === 0,
      `init=${JSON.stringify(a5RemoteInit)}, card=${a5RemoteCard}, run=${a5RemoteRun}, stop=${a5RemoteStop}, err=${a5RemoteErr}, undo=${a5RemoteUndo}, save=${a5RemoteSave}, final=${JSON.stringify(a5RemoteFinal)}, phoneErr=${a5PhoneErrors.join('|')}`);

    // Đổi bệnh nhân → reset sạch 100% + mobile 390×844 artifact a5-dem-390.png.
    await page.evaluate(() => {
      window.__currentExam = {
        patientId: '0900000016_A5_OTHER', patientName: 'Bệnh Nhân Khác A5', patientAge: 30,
        patientYOB: '1996', startTime: Date.now() + 60000, results: [], therapy_records: [],
      };
      document.dispatchEvent(new CustomEvent('exam:session-started', { detail: {} }));
    });
    const a5ResetOk = await waitForUi(page, 'A5 E2E #11: đổi bệnh nhân reset sạch 100%',
      () => {
        const mod = window.__getTestModule('binocular-oculomotor-dem');
        const s = mod && mod._getState();
        return !!s && s.cards.a.recorded === false && s.cards.a.rawSec === 0 &&
          s.cards.b.recorded === false && s.cards.b.rawSec === 0 &&
          s.cards.c.recorded === false && s.cards.c.rawSec === 0 &&
          s.behaviors.headMovement === false && s.behaviors.lineLoss === false &&
          mod._card === 'pretest' && mod._saved === false;
      }, null, 5000);
    const a5Reset = await page.evaluate(() => {
      const mod = window.__getTestModule('binocular-oculomotor-dem');
      const s = mod?._getState();
      return {
        saved: mod?._saved,
        a: s?.cards.a, b: s?.cards.b, c: s?.cards.c,
        behaviors: s?.behaviors,
        card: mod?._card,
        ageBand: s?.ageBand,
        ageSelect: document.getElementById('dem-age-band')?.value || '',
        bannerHidden: document.getElementById('dem-no-session')?.hidden,
        summaryV: (document.getElementById('dem-summary-v')?.textContent || '').trim(),
        summaryH: (document.getElementById('dem-summary-h')?.textContent || '').trim(),
        summaryRatio: (document.getElementById('dem-summary-ratio')?.textContent || '').trim(),
        summaryErrors: (document.getElementById('dem-summary-errors')?.textContent || '').trim(),
        classificationCode: document.getElementById('dem-classification')?.getAttribute('data-code') || '',
      };
    });
    await page.evaluate(() => {
      document.querySelectorAll('.toast-notification').forEach((el) => el.remove());
      document.getElementById('sidebar')?.classList.add('sidebar-hidden');
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const saveBtn = document.getElementById('dem-save-btn');
      if (saveBtn) saveBtn.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(150);
    const a5Mobile = await page.evaluate(() => {
      const board = document.getElementById('display-board');
      const root = board?.querySelector('[data-test="dem-root"]');
      const stage = board?.querySelector('#dem-stage');
      const panel = root?.querySelector('.dem-panel');
      const saveBtn = board?.querySelector('[data-test="dem-save-btn"]');
      const docLink = board?.querySelector('[data-test="dem-doc-link"]');
      const visibleButtons = [...(board?.querySelectorAll('button') || [])].filter((b) => b.offsetParent !== null);
      const minBtn = visibleButtons.length
        ? Math.min(...visibleButtons.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
        : 0;
      const saveRect = saveBtn?.getBoundingClientRect();
      const docRect = docLink?.getBoundingClientRect();
      const stageRect = stage?.getBoundingClientRect();
      const panelRect = panel?.getBoundingClientRect();
      const hit = saveRect ? document.elementFromPoint(saveRect.left + saveRect.width / 2, saveRect.top + saveRect.height / 2) : null;
      return {
        overflowX: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth,
          root ? root.scrollWidth - root.clientWidth : 0,
          stage ? stage.scrollWidth - stage.clientWidth : 0,
          panel ? panel.scrollWidth - panel.clientWidth : 0),
        splitColumn: !!root?.classList.contains('vt-shell--split') &&
          !!stageRect && !!panelRect && panelRect.top >= stageRect.bottom - 2,
        minBtn,
        saveH: saveRect?.height || 0,
        docH: docRect?.height || 0,
        saveVisible: !!saveRect && saveRect.width > 0 && saveRect.height > 0 &&
          saveRect.top >= 0 && saveRect.bottom <= window.innerHeight + 1,
        docVisible: !!docRect && docRect.width > 0 && docRect.height > 0 &&
          docRect.top >= 0 && docRect.bottom <= window.innerHeight + 1,
        saveHitInside: !!hit && (hit === saveBtn || !!hit.closest?.('[data-test="dem-save-btn"]')),
      };
    });
    await page.screenshot({ path: path.join(ARTIFACTS, 'a5-dem-390.png') });
    check('A5 E2E #11: đổi bệnh nhân reset sạch 100%; mobile 390×844 overflowX ≤ 2, nút ≥ 44px, Lưu + docs click được; artifact a5-dem-390.png',
      a5ResetOk && a5Reset.saved === false &&
      !a5Reset.a.recorded && a5Reset.a.rawSec === 0 && a5Reset.a.errors.s === 0 &&
      !a5Reset.b.recorded && a5Reset.b.rawSec === 0 && a5Reset.b.errors.s === 0 &&
      !a5Reset.c.recorded && a5Reset.c.rawSec === 0 && a5Reset.c.errors.s === 0 &&
      a5Reset.behaviors.headMovement === false && a5Reset.behaviors.lineLoss === false &&
      a5Reset.card === 'pretest' && a5Reset.ageBand === 'adult' && a5Reset.ageSelect === 'adult' &&
      a5Reset.bannerHidden === true &&
      /Chưa đủ 2 thẻ/.test(a5Reset.summaryV) && /Chưa đo/.test(a5Reset.summaryH) &&
      /Chưa đủ 3 thẻ/.test(a5Reset.summaryRatio) && /Tổng lỗi: 0/.test(a5Reset.summaryErrors) &&
      a5Reset.classificationCode === 'incomplete' &&
      a5Mobile.splitColumn && a5Mobile.overflowX <= 2 &&
      a5Mobile.minBtn >= 44 && a5Mobile.saveH >= 44 && a5Mobile.docH >= 44 &&
      a5Mobile.saveVisible && a5Mobile.docVisible && a5Mobile.saveHitInside &&
      fs.existsSync(path.join(ARTIFACTS, 'a5-dem-390.png')),
      `reset=${JSON.stringify(a5Reset)}, mobile=${JSON.stringify(a5Mobile)}`);

    await page.evaluate(() => {
      window.isCalibrationValid = window.__a5SavedCal;
      const dm = window.__displayManager;
      if (dm) dm.setMirrorMode(!!window.__a5SavedMirror);
      window.__currentExam = window.__a5PrevExam || null;
    });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => {
      if (typeof window.getCalibrationScreenFingerprint === 'function') {
        localStorage.setItem('vision-therapy-cc-fingerprint', window.getCalibrationScreenFingerprint());
      }
    });
    await page.waitForTimeout(150);

    await page.screenshot({ path: path.join(ARTIFACTS, 'ui-smoke.png') });

    // Firebase bị chặn chủ động ở trên (không ghi dữ liệu thật) → lỗi
    // auth/network do chặn là dự kiến, không phải lỗi ứng dụng.
    const realErrors = consoleErrors.filter(e =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|network-request-failed|ERR_FAILED|Failed to fetch|network/i.test(e));
    const realRemoteErrors = remoteErrors.filter(e =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|network-request-failed|ERR_FAILED|Failed to fetch|network|permission-denied/i.test(e));
    check('Không có lỗi console nghiêm trọng', realErrors.length === 0 && realRemoteErrors.length === 0,
      realErrors.length || realRemoteErrors.length
        ? [...realErrors.slice(0, 2), ...realRemoteErrors.slice(0, 2)].join(' | ')
        : 'sạch');

    const passed = results.filter(r => r.pass).length;
    const flakyNote = flakyPasses ? ` (${flakyPasses} FLAKY-PASS)` : '';
    console.log(`\nRESULT: ${passed}/${results.length} PASS${flakyNote}`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    await browser.close();
    if (server) server.kill();
  }
})().catch(err => {
  console.error('FATAL', err);
  process.exit(1);
});
