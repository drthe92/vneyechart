/**
 * remote_protocol.js — Hằng số, schema và tiện ích cho Remote v3 (kiosk cố định).
 *
 * Nguyên tắc bảo mật:
 *  - kioskId / hostMasterKey / pairSecret sinh bằng crypto.getRandomValues()
 *    (Base32, bỏ I/O/0/1). pairSecret CHỈ nằm trong URL fragment (#kiosk=...&k=...)
 *    — không dùng query `?`.
 *  - channelId = SHA-256("vt-ch-v3:" + kioskId + ":" + pairSecret) (128 bit).
 *    hostProof = SHA-256("vt-owner-v3:" + kioskId + ":" + hostMasterKey) (128 bit).
 *  - Mirror TUYỆT ĐỐI không chứa PHI (tên, SĐT, năm sinh, patientId).
 *    sanitizeMirror() lọc PHI cả cấp lồng nhau + giới hạn 4KB.
 *  - Giữ transport room cũ (RemoteRooms) tương thích 1 bản phát hành trong lúc
 *    chuyển đợt; transport kiosk v3 là API chính.
 */

// ================================================================
//  Lệnh (whitelist 17 lệnh — đồng bộ firestore.rules, lan-relay.py)
// ================================================================
export const REMOTE_COMMANDS = Object.freeze({
  SELECT_TEST: 'SELECT_TEST',
  NEXT: 'NEXT',
  PREV: 'PREV',
  SHUFFLE: 'SHUFFLE',
  BACK: 'BACK',
  SET_EYE: 'SET_EYE',
  SET_LENS: 'SET_LENS',
  // Bảng thị lực hợp nhất (Xa/Gần): chuyển vòng bộ ký tự, cùng thứ tự phím O.
  SET_OPTOTYPE: 'SET_OPTOTYPE',
  SCORE_SET: 'SCORE_SET',
  LETTER_TOGGLE: 'LETTER_TOGGLE',
  SAVE: 'SAVE',
  // Generic View: tên hành động + giá trị; D-Pad 4 hướng + OK.
  ACTION: 'ACTION',
  DPAD: 'DPAD',
  // M1 (v2.1.1): chỉ 3 lệnh giám sát/điều khiển, KHÔNG kéo paddle 60fps.
  PAUSE: 'PAUSE',
  MUTE: 'MUTE',
  STOP_AND_SAVE: 'STOP_AND_SAVE',
  // Điện thoại tự ngắt → Host đóng phiên (không cần quyền update cho remote).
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
export const MIRROR_MAX_BYTES = 4096;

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

/** roomId 8 ký tự (40 bit) — tương thích RemoteRooms cũ. */
export function generateRoomId() {
  return randomBase32(8);
}

/** pairSecret 16 ký tự (80 bit) — tương thích RemoteRooms cũ. */
export function generatePairSecret() {
  return randomBase32(16);
}

/** kioskId 10 ký tự Base32 (50 bit). */
export function generateKioskId() {
  return randomBase32(10);
}

/** hostMasterKey 24 ký tự Base32 (120 bit) — CHỈ lưu trên Kiosk. */
export function generateHostMasterKey() {
  return randomBase32(24);
}

/** pairSecret 24 ký tự Base32 (120 bit) — chỉ nằm trong URL fragment #. */
export function generateKioskSecret() {
  return randomBase32(24);
}

// ================================================================
//  SHA-256 thuần JS (chạy giống nhau trên HTTPS lẫn HTTP LAN — không cần crypto.subtle)
// ================================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x, n) {
  return (x >>> n) | (x << (32 - n));
}

/** UTF-8 bytes thuần JS (không phụ thuộc TextEncoder). */
function utf8Bytes(input) {
  if (input instanceof Uint8Array) return input;
  const str = String(input == null ? '' : input);
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length &&
               (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      const next = str.charCodeAt(++i);
      code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

/** SHA-256 hex lowercase cho chuỗi UTF-8 hoặc Uint8Array. */
export function sha256Hex(input) {
  const msg = utf8Bytes(input);
  const bitLen = msg.length * 8;
  const paddedLen = (msg.length + 1 + 8 + 63) & ~63;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(paddedLen - 4, bitLen >>> 0);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3];
    let e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  let hex = '';
  for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
  return hex;
}

/** channelId 32 hex (128-bit) từ kioskId + pairSecret. */
export function deriveChannelId(kioskId, pairSecret) {
  return sha256Hex(`vt-ch-v3:${kioskId}:${pairSecret}`).slice(0, 32);
}

/** hostProof 32 hex (128-bit) từ kioskId + hostMasterKey (chỉ Host giữ). */
export function deriveHostProof(kioskId, hostMasterKey) {
  return sha256Hex(`vt-owner-v3:${kioskId}:${hostMasterKey}`).slice(0, 32);
}

// ================================================================
//  URL fragment
// ================================================================
/** Tạo URL remote cũ (room fragment #r=...&k=...) — tương thích 1 bản. */
export function buildRemoteUrl(origin, roomId, secret) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/remote.html#r=${encodeURIComponent(roomId)}&k=${encodeURIComponent(secret)}`;
}

/** Link cố định Firestore/WAN: https://app.matcauvong.com/remote.html#kiosk=...&k=... */
export function buildKioskRemoteUrl(origin, kioskId, secret) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/remote.html#kiosk=${encodeURIComponent(kioskId)}&k=${encodeURIComponent(secret)}`;
}

