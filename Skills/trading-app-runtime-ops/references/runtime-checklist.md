# Runtime Checklist

## Main Commands

- `npm.cmd run app:up`
- `npm.cmd run app:down`
- `npm.cmd run type-check`
- `npm.cmd run check` (type-check + lint + JS tests + build; CI runs this plus `test:mt5`)
- `npm.cmd test` (all JS suites + Python MT5 adapter tests)

## Main Endpoints

- `http://127.0.0.1:3000/index.html`
- `http://127.0.0.1:8787/health`
- `http://127.0.0.1:8787/api/mt4/headless/status`
- `http://127.0.0.1:8787/api/mt4/orders/open`
- `http://127.0.0.1:8787/api/mt4/history`
- `http://127.0.0.1:8788/health` (Binance, read-only)

## Repo Runtime Files

- `package.json`
- `scripts/start-app.ps1`
- `scripts/stop-app.ps1`
- `vite.config.ts`
- `mt5_bridge/server.mjs`
- `mt5_bridge/headlessTrader.mjs`
- `mt5_bridge/headless-config.json`

## Common Failure Patterns

### Frontend up, runtime stale

Usually caused by:

- headless config not reloaded
- browser/local storage state rewriting config
- frontend label mismatch with symbol profile behavior

### Bridge healthy, trading behavior unchanged

Check:

- `symbolProfiles` in `/api/mt4/headless/status`
- whether `getEffectiveAutoConfig()` uses the symbol profile you changed

### Restart succeeded but nothing changed

Check:

- local cached settings in the app
- whether startup sync rewrote `headless-config.json`
- whether the top-level `auto` block differs from `symbolProfiles`

### Bridge returns 403

Request guard, not a bridge bug. See `mt4-bridge-diagnostics` > Request Guard. Usually the app was opened on an origin other than `127.0.0.1:3000` / `localhost:3000`.

### Bridge still on 0.0.0.0 after pulling code

`netstat -ano | grep -E ":878[78] .*LISTEN"` shows `0.0.0.0`: the process predates the loopback guard. Restart with `app:down` / `app:up` at a safe moment.

### One tab shows "stopped because of an error"

`PanelErrorBoundary` caught a render error in that panel only. The message and component stack are in the browser console; bridge-side jobs keep running.
