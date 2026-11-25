/**
 * Reality Gap unit tests (zero-dependency, Node >= 18).
 * Run:  node --test tests/gap.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, resolveColumns, parseTime, parseNumber } from '../site/gap/csv.js';
import { parseTrades } from '../site/gap/parse-trades.js';
import { parseAlerts, alertNames } from '../site/gap/parse-alerts.js';
import { inferBarSeconds, matchSlots, detectOffset } from '../site/gap/match.js';
import {
  buildReport, selectCauses, summaryText, tradeStats, fmtUtc, fmtOffset, fmtBar,
  nearestRank, delayStats, fmtDelay, delaySub, delayNotes, DELAY_DEF, DELAY_BAR_OPEN_NOTE,
  SYMPTOM_RULES, SYMPTOM_TITLE, CAN_EXPLAIN, NON_CODE_CAUSES, BAR_CLOSE_NOTE, EXIT_HINT,
} from '../site/gap/report.js';
import { SAMPLE_TRADES_CSV, SAMPLE_ALERTS_CSV, SAMPLE_ALERT_NAME } from '../site/gap/samples.js';
import { timelineMarks, statusCounts } from '../site/gap/timeline.js';
import { REPORT_PREFIX, MAX_REPORT_CHARS, serializeReport, parseReport, listReports, deleteReport } from '../site/gap/store.js';

import { classifyCsv, routeFiles } from '../site/gap/classify.js';
import { parsePayload, expectedActions, alertAction, suggestDirection, auditPayloads } from '../site/gap/payload.js';

const fx = (n) => readFileSync(new URL('./fixtures/gap/' + n, import.meta.url), 'utf8');

test('summaryText: a sample report is marked as sample data', () => {
  const meta = { windowStart: 0, windowEnd: 3600, alertNames: ['A'], barSec: 3600, offsetSec: 0 };
  assert.ok(!summaryText(sampleReport(), meta).includes('Sample data'));
  assert.equal(summaryText(sampleReport(), { ...meta, sample: true }).split('\n')[1], 'Sample data, not a real strategy.');
});

/* ---------- classify.js ---------- */

test('classifyCsv: both sample files', () => {
  assert.equal(classifyCsv(parseCsv(fx('trades-sample.csv')).headers), 'trades');
  assert.equal(classifyCsv(parseCsv(fx('alerts-sample.csv')).headers), 'alerts');
});

test('classifyCsv: other header spellings', () => {
  assert.equal(classifyCsv(['Trade No', 'Type', 'Date and time', 'Profit USD']), 'trades');
  assert.equal(classifyCsv(['Alert name', 'Time triggered', 'Message']), 'alerts');
});

test('classifyCsv: the fields both files share say nothing', () => {
  assert.equal(classifyCsv(['Date/Time', 'Price']), null);
  assert.equal(classifyCsv(['Time', 'Ticker', 'Description']), null);   /* an alerts log without a name */
  assert.equal(classifyCsv(['Trade #', 'Date/Time']), null);            /* a trade number without a type */
  assert.equal(classifyCsv(['Trade #', 'Type', 'Name', 'Date/Time']), null); /* could be either */
  assert.equal(classifyCsv([]), null);
});

test('routeFiles: a recognised file goes to its slot, whatever zone it was dropped on', () => {
  assert.deepEqual(routeFiles(['trades'], 'alerts'), [{ slot: 'trades', why: 'classified' }]);
  assert.deepEqual(routeFiles(['alerts', 'trades'], null), [{ slot: 'alerts', why: 'classified' }, { slot: 'trades', why: 'classified' }]);
});

test('routeFiles: an unrecognised file falls back to the zone, or is refused without one', () => {
  assert.deepEqual(routeFiles([null], 'alerts'), [{ slot: 'alerts', why: 'zone' }]);
  assert.deepEqual(routeFiles([null], null), [{ slot: null, why: 'unknown' }]);
});

test('routeFiles: two files', () => {
  /* one recognised: the other can only be the other file */
  assert.deepEqual(routeFiles(['trades', null], null), [{ slot: 'trades', why: 'classified' }, { slot: 'alerts', why: 'pair' }]);
  assert.deepEqual(routeFiles([null, 'alerts'], 'alerts'), [{ slot: 'trades', why: 'pair' }, { slot: 'alerts', why: 'classified' }]);
  /* neither recognised: no way to tell them apart, even on a zone */
  assert.deepEqual(routeFiles([null, null], 'trades'), [{ slot: null, why: 'unknown' }, { slot: null, why: 'unknown' }]);
  /* both the same kind: the first is loaded */
  assert.deepEqual(routeFiles(['trades', 'trades'], null), [{ slot: 'trades', why: 'classified' }, { slot: null, why: 'same' }]);
});

/* ---------- samples.js ---------- */

test('samples: the in-app sample files are the test fixtures', () => {
  /* A checkout with autocrlf may turn either file's line ends into CRLF; the content
     is what must match. */
  const lf = (s) => s.replace(/\r\n/g, '\n');
  assert.equal(lf(SAMPLE_TRADES_CSV), lf(fx('trades-sample.csv')));
  assert.equal(lf(SAMPLE_ALERTS_CSV), lf(fx('alerts-sample.csv')));
});

test('samples: the alert the button ticks exists in the sample log', () => {
  const names = alertNames(parseAlerts(parseCsv(SAMPLE_ALERTS_CSV)).alerts).map((n) => n.name);
  assert.ok(names.includes(SAMPLE_ALERT_NAME));
});

/* ---------- csv.js ---------- */

test('parseCsv: BOM, semicolon delimiter, CRLF, empty lines', () => {
  const r = parseCsv('﻿Time;Name\r\n2026-10-05 07:00:02;A\r\n\r\n2026-10-05 08:00:00;B\r\n');
  assert.deepEqual(r.headers, ['Time', 'Name']);
  assert.deepEqual(r.rows, [['2026-10-05 07:00:02', 'A'], ['2026-10-05 08:00:00', 'B']]);
});

test('parseCsv: quoted field with JSON, commas and a newline', () => {
  const r = parseCsv('Name,Description\n"Trend Rider","{""action"":""buy"",\n""qty"":1}"\n');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0][1], '{"action":"buy",\n"qty":1}');
});

test('parseCsv: empty text', () => {
  assert.deepEqual(parseCsv(''), { headers: [], rows: [] });
});

test('resolveColumns: alias with currency suffix, missing field, override', () => {
  const aliases = { price: ['price'], time: ['date/time'], pnl: ['net p&l'] };
  const a = resolveColumns(['Trade #', 'Price USDT', 'Date/Time'], aliases, ['price', 'time', 'pnl']);
  assert.deepEqual(a.map, { price: 1, time: 2 });
  assert.deepEqual(a.missing, ['pnl']);
  const b = resolveColumns(['x', 'y'], aliases, ['price'], { price: 1 });
  assert.deepEqual(b, { map: { price: 1 }, missing: [] });
});

test('parseTime: accepted and rejected formats', () => {
  assert.equal(parseTime('2026-10-05 07:00'), 1791183600);
  assert.equal(parseTime('2026-10-05 07:00:02'), 1791183602);
  assert.equal(parseTime('2026-10-05T10:00:00+03:00'), 1791183600);
  assert.equal(parseTime('2026-10-05T07:00:00Z'), 1791183600);
  assert.ok(Number.isNaN(parseTime('Oct 05, 2026, 10:00')));
  assert.ok(Number.isNaN(parseTime('')));
});

test('parseNumber: currency, thousands, unicode minus', () => {
  assert.equal(parseNumber('−1,234.50 USDT'), -1234.5);
  assert.equal(parseNumber('120'), 120);
  assert.ok(Number.isNaN(parseNumber('')));
});

/* ---------- parse-trades.js / parse-alerts.js ---------- */

test('parseTrades: sample file', () => {
  const r = parseTrades(parseCsv(fx('trades-sample.csv')));
  assert.equal(r.ok, true);
  assert.equal(r.slots.length, 12);
  assert.equal(r.trades.length, 6);
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.slots[0], { t: parseTime('2026-10-05 10:00'), rows: 1, kinds: ['entry'], sides: ['long'], tradeNos: [1] });
  assert.deepEqual(r.trades[2], { no: 3, entrySlot: 4, exitSlot: 5, pnl: 200 });
});

test('parseTrades: reversal rows share one slot; open trade has no exit', () => {
  const r = parseTrades(parseCsv(
    'Trade #,Type,Date/Time,Net P&L\n1,Entry long,2026-10-05 10:00,\n1,Exit long,2026-10-05 12:00,50\n2,Entry short,2026-10-05 12:00,\n'));
  assert.equal(r.slots.length, 2);
  assert.deepEqual(r.slots[1].kinds, ['exit', 'entry']);
  assert.equal(r.slots[1].rows, 2);
  assert.deepEqual(r.trades[1], { no: 2, entrySlot: 1, exitSlot: null, pnl: null });
});

test('parseTrades: bad date and unknown type are skipped and counted; P&L formats', () => {
  const r = parseTrades(parseCsv(
    'Trade #,Type,Date/Time,Profit\n1,Entry long,"Oct 05, 2026, 10:00",\n1,Exit long,2026-10-05 12:00,"−1,234.50 USDT"\n2,Margin call,2026-10-05 13:00,\n'));
  assert.equal(r.skipped, 2);
  assert.equal(r.trades[0].pnl, -1234.5);
});

test('parseTrades: an alerts file is rejected with the missing fields', () => {
  const r = parseTrades(parseCsv(fx('alerts-sample.csv')));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['tradeNo', 'type', 'time']);
});

test('parseAlerts + alertNames: sample file', () => {
  const r = parseAlerts(parseCsv(fx('alerts-sample.csv')));
  assert.equal(r.ok, true);
  assert.equal(r.alerts.length, 14);
  assert.equal(r.alerts[0].message, '{"action":"buy"}');
  assert.deepEqual(alertNames(r.alerts), [
    { name: 'Trend Rider', count: 12, tickers: ['BTCUSDT'] },
    { name: 'Other alert', count: 2, tickers: ['ETHUSDT'] },
  ]);
});

test('resolveColumns: an earlier alias beats an earlier header', () => {
  const r = resolveColumns(['Date created', 'Time triggering'], { time: ['time', 'date'] }, ['time']);
  assert.deepEqual(r.map, { time: 1 });
});

/* ---------- match.js ---------- */

const sample = () => {
  const { slots, trades } = parseTrades(parseCsv(fx('trades-sample.csv')));
  const all = parseAlerts(parseCsv(fx('alerts-sample.csv'))).alerts;
  const alerts = all.filter((a) => a.name === 'Trend Rider');
  return { slots, trades, alerts, windowStart: alerts[0].t, windowEnd: all.at(-1).t };
};
const opts = (s, extra = {}) => ({ offsetSec: 10800, tolSec: 3600, windowStart: s.windowStart, windowEnd: s.windowEnd, entriesOnly: false, ...extra });
const count = (arr, v) => arr.filter((x) => x === v).length;

