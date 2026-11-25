import assert from "node:assert/strict";
import { normalizeDcaStrategySettings } from "./dcaStrategy.ts";
import { findDcaStepTradeMatch, simulateDca, validateDcaPlan } from "./dcaSimulator.ts";
import { backtestDca } from "./dcaBacktest.ts";
import { calculatePerformanceReport } from "./performanceAnalytics.ts";
import { parseCryptoBackupText } from "./cryptoBackup.ts";
import { calculateDisciplineReport } from "./disciplineAnalytics.ts";
import { filterBinanceTrades } from "./binancePnl.ts";

const legacy = normalizeDcaStrategySettings({
  selectedSymbol: "xrp usdt",
  amountPerBuy: "25",
  idealPrice: "2.61",
  cycleStatus: "CLOSED",
}, "BTCUSDT");

assert.equal(legacy.selectedSymbol, "XRP USDT");
assert.equal(legacy.strategyVersion, 1);
assert.equal(legacy.maxTotalInvestment, "100");
assert.equal(legacy.cycleStatus, "CLOSED");
assert.equal(legacy.riskAcknowledged, false);

const discipline = calculateDisciplineReport({ planReady: true, totalInvested: 100, maxBudget: 100, invalidationReached: false, cycleStatus: "ACTIVE", targetReached: false, actualExitPrice: 0, manualOverrideCount: 0 });
assert.equal(discipline.score, 100);
assert.equal(discipline.violations, 0);

const simulation = simulateDca({
  amountPerBuy: 25,
  idealPrice: 100,
  takeProfitPercent: 10,
  buyBackPercent: 8,
  buyBackPrice: 0,
  buyCount: 4,
  buyBackMode: "percent",
  maxTotalInvestment: 100,
});
assert.equal(simulation.valid, true);
assert.equal(simulation.steps.length, 4);
assert.equal(simulation.totalInvested, 100);

const historyTrades = [
  { id: "btc-1", orderId: "btc-order", symbol: "BTCUSDT", side: "BUY", quantity: "1", price: "100", quoteQuantity: "100", commission: "0", commissionAsset: "USDT", time: 100, isMaker: false },
  { id: "eth-1", orderId: "eth-order", symbol: "ETHUSDT", side: "BUY", quantity: "1", price: "200", quoteQuantity: "200", commission: "0", commissionAsset: "USDT", time: 200, isMaker: false },
];
assert.deepEqual(filterBinanceTrades(historyTrades, "BTCUSDT", 0, 150).map((trade) => trade.id), ["btc-1"]);
assert.deepEqual(filterBinanceTrades(historyTrades, "all", 150, 250).map((trade) => trade.id), ["eth-1"]);

const atrSimulation = simulateDca({ amountPerBuy: 25, idealPrice: 100, takeProfitPercent: 10, buyBackPercent: 8, buyBackPrice: 0, buyBackAtrValue: 5, buyBackAtrMultiplier: 1, buyCount: 3, buyBackMode: "atr", maxTotalInvestment: 75 });
assert.equal(atrSimulation.valid, true);
assert.deepEqual(atrSimulation.steps.map((step) => step.price), [100, 95, 90]);
const partialMatches = new Set();
const partialMatch = findDcaStepTradeMatch(
  { price: 100, investment: 25 },
  "BTCUSDT",
  [
    { id: "fill-1", orderId: "order-1", symbol: "BTCUSDT", side: "BUY", quantity: "0.1", price: "100", quoteQuantity: "10", commission: "0", commissionAsset: "USDT", time: 10, isMaker: false },
    { id: "fill-2", orderId: "order-1", symbol: "BTCUSDT", side: "BUY", quantity: "0.15", price: "100", quoteQuantity: "15", commission: "0", commissionAsset: "USDT", time: 11, isMaker: false },
  ],
  partialMatches,
  0,
);
assert.equal(partialMatch?.trades.length, 2);
assert.equal(partialMatch?.matchedQuoteQuantity, 25);
partialMatch?.trades.forEach((trade) => partialMatches.add(trade.id));
assert.deepEqual([...partialMatches].sort(), ["fill-1", "fill-2"]);

