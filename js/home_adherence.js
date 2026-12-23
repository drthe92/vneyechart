/**
 * home_adherence.js — Thuật toán tuân thủ & cảnh báo bỏ tập tại nhà (hàm thuần).
 *
 * SPEC G3 §3.3:
 *  - Phiên hợp lệ: interrupted !== true VÀ durationSeconds >= 30.
 *  - Ngày tập: có ≥1 phiên hợp lệ HOẶC tổng thời lượng ngày >= 50% targetSessionMinutes.
 *  - adherence7dPct = min(100, round(validDaysLast7 / sessionsPerWeek * 100)).
 *  - gapDays = số ngày lịch kể từ phiên hợp lệ gần nhất (hoặc createdAt nếu chưa có).
 *  - 5 mức cảnh báo ưu tiên:
 *      CRITICAL_SAFETY > DROPOUT_ALERT > MISSED_WARN > REVIEW_DUE > ON_TRACK.
 *  - generateIcsCalendar() sinh lịch nhắc lặp lại RFC 5545 hoàn toàn ở client.
 */

export const MIN_VALID_SESSION_SECONDS = 30;

export const ALERT_LEVELS = Object.freeze({
  CRITICAL_SAFETY: 'CRITICAL_SAFETY',
  DROPOUT_ALERT: 'DROPOUT_ALERT',
  MISSED_WARN: 'MISSED_WARN',
  REVIEW_DUE: 'REVIEW_DUE',
  ON_TRACK: 'ON_TRACK',
});

export const ALERT_LABELS = Object.freeze({
  CRITICAL_SAFETY: 'Khẩn an toàn',
  DROPOUT_ALERT: 'Bỏ tập',
  MISSED_WARN: 'Có nguy cơ bỏ tập',
  REVIEW_DUE: 'Đến hẹn tái khám',
  ON_TRACK: 'Đạt tiến độ',
});

export const ALERT_PRIORITY = Object.freeze({
  CRITICAL_SAFETY: 0,
  DROPOUT_ALERT: 1,
  MISSED_WARN: 2,
  REVIEW_DUE: 3,
  ON_TRACK: 4,
});

export const DEFAULT_SCHEDULE = Object.freeze({
  sessionsPerWeek: 5,
  targetSessionMinutes: 15,
  maxDailyMinutes: 30,
  warnGapDays: 3,
  alertGapDays: 7,
});

const DAY_MS = 24 * 60 * 60 * 1000;

