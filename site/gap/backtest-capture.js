/* Reality Gap — Backtest from Pine (stage 8, Part C). Pure helpers: generated Pine Script v6
   export snippet, inbox stream splitting, chunk parsing/deduplication/reassembly, List-of-trades
   CSV conversion, timeframe mapping, and Part C UI/report copy.

   Runs completely in the browser with zero network calls. Backtest chunks arrive through the
   same Stage 8B webhook inbox (/hook/:hookId) wrapped in a flat {"pc":"bt1",...} JSON envelope
   so server/ requires no changes and server/redact.mjs passes them through byte-for-byte. */
import { TIMEFRAMES } from './match.js';

export const BT_PROTOCOL = 'bt1';
export const DEFAULT_LOOKBACK_DAYS = 95;
export const DEFAULT_CHUNK_SIZE = 80;
export const MAX_OPEN_TRADES = 20;
export const PACING_MS = 15_000;

const MAX_SEC = 4_102_444_800; /* 2100-01-01T00:00:00Z */
const isSaneSec = (s) => typeof s === 'number' && Number.isInteger(s) && s >= 0 && s <= MAX_SEC;
const iso = (sec) => new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
/* Every field is quoted: csv.js opens a quote anywhere in an unquoted field. */
const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';

function jsonObject(body) {
  const text = String(body ?? '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** True when a webhook body carries a PineCheck Backtest-from-Pine envelope (even if a field
 *  inside is malformed), so backtest deliveries never leak into live alerts as phantom alerts. */
export function isBacktestBody(body) {
  const v = jsonObject(body);
  return !!(v && v.pc === BT_PROTOCOL);
}

export const isBacktestEvent = (event) => !!(event && isBacktestBody(event.body));

/** Partition inbox events into Stage 8B live alerts and Stage 8C Pine backtest chunks,
 *  preserving chronological order in both lists. */
export function splitInboxEvents(events) {
  const alertEvents = [];
  const backtestEvents = [];
  for (const e of events || []) {
    if (isBacktestEvent(e)) backtestEvents.push(e);
    else alertEvents.push(e);
  }
  return { alertEvents, backtestEvents };
}

/** Parse one Pine `timeframe.period` string (e.g. "1", "60", "240", "D", "W") into bar seconds
 *  matching match.js TIMEFRAMES, or null when unknown / unsupported. */
export function tfToBarSec(tf) {
  const s = String(tf ?? '').trim().toUpperCase();
  if (!s) return null;
  let sec = null;
  if (/^\d+$/.test(s)) sec = Number(s) * 60;
  else if (/^(\d*)D$/.test(s)) sec = (Number(s.slice(0, -1)) || 1) * 86400;
  else if (/^(\d*)W$/.test(s)) sec = (Number(s.slice(0, -1)) || 1) * 604800;
  else if (/^(\d+)H$/.test(s)) sec = Number(s.slice(0, -1)) * 3600;
  else if (/^(\d+)S$/.test(s)) sec = Number(s.slice(0, -1));
  return sec !== null && TIMEFRAMES.includes(sec) ? sec : null;
}

function parseClosedRows(raw) {
  if (raw === '') return { ok: true, trades: [] };
  if (typeof raw !== 'string') return { ok: false, trades: [] };
  const trades = [];
  for (const part of raw.split(';')) {
    if (!part) continue;
    const cols = part.split(',');
    if (cols.length < 4 || cols.length > 5) return { ok: false, trades: [] };
    const no = Number(cols[0]);
    const dir = Number(cols[1]);
    const entrySec = Number(cols[2]);
    const exitSec = Number(cols[3]);
    const pnlRaw = cols.length === 5 ? cols[4].trim() : '';
    const pnl = pnlRaw === '' ? null : Number(pnlRaw);
    if (!Number.isInteger(no) || no < 1) return { ok: false, trades: [] };
    if (dir !== 1 && dir !== -1) return { ok: false, trades: [] };
    if (!isSaneSec(entrySec) || !isSaneSec(exitSec)) return { ok: false, trades: [] };
    if (pnl !== null && !Number.isFinite(pnl)) return { ok: false, trades: [] };
    trades.push({ no, dir, entrySec, exitSec, pnl });
  }
  return { ok: true, trades };
}

function parseOpenRows(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, trades: [] };
  if (typeof raw !== 'string') return { ok: false, trades: [] };
  const trades = [];
  for (const part of raw.split(';')) {
    if (!part) continue;
    const cols = part.split(',');
    if (cols.length !== 3) return { ok: false, trades: [] };
    const no = Number(cols[0]);
    const dir = Number(cols[1]);
    const entrySec = Number(cols[2]);
    if (!Number.isInteger(no) || no < 1) return { ok: false, trades: [] };
    if (dir !== 1 && dir !== -1) return { ok: false, trades: [] };
    if (!isSaneSec(entrySec)) return { ok: false, trades: [] };
    trades.push({ no, dir, entrySec });
  }
  return { ok: true, trades };
}

