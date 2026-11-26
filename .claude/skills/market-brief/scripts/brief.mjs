#!/usr/bin/env node
// Read-only multi-timeframe structure for the market-brief skill.
//
//   node brief.mjs --symbols GOLD,ETHUSD [--timeframes H4,H1,M15] [--count 300]
//
// Per symbol/timeframe: last close, EMA20/50/200, trend label, RSI14, ATR14,
// recent swing high/low and distance in ATRs. GETs only.

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const base = String(opt("bridge", "http://127.0.0.1:8787/api/mt4")).replace(/\/+$/, "");

export const ema = (values, period) => {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let e = values.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
};

export const rsi = (closes, period = 14) => {
  if (closes.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
};

export const atr = (candles, period = 14) => {
  if (candles.length <= period) return null;
  const tr = candles.slice(1).map((c, i) => {
    const prev = candles[i].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
  });
  let a = tr.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < tr.length; i++) a = (a * (period - 1) + tr[i]) / period;
  return a;
};

// Stacked EMAs with price on the same side = trend; anything else = range/mixed.
export const trendLabel = ({ close, e20, e50, e200 }) => {
  if ([e20, e50].some((v) => v === null)) return "insufficient data";
  const longOk = e200 === null || e50 > e200;
  const shortOk = e200 === null || e50 < e200;
  if (close > e20 && e20 > e50 && longOk) return "up";
  if (close < e20 && e20 < e50 && shortOk) return "down";
  return "mixed";
};

export const analyze = (candles) => {
  const clean = candles
    .map((c) => ({ time: Number(c.time), open: +c.open, high: +c.high, low: +c.low, close: +c.close }))
    .filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite))
    .sort((a, b) => a.time - b.time);
  if (clean.length < 20) return { ok: false, error: `only ${clean.length} candles` };
  const closes = clean.map((c) => c.close);
  const close = closes.at(-1);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const a = atr(clean);
  const recent = clean.slice(-50, -1); // exclude the forming bar
  const swingHigh = Math.max(...recent.map((c) => c.high));
  const swingLow = Math.min(...recent.map((c) => c.low));
  return {
    ok: true,
    bars: clean.length,
    lastBarUtc: new Date(clean.at(-1).time * 1000).toISOString(),
    close,
    ema20: e20,
    ema50: e50,
    ema200: e200,
    trend: trendLabel({ close, e20, e50, e200 }),
    rsi14: rsi(closes),
    atr14: a,
    swingHigh,
    swingLow,
    atrToHigh: a ? (swingHigh - close) / a : null,
    atrToLow: a ? (close - swingLow) / a : null,
  };
};

const main = async () => {
  const symbols = String(opt("symbols", "GOLD,ETHUSD")).split(",").map((s) => s.trim()).filter(Boolean);
  const timeframes = String(opt("timeframes", "H4,H1,M15")).split(",").map((s) => s.trim().toUpperCase());
  const count = Number(opt("count", 300));
  const out = {};
  for (const symbol of symbols) {
    out[symbol] = {};
    for (const tf of timeframes) {
      try {
        const res = await fetch(`${base}/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${tf}&count=${count}`, {
          signal: AbortSignal.timeout(Number(opt("timeout", 15000))),
        });
        const body = await res.json();
        out[symbol][tf] = body.ok ? { brokerSymbol: body.symbol, ...analyze(body.candles || []) } : { ok: false, error: body.error };
      } catch (err) {
        out[symbol][tf] = { ok: false, error: err.message };
      }
    }
  }
  console.log(JSON.stringify(out, null, 2));
};

if (process.argv[1]?.endsWith("brief.mjs")) {
  main().catch((err) => {
    console.error(`brief: ${err.message}`);
    process.exit(1);
  });
}
