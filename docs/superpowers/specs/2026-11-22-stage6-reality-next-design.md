# Stage 6: Reality, next five features (spec and task list)

Date: 2026-11-22. Branch: `feature/stage6-reality-next`. Approved by the owner with "Yes, start".
Source: the "Next stage" section of `2026-11-19-feature-ideas.md`. This document fixes the open
choices that section left, and lists the tasks in build order.

## Goal

A visitor who opens the app sees a real report within seconds, can load their own two files
without knowing which slot is which, and gets causes sorted by what the report actually saw.
A user with files can carry the trade list into Performance and can check the alert messages
themselves, including whether an alert said "buy" on a sell signal.

## Constraints

- Everything runs in the browser. No file, message or count leaves the page.
- English-only UI. Every claim true. The copy never says "caused".
- No "PDF report", "PDF export" or "Upgrade to Pro" wording.
- The five marketing pages (`home`, `pricing`, `docs`, `login`, `demo`) belong to the design
  session and are not edited here. `docs.html` is read for wording only.
- The engine keeps 44 rules and the buggy example keeps 14 findings.
- Nothing is merged or pushed without the owner's approval.

## Rulings (where this spec departs from, or adds to, the ideas document)

| # | Ruling | Why | Cost if wrong |
|---|---|---|---|
| R-1 | `classifyCsv` lives in a new `site/gap/classify.js`, not in `csv.js`. | It needs both alias tables, and the two parsers already import `csv.js`; putting it there makes a circular import. | One extra 20-line file. |
| R-2 | Performance column 2 is labelled "Backtest without ghost trades", not "Only signals that fired live". | The column drops trades by entry status only, so trades outside the live window stay in it. The log cannot say whether those fired. | The label is less catchy. |
| R-3 | `PAYLOAD_RULES` is A3 and A6. A1 is left out. | A1 fires on any `{{` inside `alert()`, including the escaped braces of a correct `str.format`. An unfilled placeholder inside a string is also still valid JSON. | A real A1 case is not offered as an explanation for invalid messages. |
| R-4 | A wrong-side match stays a matched signal in the match rate and the verdict. It gets its own row status, card and count. | Changing the verdict maths is a product decision (O-3), not part of this stage. The card says the signal is counted as matched by time. | A report with wrong-side matches can still read "Live matches backtest". The verdict sentence names the wrong-side count to offset this. |
| R-5 | The sample confirms its own direction mapping (`action`, `buy`, `sell`). For a user's file the mapping is only suggested and the user confirms it. | The sample is ours, so we know its mapping. A user's key and values are theirs to confirm. | None seen. |
| R-6 | The "not a cause" note says the claim follows the code, and that the Properties dialog can switch intrabar calculation back on. | TradingView lets the user override `calc_on_every_tick` and `calc_on_order_fills` in the strategy's Properties. | One more sentence in the note. |
| R-7 | The automatic sample shows once per browser (`pc.seenSample`). When storage is blocked it does not show automatically; `#sample` always shows it. | Without the flag a blocked-storage visitor would get the sample on every load. | A first visitor with blocked storage sees the empty drop zones, as today. |
| R-8 | Deep links (`#code=`, `#sample`, `#gap`) hide the splash and do not save a profile. | The recipient has not chosen to enter; they only followed a link. | They see the splash on their next plain visit. |
| R-9 | A2 and A4 are also listed under phantoms. | Both describe an alert that fires inside a bar on a condition that is gone at the close. That is a phantom. Today they appear only under duplicates. | A slightly longer list for phantom-only reports. |
| R-10 | When every ghost is an exit and entries-only is off, the causes block adds a hint to tick "My alert fires on entries only". | It is the most common non-code reason and the fix is one click. | One extra line. |

## 1. Sample report first, share-link fixes

- `initSplash` hides the splash when the hash is `#code=…`, `#sample` or `#gap` (R-8).
- `gap/ui.js` `init()` loads the samples when the hash is `#sample`, or when `pc.seenSample` is
  not set (R-7); it then sets the flag. All storage access is in try/catch.
- `window.gapLoadSamples` is exported. A `hashchange` to `#sample` loads the samples and opens Reality.
- A sample report starts with the banner "Sample data. Drop your own two files to replace it."
  (`.gap-sample-banner`). The "(sample data)" status suffix stays.
