export type EarnProductType = "FLEXIBLE" | "LOCKED";
export type EarnEventType = "SUBSCRIPTION" | "REDEMPTION" | "REWARD";
export type EarnPositionStatus = "ACTIVE" | "MATURED" | "REDEEMED" | "UNKNOWN";
export interface EarnProduct {
  id: string;
  asset: string;
  productType: EarnProductType;
  aprPercent?: number;
  canPurchase: boolean;
  isSoldOut: boolean;
  hot: boolean;
  minPurchaseAmount?: string;
  durationDays?: number;
  status: string;
  rawRecord?: Record<string, unknown>;
}

export interface EarnPosition {
  id: string;
  asset: string;
  productType: EarnProductType;
  productName?: string;
  projectId?: string;
  principalAmount: string;
  purchaseAmount?: string;
  currentAmount: string;
  rewardAsset?: string;
  accruedReward: string;
  apyOrApr?: string;
  startTime?: number;
  endTime?: number;
  maturityTime?: number;
  status: EarnPositionStatus;
  lastSyncedAt?: number;
}

export interface EarnEvent {
  eventId: string;
  eventType: EarnEventType;
  productType: EarnProductType;
  asset: string;
  amount: string;
  rewardAsset?: string;
  rewardAmount?: string;
  feeAmount?: string;
  feeAsset?: string;
  lossAmount?: string;
  time: number;
  status: string;
  sourceAccount?: string;
  destinationAccount?: string;
  rawRecord?: Record<string, unknown>;
}

export interface EarnSummary {
  activePrincipalByAsset: Record<string, string>;
  currentAmountByAsset: Record<string, string>;
  rewardByAsset: Record<string, string>;
  activePositions: number;
  flexiblePositions: number;
  lockedPositions: number;
  subscriptionCount: number;
  redemptionCount: number;
  rewardEventCount: number;
}

const cleanAsset = (value: unknown): string => String(value || "").trim().toUpperCase();
const cleanAmount = (value: unknown): string => {
  const text = String(value ?? "0").trim();
  return /^-?\d+(\.\d+)?$/.test(text) ? text : "0";
};
const numberOrUndefined = (value: unknown): number | undefined => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
};
const add = (left: string, right: string): string => {
  const total = Number(left || 0) + Number(right || 0);
  return Number.isFinite(total) ? total.toFixed(12).replace(/0+$/, "").replace(/\.$/, "") || "0" : "0";
};
const eventFingerprint = (row: Record<string, unknown>, type: EarnEventType, productType: EarnProductType): string => {
  const supplied = row.id ?? row.recordId ?? row.productId ?? row.projectId;
  if (supplied !== undefined && supplied !== null && String(supplied)) return `${productType}:${type}:${String(supplied)}`;
  return `${productType}:${type}:${cleanAsset(row.asset ?? row.rewardAsset)}:${String(row.amount ?? row.rewardAmt ?? row.rewardsAmount ?? "0")}:${String(row.time ?? row.createTime ?? row.rewardTime ?? 0)}`;
};
const statusOf = (value: unknown): EarnPositionStatus => {
  const status = String(value || "").toUpperCase();
  if (["HOLDING", "ACTIVE", "SUCCESS", "SUBSCRIBED"].includes(status)) return "ACTIVE";
  if (["MATURED", "COMPLETED"].includes(status)) return "MATURED";
  if (["REDEEMED", "REDEEM_SUCCESS"].includes(status)) return "REDEEMED";
  return "UNKNOWN";
};
const finiteNumber = (value: unknown): number | undefined => {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

const booleanValue = (value: unknown, fallback = false): boolean => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.trim().toLowerCase() === "true") return true;
    if (value.trim().toLowerCase() === "false") return false;
  }
  return value === undefined ? fallback : Boolean(value);
};
const percentRate = (value: unknown): number | undefined => {
  const number = finiteNumber(value);
  if (number === undefined || number < 0) return undefined;
  return number <= 1 ? number * 100 : number;
};

export const normalizeEarnProducts = (rows: unknown[], productType: EarnProductType): EarnProduct[] =>
  (Array.isArray(rows) ? rows : []).flatMap((value) => {
    const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const asset = cleanAsset(row.asset);
    const id = String(row.productId ?? row.projectId ?? row.id ?? "").trim();
    if (!asset || !id) return [];
    const duration = finiteNumber(row.duration ?? row.durationDays);
    return [{
      id,
      asset,
      productType,
      aprPercent: percentRate(row.latestAnnualPercentageRate ?? row.apr ?? row.annualPercentageRate ?? row.apy),
      canPurchase: booleanValue(row.canPurchase, true),
      isSoldOut: booleanValue(row.isSoldOut),
      hot: booleanValue(row.hot),
      minPurchaseAmount: row.minPurchaseAmount !== undefined ? cleanAmount(row.minPurchaseAmount) : undefined,
      durationDays: duration,
      status: String(row.status ?? "UNKNOWN").toUpperCase(),
      rawRecord: { ...row },
    }];
  });

