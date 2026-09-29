import http from "node:http";
import { URL } from "node:url";
import fs from "node:fs";
import { createBinanceClient } from "./binance_client.mjs";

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
const client = createBinanceClient(process.env);

const sendJson = (res, status, payload) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "http://localhost:3000",
    "Access-Control-Allow-Methods": "GET,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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

  if (url.pathname === "/api/binance/trades" && req.method === "GET") {
    await respond(res, () => client.getTrades({
      symbol: url.searchParams.get("symbol"),
      limit: url.searchParams.get("limit") || "100",
    }));
    return;
  }

  sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Not found" } });
});

server.listen(PORT, () => {
  console.log(`[binance-bridge] listening on http://localhost:${PORT}`);
});

