/**
 * Types, constants and pure helpers for TradingAssistant.
 * Extracted verbatim from TradingAssistant.tsx; keep runtime behaviour identical.
 */

export interface PriceData {
  symbol: string;
  current: number;
  high: number;
  low: number;
  change: number;
  changePercent: number;
  rsi: number;
  macd: { line: number; signal: number; histogram: number };
  supportLevel: number;
  resistanceLevel: number;
  swingLow: number;
  swingHigh: number;
  atr: number;
  movingAverage50: number;
  movingAverage200: number;
  movingAverage200Prev?: number;
  movingAverage200Slope?: number;
  movingAverage200SlopeAtrRatio?: number;
  lastOpen: number;
  lastHigh: number;
  lastLow: number;
  lastClose: number;
  prevOpen: number;
  prevHigh: number;
  prevLow: number;
  prevClose: number;
  lastCandleTime: number;
}

export interface TradeSignal {
  symbol: string;
  signal: "BUY" | "SELL" | "HOLD";
  strength: "STRONG" | "MODERATE" | "WEAK";
  entryPoints: {
    primary: number;
    alternative: number;
  };
  stopLoss: number;
  takeProfit: number;
  risk: number;
  reward: number;
  confidence: number;
  winRate: number;
  noiseScore: number;
  noiseState: "LOW" | "MEDIUM" | "HIGH";
  isCrypto: boolean;
}

export type ChartTimeframe = "M1" | "M5" | "M15" | "M30" | "H1" | "H4" | "D1" | "W1" | "MN";
export type OrderAction = "PLACE" | "CLOSE" | "MODIFY";
export type AutoEntryMode = "MARKET" | "LIMIT_SR";
export type AutoEntryTiming = "M15" | "M5" | "M1";
export type AutoStrategyMode = "CLASSIC_STACK" | "SCALP_M15";
export type AutoReentryMode = "OFF" | "BALANCED" | "STRICT";
export type AutoRuntimeMode = "BROWSER" | "HEADLESS";
export type AutoSideFilter = "BOTH" | "BUY_ONLY" | "SELL_ONLY";
export type ManagedSymbol = "GOLD" | "ETHUSD";
export type AutoTradeLogLevel = "INFO" | "WARN" | "ERROR";
export type WatchlistBoardAssetType = "CRYPTO" | "FOREX" | "METAL" | "INDEX";
export type WatchlistBoardTypeFilter = "ALL" | WatchlistBoardAssetType;
export type BotExecutionStage =
  | "PREPARE_SENT"
  | "PREPARE_OK"
  | "PREPARE_FAIL"
  | "DUPLICATE_BLOCKED"
  | "CONFIRM_SENT"
  | "EXECUTION_OK"
  | "EXECUTION_FAIL";

export interface AutoTradeLogEntry {
  ts: number;
  level: AutoTradeLogLevel;
  message: string;
}

export interface BotExecutionAuditLogEntry {
  ts: number;
  symbol: string;
  stage: BotExecutionStage;
  details: string;
}

export interface HeadlessRuntimeStatus {
  autoEnabled: boolean;
  protectEnabled: boolean;
  protectOvernightEnabled: boolean;
  overnightLossStopActive: boolean;
  overnightConsecutiveLosses: number;
  overnightMaxConsecutiveLosses: number;
  overnightLossStopReason: string;
  overnightLossStopAtMs: number;
  autoBusy: boolean;
  protectBusy: boolean;
  commandBusy: boolean;
  autoRunning: boolean;
  protectRunning: boolean;
  autoStatus: string;
  protectStatus: string;
  lastAutoRunAtMs: number;
  lastAutoCompletedAtMs: number;
  lastProtectRunAtMs: number;
  lastProtectCompletedAtMs: number;
  logs: AutoTradeLogEntry[];
  auditLogs: BotExecutionAuditLogEntry[];
}

export interface OpenPosition {
  ticket: number;
  symbol: string;
  type: string;
  lots: number;
  openPrice: number;
  sl: number;
  tp: number;
  openTime: number;
}

export interface OpenPositionProjection {
  atSl: number;
  atTp: number;
}

export interface SettingsBundle {
  version: number;
  exportedAt: string;
  app: string;
  localSettings: Record<string, string | null>;
  headlessConfig: Record<string, unknown> | null;
}

