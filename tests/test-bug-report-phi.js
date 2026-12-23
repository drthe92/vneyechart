#!/usr/bin/env node
/**
 * tests/test-bug-report-phi.js — Đợt 4 Multi-Tenant.
 * Kiểm chứng form Báo lỗi Zero-PHI:
 *  - Chặn họ tên / patientId / SĐT đang mở, SĐT VN, CCCD/CMND 9–12 số, email,
 *    tên phòng khám/bác sĩ thật và từ khóa nhạy cảm kèm giá trị.
 *  - Nội dung sạch đi qua; payload đúng whitelist, không lọt khóa/metadata PHI.
 *  - Offline report sạch dùng được để sao chép.
 *  - index.html / home.html có nạp module & liên kết AGPL-3.0 (§13).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const Sanitizer = require('../js/bug_report_sanitizer.js');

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

function hasType(findings, type) {
  return findings.some((f) => f.type === type);
}

(async () => {
  // ---------- 1) Phát hiện từng loại PHI ----------
  await ok('chặn số điện thoại VN 0[35789]xxxxxxxx', () => {
    ['0912345678', '0356789012', '0781234567', '0899999999', '+84912345678'].forEach((phone) => {
      const f = Sanitizer.detectPhi('Lỗi khi gọi ' + phone + ' lúc 10h', {});
      assert.ok(hasType(f, 'phone'), `phải chặn SĐT: ${phone}`);
    });
  });

  await ok('không chặn nhầm chuỗi số ngắn / kích thước màn hình / phiên bản', () => {
    const clean = 'Màn hình 1600x900, phiên bản 2.1.1, mã bài 12345, lỗi sau 5 lần bấm.';
    assert.deepStrictEqual(Sanitizer.detectPhi(clean, {}), []);
  });

  await ok('chặn CCCD/CMND 9 hoặc 12 chữ số liên tiếp', () => {
    const f9 = Sanitizer.detectPhi('Số giấy tờ 123456789', {});
    assert.ok(hasType(f9, 'citizen_id'), 'phải chặn 9 số');
    const f12 = Sanitizer.detectPhi('CCCD 001203012345', {});
    assert.ok(hasType(f12, 'citizen_id'), 'phải chặn 12 số');
  });

  await ok('chặn địa chỉ email', () => {
    const f = Sanitizer.detectPhi('Liên hệ benhnhan.test@example.com giúp tôi', {});
    assert.ok(hasType(f, 'email'), 'phải chặn email');
  });

  await ok('chặn họ tên / patientId / SĐT bệnh nhân đang mở (kể cả không dấu)', () => {
    const ctx = {
      patientName: 'Nguyễn Văn An',
      patientId: 'cln_a__0901234567_NguyenVanAn_1990',
      phone: '0901234567',
    };
    assert.ok(hasType(Sanitizer.detectPhi('Bé Nguyễn Văn An bị treo', ctx), 'patient_name'));
    assert.ok(hasType(Sanitizer.detectPhi('Be Nguyen Van An bị treo', ctx), 'patient_name'));
    assert.ok(hasType(Sanitizer.detectPhi('Lỗi ở ' + ctx.patientId, ctx), 'patient_id'));
  });

  await ok('chặn tên phòng khám / bác sĩ thật trong ngữ cảnh', () => {
    const ctx = { clinicName: 'Phòng khám Mắt Sáng Ngời', doctorName: 'BS Trần Thị Bình' };
    assert.ok(hasType(Sanitizer.detectPhi('Mở tại Phòng khám Mắt Sáng Ngời', ctx), 'clinic_name'));
    assert.ok(hasType(Sanitizer.detectPhi('Bác sĩ Trần Thị Bình báo lỗi', ctx), 'doctor_name'));
  });

  await ok('chặn từ khóa nhạy cảm đi kèm giá trị (kể cả khi không có ngữ cảnh)', () => {
    const cases = [
      'Tên bệnh nhân: Lê Văn B',
      'SĐT: 0912345678',
      'patientName: Trần Bình',
      'clinicName=Phòng Khám ABC',
      'Email: abc@xyz.vn',
      'Địa chỉ: 12 Lê Lợi',
    ];
    cases.forEach((text) => {
      const f = Sanitizer.detectPhi(text, {});
      assert.ok(f.length > 0, `phải chặn: ${text}`);
    });
  });

  await ok('cảnh báo đỏ nêu rõ đoạn nghi chứa PHI', () => {
    const f = Sanitizer.detectPhi('Lỗi gọi 0912345678 nhé', {});
    const msg = Sanitizer.formatPhiWarning(f);
    assert.ok(msg.includes('0912345678'), 'cảnh báo phải chỉ rõ đoạn nghi');
    assert.ok(/Vui lòng xoá/i.test(msg));
  });

  // ---------- 2) Validate form ----------
  await ok('validate: danh mục hợp lệ, summary bắt buộc & giới hạn 160, description ≤ 2000', () => {
    const good = Sanitizer.validateReport({ category: 'ui', summary: 'Nút không phản hồi', description: '' }, {});
    assert.strictEqual(good.ok, true);
    assert.strictEqual(Sanitizer.validateReport({ category: 'hack', summary: 'A', description: '' }, {}).ok, false);
    assert.strictEqual(Sanitizer.validateReport({ category: 'ui', summary: '', description: '' }, {}).ok, false);
    assert.strictEqual(Sanitizer.validateReport({ category: 'ui', summary: 'a'.repeat(161), description: '' }, {}).ok, false);
    assert.strictEqual(Sanitizer.validateReport({ category: 'ui', summary: 'A', description: 'b'.repeat(2001) }, {}).ok, false);
    assert.strictEqual(Sanitizer.validateReport({ category: 'ui', summary: 'a'.repeat(160), description: 'b'.repeat(2000) }, {}).ok, true);
  });

  await ok('validate: có PHI trong summary hoặc description → chặn', () => {
    const ctx = { patientName: 'Nguyễn Văn An' };
    const r = Sanitizer.validateReport({
      category: 'measurement',
      summary: 'Kết quả sai',
      description: 'Bé Nguyễn Văn An hiển thị sai',
    }, ctx);
    assert.strictEqual(r.ok, false);
    assert.ok(hasType(r.findings, 'patient_name'));
  });

  // ---------- 3) Payload whitelist & metadata sạch ----------
  await ok('payload đúng whitelist 12 khóa, không lọt khóa PHI/localStorage', () => {
    const input = {
      category: 'sync',
      summary: 'Đồng bộ bị treo khi mất mạng',
      description: 'Bấm đồng bộ lại sau khi có Wi-Fi thì chạy tiếp.',
      patientName: 'Nguyễn Văn An',
      phone: '0912345678',
      patientId: 'cln_a__0912345678_An_1990',
      localStorage: { emr_patient_sessions: '[]' },
      clinicName: 'Phòng khám Mắt Cầu Vồng',
      doctorName: 'BS Nguyễn Văn Bác',
    };
    const meta = {
      appVersion: '2.1.1',
      currentTestId: 'far-vision-etdrs',
      workspace: 'diagnostic',
      online: false,
      calibrated: true,
      viewport: '1600x900',
      clinicCode: 'cln_a',
      lastErrorCode: 'sync/network-request-failed',
      localStorage: 'secret',
      clinicName: 'Phòng khám Mắt Cầu Vồng',
      doctorName: 'BS Nguyễn Văn Bác',
      patientName: 'Nguyễn Văn An',
      phone: '0912345678',
      createdAt: 'SERVER_TS',
    };
    const built = Sanitizer.buildSafePayload(input, meta, {});
    assert.strictEqual(built.ok, true, built.message);
    assert.strictEqual(Sanitizer.isValidPayloadKeys(built.payload), true);
    assert.deepStrictEqual(Object.keys(built.payload), Sanitizer.ALLOWED_KEYS);
    assert.strictEqual(built.payload.clinicCode, 'cln_a');
    assert.strictEqual(built.payload.createdAt, 'SERVER_TS');
    assert.strictEqual(built.payload.viewport, '1600x900');
    assert.strictEqual(built.payload.lastErrorCode, 'sync/network-request-failed');
    const serialized = JSON.stringify(built.payload);
    ['Nguyễn Văn An', '0912345678', 'Phòng khám Mắt Cầu Vồng', 'BS Nguyễn Văn Bác', 'emr_patient_sessions']
      .forEach((needle) => {
        assert.ok(!serialized.includes(needle), `payload không được chứa: ${needle}`);
      });
  });

  await ok('metadata làm sạch: clinicCode lạ → guest; lastErrorCode chứa PHI/message → null', () => {
    const built = Sanitizer.buildSafePayload({
      category: 'other',
      summary: 'Lỗi chung',
      description: '',
    }, {
      appVersion: '2.1.1 <script>',
      currentTestId: 'bài test có dấu',
      workspace: 'workspace lạ có khoảng trắng',
      online: true,
      calibrated: false,
      viewport: 'không phải kích thước',
      clinicCode: 'Phòng khám Mắt Cầu Vồng',
      lastErrorCode: 'Lỗi của Nguyễn Văn An 0912345678',
    }, {});
    assert.strictEqual(built.ok, true);
    assert.strictEqual(built.payload.clinicCode, 'guest');
    assert.strictEqual(built.payload.lastErrorCode, null);
    assert.strictEqual(built.payload.appVersion, 'unknown');
    assert.strictEqual(built.payload.currentTestId, 'none');
    assert.strictEqual(built.payload.workspace, 'unknown');
    assert.strictEqual(built.payload.viewport, '0x0');
    assert.strictEqual(built.payload.online, true);
    assert.strictEqual(built.payload.calibrated, false);
  });

  await ok('buildSafePayload chặn khi nội dung có PHI (không trả payload)', () => {
    const r = Sanitizer.buildSafePayload({
      category: 'ui',
      summary: 'Gọi 0912345678 bị treo',
      description: '',
    }, { clinicCode: 'cln_a' }, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.payload, undefined);
    assert.ok(hasType(r.findings, 'phone'));
  });

  // ---------- 4) Offline report sạch ----------
  await ok('buildCleanReport tạo JSON sạch để sao chép khi offline, chặn nếu có PHI', () => {
    const clean = Sanitizer.buildCleanReport({
      category: 'remote',
      summary: 'QR không hiện trên điện thoại',
      description: 'Điện thoại quét mã nhưng không mở trang.',
    }, {
      appVersion: '2.1.1',
      currentTestId: 'remote',
      workspace: 'diagnostic',
      online: false,
      calibrated: false,
      viewport: '390x844',
      clinicCode: 'guest',
      lastErrorCode: null,
      createdAt: { seconds: 1 },
    }, {});
    assert.strictEqual(clean.ok, true);
    const parsed = JSON.parse(clean.text);
    assert.strictEqual(parsed.clinicCode, 'guest');
    assert.strictEqual(parsed.viewport, '390x844');
    assert.strictEqual(typeof parsed.createdAt, 'string');
    assert.ok(!Number.isNaN(Date.parse(parsed.createdAt)));
    assert.strictEqual(Sanitizer.isValidPayloadKeys(parsed), true);

    const dirty = Sanitizer.buildCleanReport({
      category: 'remote',
      summary: 'Lỗi với bệnh nhân Nguyễn Văn An',
      description: '',
    }, { clinicCode: 'cln_a' }, { patientName: 'Nguyễn Văn An' });
    assert.strictEqual(dirty.ok, false);
    assert.strictEqual(dirty.text, undefined);
  });

  // ---------- 5) collectActivePhiContext ----------
  await ok('collectActivePhiContext đọc __currentExam, ô đang mở và cấu hình phòng khám', () => {
    const store = new Map();
    store.set('vision_clinic_settings', JSON.stringify({
      clinicName: 'Phòng khám Mắt Sáng Ngời',
      doctorName: 'BS Trần Thị Bình',
    }));
    const fakeRoot = {
      __currentExam: { patientName: 'Nguyễn Văn An', patientId: 'cln_a__0912345678_An_1990', phone: '0912345678' },
      document: {
        getElementById(id) {
          if (id === 'patient-name') return { value: 'Trần Bình' };
          if (id === 'input_phone') return { value: '0987654321' };
          return null;
        },
      },
      localStorage: {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
      },
      TenantStorage: {
        getJSON(k) {
          if (k === 'currentPatientName') return 'Lê Văn C';
          return null;
        },
      },
    };
    const ctx = Sanitizer.collectActivePhiContext(fakeRoot);
    assert.strictEqual(ctx.patientName, 'Nguyễn Văn An');
    assert.strictEqual(ctx.patientId, 'cln_a__0912345678_An_1990');
    assert.strictEqual(ctx.phone, '0912345678');
    assert.strictEqual(ctx.clinicName, 'Phòng khám Mắt Sáng Ngời');
    assert.strictEqual(ctx.doctorName, 'BS Trần Thị Bình');
  });

  await ok('sanitizeErrorCode chỉ nhận mã lỗi ngắn, không nhận message chứa PHI', () => {
    assert.strictEqual(Sanitizer.sanitizeErrorCode('auth/invalid-credential'), 'auth/invalid-credential');
    assert.strictEqual(Sanitizer.sanitizeErrorCode('permission-denied'), 'permission-denied');
    assert.strictEqual(Sanitizer.sanitizeErrorCode('Không lấy được token của benhnhan@example.com'), null);
    assert.strictEqual(Sanitizer.sanitizeErrorCode('message'), 'message');
    assert.strictEqual(Sanitizer.sanitizeErrorCode('0912345678'), null);
  });

  // ---------- 6) Tích hợp HTML / an toàn UI ----------
  await ok('index.html nạp sanitizer trước UI, sau tenant_auth, và có liên kết AGPL-3.0', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const iTenant = html.indexOf('js/tenant_auth.js');
    const iSan = html.indexOf('js/bug_report_sanitizer.js');
    const iUi = html.indexOf('js/bug_report_ui.js');
    const iExamMgr = html.indexOf('js/exam_session_manager.js');
    assert.ok(iTenant > -1 && iSan > -1 && iUi > -1, 'phải nạp đủ script báo lỗi');
    assert.ok(iSan < iUi, 'sanitizer phải nạp trước UI');
    assert.ok(iTenant < iSan, 'tenant_auth phải nạp trước sanitizer');
    assert.ok(iUi < iExamMgr, 'UI báo lỗi nạp trước exam_session_manager');
    assert.ok(/data-test="agpl-license-note"/.test(html), 'phải có liên kết AGPL-3.0 nhỏ gọn');
    assert.ok(/github\.com\/drthe92\/vneyechart/.test(html), 'phải có URL mã nguồn công khai');
  });

  await ok('home.html có chân trang AGPL-3.0 + link mã nguồn', () => {
    const html = fs.readFileSync(path.join(ROOT, 'home.html'), 'utf8');
    assert.ok(/data-test="home-agpl-footer"/.test(html));
    assert.ok(/AGPL-3\.0/.test(html));
    assert.ok(/github\.com\/drthe92\/vneyechart/.test(html));
  });

  await ok('bug_report_ui.js không thêm z-index số cứng và dùng modal token sẵn có', () => {
    const js = fs.readFileSync(path.join(ROOT, 'js/bug_report_ui.js'), 'utf8');
    assert.ok(!/zIndex\s*=\s*['"]?\d+/.test(js), 'không được gán z-index số cứng');
    assert.ok(!/z-index\s*:\s*\d+/.test(js), 'không được chèn z-index số cứng');
    assert.ok(/tenant-modal-overlay/.test(js), 'modal phải dùng lớp token --z-modal sẵn có');
    assert.ok(/BugReports/.test(js), 'form phải gửi tới collection BugReports');
  });

  console.log(`\n${passed}/${total} checks passed`);
  if (passed !== total) process.exitCode = 1;
})();
