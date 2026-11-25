import type { BinanceBalance, BinanceTrade } from "./binanceApi";

export interface BinancePnlSummary {
  averageCost: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
}

interface CostState {
  openQuantity: number;
  costBasis: number;
  realizedPnl: number;
  hasCostBasis: boolean;
  hasUnpricedFee: boolean;
}

const EPSILON = 1e-12;
const QUOTE_ASSETS = ["FDUSD", "USDT", "USDC", "BUSD", "TUSD", "BTC", "ETH", "BNB", "TRY", "EUR", "GBP", "AUD", "BRL", "RUB", "UAH", "NGN", "ZAR"];
const STABLE_ASSETS = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD"]);

const numberValue = (value: string | number | undefined): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
};

const splitTradingPair = (symbol: string): { baseAsset: string; quoteAsset: string } | null => {
  const normalized = String(symbol || "").trim().toUpperCase();
  const quoteAsset = QUOTE_ASSETS.find((candidate) => normalized.endsWith(candidate) && normalized.length > candidate.length);
  return quoteAsset ? { baseAsset: normalized.slice(0, -quoteAsset.length), quoteAsset } : null;
};

export const filterBinanceTrades = (
  trades: readonly BinanceTrade[],
  symbolFilter = "all",
  fromTime = -Infinity,
  toTime = Infinity,
): BinanceTrade[] => {
  const normalizedSymbol = String(symbolFilter || "all").trim().toUpperCase();
  return trades.filter((trade) => (
    (normalizedSymbol === "ALL" || trade.symbol.toUpperCase() === normalizedSymbol)
      && trade.time >= fromTime
      && trade.time <= toTime
  ));
};

export const calculateBinancePnl = (
  trades: readonly BinanceTrade[],
  balances: readonly BinanceBalance[],
  prices: ReadonlyMap<string, number>
): Map<string, BinancePnlSummary> => {
  const balanceByAsset = new Map(balances.map((balance) => [balance.asset.toUpperCase(), balance]));
  const states = new Map<string, CostState>();
  const orderedTrades = [...trades].sort((left, right) => {
    const timeDifference = left.time - right.time;
    return timeDifference || numberValue(left.id) - numberValue(right.id);
  });

  for (const trade of orderedTrades) {
    const pair = splitTradingPair(trade.symbol);
    const asset = pair?.baseAsset || null;
    const quantity = numberValue(trade.quantity);
    const quoteQuantity = numberValue(trade.quoteQuantity);
    const commission = Math.max(0, numberValue(trade.commission) || 0);
    const commissionAsset = String(trade.commissionAsset || "").trim().toUpperCase();
    if (!asset || !pair || !STABLE_ASSETS.has(pair.quoteAsset) || !(quantity > 0) || !(quoteQuantity >= 0)) continue;

    const feePrice = STABLE_ASSETS.has(commissionAsset) || commissionAsset === asset ? 0 : numberValue(prices.get(commissionAsset + "USDT"));
    const feeValueUsdt = STABLE_ASSETS.has(commissionAsset) ? commission : commissionAsset === asset ? 0 : Number.isFinite(feePrice) ? commission * feePrice : 0;

    const state = states.get(asset) || {
      openQuantity: 0,
      costBasis: 0,
      realizedPnl: 0,
      hasCostBasis: false,
      hasUnpricedFee: false,
    };
    if (commission > 0 && !STABLE_ASSETS.has(commissionAsset) && commissionAsset !== asset && !Number.isFinite(feePrice)) {
      state.hasUnpricedFee = true;
    }

    if (trade.side === "BUY") {
      const receivedQuantity = quantity - (commissionAsset === asset ? commission : 0);
      if (receivedQuantity > EPSILON) {
        state.openQuantity += receivedQuantity;
        state.costBasis += quoteQuantity + feeValueUsdt;
        state.hasCostBasis = true;
      }
    } else if (trade.side === "SELL") {
      const soldQuantity = quantity + (commissionAsset === asset ? commission : 0);
      if (soldQuantity > EPSILON && state.openQuantity > EPSILON) {
        const averageCost = state.costBasis / state.openQuantity;
        const matchedQuantity = Math.min(state.openQuantity, soldQuantity);
        const matchedProceeds = (quoteQuantity - feeValueUsdt) * (matchedQuantity / soldQuantity);
        state.realizedPnl += matchedProceeds - averageCost * matchedQuantity;
        state.openQuantity -= matchedQuantity;
        state.costBasis -= averageCost * matchedQuantity;
        if (state.openQuantity <= EPSILON) {
          state.openQuantity = 0;
          state.costBasis = 0;
        }
      }
    }

    states.set(asset, state);
  }

  const result = new Map<string, BinancePnlSummary>();
  for (const [asset, state] of states) {
    const averageCost = state.openQuantity > EPSILON && !state.hasUnpricedFee ? state.costBasis / state.openQuantity : null;
    const balanceQuantity = numberValue(balanceByAsset.get(asset)?.total);
    const currentPrice = numberValue(prices.get(asset + "USDT"));
    const unrealizedPnl = averageCost !== null && Number.isFinite(balanceQuantity) && Number.isFinite(currentPrice)
      ? (currentPrice - averageCost) * balanceQuantity
      : null;
    result.set(asset, {
      averageCost,
      realizedPnl: state.hasCostBasis && !state.hasUnpricedFee ? state.realizedPnl : null,
      unrealizedPnl: state.hasUnpricedFee ? null : unrealizedPnl,
    });
  }

  return result;
};