const incomplete = validateDcaPlan({
  simulationValid: true,
  symbol: "BTCUSDT",
  thesis: "too short",
  idealPrice: 100,
  invalidationPrice: 90,
  maxTotalInvestment: 100,
  maxAllocationPercent: 20,
  totalInvested: 100,
  reviewDate: "",
  riskAcknowledged: false,
  accountValue: 1000,
  buyingPower: 1000,
});
assert.ok(incomplete.length >= 3);
assert.ok(incomplete.some((message) => message.includes("thesis")));
assert.ok(incomplete.some((message) => message.includes("review date")));

const ready = validateDcaPlan({
  simulationValid: true,
  symbol: "BTCUSDT",
  thesis: "Daily trend and support pullback setup",
  idealPrice: 100,
  invalidationPrice: 90,
  maxTotalInvestment: 100,
  maxAllocationPercent: 20,
  totalInvested: 100,
  reviewDate: "2999-01-01",
  riskAcknowledged: true,
  accountValue: 1000,
  buyingPower: 1000,
});
assert.deepEqual(ready, []);

const overBudget = validateDcaPlan({
  simulationValid: true,
  symbol: "BTCUSDT",
  thesis: "Daily trend and support pullback setup",
  idealPrice: 100,
  invalidationPrice: 90,
  maxTotalInvestment: 100,
  maxAllocationPercent: 20,
  totalInvested: 250,
  reviewDate: "2999-01-01",
  riskAcknowledged: true,
  accountValue: 1000,
  buyingPower: 100,
});
assert.ok(overBudget.some((message) => message.includes("buying power")));

const performance = calculatePerformanceReport([
  { id: "1", orderId: "o1", symbol: "BTCUSDT", side: "BUY", quantity: "1", price: "100", quoteQuantity: "100", commission: "0", commissionAsset: "USDT", time: 1, isMaker: false },
  { id: "2", orderId: "o2", symbol: "BTCUSDT", side: "SELL", quantity: "0.5", price: "120", quoteQuantity: "60", commission: "0", commissionAsset: "USDT", time: 2, isMaker: false },
  { id: "3", orderId: "o3", symbol: "BTCUSDT", side: "SELL", quantity: "0.5", price: "80", quoteQuantity: "40", commission: "0", commissionAsset: "USDT", time: 3, isMaker: false },
], [], new Map(), {});
assert.equal(performance.tradeCount, 3);
assert.ok(Math.abs(performance.realizedPnl) < 1e-8);
assert.equal(performance.wins, 1);
assert.equal(performance.losses, 1);
assert.ok(performance.averageHoldingHours !== null && performance.averageHoldingHours < 1e-5);
const backup = parseCryptoBackupText(JSON.stringify({
  trades: [{
    id: "safe",
    orderId: "order",
    symbol: "BTCUSDT",
    side: "BUY",
    quantity: "1",
    price: "100",
    quoteQuantity: "100",
    commission: "0",
    commissionAsset: "USDT",
    time: 1,
    isMaker: false,
    secret: "must be ignored",
  }],
  portfolioSnapshots: [],
  trackedSymbols: ["BTCUSDT", "invalid symbol"],
  dcaStrategies: [{ id: "strategy", settings: {} }],
  dcaCycles: [{ id: "cycle" }],
}));
assert.equal(backup.ok, true);
if (backup.ok) {
  assert.equal(backup.data.trades[0].symbol, "BTCUSDT");
  assert.equal(backup.data.trackedSymbols.length, 1);
  assert.equal(Object.hasOwn(backup.data.trades[0], "secret"), false);
}
const backtest = backtestDca([
  { openTime: 1, open: "100", high: "110", low: "95", close: "105", volume: "10", closeTime: 2 },
  { openTime: 3, open: "105", high: "108", low: "102", close: "106", volume: "10", closeTime: 4 },
], [{ price: 100, investment: 100 }], 5, 0.1, 0.1);
assert.equal(backtest.valid, true);
assert.equal(backtest.exitReason, "TARGET_REACHED");
assert.equal(backtest.triggeredBuys, 1);
assert.equal(typeof backtest.buyAndHoldProfit, "number");
assert.equal(typeof backtest.profitVsBuyAndHold, "number");
console.log("crypto strategy regression tests passed");
