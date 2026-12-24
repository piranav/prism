import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import allReportJson from '../../public/data/all_report.json';
import allRunsJson from '../../public/data/all_runs.json';
import answerReportJson from '../../public/data/answer_report.json';
import answerRunsJson from '../../public/data/answer_runs.json';
import sampleReportJson from '../../public/data/sample_report.json';
import sampleRunsJson from '../../public/data/sample_runs.json';
import { App } from '../App';
import {
  computeWhatIfOnSelectionRuns,
  findPair,
  pickInitialPair,
} from '../data/analysis';
import { checkRunsCompatibility, loadFromDroppedFiles } from '../data/loader';
import type { LoadedBundle, ReportData, RunsData } from '../data/types';

const sampleReport = sampleReportJson as unknown as ReportData;
const sampleRuns = sampleRunsJson as unknown as RunsData;
const answerReport = answerReportJson as unknown as ReportData;
const answerRuns = answerRunsJson as unknown as RunsData;
const allReport = allReportJson as unknown as ReportData;
const allRuns = allRunsJson as unknown as RunsData;

const sampleBundle: LoadedBundle = {
  report: sampleReport,
  runs: sampleRuns,
  reportFileName: 'sample_report.json',
  runsFileName: 'sample_runs.json',
  runsMismatchWarning: null,
};

const answerBundle: LoadedBundle = {
  report: answerReport,
  runs: answerRuns,
  reportFileName: 'answer_report.json',
  runsFileName: 'answer_runs.json',
  runsMismatchWarning: null,
};

function makeFiveRepeatReportFromAnswer(): ReportData {
  // Same condition IDs and signal IDs as the 20-repeat answer_report,
  // but with 5 repeats per condition so counts differ while IDs match.
  return {
    ...answerReport,
    tests: answerReport.tests.map((test) => ({
      ...test,
      fired: Object.fromEntries(
        Object.entries(test.fired).map(([condId, [failed]]) => [
          condId,
          [Math.min(failed, 5), 5] as [number, number],
        ])
      ),
    })),
  };
}

