#!/usr/bin/env node
/**
 * Phân loại & gán tường minh `clinicId` cho hồ sơ legacy trên Firestore
 * (chạy tay bằng Admin SDK, ngoài bundle web).
 *
 * Nguyên tắc an toàn:
 * - MẶC ĐỊNH DRY-RUN; muốn ghi thật phải truyền --apply.
 * - BẮT BUỘC truyền --clinic-id hợp lệ; KHÔNG có mặc định Mắt Cầu Vồng.
 * - Không bao giờ ghi đè hồ sơ đã có clinicId khác; chỉ điền clinicId còn thiếu
 *   (thiếu / null / chuỗi rỗng) và gắn clinicId cho Sessions con nếu đang thiếu.
 * - Không đổi docId (giữ nguyên Patients/{patientId} cũ).
 * - Ghi audit log JSON khi --audit-file được chỉ định (cảnh báo: có thể chứa PHI
 *   qua docId; lưu cục bộ an toàn, không commit).
 *
 * Xác thực: GOOGLE_APPLICATION_CREDENTIALS hoặc gcloud ADC.
 *
 * Ví dụ:
 *   node tools/admin/backfill-clinic-id.mjs --clinic-id cln_mcv_core
 *   node tools/admin/backfill-clinic-id.mjs --clinic-id cln_mcv_core --apply \
 *     --audit-file /tmp/opencode/backfill-audit.json
 */

import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
const DEFAULT_PROJECT = 'matcauvong-app';
const BATCH_LIMIT = 400; // an toàn dưới giới hạn 500 writes/batch
const LOG_EVERY = 100;