export const normalizeEarnPosition = (rows: unknown[], productType: EarnProductType, lastSyncedAt = Date.now()): EarnPosition[] =>
  (Array.isArray(rows) ? rows : []).map((value) => {
    const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const asset = cleanAsset(row.asset ?? row.redeemAsset ?? row.rewardAsset);
    const id = String(row.productId ?? row.projectId ?? row.id ?? `${productType}:${asset}:${row.startTime ?? row.createTime ?? "unknown"}`);
    const principal = cleanAmount(row.principalAmount ?? row.purchaseAmount ?? row.amount ?? row.totalAmount ?? row.total);
    const current = cleanAmount(row.currentAmount ?? row.amount ?? row.totalAmount ?? principal);
    const normalizedProductType: EarnProductType = String(row.productType || productType).toUpperCase() === "LOCKED" ? "LOCKED" : "FLEXIBLE";
    return {
      id,
      asset,
      productType: normalizedProductType,
      productName: row.productName ? String(row.productName) : undefined,
      projectId: row.projectId ? String(row.projectId) : undefined,
      principalAmount: principal,
      purchaseAmount: row.purchaseAmount !== undefined ? cleanAmount(row.purchaseAmount) : undefined,
      currentAmount: current,
      rewardAsset: cleanAsset(row.rewardAsset ?? row.asset) || undefined,
      accruedReward: cleanAmount(row.accruedReward ?? row.rewardAmt ?? row.totalBoostRewardAmt ?? row.rewardsAmount),
      apyOrApr: row.apyOrApr !== undefined ? String(row.apyOrApr) : row.apy !== undefined ? String(row.apy) : row.apr !== undefined ? String(row.apr) : undefined,
      startTime: numberOrUndefined(row.startTime ?? row.createTime ?? row.subscribeTime),
      endTime: numberOrUndefined(row.endTime),
      maturityTime: numberOrUndefined(row.maturityTime ?? row.redeemDate),
      status: statusOf(row.status),
      lastSyncedAt,
    };
  }).filter((position) => position.asset && position.id);

export const normalizeEarnEvents = (rows: unknown[], eventType: EarnEventType, productType: EarnProductType): EarnEvent[] => {
  const seen = new Set<string>();
  return (Array.isArray(rows) ? rows : []).flatMap((value) => {
    const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const eventId = eventFingerprint(row, eventType, productType);
    if (seen.has(eventId)) return [];
    seen.add(eventId);
    const asset = cleanAsset(row.asset ?? row.redeemAsset ?? row.rewardAsset);
    return [{
      eventId,
      eventType,
      productType,
      asset,
      amount: cleanAmount(row.amount ?? row.principalAmount ?? row.totalAmount ?? row.rewardAmt ?? row.rewardsAmount),
      rewardAsset: cleanAsset(row.rewardAsset ?? row.receiveAsset) || undefined,
      rewardAmount: row.rewardAmt !== undefined || row.rewardsAmount !== undefined || row.receiveAmount !== undefined ? cleanAmount(row.rewardAmt ?? row.rewardsAmount ?? row.receiveAmount) : undefined,
      feeAmount: row.fee !== undefined || row.feeAmount !== undefined ? cleanAmount(row.fee ?? row.feeAmount) : undefined,
      feeAsset: cleanAsset(row.feeAsset) || undefined,
      lossAmount: row.lossAmount !== undefined ? cleanAmount(row.lossAmount) : undefined,
      time: Number(row.time ?? row.createTime ?? row.rewardTime ?? row.arrivalTime ?? 0) || 0,
      status: String(row.status ?? "UNKNOWN").toUpperCase(),
      sourceAccount: row.sourceAccount ? String(row.sourceAccount) : undefined,
      destinationAccount: row.destAccount ?? row.destinationAccount ? String(row.destAccount ?? row.destinationAccount) : undefined,
      rawRecord: { ...row },
    }];
  });
};

export const summarizeEarn = (positions: EarnPosition[], events: EarnEvent[]): EarnSummary => {
  const summary: EarnSummary = {
    activePrincipalByAsset: {}, currentAmountByAsset: {}, rewardByAsset: {}, activePositions: 0,
    flexiblePositions: 0, lockedPositions: 0, subscriptionCount: 0, redemptionCount: 0, rewardEventCount: 0,
  };
  positions.filter((position) => position.status === "ACTIVE").forEach((position) => {
    summary.activePositions += 1;
    if (position.productType === "FLEXIBLE") summary.flexiblePositions += 1;
    if (position.productType === "LOCKED") summary.lockedPositions += 1;
    summary.activePrincipalByAsset[position.asset] = add(summary.activePrincipalByAsset[position.asset] || "0", position.principalAmount);
    summary.currentAmountByAsset[position.asset] = add(summary.currentAmountByAsset[position.asset] || "0", position.currentAmount);
  });
  const rewardEvents = events.filter((event) => event.eventType === "REWARD");
  if (!rewardEvents.length) {
    positions.filter((position) => position.status === "ACTIVE" && position.rewardAsset && Number(position.accruedReward) !== 0).forEach((position) => {
      const asset = position.rewardAsset as string;
      summary.rewardByAsset[asset] = add(summary.rewardByAsset[asset] || "0", position.accruedReward);
    });
  }
  events.forEach((event) => {
    if (event.eventType === "SUBSCRIPTION") summary.subscriptionCount += 1;
    if (event.eventType === "REDEMPTION") summary.redemptionCount += 1;
    if (event.eventType === "REWARD") {
      summary.rewardEventCount += 1;
      const asset = event.rewardAsset || event.asset;
      summary.rewardByAsset[asset] = add(summary.rewardByAsset[asset] || "0", event.rewardAmount || event.amount);
    }
  });
  return summary;
};