/**
 * pwa_update_policy.js — Chính sách "phiên khám nào được phép chặn tự cập nhật PWA".
 *
 * Tách khỏi pwa_lifecycle.js để unit-test được (tests/test-pwa-update-policy.js)
 * và để quy tắc "khi nào kiosk coi là rảnh" nằm gọn một chỗ, dễ rà soát.
 *
 * Vì sao cần: SW mới chỉ activate khi trang gửi SKIP_WAITING, và trang chỉ gửi
 * khi kiosk rảnh. Trước đây `window.__currentExam != null` là chặn TUYỆT ĐỐI:
 * một phiên khám ẩn danh hoặc phiên cũ được khôi phục từ localStorage (mở máy
 * nhiều ngày) giữ cờ này mãi → SW mới không bao giờ activate → kiosk offline
 * tiếp tục phục vụ App Shell cũ (menu cũ, ETDRS thiếu CSS/optotype).
 *
 * Quy tắc (fail-safe: không chắc thì KHÔNG cắt phiên khám):
 *   - Không có phiên khám                → không chặn.
 *   - Phiên ẩn danh                      → không chặn (không phải hồ sơ bệnh nhân).
 *   - Phiên quá cũ/quá hạn (DEFAULT_LIMITS) → không chặn.
 *   - Còn lại: phiên khám thật đang dùng → CHẶN tự reload tuyệt đối.
 *
 * Quyền riêng tư: chỉ đọc cờ trong RAM (patientId/patientName/startTime/updatedAt)
 * để so sánh; KHÔNG ghi log, KHÔNG lưu trữ, KHÔNG gửi đi đâu.
 */
(function attachPwaUpdatePolicy(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PwaUpdatePolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildPolicy() {
  'use strict';

  /**
   * Ngưỡng mặc định. Đánh đổi: phiên khám thật kéo dài quá các ngưỡng này sẽ
   * được coi là "bỏ quên" và có thể bị tự tải lại khi kiosk đã rảnh 60 giây,
   * không có modal và outbox không ghi. Chọn ngưỡng đủ rộng để ca khám thật
   * không chạm tới, nhưng hữu hạn để không treo cập nhật vĩnh viễn.
   */
  const DEFAULT_LIMITS = Object.freeze({
    // Không có bản ghi/ghi phiên nào trong 6 giờ → phiên bị bỏ quên.
    maxInactiveMs: 6 * 60 * 60 * 1000,
    // Phiên mở liên tục quá 12 giờ → vượt mọi ca khám thực tế.
    maxSessionAgeMs: 12 * 60 * 60 * 1000,
  });

  const ANONYMOUS_NAME = /^ẩn danh$/i;
  const ANONYMOUS_ID_PREFIX = 'ANON_';

  function resolveLimits(limits) {
    if (!limits || typeof limits !== 'object') return DEFAULT_LIMITS;
    return {
      maxInactiveMs: Number(limits.maxInactiveMs) > 0
        ? Number(limits.maxInactiveMs)
        : DEFAULT_LIMITS.maxInactiveMs,
      maxSessionAgeMs: Number(limits.maxSessionAgeMs) > 0
        ? Number(limits.maxSessionAgeMs)
        : DEFAULT_LIMITS.maxSessionAgeMs,
    };
  }

  /** Phiên "Khám ẩn danh": ID do app sinh (ANON_xxxxxx) hoặc tên mặc định. */
  function isAnonymousExam(exam) {
    if (!exam || typeof exam !== 'object') return false;
    const id = typeof exam.patientId === 'string' ? exam.patientId : '';
    if (id.indexOf(ANONYMOUS_ID_PREFIX) === 0) return true;
    const name = typeof exam.patientName === 'string'
      ? exam.patientName.normalize('NFC').trim()
      : '';
    return ANONYMOUS_NAME.test(name);
  }

  /**
   * Phiên cũ/quá hạn: không có mốc thời gian, hoặc quá lâu không ghi gì,
   * hoặc mở liên tục quá maxSessionAgeMs.
   */
  function isStaleExam(exam, now, limits) {
    if (!exam || typeof exam !== 'object') return false;
    const cfg = resolveLimits(limits);
    const t = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const start = Number(exam.startTime) || 0;
    const updated = Number(exam.updatedAt) || 0;
    const lastTouched = Math.max(start, updated);

    // Không có startTime/updatedAt → dữ liệu khôi phục hỏng/không xác định.
    if (lastTouched <= 0) return true;
    if (t - lastTouched >= cfg.maxInactiveMs) return true;
    if (start > 0 && t - start >= cfg.maxSessionAgeMs) return true;
    return false;
  }

  /**
   * Phân loại phiên cho quyết định cập nhật:
   *   'none' | 'anonymous' | 'stale' | 'active'
   */
  function classifyExamUpdate(exam, now, limits) {
    if (!exam || typeof exam !== 'object') return 'none';
    if (isAnonymousExam(exam)) return 'anonymous';
    if (isStaleExam(exam, now, limits)) return 'stale';
    return 'active';
  }

  /** Chỉ phiên khám THẬT đang dùng mới được chặn tự cập nhật. */
  function shouldBlockAutoUpdate(exam, now, limits) {
    return classifyExamUpdate(exam, now, limits) === 'active';
  }

  return {
    DEFAULT_LIMITS,
    isAnonymousExam,
    isStaleExam,
    classifyExamUpdate,
    shouldBlockAutoUpdate,
  };
});
