#!/usr/bin/env node
// Read-only trade statistics for the trade-review skill.
//
// Sources (first that works):
//   --file <bridge_history.csv>   MT4 EA export (ticket,symbol,type,lots,open,sl,tp,close,profit,openTime,closeTime,comment)
//   --json <history.json>         saved /api/mt4/history response
//   default                       GET http://127.0.0.1:8787/api/mt4/history (override with --url)
// Filters: --days N, --symbol GOLD (prefix match, case-insensitive), --tag gold-overnight-scalp
// Output:  markdown report on stdout; --format json for machine use.

import fs from "node:fs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const TIMEFRAME_SUFFIX = /-(M1|M5|M15|M30|H1|H4|D1)$/i;

export const normalizeSide = (type) => {
  const t = String(type ?? "").trim().toUpperCase();
  if (t === "0" || t.startsWith("BUY")) return "BUY";
  if (t === "1" || t.startsWith("SELL")) return "SELL";
  return null; // balance, credit, pending-cancel rows
};

// "gold-overnight-scalp-M15" -> "gold-overnight-scalp"; empty or broker comments -> "manual"
export const strategyTag = (comment) => {
  const c = String(comment ?? "").trim();
  if (!c || /^\[(sl|tp)\]$/i.test(c) || /^(so:|cancelled)/i.test(c)) return "manual";
  return c.replace(TIMEFRAME_SUFFIX, "").toLowerCase() || "manual";
};

export const parseCsv = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((row) => {
      const cols = row.includes(",") ? row.split(",") : row.split(";");
      return {
        ticket: Number(cols[0] || 0),
        symbol: cols[1] || "",
        type: cols[2] || "",
        lots: Number(cols[3] || 0),
        openPrice: Number(cols[4] || 0),
        sl: Number(cols[5] || 0),
        tp: Number(cols[6] || 0),
        closePrice: Number(cols[7] || 0),
        profit: Number(cols[8] || 0),
        openTime: Number(cols[9] || 0),
        closeTime: Number(cols[10] || 0),
        comment: cols.slice(11).join(",") || "",
      };
    })
    .filter((t) => Number.isFinite(t.ticket) && t.ticket > 0);

export const summarize = (trades) => {
  const n = trades.length;
  const wins = trades.filter((t) => t.profit > 0);
  const losses = trades.filter((t) => t.profit < 0);
  const grossWin = wins.reduce((s, t) => s + t.profit, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.profit, 0));
  const net = grossWin - grossLoss;
  let streak = 0;
  let maxLossStreak = 0;
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of [...trades].sort((a, b) => a.closeTime - b.closeTime)) {
    streak = t.profit < 0 ? streak + 1 : 0;
    maxLossStreak = Math.max(maxLossStreak, streak);
    equity += t.profit;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  const holdMins = trades
    .filter((t) => t.closeTime > t.openTime && t.openTime > 0)
    .map((t) => (t.closeTime - t.openTime) / 60);
  return {
    trades: n,
    winRate: n ? wins.length / n : 0,
    net,
    expectancy: n ? net / n : 0,
    avgWin: wins.length ? grossWin / wins.length : 0,
    avgLoss: losses.length ? -grossLoss / losses.length : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : wins.length ? Infinity : 0,
    maxLossStreak,
    maxDrawdown,
    medianHoldMin: holdMins.length ? holdMins.sort((a, b) => a - b)[Math.floor(holdMins.length / 2)] : 0,
    missingStop: trades.filter((t) => !(t.sl > 0)).length,
    missingTarget: trades.filter((t) => !(t.tp > 0)).length,
    sampleWarning: n < 30,
  };
};

export const groupBy = (trades, keyFn) => {
  const groups = new Map();
  for (const t of trades) {
    const key = keyFn(t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.entries()]
    .map(([key, list]) => ({ key, ...summarize(list) }))
    .sort((a, b) => b.trades - a.trades);
};

// Worst single UTC day; compare with MT4_DAILY_LOSS_LIMIT_PCT in the report.
export const worstDay = (trades) => {
  const byDay = new Map();
  for (const t of trades) {
    const day = new Date(t.closeTime * 1000).toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + t.profit);
  }
  let worst = null;
  for (const [day, pnl] of byDay) if (!worst || pnl < worst.pnl) worst = { day, pnl };
  return worst;
};

