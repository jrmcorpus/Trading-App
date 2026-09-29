# Binance Crypto Portfolio & Trading Module

## Document status

**Status:** Proposed — review required before implementation  
**Scope:** Separate crypto portfolio, trading-history, market-analysis, and guarded Binance execution module  
**Current action:** Planning only; no Binance credentials, orders, or implementation code are being added by this plan.

## Objective

Add a self-contained crypto workspace to the Trading App that connects to Binance using the existing API credentials, reads balances and trading history, presents portfolio and performance analytics, and later supports deliberately confirmed order execution.

The module remains separate from the existing XM/MT5 workflow. It has its own data types, service adapter, UI page, storage model, risk settings, audit trail, and execution controls. Binance secrets must remain server-side and must never be exposed to the React browser bundle.

## Assumptions to review

1. The existing Binance API key currently has read permission for balances and account/trade history.
2. Binance Spot is the initial product scope. Futures, margin, lending, Earn, and options are excluded until explicitly approved.
3. The first delivery is read-only synchronization and analysis. Live order execution is a later, separately approved phase.
4. The module is for one authenticated app user initially, following the existing Supabase/RLS approach.
5. The local Node bridge can host a separate Binance adapter, but it must not share MT5 execution state or credentials.
6. Binance credentials will be supplied through ignored environment variables or a server-side secret store; they will not be committed to GitHub.
7. Portfolio values will be displayed in a configured quote currency, with source and valuation timestamp visible.

## Explicit non-goals for the first release

- No automatic trading bot or autonomous strategy execution.
- No futures, margin, leverage, borrowing, liquidation, or funding-rate accounting.
- No withdrawal permission, address management, or transfer automation.
- No custody or key-management service inside the app.
- No merging Binance trades into the existing MT5 trade ledger unless a later design defines cross-venue reporting.

## Proposed architecture

```
React App
  └── Crypto Workspace page
        ├── portfolio summary
        ├── holdings and allocation
        ├── Binance trade history
        ├── P&L / fees / performance analytics
        ├── market-analysis panels
        └── guarded order ticket
              │ HTTPS / local bridge API
              ▼
Binance Integration Service
  ├── credential/config loader
  ├── signed REST client
  ├── request validation and rate limiting
  ├── read-only account sync
  ├── market data adapter
  ├── execution policy gate
  └── audit logger with secret redaction
              │ Binance REST API
              ▼
Binance Spot Account
```

### Separation boundaries

- Crypto page state and API clients must not reuse MT5 order types or MT5 account identifiers.
- Binance credentials are read only by the integration service. The frontend receives sanitized account data, never API keys or signatures.
- Binance orders use a distinct execution policy, symbol metadata, client-order ID namespace, and audit stream.
- Shared UI primitives, chart components, theme constants, and generic analytics utilities may be reused where their semantics are venue-neutral.
- Existing MT5 execution behavior remains unchanged when the Binance module is unavailable.

## Proposed data model

The exact SQL migration will be finalized during implementation after confirming the current Supabase authentication and deployment model.

### `binance_connections`

- `id`, `user_id`, `label`
- `environment` (`production` or `testnet`, where supported)
- encrypted or externally referenced credential metadata; never expose the secret value
- `read_enabled`, `trade_enabled`, `withdrawals_enabled` (withdrawals must remain false)
- `last_sync_at`, `last_sync_status`, `last_error_code`
- created/updated timestamps

### `binance_assets`

- `user_id`, `asset`, free/locked/total quantity
- valuation price, valuation currency, valuation value
- source timestamp and sync ID

### `binance_trades`

- Binance account/user ID, symbol, order ID, trade ID
- side, quantity, price, quote quantity
- commission amount and commission asset
- execution time, order type, status, and raw-source version
- unique constraint on Binance trade ID plus account/environment

### `binance_orders`

- local request ID and Binance order ID
- symbol, side, order type, quantity, quote quantity, limit price
- requested/filled quantities, average fill price, status
- policy decision, confirmation timestamp, error code/message
- no private credentials or signed query strings

### `binance_sync_runs`

- sync ID, connection ID, start/end time, endpoint category
- cursor/window, inserted/updated counts, status, sanitized error details

RLS policies must limit every row to the owning authenticated user. Service-side writes must use a controlled server credential or authenticated user context; browser-submitted `user_id` values must never be trusted.

## API design

The exact route prefix can follow the existing local bridge convention, for example `/api/binance`.

### Read-only endpoints

