import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateEarnEstimate } from "./earnCalculator.ts";

test("calculates a simple gross reward from amount, APR, and days", () => {
  const result = calculateEarnEstimate({ amount: 1000, aprPercent: 10, days: 365 });
  assert.equal(result.reward, 100);
  assert.equal(result.endingValue, 1100);
  assert.ok(Math.abs(result.dailyReward - (1000 * 0.1 / 365)) < 1e-12);
});

test("supports daily compounding as an explicitly selected estimate mode", () => {
  const result = calculateEarnEstimate({ amount: 1000, aprPercent: 10, days: 365, mode: "COMPOUND" });
  assert.ok(result.reward > 105 && result.reward < 106);
  assert.equal(result.mode, "COMPOUND");
});

test("rejects unsafe or unusable investment inputs", () => {
  assert.throws(() => calculateEarnEstimate({ amount: 0, aprPercent: 5, days: 30 }), /greater than zero/);
  assert.throws(() => calculateEarnEstimate({ amount: 100, aprPercent: -1, days: 30 }), /APR/);
  assert.throws(() => calculateEarnEstimate({ amount: 100, aprPercent: 5, days: 0 }), /Duration/);
});


test("converts estimated asset values to USDT only when a valid market price exists", async () => {
  const { calculateUsdtValue } = await import("./earnCalculator.ts");
  assert.equal(calculateUsdtValue(2, 2500), 5000);
  assert.equal(calculateUsdtValue(2, 1), 2);
  assert.equal(calculateUsdtValue(2, undefined), undefined);
  assert.equal(calculateUsdtValue(2, 0), undefined);
});