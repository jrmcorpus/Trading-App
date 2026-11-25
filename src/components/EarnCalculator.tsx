import React, { useEffect, useMemo, useState } from "react";
import { binanceApi } from "../utils/binanceApi";
import { calculateEarnEstimate, calculateUsdtValue, EarnCalculationMode } from "../utils/earnCalculator";
import { EarnProduct, normalizeEarnProducts } from "../utils/simpleEarn";

const CACHE_KEY = "trading-app:binance-earn-products:v1";
const CACHE_TTL_MS = 30 * 60 * 1000;
type ProductCache = { products: EarnProduct[]; updatedAt: number };

const readCache = (): ProductCache => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CACHE_KEY) || "{}");
    return { products: Array.isArray(parsed.products) ? parsed.products : [], updatedAt: Number(parsed.updatedAt || 0) };
  } catch {
    return { products: [], updatedAt: 0 };
  }
};

const saveCache = (cache: ProductCache): void => {
  try { window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* best effort */ }
};
const money = (value: number): string => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 8 });
const percent = (value?: number): string => value === undefined ? "Unavailable" : `${value.toLocaleString(undefined, { maximumFractionDigits: 4 })}%`;
const available = (product: EarnProduct): boolean => product.canPurchase && !product.isSoldOut;

const EarnCalculator: React.FC<{ apiBaseUrl?: string }> = ({ apiBaseUrl = "/api/binance" }) => {
  const initialCache = useMemo(readCache, []);
  const [products, setProducts] = useState<EarnProduct[]>(initialCache.products);
  const [updatedAt, setUpdatedAt] = useState(initialCache.updatedAt);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "FLEXIBLE" | "LOCKED">("ALL");
  const [availableOnly, setAvailableOnly] = useState(true);
  const [selectedId, setSelectedId] = useState(initialCache.products[0]?.id || "");
  const [amountText, setAmountText] = useState("100");
  const [daysText, setDaysText] = useState("");
  const [mode, setMode] = useState<EarnCalculationMode>("SIMPLE");
  const [marketPrice, setMarketPrice] = useState<number | undefined>();
  const [marketPriceAsset, setMarketPriceAsset] = useState("");
  const [marketPriceLoading, setMarketPriceLoading] = useState(false);
  const [marketPriceNotice, setMarketPriceNotice] = useState("");

  const loadProducts = async () => {
    if (loading) return;
    setLoading(true);
    setNotice("");
    try {
      const result = await binanceApi.earnProducts({}, apiBaseUrl);
      const locked = normalizeEarnProducts((result.products || []).filter((row) => row.productType === "LOCKED"), "LOCKED");
      const flexible = normalizeEarnProducts((result.products || []).filter((row) => row.productType === "FLEXIBLE"), "FLEXIBLE");
      const nextProducts = [...flexible, ...locked];
      const nextCache = { products: nextProducts, updatedAt: Date.now() };
      setProducts(nextProducts);
      setUpdatedAt(nextCache.updatedAt);
      setSelectedId((current) => nextProducts.some((product) => product.id === current) ? current : nextProducts[0]?.id || "");
      saveCache(nextCache);
      setNotice(result.warnings?.length ? "Some product types returned warnings; available results are shown." : "Product rates refreshed.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to load Simple Earn products. Showing cached products where available.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!updatedAt || Date.now() - updatedAt > CACHE_TTL_MS) void loadProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredProducts = useMemo(() => {
    const normalizedQuery = query.trim().toUpperCase();
    return products
      .filter((product) => typeFilter === "ALL" || product.productType === typeFilter)
      .filter((product) => !availableOnly || available(product))
      .filter((product) => !normalizedQuery || product.asset.includes(normalizedQuery) || product.id.toUpperCase().includes(normalizedQuery))
      .sort((left, right) => Number(available(right)) - Number(available(left)) || Number(right.hot) - Number(left.hot) || (right.aprPercent || -1) - (left.aprPercent || -1));
  }, [availableOnly, products, query, typeFilter]);
  const selected = products.find((product) => product.id === selectedId) || filteredProducts[0];
  useEffect(() => {
    const asset = selected?.asset?.toUpperCase();
    if (!asset) {
      setMarketPrice(undefined);
      setMarketPriceAsset("");
      setMarketPriceNotice("");
      return;
    }
    setMarketPriceAsset(asset);
    setMarketPriceNotice("");
    if (asset === "USDT") {
      setMarketPrice(1);
      setMarketPriceLoading(false);
      return;
    }
    const controller = new AbortController();
    setMarketPrice(undefined);
    setMarketPriceLoading(true);
    void binanceApi.ticker([`${asset}USDT`], apiBaseUrl, controller.signal)
      .then((result) => {
        const row = result.tickers.find((ticker) => ticker.symbol === `${asset}USDT`);
        const price = Number(row?.price);
        if (!row || !Number.isFinite(price) || price <= 0) {
          setMarketPriceNotice(`No current ${asset}/USDT market price is available.`);
          return;
        }
        setMarketPrice(price);
      })
      .catch((error) => {
        if (error?.name !== "AbortError") setMarketPriceNotice("USDT market price is unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setMarketPriceLoading(false);
      });
    return () => controller.abort();
  }, [apiBaseUrl, selected?.asset]);
  const amount = Number(amountText);
  const days = Number(daysText || selected?.durationDays || 30);
  const minAmount = Number(selected?.minPurchaseAmount || 0);
  const inputError = selected && (!Number.isFinite(amount) || amount <= 0 ? "Enter an investment greater than zero." : selected.aprPercent === undefined ? "This product did not return a current APR." : amount < minAmount ? `Minimum investment is ${money(minAmount)} ${selected.asset}.` : !Number.isFinite(days) || days <= 0 ? "Duration must be greater than zero days." : "");
  const estimate = selected && !inputError && selected.aprPercent !== undefined ? calculateEarnEstimate({ amount, aprPercent: selected.aprPercent, days, mode }) : undefined;
  const activeMarketPrice = marketPriceAsset === selected?.asset ? marketPrice : undefined;
  const estimatedRewardUsdt = estimate ? calculateUsdtValue(estimate.reward, activeMarketPrice) : undefined;
  const endingValueUsdt = estimate ? calculateUsdtValue(estimate.endingValue, activeMarketPrice) : undefined;

  return <section id="crypto-earn-calculator" className="overflow-hidden rounded-xl border border-cyan-500/30 bg-slate-800/60 scroll-mt-24">
    <div className="border-b border-slate-700 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-white">Simple Earn calculator</h3><p className="mt-1 text-xs text-slate-400">Compare current Flexible and Locked products and estimate gross rewards before subscribing.</p></div><button type="button" onClick={() => void loadProducts()} disabled={loading} className="rounded-md border border-cyan-300/40 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:opacity-50">{loading ? "Loading products..." : "Refresh products"}</button></div>
      <p className="mt-2 text-[11px] text-slate-500">{updatedAt ? `Rates cached ${new Date(updatedAt).toLocaleString()}` : "No product cache yet"}. Rates and availability can change.</p>
      {notice && <p className="mt-2 text-xs text-amber-200" role="status">{notice}</p>}
    </div>
    <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)]">
      <div>
        <div className="flex flex-wrap items-end gap-2"><label className="min-w-48 flex-1 text-xs text-slate-400">Search coin or product<input aria-label="Search Simple Earn products" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="USDT, ETH..." className="mt-1 block w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" /></label><label className="text-xs text-slate-400">Type<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as typeof typeFilter)} className="mt-1 block rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"><option value="ALL">All products</option><option value="FLEXIBLE">Flexible</option><option value="LOCKED">Locked</option></select></label><label className="flex items-center gap-2 pb-2 text-xs text-slate-300"><input type="checkbox" checked={availableOnly} onChange={(event) => setAvailableOnly(event.target.checked)} /> Available only</label></div>
        <div className="mt-4 max-h-80 overflow-auto rounded-lg border border-slate-700" aria-live="polite">{loading && !products.length ? <p className="p-5 text-sm text-slate-400">Loading current products...</p> : !filteredProducts.length ? <p className="p-5 text-sm text-slate-400">No products match these filters. Turn off “Available only” or refresh.</p> : <div className="divide-y divide-slate-700">{filteredProducts.map((product) => <button type="button" key={`${product.productType}:${product.id}`} onClick={() => { setSelectedId(product.id); if (product.durationDays) setDaysText(String(product.durationDays)); }} className={`block w-full px-4 py-3 text-left transition hover:bg-slate-700/50 ${selected?.id === product.id ? "bg-cyan-500/10" : ""}`}><div className="flex items-center justify-between gap-3"><span className="font-semibold text-white">{product.asset} <span className="ml-1 text-[10px] font-normal uppercase text-slate-500">{product.productType}</span></span><span className="font-semibold text-emerald-300">{percent(product.aprPercent)}</span></div><div className="mt-1 flex flex-wrap gap-x-4 text-[11px] text-slate-400"><span>{product.durationDays ? `${product.durationDays} days` : "Flexible term"}</span><span>{available(product) ? "Available" : product.isSoldOut ? "Sold out" : "Unavailable"}</span>{product.hot && <span className="text-amber-300">Popular</span>}</div></button>)}</div>}</div>
      </div>
      <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-cyan-200">Estimate returns</p>{selected ? <><div className="mt-3 flex items-start justify-between gap-3"><div><h4 className="text-lg font-semibold text-white">{selected.asset}</h4><p className="text-xs text-slate-400">{selected.productType} · current APR {percent(selected.aprPercent)}</p><p className="mt-1 text-[11px] text-slate-500">{marketPriceLoading ? "Loading USDT market price..." : activeMarketPrice !== undefined ? `USDT price: ${money(activeMarketPrice)} ${selected.asset}` : marketPriceNotice || "USDT price unavailable"}</p></div>{selected.hot && <span className="rounded border border-amber-300/30 px-2 py-1 text-[10px] text-amber-200">Popular</span>}</div><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs text-slate-400">Investment amount<input inputMode="decimal" type="number" min="0" step="any" value={amountText} onChange={(event) => setAmountText(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white" /><span className="text-[10px] text-slate-500">in {selected.asset}</span></label><label className="text-xs text-slate-400">Duration (days)<input inputMode="numeric" type="number" min="1" step="1" value={daysText || selected.durationDays || 30} onChange={(event) => setDaysText(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white" /></label></div><label className="mt-3 block text-xs text-slate-400">Calculation<select value={mode} onChange={(event) => setMode(event.target.value as EarnCalculationMode)} className="mt-1 block w-full rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white"><option value="SIMPLE">Simple APR estimate</option><option value="COMPOUND">Daily compounding estimate</option></select></label>{inputError && <p className="mt-3 text-xs text-amber-200" role="alert">{inputError}</p>}{estimate && <div className="mt-4 grid gap-3 sm:grid-cols-2"><div><p className="text-xs text-slate-400">Estimated reward</p><p className="mt-1 text-xl font-bold text-emerald-300">+{money(estimate.reward)} {selected.asset}</p><p className="mt-1 text-xs text-cyan-200">{estimatedRewardUsdt !== undefined ? `˜ ${money(estimatedRewardUsdt)} USDT` : "USDT value unavailable"}</p></div><div><p className="text-xs text-slate-400">Ending value</p><p className="mt-1 text-xl font-bold text-white">{money(estimate.endingValue)} {selected.asset}</p><p className="mt-1 text-xs text-cyan-200">{endingValueUsdt !== undefined ? `˜ ${money(endingValueUsdt)} USDT` : "USDT value unavailable"}</p></div><div><p className="text-xs text-slate-400">Approx. daily</p><p className="mt-1 text-sm font-semibold text-slate-200">+{money(estimate.dailyReward)} {selected.asset}</p></div><div><p className="text-xs text-slate-400">Approx. 30 days</p><p className="mt-1 text-sm font-semibold text-slate-200">+{money(estimate.monthlyReward)} {selected.asset}</p></div></div>}<p className="mt-4 text-[11px] leading-5 text-slate-500">Estimate only. APR may change, rewards may be tiered, and this does not include fees, taxes, lock-up restrictions, or asset price movement. USDT values use the latest available market price. No subscription action is available here.</p></> : <p className="mt-4 text-sm text-slate-400">Select a product to calculate an estimate.</p>}</div>
    </div>
  </section>;
};

export default EarnCalculator;