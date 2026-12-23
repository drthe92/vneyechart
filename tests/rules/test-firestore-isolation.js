#!/usr/bin/env node
/**
 * tests/rules/test-firestore-isolation.js
 * Đợt 5 — Bộ test cách ly chéo Firestore Rules trên Firestore Emulator.
 *
 * Chạy:
 *   npm run test:rules
 * (tự bọc `firebase emulators:exec --only firestore --project demo-vt-mt`
 *  nếu chưa có FIRESTORE_EMULATOR_HOST; không bao giờ chạm production).
 *
 * Yêu cầu devDependencies: firebase, @firebase/rules-unit-testing
 * (và Java để chạy Firestore Emulator). Xem specs_md/neon-spec-mt-20261222.md §7.
 *
 * Bao phủ 17 case của Mục 6.1: cách ly Patients/Sessions theo clinicId, chặn
 * tuyệt đối hồ sơ legacy thiếu clinicId (kể cả Mắt Cầu Vồng), giữ anonymous
 * cho Remote/HomePlans, HomePlans chỉ clinic khớp clinicId, BugReports Zero-PHI
 * chỉ create, ClinicRequests clinic_erasure, cấm delete Patients/Sessions.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const PROJECT_ID = 'demo-vt-mt';

// Tự khởi chạy emulator nếu chưa được bọc bởi `firebase emulators:exec`.
if (!process.env.FIRESTORE_EMULATOR_HOST && !process.env.VT_RULES_EMULATOR_CHILD) {
  const portRes = spawnSync(process.execPath, ['-e',
    "const n=require('net');const s=n.createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close();});",
  ], { encoding: 'utf8' });
  const port = Number(String(portRes.stdout || '').trim()) || 8787;
  const tmpConfig = path.join(os.tmpdir(), `vt-mt-rules-${process.pid}.json`);
  fs.writeFileSync(tmpConfig, JSON.stringify({
    firestore: { rules: path.join(ROOT, 'firestore.rules') },
    emulators: { firestore: { host: '127.0.0.1', port } },
  }, null, 2));
  const result = spawnSync(
    'firebase',
    [
      '--config', tmpConfig,
      'emulators:exec',
      '--only', 'firestore',
      '--project', PROJECT_ID,
      `${process.execPath} ${__filename}`,
    ],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: Object.assign({}, process.env, {
        VT_RULES_EMULATOR_CHILD: '1',
        FIRESTORE_EMULATOR_HOST: `127.0.0.1:${port}`,
      }),
    }
  );
  try { fs.unlinkSync(tmpConfig); } catch (e) { /* ignore */ }
  if (result.error) {
    console.error('Không chạy được firebase CLI:', result.error.message);
    console.error('Cần cài firebase-tools + Java, hoặc đặt FIRESTORE_EMULATOR_HOST.');
    process.exit(1);
  }
  process.exit(typeof result.status === 'number' ? result.status : 1);
}

let rulesUnitTesting;
let firestore;
try {
  rulesUnitTesting = require('@firebase/rules-unit-testing');
  firestore = require('firebase/firestore');
} catch (err) {
  console.error('Thiếu devDependencies cho test rules:', err.message);
  console.error('Cài: npm i -D firebase @firebase/rules-unit-testing (và cài Java cho emulator).');
  process.exit(1);
}

const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = rulesUnitTesting;

const {
  doc,
  collection,
  query,
  where,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  addDoc,
  Timestamp,
} = firestore;

const RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

