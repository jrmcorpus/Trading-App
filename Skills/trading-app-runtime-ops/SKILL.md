---
name: trading-app-runtime-ops
description: Operate and verify the local Trading-App runtime. Use when Codex needs to start or stop the app, confirm the frontend and MT4 bridge are healthy, check whether headless trading is running, inspect runtime drift after config changes, or validate that local changes are active in the live app instead of only on disk.
---

# Trading App Runtime Ops

Use this skill to manage the local runtime for this repo.

## Workflow

1. Read [references/runtime-checklist.md](references/runtime-checklist.md) when you need the full command and endpoint surface.
2. Prefer `npm.cmd run app:up` and `npm.cmd run app:down` over manual process management.
3. After any restart or config change, verify all three surfaces:
   - frontend
   - bridge
   - headless runtime
4. Report live status with exact endpoints and the current effective runtime state.

## Core Rules

- Treat runtime verification as mandatory after changing:
  - `src/components/TradingAssistant.tsx`
  - `mt5_bridge/server.mjs`
  - `mt5_bridge/headlessTrader.mjs`
  - `mt5_bridge/headless-config.json`
- Prefer endpoint truth over UI assumptions.
- If `app:up` needs escalation because of sandbox restrictions, request it and then verify the runtime after the command completes.
- When the frontend or bridge comes back with stale behavior, check whether local cached settings or headless config sync rewrote the intended values.
- Before restarting, check whether headless auto is live (`/api/mt4/headless/status`). A restart interrupts protection of open positions; tell the user and let them choose the moment.
- Never launch a second bridge or a test browser against the live bridge ports. For experiments use the sandbox in `mt4-bridge-diagnostics`; for UI render checks use the dead-port preview below.
- Run `npm run check` (type-check, lint, JS tests, build) before any restart that ships code changes.

## UI Render Smoke Test (no live side effects)

Python Playwright is not installed on this machine; headless Edge works:

```bash
npm run build
MT5_BRIDGE_PORT=1 BINANCE_BRIDGE_PORT=2 npx vite preview --port 4173 --strictPort --host 127.0.0.1   # background
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --disable-gpu \
  --user-data-dir=$SCRATCH/edge-profile --enable-logging=stderr --v=0 \
  --virtual-time-budget=8000 --dump-dom http://127.0.0.1:4173/ > dom.html 2> edge.log
```

Dead proxy ports mean the page cannot reach live bridges. Pass when `edge.log` has no `Uncaught`/`TypeError`/`ReferenceError`, `dom.html` contains `Watchlist Signal Board` and `Bridge Offline` (assistant mounted), and no `stopped because of an error` (PanelErrorBoundary). Stop the preview by its port's PID only.

## Minimum Verification

Run enough checks to answer these questions:

- Is the frontend serving?
- Is the bridge healthy?
- Is headless auto enabled and running?
- Is headless protect enabled and running?
- Does the reported live config match the change that was just made?

## Deliverable

Return:

- whether the stack is up
- which endpoints were checked
- whether the live runtime matches the intended change
- any mismatch between code on disk and runtime state
