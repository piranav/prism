/**
 * Single file-loading module for Prism.
 *
 * All network/file reads and contract validation live here so a desktop shell
 * (such as a Rust/Tauri Mac app) can swap in native file dialogs and filesystem
 * reads without touching any UI components.
 */

import type { LoadedBundle, ReportData, RunsData } from './types';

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

export function checkRunsCompatibility(
  report: ReportData,
  runs: RunsData | null
): string | null {
  if (!runs) return null;
  const reportCondIds = new Set(report.conditions.map((c) => c.id));
  const runsCondIds = new Set(runs.conditions.map((c) => c.id));
  const reportSigIds = new Set(report.signals.map((s) => s.id));
  const runsSigIds = new Set(runs.signals.map((s) => s.id));

  const missingConds = [...reportCondIds].filter((id) => !runsCondIds.has(id));
  const missingSigs = [...reportSigIds].filter((id) => !runsSigIds.has(id));

  if (missingConds.length > 0 || missingSigs.length > 0) {
    return `The loaded runs file does not match all breaks or tests in this report (${missingConds.length} missing breaks, ${missingSigs.length} missing tests). Load the matching runs.json to inspect every run.`;
  }
  if (report.source !== runs.source) {
    return `Notice: report source is "${report.source}" while runs file source is "${runs.source}".`;
  }
  return null;
}

export async function loadDefaultBundle(
  transport: DataTransport = browserFetchTransport
): Promise<LoadedBundle> {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const reportUrl = params?.get('report') || './data/sample_report.json';
  const runsUrl = params?.get('runs') || './data/sample_runs.json';

  const reportText = await transport.readText(reportUrl);
  const report = parseReportJson(reportText, reportUrl.split('/').pop() || 'sample_report.json');

  let runs: RunsData | null = null;
  let runsFileName: string | null = null;
  try {
    const runsText = await transport.readText(runsUrl);
    runs = parseRunsJson(runsText, runsUrl.split('/').pop() || 'sample_runs.json');
    runsFileName = runsUrl.split('/').pop() || 'sample_runs.json';
  } catch {
    runs = null;
    runsFileName = null;
  }

  return {
    report,
    runs,
    reportFileName: reportUrl.split('/').pop() || 'sample_report.json',
    runsFileName,
    runsMismatchWarning: checkRunsCompatibility(report, runs),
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
    // If the user loaded a new report without a new runs file, only keep old runs
    // if they are fully compatible; otherwise clear old runs to avoid stale proof.
    let finalRuns = nextRuns;
    let finalRunsName = nextRunsName;
    if (!finalRuns && current?.runs) {
      const warning = checkRunsCompatibility(nextReport, current.runs);
      if (!warning) {
        finalRuns = current.runs;
        finalRunsName = current.runsFileName;
      }
    }
    return {
      report: nextReport,
      runs: finalRuns,
      reportFileName: nextReportName || 'report.json',
      runsFileName: finalRunsName,
      runsMismatchWarning: checkRunsCompatibility(nextReport, finalRuns),
    };
  }

  if (nextRuns) {
    if (!current?.report) {
      throw new LoadError(
        'Please load a report.json first (or drop report.json and runs.json together).'
      );
    }
    return {
      report: current.report,
      runs: nextRuns,
      reportFileName: current.reportFileName,
      runsFileName: nextRunsName || 'runs.json',
      runsMismatchWarning: checkRunsCompatibility(current.report, nextRuns),
    };
  }

  throw new LoadError('Could not read a report.json or runs.json from the dropped files.');
}
