# Stage 4: Reality report v2 (design spec, 2026-11-15)

Status: **draft, waiting for the owner's approval.** Roadmap:
`docs/superpowers/specs/2026-11-15-next-stages-roadmap.md` (order approved 2026-11-15,
"אשר, התחל שלב 4").

## Intent

The Reality Gap report is the product's wedge. Today it is a verdict, six figures and
a flat table that disappears when the page reloads. Stage 4 makes the report easier
to read at a glance, lets the user fill in "likely causes" without leaving the tab,
and lets them keep, reopen and print a report. Everything stays in the browser.

## Goals

- See where in time the gap happened, without reading the table row by row.
- See how many rows each filter holds, and spot problem rows without reading the
  status column.
- Get "likely causes" from inside the Reality tab.
- Keep a report and reopen it after a reload, without re-uploading.
- Print a clean report, or save it as PDF through the browser's own print dialog.

## Non-goals

Accounts, server storage, sharing a report by link, changing how matching or the
verdict is computed, the real-export fixture (RG-6: blocked until the owner sends a
real export pair; it becomes its own small task then), marketing pages.

## Anti-goals

- A report that was correct before stage 4 shows different numbers after it.
- Any file content leaves the browser. No fetch, no XHR, same as today.
- A saved report silently loses data: if it cannot be stored whole, nothing is
  stored and the user is told.
- The words "PDF report" or "PDF export" appear on the site. `tests/regression.mjs`
  has forbidden them since stage 1, and the feature is the browser's print dialog,
  not a PineCheck export.

## Approaches

**Timeline (RG-1)**
1. **Inline SVG strip drawn by `ui.js` from a pure layout function** (chosen). No
   dependency, unit-testable, prints well.
2. Draw on the embedded Lightweight Charts library. Rejected: 196 KB that stage 5
   plans to stop loading up front, and a price chart is the wrong shape for events.
3. CSS-only positioned dots. Rejected: harder to test and to print.

**Saved reports (RG-4)**
1. **Store the two CSV texts plus the settings and re-run on open** (chosen).
   Reopening re-derives everything, and the causes reflect the script currently
   in the editor. Cost: size, hence a 1 MB cap per report.
2. Store the computed report (rows and figures). Smaller, but frozen: it can never
   be re-run with a fixed time zone or alert selection, and it duplicates the
   report's shape in storage.

## Design

### RG-1 Timeline strip

- New pure module `site/gap/timeline.js`:
  `timelineMarks(rows) -> { start, end, backtest: Mark[], live: Mark[] }`, with
  `Mark = { x, status, row }`. `x` is in [0, 1], `row` is the index into
  `report.rows`.
  - Backtest lane: one mark per row whose `kind !== 'alert'`, at `row.t`, with the
    row's status (`matched`, `ghost`, `duplicate`).
  - Live lane: one mark per row with `alerts > 0`. For a slot row the mark sits at
    `row.t + row.delaySec`; for a phantom row, at `row.t`. Its status is the row's
    (`matched`, `duplicate` or `phantom`).
  - `start` and `end` are the smallest and largest mark times. When they are equal,
    every mark gets `x = 0.5`.
- `ui.js` draws it between the figures and "Likely causes" as an inline SVG
  (`viewBox="0 0 1000 64"`, width 100%): two labelled lanes ("Backtest", "Live"),
  start and end dates in UTC under the axis, and marks 3 units wide. Colours: matched
  `--pass`, ghost and phantom `--error`, duplicate `--warn`. These are the colours the
  table's status column already uses.
- Each mark has a `<title>` ("2026-10-05 16:00 UTC · ghost · trade 3"). Clicking a
  mark scrolls its table row into view and highlights it for 2 s. If a filter hides
  that row, the filter resets to "All" first.
- Accessibility: the SVG is `role="img"` with an `aria-label` that states the counts,
  for example "Timeline: 12 backtest signals, 2 never fired; 11 live alerts, 1 not in
  the backtest." The marks are mouse-only. The table stays the full keyboard and
  screen-reader route to every row.

### RG-2 Filter counts and row tint

