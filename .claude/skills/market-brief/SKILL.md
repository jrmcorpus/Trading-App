---
name: market-brief
description: Pre-session market brief for the Trading-App watchlist (default GOLD, ETHUSD) - multi-timeframe trend from EMA20/50/200, RSI, ATR, nearest swing levels in ATRs, plus bridge news/catalysts and open positions, framed against the headless bias/setup/entry stack. Use for "morning brief", "what's the market doing", "brief me before London/NY", or before enabling auto-trading. Read-only.
---

# Market Brief

A short, numbers-first picture of the watchlist before a session. Read-only: no orders, no config changes.

## Steps

1. Structure (deterministic):

   ```bash
   node .claude/skills/market-brief/scripts/brief.mjs --symbols GOLD,ETHUSD --timeframes H4,H1,M15
   ```

   Match the app's stack: classic mode is Bias H4 / Setup H1 / Entry M15-M1; `SCALP_M15` uses a trend frame plus M15 entry (see `formatTrendStackLabel` in `src/components/tradingAssistant/model.ts`). Use the symbols the user names, otherwise the managed symbols (`MANAGED_SYMBOLS`).

2. Catalysts: `GET http://127.0.0.1:8787/api/mt4/market-intel?symbols=GOLD,ETHUSD&limit=6`. Flag high-impact items (NFP, CPI, FOMC are the keywords the headless news guard uses).

3. Exposure: `GET /api/mt4/orders/open` and `GET /api/mt4/headless/status` (is auto on, which profiles). A brief that ignores open risk is incomplete.

## Writing the brief

Per symbol, three to five lines:

- **Alignment:** H4/H1/M15 trend labels, and whether they agree. Disagreement means "no clean setup" and that is a valid conclusion.
- **Room to move:** ATR14 on the entry frame and distance to swing high/low in ATRs. Under ~1 ATR to the opposing level means poor reward/risk for a new entry in that direction.
- **Momentum:** RSI14 only as context (above 70 / below 30 = stretched), never as a signal by itself.
- **Catalysts:** times in UTC and in the user's session.
- **Open risk:** positions on the symbol, and whether headless auto would also trade it.

End with a watch list, not trade calls: "GOLD: wait for H1 to realign with H4 up; invalid below 2398 (swing low)". Levels must come from the script output. If a timeframe errored or has `insufficient data`, say so instead of filling the gap.

For a specific entry, hand off to `pre-trade-check`. No predictions or certainty language; this is not financial advice.
