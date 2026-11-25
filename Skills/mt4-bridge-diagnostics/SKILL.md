---
name: mt4-bridge-diagnostics
description: Diagnose MT4 bridge data and API problems for this repo. Use when candles, ticks, open positions, history, pending-order visibility, symbol resolution, or broker-specific MT4 exports do not match the web app or expected execution behavior.
---

# MT4 Bridge Diagnostics

Use this skill to isolate whether a problem comes from MT4 export, bridge parsing, symbol resolution, or frontend consumption.

## Workflow

1. Read [references/bridge-surface.md](references/bridge-surface.md) when you need the endpoint map and file ownership.
2. Start from the live bridge endpoints before editing code.
3. Compare the same symbol across:
   - candles
   - ticks
   - open positions
   - history
   - symbol specs
4. If values disagree, determine whether the mismatch is:
   - exporter-side
   - bridge parse / resolution
   - frontend display

## Core Rules

- Verify broker symbol family consistency first for metals and custom broker symbols like `GOLDm#`.
- Treat pending-order absence carefully: this repo historically exposes open positions, not all pending orders.
- When diagnosing a UI issue, confirm whether the bridge data itself is wrong before patching React code.
- Use exact endpoint output and exact symbol names in conclusions.

## Request Guard (since 2026-11-25)

Both bridges use `shared/localGuard.mjs`. Before blaming MT4 or symbol resolution, rule out the guard:

- `403 {"error":"Origin not allowed"}`: the browser origin is not in `BRIDGE_ALLOWED_ORIGINS` (default `http://127.0.0.1:3000`, `http://127.0.0.1:3000`). Common cause: Vite on another port, or opening the app via a LAN IP.
- `403 {"error":"Host not allowed"}`: the request reached the bridge with a non-loopback `Host`. Use `127.0.0.1`, or add the host to `BRIDGE_ALLOWED_HOSTS`.
- Connection refused from another machine is expected: bridges bind `127.0.0.1` unless `BRIDGE_HOST` is set.
- A bridge still listening on `0.0.0.0` (check `netstat -ano | grep 8787`) is running pre-guard code and needs a restart.
- Never "fix" a 403 by widening origins to `*`: anyone who can reach the bridge can place trades.

## Safe Sandbox For Bridge Experiments

Never start a second bridge against the live `headless-config.json` (auto-trading may be on, and two instances would double-trade). Instead:

```bash
sed -E 's/"enabled"\s*:\s*true/"enabled": false/g' mt5_bridge/headless-config.json > $SCRATCH/headless-off.json
MT5_BRIDGE_PORT=18787 MT4_HEADLESS_CONFIG_FILE=$SCRATCH/headless-off.json \
  MT4_BRIDGE_FILES_DIR=$SCRATCH/mt4_sandbox MT5_TRADING_ENABLED=false node mt5_bridge/server.mjs
```

The empty `mt4_sandbox` dir guarantees no command file reaches the terminal; confirm it is still empty afterwards. Use `curl -m 4`: `/health` can hang while the native MT5 probe waits, so prefer `/api/mt4/policy-events` or `/api/mt4/symbols` as liveness checks. Stop only the sandbox PID.

## Common Questions To Answer

- Are candles and ticks coming from the same broker symbol?
- Is the UI reading `GOLD`, `GOLD#`, or `GOLDm#`?
- Is a manual MT4 order missing because it is still pending?
- Is the bridge exporting only filled positions?
- Did the EA export the expected CSV files?
- Is a 403 coming from the request guard rather than the bridge route?

## Deliverable

Return:

- which bridge endpoint or export is wrong
- which symbol resolution path won
- whether the issue is MT4, bridge, or UI
- the narrowest file that should be patched
