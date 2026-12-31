// Stage 8, Part C: site/gap/backtest-capture.js.
// Pure helpers for Pine Script v6 Backtest-from-Pine export:
//   - generated Pine v6 snippet checked against the real 45-rule runAllChecks validator
//   - server/redact.mjs byte-for-byte preservation & depth/node safety
//   - inbox stream splitting & Stage 8B backwards compatibility
//   - chunking, out-of-order reassembly, TradingView 5xx retry deduplication, partial/conflict runs
//   - full round-trip against SAMPLE_TRADES_CSV + SAMPLE_ALERTS_CSV fixtures
//   - saved report serialization & summaryText / notes / copy accuracy
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import {
  BT_PROTOCOL, DEFAULT_LOOKBACK_DAYS, DEFAULT_CHUNK_SIZE, MAX_OPEN_TRADES, PACING_MS,
  isBacktestBody, isBacktestEvent, splitInboxEvents, tfToBarSec,
  parseBacktestChunk, assembleBacktestRuns, runToTradesCsv, pineExportSnippet,
  backtestRunLabel, incompleteRunText, backtestNotes,
  BT_BETA_LINE, BT_TIMING_NOTE, BT_PRIVACY_NOTE, BT_STEPS, NO_BACKTEST_TEXT,
  BT_DELAY_DEF_FILE, BT_DELAY_DEF_CAPTURE,
} from '../site/gap/backtest-capture.js';
import { eventsToCsv, CONSENT_TEXT } from '../site/gap/capture.js';
import { parseCsv } from '../site/gap/csv.js';
import { parseTrades } from '../site/gap/parse-trades.js';
import { parseAlerts } from '../site/gap/parse-alerts.js';
import { matchSlots } from '../site/gap/match.js';
import { buildReport, summaryText } from '../site/gap/report.js';
import { parseReport, serializeReport } from '../site/gap/store.js';
import { SAMPLE_TRADES_CSV, SAMPLE_ALERTS_CSV, SAMPLE_ALERT_NAME } from '../site/gap/samples.js';
import { redactSecrets } from '../server/redact.mjs';
import { CONFIG } from '../server/config.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = Date.UTC(2026, 10, 1, 12, 0, 5);
const ev = (seq, body, t = T, ct = 'application/json') => ({ seq, t, ct, body: typeof body === 'string' ? body : JSON.stringify(body) });