export interface PolicyCheckItem {
  rule: string;
  ok: boolean;
  detail: string;
}

export interface PanelPolicyDiagnostics {
  symbol: string;
  timeframe: ChartTimeframe;
  pass: boolean | null;
  message: string;
  checks: PolicyCheckItem[];
  checkedAtMs?: number;
  orderPlan?: string;
  actualOpenCount?: number;
  reservedOpenCount?: number;
  maxOpenTradesApplied?: number;
}

export interface PanelAutoEligibility {
  symbol: string;
  timeframe: ChartTimeframe;
  eligible: boolean;
  reason: string;
  intendedSide?: "BUY" | "SELL";
  scalpBias?: "BUY" | "SELL";
  lots?: number;
  rawRiskLot?: number;
  actualRiskLot?: number;
  note?: string;
}

export interface WatchlistBoardEntry {
  symbol: string;
  timeframe: ChartTimeframe;
  priceData: PriceData | null;
  tradeSignal: TradeSignal | null;
  updatedAtMs: number;
}

export interface PanelStrategyIndicators {
  strategyMode: AutoStrategyMode;
  trendTimeframe: ChartTimeframe;
  trendData: PriceData | null;
  trendBias: "BUY" | "SELL" | "HOLD" | null;
  setupTimeframe?: ChartTimeframe;
  setupData?: PriceData | null;
  setupSignal?: TradeSignal | null;
  entryTimeframe: AutoEntryTiming;
  entryData: PriceData | null;
  entrySignal: TradeSignal | null;
  updatedAtMs: number;
}

export interface CandidateEvaluation {
  symbol: string;
  panelTimeframe: ChartTimeframe;
  autoTimeframe: ChartTimeframe;
  eligible: boolean;
  reason: string;
  pass: boolean | null;
  message: string;
  checks: PolicyCheckItem[];
  checkedAtMs: number;
  orderPlan?: string;
  orderPlanData?: AutoOrderPlan;
  resolvedSymbol?: string;
  scalpBias?: "BUY" | "SELL";
  actualOpenCount?: number;
  reservedOpenCount?: number;
  maxOpenTradesApplied?: number;
  lots?: number;
  rawRiskLot?: number;
  actualRiskLot?: number;
  note?: string;
}

export const createPolicyCheck = (rule: string, ok: boolean, detail: string): PolicyCheckItem => ({
  rule,
  ok,
  detail,
});

export const getScalpTrendBias = (
  data: PriceData | null,
  aggressive: boolean
): "BUY" | "SELL" | null => {
  if (!data) return null;
  const trendAtr = Number(data.atr || 0);
  const trendTolerance = aggressive ? Math.max(0, trendAtr * 0.2) : 0;
  const trendDelta = Number(data.current) - Number(data.movingAverage50);
  return trendDelta >= -trendTolerance ? "BUY" : "SELL";
};

export interface Mt4PolicyEvent {
  time: number;
  symbol: string;
  event: string;
  severity: string;
  detail: string;
}

export interface Mt4Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface RiskSettingsPreview {
  symbol: string;
  timeframe: ChartTimeframe;
  side: "BUY" | "SELL";
  entry: number;
  sl: number;
  tp: number;
  lots: number;
  spreadCost: number;
  riskAtSL: number;
  rewardAtTP: number;
  rr: number;
  slPoints: number;
  tpPoints: number;
  slPips: number;
  tpPips: number;
  pipLabel: string;
  targetRisk: number;
  rawLots: number;
  lotStatus: "OK" | "BELOW_MIN" | "CAPPED";
}

export interface MarketNewsItem {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
  summary?: string;
  sentiment?: string;
}

export interface SymbolMarketIntel {
  symbol: string;
  resources: string[];
  news: MarketNewsItem[];
  warnings?: string[];
}

export type BridgeVersionStatus = "checking" | "ok" | "outdated" | "offline";

export interface BridgeVersionCheck {
  status: BridgeVersionStatus;
  message: string;
  version: string;
  capabilities: string[];
  checkedAtMs: number;
}

