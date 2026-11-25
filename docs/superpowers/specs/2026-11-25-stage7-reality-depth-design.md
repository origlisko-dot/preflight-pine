# Stage 7: Reality depth (spec and task list)

Branch `feature/stage7-reality-depth`, off `main` at `b0315ea`. Ideas source:
`docs/superpowers/specs/2026-11-19-feature-ideas.md`, section "(2) Later, client-side". The four
items were chosen with the owner on 2026-11-25 ("Plan stage 7"). Each was researched against
TradingView's own pages and the code before this spec was written (4 parallel researchers).

## Goal

Make the Reality report more complete and more shareable without a server:

1. **Delay distribution:** how fast alerts fired, not only the median.
2. **Export reminder and the 100-trigger note:** tell the user when to export again, and say when
   TradingView has already cut a log. Fix the live window when a cut alert is compared with others.
3. **R9:** a new repaint rule for `request.security` on another timeframe without `[1]`.
4. **Share a snapshot:** a read-only report in a link, redacted by default, never sent to a server.

## Constraints (unchanged from stage 6)

- Everything runs in the browser. No file, report or script leaves it, except a snapshot link the
  user copies on purpose, and that link travels only after the `#`.
- English-only UI. Every claim on screen is literally true. Copy never says "caused"; never
  "PDF report", "PDF export" or "Upgrade to Pro". "Around" and "probably" mark only what PineCheck
  infers, never what TradingView states plainly.
- Test first: a failing unit test or regression anchor, then code, then
  `node --test tests/gap.test.mjs` and `node tests/regression.mjs`, then a commit.
- No push or merge without the owner's approval each time.

## Verified facts this spec relies on