- Filter chips read "All 13", "Ghost 2", "Phantom 1", "Duplicate 1". Each count is
  the number of `report.rows` with that status, which is exactly what the filter
  shows. The counts come from `statusCounts(rows) -> { all, matched, ghost, phantom,
  duplicate }` in `timeline.js`. A chip with 0 rows is disabled.
- Rows with status ghost, phantom or duplicate get a tinted background (about 8%
  opacity of the status colour) across the row. The status cell becomes a small pill.
  Matched rows are unchanged.

### RG-3 Paste a script from Reality

- When the editor is empty, the "Likely causes" block shows a collapsed
  "Paste your script" `<details>` instead of today's one-line hint. It holds a
  monospace textarea (12 rows) and a "Find causes" button.
- "Find causes" writes the text into `#codeInput` (the Check editor), calls the
  existing globals `updateMeta()` and `updateHighlight()`, and re-renders only the
  causes block. The rest of the report stays as it is.
- When the editor already holds code, nothing changes from today: the causes are
  computed from it, and each "Line N" button jumps to Check.
- An empty textarea plus "Find causes" does nothing and keeps the box open.

### RG-4 Saved reports

- New pure module `site/gap/store.js`:
  - `REPORT_PREFIX = 'pine-reports:'`, `MAX_REPORT_CHARS = 1_000_000`.
  - `serializeReport(entry) -> { ok: true, key, json } | { ok: false, reason: 'too-large' }`.
    `entry = { name, savedAt, verdict, matchRate, sample, inputs }` with
    `inputs = { tradesText, alertsText, tradesOverrides, alertsOverrides,
    selectedNames: string[], barSec, offsetSec, offsetManual, entriesOnly }`.
    The key is `REPORT_PREFIX + savedAt`, so two saves never overwrite each other.
  - `parseReport(json) -> entry | null`: returns null for anything that is not a
    complete entry, so a damaged item is skipped and never crashes the Library.
  - `listReports(storage)`, `deleteReport(storage, key)`: `storage` is any object
    with the `localStorage` methods, so the tests pass a plain fake.
- `ui.js` keeps the raw text of each loaded file (`FILES[key].text`), which it does
  not keep today.
- A "Save report" button sits beside "Copy summary". The name defaults to the
  selected alert names plus the window's start date, for example
  "Trend Rider · 2026-10-05". The button flashes "Saved". If the report is too
  large it shows "Too large to save (over 1 MB)". If the browser's storage is full,
  `setItem` throws and the button shows "Storage full: delete a saved report".
  In both failure cases nothing is written.
- Library tab: a "Saved reports" section above the scripts grid
  (`<div id="libReports">`, rendered by `ui.js`). Each card shows the name, saved
  date, a verdict pill, the match rate, and "Open" and "Delete" buttons. When the
  list is empty the section shows one line: "Reports you save in the Reality tab
  appear here." The existing "Refresh" button re-renders this section too.
- "Open" runs the same path as dropping the two files:
  1. `loadText` for trades, then alerts.
  2. The stored column overrides are restored and `applyFile` runs again when they
     are non-empty.
  3. The stored alert selection, bar size, time zone and entries-only flag are
     restored.
  4. `compare()` runs and `activateTab('reality')` is called.
  The status lines end with " (saved report)". For a saved sample, they end with
  " (sample data)" as before.
- Plan limits: saved reports have **no free-plan cap** in this stage. Pro cannot be
  bought yet, so a cap would be a wall with no door. This is an open decision for
  the owner, below.

### RG-5 Print report

- A "Print report" button beside "Save report" calls `window.print()`.
- A new `@media print` block in `index.html`:
  - hides the top bar, the other panels, the Reality inputs (drop zones, picker,
    controls), the filter and action buttons, and the paste box;
  - prints on a white background with dark text and keeps the status colours;
  - prints the timeline and every table row, including rows a filter had hidden;
  - repeats the table header on each page (`thead{display:table-header-group}`)
    and never splits a row (`tr{break-inside:avoid}`).
