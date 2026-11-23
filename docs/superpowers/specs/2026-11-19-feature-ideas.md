<!-- Generated 2026-11-19 by the pinecheck-feature-ideas workflow (3 ideators: trader, growth, engine; 2 judges; synthesis). Proposed, not approved. -->

# PineCheck feature roadmap (synthesis)

Method: each score is the average of the two judges. Rank = (user_value + fit_with_wedge) x feasibility. I dropped any idea whose averaged honesty_risk is below 6. Ten duplicates were merged into five items: Performance (7+15), local history (5+13), attribution (1+21), the result card's part (c) folded into item 1, and the R2/A2 strategy exemption folded into item 2. File and line references are the judges' verified ones; I did not re-read the code.

| Rank | Item | Score |
|---|---|---|
| 1 | Sample report first, splash fix | 148.5 |
| 2 | Symptom-directed, execution-model-aware causes | 135 |
| 3 | One drop zone, wrong-slot detection | 126 |
| 4 | Real trade list to Performance (merged) | 120 |
| 5 | Payload and direction audit | 112 |
| 5 | R9-R12 repaint rules (EN-3) | 112 |
| 7 | Re-anchor Pro, source-tagged waitlist | 108 |
| 8 | Share Reality snapshot link | 105 |
| 9 | Export reminder (.ics) plus 100-trigger note | 99 |
| 10 | Delay distribution | 91 |
| 11 | Trace mode | 90.8 |
| 12 | Diff impact in Library | 80 |
| 13 | Scope-aware R2/A2 (EN-1 overlap) | 78 |
| 14 | Local history merge (merged) | 73.5 |
| 15 | Multi-strategy account view | 58.5 |

## (1) Next stage

### 1. Sample report as the first screen, plus share-link fixes (S)
New visitors and `#sample` links land on the computed sample report under the banner "Sample data. Drop your own two files to replace it." The existing "(sample data)" status suffix stays. Links with `#code=`, `#sample` or `#gap` skip the splash; today that fixed overlay (z-index 200) covers every share recipient. Opening a `#code=` link also runs the check, which is part (c) of the rejected card idea. The 4-stop tour is optional polish. If a "Use the example script" button is added, its label must say the example script is unrelated to the sample files.
- **Touches:** `site/index.html` `initSplash` (~2199), `loadFromShareLinkIfPresent` (~2662), `.splash` (~101); `site/gap/ui.js` `loadSamples` (190), exported as `window.gapLoadSamples`; `pc.seenSample` in localStorage wrapped in try/catch.
- **Acceptance:**
  - Opening `index.html#sample` shows Severe gap, 76.9%, 2 ghosts and Ghost P&L 200.00 with no splash.
  - Opening `#code=` shows the findings without pressing Run, with no splash.
  - A regression anchor checks the banner text and that no copy claims the example script produced the sample.
  - At 375 px, nothing overlaps the drop zones.
- **Also fix now:** the stale "See the Coverage tab" empty state in `renderResults` (index.html ~2747).

### 2. Symptom-directed, execution-model-aware cause selection, existing rules only (S/M)
Under Likely causes, rules are grouped by the symptom the report actually saw: "Can explain your N ghosts", "...phantoms", "...duplicates", "...ghost exits". Each rule gets one "can explain" sentence. A new pure function `scriptModel(code)` reads `strategy()` args and returns `{isStrategy, everyTick, onFills, pooc, pyramiding}`. If the script is a strategy with `calc_on_every_tick=false` and `calc_on_order_fills=false`, R2, A2, A4 and R6 are listed as "not a cause for this script's entry signals". That claim must not extend to stop/limit exits or order-fill alerts, which can fire intrabar. If `strategy()` cannot be parsed, the current behaviour stays. The R7 "about one bar delay" line waits for O-2. Rows for R9-R12, A7 and T4 are added only when those rules exist.
- **Touches:** `site/gap/report.js` (`REPAINT_RULES`/`DUPLICATE_RULES` at 14-15 replaced by `SYMPTOM_RULES`; `selectCauses(report, findings, model)` at 140); `site/index.html` `scriptModel` beside `runAllChecks` (~1660), reusing `findCalls` (~1842); `site/gap/ui.js` `causesHtml` (232).
- **Acceptance:**
  - In `tests/gap.test.mjs`, a default strategy without `isconfirmed` does not list R2 under phantoms, and an indicator does.
  - An unparsable `strategy()` gives the same result as today.
  - The copy never says "caused".
  - The 14-finding anchor is unchanged.