- `GET /api/binance/health` — integration availability and configuration status, never credentials
- `GET /api/binance/account` — sanitized account permissions and balances
- `GET /api/binance/portfolio?quote=USDT` — normalized holdings and allocation
- `GET /api/binance/trades?symbol=&from=&to=&cursor=` — paginated trade history
- `GET /api/binance/orders?symbol=&status=&from=&to=` — order history and status
- `GET /api/binance/market/ticker?symbols=` — public market data
- `GET /api/binance/market/klines?symbol=&interval=&from=&to=` — public candles for analysis
- `POST /api/binance/sync` — authenticated, bounded sync request with idempotent upsert behavior

### Execution endpoints — later phase, disabled by default

- `POST /api/binance/orders/prepare` — validate an order and return a preview only
- `POST /api/binance/orders/policy-check` — evaluate risk, symbol filters, balances, and permissions
- `POST /api/binance/orders/confirm` — require a short-lived confirmation token and explicit user confirmation
- `POST /api/binance/orders/cancel` — cancel only an order owned by the authenticated user/account

All request bodies must be schema-validated at the boundary. The API must normalize decimal quantities/prices, enforce Binance symbol filters, apply idempotency keys, and return sanitized errors.

## UI design

Add a new top-level navigation item such as **Crypto** or **Binance Crypto**, without changing the existing MT5 pages.

### Page sections

1. **Connection status** — configured/not configured, read permission, trade permission, last sync, API environment, and a clear warning if execution is disabled.
2. **Portfolio overview** — total value, cash/stablecoin value, unrealized P&L where cost basis is known, daily change, and allocation concentration.
3. **Holdings table** — asset, quantity, available/locked, price, value, allocation percentage, last update, and stale-data indicator.
4. **Performance analytics** — realized P&L, fees by asset, win/loss summary, volume, drawdown, and selectable date range.
5. **Trade history** — filters for symbol, side, date, and status; pagination; raw Binance IDs for reconciliation.
6. **Market analysis** — selected crypto symbols, candle timeframe, trend/volatility indicators, and an explicit “analysis only” label.
7. **Order ticket** — hidden or read-only until execution is enabled; preview, policy checks, confirmation, and result/audit status.

### UX safety requirements

- Show data freshness and sync errors at section level.
- Never display API keys, signatures, secret values, or full private request URLs.
- Clearly distinguish analysis, paper/testnet, and live execution.
- Require symbol, side, order type, quantity, and price validation before preview.
- Display estimated quote amount, fees if available, balance impact, and configured risk before confirmation.
- Make live execution opt-in per environment and visibly labeled.

## Execution phases

### Phase 0: Confirm requirements and access

- [ ] Confirm Binance product scope: Spot only or Spot plus Futures.
- [ ] Confirm quote currency and valuation behavior.
- [ ] Confirm the existing key is read-only and withdrawal-disabled.
- [ ] Confirm whether the first release uses production data or testnet/mock data.
- [ ] Confirm whether Supabase persistence is required or local cache is sufficient.

**Exit criteria:** Open questions are answered and the API key remains read-only while design is approved.

### Phase 1: Integration foundation

#### Task 1: Define Binance domain contracts

**Description:** Add crypto types and Binance-specific DTOs for balances, trades, orders, market data, sync runs, policy checks, and sanitized errors.

**Acceptance criteria:**

- [ ] Types distinguish Binance data from MT5 `Trade` records.
- [ ] Decimal quantities/prices and timestamps have explicit representations.
- [ ] No type contains an API secret, signature, or raw credential.

**Verification:** Type-check and unit-test normalization of representative Binance payloads, including missing/zero balances and commission assets.

**Dependencies:** None  
**Files likely touched:** `src/types/*`, new Binance service type files, tests  
**Estimated scope:** Medium

#### Task 2: Create the isolated Binance service adapter

**Description:** Add a server-side Binance client with signed-request support for private read endpoints and public market-data endpoints, using environment configuration and sanitized errors.

**Acceptance criteria:**

- [ ] Credentials load only server-side and missing configuration is reported without exposing values.
- [ ] Timestamp/signature generation, timeout, rate-limit handling, and retry rules are tested.
- [ ] Account, balances, trades, orders, ticker, and klines can be fetched in read-only mode.
- [ ] No live order call is possible from this phase.

**Verification:** Adapter tests with mocked HTTP responses.

**Dependencies:** Task 1  
**Files likely touched:** New `binance_bridge/*` or isolated server integration files, `.env.example`, tests  
**Estimated scope:** Large; split further if it exceeds one focused session

#### Task 3: Add persistence and synchronization

