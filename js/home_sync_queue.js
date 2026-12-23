/**
 * home_sync_queue.js — IndexedDB Outbox riêng cho cổng Tập tại nhà (G3 Đợt 2).
 *
 * SPEC G3 ADR-5:
 *  - DB riêng `vt_home_sync_db_v1`, KHÔNG đụng `js/offline_sync_queue.js`.
 *  - Log append-only dưới `HomePlans/{planId}/access/{accessId}/logs/{logId}`
 *    với `logId` tất định (chống trùng khi retry / reload).
 *  - `timestamp = Timestamp.fromMillis(clientTimestampMs)` (hoặc transport.toTimestamp).
 *  - Đảm bảo anonymous auth trước khi xả; tự xả khi online.
 *  - Chỉ xóa khỏi IDB sau khi Firestore xác nhận ghi thành công, hoặc khi gặp
 *    `permission-denied` nhưng `snap.exists` xác nhận log đã có trên server.
 *  - Trạng thái "Chờ đồng bộ: N" qua onStatusChange / CustomEvent.
 */

import {
  sanitizeHomePayload,
  validateLogDoc,
  HOME_LOG_MAX_BYTES,
  HEX32_RE,
  PLAN_ID_RE,
  LOG_ID_RE,
} from './home_therapy_protocol.js';
import { getHomeFirestoreClient, logPath } from './home_firestore_client.js';

export const HOME_SYNC_DB_NAME = 'vt_home_sync_db_v1';
export const HOME_SYNC_DB_VERSION = 1;
export const HOME_SYNC_STORE = 'outbox';
export const HOME_SYNC_EVENT = 'home-sync-queue-change';

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (e) { /* ignore */ }
  return null;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    if (!req) { resolve(undefined); return; }
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function openIndexedDb(factory, dbName, storeName, version) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = factory.open(dbName, version);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: 'logId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không mở được IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB bị khóa bởi tab khác'));
  });
}

function errorCode(err) {
  if (!err) return '';
  const direct = err.code || '';
  const cause = err.cause && err.cause.code ? err.cause.code : '';
  return String(direct || cause || '');
}

export function isPermissionDeniedError(err) {
  const code = errorCode(err).toLowerCase();
  if (code.includes('permission-denied') || code.includes('permission_denied')) return true;
  if (code.includes('not-found') || code.includes('not_found')) return true;
  const msg = String((err && err.message) || '').toLowerCase();
  return msg.includes('permission denied') || msg.includes('permission-denied');
}

export function formatSyncStatus(pendingCount) {
  const n = Math.max(0, Number(pendingCount) || 0);
  return `Chờ đồng bộ: ${n}`;
}

/** Chuẩn hóa log trước khi xếp hàng (thuần plain JSON, timestamp số). */
function prepareLogForQueue(planId, accessId, rawLog, now) {
  if (!PLAN_ID_RE.test(String(planId || ''))) throw new Error('planId không hợp lệ');
  if (!HEX32_RE.test(String(accessId || ''))) throw new Error('accessId không hợp lệ');
  if (!rawLog || typeof rawLog !== 'object') throw new Error('Log không hợp lệ');

  const clientTimestampMs = Number(rawLog.clientTimestampMs)
    || (rawLog.timestamp != null && typeof rawLog.timestamp === 'number' ? Number(rawLog.timestamp) : 0)
    || now;
  if (!Number.isFinite(clientTimestampMs) || clientTimestampMs <= 0) {
    throw new Error('clientTimestampMs không hợp lệ');
  }
  if (typeof rawLog.logId !== 'string' || !LOG_ID_RE.test(rawLog.logId)) {
    throw new Error('logId sai định dạng');
  }

  const draft = {
    ...rawLog,
    planId,
    clientTimestampMs,
    timestamp: clientTimestampMs,
    createdAt: clientTimestampMs,
  };
  delete draft.accessId;
  const clean = sanitizeHomePayload(draft, { maxBytes: HOME_LOG_MAX_BYTES });
  const check = validateLogDoc(clean, now);
  if (!check.ok) {
    const err = new Error(`Log không hợp lệ: ${check.errors.join('; ')}`);
    err.code = 'invalid_log';
    err.errors = check.errors;
    throw err;
  }
  return clean;
}

