# Reality Gap Report v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new "Reality" tab where a user drops TradingView's Alerts log CSV and List of trades CSV and sees which backtest signals fired live, which did not, and which rule findings explain the gap.

**Architecture:** Pure ES modules under `site/gap/` (CSV parsing, file parsers, matching, report) plus one DOM module. `site/index.html` gains markup and CSS for the tab only. No build step, no dependencies, nothing uploaded.

**Tech Stack:** Vanilla JS ES modules, `node:test` + `node:assert/strict` (Node 24), existing CSS tokens.

**Spec:** `docs/superpowers/specs/2026-11-11-reality-gap-report-design.md`

## Global Constraints

- No new dependencies, no build step, no network calls (`fetch`, XHR, beacons) in `site/gap/`.
- Only `site/gap/ui.js` touches the DOM. Every other module is pure and importable in Node.
- All user-visible strings are English, written directly. Do not add entries to the Hebrew dictionary or call `L()`.
- Use existing CSS tokens and classes (`.glass`, `.panel-head`, `.panel-body`, `.stat-card`, `.verdict-box`, `.st-table`, `.st-table-wrap`, `.st-note`, `.btn`, `.cat-chip`). No new colour literals.
- New elements must be visible without animation. Do not use classes that start at `opacity:0` (`.issue-card`, `.st-hero .stat-card`).
- Every string that comes from a file (alert name, ticker, message, header names) is passed through `escapeHtml` before it reaches `innerHTML`.
- Do not modify `runAllChecks`, `maskLine`, `findCalls`, `paScan`, `stRun`.
- Edit HTML with the Edit tool only; after each HTML edit the file must still start with `<!DOCTYPE html>`.
- `node tests/regression.mjs` and `node --test tests/gap.test.mjs` pass at the end of every task.
- Times are epoch **seconds**. Alert times are UTC. Slot times are the trades file's wall clock; `slotUtc = slot.t − offsetSec`.

## Review Focus

1. **JSON webhook messages inside the alerts CSV** — commas, doubled quotes and newlines inside a quoted field must not split the row. (Task 1 test `quoted field with JSON, commas and a newline`.)
2. **Date formats other than the two accepted** — rows must be counted as skipped and reported, never silently dropped into an empty report. (Task 1 `parseTime` test, Task 2 `skipped` test, Task 5 browser check.)
3. **P&L cells with currency, thousands separators or a Unicode minus** (`−1,234.50 USDT`) must parse to `-1234.5`. (Task 2 test.)
4. **Alerts log truncated by the 100-trigger cap** — backtest slots older than the earliest selected alert count as `outside`, not `ghost`. (Task 3 test.)
5. **HTML in an alert name** (`<img src=x onerror=alert(1)>`) renders as text. (Task 5 browser check.)

---

### Task 0: Baseline commit

The tree holds the four fixes from the earlier round and the spec, uncommitted.

- [ ] **Step 1:** Run `node tests/regression.mjs`. Expected: `PASS: all regression anchors hold.`
- [ ] **Step 2:** Commit, leaving the hook cache out:

```bash
git add CHECKPOINT.md site/docs.html site/index.html site/pricing.html tests/regression.mjs docs/superpowers/specs/2026-11-11-reality-gap-report-design.md docs/superpowers/plans/2026-11-11-reality-gap-report.md
git commit -m "Fix dead S2 rule, stale docs/pricing claims; add Reality Gap spec and plan"
```

---

### Task 1: CSV, column resolution and time parsing

**Files:**
- Create: `site/gap/package.json` containing exactly `{ "type": "module" }`
- Create: `site/gap/csv.js`
- Test: `tests/gap.test.mjs`

