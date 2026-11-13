# PineCheck — implemented app

This folder is the **runnable, deployable** implementation of the Claude Design
handoff (source design bundle lives in `../project/`). It's a self-contained
static site — no backend, no build step.

## Pages
- `index.html` — the app (Reality / Check / Performance / Library, plus Labs: Tester / Chart / Patterns)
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
Railway builds from the repository root. The root `railway.json` and `package.json`
serve this folder with `npx serve site -l $PORT`; a push to `main` on GitHub deploys.
The `railway.json` and `package.json` in this folder are only for running from here
(`cd site && npm start`).

## Notes for maintainers
- Design system lives in the `:root` CSS custom properties at the top of each
  file (`--gold` is the brand green `#2FBF71`, `--glass*`, `--r-*`, motion
  tokens). Match these — don't introduce a new palette.
- Free/Pro entitlement is a single swap point: `PC_PLAN.get()` in `index.html`
  (currently localStorage; wire to your backend/Stripe here).
- Fonts + React load from CDN; everything else (incl. the embedded TradingView
  Lightweight Charts library) is inline and works offline.
