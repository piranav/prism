export type SourceType = 'simulated' | 'recorded';

export interface SystemSpec {
  name: string;
  components: string[];
  links: [string, string][];
}

export interface ConditionSpec {
  id: string;
  label: string;
  component: string | null;
  what_we_did: string;
}

export interface SignalSpec {
  id: string;
  label: string;
  checks: string;
  cost: number;
}

export type CountPair = [number, number];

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
  system: SystemSpec;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  settings: ReportSettings;
  summary: ReportSummary;
  pairs: PairReport[];
  tests: TestReport[];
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
  evidence?: Record<string, unknown>;
  trace?: TraceStep[];
}

export interface RunsData {
  version: 1;
  source: SourceType;
  system: SystemSpec;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  runs: RunRecord[];
}

export interface LoadedBundle {
  report: ReportData;
  runs: RunsData | null;
  reportFileName: string;
  runsFileName: string | null;
  runsMismatchWarning: string | null;
}

export interface ProofTarget {
  conditionId: string;
  signalId: string;
  compareConditionId?: string;
  preferredPhase?: RunPhase | 'all';
}