**Interfaces — Produces:**
- `MAX_ROWS = 50000`
- `parseCsv(text: string): { headers: string[], rows: string[][] }` — strips a BOM; sniffs the delimiter as whichever of `,` `;` tab occurs most in the first line outside quotes; RFC 4180 quoting (`""` escape, newlines inside quotes); accepts CRLF; drops fully empty lines; trims headers. Empty text returns `{ headers: [], rows: [] }`. More than `MAX_ROWS` data rows throws `RangeError('too many rows')`.
- `resolveColumns(headers: string[], aliases: Record<string,string[]>, required: string[], overrides?: Record<string,number>): { map: Record<string,number>, missing: string[] }` — a header matches an alias when, after lower-casing, trimming and collapsing whitespace, it equals the alias or starts with the alias followed by a space (`"Price USDT"` matches `price`). First matching header wins. `overrides` (field → column index) take precedence. `missing` lists required fields with no column.
- `parseTime(s: string): number` — epoch seconds, or `NaN`. Accepts `YYYY-MM-DD HH:mm`, `YYYY-MM-DD HH:mm:ss`, and ISO 8601 with `T`. A value without `Z` or a numeric offset is read as if it were UTC (wall clock preserved). A value with `Z` or `±hh:mm` is converted to UTC.
- `parseNumber(s: string): number` — strips currency text, spaces and thousands commas, maps `−` (U+2212) to `-`; `NaN` when nothing numeric remains.

- [ ] **Step 1: Write the failing tests** in `tests/gap.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, resolveColumns, parseTime, parseNumber } from '../site/gap/csv.js';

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
```

(`1791183600` is `Date.UTC(2026, 9, 5, 7, 0, 0) / 1000`, computed on 2026-11-11.)

- [ ] **Step 2:** Run `node --test tests/gap.test.mjs`. Expected: FAIL, cannot find module `../site/gap/csv.js`.
- [ ] **Step 3:** Implement the four functions and `MAX_ROWS` in `site/gap/csv.js`; create `site/gap/package.json`.
- [ ] **Step 4:** Run `node --test tests/gap.test.mjs`. Expected: all pass.
- [ ] **Step 5:** `git add site/gap tests/gap.test.mjs && git commit -m "gap: CSV parsing, column resolution, time and number parsing"`

---

### Task 2: Trades and alerts parsers, sample fixtures

**Files:**
- Create: `site/gap/parse-trades.js`, `site/gap/parse-alerts.js`
- Create: `tests/fixtures/gap/trades-sample.csv`, `tests/fixtures/gap/alerts-sample.csv`
- Test: `tests/gap.test.mjs` (append)

**Interfaces — Consumes:** `parseCsv`, `resolveColumns`, `parseTime`, `parseNumber` from Task 1.

**Interfaces — Produces:**
- Types: `Slot { t, rows, kinds: ('entry'|'exit')[], tradeNos: number[] }`, `Trade { no, entrySlot: number|null, exitSlot: number|null, pnl: number|null }` (`entrySlot` is `null` when the entry row was skipped), `Alert { t, name, ticker, message }`.
- `TRADE_ALIASES = { tradeNo: ['trade #','trade no','trade'], type: ['type'], time: ['date/time','date and time','datetime','date'], pnl: ['net p&l','profit','net profit'] }`; required: `tradeNo`, `type`, `time`.
- `parseTrades(csv, overrides?): { ok: true, slots: Slot[], trades: Trade[], skipped: number } | { ok: false, missing: string[], headers: string[] }` — row kind is `entry` when `type` contains "entry" (case-insensitive), `exit` when it contains "exit"; any other type, or an unparseable time or trade number, skips the row and increments `skipped`. Slots are sorted ascending by `t`; rows sharing a timestamp share a slot. `entrySlot`/`exitSlot` are indexes into the sorted `slots`. `pnl` comes from the exit row, else the entry row, else `null`. Trades sorted by `no`.
- `ALERT_ALIASES = { time: ['time','time triggered','triggered','date/time','date'], name: ['name','alert name','alert'], ticker: ['ticker','symbol'], message: ['description','message'] }`; required: `time`, `name`.
- `parseAlerts(csv, overrides?): { ok: true, alerts: Alert[], skipped: number } | { ok: false, missing: string[], headers: string[] }` — alerts sorted ascending by `t`; absent optional columns give `''`.
- `alertNames(alerts): { name: string, count: number, tickers: string[] }[]` — sorted by `count` descending, then `name`.

- [ ] **Step 1: Create the fixtures.**

`tests/fixtures/gap/trades-sample.csv` (wall clock UTC+3, 1-hour bars):

```
Trade #,Type,Signal,Date/Time,Price USDT,Net P&L USDT
1,Entry long,Long,2026-10-05 10:00,100,
1,Exit long,Close,2026-10-05 13:00,112,120
2,Entry long,Long,2026-10-05 15:00,110,
2,Exit long,Close,2026-10-05 17:00,106,-40
3,Entry long,Long,2026-10-05 19:00,105,
3,Exit long,Close,2026-10-05 22:00,125,200
4,Entry long,Long,2026-10-06 09:00,120,
4,Exit long,Close,2026-10-06 12:00,128,80
5,Entry long,Long,2026-10-06 14:00,127,
5,Exit long,Close,2026-10-06 16:00,124,-30
6,Entry long,Long,2026-10-06 18:00,125,
6,Exit long,Close,2026-10-06 21:00,140,150
```