function parseArgs(argv) {
  const args = {
    project: DEFAULT_PROJECT,
    clinicId: null,
    dryRun: true,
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
      case '--audit-file': args.auditFile = next(); break;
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
  node tools/admin/backfill-clinic-id.mjs --clinic-id <cln_...> \\
    [--project ${DEFAULT_PROJECT}] [--dry-run | --apply] [--audit-file <path>]

  --clinic-id   BẮT BUỘC, tường minh, khớp ${CLINIC_ID_RE}. Không có mặc định.
  --dry-run     Mặc định. Chỉ thống kê, không ghi.
  --apply       Ghi thật clinicId vào Patients + Sessions còn thiếu.
  --audit-file  Ghi biên bản JSON cục bộ (chứa docId → có thể có PHI).

Chạy dry-run, đọc kỹ thống kê, sao lưu, rồi mới --apply. Hồ sơ đã có clinicId
khác sẽ bị bỏ qua (conflict), không bị ghi đè.`);
}

function validateArgs(args) {
  if (!args.clinicId) throw new Error('Bắt buộc --clinic-id tường minh (không mặc định Mắt Cầu Vồng)');
  if (!CLINIC_ID_RE.test(args.clinicId)) {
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

function isMissingClinicId(data) {
  return !Object.prototype.hasOwnProperty.call(data, 'clinicId')
    || data.clinicId === null
    || data.clinicId === undefined
    || data.clinicId === '';
}

function redactId(id) {
  if (!id) return '';
  const h = createHash('sha256').update(String(id)).digest('hex').slice(0, 10);
  return `${String(id).slice(0, 4)}…#${h}`;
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

  const stats = {
    scanned: 0,
    alreadyAssigned: 0,
    conflict: 0,
    legacyMissing: 0,
    plannedPatientWrites: 0,
    plannedSessionWrites: 0,
    appliedPatientWrites: 0,
    appliedSessionWrites: 0,
    skippedSessionsAssigned: 0,
    skippedSessionsConflict: 0,
  };
  const audit = {
    schemaVersion: 1,
    project: args.project,
    clinicId: args.clinicId,
    mode: args.dryRun ? 'dry-run' : 'apply',
    startedAt: new Date().toISOString(),
    stats,
    patients: [],
    conflicts: [],
    sessions: [],
  };

  let pendingWrites = [];
  let pendingSessionAudit = [];

  async function flushWrites() {
    if (pendingWrites.length === 0) return;
    if (!args.dryRun) {
      const batch = db.batch();
      for (const op of pendingWrites) batch.update(op.ref, op.data);
      await batch.commit();
    }
    for (const op of pendingWrites) {
      if (op.kind === 'patient') stats.appliedPatientWrites += args.dryRun ? 0 : 1;
      if (op.kind === 'session') stats.appliedSessionWrites += args.dryRun ? 0 : 1;
    }
    audit.sessions.push(...pendingSessionAudit);
    pendingWrites = [];
    pendingSessionAudit = [];
  }

  async function planWrite(op) {
    pendingWrites.push(op);
    if (op.kind === 'session') {
      pendingSessionAudit.push({ id: op.id, parentId: op.parentId, action: 'set_clinicId' });
    }
    if (pendingWrites.length >= BATCH_LIMIT) await flushWrites();
  }

  // Phân trang Patients theo document ID để ổn định.
  let lastDoc = null;
  for (;;) {
    let query = db.collection('Patients').orderBy('__name__').limit(100);
    if (lastDoc) query = query.startAfter(lastDoc);
    const snap = await query.get();
    if (snap.empty) break;
    lastDoc = snap.docs[snap.docs.length - 1];

    for (const doc of snap.docs) {
      const data = doc.data() || {};
      stats.scanned += 1;
      if (stats.scanned % LOG_EVERY === 0) {
        console.log(`[${args.dryRun ? 'dry-run' : 'apply'}] đã quét ${stats.scanned} hồ sơ…`);
      }

      if (!isMissingClinicId(data)) {
        if (data.clinicId === args.clinicId) {
          stats.alreadyAssigned += 1;
        } else {
          stats.conflict += 1;
          audit.conflicts.push({ id: redactId(doc.id), reason: 'patient_clinicId_mismatch' });
        }
        continue;
      }

      // Legacy chưa có clinicId → gán tường minh clinicId đang chạy.
      stats.legacyMissing += 1;
      stats.plannedPatientWrites += 1;
      audit.patients.push({ id: redactId(doc.id), action: 'set_clinicId' });
      await planWrite({
        kind: 'patient',
        id: doc.id,
        ref: doc.ref,
        data: { clinicId: args.clinicId },
      });

      const sessionsSnap = await doc.ref.collection('Sessions').get();
      for (const sdoc of sessionsSnap.docs) {
        const sdata = sdoc.data() || {};
        if (!isMissingClinicId(sdata)) {
          if (sdata.clinicId === args.clinicId) stats.skippedSessionsAssigned += 1;
          else {
            stats.skippedSessionsConflict += 1;
            audit.conflicts.push({ id: redactId(sdoc.id), parentId: redactId(doc.id), reason: 'session_clinicId_mismatch' });
          }
          continue;
        }
        stats.plannedSessionWrites += 1;
        await planWrite({
          kind: 'session',
          id: sdoc.id,
          parentId: doc.id,
          ref: sdoc.ref,
          data: { clinicId: args.clinicId },
        });
      }
    }
    if (snap.size < 100) break;
    if (args.auditFile) {
      // giữ bộ nhớ audit vừa phải cho dữ liệu lớn
    }
  }
  await flushWrites();

  audit.finishedAt = new Date().toISOString();
  audit.dryRun = args.dryRun;
  audit.note = args.dryRun
    ? 'Chưa ghi thay đổi nào. Chạy lại với --apply sau khi kiểm tra.'
    : `Đã gán clinicId="${args.clinicId}" cho hồ sơ legacy còn thiếu.`;

  console.log(JSON.stringify({
    project: args.project,
    clinicId: args.clinicId,
    mode: args.dryRun ? 'dry-run' : 'apply',
    stats,
  }, null, 2));

  if (args.auditFile) {
    try {
      await writeFile(args.auditFile, JSON.stringify(audit, null, 2), 'utf8');
      console.log(`Đã ghi audit log: ${args.auditFile} (cục bộ, có thể chứa PHI qua docId đã băm một phần).`);
    } catch (err) {
      console.error(`Không ghi được audit log: ${err.message}`);
      process.exitCode = 1;
    }
  }
  if (args.dryRun) {
    console.log('DRY-RUN: chưa ghi gì. Kiểm tra thống kê rồi thêm --apply để áp dụng.');
  } else {
    console.log('Hoàn tất backfill clinicId. Hãy kiểm tra lại Rules trước khi publish.');
  }
}

main().catch((err) => {
  console.error('Thất bại:', err && err.message ? err.message : err);
  process.exit(1);
});