function makeCleanRecordedBundle(): LoadedBundle {
  const report: ReportData = {
    version: 1,
    source: 'recorded',
    system: {
      name: 'Support router',
      components: ['triage', 'responder'],
      links: [['triage', 'responder']],
    },
    conditions: [
      { id: 'healthy', label: 'Healthy', component: null, what_we_did: 'Normal system.' },
      { id: 'bad_route', label: 'Wrong queue', component: 'triage', what_we_did: 'Swapped queue.' },
      { id: 'empty_reply', label: 'Empty reply', component: 'responder', what_we_did: 'Cleared body.' },
    ],
    signals: [
      { id: 'queue_ok', label: 'Queue matches ticket', checks: 'Queue ID matches.', cost: 1 },
      { id: 'body_ok', label: 'Reply has text', checks: 'Body non-empty.', cost: 1 },
    ],
    settings: { min_gap: 0.8, missed_weight: 3.0, budget: null },
    summary: {
      headline:
        '2 of 2 tests notice 2 of 2 breaks and tell apart 1 of 1 pairs, confirmed on fresh runs.',
      checked_on_fresh_runs: true,
      tests_kept: 2,
      tests_total: 2,
      cost_kept: 2,
      cost_total: 2,
      noticed: [2, 2],
      told_apart: [1, 1],
      confused: 0,
      shaky: 0,
    },
    pairs: [
      {
        a: 'healthy',
        b: 'bad_route',
        kind: 'notice',
        status: 'confirmed',
        why: '"Queue matches ticket" failed 0 of 3 runs for Healthy and 3 of 3 for Wrong queue. It held up on fresh runs: failed 0 of 3 runs for Healthy and 3 of 3 for Wrong queue.',
        evidence: {
          signal: 'queue_ok',
          select: { a: [0, 3], b: [3, 3], gap: 1.0 },
          fresh: { a: [0, 3], b: [3, 3], gap: 1.0 },
        },
      },
      {
        a: 'healthy',
        b: 'empty_reply',
        kind: 'notice',
        status: 'confirmed',
        why: '"Reply has text" failed 0 of 3 runs for Healthy and 3 of 3 for Empty reply. It held up on fresh runs: failed 0 of 3 runs for Healthy and 3 of 3 for Empty reply.',
        evidence: {
          signal: 'body_ok',
          select: { a: [0, 3], b: [3, 3], gap: 1.0 },
          fresh: { a: [0, 3], b: [3, 3], gap: 1.0 },
        },
      },
      {
        a: 'bad_route',
        b: 'empty_reply',
        kind: 'tell_apart',
        status: 'confirmed',
        why: '"Queue matches ticket" failed 3 of 3 runs for Wrong queue and 0 of 3 for Empty reply. It held up on fresh runs: failed 3 of 3 runs for Wrong queue and 0 of 3 for Empty reply.',
        evidence: {
          signal: 'queue_ok',
          select: { a: [3, 3], b: [0, 3], gap: 1.0 },
          fresh: { a: [3, 3], b: [0, 3], gap: 1.0 },
        },
      },
    ],
    tests: [
      {
        id: 'queue_ok',
        decision: 'keep',
        why: 'Without it you lose noticing Wrong queue and telling Wrong queue from Empty reply.',
        separates: [
          ['healthy', 'bad_route'],
          ['bad_route', 'empty_reply'],
        ],
        only_this: [
          ['healthy', 'bad_route'],
          ['bad_route', 'empty_reply'],
        ],
        fired: { healthy: [0, 3], bad_route: [3, 3], empty_reply: [0, 3] },
        false_alarm: false,
      },
      {
        id: 'body_ok',
        decision: 'keep',
        why: 'Without it you lose noticing Empty reply.',
        separates: [
          ['healthy', 'empty_reply'],
          ['bad_route', 'empty_reply'],
        ],
        only_this: [['healthy', 'empty_reply']],
        fired: { healthy: [0, 3], bad_route: [0, 3], empty_reply: [3, 3] },
        false_alarm: false,
      },
    ],
  };

  const runs: RunsData = {
    version: 1,
    source: 'recorded',
    system: report.system,
    conditions: report.conditions,
    signals: report.signals,
    runs: (['select', 'fresh'] as const).flatMap((phase) =>
      [0, 1, 2].flatMap((repeat) => [
        {
          condition: 'healthy',
          phase,
          repeat,
          fired: { queue_ok: false, body_ok: false },
          evidence: {},
          trace: [{ component: 'triage', input: 'Invoice', output: 'route=billing' }],
        },
        {
          condition: 'bad_route',
          phase,
          repeat,
          fired: { queue_ok: true, body_ok: false },
          evidence: { queue_ok: 'Expected queue "billing", got "general".' },
          trace: [
            { component: 'triage', input: 'Refund invoice #42', output: 'route=general' },
            { component: 'responder', input: 'route=general', output: 'Drafted answer.' },
          ],
        },
        {
          condition: 'empty_reply',
          phase,
          repeat,
          fired: { queue_ok: false, body_ok: true },
          evidence: { body_ok: 'Reply body was empty.' },
          trace: [{ component: 'responder', input: 'route=billing', output: '' }],
        },
      ])
    ),
  };

  return {
    report,
    runs,
    reportFileName: 'recorded_report.json',
    runsFileName: 'recorded_runs.json',
    runsMismatchWarning: null,
  };
}

function makeNoFreshBundle(): LoadedBundle {
  const base = makeCleanRecordedBundle();
  const report: ReportData = {
    ...base.report,
    summary: {
      ...base.report.summary,
      headline:
        '2 of 2 tests notice 2 of 2 breaks and tell apart 1 of 1 pairs, NOT yet checked on fresh runs.',
      checked_on_fresh_runs: false,
    },
    pairs: base.report.pairs.map((p) => ({
      ...p,
      status: 'unchecked',
      why: p.why.split(' It held up')[0] + ' This has not been checked on fresh runs.',
      evidence: { signal: p.evidence.signal, select: p.evidence.select },
    })),
  };
  const runs: RunsData = {
    ...base.runs!,
    runs: base.runs!.runs.filter((r) => r.phase === 'select'),
  };
  return {
    report,
    runs,
    reportFileName: 'nofresh_report.json',
    runsFileName: 'nofresh_runs.json',
    runsMismatchWarning: null,
  };
}

describe('analysis logic', () => {
  it('opens on a confused pair when one exists, else falls back cleanly', () => {
    expect(pickInitialPair(sampleReport)).toEqual(['healthy', 'writer_forgets']);
    expect(pickInitialPair(answerReport)).toEqual(['planner_drops_step', 'research_stale']);
    expect(pickInitialPair(allReport)).toEqual(['planner_drops_step', 'research_empty']);
    expect(pickInitialPair(makeCleanRecordedBundle().report)).toEqual([
      'bad_route',
      'empty_reply',
    ]);
  });

  it('finds reversed pairs and marks swapped=true', () => {
    const resolved = findPair(sampleReport, 'writer_ignores_sources', 'handoff_lost');
    expect(resolved).not.toBeNull();
    expect(resolved?.swapped).toBe(true);
    expect(resolved?.pair.status).toBe('shaky');
  });

  it('computes test switching strictly from separates lists on selection runs', () => {
    const kept = new Set(
      sampleReport.tests.filter((t) => t.decision === 'keep').map((t) => t.id)
    );
    const withoutPlan = new Set(kept);
    withoutPlan.delete('plan_complete');
    const res1 = computeWhatIfOnSelectionRuns(sampleReport, withoutPlan);
    expect(res1.newlyConfused.map((p) => [p.a, p.b])).toEqual([
      ['planner_drops_step', 'research_stale'],
    ]);

    const swappedDup = new Set(kept);
    swappedDup.delete('sources_found');
    swappedDup.add('notes_nonempty');
    const res2 = computeWhatIfOnSelectionRuns(sampleReport, swappedDup);
    expect(res2.newlyConfused).toHaveLength(0);
  });
});

