/* Reality Gap — live capture. Pure helpers: captured webhook deliveries → the Alerts-log CSV
   text the tab already reads, the alert message to paste into TradingView, the connection
   code, and the times the capture server could not record anything.

   A captured event is { seq, t, ct, body }: t is the arrival time in epoch milliseconds, body
   is the message TradingView sent. Every time this module returns is in epoch seconds, like
   the rest of the Reality tab. */
import { parseTime } from './csv.js';

const ID = '[0-9a-f]{32}';
const CODE_RE = new RegExp('^pc1\\.(' + ID + ')\\.(' + ID + ')$');
const DAY_SEC = 86400;

function payloadOf(body) {
  const text = String(body ?? '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** When an event happened. `by` is 'fire' when the message carries TradingView's own fire
 *  time (the {{timenow}} placeholder of the template) within a day of the arrival, and
 *  'arrival' when the only time known is when PineCheck's server received it. */
export function eventTime(event) {
  const arrival = Math.floor(event.t / 1000);
  const p = payloadOf(event.body);
  if (p && typeof p.timenow === 'string') {
    const fired = parseTime(p.timenow);
    if (!Number.isNaN(fired) && Math.abs(fired - arrival) <= DAY_SEC) return { sec: fired, by: 'fire' };
  }
  return { sec: arrival, by: 'arrival' };
}

const iso = (sec) => new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
/* Every field is quoted: the CSV reader opens a quote anywhere in an unquoted field. */
const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';

/** Alerts-log CSV text (Time, Name, Ticker, Description) for captured events.
 *  Name is the message's own `name` when it has one, else `label`. Ticker is the message's
 *  `ticker` when it is text, else empty. Description is the message as it was stored. */
export function eventsToCsv(events, label) {
  const rows = ['Time,Name,Ticker,Description'];
  for (const e of events) {
    const p = payloadOf(e.body);
    const own = p && typeof p.name === 'string' ? p.name.trim() : '';
    const name = own && own.length <= 100 ? own : label;
    const ticker = p && typeof p.ticker === 'string' ? p.ticker : '';
    rows.push([iso(eventTime(e).sec), name, ticker, e.body ?? ''].map(q).join(','));
  }
  return rows.join('\n');
}

/** The alert message to paste into TradingView: one line of JSON. Every placeholder sits in
 *  quotes, so the message stays valid JSON whatever TradingView puts in. `action` comes
 *  before the other fields the direction check could pick up. */
export function hookTemplate(name) {
  return '{"name":' + JSON.stringify(String(name)) + ',"ticker":"{{ticker}}","action":"{{strategy.order.action}}","id":"{{strategy.order.id}}",'
    + '"price":"{{strategy.order.price}}","contracts":"{{strategy.order.contracts}}","position":"{{strategy.market_position}}","bar":"{{time}}","timenow":"{{timenow}}"}';
}

export const hookUrl = (base, hookId) => String(base).replace(/\/+$/, '') + '/hook/' + hookId;

/** The connection code holds both ids of an inbox. It is shown to the user, never put in a URL. */
export const makeCode = (hookId, readKey) => 'pc1.' + hookId + '.' + readKey;
export function parseCode(text) {
  const m = CODE_RE.exec(String(text ?? '').trim());
  return m ? { hookId: m[1], readKey: m[2] } : null;
}

/* The server's reasons for turning an alert away, in the words the notes use. */
const REFUSAL = { rate: 'rate', cap: 'full', size: 'size', io: 'error' };

/** Times with no record, oldest first: `down` when the server was not running or not
 *  answering (cut to the life of the inbox), and one entry per window in which it turned
 *  alerts away (n of them): `rate`, `full`, `size` or `error`. */
export function captureGaps(outages, rejected, createdAt) {
  const gaps = [];
  for (const o of outages || []) {
    if (!o || !(o.to > createdAt)) continue;
    gaps.push({ from: Math.floor(Math.max(o.from, createdAt) / 1000), to: Math.ceil(o.to / 1000), reason: 'down', n: 0 });
  }
  for (const w of rejected || []) {
    if (!w || !REFUSAL[w.reason] || !(w.n > 0)) continue;
    gaps.push({ from: Math.floor(w.from / 1000), to: Math.ceil(w.to / 1000), reason: REFUSAL[w.reason], n: w.n });
  }
  return gaps.sort((a, b) => a.from - b.from);
}

/** A backtest signal with no alert is a ghost only if PineCheck was recording at the time.
 *  One whose match window (its UTC time, give or take tolSec, the matcher's own tolerance)
 *  meets a gap gets the status 'outside': it is left out of the comparison, like a signal
 *  outside the live window. `left` counts them per gap, under the first gap each one meets.
 *  The status list passed in is not changed. */
export function markUnrecorded(slots, status, gaps, offsetSec, tolSec) {
  const out = status.slice();
  const left = (gaps || []).map(() => 0);
  let total = 0;
  if (!left.length) return { status: out, left, total };
  for (let i = 0; i < slots.length; i++) {
    if (out[i] !== 'ghost') continue;
    const utc = slots[i].t - offsetSec;
    const g = gaps.findIndex((gap) => utc + tolSec >= gap.from && utc - tolSec <= gap.to);
    if (g < 0) continue;
    out[i] = 'outside';
    left[g] += 1;
    total += 1;
  }
  return { status: out, left, total };
}
