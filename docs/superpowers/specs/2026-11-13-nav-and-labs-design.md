# Stage 2: navigation and Labs

Approved by the owner on 2026-11-13 ("מאושר").

## Intent

The home page now leads with "What fired live?". The app still opens on the code
checker and lists Reality fifth. Stage 2 makes the app match the promise: Reality
comes first, and the tools that approximate results on sample data are marked as
experimental instead of sitting beside it as equals.

## Goals

- Reality is the first tab and the tab the app opens on.
- Tester, Chart and Patterns move behind one "Labs" button.
- The four minors deferred from the Reality Gap review are fixed.

## Non-goals

Accounts, billing, the continuous recorder, changing what any panel computes or
shows inside (other than the items below), marketing pages.

## Anti-goals

- A link that used to work stops working. A shared `#code=` link must still open
  on Check.
- A tool becomes unreachable. Everything in Labs stays one click plus one click away.

## Approaches

1. **Labs as one button with a small menu** (chosen). Frees three slots in the bar,
   changes the hierarchy visibly, keeps every panel.
2. Hide Tester and Patterns entirely. Rejected: deletes working features and breaks
   the in-app jumps that target them.
3. Keep seven flat buttons and add a "Labs" tag to three of them. Rejected: frees no
   space and reads as decoration.

## Design

### Navigation

```
before:  Check · Tester · Chart · Performance · Reality · Patterns · Library
after:   Reality · Check · Performance · Library  |  Labs ▾ (Tester · Chart · Patterns)
```

- Tab ids (`data-tab`, `data-panel`, element ids) do not change. Every existing
  `activateTab('…')` call keeps working.
- Default tab is `reality`. If the page loads with a `#code=` hash, it opens on
  `validator`.
- **Labs** is a button in the tab bar, after Library, that opens a menu with three
  items. Choosing one calls `activateTab`. While a Labs tab is active the Labs button
  shows as the active one and the indicator sits under it.
- The menu closes on choice, on Escape, and on a click outside. It is reachable by
  keyboard: Enter/Space opens it, arrow keys move inside it. Arrow-key movement
  across the bar treats Labs as one stop.
- Each Labs panel (Tester, Chart, Patterns) starts with one line:
  "Labs: PineCheck's own approximation of your script, not TradingView's results."
  (The first wording said "on sample data". The Tester and Patterns can also run on a
  Pro user's own CSV, where that would be false.)
- Why Chart is in Labs: it runs the same approximating engine as the Tester on DEMO
  data. Performance stays in the main bar: it is arithmetic on numbers the user types.
- Performance's step A text points the user to the Strategy Tester tab; it must say
  where that tab now lives (Labs).

### Reality fixes

1. **Manual time zone survives re-detection.** Once the user picks a value in the
   time-zone select, `autoOffset()` no longer overwrites it. Loading a new trades file
   (or the sample files) clears the manual choice.
2. **Duplicates on reversal slots in entries-only mode.** A reversal slot holds an exit
   row and an entry row. In entries-only mode only the entry is expected to alert, so
   the expected count for a slot is its number of entry rows, not all its rows.
3. **`ghostExits` is shown.** The Ghost signals card gets a sub-line, "N of them exits",
   when N > 0. The copied summary text carries the same number.
4. **Missing unit tests.** The builder reads `tests/gap.test.mjs` against `site/gap/*.js`
   and adds tests for behaviours that have none. The list is the builder's call; it
   includes at least the two behaviours changed in items 2 and 3.

## Left to the builder

Menu styling within the existing tokens, the Labs icon, the exact wording of the
ghost-exits sub-line, where the manual-offset flag lives, which extra behaviours get
tests.

## Verification

- `node tests/regression.mjs` and `node --test tests/gap.test.mjs` pass.
- In the browser: the app opens on Reality; a `#code=` link opens on Check; each Labs
  item opens its panel and shows the Labs line; the menu works by keyboard; the sample
  files still give "Severe gap. 10 of 12 backtest signals fired live."; no horizontal
  overflow at 375 px; no console errors.
