# Reality Gap report v1 — design spec (2026-11-11)

## Why

PineCheck today is a pre-flight checker: used a few times per script, then done. That is a
weak base for a subscription, and 27 of its 44 rules overlap TradingView's free compiler.

The question traders with live automation cannot answer today is: **did my strategy fire
live the same signals its backtest now shows?** Every webhook bridge (TradersPost,
PineConnector, PickMyTrade, edgeful, AlphaInsider) has a help article telling users to
compare the alert log against the Strategy Tester by hand. Research on 2026-11-11 found no
tool that does this comparison automatically, and none that links the gap to the code.

PineCheck already has the code side (repaint and alert rules). This feature adds the data
side and joins the two.

## Goal of v1

A user drops two files exported from TradingView and gets, in the browser, a report of
which backtest signals fired live, which did not, and which rule findings in their script
explain the difference.

v1 exists to test demand. It is free, client-side, and takes no payment.

**Success signal:** people outside the author complete a report and click the waitlist
link. No revenue target for v1.

## Scope

In:
- New app tab "Reality" in `site/index.html`.
- Two file inputs: TradingView **Alerts log CSV** and Strategy Tester **List of trades CSV**.
- Parsing, time alignment, matching, metrics, verdict, cause mapping, copyable summary.
- Unit tests with fixtures.

Out (later sub-projects, each needs its own spec):
- Cloud archive beyond TradingView's 30-day log deletion (the paid feature; needs backend).
- Webhook ingestion and continuous monitoring.
- Auth, billing, entitlements.
- XLSX strategy report import.
- Local archive that merges several exports over time.
- Vendor verification pages (parked: TradingView moved paid script sales into its own
  Marketplace on 2026-11-01).
- Removing the non-existent Pro features ("Branded PDF export", "Multi-seed robustness")
  from `pricing.html`, `docs.html`, `home.html`. Separate small task; must happen before
  any payment is taken.

## Facts this design relies on

Verified against TradingView's help pages on 2026-11-11:
- The Alerts log can be exported to CSV.
- Log entries are deleted when older than 30 days, or beyond the latest 100 triggers per
  alert. Cleanup runs daily at 21:00 UTC.
- Strategy Tester data exports per tab; "List of trades" exports as CSV.

**Unverified assumptions** (no real export files were available; each is contained so a
wrong guess costs a local change, not a redesign):

| # | Assumption | Source | Containment |
|---|---|---|---|
| A1 | Trades CSV has two rows per trade (entry, exit) with columns like `Trade #`, `Type`, `Signal`, `Date/Time`, `Price`, `Net P&L` | third-party guides | header alias table + manual column mapping |
| A2 | Alerts CSV has at least a trigger time, alert name, ticker and message | sort fields named in TradingView's Manage alerts page | same |
| A3 | Alerts CSV times are UTC; trades CSV times are in the chart's time zone | one third-party guide | automatic offset detection + manual override |
| A4 | A strategy alert fires once per order fill | TradingView alert docs, not re-read | slot matching (below) does not depend on fill count |
| A5 | A reversal shows as an exit row and an entry row with the same timestamp | general knowledge | rows with the same timestamp form one slot |

The first real pair of export files becomes a test fixture and settles A1–A3.

## Architecture

New code goes in ES modules under `site/gap/`, loaded with one
`<script type="module" src="gap/ui.js">`. No build step. `index.html` gains markup for the
tab and panel only; no new logic is added to the 7,000-line file.

| Module | Purpose | Depends on |
|---|---|---|
| `gap/csv.js` | Parse CSV text to rows. Handles BOM, quoted fields, `,` `;` tab delimiters. | nothing |
| `gap/parse-trades.js` | Rows → `{ slots, trades }` | `csv.js` |
| `gap/parse-alerts.js` | Rows → `alerts[]` | `csv.js` |
| `gap/match.js` | Offset detection, bar-size inference, slot matching | nothing |
| `gap/report.js` | Metrics, verdict, cause mapping, summary text | nothing |
| `gap/ui.js` | DOM wiring for the tab. Only module that touches the DOM. | all above, plus globals `runAllChecks`, `jumpToLine`, `escapeHtml` |

