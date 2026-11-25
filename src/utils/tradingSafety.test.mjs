import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateLotSize,
  calculateMarginRequired,
  calculatePnL,
  calculatePips,
  calculateRisk,
} from "./calculations.ts";
import { MICRO_LOT_CONFIG } from "./constants.ts";
import { OrderDeduplicator } from "./orderDeduplication.ts";

// Defaults without env: 1,000-unit micro contract, $0.10/pip per lot, 0.01 step.
test("micro contract defaults", () => {
  assert.equal(MICRO_LOT_CONFIG.MICRO_LOT_UNITS, 1000);
  assert.ok(Math.abs(MICRO_LOT_CONFIG.PIP_VALUE_FULL_MICRO - 0.1) < 1e-12);
  assert.equal(MICRO_LOT_CONFIG.MIN_LOT_SIZE, 0.01);
});

test("lot size follows 1% risk and floors to the lot step", () => {
  // $100 * 1% = $1 risk; 20 pips * $0.10 = $2 per lot -> 0.5 lot
  assert.equal(calculateLotSize(100, 1, 20), 0.5);
  // $50 * 1% = $0.50; 30 pips * $0.10 = $3 -> 0.1666 -> floored to 0.16 (never rounds up risk)
  assert.equal(calculateLotSize(50, 1, 30), 0.16);
});

test("lot size refuses a zero or negative stop", () => {
  assert.equal(calculateLotSize(100, 1, 0), 0);
  assert.equal(calculateLotSize(100, 1, -5), 0);
});

test("lot size clamps to the broker minimum and flags it", () => {
  // Tiny risk would need < 0.01 lot; broker minimum forces 0.01 -> actual risk exceeds plan.
  const risk = calculateRisk(5, 500, 1);
  assert.equal(risk.recommendedLotSize, 0.01);
  assert.equal(risk.minLotApplied, true);
  assert.ok(risk.actualRiskAmount > risk.riskAmount, "min-lot clamp must be visible as extra risk");
});

test("risk amount at recommended size never exceeds plan when min lot not applied", () => {
  for (const [balance, sl] of [[100, 20], [75, 13], [250, 37], [60, 8]]) {
    const risk = calculateRisk(balance, sl, 1);
    assert.equal(risk.minLotApplied, false);
    assert.ok(risk.actualRiskAmount <= risk.riskAmount + 1e-9, `${balance}/${sl}`);
  }
});

test("pips and PnL are symmetric for buy and sell", () => {
  assert.ok(Math.abs(calculatePips(1.1, 1.102, "Buy") - 20) < 1e-6);
  assert.ok(Math.abs(calculatePips(1.1, 1.102, "Sell") + 20) < 1e-6);
  assert.ok(Math.abs(calculatePnL(1, 1.1, 1.102, "Buy") - 2) < 1e-6);
  assert.ok(Math.abs(calculatePnL(1, 1.1, 1.102, "Sell") + 2) < 1e-6);
});

test("margin uses contract units and leverage", () => {
  // 1 lot = 1,000 units * 1.1 / 1000 leverage = $1.10
  assert.ok(Math.abs(calculateMarginRequired(1, 1.1, 1000) - 1.1) < 1e-9);
});

test("dedup blocks an exact duplicate and enforces symbol cooldown", () => {
  const dedup = new OrderDeduplicator({ cooldownMs: 60_000 });
  assert.equal(dedup.canPlaceOrder("EURUSD", "PLACE", "BUY", 1.1), null);
  dedup.registerOrder("EURUSD", "PLACE", "BUY", 1.1);
  assert.match(dedup.canPlaceOrder("EURUSD", "PLACE", "BUY", 1.1), /Duplicate/);
  assert.match(dedup.canPlaceOrder("EURUSD", "PLACE", "SELL", 1.2), /cooldown|Duplicate/);
  assert.equal(dedup.canPlaceOrder("GBPUSD", "PLACE", "BUY", 1.3), null);
});

test("dedup cooldown cannot be bypassed by symbol casing or whitespace", () => {
  const dedup = new OrderDeduplicator({ cooldownMs: 60_000 });
  dedup.registerOrder("EURUSD", "PLACE", "BUY");
  assert.notEqual(dedup.canPlaceOrder("eurusd", "PLACE", "BUY"), null);
  assert.notEqual(dedup.canPlaceOrder(" EURUSD ", "PLACE", "SELL"), null);
  assert.equal(dedup.getPendingOrders("eurusd").length, 1);
  dedup.clearSymbol("eurusd");
  assert.equal(dedup.getPendingOrders("EURUSD").length, 0);
});

test("disabled dedup allows everything", () => {
  const dedup = new OrderDeduplicator({ enabled: false });
  dedup.registerOrder("EURUSD", "PLACE", "BUY");
  assert.equal(dedup.canPlaceOrder("EURUSD", "PLACE", "BUY"), null);
});
