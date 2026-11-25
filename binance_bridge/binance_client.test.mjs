import assert from "node:assert/strict";
import { spawnSync } from 'node:child_process';
import { test } from "node:test";
import { createBinanceClient, encodeQuery, normalizeBalances } from "./binance_client.mjs";
import path from 'node:path';
import { fileURLToPath } from 'node:url';
test('Binance bridge server remains syntactically valid', () => {
  const serverPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  const result = spawnSync(process.execPath, ['--check', serverPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});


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
  const requestedUrls = [];
  const client = createBinanceClient({}, async (url) => {
    requestedUrls.push(url);
    const requestedSymbols = new URL(url).searchParams.get("symbols");
    if (requestedSymbols) {
      return new Response(JSON.stringify({ code: -1121, msg: "Invalid symbol." }), { status: 400 });
    }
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
  assert.equal(requestedUrls.length, 3);
});

test("batches supported ticker requests into one Binance call", async () => {
  const requestedUrls = [];
  const client = createBinanceClient({}, async (url) => {
    requestedUrls.push(url);
    const symbols = JSON.parse(new URL(url).searchParams.get("symbols"));
    return new Response(JSON.stringify(symbols.map((symbol) => ({
      symbol,
      lastPrice: symbol === "BTCUSDT" ? "65000" : "3000",
      priceChangePercent: "1.2",
      quoteVolume: "1000",
      closeTime: 123,
    }))), { status: 200 });
  });
  const result = await client.getTicker(["BTCUSDT", "ETHUSDT"]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.tickers.map((ticker) => ticker.symbol), ["BTCUSDT", "ETHUSDT"]);
  assert.equal(requestedUrls.length, 1);
  assert.deepEqual(JSON.parse(new URL(requestedUrls[0]).searchParams.get("symbols")), ["BTCUSDT", "ETHUSDT"]);
});

test("reads Simple Earn positions without enabling mutations", async () => {
  const paths = [];
  const client = createBinanceClient({ BINANCE_API_KEY: "key", BINANCE_API_SECRET: "secret" }, async (url, options) => {
    paths.push(url);
    assert.equal(options.method, "GET");
    return new Response(JSON.stringify({ rows: [{ productId: "p1", asset: "USDT", amount: "10" }] }), { status: 200 });
  });
  const result = await client.getEarnPositions();
  assert.equal(result.ok, true);
  assert.equal(result.positions.length, 2);
  assert.ok(paths.some((path) => path.includes("simple-earn/flexible/position")));
  assert.ok(paths.some((path) => path.includes("simple-earn/locked/position")));
  assert.equal(client.getHealth().liveTradingAvailable, false);
});

test("reads Simple Earn history with product and event filters", async () => {
  let requestedUrl = "";
  const client = createBinanceClient({ BINANCE_API_KEY: "key", BINANCE_API_SECRET: "secret" }, async (url) => {
    requestedUrl = url;
    return new Response(JSON.stringify({ rows: [{ id: "r1", asset: "USDT", amount: "2" }] }), { status: 200 });
  });
  const result = await client.getEarnHistory({ productType: "FLEXIBLE", eventType: "REWARD", current: 2, size: 50 });
  assert.equal(result.ok, true);
  assert.equal(result.rows[0].eventType, "REWARD");
  assert.match(requestedUrl, /flexible\/history\/rewardsRecord/);
  assert.match(requestedUrl, /current=2/);
  assert.match(requestedUrl, /size=50/);
  assert.match(requestedUrl, /type=ALL/);
});
test("reads Simple Earn account totals without exposing mutation methods", async () => {
  let requestedUrl = "";
  const client = createBinanceClient({ BINANCE_API_KEY: "key", BINANCE_API_SECRET: "secret" }, async (url) => {
    requestedUrl = url;
    return new Response(JSON.stringify({ totalAmountInUSDT: "25.00", totalAmountInBTC: "0.0004" }), { status: 200 });
  });
  const result = await client.getEarnAccount();
  assert.equal(result.ok, true);
  assert.equal(result.account.totalAmountInUSDT, "25.00");
  assert.match(requestedUrl, /simple-earn\/account/);
});
test("reads Simple Earn product lists with bounded signed GET requests", async () => {
  const paths = [];
  const client = createBinanceClient({ BINANCE_API_KEY: "key", BINANCE_API_SECRET: "secret" }, async (url, options) => {
    paths.push(url);
    assert.equal(options.method, "GET");
    return new Response(JSON.stringify({ rows: [{ productId: "p1", asset: "USDT", latestAnnualPercentageRate: "0.025" }] }), { status: 200 });
  });
  const result = await client.getEarnProducts({ asset: "usdt", size: 100 });
  assert.equal(result.ok, true);
  assert.equal(result.products.length, 2);
  assert.ok(paths.some((path) => path.includes("simple-earn/flexible/list")));
  assert.ok(paths.some((path) => path.includes("simple-earn/locked/list")));
  assert.ok(paths.every((path) => path.includes("asset=USDT") && path.includes("size=100")));
  assert.equal(client.getHealth().liveTradingAvailable, false);
});
