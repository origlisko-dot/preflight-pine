# PineCheck — implemented app

This folder is the **runnable, deployable** implementation of the Claude Design
handoff (source design bundle lives in `../project/`). It's a self-contained
static site — no backend, no build step.

## Pages
- `index.html` — the app (Check / Tester / Chart / Performance / Reality / Patterns / Library)
- `gap/*.js` — ES modules for the Reality tab (live alerts vs backtest trades); tested with `node --test ../tests/gap.test.mjs`
- `home.html` — marketing landing
- `login.html` · `pricing.html` · `docs.html` · `demo.html` — surrounding site
- `tweaks-panel.jsx` — optional CDN-React tweaks panel (app works without it)

## Run locally
```bash
cd site
npm start          # serves on http://localhost:3000
```

## Deploy (Railway, static)
`railway.json` serves this folder via `serve -s . -l $PORT`.

## Notes for maintainers
- Design system lives in the `:root` CSS custom properties at the top of each
  file (`--gold` is the brand green `#2FBF71`, `--glass*`, `--r-*`, motion
  tokens). Match these — don't introduce a new palette.
- Free/Pro entitlement is a single swap point: `PC_PLAN.get()` in `index.html`
  (currently localStorage; wire to your backend/Stripe here).
- Fonts + React load from CDN; everything else (incl. the embedded TradingView
  Lightweight Charts library) is inline and works offline.