- A `#code=` link that decodes also runs the check, so the findings are on screen without pressing Run.
- The empty state in `renderResults` no longer points to a Coverage tab that does not exist.
  It says: "See the docs for what is not checked." with a link to `docs.html`.

Acceptance: `index.html#sample` shows Severe gap, 76.9%, 2 ghosts, Ghost P&L 200.00, no splash.
`#code=` shows findings with no splash and no click. At 375 px nothing overlaps the drop zones.
No copy says the example script produced the sample files.

## 2. Causes grouped by symptom, aware of the execution model

`report.js`:

```js
export const SYMPTOM_RULES = {
  ghost:     ['R1', 'R2', 'R4', 'R5', 'R6', 'R7'],
  phantom:   ['R1', 'R2', 'R4', 'R5', 'R6', 'A2', 'A4'],
  duplicate: ['A2', 'A4'],
  ghostExit: ['A5'],
  invalid:   ['A3', 'A6'],          // feature 5
};
export const BAR_CLOSE_EXEMPT = ['R2', 'A2', 'A4', 'R6'];
export const CAN_EXPLAIN = { ghost: { R1: '…', … }, phantom: { … }, … };   // one sentence per pair
export function selectCauses(report, findings, model = null)
  -> { groups: [{ symptom, count, items: [{ finding, why }] }], notCause: [finding], exitHint: boolean }
```

- A group exists only when its count is above zero and at least one of its rules was found.
- `model` comes from `scriptModel(code)`. When `model.isStrategy && model.everyTick === false &&
  model.onFills === false`, the `BAR_CLOSE_EXEMPT` findings leave every group and go to `notCause`.
  With `model === null` (no model, or `strategy()` could not be read) nothing is exempt.
- `exitHint` is true when `ghostExits === ghost > 0` and the report was not run in entries-only mode (R-10).

`index.html`, beside `runAllChecks`:

```js
function scriptModel(code)
  -> null                                   // no entry point, or strategy( never closes
   | { isStrategy: false, everyTick: null, onFills: null, pooc: null, pyramiding: null }
   | { isStrategy: true, everyTick: true|false|null, onFills: …, pooc: …, pyramiding: number|null }
```

An argument that is absent takes Pine's default (`false`, `false`, `false`, `0`). An argument whose
value is not a literal gives `null` for that field, and `null` never grants the exemption.

`ui.js` `causesHtml` renders one headed block per group ("Can explain your 2 ghosts"), each
rule with its sentence and its Line button, then the `notCause` block with the note from R-6,
then the exit hint.

Acceptance (in `tests/gap.test.mjs`): a default strategy without `isconfirmed` does not list R2
under phantoms and an indicator does; a `null` model changes nothing; no string says "caused".
The 14-finding anchor is unchanged.

## 3. One drop zone, wrong-slot detection, export guide

- `classifyCsv(headers) -> 'trades' | 'alerts' | null` in `gap/classify.js`: trades when the
  headers resolve `tradeNo` and `type` and not an alert `name`; alerts when they resolve an alert
  `name` and not both `tradeNo` and `type`; otherwise `null`.
- Dropping on `#panel-reality` takes up to two files. Each is classified and sent to its slot.
  An unclassified file goes to the zone it was dropped on; dropped elsewhere, it is refused with
  a note. The file picker of each zone uses the same routing.
- `#gapRouteNote` (`role="status"`) says what happened, for example "This looked like a List of
  trades, so it went to the trades slot."
- A `<details class="gap-export">` block, "How to export these files", repeats the two export
  steps of `docs.html#reality` and links there.

Acceptance: both fixtures classify; a swapped drop lands right; unknown headers fall back to the
zone; the export copy says nothing `docs.html` does not.

## 4. Real trade list in Performance

- `parseTrades` also returns `columns` (the resolved column map), so the UI can name the P&L column.
- `tradeStats(trades, status) -> { all, kept, ghostNos, outside, noPnl }` in `report.js`, where
  `all` and `kept` are `{ count, wins, winRate, avgWin, avgLoss, expectancy, net, maxDrawdown, pnls }`.
  `all` is every trade with a P&L. `kept` is `all` without the trades whose entry signal is a ghost (R-2).
  `outside` counts kept trades whose entry is outside the live window.
