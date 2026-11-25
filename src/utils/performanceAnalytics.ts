import type { BinanceTrade } from "./binanceApi";
import type { PortfolioSnapshot } from "./portfolioSnapshots";

const BUYING_POWER_ASSETS = new Set([
  "USDT", "USDC", "FDUSD", "BUSD", "TUSD", "USD", "EUR", "GBP", "AUD",
  "BRL", "TRY", "UAH", "RUB", "NGN", "ZAR",
]);

export interface PerformanceFilters {
  from?: number;
  to?: number;
}

export interface SymbolPerformance {
  symbol: string;
  trades: number;
  volume: number;
  realizedPnl: number;
  fees: number | null;
  wins: number;
  losses: number;
  winRate: number | null;
  averageWin: number | null;
  averageLoss: number | null;
}

export interface PerformanceReport {
  from: number | null;
  to: number | null;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  volume: number;
  totalFees: number | null;
  unpricedFees: number;
  realizedPnl: number;
  wins: number;
  losses: number;
  winRate: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  expectancy: number | null;
  profitFactor: number | null;
  maxDrawdown: number;
  maxDrawdownPercent: number | null;
  averageHoldingHours: number | null;
  unmatchedSellQuantity: number;
  snapshotChange: number | null;
  snapshotChangePercent: number | null;
  snapshotUnrealizedPnl: number | null;
  symbols: SymbolPerformance[];
}

interface Lot {
  quantity: number;
  cost: number;
  openedAt: number;
}

interface SymbolAccumulator {
  trades: number;
  volume: number;
  realizedPnl: number;
  fees: number | null;
  wins: number;
  losses: number;
  outcomes: number[];
}