`tests/fixtures/gap/alerts-sample.csv` (UTC; trade 3 never fired, trade 5 entry fired twice, one phantom, one unrelated alert):

```
Time,Name,Ticker,Description
2026-10-05 07:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-05 08:15:00,Other alert,ETHUSDT,price cross
2026-10-05 10:00:03,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-05 12:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-05 14:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 02:30:05,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 06:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 09:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 11:00:03,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 11:00:20,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 13:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 15:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 18:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 20:00:00,Other alert,ETHUSDT,price cross
```

- [ ] **Step 2: Write the failing tests** (append; add `readFileSync` from `node:fs` and the two parser imports at the top):

```js
const fx = (n) => readFileSync(new URL('./fixtures/gap/' + n, import.meta.url), 'utf8');

test('parseTrades: sample file', () => {
  const r = parseTrades(parseCsv(fx('trades-sample.csv')));
  assert.equal(r.ok, true);
  assert.equal(r.slots.length, 12);
  assert.equal(r.trades.length, 6);
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.slots[0], { t: parseTime('2026-10-05 10:00'), rows: 1, kinds: ['entry'], tradeNos: [1] });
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
```

- [ ] **Step 3:** Run `node --test tests/gap.test.mjs`. Expected: the five new tests FAIL (modules missing).
- [ ] **Step 4:** Implement `parse-trades.js` and `parse-alerts.js`.
- [ ] **Step 5:** Run `node --test tests/gap.test.mjs`. Expected: all pass.
- [ ] **Step 6:** `git add site/gap tests && git commit -m "gap: trades and alerts parsers with sample fixtures"`

---

### Task 3: Matching

**Files:**
- Create: `site/gap/match.js`
- Test: `tests/gap.test.mjs` (append)

**Interfaces — Consumes:** `Slot`, `Alert` shapes from Task 2 (plain objects; no imports needed).

**Interfaces — Produces:**
- `TIMEFRAMES = [60, 180, 300, 900, 1800, 2700, 3600, 7200, 10800, 14400, 86400, 604800]`
- `inferBarSeconds(slots): number | null` — GCD of positive gaps between consecutive distinct slot times, snapped **down** to the nearest `TIMEFRAMES` value (below 60 → 60). `null` with fewer than 2 distinct times.
- `matchSlots(slots, alerts, opts): MatchResult` with `opts = { offsetSec, tolSec, windowStart, windowEnd, entriesOnly }` and
  `MatchResult = { status: ('matched'|'ghost'|'outside'|'dropped')[], slotAlerts: number[][], phantoms: number[], duplicates: number, ignored: number }`.
  Rules:
  - `slotUtc = slot.t − offsetSec`. A slot is `outside` unless `windowStart − tolSec ≤ slotUtc ≤ windowEnd`.
  - With `entriesOnly`, an in-window slot whose `kinds` has no `'entry'` is `dropped`.
  - Each alert goes to the in-window slot (kept or dropped) with the smallest `|alert.t − slotUtc|`, if that is `≤ tolSec`; equal distances go to the earlier slot. Attached to a dropped slot → `ignored++`. No slot in range → index pushed to `phantoms`.
  - Kept slot with 0 alerts → `ghost`; otherwise `matched`, and `duplicates += max(0, alerts − slot.rows)`.
  - `slotAlerts[i]` holds the attached alert indexes in time order (empty for `outside`, `dropped`, `ghost`).
- `detectOffset(slots, alerts, tolSec): { offsetSec: number | null, matched: number, ambiguous: boolean }` — candidates from −43200 to +50400 in steps of 1800. Score each with `matchSlots` (`windowStart = alerts[0].t`, `windowEnd = alerts.at(-1).t`, `entriesOnly: false`). Only **tight** matches score: matched slots with `|firstAlert.t − slotUtc| ≤ clamp(tolSec / 20, 60, 300)` (amended during execution — counting whole-bar matches let an offset 2.5 h away tie on the sample). Best = most tight matches; ties broken by the smallest sum of those delays, then by smallest `|offsetSec|`. `matched` in the result is the tight count. `ambiguous` is true when best `matched < 3`, or when some candidate with `|candidate − best| > tolSec` has `matched ≥` best. When ambiguous, `offsetSec` is `null`. Empty `alerts` → `{ offsetSec: null, matched: 0, ambiguous: true }`.

