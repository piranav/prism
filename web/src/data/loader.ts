/**
 * Single file-loading module for Prism.
 *
 * All network/file reads and contract validation live here so a desktop shell
 * (such as a Rust/Tauri Mac app) can swap in native file dialogs and filesystem
 * reads without touching any UI components.
 */

import type { AdviceData, LoadedBundle, ReportData, RunsData } from './types';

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

export function isAdviceObject(raw: unknown): raw is AdviceData {
  if (!isObject(raw)) return false;
  return (
    raw.version === 1 &&
    (raw.source === 'simulated' || raw.source === 'recorded') &&
    isObject(raw.system) &&
    Array.isArray(raw.conditions) &&
    Array.isArray(raw.signals) &&
    Array.isArray(raw.have) &&
    Array.isArray(raw.mixups) &&
    isObject(raw.told_apart) &&
    isObject(raw.noticed)
  );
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

export function parseAdviceJson(text: string, fileName = 'advice.json'): AdviceData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LoadError(`${fileName} is not valid JSON.`);
  }
  if (!isAdviceObject(parsed)) {
    throw new LoadError(
      `${fileName} does not match the Prism advice.json format (expected version 1 with mixups, have, told_apart, and noticed).`
    );
  }
  return {
    ...parsed,
    issues: Array.isArray(parsed.issues) ? parsed.issues : [],
    same_step: Array.isArray(parsed.same_step) ? parsed.same_step : [],
  };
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

