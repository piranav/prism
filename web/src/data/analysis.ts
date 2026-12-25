import type {
  AdviceData,
  ConditionSpec,
  CountPair,
  IssueItem,
  IssueSide,
  Mixup,
  MixupExampleSide,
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

/**
 * Trim a leading "- " when an answer is a single line.
 */
export function formatAnswerText(raw: string | null | undefined): string {
  if (!raw) return 'Not recorded';
  const trimmed = raw.trim();
  if (!trimmed) return 'Not recorded';
  const lines = trimmed.split(/\r?\n/);
  if (lines.length === 1 && lines[0].startsWith('- ')) {
    return lines[0].slice(2);
  }
  return trimmed;
}

/**
 * Label one side of an issue: use `cause` when there is one condition,
 * or the step ("Problem in the planner") when several conditions are grouped.
 */
export function issueSideLabel(
  side: IssueSide,
  conditionMap: Map<string, ConditionSpec>
): string {
  if (side.conditions.length === 1) {
    const id = side.conditions[0];
    return conditionCause(conditionMap.get(id), id);
  }
  if (side.component.includes('->')) {
    const [from, to] = side.component.split('->');
    return `Problem between ${from} and ${to}`;
  }
  return `Problem in the ${side.component}`;
}

export function buildSolvesLookup(advice: AdviceData): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const item of advice.add) {
    const set = new Set<string>();
    for (const [a, b] of item.solves) {
      set.add(canonicalPairKey(a, b));
    }
    map.set(item.check, set);
  }
  return map;
}

export function isMixupSolved(
  mixup: Mixup,
  addedChecks: Set<string>,
  solvesLookup: Map<string, Set<string>>
): boolean {
  const key = canonicalPairKey(mixup.a, mixup.b);
  for (const ck of addedChecks) {
    if (solvesLookup.get(ck)?.has(key)) {
      return true;
    }
  }
  return false;
}

export interface IssueProgress {
  solvedCount: number;
  totalCount: number;
  isFixed: boolean;
}

/**
 * An issue is Fixed only when every mix-up in it is solved, using `add[].solves`.
 */
export function getIssueProgress(
  issue: IssueItem,
  advice: AdviceData,
  addedChecks: Set<string>,
  solvesLookup: Map<string, Set<string>>
): IssueProgress {
  let solvedCount = 0;
  for (const idx of issue.mixups) {
    const m = advice.mixups[idx];
    if (m && isMixupSolved(m, addedChecks, solvesLookup)) {
      solvedCount += 1;
    }
  }
  const totalCount = issue.mixups.length;
  return {
    solvedCount,
    totalCount,
    isFixed: totalCount > 0 && solvedCount === totalCount,
  };
}

export interface OrientedMixup {
  swapped: boolean;
  condA: string;
  condB: string;
  exampleA: MixupExampleSide | null;
  exampleB: MixupExampleSide | null;
}

/**
 * Align a mix-up's two sides to the issue's `a` (red) and `b` (cyan) sides.
 */
export function orientMixupForIssue(issue: IssueItem, mixup: Mixup): OrientedMixup {
  const swapped =
    issue.b.conditions.includes(mixup.a) && issue.a.conditions.includes(mixup.b);
  return {
    swapped,
    condA: swapped ? mixup.b : mixup.a,
    condB: swapped ? mixup.a : mixup.b,
    exampleA: mixup.example ? (swapped ? mixup.example.b : mixup.example.a) : null,
    exampleB: mixup.example ? (swapped ? mixup.example.a : mixup.example.b) : null,
  };
}

export interface ActiveCheckInfo {
  checkId: string;
  isAdded: boolean;
  failCondId: string | null;
  passCondId: string | null;
  failCounts: PhaseCounts | null;
  passCounts: PhaseCounts | null;
}