export class HomeSyncQueue {
  /**
   * @param {Object} [opts]
   * @param {string} [opts.dbName]
   * @param {string} [opts.storeName]
   * @param {IDBFactory|null} [opts.indexedDB] factory injectable (test)
   * @param {Object} [opts.client] HomeFirestoreClient injectable
   * @param {Function} [opts.getClient] () => HomeFirestoreClient
   * @param {Function} [opts.isOnline]
   * @param {Function} [opts.now]
   * @param {Function} [opts.onStatusChange]
   * @param {Storage} [opts.storage] chỉ dùng cho fallback khi không có IDB
   */
  constructor(opts = {}) {
    this.dbName = opts.dbName || HOME_SYNC_DB_NAME;
    this.storeName = opts.storeName || HOME_SYNC_STORE;
    this.version = opts.version || HOME_SYNC_DB_VERSION;
    this._factory = opts.indexedDB !== undefined
      ? opts.indexedDB
      : (typeof indexedDB !== 'undefined' ? indexedDB : null);
    this._client = opts.client || null;
    this._getClient = typeof opts.getClient === 'function' ? opts.getClient : null;
    this._isOnline = typeof opts.isOnline === 'function'
      ? opts.isOnline
      : () => !(typeof navigator !== 'undefined' && navigator.onLine === false);
    this._now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.onStatusChange = typeof opts.onStatusChange === 'function' ? opts.onStatusChange : null;
    this._fallbackStorage = opts.storage !== undefined ? opts.storage : defaultStorage();
    this._fallbackKey = `${this.dbName}.${this.storeName}.fallback`;
    this._memStore = new Map();
    this._dbPromise = null;
    this._flushing = false;
    this._flushPromise = null;
    this._pendingCount = 0;
    this._lastError = null;
    this._lastStatus = 'idle';
    this._boundOnline = () => {
      this.flush().catch(() => {});
    };
    if (opts.autoOnline !== false && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      try { window.addEventListener('online', this._boundOnline); } catch (e) { /* ignore */ }
    }
  }

