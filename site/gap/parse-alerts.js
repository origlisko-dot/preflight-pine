/* Reality Gap — TradingView Alerts log CSV → alerts. Pure. */
import { resolveColumns, parseTime } from './csv.js';

export const ALERT_ALIASES = {
  time: ['time triggered', 'time triggering', 'triggered', 'time', 'date/time', 'date'],
  name: ['alert name', 'name', 'alert'],
  ticker: ['ticker', 'symbol'],
  message: ['description', 'message'],
};
export const ALERT_REQUIRED = ['time', 'name'];

/** Alert times are taken as UTC (TradingView exports the log in UTC). */
export function parseAlerts(csv, overrides = {}) {
  const { map, missing } = resolveColumns(csv.headers, ALERT_ALIASES, ALERT_REQUIRED, overrides);
  if (missing.length) return { ok: false, missing, headers: csv.headers };

  const cell = (row, field) => (map[field] === undefined ? '' : String(row[map[field]] ?? '').trim());
  let skipped = 0;
  const alerts = [];
  for (const row of csv.rows) {
    const t = parseTime(row[map.time]);
    if (Number.isNaN(t)) { skipped++; continue; }
    alerts.push({ t, name: cell(row, 'name'), ticker: cell(row, 'ticker'), message: cell(row, 'message') });
  }
  alerts.sort((a, b) => a.t - b.t);
  return { ok: true, alerts, skipped, hasMessage: map.message !== undefined };
}

/** Distinct alert names with trigger counts, most frequent first. */
export function alertNames(alerts) {
  const byName = new Map();
  for (const a of alerts) {
    let e = byName.get(a.name);
    if (!e) { e = { name: a.name, count: 0, tickers: [] }; byName.set(a.name, e); }
    e.count++;
    if (a.ticker && !e.tickers.includes(a.ticker)) e.tickers.push(a.ticker);
  }
  return [...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
