/**
 * home_plan_store.js — Kho cục bộ máy phòng khám cho G3 (Tập tại nhà).
 *
 * Tuyệt đối KHÔNG dùng cookie / SettingsStore (CONFIG_KEYS): khóa phòng khám và
 * danh mục đơn chỉ nằm trong localStorage của máy phòng khám:
 *  - vt.home.clinic.key.v1   : clinicMasterKey (24 ký tự Base32)
 *  - vt.home.clinic.plans.v1 : danh mục đơn (planId ↔ patientId + alias + secret)
 *
 * Hỗ trợ Xuất / Nhập JSON sao lưu khóa phòng khám (ADR-4) kèm cảnh báo bảo mật.
 */

import {
  PLAN_ID_RE,
  SECRET_RE,
  HEX32_RE,
  generatePlanId,
  generatePatientSecret,
  generateClinicMasterKey,
  deriveAccessId,
  deriveClinicProof,
  toMillis,
} from './home_therapy_protocol.js';

export const CLINIC_KEY_STORAGE_KEY = 'vt.home.clinic.key.v1';
export const CLINIC_PLANS_STORAGE_KEY = 'vt.home.clinic.plans.v1';
export const BACKUP_VERSION = 1;
export const BACKUP_WARNING = 'TỆP NÀY CHỨA KHÓA QUẢN TRỊ VÀ LINK TẬP TẠI NHÀ — '
  + 'KHÔNG chia sẻ, không gửi qua chat/email công khai. Chỉ dùng để khôi phục khi đổi máy phòng khám.';

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (e) { /* Safari private mode / Node */ }
  return null;
}

function isValidPlanRecord(rec) {
  return !!(rec && typeof rec === 'object'
    && typeof rec.planId === 'string' && PLAN_ID_RE.test(rec.planId)
    && typeof rec.patientSecret === 'string' && SECRET_RE.test(rec.patientSecret)
    && typeof rec.activeAccessId === 'string' && HEX32_RE.test(rec.activeAccessId)
    && Number.isInteger(rec.keyVersion) && rec.keyVersion >= 1
    && typeof rec.revoked === 'boolean'
    && typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
    && typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt));
}

/** Tạo bản ghi đơn mới cho bệnh nhân đang khám (dữ liệu cục bộ phòng khám). */
export function createPlanRecord({
  patientId = '',
  displayAlias = '',
  planId = generatePlanId(),
  patientSecret = generatePatientSecret(),
  now = Date.now(),
  expiresAt = now + 90 * 24 * 60 * 60 * 1000,
} = {}) {
  const activeAccessId = deriveAccessId(planId, patientSecret);
  return {
    planId,
    patientSecret,
    patientId: String(patientId || ''),
    displayAlias: String(displayAlias || ''),
    activeAccessId,
    accessIds: [activeAccessId],
    keyVersion: 1,
    revoked: false,
    createdAt: now,
    updatedAt: now,
    expiresAt: toMillis(expiresAt) || expiresAt,
  };
}

export class HomePlanStore {
  /**
   * @param {Storage|null} [storage] mặc định globalThis.localStorage
   */
  constructor(storage) {
    this._useTenantScope = storage === undefined;
    this._storage = storage !== undefined ? storage : defaultStorage();
    this._mem = new Map();
  }