  _emit(extra = {}) {
    const detail = {
      pendingCount: this._pendingCount,
      statusText: formatSyncStatus(this._pendingCount),
      flushing: this._flushing,
      lastError: this._lastError,
      status: this._lastStatus,
      ...extra,
    };
    if (typeof this.onStatusChange === 'function') {
      try { this.onStatusChange(detail); } catch (e) { /* ignore */ }
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function'
      && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent(HOME_SYNC_EVENT, { detail }));
      } catch (e) { /* ignore */ }
    }
    return detail;
  }

  _clientOrThrow() {
    if (this._client) return this._client;
    if (this._getClient) {
      const c = this._getClient();
      if (c) return c;
    }
    return getHomeFirestoreClient();
  }

  // ------------------------------------------------------------------
  //  Storage layer (IndexedDB, fallback memory + localStorage)
  // ------------------------------------------------------------------
  async _getDb() {
    if (!this._factory) return null;
    if (!this._dbPromise) {
      this._dbPromise = openIndexedDb(this._factory, this.dbName, this.storeName, this.version)
        .catch((err) => {
          this._dbPromise = null;
          throw err;
        });
    }
    return this._dbPromise;
  }

  _loadFallback() {
    if (this._memStore.size) return this._memStore;
    try {
      if (this._fallbackStorage && typeof this._fallbackStorage.getItem === 'function') {
        const raw = this._fallbackStorage.getItem(this._fallbackKey);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            arr.forEach((rec) => { if (rec && rec.logId) this._memStore.set(rec.logId, rec); });
          }
        }
      }
    } catch (e) { /* ignore */ }
    return this._memStore;
  }

  _saveFallback() {
    try {
      if (this._fallbackStorage && typeof this._fallbackStorage.setItem === 'function') {
        this._fallbackStorage.setItem(this._fallbackKey, JSON.stringify(Array.from(this._memStore.values())));
      }
    } catch (e) { /* ignore */ }
  }

  async _put(record) {
    let db = null;
    try { db = await this._getDb(); } catch (e) { db = null; }
    if (db) {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(record);
      await txDone(tx);
      return;
    }
    this._loadFallback();
    this._memStore.set(record.logId, record);
    this._saveFallback();
  }

  async _delete(logId) {
    let db = null;
    try { db = await this._getDb(); } catch (e) { db = null; }
    if (db) {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(logId);
      await txDone(tx);
      return;
    }
    this._loadFallback();
    if (this._memStore.delete(logId)) this._saveFallback();
  }

  async _getAll() {
    let db = null;
    try { db = await this._getDb(); } catch (e) { db = null; }
    if (db) {
      const tx = db.transaction(this.storeName, 'readonly');
      const rows = await reqToPromise(tx.objectStore(this.storeName).getAll());
      return Array.isArray(rows) ? rows : [];
    }
    return Array.from(this._loadFallback().values());
  }

  // ------------------------------------------------------------------
  //  API công khai
  // ------------------------------------------------------------------
  /**
   * Xếp log vào Outbox (idempotent theo logId).
   * @param {{planId:string, accessId:string, log:Object}} entry
   */
  async enqueue(entry) {
    if (!entry || typeof entry !== 'object') throw new Error('Thiếu dữ liệu log');
    const now = this._now();
    const clean = prepareLogForQueue(entry.planId, entry.accessId, entry.log, now);
    const record = {
      logId: clean.logId,
      planId: entry.planId,
      accessId: entry.accessId,
      log: clean,
      enqueuedAt: now,
      attempts: 0,
      lastError: null,
    };
    await this._put(record);
    await this.refreshStatus();
    return record;
  }

  async listPending() {
    const rows = await this._getAll();
    return rows.sort((a, b) => (Number(a.enqueuedAt) || 0) - (Number(b.enqueuedAt) || 0)
      || String(a.logId).localeCompare(String(b.logId)));
  }

  async countPending() {
    const rows = await this._getAll();
    return rows.length;
  }

  async clearAll() {
    const rows = await this._getAll();
    for (const row of rows) await this._delete(row.logId);
    await this.refreshStatus();
  }

  async refreshStatus() {
    this._pendingCount = await this.countPending();
    this._emit();
    return this._pendingCount;
  }

  async _writeRecord(client, record) {
    const now = this._now();
    const clean = sanitizeHomePayload(record.log, { maxBytes: HOME_LOG_MAX_BYTES });
    const check = validateLogDoc({ ...clean, timestamp: clean.clientTimestampMs }, now);
    if (!check.ok) {
      const err = new Error(`Log không hợp lệ: ${check.errors.join('; ')}`);
      err.code = 'invalid_log';
      err.errors = check.errors;
      throw err;
    }
    const tsMs = Number(clean.clientTimestampMs);
    let timestamp;
    try {
      if (client && typeof client._toTs === 'function') timestamp = client._toTs(tsMs);
      else if (client && client.transport && typeof client.transport.toTimestamp === 'function') {
        timestamp = client.transport.toTimestamp(tsMs);
      } else timestamp = tsMs;
    } catch (e) {
      timestamp = tsMs;
    }
    let createdAt;
    try {
      if (client && client.transport && typeof client.transport.serverTimestamp === 'function') {
        createdAt = client.transport.serverTimestamp();
      } else if (client && typeof client._toTs === 'function') {
        createdAt = client._toTs(now);
      } else {
        createdAt = tsMs;
      }
    } catch (e) {
      createdAt = tsMs;
    }
    const payload = { ...clean, timestamp, createdAt };
    const path = logPath(record.planId, record.accessId, record.logId);

    const setDoc = async () => {
      if (typeof client._call === 'function') return client._call('setDoc', path, payload);
      if (client.transport && typeof client.transport.setDoc === 'function') {
        return client.transport.setDoc(path, payload);
      }
      throw new Error('Transport thiếu setDoc');
    };

    try {
      await setDoc();
      return { written: true };
    } catch (err) {
      if (!isPermissionDeniedError(err)) throw err;
      // Bệnh nhân không còn quyền update nhưng log đã có thể đã ghi xong
      // từ lần trước (deterministic logId) → xác nhận snap.exists rồi xóa hàng đợi.
      let exists = false;
      try {
        let snap = null;
        if (typeof client._call === 'function') snap = await client._call('getDoc', path);
        else if (client.transport && typeof client.transport.getDoc === 'function') {
          snap = await client.transport.getDoc(path);
        }
        exists = !!snap;
      } catch (e) {
        exists = false;
      }
      if (exists) return { written: true, existed: true };
      throw err;
    }
  }

  /**
   * Xả toàn bộ hàng đợi lên Firestore. Không xóa log khi ghi lỗi.
   * Các lời gọi trùng lặp dùng chung một promise đang chạy.
   * @returns {Promise<{flushed:number, failed:number, remaining:number, skipped?:boolean, lastError?:*}>}
   */
  flush() {
    if (this._flushPromise) return this._flushPromise;
    this._flushPromise = this._doFlush().finally(() => {
      this._flushPromise = null;
    });
    return this._flushPromise;
  }

  async _doFlush() {
    if (!this._isOnline()) {
      this._pendingCount = await this.countPending();
      this._lastStatus = 'offline';
      this._emit();
      return { flushed: 0, failed: 0, remaining: this._pendingCount, skipped: true, offline: true, lastError: this._lastError };
    }

    this._flushing = true;
    this._lastStatus = 'flushing';
    this._lastError = null;
    this._emit();

    let flushed = 0;
    let failed = 0;
    let lastError = null;
    try {
      const client = this._clientOrThrow();
      if (typeof client.ensureAuth === 'function') await client.ensureAuth();
      const rows = await this.listPending();
      for (const rec of rows) {
        try {
          await this._writeRecord(client, rec);
          await this._delete(rec.logId);
          flushed += 1;
        } catch (err) {
          failed += 1;
          lastError = err;
          this._lastError = err;
          try {
            rec.attempts = (Number(rec.attempts) || 0) + 1;
            rec.lastError = errorCode(err) || String(err && err.message ? err.message : err);
            await this._put(rec);
          } catch (e) { /* best-effort */ }
        }
      }
      this._lastStatus = failed > 0 ? 'error' : (rows.length ? 'synced' : 'idle');
    } catch (err) {
      lastError = err;
      this._lastError = err;
      this._lastStatus = 'error';
    } finally {
      this._flushing = false;
      this._pendingCount = await this.countPending();
      this._emit({ flushed, failed, lastError });
    }
    return {
      flushed,
      failed,
      remaining: this._pendingCount,
      lastError: lastError || null,
    };
  }

  /** Gỡ listener online (dùng khi thoát trang / test). */
  destroy() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      try { window.removeEventListener('online', this._boundOnline); } catch (e) { /* ignore */ }
    }
    this.onStatusChange = null;
  }
}

export function createHomeSyncQueue(opts = {}) {
  return new HomeSyncQueue(opts);
}

export default HomeSyncQueue;
