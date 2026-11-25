export interface PriceActionCandle {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
}

export interface PriceActionSuggestion {
  lookback: number;
  support: number;
  resistance: number;
  lastPrice: number;
  suggestedEntry: number;
  rangePercent: number;
  trend: "BULLISH" | "BEARISH" | "FLAT";
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  volumeRatio: number | null;
  rationale: string;
}

const finiteNumbers = (values: readonly number[]): number[] => values.filter(Number.isFinite);

const calculateEma = (values: readonly number[], period: number): number | null => {
  if (values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (const value of values.slice(period)) ema = (value - ema) * multiplier + ema;
  return ema;
};

const calculateRsi = (values: readonly number[], period: number): number | null => {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = values[index] - values[index - 1];
    if (change >= 0) gains += change;
    else losses -= change;
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (averageLoss === 0) return 100;
  return 100 - 100 / (1 + averageGain / averageLoss);
};

const calculateAtr = (candles: readonly PriceActionCandle[], period: number): number | null => {
  if (candles.length <= period) return null;
  const trueRanges: number[] = [];
  for (let index = 1; index < candles.length; index += 1) {
    const high = Number(candles[index].high);
    const low = Number(candles[index].low);
    const previousClose = Number(candles[index - 1].close);
    if (![high, low, previousClose].every(Number.isFinite)) continue;
    trueRanges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  return trueRanges.length >= period ? trueRanges.slice(-period).reduce((sum, value) => sum + value, 0) / period : null;
};

export const suggestPriceActionEntry = (candles: readonly PriceActionCandle[], lookback = 20): PriceActionSuggestion | null => {
  const validCandles = candles.filter((candle) => [candle.high, candle.low, candle.close].every((value) => Number.isFinite(Number(value))));
  const recent = validCandles.slice(-lookback);
  if (recent.length < 3) return null;

  const closes = finiteNumbers(validCandles.map((candle) => Number(candle.close)));
  const lows = finiteNumbers(recent.map((candle) => Number(candle.low)));
  const highs = finiteNumbers(recent.map((candle) => Number(candle.high)));
  const volumes = finiteNumbers(validCandles.map((candle) => Number(candle.volume)));
  const firstClose = Number(recent[0].close);
  const lastPrice = Number(recent[recent.length - 1].close);
  if (!lows.length || !highs.length || !(lastPrice > 0) || !(firstClose > 0)) return null;

  const support = Math.min(...lows);
  const resistance = Math.max(...highs);
  if (!(support > 0) || !(resistance >= support)) return null;

  const ema20 = calculateEma(closes, 20);
  const ema50 = calculateEma(closes, 50);
  const ema200 = calculateEma(closes, 200);
  const rsi14 = calculateRsi(closes, 14);
  const atr14 = calculateAtr(validCandles, 14);
  const averageVolume = volumes.length >= 20 ? volumes.slice(-20).reduce((sum, value) => sum + value, 0) / 20 : null;
  const lastVolume = volumes[volumes.length - 1];
  const volumeRatio = averageVolume && Number.isFinite(lastVolume) ? lastVolume / averageVolume : null;
  const trend = lastPrice > firstClose * 1.005 ? "BULLISH" : lastPrice < firstClose * 0.995 ? "BEARISH" : "FLAT";
  const rationale = [
    trend.toLowerCase() + " price structure",
    ema20 !== null && lastPrice > ema20 ? "above EMA20" : ema20 !== null ? "below EMA20" : "EMA20 unavailable",
    rsi14 !== null ? "RSI14 " + rsi14.toFixed(1) : "RSI14 unavailable",
    "support is the lowest low across " + recent.length + " candles",
  ].join(" · ");

  return {
    lookback: recent.length,
    support,
    resistance,
    lastPrice,
    suggestedEntry: support,
    rangePercent: ((resistance - support) / support) * 100,
    trend,
    ema20,
    ema50,
    ema200,
    rsi14,
    atr14,
    volumeRatio,
    rationale,
  };
};