#!/usr/bin/env node
/**
 * Thực thi xoá dữ liệu cloud theo phòng khám từ `ClinicRequests`
 * (chạy tay bởi bác sĩ/operator bằng Admin SDK, ngoài bundle web).
 *
 * ADR-MT-06:
 *  - Xác minh yêu cầu append-only `ClinicRequests` loại `clinic_erasure`
 *    của đúng `clinicId` (mặc định phải có yêu cầu `status: 'requested'`).
 *  - Xoá sạch `Patients/{id}` + subcollection `Sessions`,
 *    `HomePlans/{id}` + subcollection `access` thuộc `clinicId`.
 *  - Tuỳ chọn `--revoke-accounts`: gỡ claim `clinicId` + thu hồi refresh token
 *    của các tài khoản Auth đang mang đúng mã phòng khám này.
 *  - MẶC ĐỊNH DRY-RUN; muốn xoá thật phải truyền tường minh `--apply`.
 *  - Ghi biên bản audit JSON cục bộ khi truyền `--audit-file`.
 *
 * KHÔNG chứa secret. Xác thực qua GOOGLE_APPLICATION_CREDENTIALS hoặc ADC.
 *
 * Ví dụ:
 *   node tools/admin/erase-clinic.mjs --clinic-id cln_b01_k9m2
 *   node tools/admin/erase-clinic.mjs --clinic-id cln_b01_k9m2 --apply \
 *     --revoke-accounts --audit-file /tmp/opencode/erase-audit.json
 *   node tools/admin/erase-clinic.mjs --request-id req_abc123 --apply
 */

import { writeFile } from 'node:fs/promises';

const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
const DEFAULT_PROJECT = 'matcauvong-app';
const BATCH_LIMIT = 450; // dưới giới hạn 500 writes/batch của Firestore

function parseArgs(argv) {
  const args = {
    project: DEFAULT_PROJECT,
    clinicId: null,
    requestId: null,
    dryRun: true,
    revokeAccounts: false,
    allowWithoutRequest: false,
    auditFile: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`Thiếu giá trị cho ${a}`);
      i += 1;
      return v;
    };
    switch (a) {
      case '--project': args.project = next(); break;
      case '--clinic-id': args.clinicId = next(); break;
      case '--request-id': args.requestId = next(); break;
      case '--audit-file': args.auditFile = next(); break;
      case '--revoke-accounts': args.revokeAccounts = true; break;
      case '--allow-without-request': args.allowWithoutRequest = true; break;
      case '--dry-run': args.dryRun = true; break;
      case '--apply': args.dryRun = false; break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`Tham số không hỗ trợ: ${a}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Cách dùng:
  node tools/admin/erase-clinic.mjs (--clinic-id <cln_...> | --request-id <id>) \\
    [--project ${DEFAULT_PROJECT}] [--dry-run | --apply] [--revoke-accounts]
    [--allow-without-request] [--audit-file <path>]

  --clinic-id   Mã phòng khám cần xoá dữ liệu cloud (bắt buộc nếu không có --request-id).
  --request-id  Xử lý đúng một yêu cầu ClinicRequests (tự suy ra clinicId).
  --dry-run     Mặc định. Chỉ đếm, không xoá/cập nhật.
  --apply       Xoá thật Patients + Sessions + HomePlans + access, cập nhật request.
  --revoke-accounts  Gỡ claim clinicId + revokeRefreshTokens của tài khoản khớp.
  --allow-without-request  Cho phép chạy khi không tìm thấy ClinicRequests hợp lệ
                           (chỉ dùng khẩn cấp, có ghi rõ trong audit).
  --audit-file  Ghi biên bản JSON cục bộ (không chứa PHI bệnh nhân).

Bắt buộc chạy --dry-run, đối chiếu thống kê và sao lưu trước khi --apply.`);
}

function validateArgs(args) {
  if (!args.clinicId && !args.requestId) {
    throw new Error('Cần --clinic-id hoặc --request-id tường minh.');
  }
  if (args.clinicId && !CLINIC_ID_RE.test(args.clinicId)) {
    throw new Error(`clinicId không hợp lệ: "${args.clinicId}". Phải khớp ${CLINIC_ID_RE}`);
  }
  if (!args.project || !/^[a-z0-9-]{4,63}$/.test(args.project)) {
    throw new Error(`project không hợp lệ: "${args.project}"`);
  }
}