- [ ] **Step 1: Write the failing tests** (append). Build inputs from the fixtures so the same data drives parser and matcher:

```js
const sample = () => {
  const { slots, trades } = parseTrades(parseCsv(fx('trades-sample.csv')));
  const all = parseAlerts(parseCsv(fx('alerts-sample.csv'))).alerts;
  const alerts = all.filter((a) => a.name === 'Trend Rider');
  return { slots, trades, alerts, windowStart: alerts[0].t, windowEnd: all.at(-1).t };
};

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
  const r = detectOffset([{ t: 0, rows: 1, kinds: ['entry'], tradeNos: [1] }, { t: 7200, rows: 1, kinds: ['exit'], tradeNos: [1] }],
    [{ t: 2 }, { t: 7202 }], 3600);
  assert.equal(r.offsetSec, null);
  assert.equal(r.ambiguous, true);
});

test('matchSlots: sample gives 10 matched, 2 ghosts, 1 phantom, 1 duplicate', () => {
  const s = sample();
  const m = matchSlots(s.slots, s.alerts, { offsetSec: 10800, tolSec: 3600, windowStart: s.windowStart, windowEnd: s.windowEnd, entriesOnly: false });
  assert.equal(m.status.filter((x) => x === 'matched').length, 10);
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
  const m = matchSlots(s.slots, late, { offsetSec: 10800, tolSec: 3600, windowStart: late[0].t, windowEnd: s.windowEnd, entriesOnly: false });
  assert.deepEqual(m.status.slice(0, 6), ['outside', 'outside', 'outside', 'outside', 'outside', 'outside']);
  assert.equal(m.status.filter((x) => x === 'ghost').length, 0);
});

test('matchSlots: files that do not overlap leave every slot outside', () => {
  const s = sample();
  const later = [{ t: parseTime('2026-11-01 00:00:00') }, { t: parseTime('2026-11-02 00:00:00') }];
  const m = matchSlots(s.slots, later, { offsetSec: 10800, tolSec: 3600, windowStart: later[0].t, windowEnd: later[1].t, entriesOnly: false });
  assert.equal(m.status.filter((x) => x === 'outside').length, 12);
  assert.equal(m.phantoms.length, 2);
});

test('matchSlots: entriesOnly drops exit slots and ignores their alerts', () => {
  const s = sample();
  const m = matchSlots(s.slots, s.alerts, { offsetSec: 10800, tolSec: 3600, windowStart: s.windowStart, windowEnd: s.windowEnd, entriesOnly: true });
  assert.equal(m.status.filter((x) => x === 'dropped').length, 6);
  assert.equal(m.status.filter((x) => x === 'matched').length, 5);
  assert.equal(m.status.filter((x) => x === 'ghost').length, 1);
  assert.equal(m.ignored, 5);
  assert.equal(m.phantoms.length, 1);
});
```

- [ ] **Step 2:** Run the tests. Expected: the seven new tests FAIL (module missing).
- [ ] **Step 3:** Implement `match.js`. Slots and alerts are both sorted, so nearest-slot lookup is a binary search or a two-pointer sweep; either is fine at ≤ 50,000 rows × 53 candidates.
- [ ] **Step 4:** Run the tests. Expected: all pass. If `detectOffset` reports a different offset or `ambiguous: true` on the sample, the tie-break is wrong — fix the code, not the fixture.
- [ ] **Step 5:** `git add site/gap tests && git commit -m "gap: slot matching, bar-size inference, time-offset detection"`

---

### Task 4: Report

**Files:**
- Create: `site/gap/report.js`
- Test: `tests/gap.test.mjs` (append)

**Interfaces — Consumes:** `Slot`, `Trade`, `Alert`, `MatchResult`.

