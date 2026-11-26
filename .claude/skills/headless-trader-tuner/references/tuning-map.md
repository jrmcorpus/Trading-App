# Tuning Map

## Main Execution Files

- `mt5_bridge/headlessTrader.mjs`
- `mt5_bridge/headless-config.json`
- `src/components/TradingAssistant.tsx` (component, effects, order flow)
- `src/components/tradingAssistant/model.ts` (types, `AUTO_TRADE_DEFAULTS`, `HEADLESS_*` thresholds, `MANAGED_SYMBOLS`, managed presets, pure helpers such as `getScalpTrendBias`)
- `src/utils/orderDeduplication.ts` (client-side per-symbol cooldown; symbols normalised to upper case)

## Runtime Hotspots

- `getEffectiveAutoConfig()`
- `getEffectiveProtectConfig()`
- `generateTradeSignal()`
- `buildAutoOrderPlan()`
- `evaluateTradeCandidate()`
- `buildMissingProtectionPlan()`

## Validation

- `npm.cmd run check`
- `npm.cmd run test:safety` (lot sizing, min-lot clamp, dedup cooldown, bridge guard)
- `node --check mt5_bridge/headlessTrader.mjs`
- `npm.cmd run app:down`
- `npm.cmd run app:up`
- `Invoke-RestMethod http://127.0.0.1:8787/api/mt4/headless/status`

## Common Drift Pattern

Code can look updated while runtime stays old because:

- `headless-config.json` still has stale values
- startup sync writes old local settings back into config
- top-level `auto` block differs from `symbolProfiles`
- UI diagnostics were patched but runtime logic was not
- a frontend default was edited in `TradingAssistant.tsx` but the constant now lives in `tradingAssistant/model.ts`

## Hook Pitfall

`TradingAssistant.tsx` has 13 effects marked `TODO(split)` with missing deps. Do not "fix" them by adding the missing functions to the dependency array: the callees are recreated every render, so effects such as headless config sync would fire on every render and flood the bridge. Wrap the callee in `useCallback` first.