/** URL trang remote LAN do relay phục vụ; secret nằm trong fragment. */
export function buildKioskLanRemoteUrl(baseUrl, kioskId, secret) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}${LAN_RELAY_PAGE}#kiosk=${encodeURIComponent(kioskId)}&k=${encodeURIComponent(secret)}`;
}

/**
 * Đọc fragment: ưu tiên #kiosk=...&k=..., giữ tương thích alias #r=...&k=...
 * Trả { kioskId, roomId, secret, isKiosk } (roomId = kioskId cho code cũ).
 */
export function parseRemoteHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const kioskId = (params.get('kiosk') || '').trim();
  const legacyId = (params.get('r') || '').trim();
  const secret = (params.get('k') || '').trim();
  const id = kioskId || legacyId;
  if (!id) return null;
  return {
    kioskId: kioskId || null,
    roomId: id,
    secret,
    isKiosk: !!kioskId,
  };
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
  'ngaysinh', 'diachi', 'hoten', 'sdt', 'dienthoai', 'cccd', 'cmnd', 'bhyt', 'mrn',
]);

/** Các trường cốt lõi giữ lại khi mirror vượt 4KB (theo thứ tự ưu tiên). */
const MIRROR_FALLBACK_FIELDS = Object.freeze([
  'view', 'workspace', 'testId', 'label', 'hasExamSession', 'updatedAt',
  'phase', 'summary', 'eye', 'eyes', 'lens',
  'metrics', 'nav', 'shuffle', 'dpad', 'choices', 'actions', 'save', 'note',
  'rowIndex', 'rowTotal', 'rowLogmar', 'letters', 'wrongIndices', 'correctCount',
  'totalShown', 'totalCorrect', 'provisionalLogmar', 'provisionalDecimal',
  'stopReached', 'saved', 'insufficientRow', 'demo', 'loadError',
  'vaGroup', 'vaGroupLabel', 'optotype', 'optotypeLabel', 'layout', 'layoutLabel',
  'levelIndex', 'levelTotal',
  'level', 'weakEye', 'score', 'targetScore', 'hits', 'misses', 'completionRate',
  'healthyContrastPct', 'dropsSpawned', 'maxDrops', 'elapsedSec', 'maxDurationSec',
  'paused', 'countdownActive', 'muted', 'gameOver',
]);

function byteLength(text) {
  return utf8Bytes(text).length;
}

function sanitizeValue(value, contextKey, seen) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : null;
  if (t !== 'object') return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = [];
    for (const item of value) {
      const clean = sanitizeValue(item, contextKey, seen);
      if (clean !== undefined) out.push(clean);
    }
  } else {
    out = {};
    for (const [key, item] of Object.entries(value)) {
      const lk = String(key).toLowerCase();
      if (PHI_KEYS.has(lk)) {
        // Generic actions dùng trường "name" làm tên hành động — không phải PHI.
        if (!(lk === 'name' && contextKey === 'actions')) continue;
      }
      const clean = sanitizeValue(item, lk, seen);
      if (clean !== undefined) out[key] = clean;
    }
  }
  seen.delete(value);
  return out;
}

function jsonByteLength(obj) {
  return byteLength(JSON.stringify(obj));
}

/**
 * Lọc sạch mọi khoá PHI (kể cả lồng trong mảng/object) + giới hạn 4096 byte.
 * Không ném lỗi để không chặn luồng khám.
 */
