#!/usr/bin/env node
/**
 * test-pwa-update-policy.js — Unit test cho quy tắc "phiên khám nào được chặn
 * tự cập nhật PWA" (js/pwa_update_policy.js).
 *
 * Bối cảnh: SW mới chỉ activate khi trang gửi SKIP_WAITING. Nếu một phiên khám
 * ẩn danh hoặc phiên cũ khôi phục từ localStorage giữ `window.__currentExam`
 * mãi, kiosk offline sống vĩnh viễn với App Shell cũ (menu cũ, ETDRS thiếu
 * CSS/optotype). Test này khóa lại các nhánh:
 *   - phiên thật đang dùng  → CHẶN (tuyệt đối không cắt ngang phiên đo)
 *   - phiên ẩn danh         → KHÔNG chặn
 *   - phiên cũ/quá hạn      → KHÔNG chặn
 */
'use strict';

const assert = require('assert');
const policy = require('../js/pwa_update_policy.js');

const NOW = 1_800_000_000_000; // mốc cố định, không phụ thuộc đồng hồ máy
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

const limits = policy.DEFAULT_LIMITS;

test('không có phiên khám → không chặn (kiosk rảnh)', () => {
  assert.strictEqual(policy.classifyExamUpdate(null, NOW), 'none');
  assert.strictEqual(policy.shouldBlockAutoUpdate(null, NOW), false);
  assert.strictEqual(policy.shouldBlockAutoUpdate(undefined, NOW), false);
});

test('phiên khám thật đang dùng (vừa ghi bản ghi) → CHẶN', () => {
  const exam = {
    patientId: '0901234567_NGUYEN_VAN_A_1980',
    patientName: 'Nguyễn Văn A',
    startTime: NOW - 20 * MINUTE,
    updatedAt: NOW - 2 * MINUTE,
  };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'active');
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), true);
});

test('phiên khám thật mới mở, chưa có updatedAt → CHẶN', () => {
  const exam = {
    patientId: '0901234567_NGUYEN_VAN_A_1980',
    patientName: 'Nguyễn Văn A',
    startTime: NOW - 30 * MINUTE,
  };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'active');
});

test('phiên ẩn danh theo ID ANON_ → KHÔNG chặn', () => {
  const exam = {
    patientId: 'ANON_483920_ẨN DANH_1900',
    patientName: 'Ẩn danh',
    startTime: NOW - 5 * MINUTE,
    updatedAt: NOW - MINUTE,
  };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'anonymous');
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), false);
});

test('phiên ẩn danh chỉ theo tên (ID lạ) → KHÔNG chặn', () => {
  assert.strictEqual(
    policy.shouldBlockAutoUpdate({ patientName: ' Ẩn danh ', startTime: NOW - MINUTE }, NOW),
    false
  );
  assert.strictEqual(
    policy.shouldBlockAutoUpdate({ patientName: 'ẨN DANH', startTime: NOW - MINUTE }, NOW),
    false
  );
});

test('phiên khôi phục quá lâu không ghi (quá maxInactiveMs) → KHÔNG chặn', () => {
  const exam = {
    patientId: '0901234567_NGUYEN_VAN_A_1980',
    patientName: 'Nguyễn Văn A',
    startTime: NOW - limits.maxInactiveMs - MINUTE,
    updatedAt: NOW - limits.maxInactiveMs - MINUTE,
  };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'stale');
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), false);
});

test('phiên mở liên tục quá maxSessionAgeMs → KHÔNG chặn', () => {
  const exam = {
    patientId: '0901234567_NGUYEN_VAN_A_1980',
    patientName: 'Nguyễn Văn A',
    startTime: NOW - limits.maxSessionAgeMs - MINUTE,
    updatedAt: NOW - MINUTE,
  };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'stale');
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), false);
});

test('phiên không có mốc thời gian (dữ liệu khôi phục hỏng) → KHÔNG chặn', () => {
  const exam = { patientId: '0901234567_NGUYEN_VAN_A_1980', patientName: 'Nguyễn Văn A' };
  assert.strictEqual(policy.classifyExamUpdate(exam, NOW), 'stale');
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), false);
});

test('ngưỡng tùy biến được (dùng cho test/ cấu hình tương lai)', () => {
  const exam = {
    patientId: '0901234567_NGUYEN_VAN_A_1980',
    patientName: 'Nguyễn Văn A',
    startTime: NOW - 2 * HOUR,
    updatedAt: NOW - 90 * MINUTE,
  };
  assert.strictEqual(policy.shouldBlockAutoUpdate(exam, NOW), true);
  assert.strictEqual(
    policy.shouldBlockAutoUpdate(exam, NOW, { maxInactiveMs: HOUR, maxSessionAgeMs: 4 * HOUR }),
    false
  );
});

test('ngưỡng mặc định đủ rộng cho ca khám thật, nhưng hữu hạn', () => {
  assert.strictEqual(Number.isFinite(limits.maxInactiveMs), true);
  assert.strictEqual(Number.isFinite(limits.maxSessionAgeMs), true);
  assert.ok(limits.maxInactiveMs >= 2 * HOUR);
  assert.ok(limits.maxSessionAgeMs >= 8 * HOUR);
});

console.log(`\nPWA update policy: ALL PASS (${passed} nhóm kiểm tra)`);