async function loadAdmin() {
  try {
    const mod = await import('firebase-admin');
    return mod.default || mod;
  } catch (err) {
    if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package/.test(String(err.message)))) {
      console.error('Chưa cài firebase-admin. Chạy: npm install --no-save firebase-admin');
      process.exit(2);
    }
    throw err;
  }
}

async function commitDeletes(db, refs, dryRun) {
  const list = refs.filter(Boolean);
  if (!list.length) return 0;
  if (dryRun) return list.length;
  let deleted = 0;
  for (let i = 0; i < list.length; i += BATCH_LIMIT) {
    const chunk = list.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const ref of chunk) batch.delete(ref);
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function fetchAllByClinic(db, collectionName, clinicId) {
  const refs = [];
  let lastDoc = null;
  for (;;) {
    let query = db.collection(collectionName).where('clinicId', '==', clinicId).limit(300);
    if (lastDoc) query = query.startAfter(lastDoc);
    const snap = await query.get();
    if (snap.empty) break;
    for (const doc of snap.docs) refs.push(doc);
    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < 300) break;
  }
  return refs;
}

async function resolveRequests(db, args) {
  if (args.requestId) {
    const doc = await db.collection('ClinicRequests').doc(args.requestId).get();
    if (!doc.exists) {
      throw new Error(`Không tìm thấy ClinicRequests/${args.requestId}`);
    }
    const data = doc.data() || {};
    if (data.type !== 'clinic_erasure') {
      throw new Error(`Request ${args.requestId} không phải type clinic_erasure`);
    }
    if (!CLINIC_ID_RE.test(data.clinicId || '')) {
      throw new Error(`Request ${args.requestId} có clinicId không hợp lệ`);
    }
    if (args.clinicId && args.clinicId !== data.clinicId) {
      throw new Error(`clinicId không khớp: args=${args.clinicId}, request=${data.clinicId}`);
    }
    return { clinicId: data.clinicId, requestDocs: [doc] };
  }
  const snap = await db.collection('ClinicRequests').where('clinicId', '==', args.clinicId).get();
  const matched = snap.docs.filter((doc) => {
    const data = doc.data() || {};
    return data.type === 'clinic_erasure' && data.status === 'requested';
  });
  if (!matched.length && !args.allowWithoutRequest) {
    throw new Error(
      `Không có ClinicRequests hợp lệ (type=clinic_erasure, status=requested) cho ${args.clinicId}. `
      + 'Dùng --allow-without-request nếu thật sự cần xử lý khẩn cấp.'
    );
  }
  return { clinicId: args.clinicId, requestDocs: matched };
}

