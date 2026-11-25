import React, { useEffect, useMemo, useState } from "react";
import { BinanceAccount, BinanceOpenOrder, BinanceTicker, BinanceTrade, binanceApi } from "../utils/binanceApi";
import { calculateBinancePnl, filterBinanceTrades } from "../utils/binancePnl";
import DcaSimulator from "./DcaSimulator";
import EarnCalculator from "./EarnCalculator";
import { suggestPriceActionEntry } from "../utils/priceAction";
import { appendPortfolioSnapshot, PortfolioSnapshot, readPortfolioSnapshots } from "../utils/portfolioSnapshots";
import { downloadCsv, downloadJson } from "../utils/csvExport";
import { calculatePerformanceReport } from "../utils/performanceAnalytics";
import { parseCryptoBackupText } from "../utils/cryptoBackup";

interface Props { apiBaseUrl?: string; }
type MarketTimeframe = "1h" | "4h" | "1d" | "1w";
const MARKET_TIMEFRAMES: Array<{ value: MarketTimeframe; label: string }> = [
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
  { value: "1d", label: "1 day" },
  { value: "1w", label: "7 days" },
];
interface Candle { openTime: number; open: string; high: string; low: string; close: string; volume: string; closeTime: number; }
interface PriceAlert { id: string; symbol: string; condition: "above" | "below"; price: number; triggeredAt: number | null; }

const BEGINNING_AVERAGE_COST_OVERRIDES: Record<string, number> = { XRP: 2.61 };
const BUYING_POWER_ASSETS = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "USD", "EUR", "GBP", "AUD", "BRL", "TRY", "UAH", "RUB", "NGN", "ZAR"]);
const TRADE_HISTORY_CACHE_KEY = "trading-app:binance-trade-history:v1";
const ACCOUNT_CACHE_KEY = "trading-app:binance-account:v1";
const TRACKED_SYMBOLS_KEY = "trading-app:binance-tracked-symbols:v1";
const PORTFOLIO_SNAPSHOTS_KEY = "trading-app:binance-portfolio-snapshots:v1";
const PRICE_ALERTS_KEY = "trading-app:binance-price-alerts:v1";
const DEFAULT_HISTORY_SYMBOLS = ["BTCUSDT", "ETHUSDT"];

interface CachedTradeHistory {
  trades: BinanceTrade[];
  symbols: string[];
  complete: boolean;
  updatedAt: number;
  oldestTradeTime: number | null;
  newestTradeTime: number | null;
  lastFullFetchAt: number | null;
  lastRecentRefreshAt: number | null;
  warnings: string[];
}

const getTradeBounds = (trades: readonly BinanceTrade[]): { oldestTradeTime: number | null; newestTradeTime: number | null } => {
  if (!trades.length) return { oldestTradeTime: null, newestTradeTime: null };
  const times = trades.map((trade) => trade.time).filter(Number.isFinite);
  return times.length
    ? { oldestTradeTime: Math.min(...times), newestTradeTime: Math.max(...times) }
    : { oldestTradeTime: null, newestTradeTime: null };
};

