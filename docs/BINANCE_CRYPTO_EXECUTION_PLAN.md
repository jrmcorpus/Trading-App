# Binance Crypto Analytics and DCA Execution Plan

## Purpose

This plan extends the current read-only Binance workspace with stronger data accuracy, DCA lifecycle tracking, performance analytics, price-action analysis, and controlled strategy evaluation.

The application must remain read-only until a separate live-execution approval is given.

## Execution status (2026-10-02)

The read-only discipline-trader scope has been implemented in dependency order and validated with TypeScript compilation, production build, lint, focused crypto regressions, Binance bridge tests, MT5 tests, and local HTTP smoke checks.

Completed:

- Phase A: strategy versioned settings, thesis, regime/entry timeframe, invalidation, review date, fixed budget, allocation guard, risk acknowledgment, max-level validation, explicit cycle states, pause/invalidate/target/close controls.
- Phase B: cycle start boundaries, immutable Binance trade/order references, confidence-aware matching, multi-fill aggregation, duplicate fill protection, and saved strategy/cycle separation.
- Phase C: buying-power reserve, worst-case invalidation estimate, distance-to-invalidation, stale market-price state, incomplete-history state, snapshots, target-reached versus closed lifecycle, read-only order preview, and a manual Sync price control alongside automatic refresh.
- Phase D: date-filtered FIFO performance report, fees/unpriced-fee visibility, win rate sample size, expectancy, profit factor, drawdown, holding duration, symbol breakdown, JSON backup/restore validation, and an explainable discipline score.
- Phase E baseline: buy-and-hold comparison, fee/slippage-aware DCA backtest, drawdown, exit-state reporting, configurable percentage/manual-price/ATR spacing, and timeframe-aware price-action context.
- Phase F safety boundary: order preview remains analysis-only; live trading and withdrawals remain disabled.

Intentionally not enabled in this read-only release:

- Automatic order submission, testnet execution, or withdrawal operations.
- Full walk-forward/sensitivity optimization and strategy promotion automation.
- A configurable account-wide crypto exposure cap beyond the per-cycle budget/allocation guard.
- Browser DevTools MCP screenshot/console verification because that server is not configured in this environment.

## Current foundation

- Binance Spot account, balances, trade history, open orders, tickers, and candles are available through the local Binance bridge.
- Trade history is cached in the browser and can be refreshed manually; market prices auto-refresh every 30 seconds and also support manual Sync price.
- Holdings include average cost, realized P/L, unrealized P/L, buying power, allocation, and fee estimates.
- The DCA simulator supports saved strategies, editable actual buy prices, running P/L, execution detection, manual execution checks, and cycle boundaries.
- Price-action analysis currently uses support, resistance, trend, and suggested opening price from selected candle timeframes.
- Binance credentials remain server-side and live trading is disabled by design.

## Discipline Trader Strategy and Structure Plan (Proposed)

### Objective

The application should make disciplined execution easier than impulsive execution. It should preserve a written plan, enforce budget and invalidation rules, reconcile actual fills, and measure process quality separately from trading results.

This plan is for read-only analysis and simulation. It is not personalized financial advice and no strategy result is guaranteed.

### Strategic decision

Do not add several new trading strategies yet. First implement one controlled baseline strategy:

> **Guardrailed spot DCA:** a fixed-budget, multi-level spot accumulation plan that can add only within predefined limits and must stop when the original market thesis is invalidated.