test('inferBarSeconds', () => {
  assert.equal(inferBarSeconds(sample().slots), 3600);
  assert.equal(inferBarSeconds([{ t: 0 }, { t: 5400 }, { t: 9000 }]), 1800);
  assert.equal(inferBarSeconds([{ t: 100 }]), null);
});

test('detectOffset: finds UTC+3 on the sample', () => {
  const s = sample();
  assert.deepEqual(detectOffset(s.slots, s.alerts, 3600), { offsetSec: 10800, matched: 10, ambiguous: false });
});

test('detectOffset: refuses to guess with fewer than 3 matches', () => {
  const r = detectOffset(
    [{ t: 0, rows: 1, kinds: ['entry'], tradeNos: [1] }, { t: 7200, rows: 1, kinds: ['exit'], tradeNos: [1] }],
    [{ t: 2 }, { t: 7202 }], 3600);
  assert.equal(r.offsetSec, null);
  assert.equal(r.ambiguous, true);
});

test('matchSlots: sample gives 10 matched, 2 ghosts, 1 phantom, 1 duplicate', () => {
  const s = sample();
  const m = matchSlots(s.slots, s.alerts, opts(s));
  assert.equal(count(m.status, 'matched'), 10);
  assert.deepEqual(m.status.slice(4, 6), ['ghost', 'ghost']);
  assert.equal(m.phantoms.length, 1);
  assert.equal(s.alerts[m.phantoms[0]].t, parseTime('2026-10-06 02:30:05'));
  assert.equal(m.duplicates, 1);
  assert.equal(m.slotAlerts[8].length, 2);
  assert.equal(m.ignored, 0);
});

test('matchSlots: slots before the earliest alert are outside, not ghosts', () => {
  const s = sample();
  const late = s.alerts.filter((a) => a.t >= parseTime('2026-10-06 00:00:00'));
  const m = matchSlots(s.slots, late, opts(s, { windowStart: late[0].t }));
  assert.deepEqual(m.status.slice(0, 6), ['outside', 'outside', 'outside', 'outside', 'outside', 'outside']);
  assert.equal(count(m.status, 'ghost'), 0);
});

test('matchSlots: files that do not overlap leave every slot outside', () => {
  const s = sample();
  const later = [{ t: parseTime('2026-11-01 00:00:00') }, { t: parseTime('2026-11-02 00:00:00') }];
  const m = matchSlots(s.slots, later, opts(s, { windowStart: later[0].t, windowEnd: later[1].t }));
  assert.equal(count(m.status, 'outside'), 12);
  assert.equal(m.phantoms.length, 0);
  assert.equal(m.alertsOutside, 2);
});

test('matchSlots: entriesOnly drops exit slots and ignores their alerts', () => {
  const s = sample();
  const m = matchSlots(s.slots, s.alerts, opts(s, { entriesOnly: true }));
  assert.equal(count(m.status, 'dropped'), 6);
  assert.equal(count(m.status, 'matched'), 5);
  assert.equal(count(m.status, 'ghost'), 1);
  assert.equal(m.ignored, 5);
  assert.equal(m.phantoms.length, 1);
});

/* ---------- report.js ---------- */

const sampleReport = () => {
  const s = sample();
  return buildReport(s.slots, s.trades, s.alerts, matchSlots(s.slots, s.alerts, opts(s)), 10800);
};

test('buildReport: sample numbers', () => {
  const r = sampleReport();
  assert.equal(r.matched, 10);
  assert.equal(r.ghost, 2);
  assert.equal(r.phantom, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(r.outsideWindow, 0);
  assert.ok(Math.abs(r.matchRate - 10 / 13) < 1e-9);
  assert.equal(r.ghostPnl, 200);
  assert.ok(Math.abs(r.ghostPnlShare - 200 / 480) < 1e-9);
  assert.equal(r.ghostExits, 1);
  assert.equal(r.medianDelaySec, 2);
  assert.equal(r.verdict, 'severe');
  assert.equal(r.rows.length, 13);
  assert.equal(r.rows.filter((x) => x.status === 'duplicate').length, 1);
  assert.equal(r.rows.filter((x) => x.kind === 'alert').length, 1);
  assert.deepEqual(r.rows[0], { t: parseTime('2026-10-05 07:00'), kind: 'entry', tradeNos: [1], status: 'matched', alerts: 1, delaySec: 2 });
});

test('buildReport: verdict ladder', () => {
  const slot = (t) => ({ t, rows: 1, kinds: ['entry'], tradeNos: [1] });
  const mk = (n, ghosts) => {
    const slots = Array.from({ length: n }, (_, i) => slot(i * 3600));
    const status = slots.map((_, i) => (i < ghosts ? 'ghost' : 'matched'));
    const alerts = slots.map((s) => ({ t: s.t + 1 }));
    const slotAlerts = slots.map((_, i) => (i < ghosts ? [] : [i]));
    return buildReport(slots, [], alerts, { status, slotAlerts, phantoms: [], duplicates: 0, ignored: 0 }, 0).verdict;
  };
  assert.equal(mk(9, 0), 'insufficient');
  assert.equal(mk(20, 0), 'clean');
  assert.equal(mk(20, 1), 'minor');        // 19/20 = 0.95
  assert.equal(mk(20, 4), 'significant');  // 16/20 = 0.80
  assert.equal(mk(20, 5), 'severe');       // 15/20 = 0.75
});

test('buildReport: no P&L column and non-positive net', () => {
  const slots = [{ t: 0, rows: 1, kinds: ['entry'], tradeNos: [1] }];
  const m = { status: ['ghost'], slotAlerts: [[]], phantoms: [], duplicates: 0, ignored: 0 };
  assert.equal(buildReport(slots, [{ no: 1, entrySlot: 0, exitSlot: null, pnl: null }], [], m, 0).ghostPnl, null);
  const r = buildReport(slots, [{ no: 1, entrySlot: 0, exitSlot: null, pnl: -50 }], [], m, 0);
  assert.equal(r.ghostPnl, -50);
  assert.equal(r.ghostPnlShare, null);
});

/* ids(c) → { ghost: ['R1'], duplicate: ['A4'] }: which rules each symptom group lists. */
const ids = (c) => Object.fromEntries(c.groups.map((g) => [g.symptom, g.items.map((i) => i.finding.ruleId)]));
const obs = (o) => ({ ghost: 0, phantom: 0, duplicates: 0, ghostExits: 0, ...o });
const BAR_CLOSE = { isStrategy: true, everyTick: false, onFills: false, pooc: false, pyramiding: 0 };

test('selectCauses: groups found rules under the symptom the report saw', () => {
  const f = [{ ruleId: 'R1' }, { ruleId: 'A4' }, { ruleId: 'S7' }, { ruleId: 'R3' }];
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f)), { ghost: ['R1'] });
  assert.deepEqual(ids(selectCauses(obs({ duplicates: 2 }), f)), { duplicate: ['A4'] });
  assert.deepEqual(ids(selectCauses(obs({ ghost: 2, phantom: 1, duplicates: 1 }), f)),
    { ghost: ['R1'], phantom: ['R1', 'A4'], duplicate: ['A4'] });
  assert.deepEqual(selectCauses(obs({}), f), { groups: [], notCause: [], exitHint: false });
});

test('selectCauses: each group carries its count and one sentence per rule', () => {
  const c = selectCauses(obs({ ghost: 2, phantom: 1 }), [{ ruleId: 'R2' }]);
  assert.deepEqual(c.groups.map((g) => [g.symptom, g.count]), [['ghost', 2], ['phantom', 1]]);
  for (const g of c.groups) for (const i of g.items) assert.ok(i.why.length > 20, g.symptom + ' ' + i.finding.ruleId);
  assert.notEqual(c.groups[0].items[0].why, c.groups[1].items[0].why);
});

test('selectCauses: a bar-close strategy does not list R2 under phantoms, an indicator does', () => {
  const f = [{ ruleId: 'R2' }, { ruleId: 'A2' }, { ruleId: 'R1' }];
  const strat = selectCauses(obs({ phantom: 1 }), f, BAR_CLOSE);
  assert.deepEqual(ids(strat), { phantom: ['R1'] });
  assert.deepEqual(strat.notCause.map((x) => x.ruleId), ['R2', 'A2']);
  const indicator = selectCauses(obs({ phantom: 1 }), f, { isStrategy: false, everyTick: null, onFills: null, pooc: null, pyramiding: null });
  assert.deepEqual(ids(indicator), { phantom: ['R1', 'R2', 'A2'] });
  assert.deepEqual(indicator.notCause, []);
});

test('selectCauses: no model, an unreadable flag or intrabar calculation exempt nothing', () => {
  const f = [{ ruleId: 'R2' }, { ruleId: 'R6' }];
  const want = { ghost: ['R2', 'R6'] };
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f)), want);
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f, null)), want);
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f, { ...BAR_CLOSE, everyTick: null })), want);
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f, { ...BAR_CLOSE, onFills: true })), want);
  assert.deepEqual(ids(selectCauses(obs({ ghost: 1 }), f, { ...BAR_CLOSE, everyTick: true })), want);
});

test('selectCauses: a rule that is exempt in every group is listed once as not a cause', () => {
  const c = selectCauses(obs({ ghost: 1, phantom: 1, duplicates: 1 }), [{ ruleId: 'A4' }, { ruleId: 'R2' }], BAR_CLOSE);
  assert.deepEqual(c.groups, []);
  assert.deepEqual(c.notCause.map((x) => x.ruleId), ['A4', 'R2']);
});

test('selectCauses: ghost exits get their own group and, when every ghost is an exit, a hint', () => {
  const c = selectCauses(obs({ ghost: 2, ghostExits: 2 }), [{ ruleId: 'A5' }]);
  assert.deepEqual(ids(c), { ghostExit: ['A5'] });
  assert.equal(c.exitHint, true);
  assert.equal(selectCauses(obs({ ghost: 2, ghostExits: 1 }), []).exitHint, false);
  assert.equal(selectCauses(obs({ ghost: 2, ghostExits: 2, entriesOnly: true }), []).exitHint, false);
});

test('report copy: no sentence claims a rule caused the gap', () => {
  const all = Object.values(CAN_EXPLAIN).flatMap((m) => Object.values(m))
    .concat(NON_CODE_CAUSES, Object.values(SYMPTOM_TITLE).flat(), [BAR_CLOSE_NOTE, EXIT_HINT]);
  for (const s of all) assert.ok(!/\bcaused\b/i.test(s), s);
  for (const [symptom, rules] of Object.entries(SYMPTOM_RULES)) {
    for (const id of rules) assert.equal(typeof CAN_EXPLAIN[symptom][id], 'string', symptom + ' ' + id + ' has no sentence');
  }
});

test('summaryText: headline and key numbers', () => {
  const s = sample();
  const txt = summaryText(sampleReport(), { alertNames: ['Trend Rider'], barSec: 3600, offsetSec: 10800, windowStart: s.windowStart, windowEnd: s.windowEnd });
  assert.equal(txt.split('\n')[0], 'PineCheck Reality Gap — Severe gap');
  assert.ok(txt.includes('76.9%'));
  assert.ok(txt.includes('Trend Rider'));
});

/* ---------- fixes from the whole-branch review ---------- */

