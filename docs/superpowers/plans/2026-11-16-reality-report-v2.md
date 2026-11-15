# Reality report v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a timeline, filter counts with row tint, an in-tab script paste box,
saved reports in the Library, and a print layout to the Reality Gap report.

**Architecture:** Two new pure ES modules under `site/gap/` (`timeline.js`,
`store.js`), unit-tested in Node. All DOM work stays in `site/gap/ui.js`; CSS and
static containers go into `site/index.html`. No metric in `match.js`/`report.js`
changes.

**Tech Stack:** Vanilla JS (ES modules + one classic script), node:test, inline SVG,
localStorage, `@media print`.

**Spec:** `docs/superpowers/specs/2026-11-15-reality-report-v2-design.md` (approved
2026-11-16, "מאושר", both recommendations: no cap on saved reports; timeline
mouse-only).

## Global Constraints

- No fetch/XHR of file content; files never leave the browser.
- No site HTML page may contain `PDF report`, `PDF export`, `multi-seed`,
  `robustness run` (regression section 9).
- Every HTML page starts with `<!DOCTYPE html>`. Edit HTML with the Edit tool, never
  PowerShell `WriteAllText`.
- Status colours: matched `--pass`, ghost/phantom `--error`, duplicate `--warn`.
- `REPORT_PREFIX = 'pine-reports:'`, `MAX_REPORT_CHARS = 1_000_000`.
- English UI copy only.
- Test commands: `node --test tests/gap.test.mjs` and `node tests/regression.mjs`
  (`npm test` is broken in Git Bash here).

## Review Focus

1. Reopening a saved report whose columns were mapped by hand: the overrides must
   be restored before matching, or the report silently differs. Pinned in Task 5
   (browser check with a stored override entry) and by `store.js` round-trip.
2. A saved entry written by a future/older version or hand-edited (missing
   `inputs.selectedNames`, wrong types): Library must skip it, not throw. Pinned by
   the `parseReport` rejection test (Task 2).
3. Timeline on a report with a single row or every mark at the same second: no
   NaN `x`. Pinned by RG-1b (Task 1).
4. Clicking a timeline mark whose row is hidden by a filter: filter resets to All.
   Browser check in Task 3.
5. Printing after a filter hid rows: print shows all rows. CSS rule
   `tr[hidden]{display:table-row}` inside `@media print`, regression anchor in
   Task 6.

---

### Task 1: timeline.js

**Files:**
- Create: `site/gap/timeline.js`
- Test: `tests/gap.test.mjs`

**Interfaces:**
- Produces: `timelineMarks(rows) -> { start:number, end:number, backtest: Mark[], live: Mark[] }`,
  `Mark = { x:number, t:number, status:string, row:number }`;
  `statusCounts(rows) -> { all, matched, ghost, phantom, duplicate }`.

- [ ] **Step 1: Failing tests** (use `sampleReport()` already in the file)

```js
test('timelineMarks: sample lanes', () => {
  const m = timelineMarks(sampleReport().rows);
  assert.equal(m.backtest.length, 12);
  assert.equal(m.backtest.filter((k) => k.status === 'ghost').length, 2);
  assert.equal(m.backtest.filter((k) => k.status === 'duplicate').length, 1);
  assert.equal(m.live.length, 11);
  assert.equal(m.live.filter((k) => k.status === 'phantom').length, 1);
  assert.ok([...m.backtest, ...m.live].every((k) => k.x >= 0 && k.x <= 1));
});
test('timelineMarks: a ghost row has no live mark; matched live mark sits at t + delay', () => {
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
  assert.deepEqual(statusCounts(sampleReport().rows), { all: 13, matched: 9, ghost: 2, phantom: 1, duplicate: 1 });
  assert.equal(statusCounts([{ status: 'matched' }]).ghost, 0);
});
```

- [ ] **Step 2: Run** `node --test tests/gap.test.mjs` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both functions in `site/gap/timeline.js` (pure, no DOM).
- [ ] **Step 4: Run** — Expected: 50/50 pass.
- [ ] **Step 5: Commit** `gap: timeline marks and status counts`.

### Task 2: store.js

**Files:**
- Create: `site/gap/store.js`
- Test: `tests/gap.test.mjs`

**Interfaces:**
- Produces: `REPORT_PREFIX`, `MAX_REPORT_CHARS`,
  `serializeReport(entry) -> {ok:true,key,json} | {ok:false,reason:'too-large'}`,
  `parseReport(json) -> entry|null`,
  `listReports(storage) -> Array<{key, entry}>` (newest `savedAt` first),
  `deleteReport(storage, key) -> void`.
  `entry = { name, savedAt (ISO string), verdict, matchRate (number|null), sample (bool),
  inputs: { tradesText, alertsText, tradesOverrides, alertsOverrides, selectedNames,
  barSec, offsetSec, offsetManual, entriesOnly } }`.

