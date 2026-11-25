import type { BinanceTrade } from "./binanceApi";

export type DcaBuyBackMode = "percent" | "price" | "atr";

export interface DcaSimulationInput {
  amountPerBuy: number;
  idealPrice: number;
  takeProfitPercent: number;
  buyBackPercent: number;
  buyBackPrice: number;
  buyBackAtrValue?: number;
  buyBackAtrMultiplier?: number;
  buyCount: number;
  buyBackMode: DcaBuyBackMode;
  maxTotalInvestment?: number;
  priceOverrides?: Record<string, number>;
}

export interface DcaSimulationStep {
  level: number;
  price: number;
  investment: number;
  quantity: number;
  cumulativeInvestment: number;
  cumulativeQuantity: number;
  averageCost: number;
  targetPrice: number;
  estimatedProfit: number;
}

export interface DcaTradeMatch {
  trade: BinanceTrade;
  trades: BinanceTrade[];
  matchedQuantity: number;
  matchedQuoteQuantity: number;
  averagePrice: number;
  confidence: "exact" | "high" | "partial";
  priceDifferencePercent: number;
  amountDifferencePercent: number | null;
}

export interface DcaSimulationResult {
  valid: boolean;
  error: string | null;
  steps: DcaSimulationStep[];
  totalInvested: number;
  totalQuantity: number;
  averageCost: number;
  targetPrice: number;
  exitValue: number;
  estimatedProfit: number;
  returnPercent: number;
}

export const findDcaStepTradeMatch = (
  step: Pick<DcaSimulationStep, "price" | "investment">,
  symbol: string,
  trades: BinanceTrade[],
  usedTradeIds: Set<string>,
  since = 0
): DcaTradeMatch | null => {
  const plannedPrice = Number(step.price);
  const plannedAmount = Number(step.investment);
  if (!(plannedPrice > 0)) return null;

  const normalizedSymbol = symbol.trim().toUpperCase();
  const candidates = trades
    .filter((trade) => trade.symbol.toUpperCase() === normalizedSymbol && trade.side === "BUY" && trade.time >= since && !usedTradeIds.has(trade.id))
    .map((trade) => {
      const tradePrice = Number(trade.price);
      const tradeQuantity = Number(trade.quantity);
      const rawTradeAmount = Number(trade.quoteQuantity);
      const tradeAmount = Number.isFinite(rawTradeAmount) ? rawTradeAmount : Number.isFinite(tradeQuantity) && Number.isFinite(tradePrice) ? tradeQuantity * tradePrice : NaN;
      const priceDifferencePercent = Number.isFinite(tradePrice) ? Math.abs(tradePrice - plannedPrice) / plannedPrice * 100 : Infinity;
      const amountDifferencePercent = Number.isFinite(tradeAmount) && plannedAmount > 0 ? Math.abs(tradeAmount - plannedAmount) / plannedAmount * 100 : null;
      return { trade, tradePrice, tradeAmount, priceDifferencePercent, amountDifferencePercent };
    })
    .filter(({ tradePrice, tradeAmount, priceDifferencePercent }) =>
      Number.isFinite(tradePrice) &&
      priceDifferencePercent <= 0.5 &&
      Number.isFinite(tradeAmount) && tradeAmount > 0
    )
    .sort((left, right) =>
      left.priceDifferencePercent - right.priceDifferencePercent ||
      (left.amountDifferencePercent ?? 0) - (right.amountDifferencePercent ?? 0) ||
      left.trade.time - right.trade.time
    );

  if (!candidates.length) return null;
  const selected: typeof candidates = [];
  let matchedQuoteQuantity = 0;
  let matchedQuantity = 0;
  for (const candidate of candidates) {
    const wouldExceedLimit = Number.isFinite(candidate.tradeAmount) && plannedAmount > 0 && selected.length > 0 &&
      matchedQuoteQuantity + candidate.tradeAmount > plannedAmount * 1.35;
    if (wouldExceedLimit) continue;
    selected.push(candidate);
    if (Number.isFinite(candidate.tradeAmount)) matchedQuoteQuantity += candidate.tradeAmount;
    const quantity = Number(candidate.trade.quantity);
    if (Number.isFinite(quantity)) matchedQuantity += quantity;
    if (matchedQuoteQuantity >= plannedAmount * 0.65) break;
  }

  const primary = selected[0];
  const averagePrice = matchedQuantity > 0 ? matchedQuoteQuantity / matchedQuantity : primary.tradePrice;
  const priceDifferencePercent = Math.abs(averagePrice - plannedPrice) / plannedPrice * 100;
  const amountDifferencePercent = plannedAmount > 0 && matchedQuoteQuantity > 0
    ? Math.abs(matchedQuoteQuantity - plannedAmount) / plannedAmount * 100
    : null;
  const confidence: DcaTradeMatch["confidence"] =
    amountDifferencePercent !== null && priceDifferencePercent <= 0.1 && amountDifferencePercent <= 5
      ? "exact"
      : amountDifferencePercent !== null && matchedQuoteQuantity < plannedAmount * 0.65
        ? "partial"
        : "high";

  return {
    trade: primary.trade,
    trades: selected.map((candidate) => candidate.trade),
    matchedQuantity,
    matchedQuoteQuantity,
    averagePrice,
    confidence,
    priceDifferencePercent,
    amountDifferencePercent,
  };
};

