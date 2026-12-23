#!/usr/bin/env node
/**
 * tests/test-consent-gates.js — Đợt 2 Multi-Tenant.
 * Kiểm chứng:
 *  - 2 đồng ý mặc định false, độc lập nhau, validate schema, lịch sử cập nhật.
 *  - Mặc định theo phòng khám tách biệt; khách luôn false; cloud cần clinicId.
 *  - Tắt cloudEmr → 0 request Firestore; bật cloudEmr + tắt researchDeid giữ đúng cờ.
 *  - Chế độ Khách → 0 ghi Firestore, 0 item Outbox, phiên thử tạm.
 *  - emr_record_builder chặn B7 sync khi khách/tắt cloudEmr.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function createStorageMock() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    _dump() { return Object.fromEntries(map.entries()); },
  };
}

const localStorageMock = createStorageMock();
const sessionStorageMock = createStorageMock();
const rootWindow = { localStorage: localStorageMock, sessionStorage: sessionStorageMock };
global.window = rootWindow;

const ConsentManager = require('../js/consent_manager.js');

let passed = 0;
let total = 0;
async function ok(name, fn) {
  total += 1;
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

function makeFlowSandbox(opts) {
  const o = opts || {};
  const elements = Object.assign({
    'patient-name': { value: 'Nguyễn Văn A', disabled: false },
    'input_phone': { value: '0901234567' },
    'patient-yob': { value: '1990', disabled: false },
    'input_protocol': { value: 'exam' },
    'anonymous-check': { checked: false },
    'consent-cloud-emr': { checked: !!o.cloudEmr, disabled: false },
    'consent-research-deid': { checked: !!o.researchDeid, disabled: false },
    'start-exam-form': { resetCalls: 0, reset() { this.resetCalls += 1; } },
    'exam-status-container': { style: {} },
  }, o.elements || {});
  const modal = { style: { display: 'none' }, querySelector: () => null };
  const calls = { db: [], queue: [] };
  const storage = createStorageMock();
  const session = createStorageMock();
  const tenantStore = new Map();
  let activeClinicId = o.clinicId || null;
  const tenantMode = o.mode || (activeClinicId ? 'clinic' : 'guest');

  const windowObj = {
    TenantAuth: o.noTenant ? undefined : {
      getActiveClinicId: () => activeClinicId,
      isClinicMode: () => tenantMode === 'clinic' && !!activeClinicId,
      getMode: () => tenantMode,
    },
    TenantStorage: {
      getItem(k) { return tenantStore.has(activeClinicId + ':' + k) ? tenantStore.get(activeClinicId + ':' + k) : null; },
      setItem(k, v) { tenantStore.set(activeClinicId + ':' + k, String(v)); return true; },
      removeItem(k) { tenantStore.delete(activeClinicId + ':' + k); return true; },
      getGuestTrial(k) { return session.getItem('vt.guest.trial.v1.' + k); },
      setGuestTrial(k, v) { session.setItem('vt.guest.trial.v1.' + k, String(v)); return true; },
    },
    SettingsStore: {
      set: (k, v) => { storage.setItem(k, v); return true; },
      get: (k) => storage.getItem(k),
      remove: (k) => storage.removeItem(k),
    },
    NetworkMonitor: { isOnline: () => true },
    __currentExam: null,
    __pendingFirestoreWrites: 0,
  };
  const fakeDb = {
    collection: (name) => {
      calls.db.push({ op: 'collection', name });
      return {
        doc: (pid) => ({
          get: () => {
            calls.db.push({ op: 'get', pid });
            return Promise.resolve({ exists: false });
          },
          set: (payload) => {
            calls.db.push({ op: 'set', pid, payload });
            return Promise.resolve();
          },
        }),
      };
    },
  };
  const queueSpy = {
    enqueuePatient: (pid, profile) => { calls.queue.push({ kind: 'patient', pid, profile }); return Promise.resolve(null); },
    enqueueSession: (pid, rec, meta) => { calls.queue.push({ kind: 'session', pid, rec, meta }); return Promise.resolve(null); },
    flush: () => Promise.resolve(),
    getCachedStats: () => ({ pendingCount: 0, failedCount: 0 }),
  };
  const sandbox = {
    window: windowObj,
    document: {
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      dispatchEvent: () => true,
      documentElement: {},
      fullscreenElement: null,
    },
    localStorage: storage,
    sessionStorage: session,
    navigator: { onLine: true },
    db: fakeDb,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    alert: () => {},
    confirm: () => true,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
  };
  windowObj.OfflineSyncQueue = queueSpy;
  windowObj.showGlobalDialog = (message, opts2) => { windowObj.lastDialog = { message, opts: opts2 }; return {}; };
  windowObj.showGlobalToast = (m) => { windowObj.lastToast = String(m); };
  windowObj.showGlobalConfirm = (msg, opts2) => { windowObj.lastConfirm = opts2; return {}; };

  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/exam_session_flow.js'), 'utf8'), sandbox, {
    filename: 'js/exam_session_flow.js',
  });
  const flow = windowObj.ExamSessionFlow;
  flow.create({
    showModal: (m) => { if (m) m.style.display = 'flex'; },
    hideModal: (m) => { if (m) m.style.display = 'none'; },
    showToast: () => {},
    saveToHistory: () => true,
    updateComboBanner: () => {},
    compactHistory: () => {},
    vacuumSessions: () => 0,
    getStartExamBtn: () => null,
    getExamStatusText: () => null,
    getStartExamModal: () => modal,
  });
  return { sandbox, windowObj, flow, elements, calls, storage, session, tenantStore, modal };
}

function makeEmrBuilderSandbox(opts) {
  const o = opts || {};
  const windowObj = {
    TenantAuth: {
      getActiveClinicId: () => o.clinicId || null,
      isClinicMode: () => !!o.clinicId,
      getMode: () => (o.clinicId ? 'clinic' : 'guest'),
    },
    TenantStorage: {
      getItem: () => null,
      setItem: () => true,
      getGuestTrial: () => null,
      setGuestTrial: () => true,
    },
    __currentExam: o.exam || null,
    NetworkMonitor: { isOnline: () => true },
  };
  const calls = [];
  windowObj.OfflineSyncQueue = {
    enqueueSession: (pid, rec, meta) => { calls.push({ pid, rec, meta }); return Promise.resolve(null); },
    flush: () => Promise.resolve(),
  };
  const sandbox = {
    window: windowObj,
    localStorage: createStorageMock(),
    sessionStorage: createStorageMock(),
    navigator: { onLine: true },
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/emr_record_builder.js'), 'utf8'), sandbox, {
    filename: 'js/emr_record_builder.js',
  });
  windowObj.EmrRecordBuilder.create({ persistEmrPayload: () => true, isWanOnline: () => true });
  return { windowObj, calls };
}

(async () => {
  // ---------- 1) ConsentManager ----------
  await ok('ConsentManager: 2 đồng ý mặc định TẮT, schema hợp lệ', () => {
    const d = ConsentManager.defaultConsents();
    assert.strictEqual(d.cloudEmr, false);
    assert.strictEqual(d.researchDeid, false);
    assert.strictEqual(d.cloudEmrAt, null);
    assert.strictEqual(d.researchDeidAt, null);
    assert.strictEqual(d.version, '1.0');
    const v = ConsentManager.validateConsents(d);
    assert.strictEqual(v.valid, true, JSON.stringify(v.errors));
    assert.strictEqual(ConsentManager.normalizeConsents({}).cloudEmr, false);
    assert.strictEqual(ConsentManager.normalizeConsents(null).researchDeid, false);
  });

  await ok('ConsentManager: validate từ chối thiếu cờ/version/thiếu mốc thời gian khi bật', () => {
    assert.strictEqual(ConsentManager.validateConsents(null).valid, false);
    assert.strictEqual(ConsentManager.validateConsents({ cloudEmr: true, researchDeid: false, version: '1.0' }).valid, false);
    assert.strictEqual(ConsentManager.validateConsents({ cloudEmr: 'true', researchDeid: false, version: '1.0' }).valid, false);
    assert.strictEqual(ConsentManager.validateConsents({ cloudEmr: false, researchDeid: false }).valid, false);
    assert.strictEqual(ConsentManager.validateConsents({
      cloudEmr: true, cloudEmrAt: 1000, researchDeid: false, researchDeidAt: null, version: '1.0',
    }).valid, true);
  });

  await ok('ConsentManager: 2 cờ độc lập; bật cloudEmr không bật researchDeid và ngược lại', () => {
    let c = ConsentManager.updateConsent(ConsentManager.defaultConsents(), 'cloudEmr', true, { now: 1000, clinicId: 'cln_a' });
    assert.strictEqual(c.cloudEmr, true);
    assert.strictEqual(c.cloudEmrAt, 1000);
    assert.strictEqual(c.researchDeid, false);
    assert.strictEqual(c.researchDeidAt, null);
    c = ConsentManager.updateConsent(c, 'researchDeid', true, { now: 2000, clinicId: 'cln_a' });
    assert.strictEqual(c.cloudEmr, true);
    assert.strictEqual(c.researchDeid, true);
    assert.strictEqual(c.researchDeidAt, 2000);
    const hist = ConsentManager.getHistory('cln_a');
    assert.strictEqual(hist.length, 2);
    assert.strictEqual(hist[0].changes.cloudEmr.to, true);
    assert.strictEqual(hist[1].changes.researchDeid.to, true);
    assert.strictEqual(hist[0].clinicId, 'cln_a');
  });

  await ok('ConsentManager: mặc định theo phòng khám mặc định TẮT, tách A/B, khách luôn TẮT', () => {
    localStorageMock.clear();
    assert.strictEqual(ConsentManager.getClinicDefaults('cln_a').cloudEmr, false);
    const setA = ConsentManager.setClinicDefaults('cln_a', { cloudEmr: true, researchDeid: false }, { now: 3000 });
    assert.strictEqual(setA.ok, true);
    assert.strictEqual(ConsentManager.getClinicDefaults('cln_a').cloudEmr, true);
    assert.strictEqual(ConsentManager.getClinicDefaults('cln_b').cloudEmr, false, 'clinic B không được hưởng mặc định A');
    const patient = ConsentManager.resolveForPatient('cln_a', { researchDeid: true }, { now: 4000 });
    assert.strictEqual(patient.cloudEmr, true);
    assert.strictEqual(patient.researchDeid, true);
    const overrideOff = ConsentManager.resolveForPatient('cln_a', { cloudEmr: false }, { now: 5000 });
    assert.strictEqual(overrideOff.cloudEmr, false);
    assert.strictEqual(overrideOff.researchDeid, false);
    const guest = ConsentManager.resolveForPatient(null, { cloudEmr: true, researchDeid: true }, { now: 6000 });
    assert.strictEqual(guest.cloudEmr, false);
    assert.strictEqual(guest.researchDeid, false);
    assert.strictEqual(ConsentManager.setClinicDefaults(null, { cloudEmr: true }).ok, false);
  });

  await ok('ConsentManager: canSyncCloudEmr cần clinicId hợp lệ + cloudEmr true', () => {
    assert.strictEqual(ConsentManager.canSyncCloudEmr({ cloudEmr: true }, 'cln_a'), true);
    assert.strictEqual(ConsentManager.canSyncCloudEmr({ cloudEmr: true }, null), false);
    assert.strictEqual(ConsentManager.canSyncCloudEmr({ cloudEmr: false }, 'cln_a'), false);
    assert.strictEqual(ConsentManager.canSyncCloudEmr({ cloudEmr: true }, 'Bad ID'), false);
    const built = ConsentManager.buildFirestoreConsents({
      cloudEmr: true, cloudEmrAt: 10, researchDeid: false, researchDeidAt: null, version: '1.0',
    });
    assert.deepStrictEqual(built, {
      cloudEmr: true, cloudEmrAt: 10, researchDeid: false, researchDeidAt: null, version: '1.0',
    });
  });

  // ---------- 2) Flow gates ----------
  await ok('Flow Khách: mở phiên thử tạm ẩn danh — 0 Firestore, 0 Outbox, 0 localStorage EMR', async () => {
    const env = makeFlowSandbox({ mode: 'guest', cloudEmr: true, researchDeid: true });
    await env.flow.handleSessionStart({ preventDefault() {} });
    assert.ok(env.windowObj.__currentExam, 'phải mở phiên thử');
    assert.strictEqual(env.windowObj.__currentExam.isGuestTrial, true);
    assert.ok(/^guest_trial_/.test(env.windowObj.__currentExam.patientId));
    assert.strictEqual(env.calls.db.length, 0, 'khách không được gọi Firestore');
    assert.strictEqual(env.calls.queue.length, 0, 'khách không được xếp Outbox');
    assert.strictEqual(env.storage.getItem('emr_patient_sessions'), null);
    assert.strictEqual(env.storage.getItem('vision_therapy_active_session'), null);
    assert.strictEqual(env.session.getItem('vt.guest.trial.v1.vision_therapy_active_session') !== null, true,
      'phiên thử tạm lưu trong sessionStorage');
  });

  await ok('Flow phòng khám tắt cloudEmr: chỉ lưu cục bộ, 0 Firestore, 0 Outbox', async () => {
    const env = makeFlowSandbox({ mode: 'clinic', clinicId: 'cln_a', cloudEmr: false, researchDeid: true });
    await env.flow.handleSessionStart({ preventDefault() {} });
    assert.ok(env.windowObj.__currentExam);
    assert.ok(/^cln_a__0901234567_/.test(env.windowObj.__currentExam.patientId));
    assert.strictEqual(env.windowObj.__currentExam.consents.cloudEmr, false);
    assert.strictEqual(env.calls.db.length, 0, 'tắt cloudEmr phải 0 request Firestore');
    assert.strictEqual(env.calls.queue.length, 0, 'tắt cloudEmr phải 0 item Outbox');
    assert.ok(env.tenantStore.has('cln_a:vision_therapy_active_session'), 'phiên lưu namespace clinicId');
    assert.strictEqual(env.storage.getItem('vision_therapy_active_session'), null, 'không ghi khóa legacy');
  });

  await ok('Flow phòng khám bật cloudEmr + tắt researchDeid: payload đúng clinicId/consents, researchDeid=false', async () => {
    const env = makeFlowSandbox({ mode: 'clinic', clinicId: 'cln_a', cloudEmr: true, researchDeid: false });
    await env.flow.handleSessionStart({ preventDefault() {} });
    assert.ok(env.windowObj.lastConfirm, 'phải hỏi xác nhận tạo hồ sơ mới');
    await env.windowObj.lastConfirm.onConfirm();
    const setCall = env.calls.db.find((c) => c.op === 'set');
    assert.ok(setCall, 'phải ghi hồ sơ lên Firestore khi bật cloudEmr');
    assert.ok(/^cln_a__0901234567_/.test(setCall.pid));
    assert.strictEqual(setCall.payload.clinicId, 'cln_a');
    assert.strictEqual(setCall.payload.consents.cloudEmr, true);
    assert.strictEqual(setCall.payload.consents.researchDeid, false);
    assert.strictEqual(setCall.payload.consents.version, '1.0');
  });

  // ---------- 3) emr_record_builder B7 guard ----------
  await ok('EmrRecordBuilder B7: khách hoặc tắt cloudEmr không enqueue Sessions', () => {
    const guestEnv = makeEmrBuilderSandbox({
      clinicId: null,
      exam: { patientId: 'guest_trial_1', consents: { cloudEmr: true, researchDeid: false } },
    });
    const r1 = guestEnv.windowObj.EmrRecordBuilder.syncDiagnosticResult({
      testId: 'maddox-grid', timestamp: 1000, clinical_metrics: { x: 1 },
    });
    assert.strictEqual(r1, false);
    assert.strictEqual(guestEnv.calls.length, 0);

    const offEnv = makeEmrBuilderSandbox({
      clinicId: 'cln_a',
      exam: { patientId: 'cln_a__p1', clinicId: 'cln_a', consents: { cloudEmr: false, researchDeid: false } },
    });
    const r2 = offEnv.windowObj.EmrRecordBuilder.syncDiagnosticResult({
      testId: 'maddox-grid', timestamp: 1001, clinical_metrics: { x: 2 },
    });
    assert.strictEqual(r2, false);
    assert.strictEqual(offEnv.calls.length, 0);

    const onEnv = makeEmrBuilderSandbox({
      clinicId: 'cln_a',
      exam: {
        patientId: 'cln_a__p1',
        clinicId: 'cln_a',
        consents: { cloudEmr: true, researchDeid: false, version: '1.0' },
      },
    });
    const r3 = onEnv.windowObj.EmrRecordBuilder.syncDiagnosticResult({
      testId: 'maddox-grid', timestamp: 1002, clinical_metrics: { x: 3 },
    });
    assert.strictEqual(r3, true);
    assert.strictEqual(onEnv.calls.length, 1);
    assert.strictEqual(onEnv.calls[0].meta.clinicId, 'cln_a');
    assert.strictEqual(onEnv.calls[0].meta.consents.researchDeid, false);
  });

  await ok('index.html nạp consent_manager.js trước offline_sync_queue/exam_session_manager', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const iConsent = html.indexOf('src="js/consent_manager.js"');
    const iOffline = html.indexOf('src="js/offline_sync_queue.js"');
    const iMgr = html.indexOf('src="js/exam_session_manager.js"');
    assert.ok(iConsent > 0 && iConsent < iOffline && iConsent < iMgr);
  });

  console.log(`\n${passed}/${total} PASS`);
  process.exitCode = process.exitCode || 0;
})();