// ================================================================
//  Thời gian local
// ================================================================
export function toMillis(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (value instanceof Date) return value.getTime();
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function localDayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function startOfLocalDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Số ngày lịch local từ bMs tới aMs (aMs - bMs theo ngày lịch). */
export function calendarDaysBetween(aMs, bMs) {
  return Math.round((startOfLocalDay(aMs) - startOfLocalDay(bMs)) / DAY_MS);
}

function shiftLocalDayKey(ms, deltaDays) {
  const d = new Date(startOfLocalDay(ms));
  d.setDate(d.getDate() + deltaDays);
  return localDayKey(d.getTime());
}

function normalizeSchedule(schedule) {
  const s = schedule && typeof schedule === 'object' ? schedule : {};
  const sessionsPerWeek = Number.isInteger(s.sessionsPerWeek)
    ? Math.min(7, Math.max(1, s.sessionsPerWeek))
    : DEFAULT_SCHEDULE.sessionsPerWeek;
  const targetSessionMinutes = Number(s.targetSessionMinutes) > 0
    ? Number(s.targetSessionMinutes) : DEFAULT_SCHEDULE.targetSessionMinutes;
  const maxDailyMinutes = Number(s.maxDailyMinutes) > 0
    ? Math.min(45, Number(s.maxDailyMinutes)) : DEFAULT_SCHEDULE.maxDailyMinutes;
  const warnGapDays = Number(s.warnGapDays) > 0 ? Number(s.warnGapDays) : DEFAULT_SCHEDULE.warnGapDays;
  const alertGapDays = Number(s.alertGapDays) > 0 ? Number(s.alertGapDays) : DEFAULT_SCHEDULE.alertGapDays;
  return { sessionsPerWeek, targetSessionMinutes, maxDailyMinutes, warnGapDays, alertGapDays };
}

function logTimestamp(log) {
  if (!log || typeof log !== 'object') return 0;
  if (typeof log.clientTimestampMs === 'number' && Number.isFinite(log.clientTimestampMs)) {
    return log.clientTimestampMs;
  }
  return toMillis(log.timestamp) || toMillis(log.createdAt);
}

function normalizeLogs(logs) {
  const list = Array.isArray(logs) ? logs.slice() : [];
  return list
    .filter((l) => l && typeof l === 'object')
    .map((l) => ({
      raw: l,
      ts: logTimestamp(l),
      durationSeconds: Math.max(0, Number(l.durationSeconds) || 0),
      interrupted: l.interrupted === true,
      symptomLevel: l.symptom && typeof l.symptom === 'object' ? l.symptom.level : undefined,
      logId: l.logId || l.id || '',
    }))
    .filter((l) => l.ts > 0)
    .sort((a, b) => (a.ts - b.ts) || String(a.logId).localeCompare(String(b.logId)));
}

/** Phiên hợp lệ để tính tuân thủ: không interrupted và >= 30 giây. */
export function isValidSession(log) {
  return !!log && log.interrupted !== true
    && Number(log.durationSeconds) >= MIN_VALID_SESSION_SECONDS;
}

// ================================================================
//  computeAdherenceStats
// ================================================================
/**
 * @param {object} doc Access/plan document (dùng schedule, createdAt, reviewDate).
 * @param {object[]} logs Danh sách log HomePlans/.../logs.
 * @param {number} [now]
 */
export function computeAdherenceStats(doc, logs = [], now = Date.now()) {
  const schedule = normalizeSchedule(doc && doc.schedule);
  const entries = normalizeLogs(logs);
  const createdMs = toMillis(doc && doc.createdAt) || now;

  const dayStats = new Map(); // dayKey -> { validCount, seconds }
  let lastValidMs = 0;
  let validSessionCount = 0;

  for (const e of entries) {
    const key = localDayKey(e.ts);
    const cur = dayStats.get(key) || { validCount: 0, seconds: 0, allSeconds: 0 };
    if (!e.interrupted) {
      cur.seconds += e.durationSeconds;
      cur.allSeconds += e.durationSeconds;
    } else {
      cur.allSeconds += e.durationSeconds;
    }
    if (isValidSession(e.raw)) {
      cur.validCount += 1;
      validSessionCount += 1;
      if (e.ts > lastValidMs) lastValidMs = e.ts;
    }
    dayStats.set(key, cur);
  }

  // Ngày tập = có ≥1 phiên hợp lệ HOẶC tổng thời lượng (không interrupted)
  // trong ngày đạt ≥ 50% targetSessionMinutes.
  const halfTargetSeconds = (schedule.targetSessionMinutes * 60) / 2;
  const activeDayKeys = new Set();
  dayStats.forEach((st, key) => {
    if (st.validCount >= 1 || st.seconds >= halfTargetSeconds) activeDayKeys.add(key);
  });

  let activeDays7 = 0;
  let activeDaysPrev7 = 0;
  for (let i = 0; i < 14; i++) {
    const key = shiftLocalDayKey(now, -i);
    if (!activeDayKeys.has(key)) continue;
    if (i < 7) activeDays7 += 1;
    else activeDaysPrev7 += 1;
  }

  const adherence7dPct = Math.min(
    100,
    Math.round((activeDays7 / schedule.sessionsPerWeek) * 100)
  );
  const adherencePrev7dPct = Math.min(
    100,
    Math.round((activeDaysPrev7 / schedule.sessionsPerWeek) * 100)
  );

  const todayKey = localDayKey(now);
  const todayStats = dayStats.get(todayKey) || { validCount: 0, seconds: 0, allSeconds: 0 };
  const todaySeconds = Math.max(0, Math.round(todayStats.allSeconds));

  const anchorMs = lastValidMs || createdMs;
  const rawGap = calendarDaysBetween(now, anchorMs);
  const gapDays = Math.max(0, Number.isFinite(rawGap) ? rawGap : 0);

  // Cảnh báo an toàn từ chuỗi log gần nhất.
  const recentCutoff = now - 14 * DAY_MS;
  let hasRecentStop = false;
  let recentStopCount = 0;
  for (const e of entries) {
    if (e.ts >= recentCutoff && e.symptomLevel === 'stop') {
      hasRecentStop = true;
      recentStopCount += 1;
    }
  }
  let consecutiveMild = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].symptomLevel === 'mild') consecutiveMild += 1;
    else break;
  }
  let consecutiveInterrupted = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].interrupted) consecutiveInterrupted += 1;
    else break;
  }

  const totalMinutesToday = todaySeconds / 60;
  const dailyLimitReached = totalMinutesToday >= schedule.maxDailyMinutes;

  return {
    schedule,
    totalSessions: entries.length,
    validSessionCount,
    activeDays7,
    activeDaysPrev7,
    adherence7dPct,
    adherencePrev7dPct,
    gapDays,
    lastValidSessionMs: lastValidMs || 0,
    todaySeconds,
    todayMinutes: Math.round(totalMinutesToday * 10) / 10,
    dailyLimitReached,
    hasRecentStop,
    recentStopCount,
    consecutiveMild,
    consecutiveInterrupted,
    activeDayCount: activeDayKeys.size,
    activeDayKeys: Array.from(activeDayKeys).sort(),
  };
}