### 3. One drop zone for both files, with wrong-slot detection and export guide (S)
Files can be dropped anywhere on `#panel-reality`, one or two at a time. Each file is classified from its headers and routed to its slot, with a note such as "This looked like a List of trades, so it went to the trades slot." A file that cannot be classified falls back to the zone it was dropped on, and manual mapping stays. A collapsible "How to export these files" block reuses the docs.html#reality text and links to it.
- **Touches:** a new `classifyCsv(headers)` in `site/gap/csv.js` using `resolveColumns` (70) with the exported `TRADE_ALIASES`/`ALERT_ALIASES`; `wireDrop` in `ui.js` (211-215), which today reads only `files[0]`; markup under `.gap-intro-row`.
- **Acceptance:**
  - Classification requires the fields that tell the files apart (tradeNo+type against name), because the alias tables overlap on date and time.
  - Both fixtures classify correctly.
  - A swapped drop lands in the right slots.
  - Unknown headers fall back to the drop zone.
  - The export copy is no more specific than docs.html.

### 4. Real trade list in Performance (merges ideas 7 and 15) (S/M)
A "Check this edge" button in Reality fills Performance from the uploaded List of trades. Two columns, "Backtest, all trades" and "Only signals that fired live", show win rate, average win and loss, expectancy, and the trade-order Monte Carlo. Trades are dropped by entry status only. The capital input is optional; without it, drawdown is shown as an amount in the file's currency instead of a percentage of the 100000 fallback. A chip names the P&L column used. This caveat sits inline in the UI: "Removing ghost trades does not reproduce what live did; phantom alerts have no P&L in the backtest."
- **Touches:** a new pure `tradeStats(trades, status)` in `report.js`, modelled on the ghostPnl loop (108-121); `window.__perfSource` set from `ui.js`; in `index.html`, `renderEdgeFlags`/robustBox (~2872-2908) read `__perfSource` before `__stGetLast`; `monteCarloDrawdown` (2856); the `#perfAutoChip` pattern (6409-6420).
- **Acceptance:**
  - On the sample, there are 6 trades and the live-only column drops trade 3 (+200).
  - The Monte Carlo stays locked under the existing 10-trade guard. That lock is the expected, tested result.
  - The caveat text is present in the DOM.

### 5. Payload and direction audit (M)
A Payload card reports how many messages are valid JSON, the keys found, wrong-side matches and ticker outliers. It covers selected alerts only; the sample has 12 Trend Rider messages, so a card reading "13" would be wrong. A new row status, `wrong-side`, marks a matched signal whose message action contradicts the trade side. The side comes from the trade Type string, which `parseTrades` throws away today. The action key and its buy/sell values are suggested from the data and confirmed by the user in a mapper. Reversal slots, where one alert carries both legs, need an explicit rule. A note says that saved reports already keep raw messages in localStorage (ui.js:395).
- **Touches:** `parse-trades.js` (24-26, keep the side); a new `site/gap/payload.js` with `auditPayloads`; `buildReport` row status; `timeline.js` `statusCounts` and `MARK_ORDER`; `ui.js` `renderMapping` (146) and the chips (278); a `PAYLOAD_RULES` list (A1, A3, A6) in `selectCauses`.
- **Acceptance:**
  - On the sample: 0 wrong side, and the count is 12.
  - A fixture with one flipped action gives exactly one `wrong-side` row.
  - Invalid JSON is flagged only for selected names.
  - The storage note is visible.