export function sanitizeMirror(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  const clean = sanitizeValue(state, '', new Set());
  if (!clean || typeof clean !== 'object' || Array.isArray(clean)) return {};
  let size = Infinity;
  try { size = jsonByteLength(clean); } catch (e) { size = Infinity; }
  if (size <= MIRROR_MAX_BYTES) return clean;

  // Quá lớn: giữ các trường cốt lõi (ETDRS/VA/M1/generic), cắt chuỗi nếu cần.
  const fallback = {};
  for (const key of MIRROR_FALLBACK_FIELDS) {
    if (clean[key] === undefined) continue;
    const candidate = { ...fallback, [key]: clean[key] };
    let candSize = Infinity;
    try { candSize = jsonByteLength(candidate); } catch (e) { candSize = Infinity; }
    if (candSize <= MIRROR_MAX_BYTES) {
      fallback[key] = clean[key];
      continue;
    }
    if (typeof clean[key] === 'string') {
      let lo = 0;
      let hi = Math.min(clean[key].length, MIRROR_MAX_BYTES);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        let fits = false;
        try { fits = jsonByteLength({ ...fallback, [key]: clean[key].slice(0, mid) }) <= MIRROR_MAX_BYTES; }
        catch (e) { fits = false; }
        if (fits) lo = mid; else hi = mid - 1;
      }
      if (lo > 0) fallback[key] = clean[key].slice(0, lo);
    }
  }
  try {
    if (jsonByteLength(fallback) > MIRROR_MAX_BYTES) return {};
  } catch (e) { return {}; }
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
//  LAN relay (B9) — Remote LAN WebSocket song song Remote Firestore
// ================================================================
/**
 * Relay chạy TRÊN CHÍNH KIOSK (không đặt trên máy khác), bind 0.0.0.0.
 * - Host (trang https://app.matcauvong.com) nối relay qua ws://127.0.0.1:<port>:
 *   Chrome coi localhost/127.0.0.1 là secure context nên KHÔNG bị chặn
 *   mixed content (ws:// tới IP LAN thường sẽ bị chặn).
 * - Điện thoại mở trang http://<ip-lan-kiosk>:<port>/remote-lan.html do relay
 *   phục vụ, rồi nối ws:// cùng host/port → cùng scheme http, không mixed content.
 * - Địa chỉ LAN để tạo QR do relay báo về qua kết nối localhost (hello.lanUrls),
 *   KHÔNG ghi cứng IP.
 * - pairSecret vẫn chỉ nằm trong fragment (#r=&k=), không query.
 */
export const LAN_RELAY_PORT = 8787;
export const LAN_RELAY_HOST = '127.0.0.1';
export const LAN_RELAY_WS_PATH = '/ws';
export const LAN_RELAY_PAGE = '/remote-lan.html';
/** Chờ tối đa khi dò relay localhost lúc mở panel Remote. */
export const LAN_PROBE_TIMEOUT_MS = 1200;

/** Cổng relay; test/dev có thể ghi đè bằng window.__lanRelayPort. */
export function lanRelayPort() {
  try {
    if (typeof window !== 'undefined' && window.__lanRelayPort) {
      const n = Number(window.__lanRelayPort);
      if (Number.isFinite(n) && n > 0) return n;
    }
  } catch (e) { /* ignore */ }
  return LAN_RELAY_PORT;
}

/** URL trang remote LAN cũ (#r=...&k=...) — tương thích 1 bản. */
export function buildLanRemoteUrl(baseUrl, roomId, secret) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return `${base}${LAN_RELAY_PAGE}#r=${encodeURIComponent(roomId)}&k=${encodeURIComponent(secret)}`;
}

/**
 * Transport WebSocket LAN — API v3 kiosk (và giữ API room cũ 1 bản):
 *  timestamp, serverTimestamp, getUid,
 *  registerKiosk, updateKiosk, setChannel, updateChannel, probeChannel,
 *  onChannel, onCommands, addCommand, deleteCommand, clearCommands;
 *  legacy: setRoom, updateRoom, probeRoom, onRoom, onJoinRequests, ...
 *
 * Relay chỉ chuyển tiếp (không lưu PHI, không log nội dung).
 *
 * @param {{host?:string, port?:number, secure?:boolean, path?:string,
 *          role?:'host'|'phone', uid?:string, timeoutMs?:number}} [opts]
 */
