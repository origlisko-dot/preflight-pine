/* Reality Gap — when to export the Alerts log again, and the calendar file for it. Pure.
   The .ics carries dates and generic text only: a calendar app may sync it to a server. */
import { fmtUtc } from './report.js';
import { LOG_RETENTION_DAYS, TRIGGERS_PER_ALERT, CLEANUP_HOUR_UTC, alertGroups } from './limits.js';

export const REMINDER_LEAD_DAYS = 3;
export const RATE_MIN_TRIGGERS = 10;
export const ICS_SUMMARY = 'Export the TradingView alerts log again';

const DAY = 86400;
const ymd = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const dayStart = (sec) => Math.floor(sec / DAY) * DAY;
const days = (n) => n + (n === 1 ? ' day' : ' days');

/* The first daily cleanup strictly after t. */
function nextCleanup(t) {
  const c = dayStart(t) + CLEANUP_HOUR_UTC * 3600;
  return c > t ? c : c + DAY;
}
/* The last daily cleanup at or before t. */
function lastCleanup(t) {
  const c = dayStart(t) + CLEANUP_HOUR_UTC * 3600;
  return c <= t ? c : c - DAY;
}

/**
 * The earlier of: the first cleanup after the newest trigger is 30 days old (stated by
 * TradingView), and when the busiest alert would log 100 more triggers at this file's rate
 * (an estimate, only with 10+ triggers over at least a day).
 */
export function reminderPlan(selectedAlerts, windowEnd, nowSec) {
  const retention = nextCleanup(windowEnd + LOG_RETENTION_DAYS * DAY);
  let deadline = retention;
  let reason = 'retention';
  let capName = null;
  let capDays = null;
  let capLast = null;
  /* Of every alert with enough history for a rate, the one that reaches 100 new triggers first. */
  let first = null;
  for (const g of alertGroups(selectedAlerts || [])) {
    if (g.count < RATE_MIN_TRIGGERS || g.last - g.first < DAY) continue;
    const capSec = TRIGGERS_PER_ALERT / ((g.count - 1) / (g.last - g.first));
    const at = Math.floor(g.last + capSec);
    if (!first || at < first.at || (at === first.at && g.name.localeCompare(first.g.name) < 0)) first = { g, at, capSec };
  }
  if (first && first.at < retention) {
    deadline = first.at;
    reason = 'cap';
    capName = first.g.name;
    capDays = Math.max(1, Math.round(first.capSec / DAY));
    capLast = first.g.last;
  }
  const deadlineDay = ymd(deadline);
  const remindSec = dayStart(deadline) - REMINDER_LEAD_DAYS * DAY;
  const status = nowSec >= deadline ? 'past' : nowSec >= remindSec ? 'soon' : 'ok';
  return {
    deadline, deadlineDay, remindOn: ymd(remindSec), reason, capName, capDays, capLast, status,
    /* UTC calendar days, so "today" and "tomorrow" match the dates printed next to them. */
    daysLeft: Math.round((dayStart(deadline) - dayStart(nowSec)) / DAY),
  };
}

/** What the report says, and whether it offers the calendar file (only while there is time). */
export function reminderCopy(plan, windowEnd, nowSec) {
  let text;
  if (plan.status === 'past') {
    text = plan.reason === 'retention'
      ? 'Triggers logged before ' + fmtUtc(lastCleanup(nowSec) - LOG_RETENTION_DAYS * DAY).slice(0, 16)
        + ' UTC are already deleted by TradingView. Export the log now to keep the rest.'
      : 'At the rate in this file, ' + plan.capName + ' has probably logged more than ' + TRIGGERS_PER_ALERT + ' triggers since its last trigger in this file, '
        + fmtUtc(plan.capLast) + ' UTC, so the oldest of them are probably deleted already. Export the log now to keep the rest.';
    return { text, button: false, sub: null };
  }
  text = plan.reason === 'retention'
    ? 'Export the alerts log again before ' + CLEANUP_HOUR_UTC + ':00 UTC on ' + plan.deadlineDay
      + " to keep the triggers logged after this file's newest one, " + fmtUtc(windowEnd) + ' UTC. TradingView deletes triggers older than '
      + LOG_RETENTION_DAYS + ' days, in a cleanup that runs daily at ' + CLEANUP_HOUR_UTC + ':00 UTC. An alert that logs more than '
      + TRIGGERS_PER_ALERT + ' triggers before then loses its oldest ones sooner.'
    : 'At the rate in this file, ' + plan.capName + ' probably logs ' + TRIGGERS_PER_ALERT + ' more triggers by around ' + plan.deadlineDay
      + ' (UTC), and TradingView keeps only the last ' + TRIGGERS_PER_ALERT + ' per alert. Export the alerts log again before then.';
  if (plan.status === 'soon') {
    text += plan.daysLeft <= 0 ? ' That is today (UTC).' : plan.daysLeft === 1 ? ' That is tomorrow (UTC).' : ' That is ' + days(plan.daysLeft) + ' from now.';
  }
  const ok = plan.status === 'ok';
  return {
    text,
    button: ok,
    sub: ok ? 'Downloads a calendar file for ' + plan.remindOn + ', ' + days(REMINDER_LEAD_DAYS) + ' before. It is made in this browser; nothing is uploaded.' : null,
  };
}

/** The event's description: dates only, never a name, a ticker or a time of day. */
export function icsDescription(plan) {
  const next = "\nThen drop the new file and a fresh List of trades on PineCheck's Reality tab.";
  return plan.reason === 'retention'
    ? 'TradingView deletes alert triggers older than ' + LOG_RETENTION_DAYS + ' days. Export the alerts log by ' + plan.deadlineDay
      + ' (UTC) to keep your newest triggers.' + next
    : 'At the rate in your last export, one of your alerts probably logs ' + TRIGGERS_PER_ALERT + ' more triggers by around '
      + plan.deadlineDay + ' (UTC), and TradingView keeps only the last ' + TRIGGERS_PER_ALERT + ' per alert. Export the alerts log before then.' + next;
}

/** RFC 5545 TEXT: backslash, semicolon, comma and newline are escaped; a colon is not. */
export function icsEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\n|\r/g, '\\n');
}

/** Folds at 75 octets (CRLF + space), never inside a UTF-8 sequence. */
export function icsFold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
      limit = 75;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

const stamp = (sec) => new Date(sec * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const compact = (day) => day.replace(/-/g, '');

/** One all-day event on `date` (YYYY-MM-DD, UTC) with one display alarm. CRLF line ends. */
export function buildIcs({ uid, nowSec, date, summary, description }) {
  const next = ymd(Date.parse(date + 'T00:00:00Z') / 1000 + DAY);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PineCheck//Export reminder//EN',
    'BEGIN:VEVENT',
    'UID:' + uid,
    'DTSTAMP:' + stamp(nowSec),
    'DTSTART;VALUE=DATE:' + compact(date),
    'DTEND;VALUE=DATE:' + compact(next),
    'SUMMARY:' + icsEscape(summary),
    'DESCRIPTION:' + icsEscape(description),
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:PT9H',
    'DESCRIPTION:' + icsEscape(summary),
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