| # | Fact | Source |
|---|---|---|
| F-1 | TradingView deletes a trigger from the alert Log when it is older than 30 days, or when the same alert has more than 100 triggers (the newest 100 are kept). The cleanup runs once a day at 21:00 UTC. The page does not define "the same alert". | tradingview.com/support/solutions/43000766116 |
| F-2 | The Alerts log CSV is in UTC. Each row is the exact trigger time; for a strategy alert that is the order execution time. | support 43000691967, 43000771511 |
| F-3 | For historical orders the Strategy Tester lists the open time of the bar the order filled on. | support 43000771511 |
| F-4 | On realtime bars `request.security` on a higher timeframe returns the developing (unconfirmed) bar; on history it returns confirmed values only. The non-repainting pattern is `expr[1]` with `lookahead = barmerge.lookahead_on`. `gaps_on` returns `na` until a bar is confirmed. | pine-script-docs/concepts/repainting, /concepts/other-timeframes-and-data |
| F-5 | `CompressionStream('deflate-raw')` exists in Chrome 103+, Firefox 113+, Safari 16.4+, and in Node 24. Chrome 80-102 has the API but throws on `deflate-raw`. | MDN browser-compat-data |
| F-6 | Browsers never send the URL fragment (after `#`) to a server, and the Referer header never contains it. | MDN Fragment, Referer |
| F-7 | RFC 5545: VCALENDAR needs PRODID and VERSION; VEVENT needs UID, DTSTAMP (UTC) and DTSTART; lines fold at 75 octets with CRLF + space; TEXT escapes `\`, `;`, `,` and newline. | rfc-editor.org/rfc/rfc5545 |

Not verified (no real export yet, O-2): whether the List of trades CSV carries seconds; which bar's
time a `process_orders_on_close` fill shows; how calendar apps treat an imported alarm. The design
makes no claim that depends on them.

## Rulings

| # | Ruling | Why | Cost if wrong |
|---|---|---|---|
| R7-1 | Delay percentiles are nearest-rank, not interpolated. p90 shows from 10 matched signals, p99 from 100. | Only nearest-rank keeps "9 in 10 within X" literally true; below those counts the figure equals the slowest delay. | p99 rarely shows (one alert keeps at most 100 triggers). |
| R7-2 | A delay keeps its sign. Negative delays are counted and named, never folded into absolute values. | A negative delay is a real observation (an intrabar live fill). | None seen. |
| R7-3 | Triggers are grouped per alert as (name, ticker) when the log has a Ticker column, else per name. A group is "capped" when its count in the file is >= 100 (not ===). | Cleanup runs once a day, so a log can briefly hold more than 100; one name often covers several tickers. | Two alerts sharing a name and a ticker can trip it; the copy says "probably". |
| R7-4 | When at least one selected group is capped and the selection also has alerts older than that group's first kept trigger, the live window starts at the latest first-kept trigger of the capped groups. Selected alerts before it are not compared and are counted in a note. With a single group nothing changes. | Measured: on the sample with 3 Trend Rider rows removed and both names selected, the old window gives ghost 4 and phantom 2, the moved one ghost 2 and phantom 1. | Reports that include a capped group change figures on reopen (they are re-run, never stored). |
| R7-5 | The reminder deadline is the earlier of two instants. Retention: the first 21:00 UTC strictly after newest trigger + 30 days (stated plainly). Cap: for the busiest selected group with n >= 10 triggers over >= 1 day, its last trigger + 100 / rate, rate = (n − 1) / (last − first) (worded "around" and "probably"). The event falls on the UTC date 3 days before the deadline's UTC date, all day. | TradingView's cleanup runs at 21:00 UTC; the rate date protects fast alerts. | A bursty file gives a noisy estimate; the copy hedges it. |
| R7-6 | The `.ics` file holds no alert names, tickers, counts, messages or times of day: dates (YYYY-MM-DD) and generic text only; the only time is DTSTAMP. The fallback UID is random + `@pinecheck`. No reminder on the sample report. | A calendar app may sync the file to a server. | None. |
| R7-7 | The fourth non-code cause ("The log was truncated…") is removed. | With R7-3/R7-4 the window starts at the oldest kept trigger of every capped alert, so truncation cannot produce a ghost. "Paused or expired" stays as the first cause. | Without a Ticker column, two same-named alerts on different symbols can still hide a cut; rare, and the truncation note still shows for the capped name. |
| R7-8 | R9 is a **warning** (−8, like R2/R5/R7). Every R9 finding is conditional: "if this timeframe is higher than the chart". | Static code cannot know the chart timeframe; the live/history mismatch is real when it applies. | Noise on lower literal timeframes (e.g. "5" on a 15-minute chart). |
| R7-9 | R9 fires when lookahead is off, gaps is not `gaps_on`, the expression is not offset, and the timeframe is not the chart's. Arguments are read by name or by position (symbol, timeframe, expression, gaps, lookahead): a positional 5th argument is lookahead, a positional 4th is gaps. Lookahead off = absent or literal `barmerge.lookahead_off`; any `barmerge.lookahead_on` token anywhere in the args means no R9 (R1's case or the safe pattern). A variable lookahead or gaps is skipped. "Offset" is defined in section 3. Timeframe kinds and skips are in the table in section 3. `expr[1]` without `lookahead_on` is left out. | Never make a false claim; the `[1]`-without-lookahead effect is not documented. | Some real cases are missed. |
| R7-10 | R9 goes under ghost and phantom, right after R1. It is not bar-close exempt. In the Reality report the bar size is known: an R9 finding whose timeframe is known (`tfSec`) and is not above the report's bar size is left out of the causes. | At a chart bar's close the higher-timeframe bar is usually still developing; a call on the chart's own or a lower timeframe cannot explain the gap. | None seen. |
| R7-11 | The rule count goes from 44 to 45 everywhere it is a count (about 55 strings across six HTML files, CHECKPOINT, PROJECT_REFERENCE). The marketing pages and docs are edited in this stage: the design session's branch is merged and idle. A regression anchor treats any "44 rules/checks" left on a page as stale. | One commit keeps the engine, the docs card (forced by regression [4]) and the copy in step. | A missed mock denominator; the anchor catches the text cases. |
| R7-12 | Repaint wording says a backtest "can differ from live", not that it "looks better": the Edge red-flags line, docs `#rules` intro ("R1–R9: why a backtest can differ from live: lookahead, missing isconfirmed, pivot lag, synthetic bars, varip state, higher-timeframe values") and docs line 476 ("the most common way a backtest differs from live"). When every repaint finding is R9 the Edge flag is `warn`, not `err`, and adds "if a request.security timeframe is higher than the chart". | For R9 (and R3, R8) history is not flattered, only different. | None. |
| R7-13 | Snapshot redaction: three boxes, all ticked by default: hide alert names, hide P&L amounts, hide dates and times. Redaction is applied when the link is built (`snapshotData`), never only in the renderer. Never in a link: files, alert messages, the Ticker column, script, direction mapping, per-trade P&L, Performance figures. Trade numbers are always kept. | Safe by default; trade numbers are row indices in the sender's own list. | With dates hidden, the time between events, the bar size and the trade numbers stay, so weekends, session hours and, for someone who has the script and the chart, the real dates can often be worked out. The sender panel and the privacy docs say so. |
| R7-14 | The recipient recomputes matched, ghost, phantom, wrong side, match rate, the delay distribution, ghost exits and the verdict from the rows. Only duplicates, outside-window, ignored, before-window counts and Ghost P&L travel as numbers, each with bounds. | A link cannot claim a verdict its own rows contradict. | Old links get new verdict labels if thresholds change. |
| R7-15 | Link format `#snap=` + `z` (deflate-raw) or `j` (plain JSON fallback) + base64url, with `v:1` inside. The whole link is capped at 8,000 characters, the inflated payload at 200,000 bytes (streamed, cancelled at the cap), rows at 2,000. Decoding validates a closed schema and fails closed. | A link is attacker-controlled input (zip bomb measured at > 5 MB from 6,938 chars). | A long report cannot be shared; the sender is told to print instead. |
| R7-16 | A snapshot renders into its own `#gapSnap` container. It never touches `#gapOut`, the loaded files or `pc.seenSample`, skips the splash, and never changes the sender's URL. Every snapshot open, Close, file drop, sample load and hash change to anything else increments a token and cancels the pending decode's reader; a decode renders only while its token is current and `location.hash` still equals the text it decoded. | The sender's live report must survive; a first-time recipient must not get the sample; a late decode must not cover the user's own work. | None. |
| R7-17 | Every value from a row is escaped or forced through `Number()` in `reportHtml`, `timelineHtml` and the snapshot view: `kind` and `status` escaped, every count and every trade number mapped with `Number` before `join`. Statuses, kinds and verdicts are lookups in closed tables checked with `Object.hasOwn`. This hardening ships before the share link. | Today `r.kind`, `r.status`, `r.alerts` and `r.tradeNos` reach markup unescaped; safe only while buildReport makes them. `escapeHtml` does not escape `'`, so every attribute stays double-quoted. | None. |
| R7-18 | A snapshot link carries no "sample" flag. A snapshot made from the sample looks like any other snapshot. | A link-controlled flag would let a forged link claim PineCheck's own sample data; the banner already says the numbers are the sender's claim. | The recipient of a real sample snapshot is not told it is the sample. |