const hourly = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ t: (from + i) * 3600, rows: 1, kinds: ['entry'], tradeNos: [i + 1] }));
const plain = (alerts, extra = {}) => ({ offsetSec: 0, tolSec: 3600, windowStart: alerts[0].t, windowEnd: alerts.at(-1).t, entriesOnly: false, ...extra });

test('parseNumber: sign and decimal-separator variants', () => {
  assert.equal(parseNumber('-$40.00'), -40);
  assert.equal(parseNumber('(40)'), -40);
  assert.equal(parseNumber('− 1,234.50'), -1234.5);
  assert.equal(parseNumber('120,50'), 120.5);
  assert.equal(parseNumber('1.234,50'), 1234.5);
  assert.equal(parseNumber('1,234'), 1234);
  assert.equal(parseNumber('1,234,567.8'), 1234567.8);
});

test('parseTime: a date-only cell is midnight', () => {
  assert.equal(parseTime('2026-10-05'), 1791158400);
});

test('resolveColumns: a percent column never matches', () => {
  assert.deepEqual(resolveColumns(['Profit %', 'Profit USD'], { pnl: ['profit'] }, []).map, { pnl: 1 });
});

test('matchSlots: a truncated log with zero-delay alerts leaves no false ghost', () => {
  const slots = hourly(14);
  const alerts = slots.slice(3).map((s) => ({ t: s.t }));
  const m = matchSlots(slots, alerts, plain(alerts));
  assert.deepEqual(m.status.slice(0, 3), ['outside', 'outside', 'outside']);
  assert.equal(count(m.status, 'ghost'), 0);
  assert.equal(count(m.status, 'matched'), 11);
});

test('matchSlots: alerts outside the backtest date range are not phantoms', () => {
  const slots = hourly(5, 100);
  const alerts = [{ t: 10 * 3600 }, { t: 50 * 3600 }, ...slots.map((s) => ({ t: s.t + 2 })), { t: 200 * 3600 }];
  const m = matchSlots(slots, alerts, plain(alerts));
  assert.equal(m.phantoms.length, 0);
  assert.equal(m.alertsOutside, 3);
  assert.equal(count(m.status, 'matched'), 5);
});

test('buildReport: carries alertsOutside through', () => {
  const slots = hourly(1);
  const m = { status: ['matched'], slotAlerts: [[0]], phantoms: [], duplicates: 0, ignored: 0, alertsOutside: 3 };
  assert.equal(buildReport(slots, [], [{ t: 1 }], m, 0).alertsOutside, 3);
});

/* ---------- stage 2: minors deferred from the Reality review ---------- */

/* entry · reversal (exit + entry) · exit, with two alerts on the reversal bar */
const reversal = () => ({
  slots: [
    { t: 3600, rows: 1, kinds: ['entry'], tradeNos: [1] },
    { t: 7200, rows: 2, kinds: ['exit', 'entry'], tradeNos: [1, 2] },
    { t: 10800, rows: 1, kinds: ['exit'], tradeNos: [2] },
  ],
  trades: [{ no: 1, entrySlot: 0, exitSlot: 1, pnl: null }, { no: 2, entrySlot: 1, exitSlot: 2, pnl: null }],
  alerts: [{ t: 3602 }, { t: 7202 }, { t: 7210 }],
  opts: { offsetSec: 0, tolSec: 3600, windowStart: 3602, windowEnd: 7210 },
});

test('matchSlots: entriesOnly counts a second alert on a reversal slot as a duplicate', () => {
  const r = reversal();
  const eo = matchSlots(r.slots, r.alerts, { ...r.opts, entriesOnly: true });
  assert.deepEqual(eo.expected, [1, 1, 0]);
  assert.equal(eo.duplicates, 1);
  const all = matchSlots(r.slots, r.alerts, { ...r.opts, entriesOnly: false });
  assert.deepEqual(all.expected, [1, 2, 1]);
  assert.equal(all.duplicates, 0);
});

test('buildReport: a reversal slot with two alerts is a duplicate row in entries-only mode', () => {
  const r = reversal();
  const rowAt = (entriesOnly) => buildReport(r.slots, r.trades, r.alerts,
    matchSlots(r.slots, r.alerts, { ...r.opts, entriesOnly }), 0).rows.find((x) => x.t === 7200);
  assert.equal(rowAt(true).status, 'duplicate');
  assert.equal(rowAt(false).status, 'matched');
});

test('buildReport + summaryText: ghost exits are counted and reported', () => {
  const slots = [
    { t: 3600, rows: 1, kinds: ['entry'], tradeNos: [1] },
    { t: 7200, rows: 1, kinds: ['exit'], tradeNos: [1] },
  ];
  const trades = [{ no: 1, entrySlot: 0, exitSlot: 1, pnl: null }];
  const meta = { alertNames: ['A'], barSec: 3600, offsetSec: 0, windowStart: 3602, windowEnd: 7300 };
  const run = (alerts) => buildReport(slots, trades, alerts,
    matchSlots(slots, alerts, { offsetSec: 0, tolSec: 3600, windowStart: 3602, windowEnd: 7300, entriesOnly: false }), 0);

  const gap = run([{ t: 3602 }]);
  assert.equal(gap.ghost, 1);
  assert.equal(gap.ghostExits, 1);
  assert.ok(summaryText(gap, meta).includes('1 ghost (1 exit), '));

  const clean = run([{ t: 3602 }, { t: 7202 }]);
  assert.equal(clean.ghostExits, 0);
  assert.ok(summaryText(clean, meta).includes('0 ghost, '));
});

test('buildReport: ghost exits count signals, so they never exceed the ghost count', () => {
  /* three entries on separate bars, closed together on one bar that never alerted */
  const slots = [
    { t: 3600, rows: 1, kinds: ['entry'], tradeNos: [1] },
    { t: 7200, rows: 1, kinds: ['entry'], tradeNos: [2] },
    { t: 10800, rows: 1, kinds: ['entry'], tradeNos: [3] },
    { t: 14400, rows: 3, kinds: ['exit', 'exit', 'exit'], tradeNos: [1, 2, 3] },
  ];
  const trades = [1, 2, 3].map((no, i) => ({ no, entrySlot: i, exitSlot: 3, pnl: null }));
  const alerts = [{ t: 3602 }, { t: 7202 }, { t: 10802 }];
  const opts = { offsetSec: 0, tolSec: 600, windowStart: 3602, windowEnd: 14500, entriesOnly: false };
  const meta = { alertNames: ['A'], barSec: 3600, offsetSec: 0, windowStart: 3602, windowEnd: 14500 };
  const r = buildReport(slots, trades, alerts, matchSlots(slots, alerts, opts), 0);
  assert.equal(r.ghost, 1);
  assert.equal(r.ghostExits, 1);
  assert.ok(summaryText(r, meta).includes('1 ghost (1 exit), '));
});

test('buildReport: a missed reversal in entries-only mode is not reported as a ghost exit', () => {
  const r = reversal();
  const alerts = [{ t: 3602 }];
  const rep = buildReport(r.slots, r.trades, alerts,
    matchSlots(r.slots, alerts, { ...r.opts, entriesOnly: true }), 0);
  assert.equal(rep.ghost, 1);
  assert.equal(rep.ghostExits, 0);
});

/* ---------- stage 2: behaviours that had no test ---------- */

test('fmtOffset: sign, zero padding and half-hour zones', () => {
  assert.equal(fmtOffset(0), 'UTC+00:00');
  assert.equal(fmtOffset(10800), 'UTC+03:00');
  assert.equal(fmtOffset(19800), 'UTC+05:30');
  assert.equal(fmtOffset(-16200), 'UTC−04:30');
});

test('fmtBar: units, plurals and a size that is no whole unit', () => {
  assert.equal(fmtBar(60), '1 min');
  assert.equal(fmtBar(2700), '45 min');
  assert.equal(fmtBar(3600), '1 hour');
  assert.equal(fmtBar(14400), '4 hours');
  assert.equal(fmtBar(86400), '1 day');
  assert.equal(fmtBar(604800), '1 week');
  assert.equal(fmtBar(90), '90 s');
});

test('fmtUtc: epoch seconds to a UTC timestamp', () => {
  assert.equal(fmtUtc(1791158400), '2026-10-05 00:00:00');
  assert.equal(fmtUtc(1791158400 + 3723), '2026-10-05 01:02:03');
});

test('detectOffset: no alerts is ambiguous, not a guess', () => {
  assert.deepEqual(detectOffset(hourly(5), [], 3600), { offsetSec: null, matched: 0, ambiguous: true });
});

test('buildReport: phantom rows are merged with slot rows in time order', () => {
  const slots = hourly(3);
  const alerts = [{ t: 2 }, { t: 1800 }, { t: 3602 }, { t: 7202 }];
  const m = matchSlots(slots, alerts, plain(alerts, { tolSec: 600 }));
  const rows = buildReport(slots, [], alerts, m, 0).rows;
  assert.deepEqual(rows.map((r) => [r.t, r.status]), [[0, 'matched'], [1800, 'phantom'], [3600, 'matched'], [7200, 'matched']]);
  assert.deepEqual(rows[1], { t: 1800, kind: 'alert', tradeNos: [], status: 'phantom', alerts: 1, delaySec: null });
});

test('buildReport: a reversal slot is one row of kind entry+exit', () => {
  const r = reversal();
  const rows = buildReport(r.slots, r.trades, r.alerts, matchSlots(r.slots, r.alerts, { ...r.opts, entriesOnly: false }), 0).rows;
  assert.deepEqual(rows.map((x) => x.kind), ['entry', 'entry+exit']);
  assert.deepEqual(rows[1].tradeNos, [1, 2]);
});

test('buildReport: median delay of an even number of matches is the mean of the middle two', () => {
  const slots = hourly(2);
  const alerts = [{ t: 2 }, { t: 3604 }];
  assert.equal(buildReport(slots, [], alerts, matchSlots(slots, alerts, plain(alerts)), 0).medianDelaySec, 3);
});

test('summaryText: the Ghost P&L line follows the data', () => {
  const slots = [{ t: 0, rows: 1, kinds: ['entry'], tradeNos: [1] }];
  const m = { status: ['ghost'], slotAlerts: [[]], phantoms: [], duplicates: 0, ignored: 0 };
  const meta = { alertNames: ['A'], barSec: 3600, offsetSec: 0, windowStart: 0, windowEnd: 10 };
  const text = (pnl) => summaryText(buildReport(slots, [{ no: 1, entrySlot: 0, exitSlot: null, pnl }], [], m, 0), meta);
  assert.ok(!text(null).includes('Ghost P&L'));
  assert.ok(text(-50).split('\n').includes('Ghost P&L: -50.00'));
  assert.ok(text(null).includes('Match rate: 0.0%'));
});

/* ---------- timeline.js ---------- */

test('timelineMarks: sample lanes', () => {
  const m = timelineMarks(sampleReport().rows);
  assert.equal(m.backtest.length, 12);
  assert.equal(m.backtest.filter((k) => k.status === 'ghost').length, 2);
  assert.equal(m.backtest.filter((k) => k.status === 'duplicate').length, 1);
  assert.equal(m.live.length, 11);
  assert.equal(m.live.filter((k) => k.status === 'phantom').length, 1);
  assert.ok([...m.backtest, ...m.live].every((k) => k.x >= 0 && k.x <= 1));
});