**Interfaces — Produces:**
- `THRESHOLDS = { minSlots: 10, minor: 0.95, significant: 0.80 }`
- `VERDICT_TEXT = { insufficient: 'Not enough live history yet', clean: 'Live matches backtest', minor: 'Minor gap', significant: 'Significant gap', severe: 'Severe gap' }`
- `REPAINT_RULES = ['R1','R2','R4','R5','R6','R7']`, `DUPLICATE_RULES = ['A2','A4']`
- `NON_CODE_CAUSES` — exactly these four strings, in order:
  `'The alert was paused or expired during this window.'`,
  `'The alert was created before the strategy settings were changed.'`,
  `'The alert runs on a different symbol or timeframe than the backtest.'`,
  `'The log was truncated: TradingView keeps only the last 100 triggers per alert.'`
- `buildReport(slots, trades, alerts, match, offsetSec): Report` where
  `Report = { matched, ghost, phantom, duplicates, outsideWindow, ignored, matchRate: number|null, ghostPnl: number|null, ghostPnlShare: number|null, ghostExits, medianDelaySec: number|null, verdict, rows: EventRow[] }` and
  `EventRow = { t, kind: 'entry'|'exit'|'entry+exit'|'alert', tradeNos: number[], status: 'matched'|'duplicate'|'ghost'|'phantom', alerts: number, delaySec: number|null }`.
  - `matchRate = matched / (matched + ghost + phantom)`; `null` when the denominator is 0.
  - Trades with `entrySlot === null` take no part in `ghostPnl` or `inWindowNet`.
  - `ghostPnl` = sum of `pnl` over trades whose entry slot is `ghost` (`null` pnl counts as 0); `null` when no trade in the file has a `pnl`.
  - `ghostPnlShare = ghostPnl / inWindowNet`, where `inWindowNet` sums `pnl` over trades whose entry slot is `matched` or `ghost`; `null` when `ghostPnl` is `null` or `inWindowNet ≤ 0`.
  - `ghostExits` = trades whose `exitSlot` is not `null` and is `ghost`.
  - `medianDelaySec` = median of `firstAlert.t − slotUtc` over matched slots (mean of the two middle values for an even count); `null` with no matched slot.
  - Verdict, first that applies: `matched + ghost < minSlots` → `insufficient`; `ghost === 0 && phantom === 0` → `clean`; `matchRate ≥ minor` → `minor`; `≥ significant` → `significant`; else `severe`.
  - `rows`: one per in-window kept slot and one per phantom, sorted by `t` (UTC). Slot rows: `kind` is `'entry+exit'` when both kinds are present; `status` is `'duplicate'` when the slot has more alerts than rows, else its match status; `delaySec` is the first alert's delay or `null`. Phantom rows: `kind: 'alert'`, `tradeNos: []`, `alerts: 1`, `delaySec: null`.
- `selectCauses(report, findings): { repaint: Finding[], alerts: Finding[] }` — `repaint` = findings whose `ruleId` is in `REPAINT_RULES`, only when `ghost > 0 || phantom > 0`; `alerts` = findings in `DUPLICATE_RULES`, only when `duplicates > 0`. Otherwise empty arrays. Input order preserved.
- `summaryText(report, meta): string` with `meta = { alertNames: string[], barSec, offsetSec, windowStart, windowEnd }` — plain text, first line `PineCheck Reality Gap — <verdict text>`, then one line each for window (UTC ISO dates), alerts compared, matched / ghost / phantom / duplicates, match rate as a percentage with one decimal, and ghost P&L when not `null`.

- [ ] **Step 1: Write the failing tests** (append):

```js
const sampleReport = () => {
  const s = sample();
  const m = matchSlots(s.slots, s.alerts, { offsetSec: 10800, tolSec: 3600, windowStart: s.windowStart, windowEnd: s.windowEnd, entriesOnly: false });
  return buildReport(s.slots, s.trades, s.alerts, m, 10800);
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

test('selectCauses: picks rule families by observation', () => {
  const f = [{ ruleId: 'R1' }, { ruleId: 'A4' }, { ruleId: 'S7' }, { ruleId: 'R3' }];
  assert.deepEqual(selectCauses({ ghost: 1, phantom: 0, duplicates: 0 }, f), { repaint: [{ ruleId: 'R1' }], alerts: [] });
  assert.deepEqual(selectCauses({ ghost: 0, phantom: 0, duplicates: 2 }, f), { repaint: [], alerts: [{ ruleId: 'A4' }] });
  assert.deepEqual(selectCauses({ ghost: 0, phantom: 0, duplicates: 0 }, f), { repaint: [], alerts: [] });
});

test('summaryText: headline and key numbers', () => {
  const s = sample();
  const txt = summaryText(sampleReport(), { alertNames: ['Trend Rider'], barSec: 3600, offsetSec: 10800, windowStart: s.windowStart, windowEnd: s.windowEnd });
  assert.equal(txt.split('\n')[0], 'PineCheck Reality Gap — Severe gap');
  assert.ok(txt.includes('76.9%'));
  assert.ok(txt.includes('Trend Rider'));
});
```