function loadValidator() {
  const indexHtml = readFileSync(join(REPO, 'site', 'index.html'), 'utf8');
  const makeStub = () => {
    const fn = function () { return stub; };
    const stub = new Proxy(fn, {
      get: (t, p) => (p === Symbol.toPrimitive || p === 'toString' ? () => '' : p === Symbol.iterator ? function* () {} : stub),
      set: () => true,
      apply: () => stub,
      construct: () => stub,
    });
    return stub;
  };
  const stub = makeStub();
  const sandbox = {
    L: (he, en) => en,
    document: stub, window: stub, navigator: stub, location: stub,
    localStorage: stub, sessionStorage: stub, history: stub,
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => stub, getComputedStyle: () => stub,
    URL, URLSearchParams, JSON, Math, console: { log() {}, warn() {}, error() {} },
    performance: { now: () => 0 },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const scripts = [...indexHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const engineScript = scripts.find((s) => s.includes('function runAllChecks'));
  try { vm.runInContext(engineScript, sandbox, { timeout: 15000 }); } catch (e) {
    if (typeof sandbox.runAllChecks !== 'function') throw e;
  }
  return sandbox.runAllChecks;
}

const runAllChecks = loadValidator();

test('splitInboxEvents and eventsToCsv: Stage 8B compatibility with zero phantom pollution', () => {
  const bt = { pc: 'bt1', s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT', run: 1760000000, i: 1, n: 1, tot: 1, fi: 0, d: 95, r: '1,1,1759647600,1759658400,120' };
  const malformedBt = { pc: 'bt1', run: 'bad' };
  const live1 = { name: 'Trend Rider', ticker: 'BTCUSDT', action: 'buy', timenow: '2026-11-01T12:00:02Z' };
  const live2 = 'plain text alert';
  const inbox = [ev(1, live1, T), ev(2, bt, T + 1000), ev(3, live2, T + 2000, 'text/plain'), ev(4, malformedBt, T + 3000)];

  assert.equal(isBacktestBody(JSON.stringify(bt)), true);
  assert.equal(isBacktestBody(JSON.stringify(malformedBt)), true, 'malformed bt1 still excluded from live alerts');
  assert.equal(isBacktestBody(JSON.stringify(live1)), false);
  assert.equal(isBacktestEvent(inbox[2]), false);

  const { alertEvents, backtestEvents } = splitInboxEvents(inbox);
  assert.deepEqual(alertEvents.map((e) => e.seq), [1, 3]);
  assert.deepEqual(backtestEvents.map((e) => e.seq), [2, 4]);

  /* Even if raw inbox events are passed directly to eventsToCsv, bt1 envelopes are skipped. */
  const parsed = parseAlerts(parseCsv(eventsToCsv(inbox, 'My strategy')));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.alerts.length, 2);
  assert.deepEqual(parsed.alerts.map((a) => a.name), ['Trend Rider', 'My strategy']);
});

test('tfToBarSec: maps Pine timeframe.period strings to Reality Gap bar seconds', () => {
  assert.equal(tfToBarSec('1'), 60);
  assert.equal(tfToBarSec('5'), 300);
  assert.equal(tfToBarSec('15'), 900);
  assert.equal(tfToBarSec('60'), 3600);
  assert.equal(tfToBarSec('240'), 14400);
  assert.equal(tfToBarSec('D'), 86400);
  assert.equal(tfToBarSec('1D'), 86400);
  assert.equal(tfToBarSec('W'), 604800);
  assert.equal(tfToBarSec('1W'), 604800);
  assert.equal(tfToBarSec('1H'), 3600);
  assert.equal(tfToBarSec('60S'), 60);
  assert.equal(tfToBarSec('7'), null);
  assert.equal(tfToBarSec('1M'), null);
  assert.equal(tfToBarSec(''), null);
});

test('server/redact.mjs preserves pc:"bt1" envelopes byte-for-byte even at 80+ trades', () => {
  const rows = Array.from({ length: DEFAULT_CHUNK_SIZE }, (_, idx) =>
    `${idx + 1},${idx % 2 ? -1 : 1},${1760000000 + idx * 3600},${1760003600 + idx * 3600},${(idx % 3 ? 123.4567 : -89.1234)}`
  ).join(';');
  const open = Array.from({ length: MAX_OPEN_TRADES }, (_, j) =>
    `${DEFAULT_CHUNK_SIZE + j + 1},1,${1760300000 + j * 60}`
  ).join(';');
  const body = JSON.stringify({
    pc: BT_PROTOCOL, s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT',
    run: 1760350000, i: 1, n: 1, tot: DEFAULT_CHUNK_SIZE, fi: 0, d: DEFAULT_LOOKBACK_DAYS, r: rows, o: open,
  });
  assert.ok(Buffer.byteLength(body) < 4096, `80-trade chunk (${Buffer.byteLength(body)} bytes) stays under TradingView's 4,096-char ceiling`);
  assert.ok(Buffer.byteLength(body) < CONFIG.maxBodyBytes, 'well under server 64 KB cap');
  assert.equal(redactSecrets(body), body, 'redactSecrets leaves clean bt1 envelope byte-for-byte unchanged');
});

test('assembleBacktestRuns: out-of-order chunks, 5xx retry dedup, partial, conflicting, and multi-run sorting', () => {
  const base = { pc: 'bt1', s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', cur: 'USDT', fi: 0, d: 95 };
  const c2 = { ...base, run: 1760005000, i: 2, n: 2, tot: 3, r: '3,-1,1760002000,1760004000,-15.5', o: '4,1,1760004500' };
  const c1 = { ...base, run: 1760005000, i: 1, n: 2, tot: 3, r: '1,1,1759990000,1759995000,42;2,1,1759996000,1760000000,10.25' };
  /* Older incomplete run (missing chunk 2) */
  const oldPartial = { ...base, run: 1759900000, i: 1, n: 3, tot: 10, r: '1,1,1759800000,1759810000,5' };
  /* Conflicting run (two different bodies for same chunk index) */
  const conf1 = { ...base, s: 'Other', run: 1759950000, i: 1, n: 1, tot: 1, r: '1,1,1759800000,1759810000,5' };
  const conf2 = { ...base, s: 'Other', run: 1759950000, i: 1, n: 1, tot: 1, r: '1,-1,1759800000,1759810000,-5' };

  const events = [
    ev(1, oldPartial, T),
    ev(2, c2, T + 1000),       /* chunk 2 arrives before chunk 1 */
    ev(3, c1, T + 2000),
    ev(4, c1, T + 7000),       /* TradingView 5xx retry duplicate of chunk 1 */
    ev(5, conf1, T + 8000),
    ev(6, conf2, T + 9000),
    ev(7, { pc: 'bt1', bad: true }, T + 10000),
  ];

  const { runs, invalid } = assembleBacktestRuns(events);
  assert.equal(invalid, 1);
  assert.equal(runs.length, 3);
  /* Sorted newest-first by run timestamp */
  assert.deepEqual(runs.map((r) => r.run), [1760005000, 1759950000, 1759900000]);

  const good = runs[0];
  assert.equal(good.complete, true);
  assert.equal(good.duplicateChunks, 1);
  assert.deepEqual(good.missingChunks, []);
  assert.deepEqual(good.closedTrades.map((t) => t.no), [1, 2, 3]);
  assert.deepEqual(good.openTrades, [{ no: 4, dir: 1, entrySec: 1760004500 }]);

  const conflict = runs[1];
  assert.equal(conflict.complete, false);
  assert.equal(conflict.conflict, true);
  assert.match(incompleteRunText(conflict), /conflicting chunks/);

  const partial = runs[2];
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.missingChunks, [2, 3]);
  assert.match(incompleteRunText(partial), /received 1 of 3 chunks \(missing #2, #3\)/);
});

test('zero closed trades export (tot: 0) with optional open entry is marked complete', () => {
  const emptyRun = { pc: 'bt1', s: 'Slow Strat', sym: 'ETHUSDT', tf: 'D', cur: 'USD', run: 1760100000, i: 1, n: 1, tot: 0, fi: 0, d: 95, r: '', o: '1,1,1760000000' };
  const { runs } = assembleBacktestRuns([ev(1, emptyRun)]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].complete, true);
  assert.equal(runs[0].closedTrades.length, 0);
  assert.equal(runs[0].openTrades.length, 1);
  const parsed = parseTrades(parseCsv(runToTradesCsv(runs[0])));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.slots.length, 1);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.trades[0].exitSlot, null);
  assert.equal(parsed.trades[0].pnl, null);
});

test('full round-trip: SAMPLE_TRADES_CSV via pc:"bt1" chunks + redactSecrets matches sample report exactly', () => {
  /* SAMPLE_TRADES_CSV is UTC+3 wall clock (offsetSec = 10800); Pine exports UTC epoch seconds. */
  const sampleTrades = parseTrades(parseCsv(SAMPLE_TRADES_CSV));
  const sampleAlerts = parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts.filter((a) => a.name === SAMPLE_ALERT_NAME);
  const OFFSET = 10800;

  const tuples = sampleTrades.trades.map((tr) => {
    const en = sampleTrades.slots[tr.entrySlot];
    const ex = sampleTrades.slots[tr.exitSlot];
    const dir = en.sides[0] === 'short' ? -1 : 1;
    return `${tr.no},${dir},${en.t - OFFSET},${ex.t - OFFSET},${tr.pnl}`;
  });
  /* Split into 2 chunks of 3 trades to exercise multi-chunk reassembly through redactSecrets. */
  const chunk1 = redactSecrets(JSON.stringify({
    pc: 'bt1', s: SAMPLE_ALERT_NAME, sym: 'BTCUSDT', tf: '60', cur: 'USDT',
    run: 1791400000, i: 1, n: 2, tot: 6, fi: 0, d: 95, r: tuples.slice(0, 3).join(';'),
  }));
  const chunk2 = redactSecrets(JSON.stringify({
    pc: 'bt1', s: SAMPLE_ALERT_NAME, sym: 'BTCUSDT', tf: '60', cur: 'USDT',
    run: 1791400000, i: 2, n: 2, tot: 6, fi: 0, d: 95, r: tuples.slice(3).join(';'),
  }));

  const iso = (sec) => new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
  const alertInbox = sampleAlerts.map((a, idx) =>
    ev(idx + 1, JSON.stringify({ name: a.name, ticker: a.ticker, ...JSON.parse(a.message), timenow: iso(a.t) }), a.t * 1000 + 800)
  );
  const mixedInbox = [...alertInbox, ev(100, chunk1, T), ev(101, chunk2, T + 15000), ev(102, chunk2, T + 20000)];

  const { alertEvents, backtestEvents } = splitInboxEvents(mixedInbox);
  assert.equal(alertEvents.length, 12);
  assert.equal(backtestEvents.length, 3);

  const { runs } = assembleBacktestRuns(backtestEvents);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].complete, true);
  assert.equal(runs[0].duplicateChunks, 1);

  const tradesCsv = runToTradesCsv(runs[0]);
  const parsedTrades = parseTrades(parseCsv(tradesCsv));
  assert.equal(parsedTrades.ok, true);
  assert.equal(parsedTrades.columns.pnl, 'Net P&L USDT');

  const alertsParsed = parseAlerts(parseCsv(eventsToCsv(alertEvents, 'unused'))).alerts;
  /* With Pine UTC timestamps, offsetSec is strictly 0. */
  const barSec = tfToBarSec(runs[0].tf);
  assert.equal(barSec, 3600);
  const match = matchSlots(parsedTrades.slots, alertsParsed, {
    offsetSec: 0, tolSec: barSec, windowStart: alertsParsed[0].t, windowEnd: alertsParsed.at(-1).t, entriesOnly: false,
  });
  const report = buildReport(parsedTrades.slots, parsedTrades.trades, alertsParsed, match, 0);
  assert.equal(report.verdict, 'severe');
  assert.deepEqual([report.matched, report.ghost, report.phantom, report.duplicates], [10, 2, 1, 1]);
  assert.equal((report.matchRate * 100).toFixed(1), '76.9');
  assert.equal(report.ghostPnl.toFixed(2), '200.00');
});

