#!/usr/bin/env node
/**
 * tests/test-tenant-auth-storage.js
 * Đợt 1 — Multi-Tenant:
 *  - validate claim clinicId, guest mode, thiếu claim khóa EMR cloud
 *  - __ensureClinicAuth không bao giờ fallback anonymous
 *  - signOut dọn RAM + terminate/clearPersistence
 *  - namespace localStorage theo clinicId, cô lập A/B, khách bị chặn
 *  - legacy chỉ gắn unassigned_legacy, không tự gán Mắt Cầu Vồng
 *  - thứ tự nạp index.html + CSS không có z-index cứng mới
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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
const rootWindow = {
  localStorage: localStorageMock,
  sessionStorage: sessionStorageMock,
};
global.window = rootWindow;

const TenantAuth = require('../js/tenant_auth.js');
const TenantStorage = require('../js/tenant_storage.js');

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

function makeUser(opts) {
  const o = opts || {};
  return {
    uid: o.uid || 'uid-test',
    email: o.email === undefined ? 'clinic@example.test' : o.email,
    isAnonymous: !!o.isAnonymous,
    getIdTokenResult: async function (force) {
      if (o.throws) throw new Error('token failed');
      return { claims: o.claims || {}, _force: force };
    },
  };
}

function makeAuthMock() {
  const stats = { signOutCalls: 0, anonCalls: 0, signInCalls: 0 };
  const auth = {
    currentUser: null,
    _lastChanged: null,
    _signInUser: null,
    _signInError: null,
    onIdTokenChanged(fn) { this._lastChanged = fn; },
    async signOut() { stats.signOutCalls += 1; this.currentUser = null; },
    async signInAnonymously() { stats.anonCalls += 1; throw new Error('anonymous should not be called'); },
    async signInWithEmailAndPassword(email, password) {
      stats.signInCalls += 1;
      if (this._signInError) throw this._signInError;
      this.currentUser = this._signInUser;
      return { user: this._signInUser };
    },
  };
  return { auth, stats };
}

(async () => {
  // ---------- 1) Claim validation & state thuần ----------
  await ok('clinicId: chấp nhận mã hợp lệ 4–32 ký tự thường [a-z0-9_-]', () => {
    ['cln_a', 'cln_b01_k9m2', 'cln_mcv_core', 'abcd', 'a'.repeat(32)].forEach((id) => {
      assert.strictEqual(TenantAuth.isValidClinicId(id), true, `phải hợp lệ: ${id}`);
    });
    ['', null, undefined, 'Cln_a', 'Phòng khám Mắt Cầu Vồng', 'abc', 'a'.repeat(33),
      'cln a', 'cln.a', ' cln_a'].forEach((id) => {
      assert.strictEqual(TenantAuth.isValidClinicId(id), false, `phải từ chối: ${String(id)}`);
    });
  });

  await ok('parseClinicClaims: thiếu/rỗng/sai clinicId bị khóa, KHÔNG mặc định Mắt Cầu Vồng', () => {
    const miss = TenantAuth.parseClinicClaims({});
    assert.strictEqual(miss.valid, false);
    assert.strictEqual(miss.error, 'MISSING_CLINIC_CLAIM');
    assert.strictEqual(miss.clinicId, null);
    const empty = TenantAuth.parseClinicClaims({ clinicId: '' });
    assert.strictEqual(empty.valid, false);
    const bad = TenantAuth.parseClinicClaims({ clinicId: 'Mắt Cầu Vồng' });
    assert.strictEqual(bad.valid, false);
    assert.strictEqual(bad.clinicId, null);
    assert.ok(!JSON.stringify(bad).toLowerCase().includes('mcv'), 'không tự gán mã Mắt Cầu Vồng');
    const good = TenantAuth.parseClinicClaims({ clinicId: 'cln_b01_k9m2', betaCohort: 'closed-beta-1' });
    assert.deepStrictEqual(good, {
      valid: true, clinicId: 'cln_b01_k9m2', betaCohort: 'closed-beta-1', error: null,
    });
  });

  await ok('deriveState: khách/anonymous → guest; thiếu claim → unclaimed; có claim → clinic', () => {
    const guestNull = TenantAuth.deriveState(null, {});
    assert.strictEqual(guestNull.mode, 'guest');
    assert.strictEqual(guestNull.clinicId, null);
    const guestAnon = TenantAuth.deriveState(makeUser({ isAnonymous: true, email: null }), {});
    assert.strictEqual(guestAnon.mode, 'guest');
    assert.strictEqual(guestAnon.isAnonymous, true);
    const unclaimed = TenantAuth.deriveState(makeUser({ claims: {} }), {});
    assert.strictEqual(unclaimed.mode, 'unclaimed');
    assert.strictEqual(unclaimed.clinicId, null);
    assert.strictEqual(unclaimed.claimError, 'MISSING_CLINIC_CLAIM');
    assert.strictEqual(TenantAuth.deriveState(makeUser(), { clinicId: 'cln_a001' }).mode, 'clinic');
    const clinic = TenantAuth.deriveState(makeUser(), { clinicId: 'cln_a001', betaCohort: 'closed-beta-1' });
    assert.strictEqual(clinic.mode, 'clinic');
    assert.strictEqual(clinic.clinicId, 'cln_a001');
    assert.strictEqual(clinic.betaCohort, 'closed-beta-1');
    assert.strictEqual(TenantAuth.deriveState(null, {}).mode, 'guest');
  });

  // ---------- 2) Auth: signIn, ensureClinicAuth, không gọi anonymous ----------
  const { auth: authMock, stats: authStats } = makeAuthMock();
  rootWindow.firebase = { auth: () => authMock };
  await TenantAuth.init({ auth: authMock, force: true });

  await ok('ensureClinicAuth: không user / anonymous bị từ chối, KHÔNG gọi signInAnonymously', async () => {
    await assert.rejects(() => TenantAuth.ensureClinicAuth(500), (err) => err.code === 'clinic_auth_required');
    authMock.currentUser = makeUser({ isAnonymous: true, email: null });
    await assert.rejects(() => TenantAuth.ensureClinicAuth(500), (err) => err.code === 'clinic_auth_required');
    assert.strictEqual(authStats.anonCalls, 0, 'tuyệt đối không fallback anonymous');
  });

  await ok('ensureClinicAuth: user đã đăng nhập thiếu claim → reject MISSING_CLINIC_CLAIM + mode unclaimed', async () => {
    authMock.currentUser = makeUser({ claims: {} });
    await assert.rejects(() => TenantAuth.ensureClinicAuth(500), (err) => err.code === 'missing_clinic_claim');
    assert.strictEqual(TenantAuth.getMode(), 'unclaimed');
    assert.strictEqual(TenantAuth.getActiveClinicId(), null);
    assert.strictEqual(TenantAuth.canUseCloudEmr(), false);
    assert.strictEqual(authStats.anonCalls, 0);
  });

  await ok('ensureClinicAuth: claim hợp lệ → trả uid + clinicId, mode clinic, cloud EMR mở', async () => {
    authMock.currentUser = makeUser({
      uid: 'uid-clinic-a',
      email: 'a@clinic.test',
      claims: { clinicId: 'cln_a001', betaCohort: 'closed-beta-1' },
    });
    const res = await TenantAuth.ensureClinicAuth(500);
    assert.deepStrictEqual(res, {
      uid: 'uid-clinic-a',
      clinicId: 'cln_a001',
      betaCohort: 'closed-beta-1',
      email: 'a@clinic.test',
    });
    assert.strictEqual(TenantAuth.getMode(), 'clinic');
    assert.strictEqual(TenantAuth.getActiveClinicId(), 'cln_a001');
    assert.strictEqual(TenantAuth.canUseCloudEmr(), true);
    assert.strictEqual(authStats.anonCalls, 0);
  });

  await ok('signIn: thành công khi có claim; thiếu claim trả MISSING_CLINIC_CLAIM (khóa cloud)', async () => {
    const { auth, stats } = makeAuthMock();
    rootWindow.firebase = { auth: () => auth };
    TenantAuth.init({ auth, force: true });
    auth._signInUser = makeUser({ claims: { clinicId: 'cln_b02_x4p7' } });
    const okRes = await TenantAuth.signIn('b@clinic.test', 'secret');
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(TenantAuth.getActiveClinicId(), 'cln_b02_x4p7');
    assert.strictEqual(stats.signInCalls, 1);

    // Đổi sang user thiếu claim (giả lập signIn mới sau khi state khác)
    auth.currentUser = null;
    TenantAuth.applyUser(null);
    auth._signInUser = makeUser({ claims: {} });
    const badRes = await TenantAuth.signIn('noc@clinic.test', 'secret');
    assert.strictEqual(badRes.ok, false);
    assert.strictEqual(badRes.code, 'MISSING_CLINIC_CLAIM');
    assert.strictEqual(TenantAuth.getMode(), 'unclaimed');
    assert.strictEqual(TenantAuth.getActiveClinicId(), null);
    assert.strictEqual(stats.anonCalls, 0);
  });

  // ---------- 3) signOut: pending outbox + dọn RAM/cache ----------
  await ok('signOut: còn pending Outbox → chặn & trả PENDING_OUTBOX, chưa signOut', async () => {
    const { auth, stats } = makeAuthMock();
    const clinicUser = makeUser({ claims: { clinicId: 'cln_a001' } });
    auth.currentUser = clinicUser;
    rootWindow.firebase = { auth: () => auth };
    rootWindow.OfflineSyncQueue = { getStatus: () => ({ pendingCount: 3 }) };
    TenantAuth.init({ auth, force: true });
    await TenantAuth.ensureClinicAuth(500);
    const res = await TenantAuth.signOut({ reload: false });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'PENDING_OUTBOX');
    assert.strictEqual(res.pendingCount, 3);
    assert.strictEqual(stats.signOutCalls, 0);
    assert.strictEqual(TenantAuth.getMode(), 'clinic');
  });

  await ok('signOut: dọn __currentExam, cache Sessions 60s, terminate + clearPersistence, state guest', async () => {
    const { auth, stats } = makeAuthMock();
    const clinicUser = makeUser({ claims: { clinicId: 'cln_a001' } });
    auth.currentUser = clinicUser;
    let terminated = 0;
    let cleared = 0;
    const fakeDb = {
      terminate: async () => { terminated += 1; },
      enablePersistence: () => Promise.resolve(),
    };
    const firestoreFn = () => fakeDb;
    firestoreFn.clearPersistence = async () => { cleared += 1; };
    rootWindow.firebase = { auth: () => auth, firestore: firestoreFn };
    rootWindow.db = fakeDb;
    rootWindow.OfflineSyncQueue = { getStatus: () => ({ pendingCount: 0 }) };
    rootWindow.__currentExam = { patientId: 'p1' };
    const invalidated = [];
    rootWindow.invalidatePatientSessionsCache = (pid) => invalidated.push(pid);
    const oldEpoch = rootWindow.__tenantSessionEpoch || 0;
    TenantAuth.init({ auth, force: true });
    await TenantAuth.ensureClinicAuth(500);

    const res = await TenantAuth.signOut({ force: true, reload: false });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.reloaded, false);
    assert.strictEqual(rootWindow.__currentExam, null);
    assert.deepStrictEqual(invalidated, [null]);
    assert.ok(rootWindow.__tenantSessionEpoch > oldEpoch, 'phải tăng epoch phiên RAM');
    assert.strictEqual(terminated, 1, 'db.terminate() phải được gọi');
    assert.strictEqual(cleared, 1, 'clearPersistence() phải được gọi');
    assert.strictEqual(stats.signOutCalls, 1);
    assert.strictEqual(TenantAuth.getMode(), 'guest');
    assert.strictEqual(TenantAuth.getActiveClinicId(), null);
  });

  // ---------- 4) Namespace localStorage theo clinicId ----------
  localStorageMock.clear();
  sessionStorageMock.clear();

  await ok('clinicKey: map đúng namespace EMR/Home + level, giữ nguyên khóa phần cứng', () => {
    const cid = 'cln_a001';
    assert.strictEqual(TenantStorage.clinicKey('emr_patient_sessions', cid), 'vt.emr.cln_a001.sessions.v1');
    assert.strictEqual(TenantStorage.clinicKey('vision_emr_history_v1', cid), 'vt.emr.cln_a001.history.v1');
    assert.strictEqual(TenantStorage.clinicKey('vision_therapy_active_session', cid), 'vt.emr.cln_a001.active_session.v1');
    assert.strictEqual(TenantStorage.clinicKey('vision-therapy-p123-M12-max-level', cid), 'vt.emr.cln_a001.levels.p123.M12');
    assert.strictEqual(TenantStorage.clinicKey('vt.home.clinic.plans.v1', cid), 'vt.home.cln_a001.plans.v1');
    assert.strictEqual(TenantStorage.clinicKey('vt.home.clinic.contacts.v1', cid), 'vt.home.cln_a001.contacts.v1');
    ['vision-therapy-cc-pxpermm', 'vision_distance_far_m', 'vision_distance_near_m',
      'vision-therapy-display-preset', 'vision-therapy-mirror-mode'].forEach((k) => {
      assert.strictEqual(TenantStorage.isUnscopedKey(k), true, `phải là khóa phần cứng: ${k}`);
      assert.strictEqual(TenantStorage.clinicKey(k, cid), null, `không được namespace: ${k}`);
    });
    assert.strictEqual(TenantStorage.clinicKey('emr_patient_sessions', null), null);
    assert.strictEqual(TenantStorage.clinicKey('emr_patient_sessions', 'Bad ID'), null);
  });

  await ok('cô lập A/B: ghi clinic A, clinic B không đọc được; khách bị từ chối ghi', () => {
    const cidA = 'cln_a001';
    const cidB = 'cln_b02_x4p7';
    assert.strictEqual(TenantStorage.setItem('emr_patient_sessions', '[{"patientId":"A"}]', cidA), true);
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', cidA), '[{"patientId":"A"}]');
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', cidB), null);
    assert.strictEqual(TenantStorage.setItem('emr_patient_sessions', 'blocked', null), false);
    assert.strictEqual(TenantStorage.setItem('emr_patient_sessions', 'blocked', ''), false);
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', null), null);
    assert.strictEqual(localStorageMock.getItem('emr_patient_sessions'), null, 'không ghi khóa legacy');
    assert.strictEqual(TenantStorage.setItem('vt.home.clinic.plans.v1', '[]', cidB), true);
    assert.deepStrictEqual(TenantStorage.listClinicKeys(cidA), ['vt.emr.cln_a001.sessions.v1']);
    assert.deepStrictEqual(TenantStorage.listClinicKeys(cidB), ['vt.home.cln_b02_x4p7.plans.v1']);
  });

  await ok('xóa cục bộ theo phòng khám: chỉ xóa namespace clinic A, giữ B + hiệu chuẩn', () => {
    const cidA = 'cln_a001';
    const cidB = 'cln_b02_x4p7';
    localStorageMock.setItem('vision-therapy-cc-pxpermm', '0.21');
    localStorageMock.setItem('vt.emr.cln_a001.levels.p1.M1', '3');
    const removed = TenantStorage.eraseClinicLocalData(cidA);
    assert.strictEqual(removed, 2);
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', cidA), null);
    assert.strictEqual(localStorageMock.getItem('vt.emr.cln_a001.levels.p1.M1'), null);
    assert.strictEqual(TenantStorage.getItem('vt.home.clinic.plans.v1', cidB), '[]');
    assert.strictEqual(localStorageMock.getItem('vision-therapy-cc-pxpermm'), '0.21');
  });

  await ok('legacy: gắn unassigned_legacy, chỉ xem/xuất, KHÔNG tự gán vào phòng khám/Mắt Cầu Vồng', () => {
    localStorageMock.clear();
    const legacyRaw = JSON.stringify([{ patientId: '0901234567_Old_1990', therapy_records: [{ gameName: 'M1' }] }]);
    localStorageMock.setItem('emr_patient_sessions', legacyRaw);
    localStorageMock.setItem('vision-therapy-p9-M1-max-level', '2');
    const meta = TenantStorage.markLegacyData();
    assert.ok(meta && meta.status === 'unassigned_legacy');
    assert.strictEqual(meta.assignToClinic, false);
    assert.ok(meta.keys.includes('emr_patient_sessions'));
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', 'cln_a001'), null,
      'dữ liệu legacy không được tự gán vào clinic đang đăng nhập');
    assert.strictEqual(TenantStorage.getItem('emr_patient_sessions', 'cln_b02_x4p7'), null);
    assert.strictEqual(localStorageMock.getItem('vt.emr.cln_a001.sessions.v1'), null);
    const snap = TenantStorage.getUnassignedLegacyData({ mark: false });
    assert.strictEqual(snap.status, 'unassigned_legacy');
    assert.strictEqual(snap.assignToClinic, false);
    assert.strictEqual(snap.exportOnly, true);
    assert.strictEqual(snap.data.emr_patient_sessions, legacyRaw);
    const one = TenantStorage.readLegacyUnassigned('emr_patient_sessions');
    assert.strictEqual(one.status, 'unassigned_legacy');
    assert.strictEqual(one.value, legacyRaw);
    assert.ok(!localStorageMock.getItem(TenantStorage.LEGACY_META_KEY).includes('0901234567'),
      'metadata không chứa giá trị PHI');
  });

  await ok('phiên thử tạm của Khách dùng sessionStorage riêng, không chạm localStorage EMR', () => {
    sessionStorageMock.clear();
    localStorageMock.clear();
    assert.strictEqual(TenantStorage.setGuestTrial('trial_session', '{"score":1}'), true);
    assert.strictEqual(TenantStorage.getGuestTrial('trial_session'), '{"score":1}');
    assert.strictEqual(localStorageMock.length, 0, 'khách không ghi EMR localStorage');
    const cleared = TenantStorage.clearGuestTrial();
    assert.strictEqual(cleared, 1);
    assert.strictEqual(TenantStorage.getGuestTrial('trial_session'), null);
  });

  // ---------- 5) Tĩnh: firebase_config, index.html, CSS ----------
  await ok('firebase_config: bỏ signInAnonymously khi boot, có __ensureFirebaseAuth + __ensureClinicAuth', () => {
    const src = fs.readFileSync(path.join(ROOT, 'js/firebase_config.js'), 'utf8');
    assert.ok(!/firebase\.auth\(\)\.signInAnonymously\(\)\.catch/.test(src),
      'không được tự gọi signInAnonymously ngay khi tải trang');
    assert.ok(/window\.__ensureFirebaseAuth\s*=\s*function/.test(src));
    assert.ok(/window\.__ensureClinicAuth\s*=\s*function/.test(src));
    assert.ok(/signInAnonymously\(\)/.test(src), 'vẫn còn anonymous lazy trong __ensureFirebaseAuth');
  });

  await ok('index.html: nạp css/tenant.css + tenant_storage/tenant_auth/tenant_auth_ui đúng thứ tự', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const iCss = html.indexOf('href="css/tenant.css"');
    const iStorage = html.indexOf('src="js/tenant_storage.js"');
    const iAuth = html.indexOf('src="js/tenant_auth.js"');
    const iUi = html.indexOf('src="js/tenant_auth_ui.js"');
    const iMgr = html.indexOf('src="js/exam_session_manager.js"');
    assert.ok(iCss > 0 && iStorage > 0 && iAuth > 0 && iUi > 0 && iMgr > 0);
    assert.ok(iStorage < iAuth && iAuth < iMgr && iUi < iMgr,
      'tenant_storage → tenant_auth → tenant_auth_ui trước exam_session_manager');
  });

  await ok('tenant.css: chỉ dùng token --z-*, không có z-index số cứng mới', () => {
    const css = fs.readFileSync(path.join(ROOT, 'css/tenant.css'), 'utf8');
    const lines = css.replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
    lines.forEach((line) => {
      const m = line.match(/z-index\s*:\s*([^;]+)/i);
      if (!m) return;
      assert.ok(/^var\(--z-[a-z-]+\)\s*$/.test(m[1].trim()), `z-index phải dùng token: ${line.trim()}`);
    });
  });

  console.log(`\n${passed}/${total} PASS`);
  process.exitCode = process.exitCode || 0;
})();