const loadTrades = async () => {
  const file = opt("file");
  if (file) return { source: `csv:${file}`, trades: parseCsv(fs.readFileSync(file, "utf8")) };
  const json = opt("json");
  if (json) {
    const body = JSON.parse(fs.readFileSync(json, "utf8"));
    return { source: `json:${json}`, trades: body.trades || body };
  }
  const url = opt("url", "http://127.0.0.1:8787/api/mt4/history");
  const res = await fetch(url, { signal: AbortSignal.timeout(Number(opt("timeout", 20000))) });
  const body = await res.json();
  if (!body.ok) throw new Error(`bridge: ${body.error || res.status}`);
  return { source: url, trades: body.trades || [] };
};

const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "inf");
const row = (g) =>
  `| ${g.key} | ${g.trades}${g.sampleWarning ? "*" : ""} | ${fmt(g.winRate * 100, 0)}% | ${fmt(g.net)} | ${fmt(g.expectancy)} | ${fmt(g.avgWin)} / ${fmt(g.avgLoss)} | ${fmt(g.profitFactor)} | ${g.maxLossStreak} | ${fmt(g.maxDrawdown)} | ${g.missingStop} |`;
const table = (title, groups) =>
  [
    `### ${title}`,
    "",
    "| Group | Trades | Win | Net | Expectancy | Avg win / loss | PF | Max loss streak | Max DD | No SL |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...groups.map(row),
    "",
  ].join("\n");

const main = async () => {
  const { source, trades: raw } = await loadTrades();
  const days = Number(opt("days", 0));
  const symbol = String(opt("symbol", "")).toUpperCase();
  const tag = String(opt("tag", "")).toLowerCase();
  const since = days > 0 ? Date.now() / 1000 - days * 86400 : 0;

  const trades = raw
    .map((t) => ({ ...t, side: normalizeSide(t.type), profit: Number(t.profit) || 0 }))
    .filter((t) => t.side && t.closeTime > 0 && t.closeTime >= since)
    .filter((t) => !symbol || String(t.symbol).toUpperCase().startsWith(symbol))
    .filter((t) => !tag || strategyTag(t.comment) === tag);

  const report = {
    source,
    filters: { days: days || null, symbol: symbol || null, tag: tag || null },
    overall: summarize(trades),
    byStrategy: groupBy(trades, (t) => strategyTag(t.comment)),
    bySymbol: groupBy(trades, (t) => String(t.symbol).toUpperCase()),
    bySide: groupBy(trades, (t) => t.side),
    byHourUtc: groupBy(trades, (t) => String(new Date(t.openTime * 1000).getUTCHours()).padStart(2, "0")),
    worstDay: worstDay(trades),
  };

  if (opt("format") === "json") {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const o = report.overall;
  console.log(
    [
      `## Trade review (${o.trades} closed trades)`,
      `Source: ${source}. Filters: ${JSON.stringify(report.filters)}`,
      o.sampleWarning ? "**Under 30 trades: treat every rate below as noise, not evidence.**" : "",
      "",
      table("Overall", [{ key: "all", ...o }]),
      table("By strategy tag", report.byStrategy),
      table("By symbol", report.bySymbol),
      table("By side", report.bySide),
      table("By open hour (UTC)", report.byHourUtc),
      report.worstDay ? `Worst day: ${report.worstDay.day} net ${fmt(report.worstDay.pnl)}` : "",
      "`*` = fewer than 30 trades in the group.",
    ].join("\n"),
  );
};

// Run only as a CLI, not when imported by tests.
if (process.argv[1]?.endsWith("trade-stats.mjs")) {
  main().catch((err) => {
    console.error(`trade-stats: ${err.message}`);
    process.exit(1);
  });
}
