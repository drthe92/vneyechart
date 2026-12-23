/**
 * home_therapy_protocol.js — Giao thức & tiện ích G3 (Tập tại nhà có giám sát) Đợt 0.
 *
 * Mô hình mật mã tái dùng ý tưởng Remote v3 (không import remote_protocol.js —
 * vùng cấm sửa theo AGENTS.md), gồm:
 *  - planId 10 ký tự Base32 (50 bit), patientSecret 24 ký tự Base32 (120 bit),
 *    clinicMasterKey 24 ký tự Base32 (120 bit).
 *  - Bí mật CHỈ nằm trong URL fragment `#p=<planId>&k=<patientSecret>`,
 *    tuyệt đối không dùng query `?`, không cookie.
 *  - accessId  = SHA-256("vt-home-v1:" + planId + ":" + patientSecret)  (32 hex đầu).
 *  - clinicProof = SHA-256("vt-home-clinic-v1:" + planId + ":" + clinicMasterKey).
 *  - sanitizeHomePayload() lọc đệ quy mọi khóa PHI + giới hạn dung lượng.
 *  - validatePlanDoc / validateAccessDoc / validateLogDoc kiểm tra schema.
 */

// ================================================================
//  Hằng số & giới hạn an toàn
// ================================================================
export const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const BASE32_CHAR_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]$/;
export const PLAN_ID_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/;
export const SECRET_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{24}$/;
export const HEX32_RE = /^[0-9a-f]{32}$/;
export const LOG_ID_RE = /^home-M(?:[1-9]|1[0-3])-\d{10,16}-[a-z0-9]{4,12}$/;

export const PLAN_ID_LENGTH = 10;
export const PATIENT_SECRET_LENGTH = 24;
export const CLINIC_MASTER_KEY_LENGTH = 24;

/** Hạn link mặc định 90 ngày, tối đa 180 ngày (SPEC §7.3). */
export const DEFAULT_PLAN_TTL_DAYS = 90;
export const MAX_PLAN_TTL_DAYS = 180;
export const DEFAULT_PLAN_TTL_MS = DEFAULT_PLAN_TTL_DAYS * 24 * 60 * 60 * 1000;
export const MAX_PLAN_TTL_MS = MAX_PLAN_TTL_DAYS * 24 * 60 * 60 * 1000;

/** Trần thời lượng mỗi ngày (SPEC §3.2.4 & §7.3). */
export const DEFAULT_MAX_DAILY_MINUTES = 30;
export const HARD_MAX_DAILY_MINUTES = 45;

/** Ngưỡng cảnh báo bỏ tập mặc định. */
export const DEFAULT_WARN_GAP_DAYS = 3;
export const DEFAULT_ALERT_GAP_DAYS = 7;
export const MIN_VALID_SESSION_SECONDS = 30;

/** Giới hạn dung lượng payload (byte UTF-8). */
export const HOME_MAX_PAYLOAD_BYTES = 16 * 1024;
export const HOME_LOG_MAX_BYTES = 8 * 1024;

export const MODULE_IDS = Object.freeze([
  'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7',
  'M8', 'M9', 'M10', 'M11', 'M12', 'M13',
]);
export const MODULE_ID_SET = new Set(MODULE_IDS);
export const MODULE_ID_RE = /^M(?:[1-9]|1[0-3])$/;

/** Nhóm Đơn thị (M7–M11) và nhóm nhạy sáng (M7, M9, M10, M12). */
export const MONOCULAR_MODULES = Object.freeze(['M7', 'M8', 'M9', 'M10', 'M11']);
export const PHOTOSENSITIVE_MODULES = Object.freeze(['M7', 'M9', 'M10', 'M12']);
export const PHOTOSENSITIVE_SET = new Set(PHOTOSENSITIVE_MODULES);
export const MAX_PLAN_ITEMS = 13;

export const SYMPTOM_LEVELS = Object.freeze(['none', 'mild', 'stop']);
export const SYMPTOM_FLAGS = Object.freeze(['eye_strain', 'headache', 'diplopia', 'dizziness']);
export const SYMPTOM_FLAG_SET = new Set(SYMPTOM_FLAGS);
export const ACCESS_STATUSES = Object.freeze(['active', 'revoked']);

/** Danh sách khóa PHI cấm tuyệt đối dưới HomePlans/** (SPEC §3.1). */
export const HOME_PHI_KEYS = Object.freeze([
  'patientId', 'patientName', 'patientYob', 'phone', 'yob', 'dob', 'birthYear',
  'address', 'email', 'cccd', 'cmnd', 'bhyt', 'mrn', 'hoten', 'sdt',
  'dienthoai', 'ngaysinh', 'diachi',
]);
export const HOME_PHI_KEY_SET = new Set(HOME_PHI_KEYS.map((k) => k.toLowerCase()));