test('timelineMarks: a ghost row has no live mark; a matched live mark sits at t + delay', () => {
  const rows = sampleReport().rows;
  const m = timelineMarks(rows);
  const g = rows.findIndex((r) => r.status === 'ghost');
  assert.ok(!m.live.some((k) => k.row === g));
  const live0 = m.live.find((k) => k.row === 0);
  assert.equal(live0.t, rows[0].t + rows[0].delaySec);
});

test('timelineMarks: every mark at one time sits in the middle', () => {
  const rows = [{ t: 100, kind: 'entry', tradeNos: [1], status: 'matched', alerts: 1, delaySec: 0 }];
  const m = timelineMarks(rows);
  assert.deepEqual([...m.backtest, ...m.live].map((k) => k.x), [0.5, 0.5]);
});

test('timelineMarks: no rows', () => {
  assert.deepEqual(timelineMarks([]), { start: null, end: null, backtest: [], live: [] });
});

test('statusCounts: sample and a clean report', () => {
  assert.deepEqual(statusCounts(sampleReport().rows), { all: 13, matched: 9, ghost: 2, phantom: 1, duplicate: 1, 'wrong-side': 0 });
  assert.equal(statusCounts([{ status: 'matched' }]).ghost, 0);
});

/* ---------- store.js ---------- */

const fakeStorage = () => {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
};
const entry = (savedAt = '2026-11-02T10:00:00.000Z', extra = {}) => ({
  name: 'Trend Rider · 2026-10-05', savedAt, verdict: 'severe', matchRate: 10 / 13, sample: true,
  inputs: {
    tradesText: SAMPLE_TRADES_CSV, alertsText: SAMPLE_ALERTS_CSV,
    tradesOverrides: {}, alertsOverrides: { time: 0 },
    selectedNames: ['Trend Rider'], barSec: 3600, offsetSec: 10800, offsetManual: false, entriesOnly: false,
    ...extra,
  },
});

test('store: a report round-trips and is keyed by its save time', () => {
  const e = entry();
  const s = serializeReport(e);
  assert.equal(s.ok, true);
  assert.equal(s.key, REPORT_PREFIX + e.savedAt);
  assert.deepEqual(parseReport(s.json), e);
});

test('store: a report over the size cap is refused', () => {
  assert.deepEqual(serializeReport(entry(undefined, { tradesText: 'x'.repeat(MAX_REPORT_CHARS) })), { ok: false, reason: 'too-large' });
});

test('store: damaged or incomplete entries parse to null', () => {
  assert.equal(parseReport('{'), null);
  assert.equal(parseReport('null'), null);
  const noNames = entry(); delete noNames.inputs.selectedNames;
  assert.equal(parseReport(JSON.stringify(noNames)), null);
  assert.equal(parseReport(JSON.stringify(entry(undefined, { tradesText: 42 }))), null);
  assert.equal(parseReport(JSON.stringify({ ...entry(), name: '' })), null);
});

test('store: list returns valid reports newest first and skips the rest', () => {
  const st = fakeStorage();
  const a = serializeReport(entry('2026-11-01T10:00:00.000Z'));
  const b = serializeReport(entry('2026-11-02T10:00:00.000Z'));
  st.setItem(a.key, a.json);
  st.setItem(b.key, b.json);
  st.setItem(REPORT_PREFIX + 'broken', '{');
  st.setItem('pine-scripts:x', '{"name":"x","code":""}');
  const list = listReports(st);
  assert.deepEqual(list.map((r) => r.key), [b.key, a.key]);
  assert.equal(list[0].entry.savedAt, '2026-11-02T10:00:00.000Z');
});

/* ---------- tradeStats: the real trade list for the Performance tab ---------- */
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('parseTrades: reports which header each column was read from', () => {
  const { columns } = parseTrades(parseCsv(fx('trades-sample.csv')));
  assert.equal(columns.pnl, 'Net P&L USDT');
  assert.equal(columns.time, 'Date/Time');
});

test('tradeStats: all trades of the sample', () => {
  const s = sample();
  const { all, noPnl } = tradeStats(s.trades, matchSlots(s.slots, s.alerts, opts(s)).status);
  assert.equal(noPnl, 0);
  assert.equal(all.count, 6);
  assert.equal(all.wins, 4);
  near(all.winRate, 400 / 6);
  near(all.avgWin, 137.5);
  near(all.avgLoss, 35);
  near(all.net, 480);
  near(all.expectancy, 80);
  near(all.maxDrawdown, 40);
  assert.deepEqual(all.pnls, [120, -40, 200, 80, -30, 150]);
});

test('tradeStats: kept drops the trades whose entry was a ghost', () => {
  const s = sample();
  const { kept, ghostNos, outside } = tradeStats(s.trades, matchSlots(s.slots, s.alerts, opts(s)).status);
  assert.deepEqual(ghostNos, [3]);
  assert.equal(outside, 0);
  assert.equal(kept.count, 5);
  assert.equal(kept.wins, 3);
  near(kept.winRate, 60);
  near(kept.avgWin, 350 / 3);
  near(kept.net, 280);
  assert.deepEqual(kept.pnls, [120, -40, 80, -30, 150]);
});

test('tradeStats: trades outside the live window stay in and are counted', () => {
  const trades = [
    { no: 1, entrySlot: 0, exitSlot: 1, pnl: 10 },
    { no: 2, entrySlot: 2, exitSlot: 3, pnl: -5 },
    { no: 3, entrySlot: 4, exitSlot: 5, pnl: 7 },
  ];
  const r = tradeStats(trades, ['outside', 'outside', 'ghost', 'matched', 'matched', 'matched']);
  assert.equal(r.outside, 1);
  assert.deepEqual(r.ghostNos, [2]);
  assert.deepEqual(r.kept.pnls, [10, 7]);
});

