export interface BinanceBalance {
  asset: string;
  free: string;
  locked: string;
  total: string;
}

export interface BinanceAccount {
  accountType: string;
  canTrade: boolean;
  canWithdraw: boolean;
  canDeposit: boolean;
  updateTime: number;
  balances: BinanceBalance[];
}

export interface BinanceTicker {
  symbol: string;
  price: string;
  changePercent: string;
  quoteVolume: string;
  closeTime: number;
}

export interface BinanceTrade {
  id: string;
  orderId: string;
  symbol: string;
  side: "BUY" | "SELL";
  quantity: string;
  price: string;
  quoteQuantity: string;
  commission: string;
  commissionAsset: string;
  time: number;
  isMaker: boolean;
}


export interface BinanceEarnPositionRecord {
  [key: string]: unknown;
  productType: "FLEXIBLE" | "LOCKED";
}

export interface BinanceEarnHistoryRecord {
  [key: string]: unknown;
  productType: "FLEXIBLE" | "LOCKED";
  eventType: "SUBSCRIPTION" | "REDEMPTION" | "REWARD";
}
export interface BinanceEarnProductRecord {
  [key: string]: unknown;
  productType: "FLEXIBLE" | "LOCKED";
}
export interface BinanceOpenOrder {
  orderId: string;
  symbol: string;
  side: "BUY" | "SELL";
  price: string;
  quantity: string;
  executedQuantity: string;
  status: string;
  time: number;
}

const REQUEST_TIMEOUT_MS = 15000;

const request = async <T,>(baseUrl: string, path: string, externalSignal?: AbortSignal): Promise<T> => {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort();
  if (externalSignal?.aborted) {
    abortFromCaller();
  } else {
    externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(baseUrl + path, { signal: controller.signal });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      throw new Error(payload?.error?.message || "Binance request failed");
    }
    return payload as T;
  } catch (error) {
    if (timedOut && error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Binance request timed out. Showing cached data where available.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", abortFromCaller);
  }
};

export const binanceApi = {
  health: (baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{
      ok: boolean;
      configured: boolean;
      environment: string;
      tradingEnabled: boolean;
      liveTradingAvailable: boolean;
      withdrawalsEnabled: boolean;
    }>(baseUrl, "/health", signal),

  account: (baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{ ok: boolean; account: BinanceAccount }>(baseUrl, "/account", signal),

  ticker: (symbols: string[], baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{ ok: boolean; tickers: BinanceTicker[] }>(
      baseUrl,
      `/ticker?symbols=${encodeURIComponent(symbols.join(","))}`,
      signal
    ),

  trades: (symbol: string, limit = 100, baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{ ok: boolean; symbol: string; trades: BinanceTrade[] }>(
      baseUrl,
      `/trades?symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
      signal
    ),
  openOrders: (baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{ ok: boolean; orders: BinanceOpenOrder[] }>(baseUrl, "/open-orders", signal),
  earnAccount: (baseUrl = "/api/binance", signal?: AbortSignal) => request<{ ok: boolean; account: Record<string, unknown> }>(baseUrl, "/earn/account", signal),
  earnPositions: (productType?: "FLEXIBLE" | "LOCKED", baseUrl = "/api/binance", signal?: AbortSignal) => request<{ ok: boolean; positions: BinanceEarnPositionRecord[]; warnings?: unknown[] }>(baseUrl, `/earn/positions${productType ? `?productType=${productType}` : ""}`, signal),  earnProducts: (filters: { productType?: "FLEXIBLE" | "LOCKED"; asset?: string; current?: number; size?: number } = {}, baseUrl = "/api/binance", signal?: AbortSignal) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== "") params.set(key, String(value)); });
    return request<{ ok: boolean; products: BinanceEarnProductRecord[]; warnings?: unknown[] }>(baseUrl, `/earn/products${params.toString() ? `?${params.toString()}` : ""}`, signal);
  },
  earnHistory: (filters: { productType?: "FLEXIBLE" | "LOCKED"; eventType?: "SUBSCRIPTION" | "REDEMPTION" | "REWARD"; startTime?: number; endTime?: number; current?: number; size?: number } = {}, baseUrl = "/api/binance", signal?: AbortSignal) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)); });
    return request<{ ok: boolean; rows: BinanceEarnHistoryRecord[]; warnings?: unknown[] }>(baseUrl, `/earn/history${params.toString() ? `?${params.toString()}` : ""}`, signal);
  },  allTrades: (symbols: string[], maxPagesPerSymbol = 1000, baseUrl = "/api/binance", signal?: AbortSignal) =>
    request<{
      ok: boolean;
      symbols: string[];
      trades: BinanceTrade[];
      complete: boolean;
      warnings: Array<{ symbol: string; error?: { code?: string; message?: string } }>;
    }>(
      baseUrl,
      `/trades/all?symbols=${encodeURIComponent(symbols.join(","))}&maxPagesPerSymbol=${maxPagesPerSymbol}`,
      signal
    ),
};