// ================================================================
//  Base32 sinh ngẫu nhiên an toàn
// ================================================================
/** Trả về chuỗi Base32 ngẫu nhiên (mỗi byte & 31 → đúng 5 bit). */
export function randomBase32(length) {
  const n = Math.max(1, Math.floor(length));
  const bytes = new Uint8Array(n);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else if (typeof globalThis !== 'undefined' && globalThis.crypto
    && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < n; i++) out += BASE32_ALPHABET[bytes[i] & 31];
  return out;
}

/** planId 10 ký tự Base32 (50 bit). */
export function generatePlanId() {
  return randomBase32(PLAN_ID_LENGTH);
}

/** patientSecret 24 ký tự Base32 (120 bit) — chỉ nằm trong URL fragment #. */
export function generatePatientSecret() {
  return randomBase32(PATIENT_SECRET_LENGTH);
}

/** clinicMasterKey 24 ký tự Base32 (120 bit) — chỉ lưu cục bộ máy phòng khám. */
export function generateClinicMasterKey() {
  return randomBase32(CLINIC_MASTER_KEY_LENGTH);
}

// ================================================================
//  SHA-256 thuần JS (chạy cả HTTP/HTTPS, không cần crypto.subtle)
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
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length
      && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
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

/** accessId 32 hex (128 bit) từ planId + patientSecret. */
export function deriveAccessId(planId, patientSecret) {
  return sha256Hex(`vt-home-v1:${planId}:${patientSecret}`).slice(0, 32);
}

/** clinicProof 32 hex (128 bit) từ planId + clinicMasterKey. */
export function deriveClinicProof(planId, clinicMasterKey) {
  return sha256Hex(`vt-home-clinic-v1:${planId}:${clinicMasterKey}`).slice(0, 32);
}

// ================================================================
//  URL fragment & logId
// ================================================================
/** Link tập tại nhà: https://app.matcauvong.com/home.html#p=<planId>&k=<secret>. */
export function buildHomeUrl(origin, planId, patientSecret) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/home.html#p=${encodeURIComponent(planId)}&k=${encodeURIComponent(patientSecret)}`;
}

/**
 * Đọc fragment #p=...&k=... (tuyệt đối chỉ fragment).
 * Trả { planId, patientSecret } nếu hợp lệ, ngược lại null.
 */
export function parseHomeHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const planId = (params.get('p') || '').trim();
  const patientSecret = (params.get('k') || '').trim();
  if (!PLAN_ID_RE.test(planId) || !SECRET_RE.test(patientSecret)) return null;
  return { planId, patientSecret };
}

/** logId dạng home-M1-1797870000000-a3f9. */
export function buildLogId(moduleId, clientTimestampMs, suffix) {
  const mod = String(moduleId || '');
  if (!MODULE_ID_RE.test(mod)) throw new Error('moduleId không hợp lệ');
  const ts = Math.floor(Number(clientTimestampMs));
  if (!Number.isFinite(ts) || ts <= 0) throw new Error('clientTimestampMs không hợp lệ');
  let tail = suffix ? String(suffix).toLowerCase() : '';
  if (!/^[a-z0-9]{4,12}$/.test(tail)) {
    tail = randomBase32(4).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (tail.length < 4) tail = (tail + 'aaaa').slice(0, 4);
  }
  return `home-${mod}-${ts}-${tail}`;
}