function sameIdSet(a: { id: string }[], b: { id: string }[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((x) => x.id));
  return b.every((x) => setA.has(x.id));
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
 */
export function checkRunsCompatibility(
  report: ReportData,
  runs: RunsData | null
): string | null {
  if (!runs) return null;

  if (report.source !== runs.source) {
    return `source differs (report is "${report.source}", runs file is "${runs.source}")`;
  }

  if (
    !sameIdSet(report.conditions, runs.conditions) ||
    !sameIdSet(report.signals, runs.signals)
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

/**
 * Strictly verify that a runs file matches an advice file across source, IDs,
 * and every test/fix selection and fresh count in mixups.
 */
export function checkAdviceRunsCompatibility(
  advice: AdviceData,
  runs: RunsData | null
): string | null {
  if (!runs) return null;

  if (advice.source !== runs.source) {
    return `source differs (advice is "${advice.source}", runs file is "${runs.source}")`;
  }

  if (
    !sameIdSet(advice.conditions, runs.conditions) ||
    !sameIdSet(advice.signals, runs.signals)
  ) {
    return 'the breaks or tests listed do not match advice.json';
  }

  const selectTally = tallyRuns(runs, 'select');
  const freshTally = tallyRuns(runs, 'fresh');

  const checkCount = (
    phase: 'select' | 'fresh',
    sigId: string,
    condId: string,
    [expFailed, expTotal]: [number, number]
  ): string | null => {
    const tally = phase === 'select' ? selectTally : freshTally;
    const actualTotal = tally.totalByCond.get(condId) ?? 0;
    const actualFailed = tally.firedBySigCond.get(sigId)?.get(condId) ?? 0;
    if (actualFailed !== expFailed || actualTotal !== expTotal) {
      return `test counts differ (${phase} "${sigId}" on "${condId}" is ${expFailed}/${expTotal} in advice vs ${actualFailed}/${actualTotal} in runs)`;
    }
    return null;
  };

  for (const mixup of advice.mixups) {
    for (const t of mixup.tests) {
      const m1 = checkCount('select', t.id, mixup.a, t.a.select);
      if (m1) return m1;
      const m2 = checkCount('fresh', t.id, mixup.a, t.a.fresh);
      if (m2) return m2;
      const m3 = checkCount('select', t.id, mixup.b, t.b.select);
      if (m3) return m3;
      const m4 = checkCount('fresh', t.id, mixup.b, t.b.fresh);
      if (m4) return m4;
    }
    if (mixup.fix) {
      const f = mixup.fix;
      const m1 = checkCount('select', f.check, mixup.a, f.a.select);
      if (m1) return m1;
      const m2 = checkCount('fresh', f.check, mixup.a, f.a.fresh);
      if (m2) return m2;
      const m3 = checkCount('select', f.check, mixup.b, f.b.select);
      if (m3) return m3;
      const m4 = checkCount('fresh', f.check, mixup.b, f.b.fresh);
      if (m4) return m4;
    }
  }

  return null;
}

/**
 * Strictly verify that advice.json and report.json belong to the same experiment.
 */
export function checkAdviceReportCompatibility(
  advice: AdviceData,
  report: ReportData
): string | null {
  if (advice.source !== report.source) {
    return `source differs (advice is "${advice.source}", report is "${report.source}")`;
  }
  if (
    !sameIdSet(advice.conditions, report.conditions) ||
    !sameIdSet(advice.signals, report.signals)
  ) {
    return 'the breaks or tests listed do not match between advice and report';
  }
  const testMap = new Map(report.tests.map((t) => [t.id, t]));
  for (const mixup of advice.mixups) {
    for (const t of mixup.tests) {
      const repTest = testMap.get(t.id);
      if (!repTest) return `test "${t.id}" is missing from report.json`;
      for (const [condId, exp] of [
        [mixup.a, t.a.select],
        [mixup.b, t.b.select],
      ] as const) {
        const repCount = repTest.fired[condId];
        if (!repCount || repCount[0] !== exp[0] || repCount[1] !== exp[1]) {
          return `test counts differ between advice and report for "${t.id}" on "${condId}"`;
        }
      }
    }
  }
  return null;
}

export function getModelName(bundle: LoadedBundle): string | null {
  const candidates = [
    bundle.advice?.model,
    bundle.advice?.system.model,
    bundle.report?.model,
    bundle.report?.system.model,
    bundle.runs?.model,
    bundle.runs?.system.model,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

async function tryReadText(transport: DataTransport, url: string): Promise<string | null> {
  try {
    return await transport.readText(url);
  } catch {
    return null;
  }
}

export async function loadDefaultBundle(
  transport: DataTransport = browserFetchTransport
): Promise<LoadedBundle> {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const adviceUrl = params?.get('advice') || './data/advice.json';
  const reportUrl = params?.get('report') || './data/report.json';
  const runsUrl = params?.get('runs') || './data/runs.json';

  const [adviceText, reportText, runsText] = await Promise.all([
    tryReadText(transport, adviceUrl),
    tryReadText(transport, reportUrl),
    tryReadText(transport, runsUrl),
  ]);

  const adviceFileName = adviceText ? adviceUrl.split('/').pop() || 'advice.json' : null;
  const reportFileName = reportText ? reportUrl.split('/').pop() || 'report.json' : null;
  const runsFileName = runsText ? runsUrl.split('/').pop() || 'runs.json' : null;

  const advice = adviceText ? parseAdviceJson(adviceText, adviceFileName!) : null;
  const report = reportText ? parseReportJson(reportText, reportFileName!) : null;
  let runs = runsText ? parseRunsJson(runsText, runsFileName!) : null;
  let finalRunsName = runsFileName;
  const warnings: string[] = [];

  if (!advice && !report) {
    throw new LoadError(
      'Could not load advice.json or report.json from ./data/. Drop Prism JSON files onto the page to inspect them.'
    );
  }

  let finalAdvice = advice;
  let finalAdviceName = adviceFileName;
  if (finalAdvice && report) {
    const reason = checkAdviceReportCompatibility(finalAdvice, report);
    if (reason) {
      warnings.push(`Dropped ${finalAdviceName} because it does not match ${reportFileName}: ${reason}.`);
      finalAdvice = null;
      finalAdviceName = null;
    }
  }

  if (runs) {
    const reportReason = report ? checkRunsCompatibility(report, runs) : null;
    const adviceReason = finalAdvice ? checkAdviceRunsCompatibility(finalAdvice, runs) : null;
    const reason = reportReason || adviceReason;
    if (reason) {
      warnings.push(
        `Dropped ${finalRunsName} because it does not match ${reportFileName || finalAdviceName}: ${reason}. Load the matching runs.json to inspect individual runs.`
      );
      runs = null;
      finalRunsName = null;
    }
  }

  return {
    advice: finalAdvice,
    report,
    runs,
    adviceFileName: finalAdviceName,
    reportFileName,
    runsFileName: finalRunsName,
    warnings,
  };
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

  let nextAdvice: AdviceData | null = null;
  let nextAdviceName: string | null = null;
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

    if (isAdviceObject(parsed)) {
      nextAdvice = parseAdviceJson(text, file.name);
      nextAdviceName = file.name;
    } else if (isReportObject(parsed)) {
      nextReport = parseReportJson(text, file.name);
      nextReportName = file.name;
    } else if (isRunsObject(parsed)) {
      nextRuns = parseRunsJson(text, file.name);
      nextRunsName = file.name;
    } else {
      throw new LoadError(
        `${file.name} is not a Prism advice.json, report.json, or runs.json (version 1).`
      );
    }
  }

  const warnings: string[] = [];

  // Determine the new primary advice/report pair.
  let finalAdvice = nextAdvice;
  let finalAdviceName = nextAdviceName;
  let finalReport = nextReport;
  let finalReportName = nextReportName;

  if (nextReport && !nextAdvice && current?.advice) {
    const reason = checkAdviceReportCompatibility(current.advice, nextReport);
    if (!reason) {
      finalAdvice = current.advice;
      finalAdviceName = current.adviceFileName;
    } else {
      warnings.push(
        `Cleared the previous advice file (${current.adviceFileName || 'advice.json'}) because it does not match ${nextReportName}: ${reason}.`
      );
    }
  } else if (nextAdvice && !nextReport && current?.report) {
    const reason = checkAdviceReportCompatibility(nextAdvice, current.report);
    if (!reason) {
      finalReport = current.report;
      finalReportName = current.reportFileName;
    } else {
      warnings.push(
        `Cleared the previous report file (${current.reportFileName || 'report.json'}) because it does not match ${nextAdviceName}: ${reason}.`
      );
    }
  } else if (nextAdvice && nextReport) {
    const reason = checkAdviceReportCompatibility(nextAdvice, nextReport);
    if (reason) {
      warnings.push(
        `Dropped ${nextAdviceName} because it does not match ${nextReportName}: ${reason}.`
      );
      finalAdvice = null;
      finalAdviceName = null;
    }
  } else if (!nextAdvice && !nextReport) {
    // Runs-only drop: attach to existing advice/report.
    if (!current?.report && !current?.advice) {
      throw new LoadError(
        'Please load an advice.json or report.json first (or drop them together with runs.json).'
      );
    }
    finalAdvice = current.advice;
    finalAdviceName = current.adviceFileName;
    finalReport = current.report;
    finalReportName = current.reportFileName;
  }

  // Validate runs strictly against the final report and/or advice.
  let finalRuns: RunsData | null = null;
  let finalRunsName: string | null = null;
  const anchorName = finalReportName || finalAdviceName || 'this report';

  if (nextRuns) {
    const reportReason = finalReport ? checkRunsCompatibility(finalReport, nextRuns) : null;
    const adviceReason = finalAdvice ? checkAdviceRunsCompatibility(finalAdvice, nextRuns) : null;
    const reason = reportReason || adviceReason;
    if (reason) {
      warnings.push(
        `Dropped ${nextRunsName} because it does not match ${anchorName}: ${reason}. Load the matching runs.json to inspect individual runs.`
      );
    } else {
      finalRuns = nextRuns;
      finalRunsName = nextRunsName;
    }
  } else if (current?.runs) {
    const oldRunsName = current.runsFileName || 'previous runs.json';
    const reportReason = finalReport ? checkRunsCompatibility(finalReport, current.runs) : null;
    const adviceReason = finalAdvice ? checkAdviceRunsCompatibility(finalAdvice, current.runs) : null;
    const reason = reportReason || adviceReason;
    if (reason) {
      warnings.push(
        `Dropped the previous runs file (${oldRunsName}) because it does not match ${anchorName}: ${reason}. Load the matching runs.json to inspect individual runs.`
      );
    } else {
      finalRuns = current.runs;
      finalRunsName = current.runsFileName;
    }
  }

  return {
    advice: finalAdvice,
    report: finalReport,
    runs: finalRuns,
    adviceFileName: finalAdviceName,
    reportFileName: finalReportName,
    runsFileName: finalRunsName,
    warnings,
  };
}