// ================================================================
//  Phân loại cảnh báo
// ================================================================
function parseReviewDateMs(reviewDate) {
  if (typeof reviewDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)) return 0;
  const [y, m, d] = reviewDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setHours(0, 0, 0, 0);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/** Trả về chi tiết { level, label, priority, reasons }. */
export function classifyAlert(stats, doc, now = Date.now()) {
  const schedule = stats && stats.schedule ? stats.schedule : normalizeSchedule(doc && doc.schedule);
  const warnGapDays = schedule.warnGapDays;
  const alertGapDays = schedule.alertGapDays;
  const reasons = [];

  if (stats.hasRecentStop || stats.consecutiveMild >= 2 || stats.consecutiveInterrupted >= 3) {
    if (stats.hasRecentStop) reasons.push('Có log symptom.level=stop trong 14 ngày');
    if (stats.consecutiveMild >= 2) reasons.push(`${stats.consecutiveMild} log mỏi mắt liên tiếp`);
    if (stats.consecutiveInterrupted >= 3) reasons.push(`${stats.consecutiveInterrupted} phiên ngắt liên tiếp`);
    return { level: ALERT_LEVELS.CRITICAL_SAFETY, label: ALERT_LABELS.CRITICAL_SAFETY, priority: 0, reasons };
  }

  if (stats.gapDays >= alertGapDays
    || (stats.adherence7dPct < 50 && stats.adherencePrev7dPct < 50)) {
    if (stats.gapDays >= alertGapDays) reasons.push(`Bỏ tập ${stats.gapDays} ngày (≥ ${alertGapDays})`);
    if (stats.adherence7dPct < 50 && stats.adherencePrev7dPct < 50) {
      reasons.push(`2 tuần liên tiếp < 50% (${stats.adherence7dPct}% / ${stats.adherencePrev7dPct}%)`);
    }
    return { level: ALERT_LEVELS.DROPOUT_ALERT, label: ALERT_LABELS.DROPOUT_ALERT, priority: 1, reasons };
  }

  if (stats.gapDays >= warnGapDays || stats.adherence7dPct < 70) {
    if (stats.gapDays >= warnGapDays) reasons.push(`Trễ ${stats.gapDays} ngày (≥ ${warnGapDays})`);
    if (stats.adherence7dPct < 70) reasons.push(`Tuân thủ 7 ngày ${stats.adherence7dPct}% < 70%`);
    return { level: ALERT_LEVELS.MISSED_WARN, label: ALERT_LABELS.MISSED_WARN, priority: 2, reasons };
  }

  const reviewMs = parseReviewDateMs(doc && doc.reviewDate);
  if (reviewMs > 0) {
    const daysToReview = calendarDaysBetween(reviewMs, now);
    if (daysToReview <= 3) {
      reasons.push(daysToReview >= 0
        ? `Còn ${daysToReview} ngày tới hẹn tái khám`
        : `Đã quá hạn tái khám ${Math.abs(daysToReview)} ngày`);
      return { level: ALERT_LEVELS.REVIEW_DUE, label: ALERT_LABELS.REVIEW_DUE, priority: 3, reasons };
    }
  }

  return { level: ALERT_LEVELS.ON_TRACK, label: ALERT_LABELS.ON_TRACK, priority: 4, reasons };
}