describe('file loader and strict count matching', () => {
  it('verifies generated answer and all 20-repeat datasets match their runs strictly', () => {
    expect(checkRunsCompatibility(answerReport, answerRuns)).toBeNull();
    expect(checkRunsCompatibility(allReport, allRuns)).toBeNull();
    expect(checkRunsCompatibility(sampleReport, sampleRuns)).toBeNull();
  });

  it('accepts dropped matching report.json and runs.json in one batch', async () => {
    const clean = makeCleanRecordedBundle();
    const reportFile = new File([JSON.stringify(clean.report)], 'custom_report.json', {
      type: 'application/json',
    });
    const runsFile = new File([JSON.stringify(clean.runs)], 'custom_runs.json', {
      type: 'application/json',
    });
    const loaded = await loadFromDroppedFiles([reportFile, runsFile], sampleBundle);
    expect(loaded.report.system.name).toBe('Support router');
    expect(loaded.runs?.runs).toHaveLength(18);
    expect(loaded.runsMismatchWarning).toBeNull();
  });

  it('drops old 20-repeat runs and says so when a 5-repeat report with identical IDs is loaded alone', async () => {
    // 1. Start with 20-repeat report + runs loaded
    const twentyReportFile = new File([JSON.stringify(answerReport)], 'answer_20_report.json', {
      type: 'application/json',
    });
    const twentyRunsFile = new File([JSON.stringify(answerRuns)], 'answer_20_runs.json', {
      type: 'application/json',
    });
    const loaded20 = await loadFromDroppedFiles([twentyReportFile, twentyRunsFile], null);
    expect(loaded20.runs).not.toBeNull();
    expect(loaded20.runsMismatchWarning).toBeNull();

    // 2. Now drop a 5-repeat report alone (same condition IDs & signal IDs, different counts!)
    const fiveReport = makeFiveRepeatReportFromAnswer();
    const fiveReportFile = new File([JSON.stringify(fiveReport)], 'answer_5_report.json', {
      type: 'application/json',
    });
    const loaded5 = await loadFromDroppedFiles([fiveReportFile], loaded20);

    expect(loaded5.report).toEqual(fiveReport);
    expect(loaded5.runs).toBeNull();
    expect(loaded5.runsFileName).toBeNull();
    expect(loaded5.runsMismatchWarning).toMatch(/Dropped the previous runs file/i);
    expect(loaded5.runsMismatchWarning).toMatch(/answer_20_runs\.json/i);
    expect(loaded5.runsMismatchWarning).toMatch(/counts differ/i);
  });

  it('never pairs a report with mismatched runs dropped together', async () => {
    const fiveReport = makeFiveRepeatReportFromAnswer();
    const reportFile = new File([JSON.stringify(fiveReport)], 'five_report.json', {
      type: 'application/json',
    });
    const runsFile = new File([JSON.stringify(answerRuns)], 'twenty_runs.json', {
      type: 'application/json',
    });
    const loaded = await loadFromDroppedFiles([reportFile, runsFile], null);
    expect(loaded.runs).toBeNull();
    expect(loaded.runsFileName).toBeNull();
    expect(loaded.runsMismatchWarning).toMatch(/Dropped twenty_runs\.json/i);
  });

  it('rejects invalid JSON with a readable error', async () => {
    const bad = new File(['{not json'], 'broken.json', { type: 'application/json' });
    await expect(loadFromDroppedFiles([bad], sampleBundle)).rejects.toThrow(/not valid JSON/i);
  });
});

