export type SourceType = 'simulated' | 'recorded';

export interface SystemSpec {
  name: string;
  components: string[];
  links: [string, string][];
  model?: string;
}

export interface ConditionSpec {
  id: string;
  label: string;
  component: string | null;
  what_we_did: string;
  cause?: string;
  fix?: string;
}

export interface SignalSpec {
  id: string;
  label: string;
  checks: string;
  cost: number;
  code?: string;
}

export type CountPair = [number, number];

export interface PhaseCounts {
  select: CountPair;
  fresh: CountPair;
}

export interface PhaseEvidence {
  a: CountPair;
  b: CountPair;
  gap: number;
}

export interface PairEvidence {
  signal: string;
  select: PhaseEvidence;
  fresh?: PhaseEvidence;
}

export type PairStatus = 'confirmed' | 'shaky' | 'unchecked' | 'confused';
export type PairKind = 'notice' | 'tell_apart';

export interface PairReport {
  a: string;
  b: string;
  kind: PairKind;
  status: PairStatus;
  why: string;
  evidence: PairEvidence;
}

export type TestDecision = 'keep' | 'duplicate' | 'no_help' | 'over_budget';

export interface TestReport {
  id: string;
  decision: TestDecision;
  why: string;
  separates: [string, string][];
  only_this: [string, string][];
  fired: Record<string, CountPair>;
  false_alarm: boolean;
}

export interface ReportSettings {
  min_gap: number;
  missed_weight: number;
  budget: number | null;
}

export interface ReportSummary {
  headline: string;
  checked_on_fresh_runs: boolean;
  tests_kept: number;
  tests_total: number;
  cost_kept: number;
  cost_total: number;
  noticed: CountPair;
  told_apart: CountPair;
  confused: number;
  shaky: number;
}

export interface ReportData {
  version: 1;
  source: SourceType;
  model?: string;
  system: SystemSpec;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  settings: ReportSettings;
  summary: ReportSummary;
  pairs: PairReport[];
  tests: TestReport[];
}

export interface MixupExampleSide {
  input?: string | null;
  output?: string | null;
  failed: string[];
}

export interface MixupExample {
  phase: RunPhase;
  repeat: number;
  a: MixupExampleSide;
  b: MixupExampleSide;
  same_tests: boolean;
  same_output: boolean;
}

export interface MixupTestCounts {
  id: string;
  a: PhaseCounts;
  b: PhaseCounts;
}

export interface MixupFix {
  check: string;
  if_fails: string;
  if_passes: string;
  a: PhaseCounts;
  b: PhaseCounts;
}

export type MixupKind = 'mixed_up' | 'unnoticed';

export interface Mixup {
  a: string;
  b: string;
  kind: MixupKind;
  example: MixupExample | null;
  tests: MixupTestCounts[];
  fix: MixupFix | null;
}

export interface AdviceAddItem {
  check: string;
  solves: [string, string][];
}

export interface AdviceProgress {
  now: number;
  after: number;
  of: number;
}

export interface IssueSide {
  component: string;
  conditions: string[];
}

export interface IssueItem {
  kind: MixupKind;
  a: IssueSide;
  b: IssueSide;
  mixups: number[];
  checks: string[];
  unsolved: number;
}

export interface AdviceData {
  version: 1;
  source: SourceType;
  model?: string;
  system: SystemSpec;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  settings: {
    min_gap: number;
    missed_weight: number;
  };
  have: string[];
  add: AdviceAddItem[];
  no_help: string[];
  told_apart: AdviceProgress;
  noticed: AdviceProgress;
  mixups: Mixup[];
  issues: IssueItem[];
  same_step: number[];
}

export interface TraceStep {
  component?: string;
  input?: unknown;
  output?: unknown;
  [key: string]: unknown;
}

export type RunPhase = 'select' | 'fresh';

export interface RunRecord {
  condition: string;
  phase: RunPhase;
  repeat: number;
  fired: Record<string, boolean>;
  input?: string;
  output?: string;
  evidence?: Record<string, unknown>;
  trace?: TraceStep[];
}

export interface RunsData {
  version: 1;
  source: SourceType;
  model?: string;
  system: SystemSpec;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  runs: RunRecord[];
}

export interface LoadedBundle {
  advice: AdviceData | null;
  report: ReportData | null;
  runs: RunsData | null;
  adviceFileName: string | null;
  reportFileName: string | null;
  runsFileName: string | null;
  warnings: string[];
}

export interface ProofTarget {
  conditionId: string;
  signalId: string;
  compareConditionId?: string;
  preferredPhase?: RunPhase | 'all';
}