**Description:** Add Supabase tables/migrations and an idempotent sync service for balances, trades, order history, and sync-run status.

**Acceptance criteria:**

- [ ] RLS prevents one user from reading another user's Binance data.
- [ ] Re-running a sync does not duplicate trades or orders.
- [ ] Pagination and bounded date windows are enforced.
- [ ] Sync failures leave a visible, sanitized status record.

**Verification:** Migration review, RLS tests, duplicate-sync test, and mocked end-to-end sync.

**Dependencies:** Tasks 1–2  
**Files likely touched:** `db/*`, Binance service/persistence files, tests  
**Estimated scope:** Large; split schema, sync, and RLS into separate implementation tasks

### Checkpoint: Read-only integration

- [ ] App builds and type-checks.
- [ ] Existing MT5 health, trading, and UI flows still work unchanged.
- [ ] Binance health and read-only sync work with a restricted key.
- [ ] No secrets appear in `git diff`, build output, logs, or browser network responses.
- [ ] Human review confirms stored data and calculated totals before UI work continues.

### Phase 2: Crypto workspace UI and analytics

#### Task 4: Add the Crypto navigation/page shell

**Description:** Add a separate page view and page-level loading, error, stale-data, and connection states.

**Acceptance criteria:**

- [ ] Existing pages and navigation remain functional.
- [ ] Crypto page identifies Binance and the current environment.
- [ ] No private credentials are present in browser state.

**Verification:** Type-check, production build, and browser smoke test for navigation and empty/error states.

**Dependencies:** Task 3  
**Files likely touched:** `src/App.tsx`, new crypto page/components, shared UI utilities  
**Estimated scope:** Medium

#### Task 5: Implement holdings, sync status, and trade history views

**Description:** Render normalized balances and paginated trade history with filters, valuation timestamps, and reconciliation IDs.

**Acceptance criteria:**

- [ ] Holdings totals and allocation percentages reconcile to the API response within documented rounding tolerance.
- [ ] Trade history filters and pagination work without duplicate rows.
- [ ] Stale and failed sync states are visible and actionable.

**Verification:** Fixture-driven component tests and manual verification against a read-only Binance account.

**Dependencies:** Tasks 3–4  
**Files likely touched:** New crypto components/hooks, Binance frontend client, tests  
**Estimated scope:** Medium

#### Task 6: Add crypto analytics and market analysis

**Description:** Add realized/unrealized P&L where cost basis is known, fees, allocation concentration, drawdown, and chart-based market analysis using public Binance data.

**Acceptance criteria:**

- [ ] Calculations document cost-basis assumptions and identify unknown/unpriced assets.
- [ ] Fees are accounted for using commission asset and conversion rules.
- [ ] Analysis is clearly distinct from trading signals and does not imply guaranteed outcomes.

**Verification:** Unit tests for P&L, fees, allocation, drawdown, and missing-price scenarios; chart smoke test.

**Dependencies:** Tasks 1, 3–5  
**Files likely touched:** Analytics utilities, crypto analysis components, tests  
**Estimated scope:** Large; split analytics math from UI if needed

### Checkpoint: Read-only product review

- [ ] Portfolio value, holdings, trade history, fees, and P&L reconcile against Binance.
- [ ] User reviews visual layout and terminology.
- [ ] No execution control can submit a live order.
- [ ] Performance and error behavior are acceptable for the intended sync interval.

### Phase 3: Guarded execution — only after explicit approval

#### Task 7: Add order preview and policy checks

**Description:** Add a non-submitting order ticket that validates symbol filters, balances, quantity/notional, price, fees, configured risk, and account permissions.

**Acceptance criteria:**

- [ ] Preview returns the exact normalized order that would be submitted.
- [ ] Every failure has a specific safe reason and no sensitive response data.
- [ ] The preview endpoint cannot submit an order.

**Verification:** Policy tests for invalid quantity, minimum notional, insufficient balance, stale price, duplicate request, disabled trading, and unsupported order type.

**Dependencies:** Phase 2 checkpoint  
**Files likely touched:** Binance policy service, order-ticket UI, tests  
**Estimated scope:** Large; split policy and UI

#### Task 8: Add explicit confirmation and live-order reconciliation

**Description:** Add short-lived confirmation tokens, idempotent order submission, post-submit status reconciliation, cancellation support, audit records, and a server-side trading feature flag.

**Acceptance criteria:**

