export type EarnCalculationMode = "SIMPLE" | "COMPOUND";

export interface EarnEstimateInput {
  amount: number;
  aprPercent: number;
  days: number;
  mode?: EarnCalculationMode;
}

export interface EarnEstimate {
  amount: number;
  aprPercent: number;
  days: number;
  mode: EarnCalculationMode;
  reward: number;
  endingValue: number;
  dailyReward: number;
  monthlyReward: number;
}

const isFiniteNonNegative = (value: number): boolean => Number.isFinite(value) && value >= 0;

/**
 * Estimates gross rewards using the latest displayed APR.
 * APR is treated as a decimal annual rate; this intentionally excludes fees,
 * taxes, price movement, tier changes, and any product-specific adjustments.
 */
export const calculateEarnEstimate = ({ amount, aprPercent, days, mode = "SIMPLE" }: EarnEstimateInput): EarnEstimate => {
  if (!isFiniteNonNegative(amount) || amount <= 0) throw new Error("Investment amount must be greater than zero");
  if (!isFiniteNonNegative(aprPercent)) throw new Error("APR must be zero or greater");
  if (!Number.isFinite(days) || days <= 0) throw new Error("Duration must be greater than zero days");
  if (mode !== "SIMPLE" && mode !== "COMPOUND") throw new Error("Calculation mode is invalid");

  const annualRate = aprPercent / 100;
  const dailyRate = annualRate / 365;
  const endingValue = mode === "COMPOUND"
    ? amount * Math.pow(1 + dailyRate, days)
    : amount * (1 + annualRate * days / 365);
  const reward = endingValue - amount;
  return {
    amount,
    aprPercent,
    days,
    mode,
    reward,
    endingValue,
    dailyReward: amount * dailyRate,
    monthlyReward: amount * annualRate * 30 / 365,
  };
};


export const calculateUsdtValue = (assetAmount: number, usdtPrice?: number): number | undefined => {
  if (!Number.isFinite(assetAmount) || assetAmount < 0 || !Number.isFinite(usdtPrice) || (usdtPrice as number) <= 0) return undefined;
  return assetAmount * (usdtPrice as number);
};