export const findDcaStepTrade = (
  step: Pick<DcaSimulationStep, "price" | "investment">,
  symbol: string,
  trades: BinanceTrade[],
  usedTradeIds: Set<string>,
  since = 0
): BinanceTrade | null => findDcaStepTradeMatch(step, symbol, trades, usedTradeIds, since)?.trade || null;
export const calculateDcaRunningPnl = (
  step: Pick<DcaSimulationStep, "price" | "investment" | "quantity">,
  currentPrice: number | null,
  matchedTrade: Pick<BinanceTrade, "price" | "quantity" | "quoteQuantity"> | null,
  executed: boolean
): number | null => {
  if (!executed || currentPrice === null || !Number.isFinite(currentPrice)) return null;

  const entryPrice = matchedTrade ? Number(matchedTrade.price) : Number(step.price);
  const quantity = matchedTrade ? Number(matchedTrade.quantity) : Number(step.quantity);
  const cost = matchedTrade ? Number(matchedTrade.quoteQuantity) : Number(step.investment);
  if (!(entryPrice > 0) || !(quantity > 0) || !(cost >= 0)) return null;

  return currentPrice * quantity - cost;
};
export interface DcaPlanGuardInput {
  simulationValid: boolean;
  symbol: string;
  thesis: string;
  idealPrice: number;
  invalidationPrice: number;
  maxTotalInvestment: number;
  maxAllocationPercent: number;
  totalInvested: number;
  reviewDate: string;
  riskAcknowledged: boolean;
  accountValue?: number;
  buyingPower?: number;
}

export const validateDcaPlan = (input: DcaPlanGuardInput): string[] => {
  const errors: string[] = [];
  if (!input.simulationValid) errors.push("Create a valid DCA calculation first.");
  if (!/^[A-Z0-9]{5,20}$/.test(input.symbol.trim().toUpperCase())) errors.push("Enter a valid Binance symbol.");
  if (input.thesis.trim().length < 12) errors.push("Write a trade thesis of at least 12 characters.");
  if (!(input.maxTotalInvestment > 0)) errors.push("Set a maximum total investment before activating the plan.");
  if (!(input.maxAllocationPercent > 0 && input.maxAllocationPercent <= 100)) errors.push("Maximum symbol allocation must be between 0 and 100%.");
  if (!(input.invalidationPrice > 0) || !(input.idealPrice > 0) || input.invalidationPrice >= input.idealPrice) {
    errors.push("Set an invalidation price below the planned opening price.");
  }
  const reviewTime = input.reviewDate ? new Date(input.reviewDate + "T23:59:59.999").getTime() : NaN;
  if (!Number.isFinite(reviewTime) || reviewTime < Date.now()) errors.push("Set a future review date.");
  if (!input.riskAcknowledged) errors.push("Acknowledge the budget, invalidation, and loss rules.");
  if (Number.isFinite(input.buyingPower) && input.totalInvested > Number(input.buyingPower) + 1e-8) {
    errors.push("The plan exceeds available buying power.");
  }
  const accountValue = Number(input.accountValue);
  if (Number.isFinite(accountValue) && accountValue > 0 && input.totalInvested > accountValue * input.maxAllocationPercent / 100 + 1e-8) {
    errors.push("The plan exceeds the configured maximum allocation.");
  }
  return errors;
};
const emptyResult = (error: string): DcaSimulationResult => ({
  valid: false,
  error,
  steps: [],
  totalInvested: 0,
  totalQuantity: 0,
  averageCost: 0,
  targetPrice: 0,
  exitValue: 0,
  estimatedProfit: 0,
  returnPercent: 0,
});

