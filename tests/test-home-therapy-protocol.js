#!/usr/bin/env node
/**
 * tests/test-home-therapy-protocol.js — G3 Đợt 0 (protocol + plan store + rules).
 *  - Base32 sinh secret đúng bảng chữ cái/độ dài, không trùng.
 *  - SHA-256 thuần JS khớp Node crypto; deriveAccessId/deriveClinicProof tất định.
 *  - URL fragment #p=...&k=... (không query), parseHomeHash kiểm tra chặt.
 *  - sanitizeHomePayload lọc PHI đệ quy (object/mảng) + giới hạn dung lượng.
 *  - validatePlanDoc/AccessDoc/LogDoc chấp nhận payload hợp lệ, từ chối sai schema/quá hạn.
 *  - HomePlanStore không cookie, rotate/revoke, export/import backup JSON.
 *  - firestore.rules có block HomePlans đúng ràng buộc & giữ nguyên block cũ.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

(async () => {
  const proto = await import('../js/home_therapy_protocol.js');
  const storeMod = await import('../js/home_plan_store.js');

  let passed = 0;
  let total = 0;
  const ok = (name, fn) => {
    total++;
    try {
      fn();
      passed++;
      console.log(`PASS  ${name}`);
    } catch (err) {
      console.error(`FAIL  ${name}\n      ${err.stack || err.message}`);
      process.exitCode = 1;
    }
  };

  const NOW = 1797870000000; // mốc cố định
  const DAY = 24 * 60 * 60 * 1000;

  function samplePlan(overrides = {}) {
    return Object.assign({
      clinicUid: 'clinic-uid-1',
      clinicProof: 'a'.repeat(32),
      activeAccessId: 'b'.repeat(32),
      keyVersion: 1,
      revoked: false,
      expiresAt: NOW + 90 * DAY,
      createdAt: NOW - DAY,
      updatedAt: NOW,
    }, overrides);
  }

  function sampleAccess(overrides = {}) {
    return Object.assign({
      planId: 'ABCD234567',
      keyVersion: 1,
      status: 'active',
      clinicUid: 'clinic-uid-1',
      clinicName: 'Phòng khám Mắt Cầu Vồng',
      doctorLabel: 'BS. A',
      displayAlias: 'Bé A (HS-01)',
      protocolType: 'amblyopia',
      createdAt: NOW - DAY,
      updatedAt: NOW,
      expiresAt: NOW + 90 * DAY,
      reviewDate: '2027-01-20',
      schedule: {
        sessionsPerWeek: 5,
        targetSessionMinutes: 15,
        maxDailyMinutes: 30,
        warnGapDays: 3,
        alertGapDays: 7,
      },
      optical: {
        distanceNearCm: 40,
        weakEye: 'R',
        eyeModeInstruction: 'Bài đơn thị bịt mắt trái.',
        anaglyphPreset: { red: '#FF4D4D', cyan: '#4DFFFF' },
      },
      safety: {
        photosensitiveCleared: false,
        requireParentConfirm: true,
        requireCalibration: true,
        postOpNoPatching: false,
      },
      items: [
        {
          itemId: 'item-1',
          moduleId: 'M1',
          order: 1,
          targetDurationMin: 8,
          sessionsPerWeek: 5,
          params: { level: 2, allowAutoLevelUp: true, maxLevelAllowed: 5, weakEye: 'R' },
          note: 'Ngồi thẳng',
        },
      ],
    }, overrides);
  }

  function sampleLog(overrides = {}) {
    const ts = overrides.clientTimestampMs || NOW - 3600 * 1000;
    return Object.assign({
      logId: proto.buildLogId('M1', ts, 'a3f9'),
      planId: 'ABCD234567',
      moduleId: 'M1',
      gameName: 'M1: Hứng hạt (Anti-suppression)',
      durationSeconds: 182,
      level: 2,
      passed: true,
      interrupted: false,
      metrics: { level: 2, hits: 28, misses: 4, completionRate: 87.5, passed: true },
      calibration: { pxPerMm: 4.21, viewingDistanceCm: 40, screenFp: '1280x800@2' },
      symptom: { level: 'none', flags: [] },
      clientTimestampMs: ts,
      timestamp: ts,
    }, overrides);
  }

  // ================================================================
  // 1. Base32 + bí mật
  // ================================================================
  ok('Base32: đúng bảng chữ cái (bỏ I/O/0/1), độ dài planId 10 / secret 24 / clinicKey 24', () => {
    assert.strictEqual(proto.BASE32_ALPHABET, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    assert.ok(!/[IO01]/.test(proto.BASE32_ALPHABET));
    for (let i = 0; i < 50; i++) {
      const pid = proto.generatePlanId();
      const sec = proto.generatePatientSecret();
      const key = proto.generateClinicMasterKey();
      assert.ok(proto.PLAN_ID_RE.test(pid), `planId sai: ${pid}`);
      assert.ok(proto.SECRET_RE.test(sec), `secret sai: ${sec}`);
      assert.ok(proto.SECRET_RE.test(key), `clinicKey sai: ${key}`);
      assert.strictEqual(pid.length, 10);
      assert.strictEqual(sec.length, 24);
      assert.strictEqual(key.length, 24);
    }
    assert.notStrictEqual(proto.generatePatientSecret(), proto.generatePatientSecret());
    assert.strictEqual(proto.randomBase32(8).length, 8);
  });

  // ================================================================
  // 2. SHA-256 + derive
  // ================================================================
  ok('SHA-256 thuần JS khớp Node crypto (ASCII, UTF-8, rỗng, dài)', () => {
    const vectors = ['', 'abc', 'hello world', 'Tiếng Việt có dấu', 'x'.repeat(1000)];
    vectors.forEach((v) => {
      const expected = crypto.createHash('sha256').update(v, 'utf8').digest('hex');
      assert.strictEqual(proto.sha256Hex(v), expected, `Lệch sha256('${v.slice(0, 16)}')`);
    });
  });

  ok('deriveAccessId / deriveClinicProof tất định, đúng công thức, 32 hex', () => {
    const planId = 'ABCD234567';
    const secret = 'SECRET234567ABCDEFGHJKLMN';
    const key = 'MASTER234567ABCDEFGHJKLMN';
    assert.strictEqual(protocolCheck(planId, secret, key), true);
    function protocolCheck(p, s, k) {
      const access = proto.deriveAccessId(p, s);
      const proof = proto.deriveClinicProof(p, k);
      const expAccess = crypto.createHash('sha256')
        .update(`vt-home-v1:${p}:${s}`, 'utf8').digest('hex').slice(0, 32);
      const expProof = crypto.createHash('sha256')
        .update(`vt-home-clinic-v1:${p}:${k}`, 'utf8').digest('hex').slice(0, 32);
      assert.strictEqual(access, expAccess);
      assert.strictEqual(proof, expProof);
      assert.ok(proto.HEX32_RE.test(access) && proto.HEX32_RE.test(proof));
      assert.strictEqual(proto.deriveAccessId(p, s), access, 'tất định');
      assert.notStrictEqual(proto.deriveAccessId(p, proto.generatePatientSecret()), access);
      return true;
    }
  });

  // ================================================================
  // 3. URL fragment & logId
  // ================================================================
  ok('buildHomeUrl dùng fragment # (không có ?), parseHomeHash roundtrip & reject xấu', () => {
    const planId = proto.generatePlanId();
    const secret = proto.generatePatientSecret();
    const url = proto.buildHomeUrl('https://app.matcauvong.com/', planId, secret);
    assert.strictEqual(url, `https://app.matcauvong.com/home.html#p=${planId}&k=${secret}`);
    assert.ok(!url.includes('?'), 'secret không được nằm ở query');
    const parsed = proto.parseHomeHash(new URL(url).hash);
    assert.deepStrictEqual(parsed, { planId, patientSecret: secret });
    assert.strictEqual(proto.parseHomeHash(`#k=${secret}&p=${planId}`).planId, planId);
    assert.strictEqual(proto.parseHomeHash(''), null);
    assert.strictEqual(proto.parseHomeHash('#p=short&k=short'), null);
    assert.strictEqual(proto.parseHomeHash(`#p=${planId}&k=${'A'.repeat(23)}`), null);
    assert.strictEqual(proto.parseHomeHash(`#p=${planId}I234&k=${secret}`), null, 'chặn ký tự I');
    assert.strictEqual(proto.parseHomeHash(`#p=ABCD234567&k=${'0'.repeat(24)}`), null, 'chặn số 0');
  });

  ok('buildLogId đúng định dạng home-M<1..13>-<ts>-<4>; moduleId sai bị chặn', () => {
    const id = proto.buildLogId('M1', NOW, 'A3F9');
    assert.strictEqual(id, `home-M1-${NOW}-a3f9`);
    assert.ok(proto.LOG_ID_RE.test(id));
    const auto = proto.buildLogId('M13', NOW);
    assert.ok(proto.LOG_ID_RE.test(auto), auto);
    assert.throws(() => proto.buildLogId('M14', NOW));
    assert.throws(() => proto.buildLogId('X1', NOW));
    assert.throws(() => proto.buildLogId('M1', 0));
  });

  // ================================================================
  // 4. Sanitize PHI đệ quy + dung lượng
  // ================================================================
  ok('sanitizeHomePayload lọc PHI mọi cấp object/mảng, bỏ hàm/undefined/NaN', () => {
    const dirty = {
      planId: 'ABCD234567',
      patientName: 'Nguyễn Văn A',
      clinicName: 'Cầu Vồng',
      nested: {
        phone: '0912345678',
        PatientId: 'BN-01',
        ok: 5,
        deep: [{ sdt: '0999', keep: true, arr: [{ diachi: 'HN', x: 1 }] }],
      },
      hoten: 'A',
      yob: '2015',
      birthYear: 2015,
      email: 'a@b.c',
      cccd: '001',
      cmnd: '002',
      bhyt: '003',
      mrn: '004',
      dienthoai: '005',
      ngaysinh: '2015-01-01',
      bad: undefined,
      nan: NaN,
      fn: () => 1,
      keepNull: null,
      keepStr: 'ok',
    };
    const clean = proto.sanitizeHomePayload(dirty);
    const json = JSON.stringify(clean);
    ['Nguyễn Văn A', '0912345678', 'BN-01', '0999', 'HN', '2015', 'a@b.c',
      'patientName', 'patientId', 'phone', 'sdt', 'diachi', 'hoten', 'yob', 'birthYear'].forEach((needle) => {
      assert.ok(!json.includes(needle), `còn PHI: ${needle}`);
    });
    assert.strictEqual(clean.planId, 'ABCD234567');
    assert.strictEqual(clean.clinicName, 'Cầu Vồng');
    assert.strictEqual(clean.nested.ok, 5);
    assert.strictEqual(clean.nested.deep[0].keep, true);
    assert.strictEqual(clean.nested.deep[0].arr[0].x, 1);
    assert.ok(!('bad' in clean) && !('fn' in clean) && !('nan' in clean));
    assert.strictEqual(clean.keepNull, null);
    assert.strictEqual(clean.keepStr, 'ok');
    assert.deepStrictEqual(proto.findPhiKeys(dirty).length > 0, true);
    assert.deepStrictEqual(proto.findPhiKeys(clean), []);
    // Object lồng có vòng tham chiếu không treo.
    const cyclic = { a: 1 };
    cyclic.self = cyclic;
    assert.strictEqual(proto.sanitizeHomePayload(cyclic).a, 1);
  });

  ok('sanitizeHomePayload ném HOME_PAYLOAD_TOO_LARGE khi vượt giới hạn byte', () => {
    const big = { blob: 'x'.repeat(proto.HOME_MAX_PAYLOAD_BYTES + 10) };
    let err = null;
    try { proto.sanitizeHomePayload(big); } catch (e) { err = e; }
    assert.ok(err && err.code === 'HOME_PAYLOAD_TOO_LARGE');
    assert.ok(proto.sanitizeHomePayload(big, { maxBytes: 100000 }).blob.length > 10000);
  });

  // ================================================================
  // 5. Validators schema
  // ================================================================
  ok('validatePlanDoc: hợp lệ pass; thiếu field/quá hạn/quá 180 ngày/PHI bị từ chối', () => {
    assert.deepStrictEqual(proto.validatePlanDoc(samplePlan(), NOW), { ok: true, errors: [] });
    assert.strictEqual(proto.validatePlanDoc(samplePlan({ expiresAt: NOW - 1 }), NOW).ok, false, 'quá hạn');
    assert.strictEqual(proto.validatePlanDoc(samplePlan({ expiresAt: NOW + 181 * DAY }), NOW).ok, false, '>180d');
    assert.strictEqual(proto.validatePlanDoc(samplePlan({ keyVersion: 0 }), NOW).ok, false);
    assert.strictEqual(proto.validatePlanDoc(samplePlan({ clinicProof: 'xyz' }), NOW).ok, false);
    assert.strictEqual(proto.validatePlanDoc(samplePlan({ patientName: 'A' }), NOW).ok, false, 'PHI');
    assert.strictEqual(proto.validatePlanDoc(null, NOW).ok, false);
  });

  ok('validateAccessDoc: hợp lệ pass; items rỗng/>13, schedule ngoài khoảng, PHI bị từ chối', () => {
    assert.deepStrictEqual(proto.validateAccessDoc(sampleAccess(), NOW), { ok: true, errors: [] });
    const three = sampleAccess({
      safety: {
        photosensitiveCleared: true, requireParentConfirm: true,
        requireCalibration: true, postOpNoPatching: false,
      },
    });
    three.items = ['M1', 'M7', 'M10'].map((m, i) => ({
      itemId: `item-${i + 1}`, moduleId: m, order: i + 1, targetDurationMin: 5, params: {},
    }));
    assert.strictEqual(proto.validateAccessDoc(three, NOW).ok, true);

    assert.strictEqual(proto.validateAccessDoc(sampleAccess({ items: [] }), NOW).ok, false);
    const fourteen = sampleAccess();
    fourteen.items = Array.from({ length: 14 }, (_, i) => ({
      itemId: `i${i}`, moduleId: 'M1', order: i + 1, targetDurationMin: 1, params: {},
    }));
    assert.strictEqual(proto.validateAccessDoc(fourteen, NOW).ok, false, '>13 bài');

    const badDaily = sampleAccess();
    badDaily.schedule = { ...badDaily.schedule, maxDailyMinutes: 46 };
    assert.strictEqual(proto.validateAccessDoc(badDaily, NOW).ok, false);

    const badSpw = sampleAccess();
    badSpw.schedule = { ...badSpw.schedule, sessionsPerWeek: 8 };
    assert.strictEqual(proto.validateAccessDoc(badSpw, NOW).ok, false);

    const expired = sampleAccess({ expiresAt: NOW - 1000 });
    assert.strictEqual(proto.validateAccessDoc(expired, NOW).ok, false, 'expiresAt quá hạn');

    // Nhạy sáng bắt buộc photosensitiveCleared = true.
    const photo = sampleAccess();
    photo.items = [{ itemId: 'i1', moduleId: 'M7', order: 1, targetDurationMin: 5, params: {} }];
    const r1 = proto.validateAccessDoc(photo, NOW);
    assert.strictEqual(r1.ok, false);
    assert.ok(r1.errors.some((e) => /photosensitiveCleared/.test(e)));
    photo.safety = { ...photo.safety, photosensitiveCleared: true };
    assert.strictEqual(proto.validateAccessDoc(photo, NOW).ok, true);

    assert.strictEqual(proto.validateAccessDoc(sampleAccess({ phone: '0900' }), NOW).ok, false, 'PHI top');
    assert.strictEqual(proto.validateAccessDoc(sampleAccess({ optical: { distanceNearCm: 40, email: 'x@y' } }), NOW).ok, false,
      'PHI lồng optical');
  });

  ok('validateLogDoc: hợp lệ pass; symptom/flags/duration/<30s/PHI/size sai bị từ chối', () => {
    assert.deepStrictEqual(proto.validateLogDoc(sampleLog(), NOW), { ok: true, errors: [] });
    assert.strictEqual(proto.validateLogDoc(sampleLog({ symptom: { level: 'stop', flags: ['headache'] } }), NOW).ok, true);
    assert.strictEqual(proto.validateLogDoc(sampleLog({ symptom: { level: 'bad', flags: [] } }), NOW).ok, false);
    assert.strictEqual(proto.validateLogDoc(sampleLog({ symptom: { level: 'mild', flags: ['unknown'] } }), NOW).ok, false);
    assert.strictEqual(proto.validateLogDoc(sampleLog({ moduleId: 'M14' }), NOW).ok, false);
    assert.strictEqual(proto.validateLogDoc(sampleLog({ durationSeconds: -1 }), NOW).ok, false);
    assert.strictEqual(proto.validateLogDoc(sampleLog({ sessionId: 's1' }), NOW).ok, true, 'sessionId không nằm trong danh sách PHI HomePlans');
    assert.strictEqual(proto.validateLogDoc(sampleLog({ patientId: 'P1' }), NOW).ok, false, 'PHI');
    assert.strictEqual(proto.validateLogDoc(sampleLog({ phone: '0909' }), NOW).ok, false, 'PHI');
    const bigLog = sampleLog({ metrics: { note: 'x'.repeat(proto.HOME_LOG_MAX_BYTES) } });
    assert.strictEqual(proto.validateLogDoc(bigLog, NOW).ok, false, 'quá dung lượng');
    assert.strictEqual(proto.isLogTimestampAcceptable(NOW, NOW), true);
    assert.strictEqual(proto.isLogTimestampAcceptable(NOW + 10 * 60 * 1000, NOW), false);
  });

  // ================================================================
  // 6. HomePlanStore (localStorage, không cookie)
  // ================================================================
  ok('HomePlanStore: khóa ổn định, tạo/rotate/revoke, export/import backup, không cookie', () => {
    const makeStorage = () => {
      const map = new Map();
      return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: (k) => { map.delete(k); },
        dump: () => Object.fromEntries(map),
      };
    };
    const storage = makeStorage();
    const store = new storeMod.HomePlanStore(storage);
    const key = store.ensureClinicKey();
    assert.ok(proto.SECRET_RE.test(key));
    assert.strictEqual(store.ensureClinicKey(), key, 'khóa ổn định');

    const rec = store.createForPatient({ patientId: 'P-001', displayAlias: 'Bé A', now: NOW });
    assert.ok(proto.PLAN_ID_RE.test(rec.planId));
    assert.strictEqual(rec.activeAccessId, proto.deriveAccessId(rec.planId, rec.patientSecret));
    assert.strictEqual(store.getPlanByPatientId('P-001').planId, rec.planId);
    assert.strictEqual(store.findPlanByAccessId(rec.activeAccessId).planId, rec.planId);

    const oldAccess = rec.activeAccessId;
    const oldSecret = rec.patientSecret;
    const rotated = store.rotateSecret(rec.planId, NOW + 1000);
    assert.strictEqual(rotated.keyVersion, 2);
    assert.notStrictEqual(rotated.patientSecret, oldSecret);
    assert.notStrictEqual(rotated.activeAccessId, oldAccess);
    assert.ok(rotated.accessIds.includes(oldAccess) && rotated.accessIds.includes(rotated.activeAccessId));
    assert.strictEqual(rotated.revoked, false);

    const revoked = store.setRevoked(rec.planId, true, NOW + 2000);
    assert.strictEqual(revoked.revoked, true);

    const backup = store.exportBackup(NOW + 3000);
    assert.strictEqual(backup.version, 1);
    assert.strictEqual(backup.clinicMasterKey, key);
    assert.ok(/KHÔNG/i.test(backup.warning));
    assert.strictEqual(backup.plans.length, 1);

    const store2 = new storeMod.HomePlanStore(makeStorage());
    const summary = store2.importBackup(JSON.stringify(backup));
    assert.strictEqual(summary.importedPlans, 1);
    assert.strictEqual(store2.readClinicKey(), key);
    assert.strictEqual(store2.getPlan(rec.planId).revoked, true);
    assert.throws(() => store2.importBackup({ version: 2, clinicMasterKey: key, plans: [] }));
    assert.throws(() => store2.importBackup({ version: 1, clinicMasterKey: 'bad', plans: [] }));

    const dumped = storage.dump();
    assert.ok(Object.prototype.hasOwnProperty.call(dumped, storeMod.CLINIC_KEY_STORAGE_KEY));
    assert.ok(Object.prototype.hasOwnProperty.call(dumped, storeMod.CLINIC_PLANS_STORAGE_KEY));
    const storeSrc = read('js', 'home_plan_store.js');
    assert.ok(!/document\.cookie/i.test(storeSrc), 'không được dùng cookie');
    assert.ok(!/from\s+['"][^'"]*settings_store/i.test(storeSrc), 'không được import SettingsStore');
    assert.ok(!/\bcookie\b/i.test(storeSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'không dùng API cookie');
  });

  // ================================================================
  // 7. firestore.rules
  // ================================================================
  ok('firestore.rules: block HomePlans đủ ràng buộc, append-only logs, giữ nguyên block cũ', () => {
    const rules = read('firestore.rules');
    const idxHome = rules.indexOf('match /HomePlans/{planId}');
    const idxCatch = rules.lastIndexOf('match /{document=**}');
    assert.ok(idxHome > 0 && idxCatch > idxHome, 'HomePlans đặt trước catch-all');
    const block = rules.slice(idxHome, idxCatch);
    assert.ok(block.includes('match /access/{accessId}'));
    assert.ok(block.includes('match /logs/{logId}'));
    assert.ok(block.includes("allow list: if false;"));
    assert.ok(block.includes('activeAccessId == accessId'));
    assert.ok(block.includes('data.revoked == false'));
    assert.ok(block.includes('request.time < get(/databases/$(database)/documents/HomePlans/$(planId)).data.expiresAt'));
    assert.ok(block.includes('allow update, delete: if false;'), 'logs append-only');
    assert.ok(block.includes("duration.value(180, 'd')"));
    assert.ok(block.includes('sessionsPerWeek <= 7'));
    assert.ok(block.includes('maxDailyMinutes <= 45'));
    assert.ok(block.includes('items.size() <= 13'));
    assert.ok(block.includes("'patientId', 'patientName', 'patientYob', 'phone', 'yob', 'dob', 'birthYear'"));
    assert.ok(block.includes("'address', 'email', 'cccd', 'cmnd', 'bhyt', 'mrn', 'hoten', 'sdt'"));
    assert.ok(block.includes("'dienthoai', 'ngaysinh', 'diachi'"));
    assert.ok(block.includes('phiFree(data)'));
    // Block cũ giữ nguyên.
    ['match /Patients/{patientId}', 'match /RemoteRooms/{roomId}', 'match /RemoteKiosks/{kioskId}']
      .forEach((m) => assert.ok(rules.includes(m), `mất block cũ: ${m}`));
    // Cân bằng ngoặc (bỏ comment dòng //).
    const stripped = rules.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
    const open = (stripped.match(/\{/g) || []).length;
    const close = (stripped.match(/\}/g) || []).length;
    assert.strictEqual(open, close, `ngoặc lệch: ${open} mở / ${close} đóng`);
  });

  console.log(`\n=== G3 Đợt 0 protocol: ${passed}/${total} PASS ===`);
  if (passed !== total) process.exitCode = 1;
})();
