---
name: trade-review
description: Review closed MT4 trades from the Trading-App bridge - win rate, expectancy, profit factor, drawdown, loss streaks, missing stops - split by headless strategy tag (gold-overnight-scalp, eth-trend-pullback, ai-auto) versus manual, by symbol, side and hour. Use for "how did my bot do", "review my trades", weekly/daily review, or before tuning a strategy. Read-only.
---

# Trade Review

Turn closed trades into a short, honest review. Read-only: never place, modify or close orders, and never change config here (tuning is `headless-trader-tuner`).

## Steps

1. Get the numbers with the script (deterministic; do not recompute by hand):

   ```bash
   node .claude/skills/trade-review/scripts/trade-stats.mjs --days 7
   node .claude/skills/trade-review/scripts/trade-stats.mjs --days 30 --symbol GOLD
   node .claude/skills/trade-review/scripts/trade-stats.mjs --tag gold-overnight-scalp --format json
   ```

   It reads `GET http://127.0.0.1:8787/api/mt4/history`. If the bridge is down or slow, use the EA export directly: `--file "<MT4_BRIDGE_FILES_DIR>\bridge_history.csv"` (path from `.env.local`; print only that one variable, never the whole file).

2. Read the policy limits the trades should have respected: `MT4_DAILY_LOSS_LIMIT_PCT`, `MT4_MAX_LOT_PER_ORDER`, `MT4_REQUIRE_SL_TP` in `.env.local`, and per-profile `riskUsd`, `minRR`, `minConfidence` in `mt5_bridge/headless-config.json` (`symbolProfiles`).

3. For losing groups, look at what blocked or allowed entries: `GET /api/mt4/policy-events?limit=50`.

## How to judge

- **Sample size first.** Under 30 trades in a group (marked `*`), say the result is not yet evidence. Do not recommend loosening or tightening a gate on it.
- **Expectancy and profit factor over win rate.** A 40% win rate with 2:1 winners is fine; a 70% win rate with expectancy below zero is not.
- **Rule breaks are findings regardless of profit:** any `No SL` count, a worst day beyond the daily loss limit, lots above max.
- **Compare bot vs manual.** If `manual` underperforms the bot profiles, say so plainly; that is the discipline signal.
- **Hour table:** only call out an hour bucket when it has enough trades and clearly differs.
- Native MT5 mode `profit` already includes swap and commission; CSV mode (MT4 EA) is order profit only. State which source was used.

## Output

1. One-line verdict (net, expectancy, trades, period).
2. The script's overall and by-strategy tables.
3. Up to three findings, each with the number that supports it and one concrete next step (e.g. "run `pre-trade-check` before manual GOLD entries", "review `eth-trend-pullback` minRR after 30 more trades").
4. What was not checked (e.g. bridge down, open positions excluded).

No predictions, no "guaranteed" language; this is a review of past results, not financial advice.
