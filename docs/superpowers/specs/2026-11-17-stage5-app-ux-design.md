# Stage 5: app UX pass (design spec and plan, 2026-11-17)

Status: approved by the owner as part of "הכל מאושר תמשיך" (2026-11-17). Roadmap:
`docs/superpowers/specs/2026-11-15-next-stages-roadmap.md`, section "Stage 5". Recon:
workflow `wf_14abcd4d-771` (five readers plus a critic).

## Scope split

A parallel session (`site-design`, own worktree) owns the marketing pages
(`home.html`, `pricing.html`, `docs.html`, `login.html`, `demo.html`) and **UX-3**
(share image and og/twitter meta on all six pages). This stage touches only
`site/index.html`, `site/gap/ui.js`, a new `site/config.js`, a new
`site/vendor/` file and the tests. This branch must merge before `site-design`,
because that session's pages will load `config.js`.

## Decisions (defaults the owner approved with "הכל מאושר")

- 701–999 px: tab labels stay. The wordmark, the V6 badge and the Pricing label hide;
  the Pricing button becomes an icon with an `aria-label`.
- Timeline marks stay mouse-only (decided in stage 4).
- The contrast oracle is measured with the pointer away from the panel; the glass
  hover spotlight is a transient decoration.
- When a waitlist URL is set, the top-bar button goes straight to the form ("Join
  waitlist"). While it is empty, it reads "Pricing" and goes to `pricing.html`.
- Charts prefetch when the Labs menu opens.
- Open for the owner: whether "$12/mo" stays on home and pricing (that copy belongs to
  `site-design`).

## Requirements and oracles

| ID | Requirement | Oracle |
|---|---|---|
| UX-1 | At 375 px every bar destination is reachable without scrolling the bar | Browser at 375, with the profile chip shown and also with the Pro-demo state on: `topNav.scrollWidth <= topNav.clientWidth` |
| UX-2 | At 701–999 px the bar does not scroll | Same measurement at 701, 768, 900 and 999 |
| UX-4 | The app's top-bar button stops implying a purchase: "Pricing" while `waitlistUrl` is empty, "Join waitlist" (direct link) when set; it has an accessible name in every state | Regression anchors: no "Upgrade to Pro" in `index.html`; `#proBtn` has `aria-label`; `site/config.js` defines `PC_CONFIG.waitlistUrl`; `GAP_WAITLIST_URL` reads it. Browser: label and href in the empty, set and Pro-demo states |
| UX-5a | Every focusable control in the app shows a visible focus ring | Browser: real Tab presses through the Reality, Check and Library tabs; each focused element has a non-`none` outline or a box-shadow ring. The closed profile menu takes no focus |
| UX-5b | Reality report text meets WCAG AA on its panel surface | Regression: a node contrast check over the CSS tokens (`--text-faint`, `--error` and the others against the panel composite) is at least 4.5 |
| UX-6 | The 196 KB chart library lives in `site/vendor/lightweight-charts-5.2.0.js` and loads on first use; Tester, Chart and Patterns still render; a failed load shows an error in the panel | Regression: `index.html` has no inline library (`@license` gone) and has an `ensureCharts` loader. Browser: no request for the vendor file on Reality, one request on first Chart open, all three Labs panels render, and a blocked file path shows the panel error |
| ALL | No numbers change; the 14-finding anchor holds; `node --test` 55/55 and regression pass | Existing suites |

## Tasks (in order; edit by text anchor, because later tasks shift line numbers)

1. **UX-4.** Add `site/config.js` (`window.PC_CONFIG = Object.freeze({ waitlistUrl: '' })`), loaded in the `<head>` of `index.html`. Change `#proBtn`'s label to `תמחור` (I18N entry `'תמחור': 'Pricing'`) with a neutral icon and `aria-label="Pricing"`. Add a waitlist branch in the proBtn script. Wrap the Pro-demo state's text in `.pro-label` so the narrow-width rules can hide it, and give it an `aria-label`. Point `GAP_WAITLIST_URL` at `PC_CONFIG`. Test first.
2. **UX-1 and UX-2.** Add a new `@media (max-width:999px)` line above the phone line. Edit the phone line in place, keeping its prefix and its `#profileChipText` clip-path. Test first; measure after task 1.
3. **UX-5.** Extend the focus-visible selector list. Remove `outline:none` from `.symbol-input:focus`. Add inset rings for `.dock-btn` and the `summary` elements. Add `.flyout-menu` visibility with a delayed transition. Adjust the tokens (`--text-faint`, `--error`) and the print tokens. Add a contrast check to the regression suite. Test first.
4. **UX-6.** Move the library to `site/vendor/`, delete the inline block, and add `ensureCharts`. Wrap the four consumers (`renderPriceChart`, `renderPriceChartFromRun`, `stRenderChart`, `paRenderChart`). Prefetch in `openLabsMenu`. Show a failure note in the panel. Test first.
5. Fresh adversarial review, fixes, `CHECKPOINT.md` §11e, and the roadmap evidence map.