- [ ] **Step 2:** Run the tests. Expected: the five new tests FAIL (module missing).
- [ ] **Step 3:** Implement `report.js`.
- [ ] **Step 4:** Run the tests. Expected: all pass.
- [ ] **Step 5:** `git add site/gap tests && git commit -m "gap: report metrics, verdict, cause selection, summary text"`

---

### Task 5: Tab, file loading, mapping, alert picker, settings

**Files:**
- Create: `site/gap/ui.js`
- Modify: `site/index.html` — nav button after `#dockTabPerformance` (line ~893); new `<section>` after `#panel-performance` closes (before line ~1043); CSS block at the end of the main `<style>` (before line ~721); `<script type="module" src="gap/ui.js"></script>` immediately before the React `<script>` tags (line ~6976)
- Modify: `tests/regression.mjs` — add a check that `index.html` contains `id="panel-reality"` and `src="gap/ui.js"`

**Interfaces — Consumes:** everything from Tasks 1–3; global `window.escapeHtml`.

**Interfaces — Produces (used by Task 6):** DOM ids `gapCompareBtn`, `gapOut`; module-level `state = { slots, trades, tradesSkipped, alertsAll, alertsSkipped, selectedNames: Set<string>, barSec, offsetSec, entriesOnly }`; and `getMatchInputs(): null | { slots, trades, alerts, barSec, offsetSec, entriesOnly, windowStart, windowEnd, alertNames }`, which returns `null` until both files are parsed, at least one alert name is selected, and bar size and offset are set.

Markup, inside `<section class="tab-panel" id="panel-reality" data-panel="reality" role="tabpanel" aria-labelledby="dockTabReality" hidden>`, one `.glass` card with `.panel-head` title `Reality Gap — did live match the backtest?` and a `.panel-body` holding, in order:
- intro line: `Export two files from TradingView and drop them here. Nothing is uploaded.`
- two drop zones `#gapAlertsDrop` / `#gapTradesDrop` (class `gap-drop`), each with a hidden `<input type="file" accept=".csv,text/csv">` (`#gapAlertsFile`, `#gapTradesFile`), a label (`Alerts log CSV` — hint `Alerts panel → Log → Export`; `List of trades CSV` — hint `Strategy Tester → List of trades → Export`), a status line (`#gapAlertsStatus`, `#gapTradesStatus`) and an error line (`#gapAlertsErr`, `#gapTradesErr`)
- mapping containers `#gapAlertsMap`, `#gapTradesMap` (hidden until needed)
- `#gapAlertPicker` (hidden until the alerts file parses)
- settings row: `<select id="gapBarSel">`, `<select id="gapOffsetSel">`, `<label><input type="checkbox" id="gapEntriesOnly"> My alert fires on entries only</label>`
- `<button class="btn primary" id="gapCompareBtn" disabled>Compare</button>`
- `<div id="gapOut" hidden></div>`
- limits note (`.st-note`, id `gapLimits`) with the five lines from the spec's "Honest limits" section, verbatim.

Nav button: `<button class="dock-btn" id="dockTabReality" data-tab="reality" role="tab" aria-selected="false" aria-controls="panel-reality">` with a 20×20 `currentColor` icon (two overlapping polylines) and `<span class="dock-label">Reality</span>`. The existing `.dock-btn` click wiring and `activateTab` pick it up with no JS change.