## 1. Delay distribution

`site/gap/report.js`:

```js
export const DELAY_P90_MIN = 10;
export const DELAY_P99_MIN = 100;
export function nearestRank(sorted, pct)          // sorted[Math.ceil(pct * n / 100) - 1]
export function delayStats(delays)                // null | { count, p50, p90, p99, max, min, early }
export function fmtDelay(sec)                     // see below
export function delaySub(stats)
export function delayNotes(stats)                 // [] | [DELAY_DEF, early sentence?, DELAY_BAR_OPEN_NOTE?]
export const DELAY_DEF, DELAY_BAR_OPEN_NOTE
```

- `delayStats`: finite delays only, sorted numerically (signs kept); `null` when none. `p50` is the classic median (mean of the middle two), so `medianDelaySec` is unchanged; `p90` from 10 signals, `p99` from 100 (nearest-rank); `max`, `min`, `early` = count below 0. `buildReport` adds `delay: delayStats(delays)`; the delay loop (one delay per matched slot, from its earliest alert) is not touched.
- `fmtDelay(sec)`: `null` → `—`. The sign is U+2212. Under 60 s: `N s` (one decimal when fractional). Under 3600 s: `M min`, plus ` S s` when S > 0 (S rounded to 0.1). Otherwise `H h`, plus ` M min` when M > 0. Examples: 0 → `0 s`, 2.5 → `2.5 s`, 60 → `1 min`, 61 → `1 min 1 s`, 125 → `2 min 5 s`, 3600 → `1 h`, 5400 → `1 h 30 min`, 86400 → `24 h`, −3 → `−3 s`. A positive value never gets a `+`.
- `delaySub(stats)`: `''` for null or count 1. When `early === 0`: count 2–9 → `slowest Y`; 10–99 → `9 in 10 within X · slowest Y`; >= 100 → `9 in 10 within X · 99 in 100 within Z · slowest Y`. When `early > 0` the values are signed, with `+` before a positive one, and the words change: `9 in 10 no later than +X`, `99 in 100 no later than +Z`, `latest +Y` (negative values print `−…`).
- Card "Median delay": value `fmtDelay(p50)`, sub `delaySub(stats)`.
- `delayNotes` under the cards (`.gap-delay-note`):
  - `DELAY_DEF` = "Delay runs from each matched signal's time in the List of trades to TradingView's fire time for its first alert in the Alerts log. Time a webhook or broker took after that is in neither file."
  - when `early > 0`: "N matched signal(s) fired before its/their listed trade time (earliest −X). This can happen when a strategy calculates on every tick live: it can fill inside the signal bar, while the backtest fills at the next bar's open."
  - when `max >= 60`: `DELAY_BAR_OPEN_NOTE` = "A delay of a minute or more is not always lag. For a backtest trade TradingView lists the open time of the bar it filled on, so a stop or limit order that filled later in that bar adds that time to the delay."
- Table Delay column uses `fmtDelay`; `secs()` is removed.
- `summaryText`, right after "Match rate": omitted when `delay` is null; otherwise `Delay to TradingView fire time: median A` followed by the sub's parts joined by `, ` (e.g. `…median 2 s, 9 in 10 within 3 s, slowest 3 s`), plus `, N before the listed trade time` when early.
- No UI string says "latency" or "caused".

Acceptance: the sample gives `{ count: 10, p50: 2, p90: 3, p99: null, max: 3, min: 2, early: 0 }` and the sub `9 in 10 within 3 s · slowest 3 s`; entries-only gives count 5 and `slowest 3 s`; delays 1..12 give p90 11; 100 hourly matches with delays 1..100 give p50 50.5, p90 90, p99 99; delays `[−40, −5, 2, 3, 75]` give early 2, min −40, max 75, all three notes and the sub `latest +1 min 15 s`; all-negative delays `[−9, −5, −3]` give `latest −3 s`; no match gives `delay` null, card `—`, no note and no summary line.

## 2. Export reminder and the 100-trigger note

New pure `site/gap/limits.js`:

```js
export const LOG_RETENTION_DAYS = 30;
export const TRIGGERS_PER_ALERT = 100;
export const CLEANUP_HOUR_UTC = 21;
export function liveWindow(selectedAlerts, alertsAll, cap = TRIGGERS_PER_ALERT)
  // null | { windowStart, windowEnd, compared, alertsBeforeWindow, capped: [{ name, ticker, count, first }] }
export function truncationNotes(capped, windowStart, cap = TRIGGERS_PER_ALERT)   // plain strings
```

- `selectedAlerts` is the array of alerts of the selected names, sorted by time; `alertsAll` is every alert. Groups are (name, ticker) when any selected alert has a ticker, else name (R7-3). `capped` lists groups with count >= cap, sorted by name then ticker; `ticker` is `''` without a Ticker column. `windowStart = max(selectedAlerts[0].t, …capped first)`; `windowEnd` = last time of `alertsAll` (unchanged). `compared` = selected alerts with `t >= windowStart`; `alertsBeforeWindow` = the rest.
- `truncationNotes`: per capped group, "NAME (TICKER) has N triggers in this file. TradingView keeps 100 per alert (it deletes the rest once a day), so older triggers of this alert were probably deleted." (` (TICKER)` only with a ticker). Then one window sentence: "The live window starts at its oldest kept trigger, YYYY-MM-DD HH:MM:SS UTC." or, for several, "The live window starts at YYYY-MM-DD HH:MM:SS UTC, the latest of their oldest kept triggers."

