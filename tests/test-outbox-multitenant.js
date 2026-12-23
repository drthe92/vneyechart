#!/usr/bin/env node
/**
 * tests/test-outbox-multitenant.js — Đợt 2 Multi-Tenant Outbox.
 * Kiểm chứng:
 *  - Khách / chưa có clinicId / cloudEmr !== true → 0 item vào Outbox.
 *  - Mỗi item IndexedDB + payload patient/session có clinicId + consents.
 *  - flush() chỉ xả item khớp activeClinicId, dùng __ensureClinicAuth (không anonymous).
 *  - Đổi phòng khám A → B: item A vẫn còn nguyên, không bị xả/ghi đè.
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
  };
}

/** IndexedDB tối giản trong bộ nhớ: đủ cho store outbox (put/get/getAll/delete). */
function createFakeIndexedDB() {
  const stores = new Map();
  let db = null;

  function clone(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
  }

  function makeDb() {
    if (db) return db;
    db = {
      objectStoreNames: { contains: (name) => stores.has(name) },
      createObjectStore(name) {
        const map = new Map();
        stores.set(name, map);
        return { createIndex() { /* no-op */ } };
      },
      transaction(name) {
        const map = stores.get(name) || new Map();
        const tx = { oncomplete: null, onerror: null, onabort: null };
        let pending = 0;
        let completed = false;
        const finish = () => {
          if (completed || pending > 0) return;
          completed = true;
          if (typeof tx.oncomplete === 'function') tx.oncomplete();
        };
        const makeRequest = (fn) => {
          const req = {};
          pending += 1;
          Promise.resolve()
            .then(fn)
            .then((value) => {
              req.result = value;
              if (typeof req.onsuccess === 'function') req.onsuccess();
              pending -= 1;
              finish();
            }, (err) => {
              req.error = err;
              if (typeof req.onerror === 'function') req.onerror();
              pending -= 1;
              finish();
            });
          return req;
        };
        tx.objectStore = () => ({
          put(item) {
            return makeRequest(() => {
              map.set(item.opId, clone(item));
              return item.opId;
            });
          },
          get(key) {
            return makeRequest(() => (map.has(key) ? clone(map.get(key)) : undefined));
          },
          getAll() {
            return makeRequest(() => Array.from(map.values()).map(clone));
          },
          delete(key) {
            return makeRequest(() => { map.delete(key); return undefined; });
          },
        });
        return tx;
      },
    };
    return db;
  }

  return {
    open() {
      const req = {};
      setTimeout(() => {
        req.result = makeDb();
        if (!stores.has('outbox') && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded();
        }
        if (typeof req.onsuccess === 'function') req.onsuccess();
      }, 0);
      return req;
    },
  };
}

function createQueueEnv() {
  const state = {
    activeClinicId: null,
    online: false,
    anonCalls: 0,
    clinicAuthCalls: 0,
    clinicAuthReject: false,
    calls: [],
  };
  const localStorageMock = createStorageMock();
  const windowObj = {
    addEventListener() {},
    dispatchEvent() { return true; },
    localStorage: localStorageMock,
    TenantAuth: {
      getActiveClinicId: () => state.activeClinicId,
      isClinicMode: () => !!state.activeClinicId,
    },
    NetworkMonitor: { isOnline: () => state.online },
    __ensureFirebaseAuth: () => {
      state.anonCalls += 1;
      return Promise.resolve('anon-uid');
    },
    __ensureClinicAuth: () => {
      state.clinicAuthCalls += 1;
      if (state.clinicAuthReject) {
        const err = new Error('clinic auth failed');
        err.code = 'clinic_auth_required';
        return Promise.reject(err);
      }
      if (!state.activeClinicId) {
        const err = new Error('clinic auth required');
        err.code = 'clinic_auth_required';
        return Promise.reject(err);
      }
      return Promise.resolve({ uid: 'uid-' + state.activeClinicId, clinicId: state.activeClinicId });
    },
    db: {
      collection: () => ({
        doc: (pid) => ({
          get: () => {
            state.calls.push({ op: 'patient-get', pid });
            return Promise.resolve({ exists: false });
          },
          set: (payload) => {
            state.calls.push({ op: 'patient-set', pid, payload });
            return Promise.resolve();
          },
          collection: () => ({
            doc: (docId) => ({
              get: () => {
                state.calls.push({ op: 'session-get', pid, docId });
                return Promise.resolve({ exists: false });
              },
              set: (payload) => {
                state.calls.push({ op: 'session-set', pid, docId, payload });
                return Promise.resolve();
              },
            }),
          }),
        }),
      }),
    },
  };
  const sandbox = {
    window: windowObj,
    indexedDB: createFakeIndexedDB(),
    localStorage: localStorageMock,
    navigator: { get onLine() { return state.online; } },
    document: {
      addEventListener() {},
      dispatchEvent() { return true; },
      visibilityState: 'visible',
    },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Promise,
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/offline_sync_queue.js'), 'utf8'), sandbox, {
    filename: 'js/offline_sync_queue.js',
  });
  return { state, windowObj, queue: windowObj.OfflineSyncQueue };
}