export interface AutoOrderPlan {
  action: "PLACE" | "PENDING";
  side: "BUY" | "SELL";
  orderType?: "BUY_LIMIT" | "SELL_LIMIT";
  price?: number;
  sl: number;
  tp: number;
  entryForRisk: number;
  label: string;
  fallbackReason?: string;
  tpSource?: "STRUCTURE" | "RR";
  rrAtTp?: number;
}

export interface ManagedSymbolTradeDraft {
  sideFilter: AutoSideFilter;
  minConfidence: string;
  minWinRate: string;
  minRR: string;
  maxSpreadPoints: string;
  cooldownMin: string;
  maxOpenTrades: string;
  requireStrong: boolean;
  enforceSymbolCooldown: boolean;
  enforceDailyLossLimit: boolean;
  enforceHardRiskBlock: boolean;
  entryTimeframe: AutoEntryTiming;
  entryMode: AutoEntryMode;
  botLots: string;
  riskMode: "PCT" | "USD";
  useDynamicLot: boolean;
  riskPct: string;
  riskUsd: string;
  riskGuardMult: string;
  minSlPoints: string;
  atrBufferMult: string;
  minLot: string;
  lotStep: string;
}

export interface AutoOrderPlanResult {
  plan: AutoOrderPlan | null;
  blockedReason?: string;
}

export const TIMEFRAMES: ChartTimeframe[] = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1", "MN"];
export const REQUIRED_BRIDGE_CAPABILITIES = ["market-intel", "ai-complete"] as const;
export const WATCHLIST_BASE_SYMBOLS = [
  "BTCUSD",
  "ETHUSD",
  "SOLUSD",
  "XRPUSD",
  "EURUSD",
  "USDJPY",
  "AUDUSD",
  "GBPUSD",
  "GBPJPY",
  "GBPNZD",
  "EURJPY",
  "AUDJPY",
  "US30CASH",
  "GOLD",
  "SILVER",
] as const;
export const WATCHLIST_ALL_TYPE_ORDER = [
  "EURUSD",
  "AUDJPY",
  "GBPUSD",
  "GBPNZD",
  "AUDUSD",
  "USDJPY",
  "GBPJPY",
  "EURJPY",
  "US30CASH",
  "GOLD",
  "SILVER",
  "BTCUSD",
  "ETHUSD",
  "XRPUSD",
  "SOLUSD",
] as const;
export const WATCHLIST_BOARD_TYPE_OPTIONS: Array<{ value: WatchlistBoardTypeFilter; label: string }> = [
  { value: "ALL", label: "All Types" },
  { value: "FOREX", label: "Forex" },
  { value: "INDEX", label: "Indices" },
  { value: "METAL", label: "Metals" },
  { value: "CRYPTO", label: "Crypto" },
];
export const WATCHLIST_BOARD_BATCH_SIZE = 4;
export const getWatchlistBoardIntervalMs = (timeframe: ChartTimeframe): number => {
  switch (timeframe) {
    case "M1":
    case "M5":
      return 10000;
    case "M15":
      return 15000;
    case "M30":
    case "H1":
      return 20000;
    case "H4":
    case "D1":
      return 30000;
    default:
      return 45000;
  }
};
export interface SymbolExecutionPreset {
  minSlPoints: number;
  spreadMult: number;
  slippageMult: number;
}
export const parseUtcMinutes = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return fallback;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return fallback;
  return hours * 60 + minutes;
};

export const parseBooleanFlag = (value: string | undefined, fallback = false): boolean => {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
};

export const getBridgeHealthUrl = (bridgeBase: string): string => {
  const normalized = String(bridgeBase || "").replace(/\/+$/, "");
  if (!normalized) return "/api/mt4/health";

  // If the provided base already points to a health endpoint, don't append twice.
  if (/\/health$/i.test(normalized)) return normalized;

  // Some users set VITE_MT4_BRIDGE_URL to the MT5 reader path (`/api/mt5`), but
  // the bridge only exposes health under the MT4 namespace or at root.
  if (/\/api\/mt5$/i.test(normalized)) {
    return `${normalized.replace(/\/api\/mt5$/i, "/api/mt4")}/health`;
  }

  return `${normalized}/health`;
};

export const minuteInWindow = (minute: number, start: number, end: number): boolean => {
  if (start === end) return false;
  if (start < end) return minute >= start && minute < end;
  return minute >= start || minute < end;
};

