import type { BinanceTrade } from "./binanceApi";
import type { PortfolioSnapshot } from "./portfolioSnapshots";

export interface CryptoBackupPayload {
  exportedAt?: string;
  trades: BinanceTrade[];
  portfolioSnapshots: PortfolioSnapshot[];
  trackedSymbols: string[];
  dcaStrategies: unknown[];
  dcaCycles: unknown[];
  history?: {
    complete?: boolean;
    updatedAt?: number | null;
    oldestTradeTime?: number | null;
    newestTradeTime?: number | null;
    lastFullFetchAt?: number | null;
    lastRecentRefreshAt?: number | null;
  };
}

export interface ValidatedCryptoBackup {
  trades: BinanceTrade[];
  portfolioSnapshots: PortfolioSnapshot[];
  trackedSymbols: string[];
  dcaStrategies: unknown[];
  dcaCycles: unknown[];
  history: Required<NonNullable<CryptoBackupPayload["history"]>>;
}

const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const safeText = (value: unknown): string => String(value ?? "").slice(0, 200);

const normalizeSymbol = (value: unknown): string | null => {
  const symbol = String(value ?? "").trim().toUpperCase();
  return SYMBOL_PATTERN.test(symbol) ? symbol : null;
};

const normalizeTrade = (value: unknown): BinanceTrade | null => {
  if (!isRecord(value)) return null;
  const symbol = normalizeSymbol(value.symbol);
  const id = safeText(value.id);
  if (!symbol || !id || !Number.isFinite(Number(value.time))) return null;
  const side = String(value.side).toUpperCase();
  if (side !== "BUY" && side !== "SELL") return null;
  return {
    id,
    orderId: safeText(value.orderId),
    symbol,
    side,
    quantity: safeText(value.quantity),
    price: safeText(value.price),
    quoteQuantity: safeText(value.quoteQuantity),
    commission: safeText(value.commission),
    commissionAsset: safeText(value.commissionAsset).toUpperCase(),
    time: Number(value.time),
    isMaker: Boolean(value.isMaker),
  };
};

const normalizeSnapshot = (value: unknown): PortfolioSnapshot | null => {
  if (!isRecord(value)) return null;
  const timestamp = Number(value.timestamp);
  const totalValue = Number(value.totalValue);
  const buyingPower = Number(value.buyingPower);
  const investedValue = Number(value.investedValue);
  if (![timestamp, totalValue, buyingPower, investedValue].every(Number.isFinite)) return null;
  return {
    timestamp,
    totalValue,
    buyingPower,
    investedValue,
    realizedPnl: value.realizedPnl === null ? null : Number.isFinite(Number(value.realizedPnl)) ? Number(value.realizedPnl) : null,
    unrealizedPnl: value.unrealizedPnl === null ? null : Number.isFinite(Number(value.unrealizedPnl)) ? Number(value.unrealizedPnl) : null,
    pricesComplete: Boolean(value.pricesComplete),
  };
};

const finiteOrNull = (value: unknown): number | null =>
  Number.isFinite(Number(value)) ? Number(value) : null;

export const validateCryptoBackup = (value: unknown): { ok: true; data: ValidatedCryptoBackup } | { ok: false; error: string } => {
  if (!isRecord(value)) return { ok: false, error: "Backup must contain a JSON object." };
  const trades = Array.isArray(value.trades) ? value.trades.map(normalizeTrade).filter((trade): trade is BinanceTrade => Boolean(trade)) : [];
  const portfolioSnapshots = Array.isArray(value.portfolioSnapshots)
    ? value.portfolioSnapshots.map(normalizeSnapshot).filter((snapshot): snapshot is PortfolioSnapshot => Boolean(snapshot))
    : [];
  const backupSymbols = Array.isArray(value.trackedSymbols)
    ? value.trackedSymbols.map(normalizeSymbol).filter((symbol): symbol is string => Boolean(symbol))
    : [];
  const trackedSymbols = Array.from(new Set([...backupSymbols, ...trades.map((trade) => trade.symbol)]));
  const dcaStrategies = Array.isArray(value.dcaStrategies) ? value.dcaStrategies.filter(isRecord).slice(0, 2000) : [];
  const dcaCycles = Array.isArray(value.dcaCycles) ? value.dcaCycles.filter(isRecord).slice(0, 2000) : [];
  const history = isRecord(value.history) ? value.history : {};

  if (!trades.length && !portfolioSnapshots.length && !trackedSymbols.length && !dcaStrategies.length && !dcaCycles.length) {
    return { ok: false, error: "Backup does not contain any recognized trading data." };
  }

  return {
    ok: true,
    data: {
      trades,
      portfolioSnapshots,
      trackedSymbols,
      dcaStrategies,
      dcaCycles,
      history: {
        complete: Boolean(history.complete),
        updatedAt: finiteOrNull(history.updatedAt),
        oldestTradeTime: finiteOrNull(history.oldestTradeTime),
        newestTradeTime: finiteOrNull(history.newestTradeTime),
        lastFullFetchAt: finiteOrNull(history.lastFullFetchAt),
        lastRecentRefreshAt: finiteOrNull(history.lastRecentRefreshAt),
      },
    },
  };
};

export const parseCryptoBackupText = (text: string): { ok: true; data: ValidatedCryptoBackup } | { ok: false; error: string } => {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) {
    return { ok: false, error: "Backup is too large. Maximum size is 5 MB." };
  }
  try {
    return validateCryptoBackup(JSON.parse(text));
  } catch {
    return { ok: false, error: "Backup is not valid JSON." };
  }
};