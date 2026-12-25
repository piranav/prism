import type {
  AdviceData,
  ConditionSpec,
  CountPair,
  Mixup,
  PairReport,
  PhaseCounts,
  ReportData,
  RunRecord,
  RunsData,
  SignalSpec,
  TestReport,
} from './types';

export function canonicalPairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

export function getConditionMap(
  data: Pick<ReportData | AdviceData, 'conditions'>
): Map<string, ConditionSpec> {
  return new Map(data.conditions.map((c) => [c.id, c]));
}

export function getSignalMap(
  data: Pick<ReportData | AdviceData, 'signals'>
): Map<string, SignalSpec> {
  return new Map(data.signals.map((s) => [s.id, s]));
}

export function getTestMap(report: ReportData): Map<string, TestReport> {
  return new Map(report.tests.map((t) => [t.id, t]));
}

export function conditionCause(cond: ConditionSpec | undefined, fallbackId: string): string {
  return cond?.cause || cond?.label || fallbackId;
}

export function conditionFix(cond: ConditionSpec | undefined, fallbackId: string): string {
  return cond?.fix || cond?.label || fallbackId;
}

export function formatPlainFailed([failed, total]: CountPair): string {
  return `failed ${failed} of ${total} ${total === 1 ? 'time' : 'times'}`;
}

export function formatPlainPassed([failed, total]: CountPair): string {
  const passed = total - failed;
  return `passed ${passed} of ${total} ${total === 1 ? 'time' : 'times'}`;
}

export interface FixBranchInfo {
  conditionId: string;
  counts: PhaseCounts;
}

export function resolveFixBranches(mixup: Mixup): {
  onFail: FixBranchInfo;
  onPass: FixBranchInfo;
} | null {
  if (!mixup.fix) return null;
  const { if_fails, if_passes, a, b } = mixup.fix;
  return {
    onFail: {
      conditionId: if_fails,
      counts: if_fails === mixup.a ? a : b,
    },
    onPass: {
      conditionId: if_passes,
      counts: if_passes === mixup.a ? a : b,
    },
  };
}

export interface ResolvedPair {
  pair: PairReport;
  swapped: boolean;
}

export function findPair(
  report: ReportData,
  conditionA: string,
  conditionB: string
): ResolvedPair | null {
  for (const pair of report.pairs) {
    if (pair.a === conditionA && pair.b === conditionB) {
      return { pair, swapped: false };
    }
    if (pair.a === conditionB && pair.b === conditionA) {
      return { pair, swapped: true };
    }
  }
  return null;
}

/**
 * Open on a confused pair when one exists.
 * If none exist, open on a shaky pair, then the first break-vs-break pair, then the first pair.
 */
export function pickInitialPair(report: ReportData): [string, string] {
  const confused = report.pairs.find((p) => p.status === 'confused');
  if (confused) return [confused.a, confused.b];

  const shaky = report.pairs.find((p) => p.status === 'shaky');
  if (shaky) return [shaky.a, shaky.b];

  const tellApart = report.pairs.find((p) => p.kind === 'tell_apart');
  if (tellApart) return [tellApart.a, tellApart.b];

  if (report.pairs.length > 0) {
    return [report.pairs[0].a, report.pairs[0].b];
  }

  return [report.conditions[0].id, report.conditions[1]?.id ?? report.conditions[0].id];
}

export function formatCount([fired, total]: CountPair): string {
  return `${fired}/${total}`;
}

export function failureRate([fired, total]: CountPair): number {
  return total > 0 ? fired / total : 0;
}

export function formatCost(cost: number): string {
  return Number.isInteger(cost) ? String(cost) : cost.toFixed(1);
}

export function linkId(from: string, to: string): string {
  return `${from}->${to}`;
}

export interface SystemBreakGroups {
  byComponent: Map<string, ConditionSpec[]>;
  byLink: Map<string, ConditionSpec[]>;
  unmapped: ConditionSpec[];
}