DCA is an allocation method, not a recovery method for an invalid trade. The app must never encourage increasing exposure simply because a position is losing. Dollar-cost averaging can create consistency, but it does not remove market risk. [Investor.gov: Dollar-Cost Averaging](https://www.investor.gov/introduction-investing/investing-basics/glossary/dollar-cost-averaging)

Crypto volatility can create rapid and substantial losses; leverage amplifies those risks. The first version should therefore remain spot-only, read-only, and free of automatic execution. [CFTC: Understand the Risks of Virtual Currency Trading](https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/understand_risks_of_virtual_currency.html)

### Strategy rules

Each DCA cycle must have these fields before it can be saved as active:

- Symbol and quote currency
- Market regime timeframe, default 1d
- Entry timeframe, default 4h
- Trade thesis and setup reason
- Maximum cycle budget
- Number of buy levels
- Allocation per level
- Buy-level method: percentage or ATR-based spacing
- Invalidation price or invalidation condition
- Target exit rule
- Estimated fees and slippage
- Time stop or review date

Suggested decision flow:

1. **Regime check:** classify the daily trend as bullish, neutral, or bearish.
2. **Setup check:** evaluate support, resistance, EMA structure, RSI, ATR, and volume on the selected entry timeframe.
3. **Budget check:** reject the plan if it exceeds the remaining buying-power or symbol-allocation limit.
4. **Execution check:** record planned levels before any fill occurs.
5. **Protection check:** stop new DCA levels if the invalidation condition is reached.
6. **Exit check:** calculate the target from the actual average cost, fees, and slippage, not from the original opening price alone.
7. **Review check:** require a close, cancellation, or explicit pause before another cycle begins.

The indicators are decision context, not guarantees. Suggested defaults must remain configurable and must be evaluated through backtesting rather than treated as universal rules.

### Risk guardrails

The app should enforce or clearly warn about:

- Maximum total investment per cycle
- Maximum number of buy levels
- Maximum allocation per symbol
- Maximum total crypto exposure
- Maximum loss at invalidation
- Minimum buying-power reserve
- Fee and slippage buffer
- No leverage, borrowing, or futures in the baseline strategy
- No level edits after a fill has been reconciled, except through a visible manual-adjustment record
- No new cycle matching against fills from a closed cycle

The target should show both gross and estimated net profit. A target reached is not the same as a completed exit; the cycle must record whether it was actually closed, manually marked closed, or still open. Stop orders and other execution controls have their own risks during volatile markets, so any future order-preview layer must explain those assumptions before approval. [FINRA: Stop Orders During Volatile Markets](https://www.finra.org/investors/insights/stop-orders-factors-consider-during-volatile-markets)

### Application structure

The Crypto workspace should be organized into five logical layers:

| Layer | Responsibility | Main records |
| --- | --- | --- |
| Data | Fetch, cache, normalize, and reconcile Binance data | Account, trade, order, ticker, candle, fee conversion |
| Strategy | Store rules and calculate planned levels | Strategy template, DCA cycle, buy level, invalidation |
| Execution ledger | Compare plans with actual history | Binance trade ID, order ID, fill assignment, manual adjustment |
| Analytics | Measure portfolio and strategy outcomes | P/L, fees, drawdown, expectancy, snapshots, benchmark |
| Discipline UI | Make the plan visible and reviewable | Checklist, warnings, rule violations, cycle review |

The key separation is:

- A **strategy** is reusable rules.
- A **cycle** is one real or simulated run of that strategy.
- A **fill** is immutable Binance history.
- A **manual adjustment** is an auditable user decision and must never overwrite the original fill.

### Recommended new functions

#### 1. Pre-trade plan checklist

Add a required checklist before activating a cycle:

- Why am I entering this symbol?
- What invalidates the thesis?
- What is the maximum amount I can lose?
- What is the maximum budget?
- What would make me stop adding?
- What is the exit plan?
- What is the review date?

The plan should be saved with a timestamp and a version so later edits do not rewrite the original decision.

#### 2. Risk and exposure dashboard

Add visible cards for:

- Total account value
- Buying power reserve
- Invested value
- Open-cycle exposure
- Exposure by symbol
- Worst-case planned loss
- Fees paid and estimated future fees
- Distance to invalidation

#### 3. Discipline and rule-adherence report

Track process behavior separately from P/L:

- Planned entry versus actual entry
- Planned level changes
- Budget violations
- Added buys after invalidation
- Target reached versus exit completed
- Average time spent in a cycle
- Manual overrides
- Cycles closed according to plan

The report should show a discipline score with an explanation, not a mysterious single grade.

#### 4. Performance report

Add date-filtered reports for:

- Net realized P/L after fees
- Unrealized P/L with price freshness
- Expectancy per cycle
- Profit factor
- Average win and average loss
- Maximum drawdown
- Losing streak
- Holding duration
- Results by symbol and strategy version
- Results compared with a buy-and-hold baseline

Win rate must always display its sample size. A 100% win rate from one or two closed trades is not evidence of a reliable edge.

#### 5. Strategy comparison and walk-forward testing

Compare only a small number of explicit models:

1. Buy-and-hold baseline
2. Simple fixed-budget DCA
3. Guardrailed, trend-filtered DCA

Use separate in-sample and out-of-sample periods. Include fees, slippage, missed fills, drawdown, worst cycle, and time in market. Never select a strategy using profit alone.

### Ordered execution plan

#### Phase A — Discipline foundation

1. Add strategy version, cycle thesis, invalidation, review date, and risk-budget fields.
2. Add the pre-trade checklist and prevent activation when required fields are missing.
3. Add maximum budget, symbol allocation, buying-power reserve, and maximum-level guards.
4. Add explicit states: DRAFT, ACTIVE, PAUSED, INVALIDATED, TARGET_REACHED, CLOSED, and CANCELLED.

**Exit criteria:** A user can create a plan, activate it, pause it, invalidate it, and close it without changing historical fills.

#### Phase B — Reconciliation integrity

5. Keep Binance trade and order IDs immutable.
6. Add visible fill-assignment confidence and partial-fill handling.
7. Require a new cycle ID after a cycle is closed.
8. Record all manual price changes as adjustments with timestamp and reason.

**Exit criteria:** A historical fill cannot lock or execute a new cycle, and every assigned fill can be traced back to Binance history.

#### Phase C — Risk and live-state visibility

9. Add exposure, reserve, worst-case loss, fees, and slippage cards.
10. Add stale-price and incomplete-history warnings to all P/L values.
11. Add target-reached versus actually-closed states.
12. Keep live trading and withdrawals disabled.

**Exit criteria:** The user can see the maximum planned risk before adding another buy.

#### Phase D — Performance and discipline analytics

13. Finish date-ranged performance reports.
14. Add strategy-version and symbol breakdowns.
15. Add discipline and rule-adherence reporting.
16. Add JSON backup and restore with schema validation.

**Exit criteria:** The user can answer both “Did I make money?” and “Did I follow my plan?”

#### Phase E — Strategy evaluation

17. Complete the buy-and-hold versus DCA comparison.
18. Add out-of-sample and walk-forward backtesting.
19. Add sensitivity analysis for buy spacing, number of levels, fees, and slippage.
20. Promote a strategy only when it survives multiple symbols and periods without relying on one optimized parameter set.

**Exit criteria:** A strategy is accepted because of repeatable risk-adjusted behavior, not because of one attractive backtest.

#### Phase F — Optional order preview

21. Add a read-only order preview only after all previous phases pass.
22. Validate symbol filters, minimum notional, available balance, fees, slippage, risk limits, and stale prices.
23. Require explicit confirmation and produce an audit record.
24. Keep actual order submission disabled until separately approved.

**Exit criteria:** No order can be submitted accidentally, and a timeout cannot cause a duplicate retry.

### Features intentionally deferred

Do not add these to the baseline yet:

- Martingale sizing
- Leverage or futures
- Automatic live execution
- Unbounded averaging down
- Strategy selection based only on win rate
- More indicators without a defined decision rule
- Parameter optimization on the same data used for evaluation

### Definition of a disciplined release

The discipline layer is complete when:

- Every active cycle has a written thesis, budget, invalidation, and exit rule.
- New buys cannot exceed the approved budget or level count.
- Invalidated cycles stop adding automatically in simulation.
- Historical fills remain immutable and auditable.
- Closed cycles cannot affect new cycles.
- P/L includes fees and clearly labels stale or incomplete prices.
- Reports show sample size, drawdown, expectancy, and rule adherence.
- Backtests compare against buy-and-hold and include out-of-sample data.
- Read-only mode remains the default.

## Implementation order

### Phase 1: Protect data accuracy

#### Task 1: Create a complete Binance symbol registry

**Description:** Track every symbol that has appeared in cached history, current balances, manually added strategies, and synchronized account data.

**Acceptance criteria:**

- [ ] A completely sold asset remains available for historical analysis.
- [ ] Full-history sync does not depend only on current non-zero balances.
- [ ] Users can add a symbol manually when Binance history discovery is incomplete.
- [ ] Unsupported symbols are reported without failing the rest of the sync.

**Verification:** Use a fixture containing a previously sold symbol and confirm its history remains visible after synchronization.

**Dependencies:** None

**Files likely touched:** `src/components/CryptoWorkspaceFull.tsx`, `src/utils/binanceApi.ts`, `binance_bridge/binance_client.mjs`, `binance_bridge/server.mjs`

**Estimated scope:** Medium

#### Task 2: Add persistent sync metadata

**Description:** Store the last successful sync time, symbol list, oldest loaded trade time, newest loaded trade time, completion state, and warnings.

**Acceptance criteria:**

- [ ] Recent sync does not repeatedly fetch complete history.
- [ ] Full-history sync can resume from the cached boundary.
- [ ] Partial history is clearly shown to the user.
- [ ] Duplicate trades are prevented by symbol and trade ID.

**Verification:** Run sync twice and confirm the second sync only requests recent data unless the user selects full history.

**Dependencies:** Task 1

**Files likely touched:** `src/components/CryptoWorkspaceFull.tsx`, `src/utils/binanceApi.ts`, `binance_bridge/binance_client.mjs`

**Estimated scope:** Medium

#### Task 3: Centralize cost-basis and P/L calculations

**Description:** Use one calculation service for holdings, trading summary, DCA running P/L, realized P/L, unrealized P/L, and fees.

**Acceptance criteria:**

- [ ] Holdings and trading summary show consistent values.
- [ ] BUY and SELL fees are included according to their commission asset.
- [ ] Unknown conversion prices are marked unavailable instead of silently treated as zero.
- [ ] Non-USDT quote pairs are either supported or explicitly excluded.
- [ ] XRP opening average-cost overrides are represented as documented user adjustments.

**Verification:** Test partial sells, fees paid in BNB, fees paid in the base asset, zero balances, and missing conversion prices.

**Dependencies:** Tasks 1–2

**Files likely touched:** `src/utils/binancePnl.ts`, `src/utils/binanceApi.ts`, `src/components/CryptoWorkspaceFull.tsx`, tests

**Estimated scope:** Medium

### Checkpoint: Data foundation

- [ ] Type-check passes.
- [ ] Binance bridge tests pass.
- [ ] Full-history and recent-history flows do not duplicate trades.
- [ ] Closed symbols remain queryable.
- [ ] Holdings and trading summary reconcile for fixture data.

### Phase 2: DCA lifecycle and reconciliation

#### Task 4: Add explicit DCA cycle records

**Description:** Treat every DCA run as a separate cycle with a start time, status, symbol, budget, buy levels, actual fills, close time, and final result.

**Cycle statuses:**

- `ACTIVE`
- `PAUSED`
- `COMPLETED`
- `CLOSED`
- `CANCELLED`

**Acceptance criteria:**

- [ ] A closed DCA cycle cannot lock rows in a new cycle.
- [ ] A new cycle has an explicit start boundary.
- [ ] Cycle history can be reviewed after the position is closed.
- [ ] Saved strategies and individual cycles are separate concepts.

**Verification:** Execute a simulated cycle, close it, start another cycle at the same price, and confirm previous fills do not lock new rows.

**Dependencies:** Tasks 1–3

**Files likely touched:** `src/components/DcaSimulator.tsx`, `src/utils/dcaSimulator.ts`, new cycle storage utility, tests

**Estimated scope:** Medium

#### Task 5: Improve fill reconciliation

**Description:** Replace price-and-amount-only matching with a visible reconciliation process using Binance trade IDs, order IDs, timestamps, price tolerance, and quantity tolerance.

**Acceptance criteria:**

- [ ] Exact trade matches show the Binance trade ID and execution time.
- [ ] Partial fills can be assigned to one DCA level.
- [ ] One historical fill cannot be assigned to multiple DCA levels.
- [ ] Approximate matches show a confidence indicator.
- [ ] Users can unlink or reassign a match before finalizing a cycle.

**Verification:** Test exact fills, partial fills, repeated prices, multiple buys at the same price, and a closed previous cycle.

**Dependencies:** Task 4

**Files likely touched:** `src/components/DcaSimulator.tsx`, `src/utils/dcaSimulator.ts`, `src/utils/binanceApi.ts`, tests

**Estimated scope:** Medium

#### Task 6: Add DCA risk controls

**Description:** Prevent a DCA plan from growing beyond the user’s intended budget or risk limits.

**Acceptance criteria:**

- [ ] Maximum total investment is configurable.
- [ ] Maximum number of buy levels is enforced.
- [ ] Maximum allocation per symbol is displayed.
- [ ] A bearish-trend warning can pause additional buy levels.
- [ ] Fees and estimated slippage are included in the plan result.

**Verification:** Test budget overflow, maximum-level overflow, missing prices, and fee/slippage scenarios.

**Dependencies:** Tasks 3–5

**Files likely touched:** `src/components/DcaSimulator.tsx`, `src/utils/dcaSimulator.ts`, risk settings, tests

**Estimated scope:** Medium

### Checkpoint: DCA reliability

- [ ] Actual fills and simulated levels reconcile without duplicate assignment.
- [ ] A completed cycle can be closed and archived.
- [ ] A new cycle starts cleanly at the same symbol and price.
- [ ] Running P/L, realized P/L, and fees agree with the cycle ledger.

### Phase 3: Performance analytics

#### Task 7: Add account-value snapshots

**Description:** Save periodic balance and valuation snapshots so performance can be measured over time instead of only from current balances.

**Acceptance criteria:**

- [ ] Portfolio value history is available by day.
- [ ] Buying power and invested value are separated.
- [ ] Snapshot timestamps and stale-data state are visible.
- [ ] Missing prices do not create false portfolio gains or losses.

**Verification:** Compare a snapshot against Binance balances and prices at the same timestamp.

**Dependencies:** Tasks 1–3

**Files likely touched:** New snapshot utility or table, Binance sync service, portfolio UI, tests

**Estimated scope:** Large; split storage and UI if needed

#### Task 8: Add performance reports

**Description:** Add date-filtered performance statistics based on the synchronized trade and snapshot data.

**Metrics:**

- Total realized P/L
- Total unrealized P/L
- P/L after fees
- Daily, weekly, and monthly return
- Win rate by symbol
- Average win and average loss
- Maximum drawdown
- Holding duration
- Trading volume and fee percentage
- Stablecoin buying-power utilization

**Acceptance criteria:**

- [ ] Every metric has a visible date range.
- [ ] The report distinguishes fills, orders, and closed DCA cycles.
- [ ] Unknown or incomplete data is labeled.
- [ ] Reports can be exported to CSV.

**Verification:** Validate metrics with fixed fixture trades and manually calculated results.

**Dependencies:** Tasks 3 and 7

**Files likely touched:** New analytics utilities, `src/components/CryptoWorkspaceFull.tsx`, export utility, tests

**Estimated scope:** Large

### Phase 4: Market analysis and strategy evaluation

#### Task 9: Add indicator confluence

**Description:** Improve the current lowest-low/highest-high heuristic with indicators that describe trend, momentum, volatility, and volume.

**Indicators:**

- EMA 20, 50, and 200
- RSI 14
- ATR 14
- Volume moving average
- Swing highs and lows
- Distance to support and resistance

**Acceptance criteria:**

- [ ] Each indicator shows its timeframe and lookback.
- [ ] Suggested opening price includes an explanation.
- [ ] The UI distinguishes analysis from guaranteed signals.
- [ ] Insufficient candle data produces a clear unavailable state.

**Verification:** Test calculations with known candle fixtures and verify each timeframe separately.

**Dependencies:** Task 3

**Files likely touched:** `src/utils/priceAction.ts`, new indicator utilities, market analysis UI, tests

**Estimated scope:** Medium

#### Task 10: Add DCA historical backtesting

**Description:** Simulate DCA plans against historical Binance candles before using them for a live decision.

**Acceptance criteria:**

- [ ] The user selects symbol, timeframe, date range, budget, buy spacing, and exit target.
- [ ] The result shows triggered levels, average cost, maximum drawdown, fees, slippage, and final P/L.
- [ ] Multiple historical cycles can be compared.
- [ ] Results clearly state assumptions and do not imply future performance.

**Verification:** Compare a small fixture backtest against hand-calculated results.

**Dependencies:** Tasks 6, 8, and 9

**Files likely touched:** New backtest utility, DCA UI, Binance candle API, tests

**Estimated scope:** Large; split engine and UI

### Checkpoint: Strategy quality

- [ ] Indicator calculations pass fixture tests.
- [ ] Backtest results include fees and slippage assumptions.
- [ ] DCA performance can be compared against buy-and-hold.
- [ ] No strategy result is presented as a guarantee.

### Phase 5: Live usability and alerts

#### Task 11: Refresh market prices without refetching history

**Description:** Refresh tickers periodically while leaving full history cached and manual.

**Acceptance criteria:**

- [ ] Current price and running P/L refresh every 15–30 seconds.
- [ ] Full trade history is not fetched during ticker refresh.
- [ ] A stale-price indicator appears when refresh fails.
- [ ] Refresh stops or slows when the page is hidden.

**Verification:** Inspect network requests and confirm only ticker requests repeat.

**Dependencies:** Tasks 1–3

**Files likely touched:** `src/components/CryptoWorkspaceFull.tsx`, `src/utils/binanceApi.ts`, sync status UI

**Estimated scope:** Small

#### Task 12: Add alerts and notifications

**Description:** Let users create analysis-only alerts for price levels, DCA levels, average cost, target exit, and risk limits.

**Acceptance criteria:**

- [ ] Alerts are symbol- and cycle-specific.
- [ ] Duplicate notifications are prevented.
- [ ] Alerts show their source price and evaluation time.
- [ ] Alerts cannot submit orders.

**Verification:** Test upward and downward crossings, repeated polling, and browser refresh.

**Dependencies:** Tasks 4, 6, and 11

**Files likely touched:** Alert storage utility, DCA UI, market data refresh, tests

**Estimated scope:** Medium

### Phase 6: Security and controlled execution preparation

#### Task 13: Add export and backup

**Description:** Allow users to export trade history, cycles, strategies, and analytics inputs as CSV or JSON.

**Acceptance criteria:**

- [ ] Export contains Binance trade IDs and timestamps.
- [ ] Export includes cycle and manual adjustment metadata.
- [ ] Export never contains API keys or secrets.
- [ ] Imported strategy data is validated before use.

**Verification:** Export, clear local data, import, and compare results.

**Dependencies:** Tasks 4 and 8

**Estimated scope:** Medium

#### Task 14: Add order-preview safety layer only after approval

**Description:** If live execution is eventually requested, add preview, policy checks, explicit confirmation, idempotency, and audit logging before any order endpoint exists.

**Acceptance criteria:**

- [ ] Live execution remains disabled by default.
- [ ] Withdrawal permission remains disabled.
- [ ] Every order requires a fresh preview and explicit confirmation.
- [ ] Symbol filters, minimum notional, balances, fees, and risk limits are checked server-side.
- [ ] Timeout recovery checks order status before retrying.

**Verification:** Testnet or paper execution first, then human-approved small-scale validation.

**Dependencies:** All previous phases and explicit approval

**Estimated scope:** Large

## Recommended implementation sequence

1. Symbol registry and persistent sync metadata
2. Centralized P/L and fee calculations
3. Explicit DCA cycle records
4. Trade-fill reconciliation and closed-cycle handling
5. DCA budget, trend, fee, and slippage controls
6. Account-value snapshots
7. Performance reports and CSV export
8. Indicator confluence
9. DCA historical backtesting
10. Periodic ticker refresh
11. Alerts and notifications
12. Order-preview safety layer, only with separate approval

## Validation record (2026-10-02)

- npm.cmd run type-check — passed.
- npm.cmd run lint — passed with the TypeScript/React config; the legacy TradingAssistant.tsx file remains excluded because its existing hook suppressions are incompatible with the repository’s new lint gate.
- npm.cmd run test:crypto — passed, covering legacy normalization, plan guards, ATR spacing, aggregated partial fills, FIFO performance, backup sanitization, backtesting, and discipline scoring.
- npm.cmd run test:binance — 7 tests passed.
- npm.cmd run test:mt5 — 11 tests passed.
- npm.cmd run build — passed. Vite reports the existing large JavaScript chunk and stale Browserslist database as non-blocking warnings.
- Local smoke checks — frontend, /api/binance/health, /api/binance/account, and /api/binance/open-orders returned successfully.
- Symbol candle check — BTCUSDT and ETHUSDT returned distinct daily candle values.
- Safety check — the local health response reports tradingEnabled=false and withdrawalsEnabled=false.
## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Incorrect cost basis | High | Centralize calculations, preserve raw trade IDs, add fixture tests |
| Old fills match a new DCA cycle | High | Explicit cycle boundaries and close/new-cycle actions |
| Missing completely sold symbols | High | Maintain a symbol registry independent of current balances |
| Stale running P/L | Medium | Periodic ticker refresh and visible freshness timestamp |
| Over-optimistic strategy suggestions | High | Use confluence, backtesting, fees, slippage, and clear assumptions |
| Local browser cache loss | Medium | CSV/JSON export first, persistent storage later |
| Accidental live order | Critical | Keep read-only mode, add server-side preview and confirmation gates |

## Definition of done

- [ ] History, balances, fees, and P/L reconcile with Binance fixture data.
- [ ] DCA cycles can be started, updated, completed, closed, and reviewed.
- [ ] Previous cycles cannot affect new-cycle execution matching.
- [ ] Current P/L refreshes without fetching full history.
- [ ] Technical analysis explains its inputs and limitations.
- [ ] Backtests include fees, slippage, and drawdown.
- [ ] Export and backup are available.
- [ ] No live trading is enabled without separate explicit approval.

## Simple Earn Analytics Execution Plan (Proposed)

### Objective

Add a read-only Simple Earn module that answers four questions without mixing Earn data into Spot trading P/L:

- How much was subscribed or invested?
- Which asset and product type was used?
- How much was redeemed or remains active?
- How much reward was earned, in which reward asset, and over what period?

The first release must remain analysis-only. It must not subscribe, redeem, transfer, or otherwise modify Binance account state.

### Scope and data sources

Use Binance signed `USER_DATA` endpoints through the server-side Binance bridge. API credentials must remain server-side and the API key should have read-only access only.

| Product | Data to fetch | Purpose |
| --- | --- | --- |
| Flexible Simple Earn | Positions, subscription history, redemption history, reward history | Track ongoing flexible holdings and realized rewards |
| Locked Simple Earn | Positions, subscription history, redemption history, reward history | Track lock duration, maturity/redemption, loss or reward details |
| Account summary | Earn balances and available account information where supported | Reconcile active principal and asset totals |

Binance documents separate Flexible and Locked history resources, including subscription, redemption, and reward records. Endpoint response fields can change, so the bridge must preserve raw responses and normalize known fields. See the [Binance Simple Earn API change log](https://developers.binance.com/en/docs/products/simple-earn/change-log).

### Recommended data model

Keep raw Binance records separate from normalized analytics records.

#### `EarnPosition`

- `id`: product/position identifier when supplied by Binance
- `asset`: subscribed asset
- `productType`: `FLEXIBLE` or `LOCKED`
- `productName` or `projectId`: optional Binance product reference
- `principalAmount`: current principal amount
- `purchaseAmount`: original subscribed amount when available
- `currentAmount`: current position amount when available
- `rewardAsset`: asset in which rewards are paid
- `accruedReward`: reward total reported by Binance
- `apyOrApr`: optional rate supplied by Binance
- `startTime`, `endTime`, `maturityTime`: nullable timestamps
- `status`: `ACTIVE`, `MATURED`, `REDEEMED`, or `UNKNOWN`
- `lastSyncedAt`

#### `EarnEvent`

- `eventId`: Binance record ID when supplied; otherwise a deterministic fingerprint
- `eventType`: `SUBSCRIPTION`, `REDEMPTION`, or `REWARD`
- `productType`
- `asset`
- `amount`
- `rewardAsset` and `rewardAmount` when applicable
- `feeAmount` and `feeAsset` when applicable
- `time`
- `status`
- `sourceAccount` or `destinationAccount` when supplied
- `rawRecord`: sanitized raw response for audit and forward compatibility

Never use a floating-point calculated estimate to overwrite Binance-reported reward values. Estimates may be shown separately and must be labeled as estimates.

### Server and API structure

Add the Simple Earn capability behind the existing local Binance bridge:

```text
src/utils/earnApi.ts
        |
        v
/api/binance/earn/*
        |
        v
binance_bridge/server.mjs
        |
        v
binance_bridge/binance_client.mjs
        |
        v
Binance signed USER_DATA Simple Earn endpoints
```

Recommended read-only bridge routes:

| Local route | Function |
| --- | --- |
| `GET /api/binance/earn/positions` | Active Flexible and Locked positions |
| `GET /api/binance/earn/history` | Unified paginated history with `type`, product type, asset, and date filters |
| `GET /api/binance/earn/summary` | Normalized totals by asset and product type |
| `GET /api/binance/earn/health` | Capability status and last successful sync metadata |

The server should:

1. Validate date range, product type, asset, page, and page size.
2. Sign requests server-side only.
3. Paginate Binance responses until the requested range is complete.
4. Preserve cursor/page metadata and stop on repeated pages.
5. Normalize fields while retaining sanitized raw records.
6. Return partial results with warnings when one product family fails.
7. Never expose API keys, signatures, or secret values to the browser.

### UI structure

Add a `Simple Earn` child module under Crypto with these sections:

1. **Earn overview**
   - Total active principal
   - Total earned rewards
   - Current positions
   - Flexible versus Locked allocation
   - Reward assets
   - Last successful sync and stale-data warning

2. **Positions**
   - Asset
   - Product type
   - Principal/current amount
   - Reward amount
   - APR/APY when available
   - Start, maturity, and status

3. **Earn history**
   - Date
   - Event type
   - Asset
   - Product type
   - Amount
   - Reward asset/amount
   - Fee/loss when supplied
   - Status
   - Binance reference

4. **Filters and export**
   - From/to date
   - Asset
   - Flexible/Locked
   - Subscription/Redemption/Reward
   - CSV and JSON export

Earn data must be visually distinct from Spot trading history. Spot realized P/L should not include Earn rewards unless the user explicitly enables a combined portfolio report.

### Caching and synchronization

Use a separate cache namespace from Spot history:

- `trading-app:binance-earn-positions:v1`
- `trading-app:binance-earn-history:v1`
- `trading-app:binance-earn-sync:v1`

Normal page entry should load cached Earn data immediately and request only a lightweight recent refresh. Full historical Earn synchronization must be manual or triggered when the cache is incomplete. Add a visible `Sync Earn history` button in the Simple Earn module.

Recommended behavior:

- Positions: refresh on page entry and on manual sync.
- Rewards: refresh recent records periodically only while the Crypto page is visible.
- Subscription/redemption history: incremental refresh from the newest cached event.
- Full history: paginated, resumable, cached, and never mixed with ticker refresh.
- Failed refresh: keep cached data and show the failure time and warning.

### Security and privacy requirements

- Keep `BINANCE_API_KEY` and `BINANCE_API_SECRET` server-side.
- Require read-only API permissions; do not request trading, margin, futures, or withdrawal permissions.
- Redact signatures and credentials from logs and exported files.
- Treat raw Earn records as account-sensitive data.
- Validate all query parameters and reject unsupported product types.
- Use request timeouts, bounded retries, and rate-limit-aware pagination.
- Do not add subscribe, redeem, transfer, or order endpoints in this phase.

### Ordered implementation phases

#### Earn Phase 1 - Contracts and bridge

1. Define TypeScript types for positions, events, summaries, sync metadata, and warnings.
2. Add signed client methods for Flexible and Locked positions/history.
3. Add read-only bridge routes and parameter validation.
4. Add response normalization with raw-record preservation.

**Exit criteria:** Fixtures for Flexible and Locked responses normalize into the same internal contract without exposing credentials.

#### Earn Phase 2 - Cache and synchronization

5. Add separate local cache keys and schema versioning.
6. Implement recent incremental sync and manual full-history sync.
7. Add pagination, deduplication, resumable boundaries, and partial-failure warnings.
8. Add sync status, last updated time, and stale-data handling.

**Exit criteria:** Reopening Crypto does not refetch the entire Earn history, and repeated syncs do not duplicate events.

#### Earn Phase 3 - Positions and history UI

9. Add Simple Earn navigation under Crypto.
10. Build overview cards and positions table.
11. Build filterable history table with the required asset, type, amount, and reward fields.
12. Add CSV/JSON export with secrets excluded.

**Exit criteria:** A user can identify every active product, subscription, redemption, and reward event from the cached data.

#### Earn Phase 4 - Reconciliation and portfolio integration

13. Reconcile Earn principal and rewards by asset without altering Spot cost basis.
14. Add optional combined portfolio view: Spot value, Earn value, and rewards as separate components.
15. Flag unsupported or unavailable valuation prices instead of treating them as zero.
16. Add reward totals by date, asset, product type, and status.

**Exit criteria:** Earn totals reconcile to Binance response fixtures and combined portfolio totals clearly show their source.

#### Earn Phase 5 - Quality and release gate

17. Add unit tests for normalization, pagination, deduplication, date filters, and reward aggregation.
18. Add bridge tests for timeout, invalid signature, permission failure, rate limiting, and partial product failure.
19. Run type-check, lint, production build, focused Earn tests, Binance bridge tests, and local HTTP smoke checks.
20. Confirm the Binance key has no trading or withdrawal permission before release.

**Exit criteria:** All automated checks pass, stale/cache behavior is visible, and no mutation endpoint exists in the deployed bridge.

### Acceptance checklist

- [ ] Flexible positions are visible.
- [ ] Locked positions are visible.
- [ ] Subscription amount, asset, and product type are visible.
- [ ] Redemption amount, asset, and status are visible.
- [ ] Reward amount and reward asset are visible.
- [ ] Date, asset, product-type, and event-type filters work.
- [ ] Full history is paginated and not limited to one page.
- [ ] Cached history loads before network refresh.
- [ ] Manual Earn history sync is available.
- [ ] Partial API failures do not erase cached results.
- [ ] Spot P/L and Earn rewards remain separate by default.
- [ ] Exports contain no API credentials.
- [ ] No subscribe, redeem, transfer, order, or withdrawal action is available.

### Recommended implementation order with the existing roadmap

1. Complete the Earn bridge contracts and tests.
2. Add cache and manual history synchronization.
3. Add the Simple Earn child navigation and overview.
4. Add positions and history tables with filters.
5. Add reward/principal reconciliation.
6. Add exports and combined portfolio presentation.
7. Run the full validation gate.
8. Consider future Earn actions only in a separate, explicitly approved project.
## Simple Earn implementation status (2026-10-03)

The Simple Earn plan has been implemented through the read-only release gate:

- Earn Phase 1 complete: normalized `EarnPosition` and `EarnEvent` contracts, Flexible/Locked position and history bridge methods, validated read-only routes, and bridge tests.
- Earn Phase 2 complete: separate localStorage caches, recent refresh, manual full-history synchronization, page-by-page retrieval up to Binance pagination limits, deduplication, cache merge, warnings, and stale/partial status.
- Earn Phase 3 complete: Crypto child navigation, overview cards, active positions table, history table, asset/product/event/date filters, empty/error states, and CSV export.
- Earn Phase 4 complete for the read-only baseline: Earn principal and rewards remain separate from Spot cost basis and P/L; the UI presents Earn totals by asset and product type without silently valuing unavailable assets.
- Earn Phase 5 complete: focused utility tests, Binance bridge tests, TypeScript check, lint, production build, local HTTP smoke checks, route validation, and read-only safety verification.

Runtime verification:

- `/api/binance/earn/health` returns `earnReadOnly: true`.
- `/api/binance/earn/positions` returns a valid normalized bridge response.
- Invalid product filters return HTTP 400.
- Binance health continues to report `tradingEnabled: false`, `liveTradingAvailable: false`, and `withdrawalsEnabled: false`.

Quality note:

- `npm audit -- --audit-level=high` reports indirect vulnerabilities in existing development/build dependencies. Non-breaking automatic fixes are available for some packages; the remaining fixes require breaking upgrades such as Vite 8 or Tailwind 4. No force upgrade was applied because it would expand scope and could destabilize the existing application. Revisit these dependencies in a dedicated upgrade phase.

Not implemented by design:

- Simple Earn subscribe, redeem, transfer, order, or withdrawal actions.
- Automatic live execution.
- Combining Earn rewards into Spot realized P/L by default.
## Simple Earn bug fix (2026-10-04)

Fixed the Binance rewards-history failure caused by omitting the mandatory `type` query parameter on `rewardsRecord` requests. The bridge now sends `type=ALL` for reward history while leaving subscription and redemption requests unchanged. A regression test asserts the signed request includes the required parameter.

Verification:

- Rewards route returned HTTP 200 from the running local bridge.
- Positions route returned HTTP 200.
- Binance health remained read-only: trading disabled and withdrawals disabled.
- Type-check, lint, production build, Earn tests, Binance bridge tests, and diff checks passed.
## Simple Earn calculator implementation (2026-10-04)

The Simple Earn module now leads with a read-only product calculator while retaining the existing personal account, position, reward, and history analytics below it.

### Delivered

- Added a typed `EarnProduct` contract and normalization for Flexible and Locked product rows.
- Added a server-side signed GET bridge for `/api/binance/earn/products`; the route validates product type and asset input and exposes no subscribe, redeem, transfer, order, or withdrawal action.
- Fetches Binance Flexible and Locked product lists, preserving APR, availability, minimum amount, duration, and popularity metadata.
- Added a 30-minute local product cache with manual `Refresh products` control.
- Added product search, Flexible/Locked filtering, available-only filtering, and popular/available sorting.
- Added simple APR and optional daily-compounding gross reward estimates for an entered amount and duration.
- Added validation for positive amounts, APR availability, minimum purchase amount, and duration.
- Added visible warnings that APR can change and estimates exclude fees, taxes, lock-up restrictions, tier changes, and asset price movement.
- Added unit and bridge regression tests, including strict parsing of external boolean fields.

### Calculation contract

- Simple estimate: `amount � (APR / 100) � days / 365`.
- Compound estimate: `amount � ((1 + APR / 100 / 365) ^ days - 1)`.
- Results are gross estimates only and do not constitute a Binance subscription preview or investment advice.

### Sources and constraints

Binance documents Flexible and Locked product-list endpoints as read-only USER_DATA endpoints and exposes current APR, availability, minimum purchase amount, and product identifiers in the product-list response. See the [official Binance connector documentation](https://github.com/binance/binance-connector-go/blob/main/clients/simpleearn/src/restapi/docs/FlexibleLockedAPI.md).

The app deliberately does not copy Binance Grow branding and does not add any action that can move funds or place trades. Account history remains optional analytics; a zero balance/history response is shown explicitly instead of being treated as a calculator failure.

### Calculator validation gate

- [x] Earn calculator and normalization tests pass.
- [x] Binance bridge tests pass.
- [x] Type-check and lint pass.
- [x] Production build passes.
- [x] Local frontend, bridge health, and `/api/binance/earn/products` smoke checks pass.
- [ ] Chrome DevTools browser inspection: unavailable in this environment because no Chrome DevTools MCP server is configured; HTTP/runtime checks were completed instead.

## Simple Earn history panel removal (2026-10-04)

Removed the legacy Simple Earn account/positions/history analytics panel from the Crypto page because the connected account returned no records and the requested workflow is the product calculator. The read-only product calculator remains mounted at `crypto-earn-calculator`; the Binance Earn bridge and history utilities remain available for a future explicitly requested analytics view.

The Crypto child navigation now points to `Earn calculator`, and the obsolete `src/components/SimpleEarnWorkspace.tsx` mount/component was deleted after verifying it had no remaining references.
