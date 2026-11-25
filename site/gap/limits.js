/* Reality Gap — TradingView's log limits, and the live window they imply. Pure.
   TradingView deletes a trigger from the alert Log when it is older than 30 days, or when the
   same alert has more than 100 triggers (the newest 100 are kept), in a cleanup that runs once
   a day at 21:00 UTC (support article 43000766116). */
import { fmtUtc } from './report.js';

export const LOG_RETENTION_DAYS = 30;
export const TRIGGERS_PER_ALERT = 100;
export const CLEANUP_HOUR_UTC = 21;

/* TradingView does not say what "the same alert" is. With a Ticker column, one name on two
   symbols is two alerts; without one, the name is all there is. */
export function alertGroups(alerts) {
  const byTicker = alerts.some((a) => a.ticker);
  const groups = new Map();
  for (const a of alerts) {
    const ticker = byTicker ? a.ticker || '' : '';
    const key = a.name + '\u0000' + ticker;
    let g = groups.get(key);
    if (!g) { g = { name: a.name, ticker, count: 0, first: a.t, last: a.t }; groups.set(key, g); }
    g.count++;
    if (a.t < g.first) g.first = a.t;
    if (a.t > g.last) g.last = a.t;
  }
  return [...groups.values()];
}

const byNameTicker = (a, b) => a.name.localeCompare(b.name) || a.ticker.localeCompare(b.ticker);

/**
 * The window the comparison can trust. selectedAlerts: alerts of the selected names, sorted
 * by time; alertsAll: every alert of the log. A group with cap or more triggers has probably
 * lost its oldest ones, so the window starts at its oldest kept trigger; with one group that
 * is already the first selected alert. Selected alerts before the window are not compared.
 */
export function liveWindow(selectedAlerts, alertsAll, cap = TRIGGERS_PER_ALERT) {
  if (!selectedAlerts || !selectedAlerts.length) return null;
  const capped = alertGroups(selectedAlerts)
    .filter((g) => g.count >= cap)
    .sort(byNameTicker)
    .map(({ name, ticker, count, first }) => ({ name, ticker, count, first }));
  const windowStart = Math.max(selectedAlerts[0].t, ...capped.map((c) => c.first));
  const compared = selectedAlerts.filter((a) => a.t >= windowStart);
  return {
    windowStart,
    windowEnd: alertsAll[alertsAll.length - 1].t,
    compared,
    alertsBeforeWindow: selectedAlerts.length - compared.length,
    capped,
  };
}

const label = (c) => c.name + (c.ticker ? ' (' + c.ticker + ')' : '');

/** One sentence per capped alert, then where the window starts. Plain text; the UI escapes it. */
export function truncationNotes(capped, windowStart, cap = TRIGGERS_PER_ALERT) {
  if (!capped || !capped.length) return [];
  const notes = capped.map((c) => label(c) + ' has ' + c.count + ' triggers in this file. TradingView keeps ' + cap
    + ' per alert (it deletes the rest once a day), so older triggers of this alert were probably deleted.');
  notes.push(capped.length === 1
    ? 'The live window starts at its oldest kept trigger, ' + fmtUtc(windowStart) + ' UTC.'
    : 'The live window starts at ' + fmtUtc(windowStart) + ' UTC, the latest of their oldest kept triggers.');
  return notes;
}

/** 'Trend Rider (BTCUSDT)' — the summary line and notes name capped alerts the same way. */
export const cappedLabel = label;