export const formatClockMinute = (minute: number): string => {
  const safe = ((Math.floor(minute) % (24 * 60)) + (24 * 60)) % (24 * 60);
  const hh = Math.floor(safe / 60);
  const mm = safe % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export const getMinuteInTimeZone = (nowMs: number, timeZone: string): number => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(nowMs));
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const minute = Number(parts.find((part) => part.type === "minute")?.value);
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      return hour * 60 + minute;
    }
  } catch {
    // ignore invalid timezone and fall back to UTC
  }
  const fallback = new Date(nowMs);
  return fallback.getUTCHours() * 60 + fallback.getUTCMinutes();
};

export const readResponseJsonSafe = async (response: Response): Promise<any> => {
  try {
    const raw = await response.text();
    if (!raw || !raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const requestBridgeAiCompletion = async (
  bridgeBase: string,
  payload: { prompt: string; system?: string; temperature?: number }
): Promise<{ ok: true; provider: "GEMINI" | "OPENAI"; text: string } | { ok: false; error: string }> => {
  try {
    const response = await fetch(`${bridgeBase}/ai/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await readResponseJsonSafe(response);
    if (!response.ok || !data?.ok) {
      const rawError = String(data?.error || "").trim();
      if (response.status === 404 || rawError.toLowerCase() === "not found") {
        return {
          ok: false,
          error: "Bridge endpoint /api/mt4/ai/complete is not available. Restart mt5_bridge/server.mjs with the latest code.",
        };
      }
      return { ok: false, error: rawError || "Bridge AI request failed" };
    }
    const provider = data?.provider === "OPENAI" ? "OPENAI" : data?.provider === "GEMINI" ? "GEMINI" : null;
    const text = String(data?.text || "").trim();
    if (!provider || !text) {
      return { ok: false, error: "Bridge AI returned an empty response" };
    }
    return { ok: true, provider, text };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Bridge AI request failed" };
  }
};

export const AUTO_TRADE_DEFAULTS = {
  sideFilter: "BOTH" as AutoSideFilter,
  minConfidence: "30",
  minWinRate: "0",
  minRR: "1.0",
  maxSpreadPoints: "80",
  cooldownMin: "60",
  maxOpenTrades: "2",
  requireStrong: false,
  enforceTrendStack: false,
  enforceSymbolCooldown: true,
  enforceDailyLossLimit: true,
  enforceHardRiskBlock: true,
  strategyMode: "SCALP_M15" as AutoStrategyMode,
  scalpAggressive: true,
  biasTimeframe: "H4" as ChartTimeframe,
  setupTimeframe: "H1" as ChartTimeframe,
  entryTimeframe: "M5" as AutoEntryTiming,
  reentryMode: "OFF" as AutoReentryMode,
  timeframeOverride: "PANEL" as ChartTimeframe | "PANEL",
  entryMode: "MARKET" as AutoEntryMode,
  allowMarketFallback: true,
  fallbackMinConfidence: "30",
  fallbackRrBuffer: "0.2",
  botLots: "0.01",
  riskMode: "USD" as "PCT" | "USD",
  useDynamicLot: true,
  riskPct: "1.0",
  riskUsd: "1.00",
  riskGuardMult: "1.10",
  minSlPoints: "30",
  atrBufferMult: "0.25",
  minLot: "0.01",
  lotStep: "0.01",
};
export const HEADLESS_RUNTIME_STATUS_DEFAULT: HeadlessRuntimeStatus = {
  autoEnabled: false,
  protectEnabled: false,
  protectOvernightEnabled: false,
  overnightLossStopActive: false,
  overnightConsecutiveLosses: 0,
  overnightMaxConsecutiveLosses: 3,
  overnightLossStopReason: "",
  overnightLossStopAtMs: 0,
  autoBusy: false,
  protectBusy: false,
  commandBusy: false,
  autoRunning: false,
  protectRunning: false,
  autoStatus: "",
  protectStatus: "",
  lastAutoRunAtMs: 0,
  lastAutoCompletedAtMs: 0,
  lastProtectRunAtMs: 0,
  lastProtectCompletedAtMs: 0,
  logs: [],
  auditLogs: [],
};
export const AUTO_RISK_HARD_BLOCK_MULTIPLIER = 1.1;
export const MANAGED_PROTECT_MAX_RISK_USD = 2;
export const AGGRESSIVE_AUTO_TP_TARGET_USD = 1;
export const HEADLESS_MANAGED_PRESET = [
  {
    symbol: "GOLD",
    timeframe: "M5" as ChartTimeframe,
    commentTag: "gold-overnight-scalp",
    description: "GOLD M5 overnight scalp",
  },
  {
    symbol: "ETHUSD",
    timeframe: "M15" as ChartTimeframe,
    commentTag: "eth-trend-pullback",
    description: "ETHUSD M15 trend pullback",
  },
] as const;
export const MANAGED_SYMBOLS = ["GOLD", "ETHUSD"] as const;
export const HEADLESS_OVERNIGHT_BREAK_EVEN_PROFIT_USD = "0.30";
export const HEADLESS_OVERNIGHT_TARGET_PROFIT_USD = "1.10";
export const HEADLESS_OVERNIGHT_LOSS_USD = "1.20";
export const HEADLESS_BIAS_FLIP_TP_PROGRESS_PCT = "35";
export const HEADLESS_OVERNIGHT_RETRACE_ARM_USD = "0.80";
export const HEADLESS_OVERNIGHT_RETRACE_CLOSE_USD = "0.40";
export const HEADLESS_MA200_FLAT_MAX_ATR_RATIO = 0.09;
export const HEADLESS_HIGH_IMPACT_NEWS_LOOKBACK_MIN = 360;
export const HEADLESS_HIGH_IMPACT_NEWS_KEYWORDS = ["NFP", "CPI", "FOMC"];
export const SETTINGS_BUNDLE_VERSION = 1;
export const SETTINGS_BUNDLE_LOCAL_STORAGE_KEYS = [
  "assistant.autoTrade",
  "assistant.protect",
  "assistant.profile",
  "assistant.learning",
  "assistant.orderForm",
  "assistant.panels",
  "journal.manualTrades.v1",
] as const;
export const sanitizePositiveNumber = (value: unknown, fallback: number, min: number, max: number): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(fallback);
  return String(Math.max(min, Math.min(max, n)));
};
export const sanitizeCooldownMinutes = (value: unknown, fallback = 15): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(fallback);
  return String(Math.max(1, Math.min(1440, Math.round(n))));
};
export const sanitizeMaxOpenTrades = (value: unknown, fallback = 1): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(fallback);
  return String(Math.max(1, Math.min(100, Math.round(n))));
};
export const clampNumber = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const getWatchIntervalMs = (timeframe: ChartTimeframe): number => {
  switch (timeframe) {
    case "M1":
      return 1500;
    case "M5":
      return 2000;
    case "M15":
      return 2500;
    case "M30":
      return 3000;
    case "H1":
      return 3500;
    case "H4":
      return 4000;
    case "D1":
      return 5000;
    case "W1":
      return 6000;
    case "MN":
      return 7000;
    default:
      return 2500;
  }
};
export const AUTO_BIAS_TIMEFRAME: ChartTimeframe = "H4";
export const AUTO_SETUP_TIMEFRAME: ChartTimeframe = "H1";
export const AUTO_SCALP_TREND_TIMEFRAME: ChartTimeframe = "M15";
export const ASSISTANT_MT4_ONLY_MODE = parseBooleanFlag(import.meta.env.VITE_MT4_ONLY as string | undefined, false);
export const getTrendFilterFrames = (
  strategyMode: AutoStrategyMode,
  entryTimeframe: AutoEntryTiming
): ChartTimeframe[] =>
  strategyMode === "SCALP_M15"
    ? [AUTO_SCALP_TREND_TIMEFRAME, entryTimeframe]
    : [entryTimeframe, AUTO_SETUP_TIMEFRAME, AUTO_BIAS_TIMEFRAME];
export const formatTrendStackLabel = (strategyMode: AutoStrategyMode, entryTimeframe: AutoEntryTiming): string =>
  strategyMode === "SCALP_M15"
    ? `Trend ${AUTO_SCALP_TREND_TIMEFRAME} / Entry ${entryTimeframe}`
    : `Bias ${AUTO_BIAS_TIMEFRAME} / Setup ${AUTO_SETUP_TIMEFRAME} / Entry ${entryTimeframe}`;