export function getActiveCheckForMixup(
  mixup: Mixup,
  advice: AdviceData,
  addedChecks: Set<string>,
  solvesLookup: Map<string, Set<string>>,
  report: ReportData | null
): ActiveCheckInfo | null {
  const key = canonicalPairKey(mixup.a, mixup.b);
  const defaultCheck = mixup.fix?.check ?? null;

  // Prefer default check if added; otherwise check if another added check solves this mix-up.
  let activeId: string | null = null;
  let isAdded = false;

  if (defaultCheck && addedChecks.has(defaultCheck)) {
    activeId = defaultCheck;
    isAdded = true;
  } else {
    for (const item of advice.add) {
      if (addedChecks.has(item.check) && solvesLookup.get(item.check)?.has(key)) {
        activeId = item.check;
        isAdded = true;
        break;
      }
    }
    if (!activeId && defaultCheck) {
      activeId = defaultCheck;
      isAdded = false;
    }
  }

  if (!activeId) return null;

  if (mixup.fix && activeId === mixup.fix.check) {
    const { if_fails, if_passes, a, b } = mixup.fix;
    return {
      checkId: activeId,
      isAdded,
      failCondId: if_fails,
      passCondId: if_passes,
      failCounts: if_fails === mixup.a ? a : b,
      passCounts: if_passes === mixup.a ? a : b,
    };
  }

  // Solved by another check in add[] (e.g., handoff_notes solving research_empty vs handoff_lost).
  // Derive fail/pass orientation from report.tests if available.
  const testRow = report?.tests.find((t) => t.id === activeId);
  if (testRow) {
    const countA = testRow.fired[mixup.a];
    const countB = testRow.fired[mixup.b];
    if (countA && countB) {
      const rateA = failureRate(countA);
      const rateB = failureRate(countB);
      const aFails = rateA >= rateB;
      return {
        checkId: activeId,
        isAdded,
        failCondId: aFails ? mixup.a : mixup.b,
        passCondId: aFails ? mixup.b : mixup.a,
        failCounts: { select: aFails ? countA : countB, fresh: aFails ? countA : countB },
        passCounts: { select: aFails ? countB : countA, fresh: aFails ? countB : countA },
      };
    }
  }

  return {
    checkId: activeId,
    isAdded,
    failCondId: null,
    passCondId: null,
    failCounts: null,
    passCounts: null,
  };
}

export function getCheckImpactText(
  checkId: string,
  advice: AdviceData,
  solvesLookup: Map<string, Set<string>>
): string {
  const solvedPairs = solvesLookup.get(checkId);
  if (!solvedPairs || solvedPairs.size === 0) return '';

  let fullIssues = 0;
  let touchedIssues = 0;
  let solvedCases = 0;

  for (const issue of advice.issues) {
    let inThisIssue = 0;
    for (const idx of issue.mixups) {
      const m = advice.mixups[idx];
      if (m && solvedPairs.has(canonicalPairKey(m.a, m.b))) {
        inThisIssue += 1;
      }
    }
    if (inThisIssue > 0) {
      touchedIssues += 1;
      solvedCases += inThisIssue;
      if (inThisIssue === issue.mixups.length) {
        fullIssues += 1;
      }
    }
  }

  if (touchedIssues === 0) return '';
  if (fullIssues === touchedIssues) {
    return `Fixes ${fullIssues} ${fullIssues === 1 ? 'issue' : 'issues'}`;
  }
  if (fullIssues > 0) {
    return `Fixes ${fullIssues} ${fullIssues === 1 ? 'issue' : 'issues'}, helps with ${touchedIssues - fullIssues} more`;
  }
  return `Helps with ${touchedIssues} ${touchedIssues === 1 ? 'issue' : 'issues'} (${solvedCases} ${solvedCases === 1 ? 'case' : 'cases'})`;
}

export function getUnusedTestSummary(
  signalId: string,
  runs: RunsData | null,
  report: ReportData | null
): string {
  if (runs && runs.runs.length > 0) {
    const total = runs.runs.length;
    const failed = runs.runs.filter((r) => r.fired[signalId] === true).length;
    if (failed === 0) {
      return `Never failed in any of our ${total} runs.`;
    }
    return `Failed ${failed} of ${total} runs, but separated none of the failures we tried.`;
  }
  const testRow = report?.tests.find((t) => t.id === signalId);
  if (testRow) {
    let failed = 0;
    let total = 0;
    for (const [f, n] of Object.values(testRow.fired)) {
      failed += f;
      total += n;
    }
    if (total > 0) {
      if (failed === 0) {
        return `Never failed in any of our ${total} selection runs.`;
      }
      return `Failed ${failed} of ${total} selection runs, but separated none of the failures we tried.`;
    }
  }
  return 'Separated none of the failures we tried.';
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