/** Validate and parse one pc:"bt1" webhook body. Returns null for invalid or non-bt1 bodies. */
export function parseBacktestChunk(body) {
  const v = jsonObject(body);
  if (!v || v.pc !== BT_PROTOCOL) return null;
  if (!isSaneSec(v.run)) return null;
  if (!Number.isInteger(v.i) || !Number.isInteger(v.n) || v.i < 1 || v.n < 1 || v.i > v.n || v.n > 500) return null;
  if (!Number.isInteger(v.tot) || v.tot < 0 || v.tot > 100_000) return null;
  const fi = v.fi === undefined ? 0 : v.fi;
  const d = v.d === undefined ? 0 : v.d;
  if (!Number.isInteger(fi) || fi < 0 || !Number.isInteger(d) || d < 0) return null;
  const rRaw = v.r === undefined ? '' : v.r;
  const oRaw = v.o === undefined ? '' : v.o;
  const closed = parseClosedRows(rRaw);
  const open = parseOpenRows(oRaw);
  if (!closed.ok || !open.ok) return null;
  const s = typeof v.s === 'string' && v.s.trim() ? v.s.trim().slice(0, 100) : 'My strategy';
  const sym = typeof v.sym === 'string' ? v.sym.trim().slice(0, 64) : '';
  const tf = typeof v.tf === 'string' ? v.tf.trim().slice(0, 20) : '';
  const cur = typeof v.cur === 'string' ? v.cur.trim().replace(/[^A-Za-z0-9._$ -]/g, '').slice(0, 20) : '';
  return {
    pc: BT_PROTOCOL,
    s,
    sym,
    tf,
    cur,
    run: v.run,
    i: v.i,
    n: v.n,
    tot: v.tot,
    fi,
    d,
    rRaw,
    oRaw,
    closed: closed.trades,
    open: open.trades,
  };
}

/** Group, deduplicate (handles TradingView 5xx retries), and assemble Pine backtest runs
 *  from raw inbox backtest events. Returned newest-first by snapshot run timestamp. */
export function assembleBacktestRuns(backtestEvents) {
  const groups = new Map();
  let invalid = 0;

  for (const e of backtestEvents || []) {
    const chunk = parseBacktestChunk(e && e.body);
    if (!chunk) { invalid++; continue; }
    const id = chunk.run + ':' + chunk.s + ':' + chunk.sym + ':' + chunk.tf;
    let g = groups.get(id);
    if (!g) {
      g = {
        id,
        s: chunk.s,
        sym: chunk.sym,
        tf: chunk.tf,
        cur: chunk.cur,
        run: chunk.run,
        n: chunk.n,
        tot: chunk.tot,
        fi: chunk.fi,
        d: chunk.d,
        chunks: new Map(),
        duplicateChunks: 0,
        conflict: false,
        receivedAt: Math.floor((e.t || 0) / 1000),
      };
      groups.set(id, g);
    }
    const atSec = Math.floor((e.t || 0) / 1000);
    if (atSec > g.receivedAt) g.receivedAt = atSec;
    if (chunk.n !== g.n || chunk.tot !== g.tot) g.conflict = true;
    if (chunk.fi > g.fi) g.fi = chunk.fi;
    if (!g.cur && chunk.cur) g.cur = chunk.cur;

    const prev = g.chunks.get(chunk.i);
    if (prev) {
      if (prev.rRaw === chunk.rRaw && prev.oRaw === chunk.oRaw) {
        g.duplicateChunks++;
      } else {
        g.conflict = true;
        if ((e.seq ?? 0) >= prev.seq) g.chunks.set(chunk.i, { ...chunk, seq: e.seq ?? 0 });
      }
    } else {
      g.chunks.set(chunk.i, { ...chunk, seq: e.seq ?? 0 });
    }
  }

  const runs = [];
  for (const g of groups.values()) {
    const missingChunks = [];
    for (let idx = 1; idx <= g.n; idx++) if (!g.chunks.has(idx)) missingChunks.push(idx);

    const closedByNo = new Map();
    const openByNo = new Map();
    for (let idx = 1; idx <= g.n; idx++) {
      const ch = g.chunks.get(idx);
      if (!ch) continue;
      for (const tr of ch.closed) if (!closedByNo.has(tr.no)) closedByNo.set(tr.no, tr);
      for (const tr of ch.open) if (!openByNo.has(tr.no)) openByNo.set(tr.no, tr);
    }
    for (const no of closedByNo.keys()) openByNo.delete(no);

    const closedTrades = [...closedByNo.values()].sort((a, b) => a.no - b.no);
    const openTrades = [...openByNo.values()].sort((a, b) => a.no - b.no);
    const complete = missingChunks.length === 0 && !g.conflict && closedTrades.length === g.tot;

    runs.push({
      id: g.id,
      s: g.s,
      sym: g.sym,
      tf: g.tf,
      cur: g.cur,
      run: g.run,
      receivedAt: g.receivedAt,
      receivedChunks: g.chunks.size,
      expectedChunks: g.n,
      missingChunks,
      duplicateChunks: g.duplicateChunks,
      conflict: g.conflict,
      expectedClosed: g.tot,
      fi: g.fi,
      d: g.d,
      closedTrades,
      openTrades,
      complete,
    });
  }

  runs.sort((a, b) => b.run - a.run || b.receivedAt - a.receivedAt || a.id.localeCompare(b.id));
  return { runs, invalid };
}

