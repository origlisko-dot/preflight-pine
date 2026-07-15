# PineCheck — finish-product plan (2026-07-11)

## Context
PineCheck is a self-contained static site (site/) — a Pine Script v6 SaaS-style checker. Hebrew-first, bilingual (data-en attrs on marketing pages; window.L(he,en) inside the app). Dark glass design, green brand (#2FBF71), tokens in :root. No build step, no CDN deps except Google Fonts + React/Babel (demo/tweaks only). Served with `npx serve` (NO -s flag — SPA fallback masks 404s). User mandate: work page-by-page to a finished product: home → docs → login → app.

## Global Constraints (binding)
- The product has exactly **41 static checks** (S0–S23, R1–R8, A1–A6, T1–T3 — verified against the live engine 2026-07-11 after the user dropped in a newer index.html) — any other count anywhere (38, 36, 29…) is a stale-copy bug.
- Brand name is **PineCheck** everywhere (no PREFLIGHT remnants).
- Every page must work offline-first: no new external dependencies of any kind.
- Bilingual: marketing pages via `data-en` attributes + the page's own lang-toggle script; app via `window.L(he,en)` re-rendered per action. New user-facing strings MUST have both languages.
- Design system: use existing CSS custom properties (tokens) only — no new hard-coded colors/durations where a token exists. Spring easing (`--ease-spring`), gradient brand headings, and em-dash copy are intentional design, not defects.
- The app (index.html) has a global keydown delegate for `tr[role="button"]` (Enter/Space) — do not add duplicate activation handlers.
- Honest-tone copy: the tool is a static checker + approximate simulator; never promise real trading results.
- Regression anchors that must hold after every task: validator "Buggy example" → exactly 14 findings; patterns scan works; all 6 pages return HTTP 200 with correct titles.
- Do not touch: _handoff/, _backup-zip-branch/, engine functions (runAllChecks/maskLine/findCalls/paScan/stRun).

## Tasks

### Task 1 — Home page: complete functional + content pass
File: site/home.html (92KB). Verify and fix so every interactive element works and content is finished:
1. Every nav/CTA href resolves (login.html, index.html, docs.html, pricing.html, #anchors within page). Report + fix any dead link/anchor.
2. Demo modal (`watchDemo`/`demoModal`/`demoFrame`/`demoClose`): opens, loads demo.html in iframe, closes via button/Escape/backdrop. Fix if broken.
3. Cookie banner: appears once, persists dismissal in localStorage, no reappear on reload.
4. Language toggle: swaps ALL data-en strings both ways; html lang/dir update; persists via localStorage key `pinecheck.lang`.
5. Content: no lorem/placeholder text, no stale counts (38 only), footer links valid.
6. Console must be clean on load and after interacting.

### Task 2 — Docs page: content completeness + privacy anchor
File: site/docs.html (59KB). login.html links to `docs.html#privacy` (Privacy Policy) — verify target exists; if missing, add a proper bilingual privacy section (id="privacy") stating: all processing is local in the browser, code never uploaded, localStorage only, no tracking beyond what exists. Also:
1. TOC/anchors all resolve.
2. Content matches the real app: tab names, 38 checks, category names (S/R/A/T), honest simulator disclaimers.
3. Language toggle full coverage; console clean.

### Task 3 — Login page: flow verification + polish
File: site/login.html (26KB). Verify and fix:
1. Sign-in ⇄ Create-account switch (title/lead/submit/name-field/remember visibility).
2. Validation: bad email + short password show bilingual hints; valid input → index.html.
3. All .js-enter buttons (Google/GitHub/forgot/guest) → index.html.
4. Mobile (<900px): aside hidden, mobile-brand visible, form usable at 375px width.
5. `docs.html#privacy` link works (depends on Task 2).
6. Console clean; lang toggle full coverage.

### Task 4 — App: Chart tab skeleton + empty states
File: site/index.html (~6.6k lines). Section-15 item: the Chart tab needs proper loading skeleton and empty states. Current: `.chart-loading` plain text. Add:
1. Shimmer skeleton (existing skeleton pattern if present in CSS, else simple CSS shimmer using tokens) shown while chart initializes.
2. Distinct empty state when no data/symbol (bilingual, with a hint to pick DEMO source).
3. Keep Lightweight Charts wiring untouched; only presentation around it.

### Task 5 — App: Tester tab table polish
File: site/index.html. Section-15 item 2 leftovers — verify what already exists before adding: zebra striping on `.st-table`, sticky header on table scroll containers (`.st-table-wrap`), Long↗/Short↘ chips in trades table if not present. Only add what's missing; use tokens.

### Task 6 — Final whole-branch review + full regression
Run all regression anchors in browser (both languages), fix anything Critical, produce summary.

## Verification (every task)
Implementer must verify in a real browser via the dev server at http://localhost:3457 (or `npx serve site -l 3457`), and report: what was checked, what was fixed, console state. Task reviewer checks spec compliance + code quality on the diff.