/** Trả về mã mức cảnh báo (string) theo thứ tự ưu tiên 5 mức. */
export function classifyAlertLevel(stats, doc, now = Date.now()) {
  return classifyAlert(stats, doc, now).level;
}

// ================================================================
//  Tin nhắn nhắc phụ huynh (không PHI nhạy cảm)
// ================================================================
export function buildReminderMessage(doc, stats, alertLevel, now = Date.now()) {
  const level = alertLevel || classifyAlertLevel(stats, doc, now);
  const alias = (doc && typeof doc.displayAlias === 'string' && doc.displayAlias.trim())
    ? doc.displayAlias.trim() : 'phụ huynh';
  const clinic = (doc && typeof doc.clinicName === 'string' && doc.clinicName.trim())
    ? doc.clinicName.trim() : 'phòng khám';
  const schedule = stats && stats.schedule ? stats.schedule : normalizeSchedule(doc && doc.schedule);
  const pct = stats ? stats.adherence7dPct : 0;
  const gap = stats ? stats.gapDays : 0;

  let body;
  if (level === ALERT_LEVELS.CRITICAL_SAFETY) {
    body = `Bé có dấu hiệu cần lưu ý sau buổi tập tại nhà. Vui lòng tạm dừng tập phần còn lại hôm nay và liên hệ ${clinic} để được hướng dẫn.`;
  } else if (level === ALERT_LEVELS.DROPOUT_ALERT) {
    const reason = stats && stats.hasRecentStop ? ''
      : (gap >= schedule.alertGapDays ? `Bé đã nghỉ ${gap} ngày` : 'Mức tuân thủ 2 tuần gần đây còn thấp');
    body = `${reason}. Vui lòng sắp xếp cho bé tập lại sớm và liên hệ ${clinic} nếu cần hỗ trợ.`;
  } else if (level === ALERT_LEVELS.MISSED_WARN) {
    body = gap >= schedule.warnGapDays
      ? `Bé đã nghỉ ${gap} ngày, tuần này mới đạt ${pct}% mục tiêu. Nhắc bé tập ${schedule.sessionsPerWeek} buổi/tuần nhé.`
      : `Tuần này bé đạt ${pct}% mục tiêu (${schedule.sessionsPerWeek} buổi/tuần). Cố gắng duy trì lịch tập đều đặn nhé.`;
  } else if (level === ALERT_LEVELS.REVIEW_DUE) {
    body = `Bé đang duy trì tốt (${pct}% mục tiêu tuần). Sắp đến hẹn tái khám tại ${clinic}, vui lòng sắp xếp thời gian đưa bé đi khám lại.`;
  } else {
    body = `Bé đang tập đều: ${pct}% mục tiêu tuần (${schedule.sessionsPerWeek} buổi/tuần). Tiếp tục duy trì lịch tập và nghỉ mắt 20-20-20 nhé!`;
  }
  const greeting = alias === 'phụ huynh' ? 'Chào phụ huynh,' : `Chào phụ huynh của ${alias},`;
  return `${greeting}\n${body}\nTrân trọng,\n${clinic}`;
}