Every module except `ui.js` is a set of pure functions, importable in Node for tests.

Strings are English, written directly. This feature does not extend the dormant Hebrew
translation layer (product is English-only since 2026-07-11).

### Data shapes

```
Alert  { t: number (epoch seconds, UTC), name: string, ticker: string, message: string }
Slot   { t: number, rows: number, kinds: ('entry'|'exit')[], tradeNos: number[] }
Trade  { no: number, entrySlot: number, exitSlot: number|null, pnl: number|null }
```

A **slot** is one backtest timestamp. All trade rows sharing a timestamp belong to one
slot (so a reversal is one slot with two rows).

## Flow

1. **Load files.** Each parser looks up required columns through a header alias table
   (case-insensitive, trimmed). If a required column is missing, the UI shows a mapping
   row: one dropdown per required field, listing the file's actual headers. Accepted time
   formats: `YYYY-MM-DD HH:mm[:ss]` and ISO 8601. A row whose time does not parse is
   skipped and counted.
2. **Pick alerts.** The UI lists distinct alert names in the log with trigger counts and
   tickers. The user ticks the alert(s) that belong to this strategy. Nothing is
   pre-selected unless the log has exactly one alert name.
3. **Infer bar size.** Greatest common divisor of gaps between slot times, snapped down to
   the nearest of 1, 3, 5, 15, 30, 45 min, 1, 2, 3, 4 h, 1 D, 1 W. Shown to the user,
   editable. With fewer than 2 slots there is nothing to infer and the user must choose.
   Tolerance = one bar on either side of the slot time, minimum 60 s.
4. **Detect time offset.** Try offsets from −12 h to +14 h in 30-minute steps applied to
   slot times; keep the one with the most **tight** matches — slots whose first alert is
   within a few minutes (one twentieth of a bar, clamped to 60–300 s). A whole-bar
   tolerance cannot tell offsets apart: on a strategy that trades every few bars, an
   offset hours away still lands every alert within one bar of some slot. Ties are broken
   by the smallest total delay. Do not guess, and ask the user to choose, when the best
   offset has fewer than 3 tight matches, or when an offset farther than one tolerance
   from the best has at least as many.
5. **Window.** Compare only inside `[earliest selected alert, latest alert in the whole
   log]`. The window opens at the slot the earliest alert belongs to, not a bar earlier:
   the slot before it was never logged in a truncated export and must not become a ghost.
   Slots outside are counted separately as "outside live window" and excluded from every
   metric. Symmetrically, alerts from before or after the backtest's own date range
   (limited chart history, an older export) are counted as "outside backtest range" and
   are not phantoms.

   Amended 2026-11-12 after the whole-branch review, together with: date-only cells are
   read as midnight (daily charts); P&L parsing handles `-$40`, `(40)` and decimal commas;
   percent columns never stand in for the amount column; a file with no readable row is
   an error, not an empty comparison.
6. **Match.** Each alert attaches to the nearest slot within tolerance; otherwise it is a
   phantom. Then per slot:
   - 0 alerts → **ghost**
   - 1..rows alerts → **matched**
   - more than `rows` alerts → matched, with `alerts − rows` **duplicates**

   In "entries only" mode (for users whose alert fires only on entries), slots with no
   entry row are dropped before matching, and an alert within tolerance of a dropped slot
   is ignored instead of counted as a phantom.
7. **Report.**

## Metrics

- `matched`, `ghost`, `phantom`, `duplicates`, `outsideWindow`.
- `matchRate = matched / (matched + ghost + phantom)`.
- `ghostPnl`: sum of `Net P&L` of trades whose **entry** slot is a ghost, and its share of
  total in-window net profit. This is the headline number: profit the backtest shows from
  trades that never fired live. When in-window net profit is zero or negative, only the
  absolute amount is shown, with no percentage.
- `ghostExits`: count of trades whose exit slot is a ghost (count only).
- Median delay between slot time and its first alert, in seconds.