const CONSENTS_CLOUD_ON = {
  cloudEmr: true,
  cloudEmrAt: 1000,
  researchDeid: false,
  researchDeidAt: null,
  version: '1.0',
};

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

(async () => {
  const env = createQueueEnv();
  const { state, queue } = env;

  await ok('Khách/chưa đăng nhập: enqueuePatient/enqueueSession trả null, 0 item Outbox', async () => {
    state.activeClinicId = null;
    state.online = false;
    const p = await queue.enqueuePatient('cln_a__0900000001_a_1990', {
      phone: '0900000001', patientName: 'A', yob: '1990', consents: CONSENTS_CLOUD_ON,
    });
    const s = await queue.enqueueSession('cln_a__0900000001_a_1990', {
      id: 's1', timestamp: 1000, gameName: 'G', consents: CONSENTS_CLOUD_ON,
    });
    assert.strictEqual(p, null);
    assert.strictEqual(s, null);
    assert.strictEqual((await queue.getPendingItems()).length, 0);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 0);
  });

  await ok('Phòng khám A tắt cloudEmr: 0 item vào Outbox', async () => {
    state.activeClinicId = 'cln_a';
    state.online = false;
    const off = { cloudEmr: false, cloudEmrAt: null, researchDeid: true, researchDeidAt: 1001, version: '1.0' };
    const p = await queue.enqueuePatient('cln_a__0900000001_a_1990', {
      clinicId: 'cln_a', phone: '0900000001', patientName: 'A', yob: '1990', consents: off,
    });
    const s = await queue.enqueueSession('cln_a__0900000001_a_1990', {
      clinicId: 'cln_a', id: 's1', timestamp: 1000, gameName: 'G', consents: off,
    });
    assert.strictEqual(p, null);
    assert.strictEqual(s, null);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 0);
  });

  let itemPatientA;
  let itemSessionA;
  await ok('Phòng khám A bật cloudEmr: item + payload có clinicId + consents (researchDeid=false)', async () => {
    state.activeClinicId = 'cln_a';
    state.online = false;
    itemPatientA = await queue.enqueuePatient('cln_a__0900000001_a_1990', {
      clinicId: 'cln_a',
      phone: '0900000001',
      patientName: 'A',
      yob: '1990',
      consents: CONSENTS_CLOUD_ON,
    });
    itemSessionA = await queue.enqueueSession('cln_a__0900000001_a_1990', {
      id: 's1',
      timestamp: 1000,
      gameName: 'G',
      test_id: 't1',
      metrics: { customData: { score: 1 } },
    }, { clinicId: 'cln_a', consents: CONSENTS_CLOUD_ON });
    assert.ok(itemPatientA && itemSessionA);
    assert.strictEqual(itemPatientA.clinicId, 'cln_a');
    assert.strictEqual(itemPatientA.payload.clinicId, 'cln_a');
    assert.strictEqual(itemPatientA.payload.consents.cloudEmr, true);
    assert.strictEqual(itemPatientA.payload.consents.researchDeid, false);
    assert.strictEqual(itemSessionA.clinicId, 'cln_a');
    assert.strictEqual(itemSessionA.payload.clinicId, 'cln_a');
    assert.strictEqual(itemSessionA.payload.consents.cloudEmr, true);
    assert.strictEqual(itemSessionA.payload.consents.researchDeid, false);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 2);
  });

  await ok('Phòng khám B đăng nhập cùng máy: chỉ thấy item B, item A vẫn còn an toàn', async () => {
    state.activeClinicId = 'cln_b';
    state.online = false;
    const pB = await queue.enqueuePatient('cln_b__0900000002_b_1991', {
      clinicId: 'cln_b',
      phone: '0900000002',
      patientName: 'B',
      yob: '1991',
      consents: CONSENTS_CLOUD_ON,
    });
    const sB = await queue.enqueueSession('cln_b__0900000002_b_1991', {
      clinicId: 'cln_b',
      id: 's2',
      timestamp: 2000,
      gameName: 'G2',
      consents: CONSENTS_CLOUD_ON,
    });
    assert.ok(pB && sB);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 2);
    assert.strictEqual(await queue.countPendingForClinic('cln_b'), 2);
    const itemsB = await queue.getPendingItems();
    assert.strictEqual(itemsB.length, 2);
    assert.ok(itemsB.every((it) => it.clinicId === 'cln_b'), 'chỉ hiển thị item của B');
  });

  await ok('flush() khi khách/chưa auth: 0 request Firestore, item còn nguyên', async () => {
    state.calls.length = 0;
    state.online = true;
    const savedClinic = state.activeClinicId;
    state.activeClinicId = null;
    const res = await queue.flush();
    assert.strictEqual(res.skipped, 'clinic-auth');
    assert.strictEqual(state.calls.length, 0);
    assert.strictEqual(state.anonCalls, 0, 'không dùng __ensureFirebaseAuth/anonymous');
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 2);
    assert.strictEqual(await queue.countPendingForClinic('cln_b'), 2);
    state.activeClinicId = savedClinic;
  });

  await ok('flush() phòng khám B: chỉ xả item B, không chạm item A', async () => {
    state.calls.length = 0;
    state.online = true;
    state.activeClinicId = 'cln_b';
    await queue.flush();
    assert.ok(state.clinicAuthCalls >= 1);
    assert.strictEqual(state.anonCalls, 0);
    assert.ok(state.calls.length > 0);
    assert.ok(state.calls.every((c) => !String(c.pid || '').startsWith('cln_a__')),
      'không được xả/ghi item của clinic A');
    assert.ok(state.calls.some((c) => c.op === 'patient-set' && c.pid === 'cln_b__0900000002_b_1991'));
    assert.ok(state.calls.some((c) => c.op === 'session-set' && c.pid === 'cln_b__0900000002_b_1991'));
    assert.strictEqual(await queue.countPendingForClinic('cln_b'), 0);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 2, 'item A phải còn nguyên');
  });

  await ok('flush() phòng khám A: payload có clinicId + consents, dùng __ensureClinicAuth', async () => {
    state.calls.length = 0;
    state.online = true;
    state.activeClinicId = 'cln_a';
    const authBefore = state.clinicAuthCalls;
    await queue.flush();
    assert.ok(state.clinicAuthCalls > authBefore);
    assert.strictEqual(state.anonCalls, 0);
    const patientSet = state.calls.find((c) => c.op === 'patient-set');
    const sessionSet = state.calls.find((c) => c.op === 'session-set');
    assert.ok(patientSet && sessionSet);
    assert.strictEqual(patientSet.payload.clinicId, 'cln_a');
    assert.strictEqual(patientSet.payload.consents.cloudEmr, true);
    assert.strictEqual(patientSet.payload.consents.researchDeid, false);
    assert.strictEqual(sessionSet.payload.clinicId, 'cln_a');
    assert.strictEqual(sessionSet.payload.consents.cloudEmr, true);
    assert.strictEqual(sessionSet.payload.consents.researchDeid, false);
    assert.ok(sessionSet.payload.updatedAt !== undefined);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 0);
    assert.strictEqual(await queue.countPendingForClinic('cln_b'), 0);
  });

  await ok('flush() khi __ensureClinicAuth lỗi: không xả, không fallback anonymous', async () => {
    state.activeClinicId = 'cln_a';
    state.online = false;
    await queue.enqueuePatient('cln_a__0900000003_c_1992', {
      clinicId: 'cln_a', phone: '0900000003', patientName: 'C', yob: '1992', consents: CONSENTS_CLOUD_ON,
    });
    state.calls.length = 0;
    state.online = true;
    state.clinicAuthReject = true;
    const beforeAnon = state.anonCalls;
    const res = await queue.flush();
    state.clinicAuthReject = false;
    assert.strictEqual(res.skipped, 'clinic-auth');
    assert.strictEqual(state.calls.length, 0);
    assert.strictEqual(state.anonCalls, beforeAnon);
    assert.strictEqual(await queue.countPendingForClinic('cln_a'), 1);
  });

  console.log(`\n${passed}/${total} PASS`);
  process.exitCode = process.exitCode || 0;
})();
