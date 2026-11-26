# Trading App

A local trading workstation for small (micro) accounts. It combines a React dashboard with two local bridges:

- **MT4/MT5 bridge** (`mt5_bridge/`, port 8787): candles, ticks, account and history from a logged-in MT4 terminal through the `MT4_Execution_EA`, guarded order placement (prepare → confirm), and an optional **headless auto-trader** with risk policy gates.
- **Binance bridge** (`binance_bridge/`, port 8788): **read-only** spot balances, trade history, tickers and candles. No order, cancel or withdrawal routes exist.

The browser only talks to the bridges through the Vite dev-server proxy (`/api/mt4`, `/api/binance`). API secrets stay server-side.

![Auto-trade gate panel](docs/images/auto-trade-gate-panel.png)

## Features

| Area | What it does |
| --- | --- |
| Trading Assistant | Signals, auto-trade gates, order flow, headless trader control, overnight mode |
| Price Chart | Lightweight Charts with MT4 candles (external fallback when `VITE_MT4_ONLY=false`) |
| Risk Calculator | Lot size from balance, risk % and stop distance; flags when the broker minimum lot exceeds planned risk |
| Journal / Dashboard / Portfolio | Trade log with reasoning and emotional state, PnL, win rate, profit factor, margin usage |
| Crypto Workspace | Binance holdings, FIFO P/L, guardrailed DCA plans and cycles, backtest, Simple Earn calculator, discipline score, JSON backup |

## Quick start (Windows)

```powershell
npm install
copy .env.example .env.local   # then edit values
npm run app:up                  # starts both bridges + Vite, opens http://127.0.0.1:3000
npm run app:down                # stops everything
```

Or double-click `Run-Trading-App.cmd` / `Stop-Trading-App.cmd`. Logs go to `logs/`, PIDs to `pids/`.

Manual start: `npm run mt5-bridge`, `node binance_bridge/server.mjs`, `npm run dev`.

### MT4 setup

1. In MetaEditor, compile `mt5_bridge/MT4_Execution_EA.mq4` and attach it to a chart. Do not run `MT4_Candle_Exporter.mq4` at the same time (same output files).
2. Set `MT4_BRIDGE_FILES_DIR` in `.env.local` to your terminal's `MQL4\Files` folder.
3. Full EA guide: [mt5_bridge/MT4_EXECUTION_EA_GUIDE.md](mt5_bridge/MT4_EXECUTION_EA_GUIDE.md). Entry rules: [mt5_bridge/TRADE_EXECUTION_CRITERIA.md](mt5_bridge/TRADE_EXECUTION_CRITERIA.md).

### Binance setup

Set `BINANCE_API_KEY` / `BINANCE_API_SECRET` (read-only key) in `.env.local`. Never use `VITE_` names for secrets: Vite variables are shipped to the browser. See [binance_bridge/README.md](binance_bridge/README.md).

## Safety model

- **Bridges are local-only.** They bind to `127.0.0.1` and reject browser requests from any origin other than the dashboard, plus non-loopback `Host` headers (DNS rebinding). Overrides: `BRIDGE_HOST`, `BRIDGE_ALLOWED_ORIGINS`, `BRIDGE_ALLOWED_HOSTS` — only change these if you understand that anyone who can reach the bridge can place trades.
- **Orders are two-step.** `POST /api/mt4/orders/prepare` validates symbol, lot and SL/TP against policy and returns a short-lived `confirmToken`; `POST /api/mt4/orders/confirm` executes.
- **Policy env:** `MT4_MAX_LOT_PER_ORDER`, `MT4_REQUIRE_SL_TP`, `MT4_ALLOWED_SYMBOLS`, `MT4_CONFIRM_TTL_MS`, broker session windows (`VITE_BROKER_*`, `VITE_AUTO_SESSION_WINDOW_*`).
- **Client-side dedup** blocks repeat orders per symbol for a cooldown (default 5 min).
- Binance stays read-only: `BINANCE_TRADING_ENABLED` and `BINANCE_WITHDRAWALS_ENABLED` are not wired to any route.

## Development

```bash
npm run check      # type-check + lint + JS tests + build (what CI runs, plus Python tests)
npm test           # all JS suites + Python MT5 adapter tests
npm run test:safety  # lot sizing, order dedup, bridge request guard
```

Requires Node 22.6+ (tests use `--experimental-strip-types`) and Python 3 for the MT5 adapter tests. CI: [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Project layout

```
src/components/     React screens (TradingAssistant is the main trading surface)
src/utils/          Calculations, DCA/analytics engines, persistence helpers (+ *.test.mjs)
mt5_bridge/         MT4/MT5 bridge, headless trader, Python MT5 adapter, MQL4 EA
binance_bridge/     Read-only Binance bridge
shared/             Code shared by both bridges (request guard)
scripts/            start-app.ps1 / stop-app.ps1
.claude/skills/     Claude Code skills (trade review, pre-trade check, market brief, runtime ops)
.claude/agents/     Claude Code agents (trading-analyst, risk-officer)
db/schema.sql       Supabase schema (optional cloud persistence)
docs/               Architecture, overnight mode, settings debugging, plans; docs/archive for older notes
```

## Further docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/OVERNIGHT_MODE.md](docs/OVERNIGHT_MODE.md)
- [docs/SETTINGS_DEBUG_GUIDE.md](docs/SETTINGS_DEBUG_GUIDE.md)
- [docs/BINANCE_CRYPTO_EXECUTION_PLAN.md](docs/BINANCE_CRYPTO_EXECUTION_PLAN.md)

---

This is a tool, not a trading system. Markets are unpredictable; trade only with capital you can afford to lose.
