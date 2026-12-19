/**
 * remote_kiosk_store.js — Lưu trữ định danh Kiosk Remote v3 (localStorage thuần).
 *
 * Tuyệt đối KHÔNG dùng cookie / SettingsStore (CONFIG_KEYS) vì SettingsStore
 * sao bồi sang document.cookie và cookie bị gửi qua HTTP header.
 * Khóa lưu: localStorage['vt.remote.kiosk.v3'].
 */

import {
  generateKioskId, generateHostMasterKey, generateKioskSecret,
} from './remote_protocol.js';

export const KIOSK_STORAGE_KEY = 'vt.remote.kiosk.v3';
export const PHONE_CRED_STORAGE_KEY = 'vt.remote.phone.cred.v3';

const KIOSK_ID_RE = /^[A-Z2-9]{10}$/;
const SECRET_RE = /^[A-Z2-9]{24}$/;

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (e) { /* Safari private mode / Node */ }
  return null;
}

function isValidRecord(rec) {
  return !!(rec && typeof rec === 'object'
    && typeof rec.kioskId === 'string' && KIOSK_ID_RE.test(rec.kioskId)
    && typeof rec.hostMasterKey === 'string' && SECRET_RE.test(rec.hostMasterKey)
    && typeof rec.pairSecret === 'string' && SECRET_RE.test(rec.pairSecret)
    && Number.isInteger(rec.keyVersion) && rec.keyVersion >= 1
    && typeof rec.revoked === 'boolean'
    && typeof rec.enabled === 'boolean'
    && typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
    && typeof rec.rotatedAt === 'number' && Number.isFinite(rec.rotatedAt));
}

export function createKioskRecord(now = Date.now()) {
  return {
    kioskId: generateKioskId(),
    hostMasterKey: generateHostMasterKey(),
    pairSecret: generateKioskSecret(),
    keyVersion: 1,
    revoked: false,
    enabled: true,
    createdAt: now,
    rotatedAt: now,
  };
}

export class KioskStore {
  /**
   * @param {Storage|null} [storage] mặc định globalThis.localStorage
   */
  constructor(storage) {
    this._storage = storage !== undefined ? storage : defaultStorage();
    this._memoryRaw = null;
  }

  _getRaw() {
    try {
      if (this._storage && typeof this._storage.getItem === 'function') {
        return this._storage.getItem(KIOSK_STORAGE_KEY);
      }
    } catch (e) { /* storage bị chặn */ }
    return this._memoryRaw;
  }

  _setRaw(raw) {
    this._memoryRaw = raw;
    try {
      if (this._storage && typeof this._storage.setItem === 'function') {
        this._storage.setItem(KIOSK_STORAGE_KEY, raw);
      }
    } catch (e) { /* best-effort: giữ bản trong RAM */ }
  }

  /** Đọc bản ghi hợp lệ; chưa có/hỏng → null (không tự ghi). */
  read() {
    const raw = this._getRaw();
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw);
      return isValidRecord(rec) ? rec : null;
    } catch (e) {
      return null;
    }
  }

  write(record) {
    if (!isValidRecord(record)) throw new Error('Kiosk record không hợp lệ');
    this._setRaw(JSON.stringify(record));
    return { ...record };
  }

  /** Sinh 1 lần duy nhất nếu chưa có; các lần sau giữ nguyên định danh. */
  ensure(now = Date.now()) {
    const existing = this.read();
    if (existing) return existing;
    const created = createKioskRecord(now);
    this.write(created);
    return { ...created };
  }

  setRevoked(revoked) {
    const rec = this.ensure();
    rec.revoked = !!revoked;
    return this.write(rec);
  }

  setEnabled(enabled) {
    const rec = this.ensure();
    rec.enabled = !!enabled;
    return this.write(rec);
  }

  /** Đổi pairSecret: channelId đổi, keyVersion tăng, kênh mới active trở lại. */
  rotateSecret(pairSecret) {
    const rec = this.ensure();
    rec.pairSecret = pairSecret || generateKioskSecret();
    rec.keyVersion = Number(rec.keyVersion || 1) + 1;
    rec.rotatedAt = Date.now();
    rec.revoked = false;
    return this.write(rec);
  }
}

let singleton = null;
export function getKioskStore() {
  if (!singleton) singleton = new KioskStore();
  return singleton;
}

export default KioskStore;
