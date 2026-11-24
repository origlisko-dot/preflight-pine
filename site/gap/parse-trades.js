/* Reality Gap — TradingView "List of trades" CSV → slots + trades. Pure. */
import { resolveColumns, parseTime, parseNumber } from './csv.js';

export const TRADE_ALIASES = {
  tradeNo: ['trade #', 'trade no', 'trade'],
  type: ['type'],
  time: ['date/time', 'date and time', 'datetime', 'date'],
  pnl: ['net p&l', 'profit', 'net profit'],
};
export const TRADE_REQUIRED = ['tradeNo', 'type', 'time'];

/**
 * A slot is one backtest timestamp; rows sharing a timestamp share a slot,
 * so a reversal (exit + entry on the same bar) is a single slot.
 * Slot times are the file's wall clock, not UTC.
 */
export function parseTrades(csv, overrides = {}) {
  const { map, missing } = resolveColumns(csv.headers, TRADE_ALIASES, TRADE_REQUIRED, overrides);
  if (missing.length) return { ok: false, missing, headers: csv.headers };

  let skipped = 0;
  const events = [];
  for (const row of csv.rows) {
    const no = parseNumber(row[map.tradeNo]);
    const type = String(row[map.type] ?? '').toLowerCase();
    const kind = type.includes('entry') ? 'entry' : type.includes('exit') ? 'exit' : null;
    const side = /\blong\b/.test(type) ? 'long' : /\bshort\b/.test(type) ? 'short' : null;
    const t = parseTime(row[map.time]);
    if (!kind || Number.isNaN(t) || !Number.isInteger(no)) { skipped++; continue; }
    const pnl = map.pnl === undefined ? NaN : parseNumber(row[map.pnl]);
    events.push({ t, kind, side, no, pnl, order: events.length });
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);

  const slots = [];
  const byNo = new Map();
  for (const e of events) {
    let slot = slots[slots.length - 1];
    if (!slot || slot.t !== e.t) {
      slot = { t: e.t, rows: 0, kinds: [], sides: [], tradeNos: [] };
      slots.push(slot);
    }
    slot.rows++;
    slot.kinds.push(e.kind);
    slot.sides.push(e.side);
    if (!slot.tradeNos.includes(e.no)) slot.tradeNos.push(e.no);

    let trade = byNo.get(e.no);
    if (!trade) {
      trade = { no: e.no, entrySlot: null, exitSlot: null, entryPnl: NaN, exitPnl: NaN };
      byNo.set(e.no, trade);
    }
    const idx = slots.length - 1;
    if (e.kind === 'entry') { trade.entrySlot = idx; trade.entryPnl = e.pnl; }
    else { trade.exitSlot = idx; trade.exitPnl = e.pnl; }
  }

  const trades = [...byNo.values()]
    .sort((a, b) => a.no - b.no)
    .map((tr) => ({
      no: tr.no,
      entrySlot: tr.entrySlot,
      exitSlot: tr.exitSlot,
      pnl: !Number.isNaN(tr.exitPnl) ? tr.exitPnl : !Number.isNaN(tr.entryPnl) ? tr.entryPnl : null,
    }));

  /* field → the header text it was read from, so the UI can name the P&L column it used */
  const columns = Object.fromEntries(Object.entries(map).map(([field, idx]) => [field, csv.headers[idx]]));
  return { ok: true, slots, trades, skipped, columns };
}
