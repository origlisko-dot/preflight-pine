/* Reality Gap — a read-only report written into a link, after the #. Pure: no DOM, no window,
   no network, no Buffer. Browsers never send the part after # to a server.
   A link is attacker-controlled input: decoding caps its length and inflated size, validates a
   closed schema and fails closed, and recomputes every figure the rows can give. */
import { TIMEFRAMES } from './match.js';
import { verdictOf, delayStats } from './report.js';

export const SNAP_PREFIX = 'snap=';
export const SNAP_MAX_CHARS = 8000;
export const SNAP_MAX_INFLATED = 200000;
export const SNAP_MAX_ROWS = 2000;
export const REDACT_DEFAULT = Object.freeze({ names: true, pnl: true, time: true });

/* Closed code tables, null-prototype so 'constructor' or '__proto__' are not codes. */
const table = (o) => Object.freeze(Object.assign(Object.create(null), o));
const KIND_CODE = table({ entry: 'n', exit: 'x', 'entry+exit': 'b', alert: 'a' });
const KIND_NAME = table({ n: 'entry', x: 'exit', b: 'entry+exit', a: 'alert' });
const STATUS_CODE = table({ matched: 'm', duplicate: 'd', 'wrong-side': 'w', ghost: 'g', phantom: 'p' });
const STATUS_NAME = table({ m: 'matched', d: 'duplicate', w: 'wrong-side', g: 'ghost', p: 'phantom' });
const has = (t, k) => typeof k === 'string' && Object.hasOwn(t, k);

const KEYS = ['v', 'red', 'names', 'capped', 'barSec', 'offsetSec', 't0', 'ws', 'we', 'entriesOnly', 'dir', 'dup', 'out', 'ign', 'aOut',
  'before', 'hasPnl', 'pnl', 'share', 'rows'].sort();
const RED_KEYS = ['names', 'pnl', 'time'];
const SPAN = 400 * 86400;
/* Control, zero-width and bidi characters: they could make a name look like PineCheck's own text. */
const BAD_NAME = new RegExp('[' + [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff],
  [0x061c, 0x061c], [0x115f, 0x1160], [0x180e, 0x180e], [0x2060, 0x2064], [0x3164, 0x3164], [0xffa0, 0xffa0]]
  .map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']');

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const isInt = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;
const sameKeys = (o, keys) => { const k = Object.keys(o).sort(); return k.length === keys.length && k.every((x, i) => x === [...keys].sort()[i]); };
const nameOk = (s) => typeof s === 'string' && s.length >= 1 && s.length <= 100 && !BAD_NAME.test(s);
/* The picker shows an empty name as '(no name)'; a link carries the same label. */
const shownName = (n) => (n === '' ? '(no name)' : n);

/** The wire object. Redaction happens here, never only when rendering. */
export function snapshotData(report, meta, redact = REDACT_DEFAULT) {
  const red = { names: !!redact.names, pnl: !!redact.pnl, time: !!redact.time };
  const rows = report.rows || [];
  const base = Math.min(meta.windowStart, rows.length ? rows[0].t : meta.windowStart);
  const hasPnl = report.ghostPnl !== null && report.ghostPnl !== undefined;
  return {
    v: 1,
    red,
    names: (meta.alertNames || []).map((n) => (red.names ? '' : shownName(n))),
    /* Names only: the Ticker column never goes into a link. One entry per name. */
    capped: [...new Set((meta.capped || []).map((c) => c.name))].map((n) => (red.names ? '' : shownName(n))),
    barSec: meta.barSec,
    offsetSec: red.time ? 0 : meta.offsetSec,
    t0: red.time ? 0 : base,
    ws: meta.windowStart - base,
    we: meta.windowEnd - base,
    entriesOnly: !!meta.entriesOnly,
    dir: report.wrongSide !== null && report.wrongSide !== undefined,
    dup: report.duplicates || 0,
    out: report.outsideWindow || 0,
    ign: report.ignored || 0,
    aOut: report.alertsOutside || 0,
    before: meta.alertsBeforeWindow || 0,
    hasPnl,
    pnl: hasPnl && !red.pnl ? report.ghostPnl : null,
    share: hasPnl ? report.ghostPnlShare : null,
    rows: rows.map((r) => [r.t - base, KIND_CODE[r.kind], [...new Set(r.tradeNos)].sort((a, b) => a - b), STATUS_CODE[r.status], r.alerts, r.delaySec]),
  };
}

