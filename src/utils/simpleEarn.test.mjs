import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEarnPosition, normalizeEarnEvents, summarizeEarn } from "./simpleEarn.ts";

test("normalizes flexible and locked positions into one contract", () => {
  const positions = [
    ...normalizeEarnPosition([{ productId: "flex-1", asset: "usdt", amount: "100.50", rewardAsset: "USDT", rewardAmt: "0.50", status: "HOLDING" }], "FLEXIBLE"),
    ...normalizeEarnPosition([{ projectId: "lock-1", asset: "BTC", amount: "0.01", rewardAsset: "BTC", rewardAmt: "0.0001", status: "HOLDING", duration: 30 }], "LOCKED"),
  ];
  assert.equal(positions.length, 2);
  assert.equal(positions[0].productType, "FLEXIBLE");
  assert.equal(positions[0].asset, "USDT");
  assert.equal(positions[1].productType, "LOCKED");
  assert.equal(positions[1].asset, "BTC");
});

test("normalizes and deduplicates subscription, redemption, and reward events", () => {
  const events = normalizeEarnEvents([
    { id: "1", asset: "USDT", amount: "100", time: 10, status: "SUCCESS" },
    { id: "1", asset: "USDT", amount: "100", time: 10, status: "SUCCESS" },
  ], "SUBSCRIPTION", "FLEXIBLE");
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, "SUBSCRIPTION");
  assert.equal(events[0].productType, "FLEXIBLE");
});

test("summarizes principal and rewards by asset and product type", () => {
  const summary = summarizeEarn([
    { id: "p1", asset: "USDT", productType: "FLEXIBLE", principalAmount: "100", currentAmount: "100.5", rewardAsset: "USDT", accruedReward: "0.5", status: "ACTIVE" },
    { id: "p2", asset: "BTC", productType: "LOCKED", principalAmount: "0.01", currentAmount: "0.0101", rewardAsset: "BTC", accruedReward: "0.0001", status: "ACTIVE" },
  ], [
    { eventId: "e1", eventType: "REWARD", productType: "FLEXIBLE", asset: "USDT", amount: "0.5", rewardAsset: "USDT", rewardAmount: "0.5", time: 1, status: "SUCCESS" },
  ]);
  assert.equal(summary.activePrincipalByAsset.USDT, "100");
  assert.equal(summary.rewardByAsset.USDT, "0.5");
  assert.equal(summary.activePositions, 2);
});
test("normalizes flexible product APR and locked product availability", async () => {
  const { normalizeEarnProducts } = await import("./simpleEarn.ts");
  const flexible = normalizeEarnProducts([{ productId: "flex-1", asset: "USDT", latestAnnualPercentageRate: "0.025", canPurchase: true, hot: true, minPurchaseAmount: "1" }], "FLEXIBLE");
  const locked = normalizeEarnProducts([{ projectId: "lock-1", asset: "ETH", apr: "8", duration: 30, isSoldOut: "true", canPurchase: "false" }], "LOCKED");
  assert.equal(flexible[0].aprPercent, 2.5);
  assert.equal(flexible[0].hot, true);
  assert.equal(locked[0].id, "lock-1");
  assert.equal(locked[0].durationDays, 30);
  assert.equal(locked[0].isSoldOut, true);
  assert.equal(locked[0].canPurchase, false);
});