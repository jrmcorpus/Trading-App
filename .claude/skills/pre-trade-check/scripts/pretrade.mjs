#!/usr/bin/env node
// Read-only pre-trade check for the pre-trade-check skill.
//
//   node pretrade.mjs --symbol GOLD --side BUY --entry 2410.5 --sl 2404 --tp 2423 [--risk 1] [--balance 100]
//
// 1. balance from GET /account (or --balance), symbol spec from GET /symbols
// 2. lot size from risk % using the broker's tickValue/tickSize (works for metals/crypto,
//    unlike the EURUSD pip approximation in src/utils/calculations.ts)
// 3. POST /orders/policy-check: the bridge's dry-run policy evaluation. It never executes.
// This script must never call /orders/prepare or /orders/confirm.

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const base = String(opt("bridge", "http://127.0.0.1:8787/api/mt4")).replace(/\/+$/, "");
const timeout = Number(opt("timeout", 15000));

const getJson = async (path, init = {}) => {
  if (/\/orders\/(prepare|confirm)/.test(path)) throw new Error("refusing execution endpoint");
  const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeout) });
  return res.json();
};

export const sizePosition = ({ balance, riskPct, entry, sl, tickValue, tickSize, minLot = 0.01, lotStep = 0.01 }) => {
  const riskUsd = (balance * riskPct) / 100;
  const stopDistance = Math.abs(entry - sl);
  const lossPerLot = (stopDistance / tickSize) * tickValue;
  if (!(lossPerLot > 0)) return { ok: false, error: "cannot size: stop distance or tick spec is zero" };
  const raw = riskUsd / lossPerLot;
  const stepped = Math.floor(raw / lotStep + 1e-9) * lotStep;
  const lots = Number(Math.max(stepped, 0).toFixed(4));
  const minLotRisk = minLot * lossPerLot;
  return {
    ok: true,
    riskUsd,
    stopDistance,
    lossPerLot,
    rawLots: raw,
    lots,
    belowMinLot: lots < minLot,
    minLotRisk,
    minLotRiskPct: balance > 0 ? (minLotRisk / balance) * 100 : null,
    actualRiskUsd: lots * lossPerLot,
  };
};

export const rewardRisk = ({ side, entry, sl, tp }) => {
  const risk = side === "BUY" ? entry - sl : sl - entry;
  const reward = side === "BUY" ? tp - entry : entry - tp;
  if (!(risk > 0)) return { ok: false, error: `SL is on the wrong side of entry for ${side}` };
  if (!(reward > 0)) return { ok: false, error: `TP is on the wrong side of entry for ${side}` };
  return { ok: true, rr: reward / risk, breakevenWinRate: 1 / (1 + reward / risk) };
};

const main = async () => {
  const symbol = String(opt("symbol", "")).trim().toUpperCase();
  const side = String(opt("side", "")).trim().toUpperCase();
  const entry = Number(opt("entry"));
  const sl = Number(opt("sl"));
  const tp = Number(opt("tp"));
  const riskPct = Number(opt("risk", 1));
  if (!symbol || !["BUY", "SELL"].includes(side) || ![entry, sl, tp].every(Number.isFinite)) {
    throw new Error("usage: --symbol GOLD --side BUY|SELL --entry N --sl N --tp N [--risk 1] [--balance N]");
  }

  const out = { symbol, side, entry, sl, tp, riskPct };
  const rr = rewardRisk({ side, entry, sl, tp });
  out.rewardRisk = rr;

  let balance = Number(opt("balance"));
  if (!Number.isFinite(balance)) {
    const acct = await getJson("/account").catch((e) => ({ ok: false, error: e.message }));
    balance = acct.ok ? Number(acct.account?.balance) : NaN;
    out.account = acct.ok ? { balance: acct.account.balance, equity: acct.account.equity, freeMargin: acct.account.freeMargin } : { error: acct.error };
  }

  const specRes = await getJson(`/symbols?symbol=${encodeURIComponent(symbol)}`).catch((e) => ({ ok: false, error: e.message }));
  // The bridge resolves broker suffixes (GOLD -> GOLDm#) and returns its match as `spec`.
  const spec = specRes.spec || null;
  out.spec = spec || { error: specRes.error || "symbol spec not found" };

  if (rr.ok && spec && Number.isFinite(balance)) {
    out.sizing = sizePosition({
      balance,
      riskPct,
      entry,
      sl,
      tickValue: Number(spec.tickValue),
      tickSize: Number(spec.tickSize || spec.point),
      minLot: Number(opt("min-lot", 0.01)),
      lotStep: Number(opt("lot-step", 0.01)),
    });
  }

  const lots = out.sizing?.ok && !out.sizing.belowMinLot ? out.sizing.lots : Number(opt("min-lot", 0.01));
  if (rr.ok) {
    out.policy = await getJson("/orders/policy-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "PLACE", symbol, side, lots, sl, tp, comment: "pretrade-check" }),
    }).catch((e) => ({ ok: false, error: e.message }));
    out.policy.lotsChecked = lots;
  }

  console.log(JSON.stringify(out, null, 2));
};

if (process.argv[1]?.endsWith("pretrade.mjs")) {
  main().catch((err) => {
    console.error(`pretrade: ${err.message}`);
    process.exit(1);
  });
}