/** 'ok', 'newer' (a later format), or null (damaged). */
export function validateSnapshot(d) {
  if (!isObj(d)) return null;
  if (Object.hasOwn(d, 'v') && Number.isInteger(d.v) && d.v > 1) return 'newer';
  if (d.v !== 1 || !sameKeys(d, KEYS)) return null;
  const red = d.red;
  if (!isObj(red) || !sameKeys(red, RED_KEYS) || !RED_KEYS.every((k) => typeof red[k] === 'boolean')) return null;
  if (![d.entriesOnly, d.dir, d.hasPnl].every((v) => typeof v === 'boolean')) return null;

  const namesOk = (list, min) => Array.isArray(list) && list.length >= min && list.length <= 50
    && list.every((n) => (red.names ? n === '' : nameOk(n)));
  if (!namesOk(d.names, 1) || !namesOk(d.capped, 0)) return null;

  if (!TIMEFRAMES.includes(d.barSec)) return null;
  if (red.time) {
    if (d.t0 !== 0 || d.offsetSec !== 0) return null;
  } else if (!isInt(d.t0, 946684800, 4102444800) || !isInt(d.offsetSec, -43200, 50400) || d.offsetSec % 1800 !== 0) return null;
  if (!isInt(d.ws, 0, SPAN) || !isInt(d.we, d.ws, SPAN)) return null;
  if (![d.dup, d.out, d.ign, d.aOut, d.before].every((v) => isInt(v, 0, 50000))) return null;

  if (!d.hasPnl && (d.pnl !== null || d.share !== null)) return null;
  if (red.pnl && d.pnl !== null) return null;
  if (d.pnl !== null && !(Number.isFinite(d.pnl) && Math.abs(d.pnl) <= 1e12)) return null;
  if (d.share !== null && !(Number.isFinite(d.share) && Math.abs(d.share) <= 1e6)) return null;

  const rows = d.rows;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > SNAP_MAX_ROWS) return null;
  const maxDelay = Math.max(60, d.barSec);
  let prev = 0;
  let countD = 0;
  let extra = 0;
  let ghosts = 0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 6) return null;
    const [dt, kind, tradeNos, status, alerts, delay] = row;
    if (!isInt(dt, 0, SPAN) || dt < prev) return null;
    prev = dt;
    if (!has(KIND_NAME, kind) || !has(STATUS_NAME, status)) return null;
    if ((kind === 'a') !== (status === 'p')) return null;
    if (!Array.isArray(tradeNos)) return null;
    if (kind === 'a') {
      if (tradeNos.length) return null;
    } else {
      if (tradeNos.length < 1 || tradeNos.length > 100) return null;
      for (let i = 0; i < tradeNos.length; i++) {
        if (!isInt(tradeNos[i], 1, Number.MAX_SAFE_INTEGER) || (i && tradeNos[i] <= tradeNos[i - 1])) return null;
      }
    }
    if (status === 'm' || status === 'd' || status === 'w') {
      if (!isInt(alerts, 1, 1000) || !Number.isSafeInteger(delay) || Math.abs(delay) > maxDelay) return null;
      if (status === 'd') { if (alerts < 2) return null; countD++; }
      if (status === 'w' && !d.dir) return null;
      extra += alerts - 1;
    } else if (status === 'g') {
      if (alerts !== 0 || delay !== null) return null;
      ghosts++;
    } else if (alerts !== 1 || delay !== null) return null;
  }
  if (Math.min(rows[0][0], d.ws) !== 0) return null;
  if (d.dup < countD || d.dup > extra) return null;
  if (!ghosts && !((d.pnl === null || d.pnl === 0) && (d.share === null || d.share === 0))) return null;
  return 'ok';
}

/** A validated wire object → { report, meta } with every row-derived figure recomputed. */
export function snapshotReport(d) {
  const rows = d.rows.map(([dt, kind, tradeNos, status, alerts, delay]) => ({
    t: dt + d.t0, kind: KIND_NAME[kind], tradeNos: tradeNos.slice(), status: STATUS_NAME[status], alerts, delaySec: delay,
  }));
  const count = (s) => rows.filter((r) => r.status === s).length;
  const matched = count('matched') + count('duplicate') + count('wrong-side');
  const ghost = count('ghost');
  const phantom = count('phantom');
  const denom = matched + ghost + phantom;
  const matchRate = denom ? matched / denom : null;
  const delay = delayStats(rows.filter((r) => r.delaySec !== null).map((r) => r.delaySec));
  const report = {
    matched, ghost, phantom,
    duplicates: d.dup, outsideWindow: d.out, ignored: d.ign, alertsOutside: d.aOut,
    matchRate,
    ghostPnl: d.hasPnl ? d.pnl : null,
    ghostPnlShare: d.hasPnl ? d.share : null,
    ghostExits: rows.filter((r) => r.status === 'ghost' && r.kind === 'exit').length,
    wrongSide: d.dir ? count('wrong-side') : null,
    directionJudged: null,
    invalidJson: 0,
    delay,
    medianDelaySec: delay ? delay.p50 : null,
    verdict: verdictOf(matched, ghost, phantom, matchRate),
    entriesOnly: d.entriesOnly,
    rows,
  };
  const meta = {
    alertNames: d.red.names ? null : d.names.slice(),
    alertCount: d.names.length,
    cappedNames: d.red.names ? null : d.capped.slice(),
    cappedCount: d.capped.length,
    barSec: d.barSec,
    offsetSec: d.red.time ? null : d.offsetSec,
    windowStart: d.ws + d.t0,
    windowEnd: d.we + d.t0,
    entriesOnly: d.entriesOnly,
    alertsBeforeWindow: d.before,
    snapshot: { redact: { ...d.red }, hasPnl: d.hasPnl, timeHidden: d.red.time },
  };
  return { report, meta };
}