- [ ] Live execution remains disabled unless `BINANCE_TRADING_ENABLED=true` and the user explicitly approves enabling it.
- [ ] Each order requires a fresh preview and explicit confirmation.
- [ ] Timeouts reconcile order status before any retry.
- [ ] Audit records contain actor, symbol, side, quantity, policy result, Binance IDs, and timestamps, but no secrets.

**Verification:** Testnet or paper execution first; then one deliberately small production smoke test only after separate human approval. Confirm duplicate-submission protection and cancellation behavior.

**Dependencies:** Task 7 and explicit approval  
**Files likely touched:** Execution service, API routes, audit persistence, order UI, tests  
**Estimated scope:** Large; split confirmation, submission, reconciliation, and audit into separate tasks

### Checkpoint: Execution readiness

- [ ] Read-only mode is stable and reconciled.
- [ ] Binance key has no withdrawal permission and is IP-restricted where practical.
- [ ] Testnet/paper execution passes.
- [ ] Live execution flag is off by default in all committed configuration.
- [ ] Human explicitly approves enabling live Binance trading and defines limits.

## Configuration proposal

Add placeholders only to `.env.example`; keep actual values in ignored `.env.local` or deployment secrets:

```dotenv
# Binance integration — server-side only
BINANCE_API_KEY=
BINANCE_API_SECRET=
BINANCE_ENVIRONMENT=production
BINANCE_TRADING_ENABLED=false
BINANCE_WITHDRAWALS_ENABLED=false
BINANCE_QUOTE_ASSET=USDT
BINANCE_REQUEST_TIMEOUT_MS=10000
BINANCE_MAX_SYNC_DAYS=90
BINANCE_MAX_ORDER_NOTIONAL=25
BINANCE_DAILY_LOSS_LIMIT_PCT=3
```

The final names may change to match the selected server layout. `VITE_` must not be used for private Binance credentials.

## Verification and release gates

Before merging the read-only module:

- [ ] `npm run type-check`
- [ ] `npm run build`
- [ ] Existing MT5 tests pass: `npm run test:mt5`
- [ ] New Binance unit/integration tests pass with mocked or testnet responses.
- [ ] `npm audit` has no unreviewed high/critical production vulnerabilities.
- [ ] Secret scan confirms no credentials in tracked files or staged diffs.
- [ ] Browser/network inspection confirms secrets never reach the client.
- [ ] Supabase RLS and authenticated-user ownership checks are verified.

Before enabling live execution:

- [ ] Binance key is read-only during all read-only milestones.
- [ ] Withdrawal permission is disabled.
- [ ] Order size, daily loss, symbol allowlist, and open-order limits are configured.
- [ ] Testnet/paper tests pass.
- [ ] Human approves the first live order and observes reconciliation.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---:|---|
| API secret reaches the browser bundle | High | Server-only adapter, no `VITE_` secret variables, network inspection and secret scan |
| Duplicate order after timeout | High | Idempotency key, query order status before retry, reconciliation state machine |
| Incorrect cost basis or P&L | High | State assumptions, retain raw trade IDs, fixture tests, mark unknown values explicitly |
| Binance rate limits or clock drift | Medium | Server time sync, bounded pagination, backoff, rate-limit handling, visible sync status |
| Cross-user data exposure | High | Authenticated ownership checks, RLS, never trust client `user_id`, authorization tests |
| Accidental live execution | High | Separate feature flag, read-only default, preview/confirm flow, testnet gate, audit trail |
| MT5 regression | Medium | Isolated routes/state, existing MT5 tests, build and regression smoke test |
| Unsupported symbol filters/order types | Medium | Cache exchange metadata, validate server-side, allowlist supported order types |
| Stale market valuation | Medium | Show timestamp, stale threshold, and “valuation unavailable” state |

## Open questions requiring review

1. Should the first version support Binance Spot only, or also Futures?
2. Is the existing API key read-only, withdrawal-disabled, and IP-restricted?
3. Should the module start with production account data, or Binance testnet/mock data?
4. Do you want Supabase persistence for Binance history and analytics, or a local read-only cache initially?
5. Which quote currency should drive portfolio valuation: USDT, USD, or another asset?
6. What symbols should be included in analysis and execution allowlists?
7. What maximum notional, daily loss limit, and maximum concurrent orders should apply if execution is approved later?
8. Should Binance results remain separate from MT5 totals, or should there eventually be a consolidated cross-venue view?

## Approval gate

Implementation should begin only after this document is reviewed and the open questions are resolved—especially Spot/Futures scope, persistence choice, testnet versus production, and execution limits. The initial implementation should stop at the read-only checkpoint until you separately approve any order-execution work.

