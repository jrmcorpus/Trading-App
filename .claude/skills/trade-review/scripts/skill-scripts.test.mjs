import test from "node:test";
import assert from "node:assert/strict";
import { groupBy, normalizeSide, parseCsv, strategyTag, summarize, worstDay } from "./trade-stats.mjs";
import { rewardRisk, sizePosition } from "../../pre-trade-check/scripts/pretrade.mjs";
import { analyze, atr, ema, rsi, trendLabel } from "../../market-brief/scripts/brief.mjs";

const day = Date.UTC(2026, 10, 2) / 1000;
const trade = (profit, comment, extra = {}) => ({
  ticket: Math.floor(Math.random() * 1e6) + 1,
  symbol: "GOLDm#",
  type: "BUY",
  lots: 0.01,
  sl: 1,
  tp: 2,
  profit,
  openTime: day,
  closeTime: day + 3600,
  comment,
  ...extra,
});

test("strategy tag strips the timeframe and labels broker/blank comments manual", () => {
  assert.equal(strategyTag("gold-overnight-scalp-M15"), "gold-overnight-scalp");
  assert.equal(strategyTag("ai-auto-H1"), "ai-auto");
  assert.equal(strategyTag(""), "manual");
  assert.equal(strategyTag("[sl]"), "manual");
});

test("side accepts MT4 numeric and text types and drops balance rows", () => {
  assert.equal(normalizeSide("0"), "BUY");
  assert.equal(normalizeSide("SELL"), "SELL");
  assert.equal(normalizeSide("6"), null);
});

test("summary computes expectancy, profit factor, streak and drawdown", () => {
  const s = summarize([
    trade(2, "a", { closeTime: day + 1 }),
    trade(-1, "a", { closeTime: day + 2 }),
    trade(-1, "a", { closeTime: day + 3 }),
    trade(3, "a", { closeTime: day + 4 }),
  ]);
  assert.equal(s.trades, 4);
  assert.equal(s.winRate, 0.5);
  assert.equal(s.net, 3);
  assert.equal(s.expectancy, 0.75);
  assert.equal(s.profitFactor, 2.5);
  assert.equal(s.maxLossStreak, 2);
  assert.equal(s.maxDrawdown, 2);
  assert.equal(s.sampleWarning, true);
});

test("missing stops are counted", () => {
  assert.equal(summarize([trade(1, "a", { sl: 0 }), trade(1, "a")]).missingStop, 1);
});

test("grouping by strategy separates bot profiles from manual trades", () => {
  const groups = groupBy([trade(1, "eth-trend-pullback-M15"), trade(-2, ""), trade(1, "eth-trend-pullback-M5")], (t) => strategyTag(t.comment));
  assert.deepEqual(groups.map((g) => [g.key, g.trades]), [["eth-trend-pullback", 2], ["manual", 1]]);
});

test("csv parser matches the EA export column order and keeps commas in comments", () => {
  const [t] = parseCsv("101,GOLDm#,BUY,0.01,2400,2395,2410,2408,0.8,1762041600,1762045200,gold-overnight-scalp-M15,x\n");
  assert.equal(t.profit, 0.8);
  assert.equal(t.closeTime, 1762045200);
  assert.equal(t.comment, "gold-overnight-scalp-M15,x");
});

test("worst day aggregates by UTC close date", () => {
  assert.deepEqual(worstDay([trade(-1, "a"), trade(-2, "a"), trade(5, "a", { closeTime: day + 86400 })]), { day: "2026-11-02", pnl: -3 });
});

test("position sizing uses broker tick value and flags min-lot over-risk", () => {
  // GOLD standard contract: tick 0.01 = $1. $100 balance, 1% risk, 6.5 stop.
  const gold = sizePosition({ balance: 100, riskPct: 1, entry: 2410.5, sl: 2404, tickValue: 1, tickSize: 0.01 });
  assert.equal(gold.belowMinLot, true);
  assert.ok(Math.abs(gold.minLotRiskPct - 6.5) < 1e-6, "0.01 lot risks 6.5% instead of 1%");

  // EURUSD micro (1,000 units): tick 0.00001 = $0.01. 20-pip stop, $100, 1% -> 0.5 lot.
  const eur = sizePosition({ balance: 100, riskPct: 1, entry: 1.1, sl: 1.098, tickValue: 0.01, tickSize: 0.00001 });
  assert.equal(eur.lots, 0.5);
  assert.ok(eur.actualRiskUsd <= eur.riskUsd + 1e-9);
});

test("reward/risk rejects stops and targets on the wrong side", () => {
  assert.equal(rewardRisk({ side: "BUY", entry: 10, sl: 9, tp: 12 }).rr, 2);
  assert.equal(rewardRisk({ side: "SELL", entry: 10, sl: 9, tp: 8 }).ok, false);
  assert.equal(rewardRisk({ side: "SELL", entry: 10, sl: 11, tp: 12 }).ok, false);
  assert.ok(Math.abs(rewardRisk({ side: "BUY", entry: 10, sl: 9, tp: 12 }).breakevenWinRate - 1 / 3) < 1e-9);
});

test("indicators: EMA of a flat series, RSI of a rising series, ATR of a fixed range", () => {
  assert.equal(ema(Array(30).fill(5), 20), 5);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i)), 100);
  const bars = Array.from({ length: 30 }, (_, i) => ({ time: i, open: 10, high: 11, low: 9, close: 10 }));
  assert.equal(atr(bars), 2);
  assert.equal(ema([1, 2], 20), null);
});

test("trend label needs price and EMAs stacked the same way", () => {
  assert.equal(trendLabel({ close: 12, e20: 11, e50: 10, e200: 9 }), "up");
  assert.equal(trendLabel({ close: 8, e20: 9, e50: 10, e200: 11 }), "down");
  assert.equal(trendLabel({ close: 10.5, e20: 11, e50: 10, e200: 9 }), "mixed");
  assert.equal(trendLabel({ close: 1, e20: null, e50: null, e200: null }), "insufficient data");
});

test("analyze sorts bars, excludes the forming bar from swings, and rejects thin data", () => {
  const bars = Array.from({ length: 60 }, (_, i) => ({ time: 60 - i, open: 100 + (60 - i), high: 101 + (60 - i), low: 99 + (60 - i), close: 100 + (60 - i) }));
  const r = analyze(bars);
  assert.equal(r.trend, "up");
  assert.equal(r.close, 160);
  assert.equal(r.swingHigh, 160); // forming bar (high 161) excluded
  assert.equal(analyze(bars.slice(0, 5)).ok, false);
});
