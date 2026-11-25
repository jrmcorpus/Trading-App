import React, { useEffect, useMemo, useState } from "react";
import { calculateDcaRunningPnl, DcaBuyBackMode, findDcaStepTradeMatch, simulateDca, validateDcaPlan } from "../utils/dcaSimulator";
import { backtestDca, DcaBacktestResult } from "../utils/dcaBacktest";
import { normalizeDcaStrategySettings } from "../utils/dcaStrategy";
import type { BinanceTrade } from "../utils/binanceApi";
import { PriceActionCandle, suggestPriceActionEntry } from "../utils/priceAction";
import { calculateDisciplineReport } from "../utils/disciplineAnalytics";

interface MarketOption {
  symbol: string;
  price: number;
}

interface Props {
  markets: MarketOption[];
  defaultSymbol: string;
  apiBaseUrl?: string;
  priceActionInterval?: string;
  priceActionLabel?: string;
  trades?: BinanceTrade[];
  accountValue?: number;
  buyingPower?: number;
}

export type DcaCycleStatus = "DRAFT" | "ACTIVE" | "PAUSED" | "INVALIDATED" | "TARGET_REACHED" | "COMPLETED" | "CLOSED" | "CANCELLED";

interface DcaCycleRecord {
  id: string;
  strategyId?: string;
  symbol: string;
  startedAt: number;
  closedAt?: number;
  status: DcaCycleStatus;
  executedLevels: number[];
  thesis?: string;
  invalidationPrice?: number;
  maxBudget?: number;
  closedReason?: string;
  actualExitPrice?: number;
  exitRecordedAt?: number;
}

interface SavedDcaStrategy {
  id: string;
  name: string;
  settings: {
    selectedSymbol: string;
    amountPerBuy: string;
    idealPrice: string;
    takeProfitPercent: string;
    buyBackMode: DcaBuyBackMode;
    buyBackPercent: string;
    buyBackPrice: string;
    buyBackAtrMultiplier?: string;
    buyCount: string;
    maxTotalInvestment?: string;
    maxAllocationPercent?: string;
    thesis?: string;
    regimeTimeframe?: string;
    entryTimeframe?: string;
    invalidationPrice?: string;
    reviewDate?: string;
    feePercent?: string;
    slippagePercent?: string;
    riskAcknowledged?: boolean;
    actualExitPrice?: string;
    manualExecuted?: Record<string, boolean>;
    buyPriceOverrides?: Record<string, string>;
    cycleStartedAt?: number;
    cycleId?: string;
    cycleStatus?: DcaCycleStatus;
  };
}

const DCA_STORAGE_KEY = "trading-app:dca-strategies";
const DCA_CYCLES_STORAGE_KEY = "trading-app:dca-cycles";
const DEFAULT_HISTORY_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

const formatNumber = (value: number, digits = 2) =>
  Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : "Unavailable";

