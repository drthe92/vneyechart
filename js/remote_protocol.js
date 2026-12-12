/**
 * remote_protocol.js — Hằng số, schema và tiện ích cho Remote v2.1.x.
 *
 * Nguyên tắc bảo mật:
 *  - roomId / pairSecret sinh bằng crypto.getRandomValues() (Base32, bỏ I/O/0/1).
 *  - pairSecret CHỈ nằm trong URL fragment (#r=...&k=...) — không dùng query `?`.
 *  - Mirror TUYỆT ĐỐI không chứa PHI (tên, SĐT, năm sinh, patientId). sanitizeMirror()
 *    chặn thêm một lớp trước khi ghi Firestore.
 */

// ================================================================
//  Lệnh (whitelist khớp firestore.rules)
// ================================================================
export const REMOTE_COMMANDS = Object.freeze({
  NEXT: 'NEXT',
  PREV: 'PREV',
  SHUFFLE: 'SHUFFLE',
  BACK: 'BACK',
  SCORE_SET: 'SCORE_SET',
  LETTER_TOGGLE: 'LETTER_TOGGLE',
  SET_EYE: 'SET_EYE',
  SET_LENS: 'SET_LENS',
  // Bảng thị lực hợp nhất (Xa/Gần): chuyển vòng bộ ký tự, cùng thứ tự phím O.
  SET_OPTOTYPE: 'SET_OPTOTYPE',
  SAVE: 'SAVE',
  // M1 (v2.1.1): chỉ 3 lệnh giám sát/điều khiển, KHÔNG kéo paddle 60fps.
  PAUSE: 'PAUSE',
  MUTE: 'MUTE',
  STOP_AND_SAVE: 'STOP_AND_SAVE',
  // Điện thoại tự ngắt → Host đóng room (không cần quyền update cho remote).
  DISCONNECT: 'DISCONNECT',
});

export const COMMAND_WHITELIST = Object.freeze(Object.values(REMOTE_COMMANDS));

// Lệnh điều hướng chung do main.js xử lý qua UniversalInput.
export const NAV_COMMANDS = Object.freeze([REMOTE_COMMANDS.NEXT, REMOTE_COMMANDS.PREV,
  REMOTE_COMMANDS.SHUFFLE, REMOTE_COMMANDS.BACK]);

// ================================================================
//  Thời gian / giới hạn
// ================================================================
export const ROOM_TTL_MS = 2 * 60 * 60 * 1000;        // 2 giờ
export const ROOM_MAX_TTL_MS = 8 * 60 * 60 * 1000;    // gia hạn tối đa 8 giờ
export const ROOM_EXTEND_WINDOW_MS = 15 * 60 * 1000;  // gia hạn khi còn < 15 phút
export const QR_WAITING_TTL_MS = 15 * 60 * 1000;      // QR chưa quét hết hiệu lực
export const HOST_HEARTBEAT_MS = 30 * 1000;
export const HOST_STALE_MS = 65 * 1000;
export const COMMAND_MAX_AGE_MS = 15 * 1000;
// Thống nhất 15 phút với QR/Rules/Host (trước đây để lệch 10 phút).
export const JOIN_REQUEST_TTL_MS = QR_WAITING_TTL_MS;
// Tự đóng room khi paired nhưng 2 giờ không có lệnh nào (SPEC §3).
export const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;
export const MIRROR_MAX_BYTES = 2048;

export const ROOM_STATUS = Object.freeze({
  WAITING: 'waiting',
  PAIRED: 'paired',
  CLOSED: 'closed',
});

export const ETDRS_TEST_ID = 'far-vision-etdrs';
export const ETDRS_ROW_TOTAL = 14;

/** testId của bảng thị lực Xa: Snellen riêng + bảng hợp nhất 6 bộ còn lại. */
export const FAR_VA_TEST_ID = 'far-vision-snellen';
export const FAR_VA_UNIFIED_TEST_ID = 'far-vision-unified';
export const NEAR_VA_TEST_ID = 'near-vision-logmar';
export const VA_CHART_TEST_IDS = Object.freeze([
  FAR_VA_TEST_ID, FAR_VA_UNIFIED_TEST_ID, NEAR_VA_TEST_ID,
]);

/** Schema mirror bảng thị lực hợp nhất (không PHI). */
export const VA_MIRROR_FIELDS = Object.freeze([
  'vaGroup', 'vaGroupLabel', 'optotype', 'optotypeLabel', 'layout',
  'layoutLabel', 'rowIndex', 'rowTotal', 'rowLogmar', 'levelIndex',
  'levelTotal', 'eye', 'lens',
]);

/** testId của M1 (workspace Huấn luyện) — khớp modules/therapeutic_menu_controller.js. */
export const M1_TEST_ID = 'catch';

