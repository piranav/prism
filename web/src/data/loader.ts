/**
 * Single file-loading module for Prism.
 *
 * All network/file reads and contract validation live here so a desktop shell
 * (such as a Rust/Tauri Mac app) can swap in native file dialogs and filesystem
 * reads without touching any UI components.
 */

import type { LoadedBundle, ReportData, RunsData } from './types';

export type DatasetPresetId = 'answer' | 'all';

export interface DatasetPreset {
  id: DatasetPresetId;
  label: string;
  reportUrl: string;
  runsUrl: string;
}

export const DATASET_PRESETS: readonly DatasetPreset[] = [
  {
    id: 'answer',
    label: 'Final-answer tests only',
    reportUrl: './data/answer_report.json',
    runsUrl: './data/answer_runs.json',
  },
  {
    id: 'all',
    label: 'All tests',
    reportUrl: './data/all_report.json',
    runsUrl: './data/all_runs.json',
  },
];

export interface DataTransport {
  readText(path: string): Promise<string>;
}

const browserFetchTransport: DataTransport = {
  async readText(path: string): Promise<string> {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Could not load ${path} (HTTP ${res.status}).`);
    }
    return res.text();
  },
};

export class LoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LoadError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isReportObject(raw: unknown): raw is ReportData {
  if (!isObject(raw)) return false;
  return (
    raw.version === 1 &&
    (raw.source === 'simulated' || raw.source === 'recorded') &&
    isObject(raw.system) &&
    Array.isArray(raw.conditions) &&
    Array.isArray(raw.signals) &&
    isObject(raw.summary) &&
    Array.isArray(raw.pairs) &&
    Array.isArray(raw.tests)
  );
}

export function isRunsObject(raw: unknown): raw is RunsData {
  if (!isObject(raw)) return false;
  return (
    raw.version === 1 &&
    (raw.source === 'simulated' || raw.source === 'recorded') &&
    isObject(raw.system) &&
    Array.isArray(raw.conditions) &&
    Array.isArray(raw.signals) &&
    Array.isArray(raw.runs)
  );
}

export function parseReportJson(text: string, fileName = 'report.json'): ReportData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LoadError(`${fileName} is not valid JSON.`);
  }
  if (!isReportObject(parsed)) {
    throw new LoadError(
      `${fileName} does not match the Prism report.json format (expected version 1 with summary, pairs, and tests).`
    );
  }
  if (parsed.conditions.length < 2) {
    throw new LoadError(`${fileName} needs healthy plus at least one break.`);
  }
  if (parsed.signals.length < 1) {
    throw new LoadError(`${fileName} needs at least one test signal.`);
  }
  return parsed;
}

export function parseRunsJson(text: string, fileName = 'runs.json'): RunsData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LoadError(`${fileName} is not valid JSON.`);
  }
  if (!isRunsObject(parsed)) {
    throw new LoadError(
      `${fileName} does not match the Prism runs.json format (expected version 1 with a runs list).`
    );
  }
  return parsed;
}

function tallyRuns(runs: RunsData, phase: 'select' | 'fresh') {
  const totalByCond = new Map<string, number>();
  const firedBySigCond = new Map<string, Map<string, number>>();

  for (const run of runs.runs) {
    if (run.phase !== phase) continue;
    totalByCond.set(run.condition, (totalByCond.get(run.condition) ?? 0) + 1);
    for (const [sigId, didFire] of Object.entries(run.fired)) {
      if (!didFire) continue;
      let byCond = firedBySigCond.get(sigId);
      if (!byCond) {
        byCond = new Map<string, number>();
        firedBySigCond.set(sigId, byCond);
      }
      byCond.set(run.condition, (byCond.get(run.condition) ?? 0) + 1);
    }
  }

  return { totalByCond, firedBySigCond };
}

/**
 * Strictly verify that a runs file matches a report:
 * source, condition IDs, signal IDs, every test's failed/total selection counts
 * across every condition, and fresh-run presence/evidence counts.
 * Returns null when they match, or a plain-language reason when they differ.
 */
export function checkRunsCompatibility(
  report: ReportData,
  runs: RunsData | null
): string | null {
  if (!runs) return null;

  if (report.source !== runs.source) {
    return `source differs (report is "${report.source}", runs file is "${runs.source}")`;
  }

  const reportCondIds = new Set(report.conditions.map((c) => c.id));
  const runsCondIds = new Set(runs.conditions.map((c) => c.id));
  const reportSigIds = new Set(report.signals.map((s) => s.id));
  const runsSigIds = new Set(runs.signals.map((s) => s.id));

  const missingConds = [...reportCondIds].filter((id) => !runsCondIds.has(id));
  const extraConds = [...runsCondIds].filter((id) => !reportCondIds.has(id));
  const missingSigs = [...reportSigIds].filter((id) => !runsSigIds.has(id));
  const extraSigs = [...runsSigIds].filter((id) => !reportSigIds.has(id));

  if (
    missingConds.length > 0 ||
    extraConds.length > 0 ||
    missingSigs.length > 0 ||
    extraSigs.length > 0
  ) {
    return 'the breaks or tests listed do not match the report';
  }

  const condLabel = new Map(report.conditions.map((c) => [c.id, c.label]));
  const sigLabel = new Map(report.signals.map((s) => [s.id, s.label]));

  const selectTally = tallyRuns(runs, 'select');
  let countMismatches = 0;
  let firstMismatch = '';

  for (const test of report.tests) {
    for (const cond of report.conditions) {
      const expected = test.fired[cond.id];
      if (!expected) continue;
      const [expFailed, expTotal] = expected;
      const actualTotal = selectTally.totalByCond.get(cond.id) ?? 0;
      const actualFailed = selectTally.firedBySigCond.get(test.id)?.get(cond.id) ?? 0;
      if (actualFailed !== expFailed || actualTotal !== expTotal) {
        countMismatches += 1;
        if (!firstMismatch) {
          firstMismatch = `"${sigLabel.get(test.id) ?? test.id}" on "${condLabel.get(cond.id) ?? cond.id}" is ${expFailed}/${expTotal} in the report vs ${actualFailed}/${actualTotal} in the runs file`;
        }
      }
    }
  }

  if (countMismatches > 0) {
    return countMismatches === 1
      ? `test counts differ (${firstMismatch})`
      : `${countMismatches} test counts differ (for example, ${firstMismatch})`;
  }

  const runsHasFresh = runs.runs.some((r) => r.phase === 'fresh');
  if (report.summary.checked_on_fresh_runs !== runsHasFresh) {
    return report.summary.checked_on_fresh_runs
      ? 'the report includes fresh runs, but the runs file has none'
      : 'the runs file includes fresh runs, but the report does not';
  }

  if (runsHasFresh) {
    const freshTally = tallyRuns(runs, 'fresh');
    for (const pair of report.pairs) {
      const freshEv = pair.evidence.fresh;
      if (!freshEv) continue;
      const sigId = pair.evidence.signal;
      for (const [condId, expected] of [
        [pair.a, freshEv.a],
        [pair.b, freshEv.b],
      ] as const) {
        const [expFailed, expTotal] = expected;
        const actualTotal = freshTally.totalByCond.get(condId) ?? 0;
        const actualFailed = freshTally.firedBySigCond.get(sigId)?.get(condId) ?? 0;
        if (actualFailed !== expFailed || actualTotal !== expTotal) {
          return `fresh-run counts differ ("${sigLabel.get(sigId) ?? sigId}" on "${condLabel.get(condId) ?? condId}" is ${expFailed}/${expTotal} in the report vs ${actualFailed}/${actualTotal} in the runs file)`;
        }
      }
    }
  }

  return null;
}

async function loadUrls(
  reportUrl: string,
  runsUrl: string | null,
  transport: DataTransport
): Promise<LoadedBundle> {
  const reportFileName = reportUrl.split('/').pop() || 'report.json';
  const reportText = await transport.readText(reportUrl);
  const report = parseReportJson(reportText, reportFileName);

  let runs: RunsData | null = null;
  let runsFileName: string | null = null;
  let runsMismatchWarning: string | null = null;

  if (runsUrl) {
    const candidateName = runsUrl.split('/').pop() || 'runs.json';
    try {
      const runsText = await transport.readText(runsUrl);
      const parsedRuns = parseRunsJson(runsText, candidateName);
      const reason = checkRunsCompatibility(report, parsedRuns);
      if (reason) {
        runs = null;
        runsFileName = null;
        runsMismatchWarning = `Dropped ${candidateName} because it does not match ${reportFileName}: ${reason}. Load the matching runs.json to inspect individual runs.`;
      } else {
        runs = parsedRuns;
        runsFileName = candidateName;
      }
    } catch {
      runs = null;
      runsFileName = null;
    }
  }

  return {
    report,
    runs,
    reportFileName,
    runsFileName,
    runsMismatchWarning,
  };
}

export async function loadPresetBundle(
  presetId: DatasetPresetId,
  transport: DataTransport = browserFetchTransport
): Promise<LoadedBundle> {
  const preset = DATASET_PRESETS.find((p) => p.id === presetId) ?? DATASET_PRESETS[0];
  return loadUrls(preset.reportUrl, preset.runsUrl, transport);
}

export async function loadDefaultBundle(
  transport: DataTransport = browserFetchTransport
): Promise<{ bundle: LoadedBundle; presetId: DatasetPresetId | null }> {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const customReport = params?.get('report');
  const customRuns = params?.get('runs');

  if (customReport) {
    const bundle = await loadUrls(customReport, customRuns ?? null, transport);
    return { bundle, presetId: null };
  }

  const datasetParam = params?.get('dataset');
  const presetId: DatasetPresetId = datasetParam === 'all' ? 'all' : 'answer';
  const bundle = await loadPresetBundle(presetId, transport);
  return { bundle, presetId };
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new LoadError(`Could not read ${file.name}.`));
    reader.readAsText(file);
  });
}

export async function loadFromDroppedFiles(
  files: FileList | File[],
  current: LoadedBundle | null
): Promise<LoadedBundle> {
  const list = Array.from(files);
  if (list.length === 0) {
    throw new LoadError('No files were selected.');
  }

  let nextReport: ReportData | null = null;
  let nextReportName: string | null = null;
  let nextRuns: RunsData | null = null;
  let nextRunsName: string | null = null;

  for (const file of list) {
    const text = await readFileAsText(file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LoadError(`${file.name} is not valid JSON.`);
    }

    if (isReportObject(parsed)) {
      nextReport = parseReportJson(text, file.name);
      nextReportName = file.name;
    } else if (isRunsObject(parsed)) {
      nextRuns = parseRunsJson(text, file.name);
      nextRunsName = file.name;
    } else {
      throw new LoadError(
        `${file.name} is neither a Prism report.json nor a runs.json (version 1).`
      );
    }
  }

  if (nextReport) {
    const reportName = nextReportName || 'report.json';

    // Case 1: User dropped both a new report and a new runs file.
    if (nextRuns) {
      const runsName = nextRunsName || 'runs.json';
      const reason = checkRunsCompatibility(nextReport, nextRuns);
      if (reason) {
        return {
          report: nextReport,
          runs: null,
          reportFileName: reportName,
          runsFileName: null,
          runsMismatchWarning: `Dropped ${runsName} because it does not match ${reportName}: ${reason}. Load the matching runs.json to inspect individual runs.`,
        };
      }
      return {
        report: nextReport,
        runs: nextRuns,
        reportFileName: reportName,
        runsFileName: runsName,
        runsMismatchWarning: null,
      };
    }

    // Case 2: User dropped a new report alone. Keep previous runs ONLY if every
    // test's failed/total counts match; otherwise drop the old runs and say so.
    if (current?.runs) {
      const oldRunsName = current.runsFileName || 'previous runs.json';
      const reason = checkRunsCompatibility(nextReport, current.runs);
      if (reason) {
        return {
          report: nextReport,
          runs: null,
          reportFileName: reportName,
          runsFileName: null,
          runsMismatchWarning: `Dropped the previous runs file (${oldRunsName}) because it does not match ${reportName}: ${reason}. Load the matching runs.json to inspect individual runs.`,
        };
      }
      return {
        report: nextReport,
        runs: current.runs,
        reportFileName: reportName,
        runsFileName: current.runsFileName,
        runsMismatchWarning: null,
      };
    }

    return {
      report: nextReport,
      runs: null,
      reportFileName: reportName,
      runsFileName: null,
      runsMismatchWarning: null,
    };
  }

  if (nextRuns) {
    if (!current?.report) {
      throw new LoadError(
        'Please load a report.json first (or drop report.json and runs.json together).'
      );
    }
    const runsName = nextRunsName || 'runs.json';
    const reason = checkRunsCompatibility(current.report, nextRuns);
    if (reason) {
      return {
        report: current.report,
        runs: null,
        reportFileName: current.reportFileName,
        runsFileName: null,
        runsMismatchWarning: `Did not attach ${runsName} (and cleared any previous runs) because it does not match ${current.reportFileName}: ${reason}.`,
      };
    }
    return {
      report: current.report,
      runs: nextRuns,
      reportFileName: current.reportFileName,
      runsFileName: runsName,
      runsMismatchWarning: null,
    };
  }

  throw new LoadError('Could not read a report.json or runs.json from the dropped files.');
}
