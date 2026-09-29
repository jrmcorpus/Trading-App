import assert from "node:assert/strict";
import { test } from "node:test";
import { createBinanceClient, encodeQuery, normalizeBalances } from "./binance_client.mjs";

test("encodes query parameters deterministically", () => {
  assert.equal(encodeQuery({ symbol: "BTCUSDT", limit: 10 }), "symbol=BTCUSDT&limit=10");
});

test("normalizes non-zero balances and preserves decimal strings", () => {
  assert.deepEqual(normalizeBalances([
    { asset: "BTC", free: "0.10000000", locked: "0.02000000" },
    { asset: "USDT", free: "0", locked: "0" },
  ]), [{
    asset: "BTC",
    free: "0.10000000",
    locked: "0.02000000",
    total: "0.12",
  }]);
});

test("reports missing credentials without making a private request", async () => {
  let called = false;
  const client = createBinanceClient({}, async () => {
    called = true;
    throw new Error("should not be called");
  });
  assert.deepEqual(client.getHealth(), {
    ok: true,
    configured: false,
    environment: "production",
    tradingEnabled: false,
    liveTradingAvailable: false,
    withdrawalsEnabled: false,
  });
  const result = await client.getAccount();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "BINANCE_NOT_CONFIGURED");
  assert.equal(called, false);
});

test("maps account data without exposing credentials", async () => {
  const client = createBinanceClient({
    BINANCE_API_KEY: "key",
    BINANCE_API_SECRET: "secret",
  }, async (url, options) => {
    assert.match(url, /api\/v3\/account\?/);
    assert.equal(options.headers["X-MBX-APIKEY"], "key");
    return new Response(JSON.stringify({
      accountType: "SPOT",
      canTrade: true,
      canWithdraw: true,
      canDeposit: true,
      balances: [{ asset: "ETH", free: "1.25", locked: "0.5" }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const result = await client.getAccount();
  assert.equal(result.ok, true);
  assert.equal(result.account.canTrade, true);
  assert.equal(result.account.canWithdraw, false);
  assert.deepEqual(result.account.balances[0].asset, "ETH");
});

test("never exposes live trading even if an environment flag is set", () => {
  const client = createBinanceClient({
    BINANCE_API_KEY: "key",
    BINANCE_API_SECRET: "secret",
    BINANCE_TRADING_ENABLED: "true",
  });
  assert.equal(client.getHealth().tradingEnabled, false);
  assert.equal(client.getHealth().liveTradingAvailable, false);
});

test("keeps valid tickers when one requested asset is unsupported", async () => {
  const client = createBinanceClient({}, async (url) => {
    if (url.includes("BADUSDT")) {
      return new Response(JSON.stringify({ code: -1121, msg: "Invalid symbol." }), { status: 400 });
    }
    return new Response(JSON.stringify({
      symbol: "BTCUSDT", lastPrice: "65000", priceChangePercent: "1.2", quoteVolume: "1000", closeTime: 123,
    }), { status: 200 });
  });
  const result = await client.getTicker(["BTCUSDT", "BADUSDT"]);
  assert.equal(result.ok, true);
  assert.equal(result.tickers.length, 1);
  assert.equal(result.warnings.length, 1);
});