/** Schema mirror ETDRS (không PHI) — dùng cho tài liệu/kiểm tra. */
export const ETDRS_MIRROR_FIELDS = Object.freeze([
  'rowIndex', 'rowTotal', 'rowLogmar', 'letters', 'wrongIndices',
  'correctCount', 'totalShown', 'totalCorrect', 'provisionalLogmar',
  'provisionalDecimal', 'eye', 'lens', 'stopReached', 'saved',
  'insufficientRow', 'demo', 'loadError',
]);

/** Schema mirror M1 (SPEC §5) — không PHI, chỉ số liệu bài tập. */
export const M1_MIRROR_FIELDS = Object.freeze([
  'level', 'weakEye', 'score', 'targetScore', 'hits', 'misses',
  'completionRate', 'healthyContrastPct', 'dropsSpawned', 'maxDrops',
  'elapsedSec', 'maxDurationSec', 'paused', 'countdownActive', 'muted',
  'gameOver',
]);

/** Các field chung Host ghép thêm vào mirror. */
export const MIRROR_COMMON_FIELDS = Object.freeze([
  'workspace', 'testId', 'label', 'hasExamSession', 'updatedAt',
]);

// ================================================================
//  Base32 (32 ký tự, bỏ I/O/0/1)
// ================================================================
const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Trả về chuỗi Base32 ngẫu nhiên an toàn (mỗi byte & 31 → đúng 5 bit). */
export function randomBase32(length) {
  const n = Math.max(1, Math.floor(length));
  const bytes = new Uint8Array(n);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < n; i++) out += BASE32_ALPHABET[bytes[i] & 31];
  return out;
}

/** roomId 8 ký tự (40 bit). */
export function generateRoomId() {
  return randomBase32(8);
}

/** pairSecret 16 ký tự (80 bit). */
export function generatePairSecret() {
  return randomBase32(16);
}

// ================================================================
//  URL fragment
// ================================================================
/** Tạo URL remote: chỉ fragment, không query (secret không lọt Referer/log). */
export function buildRemoteUrl(origin, roomId, secret) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/remote.html#r=${encodeURIComponent(roomId)}&k=${encodeURIComponent(secret)}`;
}

/** Đọc #r=...&k=... (chấp nhận cả hash không có dấu ?). */
export function parseRemoteHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const roomId = (params.get('r') || '').trim();
  const secret = (params.get('k') || '').trim();
  if (!roomId) return null;
  return { roomId, secret };
}