test('tradeStats: a file where every trade wins has an average loss of 0, never NaN', () => {
  const trades = [{ no: 1, entrySlot: 0, exitSlot: 1, pnl: 10 }, { no: 2, entrySlot: 2, exitSlot: 3, pnl: 30 }];
  const { all } = tradeStats(trades, ['matched', 'matched', 'matched', 'matched']);
  assert.equal(all.avgLoss, 0);
  assert.equal(all.maxDrawdown, 0);
  near(all.winRate, 100);
  for (const v of Object.values(all)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
});

test('tradeStats: trades with no P&L are left out and counted; none at all gives null', () => {
  const st = ['matched', 'matched', 'matched', 'matched'];
  const r = tradeStats([{ no: 1, entrySlot: 0, exitSlot: 1, pnl: 10 }, { no: 2, entrySlot: 2, exitSlot: null, pnl: null }], st);
  assert.equal(r.noPnl, 1);
  assert.equal(r.all.count, 1);
  assert.equal(tradeStats([{ no: 1, entrySlot: 0, exitSlot: null, pnl: null }], st), null);
});

test('tradeStats: when every trade is a ghost, kept is empty and finite', () => {
  const r = tradeStats([{ no: 1, entrySlot: 0, exitSlot: 1, pnl: -10 }], ['ghost', 'ghost']);
  assert.equal(r.kept.count, 0);
  assert.equal(r.kept.winRate, 0);
  assert.equal(r.kept.expectancy, 0);
});

/* ---------- payload.js: messages and direction ---------- */
const DIR = { key: 'action', buy: 'buy', sell: 'sell' };
const selected = () => sample().alerts;
const allAlerts = () => parseAlerts(parseCsv(fx('alerts-sample.csv'))).alerts;
const reportWith = (alertsFile, direction) => {
  const { slots, trades } = parseTrades(parseCsv(fx('trades-sample.csv')));
  const all = parseAlerts(parseCsv(fx(alertsFile))).alerts;
  const alerts = all.filter((a) => a.name === 'Trend Rider');
  const s = { slots, trades, alerts, windowStart: alerts[0].t, windowEnd: all.at(-1).t };
  return buildReport(slots, trades, alerts, matchSlots(slots, alerts, opts(s)), 10800, direction);
};

test('parseTrades: each slot keeps the side of its rows', () => {
  const { slots } = parseTrades(parseCsv(fx('trades-sample.csv')));
  assert.deepEqual(slots[0].sides, ['long']);
  const csv = parseCsv('Trade #,Type,Date/Time\n1,Exit short,2026-01-01 10:00\n2,Entry,2026-01-01 10:00\n');
  assert.deepEqual(parseTrades(csv).slots[0].sides, ['short', null]);
});

test('parseAlerts: says whether the log has a message column', () => {
  assert.equal(parseAlerts(parseCsv(fx('alerts-sample.csv'))).hasMessage, true);
  assert.equal(parseAlerts(parseCsv('Time,Name\n2026-01-01 10:00,A\n')).hasMessage, false);
});

test('parsePayload: a JSON object, anything else is null', () => {
  assert.deepEqual(parsePayload('{"action":"buy"}'), { action: 'buy' });
  assert.deepEqual(parsePayload('  {"a":1}  '), { a: 1 });
  for (const m of ['[1,2]', 'price cross', '', 'null', '"buy"', '{"action":"buy"']) assert.equal(parsePayload(m), null, m);
});

test('expectedActions: entry long and exit short buy; exit long and entry short sell', () => {
  const act = (kinds, sides) => [...expectedActions({ kinds, sides })].sort();
  assert.deepEqual(act(['entry'], ['long']), ['buy']);
  assert.deepEqual(act(['exit'], ['short']), ['buy']);
  assert.deepEqual(act(['exit'], ['long']), ['sell']);
  assert.deepEqual(act(['entry'], ['short']), ['sell']);
  assert.deepEqual(act(['exit', 'entry'], ['long', 'long']), ['buy', 'sell']);
  assert.deepEqual(act(['exit', 'entry'], ['long', 'short']), ['sell']);
  assert.deepEqual(act(['entry'], [null]), []);
  assert.deepEqual(act(['exit', 'entry'], ['long', null]), [], 'a slot with an unknown side is not judged');
});

test('alertAction: reads the mapped key, case-insensitive, numbers as text', () => {
  assert.equal(alertAction('{"action":"BUY"}', DIR), 'buy');
  assert.equal(alertAction('{"action":"sell"}', DIR), 'sell');
  assert.equal(alertAction('{"action":"close"}', DIR), null);
  assert.equal(alertAction('{"side":"buy"}', DIR), null);
  assert.equal(alertAction('price cross', DIR), null);
  assert.equal(alertAction('{"side":1}', { key: 'side', buy: '1', sell: '-1' }), 'buy');
  assert.equal(alertAction('{"action":"buy"}', { key: 'action', buy: 'buy', sell: 'BUY' }), null, 'a mapping with one value for both sides judges nothing');
});

test('suggestDirection: finds the key that carries buy/sell or long/short', () => {
  assert.deepEqual(suggestDirection(selected()), DIR);
  const msg = (m) => ({ t: 0, name: 'A', ticker: '', message: m });
  assert.deepEqual(suggestDirection([msg('{"qty":1,"side":"Long"}'), msg('{"qty":2,"side":"short"}')]), { key: 'side', buy: 'Long', sell: 'short' });
  assert.deepEqual(suggestDirection([msg('{"action":"buy"}')]), DIR);
  assert.equal(suggestDirection([msg('price cross')]), null);
  assert.equal(suggestDirection([msg('{"qty":1}')]), null);
});

test('auditPayloads: the selected alerts of the sample are 12 JSON messages to one ticker', () => {
  const a = auditPayloads(selected());
  assert.equal(a.total, 12);
  assert.equal(a.json, 12);
  assert.equal(a.notJson, 0);
  assert.deepEqual(a.keys, [{ key: 'action', count: 12, values: ['buy', 'sell'] }]);
  assert.deepEqual(a.tickers, [{ ticker: 'BTCUSDT', count: 12 }]);
  assert.deepEqual(a.tickerOutliers, []);
});

test('auditPayloads: every alert of the log, other names and tickers included', () => {
  const a = auditPayloads(allAlerts());
  assert.equal(a.total, 14);
  assert.equal(a.json, 12);
  assert.equal(a.notJson, 2);
  assert.deepEqual(a.tickerOutliers, [{ ticker: 'ETHUSDT', count: 2 }]);
});

test('buildReport: no direction means wrongSide is null; the sample checked has none', () => {
  assert.equal(reportWith('alerts-sample.csv', null).wrongSide, null);
  const r = reportWith('alerts-sample.csv', DIR);
  assert.equal(r.wrongSide, 0);
  assert.equal(r.matched, 10);
  assert.equal(statusCounts(r.rows)['wrong-side'], 0);
});

test('buildReport: one flipped action gives exactly one wrong-side row, still matched by time', () => {
  const plain = reportWith('alerts-sample.csv', DIR);
  const r = reportWith('alerts-flipped.csv', DIR);
  assert.equal(r.wrongSide, 1);
  assert.equal(r.rows.filter((x) => x.status === 'wrong-side').length, 1);
  assert.deepEqual(r.rows.find((x) => x.status === 'wrong-side').tradeNos, [4]);
  assert.equal(r.matched, plain.matched);
  assert.equal(r.matchRate, plain.matchRate);
  assert.equal(r.verdict, plain.verdict);
});

test('buildReport: wrong-side beats duplicate on a row; the duplicate count is unchanged', () => {
  const { slots, trades } = parseTrades(parseCsv(fx('trades-sample.csv')));
  const all = parseAlerts(parseCsv(fx('alerts-sample.csv').replace('2026-10-06 11:00:20,Trend Rider,BTCUSDT,"{""action"":""buy""}"', '2026-10-06 11:00:20,Trend Rider,BTCUSDT,"{""action"":""sell""}"'))).alerts;
  const alerts = all.filter((a) => a.name === 'Trend Rider');
  const s = { slots, trades, alerts, windowStart: alerts[0].t, windowEnd: all.at(-1).t };
  const r = buildReport(slots, trades, alerts, matchSlots(slots, alerts, opts(s)), 10800, DIR);
  assert.equal(r.wrongSide, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(r.rows.filter((x) => x.status === 'duplicate').length, 0);
  assert.deepEqual(r.rows.find((x) => x.status === 'wrong-side').tradeNos, [5]);
});

test('buildReport: a trades file with no long/short word judges no direction, so wrongSide is not a measured 0', () => {
  const csv = fx('trades-sample.csv').replace(/Entry long/g, 'Entry').replace(/Exit long/g, 'Exit');
  const { slots, trades } = parseTrades(parseCsv(csv));
  const all = parseAlerts(parseCsv(fx('alerts-flipped.csv'))).alerts;
  const alerts = all.filter((a) => a.name === 'Trend Rider');
  const s = { slots, trades, alerts, windowStart: alerts[0].t, windowEnd: all.at(-1).t };
  const r = buildReport(slots, trades, alerts, matchSlots(slots, alerts, opts(s)), 10800, DIR);
  assert.equal(r.directionJudged, 0);
  assert.equal(r.wrongSide, null);
});

test('buildReport: a mapping whose values no alert sends judges nothing (review C2/C8/C13)', () => {
  const r = reportWith('alerts-flipped.csv', { key: 'action', buy: 'long', sell: 'short' });
  assert.equal(r.directionJudged, 0);
  assert.equal(r.wrongSide, null);
  const ok = reportWith('alerts-flipped.csv', DIR);
  assert.equal(ok.directionJudged, 10);
  assert.equal(ok.wrongSide, 1);
  assert.equal(reportWith('alerts-sample.csv', null).directionJudged, null);
});

test('buildReport: in entries-only mode a shared exit+entry bar is judged by its entry alone (review C3)', () => {
  const slots = [
    { t: 0, rows: 1, kinds: ['entry'], sides: ['long'], tradeNos: [1] },
    { t: 3600, rows: 2, kinds: ['exit', 'entry'], sides: ['long', 'long'], tradeNos: [1, 2] },
  ];
  const trades = [{ no: 1, entrySlot: 0, exitSlot: 1, pnl: 5 }, { no: 2, entrySlot: 1, exitSlot: null, pnl: null }];
  const alerts = [{ t: 2, name: 'A', ticker: '', message: '{"action":"buy"}' }, { t: 3602, name: 'A', ticker: '', message: '{"action":"sell"}' }];
  const o = { offsetSec: 0, tolSec: 3600, windowStart: 2, windowEnd: 3602 };
  assert.equal(buildReport(slots, trades, alerts, matchSlots(slots, alerts, { ...o, entriesOnly: true }), 0, DIR).wrongSide, 1);
  assert.equal(buildReport(slots, trades, alerts, matchSlots(slots, alerts, { ...o, entriesOnly: false }), 0, DIR).wrongSide, 0);
});

test('buildReport: counts messages that are not JSON when others are, so A3/A6 can be named (review C0)', () => {
  const slots = [{ t: 0, rows: 1, kinds: ['entry'], sides: ['long'], tradeNos: [1] }];
  const msg = (t, m) => ({ t, name: 'A', ticker: '', message: m });
  const o = { offsetSec: 0, tolSec: 3600, windowStart: 0, windowEnd: 60, entriesOnly: false };
  const mixed = [msg(1, '{"action":"buy"}'), msg(2, '{action:buy}'), msg(3, '')];
  const r = buildReport(slots, [], mixed, matchSlots(slots, mixed, o), 0);
  assert.equal(r.invalidJson, 1);
  const groups = selectCauses(r, [{ ruleId: 'A3', title: 'x', line: 3 }]).groups;
  assert.deepEqual(groups.map((g) => [g.symptom, g.count]), [['invalid', 1]]);
  const plain = [msg(1, 'price cross'), msg(2, 'buy now')];
  assert.equal(buildReport(slots, [], plain, matchSlots(slots, plain, o), 0).invalidJson, 0, 'plain-text alerts are a choice, not broken JSON');
});

test('selectCauses: R5 is no cause when Heikin-Ashi is the only synthetic source (review C14)', () => {
  const r = sampleReport();
  const f = [{ ruleId: 'R5', title: 'Synthetic', line: null }];
  assert.ok(selectCauses(r, f, { ...BAR_CLOSE, haOnly: false }).groups.some((g) => g.items.some((i) => i.finding.ruleId === 'R5')));
  const ha = selectCauses(r, f, { ...BAR_CLOSE, haOnly: true });
  assert.ok(!ha.groups.some((g) => g.items.some((i) => i.finding.ruleId === 'R5')));
  assert.ok(!ha.notCause.some((x) => x.ruleId === 'R5'), 'not under the bar-close note either');
});

test('tradeStats: a file with breakeven trades and no loss has an average loss of +0, never -0', () => {
  const { all } = tradeStats([{ no: 1, entrySlot: 0, exitSlot: 1, pnl: 100 }, { no: 2, entrySlot: 2, exitSlot: 3, pnl: 0 }], ['matched', 'matched', 'matched', 'matched']);
  assert.ok(Object.is(all.avgLoss, 0));
  assert.equal(all.wins, 1);
  assert.equal(all.count, 2);
});

test('auditPayloads: a tie for most common ticker names no outlier (review C6)', () => {
  const msg = (ticker) => ({ t: 0, name: 'A', ticker, message: '' });
  const a = auditPayloads([msg('BTC'), msg('ETH'), msg('BTC'), msg('ETH')]);
  assert.deepEqual(a.tickerOutliers, []);
  assert.equal(a.tickers.length, 2);
  assert.deepEqual(auditPayloads([msg('BTC'), msg('ETH'), msg('BTC')]).tickerOutliers, [{ ticker: 'ETH', count: 1 }]);
});

test('summaryText: names the wrong-side count once direction is checked', () => {
  const meta = { windowStart: 0, windowEnd: 3600, alertNames: ['A'], barSec: 3600, offsetSec: 0 };
  assert.ok(!summaryText(reportWith('alerts-flipped.csv', null), meta).includes('wrong side'));
  assert.ok(summaryText(reportWith('alerts-flipped.csv', DIR), meta).includes(', 1 wrong side'));
});

test('store: direction is optional, and a damaged one is refused', () => {
  assert.notEqual(parseReport(JSON.stringify(entry(undefined, { direction: DIR }))), null);
  assert.notEqual(parseReport(JSON.stringify(entry(undefined, { direction: null }))), null);
  assert.equal(parseReport(JSON.stringify(entry(undefined, { direction: { key: 'action', buy: 'buy' } }))), null);
  assert.equal(parseReport(JSON.stringify(entry(undefined, { direction: 'action' }))), null);
});

test('store: delete removes the key', () => {
  const st = fakeStorage();
  const a = serializeReport(entry());
  st.setItem(a.key, a.json);
  deleteReport(st, a.key);
  assert.equal(st.getItem(a.key), null);
  assert.equal(listReports(st).length, 0);
});

/* ---------- stage 7: delay distribution ---------- */
const delayed = (ds) => {
  const slots = hourly(ds.length);
  const alerts = ds.map((d, i) => ({ t: i * 3600 + d, name: 'A', ticker: '', message: '' }));
  return buildReport(slots, [], alerts, matchSlots(slots, alerts, plain(alerts, { windowStart: Math.min(0, alerts[0].t) })), 0);
};

test('delayStats: the sample (one delay per matched signal, from its first alert)', () => {
  const r = sampleReport();
  assert.deepEqual(r.delay, { count: 10, p50: 2, p90: 3, p99: null, max: 3, min: 2, early: 0 });
  assert.equal(r.medianDelaySec, 2);
  assert.equal(delaySub(r.delay), '9 in 10 within 3 s · slowest 3 s');
  assert.deepEqual(delayNotes(r.delay), [DELAY_DEF]);
});

test('delayStats: entries-only sample has five delays and only the slowest', () => {
  const s = sample();
  const r = buildReport(s.slots, s.trades, s.alerts, matchSlots(s.slots, s.alerts, opts(s, { entriesOnly: true })), 10800);
  assert.deepEqual(r.delay, { count: 5, p50: 2, p90: null, p99: null, max: 3, min: 2, early: 0 });
  assert.equal(delaySub(r.delay), 'slowest 3 s');
});

test('delayStats: nearest-rank keeps "9 in 10 within" literally true', () => {
  const st = delayStats(Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(st.p90, 11);
  assert.equal(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(delayStats([2, 4]).p50, 3, 'the median stays the mean of the middle two');
});

test('delayStats: p90 from 10 signals, p99 from 100', () => {
  assert.equal(delayStats([0, 1, 2, 3, 4, 5, 6, 7, 8]).p90, null);
  assert.equal(delayStats(Array.from({ length: 99 }, (_, i) => i + 1)).p99, null);
  const r = delayed(Array.from({ length: 100 }, (_, i) => i + 1));
  assert.equal(r.matched, 100);
  assert.deepEqual(r.delay, { count: 100, p50: 50.5, p90: 90, p99: 99, max: 100, min: 1, early: 0 });
  assert.equal(delaySub(r.delay), '9 in 10 within 1 min 30 s · 99 in 100 within 1 min 39 s · slowest 1 min 40 s');
});

test('delayStats: negative delays keep their sign and change the wording', () => {
  const r = delayed([-40, -5, 2, 3, 75]);
  assert.deepEqual(r.delay, { count: 5, p50: 2, p90: null, p99: null, max: 75, min: -40, early: 2 });
  assert.equal(delaySub(r.delay), 'latest +1 min 15 s');
  const notes = delayNotes(r.delay);
  assert.equal(notes.length, 3);
  assert.equal(notes[0], DELAY_DEF);
  assert.ok(notes[1].startsWith('2 matched signals fired before their listed trade time (earliest −40 s).'));
  assert.equal(notes[2], DELAY_BAR_OPEN_NOTE);
  assert.ok(delayNotes(delayStats([-3, 2])).some((n) => n.startsWith('1 matched signal fired before its listed trade time')));
  assert.equal(delaySub(delayStats([-9, -5, -3])), 'latest −3 s');
  const ten = delayStats([-9, -8, -7, -6, -5, -4, -3, -2, -1, 4]);
  assert.equal(delaySub(ten), '9 in 10 no later than −1 s · latest +4 s');
});

test('delayStats: nothing matched gives null everywhere', () => {
  assert.equal(delayStats([]), null);
  assert.equal(delayStats([NaN]), null);
  const slots = hourly(3);
  const r = buildReport(slots, [], [], matchSlots(slots, [], { offsetSec: 0, tolSec: 3600, windowStart: 0, windowEnd: 9000, entriesOnly: false }), 0);
  assert.equal(r.delay, null);
  assert.equal(r.medianDelaySec, null);
  assert.equal(delaySub(null), '');
  assert.deepEqual(delayNotes(null), []);
  assert.equal(delaySub(delayStats([4])), '', 'one signal has no spread to show');
});

test('fmtDelay: seconds, minutes, hours, sign', () => {
  const got = [0, 2, 2.5, 59, 60, 61, 125, 3600, 3661, 5400, 86400, -3, -3600, null].map(fmtDelay);
  assert.deepEqual(got, ['0 s', '2 s', '2.5 s', '59 s', '1 min', '1 min 1 s', '2 min 5 s', '1 h', '1 h 1 min', '1 h 30 min', '24 h', '−3 s', '−1 h', '—']);
});

test('summaryText: the delay line follows the match rate', () => {
  const meta = { windowStart: 0, windowEnd: 3600, alertNames: ['A'], barSec: 3600, offsetSec: 0 };
  const lines = summaryText(sampleReport(), meta).split('\n');
  const i = lines.findIndex((l) => l.startsWith('Match rate:'));
  assert.equal(lines[i + 1], 'Delay to TradingView fire time: median 2 s, 9 in 10 within 3 s, slowest 3 s');
  const neg = summaryText(delayed([-40, -5, 2, 3, 75]), meta);
  assert.ok(neg.includes('Delay to TradingView fire time: median 2 s, latest +1 min 15 s, 2 before the listed trade time'));
  const slots = hourly(2);
  const none = buildReport(slots, [], [], matchSlots(slots, [], { offsetSec: 0, tolSec: 3600, windowStart: 0, windowEnd: 3600, entriesOnly: false }), 0);
  assert.ok(!summaryText(none, meta).includes('Delay'));
});

test('delay copy: no "caused", no "latency"', () => {
  const all = [DELAY_DEF, DELAY_BAR_OPEN_NOTE, ...delayNotes(delayStats([-40, -5, 2, 3, 75]))].join(' ');
  assert.ok(!/caused|latency/i.test(all));
});

/* ---------- stage 7: limits, live window, reminder ---------- */
const { LOG_RETENTION_DAYS, TRIGGERS_PER_ALERT, liveWindow, truncationNotes } = await import('../site/gap/limits.js');
const { REMINDER_LEAD_DAYS, ICS_SUMMARY, reminderPlan, reminderCopy, icsDescription, icsEscape, icsFold, buildIcs } = await import('../site/gap/reminder.js');
const iso = (s) => Date.parse(s) / 1000;
const truncated = () => {
  const { slots, trades } = parseTrades(parseCsv(fx('trades-sample.csv')));
  const all = parseAlerts(parseCsv(fx('alerts-truncated.csv'))).alerts;
  return { slots, trades, all };
};

test('limits: TradingView figures live in one place', () => {
  assert.equal(LOG_RETENTION_DAYS, 30);
  assert.equal(TRIGGERS_PER_ALERT, 100);
});

test('liveWindow: the sample, one alert, is unchanged', () => {
  const all = allAlerts();
  const w = liveWindow(selected(), all);
  assert.equal(w.windowStart, 1791183602);
  assert.equal(w.windowEnd, 1791316800);
  assert.equal(w.compared.length, 12);
  assert.equal(w.alertsBeforeWindow, 0);
  assert.deepEqual(w.capped, []);
  assert.equal(liveWindow([], all), null);
});

test('liveWindow: a capped alert moves the window when another alert has older triggers', () => {
  const { slots, trades, all } = truncated();
  const w = liveWindow(all, all, 9);
  assert.deepEqual(w.capped, [{ name: 'Trend Rider', ticker: 'BTCUSDT', count: 9, first: 1791208802 }]);
  assert.equal(w.windowStart, 1791208802);
  assert.equal(w.alertsBeforeWindow, 1);
  assert.equal(w.compared.length, 10);
  const o = { offsetSec: 10800, tolSec: 3600, windowEnd: w.windowEnd, entriesOnly: false };
  const moved = buildReport(slots, trades, w.compared, matchSlots(slots, w.compared, { ...o, windowStart: w.windowStart }), 10800);
  assert.deepEqual([moved.matched, moved.ghost, moved.phantom], [7, 2, 1]);
  const old = buildReport(slots, trades, all, matchSlots(slots, all, { ...o, windowStart: all[0].t }), 10800);
  assert.deepEqual([old.ghost, old.phantom], [4, 2], 'the old window shows false ghosts and a false phantom');
});

test('liveWindow: a single capped alert alone is never moved; counts use >= the cap', () => {
  const tr = truncated().all.filter((a) => a.name === 'Trend Rider');
  const w = liveWindow(tr, tr, 9);
  assert.equal(w.windowStart, tr[0].t);
  assert.equal(w.alertsBeforeWindow, 0);
  assert.equal(liveWindow(tr, tr, 8).capped[0].count, 9, '9 triggers with a cap of 8 is still capped');
  assert.deepEqual(liveWindow(tr, tr, 10).capped, []);
});

test('liveWindow: groups by name and ticker when the log has tickers', () => {
  const a = (t, ticker) => ({ t, name: 'X', ticker, message: '' });
  const sel = [a(0, 'ETH'), a(10, 'BTC'), a(20, 'BTC'), a(30, 'BTC')];
  const w = liveWindow(sel, sel, 3);
  assert.deepEqual(w.capped, [{ name: 'X', ticker: 'BTC', count: 3, first: 10 }]);
  assert.equal(w.windowStart, 10);
  assert.equal(w.alertsBeforeWindow, 1);
});

test('truncationNotes: exact text, with and without a ticker', () => {
  assert.deepEqual(truncationNotes([{ name: 'Trend Rider', ticker: 'BTCUSDT', count: 100, first: 1791183602 }], 1791183602), [
    'Trend Rider (BTCUSDT) has 100 triggers in this file. TradingView keeps 100 per alert (it deletes the rest once a day), so older triggers of this alert were probably deleted.',
    'The live window starts at its oldest kept trigger, 2026-10-05 07:00:02 UTC.',
  ]);
  const two = truncationNotes([{ name: 'A', ticker: '', count: 120, first: 0 }, { name: 'B', ticker: '', count: 100, first: 60 }], 60);
  assert.ok(two[0].startsWith('A has 120 triggers in this file.'));
  assert.equal(two.at(-1), 'The live window starts at 1970-01-01 00:01:00 UTC, the latest of their oldest kept triggers.');
  assert.deepEqual(truncationNotes([], 0), []);
});

test('reminderPlan: the sample uses the rate of its busiest alert', () => {
  const p = reminderPlan(selected(), 1791316800, iso('2026-10-07T00:00:00Z'));
  assert.equal(p.reason, 'cap');
  assert.equal(p.capName, 'Trend Rider');
  assert.equal(p.deadline, 1792455056);
  assert.equal(p.deadlineDay, '2026-10-20');
  assert.equal(p.remindOn, '2026-10-17');
  assert.equal(p.capDays, 13);
  assert.equal(p.status, 'ok');
  assert.equal(p.daysLeft, 13);
  assert.equal(REMINDER_LEAD_DAYS, 3);
});

test('reminderPlan: too few triggers for a rate falls back to retention, at the 21:00 UTC cleanup', () => {
  const p = reminderPlan(selected().slice(0, 2), 1791316800, iso('2026-10-07T00:00:00Z'));
  assert.equal(p.reason, 'retention');
  assert.equal(p.deadline, iso('2026-11-05T21:00:00Z'));
  assert.equal(p.deadlineDay, '2026-11-05');
  assert.equal(p.remindOn, '2026-11-02');
  assert.equal(p.capName, null);
});

test('reminderPlan: status bands', () => {
  const soon = reminderPlan(selected(), 1791316800, iso('2026-10-18T00:00:00Z'));
  assert.equal(soon.status, 'soon');
  assert.equal(soon.daysLeft, 2);
  assert.equal(reminderPlan(selected(), 1791316800, iso('2026-11-25T00:00:00Z')).status, 'past');
});

test('reminderCopy: hedges only what PineCheck infers', () => {
  const now = iso('2026-10-07T00:00:00Z');
  const cap = reminderCopy(reminderPlan(selected(), 1791316800, now), 1791316800, now);
  assert.ok(/around/.test(cap.text) && /probably/.test(cap.text));
  assert.equal(cap.button, true);
  assert.equal(cap.sub, 'Downloads a calendar file for 2026-10-17, 3 days before. It is made in this browser; nothing is uploaded.');
  const ret = reminderCopy(reminderPlan(selected().slice(0, 2), 1791316800, now), 1791316800, now);
  assert.equal(ret.text, "Export the alerts log again before 21:00 UTC on 2026-11-05 to keep the triggers logged after this file's newest one, 2026-10-06 20:00:00 UTC. TradingView deletes triggers older than 30 days, in a cleanup that runs daily at 21:00 UTC. An alert that logs more than 100 triggers before then loses its oldest ones sooner.");
  assert.ok(!/around|probably/.test(ret.text));
  const soonNow = iso('2026-10-18T00:00:00Z');
  const soon = reminderCopy(reminderPlan(selected(), 1791316800, soonNow), 1791316800, soonNow);
  assert.equal(soon.button, false);
  assert.ok(soon.text.endsWith(' That is 2 days from now.'));
  const pastNow = iso('2026-11-25T12:00:00Z');
  const past = reminderCopy(reminderPlan(selected().slice(0, 2), 1791316800, pastNow), 1791316800, pastNow);
  assert.equal(past.text, 'Triggers logged before 2026-10-25 21:00 UTC are already deleted by TradingView. Export the log now to keep the rest.');
  assert.equal(past.button, false);
  for (const c of [cap, ret, soon, past]) assert.ok(!/caused|PDF|Upgrade/i.test(c.text + (c.sub || '')));
});

test('buildIcs: minimal valid RFC 5545 calendar with no user data', () => {
  const now = iso('2026-10-07T00:00:00Z');
  const plan = reminderPlan(selected(), 1791316800, now);
  const text = buildIcs({ uid: 'test-uid@pinecheck', nowSec: now, date: plan.remindOn, summary: ICS_SUMMARY, description: icsDescription(plan) });
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  for (const l of text.split('\r\n')) {
    assert.ok(!l.includes('\n'));
    assert.ok(Buffer.byteLength(l) <= 75, l);
  }
  for (const want of ['UID:test-uid@pinecheck', 'DTSTAMP:20261007T000000Z', 'DTSTART;VALUE=DATE:20261017', 'DTEND;VALUE=DATE:20261018', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT9H', 'DESCRIPTION:' + ICS_SUMMARY]) assert.ok(text.includes(want), want);
  assert.ok(!text.includes('DURATION'));
  assert.ok(!/Trend Rider|BTCUSDT|action/.test(text), 'no names, tickers or payload keys (case-sensitive)');
  assert.ok(!/\d{2}:\d{2}:\d{2}/.test(text.replace(/DTSTAMP:\S+/, '')), 'no time of day outside DTSTAMP');
});

test('buildIcs: folding, escaping and date rollover', () => {
  assert.equal(icsEscape('a,b;c\\d\ne:f'), 'a\\,b\\;c\\\\d\\ne:f');
  const folded = icsFold('DESCRIPTION:' + 'é'.repeat(80));
  for (const l of folded.split('\r\n')) {
    assert.equal(Buffer.from(l).toString(), l);
    assert.ok(Buffer.byteLength(l) <= 75);
  }
  assert.equal(folded.replace(/\r\n[ \t]/g, ''), 'DESCRIPTION:' + 'é'.repeat(80));
  const ics = buildIcs({ uid: 'u', nowSec: 0, date: '2026-12-31', summary: 's', description: 'd' });
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270101'));
});

test('summaryText: names alerts probably cut by the 100-trigger limit', () => {
  const meta = { windowStart: 0, windowEnd: 3600, alertNames: ['A'], barSec: 3600, offsetSec: 0 };
  const base = summaryText(sampleReport(), meta).split('\n').length;
  const capped = summaryText(sampleReport(), { ...meta, capped: [{ name: 'Trend Rider', ticker: 'BTCUSDT', count: 100, first: 0 }] });
  assert.ok(capped.includes("Probably truncated by TradingView's 100-trigger limit: Trend Rider (BTCUSDT)"));
  assert.equal(capped.split('\n').length, base + 1);
});

test('non-code causes no longer offer truncation (the window starts at the oldest kept trigger)', () => {
  assert.ok(!NON_CODE_CAUSES.some((c) => /truncated|100 triggers/.test(c)));
  assert.equal(NON_CODE_CAUSES.length, 3);
});

/* ---------- stage 7: R9 in the Reality causes ---------- */
test('selectCauses: R9 can explain the sample ghosts and phantom, right after R1', () => {
  const r = sampleReport();
  const g = selectCauses(r, [{ ruleId: 'R9', title: 'x', line: 4, tfSec: 86400 }], null, 3600).groups;
  assert.deepEqual(g.map((x) => [x.symptom, x.count, x.items.map((i) => i.finding.ruleId)]), [['ghost', 2, ['R9']], ['phantom', 1, ['R9']]]);
  const order = selectCauses(r, [{ ruleId: 'R2' }, { ruleId: 'R9', tfSec: null }, { ruleId: 'R1' }]).groups[0].items.map((i) => i.finding.ruleId);
  assert.deepEqual(order, ['R1', 'R9', 'R2']);
});

test('selectCauses: a bar-close strategy keeps R9', () => {
  const c = selectCauses(sampleReport(), [{ ruleId: 'R9', tfSec: 86400 }], BAR_CLOSE, 3600);
  assert.deepEqual(c.groups.map((x) => x.symptom), ['ghost', 'phantom']);
  assert.deepEqual(c.notCause, []);
});

test('selectCauses: R9 on a timeframe not above the report bar is no cause', () => {
  const r = sampleReport();
  const ids = (barSec, tfSec) => selectCauses(r, [{ ruleId: 'R9', tfSec }], null, barSec).groups.length;
  assert.equal(ids(3600, 3600), 0, 'the chart\'s own timeframe');
  assert.equal(ids(3600, 300), 0, 'a lower timeframe');
  assert.equal(ids(3600, 86400), 2, 'a daily call on an hourly report');
  assert.equal(ids(3600, null), 2, 'an unknown timeframe stays a candidate');
  assert.equal(ids(null, 300), 2, 'with no bar size nothing is filtered');
});

test('CAN_EXPLAIN: R9 sentences are conditional and differ', () => {
  for (const s of [CAN_EXPLAIN.ghost.R9, CAN_EXPLAIN.phantom.R9]) {
    assert.ok(s.includes('If this timeframe is higher than the chart'));
    assert.ok(/\b(can|may)\b/.test(s));
    assert.ok(!/\bcaused\b/i.test(s));
  }
  assert.notEqual(CAN_EXPLAIN.ghost.R9, CAN_EXPLAIN.phantom.R9);
  assert.deepEqual(SYMPTOM_RULES.ghost.slice(0, 2), ['R1', 'R9']);
  assert.deepEqual(SYMPTOM_RULES.phantom.slice(0, 2), ['R1', 'R9']);
});

/* ---------- stage 7: shared snapshot links ---------- */
const share = await import('../site/gap/share.js');
const { deflateRawSync } = await import('node:zlib');
const NONE = { names: false, pnl: false, time: false };
const snapOpen = () => {
  const s = sample();
  const r = buildReport(s.slots, s.trades, s.alerts, matchSlots(s.slots, s.alerts, opts(s)), 10800, DIR);
  r.entriesOnly = false;
  const meta = { alertNames: ['Trend Rider'], barSec: 3600, offsetSec: 10800, windowStart: s.windowStart, windowEnd: s.windowEnd,
    entriesOnly: false, capped: [], alertsBeforeWindow: 0 };
  return { r, meta };
};
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const zLink = (obj) => '#snap=z' + b64url(deflateRawSync(Buffer.from(JSON.stringify(obj))));
const openData = () => { const { r, meta } = snapOpen(); return share.snapshotData(r, meta, NONE); };
const crafted = async (mutate) => { const d = openData(); mutate(d); return share.decodeSnapshot(zLink(d)); };

test('share: the sample round-trips with nothing hidden', async () => {
  const { r, meta } = snapOpen();
  const e = await share.encodeSnapshot(r, meta, { redact: NONE, baseUrl: 'https://x.test/index.html' });
  assert.equal(e.ok, true);
  assert.equal(e.compressed, true);
  assert.ok(e.hash.startsWith('#snap=z'));
  assert.ok(e.length < 600, String(e.length));
  assert.equal(e.url, 'https://x.test/index.html' + e.hash);
  const d = await share.decodeSnapshot(e.hash);
  assert.equal(d.ok, true);
  assert.deepEqual(d.report.rows, r.rows);
  for (const k of ['matched', 'ghost', 'phantom', 'duplicates', 'ghostPnl', 'ghostExits', 'medianDelaySec', 'wrongSide', 'verdict']) assert.deepEqual(d.report[k], r[k], k);
  near(d.report.matchRate, 10 / 13);
  assert.deepEqual(d.report.delay, r.delay);
  assert.deepEqual(d.meta.alertNames, ['Trend Rider']);
  assert.equal(d.meta.offsetSec, 10800);
  assert.equal(d.meta.windowStart, 1791183602);
  assert.equal(d.meta.windowEnd, 1791316800);
});

test('share: redacted by default, in the link itself', async () => {
  const { r, meta } = snapOpen();
  const data = share.snapshotData(r, meta, share.REDACT_DEFAULT);
  assert.equal(data.t0, 0);
  assert.equal(data.offsetSec, 0);
  assert.deepEqual(data.names, ['']);
  assert.equal(data.pnl, null);
  assert.equal(data.hasPnl, true);
  near(data.share, 200 / 480);
  const json = JSON.stringify(data);
  for (const bad of ['Trend Rider', 'BTCUSDT', 'action', '1791']) assert.ok(!json.includes(bad), bad);
  const e = await share.encodeSnapshot(r, meta);
  const d = await share.decodeSnapshot(e.hash);
  assert.equal(d.ok, true);
  assert.equal(d.report.ghostPnl, null);
  near(d.report.ghostPnlShare, 200 / 480);
  assert.equal(d.meta.alertNames, null);
  assert.equal(d.meta.alertCount, 1);
  assert.equal(d.meta.offsetSec, null);
  assert.equal(d.meta.snapshot.timeHidden, true);
  assert.equal(d.meta.windowStart, 2);
  assert.equal(d.meta.windowEnd, 133200);
  assert.equal(d.report.rows[0].t, 0);
  assert.equal(d.report.rows[12].t, 126000);
  assert.equal(d.report.matched, 10);
  assert.equal(d.report.verdict, 'severe');
});

test('share: fmtElapsed', () => {
  assert.equal(share.fmtElapsed(0), '+0d 00:00:00');
  assert.equal(share.fmtElapsed(70205), '+0d 19:30:05');
  assert.equal(share.fmtElapsed(126000), '+1d 11:00:00');
});

test('share: plain fallback without compression; a compressed link there is unsupported', async () => {
  const { r, meta } = snapOpen();
  const e = await share.encodeSnapshot(r, meta, { env: {} });
  assert.equal(e.ok, true);
  assert.equal(e.compressed, false);
  assert.ok(e.hash.startsWith('#snap=j'));
  const d = await share.decodeSnapshot(e.hash, {});
  assert.equal(d.ok, true);
  assert.equal(d.report.matched, 10);
  const z = await share.encodeSnapshot(r, meta);
  assert.deepEqual(await share.decodeSnapshot(z.hash, {}), { ok: false, reason: 'unsupported' });
  assert.ok((await share.encodeSnapshot(r, meta, { compress: false })).hash.startsWith('#snap=j'));
});

test('share: the 8,000-character cap and the base URL', async () => {
  assert.equal((await share.decodeSnapshot('#snap=z' + 'A'.repeat(8000))).reason, 'too-long');
  const { r, meta } = snapOpen();
  const long = await share.encodeSnapshot(r, meta, { baseUrl: 'https://x.test/' + 'a'.repeat(8000) });
  assert.equal(long.ok, false);
  assert.equal(long.reason, 'too-long');
  assert.ok(long.length > 8000);
  await assert.rejects(() => share.encodeSnapshot(r, meta, { baseUrl: 'https://x.test/index.html#code=abc' }));
  await assert.rejects(() => share.encodeSnapshot(r, meta, { baseUrl: 'https://x.test/index.html?x=1' }));
});

test('share: a zip bomb is refused by its inflated size', async () => {
  const d = openData();
  d.names = ['a'.repeat(5_000_000)];
  const link = zLink(d);
  assert.ok(link.length < 8000, String(link.length));
  assert.equal((await share.decodeSnapshot(link)).reason, 'too-large');
});

test('share: a strict schema refuses crafted links', async () => {
  const cases = {
    'status <b>': (d) => { d.rows[0][3] = '<b>'; },
    'status constructor': (d) => { d.rows[0][3] = 'constructor'; },
    'status __proto__': (d) => { d.rows[0][3] = '__proto__'; },
    'kind toString': (d) => { d.rows[0][1] = 'toString'; },
    'an extra key': (d) => { d.html = '<script>'; },
    'red as an array': (d) => { d.red = [false, false, false]; },
    'a bidi name': (d) => { d.names = ['Trend\u202eRider']; },
    'a name under red.names': (d) => { d.red.names = true; },
    't0 under red.time': (d) => { d.red.time = true; d.offsetSec = 0; },
    'offset under red.time': (d) => { d.red.time = true; d.t0 = 0; },
    't0 1e17': (d) => { d.t0 = 1e17; },
    'offset not on a half hour': (d) => { d.offsetSec = 900; },
    'barSec 61': (d) => { d.barSec = 61; },
    'wrong side without dir': (d) => { d.dir = false; d.rows[0][3] = 'w'; },
    'delay out of range': (d) => { d.rows[0][5] = 99999; },
    'rows reversed': (d) => { d.rows.reverse(); },
    'P&L under red.pnl': (d) => { d.red.pnl = true; },
    'a ghost with an alert': (d) => { const g = d.rows.find((x) => x[3] === 'g'); g[4] = 1; },
    'a phantom with a trade': (d) => { const p = d.rows.find((x) => x[3] === 'p'); p[2] = [1]; },
    'markup in tradeNos': (d) => { d.rows[0][2] = ['<img>']; },
    'tradeNos not ascending': (d) => { const b = d.rows.find((x) => x[2].length === 1); b[2] = [3, 2]; },
    'a row of length 5': (d) => { d.rows[0] = d.rows[0].slice(0, 5); },
    'dup too large': (d) => { d.dup = 50; },
    'a fractional dt': (d) => { d.rows[1][0] = 0.5; },
    'no names': (d) => { d.names = []; },
    '51 names': (d) => { d.names = Array.from({ length: 51 }, (_, i) => 'n' + i); },
    'a 101-char name': (d) => { d.names = ['x'.repeat(101)]; },
    'v as a string': (d) => { d.v = '1'; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const res = await crafted(mutate);
    assert.deepEqual(res, { ok: false, reason: 'damaged' }, name);
  }
  assert.deepEqual(await crafted((d) => { d.v = 2; }), { ok: false, reason: 'newer' });
});

test('share: markup in a shown alert name decodes as plain text', async () => {
  const res = await crafted((d) => { d.names = ['<img src=x onerror=alert(1)>']; });
  assert.equal(res.ok, true);
  assert.deepEqual(res.meta.alertNames, ['<img src=x onerror=alert(1)>']);
});

test('share: charset and base64 errors are damaged', async () => {
  for (const t of ['#snap=zAB"<x>', '#snap=zAAECAwQF', '#snap=j' + b64url(Buffer.from('{"v":1')), '#snap=', '#snap=j' + b64url(Buffer.from([0xff, 0xfe]))]) {
    assert.deepEqual(await share.decodeSnapshot(t), { ok: false, reason: 'damaged' }, t);
  }
  assert.deepEqual(await share.decodeSnapshot(null), { ok: false, reason: 'damaged' });
});

test('share: encode refuses names a link cannot carry, unless they are hidden', async () => {
  const { r, meta } = snapOpen();
  const bad = { ...meta, alertNames: ['Trend\u0007Rider'] };
  assert.deepEqual(await share.encodeSnapshot(r, bad, { redact: NONE }), { ok: false, reason: 'names' });
  assert.equal((await share.encodeSnapshot(r, bad)).ok, true);
});

test('share: the verdict and counts are recomputed from the rows', async () => {
  const d = openData();
  const m = d.rows.find((x) => x[3] === 'm');
  const twelve = { ...d, dup: 0, hasPnl: false, pnl: null, share: null, rows: Array.from({ length: 12 }, (_, i) => [i * 3600, 'n', [i + 1], 'm', 1, 2]), ws: 0 };
  const clean = await share.decodeSnapshot(zLink(twelve));
  assert.equal(clean.ok, true);
  assert.equal(clean.report.verdict, 'clean');
  assert.equal(clean.report.matched, 12);
  const nine = { ...twelve, rows: [...twelve.rows.slice(0, 8), [8 * 3600, 'n', [9], 'g', 0, null]] };
  assert.equal((await share.decodeSnapshot(zLink(nine))).report.verdict, 'insufficient');
  assert.ok(m);
});

test('share: no ghosts means no ghost P&L', async () => {
  const d = openData();
  const noGhost = { ...d, dup: 0, rows: [[0, 'n', [1], 'm', 1, 2]], ws: 0 };
  assert.deepEqual(await share.decodeSnapshot(zLink({ ...noGhost, pnl: 50, share: 0.5 })), { ok: false, reason: 'damaged' });
  assert.equal((await share.decodeSnapshot(zLink({ ...noGhost, pnl: 0, share: 0 }))).ok, true);
});

/* ---------- stage 7 review fixes ---------- */
test('fmtDelay: minutes carry into the hour (review C1)', () => {
  assert.equal(fmtDelay(7170), '2 h');
  assert.equal(fmtDelay(7199), '2 h');
  assert.equal(fmtDelay(10780), '3 h');
  assert.equal(fmtDelay(3599.6), '59 min 59.6 s');
  assert.equal(fmtDelay(3599.96), '1 h');
  assert.equal(fmtDelay(119.96), '2 min');
  assert.equal(fmtDelay(59.96), '1 min');
});

test('reminderCopy: today and tomorrow follow the UTC calendar, not 24-hour blocks (review C2)', () => {
  const two = selected().slice(0, 2);
  const end = iso('2026-10-06T21:00:00Z');
  const p = reminderPlan(two, end, iso('2026-11-05T22:00:00Z'));
  assert.equal(p.deadlineDay, '2026-11-06');
  assert.equal(p.daysLeft, 1);
  assert.ok(reminderCopy(p, end, iso('2026-11-05T22:00:00Z')).text.endsWith(' That is tomorrow (UTC).'));
  const same = reminderPlan(two, end, iso('2026-11-06T01:00:00Z'));
  assert.ok(reminderCopy(same, end, iso('2026-11-06T01:00:00Z')).text.endsWith(' That is today (UTC).'));
});

test('reminderPlan: follows the alert that reaches 100 triggers first (review C7)', () => {
  const a = (name, t) => ({ t, name, ticker: '', message: '' });
  const day = 86400;
  const start = iso('2026-10-01T00:00:00Z');
  const slow = Array.from({ length: 50 }, (_, i) => a('Slow', start + i * (25 * day / 49)));
  const fast = Array.from({ length: 20 }, (_, i) => a('Fast', start + 24 * day + i * (day / 19)));
  const all = [...slow, ...fast].sort((x, y) => x.t - y.t);
  const p = reminderPlan(all, all.at(-1).t, all.at(-1).t);
  assert.equal(p.reason, 'cap');
  assert.equal(p.capName, 'Fast');
});

test('reminderCopy: the cap estimate gives a date, and a past one counts from the alert\'s own last trigger (review C3/C4)', () => {
  const a = (t) => ({ t, name: 'Fast', ticker: '', message: '' });
  const start = iso('2026-10-01T00:00:00Z');
  const fast = Array.from({ length: 20 }, (_, i) => a(start + i * (86400 / 19)));
  const end = fast.at(-1).t + 3 * 86400;
  const ok = reminderCopy(reminderPlan(fast, end, end), end, end);
  assert.ok(!/in around \d+ days?/.test(ok.text), ok.text);
  assert.ok(/probably logs 100 more triggers by around \d{4}-\d{2}-\d{2}/.test(ok.text), ok.text);
  const plan = reminderPlan(fast, end, end + 30 * 86400);
  const past = reminderCopy(plan, end, end + 30 * 86400);
  assert.equal(plan.status, 'past');
  assert.ok(past.text.includes('since its last trigger in this file, ' + fmtUtc(fast.at(-1).t) + ' UTC'), past.text);
});

test('share: trade numbers on one bar are sorted, so a newest-first file can be shared (review C10)', async () => {
  const { r, meta } = snapOpen();
  const rows = r.rows.map((x) => ({ ...x, tradeNos: x.tradeNos.slice() }));
  rows[1] = { ...rows[1], tradeNos: [2, 1] };
  const e = await share.encodeSnapshot({ ...r, rows }, meta, { redact: NONE });
  assert.equal(e.ok, true);
  assert.deepEqual((await share.decodeSnapshot(e.hash)).report.rows[1].tradeNos, [1, 2]);
});

test('share: a capped alert carries its name only, never the Ticker column (review C8)', () => {
  const { r, meta } = snapOpen();
  const d = share.snapshotData(r, { ...meta, capped: [{ name: 'Trend Rider', ticker: 'BTCUSDT', count: 100, first: 0 }] }, NONE);
  assert.deepEqual(d.capped, ['Trend Rider']);
  assert.ok(!JSON.stringify(d).includes('BTCUSDT'));
});

test('share: an unnamed alert travels as "(no name)", the label the picker shows (review C13)', async () => {
  const { r, meta } = snapOpen();
  const e = await share.encodeSnapshot(r, { ...meta, alertNames: [''] }, { redact: NONE });
  assert.equal(e.ok, true);
  assert.deepEqual((await share.decodeSnapshot(e.hash)).meta.alertNames, ['(no name)']);
});

test('share: invisible characters beyond the bidi set are refused too', async () => {
  for (const ch of [0x061c, 0x2060, 0x3164, 0x115f, 0x180e]) {
    assert.deepEqual(await crafted((d) => { d.names = ['Trend' + String.fromCharCode(ch) + 'Rider']; }), { ok: false, reason: 'damaged' }, ch.toString(16));
  }
});
