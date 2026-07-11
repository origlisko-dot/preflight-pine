# Patterns screen upgrade — design spec (2026-07-11)

## Why
Section 15 of PROJECT_REFERENCE lists the Patterns tab as the screen the user explicitly complained about. Post-handoff most complaints are addressed (tight console, horizon ⓘ, row-click filter, honest verdict). Remaining gaps confirmed against site/index.html: (1) table rows have role="button"/tabindex but no Enter/Space handler; (2) pattern-row click filters markers but does not focus the chart (motif rows do zoom — inconsistent); (3) the horizon/header tooltips are `title`-only (no touch/keyboard); (4) no way to step between instances of a selected pattern; (5) numbers (Hit %, Fwd expectancy) lack in-place context. User chose full scope, fitted to the existing design language.

## Scope — display layer only
Engine (paScan, stats, motifs), verdict logic, scan flow: untouched. Regression anchors must hold: validator 14 findings; DEMO:MIXED seed 42 scan returns identical stats.

## Components

### 1. "How to read" card
Static `<details class="pa-howto">` inside `#paOut`, above `#paPatH`. Collapsed by default. Four legend lines (Count / Hit % with "coin-flip threshold = 50%" / Fwd expectancy "avg % change by end of horizon, in the pattern direction" / Edge bar). Bilingual via existing `data-en` + `L()` conventions; `st-note` typography; green dot marker like pricing FAQ.

### 2. In-cell context
- Hit % cell: faint `/50%` suffix (mono, `--text-faint`) marking the random baseline.
- Table-header ⓘ: real popover component replacing `title` attrs.

### 3. Popover component (`pcPop`)
One small reusable function: button `.pc-info` (`aria-expanded`, `aria-describedby`) + positioned `div[role="tooltip"].pc-pop`. Opens on click/focus, closes on Escape/outside click/blur. Used for table headers + horizon field. Styling: glass tokens, `--r-sm`, `--dur-fast`.

### 4. Table keyboard support
Shared `keydown` delegate on both tables: Enter/Space → trigger row click; ArrowUp/ArrowDown → move focus between `.pa-row`s.

### 5. Instance navigation
Selecting a pattern row shows a chip in `.st-inst-head`: `‹ 3/12 ›` + pattern name. Prev/next buttons (and ArrowLeft/Right while chip focused) recenter chart via `setVisibleRange(i−10 … i+N+10)` — same idiom as motif zoom. Clearing selection removes the chip. First selection auto-focuses instance 1.

## Verification
Browser: scan → row click → chip appears → arrows step & chart pans; Tab+Enter activates rows; ⓘ opens/closes via mouse, keyboard, Escape; regression anchors; console clean; both languages.