// ================================================================
//  Thời gian Firestore (Timestamp | number | Date | {seconds})
// ================================================================
export function toMillis(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (value instanceof Date) return value.getTime();
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function isExpired(expiresAt, now = Date.now()) {
  const ms = toMillis(expiresAt);
  return ms > 0 && now >= ms;
}

// ================================================================
//  Mirror
// ================================================================
const PHI_KEYS = new Set([
  'patientid', 'patientname', 'patientyob', 'phone', 'yob', 'name', 'birthyear',
  'dob', 'address', 'email', 'sessionid', 'examid',
]);

/**
 * Bỏ mọi khoá PHI (nếu lỡ bị ghép vào) + cắt payload > 2KB.
 * Không ném lỗi để không chặn luồng khám.
 */
export function sanitizeMirror(state) {
  const clean = {};
  if (!state || typeof state !== 'object') return clean;
  for (const [key, value] of Object.entries(state)) {
    if (PHI_KEYS.has(String(key).toLowerCase())) continue;
    if (value === undefined) continue;
    clean[key] = value;
  }
  try {
    if (JSON.stringify(clean).length <= MIRROR_MAX_BYTES) return clean;
  } catch (e) { /* vòng lặp/không serialize được */ }
  // Quá lớn: chỉ giữ các trường cốt lõi của ETDRS/M1.
  const fallback = {};
  for (const key of ['workspace', 'testId', 'label', 'hasExamSession', 'updatedAt',
    'rowIndex', 'rowTotal', 'rowLogmar', 'letters', 'wrongIndices', 'correctCount',
    'totalShown', 'totalCorrect', 'provisionalLogmar', 'provisionalDecimal', 'eye',
    'lens', 'stopReached', 'saved', 'insufficientRow', 'demo', 'loadError',
    'vaGroup', 'vaGroupLabel', 'optotype', 'optotypeLabel', 'layout', 'layoutLabel',
    'levelIndex', 'levelTotal',
    'level', 'weakEye', 'score', 'targetScore', 'hits', 'misses', 'completionRate',
    'healthyContrastPct', 'dropsSpawned', 'maxDrops', 'elapsedSec', 'maxDurationSec',
    'paused', 'countdownActive', 'muted', 'gameOver']) {
    if (clean[key] !== undefined) fallback[key] = clean[key];
  }
  return fallback;
}

/** Mirror rỗng khi chưa có module / hết phiên khám. */
export function emptyMirror(extra = {}) {
  return sanitizeMirror({
    testId: null,
    label: '',
    letters: [],
    wrongIndices: [],
    correctCount: null,
    hasExamSession: false,
    ...extra,
  });
}

// ================================================================
//  Firestore transport (compat SDK)
// ================================================================
function docPayload(doc) {
  if (!doc) return null;
  return { id: doc.id, ...(doc.data ? doc.data() : {}) };
}

/**
 * Transport mặc định dùng Firestore compat. Cùng interface với mock trong test:
 *  timestamp(ms), getUid(), setRoom, updateRoom, probeRoom, onRoom,
 *  onJoinRequests, createJoinRequest, deleteJoinRequest,
 *  onCommands, addCommand, deleteCommand, clearCommands, clearJoinRequests.
 */
export function createFirestoreTransport() {
  const db = () => window.db;
  const ts = () => (window.firebase && window.firebase.firestore && window.firebase.firestore.Timestamp) || null;

  return {
    kind: 'firestore',

    timestamp(ms) {
      const T = ts();
      if (T && typeof T.fromMillis === 'function') return T.fromMillis(ms);
      return ms;
    },

    serverTimestamp() {
      try {
        const F = window.firebase && window.firebase.firestore && window.firebase.firestore.FieldValue;
        if (F && typeof F.serverTimestamp === 'function') return F.serverTimestamp();
      } catch (e) { /* ignore */ }
      return Date.now();
    },

    getUid() {
      try {
        const auth = window.firebase && window.firebase.auth && window.firebase.auth();
        return (auth && auth.currentUser && auth.currentUser.uid) || null;
      } catch (e) {
        return null;
      }
    },

    roomRef(roomId) {
      return db().collection('RemoteRooms').doc(roomId);
    },

    async setRoom(roomId, data) {
      await this.roomRef(roomId).set(data);
    },

    async updateRoom(roomId, patch) {
      await this.roomRef(roomId).update(patch);
    },

    async probeRoom(roomId) {
      const snap = await this.roomRef(roomId).get();
      return snap && snap.exists ? snap.data() : null;
    },

    onRoom(roomId, cb, onError) {
      return this.roomRef(roomId).onSnapshot(
        (snap) => cb(snap && snap.exists ? snap.data() : null),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    onJoinRequests(roomId, cb, onError) {
      return this.roomRef(roomId).collection('joinRequests').onSnapshot(
        (qs) => cb(qs.docs.map(docPayload)),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    async createJoinRequest(roomId, reqUid, data) {
      await this.roomRef(roomId).collection('joinRequests').doc(reqUid).set(data);
    },

    async deleteJoinRequest(roomId, reqUid) {
      await this.roomRef(roomId).collection('joinRequests').doc(reqUid).delete();
    },

    async clearJoinRequests(roomId) {
      const qs = await this.roomRef(roomId).collection('joinRequests').get();
      await Promise.all(qs.docs.map((d) => d.ref.delete().catch(() => {})));
    },

    onCommands(roomId, cb, onError) {
      return this.roomRef(roomId).collection('commands').onSnapshot(
        (qs) => cb(qs.docs.map(docPayload)),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    async addCommand(roomId, data) {
      await this.roomRef(roomId).collection('commands').add(data);
    },

    async deleteCommand(roomId, cmdId) {
      await this.roomRef(roomId).collection('commands').doc(cmdId).delete();
    },

    async clearCommands(roomId) {
      const qs = await this.roomRef(roomId).collection('commands').get();
      await Promise.all(qs.docs.map((d) => d.ref.delete().catch(() => {})));
    },
  };
}

/** Dùng mock nếu test cài window.__remoteTransportFactory, ngược lại Firestore. */
export function createTransport() {
  if (typeof window !== 'undefined' && typeof window.__remoteTransportFactory === 'function') {
    return window.__remoteTransportFactory();
  }
  return createFirestoreTransport();
}

// ================================================================
//  Nhãn thiết bị ngắn (không PHI)
// ================================================================
export function deviceLabel() {
  try {
    const ua = navigator.userAgent || '';
    const browser = /Edg\//.test(ua) ? 'Edge'
      : /Chrome\//.test(ua) ? 'Chrome'
        : /Safari\//.test(ua) ? 'Safari'
          : /Firefox\//.test(ua) ? 'Firefox' : 'Trình duyệt';
    const os = /iPhone|iPad|iPod/.test(ua) ? 'iPhone/iPad'
      : /Android/.test(ua) ? 'Android'
        : /Windows/.test(ua) ? 'Windows'
          : /Mac OS X/.test(ua) ? 'macOS' : 'Thiết bị';
    return `${browser} · ${os}`.slice(0, 60);
  } catch (e) {
    return 'Thiết bị';
  }
}
