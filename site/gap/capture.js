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

/* ---------- copy ----------
   Caps of the capture server that the copy quotes. The site cannot import the server's
   config, so tests/capture.test.mjs fails if these drift from server/config.mjs. */
const RETENTION_DAYS = 90;
const MAX_EVENTS = 5000;
const ALERTS_PER_MINUTE = 60;
const MAX_MESSAGE_KB = 64;
const thousands = (n) => n.toLocaleString('en-US');

/* Shown before an inbox is opened. Every sentence states what the server does. */
export const CONSENT_TEXT = 'Live capture keeps your alerts, so you do not need the Alerts log export for them. '
  + "If you turn it on, TradingView sends each alert's message to PineCheck's server, hosted at Railway. "
  + 'PineCheck stores the message, its type and the time it arrived, for up to ' + RETENTION_DAYS + ' days and up to ' + thousands(MAX_EVENTS) + ' alerts, and you can delete them at any time. '
  + 'PineCheck does not store your address or your browser; Railway, the host, keeps its own log of each request (address, browser, path and time). '
  + 'Your files and scripts are still never uploaded. '
  + 'Capture starts now: it has nothing from before you set it up. '
  + 'Do not send a message that contains a password, a token or a bot secret.';

/* Until one real TradingView alert has been seen to arrive (owner gate P-2). */
export const CAPTURE_BETA_LINE = "Beta. Built to TradingView's published webhook format and not yet tested against a live TradingView alert.";
/* The steps name no tab or button of TradingView's dialog: its help page does not, and the
   dialog changes. The Webhook status column is from that page. */
export const CAPTURE_STEPS = [
  'In TradingView, create or edit the alert for your strategy.',
  'Turn on the webhook option of the alert and paste the address above as its URL.',
  "Put the text below in the alert's message.",
];
export const CAPTURE_STEPS_NOTE = 'TradingView allows webhooks on its paid plans, with two-factor sign-in turned on. Its alert log has a Webhook status column that shows whether each alert was delivered.';
export const SAVE_CODE_TEXT = 'Save this code. It is the only way back to your captured alerts, and anyone who has it can read and delete them.';
export const NEW_ADDRESS_WARNING = 'The old address stops working at once. Every alert that uses it must be edited.';
export const DELETE_WARNING = "This deletes every captured alert of this inbox from PineCheck's server. It cannot be undone.";
export const GONE_TEXT = 'This inbox no longer exists. It was deleted, it expired, or the code is wrong.';
export const OFFLINE_TEXT = "PineCheck's capture server cannot be reached right now.";
export const SERVER_ERROR_TEXT = "PineCheck's capture server could not do that right now.";
/* Added to either line above only when this browser holds a code. */
export const CODE_KEPT_TEXT = ' Your code is kept.';
export const NOROOM_TEXT = 'No new inboxes can be opened right now. Try again later.';
/* In place of the line about the log, which captured alerts do not come from. */
export const CAPTURE_GHOST_LINE = 'A ghost means PineCheck received no alert for that backtest signal. It cannot show whether the alert was active at that moment.';

/* The line under the panel, in place of the one about TradingView's own log limits. */
export const captureLimitLine = (sinceSec, fmt) => 'Captured by PineCheck since ' + fmt(sinceSec) + ' UTC. Kept for ' + RETENTION_DAYS + ' days, up to ' + thousands(MAX_EVENTS) + ' alerts.';

/* What the delay figures measure when the alerts were captured: there is no Alerts log file. */
export const CAPTURE_DELAY_DEF = "Delay runs from each matched signal's time in the List of trades to the fire time TradingView wrote into the alert's message.";
export function arrivalNote(n) {
  if (!n) return '';
  return n === 1
    ? "1 captured alert carries no fire time, so its time is the moment PineCheck's server received it."
    : n + " captured alerts carry no fire time, so their time is the moment PineCheck's server received them.";
}

const WHY = {
  full: 'the inbox was full',
  rate: 'more than ' + ALERTS_PER_MINUTE + ' arrived in a minute',
  size: 'over the ' + MAX_MESSAGE_KB + ' KB limit for one message',
  error: 'the server could not write to its disk',
};

/** One sentence per time with no record: what happened, and how many backtest signals were
 *  left out because of it (`left`, from markUnrecorded). Plain text; the UI escapes it. */
export function gapNotes(gaps, left, fmt, max = 5) {
  const notes = [];
  gaps.slice(0, max).forEach((g, i) => {
    const when = g.from === g.to ? 'at ' + fmt(g.from) + ' UTC' : 'from ' + fmt(g.from) + ' to ' + fmt(g.to) + ' UTC';
    const head = g.reason === 'down'
      ? "PineCheck's server was down or not answering " + when + '.'
      : 'PineCheck turned away ' + g.n + (g.n === 1 ? ' alert ' : ' alerts ') + when + ': ' + (WHY[g.reason] || WHY.error) + '.';
    const k = left[i] || 0;
    notes.push(head + ' ' + (k === 0
      ? 'No backtest signal is left out because of it.'
      : k + (k === 1 ? ' backtest signal' : ' backtest signals') + ' with no alert, within one bar of that time, ' + (k === 1 ? 'is' : 'are') + ' left out and not counted as never fired.'));
  });
  if (gaps.length > max) {
    const rest = left.slice(max).reduce((a, b) => a + (b || 0), 0);
    notes.push('And ' + (gaps.length - max) + ' more times with no record.' + (rest ? ' ' + rest + (rest === 1 ? ' backtest signal is' : ' backtest signals are') + ' left out because of them.' : ''));
  }
  return notes;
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
