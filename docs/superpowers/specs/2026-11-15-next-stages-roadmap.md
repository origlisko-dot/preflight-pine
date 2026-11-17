# PineCheck — next stages (roadmap, 2026-11-15)

Status: **proposed**, not approved. Nothing here is implemented. Each stage gets its
own spec and plan before any code, as stages 1 and 2 did.

## Where the product stands

- Live: `main` = `a355a7c`. Reality Gap is the first tab; Check (44 rules),
  Performance, Library; Tester / Chart / Patterns under Labs.
- Static site, no backend. Everything runs in the browser.
- The paid story is not real yet: "Upgrade to Pro" leads to a pricing page with no
  payment, and every waitlist link is hidden because `WAITLIST_URL` /
  `GAP_WAITLIST_URL` are empty.
- The Reality parsers have never seen a real TradingView export. Column names rely
  on alias tables (`TRADE_ALIASES`, `ALERT_ALIASES`).

## The one fact that orders everything

Paid infrastructure (stage 3: accounts, billing, archive) needs a server, a
payment provider and a TradingView account test. It is the most expensive and the
hardest stage to reverse. Nobody has signed up for anything yet, so there is no
evidence anyone would pay. The order below builds what makes the free product
worth recommending first, and collects demand evidence before stage 3.

## Stage 0 — owner actions (no code, unblocks the rest)

| ID | Action | Why it blocks |
|---|---|---|
| O-1 | Create a waitlist form (Tally / Google Forms) and give the URL | Turns every "coming next" line into a measurable signup; stage 3 waits on this signal |
| O-2 | Export one real pair from TradingView (alerts log + list of trades), with private values replaced if needed | RG-6 cannot be done without it; the whole Reality tab depends on the real column names |
| O-3 | Confirm or change the verdict thresholds (10 signals, 95%, 80%) | They are printed in docs and on every report |

## Stage 4 — Reality report v2 (recommended next)

Intent: the report is the product. Make it easier to read, keep, and hand to
someone else, with no backend.

Non-goals: accounts, server storage, changes to how matching is computed.

| ID | Requirement | Scenario and oracle |
|---|---|---|
| RG-1 | A timeline strip above the table: one lane for backtest signals, one for live alerts. Ghost marks are red, phantom marks amber, duplicates blue. Clicking a mark scrolls to and highlights its table row. | Sample files: backtest lane has 12 marks, 2 red; live lane has 1 amber mark. Pure function `timelineMarks(report, slots)` in `site/gap/timeline.js`, unit-tested in `tests/gap.test.mjs`; click behaviour checked in the browser. |
| RG-2 | Filter chips show counts ("Ghost 2", "Phantom 1", "Duplicate 1"); non-matched rows get a tinted background, not only coloured text. | Sample: chip labels match the report counts; a regression anchor checks the row-tint CSS for each status. |
| RG-3 | "Likely causes" can be filled without leaving the tab: a "Paste script" box that writes to the same editor value Check uses. | Paste the buggy example: causes list is non-empty and each "line N" link opens Check at that line. Empty box: the existing hint stays. |
| RG-4 | Save a report to the Library and reopen it later without re-uploading. Stored locally: both CSV texts, selected alerts, bar size, offset, entries-only flag. Reports over 1 MB are refused with a message. | Save the sample, reload the page, open it from Library: same verdict, 76.9%, 13 rows. A 1.2 MB input shows the refusal and stores nothing. |
| RG-5 | "Print report": a print stylesheet (light background, no nav, table not cut mid-row) and a button that calls `window.print()`. The browser's own "Save as PDF" then works. | Print preview of the sample shows verdict, figures, timeline and full table on light paper. Wording must avoid "PDF report"/"PDF export": `tests/regression.mjs` forbids those strings since stage 1. |
| RG-6 | The real export pair from O-2 parses without manual column mapping. | The pair becomes `tests/fixtures/gap/real-*.csv` with a test asserting its row counts and detected columns. **Blocked on O-2.** |