describe('Prism explanation screen', () => {
  it('shows the plain-language intro above the headline and the dataset switch buttons', () => {
    render(<App initialBundle={answerBundle} initialPreset="answer" />);

    const intro = screen.getByText(
      'We broke an AI system on purpose to see whether its tests could tell what went wrong.'
    );
    const headline = screen.getByRole('heading', { level: 1 });
    expect(intro).toBeInTheDocument();
    expect(headline).toHaveTextContent(answerReport.summary.headline);
    // Intro must precede headline in DOM order
    expect(intro.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const answerBtn = screen.getByRole('button', { name: 'Final-answer tests only' });
    const allBtn = screen.getByRole('button', { name: 'All tests' });
    expect(answerBtn).toHaveAttribute('aria-pressed', 'true');
    expect(allBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('says "Passed, so there is no failure to explain." for passed runs without evidence, and "not recorded" for failed runs without evidence', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={answerBundle} initialPreset="answer" />);

    // Open Healthy + Answer has the expected facts (1/20 failed -> 19 passed runs with evidence: {})
    await user.click(
      screen.getByRole('button', {
        name: /Answer has the expected facts on Healthy: failed \d+ of 20/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getAllByText('Passed, so there is no failure to explain.').length
    ).toBeGreaterThan(0);
    expect(
      within(dialog).queryByText(/Test evidence was not recorded for this run\./i)
    ).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
  });

  it('traps keyboard focus inside the proof panel while it is open', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={sampleBundle} />);

    const trigger = screen.getByRole('button', {
      name: /Plan has every step on Planner drops a step: failed 5 of 5/i,
    });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog');
    const closeBtn = within(dialog).getByRole('button', { name: /Close proof panel/i });
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from the first focusable element wraps to the last focusable element inside dialog
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(closeBtn);

    // Tab from the last focusable element wraps back to Close button inside dialog
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeBtn);

    // Escape closes and returns focus cleanly
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders simulated banner, system clicks, confused pair, test toggles, and failed missing-evidence proof', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={sampleBundle} />);

    expect(screen.getByText('SIMULATED DATA')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      sampleReport.summary.headline
    );

    const compareSection = document.getElementById('section-compare')!;
    expect(within(compareSection).getByText(/No test separates these/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Link from researcher to writer/i }));
    expect(screen.getByText('The writer never received the research notes.')).toBeInTheDocument();

    await user.click(
      within(compareSection).getByRole('button', {
        name: /Handoff lost vs Writer ignores sources/i,
      })
    );
    expect(
      within(compareSection).getByText(/Shaky · did not hold up on fresh runs/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: /Switch off Plan has every step/i }));
    const testsSection = document.getElementById('section-tests')!;
    expect(
      within(testsSection).getByText(/1 pair becomes confused on selection runs/i)
    ).toBeInTheDocument();

    // Failed run with missing evidence in sample_runs.json -> still says "not recorded"
    await user.click(
      screen.getByRole('button', {
        name: /Plan has every step on Planner drops a step: failed 5 of 5/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getAllByText(/Test evidence was not recorded for this run\./i).length
    ).toBeGreaterThan(0);
    expect(
      within(dialog).getAllByText(/Agent steps were not recorded for this run\./i).length
    ).toBeGreaterThan(0);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('handles dropping a 5-repeat report onto a 20-repeat session in the UI by dropping old runs and warning the user', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={answerBundle} initialPreset="answer" />);

    const fiveReport = makeFiveRepeatReportFromAnswer();
    const fiveFile = new File([JSON.stringify(fiveReport)], 'five_repeat_report.json', {
      type: 'application/json',
    });
    const input = screen.getByLabelText(/Load report\.json and runs\.json files/i);
    await user.upload(input, fiveFile);

    expect(
      screen.getByText(/Dropped the previous runs file \(answer_runs\.json\)/i)
    ).toBeInTheDocument();

    // Clicking a cell now shows that raw runs are not loaded (never shows stale 20-repeat runs)
    await user.click(
      screen.getByRole('button', {
        name: /Answer has the expected facts on Healthy: failed \d+ of 5/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Raw runs \(runs\.json\) are not loaded\./i)).toBeInTheDocument();
  });

  it('handles a recorded report with no confused pairs and renders recorded evidence & trace', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={makeCleanRecordedBundle()} />);

    expect(screen.queryByText('SIMULATED DATA')).not.toBeInTheDocument();
    expect(screen.getByText(/No confused pairs in this report\./i)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: /Queue matches ticket on Wrong queue: failed 3 of 3/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getAllByText('Expected queue "billing", got "general".')
    ).toHaveLength(3);
    expect(within(dialog).getAllByText('Refund invoice #42')).toHaveLength(3);
    expect(within(dialog).getAllByText('route=general')).toHaveLength(6);
    expect(within(dialog).getAllByText('Drafted answer.')).toHaveLength(3);
  });

  it('handles a report with no fresh runs cleanly', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={makeNoFreshBundle()} />);

    expect(screen.getByText(/Not checked on fresh runs\./i)).toBeInTheDocument();
    expect(screen.getByText(/No fresh runs were recorded in this report\./i)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: /Queue matches ticket on Wrong queue: failed 3 of 3/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    const freshTab = within(dialog).getByRole('tab', { name: /Fresh runs \(0\)/i });
    expect(freshTab).toBeDisabled();
  });
});