- [ ] **Step 1: Failing tests** with a fake storage
  (`const fake = () => { const m = new Map(); return { get length(){return m.size;}, key:(i)=>[...m.keys()][i] ?? null, getItem:(k)=>m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:(k)=>m.delete(k) }; }`):
  - round-trip: `parseReport(serializeReport(e).json)` deep-equals `e`; `key === REPORT_PREFIX + e.savedAt`.
  - too large: `inputs.tradesText = 'x'.repeat(MAX_REPORT_CHARS)` → `{ ok:false, reason:'too-large' }`.
  - rejected: `parseReport('{')`, `parseReport('null')`, an entry without `inputs.selectedNames`,
    and one with `inputs.tradesText` a number → all `null`.
  - list: three keys (two valid reports with savedAt `2026-11-01T…` and `2026-11-02T…`,
    one damaged) plus an unrelated `pine-scripts:x` → two items, the 11-02 one first.
  - delete removes the key.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** in `site/gap/store.js` (pure; storage passed in).
- [ ] **Step 4: Run** — Expected: all pass.
- [ ] **Step 5: Commit** `gap: report store for saved reports`.

### Task 3: timeline strip, chip counts, row tint (RG-1, RG-2)

**Files:**
- Modify: `site/gap/ui.js` (`reportHtml`, `onOutClick`), `site/index.html` (gap CSS block near line 752–789)
- Test: `tests/regression.mjs` (new section `[8] Reality report v2`)

**Interfaces:**
- Consumes: `timelineMarks`, `statusCounts` (Task 1).
- Produces: table rows carry `data-row="<index>"`; the strip is `<svg class="gap-timeline" role="img" aria-label="Timeline: …">` with marks `<rect data-row="<index>">`.

- [ ] **Step 1: Failing regression anchors**: `ui.js` imports `timeline.js`; SVG has
  `role="img"`; `index.html` has CSS selectors `tr[data-status="ghost"]`,
  `tr[data-status="phantom"]`, `tr[data-status="duplicate"]`, `.gap-timeline`;
  the chip renderer contains a `disabled` branch for a zero count.
- [ ] **Step 2: Run** `node tests/regression.mjs` — Expected: FAIL on the new anchors.
- [ ] **Step 3: Implement.** Strip between `.gap-cards`/notes and causes;
  `viewBox="0 0 1000 64"`, lane labels "Backtest"/"Live", start/end dates
  (`fmtUtc(t).slice(0,16)`), marks 3 wide; `<title>` = `"<YYYY-MM-DD HH:mm> UTC · <status> · trade <n>"`
  (phantom: `"· alert"`). `aria-label` = `"Timeline: B backtest signals, G never fired; L live alerts, P not in the backtest."`.
  Chips: `"All 13"` etc., `disabled` when count is 0. Click on `rect[data-row]`:
  if row hidden, press All; `scrollIntoView({block:'center'})`; add class
  `gap-row-flash` for 2 s. Row tint ≈ 8% via `color-mix(in srgb, var(--error) 8%, transparent)`;
  status cell pill class `gap-pill`.
- [ ] **Step 4: Run** both suites — Expected: PASS.
- [ ] **Step 5: Browser** (preview `pinecheck`): sample → chips "All 13 / Ghost 2 / Phantom 1 / Duplicate 1";
  Phantom filter on, click a red backtest mark → filter All, row of trade 3 entry highlighted; no console errors.
- [ ] **Step 6: Commit** `reality: timeline strip, filter counts, tinted rows`.

### Task 4: paste a script from Reality (RG-3)

**Files:** Modify `site/gap/ui.js` (`causesHtml`, `onOutClick`); CSS in `site/index.html`; anchor in `tests/regression.mjs`.

**Interfaces:**
- Produces: `<details class="gap-paste" id="gapPaste">` with `<textarea id="gapPasteText">`
  and `<button id="gapPasteBtn">Find causes</button>`; causes block wrapped in `<div id="gapCauses">`
  so it re-renders alone.

- [ ] **Step 1: Failing anchor**: `ui.js` contains `id="gapPasteText"` and the click path
  calls `updateMeta()` and `updateHighlight()` after writing `codeInput.value`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Empty textarea → no-op, box stays open. Non-empty →
  `codeInput.value = text; window.updateMeta(); window.updateHighlight();`
  then `$('gapCauses').innerHTML = causesHtml(lastReport)`.