const readAccountCache = (): BinanceAccount | null => {
  try {
    const raw = window.localStorage.getItem(ACCOUNT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BinanceAccount;
    return parsed && Array.isArray(parsed.balances) ? parsed : null;
  } catch {
    return null;
  }
};

const writeAccountCache = (account: BinanceAccount): void => {
  try {
    window.localStorage.setItem(ACCOUNT_CACHE_KEY, JSON.stringify(account));
  } catch {
    // Account cache is best effort and never blocks a live sync.
  }
};

const readTradeHistoryCache = (): CachedTradeHistory | null => {
  try {
    const raw = window.localStorage.getItem(TRADE_HISTORY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedTradeHistory>;
    if (!Array.isArray(parsed.trades)) return null;
    return {
      trades: parsed.trades,
      symbols: Array.isArray(parsed.symbols) ? parsed.symbols : [],
      complete: Boolean(parsed.complete),
      updatedAt: Number(parsed.updatedAt || 0),
      oldestTradeTime: Number.isFinite(Number(parsed.oldestTradeTime)) ? Number(parsed.oldestTradeTime) : getTradeBounds(parsed.trades).oldestTradeTime,
      newestTradeTime: Number.isFinite(Number(parsed.newestTradeTime)) ? Number(parsed.newestTradeTime) : getTradeBounds(parsed.trades).newestTradeTime,
      lastFullFetchAt: Number.isFinite(Number(parsed.lastFullFetchAt)) ? Number(parsed.lastFullFetchAt) : null,
      lastRecentRefreshAt: Number.isFinite(Number(parsed.lastRecentRefreshAt)) ? Number(parsed.lastRecentRefreshAt) : null,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
    };
  } catch {
    return null;
  }
};

const writeTradeHistoryCache = (history: CachedTradeHistory): boolean => {
  try {
    window.localStorage.setItem(TRADE_HISTORY_CACHE_KEY, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
};

const normalizeTrackedSymbols = (symbols: string[]): string[] => Array.from(new Set(
  symbols
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^[A-Z0-9]{5,20}$/.test(value))
));

const readTrackedSymbols = (): string[] => {
  try {
    const raw = window.localStorage.getItem(TRACKED_SYMBOLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeTrackedSymbols(parsed.map(String)) : [];
  } catch {
    return [];
  }
};

const readPriceAlerts = (): PriceAlert[] => {
  try {
    const raw = window.localStorage.getItem(PRICE_ALERTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((alert) => typeof alert?.symbol === "string" && Number.isFinite(Number(alert?.price))) : [];
  } catch {
    return [];
  }
};

const writePriceAlerts = (alerts: PriceAlert[]): void => {
  try { window.localStorage.setItem(PRICE_ALERTS_KEY, JSON.stringify(alerts)); } catch { /* best effort */ }
};

const writeTrackedSymbols = (symbols: string[]): boolean => {
  try {
    window.localStorage.setItem(TRACKED_SYMBOLS_KEY, JSON.stringify(normalizeTrackedSymbols(symbols)));
    return true;
  } catch {
    return false;
  }
};

const mergeTradeHistory = (...groups: BinanceTrade[][]): BinanceTrade[] => {
  const byKey = new Map<string, BinanceTrade>();
  groups.flat().forEach((trade) => byKey.set(trade.symbol + ":" + trade.id, trade));
  return Array.from(byKey.values()).sort((left, right) => left.time - right.time || Number(left.id) - Number(right.id));
};

const numberText = (value: number, digits = 2) =>
  Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";

const CryptoWorkspaceFull: React.FC<Props> = ({ apiBaseUrl = "/api/binance" }) => {
  const [account, setAccount] = useState<BinanceAccount | null>(() => readAccountCache());
  const [tickers, setTickers] = useState<BinanceTicker[]>([]);
  const [trades, setTrades] = useState<BinanceTrade[]>(() => readTradeHistoryCache()?.trades || []);
  const [trackedSymbols, setTrackedSymbols] = useState<string[]>(() => readTrackedSymbols());
  const [historySymbols, setHistorySymbols] = useState<string[]>(() => readTrackedSymbols());
  const [newTrackedSymbol, setNewTrackedSymbol] = useState("");
  const [historyCachedAt, setHistoryCachedAt] = useState<number | null>(() => readTradeHistoryCache()?.updatedAt || null);
  const [historyOldestAt, setHistoryOldestAt] = useState<number | null>(() => readTradeHistoryCache()?.oldestTradeTime ?? null);
  const [historyNewestAt, setHistoryNewestAt] = useState<number | null>(() => readTradeHistoryCache()?.newestTradeTime ?? null);
  const [historyLastFullFetchAt, setHistoryLastFullFetchAt] = useState<number | null>(() => readTradeHistoryCache()?.lastFullFetchAt ?? null);
  const [historyLastRecentRefreshAt, setHistoryLastRecentRefreshAt] = useState<number | null>(() => readTradeHistoryCache()?.lastRecentRefreshAt ?? null);
  const [historyComplete, setHistoryComplete] = useState(() => Boolean(readTradeHistoryCache()?.complete));
  const [historyLoading, setHistoryLoading] = useState(false);
  const [openOrders, setOpenOrders] = useState<BinanceOpenOrder[]>([]);
  const [historySymbolFilter, setHistorySymbolFilter] = useState("all");
  const [historyFromDate, setHistoryFromDate] = useState("");
  const [historyToDate, setHistoryToDate] = useState("");
  const [hideUnavailableAssets, setHideUnavailableAssets] = useState(false);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [priceAction, setPriceAction] = useState<ReturnType<typeof suggestPriceActionEntry>>(null);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [marketTimeframe, setMarketTimeframe] = useState<MarketTimeframe>("1d");
  const [configured, setConfigured] = useState(() => Boolean(readAccountCache()));
  const [loading, setLoading] = useState(() => Boolean(readAccountCache()));
  const [status, setStatus] = useState(() => readAccountCache() ? "Refreshing Binance connection..." : "Loading Binance connection...");
  const [warning, setWarning] = useState("");
  const [marketPricesUpdatedAt, setMarketPricesUpdatedAt] = useState<number | null>(null);
  const [marketPriceRefreshErrorAt, setMarketPriceRefreshErrorAt] = useState<number | null>(null);
  const [marketPriceRefreshing, setMarketPriceRefreshing] = useState(false);
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => readPriceAlerts());
  const [alertCondition, setAlertCondition] = useState<PriceAlert["condition"]>("below");
  const [alertPrice, setAlertPrice] = useState("");
  const [alertNotice, setAlertNotice] = useState("");
  const [portfolioSnapshots, setPortfolioSnapshots] = useState<PortfolioSnapshot[]>(() => readPortfolioSnapshots(PORTFOLIO_SNAPSHOTS_KEY));
  const [performanceFromDate, setPerformanceFromDate] = useState("");
  const [performanceToDate, setPerformanceToDate] = useState("");
  const [backupNotice, setBackupNotice] = useState("");

  const fetchFullHistory = async () => {
    if (historyLoading) return;
    setHistoryLoading(true);
    setWarning("");
    try {
      const symbols = normalizeTrackedSymbols([...trackedSymbols, ...historySymbols, ...DEFAULT_HISTORY_SYMBOLS]);
      const history = await binanceApi.allTrades(symbols, 1000, apiBaseUrl);
      const updatedAt = Date.now();
      const fetchedSymbols = normalizeTrackedSymbols(history.symbols);
      setTrades(history.trades);
      setHistorySymbols(fetchedSymbols);
      setTrackedSymbols(fetchedSymbols);
      const bounds = getTradeBounds(history.trades);
      setHistoryCachedAt(updatedAt);
      setHistoryOldestAt(bounds.oldestTradeTime);
      setHistoryNewestAt(bounds.newestTradeTime);
      setHistoryLastFullFetchAt(updatedAt);
      setHistoryComplete(history.complete);
      writeTrackedSymbols(fetchedSymbols);
      if (!writeTradeHistoryCache({
        trades: history.trades,
        symbols: fetchedSymbols,
        complete: history.complete,
        updatedAt,
        oldestTradeTime: bounds.oldestTradeTime,
        newestTradeTime: bounds.newestTradeTime,
        lastFullFetchAt: updatedAt,
        lastRecentRefreshAt: readTradeHistoryCache()?.lastRecentRefreshAt ?? null,
        warnings: history.warnings.map((warning) => warning.error?.message || warning.symbol),
      })) {
        setWarning("History loaded but could not be cached in this browser.");
      }
      if (!history.complete) {
        setWarning("History sync stopped before the earliest available fill" + (history.warnings.length ? " (" + history.warnings.length + " warning(s))" : "") + ".");
      }
      setStatus("Full trade history fetched and cached · " + history.trades.length + " fills");
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Trade history fetch failed.");
    } finally {
      setHistoryLoading(false);
    }
  };

  const refreshRecentHistory = async () => {
    if (historyLoading) return;
    setHistoryLoading(true);
    setWarning("");
    try {
      const symbols = normalizeTrackedSymbols([...trackedSymbols, ...historySymbols, ...DEFAULT_HISTORY_SYMBOLS]);
      const responses = await Promise.allSettled(symbols.map((tradeSymbol) => binanceApi.trades(tradeSymbol, 1000, apiBaseUrl)));
      const recentTrades = responses.flatMap((response) => response.status === "fulfilled" ? response.value.trades : []);
      const mergedTrades = mergeTradeHistory(trades, recentTrades);
      const updatedAt = Date.now();
      const bounds = getTradeBounds(mergedTrades);
      setTrades(mergedTrades);
      setHistorySymbols(symbols);
      setTrackedSymbols(symbols);
      setHistoryCachedAt(updatedAt);
      setHistoryOldestAt(bounds.oldestTradeTime);
      setHistoryNewestAt(bounds.newestTradeTime);
      setHistoryLastRecentRefreshAt(updatedAt);
      const cacheComplete = historyComplete;
      writeTrackedSymbols(symbols);
      if (!writeTradeHistoryCache({
        trades: mergedTrades,
        symbols,
        complete: cacheComplete,
        updatedAt,
        oldestTradeTime: bounds.oldestTradeTime,
        newestTradeTime: bounds.newestTradeTime,
        lastFullFetchAt: readTradeHistoryCache()?.lastFullFetchAt ?? null,
        lastRecentRefreshAt: updatedAt,
        warnings: [],
      })) {
        setWarning("Recent fills loaded but could not be cached in this browser.");
      }
      if (!cacheComplete) {
        setWarning("Recent fills refreshed. Full history is not cached yet; use Fetch all history.");
      }
      setStatus("Recent trade fills refreshed and cached · " + mergedTrades.length + " fills");
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Recent trade refresh failed.");
    } finally {
      setHistoryLoading(false);
    }
  };

  const sync = async (signal?: AbortSignal) => {
    setLoading(true); setWarning("");
    try {
      const health = await binanceApi.health(apiBaseUrl, signal);
      setConfigured(health.configured);
      if (!health.configured) {
        setAccount(null); setTickers([]); setTrades([]); setOpenOrders([]);
        try { window.localStorage.removeItem(ACCOUNT_CACHE_KEY); } catch { /* cache is best effort */ }
        setStatus("Binance is not configured. Add server-side credentials for read-only sync.");
        return;
      }
      const result = await binanceApi.account(apiBaseUrl, signal);
      setAccount(result.account);
      writeAccountCache(result.account);
      const balanceSymbols = result.account.balances
        .filter((balance) => !BUYING_POWER_ASSETS.has(balance.asset.toUpperCase()))
        .slice(0, 20)
        .map((balance) => balance.asset + "USDT");

      const cached = readTradeHistoryCache();
      const activeHistorySymbols = normalizeTrackedSymbols([
        ...readTrackedSymbols(),
        ...(cached?.symbols || []),
        ...balanceSymbols,
        ...DEFAULT_HISTORY_SYMBOLS,
      ]);
      setTrackedSymbols(activeHistorySymbols);
      setHistorySymbols(activeHistorySymbols);
      writeTrackedSymbols(activeHistorySymbols);
      if (cached) {
        setTrades(cached.trades);
        setHistoryCachedAt(cached.updatedAt);
        setHistoryOldestAt(cached.oldestTradeTime);
        setHistoryNewestAt(cached.newestTradeTime);
        setHistoryLastFullFetchAt(cached.lastFullFetchAt);
        setHistoryLastRecentRefreshAt(cached.lastRecentRefreshAt);
        setHistoryComplete(cached.complete);
      } else {
        setTrades([]);
        setHistoryCachedAt(null);
        setHistoryComplete(false);
      }
      const orderResult = await binanceApi.openOrders(apiBaseUrl, signal).catch((error) => {
        if (signal?.aborted) throw error;
        setWarning(error instanceof Error ? "Open orders unavailable: " + error.message : "Open orders unavailable.");
        return { orders: [] as BinanceOpenOrder[] };
      });
      setOpenOrders(orderResult.orders);
      const cachedTrades = cached?.trades || [];
      const feeAssets = Array.from(new Set(cachedTrades.map((trade) => trade.commissionAsset.toUpperCase()).filter((asset) => asset && asset !== "USDT")));
      const priceSymbols = [...new Set([...activeHistorySymbols, ...feeAssets.map((asset) => asset + "USDT")])];
      let tickerResult: { tickers: BinanceTicker[] } = { tickers };
      try {
        tickerResult = await binanceApi.ticker(priceSymbols, apiBaseUrl, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        setWarning(error instanceof Error ? "Market prices unavailable: " + error.message : "Market prices unavailable.");
      }
      setTickers(tickerResult.tickers);
      const snapshotPrices = new Map(tickerResult.tickers.map((ticker) => [ticker.symbol, Number(ticker.price)]));
      const snapshotPnl = calculateBinancePnl(cachedTrades, result.account.balances, snapshotPrices);
      const buyingPowerSnapshot = result.account.balances.reduce((sum, balance) => BUYING_POWER_ASSETS.has(balance.asset.toUpperCase()) ? sum + Number(balance.free || 0) : sum, 0);
      const totalValueSnapshot = result.account.balances.reduce((sum, balance) => {
        const asset = balance.asset.toUpperCase();
        const price = BUYING_POWER_ASSETS.has(asset) ? 1 : snapshotPrices.get(asset + "USDT") || 0;
        return sum + Number(balance.total || 0) * price;
      }, 0);
      const pricesComplete = result.account.balances.every((balance) => {
        const asset = balance.asset.toUpperCase();
        return Number(balance.total || 0) === 0 || BUYING_POWER_ASSETS.has(asset) || snapshotPrices.has(asset + "USDT");
      });
      const nextSnapshot: PortfolioSnapshot = {
        timestamp: Date.now(),
        totalValue: totalValueSnapshot,
        buyingPower: buyingPowerSnapshot,
        investedValue: Math.max(0, totalValueSnapshot - buyingPowerSnapshot),
        realizedPnl: Array.from(snapshotPnl.values()).reduce((sum, pnl) => sum + (pnl.realizedPnl || 0), 0),
        unrealizedPnl: pricesComplete ? Array.from(snapshotPnl.values()).reduce((sum, pnl) => sum + (pnl.unrealizedPnl || 0), 0) : null,
        pricesComplete,
      };
      setPortfolioSnapshots((current) => {
        const next = appendPortfolioSnapshot(current, nextSnapshot);
        try { window.localStorage.setItem(PORTFOLIO_SNAPSHOTS_KEY, JSON.stringify(next)); } catch { /* cache is best effort */ }
        return next;
      });
      setSymbol((current) => tickerResult.tickers.some((t) => t.symbol === current) ? current : tickerResult.tickers[0]?.symbol || "BTCUSDT");
      setStatus(cached
        ? "Read-only sync active · " + cached.trades.length + " cached fills"
        : "Read-only sync active · trade history cache is empty");
      if (!cached) setWarning("Trade history is not cached yet. Use Fetch all history to load it once.");
    } catch (error) {
      if (signal?.aborted) return;
      setWarning(error instanceof Error ? error.message : "Binance sync failed.");
      setStatus("Binance sync failed.");
    } finally { setLoading(false); }
  };

  useEffect(() => {
    const controller = new AbortController();
    void sync(controller.signal);
    return () => controller.abort();
    // sync is intentionally recreated from current state; rerun only when the API base changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl]);

  const refreshMarketPriceNow = async () => {
    if (!configured || !trackedSymbols.length || marketPriceRefreshing) return;
    setMarketPriceRefreshing(true);
    try {
      const feeSymbols = trades.map((trade) => trade.commissionAsset.toUpperCase() + "USDT");
      const result = await binanceApi.ticker(normalizeTrackedSymbols([...trackedSymbols, ...feeSymbols]), apiBaseUrl);
      setTickers(result.tickers);
      setMarketPricesUpdatedAt(Date.now());
      setMarketPriceRefreshErrorAt(null);
    } catch {
      setMarketPriceRefreshErrorAt(Date.now());
    } finally {
      setMarketPriceRefreshing(false);
    }
  };
  useEffect(() => {
    const handleManualMarketPriceSync = () => {
      void refreshMarketPriceNow();
    };
    window.addEventListener("crypto-sync-market-price", handleManualMarketPriceSync);
    return () => window.removeEventListener("crypto-sync-market-price", handleManualMarketPriceSync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl, configured, marketPriceRefreshing, trackedSymbols, trades]);
  const addTrackedSymbol = () => {
    const candidate = newTrackedSymbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{5,20}$/.test(candidate)) {
      setWarning("Enter a valid Binance pair such as BTCUSDT.");
      return;
    }
    const nextSymbols = normalizeTrackedSymbols([...trackedSymbols, candidate]);
    setTrackedSymbols(nextSymbols);
    setHistorySymbols(nextSymbols);
    writeTrackedSymbols(nextSymbols);
    setNewTrackedSymbol("");
    setWarning("");
    setStatus(candidate + " added to tracked history symbols.");
  };

  const removeTrackedSymbol = (candidate: string) => {
    const nextSymbols = trackedSymbols.filter((trackedSymbol) => trackedSymbol !== candidate);
    const safeSymbols = nextSymbols.length ? nextSymbols : DEFAULT_HISTORY_SYMBOLS;
    setTrackedSymbols(safeSymbols);
    setHistorySymbols(safeSymbols);
    writeTrackedSymbols(safeSymbols);
  };

  useEffect(() => {
    if (!configured || loading || !trackedSymbols.length) return;
    let cancelled = false;
    const refreshPrices = async () => {
      if (document.hidden) return;
      try {
        const feeSymbols = trades.map((trade) => trade.commissionAsset.toUpperCase() + "USDT");
        const result = await binanceApi.ticker(normalizeTrackedSymbols([...trackedSymbols, ...feeSymbols]), apiBaseUrl);
        if (!cancelled) {
          setTickers(result.tickers);
          setMarketPricesUpdatedAt(Date.now());
          setMarketPriceRefreshErrorAt(null);
        }
      } catch {
        if (!cancelled) setMarketPriceRefreshErrorAt(Date.now());
        // Keep the last known market prices when a periodic refresh is unavailable.
      }
    };
    const handleVisibility = () => {
      if (!document.hidden) void refreshPrices();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    void refreshPrices();
    const intervalId = window.setInterval(() => { void refreshPrices(); }, 30 * 1000);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [apiBaseUrl, configured, loading, trackedSymbols, trades]);

  useEffect(() => {
    if (!configured || !symbol) return;
    let cancelled = false;
    const loadDetails = async () => {
      try {
        const candleResponse = await fetch(apiBaseUrl + "/klines?symbol=" + encodeURIComponent(symbol) + "&interval=" + marketTimeframe + "&limit=250");
        const candlesPayload = await candleResponse.json().catch(() => ({}));
        if (cancelled) return;
        if (!candleResponse.ok || candlesPayload?.ok === false) throw new Error(candlesPayload?.error?.message || "Market analysis unavailable");
        const nextCandles = Array.isArray(candlesPayload.candles) ? candlesPayload.candles as Candle[] : [];
        setCandles(nextCandles);
        setPriceAction(suggestPriceActionEntry(nextCandles));
      } catch (error) {
        if (!cancelled) {
          setCandles([]);
          setPriceAction(null);
          setWarning(error instanceof Error ? error.message : "History or market analysis unavailable.");
        }
      }
    };
    void loadDetails();
    return () => { cancelled = true; };
  }, [apiBaseUrl, configured, marketTimeframe, symbol]);

  const prices = useMemo(() => new Map(tickers.map((ticker) => [ticker.symbol, Number(ticker.price)])), [tickers]);
  useEffect(() => {
    let changed = false;
    const nextAlerts = priceAlerts.map((alert) => {
      if (alert.triggeredAt) return alert;
      const current = prices.get(alert.symbol);
      const triggered = current !== undefined && (alert.condition === "above" ? current >= alert.price : current <= alert.price);
      if (!triggered) return alert;
      changed = true;
      setAlertNotice(alert.symbol + " crossed " + alert.condition + " " + numberText(alert.price, 8) + " USDT.");
      return { ...alert, triggeredAt: Date.now() };
    });
    if (changed) {
      setPriceAlerts(nextAlerts);
      writePriceAlerts(nextAlerts);
    }
  }, [prices, priceAlerts]);
  const pnlByAsset = useMemo(
    () => calculateBinancePnl(trades, account?.balances || [], prices),
    [account, prices, trades]
  );
  const holdings = useMemo(() => {
    return (account?.balances || []).map((balance) => {
      const asset = balance.asset.toUpperCase();
      const price = BUYING_POWER_ASSETS.has(asset) ? 1 : prices.get(asset + "USDT") || 0;
      const pnl = pnlByAsset.get(asset);
      const beginningAverageCost = BEGINNING_AVERAGE_COST_OVERRIDES[asset] ?? null;
      const averageCost = beginningAverageCost ?? pnl?.averageCost ?? null;
      const unrealizedPnl = averageCost !== null && Number.isFinite(price)
        ? (price - averageCost) * Number(balance.total)
        : pnl?.unrealizedPnl ?? null;
      return {
        ...balance,
        price,
        value: Number(balance.total) * price,
        averageCost,
        realizedPnl: pnl?.realizedPnl ?? null,
        unrealizedPnl,
      };
    });
  }, [account, pnlByAsset, prices]);
  const visibleHoldings = useMemo(() => hideUnavailableAssets
    ? holdings.filter((holding) => BUYING_POWER_ASSETS.has(holding.asset.toUpperCase()) || holding.averageCost !== null || holding.price > 0 || holding.value > 0 || holding.realizedPnl !== null || holding.unrealizedPnl !== null)
    : holdings,
  [hideUnavailableAssets, holdings]);
  const totalValue = holdings.reduce((sum, holding) => sum + holding.value, 0);
  const snapshotPerformance = useMemo(() => {
    if (portfolioSnapshots.length < 2) return null;
    const first = portfolioSnapshots[0];
    const latest = portfolioSnapshots[portfolioSnapshots.length - 1];
    return {
      first,
      latest,
      change: latest.totalValue - first.totalValue,
      changePercent: first.totalValue > 0 ? (latest.totalValue - first.totalValue) / first.totalValue * 100 : null,
    };
  }, [portfolioSnapshots]);
  const ticker = tickers.find((item) => item.symbol === symbol);
  const move = candles.length > 1 ? ((Number(candles[candles.length - 1].close) - Number(candles[0].open)) / Number(candles[0].open)) * 100 : NaN;
  const buyingPower = (account?.balances || []).reduce((sum, balance) => BUYING_POWER_ASSETS.has(balance.asset.toUpperCase()) ? sum + Number(balance.free || 0) : sum, 0);
  const realizedValues = holdings.map((holding) => holding.realizedPnl).filter((value): value is number => value !== null);
  const unrealizedValues = holdings.map((holding) => holding.unrealizedPnl).filter((value): value is number => value !== null);
  const totalRealizedPnl = realizedValues.length ? realizedValues.reduce((sum, value) => sum + value, 0) : null;
  const totalUnrealizedPnl = unrealizedValues.length ? unrealizedValues.reduce((sum, value) => sum + value, 0) : null;
  const pnlText = (value: number | null) => value === null ? "Unavailable" : (value >= 0 ? "+" : "") + numberText(value) + " USDT";
  const pnlClass = (value: number | null) => value === null ? "text-slate-500" : value >= 0 ? "text-emerald-300" : "text-rose-300";
  const filteredTrades = useMemo(() => {
    const from = historyFromDate ? new Date(historyFromDate + "T00:00:00").getTime() : -Infinity;
    const to = historyToDate ? new Date(historyToDate + "T23:59:59.999").getTime() : Infinity;
    return filterBinanceTrades(trades, historySymbolFilter, from, to);
  }, [historyFromDate, historySymbolFilter, historyToDate, trades]);
  const summaryPnlByAsset = useMemo(
    () => calculateBinancePnl(filteredTrades, account?.balances || [], prices),
    [account, filteredTrades, prices]
  );
  const tradeStats = useMemo(() => {
    const buyOrderIds = new Set<string>();
    const sellOrderIds = new Set<string>();
    let tradedVolume = 0;
    let buyAmount = 0;
    let sellAmount = 0;
    let estimatedFees = 0;
    let hasUnpricedFees = false;
    for (const trade of filteredTrades) {
      const amount = Number(trade.quoteQuantity);
      if (Number.isFinite(amount)) {
        tradedVolume += amount;
        if (trade.side === "BUY") buyAmount += amount;
        if (trade.side === "SELL") sellAmount += amount;
      }
      if (trade.side === "BUY") buyOrderIds.add(trade.orderId);
      if (trade.side === "SELL") sellOrderIds.add(trade.orderId);
      const commission = Number(trade.commission);
      const commissionAsset = trade.commissionAsset.toUpperCase();
      const feePrice = BUYING_POWER_ASSETS.has(commissionAsset) ? 1 : prices.get(commissionAsset + "USDT");
      if (Number.isFinite(commission) && Number.isFinite(feePrice)) estimatedFees += commission * (feePrice || 1);
      else if (commission > 0) hasUnpricedFees = true;
    }
    return {
      totalTrades: filteredTrades.length,
      tradedVolume,
      buyOrders: buyOrderIds.size,
      buyAmount,
      sellOrders: sellOrderIds.size,
      sellAmount,
      estimatedFees,
      hasUnpricedFees,
    };
  }, [filteredTrades, prices]);
  const openOrderStats = useMemo(() => openOrders.reduce(
    (summary, order) => {
      const amount = Number(order.price) * Number(order.quantity);
      if (Number.isFinite(amount)) summary.amount += amount;
      return summary;
    },
    { count: 0, amount: 0 }
  ), [openOrders]);
  const symbolSummaries = useMemo(() => {
    const balances = new Map((account?.balances || []).map((balance) => [balance.asset.toUpperCase(), balance]));
    const hasHistoryFilter = historySymbolFilter !== "all" || Boolean(historyFromDate) || Boolean(historyToDate);
    const assets = hasHistoryFilter
      ? new Set(summaryPnlByAsset.keys())
      : new Set([...summaryPnlByAsset.keys(), ...balances.keys()]);
    return Array.from(assets).filter((asset) => !BUYING_POWER_ASSETS.has(asset)).sort().map((asset) => {
      const balance = balances.get(asset);
      const pnl = summaryPnlByAsset.get(asset);
      const averageCost = BEGINNING_AVERAGE_COST_OVERRIDES[asset] ?? pnl?.averageCost ?? null;
      const price = prices.get(asset + "USDT") || 0;
      const total = Number(balance?.total || 0);
      const unrealizedPnl = averageCost !== null && price > 0 ? (price - averageCost) * total : pnl?.unrealizedPnl ?? null;
      return {
        asset,
        averageCost,
        realizedPnl: pnl?.realizedPnl ?? null,
        unrealizedPnl,
      };
    });
  }, [account, historyFromDate, historySymbolFilter, historyToDate, prices, summaryPnlByAsset]);
  const visibleSymbolSummaries = useMemo(() => hideUnavailableAssets
    ? symbolSummaries.filter((summary) => summary.averageCost !== null || summary.realizedPnl !== null || summary.unrealizedPnl !== null)
    : symbolSummaries,
  [hideUnavailableAssets, symbolSummaries]);

  const performanceReport = useMemo(() => {
    const from = performanceFromDate ? new Date(performanceFromDate + "T00:00:00").getTime() : undefined;
    const to = performanceToDate ? new Date(performanceToDate + "T23:59:59.999").getTime() : undefined;
    return calculatePerformanceReport(trades, portfolioSnapshots, prices, { from, to });
  }, [performanceFromDate, performanceToDate, portfolioSnapshots, prices, trades]);
  const exportPerformanceReport = () => downloadCsv("binance-performance-report.csv", ["Symbol", "Fills", "Volume USDT", "Realized P/L USDT", "Fees USDT", "Wins", "Losses", "Win rate %", "Average win USDT", "Average loss USDT"], performanceReport.symbols.map((item) => [item.symbol, item.trades, item.volume, item.realizedPnl, item.fees, item.wins, item.losses, item.winRate, item.averageWin, item.averageLoss]));
  const exportTradeHistory = () => downloadCsv(
    "binance-trade-history.csv",
    ["Time", "Pair", "Side", "Price", "Executed", "Amount", "Fee"],
    trades.map((trade) => [new Date(trade.time).toISOString(), trade.symbol, trade.side, trade.price, trade.quantity, trade.quoteQuantity, trade.commission + " " + trade.commissionAsset])
  );

  const addPriceAlert = () => {
    const target = Number(alertPrice);
    if (!symbol || !(target > 0)) {
      setAlertNotice("Enter a valid alert price.");
      return;
    }
    const nextAlerts = [...priceAlerts, { id: String(Date.now()), symbol, condition: alertCondition, price: target, triggeredAt: null }];
    setPriceAlerts(nextAlerts);
    writePriceAlerts(nextAlerts);
    setAlertPrice("");
    setAlertNotice("Alert saved for " + symbol + ".");
  };

  const removePriceAlert = (id: string) => {
    const nextAlerts = priceAlerts.filter((alert) => alert.id !== id);
    setPriceAlerts(nextAlerts);
    writePriceAlerts(nextAlerts);
  };

  const exportBackup = () => {
    const parseLocalJson = (key: string) => {
      try { return JSON.parse(window.localStorage.getItem(key) || "[]"); } catch { return []; }
    };
    downloadJson("binance-analytics-backup.json", {
      exportedAt: new Date().toISOString(),
      trades,
      portfolioSnapshots,
      trackedSymbols,
      dcaStrategies: parseLocalJson("trading-app:dca-strategies"),
      dcaCycles: parseLocalJson("trading-app:dca-cycles"),
      history: {
        complete: historyComplete,
        updatedAt: historyCachedAt,
        oldestTradeTime: historyOldestAt,
        newestTradeTime: historyNewestAt,
        lastFullFetchAt: historyLastFullFetchAt,
        lastRecentRefreshAt: historyLastRecentRefreshAt,
      },
    });
    setBackupNotice("Backup exported without API credentials.");
  };

  const importBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const result = parseCryptoBackupText(await file.text());
      if (!result.ok) {
        setBackupNotice(result.error);
        return;
      }
      const data = result.data;
      const bounds = getTradeBounds(data.trades);
      const updatedAt = Date.now();
      setTrades(data.trades);
      setTrackedSymbols(data.trackedSymbols);
      setHistorySymbols(data.trackedSymbols);
      setHistoryCachedAt(data.history.updatedAt ?? updatedAt);
      setHistoryOldestAt(data.history.oldestTradeTime ?? bounds.oldestTradeTime);
      setHistoryNewestAt(data.history.newestTradeTime ?? bounds.newestTradeTime);
      setHistoryLastFullFetchAt(data.history.lastFullFetchAt);
      setHistoryLastRecentRefreshAt(data.history.lastRecentRefreshAt);
      setHistoryComplete(data.history.complete);
      setPortfolioSnapshots(data.portfolioSnapshots);
      writeTrackedSymbols(data.trackedSymbols);
      writeTradeHistoryCache({
        trades: data.trades,
        symbols: data.trackedSymbols,
        complete: data.history.complete,
        updatedAt: data.history.updatedAt ?? updatedAt,
        oldestTradeTime: data.history.oldestTradeTime ?? bounds.oldestTradeTime,
        newestTradeTime: data.history.newestTradeTime ?? bounds.newestTradeTime,
        lastFullFetchAt: data.history.lastFullFetchAt,
        lastRecentRefreshAt: data.history.lastRecentRefreshAt,
        warnings: [],
      });
      window.localStorage.setItem("trading-app:binance-portfolio-snapshots:v1", JSON.stringify(data.portfolioSnapshots));
      window.localStorage.setItem("trading-app:dca-strategies", JSON.stringify(data.dcaStrategies));
      window.localStorage.setItem("trading-app:dca-cycles", JSON.stringify(data.dcaCycles));
      window.dispatchEvent(new Event("dca-backup-imported"));
      setBackupNotice("Backup imported: " + data.trades.length + " fills and " + data.portfolioSnapshots.length + " snapshots.");
    } catch (error) {
      setBackupNotice(error instanceof Error ? error.message : "Backup import failed.");
    }
  };

  const exportPortfolioSnapshots = () => downloadCsv(
    "binance-portfolio-snapshots.csv",
    ["Time", "Total value USDT", "Buying power USDT", "Invested value USDT", "Realized P/L USDT", "Unrealized P/L USDT", "Prices complete"],
    portfolioSnapshots.map((snapshot) => [new Date(snapshot.timestamp).toISOString(), snapshot.totalValue, snapshot.buyingPower, snapshot.investedValue, snapshot.realizedPnl, snapshot.unrealizedPnl, snapshot.pricesComplete])
  );

  return (
    <section id="crypto-overview" className="space-y-6 scroll-mt-24">
      <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-amber-300">Binance Crypto</p><h2 className="mt-1 text-2xl font-bold text-white">Portfolio & analysis</h2><p className="mt-2 text-sm text-slate-300">{status}</p></div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => void sync()} disabled={loading || historyLoading} className="rounded-lg border border-amber-300/40 px-4 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50">{loading ? "Syncing..." : "Sync now"}</button>
            <button type="button" onClick={() => void refreshRecentHistory()} disabled={loading || historyLoading} className="rounded-lg border border-cyan-300/40 px-4 py-2 text-sm font-semibold text-cyan-200 disabled:opacity-50">{historyLoading ? "Refreshing..." : "Refresh recent"}</button>

          </div>
        </div>
        <p className="mt-4 text-xs text-slate-400">Read-only mode. Live trading and withdrawals are disabled by design.</p>
      </div>
      {!configured && <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5 text-sm text-slate-300">Configure <code>BINANCE_API_KEY</code> and <code>BINANCE_API_SECRET</code> server-side. Never use <code>VITE_</code> credentials.</div>}
      {warning && <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-200">{warning}</div>}
      {configured && account && <>
        <div className="grid gap-4 md:grid-cols-4"><div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Estimated value</p><p className="mt-2 text-xl font-bold text-white">{numberText(totalValue)} USDT</p><p className="text-xs text-slate-500">priced assets only</p></div><div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Buying power</p><p className="mt-2 text-xl font-bold text-white">{numberText(buyingPower)} USDT</p><p className="text-xs text-slate-500">available USDT balance</p></div><div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Total Realized P/L</p><p className={"mt-2 text-xl font-bold " + pnlClass(totalRealizedPnl)}>{pnlText(totalRealizedPnl)}</p><p className="text-xs text-slate-500">from synchronized fills</p></div><div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Total Unrealized P/L</p><p className={"mt-2 text-xl font-bold " + pnlClass(totalUnrealizedPnl)}>{pnlText(totalUnrealizedPnl)}</p><p className="text-xs text-slate-500">open holdings estimate</p></div></div>

        <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-800/50"><div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 id="crypto-snapshots" className="scroll-mt-24 font-semibold text-white">Performance snapshots</h3><p className="mt-1 text-xs text-slate-400">Read-only valuation history is saved locally after successful syncs.</p>{backupNotice && <p className="mt-1 text-[11px] text-cyan-200" role="status">{backupNotice}</p>}</div><div className="flex flex-wrap items-center gap-2"><p className="text-xs text-slate-500">{portfolioSnapshots.length} snapshot(s)</p><button type="button" onClick={exportPortfolioSnapshots} disabled={!portfolioSnapshots.length} className="rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-300 disabled:opacity-40">Export CSV</button><button type="button" onClick={exportBackup} className="rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-300">Backup JSON</button><label className="cursor-pointer rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-300">Restore JSON<input type="file" accept="application/json,.json" onChange={(event) => void importBackup(event)} className="hidden" /></label></div></div></div><div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-xs text-slate-400">Latest value</p><p className="mt-1 text-lg font-bold text-white">{numberText(portfolioSnapshots[portfolioSnapshots.length - 1]?.totalValue ?? totalValue)} USDT</p></div><div><p className="text-xs text-slate-400">Latest buying power</p><p className="mt-1 text-lg font-bold text-white">{numberText(portfolioSnapshots[portfolioSnapshots.length - 1]?.buyingPower ?? buyingPower)} USDT</p></div><div><p className="text-xs text-slate-400">Snapshot window</p><p className="mt-1 text-sm font-semibold text-white">{snapshotPerformance ? new Date(snapshotPerformance.first.timestamp).toLocaleDateString() + " → " + new Date(snapshotPerformance.latest.timestamp).toLocaleDateString() : "Waiting for a second sync"}</p></div><div><p className="text-xs text-slate-400">Window change</p><p className={"mt-1 text-lg font-bold " + pnlClass(snapshotPerformance?.change ?? null)}>{snapshotPerformance ? pnlText(snapshotPerformance.change) + (snapshotPerformance.changePercent === null ? "" : " · " + numberText(snapshotPerformance.changePercent, 2) + "%") : "Unavailable"}</p></div></div></div>
        <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-800/50">
          <div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 id="crypto-performance" className="scroll-mt-24 font-semibold text-white">Performance report</h3><p className="mt-1 text-xs text-slate-400">FIFO realized results and account snapshots for the selected period.</p></div>
              <div className="flex flex-wrap gap-2">
                <label className="text-[11px] text-slate-400">From<input type="date" value={performanceFromDate} onChange={(event) => setPerformanceFromDate(event.target.value)} className="ml-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white" /></label>
                <label className="text-[11px] text-slate-400">To<input type="date" value={performanceToDate} onChange={(event) => setPerformanceToDate(event.target.value)} className="ml-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white" /></label>
                <button type="button" onClick={exportPerformanceReport} disabled={!performanceReport.symbols.length} className="self-end rounded-md border border-cyan-300/40 px-2 py-1 text-[11px] text-cyan-200 disabled:opacity-40">Export CSV</button><button type="button" onClick={() => { setPerformanceFromDate(""); setPerformanceToDate(""); }} className="self-end rounded-md border border-slate-600 px-2 py-1 text-[11px] text-slate-300">All time</button>
              </div>
            </div>
          </div>
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
            <div><p className="text-xs text-slate-400">Fills</p><p className="mt-1 text-lg font-bold text-white">{performanceReport.tradeCount}</p><p className="text-[11px] text-slate-500">{performanceReport.wins} wins / {performanceReport.losses} losses</p></div>
            <div><p className="text-xs text-slate-400">Net realized P/L</p><p className={"mt-1 text-lg font-bold " + pnlClass(performanceReport.realizedPnl)}>{pnlText(performanceReport.realizedPnl)}</p><p className="text-[11px] text-slate-500">FIFO estimate</p></div>
            <div><p className="text-xs text-slate-400">Win rate</p><p className="mt-1 text-lg font-bold text-white">{performanceReport.winRate === null ? "Unavailable" : numberText(performanceReport.winRate, 1) + "%"}</p><p className="text-[11px] text-slate-500">sample: {performanceReport.wins + performanceReport.losses}</p></div>
            <div><p className="text-xs text-slate-400">Expectancy</p><p className={"mt-1 text-lg font-bold " + pnlClass(performanceReport.expectancy)}>{pnlText(performanceReport.expectancy)}</p><p className="text-[11px] text-slate-500">per closed fill</p></div>
            <div><p className="text-xs text-slate-400">Profit factor</p><p className="mt-1 text-lg font-bold text-white">{performanceReport.profitFactor === null ? "Unavailable" : Number.isFinite(performanceReport.profitFactor) ? numberText(performanceReport.profitFactor, 2) : "∞"}</p><p className="text-[11px] text-slate-500">gross wins / losses</p></div>
            <div><p className="text-xs text-slate-400">Max drawdown</p><p className="mt-1 text-lg font-bold text-rose-200">{numberText(performanceReport.maxDrawdown)} USDT</p><p className="text-[11px] text-slate-500">{performanceReport.maxDrawdownPercent === null ? "Unavailable" : numberText(performanceReport.maxDrawdownPercent, 1) + "%"}</p></div>
            <div><p className="text-xs text-slate-400">Fees</p><p className="mt-1 text-lg font-bold text-white">{performanceReport.totalFees === null ? "Unavailable" : numberText(performanceReport.totalFees) + " USDT"}</p><p className="text-[11px] text-slate-500">{performanceReport.unpricedFees ? performanceReport.unpricedFees + " unpriced" : "all priced"}</p></div>
            <div><p className="text-xs text-slate-400">Snapshot change</p><p className={"mt-1 text-lg font-bold " + pnlClass(performanceReport.snapshotChange)}>{performanceReport.snapshotChange === null ? "Unavailable" : pnlText(performanceReport.snapshotChange)}</p><p className="text-[11px] text-slate-500">{performanceReport.snapshotChangePercent === null ? "Need two snapshots" : numberText(performanceReport.snapshotChangePercent, 1) + "%"}</p></div>
          </div>
          <div className="border-t border-slate-700 overflow-x-auto">
            <table className="min-w-full text-left text-xs"><thead className="bg-slate-900/50 uppercase text-slate-400"><tr><th className="px-5 py-3">Symbol</th><th className="px-5 py-3">Fills</th><th className="px-5 py-3">Volume</th><th className="px-5 py-3">Realized P/L</th><th className="px-5 py-3">Win rate</th><th className="px-5 py-3">Average win</th><th className="px-5 py-3">Average loss</th></tr></thead><tbody className="divide-y divide-slate-800">{performanceReport.symbols.map((item) => <tr key={item.symbol} className="text-slate-200"><td className="px-5 py-3 font-semibold">{item.symbol}</td><td className="px-5 py-3">{item.trades}</td><td className="px-5 py-3">{numberText(item.volume)} USDT</td><td className={"px-5 py-3 font-semibold " + pnlClass(item.realizedPnl)}>{pnlText(item.realizedPnl)}</td><td className="px-5 py-3">{item.winRate === null ? "Unavailable" : numberText(item.winRate, 1) + "%"}</td><td className="px-5 py-3 text-emerald-300">{item.averageWin === null ? "Unavailable" : "+" + numberText(item.averageWin) + " USDT"}</td><td className="px-5 py-3 text-rose-300">{item.averageLoss === null ? "Unavailable" : numberText(item.averageLoss) + " USDT"}</td></tr>)}</tbody></table>
            {!performanceReport.symbols.length && <p className="px-5 py-4 text-sm text-slate-500">No performance data for the selected period.</p>}
          </div>
        </div>        <div className="overflow-hidden rounded-xl border border-slate-700"><div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 id="crypto-holdings" className="scroll-mt-24 font-semibold text-white">Holdings and allocation</h3><p className="mt-1 text-xs text-slate-400">Estimated USDT P/L · XRP opening average cost $2.61; other assets use synchronized fills</p></div><label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={hideUnavailableAssets} onChange={(event) => setHideUnavailableAssets(event.target.checked)} className="h-4 w-4 accent-cyan-400" />Hide unavailable non-fiat assets</label></div></div><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-900/50 text-xs uppercase text-slate-400"><tr><th className="px-5 py-3">Asset</th><th className="px-5 py-3">Total</th><th className="px-5 py-3">Average cost</th><th className="px-5 py-3">USDT price</th><th className="px-5 py-3">Value</th><th className="px-5 py-3">Allocation</th><th className="px-5 py-3">Realized P/L</th><th className="px-5 py-3">Unrealized P/L</th></tr></thead><tbody className="divide-y divide-slate-800">{visibleHoldings.map((holding) => <tr key={holding.asset} className="text-slate-200"><td className="px-5 py-3 font-semibold">{holding.asset}</td><td className="px-5 py-3">{holding.total}</td><td className="px-5 py-3">{holding.averageCost !== null ? numberText(holding.averageCost, 8) + " USDT" : "Unavailable"}</td><td className="px-5 py-3">{holding.price ? numberText(holding.price, 8) : "Unavailable"}</td><td className="px-5 py-3">{holding.value ? numberText(holding.value) + " USDT" : "Unavailable"}</td><td className="px-5 py-3">{totalValue && holding.value ? numberText(holding.value / totalValue * 100, 1) + "%" : "—"}</td><td className={"px-5 py-3 font-semibold " + pnlClass(holding.realizedPnl)}>{pnlText(holding.realizedPnl)}</td><td className={"px-5 py-3 font-semibold " + pnlClass(holding.unrealizedPnl)}>{pnlText(holding.unrealizedPnl)}</td></tr>)}</tbody></table></div></div>
        <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-800/50">
          <div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 id="crypto-summary" className="scroll-mt-24 font-semibold text-white">Trading summary</h3>
                <p className="mt-1 text-xs text-slate-400">All statistics from synchronized Binance fills and current open orders.</p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={hideUnavailableAssets} onChange={(event) => setHideUnavailableAssets(event.target.checked)} className="h-4 w-4 accent-cyan-400" />
                Hide unavailable non-fiat assets
              </label>
            </div>
          </div>
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <div><p className="text-xs text-slate-400">Total trades</p><p className="mt-1 text-lg font-bold text-white">{tradeStats.totalTrades}</p><p className="text-xs text-slate-500">fills loaded</p></div>
            <div><p className="text-xs text-slate-400">Traded volume</p><p className="mt-1 text-lg font-bold text-white">{numberText(tradeStats.tradedVolume)} USDT</p><p className="text-xs text-slate-500">buy + sell volume</p></div>
            <div><p className="text-xs text-slate-400">Open order amount</p><p className="mt-1 text-lg font-bold text-white">{numberText(openOrderStats.amount)} USDT</p><p className="text-xs text-slate-500">{openOrderStats.count} open orders</p></div>
            <div><p className="text-xs text-slate-400">BUY orders / amount</p><p className="mt-1 text-lg font-bold text-emerald-300">{tradeStats.buyOrders} / {numberText(tradeStats.buyAmount)} USDT</p><p className="text-xs text-slate-500">filled order volume</p></div>
            <div><p className="text-xs text-slate-400">SELL orders / amount</p><p className="mt-1 text-lg font-bold text-rose-300">{tradeStats.sellOrders} / {numberText(tradeStats.sellAmount)} USDT</p><p className="text-xs text-slate-500">filled order volume</p></div>
            <div><p className="text-xs text-slate-400">Estimated fees</p><p className="mt-1 text-lg font-bold text-white">{numberText(tradeStats.estimatedFees)} USDT</p><p className="text-xs text-slate-500">{tradeStats.hasUnpricedFees ? "some fees lack a price" : "converted to USDT"}</p></div>
          </div>
          <div className="overflow-x-auto border-t border-slate-700">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-900/50 text-xs uppercase text-slate-400"><tr><th className="px-5 py-3">Symbol</th><th className="px-5 py-3">Average cost</th><th className="px-5 py-3">Realized P/L</th><th className="px-5 py-3">Unrealized P/L</th></tr></thead>
              <tbody className="divide-y divide-slate-800">
                {visibleSymbolSummaries.map((summary) => <tr key={summary.asset} className="text-slate-200"><td className="px-5 py-3 font-semibold">{summary.asset}</td><td className="px-5 py-3">{summary.averageCost !== null ? numberText(summary.averageCost, 8) + " USDT" : "Unavailable"}</td><td className={"px-5 py-3 font-semibold " + pnlClass(summary.realizedPnl)}>{pnlText(summary.realizedPnl)}</td><td className={"px-5 py-3 font-semibold " + pnlClass(summary.unrealizedPnl)}>{pnlText(summary.unrealizedPnl)}</td></tr>)}
              </tbody>
            </table>
            {!visibleSymbolSummaries.length && <p className="px-5 py-4 text-sm text-slate-500">No symbol statistics available for the current view.</p>}
          </div>
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5">
            <div className="flex items-center justify-between gap-3">
              <div><h3 id="crypto-market" className="scroll-mt-24 font-semibold text-white">Market analysis</h3><p className="text-xs text-slate-400">Public Binance {MARKET_TIMEFRAMES.find((timeframe) => timeframe.value === marketTimeframe)?.label || "daily"} candles · analysis only{marketPricesUpdatedAt ? " · prices refreshed " + new Date(marketPricesUpdatedAt).toLocaleTimeString() : ""}{marketPriceRefreshErrorAt ? " · stale refresh" : ""}</p></div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <select aria-label="Market symbol" value={symbol} onChange={(event) => setSymbol(event.target.value)} className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white">{tickers.map((item) => <option key={item.symbol}>{item.symbol}</option>)}</select>
                <select aria-label="Price action timeframe" value={marketTimeframe} onChange={(event) => setMarketTimeframe(event.target.value as MarketTimeframe)} className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white">{MARKET_TIMEFRAMES.map((timeframe) => <option key={timeframe.value} value={timeframe.value}>{timeframe.label}</option>)}</select><button type="button" onClick={() => void refreshMarketPriceNow()} disabled={marketPriceRefreshing || !configured} className="rounded-lg border border-cyan-300/40 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-50" aria-label="Sync market prices">{marketPriceRefreshing ? "Syncing price..." : "Sync price"}</button>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-4">
              <div><p className="text-xs text-slate-400">Last price</p><p className="mt-1 text-xl font-bold text-white">{ticker ? numberText(Number(ticker.price), 8) : "—"}</p></div>
              <div><p className="text-xs text-slate-400">24h change</p><p className="mt-1 text-xl font-bold text-white">{ticker ? numberText(Number(ticker.changePercent), 2) + "%" : "—"}</p></div>
              <div><p className="text-xs text-slate-400">Recent candle move</p><p className="mt-1 text-xl font-bold text-white">{Number.isFinite(move) ? numberText(move, 2) + "%" : "—"}</p></div>
              <div><p className="text-xs text-slate-400">Candles loaded</p><p className="mt-1 text-xl font-bold text-white">{candles.length || "—"}</p></div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-700 pt-5">
              <div><p className="text-xs text-slate-400">Support</p><p className="mt-1 text-lg font-bold text-white">{priceAction ? numberText(priceAction.support, 8) + " USDT" : "—"}</p></div>
              <div><p className="text-xs text-slate-400">Resistance</p><p className="mt-1 text-lg font-bold text-white">{priceAction ? numberText(priceAction.resistance, 8) + " USDT" : "—"}</p></div>
              <div><p className="text-xs text-slate-400">Trend</p><p className="mt-1 text-lg font-bold text-white">{priceAction?.trend || "—"}</p></div>
              <div><p className="text-xs text-slate-400">Suggested opening price</p><p className="mt-1 text-lg font-bold text-cyan-300">{priceAction ? numberText(priceAction.suggestedEntry, 8) + " USDT" : "—"}</p></div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-700 pt-5">
              <div><p className="text-xs text-slate-400">EMA 20</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.ema20 !== null && priceAction?.ema20 !== undefined ? numberText(priceAction.ema20, 8) : "Unavailable"}</p></div>
              <div><p className="text-xs text-slate-400">EMA 50</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.ema50 !== null && priceAction?.ema50 !== undefined ? numberText(priceAction.ema50, 8) : "Unavailable"}</p></div>
              <div><p className="text-xs text-slate-400">EMA 200</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.ema200 !== null && priceAction?.ema200 !== undefined ? numberText(priceAction.ema200, 8) : "Unavailable - need 200 candles"}</p></div>
              <div><p className="text-xs text-slate-400">RSI 14</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.rsi14 !== null && priceAction?.rsi14 !== undefined ? numberText(priceAction.rsi14, 1) : "Unavailable"}</p></div>
              <div><p className="text-xs text-slate-400">ATR 14</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.atr14 !== null && priceAction?.atr14 !== undefined ? numberText(priceAction.atr14, 8) : "Unavailable"}</p></div>
              <div><p className="text-xs text-slate-400">Volume ratio</p><p className="mt-1 text-sm font-semibold text-white">{priceAction?.volumeRatio !== null && priceAction?.volumeRatio !== undefined ? numberText(priceAction.volumeRatio, 2) + "x" : "Unavailable"}</p></div>
            </div>
            <p className="mt-4 text-xs text-slate-500">Why this suggestion: {priceAction?.rationale || "Indicators are unavailable until enough valid candles load."} This is analysis only, not a guaranteed signal.</p>            <div className="mt-5 border-t border-slate-700 pt-4">
              <p className="text-xs font-semibold text-slate-300">Price alerts (local only)</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <select value={alertCondition} onChange={(event) => setAlertCondition(event.target.value as PriceAlert["condition"])} className="rounded-md border border-slate-600 bg-slate-900 px-2 py-2 text-xs text-white"><option value="below">Below</option><option value="above">Above</option></select>
                <input type="number" min="0" step="any" value={alertPrice} onChange={(event) => setAlertPrice(event.target.value)} placeholder="Target price" aria-label="Alert target price" className="min-w-28 flex-1 rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" />
                <button type="button" onClick={addPriceAlert} className="rounded-md border border-cyan-300/40 px-3 py-2 text-xs font-semibold text-cyan-200">Add alert</button>
              </div>
              {alertNotice && <p className="mt-2 text-[11px] text-amber-200" role="status">{alertNotice}</p>}
              <div className="mt-2 space-y-1">{priceAlerts.filter((alert) => alert.symbol === symbol).map((alert) => <div key={alert.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-400"><span>{alert.symbol} {alert.condition} {numberText(alert.price, 8)} {alert.triggeredAt ? "· triggered" : "· waiting"}</span><button type="button" onClick={() => removePriceAlert(alert.id)} className="text-slate-500 hover:text-white">Remove</button></div>)}</div>
            </div>          </div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="crypto-history" className="scroll-mt-24 font-semibold text-white">Trade history</h3>
                <p className="mt-1 text-xs text-slate-400">{filteredTrades.length} shown · {trades.length} loaded · {historyCachedAt ? "cache updated " + new Date(historyCachedAt).toLocaleString() : "history not cached"}{!historyComplete ? " · partial history" : ""}</p>
                <p className="mt-1 text-[11px] text-slate-500">{historyOldestAt ? "oldest " + new Date(historyOldestAt).toLocaleDateString() : "oldest unavailable"} · {historyNewestAt ? "newest " + new Date(historyNewestAt).toLocaleDateString() : "newest unavailable"}{historyLastFullFetchAt ? " · full fetch " + new Date(historyLastFullFetchAt).toLocaleString() : ""}{historyLastRecentRefreshAt ? " · recent refresh " + new Date(historyLastRecentRefreshAt).toLocaleString() : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2"><button type="button" onClick={exportTradeHistory} disabled={!trades.length} className="rounded-md border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-300 disabled:opacity-40">Export CSV</button><button type="button" onClick={() => void fetchFullHistory()} disabled={loading || historyLoading || !configured} className="rounded-md bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:opacity-50">{historyLoading ? "Fetching all..." : "Fetch all history"}</button></div>
            </div>
            <p className="mt-3 text-[11px] text-slate-500">Fetch all available fills for every tracked symbol. Binance pages contain up to 1,000 fills; this is not limited to 100 rows.</p>
            <div className="mt-4 rounded-lg border border-slate-700 bg-slate-900/40 p-3">
              <p className="text-xs font-semibold text-slate-300">Tracked history symbols</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {trackedSymbols.map((trackedSymbol) => <span key={trackedSymbol} className="inline-flex items-center gap-1 rounded-full border border-slate-600 px-2 py-1 text-[11px] text-slate-300">{trackedSymbol}<button type="button" onClick={() => removeTrackedSymbol(trackedSymbol)} className="text-slate-500 hover:text-white" aria-label={"Remove " + trackedSymbol}>×</button></span>)}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <input value={newTrackedSymbol} onChange={(event) => setNewTrackedSymbol(event.target.value.toUpperCase())} onKeyDown={(event) => { if (event.key === "Enter") addTrackedSymbol(); }} placeholder="e.g. BTCUSDT" aria-label="Add tracked Binance symbol" className="min-w-40 flex-1 rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" />
                <button type="button" onClick={addTrackedSymbol} className="rounded-md border border-cyan-300/40 px-3 py-2 text-xs font-semibold text-cyan-200">Add symbol</button>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Saved in this browser. Add closed-position pairs before using Fetch all history.</p>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-slate-400">Symbol
                <select value={historySymbolFilter} onChange={(event) => setHistorySymbolFilter(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white">
                  <option value="all">All symbols</option>
                  {Array.from(new Set(trades.map((trade) => trade.symbol))).sort().map((tradeSymbol) => <option key={tradeSymbol} value={tradeSymbol}>{tradeSymbol}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-400">From
                <input type="date" value={historyFromDate} onChange={(event) => setHistoryFromDate(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" />
              </label>
              <label className="text-xs text-slate-400">To
                <input type="date" value={historyToDate} onChange={(event) => setHistoryToDate(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" />
              </label>
              <button type="button" onClick={() => { setHistorySymbolFilter("all"); setHistoryFromDate(""); setHistoryToDate(""); }} className="self-end rounded-md border border-slate-600 px-3 py-2 text-xs text-slate-300 hover:border-slate-400 hover:text-white">Clear filters</button>
            </div>
            <div className="mt-4 max-h-64 overflow-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="text-slate-400"><tr><th className="py-2 pr-4">Time</th><th className="py-2 pr-4">Pair</th><th className="py-2 pr-4">Side</th><th className="py-2 pr-4">Price</th><th className="py-2 pr-4">Executed</th><th className="py-2 pr-4">Amount</th><th className="py-2">Fee</th></tr></thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredTrades.map((trade) => <tr key={trade.id} className="text-slate-200"><td className="py-2 pr-4 whitespace-nowrap">{new Date(trade.time).toLocaleString()}</td><td className="py-2 pr-4 font-semibold">{trade.symbol}</td><td className={"py-2 pr-4 font-semibold " + (trade.side === "BUY" ? "text-emerald-300" : "text-rose-300")}>{trade.side}</td><td className="py-2 pr-4">{trade.price}</td><td className="py-2 pr-4">{trade.quantity}</td><td className="py-2 pr-4">{trade.quoteQuantity}</td><td className="py-2">{trade.commission} {trade.commissionAsset}</td></tr>)}
                </tbody>
              </table>
              {!filteredTrades.length && <p className="py-4 text-sm text-slate-500">No fills match the current filters.</p>}
            </div>
          </div>
        </div>
        <EarnCalculator apiBaseUrl={apiBaseUrl} />
        <DcaSimulator markets={tickers.map((ticker) => ({ symbol: ticker.symbol, price: Number(ticker.price) }))} defaultSymbol={symbol} apiBaseUrl={apiBaseUrl} priceActionInterval={marketTimeframe} priceActionLabel={MARKET_TIMEFRAMES.find((timeframe) => timeframe.value === marketTimeframe)?.label || "daily"} trades={trades} accountValue={totalValue} buyingPower={buyingPower} />
      </>}
    </section>
  );
};

export default CryptoWorkspaceFull;

