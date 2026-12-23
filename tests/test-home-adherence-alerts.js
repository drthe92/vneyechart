#!/usr/bin/env node
/**
 * tests/test-home-adherence-alerts.js — G3 Đợt 0 (home_adherence.js).
 *  - Lọc phiên hợp lệ (<30s / interrupted), ngày tập theo phiên hoặc 50% mục tiêu.
 *  - adherence7dPct (chốt trần 100), gapDays từ phiên gần nhất / createdAt.
 *  - 5 mức cảnh báo đúng ngưỡng 3/7 ngày, 2 tuần <50%, reviewDate, ưu tiên CRITICAL_SAFETY.
 *  - buildReminderMessage không lộ PHI nhạy cảm.
 *  - generateIcsCalendar .ics hợp lệ RFC 5545, RRULE theo sessionsPerWeek, gấp dòng 75 octet.
 */
'use strict';

const assert = require('assert');

(async () => {
  const mod = await import('../js/home_adherence.js');
  const {
    computeAdherenceStats, classifyAlertLevel, classifyAlert, buildReminderMessage,
    generateIcsCalendar, isValidSession, localDayKey, calendarDaysBetween,
    ALERT_LEVELS, MIN_VALID_SESSION_SECONDS,
  } = mod;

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

  const DAY = 24 * 60 * 60 * 1000;
  // Mốc local cố định: 12:00 ngày 21/12/2026 (giờ máy chạy test).
  const NOW = new Date(2026, 11, 21, 12, 0, 0, 0).getTime();

  function dayMs(daysAgo, hour = 10) {
    const d = new Date(NOW);
    d.setDate(d.getDate() - daysAgo);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  }

  function fmtDate(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function makeDoc(overrides = {}) {
    return Object.assign({
      planId: 'ABCD234567',
      displayAlias: 'Bé A (HS-01)',
      clinicName: 'Phòng khám Mắt Cầu Vồng',
      patientId: 'P-001',
      createdAt: dayMs(30),
      reviewDate: '2027-02-15',
      schedule: {
        sessionsPerWeek: 5,
        targetSessionMinutes: 15,
        maxDailyMinutes: 30,
        warnGapDays: 3,
        alertGapDays: 7,
      },
      items: [{ itemId: 'item-1', moduleId: 'M1', order: 1, targetDurationMin: 8, params: {} }],
    }, overrides);
  }

  function makeLog(daysAgo, opts = {}) {
    const ts = opts.ts != null ? opts.ts : dayMs(daysAgo, opts.hour != null ? opts.hour : 10);
    return Object.assign({
      logId: `home-M1-${ts}-a3f9`,
      planId: 'ABCD234567',
      moduleId: 'M1',
      gameName: 'M1: Hứng hạt',
      durationSeconds: 180,
      passed: true,
      interrupted: false,
      symptom: { level: 'none', flags: [] },
      clientTimestampMs: ts,
      timestamp: ts,
    }, opts);
  }

  // ================================================================
  // 1. Phiên hợp lệ & ngày tập
  // ================================================================
  ok('isValidSession: >=30s và không interrupted mới hợp lệ', () => {
    assert.strictEqual(MIN_VALID_SESSION_SECONDS, 30);
    assert.strictEqual(isValidSession(makeLog(0, { durationSeconds: 30 })), true);
    assert.strictEqual(isValidSession(makeLog(0, { durationSeconds: 29.9 })), false);
    assert.strictEqual(isValidSession(makeLog(0, { durationSeconds: 120, interrupted: true })), false);
    assert.strictEqual(isValidSession(null), false);
  });

  ok('Lọc phiên <30s / interrupted; đếm validSessionCount & activeDays7 đúng', () => {
    const doc = makeDoc();
    const logs = [
      makeLog(0, { durationSeconds: 180 }),                 // hợp lệ hôm nay
      makeLog(0, { durationSeconds: 20, ts: dayMs(0, 11) }), // <30s, không tính valid
      makeLog(1, { durationSeconds: 120 }),                 // hợp lệ hôm qua
      makeLog(2, { durationSeconds: 300, interrupted: true }), // ngắt ngang
      makeLog(3, { durationSeconds: 45 }),                  // hợp lệ 3 ngày trước
    ];
    const st = computeAdherenceStats(doc, logs, NOW);
    assert.strictEqual(st.totalSessions, 5);
    assert.strictEqual(st.validSessionCount, 3);
    assert.strictEqual(st.activeDays7, 3);
    assert.strictEqual(st.adherence7dPct, 60, '3/5 → 60%');
    assert.strictEqual(st.gapDays, 0);
    assert.strictEqual(st.lastValidSessionMs, dayMs(0, 10));
    assert.strictEqual(st.todaySeconds >= 200, true, 'tổng thời lượng hôm nay gồm mọi phiên');
  });

  ok('Ngày tập nhờ tổng thời lượng >= 50% targetSessionMinutes (nhiều phiên ngắn)', () => {
    const doc = makeDoc();
    doc.schedule = { ...doc.schedule, targetSessionMinutes: 1 }; // 50% = 30s
    const logs = [
      makeLog(0, { durationSeconds: 15, ts: dayMs(0, 9) }),
      makeLog(0, { durationSeconds: 15, ts: dayMs(0, 10) }),
    ];
    const st = computeAdherenceStats(doc, logs, NOW);
    assert.strictEqual(st.validSessionCount, 0, 'từng phiên <30s không phải phiên hợp lệ');
    assert.strictEqual(st.activeDays7, 1, 'đủ 30s = 50% mục tiêu → vẫn tính ngày tập');
    assert.strictEqual(st.adherence7dPct, 20, '1/5 → 20%');

    // 29s không đủ 50%.
    const st2 = computeAdherenceStats(doc, [
      makeLog(0, { durationSeconds: 14, ts: dayMs(0, 9) }),
      makeLog(0, { durationSeconds: 15, ts: dayMs(0, 10) }),
    ], NOW);
    assert.strictEqual(st2.activeDays7, 0);
  });

  ok('adherence7dPct chốt trần 100% và chỉ tính 7 ngày trượt gần nhất', () => {
    const doc = makeDoc({ schedule: { ...makeDoc().schedule, sessionsPerWeek: 2 } });
    const logs7 = [makeLog(0), makeLog(1)];
    const st = computeAdherenceStats(doc, logs7, NOW);
    assert.strictEqual(st.activeDays7, 2);
    assert.strictEqual(st.adherence7dPct, 100, '2/2 = 100%');

    // 7 ngày tập liên tục, sessionsPerWeek=2 → 350% chốt 100.
    const logsAll = Array.from({ length: 7 }, (_, i) => makeLog(i));
    assert.strictEqual(computeAdherenceStats(doc, logsAll, NOW).adherence7dPct, 100);

    // Log 8 ngày trước không tính vào 7 ngày trượt nhưng tính vào prev 7 ngày.
    const stPrev = computeAdherenceStats(doc, [makeLog(8)], NOW);
    assert.strictEqual(stPrev.activeDays7, 0);
    assert.strictEqual(stPrev.activeDaysPrev7, 1);
    assert.strictEqual(stPrev.adherence7dPct, 0);
    assert.strictEqual(stPrev.adherencePrev7dPct, 50);
  });

  ok('gapDays: tính từ phiên hợp lệ gần nhất hoặc createdAt nếu chưa có phiên', () => {
    const doc = makeDoc();
    assert.strictEqual(computeAdherenceStats(doc, [], NOW).gapDays,
      calendarDaysBetween(NOW, doc.createdAt));
    assert.strictEqual(computeAdherenceStats(doc, [], NOW).gapDays, 30);
    assert.strictEqual(computeAdherenceStats(doc, [makeLog(4)], NOW).gapDays, 4);
    assert.strictEqual(computeAdherenceStats(doc, [makeLog(8)], NOW).gapDays, 8);
    // Phiên hôm qua + phiên <30s hôm nay → vẫn tính từ phiên hợp lệ hôm qua.
    const st = computeAdherenceStats(doc, [makeLog(1), makeLog(0, { durationSeconds: 10 })], NOW);
    assert.strictEqual(st.gapDays, 1);
    assert.strictEqual(localDayKey(dayMs(0)), localDayKey(NOW));
  });

  // ================================================================
  // 2. Phân loại 5 mức cảnh báo
  // ================================================================
  ok('CRITICAL_SAFETY: stop trong 14 ngày, 2 mild liên tiếp, 3 interrupted liên tiếp', () => {
    const doc = makeDoc();
    // stop hôm nay → CRITICAL, kể cả tuân thủ đủ.
    const stopLogs = [makeLog(0), makeLog(0, { ts: dayMs(0, 11), symptom: { level: 'stop', flags: ['diplopia'] } })];
    const stStop = computeAdherenceStats(doc, stopLogs, NOW);
    assert.strictEqual(stStop.hasRecentStop, true);
    assert.strictEqual(classifyAlertLevel(stStop, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);

    // stop 15 ngày trước không còn trong cửa sổ 14 ngày.
    const oldStop = computeAdherenceStats(doc, [
      makeLog(0), makeLog(15, { symptom: { level: 'stop', flags: ['headache'] } }),
    ], NOW);
    assert.strictEqual(oldStop.hasRecentStop, false);
    assert.notStrictEqual(classifyAlertLevel(oldStop, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);

    // 2 mild liên tiếp (cuối chuỗi).
    const mildLogs = [
      makeLog(1), makeLog(0, { ts: dayMs(0, 9), symptom: { level: 'mild', flags: ['eye_strain'] } }),
      makeLog(0, { ts: dayMs(0, 10), symptom: { level: 'mild', flags: ['eye_strain'] } }),
    ];
    const stMild = computeAdherenceStats(doc, mildLogs, NOW);
    assert.strictEqual(stMild.consecutiveMild, 2);
    assert.strictEqual(classifyAlertLevel(stMild, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);
    // 1 mild duy nhất không đủ CRITICAL.
    const oneMild = computeAdherenceStats(doc, [
      makeLog(0), makeLog(0, { ts: dayMs(0, 11), symptom: { level: 'mild', flags: ['eye_strain'] } }),
    ], NOW);
    assert.notStrictEqual(classifyAlertLevel(oneMild, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);

    // 3 phiên interrupted liên tiếp.
    const intr3 = [makeLog(2), makeLog(1, { interrupted: true }), makeLog(0, { interrupted: true, ts: dayMs(0, 9) }),
      makeLog(0, { interrupted: true, ts: dayMs(0, 10) })];
    const stIntr = computeAdherenceStats(doc, intr3, NOW);
    assert.strictEqual(stIntr.consecutiveInterrupted, 3);
    assert.strictEqual(classifyAlertLevel(stIntr, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);
    const intr2 = computeAdherenceStats(doc, [makeLog(0), makeLog(0, { ts: dayMs(0, 11), interrupted: true })], NOW);
    assert.strictEqual(intr2.consecutiveInterrupted, 1);
    assert.notStrictEqual(classifyAlertLevel(intr2, doc, NOW), ALERT_LEVELS.CRITICAL_SAFETY);
  });

  ok('DROPOUT_ALERT: gap >= 7 ngày HOẶC 2 tuần liên tiếp < 50%', () => {
    const doc = makeDoc();
    const prevOk = [makeLog(8), makeLog(9), makeLog(10)]; // prev7d >= 50%
    const gap6 = computeAdherenceStats(doc, [makeLog(6), ...prevOk], NOW);
    assert.strictEqual(gap6.gapDays, 6);
    assert.strictEqual(classifyAlertLevel(gap6, doc, NOW), ALERT_LEVELS.MISSED_WARN);
    const gap7 = computeAdherenceStats(doc, [makeLog(7)], NOW);
    assert.strictEqual(classifyAlertLevel(gap7, doc, NOW), ALERT_LEVELS.DROPOUT_ALERT);
    const gap8 = computeAdherenceStats(doc, [makeLog(8)], NOW);
    assert.strictEqual(classifyAlertLevel(gap8, doc, NOW), ALERT_LEVELS.DROPOUT_ALERT);

    // 2 tuần < 50%: không log, createdAt hôm qua (gap 1 < 3) vẫn DROPOUT.
    const fresh = makeDoc({ createdAt: dayMs(1) });
    const stNone = computeAdherenceStats(fresh, [], NOW);
    assert.strictEqual(stNone.gapDays, 1);
    assert.strictEqual(stNone.adherence7dPct, 0);
    assert.strictEqual(stNone.adherencePrev7dPct, 0);
    assert.strictEqual(classifyAlertLevel(stNone, fresh, NOW), ALERT_LEVELS.DROPOUT_ALERT);

    // Chỉ 7 ngày < 50% còn prev >= 50% → không DROPOUT (dùng ngưỡng gap rộng để cô lập).
    const wide = makeDoc({
      schedule: {
        sessionsPerWeek: 5, targetSessionMinutes: 15, maxDailyMinutes: 30,
        warnGapDays: 20, alertGapDays: 30,
      },
    });
    const logsPrev = [makeLog(7), makeLog(8), makeLog(9)]; // prev7d = 3/5 = 60%, 7d = 0%
    const stPrev = computeAdherenceStats(wide, logsPrev, NOW);
    assert.strictEqual(stPrev.adherence7dPct, 0);
    assert.strictEqual(stPrev.adherencePrev7dPct, 60);
    assert.strictEqual(classifyAlertLevel(stPrev, wide, NOW), ALERT_LEVELS.MISSED_WARN);
  });

  ok('MISSED_WARN: gap >= 3 ngày HOẶC adherence7dPct < 70%', () => {
    const doc = makeDoc();
    const prevOk = [makeLog(8), makeLog(9), makeLog(10)]; // prev7d = 60%, tránh luật 2 tuần <50%
    const gap2 = computeAdherenceStats(doc, [makeLog(2), ...prevOk], NOW);
    // 1 ngày tập / 5 = 20% < 70% → MISSED_WARN dù gap 2 < 3.
    assert.strictEqual(gap2.adherence7dPct, 20);
    assert.strictEqual(classifyAlertLevel(gap2, doc, NOW), ALERT_LEVELS.MISSED_WARN);

    const gap3 = computeAdherenceStats(doc, [makeLog(3), ...prevOk], NOW);
    assert.strictEqual(gap3.gapDays, 3);
    assert.strictEqual(classifyAlertLevel(gap3, doc, NOW), ALERT_LEVELS.MISSED_WARN);

    // Đủ tuân thủ (3/3 = 100%) và gap 0 → không MISSED_WARN.
    const okDoc = makeDoc({ schedule: { ...doc.schedule, sessionsPerWeek: 3 } });
    const stOk = computeAdherenceStats(okDoc, [makeLog(0), makeLog(1), makeLog(2)], NOW);
    assert.strictEqual(stOk.adherence7dPct, 100);
    assert.strictEqual(classifyAlertLevel(stOk, okDoc, NOW), ALERT_LEVELS.ON_TRACK);
  });

  ok('REVIEW_DUE: còn <=3 ngày tới reviewDate; ON_TRACK khi xa hạn & đủ tuân thủ', () => {
    const base = makeDoc({
      schedule: {
        sessionsPerWeek: 2, targetSessionMinutes: 15, maxDailyMinutes: 30,
        warnGapDays: 3, alertGapDays: 7,
      },
    });
    const logs = [makeLog(0), makeLog(1)];
    const st = computeAdherenceStats(base, logs, NOW);
    assert.strictEqual(classifyAlertLevel(st, base, NOW), ALERT_LEVELS.ON_TRACK);

    const due2 = makeDoc({ ...base, reviewDate: fmtDate(dayMs(-2)) }); // 2 ngày tới
    assert.strictEqual(classifyAlertLevel(st, due2, NOW), ALERT_LEVELS.REVIEW_DUE);
    const due3 = makeDoc({ ...base, reviewDate: fmtDate(dayMs(-3)) }); // 3 ngày tới
    assert.strictEqual(classifyAlertLevel(st, due3, NOW), ALERT_LEVELS.REVIEW_DUE);
    const due4 = makeDoc({ ...base, reviewDate: fmtDate(dayMs(-4)) }); // 4 ngày tới
    assert.strictEqual(classifyAlertLevel(st, due4, NOW), ALERT_LEVELS.ON_TRACK);
    const overdue = makeDoc({ ...base, reviewDate: fmtDate(dayMs(1)) }); // quá 1 ngày
    assert.strictEqual(classifyAlertLevel(st, overdue, NOW), ALERT_LEVELS.REVIEW_DUE);
  });

  ok('Ưu tiên CRITICAL_SAFETY > DROPOUT > MISSED > REVIEW_DUE > ON_TRACK', () => {
    const doc = makeDoc({ reviewDate: fmtDate(dayMs(-1)) });
    const critical = computeAdherenceStats(doc, [
      makeLog(8), makeLog(0, { symptom: { level: 'stop', flags: ['dizziness'] } }),
    ], NOW);
    assert.strictEqual(critical.gapDays, 0);
    const detail = classifyAlert(critical, doc, NOW);
    assert.strictEqual(detail.level, 'CRITICAL_SAFETY');
    assert.strictEqual(detail.priority, 0);
    assert.ok(detail.reasons.length > 0);

    // Gap 8 + reviewDate gần → DROPOUT wins over REVIEW_DUE.
    const gap8 = computeAdherenceStats(doc, [makeLog(8)], NOW);
    assert.strictEqual(classifyAlertLevel(gap8, doc, NOW), ALERT_LEVELS.DROPOUT_ALERT);

    // Không có log nhưng gap 0 (createdAt hôm nay) & reviewDate 1 ngày tới:
    // 2 tuần <50% → DROPOUT wins over REVIEW_DUE.
    const fresh = makeDoc({ ...doc, createdAt: dayMs(0) });
    const stFresh = computeAdherenceStats(fresh, [], NOW);
    assert.strictEqual(stFresh.gapDays, 0);
    assert.strictEqual(classifyAlertLevel(stFresh, fresh, NOW), ALERT_LEVELS.DROPOUT_ALERT);
  });

  // ================================================================
  // 3. buildReminderMessage
  // ================================================================
  ok('buildReminderMessage: tiếng Việt, có alias/clinic, không lộ patientId/phone', () => {
    const doc = makeDoc({ phone: '0912345678' });
    const logs = [makeLog(8)];
    const st = computeAdherenceStats(doc, logs, NOW);
    const msg = buildReminderMessage(doc, st, undefined, NOW);
    assert.ok(msg.includes('Bé A (HS-01)'), msg);
    assert.ok(msg.includes('Phòng khám Mắt Cầu Vồng'), msg);
    assert.ok(!msg.includes('P-001'), 'không lộ patientId');
    assert.ok(!msg.includes('0912345678'), 'không lộ phone');

    const critical = computeAdherenceStats(doc, [
      makeLog(0, { symptom: { level: 'stop', flags: ['headache'] } }),
    ], NOW);
    const msgCrit = buildReminderMessage(doc, critical, ALERT_LEVELS.CRITICAL_SAFETY, NOW);
    assert.ok(/tạm dừng/i.test(msgCrit), msgCrit);

    const drop = buildReminderMessage(doc, st, ALERT_LEVELS.DROPOUT_ALERT, NOW);
    assert.ok(/nghỉ 8 ngày/i.test(drop), drop);
  });

  // ================================================================
  // 4. generateIcsCalendar
  // ================================================================
  ok('generateIcsCalendar: RFC 5545 đầy đủ, CRLF, UID ổn định, RRULE BYDAY đúng', () => {
    const ics = generateIcsCalendar({
      planId: 'ABCD234567',
      accessId: 'c'.repeat(32),
      title: 'Nhắc tập tại nhà, bé A; 15 phút',
      description: 'Bài M1; M7\nNgồi thẳng',
      schedule: { sessionsPerWeek: 3, targetSessionMinutes: 15 },
      startDate: '2027-01-04',
      hour: 18,
      minute: 30,
      now: NOW,
    });
    assert.ok(ics.endsWith('\r\n'));
    assert.ok(!/[^\r]\n/.test(ics), 'chỉ dùng CRLF');
    const lines = ics.split('\r\n');
    ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vision Therapy WebApp//Home Therapy//VI',
      'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', 'END:VEVENT',
      'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'END:VALARM', 'END:VCALENDAR']
      .forEach((l) => assert.ok(lines.includes(l), `thiếu dòng ${l}`));
    assert.ok(ics.includes('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'));
    assert.ok(ics.includes('DURATION:PT15M'));
    assert.ok(ics.includes('UID:ABCD234567-'), 'UID chứa planId');
    assert.ok(ics.includes('SUMMARY:Nhắc tập tại nhà\\, bé A\\; 15 phút'), 'escape dấu phẩy/chấm phẩy');
    assert.ok(ics.includes('Ngồi thẳng'));

    // DTSTART UTC khớp giờ local 18:30 ngày 04/01/2027.
    const expectedStart = new Date(2027, 0, 4, 18, 30, 0, 0);
    const p = (n) => String(n).padStart(2, '0');
    const expUtc = `${expectedStart.getUTCFullYear()}${p(expectedStart.getUTCMonth() + 1)}`
      + `${p(expectedStart.getUTCDate())}T${p(expectedStart.getUTCHours())}`
      + `${p(expectedStart.getUTCMinutes())}${p(expectedStart.getUTCSeconds())}Z`;
    assert.ok(ics.includes(`DTSTART:${expUtc}`), `DTSTART sai (mong ${expUtc})`);

    // DTSTAMP từ now.
    const nowD = new Date(NOW);
    const expStamp = `${nowD.getUTCFullYear()}${p(nowD.getUTCMonth() + 1)}${p(nowD.getUTCDate())}`
      + `T${p(nowD.getUTCHours())}${p(nowD.getUTCMinutes())}${p(nowD.getUTCSeconds())}Z`;
    assert.ok(ics.includes(`DTSTAMP:${expStamp}`));

    // Mọi dòng <= 75 octet UTF-8.
    lines.forEach((l) => {
      assert.ok(Buffer.byteLength(l, 'utf8') <= 75, `dòng > 75 octet: ${l}`);
    });

    // Số BYDAY = sessionsPerWeek với 1..7.
    for (let n = 1; n <= 7; n++) {
      const out = generateIcsCalendar({
        planId: 'ABCD234567', schedule: { sessionsPerWeek: n, targetSessionMinutes: 10 },
        startDate: '2027-01-04', now: NOW,
      });
      const m = out.match(/RRULE:FREQ=WEEKLY;BYDAY=([A-Z,]+)/);
      assert.ok(m, `thiếu RRULE với n=${n}`);
      assert.strictEqual(m[1].split(',').length, n, `BYDAY n=${n}`);
    }

    // Gấp dòng thực sự kích hoạt với mô tả dài tiếng Việt.
    const longIcs = generateIcsCalendar({
      planId: 'ABCD234567',
      title: 'Nhắc tập tại nhà',
      description: 'Tập trung nhìn rõ hình ảnh, '.repeat(10),
      schedule: { sessionsPerWeek: 5, targetSessionMinutes: 15 },
      startDate: '2027-01-04',
      now: NOW,
    });
    const longLines = longIcs.split('\r\n');
    assert.ok(longLines.some((l) => l.startsWith(' ')), 'phải có dòng nối (folding)');
    longLines.forEach((l) => assert.ok(Buffer.byteLength(l, 'utf8') <= 75));
    // Ghép lại dòng nối thì khôi phục đúng nội dung.
    const unfolded = longIcs.replace(/\r\n /g, '');
    assert.ok(unfolded.includes('Tập trung nhìn rõ hình ảnh'));
  });

  console.log(`\n=== G3 Đợt 0 adherence: ${passed}/${total} PASS ===`);
  if (passed !== total) process.exitCode = 1;
})();