function parseEmulatorHost() {
  const raw = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const idx = raw.lastIndexOf(':');
  if (idx <= 0) return { host: raw, port: 8080 };
  return { host: raw.slice(0, idx), port: Number(raw.slice(idx + 1)) || 8080 };
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, pass: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, pass: false, err });
    console.error(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

function futureTs(days) {
  return Timestamp.fromMillis(Date.now() + days * 24 * 60 * 60 * 1000);
}
function nowTs() {
  return Timestamp.fromMillis(Date.now());
}

function patientData(clinicId, overrides) {
  return Object.assign({
    clinicId,
    phone: '0900000001',
    patientName: 'Nguyen Van A',
    yob: '1990',
    examTimestamp: Date.now(),
    status: 'Active',
    protocol: 'exam',
    consents: {
      cloudEmr: true,
      cloudEmrAt: Date.now(),
      researchDeid: false,
      researchDeidAt: null,
      version: '1.0',
    },
  }, overrides || {});
}

function sessionData(clinicId, overrides) {
  return Object.assign({
    clinicId,
    id: 'rec-1',
    gameName: 'ETDRS Distance VA',
    test_id: 'etdrs',
    durationSeconds: 60,
    metrics: { logMAR: 0.1 },
    timestamp: nowTs(),
    updatedAt: nowTs(),
    consents: {
      cloudEmr: true,
      cloudEmrAt: Date.now(),
      researchDeid: false,
      researchDeidAt: null,
      version: '1.0',
    },
  }, overrides || {});
}

function homeRootData(clinicId, overrides) {
  return Object.assign({
    clinicId,
    clinicUid: 'uid-cln-a',
    clinicProof: 'a'.repeat(32),
    activeAccessId: 'b'.repeat(32),
    keyVersion: 1,
    revoked: false,
    expiresAt: futureTs(90),
    createdAt: nowTs(),
    updatedAt: nowTs(),
  }, overrides || {});
}

function homeAccessData(clinicId, planId, overrides) {
  return Object.assign({
    clinicId,
    planId,
    clinicUid: 'uid-cln-a',
    keyVersion: 1,
    status: 'active',
    clinicName: 'Phong kham A',
    displayAlias: 'Be A',
    protocolType: 'amblyopia',
    createdAt: nowTs(),
    updatedAt: nowTs(),
    expiresAt: futureTs(90),
    schedule: {
      sessionsPerWeek: 5,
      maxDailyMinutes: 30,
      targetSessionMinutes: 15,
    },
    items: [{
      itemId: 'item-1',
      moduleId: 'M1',
      order: 1,
      targetDurationMin: 5,
      params: { level: 1 },
    }],
    optical: { distanceNearCm: 40, weakEye: 'R' },
    safety: { photosensitiveCleared: false, requireParentConfirm: true },
  }, overrides || {});
}

function homeLogData(planId, logId) {
  return {
    logId,
    planId,
    moduleId: 'M1',
    gameName: 'M1: Hứng hạt',
    durationSeconds: 60,
    passed: true,
    interrupted: false,
    metrics: { hits: 8 },
    symptom: { level: 'none', flags: [] },
    clientTimestampMs: Date.now(),
    timestamp: nowTs(),
  };
}

function bugData(overrides) {
  return Object.assign({
    category: 'ui',
    summary: 'Nút bắt đầu khám không phản hồi',
    description: 'Bấm nút ở màn hình chẩn đoán, không có phản hồi.',
    appVersion: '2.1.1',
    currentTestId: 'etdrs',
    workspace: 'diagnostic',
    online: true,
    calibrated: true,
    viewport: '1600x900',
    clinicCode: 'cln_a',
    lastErrorCode: null,
    createdAt: nowTs(),
  }, overrides || {});
}

function clinicRequestData(clinicId) {
  return {
    clinicId,
    type: 'clinic_erasure',
    status: 'requested',
    requestedAt: nowTs(),
    schemaVersion: '1.0',
  };
}

(async () => {
  const { host, port } = parseEmulatorHost();
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules: RULES },
  });

  try {
    await testEnv.clearFirestore();

    const clinicA = testEnv.authenticatedContext('uid-cln-a', { clinicId: 'cln_a' });
    const clinicB = testEnv.authenticatedContext('uid-cln-b', { clinicId: 'cln_b' });
    const clinicMcv = testEnv.authenticatedContext('uid-cln-mcv', { clinicId: 'cln_mcv_core' });
    const anon = testEnv.authenticatedContext('uid-anon', { sign_in_provider: 'anonymous' });
    const guest = testEnv.unauthenticatedContext();

    const dbA = clinicA.firestore();
    const dbB = clinicB.firestore();
    const dbMcv = clinicMcv.firestore();
    const dbAnon = anon.firestore();
    const dbGuest = guest.firestore();

    const pidA = 'cln_a__0900000001_nguyenvana_1990';
    const pidB = 'cln_b__0900000002_nguyenvanb_1991';
    const pidLegacy = '0900000003_legacy_1992';
    const planA = 'PLANAAAAAAAA';
    const planB = 'PLANBBBBBBBB';
    const accessA = 'b'.repeat(32);
    const accessB = 'c'.repeat(32);

    // Seed dữ liệu nền tảng bằng quyền bypass rules (mô phỏng dữ liệu cũ /
    // dữ liệu phòng khám khác đã tồn tại).
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'Patients', pidB), patientData('cln_b'));
      await setDoc(doc(db, 'Patients', pidB, 'Sessions', 'sB1'), sessionData('cln_b'));

      const legacyNoClinic = patientData(null, { phone: '0900000003' });
      delete legacyNoClinic.clinicId;
      await setDoc(doc(db, 'Patients', pidLegacy), legacyNoClinic);
      await setDoc(doc(db, 'Patients', 'legacy_empty'), patientData('', { clinicId: '', phone: '0900000004' }));
      await setDoc(doc(db, 'Patients', 'legacy_null'), patientData(null, { clinicId: null, phone: '0900000005' }));

      await setDoc(doc(db, 'HomePlans', planA), homeRootData('cln_a', {
        activeAccessId: accessA,
      }));
      await setDoc(doc(db, 'HomePlans', planA, 'access', accessA),
        homeAccessData('cln_a', planA));

      await setDoc(doc(db, 'HomePlans', planB), homeRootData('cln_b', {
        clinicUid: 'uid-cln-b',
        clinicProof: 'e'.repeat(32),
        activeAccessId: accessB,
      }));
      await setDoc(doc(db, 'HomePlans', planB, 'access', accessB),
        homeAccessData('cln_b', planB, { clinicUid: 'uid-cln-b' }));
    });

    // 1. Clinic A tạo/đọc/cập nhật hồ sơ của chính mình → ALLOW.
    await check('#1 Clinic A tạo/đọc/cập nhật Patients/cln_a__... (consents hợp lệ) → ALLOW', async () => {
      await assertSucceeds(setDoc(doc(dbA, 'Patients', pidA), patientData('cln_a')));
      await assertSucceeds(getDoc(doc(dbA, 'Patients', pidA)));
      await assertSucceeds(updateDoc(doc(dbA, 'Patients', pidA), { status: 'Followup' }));
    });

    // 2. Clinic A tạo/đọc Session của hồ sơ mình → ALLOW.
    await check('#2 Clinic A tạo/đọc Patients/cln_a__.../Sessions/s1 → ALLOW', async () => {
      await assertSucceeds(setDoc(doc(dbA, 'Patients', pidA, 'Sessions', 's1'), sessionData('cln_a')));
      await assertSucceeds(getDoc(doc(dbA, 'Patients', pidA, 'Sessions', 's1')));
    });

    // 3. Clinic A đọc hồ sơ/Session Clinic B → DENY.
    await check('#3 Clinic A get Patients/Sessions của Clinic B → DENY', async () => {
      await assertFails(getDoc(doc(dbA, 'Patients', pidB)));
      await assertFails(getDoc(doc(dbA, 'Patients', pidB, 'Sessions', 'sB1')));
    });

    // 4. Clinic A list Patients không có where clinicId → DENY.
    await check('#4 Clinic A list Patients không .where(clinicId) → DENY', async () => {
      await assertFails(getDocs(collection(dbA, 'Patients')));
      await assertSucceeds(getDocs(query(
        collection(dbA, 'Patients'), where('clinicId', '==', 'cln_a')
      )));
    });

    // 5. Clinic A tạo hồ sơ clinicId B hoặc docId sai tiền tố → DENY.
    await check('#5 Clinic A tạo hồ sơ clinicId cln_b hoặc docId không bắt đầu cln_a__ → DENY', async () => {
      await assertFails(setDoc(doc(dbA, 'Patients', 'cln_a__hack_1'),
        patientData('cln_b')));
      await assertFails(setDoc(doc(dbA, 'Patients', 'cln_b__hack_2'),
        patientData('cln_a')));
    });

    // 6. Clinic A update đổi clinicId / xoá clinicId → DENY.
    await check('#6 Clinic A update đổi clinicId sang cln_b hoặc xoá clinicId → DENY', async () => {
      await assertFails(updateDoc(doc(dbA, 'Patients', pidA), { clinicId: 'cln_b' }));
      await assertFails(updateDoc(doc(dbA, 'Patients', pidA), { clinicId: deleteField() }));
      const noClinic = patientData('cln_a');
      delete noClinic.clinicId;
      await assertFails(setDoc(doc(dbA, 'Patients', pidA), noClinic));
    });

    // 7. Clinic A tạo hồ sơ consents.cloudEmr false / thiếu consents → DENY.
    await check('#7 Clinic A tạo Patients với consents.cloudEmr=false hoặc thiếu consents → DENY', async () => {
      await assertFails(setDoc(doc(dbA, 'Patients', 'cln_a__no_consent_1'), patientData('cln_a', {
        consents: { cloudEmr: false, researchDeid: false, version: '1.0' },
      })));
      const noConsents = patientData('cln_a');
      delete noConsents.consents;
      await assertFails(setDoc(doc(dbA, 'Patients', 'cln_a__no_consent_2'), noConsents));
    });

    // 8. Hồ sơ legacy thiếu clinicId / rỗng / null bị từ chối 100% (A, B, MCV).
    await check('#8 A/B/Mắt Cầu Vồng get/list/update/thêm Session vào hồ sơ legacy thiếu clinicId → DENY 100%', async () => {
      for (const db of [dbA, dbB, dbMcv]) {
        for (const pid of [pidLegacy, 'legacy_empty', 'legacy_null']) {
          await assertFails(getDoc(doc(db, 'Patients', pid)));
          await assertFails(updateDoc(doc(db, 'Patients', pid), { status: 'Followup' }));
          await assertFails(setDoc(doc(db, 'Patients', pid, 'Sessions', 'legacyS1'),
            sessionData('cln_a')));
        }
        await assertFails(getDocs(query(
          collection(db, 'Patients'), where('phone', '==', '0900000003')
        )));
      }
    });

    // 9. Khách chưa đăng nhập null → DENY Patients/HomePlans.
    await check('#9 Khách chưa đăng nhập đọc/ghi Patients/** và HomePlans/** → DENY', async () => {
      await assertFails(getDoc(doc(dbGuest, 'Patients', pidA)));
      await assertFails(setDoc(doc(dbGuest, 'Patients', 'cln_a__guest_1'), patientData('cln_a')));
      await assertFails(getDoc(doc(dbGuest, 'HomePlans', planA)));
      await assertFails(setDoc(doc(dbGuest, 'HomePlans', 'PLANZZZZZZZZ'), homeRootData('cln_a')));
    });

    // 10. Anonymous không claim clinicId → DENY Patients/Sessions/ClinicRequests.
    await check('#10 Anonymous không clinicId đọc/ghi Patients/Sessions/ClinicRequests → DENY', async () => {
      await assertFails(getDoc(doc(dbAnon, 'Patients', pidA)));
      await assertFails(setDoc(doc(dbAnon, 'Patients', 'cln_a__anon_1'), patientData('cln_a')));
      await assertFails(setDoc(doc(dbAnon, 'Patients', pidA, 'Sessions', 'anonS1'), sessionData('cln_a')));
      await assertFails(addDoc(collection(dbAnon, 'ClinicRequests'), clinicRequestData('cln_a')));
    });

    // 11. Anonymous tạo/điều khiển RemoteRooms/RemoteKiosks không PHI → ALLOW.
    await check('#11 Anonymous tạo/điều khiển RemoteRooms/** & RemoteKiosks/** (không PHI) → ALLOW', async () => {
      const anonUid = 'uid-anon';
      const roomId = 'ROOMANON1';
      const roomData = {
        hostUid: anonUid,
        remoteUid: null,
        status: 'waiting',
        pairSecret: '1234567890abcdef1234567890abcdef',
        expiresAt: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
        createdAt: nowTs(),
        mirror: null,
      };
      await assertSucceeds(setDoc(doc(dbAnon, 'RemoteRooms', roomId), roomData));
      await assertSucceeds(getDoc(doc(dbAnon, 'RemoteRooms', roomId)));
      await assertSucceeds(updateDoc(doc(dbAnon, 'RemoteRooms', roomId), { status: 'closed' }));

      const kioskId = 'KIOSKANON1';
      const channelId = 'a'.repeat(32);
      const kioskData = {
        hostUid: anonUid,
        hostProof: 'f'.repeat(32),
        activeChannelId: channelId,
        revoked: false,
        keyVersion: 1,
        updatedAt: nowTs(),
      };
      await assertSucceeds(setDoc(doc(dbAnon, 'RemoteKiosks', kioskId), kioskData));
      await assertSucceeds(setDoc(doc(dbAnon, 'RemoteKiosks', kioskId, 'channels', channelId), {
        hostUid: anonUid,
        status: 'online',
        updatedAt: nowTs(),
        mirror: null,
      }));
      await assertSucceeds(updateDoc(doc(dbAnon, 'RemoteKiosks', kioskId), {
        revoked: true,
        updatedAt: nowTs(),
      }));
    });

    // 12. Bệnh nhi anonymous đọc access & tạo log append-only không PHI → ALLOW.
    await check('#12 Bệnh nhi Anonymous đọc HomePlans/access active & tạo log không PHI → ALLOW', async () => {
      await assertSucceeds(getDoc(doc(dbAnon, 'HomePlans', planA, 'access', accessA)));
      const logId = 'home-M1-log-1';
      await assertSucceeds(setDoc(
        doc(dbAnon, 'HomePlans', planA, 'access', accessA, 'logs', logId),
        homeLogData(planA, logId)
      ));
      await assertSucceeds(getDoc(
        doc(dbAnon, 'HomePlans', planA, 'access', accessA, 'logs', logId)
      ));
      await assertFails(setDoc(
        doc(dbAnon, 'HomePlans', planA, 'access', accessA, 'logs', 'home-M1-log-phi'),
        Object.assign(homeLogData(planA, 'home-M1-log-phi'), { phone: '0900000001' })
      ));
    });

    // 13. Clinic A đọc/sửa HomePlans của Clinic B → DENY.
    await check('#13 Clinic A đọc/sửa HomePlans của Clinic B (clinicId cln_b) → DENY', async () => {
      await assertFails(getDoc(doc(dbA, 'HomePlans', planB)));
      await assertFails(getDoc(doc(dbA, 'HomePlans', planB, 'access', accessB)));
      await assertFails(updateDoc(doc(dbA, 'HomePlans', planB), { revoked: true }));
      await assertFails(getDocs(collection(dbA, 'HomePlans')));
    });

    // 14. Clinic A hoặc Anonymous tạo BugReports clean → ALLOW.
    await check('#14 Clinic A & Anonymous tạo BugReports payload sạch đúng whitelist → ALLOW', async () => {
      await assertSucceeds(addDoc(collection(dbA, 'BugReports'), bugData({ clinicCode: 'cln_a' })));
      await assertSucceeds(addDoc(collection(dbAnon, 'BugReports'), bugData({ clinicCode: 'guest' })));
    });

    // 15. BugReports có key PHI hoặc đọc/sửa/xoá → DENY.
    await check('#15 BugReports có key PHI hoặc read/update/delete → DENY', async () => {
      await assertFails(addDoc(collection(dbA, 'BugReports'),
        bugData({ patientName: 'Nguyen Van A' })));
      await assertFails(addDoc(collection(dbAnon, 'BugReports'),
        bugData({ clinicCode: 'guest', phone: '0900000001' })));
      const seededRef = doc(dbA, 'BugReports', 'bug-clean-1');
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'BugReports', 'bug-clean-1'), bugData());
      });
      await assertFails(getDoc(seededRef));
      await assertFails(updateDoc(seededRef, { summary: 'Sửa báo cáo' }));
      await assertFails(deleteDoc(seededRef));
    });

    // 16. Clinic A delete Patients/Sessions → DENY.
    await check('#16 Clinic A delete Patients/** hoặc Sessions/** → DENY', async () => {
      await assertFails(deleteDoc(doc(dbA, 'Patients', pidA)));
      await assertFails(deleteDoc(doc(dbA, 'Patients', pidA, 'Sessions', 's1')));
    });

    // 17. ClinicRequests đúng clinicId → ALLOW; sai clinicId → DENY.
    await check('#17 Clinic A tạo ClinicRequests cln_a → ALLOW; cln_b hoặc clinic khác → DENY', async () => {
      await assertSucceeds(addDoc(collection(dbA, 'ClinicRequests'), clinicRequestData('cln_a')));
      await assertFails(addDoc(collection(dbA, 'ClinicRequests'), clinicRequestData('cln_b')));
      await assertFails(addDoc(collection(dbB, 'ClinicRequests'), clinicRequestData('cln_a')));
      await assertSucceeds(getDocs(query(
        collection(dbA, 'ClinicRequests'), where('clinicId', '==', 'cln_a')
      )));
      await assertFails(getDocs(query(
        collection(dbA, 'ClinicRequests'), where('clinicId', '==', 'cln_b')
      )));
    });

    await testEnv.cleanup();
  } catch (err) {
    console.error('FATAL rules test:', err);
    process.exitCode = 1;
    try { await testEnv.cleanup(); } catch (e) { /* ignore */ }
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nRESULT: ${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
})();