New pure `site/gap/reminder.js`:

```js
export const REMINDER_LEAD_DAYS = 3;
export const RATE_MIN_TRIGGERS = 10;
export const ICS_SUMMARY = 'Export the TradingView alerts log again';
export function reminderPlan(selectedAlerts, windowEnd, nowSec)
  // { deadline, deadlineDay, remindOn, reason: 'retention'|'cap', capName, capDays, status: 'ok'|'soon'|'past', daysLeft }
export function reminderCopy(plan, windowEnd, nowSec)          // { text, button, sub }
export function icsDescription(plan)                            // dates only
export function icsEscape(s), icsFold(line), buildIcs({ uid, nowSec, date, summary, description })
```

- `reminderPlan` (R7-5): retention = the first 21:00 UTC strictly after `windowEnd + 30·86400`. Cap: the busiest group (most triggers; ties in alertNames order) with n >= 10 and last − first >= 86400: rate = (n − 1) / (last − first), capSec = 100 / rate, cap = last + capSec. `deadline` = the earlier; `reason` = `cap` when the cap instant is earlier. `deadlineDay` = UTC date of `deadline`; `remindOn` = `deadlineDay` − 3 days; `capName` = the group's name (`null` for retention); `capDays = Math.max(1, Math.round(capSec / 86400))`. `status` = `past` when `nowSec >= deadline`, else `soon` when `nowSec >=` 00:00 UTC of `remindOn`, else `ok`. `daysLeft = Math.floor((deadline − nowSec) / 86400)`.
- `reminderCopy` (all numbers from the constants; `1 day` / `N days`; `soon` says `today` when `daysLeft` is 0):
  - ok/soon, retention: "Export the alerts log again before 21:00 UTC on YYYY-MM-DD to keep the triggers logged after this file's newest one, YYYY-MM-DD HH:MM:SS UTC. TradingView deletes triggers older than 30 days, in a cleanup that runs daily at 21:00 UTC. An alert that logs more than 100 triggers before then loses its oldest ones sooner."
  - ok/soon, cap: "Export the alerts log again by around YYYY-MM-DD (UTC). At the rate in this file, NAME probably logs 100 more triggers in around N days, and TradingView keeps only the last 100 per alert."
  - soon appends " That is N days from now." (or " That is today.").
  - past, retention: "Triggers logged before YYYY-MM-DD HH:MM UTC are already deleted by TradingView. Export the log now to keep the rest." (the date is now − 30 days, at the last 21:00 UTC cleanup).
  - past, cap: "At the rate in this file, NAME has probably logged more than 100 triggers since YYYY-MM-DD HH:MM:SS UTC, so the oldest of them are probably deleted already. Export the log now to keep the rest."
  - `button` only for `ok`; `sub` (ok only): "Downloads a calendar file for YYYY-MM-DD, 3 days before. It is made in this browser; nothing is uploaded."