const DcaSimulator: React.FC<Props> = ({ markets, defaultSymbol, apiBaseUrl = "/api/binance", priceActionInterval = "1d", priceActionLabel = "daily", trades = [], accountValue, buyingPower }) => {
  const [selectedSymbol, setSelectedSymbol] = useState(defaultSymbol);
  const [amountPerBuy, setAmountPerBuy] = useState("100");
  const [idealPrice, setIdealPrice] = useState("");
  const [takeProfitPercent, setTakeProfitPercent] = useState("10");
  const [buyBackMode, setBuyBackMode] = useState<DcaBuyBackMode>("percent");
  const [buyBackPercent, setBuyBackPercent] = useState("8");
  const [buyBackPrice, setBuyBackPrice] = useState("");
  const [buyBackAtrMultiplier, setBuyBackAtrMultiplier] = useState("1");
  const [strategyName, setStrategyName] = useState("");
  const [activeStrategyId, setActiveStrategyId] = useState("");
  const [savedStrategies, setSavedStrategies] = useState<SavedDcaStrategy[]>(() => {
    try {
      const stored = window.localStorage.getItem(DCA_STORAGE_KEY);
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [buyCount, setBuyCount] = useState("4");
  const [maxTotalInvestment, setMaxTotalInvestment] = useState("100");
  const [maxAllocationPercent, setMaxAllocationPercent] = useState("20");
  const [thesis, setThesis] = useState("");
  const [regimeTimeframe, setRegimeTimeframe] = useState("1d");
  const [entryTimeframe, setEntryTimeframe] = useState("4h");
  const [invalidationPrice, setInvalidationPrice] = useState("");
  const [reviewDate, setReviewDate] = useState("");
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [actualExitPrice, setActualExitPrice] = useState("");
  const [manualExecuted, setManualExecuted] = useState<Record<string, boolean>>({});
  const [buyPriceOverrides, setBuyPriceOverrides] = useState<Record<string, string>>({});
  const [cycleId, setCycleId] = useState(() => String(Date.now()) + "-" + Math.random().toString(36).slice(2));
  const [cycleStartedAt, setCycleStartedAt] = useState(() => Date.now() - DEFAULT_HISTORY_LOOKBACK_MS);
  const [cycleStatus, setCycleStatus] = useState<DcaCycleStatus>("ACTIVE");
  const [cycleRecords, setCycleRecords] = useState<DcaCycleRecord[]>(() => {
    try {
      const stored = window.localStorage.getItem(DCA_CYCLES_STORAGE_KEY);
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const selectedMarket = markets.find((market) => market.symbol === selectedSymbol);
  const [priceActionSuggestion, setPriceActionSuggestion] = useState<ReturnType<typeof suggestPriceActionEntry>>(null);
  const [priceActionLoading, setPriceActionLoading] = useState(false);
  const [priceActionError, setPriceActionError] = useState("");
  const [priceActionCandles, setPriceActionCandles] = useState<PriceActionCandle[]>([]);
  const [backtestFrom, setBacktestFrom] = useState("");
  const [backtestTo, setBacktestTo] = useState("");
  const [backtestFeePercent, setBacktestFeePercent] = useState("0.1");
  const [backtestSlippagePercent, setBacktestSlippagePercent] = useState("0.1");
  const [backtestResult, setBacktestResult] = useState<DcaBacktestResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadPriceAction = async () => {
      if (!selectedSymbol.trim()) {
        setPriceActionSuggestion(null);
        setPriceActionError("Enter a symbol to calculate price action.");
        return;
      }
      setPriceActionLoading(true);
      setPriceActionError("");
      try {
        const response = await fetch(apiBaseUrl + "/klines?symbol=" + encodeURIComponent(selectedSymbol) + "&interval=" + priceActionInterval + "&limit=250");
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.ok === false) {
          throw new Error(payload?.error?.message || "Price action is unavailable for this symbol.");
        }
        const candles = Array.isArray(payload.candles) ? payload.candles as PriceActionCandle[] : [];
        setPriceActionCandles(candles);
        const suggestion = suggestPriceActionEntry(candles);
        if (!suggestion) throw new Error("Not enough valid candle data for a suggestion.");
        if (!cancelled) setPriceActionSuggestion(suggestion);
      } catch (error) {
        if (!cancelled) {
          setPriceActionSuggestion(null);
          setPriceActionCandles([]);
          setPriceActionError(error instanceof Error ? error.message : "Price action is unavailable.");
        }
      } finally {
        if (!cancelled) setPriceActionLoading(false);
      }
    };
    void loadPriceAction();
    return () => { cancelled = true; };
  }, [apiBaseUrl, priceActionInterval, selectedSymbol]);

  useEffect(() => {
    if (!idealPrice && selectedMarket && selectedMarket.price > 0) {
      setIdealPrice(String(selectedMarket.price));
    }
  }, [idealPrice, selectedMarket]);

  useEffect(() => {
    window.localStorage.setItem(DCA_STORAGE_KEY, JSON.stringify(savedStrategies));
  }, [savedStrategies]);

  useEffect(() => {
    window.localStorage.setItem(DCA_CYCLES_STORAGE_KEY, JSON.stringify(cycleRecords));
  }, [cycleRecords]);  useEffect(() => {
    const reloadImportedBackup = () => {
      try {
        const strategyValue = JSON.parse(window.localStorage.getItem(DCA_STORAGE_KEY) || "[]");
        const cycleValue = JSON.parse(window.localStorage.getItem(DCA_CYCLES_STORAGE_KEY) || "[]");
        if (Array.isArray(strategyValue)) setSavedStrategies(strategyValue.filter((item) => item && typeof item === "object") as SavedDcaStrategy[]);
        if (Array.isArray(cycleValue)) setCycleRecords(cycleValue.filter((item) => item && typeof item === "object") as DcaCycleRecord[]);
      } catch {
        // Invalid imported records are ignored; the validated backup remains available for re-import.
      }
    };
    window.addEventListener("dca-backup-imported", reloadImportedBackup);
    return () => window.removeEventListener("dca-backup-imported", reloadImportedBackup);
  }, []);


  const saveSettings = () => ({
    selectedSymbol,
    amountPerBuy,
    idealPrice,
    takeProfitPercent,
    buyBackMode,
    buyBackPercent,
    buyBackPrice,
    buyBackAtrMultiplier,
    buyCount,
    maxTotalInvestment,
    maxAllocationPercent,
    thesis,
    regimeTimeframe,
    entryTimeframe,
    invalidationPrice,
    reviewDate,
    feePercent: backtestFeePercent,
    slippagePercent: backtestSlippagePercent,
    riskAcknowledged,
    actualExitPrice,
    manualExecuted,
    buyPriceOverrides,
    cycleStartedAt,
    cycleId,
    cycleStatus,
  });

  const loadStrategy = (strategy: SavedDcaStrategy) => {
    const settings = normalizeDcaStrategySettings(strategy?.settings, defaultSymbol);
    setSelectedSymbol(settings.selectedSymbol);
    setAmountPerBuy(settings.amountPerBuy);
    setIdealPrice(settings.idealPrice);
    setTakeProfitPercent(settings.takeProfitPercent);
    setBuyBackMode(settings.buyBackMode);
    setBuyBackPercent(settings.buyBackPercent);
    setBuyBackPrice(settings.buyBackPrice);
    setBuyBackAtrMultiplier(settings.buyBackAtrMultiplier);
    setBuyCount(settings.buyCount);
    setMaxTotalInvestment(settings.maxTotalInvestment);
    setMaxAllocationPercent(settings.maxAllocationPercent);
    setThesis(settings.thesis);
    setRegimeTimeframe(settings.regimeTimeframe);
    setEntryTimeframe(settings.entryTimeframe);
    setInvalidationPrice(settings.invalidationPrice);
    setReviewDate(settings.reviewDate);
    setBacktestFeePercent(settings.feePercent);
    setBacktestSlippagePercent(settings.slippagePercent);
    setRiskAcknowledged(settings.riskAcknowledged);
    setActualExitPrice(settings.actualExitPrice || "");
    setManualExecuted(settings.manualExecuted);
    setBuyPriceOverrides(settings.buyPriceOverrides);
    setCycleId(settings.cycleId || String(Date.now()) + "-" + Math.random().toString(36).slice(2));
    setCycleStartedAt(settings.cycleStartedAt || Date.now() - DEFAULT_HISTORY_LOOKBACK_MS);
    setCycleStatus(settings.cycleStatus);
    setStrategyName(typeof strategy?.name === "string" ? strategy.name : settings.selectedSymbol + " DCA strategy");
    setActiveStrategyId(typeof strategy?.id === "string" ? strategy.id : "");
  };

  const handleSave = () => {
    const name = strategyName.trim() || selectedSymbol + " DCA strategy";
    const saved: SavedDcaStrategy = {
      id: activeStrategyId || String(Date.now()) + "-" + Math.random().toString(36).slice(2),
      name,
      settings: saveSettings(),
    };
    setSavedStrategies((current) => activeStrategyId
      ? current.map((strategy) => strategy.id === activeStrategyId ? saved : strategy)
      : [saved, ...current]);
    setStrategyName(name);
    setActiveStrategyId(saved.id);
  };

  const handleNewStrategy = () => {
    setActiveStrategyId("");
    setStrategyName("");
    setAmountPerBuy("100");
    setTakeProfitPercent("10");
    setBuyBackMode("percent");
    setBuyBackPercent("8");
    setBuyBackPrice("");
    setBuyBackAtrMultiplier("1");
    setBuyCount("4");
    setMaxTotalInvestment("0");
    setMaxAllocationPercent("20");
    setThesis("");
    setRegimeTimeframe("1d");
    setEntryTimeframe("4h");
    setInvalidationPrice("");
    setReviewDate("");
    setBacktestFeePercent("0.1");
    setBacktestSlippagePercent("0.1");
    setRiskAcknowledged(false);
    setActualExitPrice("");
    setManualExecuted({});
    setBuyPriceOverrides({});
    setCycleId(String(Date.now()) + "-" + Math.random().toString(36).slice(2));
    setCycleStartedAt(Date.now());
    setCycleStatus("ACTIVE");
    setActualExitPrice("");
  };

  const upsertCycleRecord = (record: DcaCycleRecord) => {
    setCycleRecords((current) => [...current.filter((cycle) => cycle.id !== record.id), record].sort((left, right) => right.startedAt - left.startedAt));
  };

  const closeCurrentCycle = () => {
    if (!(["ACTIVE", "PAUSED", "INVALIDATED", "TARGET_REACHED"] as DcaCycleStatus[]).includes(cycleStatus)) return;
    if (cycleStatus === "TARGET_REACHED" && !(Number(actualExitPrice) > 0)) return;
    const closedAt = Date.now();
    const executedLevels = simulation.steps
      .filter((step) => Boolean(executionMatches.get(step.level)) || Boolean(manualExecuted[selectedSymbol + ":buy-" + step.level]))
      .map((step) => step.level);
    upsertCycleRecord({ id: cycleId, strategyId: activeStrategyId || undefined, symbol: selectedSymbol, startedAt: cycleStartedAt, closedAt, status: "CLOSED", executedLevels, thesis, invalidationPrice: Number(invalidationPrice), maxBudget: Number(maxTotalInvestment), closedReason: cycleStatus === "TARGET_REACHED" ? "target exit recorded" : "manual close", actualExitPrice: Number(actualExitPrice) > 0 ? Number(actualExitPrice) : undefined, exitRecordedAt: Number(actualExitPrice) > 0 ? closedAt : undefined });
    setCycleStatus("CLOSED");
    if (activeStrategyId) {
      setSavedStrategies((current) => current.map((strategy) => strategy.id === activeStrategyId
        ? { ...strategy, settings: { ...strategy.settings, cycleStatus: "CLOSED", actualExitPrice } }
        : strategy
      ));
    }
  };

  const handleStartNewCycle = () => {
    if (cycleStatus === "TARGET_REACHED" && !(Number(actualExitPrice) > 0)) return;
    const nextCycleStartedAt = Date.now();
    if (["ACTIVE", "PAUSED", "INVALIDATED", "TARGET_REACHED"].includes(cycleStatus)) {
      const executedLevels = simulation.steps
        .filter((step) => Boolean(executionMatches.get(step.level)) || Boolean(manualExecuted[selectedSymbol + ":buy-" + step.level]))
        .map((step) => step.level);
      upsertCycleRecord({ id: cycleId, strategyId: activeStrategyId || undefined, symbol: selectedSymbol, startedAt: cycleStartedAt, closedAt: nextCycleStartedAt, status: "CLOSED", executedLevels, thesis, invalidationPrice: Number(invalidationPrice), maxBudget: Number(maxTotalInvestment), closedReason: cycleStatus === "TARGET_REACHED" ? "target exit recorded" : "started new cycle", actualExitPrice: Number(actualExitPrice) > 0 ? Number(actualExitPrice) : undefined, exitRecordedAt: Number(actualExitPrice) > 0 ? nextCycleStartedAt : undefined });
    }
    const nextCycleId = String(nextCycleStartedAt) + "-" + Math.random().toString(36).slice(2);
    setCycleId(nextCycleId);
    setCycleStartedAt(nextCycleStartedAt);
    setCycleStatus("ACTIVE");
    setActualExitPrice("");
    setManualExecuted({});
    setBuyPriceOverrides({});
    if (activeStrategyId) {
      setSavedStrategies((current) => current.map((strategy) => strategy.id === activeStrategyId
        ? { ...strategy, settings: { ...strategy.settings, cycleId: nextCycleId, cycleStartedAt: nextCycleStartedAt, cycleStatus: "ACTIVE", actualExitPrice: "", manualExecuted: {}, buyPriceOverrides: {} } }
        : strategy
      ));
    }
  };

  const runBacktest = () => {
    if (!simulation.valid) {
      setBacktestResult({ valid: false, error: "Create a valid DCA plan before running a backtest.", candlesUsed: 0, triggeredBuys: 0, exitPrice: null, exitTime: null, finalPrice: null, totalFees: 0, maxDrawdown: null, profit: null });
      return;
    }
    const from = backtestFrom ? new Date(backtestFrom + "T00:00:00").getTime() : -Infinity;
    const to = backtestTo ? new Date(backtestTo + "T23:59:59.999").getTime() : Infinity;
    setBacktestResult(backtestDca(priceActionCandles.filter((candle) => candle.openTime >= from && candle.openTime <= to), simulation.steps, Number(takeProfitPercent), Number(backtestFeePercent), Number(backtestSlippagePercent)));
  };

  const selectedSavedStrategy = savedStrategies.find((strategy) => strategy.id === activeStrategyId);
  const simulation = useMemo(
    () => simulateDca({
      amountPerBuy: Number(amountPerBuy),
      idealPrice: Number(idealPrice),
      takeProfitPercent: Number(takeProfitPercent),
      buyBackPercent: Number(buyBackPercent),
      buyBackPrice: Number(buyBackPrice),
      buyBackAtrValue: priceActionSuggestion?.atr14 || 0,
      buyBackAtrMultiplier: Number(buyBackAtrMultiplier),
      buyCount: Number(buyCount),
      buyBackMode,
      maxTotalInvestment: Number(maxTotalInvestment),
      priceOverrides: Object.fromEntries(Object.entries(buyPriceOverrides).map(([level, value]) => [level, Number(value)])),
    }),
    [amountPerBuy, buyBackMode, buyBackPercent, buyBackPrice, buyBackAtrMultiplier, buyCount, buyPriceOverrides, idealPrice, maxTotalInvestment, priceActionSuggestion?.atr14, takeProfitPercent]
  );
  const planErrors = useMemo(
    () => validateDcaPlan({
      simulationValid: simulation.valid,
      symbol: selectedSymbol,
      thesis,
      idealPrice: Number(idealPrice),
      invalidationPrice: Number(invalidationPrice),
      maxTotalInvestment: Number(maxTotalInvestment),
      maxAllocationPercent: Number(maxAllocationPercent),
      totalInvested: simulation.totalInvested,
      reviewDate,
      riskAcknowledged,
      accountValue,
      buyingPower,
    }),
    [accountValue, buyingPower, idealPrice, invalidationPrice, maxAllocationPercent, maxTotalInvestment, reviewDate, riskAcknowledged, selectedSymbol, simulation.totalInvested, simulation.valid, thesis]
  );
  const planReady = planErrors.length === 0;
  const currentPrice = selectedMarket && selectedMarket.price > 0 ? selectedMarket.price : priceActionSuggestion?.lastPrice || null;
  const invalidationReached = currentPrice !== null && Number(invalidationPrice) > 0 && currentPrice <= Number(invalidationPrice);
  const targetReached = currentPrice !== null && simulation.valid && currentPrice >= simulation.targetPrice;
const disciplineReport = useMemo(() => calculateDisciplineReport({ planReady, totalInvested: simulation.totalInvested, maxBudget: Number(maxTotalInvestment), invalidationReached: currentPrice !== null && Number(invalidationPrice) > 0 && currentPrice <= Number(invalidationPrice), cycleStatus, targetReached: currentPrice !== null && simulation.valid && currentPrice >= simulation.targetPrice, actualExitPrice: Number(actualExitPrice), manualOverrideCount: Object.keys(buyPriceOverrides).length }), [actualExitPrice, buyPriceOverrides, cycleStatus, invalidationPrice, maxTotalInvestment, planReady, simulation.targetPrice, simulation.totalInvested, simulation.valid, currentPrice]);
  const cycleCanAcceptBuys = cycleStatus === "ACTIVE" && !invalidationReached && planReady;
  const worstCaseLoss = simulation.valid && Number(invalidationPrice) > 0 ? Math.min(0, simulation.totalQuantity * Number(invalidationPrice) - simulation.totalInvested) : null;
  const invalidationDistance = currentPrice !== null && Number(invalidationPrice) > 0 ? (currentPrice - Number(invalidationPrice)) / currentPrice * 100 : null;
  const currentPriceTone = currentPrice === null || !simulation.valid
    ? "text-slate-300"
    : currentPrice < simulation.averageCost
      ? "text-rose-300"
      : currentPrice > simulation.averageCost
        ? "text-emerald-300"
        : "text-amber-300";
  const currentPriceLabel = currentPrice === null || !simulation.valid
    ? "Current market price unavailable"
    : currentPrice < simulation.averageCost
      ? "Below average cost · DCA watch"
      : currentPrice > simulation.averageCost
        ? "Above average cost · in profit"
        : "At average cost";
  const executionMatches = useMemo(() => {
    const usedTradeIds = new Set<string>();
    return new Map(simulation.steps.map((step) => {
      const match = findDcaStepTradeMatch(step, selectedSymbol, trades, usedTradeIds, cycleStartedAt);
      if (match) match.trades.forEach((trade) => usedTradeIds.add(trade.id));
      return [step.level, match] as const;
    }));
  }, [cycleStartedAt, selectedSymbol, simulation.steps, trades]);
  const runningPnlByStep = useMemo(() => {
    const values = new Map<number, number | null>();
    simulation.steps.forEach((step) => {
      const historyMatch = executionMatches.get(step.level) || null;
      const historyTrade = historyMatch?.trade || null;
      const matchedPosition = historyMatch
        ? { price: String(historyMatch.averagePrice), quantity: String(historyMatch.matchedQuantity), quoteQuantity: String(historyMatch.matchedQuoteQuantity) }
        : historyTrade;
      const manualKey = selectedSymbol + ":buy-" + step.level;
      const executed = Boolean(historyTrade) || Boolean(manualExecuted[manualKey]);
      values.set(step.level, calculateDcaRunningPnl(step, currentPrice, matchedPosition, executed));
    });
    return values;
  }, [currentPrice, executionMatches, manualExecuted, selectedSymbol, simulation.steps]);
  const runningPnlValues = Array.from(runningPnlByStep.values()).filter((value): value is number => value !== null);
  const totalRunningPnl = runningPnlValues.length ? runningPnlValues.reduce((sum, value) => sum + value, 0) : null;
  const runningPnlText = totalRunningPnl === null ? "No executed buys" : (totalRunningPnl >= 0 ? "+" : "") + formatNumber(totalRunningPnl) + " USDT";
  const runningPnlTone = totalRunningPnl === null ? "text-slate-400" : totalRunningPnl >= 0 ? "text-emerald-300" : "text-rose-300";
  const nextPlannedBuy = simulation.steps.find((step) => {
    const historyTrade = executionMatches.get(step.level)?.trade;
    const manualKey = selectedSymbol + ":buy-" + step.level;
    return !historyTrade && !manualExecuted[manualKey];
  });
  const previewQuantity = nextPlannedBuy ? nextPlannedBuy.investment / nextPlannedBuy.price : null;
  const previewFee = nextPlannedBuy ? nextPlannedBuy.investment * Number(backtestFeePercent || 0) / 100 : null;


  return (
    <div id="crypto-dca" className="scroll-mt-24 overflow-hidden rounded-xl border border-cyan-400/30 bg-slate-800/50">
      <div className="border-b border-slate-700 bg-slate-800/60 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-white">DCA strategy simulator</h3>
            <p className="mt-1 text-xs text-slate-400">Plan buy-back levels, edit any price to match your actual fill, and estimate profit at your average-cost take-profit target. Simulation only; live trading, fees, and slippage are not executed.</p>
            <p className="mt-1 text-[11px] text-slate-500">Cycle {cycleStatus.toLowerCase()} · history detection starts {new Date(cycleStartedAt).toLocaleString()}.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {["ACTIVE", "PAUSED", "INVALIDATED", "TARGET_REACHED"].includes(cycleStatus) && <button type="button" onClick={closeCurrentCycle} disabled={cycleStatus === "TARGET_REACHED" && !(Number(actualExitPrice) > 0)} className="rounded-md border border-rose-400/50 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-400/10 disabled:cursor-not-allowed disabled:opacity-40">Close cycle</button>}
            <button type="button" onClick={handleStartNewCycle} className="rounded-md border border-amber-400/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/10">Start new cycle</button>
          </div>
        </div>
      </div>
      {cycleRecords.length > 0 && <div className="border-b border-slate-700 bg-slate-900/20 px-5 py-3">
        <p className="text-xs font-semibold text-slate-300">Cycle history</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {cycleRecords.slice(0, 6).map((cycle) => <span key={cycle.id} className="rounded-md border border-slate-700 px-2 py-1 text-[11px] text-slate-400">{cycle.symbol} · {cycle.status} · {new Date(cycle.startedAt).toLocaleDateString()} · {cycle.executedLevels.length} buy(s)</span>)}
        </div>
      </div>}
      <div className="grid gap-3 border-b border-slate-700 bg-slate-900/30 p-5 md:grid-cols-[1fr_1.5fr_auto_auto]">
        <label className="text-xs text-slate-300" htmlFor="dca-strategy-name">Strategy name
          <input id="dca-strategy-name" type="text" value={strategyName} onChange={(event) => setStrategyName(event.target.value)} placeholder="My XRP DCA plan" className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-600" />
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-saved-strategy">Saved strategies
          <select id="dca-saved-strategy" value={activeStrategyId} onChange={(event) => setActiveStrategyId(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white">
            <option value="">Select a saved strategy</option>
            {savedStrategies.map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => selectedSavedStrategy && loadStrategy(selectedSavedStrategy)} disabled={!selectedSavedStrategy} className="self-end rounded-md border border-cyan-400/50 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40">Load & edit</button>
        <button type="button" onClick={handleNewStrategy} className="self-end rounded-md border border-slate-600 px-3 py-2 text-xs text-slate-300 hover:border-slate-400 hover:text-white">New</button>
        <button type="button" onClick={handleSave} disabled={!planReady} className="self-end rounded-md bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40">{activeStrategyId ? "Update strategy" : "Save strategy"}</button>
        <button type="button" onClick={() => { if (!activeStrategyId) return; setSavedStrategies((current) => current.filter((strategy) => strategy.id !== activeStrategyId)); setActiveStrategyId(""); setStrategyName(""); }} disabled={!activeStrategyId} className="self-end rounded-md border border-rose-400/40 px-3 py-2 text-xs text-rose-200 disabled:cursor-not-allowed disabled:opacity-40">Delete</button>
      </div>      <div className="border-b border-slate-700 bg-slate-900/20 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-white">Discipline plan</h4>
            <p className="mt-1 text-xs text-slate-500">Complete the plan before activating buys. Historical fills remain immutable.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {cycleStatus === "ACTIVE" && <button type="button" onClick={() => setCycleStatus("PAUSED")} className="rounded-md border border-amber-400/50 px-3 py-2 text-xs text-amber-200">Pause cycle</button>}
            {cycleStatus === "PAUSED" && <button type="button" onClick={() => { if (!invalidationReached && planReady) setCycleStatus("ACTIVE"); }} className="rounded-md border border-emerald-400/50 px-3 py-2 text-xs text-emerald-200">Resume cycle</button>}
            {targetReached && cycleStatus === "ACTIVE" && <button type="button" onClick={() => setCycleStatus("TARGET_REACHED")} className="rounded-md border border-cyan-400/50 px-3 py-2 text-xs text-cyan-200">Mark target reached</button>}{invalidationReached && cycleStatus === "ACTIVE" && <button type="button" onClick={() => setCycleStatus("INVALIDATED")} className="rounded-md border border-rose-400/50 px-3 py-2 text-xs text-rose-200">Mark invalidated</button>}
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="text-xs text-slate-300 md:col-span-2" htmlFor="dca-thesis">Trade thesis
            <textarea id="dca-thesis" value={thesis} onChange={(event) => setThesis(event.target.value)} placeholder="Why this symbol, setup, timeframe, and exit?" rows={2} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-600" />
          </label>
          <label className="text-xs text-slate-300" htmlFor="dca-regime-timeframe">Regime timeframe
            <select id="dca-regime-timeframe" value={regimeTimeframe} onChange={(event) => setRegimeTimeframe(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"><option value="1d">1 day</option><option value="1w">7 days</option></select>
          </label>
          <label className="text-xs text-slate-300" htmlFor="dca-entry-timeframe">Entry timeframe
            <select id="dca-entry-timeframe" value={entryTimeframe} onChange={(event) => setEntryTimeframe(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"><option value="1h">1 hour</option><option value="4h">4 hours</option><option value="1d">1 day</option></select>
          </label>
          <label className="text-xs text-slate-300" htmlFor="dca-invalidation-price">Invalidation price
            <input id="dca-invalidation-price" type="number" min="0" step="any" value={invalidationPrice} onChange={(event) => setInvalidationPrice(event.target.value)} placeholder="Below planned entry" className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
          </label>
          <label className="text-xs text-slate-300" htmlFor="dca-review-date">Review date
            <input id="dca-review-date" type="date" value={reviewDate} onChange={(event) => setReviewDate(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
          </label>
          <label className="text-xs text-slate-300" htmlFor="dca-allocation-limit">Maximum symbol allocation (%)
            <input id="dca-allocation-limit" type="number" min="0.1" max="100" step="0.1" value={maxAllocationPercent} onChange={(event) => setMaxAllocationPercent(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
            <span className="mt-1 block text-[11px] text-slate-500">{accountValue ? "Account value: " + formatNumber(accountValue) + " USDT" : "Account value unavailable"}</span>
          </label>
          <label className="flex items-start gap-2 text-xs text-slate-300 md:col-span-2">
            <input type="checkbox" checked={riskAcknowledged} onChange={(event) => setRiskAcknowledged(event.target.checked)} className="mt-0.5 h-4 w-4 accent-cyan-400" />
            <span>I acknowledge the fixed budget, invalidation price, and maximum-loss rules.</span>
          </label>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-md border border-slate-700 bg-slate-900/30 p-3"><p className="text-[11px] text-slate-500">Buying-power reserve after plan</p><p className="mt-1 text-sm font-semibold text-white">{buyingPower !== undefined && Number.isFinite(buyingPower) ? formatNumber(buyingPower - simulation.totalInvested) + " USDT" : "Unavailable"}</p></div><div className="rounded-md border border-slate-700 bg-slate-900/30 p-3"><p className="text-[11px] text-slate-500">Worst-case at invalidation</p><p className="mt-1 text-sm font-semibold text-rose-200">{worstCaseLoss === null ? "Unavailable" : formatNumber(worstCaseLoss) + " USDT"}</p></div><div className="rounded-md border border-slate-700 bg-slate-900/30 p-3"><p className="text-[11px] text-slate-500">Distance to invalidation</p><p className="mt-1 text-sm font-semibold text-white">{invalidationDistance === null ? "Unavailable" : formatNumber(invalidationDistance, 2) + "%"}</p></div></div>
        {invalidationReached && <p className="mt-3 text-xs text-rose-200" role="alert">Invalidation reached. New DCA buys are paused until a new cycle is created.</p>}
        {cycleStatus === "TARGET_REACHED" && <><p className="mt-3 text-xs text-cyan-200" role="status">Target reached. Record the actual exit before closing this cycle.</p><label className="mt-3 block max-w-xs text-xs text-slate-300" htmlFor="dca-actual-exit-price">Actual exit price (USDT)<input id="dca-actual-exit-price" type="number" min="0" step="any" value={actualExitPrice} onChange={(event) => setActualExitPrice(event.target.value)} placeholder="Price you actually closed at" className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" /></label></>}
        {!!planErrors.length && <div className="mt-3 rounded-md border border-amber-400/20 bg-amber-400/10 p-3 text-xs text-amber-200"><p className="font-semibold">Plan checklist incomplete</p><ul className="mt-1 list-disc space-y-1 pl-4">{planErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
        <div className="mt-4 rounded-md border border-slate-700 bg-slate-900/30 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-slate-300">Discipline score</p><p className={"text-lg font-bold " + (disciplineReport.score >= 80 ? "text-emerald-300" : disciplineReport.score >= 60 ? "text-amber-300" : "text-rose-300")}>{disciplineReport.score}/100</p></div><div className="mt-2 grid gap-2 sm:grid-cols-2">{disciplineReport.checks.map((check) => <div key={check.label} className="text-[11px]"><span className={check.state === "PASS" ? "text-emerald-300" : check.state === "WARN" ? "text-amber-300" : "text-rose-300"}>{check.state}</span><span className="ml-2 text-slate-300">{check.label}</span><p className="mt-0.5 text-slate-500">{check.detail}</p></div>)}</div></div>
      </div>
      {nextPlannedBuy && <div className="border-b border-slate-700 bg-cyan-400/5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h4 className="text-sm font-semibold text-cyan-100">Read-only order preview</h4><p className="mt-1 text-xs text-slate-400">Analysis only. This preview cannot submit an order.</p></div>
          <span className="rounded-full border border-cyan-400/40 px-2 py-1 text-[11px] text-cyan-200">{cycleCanAcceptBuys && currentPrice !== null && currentPrice <= nextPlannedBuy.price ? "Level reached" : "Waiting for price"}</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div><p className="text-xs text-slate-400">Pair / side</p><p className="mt-1 text-sm font-semibold text-white">{selectedSymbol} · BUY</p></div>
          <div><p className="text-xs text-slate-400">Planned price</p><p className="mt-1 text-sm font-semibold text-cyan-200">{formatNumber(nextPlannedBuy.price, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Quantity</p><p className="mt-1 text-sm font-semibold text-white">{formatNumber(previewQuantity || 0, 8)}</p></div>
          <div><p className="text-xs text-slate-400">Notional</p><p className="mt-1 text-sm font-semibold text-white">{formatNumber(nextPlannedBuy.investment)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Estimated fee</p><p className="mt-1 text-sm font-semibold text-white">{formatNumber(previewFee || 0)} USDT</p></div>
        </div>
      </div>}
      <div className="grid gap-4 p-5 md:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-slate-300" htmlFor="dca-symbol">Symbol (type any pair)
          <input id="dca-symbol" list="dca-symbol-options" value={selectedSymbol} onChange={(event) => { const nextSymbol = event.target.value.toUpperCase(); setSelectedSymbol(nextSymbol); setBuyPriceOverrides({}); const nextMarket = markets.find((market) => market.symbol === nextSymbol); if (nextMarket && nextMarket.price > 0) setIdealPrice(String(nextMarket.price)); }} placeholder="BTCUSDT" className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-600" />
          <datalist id="dca-symbol-options">{markets.map((market) => <option key={market.symbol} value={market.symbol} />)}</datalist>
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-amount">Amount per buy (USDT)
          <input id="dca-amount" type="number" min="0" step="0.01" value={amountPerBuy} onChange={(event) => setAmountPerBuy(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-ideal-price">Opening / ideal buy price
          <input id="dca-ideal-price" type="number" min="0" step="any" value={idealPrice} onChange={(event) => setIdealPrice(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-take-profit">Take-profit target (%)
          <input id="dca-take-profit" type="number" min="0" step="0.1" value={takeProfitPercent} onChange={(event) => setTakeProfitPercent(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-buy-mode">Buy-back method
          <select id="dca-buy-mode" value={buyBackMode} onChange={(event) => setBuyBackMode(event.target.value as DcaBuyBackMode)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white">
            <option value="percent">Every percentage drop</option>
            <option value="price">Set first buy-back price</option><option value="atr">ATR spacing</option>
          </select>
        </label>
        {buyBackMode === "atr" && <label className="text-xs text-slate-300" htmlFor="dca-atr-multiplier">ATR multiplier<input id="dca-atr-multiplier" type="number" min="0.1" step="0.1" value={buyBackAtrMultiplier} onChange={(event) => setBuyBackAtrMultiplier(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" /><span className="mt-1 block text-[11px] text-slate-500">{priceActionSuggestion?.atr14 ? "ATR: " + formatNumber(priceActionSuggestion.atr14, 8) + " USDT" : "ATR unavailable for this symbol/timeframe"}</span></label>}
        {buyBackMode === "price" && <label className="text-xs text-slate-300" htmlFor="dca-buy-price">First buy-back price
          <input id="dca-buy-price" type="number" min="0" step="any" value={buyBackPrice} onChange={(event) => setBuyBackPrice(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>}
        <label className="text-xs text-slate-300" htmlFor="dca-buy-percent">Buy-back drop (%)
          <input id="dca-buy-percent" type="number" min="0" max="99.99" step="0.1" value={buyBackPercent} onChange={(event) => setBuyBackPercent(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-max-investment">Maximum total investment (USDT)
          <input id="dca-max-investment" type="number" min="0" step="0.01" value={maxTotalInvestment} onChange={(event) => setMaxTotalInvestment(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
          <span className="mt-1 block text-[11px] text-slate-500">0 means no cap.</span>
        </label>
        <label className="text-xs text-slate-300" htmlFor="dca-buy-count">Number of buys
          <input id="dca-buy-count" type="number" min="1" max="50" step="1" value={buyCount} onChange={(event) => setBuyCount(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white" />
          <span className="mt-1 block text-[11px] text-slate-500">Includes the initial buy.</span>
        </label>
      </div>
      <div className="border-t border-slate-700 bg-slate-900/20 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-white">Price-action entry suggestion</h4>
            <p className="mt-1 text-xs text-slate-500">Heuristic from the latest 20 {priceActionLabel} candles: support is the lowest low and resistance is the highest high.</p>
          </div>
          {priceActionSuggestion && <button type="button" onClick={() => setIdealPrice(String(priceActionSuggestion.suggestedEntry))} className="rounded-md border border-cyan-400/50 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/10">Use suggested price</button>}
        </div>
        {priceActionLoading && <p className="mt-3 text-xs text-slate-400" role="status">Loading {priceActionLabel} candle data for {selectedSymbol}...</p>}
        {!priceActionLoading && priceActionError && <p className="mt-3 text-xs text-amber-200" role="status">{priceActionError} You can still enter the opening price manually.</p>}
        {!priceActionLoading && priceActionSuggestion && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-xs text-slate-400">Suggested opening</p><p className="mt-1 text-lg font-bold text-cyan-300">{formatNumber(priceActionSuggestion.suggestedEntry, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Support</p><p className="mt-1 text-lg font-bold text-white">{formatNumber(priceActionSuggestion.support, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Resistance</p><p className="mt-1 text-lg font-bold text-white">{formatNumber(priceActionSuggestion.resistance, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Trend / current</p><p className="mt-1 text-lg font-bold text-white">{priceActionSuggestion.trend} · {formatNumber(priceActionSuggestion.lastPrice, 8)} USDT</p></div>
        </div>}
      </div>
      <div className="border-t border-slate-700 bg-slate-900/20 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h4 className="text-sm font-semibold text-white">Historical DCA backtest</h4><p className="mt-1 text-xs text-slate-500">Runs the current plan against the loaded {priceActionLabel} candles. Results are historical analysis, not a guarantee.</p></div>
          <button type="button" onClick={runBacktest} className="rounded-md border border-cyan-400/50 px-3 py-2 text-xs font-semibold text-cyan-200">Run backtest</button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-slate-400">From<input type="date" value={backtestFrom} onChange={(event) => setBacktestFrom(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" /></label>
          <label className="text-xs text-slate-400">To<input type="date" value={backtestTo} onChange={(event) => setBacktestTo(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" /></label>
          <label className="text-xs text-slate-400">Fee (%)<input type="number" min="0" step="0.01" value={backtestFeePercent} onChange={(event) => setBacktestFeePercent(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" /></label>
          <label className="text-xs text-slate-400">Slippage (%)<input type="number" min="0" step="0.01" value={backtestSlippagePercent} onChange={(event) => setBacktestSlippagePercent(event.target.value)} className="mt-1 w-full rounded-md border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-white" /></label>
        </div>
        {backtestResult && <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
          <div><p className="text-xs text-slate-400">Candles used</p><p className="mt-1 text-sm font-semibold text-white">{backtestResult.valid ? backtestResult.candlesUsed : "Unavailable"}</p></div>
          <div><p className="text-xs text-slate-400">Triggered buys</p><p className="mt-1 text-sm font-semibold text-white">{backtestResult.valid ? backtestResult.triggeredBuys : "Unavailable"}</p></div>
          <div><p className="text-xs text-slate-400">Fees</p><p className="mt-1 text-sm font-semibold text-white">{backtestResult.valid ? formatNumber(backtestResult.totalFees) + " USDT" : "Unavailable"}</p></div>
          <div><p className="text-xs text-slate-400">Max drawdown</p><p className="mt-1 text-sm font-semibold text-rose-200">{backtestResult.valid && backtestResult.maxDrawdown !== null ? formatNumber(backtestResult.maxDrawdown) + " USDT" : "Unavailable"}</p></div>
          <div><p className="text-xs text-slate-400">Historical P/L</p><p className={"mt-1 text-sm font-semibold " + (backtestResult.profit !== null && backtestResult.profit >= 0 ? "text-emerald-300" : "text-rose-300")}>{backtestResult.valid && backtestResult.profit !== null ? (backtestResult.profit >= 0 ? "+" : "") + formatNumber(backtestResult.profit) + " USDT" : "Unavailable"}</p></div><div><p className="text-xs text-slate-400">Buy & hold P/L</p><p className={"mt-1 text-sm font-semibold " + (backtestResult.buyAndHoldProfit !== null && (backtestResult.buyAndHoldProfit || 0) >= 0 ? "text-emerald-300" : "text-rose-300")}>{backtestResult.valid && backtestResult.buyAndHoldProfit !== null ? ((backtestResult.buyAndHoldProfit || 0) >= 0 ? "+" : "") + formatNumber(backtestResult.buyAndHoldProfit || 0) + " USDT" : "Unavailable"}</p></div><div><p className="text-xs text-slate-400">DCA advantage</p><p className={"mt-1 text-sm font-semibold " + (backtestResult.profitVsBuyAndHold !== null && (backtestResult.profitVsBuyAndHold || 0) >= 0 ? "text-emerald-300" : "text-rose-300")}>{backtestResult.valid && backtestResult.profitVsBuyAndHold !== null ? ((backtestResult.profitVsBuyAndHold || 0) >= 0 ? "+" : "") + formatNumber(backtestResult.profitVsBuyAndHold || 0) + " USDT" : "Unavailable"}</p></div><div><p className="text-xs text-slate-400">Exit state</p><p className="mt-1 text-sm font-semibold text-white">{backtestResult.valid ? (backtestResult.exitReason === "TARGET_REACHED" ? "Target reached" : "End of range") : "Unavailable"}</p></div>
        </div>}
        {backtestResult?.error && <p className="mt-3 text-xs text-amber-200" role="status">{backtestResult.error}</p>}
      </div>
      {buyBackMode === "price" && <p className="px-5 pb-4 text-xs text-slate-500">The first buy-back uses the manual price. Additional levels use the buy-back percentage.</p>}{buyBackMode === "atr" && <p className="px-5 pb-4 text-xs text-slate-500">Each buy-back is spaced by the selected ATR multiplied by your multiplier. ATR is analysis context, not a guaranteed support level.</p>}
      {priceActionSuggestion?.trend === "BEARISH" && Number(buyCount) > 1 && <p className="border-t border-amber-400/20 bg-amber-400/10 px-5 py-3 text-xs text-amber-200">Bearish trend detected on the selected {priceActionLabel} timeframe. Review or pause additional buy levels; this is an analysis warning, not a trading signal.</p>}
      {!simulation.valid && <p role="alert" className="border-t border-rose-400/20 bg-rose-400/10 px-5 py-3 text-sm text-rose-200">{simulation.error}</p>}
      {simulation.valid && <>
        <div className="grid gap-3 border-t border-slate-700 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7">
          <div><p className="text-xs text-slate-400">Planned investment</p><p className="mt-1 text-lg font-bold text-white">{formatNumber(simulation.totalInvested)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Total quantity</p><p className="mt-1 text-lg font-bold text-white">{formatNumber(simulation.totalQuantity, 8)}</p></div>
          <div><p className="text-xs text-slate-400">Current price</p><p className={"mt-1 text-lg font-bold " + currentPriceTone}>{currentPrice !== null ? formatNumber(currentPrice, 8) + " USDT" : "Unavailable"}</p><p className="text-xs text-slate-500">{currentPriceLabel}</p></div>
          <div><p className="text-xs text-slate-400">Final average cost</p><p className="mt-1 text-lg font-bold text-white">{formatNumber(simulation.averageCost, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Current running P/L</p><p className={"mt-1 text-lg font-bold " + runningPnlTone}>{runningPnlText}</p><p className="text-xs text-slate-500">checked buys · before fees</p></div>
          <div><p className="text-xs text-slate-400">Target exit price</p><p className="mt-1 text-lg font-bold text-cyan-300">{formatNumber(simulation.targetPrice, 8)} USDT</p></div>
          <div><p className="text-xs text-slate-400">Estimated profit</p><p className="mt-1 text-lg font-bold text-emerald-300">+{formatNumber(simulation.estimatedProfit)} USDT</p><p className="text-xs text-slate-500">{formatNumber(simulation.returnPercent, 2)}% before fees</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-700 px-5 py-3 text-xs text-slate-400">
          <span className="font-semibold text-slate-300">Color guide</span>
          <span><span className="text-rose-300">●</span> Current price below average cost</span>
          <span><span className="text-emerald-300">●</span> Current price above average cost</span>
          <span><span className="text-amber-300">●</span> Planned buy level reached</span>
        </div>        <div className="overflow-x-auto border-t border-slate-700">
          <table className="min-w-full text-left text-xs">
            <thead className="bg-slate-900/50 uppercase text-slate-400"><tr><th className="px-5 py-3">Buy</th><th className="px-5 py-3">Actual buy price</th><th className="px-5 py-3">Price status</th><th className="px-5 py-3">Investment</th><th className="px-5 py-3">Quantity</th><th className="px-5 py-3">Average cost</th><th className="px-5 py-3">Target exit</th><th className="px-5 py-3">Est. profit</th><th className="px-5 py-3">Running P/L</th><th className="px-5 py-3">Execution</th></tr></thead>
            <tbody className="divide-y divide-slate-800">
              {simulation.steps.map((step) => {
                const historyMatch = executionMatches.get(step.level) || null;
                const historyTrade = historyMatch?.trade || null;
                const manualKey = selectedSymbol + ":buy-" + step.level;
                const manuallyExecuted = Boolean(manualExecuted[manualKey]);
                const isExecuted = Boolean(historyTrade) || manuallyExecuted;
                const averageTone = currentPrice === null ? "text-slate-300" : currentPrice < step.averageCost ? "text-rose-300" : currentPrice > step.averageCost ? "text-emerald-300" : "text-amber-300";
                const levelStatus = currentPrice === null
                  ? { label: "Current price unavailable", tone: "text-slate-400" }
                  : currentPrice <= step.price
                    ? { label: "Buy level reached", tone: "text-amber-300" }
                    : { label: "Waiting for dip", tone: "text-slate-400" };
                return (
                  <tr key={step.level} className="text-slate-200">
                    <td className="px-5 py-3 font-semibold">#{step.level}</td>
                                        <td className="px-5 py-3">
                      <input aria-label={"Actual buy price for buy " + step.level} type="number" min="0" step="any" value={buyPriceOverrides[String(step.level)] ?? String(step.price)} onChange={(event) => setBuyPriceOverrides((current) => ({ ...current, [String(step.level)]: event.target.value }))} disabled={Boolean(historyTrade) || !cycleCanAcceptBuys} className="w-32 rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white disabled:cursor-not-allowed disabled:opacity-60" />
                      <span className="mt-1 block text-[11px] text-slate-500">{buyPriceOverrides[String(step.level)] !== undefined ? "Updated manually" : "Calculated level"}</span>
                      {!historyTrade && buyPriceOverrides[String(step.level)] !== undefined && <button type="button" onClick={() => setBuyPriceOverrides((current) => { const next = { ...current }; delete next[String(step.level)]; return next; })} className="mt-1 text-[11px] text-cyan-300 hover:text-cyan-200">Use calculated</button>}
                    </td>
                    <td className="px-5 py-3"><span className={"font-semibold " + levelStatus.tone}>{levelStatus.label}</span></td>
                    <td className="px-5 py-3">{formatNumber(step.investment)} USDT</td>
                    <td className="px-5 py-3">{formatNumber(step.quantity, 8)}</td>
                    <td className={"px-5 py-3 font-semibold " + averageTone}>{formatNumber(step.averageCost, 8)} USDT</td>
                    <td className="px-5 py-3 text-cyan-300">{formatNumber(step.targetPrice, 8)} USDT</td>
                    <td className="px-5 py-3 text-emerald-300">+{formatNumber(step.estimatedProfit)} USDT</td>
                    <td className={"px-5 py-3 font-semibold " + (runningPnlByStep.get(step.level) === null ? "text-slate-500" : (runningPnlByStep.get(step.level) || 0) >= 0 ? "text-emerald-300" : "text-rose-300")}>{isExecuted ? (runningPnlByStep.get(step.level) === null ? "Unavailable" : ((runningPnlByStep.get(step.level) || 0) >= 0 ? "+" : "") + formatNumber(runningPnlByStep.get(step.level) || 0) + " USDT") : "—"}</td>
                    <td className="px-5 py-3">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" aria-label={"Mark buy " + step.level + " as executed"} checked={isExecuted} disabled={Boolean(historyTrade) || !cycleCanAcceptBuys} onChange={(event) => setManualExecuted((current) => ({ ...current, [manualKey]: event.target.checked }))} className="h-4 w-4 accent-cyan-400 disabled:opacity-70" />
                        <span className={"font-semibold " + (historyTrade || manuallyExecuted ? "text-emerald-300" : "text-slate-400")}>{historyTrade ? "Detected in history" : manuallyExecuted ? "Marked manually" : "Not executed"}</span>
                      </label>
                      {historyTrade && <span className="mt-1 block text-[11px] text-slate-500">{historyMatch?.confidence} match · {historyMatch && historyMatch.trades.length > 1 ? "trades " + historyMatch.trades.map((trade) => trade.id).join(", ") : "trade " + historyTrade.id} · order {historyTrade.orderId} · {new Date(historyTrade.time).toLocaleString()}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
};

export default DcaSimulator;