import http from "node:http";
import { URL } from "node:url";
import fs from "node:fs";
import { createBinanceClient } from "./binance_client.mjs";
import { createLocalGuard } from "../shared/localGuard.mjs";

const loadEnvFromFile = (filePath) => {
  try {
    if (!fs.existsSync(filePath)) return;
    for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const separator = trimmed.indexOf("=");
      if (separator <= 0) continue;
      const key = trimmed.slice(0, separator).trim();
      let value = trimmed.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // Missing local env is a valid unconfigured state.
  }
};

loadEnvFromFile(new URL("../.env.local", import.meta.url));
const PORT = Number(process.env.BINANCE_BRIDGE_PORT || 8788);
const requestGuard = createLocalGuard(process.env, { methods: "GET,OPTIONS" });
const client = createBinanceClient(process.env);
const configuredHistorySymbols = String(process.env.BINANCE_HISTORY_SYMBOLS || "")
  .split(",")
  .map((symbol) => symbol.trim().toUpperCase())
  .filter(Boolean);

const sendJson = (res, status, payload) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
  });
  res.end(JSON.stringify(payload));
};

const respond = async (res, operation) => {
  try {
    const result = await operation();
    sendJson(res, result.ok ? 200 : result.status || 502, result);
  } catch {
    sendJson(res, 500, { ok: false, error: { code: "BINANCE_BRIDGE_ERROR", message: "Binance request failed" } });
  }
};

const server = http.createServer(async (req, res) => {
  if (!requestGuard.apply(req, res)) {
    return;
  }

  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", "http://localhost");
  if (url.pathname === "/health" || url.pathname === "/api/binance/health") {
    sendJson(res, 200, client.getHealth());
    return;
  }

  if (url.pathname === "/api/binance/account" && req.method === "GET") {
    await respond(res, () => client.getAccount());
    return;
  }

  if (url.pathname === "/api/binance/open-orders" && req.method === "GET") {
    await respond(res, () => client.getOpenOrders({
      symbol: url.searchParams.get("symbol"),
    }));
    return;
  }

  if (url.pathname === "/api/binance/ticker" && req.method === "GET") {
    const symbols = String(url.searchParams.get("symbols") || "").split(",").filter(Boolean);
    await respond(res, () => client.getTicker(symbols));
    return;
  }

  if (url.pathname === "/api/binance/klines" && req.method === "GET") {
    await respond(res, () => client.getKlines({
      symbol: url.searchParams.get("symbol"),
      interval: url.searchParams.get("interval") || "1h",
      limit: url.searchParams.get("limit") || "200",
    }));
    return;
  }

  if (url.pathname === "/api/binance/earn/health" && req.method === "GET") {
    sendJson(res, 200, { ...client.getHealth(), earnReadOnly: true });
    return;
  }

  if (url.pathname === "/api/binance/earn/account" && req.method === "GET") {
    await respond(res, () => client.getEarnAccount());
    return;
  }  if (url.pathname === "/api/binance/earn/summary" && req.method === "GET") {
    await respond(res, async () => {
      const result = await client.getEarnPositions();
      if (!result.ok) return result;
      const byAsset = {};
      (result.positions || []).forEach((position) => {
        const asset = String(position.asset || position.rewardAsset || "").toUpperCase();
        if (!asset) return;
        const amount = Number(position.amount || position.currentAmount || position.principalAmount || 0);
        byAsset[asset] = (byAsset[asset] || 0) + (Number.isFinite(amount) ? amount : 0);
      });
      return { ok: true, summary: { positionCount: (result.positions || []).length, byAsset }, warnings: result.warnings || [] };
    });
    return;
  }
  if (url.pathname === "/api/binance/earn/products" && req.method === "GET") {
    const productType = String(url.searchParams.get("productType") || "").toUpperCase();
    const asset = String(url.searchParams.get("asset") || "").trim().toUpperCase();
    if (productType && !["FLEXIBLE", "LOCKED"].includes(productType)) {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_PRODUCT_TYPE", message: "productType must be FLEXIBLE or LOCKED" } });
      return;
    }
    if (asset && !/^[A-Z0-9]{1,20}$/.test(asset)) {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_ASSET", message: "asset must contain only letters and numbers" } });
      return;
    }
    await respond(res, () => client.getEarnProducts({
      productType: productType || undefined,
      asset: asset || undefined,
      current: url.searchParams.get("current") || "1",
      size: url.searchParams.get("size") || "100",
    }));
    return;
  }
  if (url.pathname === "/api/binance/earn/positions" && req.method === "GET") {
    const productType = String(url.searchParams.get("productType") || "").toUpperCase();
    if (productType && !["FLEXIBLE", "LOCKED"].includes(productType)) {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_PRODUCT_TYPE", message: "productType must be FLEXIBLE or LOCKED" } });
      return;
    }
    await respond(res, () => client.getEarnPositions({ productType: productType || undefined }));
    return;
  }

  if (url.pathname === "/api/binance/earn/history" && req.method === "GET") {
    const productType = String(url.searchParams.get("productType") || "").toUpperCase();
    const eventType = String(url.searchParams.get("eventType") || "").toUpperCase();
    if (productType && !["FLEXIBLE", "LOCKED"].includes(productType)) {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_PRODUCT_TYPE", message: "productType must be FLEXIBLE or LOCKED" } });
      return;
    }
    if (eventType && !["SUBSCRIPTION", "REDEMPTION", "REWARD"].includes(eventType)) {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_EVENT_TYPE", message: "eventType is invalid" } });
      return;
    }
    await respond(res, () => client.getEarnHistory({
      productType: productType || undefined,
      eventType: eventType || undefined,
      startTime: url.searchParams.get("startTime") || undefined,
      endTime: url.searchParams.get("endTime") || undefined,
      current: url.searchParams.get("current") || "1",
      size: url.searchParams.get("size") || "100",
    }));
    return;
  }
  if (url.pathname === "/api/binance/trades/all" && req.method === "GET") {
    const requestedSymbols = String(url.searchParams.get("symbols") || "")
      .split(",")
      .map((symbol) => symbol.trim().toUpperCase())
      .filter(Boolean);
    const symbols = [...new Set([...requestedSymbols, ...configuredHistorySymbols])];
    if (!symbols.length) {
      sendJson(res, 400, { ok: false, error: { code: "SYMBOLS_REQUIRED", message: "symbols query param or BINANCE_HISTORY_SYMBOLS is required" } });
      return;
    }
    await respond(res, () => client.getAllTrades({
      symbols,
      maxPagesPerSymbol: url.searchParams.get("maxPagesPerSymbol") || "1000",
    }));
    return;
  }

  if (url.pathname === "/api/binance/trades" && req.method === "GET") {
    await respond(res, () => client.getTrades({
      symbol: url.searchParams.get("symbol"),
      limit: url.searchParams.get("limit") || "100",
    }));
    return;
  }

  sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Not found" } });
});

server.listen(PORT, requestGuard.bindHost, () => {
  console.log(`[binance-bridge] listening on http://localhost:${PORT}`);
});

