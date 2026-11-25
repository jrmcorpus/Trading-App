export interface PortfolioSnapshot {
  timestamp: number;
  totalValue: number;
  buyingPower: number;
  investedValue: number;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  pricesComplete: boolean;
}

export const appendPortfolioSnapshot = (
  snapshots: readonly PortfolioSnapshot[],
  next: PortfolioSnapshot,
  minimumIntervalMs = 15 * 60 * 1000
): PortfolioSnapshot[] => {
  const ordered = [...snapshots].sort((left, right) => left.timestamp - right.timestamp);
  const latest = ordered[ordered.length - 1];
  if (latest && next.timestamp - latest.timestamp < minimumIntervalMs) {
    return [...ordered.slice(0, -1), next];
  }
  return [...ordered, next].slice(-366);
};

export const readPortfolioSnapshots = (storageKey: string): PortfolioSnapshot[] => {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((snapshot): snapshot is PortfolioSnapshot =>
        Number.isFinite(Number(snapshot?.timestamp)) &&
        Number.isFinite(Number(snapshot?.totalValue)) &&
        Number.isFinite(Number(snapshot?.buyingPower))
      )
      : [];
  } catch {
    return [];
  }
};