export function groupBreaksBySystem(report: ReportData): SystemBreakGroups {
  const byComponent = new Map<string, ConditionSpec[]>();
  const byLink = new Map<string, ConditionSpec[]>();
  const unmapped: ConditionSpec[] = [];

  for (const comp of report.system.components) {
    byComponent.set(comp, []);
  }
  for (const [from, to] of report.system.links) {
    byLink.set(linkId(from, to), []);
  }

  for (const cond of report.conditions) {
    if (cond.id === 'healthy') continue;
    if (cond.component && byComponent.has(cond.component)) {
      byComponent.get(cond.component)!.push(cond);
    } else if (cond.component && byLink.has(cond.component)) {
      byLink.get(cond.component)!.push(cond);
    } else {
      unmapped.push(cond);
    }
  }

  return { byComponent, byLink, unmapped };
}

export interface WhatIfResult {
  enabledIds: Set<string>;
  isModified: boolean;
  activeCount: number;
  activeCost: number;
  newlyConfused: PairReport[];
  alreadyConfused: PairReport[];
  newlySeparated: PairReport[];
  separatedCount: number;
  totalPairs: number;
}

/**
 * Compute test toggling impact strictly from each test's `separates` list
 * (which represents separation on selection runs).
 */
export function computeWhatIfOnSelectionRuns(
  report: ReportData,
  enabledTestIds: Set<string>
): WhatIfResult {
  const signalMap = getSignalMap(report);
  const keptIds = new Set(
    report.tests.filter((t) => t.decision === 'keep').map((t) => t.id)
  );

  const isModified =
    keptIds.size !== enabledTestIds.size ||
    [...keptIds].some((id) => !enabledTestIds.has(id));

  const baselineCovered = new Set<string>();
  const activeCovered = new Set<string>();

  for (const test of report.tests) {
    if (test.decision === 'keep') {
      for (const [a, b] of test.separates) {
        baselineCovered.add(canonicalPairKey(a, b));
      }
    }
    if (enabledTestIds.has(test.id)) {
      for (const [a, b] of test.separates) {
        activeCovered.add(canonicalPairKey(a, b));
      }
    }
  }

  const newlyConfused: PairReport[] = [];
  const alreadyConfused: PairReport[] = [];
  const newlySeparated: PairReport[] = [];
  let separatedCount = 0;

  for (const pair of report.pairs) {
    const key = canonicalPairKey(pair.a, pair.b);
    const wasCovered = baselineCovered.has(key);
    const isCovered = activeCovered.has(key);

    if (isCovered) {
      separatedCount += 1;
      if (!wasCovered) {
        newlySeparated.push(pair);
      }
    } else {
      if (wasCovered) {
        newlyConfused.push(pair);
      } else {
        alreadyConfused.push(pair);
      }
    }
  }

  let activeCost = 0;
  for (const id of enabledTestIds) {
    activeCost += signalMap.get(id)?.cost ?? 0;
  }

  return {
    enabledIds: enabledTestIds,
    isModified,
    activeCount: enabledTestIds.size,
    activeCost,
    newlyConfused,
    alreadyConfused,
    newlySeparated,
    separatedCount,
    totalPairs: report.pairs.length,
  };
}

export interface CellRunsResult {
  selectRuns: RunRecord[];
  freshRuns: RunRecord[];
  selectFired: number;
  freshFired: number;
}

export function getRunsForConditionAndSignal(
  runsData: RunsData | null,
  conditionId: string,
  signalId: string
): CellRunsResult {
  if (!runsData) {
    return { selectRuns: [], freshRuns: [], selectFired: 0, freshFired: 0 };
  }

  const matching = runsData.runs.filter((r) => r.condition === conditionId);
  const selectRuns = matching
    .filter((r) => r.phase === 'select')
    .sort((a, b) => a.repeat - b.repeat);
  const freshRuns = matching
    .filter((r) => r.phase === 'fresh')
    .sort((a, b) => a.repeat - b.repeat);

  const selectFired = selectRuns.filter((r) => r.fired[signalId] === true).length;
  const freshFired = freshRuns.filter((r) => r.fired[signalId] === true).length;

  return { selectRuns, freshRuns, selectFired, freshFired };
}