- The report gets a "Check this edge" button (`#gapPerfBtn`) when the file has P&L. It sets
  `window.__perfSource`, fills the four Performance fields from `all`, shows the chip
  "Filled from your List of trades · N trades · P&L column: …", and opens Performance.
- Performance shows `#perfReal`: a two-column table ("Backtest, all trades", "Backtest without
  ghost trades") and the caveat "Removing ghost trades does not reproduce what live did; phantom
  alerts have no P&L in the backtest."
- The Monte Carlo box reads `__perfSource` before `__stGetLast`. With a file source it reports
  drawdown as an amount, or as a share of the optional "Starting capital" field. Under 10 trades it stays locked.
- Sending a Strategy Tester run to Performance clears `__perfSource`.

Acceptance: on the sample, 6 trades, column 2 drops trade 3 (+200), Monte Carlo locked, caveat in the DOM.

## 5. Payload and direction audit

- `parseTrades` keeps the side of each row (`long`, `short` or `null`) in `slot.sides`.
- `parseAlerts` returns `hasMessage`.
- New `gap/payload.js`:

```js
export function parsePayload(message) -> object | null          // a JSON object, else null
export function expectedActions(slot) -> Set<'buy'|'sell'>      // entry long/exit short = buy; exit long/entry short = sell
export function alertAction(message, direction) -> 'buy'|'sell'|null
export function suggestDirection(alerts) -> { key, buy, sell } | null
export function auditPayloads(alerts) -> { total, json, notJson, keys: [{ key, count, values }], tickers: [{ ticker, count }], tickerOutliers }
```

- `buildReport(slots, trades, alerts, match, offsetSec, direction = null)`: with a direction, a
  matched row is `wrong-side` when one of its alerts carries a recognised action that is not in
  the slot's expected set. A slot with both a buy leg and a sell leg accepts either (the reversal
  rule). `report.wrongSide` is the number of such rows, or `null` when no direction was given.
- Status order: `wrong-side` beats `duplicate` on a row. `report.duplicates` is unchanged.
- `statusCounts`, the filter chips, the timeline mark order and the CSS learn `wrong-side`.
- The report shows a Payload block for the selected alerts only: messages, how many are JSON,
  the keys, tickers that differ from the most common one, the direction mapper (key, buy value,
  sell value, "Check direction"), and the storage note "Saving a report keeps both files,
  including these messages, in this browser."
- "Not JSON" is a warning only when some selected messages are JSON and others are not.
- Saved reports store `direction` (optional; older entries read as not checked).

Acceptance: sample gives 12 messages, 12 JSON, 0 wrong side; a fixture with one flipped action
gives exactly one `wrong-side` row; the audit ignores unselected names; the storage note is visible.

## Tasks

Each task: failing test or anchor first, then code, then the two suites
(`node --test tests/gap.test.mjs`, `node tests/regression.mjs`), then a commit.

1. `report.js`: `SYMPTOM_RULES`, `CAN_EXPLAIN`, new `selectCauses`. `index.html`: `scriptModel`.
   `ui.js`: grouped causes. Tests: unit + sandbox test of `scriptModel` in `regression.mjs`.
2. `classify.js`, panel-wide drop, routing note, export guide.
3. Splash deep links, automatic sample, banner, `#code=` auto-run, stale Coverage copy.
4. `parseTrades.columns`, `tradeStats`, "Check this edge", `#perfReal`, Monte Carlo source.
5. `payload.js`, sides, `wrong-side` through report, timeline, chips, CSS, mapper, store.
6. Headless-Chrome check of all acceptance lines, at 1280 and 375 px.
7. Adversarial review workflow, fixes with a failing test each, CHECKPOINT §11f.

## Review focus (inputs no task's happy path exercises)

- A trades file whose Type column has no long/short word (sides all `null`): direction check must judge nothing.
- Two dropped files that classify to the same slot.
- A `#code=` link opened by a first-time visitor: Check must be in front, the sample must not steal the tab.
- A saved report from before this stage (no `direction`) must still open.
- A file with P&L where every trade is a win (`avgLoss` 0): Performance must not divide by zero or auto-run an invalid calculation.