- `icsDescription(plan)`: dates only, never a time of day or a name. Retention: "TradingView deletes alert triggers older than 30 days. Export the alerts log by DEADLINE-DAY (UTC) to keep your newest triggers.\nThen drop the new file and a fresh List of trades on PineCheck's Reality tab." Cap: "At the rate in your last export, one of your alerts probably logs 100 more triggers by around DEADLINE-DAY (UTC), and TradingView keeps only the last 100 per alert. Export the alerts log before then.\nThen drop the new file and a fresh List of trades on PineCheck's Reality tab."
- `buildIcs`: `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID:-//PineCheck//Export reminder//EN`, one VEVENT with `UID`, `DTSTAMP` (UTC, `…Z`), `DTSTART;VALUE=DATE:`, `DTEND;VALUE=DATE:` (next day, computed in UTC), `SUMMARY`, `DESCRIPTION`, `TRANSP:TRANSPARENT`, and one VALARM with `ACTION:DISPLAY`, `TRIGGER:PT9H` and `DESCRIPTION:` + ICS_SUMMARY. CRLF line ends, a trailing CRLF, every line folded at 75 octets without splitting a code point, TEXT escaped (`\`, `;`, `,`, newline; never `:`). No DURATION.
- `ui.js`: `getMatchInputs` keeps `alerts` = all selected alerts (the payload audit, the suggestion and Check direction keep using `inp.alerts`) and adds `compared`, `windowStart`/`windowEnd` from `liveWindow`, `capped` and `alertsBeforeWindow`. `compare()` passes `inp.compared` to `matchSlots` and `buildReport`, and stores `lastMeta.capped`, `lastMeta.alertsBeforeWindow` and `lastMeta.reminder` (`null` on the sample). The notes block shows `truncationNotes` and "N alert(s) fall(s) before the live window and was/were not compared." The `#gapReminder` block sits after the notes, is hidden in print, and holds the copy, the `#gapIcsBtn` button "Add reminder to calendar (.ics)" with its sub, and `#gapIcsNote` (`role="status"`). The button builds a `text/calendar;charset=utf-8` Blob in the browser and downloads `pinecheck-export-reminder-YYYY-MM-DD.ics`; the note then says "Calendar file ready: FILE. Open it to add the event." or "This browser could not make the file." UID: `crypto.randomUUID()` when present, else random hex, + `@pinecheck`.
- The waitlist line becomes "TradingView deletes alert triggers older than 30 days. Want PineCheck to keep them?" (from the constant).
- `summaryText` reads `meta.capped` and adds "Probably truncated by TradingView's 100-trigger limit: NAMES" when not empty.
- Non-code causes lose the truncation line (R7-7).
- A regression anchor checks that index.html and docs.html still say "Only the last 30 days and the last 100 triggers per alert are available." built from the constants.

New fixture `tests/fixtures/gap/alerts-truncated.csv` = alerts-sample.csv without its first three Trend Rider rows (07:00:02, 10:00:03, 12:00:02).

Acceptance: the sample (Trend Rider only) gives window 1791183602–1791316800, nothing capped, no truncation note and no reminder block. The truncated fixture with both names selected and `liveWindow(…, 9)` gives windowStart 1791208802 (2026-10-05 14:00:02 UTC), `alertsBeforeWindow` 1, `capped` `[{ name: 'Trend Rider', ticker: 'BTCUSDT', count: 9, first: 1791208802 }]`, and then matched 7, ghost 2, phantom 1 (the old window gives ghost 4, phantom 2). A single selected group is never moved. The sample plan at now = 2026-10-07T00:00Z is reason `cap`, deadline 2026-10-20 00:10:56 UTC, deadlineDay `2026-10-20`, remindOn `2026-10-17`, capDays 13, status `ok`; with only two triggers it is reason `retention`, deadline 2026-11-05 21:00 UTC. `buildIcs`: lines ≤ 75 bytes, CRLF only, the required properties present, no DURATION, and no `Trend Rider`, `BTCUSDT`, lowercase `action` or `HH:MM:SS` outside DTSTAMP.

## 3. R9: higher-timeframe `request.security` without `[1]`

`site/index.html`, after `findCalls`: `findMatchingBracket(text, openIdx)`, `splitCallArgs(call)` → `[{ name, value, original }]` (top-level commas; an argument is dropped only when its original text is blank, since a masked string is spaces), `isOffsetExpr(maskedExpr)`, `topLevelOnceAssigned(maskedLines, rawLines)` → `Map(name → { value, original })` (column-0 declarations, optional `var|varip|const|simple|series` and `string`; names declared twice or reassigned with `:=` anywhere are removed), `tfSeconds(tf)` → seconds or `null`, `securityTimeframeRisk(call, declared)` → `null | { kind, tf, tfSec }`, `r9Detail(risk)`. In `runAllChecks`, after R1: `add(line, 'warning', 'repaint', 'R9', title, detail, fix)`, and the finding carries `tfSec`.

Offset: `isOffsetExpr` is true when the trimmed expression ends in a literal `[n]` (n >= 1) applied to an identifier, a `)` or a `]`, or when it contains at least one literal `[n>=1]` and none of the built-in series `open high low close volume hl2 hlc3 ohlc4 hlcc4 time` appears without its own literal `[n>=1]`. A tuple `[a, b]` is offset when every element is. `close[len]` is not offset.

| Timeframe argument | Kind | WHICH in the detail | R9 |
|---|---|---|---|
| string literal, e.g. `"D"` | literal | `timeframe "D"` | fires |
| top-level once-assigned variable whose value is a string literal | literal | `timeframe "W"` | fires |
| `input.timeframe("240", …)` inline or through such a variable | input | `the timeframe from an input (default "240")` | fires |
| `input.timeframe("")` | input | `the timeframe from an input (its default is the chart's own)` | fires |
| any other expression with no chart-timeframe token (e.g. `timeframe.isintraday ? "D" : "W"`) | variable | `a timeframe set in the code` | fires |
| `""`, `timeframe.period`, `timeframe.main_period`, or an expression containing one of them | — | — | skipped |
| an identifier that is not a top-level once-assigned variable (a parameter, reassigned with `:=`, declared twice) | — | — | skipped |

`tfSeconds`: `"S"`/`"NS"` seconds, plain digits minutes, `"D"`/`"ND"`, `"W"`/`"NW"`, `"M"`/`"NM"` (a month counts as 28 days, the shortest); `tfSec` is set for literal and input kinds, `null` for variable.

- Title: "request.security without [1]: repaints if this timeframe is higher than the chart".
- Detail: "This call reads WHICH with lookahead off, and its expression is not offset by [1]. If this timeframe is higher than the chart, then on live bars the call returns the developing value of the current higher-timeframe bar, which can change on every tick, while on historical bars it takes a new value only when a higher-timeframe bar closes. Live signals can then differ from the backtest, and the values change again when the script reloads. To read only closed higher-timeframe bars, offset the expression by [1] and set lookahead = barmerge.lookahead_on; the value is then up to one higher-timeframe bar late and does not change."
- Fix: `request.security(syminfo.tickerid, "1D", close[1], lookahead = barmerge.lookahead_on)`.
- `report.js`: ghost `['R1','R9','R2','R4','R5','R6','R7']`, phantom `['R1','R9','R2','R4','R5','R6','A2','A4']`. `CAN_EXPLAIN.ghost.R9` = "If this timeframe is higher than the chart, request.security returns the developing higher-timeframe bar on live bars and only closed bars in history. A backtest signal built on a closed value may not form live." `CAN_EXPLAIN.phantom.R9` = "If this timeframe is higher than the chart, request.security returns the developing higher-timeframe bar on live bars and only closed bars in history. Live, the script can signal on a value the backtest never saw." Not in `BAR_CLOSE_EXEMPT`. `selectCauses(report, findings, model, barSec = null)` leaves out an R9 finding with `tfSec !== null && barSec && tfSec <= barSec`; `causesHtml` passes `state.barSec`.
- Count sweep 44 → 45 (R7-11): docs card R = 9 with the R7-12 text, a new docs rule row for R9, "(R1–R9)", every count string on index/docs/home/pricing/login/demo (including Hebrew `L()`/`data-en` pairs and the index.html translation key that pairs with them), mock denominators `/45` (demo.html gauge maths 33/45), CHECKPOINT, PROJECT_REFERENCE. Regression [1] expects 45 IDs; [3] gains a second pattern on every page, `/\b44(?:\s+|-)(?:static\s+(?:code\s+)?|deterministic\s+(?:static\s+)?|known\s+)?(?:rules?|checks?)\b|\/44\b|>44<|\b44\s+(?:הבדיקות|הכללים|בדיקות|בעיות)/gi`, where any match fails; [4] the docs R card equals the engine's R count, and the count of docs rule rows equals the rule count.
- Edge red-flags wording and docs lines (R7-12).

Acceptance: the buggy example still gives 14 findings (7/3/4), exactly one R1 and no R9. Positives, one R9 on the call's line: `"D"` literal; `lookahead = barmerge.lookahead_off`; positional `barmerge.gaps_off`; `close[1] + close`; `[high[1], low]`; named `symbol=/timeframe="D"/expression=close`; multiline; inline and variable `input.timeframe("240")`; `input.timeframe("")`; the ternary; `string tf = "W"` (detail says `timeframe "W"`). Negatives, no R9: `close[1]`; `ta.sma(close, 5)[1]`; `ta.sma(close[1], 5)`; `close[1] * 2`; `close[1] - close[2]`; `[high[1], low[1]]`; `lookahead = barmerge.lookahead_on` (one R1); positional `barmerge.gaps_off, barmerge.lookahead_on`; `lookahead = la`; `gaps = barmerge.gaps_on`; `""`; `timeframe.period`; `timeframe.main_period`; `tf` reassigned with `:=`; `request.security_lower_tf(…, "1", close)`; the call in a comment; the clean example. Reality: an R9 with `"60"` on a 3600 s report is not listed under ghosts; one with `"D"` is.

## 4. Share a snapshot as a link

First (R7-17): split `reportHtml` into `verdictHtml(report)`, `cardsHtml(report, meta)`, `notesHtml(report, meta)` and `tableHtml(report, fmtCell, timeHead)`, and give `timelineHtml(report, fmtMark)` a formatter that returns the whole label, zone included. The live report passes `fmtCell = fmtUtc`, `timeHead = 'Time (UTC)'` and `fmtMark = t => fmtUtc(t).slice(0, 16) + ' UTC'`, so its output is unchanged except for escaping. A dates-hidden snapshot passes `t => fmtElapsed(t)`, `'Time since first event'` and the same elapsed formatter (no "UTC" anywhere).

New pure `site/gap/share.js` (no DOM, no `window`, no network, no `Buffer`): `SNAP_PREFIX = 'snap='`, `SNAP_MAX_CHARS = 8000`, `SNAP_MAX_INFLATED = 200000`, `SNAP_MAX_ROWS = 2000`, `REDACT_DEFAULT = { names: true, pnl: true, time: true }`, `snapshotData(report, meta, redact)`, `encodeSnapshot(report, meta, { redact, baseUrl, compress = true, env = globalThis })`, `decodeSnapshot(text, env = globalThis)` → `{ ok: true, report, meta } | { ok: false, reason: 'too-long'|'too-large'|'damaged'|'unsupported'|'newer' }`, `validateSnapshot(d)` → `'ok'|'newer'|null`, `snapshotReport(d)`, `fmtElapsed(sec)` (`+0d 00:00:00`, `+1d 11:00:00`). `verdictOf` and `median` are exported from report.js.

Wire shape v1, exact keys: `{ v, red: { names, pnl, time }, names, capped, barSec, offsetSec, t0, ws, we, entriesOnly, dir, dup, out, ign, aOut, before, hasPnl, pnl, share, rows: [[dt, kind, tradeNos, status, alerts, delay]] }`; kind `n` entry, `x` exit, `b` entry+exit, `a` alert; status `m` matched, `d` duplicate, `w` wrong side, `g` ghost, `p` phantom.

- Built in `snapshotData`, never only at render time. `base` = min(windowStart, first row time). `ws`, `we` and each row's `dt` are seconds after `base`. Dates shown: `t0 = base` (absolute UTC seconds), `offsetSec` the real offset. Dates hidden: `t0 = 0`, `offsetSec = 0`.
- Names shown: `names` and `capped` hold the names as written. Names hidden: `names` holds N empty strings (N = selected names) and `capped` holds one empty string per capped group.
- `dir` = `report.wrongSide !== null` (a mapping was applied and judged at least one signal). `entriesOnly` comes from `meta.entriesOnly`, which `compare()` sets. `hasPnl = report.ghostPnl !== null`; `pnl = red.pnl ? null : report.ghostPnl`; `share = report.ghostPnlShare`. `before = meta.alertsBeforeWindow`.
- `encodeSnapshot` takes `baseUrl = location.origin + location.pathname` from ui.js and throws when it contains `#` or `?`. It validates its own output and fails with reason `names` when names are shown and a name breaks the name rule, `too-long` when the full link exceeds 8,000 characters (with `compressed: false` when deflate was unavailable), `invalid` otherwise.

Validation (`validateSnapshot`, every failure is `damaged` unless noted):

- `d` is a plain object; `Number.isInteger(d.v) && d.v > 1` → `newer`; otherwise `d.v === 1`. Key sets compared with `Object.keys()` and `Object.hasOwn`, never `in`; the decoded object is never copied with `Object.assign` or `for…in`. Code tables are checked with `Object.hasOwn` (so `constructor`, `toString`, `__proto__` fail).
- `red` has exactly `names`, `pnl`, `time`, all booleans. `entriesOnly`, `dir`, `hasPnl` are booleans.
- `names`: 1–50 strings; when `red.names` every one is `''`; otherwise each 1–100 characters with no control, zero-width or bidi character (`[\u0000-\u001f\u007f-\u009f​-‏ -‮⁦-⁩﻿]`). `capped`: 0–50 strings under the same rule.
- `barSec` is in `TIMEFRAMES`. When `red.time`: `t0 === 0` and `offsetSec === 0`. Otherwise `t0` is an integer in 946684800..4102444800 and `offsetSec` an integer in −43200..50400 with `% 1800 === 0`.
- Every number is `Number.isSafeInteger` except `pnl` and `share`. `ws` in 0..400 days; `we` in `ws`..400 days. `dup`, `out`, `ign`, `aOut`, `before` in 0..50,000.
- `!hasPnl` → `pnl === null && share === null`. `red.pnl` → `pnl === null`. `pnl` null or finite with |pnl| ≤ 1e12; `share` null or finite with |share| ≤ 1e6. No ghost rows → `pnl` and `share` are null or 0.
- `rows`: 1..2,000 arrays of exactly 6. `dt` non-decreasing in 0..400 days; min(first `dt`, `ws`) is 0. Slot rows (`n`/`x`/`b`) have 1–100 `tradeNos`, each a positive safe integer, strictly ascending; `a` rows have `tradeNos` `[]`. `a` iff `p`. `m`/`d`/`w`: `alerts` 1..1,000 and an integer `delay` with |delay| ≤ max(60, barSec); `d`: `alerts` >= 2. `g`: `alerts` 0, `delay` null. `p`: `alerts` 1, `delay` null. `w` only when `dir`. count(`d` rows) ≤ `dup` ≤ sum(`alerts` − 1) over `m`/`d`/`w` rows.
- `decodeSnapshot` order: a string, one leading `#` stripped; length > 8,000 → `too-long`; must match `/^snap=[zj][A-Za-z0-9_-]+$/` and the payload length `% 4 !== 1` (else `damaged`); `-`/`_` mapped to `+`/`/`, padded, `atob` in try. `z` without a working `DecompressionStream('deflate-raw')` → `unsupported`; the inflate is read chunk by chunk and `reader.cancel()` at 200,000 bytes → `too-large`; a stream error → `damaged`. Then `TextDecoder('utf-8', { fatal: true })`, `JSON.parse`, `validateSnapshot`, `snapshotReport`, all in try.

`snapshotReport(d)`: rows → `{ t: dt + t0, kind, tradeNos, status, alerts, delaySec }`; matched, ghost, phantom, `matchRate`, `ghostExits` (ghost rows of kind exit), `wrongSide` (count of `w` when `dir`, else `null`), `delay = delayStats(delays of m/d/w rows)`, `medianDelaySec = delay ? delay.p50 : null`, and `verdict = verdictOf(...)` are recomputed; `duplicates`, `outsideWindow`, `ignored`, `alertsOutside`, `ghostPnl`, `ghostPnlShare` come from the link; `directionJudged` null, `invalidJson` 0. `meta` = `{ alertNames, cappedNames, namesHidden, barSec, offsetSec, windowStart: ws + t0, windowEnd: we + t0, entriesOnly, alertsBeforeWindow, snapshot: { redact, hasPnl } }`.

Sender: "Share snapshot" (`#gapShareBtn`, `aria-expanded`, `aria-controls="gapSharePanel"`) before Save report opens `#gapSharePanel`:

- "Share this report as a link"
- three ticked boxes: `#gapShareNames` "Hide alert names", `#gapSharePnl` "Hide P&L amounts", `#gapShareTime` "Hide dates and times (show time since the first event)"
- "The link carries the counts, the event table and the report settings. It never carries your files, alert messages, the Ticker column or your script. Alert names, if you show them, go in exactly as you wrote them, and a name can contain a ticker."
- "With dates hidden, the link still holds the time between events and the trade numbers."
- "Anyone who has the link can read what is in it, and so can your clipboard history, your browser's synced history and any app you paste it into. Browsers do not send the part of a link after # to a web server, so PineCheck's server never receives the report."
- "Copy link" (`#gapShareCopy`), a status line `#gapShareNote` (`role="status"`, never hidden), and a read-only `#gapShareLink` shown only when copying fails. Results: "Link copied. It is N characters long." · "Copying was blocked. Select the link below and copy it." · "This report is too long for a link: N characters, and the limit is 8,000. Use Print report instead." (+ " This browser cannot compress the link, which makes it longer." when not compressed) · "An alert name is too long or has characters a link cannot carry. Tick Hide alert names and copy again." · "This report cannot be shared as a link."
- The sender's URL never changes (R7-16).

Recipient (`#snap=`): `DEEP_LINK` becomes `/^#(?:code=.+|snap=.+|sample|gap)$/`; `init()` skips `firstVisit()` and the sample; the token rules of R7-16 apply. `#gapSnap` (after `#gapOut`) shows, in order:

- `<h2 id="gapSnapTitle" tabindex="-1">` "Shared Reality snapshot" (focused when shown)
- "This report was computed in the sender's browser and was not verified by PineCheck. Anyone can edit a link, so treat these numbers as the sender's claim."
- "A snapshot carries the report only: no files, no alert messages and no script. It cannot be compared again, cannot look for causes in a script, cannot check alert messages or direction, cannot be saved to your Library, and cannot be sent to Performance with Check this edge."
- "Hidden by the sender: LIST." (alert names; P&L amounts; dates and times, shown as time since the first event), or "The sender chose to show alert names, P&L amounts, and dates and times."
- "Alerts compared: “NAME”, …" or "N alert(s) (names hidden by the sender)".
- "Settings: Bar size … · Trades file time zone … · Entries only on/off" (the time zone part is omitted when dates are hidden).
- "Window: … UTC" or "Window: +… – +… after the first event".
- "Close snapshot and use your own files" (`#gapSnapClose`).
- then verdict, cards (with Ghost P&L hidden: "Ghost P&L share", `pct(share)`, "of net · amount hidden by the sender"), notes, timeline, chips, Print report (`#gapSnapPrint`), table. No causes, payload, reminder, waitlist, Save, Copy summary, Check this edge or Share.
- Error copy, followed by the Close button: too-long "This snapshot link is longer than 8,000 characters, so it was not opened." · too-large "This snapshot link holds more data than a snapshot can, so it was not opened." · damaged "This snapshot link is damaged or incomplete, so it could not be opened. Ask for the link again." · unsupported "This browser cannot open compressed snapshot links. Open it in a current version of Chrome, Edge, Firefox or Safari." · newer "This snapshot was made by a newer version of PineCheck. Reload the page and open the link again." A render that throws shows the damaged copy and keeps the drop zones visible.
- Closing clears the hash with `replaceState`, hides `#gapSnap` and shows the drop zones; dropping files or loading the sample closes it first. Print rules apply to `#gapSnap` like `#gapOut`; the share panel and Close button are hidden in print.

`docs.html#privacy` gains `<p id="privacy-snapshots">`: Share snapshot turns the report into a link; the report is written into the link after the #; browsers do not send that part to a web server, so PineCheck's server never receives it; anyone with the link can read it, and so can clipboard history, synced browser history and any app it is pasted into; it holds the counts, the event table and the report settings, never files, alert messages, the Ticker column or the script; alert names, P&L amounts, and dates and times are hidden by default, and shown names go in as written; hiding dates keeps the time between events and the trade numbers, which someone with the script and the chart can often line up with the real dates; a snapshot is computed in the sender's browser and not verified by PineCheck; links are limited to 8,000 characters. `#reality` gains one line: "Share snapshot copies a read-only link to this report; see Privacy."

Acceptance: the sample round-trips with nothing hidden (rows deep-equal, matched 10, ghost 2, phantom 1, duplicates 1, Ghost P&L 200, verdict severe, delay p50 2); default redaction encodes `t0` 0, `offsetSec` 0, names `['']` and no `Trend Rider`, `BTCUSDT`, `action` or `1791…`, and decodes to Ghost P&L share 41.7% with times `+0d 00:00:00` … and no `UTC+` in the view; a plain `j` link decodes in an env without streams, a `z` link there is `unsupported`; a 6,938-char zip bomb is `too-large`; each crafted case is `damaged` (status `<b>`, `constructor`, `__proto__`; kind `toString`; an extra key; `red` as an array; a U+202E name; a non-empty name under `red.names`; `t0` ≠ 0 or `offsetSec` ≠ 0 under `red.time`; `t0` 1e17; a `w` row with `dir` false; a delay out of range; rows reversed; P&L under `red.pnl`; a ghost with an alert; a phantom with a trade number; `tradeNos` `["<img>"]`; a row of length 5; `dup` too large); `v: 2` is `newer`. In the browser: a shown name `<img src=x onerror="window.__pwned=1">` renders as text with no `<img>` in `#gapSnap`; a first-time recipient gets no splash, no sample and no `pc.seenSample`; a `#snap=` link followed at once by a file drop leaves `#gapSnap` hidden; with `#code=…` in the sender's URL the copied link contains no `code=`; the sender's URL is unchanged after Copy link.

## Tasks

Each task: failing test or anchor first, then code, then both suites, then a commit.

1. Delay distribution (report.js, ui.js, summaryText).
2. Limits, live window, truncation notes, reminder and `.ics`; drop the truncation cause; waitlist line.
3. R9 in the engine, report.js mapping, the 44 → 45 sweep, docs rule row, Edge red-flags wording.
4. Escaping hardening and the `reportHtml` split (R7-17), then `share.js`, the sender panel, the `#snap=` route, privacy docs.
5. Docs for 1–3 in `#reality`, `#edge` and the median-delay line; CHECKPOINT §11g and a refreshed §12.
6. Headless Chrome check of every acceptance line at 1280 and 375 px, including a crafted snapshot link.
7. Adversarial review workflow, fixes with a failing test each, then the owner's merge question.

## Review focus (inputs no happy path exercises)

- A crafted `#snap=` link: markup in any string field, out-of-range numbers, a huge inflate, a newer version, a truncated link from a chat app.
- A first-time visitor opening a `#snap=` link, and two quick hash changes while a decode is pending.
- Several selected names where one is capped and another has alerts before its first kept trigger.
- A file with negative delays, and one with a single matched signal.
- `request.security` forms R9 must not touch: `lookahead_on`, `gaps_on`, `[1]` on a function call, `_lower_tf`, nested calls, a timeframe variable reassigned with `:=`.
- Any "44 rules" or "/44" left on a page after the sweep.