- [ ] **Step 4: Run** both suites — Expected: PASS.
- [ ] **Step 5: Browser**: empty editor (clear Check), sample, paste buggy example
  (Check's "Buggy example" text), Find causes → causes list non-empty, figures unchanged;
  empty Find causes → nothing changes; editor with code → no paste box.
- [ ] **Step 6: Commit** `reality: paste a script to find causes without leaving the tab`.

### Task 5: saved reports (RG-4)

**Files:** Modify `site/gap/ui.js` (`FILES[*].text`, save/open/delete, Library section),
`site/index.html` (`<div id="libReports">` above `#libGrid` inside `#panel-library`,
CSS), `tests/regression.mjs`.

**Interfaces:**
- Consumes: Task 2 API; globals `activateTab`, `escapeHtml`.
- Produces: buttons `#gapSaveBtn` ("Save report"); Library cards
  `[data-report-open="<key>"]`, `[data-report-del="<key>"]`; `renderSavedReports()` in ui.js,
  also bound to `#refreshLibBtn` click.

- [ ] **Step 1: Failing anchors**: `index.html` has `id="libReports"`; `ui.js` imports
  `store.js`, sets `FILES[key].text` in `loadText`, catches `setItem` errors with the copy
  `Storage full: delete a saved report`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Save: default name `selectedNames.join(', ') + ' · ' + fmtUtc(windowStart).slice(0,10)`;
  flash "Saved" / "Too large to save (over 1 MB)" / "Storage full: delete a saved report".
  Open: `loadText('trades', …, sample)`, set `FILES.trades.overrides` and `applyFile('trades')`
  when non-empty; same for alerts; restore `selectedNames`, `renderPicker()`, `barSec`
  (+ `gapBarSel`), `entriesOnly` (+ checkbox), `offsetManual`/`offsetSec` (+ select; call
  `autoOffset()` only when not manual), `inputsChanged()`, `compare()`, `activateTab('reality')`.
  Status suffix `(saved report)` unless sample. Card: name, `fmtUtc` date of `savedAt`,
  verdict pill (`VERDICT_TEXT`), match rate, Open, Delete. Empty: "Reports you save in the Reality tab appear here."
  All entry strings through `esc`.
- [ ] **Step 4: Run** both suites — Expected: PASS.
- [ ] **Step 5: Browser**: save sample twice → two cards; reload; Open → Severe gap, 76.9%,
  13 rows, "(sample data)"; Delete removes card and key; stub
  `localStorage.setItem = () => { throw new Error('QuotaExceeded'); }` → "Storage full…", no key added;
  an entry with a hand-mapped override (inject one via `localStorage.setItem` with
  `alertsOverrides: {time: 0}`) opens without error.
- [ ] **Step 6: Commit** `reality: save reports and reopen them from the Library`.

### Task 6: print report and docs (RG-5)

**Files:** Modify `site/gap/ui.js` (`#gapPrintBtn`, print header), `site/index.html`
(`@media print` block, `.gap-print-head{display:none}` outside print), `site/docs.html`
(Reality section: saving and printing), `tests/regression.mjs`, `CHECKPOINT.md`.

- [ ] **Step 1: Failing anchors**: `index.html` has `@media print` containing
  `.topnav` hidden, `thead{display:table-header-group}`, `break-inside:avoid`,
  and `tr[hidden]{display:table-row`; `ui.js` has `window.print()`; docs Reality section
  mentions "Save report" and "Print report".
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Print header text: "PineCheck Reality Gap", window
  (`fmtUtc(windowStart) – fmtUtc(windowEnd)` UTC), "Alerts compared: …",
  "Generated " + `fmtUtc(now)`. Docs copy must not contain the forbidden phrases;
  phrase it as "your browser's print dialog can save it as a PDF file".
- [ ] **Step 4: Run** both suites — Expected: PASS.
- [ ] **Step 5: Browser**: emulate print media (`javascript_tool` reading computed
  styles after adding a print-emulation check, or a screenshot of `window.print` preview if the pane allows) →
  top bar and inputs hidden, header visible, all 13 rows shown after a Ghost filter.
- [ ] **Step 6: Commit** `reality: print layout for the report; docs`.

### Task 7: final review

- [ ] Whole-branch review by a fresh reviewer against the spec and this plan.
- [ ] Fix Critical/Important with a failing test first; ledger minors.
- [ ] 375 px check: no horizontal page scroll in Reality with the sample report.
- [ ] Update `CHECKPOINT.md` §11d and the roadmap's evidence map.