Behaviour:
- Drop zones accept drag-and-drop and click-to-browse; keyboard: Enter/Space opens the picker; `tabindex="0"`, `role="button"`.
- On file: `parseCsv` then the matching parser. `RangeError` → error line `This file has more than 50,000 rows.` No headers or no rows → `This file has no data rows.` `ok: false` → render the mapping row: one `<select>` per missing field listing the file's headers (escaped), re-parse with `overrides` on change. Success → status line `<n> rows read` plus `, <k> rows skipped (unreadable date or type)` when `k > 0`. An error on one file never clears the other.
- Alert picker: one checkbox per `alertNames()` entry — `<name> · <count> triggers · <tickers>`. Pre-checked only when there is exactly one name.
- Bar size: options from `TIMEFRAMES` labelled `1 min … 1 week`; set to `inferBarSeconds(slots)` when the trades file loads; when that is `null`, a leading `Choose…` option is selected.
- Offset: options `UTC−12:00 … UTC+14:00` in 30-minute steps plus a leading `Choose…`. After both files are parsed and the selection or bar size changes, run `detectOffset(slots, selectedAlerts, barSec)`; select the detected offset and show `detected` beside it, or select `Choose…` and show `Could not detect the time zone of the trades file — choose it.`
- `#gapCompareBtn` is enabled exactly when `getMatchInputs()` is non-null. `windowStart` = earliest selected alert; `windowEnd` = latest alert in the whole log.

CSS (new classes only, tokens only): `.gap-drop` (dashed `--glass-border`, `--r-md`, padding 16px, `.is-over` state using `--glass-border-bright` and `--gold-dim`), `.gap-grid` (two columns, one below 700px), `.gap-map`, `.gap-picker`, `.gap-settings` (flex, gap 12px, wrap), `.gap-err` (`color:var(--error)`), `.gap-ok` (`color:var(--pass)`).

- [ ] **Step 1:** Add the regression check to `tests/regression.mjs`, run it. Expected: FAIL on the new check.
- [ ] **Step 2:** Add nav button, panel markup, CSS and the module `<script>` to `site/index.html`.
- [ ] **Step 3:** Implement `site/gap/ui.js` up to an enabled Compare button (clicking it does nothing yet).
- [ ] **Step 4:** Run `node tests/regression.mjs` and `node --test tests/gap.test.mjs`. Expected: both pass.
- [ ] **Step 5: Browser check.** Start the `pinecheck` preview, open `/index.html`, click the Reality tab, then feed each fixture's text through its input:

```js
const put = (id, name, text) => {
  const dt = new DataTransfer();
  dt.items.add(new File([text], name, { type: 'text/csv' }));
  const el = document.getElementById(id);
  el.files = dt.files;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
```

Confirm: alerts status reads `14 rows read`; trades status `12 rows read`; picker lists `Trend Rider · 12 triggers · BTCUSDT` and `Other alert · 2 triggers · ETHUSDT`, neither checked; bar size shows `1 hour`; after ticking Trend Rider the offset shows `UTC+03:00` with `detected`; Compare is enabled. Then load an alerts file whose name cell is `<img src=x onerror=alert(1)>` and confirm it renders as text and no dialog opens. Load a trades file with one row dated `Oct 05, 2026, 10:00` and confirm `1 rows skipped` appears. No console errors.
- [ ] **Step 6:** `git add site tests && git commit -m "gap: Reality tab with file loading, column mapping, alert picker, settings"`

---

### Task 6: Report rendering, causes, filters, copy, waitlist, docs

**Files:**
- Modify: `site/gap/ui.js`
- Modify: `site/index.html` (CSS only: `.gap-cards`, `.gap-cause`, `.gap-filters`, `.gap-status-*`)
- Modify: `CHECKPOINT.md` (add §3.7 Reality; update the tab count and list in §3), `site/README.md` (tab list)

**Interfaces — Consumes:** `getMatchInputs()` and DOM ids from Task 5; `matchSlots`; `buildReport`, `selectCauses`, `summaryText`, `VERDICT_TEXT`, `NON_CODE_CAUSES` from Task 4; globals `window.runAllChecks`, `window.jumpToLine`, `window.escapeHtml`; the editor text from `document.getElementById('codeInput').value`.

**Interfaces — Produces:** `GAP_WAITLIST_URL = ''` constant at the top of `ui.js`.

On Compare, when no slot is inside the window (`matched + ghost === 0`), render only this message in `#gapOut`: `These two files do not overlap in time. Alerts: <first> – <last> UTC. Backtest: <first> – <last> UTC.` (dates as `YYYY-MM-DD HH:mm`, backtest converted with the chosen offset).

