export type DisciplineCheckState = "PASS" | "WARN" | "FAIL";

export interface DisciplineCheck {
  label: string;
  state: DisciplineCheckState;
  detail: string;
  weight: number;
}

export interface DisciplineReportInput {
  planReady: boolean;
  totalInvested: number;
  maxBudget: number;
  invalidationReached: boolean;
  cycleStatus: string;
  targetReached: boolean;
  actualExitPrice: number;
  manualOverrideCount: number;
}

export interface DisciplineReport {
  score: number;
  checks: DisciplineCheck[];
  violations: number;
  warnings: number;
}

export const calculateDisciplineReport = (input: DisciplineReportInput): DisciplineReport => {
  const budgetValid = input.maxBudget > 0 && input.totalInvested <= input.maxBudget + 1e-8;
  const invalidationHandled = !input.invalidationReached || input.cycleStatus === "INVALIDATED" || input.cycleStatus === "CLOSED";
  const exitHandled = !input.targetReached || input.actualExitPrice > 0 || input.cycleStatus === "CLOSED";
  const checks: DisciplineCheck[] = [
    {
      label: "Pre-trade checklist",
      state: input.planReady ? "PASS" : "FAIL",
      detail: input.planReady ? "Thesis, budget, invalidation, review date, and risk acknowledgment are complete." : "Complete every required plan field before activating a buy.",
      weight: 35,
    },
    {
      label: "Budget limit",
      state: budgetValid ? "PASS" : "FAIL",
      detail: budgetValid ? "Planned investment is within the approved cycle budget." : "Planned investment exceeds the approved cycle budget.",
      weight: 25,
    },
    {
      label: "Invalidation rule",
      state: invalidationHandled ? "PASS" : "WARN",
      detail: invalidationHandled ? "The cycle stops adding when invalidation is reached." : "Price reached invalidation; mark the cycle invalidated before continuing.",
      weight: 20,
    },
    {
      label: "Exit record",
      state: exitHandled ? "PASS" : "WARN",
      detail: exitHandled ? "Target exit handling is recorded or not yet required." : "Target reached; record the actual exit price before closing.",
      weight: 10,
    },
    {
      label: "Manual changes",
      state: input.manualOverrideCount > 0 ? "WARN" : "PASS",
      detail: input.manualOverrideCount > 0 ? input.manualOverrideCount + " planned level(s) were manually adjusted; review the reason before saving." : "No manual price overrides are present.",
      weight: 10,
    },
  ];
  const score = Math.round(checks.reduce((total, check) => total + (check.state === "PASS" ? check.weight : check.state === "WARN" ? check.weight * 0.5 : 0), 0));
  return {
    score,
    checks,
    violations: checks.filter((check) => check.state === "FAIL").length,
    warnings: checks.filter((check) => check.state === "WARN").length,
  };
};