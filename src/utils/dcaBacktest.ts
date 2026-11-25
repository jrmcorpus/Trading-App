import type { PriceActionCandle } from "./priceAction";
import type { DcaSimulationStep } from "./dcaSimulator";

export interface DcaBacktestResult {
  valid: boolean;
  error: string | null;
  candlesUsed: number;
  triggeredBuys: number;
  exitPrice: number | null;
  exitTime: number | null;
  finalPrice: number | null;
  totalFees: number;
  maxDrawdown: number | null;
  maxDrawdownPercent?: number | null;
  profit: number | null;
  buyAndHoldProfit?: number | null;
  profitVsBuyAndHold?: number | null;
  exitReason?: "TARGET_REACHED" | "END_OF_RANGE" | null;
}

const invalid = (error: string): DcaBacktestResult => ({
  valid: false,
  error,
  candlesUsed: 0,
  triggeredBuys: 0,
  exitPrice: null,
  exitTime: null,
  finalPrice: null,
  totalFees: 0,
  maxDrawdown: null,
  profit: null,
  buyAndHoldProfit: null,
  profitVsBuyAndHold: null,
  exitReason: null,
});

const calculateBuyAndHoldProfit = (
  candles: readonly PriceActionCandle[],
  budget: number,
  feePercent: number,
  slippagePercent: number
): number | null => {
  if (!(budget > 0) || !candles.length) return null;
  const entryReference = Number(candles[0].open) > 0 ? Number(candles[0].open) : Number(candles[0].close);
  const finalReference = Number(candles[candles.length - 1].close);
  if (!(entryReference > 0) || !(finalReference > 0)) return null;
  const entryPrice = entryReference * (1 + slippagePercent / 100);
  const exitPrice = finalReference * (1 - slippagePercent / 100);
  const buyFee = budget * feePercent / 100;
  const quantity = budget / entryPrice;
  const sellFee = exitPrice * quantity * feePercent / 100;
  return exitPrice * quantity - sellFee - (budget + buyFee);
};

export const backtestDca = (
  candles: readonly PriceActionCandle[],
  steps: readonly Pick<DcaSimulationStep, "price" | "investment">[],
  takeProfitPercent: number,
  feePercent = 0,
  slippagePercent = 0
): DcaBacktestResult => {
  const validCandles = candles
    .filter((candle) => [candle.openTime, candle.high, candle.low, candle.close].every((value) => Number.isFinite(Number(value))))
    .sort((left, right) => left.openTime - right.openTime);
  if (!validCandles.length) return invalid("No valid candles are available for this date range.");
  if (!steps.length || !(takeProfitPercent > 0)) return invalid("Create a valid DCA plan before running a backtest.");
  if (feePercent < 0 || slippagePercent < 0) return invalid("Fee and slippage cannot be negative.");

  const budget = steps.reduce((sum, step) => sum + Number(step.investment), 0);
  const buyAndHoldProfit = calculateBuyAndHoldProfit(validCandles, budget, feePercent, slippagePercent);
  let nextStep = 0;
  let quantity = 0;
  let cost = 0;
  let totalFees = 0;
  let exitPrice: number | null = null;
  let exitTime: number | null = null;
  let peakEquity = 0;
  let maxDrawdown = 0;

  for (const candle of validCandles) {
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    while (nextStep < steps.length && low <= Number(steps[nextStep].price)) {
      const plannedPrice = Number(steps[nextStep].price);
      const investment = Number(steps[nextStep].investment);
      const executionPrice = plannedPrice * (1 + slippagePercent / 100);
      const buyFee = investment * feePercent / 100;
      if (!(executionPrice > 0) || !(investment > 0)) return invalid("A DCA level has an invalid price or investment.");
      quantity += investment / executionPrice;
      cost += investment + buyFee;
      totalFees += buyFee;
      nextStep += 1;
    }

    if (quantity > 0) {
      const averageCost = cost / quantity;
      const targetPrice = averageCost * (1 + takeProfitPercent / 100);
      const equity = close * quantity - cost;
      peakEquity = Math.max(peakEquity, equity);
      maxDrawdown = Math.max(maxDrawdown, peakEquity - equity);
      if (high >= targetPrice) {
        exitPrice = targetPrice * (1 - slippagePercent / 100);
        exitTime = Number(candle.openTime);
        const sellFee = exitPrice * quantity * feePercent / 100;
        totalFees += sellFee;
        const proceeds = exitPrice * quantity - sellFee;
        const profit = proceeds - cost;
        return {
          valid: true,
          error: null,
          candlesUsed: validCandles.length,
          triggeredBuys: nextStep,
          exitPrice,
          exitTime,
          finalPrice: close,
          totalFees,
          maxDrawdown,
          maxDrawdownPercent: peakEquity > 0 ? maxDrawdown / peakEquity * 100 : null,
          profit,
          buyAndHoldProfit,
          profitVsBuyAndHold: buyAndHoldProfit === null ? null : profit - buyAndHoldProfit,
          exitReason: "TARGET_REACHED",
        };
      }
    }
  }

  const finalPrice = Number(validCandles[validCandles.length - 1].close);
  const estimatedExitPrice = finalPrice * (1 - slippagePercent / 100);
  const estimatedSellFee = quantity > 0 ? estimatedExitPrice * quantity * feePercent / 100 : 0;
  const markToMarket = quantity > 0 ? estimatedExitPrice * quantity - estimatedSellFee - cost : 0;
  totalFees += estimatedSellFee;
  return {
    valid: true,
    error: null,
    candlesUsed: validCandles.length,
    triggeredBuys: nextStep,
    exitPrice: null,
    exitTime: null,
    finalPrice,
    totalFees,
    maxDrawdown: quantity > 0 ? maxDrawdown : null,
    maxDrawdownPercent: quantity > 0 && peakEquity > 0 ? maxDrawdown / peakEquity * 100 : null,
    profit: quantity > 0 ? markToMarket : 0,
    buyAndHoldProfit,
    profitVsBuyAndHold: buyAndHoldProfit === null ? null : markToMarket - buyAndHoldProfit,
    exitReason: "END_OF_RANGE",
  };
};