export const simulateDca = (input: DcaSimulationInput): DcaSimulationResult => {
  const amountPerBuy = Number(input.amountPerBuy);
  const idealPrice = Number(input.idealPrice);
  const takeProfitPercent = Number(input.takeProfitPercent);
  const buyBackPercent = Number(input.buyBackPercent);
  const buyBackPrice = Number(input.buyBackPrice);
  const buyBackAtrValue = Number(input.buyBackAtrValue);
  const buyBackAtrMultiplier = Number(input.buyBackAtrMultiplier);
  const buyCount = Math.floor(Number(input.buyCount));
  const maxTotalInvestment = Number(input.maxTotalInvestment || 0);

  if (!(amountPerBuy > 0) || !(idealPrice > 0)) return emptyResult("Amount and ideal price must be greater than zero.");
  if (!(takeProfitPercent > 0)) return emptyResult("Take-profit percentage must be greater than zero.");
  if (!Number.isInteger(buyCount) || buyCount < 1 || buyCount > 50) return emptyResult("Number of buys must be between 1 and 50.");
  if (maxTotalInvestment < 0) return emptyResult("Maximum total investment cannot be negative.");
  if (maxTotalInvestment > 0 && amountPerBuy * buyCount > maxTotalInvestment) return emptyResult("This plan exceeds the maximum total investment.");
  if (input.buyBackMode === "percent" && (!(buyBackPercent > 0) || buyBackPercent >= 100)) {
    return emptyResult("Buy-back percentage must be between 0 and 100.");
  }
  if (input.buyBackMode === "price" && (!(buyBackPrice > 0) || buyBackPrice >= idealPrice)) {
    return emptyResult("Buy-back price must be below the ideal price.");
  }
  if (input.buyBackMode === "atr" && (!(buyBackAtrValue > 0) || !(buyBackAtrMultiplier > 0))) return emptyResult("ATR spacing requires a loaded ATR value and a positive multiplier.");
  if (input.buyBackMode === "price" && buyCount > 2 && (!(buyBackPercent > 0) || buyBackPercent >= 100)) {
    return emptyResult("Add a valid buy-back percentage for levels after the first manual buy-back.");
  }

  const steps: DcaSimulationStep[] = [];
  let previousPrice = idealPrice;
  let cumulativeInvestment = 0;
  let cumulativeQuantity = 0;

  for (let index = 0; index < buyCount; index += 1) {
    const overriddenPrice = Number(input.priceOverrides?.[String(index + 1)]);
    let price = idealPrice;
    if (Number.isFinite(overriddenPrice) && overriddenPrice > 0) {
      price = overriddenPrice;
    } else if (index === 1 && input.buyBackMode === "price") {
      price = buyBackPrice;
    } else if (index > 0 && input.buyBackMode === "atr") {
      price = previousPrice - buyBackAtrValue * buyBackAtrMultiplier;
    } else if (index > 0) {
      price = previousPrice * (1 - buyBackPercent / 100);
    }

    if (!(price > 0)) return emptyResult("ATR spacing reached a non-positive price; reduce the multiplier or review the plan.");
    const quantity = amountPerBuy / price;
    cumulativeInvestment += amountPerBuy;
    cumulativeQuantity += quantity;
    const averageCost = cumulativeInvestment / cumulativeQuantity;
    const targetPrice = averageCost * (1 + takeProfitPercent / 100);
    const exitValue = cumulativeQuantity * targetPrice;

    steps.push({
      level: index + 1,
      price,
      investment: amountPerBuy,
      quantity,
      cumulativeInvestment,
      cumulativeQuantity,
      averageCost,
      targetPrice,
      estimatedProfit: exitValue - cumulativeInvestment,
    });
    previousPrice = price;
  }

  const finalStep = steps[steps.length - 1];
  const exitValue = finalStep.cumulativeQuantity * finalStep.targetPrice;
  const estimatedProfit = exitValue - finalStep.cumulativeInvestment;

  return {
    valid: true,
    error: null,
    steps,
    totalInvested: finalStep.cumulativeInvestment,
    totalQuantity: finalStep.cumulativeQuantity,
    averageCost: finalStep.averageCost,
    targetPrice: finalStep.targetPrice,
    exitValue,
    estimatedProfit,
    returnPercent: (estimatedProfit / finalStep.cumulativeInvestment) * 100,
  };
};