## Verdict

| Condition (first that applies) | Verdict |
|---|---|
| fewer than 10 slots in window | Not enough live history yet |
| ghost = 0 and phantom = 0 | Live matches backtest |
| matchRate ≥ 0.95 | Minor gap |
| matchRate ≥ 0.80 | Significant gap |
| otherwise | Severe gap |

Thresholds are constants at the top of `report.js`. They are a product decision, not
derived from data — see Open decisions.

## Cause mapping

If the Check tab editor holds a script, `ui.js` calls `runAllChecks(code)` and passes the
findings to `report.js`, which selects:

| Observation | Rule IDs surfaced |
|---|---|
| ghost > 0 or phantom > 0 | R1, R2, R4, R5, R6, R7 |
| duplicates > 0 | A2, A4 |

Each surfaced finding renders with its title and a "jump to line" button, which activates
the Check tab and then calls the existing `jumpToLine`.

If there is a gap and no listed rule fired, the report says so and lists non-code causes:
alert paused or expired during the window, alert created before strategy settings changed,
different symbol or timeframe, log truncated by the 100-trigger cap.

If the editor is empty, the section invites the user to paste the script.

## UI

- Tab button `#dockTabReality`, `data-tab="reality"`, label "Reality", placed after
  Performance. Panel `#panel-reality`, `data-panel="reality"`. The existing `activateTab`
  handles both with no changes.
- Panel layout, top to bottom: two drop zones with file pickers → mapping rows (only when
  needed) → alert picker → settings line (bar size, time offset, entries+exits / entries
  only) → verdict box → metric cards → cause list → event table → disclaimer.
- Event table: one row per slot and per phantom, columns time, kind, trade #, status,
  alerts, delay. Filter chips: all / ghost / phantom / duplicate.
- "Copy summary" button puts a plain-text summary on the clipboard.
- Waitlist line under the verdict: "TradingView deletes this log after 30 days. Want
  PineCheck to keep it?" linking to `GAP_WAITLIST_URL`. Hidden when the constant is empty.
- Styling uses existing tokens and component classes (`.glass`, `.stat-card`,
  `.verdict-box`, `.st-table`, `.btn`). No new colours.
- Reduced motion: new elements must be visible without animation.

## Honest limits (shown in the panel)

- A ghost means no alert was logged for that backtest signal. The log cannot show whether
  the alert was active at that moment.
- Only the last 30 days and the last 100 triggers per alert are available.
- Works for strategies only; indicators have no trade list.
- Files are read in the browser and never uploaded.
- Descriptive, not advice.

## Error handling

| Case | Behaviour |
|---|---|
| File is not parseable as CSV, or has no data rows | inline error under that drop zone; the other file is kept |
| Required column not found | mapping row for that file |
| A date cell cannot be parsed | row skipped; count shown as "n rows skipped" |
| No alert selected | Compare button disabled |
| Window contains no slots | message explaining the two files do not overlap in time, with both date ranges |
| More than 50,000 rows in a file | reject with a message |

## Testing

- `tests/gap.test.mjs`, run with `node --test tests/gap.test.mjs`, zero dependencies.
- Fixtures in `tests/fixtures/gap/`: synthetic CSV pairs built to the assumed formats,
  each with a hand-written expected result.
- Cases: clean match; ghosts; phantoms; duplicates; reversal slot; time offset of +3 h
  detected; ambiguous offset refused; `;` delimiter and BOM; missing column triggers
  mapping; fewer than 10 slots; files that do not overlap.
- Expected values are literals written by hand, never computed by the code under test.
- `node tests/regression.mjs` must still pass.
- Browser check: load both fixture files through the UI, confirm verdict and counts, no
  console errors.

## Open decisions for the owner

- **D1 — verdict thresholds** (10 slots, 0.95, 0.80). Initial values are a guess.
- **D2 — waitlist destination.** A form URL must be created and set in `GAP_WAITLIST_URL`;
  until then the line stays hidden.
- **D3 — tab label.** "Reality" proposed.