/* ---------- base64url and (de)compression ---------- */

function toB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function streamOf(bytes) {
  return new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });
}
async function readAll(stream, max, signal) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    if (signal && signal.aborted) { await reader.cancel('cancelled').catch(() => {}); return { cancelled: true }; }
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel('too-large').catch(() => {}); return { tooLarge: true }; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return { bytes: out };
}

/** 'https://…/index.html' + '#snap=z…'. Fails with a reason, never throws, except for a bad baseUrl. */
export async function encodeSnapshot(report, meta, { redact = REDACT_DEFAULT, baseUrl = '', compress = true, env = globalThis } = {}) {
  if (/[#?]/.test(baseUrl)) throw new Error('baseUrl must not carry a query or a hash');
  const data = snapshotData(report, meta, redact);
  if (!data.red.names && !(data.names.length >= 1 && data.names.length <= 50 && data.names.every(nameOk) && data.capped.length <= 50 && data.capped.every(nameOk))) {
    return { ok: false, reason: 'names' };
  }
  if (validateSnapshot(data) !== 'ok') return { ok: false, reason: 'invalid' };
  const json = new TextEncoder().encode(JSON.stringify(data));
  let mode = 'j';
  let body = json;
  if (compress && typeof env.CompressionStream === 'function') {
    try {
      const cs = new env.CompressionStream('deflate-raw');
      const res = await readAll(streamOf(json).pipeThrough(cs), Infinity, null);
      body = res.bytes;
      mode = 'z';
    } catch (e) {
      mode = 'j';
      body = json;
    }
  }
  const hash = '#' + SNAP_PREFIX + mode + toB64url(body);
  const url = baseUrl + hash;
  if (url.length > SNAP_MAX_CHARS) return { ok: false, reason: 'too-long', length: url.length, compressed: mode === 'z' };
  return { ok: true, url, hash, length: url.length, compressed: mode === 'z' };
}

/** A hash (or the text after it) → { ok, report, meta } | { ok: false, reason }. */
export async function decodeSnapshot(text, env = globalThis, signal = null) {
  const fail = (reason) => ({ ok: false, reason });
  if (typeof text !== 'string') return fail('damaged');
  const t = text.startsWith('#') ? text.slice(1) : text;
  if (t.length > SNAP_MAX_CHARS) return fail('too-long');
  const m = /^snap=([zj])([A-Za-z0-9_-]+)$/.exec(t);
  if (!m || m[2].length % 4 === 1) return fail('damaged');
  let bytes;
  try { bytes = fromB64url(m[2]); } catch (e) { return fail('damaged'); }
  if (m[1] === 'z') {
    if (typeof env.DecompressionStream !== 'function') return fail('unsupported');
    let ds;
    try { ds = new env.DecompressionStream('deflate-raw'); } catch (e) { return fail('unsupported'); }
    let res;
    try { res = await readAll(streamOf(bytes).pipeThrough(ds), SNAP_MAX_INFLATED, signal); } catch (e) { return fail('damaged'); }
    if (res.cancelled) return fail('cancelled');
    if (res.tooLarge) return fail('too-large');
    bytes = res.bytes;
  } else if (bytes.length > SNAP_MAX_INFLATED) return fail('too-large');
  let d;
  try { d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch (e) { return fail('damaged'); }
  const v = validateSnapshot(d);
  if (v === 'newer') return fail('newer');
  if (v !== 'ok') return fail('damaged');
  try {
    const { report, meta } = snapshotReport(d);
    return { ok: true, report, meta };
  } catch (e) {
    return fail('damaged');
  }
}

const p2 = (n) => String(n).padStart(2, '0');
/** Seconds after the first event → '+1d 03:00:02'. */
export function fmtElapsed(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const r = s - d * 86400;
  return '+' + d + 'd ' + p2(Math.floor(r / 3600)) + ':' + p2(Math.floor((r % 3600) / 60)) + ':' + p2(r % 60);
}