  /**
   * [MULTI-TENANT Đợt 3] Danh mục đơn lưu đúng namespace clinicId
   * (`vt.home.<clinicId>.plans.v1`) khi chạy trong app có TenantAuth.
   * Khách: chỉ giữ RAM (không lưu lâu dài). Không có TenantAuth (unit test
   * legacy / storage inject) giữ hành vi cũ.
   */
  _tenantScope(fnName, key, raw) {
    if (!this._useTenantScope || key !== CLINIC_PLANS_STORAGE_KEY) return { handled: false };
    try {
      const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
      const hasTenant = !!(ta && (
        typeof ta.getActiveClinicId === 'function' ||
        typeof ta.isClinicMode === 'function'
      ));
      if (!hasTenant) return { handled: false };
      const isClinic = (typeof ta.isClinicMode === 'function')
        ? !!ta.isClinicMode()
        : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
      if (!isClinic) return { handled: true, value: null };
      const ts = (typeof window !== 'undefined') ? window.TenantStorage : null;
      if (!ts || typeof ts.getItem !== 'function' || typeof ts.setItem !== 'function') {
        return { handled: true, value: null };
      }
      if (fnName === 'get') return { handled: true, value: ts.getItem(key) };
      if (fnName === 'set') {
        ts.setItem(key, raw);
        return { handled: true, value: null };
      }
      if (fnName === 'remove') {
        if (typeof ts.removeItem === 'function') ts.removeItem(key);
        return { handled: true, value: null };
      }
    } catch (e) { /* rơi về storage thường */ }
    return { handled: false };
  }

  _get(key) {
    const scoped = this._tenantScope('get', key);
    if (scoped.handled) return scoped.value;
    try {
      if (this._storage && typeof this._storage.getItem === 'function') {
        return this._storage.getItem(key);
      }
    } catch (e) { /* storage bị chặn */ }
    return this._mem.has(key) ? this._mem.get(key) : null;
  }

  _set(key, raw) {
    this._mem.set(key, raw);
    const scoped = this._tenantScope('set', key, raw);
    if (scoped.handled) return;
    try {
      if (this._storage && typeof this._storage.setItem === 'function') {
        this._storage.setItem(key, raw);
      }
    } catch (e) { /* best-effort: giữ bản trong RAM */ }
  }

  // ---- clinicMasterKey ----
  readClinicKey() {
    const raw = this._get(CLINIC_KEY_STORAGE_KEY);
    if (!raw || !SECRET_RE.test(raw)) return null;
    return raw;
  }

  /** Sinh 1 lần duy nhất nếu chưa có; các lần sau giữ nguyên khóa. */
  ensureClinicKey() {
    const existing = this.readClinicKey();
    if (existing) return existing;
    const key = generateClinicMasterKey();
    this._set(CLINIC_KEY_STORAGE_KEY, key);
    return key;
  }

  writeClinicKey(key) {
    if (typeof key !== 'string' || !SECRET_RE.test(key)) {
      throw new Error('clinicMasterKey không hợp lệ');
    }
    this._set(CLINIC_KEY_STORAGE_KEY, key);
    return key;
  }

  deriveProof(planId, masterKey) {
    const key = masterKey || this.ensureClinicKey();
    return deriveClinicProof(planId, key);
  }

