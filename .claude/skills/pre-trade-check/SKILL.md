---
name: pre-trade-check
description: Check a planned MT4 trade before placing it in the Trading-App - position size from risk % using the broker's tick value, reward/risk and breakeven win rate, min-lot over-risk on small accounts, and the bridge's dry-run risk policy (allowed symbol, SL/TP, max lots, open-trade limit, cooldown, daily loss). Use when the user asks "should I take this trade", "what lot size", or gives an entry/SL/TP. Never places the order.
---

# Pre-Trade Check

Answer "is this trade within my rules, and what size?" before the user clicks anything. This skill never executes: it must not call `/orders/prepare` or `/orders/confirm`, and must not change headless config.

## Inputs

Symbol, side, entry, stop loss, take profit. Risk % defaults to 1 (the app's default). If the user gives only a zone or a direction, ask for the exact stop: a trade without a stop is not checkable.

## Run

```bash
node .claude/skills/pre-trade-check/scripts/pretrade.mjs --symbol GOLD --side BUY --entry 2410.5 --sl 2404 --tp 2423 --risk 1
```

Options: `--balance N` (skip the account read), `--min-lot 0.01`, `--lot-step 0.01`, `--bridge http://127.0.0.1:8787/api/mt4`.

The script:

- reads balance (`GET /account`) and the broker symbol spec (`GET /symbols?symbol=`; the bridge resolves suffixes like `GOLDm#`),
- sizes the position as `risk$ / (|entry - SL| / tickSize * tickValue)`, floored to the lot step,
- calls `POST /orders/policy-check`, the bridge's dry-run evaluation of the same rules `prepare` enforces. It reads open positions and the live price and writes nothing.

## How to report

Lead with a verdict: **Within rules**, **Within rules but over-risk at min lot**, or **Blocked**.

Then a small table: lots, actual risk $ and % of balance, R:R, breakeven win rate, each failed policy check with its detail.

Call out explicitly:

- `sizing.belowMinLot: true`: the planned risk cannot be met; the broker minimum lot risks `minLotRiskPct`% instead. On a micro account this is the most common way a "1% trade" becomes a 5%+ trade. Suggest a tighter, structure-based stop or skipping the trade, never a bigger risk %.
- R:R below the active profile's `minRR` (from `mt5_bridge/headless-config.json`) or below 1.
- Any policy check with `ok: false`, quoted as the bridge reported it.
- Bridge errors: if `spec` or `policy` has `error`, say which part could not be checked. Do not guess tick values.

If the trade passes, the user places it in the app (Trading Assistant order flow), which re-runs the same policy. Do not offer to place it.

Not financial advice: this checks the trade against the user's own rules and arithmetic only.
