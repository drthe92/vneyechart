#!/usr/bin/env node
/**
 * Cấp / thu hồi custom claim `clinicId` cho tài khoản phòng khám (chạy tay,
 * ngoài bundle web, dùng Firebase Admin SDK).
 *
 * KHÔNG chứa secret. Xác thực qua Application Default Credentials:
 *   export GOOGLE_APPLICATION_CREDENTIALS=/duong/dan/service-account.json
 * hoặc đăng nhập `gcloud auth application-default login`.
 *
 * Ví dụ:
 *   node tools/admin/set-clinic-claim.mjs --email clinic@example.com \
 *     --clinic-id cln_b01_k9m2 --beta-cohort closed-beta-1 --dry-run
 *   node tools/admin/set-clinic-claim.mjs --uid <uid> --clinic-id cln_b01_k9m2 --apply
 *   node tools/admin/set-clinic-claim.mjs --email clinic@example.com --revoke --apply
 *
 * Mặc định là --dry-run; muốn ghi thật phải truyền tường minh --apply.
 */

const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
const DEFAULT_PROJECT = 'matcauvong-app';

function parseArgs(argv) {
  const args = {
    project: DEFAULT_PROJECT,
    dryRun: true,
    revoke: false,
    clinicId: null,
    betaCohort: null,
    uid: null,
    email: null,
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
      case '--uid': args.uid = next(); break;
      case '--email': args.email = next(); break;
      case '--clinic-id': args.clinicId = next(); break;
      case '--beta-cohort': args.betaCohort = next(); break;
      case '--revoke': args.revoke = true; break;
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
  node tools/admin/set-clinic-claim.mjs (--uid <uid> | --email <email>) \\
    [--clinic-id <cln_...>] [--beta-cohort <value>] [--project ${DEFAULT_PROJECT}]
    [--dry-run | --apply] [--revoke]

  --clinic-id  Bắt buộc khi cấp; phải khớp ^[a-z0-9][a-z0-9_-]{3,31}$.
  --revoke     Xóa claim clinicId (giữ các claim khác). Không dùng cùng --clinic-id.
  --dry-run    Mặc định. Chỉ in thay đổi dự kiến, không ghi.
  --apply      Ghi thật lên Firebase Auth.

Xác thực: GOOGLE_APPLICATION_CREDENTIALS hoặc gcloud ADC. Không truyền secret qua CLI.`);
}

function validateArgs(args) {
  if (!args.uid && !args.email) throw new Error('Cần --uid hoặc --email');
  if (args.uid && args.email) throw new Error('Chỉ truyền một trong --uid hoặc --email');
  if (args.revoke) {
    if (args.clinicId) throw new Error('--revoke không đi cùng --clinic-id');
    if (args.betaCohort) throw new Error('--revoke không đi cùng --beta-cohort');
  } else {
    if (!args.clinicId) throw new Error('Cần --clinic-id tường minh khi cấp claim (không có giá trị mặc định)');
    if (!CLINIC_ID_RE.test(args.clinicId)) {
      throw new Error(`clinicId không hợp lệ: "${args.clinicId}". Phải khớp ${CLINIC_ID_RE}`);
    }
    if (args.betaCohort !== null && !/^[a-z0-9][a-z0-9_-]{2,63}$/.test(args.betaCohort)) {
      throw new Error('betaCohort không hợp lệ (3-64 ký tự [a-z0-9_-])');
    }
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
  const auth = admin.auth();

  let user;
  if (args.uid) {
    user = await auth.getUser(args.uid);
  } else {
    user = await auth.getUserByEmail(args.email);
  }

  const existing = { ...(user.customClaims || {}) };
  const next = { ...existing };
  if (args.revoke) {
    delete next.clinicId;
  } else {
    next.clinicId = args.clinicId;
    if (args.betaCohort !== null) next.betaCohort = args.betaCohort;
  }

  console.log(JSON.stringify({
    project: args.project,
    uid: user.uid,
    email: user.email || null,
    dryRun: args.dryRun,
    action: args.revoke ? 'revoke_clinic_id' : 'set_clinic_claim',
    before: existing,
    after: next,
  }, null, 2));

  if (args.dryRun) {
    console.log('DRY-RUN: chưa ghi gì. Thêm --apply để áp dụng.');
    return;
  }
  if (Object.keys(next).length === 0) {
    await auth.setCustomUserClaims(user.uid, null);
  } else {
    // setCustomUserClaims thay thế toàn bộ claims → phải truyền bản merge.
    await auth.setCustomUserClaims(user.uid, next);
  }
  console.log('Đã cập nhật custom claims. Tài khoản cần đăng nhập lại / refresh ID token.');
}

main().catch((err) => {
  console.error('Thất bại:', err && err.message ? err.message : err);
  process.exit(1);
});
