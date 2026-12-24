import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import sampleReportJson from '../../public/data/sample_report.json';
import sampleRunsJson from '../../public/data/sample_runs.json';
import { App } from '../App';
import {
  computeWhatIfOnSelectionRuns,
  findPair,
  pickInitialPair,
} from '../data/analysis';
import { loadFromDroppedFiles } from '../data/loader';
import type { LoadedBundle, ReportData, RunsData } from '../data/types';

const sampleReport = sampleReportJson as unknown as ReportData;
const sampleRuns = sampleRunsJson as unknown as RunsData;

const sampleBundle: LoadedBundle = {
  report: sampleReport,
  runs: sampleRuns,
  reportFileName: 'sample_report.json',
  runsFileName: 'sample_runs.json',
  runsMismatchWarning: null,
};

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
    runs: [
      {
        condition: 'bad_route',
        phase: 'select',
        repeat: 0,
        fired: { queue_ok: true, body_ok: false },
        evidence: { queue_ok: 'Expected queue "billing", got "general".' },
        trace: [
          { component: 'triage', input: 'Refund invoice #42', output: 'route=general' },
          { component: 'responder', input: 'route=general', output: 'Drafted answer.' },
        ],
      },
    ],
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
  return {
    report,
    runs: base.runs,
    reportFileName: 'nofresh_report.json',
    runsFileName: 'nofresh_runs.json',
    runsMismatchWarning: null,
  };
}

describe('analysis logic', () => {
  it('opens on a confused pair when one exists, else falls back cleanly', () => {
    expect(pickInitialPair(sampleReport)).toEqual(['healthy', 'writer_forgets']);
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

    // Replacing sources_found with its duplicate notes_nonempty keeps 0 newly confused pairs
    const swappedDup = new Set(kept);
    swappedDup.delete('sources_found');
    swappedDup.add('notes_nonempty');
    const res2 = computeWhatIfOnSelectionRuns(sampleReport, swappedDup);
    expect(res2.newlyConfused).toHaveLength(0);
  });
});

describe('file loader', () => {
  it('accepts dropped report.json and runs.json in one batch', async () => {
    const clean = makeCleanRecordedBundle();
    const reportFile = new File([JSON.stringify(clean.report)], 'custom_report.json', {
      type: 'application/json',
    });
    const runsFile = new File([JSON.stringify(clean.runs)], 'custom_runs.json', {
      type: 'application/json',
    });
    const loaded = await loadFromDroppedFiles([reportFile, runsFile], sampleBundle);
    expect(loaded.report.system.name).toBe('Support router');
    expect(loaded.runs?.runs).toHaveLength(1);
    expect(loaded.runsMismatchWarning).toBeNull();
  });

  it('rejects invalid JSON with a readable error', async () => {
    const bad = new File(['{not json'], 'broken.json', { type: 'application/json' });
    await expect(loadFromDroppedFiles([bad], sampleBundle)).rejects.toThrow(/not valid JSON/i);
  });
});

describe('Prism explanation screen', () => {
  it('renders simulated banner, headline, system clicks, confused pair, test toggles, and missing-evidence proof', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={sampleBundle} />);

    // 1. Simulated banner & headline
    expect(screen.getByText('SIMULATED DATA')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      sampleReport.summary.headline
    );

    // 4. Opens on confused pair with verbatim why
    const compareSection = document.getElementById('section-compare')!;
    expect(within(compareSection).getByText(/No test separates these/i)).toBeInTheDocument();

    // 2. Click link researcher->writer in system diagram
    await user.click(screen.getByRole('button', { name: /Link from researcher to writer/i }));
    expect(screen.getByText('The writer never received the research notes.')).toBeInTheDocument();

    // 4b. Jump to shaky pair and verify shaky wording (never looks like confirmed)
    await user.click(
      within(compareSection).getByRole('button', {
        name: /Handoff lost vs Writer ignores sources/i,
      })
    );
    expect(
      within(compareSection).getByText(/Shaky · did not hold up on fresh runs/i)
    ).toBeInTheDocument();
    expect(
      within(compareSection).getByText(/But it did not hold up on fresh runs/i)
    ).toBeInTheDocument();

    // 5. Switch off Plan has every step -> Planner drops a step vs Search returns old pages becomes confused
    await user.click(screen.getByRole('switch', { name: /Switch off Plan has every step/i }));
    const testsSection = document.getElementById('section-tests')!;
    expect(
      within(testsSection).getByText(/1 pair becomes confused on selection runs/i)
    ).toBeInTheDocument();
    expect(
      within(testsSection).getByRole('button', {
        name: /Planner drops a step vs Search returns old pages/i,
      })
    ).toBeInTheDocument();

    // 3 & 6. Click a grid cell -> opens Proof drawer and notes missing evidence/trace
    await user.click(
      screen.getByRole('button', {
        name: /Plan has every step on Planner drops a step: failed 5 of 5/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('THE PROOF')).toBeInTheDocument();
    expect(
      within(dialog).getAllByText(/Test evidence was not recorded for this run\./i).length
    ).toBeGreaterThan(0);
    expect(
      within(dialog).getAllByText(/Agent steps were not recorded for this run\./i).length
    ).toBeGreaterThan(0);

    // Close drawer with Escape
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
      within(dialog).getByText('Expected queue "billing", got "general".')
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Refund invoice #42')).toBeInTheDocument();
    expect(within(dialog).getAllByText('route=general')).toHaveLength(2);
    expect(within(dialog).getByText('Drafted answer.')).toBeInTheDocument();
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
