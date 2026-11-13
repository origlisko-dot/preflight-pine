# Navigation and Labs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app opens on Reality, the approximating tools sit behind one Labs button, and the four deferred Reality minors are fixed.

**Architecture:** Tab ids stay as they are, so every `activateTab('…')` call keeps working. The Labs menu is a `position:fixed` element outside `#topNav` (the nav scrolls horizontally and would clip it). The Reality fixes are in the pure modules and are driven by `node:test`; the two DOM-only changes are verified in the browser.

**Tech Stack:** Static HTML/CSS/JS, ES modules in `site/gap/`, `node:test`, `tests/regression.mjs` (string anchors on the shipped HTML).

**Spec:** `docs/superpowers/specs/2026-11-13-nav-and-labs-design.md`

## Global Constraints

- No build step, no new dependency, no new file under `site/` except what a task names.
- `data-tab`, `data-panel` and element ids of existing tabs and panels do not change.
- `index.html` is Hebrew source translated through the dictionary near line 6825. A reused Hebrew label (`טסטר`, `גרף`, `דפוסים`) keeps its exact text. New strings are written in English directly, as the Reality panel does.
- Colours and motion come from the existing `:root` tokens (`--gold`, `--text-dim`, `--text-faint`, `--glass-border`, `--dur-fast`, `--ease-standard`). No new palette.
- Labs line, exact text: `Labs: PineCheck's own approximation of your script, not TradingView's results.` (The spec said "on sample data". The Tester and Patterns can also run on a Pro user's own CSV, so that wording would be false there; spec updated to match.)
- The sample files must keep giving: Severe gap, 10 of 12, match rate 76.9%, ghost 2, phantom 1, duplicate 1.
- Work on branch `feature/nav-and-labs`. Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. **Check opened for the first time after loading on Reality.** The editor, its highlight overlay and the gauge were initialised while their panel was hidden; they must render aligned and sized. Pinned by Task 4 Step 6.
2. **Page loaded with `#code=…`.** Opens on Check with the shared code visible and highlighted. Pinned by the regression check in Task 4 Step 1 and the browser check in Step 6.
3. **Keyboard arrows onto the Labs button.** No panel may disappear: the Labs button has no `data-tab`, and `activateTab(null)` would hide every panel. Pinned by Task 4 Step 6.
4. **375 px wide screen.** The Labs menu stays inside the viewport and the bar has no horizontal page overflow. Pinned by Task 4 Step 6.
5. **In-app jump into a Labs tab or out of one** (`activateTab('tester')` from Performance text, `activateTab('performance')` from the Tester). The Labs button is active exactly when a Labs tab is. Pinned by Task 4 Step 6.

---

### Task 1: Reality engine fixes

**Files:**
- Modify: `site/gap/match.js` (duplicate count, line ~84–93)
- Modify: `site/gap/report.js` (row status line ~94, `summaryText` line ~152)
- Test: `tests/gap.test.mjs`

**Interfaces:**
- Produces: `matchSlots(...)` returns an extra field `expected: number[]`, one entry per slot: the number of alerts that slot should produce (`entry` rows only when `entriesOnly`, otherwise all rows). `buildReport` reads `match.expected[i]` (falls back to `slots[i].rows` when absent).
- Produces: `summaryText` writes `N ghost (K exits)` when `report.ghostExits > 0`, plain `N ghost` otherwise.

- [ ] **Step 1: Write the failing tests**

```js
test('matchSlots: entriesOnly counts a second alert on a reversal slot as a duplicate', () => {
  // slot 0: entry; slot 1: exit+entry (reversal); slot 2: exit
  const slots = [
    { t: 3600, rows: 1, kinds: ['entry'], tradeNos: [1] },
    { t: 7200, rows: 2, kinds: ['exit', 'entry'], tradeNos: [1, 2] },
    { t: 10800, rows: 1, kinds: ['exit'], tradeNos: [2] },
  ];
  const alerts = [{ t: 3602 }, { t: 7202 }, { t: 7210 }];
  const opts = { offsetSec: 0, tolSec: 3600, windowStart: 3602, windowEnd: 7210 };
  const eo = matchSlots(slots, alerts, { ...opts, entriesOnly: true });
  assert.deepEqual(eo.expected, [1, 1, 0]);
  assert.equal(eo.duplicates, 1);
  const all = matchSlots(slots, alerts, { ...opts, entriesOnly: false });
  assert.deepEqual(all.expected, [1, 2, 1]);
  assert.equal(all.duplicates, 0);
});

test('buildReport: a reversal slot with two alerts is a duplicate row in entries-only mode', () => {
  // same slots/alerts as above, trades 1 and 2 with no P&L
  // rows[1].status === 'duplicate' with entriesOnly, 'matched' without
});

test('buildReport + summaryText: ghost exits are counted and reported', () => {
  // one trade whose entry slot is matched and whose exit slot is a ghost
  // report.ghostExits === 1; summaryText contains '1 ghost (1 exit)'
  // a report with ghostExits 0 contains ' ghost, ' with no parenthesis
});
```

- [ ] **Step 2: Run** `node --test tests/gap.test.mjs` — the three new tests fail (`expected` undefined; status `matched`; no `(1 exit)`).
- [ ] **Step 3: Implement.** In `matchSlots`, build `expected` in the first loop and use `expected[i]` in place of `slots[i].rows` in the duplicate count. In `buildReport`, use it for the `duplicate` row status. In `summaryText`, append ` (K exit|exits)` after the ghost count.
- [ ] **Step 4: Run** `node --test tests/gap.test.mjs` — all pass, including the existing sample test (1 duplicate).
- [ ] **Step 5: Commit** `gap: entries-only duplicates on reversal slots; ghost exits in the summary`

### Task 2: Tests for behaviours that have none

**Files:**
- Test: `tests/gap.test.mjs`

- [ ] **Step 1: Read `tests/gap.test.mjs` against `site/gap/*.js` and add a test for each of these that has no assertion today** (skip one only if an existing test already pins it):

| Behaviour | Assertion |
|---|---|
| `fmtOffset` | `0 → 'UTC'` form used by the select, `10800 → UTC+3`, `-16200 → UTC-4:30`, `19800 → UTC+5:30` (exact strings read from the function) |
| `fmtBar` | `60`, `3600`, `86400`, `604800` and one value not in `TIMEFRAMES` |
| `fmtUtc` | one fixed timestamp, exact string |
| `inferBarSeconds` | one slot → `null`; gaps of 7200 and 10800 → `3600` |
| `detectOffset` | no alerts → `offsetSec: null`, `ambiguous: true` |
| `buildReport` rows | phantom rows are merged in time order with slot rows |
| `summaryText` | no P&L column → no `Ghost P&L` line |

- [ ] **Step 2: Run** `node --test tests/gap.test.mjs` — all pass. A new test that fails has found a defect: stop and fix the module, not the test.
- [ ] **Step 3: Commit** `test: cover formatters, bar inference and report edge cases`

### Task 3: Reality tab UI

**Files:**
- Modify: `site/gap/ui.js` (`state`, `loadText`, `autoOffset`, the `gapOffsetSel` handler, `reportHtml`)

**Interfaces:**
- Consumes: `report.ghostExits` (already returned by `buildReport`).
- Produces: `state.offsetManual: boolean`.

- [ ] **Step 1: Manual time zone.** `state.offsetManual` starts `false`. The `gapOffsetSel` change handler sets it to `true` when a value is chosen and `false` when "Choose…" is chosen. `autoOffset()` returns before detecting when it is `true`. `loadText('trades', …)` sets it back to `false`.
- [ ] **Step 2: Ghost exits.** The Ghost signals card sub-line becomes `in backtest, never fired` plus ` · K exit|exits among them` when `report.ghostExits > 0`.
- [ ] **Step 3: Run** `node tests/regression.mjs && node --test tests/gap.test.mjs` — pass.
- [ ] **Step 4: Browser check** (preview server `pinecheck`, port 4173): sample button still gives the constants above; pick another time zone, tick/untick an alert name, the select keeps the manual value and the note stays empty; click the sample button again, the select returns to UTC+3 and the note says `detected`.
- [ ] **Step 5: Commit** `gap: keep a manual time zone; show ghost exits on the card`

### Task 4: Navigation

**Files:**
- Modify: `site/index.html` — dock CSS (~line 218–240, 293), dock markup (~918–948), panel `hidden` attributes (validator, reality), Labs line in `panel-tester`, `panel-chart`, `panel-patterns`, Performance step A text (~1045) and its dictionary entry, `ALL_TAB_TRIGGERS`/`activateTab`/`wireTablistKeys` (~2214–2278), `loadFromShareLinkIfPresent` (~2479)
- Test: `tests/regression.mjs`

**Interfaces:**
- Produces: `const LABS_TABS = ['tester', 'chart', 'patterns']`; `#dockLabs` (button, class `dock-btn`, `role="tab"`, `aria-haspopup="menu"`, no `data-tab`); `#labsMenu` (`role="menu"`, `hidden`, sibling after `#topNav`); menu items keep ids `dockTabTester`, `dockTabChart`, `dockTabPatterns`, carry `data-tab`, class `labs-item`, `role="menuitem"`.
- `ALL_TAB_TRIGGERS = '.dock-btn[data-tab], .labs-item'`.

- [ ] **Step 1: Add the failing regression checks** (new section "Navigation and Labs"):
  - inside `#topNav`, the order of `data-tab` values is `reality, validator, performance, library`, and `id="dockLabs"` follows them;
  - `#labsMenu` contains `dockTabTester`, `dockTabChart`, `dockTabPatterns`, in that order;
  - the `panel-reality` opening tag has no `hidden`; the `panel-validator` opening tag has it;
  - the Labs line (exact text) appears exactly 3 times;
  - the share-link loader calls `activateTab('validator')`.
- [ ] **Step 2: Run** `node tests/regression.mjs` — the new checks fail, the old ones pass.
- [ ] **Step 3: Markup and CSS.** Reorder the dock, add the Labs button (flask icon, label `Labs`, small caret) and the menu. Make Reality the statically active tab and visible panel. `.labs-menu` is `position:fixed`, glass surface from the existing tokens, items show icon and label at every width (the 700 px rule that hides `.dock-label` must not hide menu labels). Add the Labs line (`<p class="labs-note">`) as the first child of each Labs panel body. Reword Performance step A so the English reads `in Labs → Strategy Tester`.
- [ ] **Step 4: Behaviour.**
  - `activateTab(target)`: after the existing toggles, set `#dockLabs` active / `aria-selected` when `LABS_TABS.includes(target)`, then close the menu.
  - `openLabsMenu()` / `closeLabsMenu(returnFocus)`: position under `#dockLabs` from its bounding rect, clamped to `8px` from the viewport's edges; set `aria-expanded`; close on outside click, Escape (focus back to `#dockLabs`), `resize` and `scroll`.
  - `#dockLabs`: click toggles; Enter, Space and ArrowDown open and focus the first item.
  - Inside the menu: ArrowDown/ArrowUp cycle, Home/End jump, Tab closes.
  - `wireTablistKeys`: when the arrow target has no `data-tab`, focus it and do not call `activateTab`.
  - `loadFromShareLinkIfPresent`: after a successful decode, `activateTab('validator')`.
- [ ] **Step 5: Run** `node tests/regression.mjs && node --test tests/gap.test.mjs` — pass.
- [ ] **Step 6: Browser check.** Plain load opens on Reality with the indicator under it. Open Check: editor text and highlight overlay line up, gauge is drawn; if not, refresh them in `activateTab` when `target === 'validator'`. Load with a `#code=` link (make one with the Share button): opens on Check with the code. Each Labs item opens its panel, shows the Labs line, and the Labs button is active; going back to Reality clears it. From the bar, arrow keys reach Labs without blanking the page; ArrowDown opens the menu; Escape closes it. Run the Tester, use its jump to Performance: Labs is no longer active. At 375 px: menu inside the viewport, `document.documentElement.scrollWidth <= clientWidth`. No console errors.
- [ ] **Step 7: Commit** `app: Reality first, approximating tools behind Labs`

### Task 5: Documents

**Files:**
- Modify: `site/docs.html` (only sentences that tell the reader where the Tester, Chart or Patterns tab is), `site/README.md` (page list), `CHECKPOINT.md` (§3 tab list, new round note), `docs/superpowers/specs/2026-11-13-nav-and-labs-design.md` (Labs line wording)

- [ ] **Step 1:** Update each to the new bar and the Labs wording.
- [ ] **Step 2: Run** `node tests/regression.mjs` — pass (it scans the site pages for banned claims and counts).
- [ ] **Step 3: Commit** `docs: describe the new bar and Labs`
