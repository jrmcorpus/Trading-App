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

const request = async <T,>(baseUrl: string, path: string): Promise<T> => {
  const response = await fetch(`${baseUrl}${path}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error?.message || "Binance request failed");
  }
  return payload as T;
};

export const binanceApi = {
  health: (baseUrl = "/api/binance") =>
    request<{
      ok: boolean;
      configured: boolean;
      environment: string;
      tradingEnabled: boolean;
      liveTradingAvailable: boolean;
      withdrawalsEnabled: boolean;
    }>(baseUrl, "/health"),

  account: (baseUrl = "/api/binance") =>
    request<{ ok: boolean; account: BinanceAccount }>(baseUrl, "/account"),

  ticker: (symbols: string[], baseUrl = "/api/binance") =>
    request<{ ok: boolean; tickers: BinanceTicker[] }>(
      baseUrl,
      `/ticker?symbols=${encodeURIComponent(symbols.join(","))}`
    ),

  trades: (symbol: string, limit = 100, baseUrl = "/api/binance") =>
    request<{ ok: boolean; symbol: string; trades: BinanceTrade[] }>(
      baseUrl,
      `/trades?symbol=${encodeURIComponent(symbol)}&limit=${limit}`
    ),
};