- A header that shows only in print: "PineCheck Reality Gap", the window in UTC, the
  alerts compared, and "Generated <date>". These are the same facts as
  `summaryText`.
- No text on the site promises a PDF. Saving as PDF is the browser's choice in its
  own print dialog.

## Requirements and oracles

| ID | Scenario | Oracle |
|---|---|---|
| RG-1a | Sample files | `timelineMarks`: backtest 12 marks (2 ghost, 1 duplicate), live 11 marks (1 phantom). Unit test. |
| RG-1b | All marks at one time | Every `x === 0.5`, no division by zero. Unit test. |
| RG-1c | Ghost slot | No live mark for that row. Unit test. |
| RG-1d | Click a ghost mark while the "Phantom" filter is on | Filter resets to All, row 5 (trade 3 entry) is scrolled into view and highlighted. Browser. |
| RG-1e | Screen reader | SVG has `role="img"` and an `aria-label` with the four counts. Regression anchor plus browser. |
| RG-2a | Sample | Chips read All 13, Ghost 2, Phantom 1, Duplicate 1. Browser. |
| RG-2b | Clean report (no ghosts) | `statusCounts(rows)` (exported from `timeline.js`, used by the chips) returns `ghost: 0`; the chip renderer disables a chip whose count is 0. Unit test for the counts, regression anchor for the `disabled` branch. |
| RG-2c | Row tint | CSS rules exist for `tr[data-status="ghost"]`, `"phantom"` and `"duplicate"`. Regression anchor. |
| RG-3a | Empty editor, paste the buggy example, Find causes | Causes list non-empty; Check editor holds the pasted text; figures unchanged. Browser. |
| RG-3b | Empty textarea, Find causes | Nothing changes; no error. Browser. |
| RG-3c | Editor already has code | No paste box; causes as today. Browser. |
| RG-4a | Serialize then parse | Entry round-trips equal. Unit test. |
| RG-4b | Entry over 1,000,000 chars | `{ ok: false, reason: 'too-large' }`. Unit test. |
| RG-4c | Damaged JSON or missing field | `parseReport` returns null; `listReports` skips it. Unit test. |
| RG-4d | Save sample, reload, Library, Open | Reality shows Severe gap, 76.9%, 13 rows, " (sample data)". Browser. |
| RG-4e | Two saves of the same report | Two cards; neither overwrote the other. Browser. |
| RG-4f | `setItem` throws (quota) | Button shows "Storage full…"; no key written. Browser, with `setItem` stubbed. |
| RG-4g | Delete | Card gone; the key is removed from localStorage. Browser. |
| RG-5a | Print preview of the sample | No top bar or inputs; verdict, figures, timeline and all 13 rows on a white page. Browser print emulation. |
| RG-5b | Forbidden wording | `tests/regression.mjs` still passes its "PDF report / PDF export" check. Existing test. |
| ALL | No change in numbers | The 45 existing unit tests and the regression anchors pass unchanged. |

## Files

- New: `site/gap/timeline.js`, `site/gap/store.js`.
- Changed: `site/gap/ui.js` (timeline, chips, paste box, save, print, Library
  section), `site/index.html` (CSS for the timeline, row tint, pills and print; the
  `#libReports` container; the print-only header), `tests/gap.test.mjs`,
  `tests/regression.mjs`, `site/docs.html` (Reality section: saving and printing),
  `CHECKPOINT.md`.
- Not touched: `match.js`, `report.js` (no metric changes), `parse-*.js`, `csv.js`,
  the 44-rule engine.

## Verification

- `node --test tests/gap.test.mjs` and `node tests/regression.mjs` pass.
- In the browser, every "Browser" row in the table above, at desktop width and at
  375 px (no horizontal page scroll; the timeline scales down).
- No console errors. The network log shows no request carrying file content.

## Open decisions for the owner

1. Should saved reports have a free-plan cap (scripts are capped at 3)? Recommended:
   no cap until Pro can be bought.
2. Should the timeline be mouse-only, as proposed, with the table as the keyboard
   route? Making each mark a tab stop is possible, but on a long report that means
   dozens of tab stops.