test('generated Pine v6 snippet passes real 45-rule runAllChecks with 0 added findings and does not mask R2', () => {
  const snippet = pineExportSnippet({ name: 'Trend "Rider" \\ v2\nline', lookbackDays: 95 });
  assert.ok(snippet.includes('strategy.closedtrades.first_index'));
  assert.ok(snippet.includes('strategy.closedtrades.entry_time('));
  assert.ok(snippet.includes('strategy.closedtrades.exit_time('));
  assert.ok(snippet.includes('strategy.closedtrades.size('));
  assert.ok(snippet.includes('strategy.closedtrades.profit('));
  assert.ok(snippet.includes('strategy.opentrades.entry_time('));
  assert.ok(snippet.includes('strategy.opentrades.size('));
  assert.ok(snippet.includes('alert(_pcMsg, alert.freq_once_per_bar_close)'));
  assert.ok(!snippet.includes('varip'), 'never uses varip (R6)');
  assert.ok(!snippet.includes('barstate.isconfirmed'), 'never inserts barstate.isconfirmed that would mask R2');
  assert.ok(!snippet.includes('str.format'), 'builds JSON via concatenation (avoids A3/A6)');
  assert.ok(!snippet.includes('{{'), 'never includes placeholders inside alert() (A1)');
  assert.ok(snippet.includes('input.string("Trend Rider  v2 line"'), 'sanitizes quotes, backslashes and newlines');

  /* Clean Pine v6 strategy with barstate.isconfirmed and explicit commission/slippage/margin: 0 findings before and after snippet. */
  const cleanStrategy = [
    '//@version=6',
    'strategy("Clean", overlay = true, commission_type = strategy.commission.percent, commission_value = 0.05, slippage = 1, margin_long = 100, margin_short = 100)',
    'fast = ta.ema(close, 9)',
    'slow = ta.ema(close, 21)',
    'goLong = ta.crossover(fast, slow)',
    'goShort = ta.crossunder(fast, slow)',
    'if barstate.isconfirmed and goLong',
    '    strategy.entry("Long", strategy.long)',
    'if barstate.isconfirmed and goShort',
    '    strategy.close("Long")',
  ].join('\n');
  assert.deepEqual([...runAllChecks(cleanStrategy)], [], 'clean baseline strategy has 0 findings');
  const combinedClean = [...runAllChecks(cleanStrategy + '\n\n' + snippet)];
  assert.deepEqual(combinedClean, [], 'appending generated snippet adds 0 errors, 0 warnings and 0 info findings');

  /* Buggy strategy missing barstate.isconfirmed: R2 MUST still fire after pasting the snippet. */
  const noConfirmedStrategy = [
    '//@version=6',
    'strategy("NoConfirmed", overlay = true, commission_type = strategy.commission.percent, commission_value = 0.05, slippage = 1, margin_long = 100, margin_short = 100)',
    'fast = ta.ema(close, 9)',
    'slow = ta.ema(close, 21)',
    'goLong = ta.crossover(fast, slow)',
    'if goLong',
    '    strategy.entry("Long", strategy.long)',
  ].join('\n');
  const beforeIds = [...runAllChecks(noConfirmedStrategy)].map((f) => f.ruleId);
  const afterIds = [...runAllChecks(noConfirmedStrategy + '\n\n' + snippet)].map((f) => f.ruleId);
  assert.ok(beforeIds.includes('R2'));
  assert.deepEqual(afterIds, beforeIds, 'snippet neither adds findings nor masks R2');
});

