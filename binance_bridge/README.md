# Binance Read-Only Bridge

This is an isolated read-only Binance service. It is intentionally separate from the MT5 bridge.

## Start

```powershell
node binance_bridge/server.mjs
```

It listens on `BINANCE_BRIDGE_PORT` or port `8788`.

## Configuration

Set these server-side in `.env.local` or deployment secrets:

```dotenv
BINANCE_API_KEY=...
BINANCE_API_SECRET=...
BINANCE_ENVIRONMENT=production
BINANCE_TRADING_ENABLED=false
BINANCE_WITHDRAWALS_ENABLED=false
```

The current implementation exposes health, account balances, public tickers, public klines, and private trade history. It does not implement order placement, cancellation, withdrawal, or any live execution route.

Never use `VITE_BINANCE_API_KEY` or `VITE_BINANCE_API_SECRET`; Vite variables are browser-visible.

