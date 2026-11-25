import crypto from "node:crypto";

const DEFAULT_BASE_URL = "https://api.binance.com";
const MAX_LIMIT = 1000;
const MAX_TICKER_SYMBOLS = 50;
const TICKER_FALLBACK_CONCURRENCY = 5;

const toBoolean = (value, fallback = false) => {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on", "enabled"].includes(String(value).trim().toLowerCase());
};

const toFiniteNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizeLimit = (value, fallback = 100) => {
  const limit = Math.floor(toFiniteNumber(value, fallback));
  return Math.max(1, Math.min(MAX_LIMIT, limit));
};

const addDecimalStrings = (left, right) => {
  const [leftWhole, leftFraction = ""] = String(left || "0").split(".");
  const [rightWhole, rightFraction = ""] = String(right || "0").split(".");
  const precision = Math.max(leftFraction.length, rightFraction.length);
  const scale = 10 ** precision;
  const total = Math.round(
    Number(leftWhole) * scale + Number(rightWhole) * scale
      + Number(leftFraction.padEnd(precision, "0"))
      + Number(rightFraction.padEnd(precision, "0"))
  );
  const whole = Math.floor(total / scale);
  const fraction = String(total % scale).padStart(precision, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
};

const encodeQuery = (params) =>
  Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");

const redactError = (error) => {
  if (!error || typeof error !== "object") return { code: "BINANCE_UNKNOWN_ERROR", message: "Binance request failed" };
  return {
    code: String(error.code || "BINANCE_REQUEST_FAILED"),
    message: String(error.message || "Binance request failed").slice(0, 240),
    status: Number.isFinite(Number(error.status)) ? Number(error.status) : undefined,
  };
};

const normalizeBalances = (balances) =>
  (Array.isArray(balances) ? balances : [])
    .map((balance) => {
      const free = String(balance.free ?? "0");
      const locked = String(balance.locked ?? "0");
      return {
        asset: String(balance.asset || "").trim().toUpperCase(),
        free,
        locked,
        total: addDecimalStrings(free, locked),
      };
    })
    .filter((balance) => balance.asset && (toFiniteNumber(balance.free) !== 0 || toFiniteNumber(balance.locked) !== 0));

const normalizeTickerRows = (data) =>
  (Array.isArray(data) ? data : [data]).filter(Boolean).map((row) => ({
    symbol: String(row.symbol || ""),
    price: String(row.lastPrice || "0"),
    changePercent: String(row.priceChangePercent || "0"),
    quoteVolume: String(row.quoteVolume || "0"),
    closeTime: Number(row.closeTime || 0),
  }));

const createBinanceClient = (env = process.env, fetchImpl = fetch) => {
  const apiKey = String(env.BINANCE_API_KEY || "").trim();
  const apiSecret = String(env.BINANCE_API_SECRET || "").trim();
  const baseUrl = String(env.BINANCE_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, "");
  const timeoutMs = Math.max(1000, Math.min(60000, toFiniteNumber(env.BINANCE_REQUEST_TIMEOUT_MS, 10000)));
  const environment = String(env.BINANCE_ENVIRONMENT || "production").trim().toLowerCase();
  const tradingEnabled = toBoolean(env.BINANCE_TRADING_ENABLED, false);

  const isConfigured = Boolean(apiKey && apiSecret);

  const request = async (path, { params = {}, signed = false } = {}) => {
    if (signed && !isConfigured) {
      return { ok: false, status: 503, error: { code: "BINANCE_NOT_CONFIGURED", message: "Binance API credentials are not configured" } };
    }

    const queryParams = { ...params };
    if (signed) {
      queryParams.timestamp = Date.now();
      queryParams.recvWindow = 5000;
    }

    let query = encodeQuery(queryParams);
    if (signed) {
      query += `${query ? "&" : ""}signature=${crypto.createHmac("sha256", apiSecret).update(query).digest("hex")}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(`${baseUrl}${path}${query ? `?${query}` : ""}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(signed ? { "X-MBX-APIKEY": apiKey } : {}),
        },
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        const error = {
          code: payload?.code || "BINANCE_HTTP_ERROR",
          message: payload?.msg || "Binance request failed",
          status: response.status,
        };
        return { ok: false, status: response.status, error: redactError(error) };
      }

      return { ok: true, status: response.status, data: payload };
    } catch (error) {
      const isAbort = error?.name === "AbortError";
      return {
        ok: false,
        status: 502,
        error: redactError({
          code: isAbort ? "BINANCE_TIMEOUT" : "BINANCE_NETWORK_ERROR",
          message: isAbort ? "Binance request timed out" : "Unable to reach Binance",
        }),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    getHealth() {
      return {
        ok: true,
        configured: isConfigured,
        environment,
        tradingEnabled: false,
        liveTradingAvailable: false,
        withdrawalsEnabled: false,
      };
    },

    async getAccount() {
      const result = await request("/api/v3/account", { signed: true });
      if (!result.ok) return result;
      return {
        ok: true,
        account: {
          accountType: String(result.data.accountType || "SPOT"),
          canTrade: Boolean(result.data.canTrade),
          canWithdraw: false,
          canDeposit: Boolean(result.data.canDeposit),
          updateTime: Number(result.data.updateTime || 0),
          balances: normalizeBalances(result.data.balances),
        },
      };
    },

    async getOpenOrders({ symbol } = {}) {
      const normalizedSymbol = String(symbol || "").trim().toUpperCase();
      const result = await request("/api/v3/openOrders", {
        params: { symbol: normalizedSymbol || undefined },
        signed: true,
      });
      if (!result.ok) return result;
      return {
        ok: true,
        orders: (Array.isArray(result.data) ? result.data : []).map((row) => ({
          orderId: String(row.orderId || ""),
          symbol: String(row.symbol || normalizedSymbol),
          side: String(row.side || "").toUpperCase(),
          price: String(row.price || "0"),
          quantity: String(row.origQty || "0"),
          executedQuantity: String(row.executedQty || "0"),
          status: String(row.status || ""),
          time: Number(row.time || row.updateTime || 0),
        })),
      };
    },

    async getTicker(symbols = []) {
      const normalizedSymbols = symbols
        .map((symbol) => String(symbol).trim().toUpperCase())
        .filter(Boolean)
        .filter((symbol, index, list) => list.indexOf(symbol) === index)
        .slice(0, MAX_TICKER_SYMBOLS);
      const batchResult = await request("/api/v3/ticker/24hr", {
        params: normalizedSymbols.length ? { symbols: JSON.stringify(normalizedSymbols) } : {},
      });
      if (batchResult.ok) {
        return { ok: true, tickers: normalizeTickerRows(batchResult.data), warnings: [] };
      }

      // Binance rejects a whole symbols batch when it contains one delisted or
      // unsupported pair. Keep the sync useful by retrying those pairs in a
      // bounded fallback, without recreating the original request burst.
      if (!normalizedSymbols.length || String(batchResult.error?.code) !== "-1121") return batchResult;
      const results = [];
      for (let index = 0; index < normalizedSymbols.length; index += TICKER_FALLBACK_CONCURRENCY) {
        const chunk = normalizedSymbols.slice(index, index + TICKER_FALLBACK_CONCURRENCY);
        results.push(...await Promise.all(chunk.map((symbol) => request("/api/v3/ticker/24hr", { params: { symbol } }))));
      }
      const failed = results.filter((result) => !result.ok);
      const rows = results.filter((result) => result.ok).flatMap((result) => normalizeTickerRows(result.data));
      if (!rows.length && failed.length) return failed[0];
      return {
        ok: true,
        tickers: rows,
        warnings: failed.map((result) => result.error).filter(Boolean),
      };
    },

    async getKlines({ symbol, interval = "1h", limit = 200 } = {}) {
      const normalizedSymbol = String(symbol || "").trim().toUpperCase();
      if (!normalizedSymbol) return { ok: false, status: 400, error: { code: "SYMBOL_REQUIRED", message: "symbol is required" } };
      const result = await request("/api/v3/klines", {
        params: { symbol: normalizedSymbol, interval: String(interval), limit: normalizeLimit(limit, 200) },
      });
      if (!result.ok) return result;
      return {
        ok: true,
        symbol: normalizedSymbol,
        candles: (Array.isArray(result.data) ? result.data : []).map((row) => ({
          openTime: Number(row[0]),
          open: String(row[1]),
          high: String(row[2]),
          low: String(row[3]),
          close: String(row[4]),
          volume: String(row[5]),
          closeTime: Number(row[6]),
        })),
      };
    },

    async getTrades({ symbol, limit = 1000, fromId, startTime, endTime } = {}) {
      const normalizedSymbol = String(symbol || "").trim().toUpperCase();
      if (!normalizedSymbol) return { ok: false, status: 400, error: { code: "SYMBOL_REQUIRED", message: "symbol is required" } };
      const result = await request("/api/v3/myTrades", {
        params: { symbol: normalizedSymbol, limit: normalizeLimit(limit), fromId, startTime, endTime },
        signed: true,
      });
      if (!result.ok) return result;
      return {
        ok: true,
        symbol: normalizedSymbol,
        trades: (Array.isArray(result.data) ? result.data : []).map((row) => ({
          id: String(row.id),
          orderId: String(row.orderId),
          symbol: String(row.symbol || normalizedSymbol),
          side: Boolean(row.isBuyer) ? "BUY" : "SELL",
          quantity: String(row.qty || "0"),
          price: String(row.price || "0"),
          quoteQuantity: String(row.quoteQty || "0"),
          commission: String(row.commission || "0"),
          commissionAsset: String(row.commissionAsset || ""),
          time: Number(row.time || 0),
          isMaker: Boolean(row.isMaker),
        })),
      };
    },
    async getEarnAccount() {
      const result = await request("/sapi/v1/simple-earn/account", { signed: true });
      if (!result.ok) return result;
      return { ok: true, account: result.data || {} };
    },    async getEarnProducts({ productType, asset, current = 1, size = 100 } = {}) {
      const types = productType ? [String(productType).toUpperCase()] : ["FLEXIBLE", "LOCKED"];
      const results = await Promise.all(types.map(async (type) => {
        const family = type === "LOCKED" ? "locked" : "flexible";
        const result = await request(`/sapi/v1/simple-earn/${family}/list`, {
          params: { asset: asset ? String(asset).trim().toUpperCase() : undefined, current: Math.max(1, Math.floor(Number(current) || 1)), size: normalizeLimit(size, 100) },
          signed: true,
        });
        return { type, result };
      }));
      const failed = results.filter(({ result }) => !result.ok);
      const products = results.flatMap(({ type, result }) => result.ok
        ? (Array.isArray(result.data?.rows) ? result.data.rows : Array.isArray(result.data) ? result.data : []).map((row) => ({ ...row, productType: type }))
        : []);
      if (!products.length && failed.length === results.length) return failed[0].result;
      return {
        ok: true,
        products,
        warnings: failed.map(({ type, result }) => ({ productType: type, error: result.error })).filter((warning) => warning.error),
      };
    },
    async getEarnPositions({ productType } = {}) {
      const types = productType ? [String(productType).toUpperCase()] : ["FLEXIBLE", "LOCKED"];
      const results = await Promise.all(types.map(async (type) => {
        const path = type === "LOCKED" ? "/sapi/v1/simple-earn/locked/position" : "/sapi/v1/simple-earn/flexible/position";
        const result = await request(path, { signed: true });
        return { type, result };
      }));
      const failed = results.filter(({ result }) => !result.ok);
      const positions = results.flatMap(({ type, result }) => result.ok ? (Array.isArray(result.data?.rows) ? result.data.rows : Array.isArray(result.data) ? result.data : []).map((row) => ({ ...row, productType: type })) : []);
      if (!positions.length && failed.length === results.length) return failed[0].result;
      return { ok: true, positions, warnings: failed.map(({ type, result }) => ({ productType: type, error: result.error })).filter((warning) => warning.error) };
    },

    async getEarnHistory({ productType, eventType, startTime, endTime, current = 1, size = 100 } = {}) {
      const types = productType ? [String(productType).toUpperCase()] : ["FLEXIBLE", "LOCKED"];
      const eventTypes = eventType ? [String(eventType).toUpperCase()] : ["SUBSCRIPTION", "REDEMPTION", "REWARD"];
      const pathFor = (type, event) => {
        const family = type === "LOCKED" ? "locked" : "flexible";
        const suffix = event === "SUBSCRIPTION" ? "subscriptionRecord" : event === "REDEMPTION" ? "redemptionRecord" : "rewardsRecord";
        return "/sapi/v1/simple-earn/" + family + "/history/" + suffix;
      };
      const results = [];
      for (const type of types) {
        for (const event of eventTypes) {
          const result = await request(pathFor(type, event), { params: { startTime, endTime, type: event === "REWARD" ? "ALL" : undefined, current: Math.max(1, Math.floor(Number(current) || 1)), size: normalizeLimit(size, 100) }, signed: true });
          results.push({ type, event, result });
        }
      }
      const failed = results.filter(({ result }) => !result.ok);
      const rows = results.flatMap(({ type, event, result }) => result.ok ? (Array.isArray(result.data?.rows) ? result.data.rows : Array.isArray(result.data) ? result.data : []).map((row) => ({ ...row, productType: type, eventType: event })) : []);
      if (!rows.length && failed.length === results.length) return failed[0].result;
      return { ok: true, rows, warnings: failed.map(({ type, event, result }) => ({ productType: type, eventType: event, error: result.error })).filter((warning) => warning.error) };
    },    async getAllTrades({ symbols = [], maxPagesPerSymbol = 1000 } = {}) {
      const normalizedSymbols = symbols
        .map((symbol) => String(symbol).trim().toUpperCase())
        .filter(Boolean)
        .filter((symbol, index, list) => list.indexOf(symbol) === index)
        .slice(0, 50);
      const trades = [];
      const warnings = [];
      let complete = true;
      const pageLimit = Math.max(1, Math.min(1000, Math.floor(Number(maxPagesPerSymbol) || 1000)));

      for (const symbol of normalizedSymbols) {
        let fromId = 0;
        let page = 0;
        while (page < pageLimit) {
          const result = await this.getTrades({ symbol, limit: 1000, fromId });
          if (!result.ok) {
            warnings.push({ symbol, error: result.error });
            complete = false;
            break;
          }
          trades.push(...result.trades);
          page += 1;
          if (result.trades.length < 1000) break;
          const nextFromId = Number(result.trades[result.trades.length - 1]?.id) + 1;
          if (!Number.isSafeInteger(nextFromId) || nextFromId <= fromId) {
            warnings.push({ symbol, error: { code: "PAGINATION_STALLED", message: "Trade pagination stopped safely" } });
            complete = false;
            break;
          }
          fromId = nextFromId;
        }
        if (page >= pageLimit) complete = false;
      }

      trades.sort((left, right) => left.time - right.time || Number(left.id) - Number(right.id));
      return { ok: true, symbols: normalizedSymbols, trades, complete, warnings };
    },
  };
};

export {
  createBinanceClient,
  encodeQuery,
  normalizeBalances,
  normalizeLimit,
};

