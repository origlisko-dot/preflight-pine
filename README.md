# PineCheck

Check a Pine Script v6 strategy before it trades real money, and see where your live alerts drifted from the backtest.

PineCheck (formerly PREFLIGHT) is a static web app for TradingView's Pine Script v6. Checks and reports run in your browser, and your scripts and files never leave it.

**Live:** https://preflight-pine-production.up.railway.app

## What it does

- **Reality Gap report.** Compares the trades in your TradingView backtest with the alerts that actually fired live, and shows which backtest signals never fired live, which live alerts have no backtest trade, how late the rest arrived, and which of the static checks could explain each gap. Load exported CSVs, or connect the optional capture server to receive TradingView webhook alerts directly.
- **45 static checks** on Pine v6 code, in four groups: syntax (S), repainting (R), alerts (A) and strategy realism (T). Each finding links to the line it's about.
- **Strategy Tester (approximate).** Interprets a subset of Pine v6 (`ta.*`, `strategy.entry/close/exit`, `if`, `input.*`, `plot`) and emulates a TradingView-style broker: next-bar-open fills, intrabar stop/limit and bracket exits including trailing stops, commission, slippage, pyramiding, reversals and partial closes. It's labelled in the app as an approximation, not TradingView's official tester.
- **Performance check.** Reward-to-risk, breakeven win rate, expectancy, red flags cross-checked against the static checks, and a 300-run Monte Carlo reshuffle.
- **Labs.** Candlestick pattern scanner, interactive chart (TradingView Lightweight Charts) and a local script library with version diff.
- **English and Hebrew** interface, including right-to-left layout.

## Run it locally

Requires Node.js 20.10 or later. There is no build step: every page in `site/` is a self-contained HTML file.

```bash
npm install # once: installs the pinned static file server
npm start   # serves site/ on http://localhost:3000
npm test    # regression checks and unit tests
```

## Repository layout

| Path | What's there |
| --- | --- |
| `site/` | The app (`index.html`) and the website pages around it |
| `site/gap/` | ES modules for the Reality Gap report |
| `server/` | Optional capture server that receives TradingView webhook alerts |
| `tests/` | Regression checks and `node:test` suites |
| `docs/` | Design specs and plans |

## Limits

- The checker is static. It reads the code as text with a tokenizer and targeted rules; it is not a full Pine compiler.
- The Strategy Tester is an approximation. `request.security` is sampled from the chart's own data, drawing objects are skipped with a warning, and Sharpe/Sortino are bar-return approximations.
- Demo data is synthetic. Nothing here is financial advice.

## Contributing

Issues and pull requests are welcome. Please run `npm test` before opening a pull request.

## License

MIT, see [LICENSE](LICENSE). `site/vendor/` contains TradingView Lightweight Charts™ v5.2.0 (Copyright TradingView, Inc.), which stays under its own Apache License 2.0.
