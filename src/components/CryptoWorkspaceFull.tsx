import React, { useEffect, useMemo, useState } from "react";
import { BinanceAccount, BinanceTicker, BinanceTrade, binanceApi } from "../utils/binanceApi";

interface Props { apiBaseUrl?: string; }
interface Candle { openTime: number; open: string; high: string; low: string; close: string; volume: string; closeTime: number; }

const numberText = (value: number, digits = 2) =>
  Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";

const CryptoWorkspaceFull: React.FC<Props> = ({ apiBaseUrl = "/api/binance" }) => {
  const [account, setAccount] = useState<BinanceAccount | null>(null);
  const [tickers, setTickers] = useState<BinanceTicker[]>([]);
  const [trades, setTrades] = useState<BinanceTrade[]>([]);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Loading Binance connection...");
  const [warning, setWarning] = useState("");

  const sync = async () => {
    setLoading(true); setWarning("");
    try {
      const health = await binanceApi.health(apiBaseUrl);
      setConfigured(health.configured);
      if (!health.configured) {
        setAccount(null); setTickers([]); setStatus("Binance is not configured. Add server-side credentials for read-only sync.");
        return;
      }
      const result = await binanceApi.account(apiBaseUrl);
      setAccount(result.account);
      const symbols = result.account.balances.filter((b) => b.asset !== "USDT").slice(0, 20).map((b) => `${b.asset}USDT`);
      const tickerResult = await binanceApi.ticker(symbols.length ? symbols : ["BTCUSDT", "ETHUSDT"], apiBaseUrl);
      setTickers(tickerResult.tickers);
      setSymbol((current) => tickerResult.tickers.some((t) => t.symbol === current) ? current : tickerResult.tickers[0]?.symbol || "BTCUSDT");
      setStatus(`Read-only sync active · ${new Date().toLocaleTimeString()}`);
    } catch (error) {
      setWarning(error instanceof Error ? error.message : "Binance sync failed.");
      setStatus("Binance sync failed.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void sync(); }, [apiBaseUrl]);

  useEffect(() => {
    if (!configured || !symbol) return;
    let cancelled = false;
    const loadDetails = async () => {
      try {
        const [history, candleResponse] = await Promise.all([
          binanceApi.trades(symbol, 100, apiBaseUrl),
          fetch(`${apiBaseUrl}/klines?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=48`),
        ]);
        const candlesPayload = await candleResponse.json().catch(() => ({}));
        if (cancelled) return;
        if (!candleResponse.ok || candlesPayload?.ok === false) throw new Error(candlesPayload?.error?.message || "Market analysis unavailable");
        setTrades(history.trades);
        setCandles(Array.isArray(candlesPayload.candles) ? candlesPayload.candles : []);
      } catch (error) {
        if (!cancelled) {
          setTrades([]); setCandles([]);
          setWarning(error instanceof Error ? error.message : "History or market analysis unavailable.");
        }
      }
    };
    void loadDetails();
    return () => { cancelled = true; };
  }, [apiBaseUrl, configured, symbol]);

  const holdings = useMemo(() => {
    const prices = new Map(tickers.map((ticker) => [ticker.symbol, Number(ticker.price)]));
    return (account?.balances || []).map((balance) => {
      const price = balance.asset === "USDT" ? 1 : prices.get(`${balance.asset}USDT`) || 0;
      return { ...balance, price, value: Number(balance.total) * price };
    });
  }, [account, tickers]);
  const totalValue = holdings.reduce((sum, holding) => sum + holding.value, 0);
  const ticker = tickers.find((item) => item.symbol === symbol);
  const move = candles.length > 1 ? ((Number(candles[candles.length - 1].close) - Number(candles[0].open)) / Number(candles[0].open)) * 100 : NaN;

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-amber-300">Binance Crypto</p><h2 className="mt-1 text-2xl font-bold text-white">Portfolio & analysis</h2><p className="mt-2 text-sm text-slate-300">{status}</p></div>
          <button type="button" onClick={() => void sync()} disabled={loading} className="rounded-lg border border-amber-300/40 px-4 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50">{loading ? "Syncing..." : "Sync now"}</button>
        </div>
        <p className="mt-4 text-xs text-slate-400">Read-only mode. Live trading and withdrawals are disabled by design.</p>
      </div>
      {!configured && <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5 text-sm text-slate-300">Configure <code>BINANCE_API_KEY</code> and <code>BINANCE_API_SECRET</code> server-side. Never use <code>VITE_</code> credentials.</div>}
      {warning && <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-200">{warning}</div>}
      {configured && account && <>
        <div className="grid gap-4 md:grid-cols-4">
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Estimated value</p><p className="mt-2 text-xl font-bold text-white">{numberText(totalValue)} USDT</p><p className="text-xs text-slate-500">priced assets only</p></div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Assets</p><p className="mt-2 text-xl font-bold text-white">{holdings.length}</p></div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Account</p><p className="mt-2 text-xl font-bold text-white">{account.accountType}</p></div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4"><p className="text-xs uppercase text-slate-400">Trading permission</p><p className="mt-2 text-xl font-bold text-emerald-300">{account.canTrade ? "Granted" : "Disabled"}</p></div>
        </div>
        <div className="overflow-hidden rounded-xl border border-slate-700"><div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4"><h3 className="font-semibold text-white">Holdings and allocation</h3></div><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-900/50 text-xs uppercase text-slate-400"><tr><th className="px-5 py-3">Asset</th><th className="px-5 py-3">Total</th><th className="px-5 py-3">USDT price</th><th className="px-5 py-3">Value</th><th className="px-5 py-3">Allocation</th></tr></thead><tbody className="divide-y divide-slate-800">{holdings.map((holding) => <tr key={holding.asset} className="text-slate-200"><td className="px-5 py-3 font-semibold">{holding.asset}</td><td className="px-5 py-3">{holding.total}</td><td className="px-5 py-3">{holding.price ? numberText(holding.price, 8) : "Unavailable"}</td><td className="px-5 py-3">{holding.value ? `${numberText(holding.value)} USDT` : "Unavailable"}</td><td className="px-5 py-3">{totalValue && holding.value ? `${numberText(holding.value / totalValue * 100, 1)}%` : "—"}</td></tr>)}</tbody></table></div></div>
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5"><div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold text-white">Market analysis</h3><p className="text-xs text-slate-400">Public Binance 1-hour candles · analysis only</p></div><select value={symbol} onChange={(event) => setSymbol(event.target.value)} className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white">{tickers.map((item) => <option key={item.symbol}>{item.symbol}</option>)}</select></div><div className="mt-5 grid grid-cols-2 gap-4"><div><p className="text-xs text-slate-400">Last price</p><p className="mt-1 text-xl font-bold text-white">{ticker ? numberText(Number(ticker.price), 8) : "—"}</p></div><div><p className="text-xs text-slate-400">24h change</p><p className="mt-1 text-xl font-bold text-white">{ticker ? `${numberText(Number(ticker.changePercent), 2)}%` : "—"}</p></div><div><p className="text-xs text-slate-400">48h candle move</p><p className="mt-1 text-xl font-bold text-white">{Number.isFinite(move) ? `${numberText(move, 2)}%` : "—"}</p></div><div><p className="text-xs text-slate-400">Candles loaded</p><p className="mt-1 text-xl font-bold text-white">{candles.length || "—"}</p></div></div></div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5"><h3 className="font-semibold text-white">Trade history</h3><p className="mt-1 text-xs text-slate-400">{symbol} · latest 100 fills</p><div className="mt-4 max-h-64 overflow-auto"><table className="min-w-full text-left text-xs"><thead className="text-slate-400"><tr><th className="py-2">Time</th><th className="py-2">Side</th><th className="py-2">Qty</th><th className="py-2">Price</th></tr></thead><tbody className="divide-y divide-slate-800">{trades.map((trade) => <tr key={trade.id} className="text-slate-200"><td className="py-2">{new Date(trade.time).toLocaleString()}</td><td className={`py-2 font-semibold ${trade.side === "BUY" ? "text-emerald-300" : "text-rose-300"}`}>{trade.side}</td><td className="py-2">{trade.quantity}</td><td className="py-2">{trade.price}</td></tr>)}</tbody></table>{!trades.length && <p className="py-4 text-sm text-slate-500">No fills returned for this symbol.</p>}</div></div>
        </div>
      </>}
    </section>
  );
};

export default CryptoWorkspaceFull;