Otherwise render into `#gapOut` (and un-hide it), top to bottom:
1. **Verdict** — `.verdict-box` with class `good` for `clean`, `bad` for `significant` and `severe`, no modifier for `minor` and `insufficient`. Text: `VERDICT_TEXT[verdict]` in bold, then one sentence: `<matched> of <matched+ghost> backtest signals fired live. <ghost> never fired, <phantom> fired live and are missing from the backtest.` For `insufficient` append `Fewer than 10 signals in the live window — treat this as a preview.`
2. **Waitlist line** — only when `GAP_WAITLIST_URL` is non-empty: `TradingView deletes this log after 30 days. Want PineCheck to keep it?` as a link (`target="_blank" rel="noopener"`).
3. **Cards** (`.gap-cards` grid of `.stat-card`): Match rate (`76.9%`, or `—` when `null`), Ghost signals, Phantom alerts, Duplicate alerts, Ghost P&L (`200.00 · 41.7% of net`, percentage omitted when share is `null`, card omitted when `ghostPnl` is `null`), Median delay (`2 s`).
4. **Notes line** (`.st-note`): `<outsideWindow> backtest signals fall outside the live window and were not compared.` when `> 0`; `<ignored> exit alerts ignored (entries-only mode).` when `> 0`.
5. **Likely causes** — heading `Likely causes in your script`. Editor empty → `Paste your script in the Check tab to see which lines can cause this gap.` Otherwise call `selectCauses(report, runAllChecks(code))` and render each finding as `.gap-cause`: `ruleId`, `title`, and when `line` is set a `.btn.small` `Line <n>` calling `jumpToLine(line)` (it switches to the Check tab itself). Gap present (`ghost + phantom + duplicates > 0`) and both lists empty → `No rule in your script explains this gap. Check the non-code causes:` followed by `NON_CODE_CAUSES` as a list. No gap → section omitted.
6. **Filters** (`.gap-filters`): buttons `All`, `Ghost`, `Phantom`, `Duplicate` with `aria-pressed`; `All` active by default.
7. **Event table** — `.st-table-wrap > table.st-table`, columns `Time (UTC)`, `Kind`, `Trade #`, `Status`, `Alerts`, `Delay`. Time as `YYYY-MM-DD HH:mm:ss`; delay as `<n> s` or `—`; status cell carries class `gap-status-<status>` (matched → `--pass`, duplicate → `--warn`, ghost and phantom → `--error`).
8. **Copy summary** — `.btn.ghost.small`; writes `summaryText(report, meta)` with `navigator.clipboard.writeText`, label switches to `Copied` for 1.5 s; on rejection the label shows `Copy failed`.

Changing any input after a report is shown hides `#gapOut` until Compare is pressed again.

- [ ] **Step 1:** Implement the Compare handler and rendering in `ui.js`; add the CSS.
- [ ] **Step 2:** Run `node tests/regression.mjs` and `node --test tests/gap.test.mjs`. Expected: both pass.
- [ ] **Step 3: Browser check** with the two sample fixtures and Trend Rider ticked, editor empty: verdict `Severe gap` with class `bad` and the sentence `10 of 12 backtest signals fired live. 2 never fired, 1 fired live and are missing from the backtest.`; cards `76.9%`, `2`, `1`, `1`, `200.00 · 41.7% of net`, `2 s`; table has 13 rows; the `Ghost` filter leaves 2 rows, `Phantom` 1, `Duplicate` 1; causes section shows the paste prompt. Click `Buggy example` in the Check tab, return, press Compare: the causes list shows at least one `R`-rule finding, and its line button jumps to the Check tab. Load an alerts file dated November 2026 with the sample trades: the no-overlap message appears with both date ranges. Tick `My alert fires on entries only`, press Compare: the notes line reads `5 exit alerts ignored (entries-only mode).` Copy summary puts text starting `PineCheck Reality Gap — Severe gap` on the clipboard. Resize to 375 px wide: no horizontal scroll on the page. No console errors.
- [ ] **Step 4:** Update `CHECKPOINT.md` and `site/README.md`.
- [ ] **Step 5:** `git add site CHECKPOINT.md && git commit -m "gap: report rendering, cause mapping, filters, copy summary; docs"`

---

## Not in this plan

Cloud archive, webhook ingestion, auth and billing, XLSX import, local multi-export archive, vendor pages, and removing the two non-existent Pro features from the marketing pages. Each is a separate spec.

## Owner decisions still open

- D1 verdict thresholds (`THRESHOLDS` in `report.js`).
- D2 `GAP_WAITLIST_URL` — empty until a form exists; the line stays hidden.
- D3 tab label `Reality`.