// ================================================================
//  Lịch nhắc .ics (RFC 5545) hoàn toàn client
// ================================================================
const BYDAY_BY_FREQ = Object.freeze({
  1: ['MO'],
  2: ['MO', 'TH'],
  3: ['MO', 'WE', 'FR'],
  4: ['MO', 'TU', 'TH', 'SA'],
  5: ['MO', 'TU', 'WE', 'TH', 'FR'],
  6: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'],
  7: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
});

function icsEscape(text) {
  return String(text == null ? '' : text)
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function icsUtc(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`
    + `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
}

function utf8ByteLen(ch) {
  const cp = ch.codePointAt(0);
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

/** Gấp dòng theo giới hạn 75 octet UTF-8 (RFC 5545 §3.1). */
function foldIcsLine(line) {
  let total = 0;
  for (const ch of line) total += utf8ByteLen(ch);
  if (total <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = utf8ByteLen(ch);
    if (curBytes + b > 75) {
      out.push(cur);
      cur = ' ' + ch;
      curBytes = 1 + b;
    } else {
      cur += ch;
      curBytes += b;
    }
  }
  if (cur) out.push(cur);
  return out.join('\r\n');
}

function parseStartDate(startDate, hour, minute) {
  if (startDate instanceof Date && Number.isFinite(startDate.getTime())) {
    const d = new Date(startDate.getTime());
    d.setHours(hour, minute, 0, 0);
    return d;
  }
  if (typeof startDate === 'number' && Number.isFinite(startDate)) {
    const d = new Date(startDate);
    d.setHours(hour, minute, 0, 0);
    return d;
  }
  if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    const [y, m, dd] = startDate.split('-').map(Number);
    return new Date(y, m - 1, dd, hour, minute, 0, 0);
  }
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  return d;
}

/**
 * Sinh chuỗi .ics lặp lại theo sessionsPerWeek.
 * @param {object} opts
 * @param {string} opts.planId
 * @param {string} [opts.accessId]
 * @param {string} [opts.title]
 * @param {string} [opts.description]
 * @param {object} [opts.schedule] { sessionsPerWeek, targetSessionMinutes }
 * @param {Date|number|string} [opts.startDate]
 * @param {number} [opts.hour=18]
 * @param {number} [opts.minute=0]
 * @param {number} [opts.durationMinutes]
 * @param {number} [opts.now=Date.now()]
 */
export function generateIcsCalendar(opts = {}) {
  const schedule = opts.schedule && typeof opts.schedule === 'object' ? opts.schedule : {};
  const rawFreq = Number.isInteger(schedule.sessionsPerWeek)
    ? Math.min(7, Math.max(1, schedule.sessionsPerWeek))
    : DEFAULT_SCHEDULE.sessionsPerWeek;
  const byday = BYDAY_BY_FREQ[rawFreq];
  const durationMinutes = Number(opts.durationMinutes) > 0
    ? Math.round(Number(opts.durationMinutes))
    : (Number(schedule.targetSessionMinutes) > 0
      ? Math.round(Number(schedule.targetSessionMinutes))
      : DEFAULT_SCHEDULE.targetSessionMinutes);
  const hour = Number.isInteger(opts.hour) ? opts.hour : 18;
  const minute = Number.isInteger(opts.minute) ? opts.minute : 0;
  const start = parseStartDate(opts.startDate, hour, minute);
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const planId = String(opts.planId || 'plan');
  const accessId = String(opts.accessId || 'plan');
  const title = opts.title || 'Nhắc tập tại nhà';
  const description = opts.description
    || `Buổi tập ${durationMinutes} phút (${rawFreq} buổi/tuần)`;
  const uid = `${planId}-${accessId}-home-therapy@matcauvong.com`
    .replace(/[^A-Za-z0-9@._-]/g, '');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Vision Therapy WebApp//Home Therapy//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsUtc(start)}`,
    `DURATION:PT${durationMinutes}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${byday.join(',')}`,
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