## (2) Later, client-side
- **R9-R12 repaint rules (EN-3, planned).** Start with R9, a higher-timeframe `request.security` without `[1]`, worded "if this timeframe is higher than the chart". It has to pass the EN-3 research gate, and every "44" string must be updated. R10 and R11 need the enclosing-block helper from the R2/A2 item.
- **Re-anchor Pro on Reality, with source-tagged waitlist prompts.** Blocked on O-1 (no waitlist URL yet), on owner decisions about the Labs gates, and on copy owned by the site-design session. The `src` tag carries only the surface name, never report data. The privacy page must mention it.
- **Share a Reality snapshot as a link.** `site/gap/share.js` with encode/decode. Redaction is on by default. A header says the report was computed in the sender's browser and not verified by PineCheck. There is an 8,000-character cap, and decode handles CompressionStream being async. docs.html#privacy must be updated.
- **Export reminder (.ics) and the 100-trigger truncation note.** Both are S-sized. The 30-day figure lives in one constant, and the copy says "around" and "probably". The truncation note uses the counts already in `state.names` and the `reportHtml` notes.
- **Delay distribution.** p50, p90 and max, with p99 hidden under about 50 alerts. The copy says it is TradingView's fire time. The price-drift half waits until messages carry a price; the sample's do not.
- **Trace mode.** Fix A1's false positive on any `{{` first (index.html ~1874). Verify Pine `str.format` brace escaping and the `time_close` semantics before shipping. Offer it as a separate alert, and recommend testing on a paper alert first.
- **Diff impact between Library versions.** Rerun `runAllChecks` and `computeScore` on both versions. A rule that only moved shows as "changed", not as resolved plus introduced. Needs `scriptModel` from Next stage item 2.
- **Scope-aware R2/A2, per call site, plus the S20/S24 resolution (EN-1 overlap).** Falls back to the current global behaviour when the enclosing scope cannot be found. The change to the 14 anchor must be deliberate.
- **Local history: merge exports, group reports, coverage-gap bar (merges ideas 5 and 13).** Merge both files, not alerts alone. Warn when bar size or time zone differ between saves. The copy says "this browser only" and never "archive". Script-version linkage is optional.

## (3) Needs server (stage 3)
- Accounts, billing, and the Free/Pro boundary.
- An email recorder that receives alerts, audits each payload as it arrives (extends item 5) and fills coverage gaps automatically.
- History beyond 30 days on every device, drift notifications, and attribution or delay trends over the archived history.
- Short hosted share links (`/r/abc`) and snapshots that do not expire with the URL.
- The multi-strategy account view. It could be built client-side, but at 58.5 it ranks too low to build before billing, where it becomes the natural Pro boundary.

## (4) Rejected
- **Per-row "Why" attribution** (honesty 5). The tags are tuned on one synthetic fixture, and the intrabar tag would mislabel default strategies. Its "silent stretch" case does not hold cleanly on the sample. Revisit after RG-6, O-2 and Next stage item 2. The truncation part lives on in the reminder item.
- **Per-ghost condition-path attribution** (honesty 4). A name-based dataflow made to look like a causal chain, built on helpers that do not exist yet and blocked on RG-6. The per-signal Ghost P&L split could return later as part of attribution.
- **Alert template linter** (honesty 5). The placeholder table is unverified, and the claim that `{{timenow}}` makes Reality's delays precise is false today.
- **Result card and self-checked badge** (honesty 3). A "0 errors" badge reads as an endorsement and proves nothing. Its auto-run part moved to item 1.
- **Leak-free Tester rerun** (honesty 3.5). Headline numbers on synthetic prices overclaim, and R9's repaint cannot be measured on historical data.
- **A7/A8/T4 strategy alert-sync rules** (honesty 5.5). They rest on unverified alert-dialog option names and plan facts. Feed them into EN-3 research instead.
- **Symptom lines and the wider patch list on findings** (honesty 5.5). The R2 symptom line is false for default strategies, and the A4 and R7 patches change trading behaviour, so they are not safe. EN-2 goes ahead with its S1-style safe list.

