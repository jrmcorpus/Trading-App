import type { DcaBuyBackMode } from "./dcaSimulator";

export type DcaCycleStatus =
  | "DRAFT"
  | "ACTIVE"
  | "PAUSED"
  | "INVALIDATED"
  | "TARGET_REACHED"
  | "COMPLETED"
  | "CLOSED"
  | "CANCELLED";

export interface NormalizedDcaSettings {
  strategyVersion: number;
  selectedSymbol: string;
  amountPerBuy: string;
  idealPrice: string;
  takeProfitPercent: string;
  buyBackMode: DcaBuyBackMode;
  buyBackPercent: string;
  buyBackPrice: string;
  buyBackAtrMultiplier: string;
  buyCount: string;
  maxTotalInvestment: string;
  maxAllocationPercent: string;
  thesis: string;
  regimeTimeframe: string;
  entryTimeframe: string;
  invalidationPrice: string;
  reviewDate: string;
  feePercent: string;
  slippagePercent: string;
  riskAcknowledged: boolean;
  actualExitPrice: string;
  manualExecuted: Record<string, boolean>;
  buyPriceOverrides: Record<string, string>;
  cycleStartedAt?: number;
  cycleId?: string;
  cycleStatus: DcaCycleStatus;
}

const textOr = (value: unknown, fallback: string): string => {
  const text = String(value ?? "").trim();
  return text || fallback;
};

const numberOr = (value: unknown, fallback: number, minimum: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
};

const recordOfStrings = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
    if (typeof item === "string") result[key] = item;
  });
  return result;
};

const recordOfBooleans = (value: unknown): Record<string, boolean> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, boolean> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
    if (typeof item === "boolean") result[key] = item;
  });
  return result;
};

export const normalizeDcaStrategySettings = (
  value: Partial<NormalizedDcaSettings> | null | undefined,
  fallbackSymbol: string
): NormalizedDcaSettings => {
  const source = value || {};
  const validStatuses: DcaCycleStatus[] = [
    "DRAFT",
    "ACTIVE",
    "PAUSED",
    "INVALIDATED",
    "TARGET_REACHED",
    "COMPLETED",
    "CLOSED",
    "CANCELLED",
  ];
  const cycleStatus = validStatuses.includes(String(source.cycleStatus) as DcaCycleStatus)
    ? source.cycleStatus as DcaCycleStatus
    : "ACTIVE";

  return {
    strategyVersion: numberOr(source.strategyVersion, 1, 1),
    selectedSymbol: textOr(source.selectedSymbol, textOr(fallbackSymbol, "BTCUSDT")).toUpperCase(),
    amountPerBuy: textOr(source.amountPerBuy, "100"),
    idealPrice: textOr(source.idealPrice, ""),
    takeProfitPercent: textOr(source.takeProfitPercent, "10"),
    buyBackMode: source.buyBackMode === "price" ? "price" : source.buyBackMode === "atr" ? "atr" : "percent",
    buyBackPercent: textOr(source.buyBackPercent, "8"),
    buyBackPrice: textOr(source.buyBackPrice, ""),
    buyBackAtrMultiplier: textOr(source.buyBackAtrMultiplier, "1"),
    buyCount: textOr(source.buyCount, "4"),
    maxTotalInvestment: textOr(source.maxTotalInvestment, "100"),
    maxAllocationPercent: textOr(source.maxAllocationPercent, "20"),
    thesis: textOr(source.thesis, ""),
    regimeTimeframe: textOr(source.regimeTimeframe, "1d"),
    entryTimeframe: textOr(source.entryTimeframe, "4h"),
    invalidationPrice: textOr(source.invalidationPrice, ""),
    reviewDate: textOr(source.reviewDate, ""),
    feePercent: textOr(source.feePercent, "0.1"),
    slippagePercent: textOr(source.slippagePercent, "0.1"),
    riskAcknowledged: Boolean(source.riskAcknowledged),
    actualExitPrice: textOr(source.actualExitPrice, ""),
    manualExecuted: recordOfBooleans(source.manualExecuted),
    buyPriceOverrides: recordOfStrings(source.buyPriceOverrides),
    cycleStartedAt: Number.isFinite(Number(source.cycleStartedAt)) && Number(source.cycleStartedAt) > 0
      ? Number(source.cycleStartedAt)
      : undefined,
    cycleId: textOr(source.cycleId, "") || undefined,
    cycleStatus,
  };
};