async function revokeClinicAccounts(admin, clinicId, dryRun, stats) {
  const matched = [];
  let nextPageToken = undefined;
  do {
    const page = await admin.auth().listUsers(1000, nextPageToken);
    for (const user of page.users) {
      const claims = user.customClaims || {};
      if (claims.clinicId === clinicId) matched.push(user);
    }
    nextPageToken = page.pageToken;
  } while (nextPageToken);

  stats.accountsMatched = matched.length;
  stats.accountsRevoked = 0;
  if (dryRun) return matched.map((u) => ({ uid: u.uid, email: u.email || null, action: 'would_revoke' }));

  const auditUsers = [];
  for (const user of matched) {
    const nextClaims = { ...(user.customClaims || {}) };
    delete nextClaims.clinicId;
    await admin.auth().setCustomUserClaims(
      user.uid,
      Object.keys(nextClaims).length ? nextClaims : null
    );
    await admin.auth().revokeRefreshTokens(user.uid);
    stats.accountsRevoked += 1;
    auditUsers.push({ uid: user.uid, email: user.email || null, action: 'revoked_clinic_claim' });
  }
  return auditUsers;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    validateArgs(args);
  } catch (err) {
    console.error(`Lỗi: ${err.message}`);
    process.exit(1);
  }

  const admin = await loadAdmin();
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId: args.project,
  });
  const db = admin.firestore();

  let resolved;
  try {
    resolved = await resolveRequests(db, args);
  } catch (err) {
    console.error(`Lỗi: ${err.message}`);
    process.exit(1);
  }
  const clinicId = resolved.clinicId;
  if (!CLINIC_ID_RE.test(clinicId)) {
    console.error(`clinicId không hợp lệ: "${clinicId}"`);
    process.exit(1);
  }

  const stats = {
    patientsFound: 0,
    patientsDeleted: 0,
    sessionsFound: 0,
    sessionsDeleted: 0,
    homePlansFound: 0,
    homePlansDeleted: 0,
    homeAccessFound: 0,
    homeAccessDeleted: 0,
    requestsMatched: resolved.requestDocs.length,
    requestsUpdated: 0,
    accountsMatched: 0,
    accountsRevoked: 0,
  };
  const audit = {
    schemaVersion: 1,
    project: args.project,
    clinicId,
    mode: args.dryRun ? 'dry-run' : 'apply',
    requestIds: resolved.requestDocs.map((d) => d.id),
    usedWithoutRequest: !!args.allowWithoutRequest && resolved.requestDocs.length === 0,
    startedAt: new Date().toISOString(),
    stats,
    accounts: [],
  };

  // 1) Patients + Sessions
  const patientDocs = await fetchAllByClinic(db, 'Patients', clinicId);
  stats.patientsFound = patientDocs.length;
  for (const patientDoc of patientDocs) {
    const sessionsSnap = await patientDoc.ref.collection('Sessions').get();
    const sessionRefs = sessionsSnap.docs.map((d) => d.ref);
    stats.sessionsFound += sessionRefs.length;
    stats.sessionsDeleted += await commitDeletes(db, sessionRefs, args.dryRun);
    const pDel = await commitDeletes(db, [patientDoc.ref], args.dryRun);
    stats.patientsDeleted += pDel;
    if (!args.dryRun) {
      console.log(`[apply] đã xoá hồ sơ ${patientDoc.id} + ${sessionRefs.length} phiên`);
    }
  }

  // 2) HomePlans + access
  const planDocs = await fetchAllByClinic(db, 'HomePlans', clinicId);
  stats.homePlansFound = planDocs.length;
  for (const planDoc of planDocs) {
    const accessSnap = await planDoc.ref.collection('access').get();
    const accessRefs = accessSnap.docs.map((d) => d.ref);
    stats.homeAccessFound += accessRefs.length;
    stats.homeAccessDeleted += await commitDeletes(db, accessRefs, args.dryRun);
    stats.homePlansDeleted += await commitDeletes(db, [planDoc.ref], args.dryRun);
  }

  // 3) Tuỳ chọn thu hồi tài khoản Auth mang claim clinicId này
  if (args.revokeAccounts) {
    audit.accounts = await revokeClinicAccounts(admin, clinicId, args.dryRun, stats);
  }

  // 4) Cập nhật ClinicRequests → completed (chỉ khi --apply)
  if (!args.dryRun) {
    for (const reqDoc of resolved.requestDocs) {
      const data = reqDoc.data() || {};
      if (data.status === 'completed') continue;
      await reqDoc.ref.update({
        status: 'completed',
        completedAt: admin.firestore.FieldValue.serverTimestamp(),
        completedBy: 'erase-clinic-admin-script',
        erasureSummary: {
          patientsDeleted: stats.patientsDeleted,
          sessionsDeleted: stats.sessionsDeleted,
          homePlansDeleted: stats.homePlansDeleted,
          homeAccessDeleted: stats.homeAccessDeleted,
          accountsRevoked: stats.accountsRevoked,
        },
      });
      stats.requestsUpdated += 1;
    }
  }

  audit.finishedAt = new Date().toISOString();
  audit.dryRun = args.dryRun;
  audit.note = args.dryRun
    ? 'Chưa xoá/cập nhật gì. Kiểm tra thống kê, sao lưu rồi chạy lại với --apply.'
    : `Đã xoá dữ liệu cloud thuộc clinicId="${clinicId}".`;

  console.log(JSON.stringify({
    project: args.project,
    clinicId,
    mode: args.dryRun ? 'dry-run' : 'apply',
    requestIds: audit.requestIds,
    stats,
  }, null, 2));

  if (args.auditFile) {
    try {
      await writeFile(args.auditFile, JSON.stringify(audit, null, 2), 'utf8');
      console.log(`Đã ghi audit log: ${args.auditFile}`);
    } catch (err) {
      console.error(`Không ghi được audit log: ${err.message}`);
      process.exitCode = 1;
    }
  }
  if (args.dryRun) {
    console.log('DRY-RUN: chưa xoá gì. Thêm --apply để thực thi.');
  } else {
    console.log('Hoàn tất xoá dữ liệu cloud theo ClinicRequests.');
  }
}

main().catch((err) => {
  console.error('Thất bại:', err && err.message ? err.message : err);
  process.exit(1);
});
