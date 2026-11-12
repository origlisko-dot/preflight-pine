# Stage 1 — truth and positioning (design spec, 2026-11-12)

## Why

The Reality tab shipped on 2026-11-12, but the rest of the product still tells the old
story and makes two claims that are false:

- `pricing.html`, `docs.html` and `home.html` sell "Branded PDF report export" and
  "Multi-seed robustness runs" as Pro features. Neither exists in `index.html`.
- The home page leads with "44 deterministic checks". The new thesis — did live match the
  backtest — is not mentioned anywhere outside the app.
- A visitor without TradingView export files can never see a Reality Gap report.

Nobody can be sent to this site until that is fixed. This stage changes copy and adds one
button; it adds no backend and removes no feature.

## Scope

### A. Remove claims about features that do not exist

| File | Lines (today) | Change |
|---|---|---|
| `pricing.html` | 228–229 | delete the two Pro list items (multi-seed, PDF) |
| `pricing.html` | 260–261 | bento card "Pro: CSV + PDF" → "Pro: your real data"; body: "Backtest on your own CSV data, up to 20,000 bars per run." |
| `docs.html` | 442–443 | delete the two Free-vs-Pro table rows |
| `home.html` | 852–853 | "Unlimited library, multi-seed runs" → "Unlimited script library"; delete the PDF item |

Each of the three pages gets one honest line under its Pro list:
"Coming next: a live history archive and drift alerts. Not available yet."
When `WAITLIST_URL` (below) is set, the line ends with a "Join the waitlist" link.

The existing Pro-demo toggle and its "Payments go live at launch" note stay as they are.

`tests/regression.mjs` gains a check that no site page contains `PDF report`,
`PDF export`, `multi-seed` or `robustness run` (case-insensitive).

### B. Home page leads with the Reality Gap

- **Hero** (`home.html` 485–486):
  - H1: `Your backtest says one thing. <span class='g'>What fired live?</span>`
  - Sub: `PineCheck compares TradingView's alert log with the Strategy Tester's trade
    list, shows which signals never fired, and points at the lines in your script that
    explain it. 44 static checks included. Everything runs in your browser.`
- **Meta description and og:description**: `PineCheck compares your TradingView backtest
  with what actually fired live, and runs 44 static checks on Pine Script v6. Everything
  runs in your browser; your files never leave it.`
- **Features list**: a new first row, "Reality Gap", before the existing "Static
  validation" row; the four existing rows are renumbered 02–05. Its mini mock is static
  markup in the page's existing mock style: a red verdict line "Severe gap. 10 of 12
  backtest signals fired live." and three figures (76.9% match rate, 2 ghost signals,
  200.00 ghost P&L). These are the sample fixture's real numbers.
- **FAQ**: one new first entry. Q: "What is the Reality Gap report?" A: "You export two
  files from TradingView: the alerts log and the Strategy Tester's list of trades.
  PineCheck matches them and shows which backtest signals never fired live, which alerts
  fired with no matching backtest signal, and how much of the backtest's profit came from
  trades that never fired. Files are read in your browser and are not uploaded."
- The hero's code-window mock, the stat band, the surfaces tour and the bento stay as
  they are.

Home markup keeps its convention: Hebrew source text with the English in `data-en`. Both
are updated together.

### C. Docs section for the Reality tab

New `<section id="reality">` in `docs.html`, linked from the sidebar under "Reference"
after "Edge assessment". Content, in this order:

1. What it answers (two sentences).
2. How to export the two files: Alerts panel → Log → Export; Strategy Tester → List of
   trades → Export. Note that both need a paid TradingView plan.
3. Reading the report: ghost, phantom, duplicate, Ghost P&L, median delay; the verdict
   ladder with its thresholds (10 signals minimum, 95%, 80%).
4. Limits, verbatim from the tab's own note: 30 days and 100 triggers per alert;
   strategies only; a ghost cannot tell whether the alert was active; descriptive, not
   advice.
5. Privacy: files are read in the browser and never uploaded.

### D. "Try with sample files" in the Reality tab

- New module `site/gap/samples.js` exporting `SAMPLE_TRADES_CSV` and `SAMPLE_ALERTS_CSV`,
  the same text as the two fixture files.
- A unit test asserts each export equals its fixture file, so the two cannot drift.
- A `.btn.ghost.small` button `#gapSampleBtn`, label "Try with sample files", next to the
  intro line. On click: load both samples through the same code path as a dropped file,
  tick the "Trend Rider" alert, and run Compare.
- While sample data is loaded, both status lines end with " (sample data)".

### E. Cleanup in `index.html`

- `buildReportText` (2507–2518): English strings. The copied check report is currently
  Hebrew in an English-only product.
- `fmtDate` (2767): `'he-IL'` → `'en-US'`.
- The three unpkg `<script>` tags (React, ReactDOM, Babel), the `tweaks-panel.jsx` loader
  and the inline `PreflightTweaks` block load only when the page is embedded in a design
  host (`window.parent !== window`), through a small inline loader. Regular visitors make
  no request to unpkg. The vanilla tweaks bridge, which applies the defaults, is
  unchanged. `tests/regression.mjs` checks that `index.html` has no static
  `<script src="https://unpkg.com/…">` tag.

### Shared constant

`WAITLIST_URL` is one constant per page script (`pricing.html`, `docs.html`, `home.html`)
and `GAP_WAITLIST_URL` in `site/gap/ui.js`, all empty for now. While empty, no waitlist
link is rendered anywhere.

## Out of scope

Reordering or hiding tabs, removing the Patterns tab or the tester, billing, accounts,
the continuous recorder, the four minors deferred from the Reality Gap review.

## Verification

- `node tests/regression.mjs` and `node --test tests/gap.test.mjs` pass.
- Every page still starts with `<!DOCTYPE html>`.
- Browser, each of `home.html`, `pricing.html`, `docs.html`: renders in English, new copy
  present, no console errors, no horizontal scroll at 375 px.
- Browser, `index.html`: the sample button produces "Severe gap", 76.9%, 13 table rows;
  "Copy report" on the Check tab yields English text; the network log shows no request to
  unpkg.com.

## Open decision for the owner

A waitlist form URL. Until it exists, the "coming next" lines carry no link.

---

## Appendix — recorder feasibility (input for the next spec, not part of this stage)

Checked on 2026-11-12 against TradingView's "How to set up alerts" help page:

- An alert's actions include **Webhook URL** and, separately, **Send plain text**: "use
  this option to receive notifications to an alternative email". The two are independent
  options on the same alert.
- So a strategy alert can keep its webhook pointed at the broker bridge and also mail
  each trigger to a PineCheck inbound address. PineCheck records continuously without
  sitting in the order path.

Not verified, and needs a real TradingView account to settle:

- Whether the alternative email is one address per account (expected) and how TradingView
  confirms it. A confirmation mail would have to be surfaced to the user by PineCheck.
- What the plain-text mail contains: alert name, message body, ticker.
- Timestamp precision. Third-party sources say `{{timenow}}` in the message gives the
  fire time; mail delivery time alone is not precise enough.
- Delivery delay and loss rate of these mails.