## Stage 5 — design and UX pass

| ID | Requirement | Oracle |
|---|---|---|
| UX-1 | At 375 px, every bar destination is reachable without scrolling the bar (Library joins the profile menu on phones, or the bar goes icon-only). | At 375 px: `dock.scrollWidth <= dock.clientWidth`, and Library opens in one or two taps. |
| UX-2 | At 701–999 px the bar does not scroll. | Same measurement at 768 and 900 px. |
| UX-3 | Social share image (`og:image`, 1200×630) on all six pages. | Each page has the meta tag; the URL returns 200 `image/png`. Today: 0 pages. |
| UX-4 | The "Upgrade to Pro" button stops implying a purchase: it says "Pricing" until payments exist, or "Join waitlist" once O-1 is set. | Regression anchor on the label; no page text says payment is available. |
| UX-5 | Keyboard focus is visible on every control in the app, and text contrast meets WCAG AA (4.5:1) in the Reality report. | Script that walks focusable elements and computes contrast for report text; zero failures. |
| UX-6 | The 196 KB chart library loads only when Chart or Patterns is first opened, as a separate cached file. | `index.html` drops from 639 KB to about 445 KB; Chart and Patterns still render; regression anchor that the library is not inline. |

## Stage 6 — engine and Check upgrades

| ID | Requirement | Oracle |
|---|---|---|
| EN-1 | Settle the open suspicions from the 2026-11-11 read: memo ignoring loop iterations, `strategy.exit` rules kept after a position closes, S20/S24 both firing on `== na`, demo timestamps from `Date.now()`. | Each one gets a failing test that reproduces it and then a fix, or is closed as not-a-bug with a test that pins the current behaviour. |
| EN-2 | "Apply fix" on findings whose fix is a safe one-line change (for example S1 inserts `//@version=6`). Every other finding keeps the fix as text, as today. Undo restores the previous code. | Buggy example: apply S1, rerun, S1 is gone and the count drops from 14 to 13; undo restores 14. |
| EN-3 | New rules beyond 44. | Not specified yet: needs research against TradingView's v6 reference first. Each new rule ships with a failing example and must leave the buggy-example anchor (14) unchanged or update it on purpose. |

## Stage 3 — paid infrastructure (after demand evidence)

Unchanged from the original plan: accounts, billing, a report archive beyond
TradingView's 30 days, and the continuous recorder (alerts mailed to a PineCheck
inbox, see the appendix of `2026-11-12-truth-and-positioning-design.md`).

Decisions only the owner can make, needed before its spec:

1. Payment provider: a merchant of record (Paddle, Lemon Squeezy) handles VAT
   for a seller in Israel; Stripe is cheaper but leaves tax to you.
2. Server: Railway already hosts the site and offers Postgres in the same project.
3. A TradingView account to test the alert-email path (format, timestamp
   precision, delay).
4. The signal that justifies starting: for example N waitlist signups.

## Recommended order

O-1 and O-2 now (owner, under an hour) → stage 4 → stage 5 → stage 6 →
stage 3 once the waitlist shows demand. Stages 4, 5 and 6 touch mostly different
files (`site/gap/*` vs nav/CSS vs the engine) and could run in parallel sessions
once each has its own spec.

## Requirement → evidence map (to fill as stages ship)

| ID | Spec | Task | Evidence |
|---|---|---|---|
| RG-1 … RG-5 | `2026-11-15-reality-report-v2-design.md` | plan `2026-11-16-reality-report-v2.md`, tasks 1–6 | 55 unit tests, regression section [8], browser checks (branch `feature/reality-report-v2`) |
| RG-6 | blocked on O-2 (real export pair) | — | — |
| UX-1 … UX-6 | stage 5 spec (to write) | — | — |
| EN-1 … EN-3 | stage 6 spec (to write) | — | — |