// ================================================================
//  Thời gian
// ================================================================
export function toMillis(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (value instanceof Date) return value.getTime();
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function isPlanExpired(expiresAt, now = Date.now()) {
  const ms = toMillis(expiresAt);
  return !(ms > 0) || now >= ms;
}

// ================================================================
//  Lọc PHI đệ quy & giới hạn dung lượng
// ================================================================
function byteLength(text) {
  return utf8Bytes(text).length;
}

function isPassThroughObject(value) {
  if (value instanceof Date) return true;
  return !!(value && typeof value === 'object' && typeof value.toMillis === 'function');
}

/**
 * Liệt kê mọi đường dẫn khóa PHI (kể cả lồng trong object/mảng).
 * @returns {string[]}
 */
export function findPhiKeys(input) {
  const found = [];
  const seen = new Set();
  function walk(value, path) {
    if (!value || typeof value !== 'object') return;
    if (isPassThroughObject(value)) return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[${i}]`));
    } else {
      for (const [key, item] of Object.entries(value)) {
        const childPath = path ? `${path}.${key}` : key;
        if (HOME_PHI_KEY_SET.has(String(key).toLowerCase())) found.push(childPath);
        walk(item, childPath);
      }
    }
    seen.delete(value);
  }
  walk(input, '');
  return found;
}

function sanitizeValue(value, seen) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : undefined;
  if (t !== 'object') return undefined;
  if (isPassThroughObject(value)) return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = [];
    for (const item of value) {
      const clean = sanitizeValue(item, seen);
      if (clean !== undefined) out.push(clean);
    }
  } else {
    out = {};
    for (const [key, item] of Object.entries(value)) {
      if (HOME_PHI_KEY_SET.has(String(key).toLowerCase())) continue;
      const clean = sanitizeValue(item, seen);
      if (clean !== undefined) out[key] = clean;
    }
  }
  seen.delete(value);
  return out;
}

/**
 * Lọc sạch mọi khóa PHI ở mọi cấp object/mảng, bỏ hàm/undefined/NaN.
 * Ném lỗi code HOME_PAYLOAD_TOO_LARGE nếu vượt maxBytes (mặc định 16KB).
 */
export function sanitizeHomePayload(input, { maxBytes = HOME_MAX_PAYLOAD_BYTES } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const clean = sanitizeValue(input, new Set());
  const result = clean && typeof clean === 'object' && !Array.isArray(clean) ? clean : {};
  let size = Infinity;
  try { size = byteLength(JSON.stringify(result)); } catch (e) { size = Infinity; }
  if (size > maxBytes) {
    const err = new Error('HOME_PAYLOAD_TOO_LARGE');
    err.code = 'HOME_PAYLOAD_TOO_LARGE';
    err.size = size;
    err.maxBytes = maxBytes;
    throw err;
  }
  return result;
}

// ================================================================
//  Validators schema
// ================================================================
const WEAK_EYES = new Set(['R', 'L', 'B', 'BOTH', 'OU']);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isTimestampLike(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0;
  if (v instanceof Date) return Number.isFinite(v.getTime());
  if (v && typeof v.toMillis === 'function') return Number.isFinite(v.toMillis());
  if (v && typeof v.seconds === 'number') return true;
  return false;
}

function pushPhiErrors(doc, errors) {
  const phi = findPhiKeys(doc);
  if (phi.length) errors.push(`Chứa khóa PHI: ${phi.slice(0, 5).join(', ')}`);
}

export function validatePlanDoc(doc, now = Date.now()) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['Document phải là object'] };
  if (typeof doc.clinicUid !== 'string' || !doc.clinicUid.trim()) errors.push('clinicUid thiếu');
  if (typeof doc.clinicProof !== 'string' || !HEX32_RE.test(doc.clinicProof)) {
    errors.push('clinicProof phải 32 hex thường');
  }
  if (typeof doc.activeAccessId !== 'string' || !HEX32_RE.test(doc.activeAccessId)) {
    errors.push('activeAccessId phải 32 hex thường');
  }
  if (!Number.isInteger(doc.keyVersion) || doc.keyVersion < 1) errors.push('keyVersion phải int >= 1');
  if (typeof doc.revoked !== 'boolean') errors.push('revoked phải boolean');
  if (!isTimestampLike(doc.expiresAt)) {
    errors.push('expiresAt thiếu');
  } else {
    const exp = toMillis(doc.expiresAt);
    if (exp <= now) errors.push('expiresAt đã quá hạn');
    if (exp > now + MAX_PLAN_TTL_MS) errors.push('expiresAt vượt quá 180 ngày');
  }
  if (!isTimestampLike(doc.createdAt)) errors.push('createdAt thiếu');
  if (!isTimestampLike(doc.updatedAt)) errors.push('updatedAt thiếu');
  pushPhiErrors(doc, errors);
  return { ok: errors.length === 0, errors };
}

function validateSchedule(schedule, errors) {
  if (!isPlainObject(schedule)) {
    errors.push('schedule thiếu');
    return;
  }
  if (!Number.isInteger(schedule.sessionsPerWeek)
    || schedule.sessionsPerWeek < 1 || schedule.sessionsPerWeek > 7) {
    errors.push('schedule.sessionsPerWeek phải trong [1, 7]');
  }
  if (typeof schedule.maxDailyMinutes !== 'number'
    || !Number.isFinite(schedule.maxDailyMinutes)
    || schedule.maxDailyMinutes < 5 || schedule.maxDailyMinutes > HARD_MAX_DAILY_MINUTES) {
    errors.push('schedule.maxDailyMinutes phải trong [5, 45]');
  }
  if (typeof schedule.targetSessionMinutes !== 'number'
    || !Number.isFinite(schedule.targetSessionMinutes)
    || schedule.targetSessionMinutes <= 0 || schedule.targetSessionMinutes > HARD_MAX_DAILY_MINUTES) {
    errors.push('schedule.targetSessionMinutes không hợp lệ');
  }
  if (schedule.warnGapDays != null
    && (!Number.isFinite(schedule.warnGapDays) || schedule.warnGapDays < 1)) {
    errors.push('schedule.warnGapDays không hợp lệ');
  }
  if (schedule.alertGapDays != null
    && (!Number.isFinite(schedule.alertGapDays) || schedule.alertGapDays < 1)) {
    errors.push('schedule.alertGapDays không hợp lệ');
  }
}

function validateItems(items, safety, errors) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_PLAN_ITEMS) {
    errors.push('items phải là mảng 1..13 bài');
    return;
  }
  let hasPhotosensitive = false;
  const seenIds = new Set();
  items.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`items[${idx}] phải là object`);
      return;
    }
    if (typeof item.itemId !== 'string' || !item.itemId.trim()) {
      errors.push(`items[${idx}].itemId thiếu`);
    } else if (seenIds.has(item.itemId)) {
      errors.push(`items[${idx}].itemId trùng`);
    } else {
      seenIds.add(item.itemId);
    }
    if (typeof item.moduleId !== 'string' || !MODULE_ID_SET.has(item.moduleId)) {
      errors.push(`items[${idx}].moduleId không hợp lệ`);
    } else if (PHOTOSENSITIVE_SET.has(item.moduleId)) {
      hasPhotosensitive = true;
    }
    if (!Number.isInteger(item.order) || item.order < 1) {
      errors.push(`items[${idx}].order phải int >= 1`);
    }
    if (typeof item.targetDurationMin !== 'number'
      || !Number.isFinite(item.targetDurationMin)
      || item.targetDurationMin <= 0 || item.targetDurationMin > HARD_MAX_DAILY_MINUTES) {
      errors.push(`items[${idx}].targetDurationMin không hợp lệ`);
    }
    if (item.sessionsPerWeek != null
      && (!Number.isInteger(item.sessionsPerWeek)
        || item.sessionsPerWeek < 1 || item.sessionsPerWeek > 7)) {
      errors.push(`items[${idx}].sessionsPerWeek phải trong [1, 7]`);
    }
    if (item.params != null && !isPlainObject(item.params)) {
      errors.push(`items[${idx}].params phải là object`);
    }
  });
  if (hasPhotosensitive && (!isPlainObject(safety) || safety.photosensitiveCleared !== true)) {
    errors.push('Có bài nhạy sáng nhưng safety.photosensitiveCleared != true');
  }
}

export function validateAccessDoc(doc, now = Date.now()) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['Document phải là object'] };
  if (typeof doc.planId !== 'string' || !PLAN_ID_RE.test(doc.planId)) {
    errors.push('planId phải 10 ký tự Base32');
  }
  if (!Number.isInteger(doc.keyVersion) || doc.keyVersion < 1) errors.push('keyVersion phải int >= 1');
  if (!ACCESS_STATUSES.includes(doc.status)) errors.push('status phải active|revoked');
  if (typeof doc.clinicUid !== 'string' || !doc.clinicUid.trim()) errors.push('clinicUid thiếu');
  if (typeof doc.clinicName !== 'string' || doc.clinicName.length > 120) errors.push('clinicName không hợp lệ');
  if (doc.doctorLabel != null && (typeof doc.doctorLabel !== 'string' || doc.doctorLabel.length > 120)) {
    errors.push('doctorLabel không hợp lệ');
  }
  if (doc.displayAlias != null && (typeof doc.displayAlias !== 'string' || doc.displayAlias.length > 80)) {
    errors.push('displayAlias không hợp lệ');
  }
  if (typeof doc.protocolType !== 'string' || !doc.protocolType.trim()) {
    errors.push('protocolType thiếu');
  }
  if (!isTimestampLike(doc.createdAt)) errors.push('createdAt thiếu');
  if (!isTimestampLike(doc.updatedAt)) errors.push('updatedAt thiếu');
  if (!isTimestampLike(doc.expiresAt)) {
    errors.push('expiresAt thiếu');
  } else {
    const exp = toMillis(doc.expiresAt);
    if (exp <= now) errors.push('expiresAt đã quá hạn');
    if (exp > now + MAX_PLAN_TTL_MS) errors.push('expiresAt vượt quá 180 ngày');
  }
  if (doc.reviewDate != null) {
    if (typeof doc.reviewDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.reviewDate)
      || !Number.isFinite(Date.parse(`${doc.reviewDate}T00:00:00Z`))) {
      errors.push('reviewDate phải YYYY-MM-DD');
    }
  }
  validateSchedule(doc.schedule, errors);
  if (isPlainObject(doc.optical)) {
    if (doc.optical.distanceNearCm != null
      && (typeof doc.optical.distanceNearCm !== 'number'
        || doc.optical.distanceNearCm <= 0 || doc.optical.distanceNearCm > 120)) {
      errors.push('optical.distanceNearCm không hợp lệ');
    }
    if (doc.optical.weakEye != null && !WEAK_EYES.has(doc.optical.weakEye)) {
      errors.push('optical.weakEye không hợp lệ');
    }
  } else {
    errors.push('optical thiếu');
  }
  if (isPlainObject(doc.safety)) {
    const boolKeys = ['photosensitiveCleared', 'requireParentConfirm', 'requireCalibration', 'postOpNoPatching'];
    boolKeys.forEach((k) => {
      if (doc.safety[k] != null && typeof doc.safety[k] !== 'boolean') {
        errors.push(`safety.${k} phải boolean`);
      }
    });
  } else {
    errors.push('safety thiếu');
  }
  validateItems(doc.items, doc.safety, errors);
  pushPhiErrors(doc, errors);
  return { ok: errors.length === 0, errors };
}

export function validateLogDoc(doc, now = Date.now()) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['Document phải là object'] };
  if (typeof doc.logId !== 'string' || !LOG_ID_RE.test(doc.logId)) {
    errors.push('logId sai định dạng');
  }
  if (typeof doc.planId !== 'string' || !PLAN_ID_RE.test(doc.planId)) {
    errors.push('planId phải 10 ký tự Base32');
  }
  if (typeof doc.moduleId !== 'string' || !MODULE_ID_SET.has(doc.moduleId)) {
    errors.push('moduleId không hợp lệ');
  }
  if (typeof doc.gameName !== 'string' || !doc.gameName.trim() || doc.gameName.length > 200) {
    errors.push('gameName không hợp lệ');
  }
  if (typeof doc.durationSeconds !== 'number' || !Number.isFinite(doc.durationSeconds)
    || doc.durationSeconds < 0 || doc.durationSeconds > 4 * 60 * 60) {
    errors.push('durationSeconds không hợp lệ');
  }
  if (typeof doc.passed !== 'boolean') errors.push('passed phải boolean');
  if (typeof doc.interrupted !== 'boolean') errors.push('interrupted phải boolean');
  if (!isPlainObject(doc.metrics)) errors.push('metrics phải object');
  if (!isPlainObject(doc.symptom)) {
    errors.push('symptom thiếu');
  } else {
    if (!SYMPTOM_LEVELS.includes(doc.symptom.level)) errors.push('symptom.level không hợp lệ');
    if (!Array.isArray(doc.symptom.flags)) {
      errors.push('symptom.flags phải mảng');
    } else if (doc.symptom.flags.some((f) => !SYMPTOM_FLAG_SET.has(f))) {
      errors.push('symptom.flags có cờ lạ');
    }
  }
  if (doc.calibration != null && !isPlainObject(doc.calibration)) {
    errors.push('calibration phải object');
  }
  if (typeof doc.clientTimestampMs !== 'number' || !Number.isFinite(doc.clientTimestampMs)
    || doc.clientTimestampMs <= 0) {
    errors.push('clientTimestampMs không hợp lệ');
  }
  if (!isTimestampLike(doc.timestamp)) errors.push('timestamp thiếu');
  if (doc.createdAt != null && !isTimestampLike(doc.createdAt)) errors.push('createdAt không hợp lệ');
  pushPhiErrors(doc, errors);
  let size = 0;
  try { size = byteLength(JSON.stringify(doc)); } catch (e) { size = Infinity; }
  if (size > HOME_LOG_MAX_BYTES) errors.push(`Log vượt quá ${HOME_LOG_MAX_BYTES} byte`);
  return { ok: errors.length === 0, errors };
}

/** Validate log kèm giới hạn "log quá cũ / ở tương lai" tùy chọn. */
export function isLogTimestampAcceptable(clientTimestampMs, now = Date.now(), maxSkewMs = 5 * 60 * 1000) {
  const ts = Number(clientTimestampMs);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  if (ts > now + maxSkewMs) return false;
  return true;
}