  // ---- danh mục đơn ----
  listPlans() {
    const raw = this._get(CLINIC_PLANS_STORAGE_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isValidPlanRecord).map((rec) => ({
        ...rec,
        accessIds: Array.isArray(rec.accessIds) && rec.accessIds.length
          ? rec.accessIds.filter((id) => HEX32_RE.test(id))
          : [rec.activeAccessId],
      }));
    } catch (e) {
      return [];
    }
  }

  writePlans(plans) {
    if (!Array.isArray(plans)) throw new Error('Danh sách đơn không hợp lệ');
    const clean = plans.filter(isValidPlanRecord);
    this._set(CLINIC_PLANS_STORAGE_KEY, JSON.stringify(clean));
    return this.listPlans();
  }

  getPlan(planId) {
    return this.listPlans().find((p) => p.planId === planId) || null;
  }

  getPlanByPatientId(patientId) {
    return this.listPlans().find((p) => p.patientId === patientId) || null;
  }

  findPlanByAccessId(accessId) {
    return this.listPlans().find((p) => p.activeAccessId === accessId
      || (Array.isArray(p.accessIds) && p.accessIds.includes(accessId))) || null;
  }

  /** Thêm hoặc cập nhật đơn theo planId. */
  upsertPlan(record) {
    if (!isValidPlanRecord(record)) throw new Error('Bản ghi đơn không hợp lệ');
    const plans = this.listPlans();
    const idx = plans.findIndex((p) => p.planId === record.planId);
    const normalized = { ...record };
    normalized.accessIds = Array.from(new Set([
      ...(Array.isArray(record.accessIds) ? record.accessIds : []),
      record.activeAccessId,
    ])).filter((id) => HEX32_RE.test(id));
    if (idx >= 0) plans[idx] = normalized;
    else plans.push(normalized);
    this.writePlans(plans);
    return { ...normalized };
  }

  /** Tạo + lưu đơn mới cho bệnh nhân (ghi đè đơn cũ của cùng bệnh nhân nếu có). */
  createForPatient(opts = {}) {
    const rec = createPlanRecord(opts);
    return this.upsertPlan(rec);
  }

  setRevoked(planId, revoked = true, now = Date.now()) {
    const rec = this.getPlan(planId);
    if (!rec) throw new Error('Không tìm thấy đơn');
    rec.revoked = !!revoked;
    rec.updatedAt = now;
    return this.upsertPlan(rec);
  }

  /**
   * Xoay khóa: sinh patientSecret mới → accessId mới, keyVersion += 1.
   * Giữ lịch sử accessIds cũ cho phòng khám đọc log cũ.
   */
  rotateSecret(planId, now = Date.now()) {
    const rec = this.getPlan(planId);
    if (!rec) throw new Error('Không tìm thấy đơn');
    const patientSecret = generatePatientSecret();
    const newAccessId = deriveAccessId(rec.planId, patientSecret);
    rec.patientSecret = patientSecret;
    rec.activeAccessId = newAccessId;
    rec.accessIds = Array.from(new Set([...(rec.accessIds || []), newAccessId]));
    rec.keyVersion = Number(rec.keyVersion || 1) + 1;
    rec.revoked = false;
    rec.updatedAt = now;
    return this.upsertPlan(rec);
  }

  // ---- Xuất / Nhập JSON sao lưu (ADR-4) ----
  exportBackup(now = Date.now()) {
    const clinicMasterKey = this.ensureClinicKey();
    return {
      app: 'vision-therapy-webapp/home',
      version: BACKUP_VERSION,
      exportedAt: now,
      warning: BACKUP_WARNING,
      clinicMasterKey,
      plans: this.listPlans(),
    };
  }

  /**
   * Nhập JSON sao lưu (object hoặc chuỗi JSON).
   * Gộp theo planId (bản nhập thắng); kiểm tra format trước khi ghi.
   */
  importBackup(input) {
    let payload = input;
    if (typeof input === 'string') {
      try { payload = JSON.parse(input); } catch (e) {
        throw new Error('JSON sao lưu không hợp lệ');
      }
    }
    if (!payload || typeof payload !== 'object') throw new Error('Dữ liệu sao lưu không hợp lệ');
    if (payload.version !== BACKUP_VERSION) throw new Error('Phiên bản sao lưu không hỗ trợ');
    if (typeof payload.clinicMasterKey !== 'string' || !SECRET_RE.test(payload.clinicMasterKey)) {
      throw new Error('clinicMasterKey trong sao lưu không hợp lệ');
    }
    if (!Array.isArray(payload.plans)) throw new Error('Danh mục đơn trong sao lưu không hợp lệ');
    const imported = payload.plans.map((rec) => {
      if (!isValidPlanRecord(rec)) throw new Error('Có bản ghi đơn không hợp lệ trong sao lưu');
      return { ...rec };
    });
    this.writeClinicKey(payload.clinicMasterKey);
    const merged = this.listPlans();
    imported.forEach((rec) => {
      const idx = merged.findIndex((p) => p.planId === rec.planId);
      if (idx >= 0) merged[idx] = rec;
      else merged.push(rec);
    });
    this.writePlans(merged);
    return {
      clinicKeyImported: true,
      importedPlans: imported.length,
      totalPlans: merged.length,
    };
  }
}

let singleton = null;
export function getHomePlanStore() {
  if (!singleton) singleton = new HomePlanStore();
  return singleton;
}

export default HomePlanStore;