test('saved reports support optional tradesCapture metadata and stay backwards-compatible', () => {
  const mk = (tradesCapture) => ({
    name: 'Trend Rider · 2026-10-05',
    savedAt: '2026-12-30T12:00:00.000Z',
    verdict: 'severe',
    matchRate: 0.769,
    sample: false,
    inputs: {
      tradesText: 'Trade #,Type,Date/Time,Net P&L USDT',
      alertsText: 'Time,Name,Ticker,Description',
      tradesOverrides: {},
      alertsOverrides: {},
      selectedNames: ['Trend Rider'],
      barSec: 3600,
      offsetSec: 0,
      offsetManual: true,
      entriesOnly: false,
      direction: null,
      capture: null,
      ...(tradesCapture === undefined ? {} : { tradesCapture }),
    },
  });
  const good = { run: 1760000000, receivedAt: 1760000010, s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', fi: 0, d: 95, closedCount: 6, openCount: 0 };
  assert.deepEqual(parseReport(JSON.stringify(mk(good))).inputs.tradesCapture, good);
  assert.equal(serializeReport(mk(good)).ok, true);
  assert.ok(parseReport(JSON.stringify(mk(undefined))), 'older saved reports without tradesCapture still open');
  assert.ok(parseReport(JSON.stringify(mk(null))));
  for (const bad of [{}, 'yes', { ...good, run: 'x' }, { ...good, fi: -1 }, { ...good, closedCount: -2 }]) {
    assert.equal(parseReport(JSON.stringify(mk(bad))), null);
  }
});

test('copy, notes, summaryText and consent text reflect Gate P-3b and verified limits', () => {
  assert.ok(BT_BETA_LINE.includes('Pine Script v6') && BT_BETA_LINE.includes('not yet tested against a live TradingView strategy alert'));
  assert.ok(BT_TIMING_NOTE.includes('first realtime bar close'));
  assert.ok(BT_PRIVACY_NOTE.includes('trade timestamps, direction and P&L') && BT_PRIVACY_NOTE.includes('never your script source'));
  assert.ok(CONSENT_TEXT.includes(BT_PRIVACY_NOTE));
  assert.equal(BT_STEPS.length, 4);
  assert.ok(BT_STEPS[1].includes('alert() function calls only') && BT_STEPS[1].includes('Order fills and alert() function calls'));
  assert.ok(NO_BACKTEST_TEXT.includes('realtime bar to close'));
  assert.ok(BT_DELAY_DEF_FILE.includes('exported from Pine'));
  assert.ok(BT_DELAY_DEF_CAPTURE.includes('exported from Pine'));

  const notes = backtestNotes({ fi: 120, d: 95 });
  assert.equal(notes.length, 2);
  assert.match(notes[0], /trimmed the oldest 120 trades past its 9,000-trade limit.*#121/);
  assert.match(notes[1], /last 95 days/);
  assert.deepEqual(backtestNotes({ fi: 0, d: 0 }), []);

  const fmt = (s) => 'T' + s;
  const label = backtestRunLabel({ s: 'Trend Rider', sym: 'BTCUSDT', tf: '60', run: 100, complete: true, closedTrades: [{}, {}], openTrades: [{}] }, fmt);
  assert.equal(label, 'Trend Rider · BTCUSDT · 60 · 2 trades (+1 open) · T100 UTC');

  const sum = summaryText(
    { verdict: 'clean', matched: 10, ghost: 0, ghostExits: 0, phantom: 0, duplicates: 0, matchRate: 1, delay: null, ghostPnl: null, ghostPnlShare: null },
    { alertNames: ['Trend Rider'], barSec: 3600, offsetSec: 0, windowStart: 100, windowEnd: 200, tradesCapture: { run: 100 } },
  );
  assert.ok(sum.includes('Trades: exported from Pine, not a CSV file.'));
  assert.equal(parseBacktestChunk('not json'), null);
  assert.equal(parseBacktestChunk(JSON.stringify({ pc: 'bt1', run: 100, i: 2, n: 1, tot: 0, r: '' })), null);
  assert.equal(PACING_MS, 15_000);
});