const finite = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const quoteAssetFor = (symbol: string): string => {
  const normalized = symbol.toUpperCase();
  const candidates = ["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "BTC", "ETH", "BNB"];
  return candidates.find((quote) => normalized.endsWith(quote)) || "USDT";
};

const baseAssetFor = (symbol: string): string => {
  const quote = quoteAssetFor(symbol);
  return symbol.toUpperCase().slice(0, -quote.length);
};

const feeValue = (
  trade: BinanceTrade,
  feePrices: ReadonlyMap<string, number>
): { value: number | null; unpriced: boolean } => {
  const commission = finite(trade.commission);
  if (!(commission > 0)) return { value: 0, unpriced: false };
  const asset = trade.commissionAsset.toUpperCase();
  const price = BUYING_POWER_ASSETS.has(asset) ? 1 : feePrices.get(asset + "USDT");
  return Number.isFinite(price) && Number(price) >= 0
    ? { value: commission * Number(price), unpriced: false }
    : { value: null, unpriced: true };
};

const emptySymbol = (): SymbolAccumulator => ({
  trades: 0,
  volume: 0,
  realizedPnl: 0,
  fees: 0,
  wins: 0,
  losses: 0,
  outcomes: [],
});

export const calculatePerformanceReport = (
  trades: readonly BinanceTrade[],
  snapshots: readonly PortfolioSnapshot[],
  feePrices: ReadonlyMap<string, number> = new Map(),
  filters: PerformanceFilters = {}
): PerformanceReport => {
  const from = Number.isFinite(filters.from) ? Number(filters.from) : -Infinity;
  const to = Number.isFinite(filters.to) ? Number(filters.to) : Infinity;
  const ordered = [...trades]
    .filter((trade) => Number.isFinite(Number(trade.time)) && Number(trade.time) <= to)
    .sort((left, right) => Number(left.time) - Number(right.time) || String(left.id).localeCompare(String(right.id)));
  const lots = new Map<string, Lot[]>();
  const symbolStats = new Map<string, SymbolAccumulator>();
  let tradeCount = 0;
  let buyCount = 0;
  let sellCount = 0;
  let volume = 0;
  let totalFees = 0;
  let unpricedFees = 0;
  let realizedPnl = 0;
  let wins = 0;
  let losses = 0;
  let unmatchedSellQuantity = 0;
  let cumulativeRealized = 0;
  let peakRealized = 0;
  let maxDrawdown = 0;
  let holdingHoursTotal = 0;
  let holdingSamples = 0;

  for (const trade of ordered) {
    const symbol = trade.symbol.toUpperCase();
    const time = Number(trade.time);
    const quantity = finite(trade.quantity);
    const price = finite(trade.price);
    const amount = finite(trade.quoteQuantity) || quantity * price;
    if (!(quantity > 0) || !(price > 0)) continue;

    const fee = feeValue(trade, feePrices);
    const inReport = time >= from && time <= to;
    const stats = symbolStats.get(symbol) || emptySymbol();
    stats.trades += inReport ? 1 : 0;
    stats.volume += inReport ? amount : 0;
    if (fee.value === null) {
      stats.fees = null;
      if (inReport) unpricedFees += 1;
    } else if (stats.fees !== null) {
      stats.fees += inReport ? fee.value : 0;
    }
    symbolStats.set(symbol, stats);
    if (!inReport) {
      // Pre-range fills still establish FIFO cost basis.
    } else {
      tradeCount += 1;
      volume += amount;
      if (trade.side === "BUY") buyCount += 1;
      else sellCount += 1;
      if (fee.value === null) totalFees = NaN;
      else if (Number.isFinite(totalFees)) totalFees += fee.value;
    }

    const baseAsset = baseAssetFor(symbol);
    const quoteAsset = quoteAssetFor(symbol);
    const commissionAsset = trade.commissionAsset.toUpperCase();
    const buyQuantity = commissionAsset === baseAsset ? Math.max(0, quantity - finite(trade.commission)) : quantity;
    const buyCost = amount + (commissionAsset === quoteAsset && fee.value !== null ? fee.value : 0);
    const queue = lots.get(symbol) || [];

    if (trade.side === "BUY") {
      if (buyQuantity > 0) queue.push({ quantity: buyQuantity, cost: buyCost, openedAt: time });
      lots.set(symbol, queue);
      continue;
    }

    let remaining = quantity;
    let costBasis = 0;
    let matchedQuantity = 0;
    let weightedHoldingHours = 0;
    while (remaining > 1e-12 && queue.length) {
      const lot = queue[0];
      const matched = Math.min(remaining, lot.quantity);
      costBasis += lot.cost * (matched / lot.quantity);
      matchedQuantity += matched;
      weightedHoldingHours += matched * Math.max(0, time - lot.openedAt) / 3600000;
      lot.quantity -= matched;
      lot.cost -= lot.cost * (matched / (lot.quantity + matched));
      remaining -= matched;
      if (lot.quantity <= 1e-12) queue.shift();
    }
    if (remaining > 1e-12) unmatchedSellQuantity += remaining;
    const netProceeds = amount - (commissionAsset === quoteAsset && fee.value !== null ? fee.value : 0);
    const outcome = netProceeds * (matchedQuantity / quantity) - costBasis;
    if (matchedQuantity > 0) {
      holdingHoursTotal += weightedHoldingHours;
      holdingSamples += matchedQuantity;
    }
    if (inReport) {
      realizedPnl += outcome;
      cumulativeRealized += outcome;
      peakRealized = Math.max(peakRealized, cumulativeRealized);
      maxDrawdown = Math.max(maxDrawdown, peakRealized - cumulativeRealized);
      if (outcome > 0) {
        wins += 1;
        stats.wins += 1;
      } else if (outcome < 0) {
        losses += 1;
        stats.losses += 1;
      }
      stats.realizedPnl += outcome;
      stats.outcomes.push(outcome);
    }
  }

  const reportSnapshots = snapshots
    .filter((snapshot) => snapshot.timestamp >= from && snapshot.timestamp <= to)
    .sort((left, right) => left.timestamp - right.timestamp);
  const firstSnapshot = reportSnapshots[0];
  const latestSnapshot = reportSnapshots[reportSnapshots.length - 1];
  const snapshotChange = firstSnapshot && latestSnapshot ? latestSnapshot.totalValue - firstSnapshot.totalValue : null;
  const snapshotChangePercent = firstSnapshot && firstSnapshot.totalValue > 0 && snapshotChange !== null
    ? snapshotChange / firstSnapshot.totalValue * 100
    : null;

  const outcomes = Array.from(symbolStats.values()).flatMap((stats) => stats.outcomes);
  const winsOnly = outcomes.filter((value) => value > 0);
  const lossesOnly = outcomes.filter((value) => value < 0);
  const grossWins = winsOnly.reduce((sum, value) => sum + value, 0);
  const grossLosses = Math.abs(lossesOnly.reduce((sum, value) => sum + value, 0));
  const symbols = Array.from(symbolStats.entries())
    .map(([symbol, stats]) => ({
      symbol,
      trades: stats.trades,
      volume: stats.volume,
      realizedPnl: stats.realizedPnl,
      fees: stats.fees,
      wins: stats.wins,
      losses: stats.losses,
      winRate: stats.wins + stats.losses ? stats.wins / (stats.wins + stats.losses) * 100 : null,
      averageWin: stats.wins ? stats.outcomes.filter((value) => value > 0).reduce((sum, value) => sum + value, 0) / stats.wins : null,
      averageLoss: stats.losses ? stats.outcomes.filter((value) => value < 0).reduce((sum, value) => sum + value, 0) / stats.losses : null,
    }))
    .sort((left, right) => right.volume - left.volume);

  return {
    from: Number.isFinite(from) ? from : null,
    to: Number.isFinite(to) ? to : null,
    tradeCount,
    buyCount,
    sellCount,
    volume,
    totalFees: Number.isFinite(totalFees) ? totalFees : null,
    unpricedFees,
    realizedPnl,
    wins,
    losses,
    winRate: wins + losses ? wins / (wins + losses) * 100 : null,
    averageWin: winsOnly.length ? grossWins / winsOnly.length : null,
    averageLoss: lossesOnly.length ? -grossLosses / lossesOnly.length : null,
    expectancy: outcomes.length ? outcomes.reduce((sum, value) => sum + value, 0) / outcomes.length : null,
    profitFactor: grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? Infinity : null,
    maxDrawdown,
    maxDrawdownPercent: peakRealized > 0 ? maxDrawdown / peakRealized * 100 : null,
    averageHoldingHours: holdingSamples > 0 ? holdingHoursTotal / holdingSamples : null,
    unmatchedSellQuantity,
    snapshotChange,
    snapshotChangePercent,
    snapshotUnrealizedPnl: latestSnapshot?.unrealizedPnl ?? null,
    symbols,
  };
};