export function createLanWebSocketTransport(opts = {}) {
  const config = {
    host: opts.host || LAN_RELAY_HOST,
    port: Number(opts.port) || lanRelayPort(),
    secure: !!opts.secure,
    path: opts.path || LAN_RELAY_WS_PATH,
    role: opts.role || 'host',
    timeoutMs: Number(opts.timeoutMs) || LAN_PROBE_TIMEOUT_MS,
  };
  const uid = opts.uid
    || (typeof window !== 'undefined' && window.__remoteUid)
    || (`L${randomBase32(10)}`);
  const wsUrl = `${config.secure ? 'wss' : 'ws'}://${config.host}:${config.port}${config.path}`;

  let socket = null;
  let isOpen = false;
  let disposed = false;
  let connectPromise = null;
  let reconnectTimer = null;
  let everConnected = false;
  let rpcSeq = 0;
  let roomId = null;
  let lanUrls = [];
  let hostKiosk = null;               // { kioskId, data } — để re-sync khi reconnect
  const hostChannels = new Map();     // channelId -> data
  const pending = new Map();
  const roomHandlers = new Map();     // roomId -> { cb, onError }
  const joinHandlers = new Map();     // roomId -> { cb, onError }
  const cmdHandlers = new Map();      // roomId -> { cb, onError } (legacy)
  const channelHandlers = new Map();  // `${kioskId}/${channelId}` -> { cb, onError }
  const kioskCmdHandlers = new Map(); // `${kioskId}/${channelId}` -> { cb, onError }
  const stateListeners = new Set();

  function keyOf(kioskId, channelId) {
    return `${kioskId}/${channelId}`;
  }

  function splitKey(key) {
    const i = key.indexOf('/');
    return [key.slice(0, i), key.slice(i + 1)];
  }

  function lanError(code, message) {
    const err = new Error(message || code);
    err.code = code;
    return err;
  }

  function emitState(state) {
    stateListeners.forEach((cb) => {
      try { cb(state); } catch (e) { /* callback lỗi không phá transport */ }
    });
  }

  function rejectPending(error) {
    pending.forEach((entry) => {
      clearTimeout(entry.timer);
      try { entry.reject(error); } catch (e) { /* ignore */ }
    });
    pending.clear();
  }

  function sendRaw(message) {
    if (!socket || !isOpen) throw lanError('unavailable', 'LAN_OFFLINE');
    socket.send(JSON.stringify(message));
  }

  function callHandler(map, id, kind, payload) {
    const entry = map.get(id);
    if (!entry) return;
    try {
      if (kind === 'error') {
        if (typeof entry.onError === 'function') entry.onError(payload);
      } else {
        entry.cb(payload);
      }
    } catch (e) { /* lỗi UI không được phá transport */ }
  }

  function handleMessage(event, onHello) {
    let msg;
    try { msg = JSON.parse(event.data); } catch (e) { return; }
    if (!msg || !msg.t) return;

    if (msg.t === 'net') {
      lanUrls = Array.isArray(msg.lanUrls) ? msg.lanUrls.slice() : [];
      if (typeof onHello === 'function') onHello();
      return;
    }

    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.t === 'error') {
        entry.reject(lanError(msg.code || 'unknown', msg.message || 'LAN_ERROR'));
      } else {
        entry.resolve(msg.result === undefined ? msg : msg.result);
      }
      return;
    }

    // ---- Kiosk v3 ----
    if (msg.t === 'channel:state' && msg.kioskId && msg.channelId) {
      callHandler(channelHandlers, keyOf(msg.kioskId, msg.channelId), 'ok', msg.channel || null);
      return;
    }
    if (msg.t === 'channel:waiting_host' && msg.kioskId) {
      if (msg.channelId) {
        callHandler(channelHandlers, keyOf(msg.kioskId, msg.channelId), 'ok',
          { waitingHost: true, kioskId: msg.kioskId, channelId: msg.channelId });
      }
      return;
    }
    if (msg.t === 'permission-denied' && msg.kioskId && msg.channelId) {
      callHandler(channelHandlers, keyOf(msg.kioskId, msg.channelId), 'error',
        lanError('permission-denied', msg.message || 'PERMISSION_DENIED'));
      return;
    }
    if (msg.t === 'commands:list' && msg.kioskId && msg.channelId) {
      callHandler(kioskCmdHandlers, keyOf(msg.kioskId, msg.channelId), 'ok',
        Array.isArray(msg.commands) ? msg.commands : []);
      return;
    }

    // ---- Legacy room (giữ 1 bản) ----
    if (msg.t === 'room:state' && msg.roomId) {
      callHandler(roomHandlers, msg.roomId, 'ok', msg.room || null);
      return;
    }
    if (msg.t === 'join:list' && msg.roomId) {
      callHandler(joinHandlers, msg.roomId, 'ok', Array.isArray(msg.requests) ? msg.requests : []);
      return;
    }
    if (msg.t === 'commands:list' && msg.roomId) {
      callHandler(cmdHandlers, msg.roomId, 'ok', Array.isArray(msg.commands) ? msg.commands : []);
    }
  }

  function resubscribeV3() {
    const tasks = [];
    if (config.role === 'host' && hostKiosk) {
      tasks.push(
        rpc('kiosk:register', { kioskId: hostKiosk.kioskId, data: hostKiosk.data })
          .then(() => Promise.all(Array.from(hostChannels.entries()).map(([channelId, data]) =>
            rpc('channel:set', { kioskId: hostKiosk.kioskId, channelId, data }).catch(() => {}))))
          .catch(() => {})
      );
    }
    return Promise.all(tasks).then(() => {
      channelHandlers.forEach((entry, key) => {
        const [kioskId, channelId] = splitKey(key);
        rpc('channel:subscribe', { kioskId, channelId }).then((result) => {
          if (channelHandlers.get(key) !== entry) return;
          if (result && result.t === 'channel:waiting_host') {
            entry.cb({ waitingHost: true, kioskId, channelId });
          } else {
            entry.cb(result && result.channel !== undefined ? result.channel : (result || null));
          }
        }).catch((error) => {
          if (channelHandlers.get(key) === entry && typeof entry.onError === 'function') entry.onError(error);
        });
      });
      kioskCmdHandlers.forEach((entry, key) => {
        const [kioskId, channelId] = splitKey(key);
        rpc('cmd:subscribe', { kioskId, channelId }).then((result) => {
          if (kioskCmdHandlers.get(key) !== entry) return;
          entry.cb(Array.isArray(result) ? result
            : (result && Array.isArray(result.commands) ? result.commands : []));
        }).catch((error) => {
          if (kioskCmdHandlers.get(key) === entry && typeof entry.onError === 'function') entry.onError(error);
        });
      });
    }).catch(() => {});
  }

  function resubscribe() {
    if (roomId) {
      try {
        if (config.role === 'host') {
          sendRaw({ t: 'host:resume', roomId });
        } else {
          sendRaw({ t: 'phone:resume', roomId });
        }
        if (roomHandlers.has(roomId)) sendRaw({ t: 'room:subscribe', roomId });
        if (joinHandlers.has(roomId)) sendRaw({ t: 'join:subscribe', roomId });
        if (cmdHandlers.has(roomId)) sendRaw({ t: 'cmd:subscribe', roomId });
      } catch (e) { /* chờ lần kết nối sau */ }
    }
    resubscribeV3();
  }

  function scheduleReconnect() {
    if (!everConnected || disposed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (disposed) return;
      connect().catch(() => {});
    }, 1200);
  }

  function connect() {
    if (disposed) return Promise.reject(lanError('unavailable', 'LAN_DISPOSED'));
    if (isOpen && socket && socket.readyState === 1) return Promise.resolve();
    if (connectPromise) return connectPromise;

    connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        connectPromise = null;
        if (error) reject(error); else resolve();
      };
      try {
        ws = new WebSocket(wsUrl);
      } catch (e) {
        finish(lanError('unavailable', 'LAN_CONNECT_FAILED'));
        return;
      }
      socket = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch (e) { /* ignore */ }
        finish(lanError('unavailable', 'LAN_CONNECT_TIMEOUT'));
      }, config.timeoutMs);

      ws.onopen = () => {
        // Gửi hello TRỰC TIẾP trên socket: sendRaw() chỉ dùng được sau hello
        // (isOpen bật khi nhận 'net'), nên không được gọi qua sendRaw ở đây.
        try {
          ws.send(JSON.stringify({
            t: 'hello', role: config.role, uid, roomId,
            kioskId: hostKiosk ? hostKiosk.kioskId : undefined,
          }));
        } catch (e) { /* ignore */ }
      };
      ws.onmessage = (event) => {
        handleMessage(event, () => {
          if (settled) return;
          clearTimeout(timer);
          isOpen = true;
          const wasConnected = everConnected;
          everConnected = true;
          finish();
          emitState('open');
          if (wasConnected) resubscribe();
        });
      };
      ws.onerror = () => { /* trình duyệt luôn phát close sau error */ };
      ws.onclose = () => {
        clearTimeout(timer);
        const wasOpen = isOpen;
        isOpen = false;
        socket = null;
        rejectPending(lanError('unavailable', 'LAN_CLOSED'));
        if (wasOpen) emitState('closed');
        finish(lanError('unavailable', 'LAN_CONNECT_FAILED'));
        scheduleReconnect();
      };
    });
    return connectPromise;
  }

  function rpc(type, payload, timeoutMs = 5000) {
    return connect().then(() => new Promise((resolve, reject) => {
      const id = ++rpcSeq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(lanError('deadline-exceeded', 'LAN_TIMEOUT'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        sendRaw({ t: type, id, ...payload });
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(e);
      }
    }));
  }

  function subscribe(map, type, id, cb, onError) {
    const entry = { cb, onError };
    map.set(id, entry);
    rpc(type, { roomId: id })
      .then((result) => {
        if (map.get(id) !== entry) return;
        if (type === 'room:subscribe') cb(result && result.room !== undefined ? result.room : (result || null));
        else if (type === 'join:subscribe') cb(Array.isArray(result) ? result
          : (result && Array.isArray(result.requests) ? result.requests : []));
        else if (type === 'cmd:subscribe') cb(Array.isArray(result) ? result
          : (result && Array.isArray(result.commands) ? result.commands : []));
      })
      .catch((error) => {
        if (map.get(id) === entry && typeof onError === 'function') onError(error);
      });
    return () => {
      if (map.get(id) === entry) map.delete(id);
    };
  }

  function subscribeChannel(kioskId, channelId, cb, onError) {
    const key = keyOf(kioskId, channelId);
    const entry = { cb, onError };
    channelHandlers.set(key, entry);
    rpc('channel:subscribe', { kioskId, channelId })
      .then((result) => {
        if (channelHandlers.get(key) !== entry) return;
        if (result && result.t === 'channel:waiting_host') {
          entry.cb({ waitingHost: true, kioskId, channelId });
        } else {
          entry.cb(result && result.channel !== undefined ? result.channel : (result || null));
        }
      })
      .catch((error) => {
        if (channelHandlers.get(key) === entry && typeof onError === 'function') onError(error);
      });
    return () => {
      if (channelHandlers.get(key) === entry) channelHandlers.delete(key);
    };
  }

  function subscribeKioskCommands(kioskId, channelId, cb, onError) {
    const key = keyOf(kioskId, channelId);
    const entry = { cb, onError };
    kioskCmdHandlers.set(key, entry);
    rpc('cmd:subscribe', { kioskId, channelId })
      .then((result) => {
        if (kioskCmdHandlers.get(key) !== entry) return;
        entry.cb(Array.isArray(result) ? result
          : (result && Array.isArray(result.commands) ? result.commands : []));
      })
      .catch((error) => {
        if (kioskCmdHandlers.get(key) === entry && typeof onError === 'function') onError(error);
      });
    return () => {
      if (kioskCmdHandlers.get(key) === entry) kioskCmdHandlers.delete(key);
    };
  }

  // Kết nối ngay để host biết relay có sống + địa chỉ LAN trước khi tạo room/kiosk.
  const ready = connect();
  ready.catch(() => { /* người gọi tự quyết định; tránh unhandled rejection */ });

  return {
    kind: 'lan',
    url: wsUrl,

    ready,
    isOpen() { return isOpen; },
    getLanUrls() { return lanUrls.slice(); },

    timestamp(ms) { return ms; },
    serverTimestamp() { return Date.now(); },
    getUid() { return uid; },

    // ---- Kiosk v3 ----
    async registerKiosk(kioskId, data) {
      hostKiosk = { kioskId, data: { ...(data || {}) } };
      const result = await rpc('kiosk:register', { kioskId, data });
      return result && result.kiosk !== undefined ? result.kiosk : result;
    },

    async updateKiosk(kioskId, patch) {
      if (hostKiosk && hostKiosk.kioskId === kioskId) {
        hostKiosk.data = { ...hostKiosk.data, ...(patch || {}) };
      }
      const result = await rpc('kiosk:update', { kioskId, patch });
      return result && result.kiosk !== undefined ? result.kiosk : result;
    },

    async setChannel(kioskId, channelId, data) {
      hostChannels.set(channelId, { ...(data || {}) });
      const result = await rpc('channel:set', { kioskId, channelId, data });
      return result && result.channel !== undefined ? result.channel : result;
    },

    async updateChannel(kioskId, channelId, patch) {
      const prev = hostChannels.get(channelId) || {};
      hostChannels.set(channelId, { ...prev, ...(patch || {}) });
      const result = await rpc('channel:update', { kioskId, channelId, patch });
      return result && result.channel !== undefined ? result.channel : result;
    },

    async probeChannel(kioskId, channelId) {
      const result = await rpc('channel:probe', { kioskId, channelId });
      if (!result || result.t === 'channel:waiting_host' || result.waitingHost) return null;
      return result.channel !== undefined ? result.channel : result;
    },

    onChannel(kioskId, channelId, cb, onError) {
      return subscribeChannel(kioskId, channelId, cb, onError);
    },

    // ---- Legacy room (giữ 1 bản) ----
    async setRoom(id, data) {
      roomId = id;
      const result = await rpc('room:set', { roomId: id, data });
      return result;
    },

    async updateRoom(id, patch) {
      roomId = id;
      return rpc('room:update', { roomId: id, patch });
    },

    async probeRoom(id) {
      const result = await rpc('room:probe', { roomId: id });
      return result && result.room !== undefined ? result.room : (result || null);
    },

    onRoom(id, cb, onError) {
      return subscribe(roomHandlers, 'room:subscribe', id, cb, onError);
    },

    onJoinRequests(id, cb, onError) {
      return subscribe(joinHandlers, 'join:subscribe', id, cb, onError);
    },

    async createJoinRequest(id, reqUid, data) {
      roomId = id;
      return rpc('join:create', { roomId: id, uid: reqUid, data });
    },

    async deleteJoinRequest(id, reqUid) {
      return rpc('join:delete', { roomId: id, uid: reqUid });
    },

    async clearJoinRequests(id) {
      return rpc('join:clear', { roomId: id });
    },

    onCommands(kioskOrRoom, channelOrCb, cbOrOnError, maybeOnError) {
      if (typeof channelOrCb === 'string') {
        return subscribeKioskCommands(kioskOrRoom, channelOrCb, cbOrOnError, maybeOnError);
      }
      return subscribe(cmdHandlers, 'cmd:subscribe', kioskOrRoom, channelOrCb, cbOrOnError);
    },

    async addCommand(kioskOrRoom, channelOrData, maybeData) {
      if (arguments.length >= 3 && typeof channelOrData === 'string') {
        return rpc('cmd:add', { kioskId: kioskOrRoom, channelId: channelOrData, data: maybeData });
      }
      roomId = kioskOrRoom;
      return rpc('cmd:add', { roomId: kioskOrRoom, data: channelOrData });
    },

    async deleteCommand(kioskOrRoom, channelOrCmdId, maybeCmdId) {
      if (arguments.length >= 3 && typeof channelOrCmdId === 'string') {
        return rpc('cmd:delete', { kioskId: kioskOrRoom, channelId: channelOrCmdId, cmdId: maybeCmdId });
      }
      return rpc('cmd:delete', { roomId: kioskOrRoom, cmdId: channelOrCmdId });
    },

    async clearCommands(kioskOrRoom, maybeChannelId) {
      if (arguments.length >= 2 && typeof maybeChannelId === 'string') {
        return rpc('cmd:clear', { kioskId: kioskOrRoom, channelId: maybeChannelId });
      }
      return rpc('cmd:clear', { roomId: kioskOrRoom });
    },

    /** Lắng nghe open/close của socket (badge Host, trạng thái phone). */
    onStateChange(callback) {
      if (typeof callback !== 'function') return () => {};
      stateListeners.add(callback);
      return () => { stateListeners.delete(callback); };
    },

    dispose() {
      disposed = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      rejectPending(lanError('unavailable', 'LAN_DISPOSED'));
      try { if (socket) socket.close(); } catch (e) { /* ignore */ }
      socket = null;
      isOpen = false;
    },
  };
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
 *  - Kiosk v3: registerKiosk, updateKiosk, setChannel, updateChannel,
 *    probeChannel, onChannel, onCommands, addCommand, deleteCommand, clearCommands.
 *  - Legacy RemoteRooms: setRoom, updateRoom, probeRoom, onRoom, onJoinRequests,
 *    createJoinRequest, deleteJoinRequest, clearJoinRequests.
 */
export function createFirestoreTransport() {
  const db = () => window.db;
  const ts = () => (window.firebase && window.firebase.firestore && window.firebase.firestore.Timestamp) || null;
  const kioskRef = (kioskId) => db().collection('RemoteKiosks').doc(kioskId);
  const channelRef = (kioskId, channelId) =>
    kioskRef(kioskId).collection('channels').doc(channelId);
  const channelCommandsRef = (kioskId, channelId) =>
    channelRef(kioskId, channelId).collection('commands');

  const transport = {
    kind: 'firestore',
    __firestoreCompat: true,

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

    // ---- Kiosk v3 ----
    async registerKiosk(kioskId, data) {
      await kioskRef(kioskId).set(data);
    },

    async updateKiosk(kioskId, patch) {
      await kioskRef(kioskId).update(patch);
    },

    async setChannel(kioskId, channelId, data) {
      await channelRef(kioskId, channelId).set(data);
    },

    async updateChannel(kioskId, channelId, patch) {
      await channelRef(kioskId, channelId).update(patch);
    },

    async probeChannel(kioskId, channelId) {
      const snap = await channelRef(kioskId, channelId).get();
      return snap && snap.exists ? snap.data() : null;
    },

    onChannel(kioskId, channelId, cb, onError) {
      return channelRef(kioskId, channelId).onSnapshot(
        (snap) => cb(snap && snap.exists ? snap.data() : null),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    // ---- Legacy RemoteRooms (giữ 1 bản) ----
    roomRef(roomId) {
      return db().collection('RemoteRooms').doc(roomId);
    },

    async setRoom(roomId, data) {
      await transport.roomRef(roomId).set(data);
    },

    async updateRoom(roomId, patch) {
      await transport.roomRef(roomId).update(patch);
    },

    async probeRoom(roomId) {
      const snap = await transport.roomRef(roomId).get();
      return snap && snap.exists ? snap.data() : null;
    },

    onRoom(roomId, cb, onError) {
      return transport.roomRef(roomId).onSnapshot(
        (snap) => cb(snap && snap.exists ? snap.data() : null),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    onJoinRequests(roomId, cb, onError) {
      return transport.roomRef(roomId).collection('joinRequests').onSnapshot(
        (qs) => cb(qs.docs.map(docPayload)),
        (err) => { if (typeof onError === 'function') onError(err); }
      );
    },

    async createJoinRequest(roomId, reqUid, data) {
      await transport.roomRef(roomId).collection('joinRequests').doc(reqUid).set(data);
    },

    async deleteJoinRequest(roomId, reqUid) {
      await transport.roomRef(roomId).collection('joinRequests').doc(reqUid).delete();
    },

    async clearJoinRequests(roomId) {
      const qs = await transport.roomRef(roomId).collection('joinRequests').get();
      await Promise.all(qs.docs.map((d) => d.ref.delete().catch(() => {})));
    },

    onCommands(kioskOrRoom, channelOrCb, cbOrOnError, maybeOnError) {
      if (typeof channelOrCb === 'string') {
        const kioskId = kioskOrRoom;
        const channelId = channelOrCb;
        const cb = cbOrOnError;
        const onError = maybeOnError;
        return channelCommandsRef(kioskId, channelId).onSnapshot(
          (qs) => cb(qs.docs.map(docPayload)),
          (err) => { if (typeof onError === 'function') onError(err); }
        );
      }
      return transport.roomRef(kioskOrRoom).collection('commands').onSnapshot(
        (qs) => channelOrCb(qs.docs.map(docPayload)),
        (err) => { if (typeof cbOrOnError === 'function') cbOrOnError(err); }
      );
    },

    async addCommand(kioskOrRoom, channelOrData, maybeData) {
      if (arguments.length >= 3 && typeof channelOrData === 'string') {
        await channelCommandsRef(kioskOrRoom, channelOrData).add(maybeData);
        return;
      }
      await transport.roomRef(kioskOrRoom).collection('commands').add(channelOrData);
    },

    async deleteCommand(kioskOrRoom, channelOrCmdId, maybeCmdId) {
      if (arguments.length >= 3 && typeof channelOrCmdId === 'string') {
        await channelCommandsRef(kioskOrRoom, channelOrCmdId).doc(maybeCmdId).delete();
        return;
      }
      await transport.roomRef(kioskOrRoom).collection('commands').doc(channelOrCmdId).delete();
    },

    async clearCommands(kioskOrRoom, maybeChannelId) {
      if (arguments.length >= 2 && typeof maybeChannelId === 'string') {
        const qs = await channelCommandsRef(kioskOrRoom, maybeChannelId).get();
        await Promise.all(qs.docs.map((d) => d.ref.delete().catch(() => {})));
        return;
      }
      const qs = await transport.roomRef(kioskOrRoom).collection('commands').get();
      await Promise.all(qs.docs.map((d) => d.ref.delete().catch(() => {})));
    },
  };
  return transport;
}

/**
 * Chọn transport:
 *  1) Trang LAN do relay phục vụ (window.__remoteLanConfig) → WebSocket LAN.
 *  2) Mock test (window.__remoteTransportFactory) → mock.
 *  3) Mặc định → Firestore.
 */
export function createTransport() {
  if (typeof window !== 'undefined' && window.__remoteLanConfig) {
    return createLanWebSocketTransport(window.__remoteLanConfig);
  }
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