/** Convert an assembled backtest run into standard List-of-trades CSV text that parseTrades()
 *  reads directly. Timestamps are ISO UTC (...Z), so the trades offset is always UTC+0. */
export function runToTradesCsv(run) {
  const pnlHead = run.cur ? 'Net P&L ' + run.cur : 'Net P&L';
  const rows = [['Trade #', 'Type', 'Date/Time', pnlHead].map(q).join(',')];
  for (const tr of run.closedTrades || []) {
    const side = tr.dir === 1 ? 'long' : 'short';
    rows.push([tr.no, 'Entry ' + side, iso(tr.entrySec), ''].map(q).join(','));
    rows.push([tr.no, 'Exit ' + side, iso(tr.exitSec), tr.pnl === null ? '' : String(tr.pnl)].map(q).join(','));
  }
  for (const tr of run.openTrades || []) {
    const side = tr.dir === 1 ? 'long' : 'short';
    rows.push([tr.no, 'Entry ' + side, iso(tr.entrySec), ''].map(q).join(','));
  }
  return rows.join('\n');
}

function escapePineString(text) {
  return String(text ?? '')
    .replace(/\\/g, '')
    .replace(/"/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 100) || 'My strategy';
}

/** Generate the Pine Script v6 snippet to paste at the bottom of a strategy.
 *  Designed to pass all 45 PineCheck validator rules with 0 findings without masking R2. */
export function pineExportSnippet({
  name = 'My strategy',
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  chunkSize = DEFAULT_CHUNK_SIZE,
  includeOpen = true,
} = {}) {
  const safeName = escapePineString(name);
  const days = Number.isInteger(lookbackDays) && lookbackDays >= 0 ? lookbackDays : DEFAULT_LOOKBACK_DAYS;
  const size = Number.isInteger(chunkSize) && chunkSize >= 1 && chunkSize <= 700 ? chunkSize : DEFAULT_CHUNK_SIZE;

  const lines = [
    '// === PineCheck Backtest Export (v1, beta) — paste at the bottom of your strategy ===',
    '_pcEnable = input.bool(true, "Enable backtest export", group = "PineCheck")',
    '_pcName   = input.string("' + safeName + '", "Strategy name", group = "PineCheck")',
    '_pcDays   = input.int(' + days + ', "Export last N days (0 = all)", minval = 0, group = "PineCheck")',
    '',
    'var int _pcRun = 0',
    'var int _pcStart = -1',
    'var int _pcNext = -1',
    'var int _pcTotal = 0',
    'var int _pcChunk = 0',
    'var int _pcChunks = 0',
    'var int _pcLastMs = 0',
    'var bool _pcDone = false',
    '',
    'if _pcEnable and barstate.isrealtime and not _pcDone',
    '    int _pcChunkSize = ' + size,
    '    if _pcRun == 0',
    '        int _pcFirst = strategy.closedtrades.first_index',
    '        int _pcCount = strategy.closedtrades',
    '        int _pcCutoff = _pcDays > 0 ? time - _pcDays * 86400000 : 0',
    '        int _pcFrom = _pcCount',
    '        if _pcCount > _pcFirst',
    '            if _pcDays == 0',
    '                _pcFrom := _pcFirst',
    '            else',
    '                int _pcLo = _pcFirst',
    '                int _pcHi = _pcCount - 1',
    '                while _pcLo <= _pcHi',
    '                    int _pcMid = math.floor((_pcLo + _pcHi) / 2.0)',
    '                    int _pcExT = strategy.closedtrades.exit_time(_pcMid)',
    '                    if not na(_pcExT) and _pcExT >= _pcCutoff',
    '                        _pcFrom := _pcMid',
    '                        _pcHi := _pcMid - 1',
    '                    else',
    '                        _pcLo := _pcMid + 1',
    '        _pcRun := math.floor(time / 1000.0)',
    '        _pcStart := _pcFrom',
    '        _pcNext := _pcFrom',
    '        _pcTotal := math.max(0, _pcCount - _pcFrom)',
    '        _pcChunks := math.max(1, math.ceil(_pcTotal / float(_pcChunkSize)))',
    '        _pcChunk := 0',
    '',
    '    if _pcLastMs == 0 or (time - _pcLastMs) >= ' + PACING_MS,
    '        int _pcFromIdx = math.max(_pcNext, strategy.closedtrades.first_index)',
    '        int _pcEnd = math.min(_pcStart + _pcTotal, _pcFromIdx + _pcChunkSize)',
    '        string _pcRows = ""',
    '        if _pcEnd > _pcFromIdx',
    '            int _pcLast = _pcEnd - 1',
    '            for _pcI = _pcFromIdx to _pcLast',
    '                int _pcEnT = strategy.closedtrades.entry_time(_pcI)',
    '                int _pcExT = strategy.closedtrades.exit_time(_pcI)',
    '                if not na(_pcEnT) and not na(_pcExT)',
    '                    string _pcDir = strategy.closedtrades.size(_pcI) >= 0 ? "1" : "-1"',
    '                    string _pcPnl = str.tostring(strategy.closedtrades.profit(_pcI), "0.####")',
    '                    string _pcRow = str.tostring(_pcI + 1) + "," + _pcDir + "," + str.tostring(math.floor(_pcEnT / 1000.0)) + "," + str.tostring(math.floor(_pcExT / 1000.0)) + "," + _pcPnl',
    '                    _pcRows := _pcRows == "" ? _pcRow : _pcRows + ";" + _pcRow',
    '        _pcChunk += 1',
    '        _pcNext := _pcEnd',
  ];

  if (includeOpen) {
    lines.push(
      '        string _pcOpen = ""',
      '        if _pcChunk >= _pcChunks and strategy.opentrades > 0',
      '            int _pcOpenEnd = math.min(strategy.opentrades, ' + MAX_OPEN_TRADES + ') - 1',
      '            for _pcJ = 0 to _pcOpenEnd',
      '                int _pcOEnT = strategy.opentrades.entry_time(_pcJ)',
      '                if not na(_pcOEnT)',
      '                    string _pcODir = strategy.opentrades.size(_pcJ) >= 0 ? "1" : "-1"',
      '                    string _pcORow = str.tostring(strategy.closedtrades + _pcJ + 1) + "," + _pcODir + "," + str.tostring(math.floor(_pcOEnT / 1000.0))',
      '                    _pcOpen := _pcOpen == "" ? _pcORow : _pcOpen + ";" + _pcORow',
    );
  }

  lines.push(
    '        string _pcSafeName = str.replace_all(str.replace_all(str.replace_all(str.replace_all(_pcName, "\\\\", ""), \'"\', ""), "\\r", ""), "\\n", " ")',
    '        string _pcMsg = \'{"pc":"bt1","s":"\' + _pcSafeName + \'","sym":"\' + syminfo.ticker + \'","tf":"\' + timeframe.period + \'","cur":"\' + strategy.account_currency + \'","run":\' + str.tostring(_pcRun) + \',"i":\' + str.tostring(_pcChunk) + \',"n":\' + str.tostring(_pcChunks) + \',"tot":\' + str.tostring(_pcTotal) + \',"fi":\' + str.tostring(strategy.closedtrades.first_index) + \',"d":\' + str.tostring(_pcDays) + \',"r":"\' + _pcRows + \'"\'' + (includeOpen ? ' + (_pcOpen != "" ? \',"o":"\' + _pcOpen + \'"\' : "")' : '') + " + '}'",
    '        alert(_pcMsg, alert.freq_once_per_bar_close)',
    '        _pcLastMs := time',
    '        if _pcChunk >= _pcChunks',
    '            _pcDone := true',
  );

  return lines.join('\n');
}

/* ---------- copy (Stage 8, Part C) ---------- */

export const BT_BETA_LINE = "Beta. Built to Pine Script v6 and TradingView's published webhook format and not yet tested against a live TradingView strategy alert.";
export const BT_TIMING_NOTE = 'Exports on the first realtime bar close after you create or restart the alert (TradingView only fires alert() on realtime bars). On higher timeframes or closed markets, it waits for the next bar close.';
export const BT_PRIVACY_NOTE = "If you paste this optional snippet into your strategy, TradingView sends your strategy's trade timestamps, direction and P&L (never your script source) to the same inbox, under the same 90-day, 5,000-event and delete-anytime terms.";
export const BT_STEPS = [
  'Paste the Pine v6 block below at the bottom of your strategy in TradingView, save it, and add it to the chart.',
  'Create a dedicated alert on the strategy with Condition set to "alert() function calls only" (recommended so your live alert stays untouched; "Order fills and alert() function calls" also works if you prefer one alert).',
  'Turn on the webhook option of that alert and paste the same PineCheck webhook address shown above.',
  'Wait for the next realtime bar to close, then press Load backtest from Pine below. To refresh later, pause and restart that alert in TradingView.',
];
export const NO_BACKTEST_TEXT = 'This inbox holds no Pine backtest export yet. Paste the snippet into your strategy, create the alert, and wait for a realtime bar to close.';
export const BT_DELAY_DEF_FILE = "Delay runs from each matched signal's time exported from Pine to TradingView's fire time for its first alert in the Alerts log. Time a webhook or broker took after that is in neither record.";
export const BT_DELAY_DEF_CAPTURE = "Delay runs from each matched signal's time exported from Pine to the fire time TradingView wrote into the alert's message.";

export function backtestRunLabel(run, fmt) {
  const closed = run.closedTrades.length;
  const open = run.openTrades.length;
  const trades = closed + (closed === 1 ? ' trade' : ' trades') + (open ? ' (+' + open + ' open)' : '');
  const meta = [run.s, run.sym, run.tf].filter(Boolean).join(' · ');
  const state = run.complete
    ? trades
    : 'incomplete: ' + run.receivedChunks + '/' + run.expectedChunks + ' chunks';
  return meta + ' · ' + state + ' · ' + fmt(run.run) + ' UTC';
}

export function incompleteRunText(run) {
  if (run.conflict) return 'This backtest snapshot has conflicting chunks for the same run. Pause and restart the alert in TradingView to send a clean snapshot.';
  if (run.missingChunks.length) {
    return 'Incomplete backtest snapshot: received ' + run.receivedChunks + ' of ' + run.expectedChunks
      + ' chunks (missing #' + run.missingChunks.slice(0, 5).join(', #') + (run.missingChunks.length > 5 ? ', …' : '')
      + '). Wait for the remaining realtime bars to close, or pause and restart the alert in TradingView.';
  }
  return 'Incomplete backtest snapshot: expected ' + run.expectedClosed + ' closed trades, received ' + run.closedTrades.length
    + '. Pause and restart the alert in TradingView to send a clean snapshot.';
}

export function backtestNotes(meta) {
  if (!meta) return [];
  const notes = [];
  if (meta.fi > 0) {
    notes.push('TradingView trimmed the oldest ' + meta.fi.toLocaleString('en-US')
      + ' trades past its 9,000-trade limit; this Pine snapshot starts at trade #' + (meta.fi + 1).toLocaleString('en-US') + '.');
  }
  if (meta.d > 0) {
    notes.push('This Pine snapshot covers trades closed in the last ' + meta.d + (meta.d === 1 ? ' day.' : ' days.'));
  }
  return notes;
}
