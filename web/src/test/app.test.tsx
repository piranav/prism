import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import resultsAdviceJson from '../../../results/advice.json';
import resultsReportJson from '../../../results/report.json';
import resultsRunsJson from '../../../results/runs.json';
import sampleReportJson from '../../../examples/sample_report.json';
import sampleRunsJson from '../../../examples/sample_runs.json';
import { App } from '../App';
import {
  computeWhatIfOnSelectionRuns,
  findPair,
  pickInitialPair,
} from '../data/analysis';
import {
  checkAdviceReportCompatibility,
  checkAdviceRunsCompatibility,
  checkRunsCompatibility,
  loadFromDroppedFiles,
} from '../data/loader';
import type { AdviceData, LoadedBundle, ReportData, RunsData } from '../data/types';

const resultsAdvice = resultsAdviceJson as unknown as AdviceData;
const resultsReport = resultsReportJson as unknown as ReportData;
const resultsRuns = resultsRunsJson as unknown as RunsData;
const sampleReport = sampleReportJson as unknown as ReportData;
const sampleRuns = sampleRunsJson as unknown as RunsData;

const defaultBundle: LoadedBundle = {
  advice: resultsAdvice,
  report: resultsReport,
  runs: resultsRuns,
  adviceFileName: 'advice.json',
  reportFileName: 'report.json',
  runsFileName: 'runs.json',
  warnings: [],
};

const sampleBundle: LoadedBundle = {
  advice: null,
  report: sampleReport,
  runs: sampleRuns,
  adviceFileName: null,
  reportFileName: 'sample_report.json',
  runsFileName: 'sample_runs.json',
  warnings: [],
};

function makeFiveRepeatReportFromResults(): ReportData {
  return {
    ...resultsReport,
    tests: resultsReport.tests.map((test) => ({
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

describe('results data and strict matching', () => {
  it('validates that real results/{advice,report,runs}.json match each other strictly', () => {
    expect(checkRunsCompatibility(resultsReport, resultsRuns)).toBeNull();
    expect(checkAdviceRunsCompatibility(resultsAdvice, resultsRuns)).toBeNull();
    expect(checkAdviceReportCompatibility(resultsAdvice, resultsReport)).toBeNull();
  });

  it('drops old 20-repeat runs when a 5-repeat report with identical IDs is dropped alone', async () => {
    const fiveReport = makeFiveRepeatReportFromResults();
    const file = new File([JSON.stringify(fiveReport)], 'five_repeat_report.json', {
      type: 'application/json',
    });

    const next = await loadFromDroppedFiles([file], defaultBundle);
    expect(next.report).toEqual(fiveReport);
    expect(next.runs).toBeNull();
    expect(next.runsFileName).toBeNull();
    expect(next.advice).toBeNull();
    expect(next.warnings.some((w) => /Dropped the previous runs file/i.test(w))).toBe(true);
  });

  it('never pairs a report with mismatched runs dropped together', async () => {
    const fiveReport = makeFiveRepeatReportFromResults();
    const reportFile = new File([JSON.stringify(fiveReport)], 'five_report.json', {
      type: 'application/json',
    });
    const runsFile = new File([JSON.stringify(resultsRuns)], 'twenty_runs.json', {
      type: 'application/json',
    });
    const next = await loadFromDroppedFiles([reportFile, runsFile], null);
    expect(next.runs).toBeNull();
    expect(next.warnings.some((w) => /Dropped twenty_runs\.json/i.test(w))).toBe(true);
  });

  it('rejects invalid JSON with a clear error', async () => {
    const bad = new File(['{bad'], 'broken.json', { type: 'application/json' });
    await expect(loadFromDroppedFiles([bad], defaultBundle)).rejects.toThrow(/not valid JSON/i);
  });
});

describe('analysis helpers', () => {
  it('picks a confused pair first when present', () => {
    expect(pickInitialPair(sampleReport)).toEqual(['healthy', 'writer_forgets']);
  });

  it('finds reversed pairs and marks swapped=true', () => {
    const resolved = findPair(sampleReport, 'writer_ignores_sources', 'handoff_lost');
    expect(resolved?.swapped).toBe(true);
    expect(resolved?.pair.status).toBe('shaky');
  });

  it('computes what-if toggling strictly from separates lists on selection runs', () => {
    const kept = new Set(
      sampleReport.tests.filter((t) => t.decision === 'keep').map((t) => t.id)
    );
    const withoutPlan = new Set(kept);
    withoutPlan.delete('plan_complete');
    const res = computeWhatIfOnSelectionRuns(sampleReport, withoutPlan);
    expect(res.newlyConfused.map((p) => [p.a, p.b])).toEqual([
      ['planner_drops_step', 'research_stale'],
    ]);
  });
});

describe('first screen story (advice.json)', () => {
  it('opens on mixups[0], matches all numbers and text in results/advice.json, switches mix-ups, and opens proof runs from counts', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={defaultBundle} />);

    // Recorded data: no simulated banner, no fake model name, no simulated switcher
    expect(screen.queryByText('SIMULATED DATA')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Final-answer tests only' })).not.toBeInTheDocument();

    // 1. Headline
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      "When your agent fails like this, you won't know what to fix."
    );

    // 2. Your user gets this answer (same_output === true)
    expect(screen.getByText('What are the opening time and the loan period?')).toBeInTheDocument();
    expect(screen.getByText('- The information is unavailable.')).toBeInTheDocument();

    // 3. Your tests say this (same_tests === true)
    const testsSection = screen.getByRole('region', { name: 'Your tests say this' });
    expect(within(testsSection).getByText('Answer has the expected facts')).toBeInTheDocument();
    expect(within(testsSection).getByText('Answer cites a source')).toBeInTheDocument();

    // 4. It could be either of these (causes, fixes, plain-word counts)
    const causesSection = screen.getByRole('region', { name: 'It could be either of these' });
    expect(within(causesSection).getByText('The search found nothing')).toBeInTheDocument();
    expect(within(causesSection).getByText('Fix the search')).toBeInTheDocument();
    expect(within(causesSection).getByText('The facts were found, then lost')).toBeInTheDocument();
    expect(within(causesSection).getByText('Fix the handoff to the writer')).toBeInTheDocument();
    expect(within(causesSection).getAllByText('failed 20 of 20 times').length).toBeGreaterThan(0);

    // 5. Add this check, and you'll know
    const fixSection = screen.getByRole('region', {
      name: "Add this check, and you'll know",
    });
    expect(within(fixSection).getByText('Research covers the question')).toBeInTheDocument();
    expect(
      within(fixSection).getByText('There is a note for every asked topic.')
    ).toBeInTheDocument();
    expect(within(fixSection).getByText('If it fails')).toBeInTheDocument();
    expect(within(fixSection).getByText('If it passes')).toBeInTheDocument();
    expect(within(fixSection).getByText('Fix the search')).toBeInTheDocument();
    expect(within(fixSection).getByText('Fix the handoff to the writer')).toBeInTheDocument();

    // Clicking a count on the first screen opens actual runs in the Proof drawer
    await user.click(
      within(fixSection).getByRole('button', { name: /^failed 20 of 20 times$/i })
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Research covers the question')).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/Failed 20\/20 selection runs/i);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // 6. Your tests mix up 3 more problems like this -> pick mix-up #4 (same_output === false)
    await user.click(
      screen.getByRole('button', {
        name: /Your tests mix up 3 more problems like this/i,
      })
    );
    await user.click(
      screen.getByRole('button', {
        name: /The planner skipped a step vs\. The search found old pages/i,
      })
    );

    // Mix-up #4 has same_output: false -> both answers shown, must NOT claim same answer
    const answerBlock = screen.getByRole('region', { name: 'Your user gets this answer' });
    expect(within(answerBlock).getByText(/Opening time: 9 a\.m\./i)).toBeInTheDocument();
    expect(within(answerBlock).getByText(/opening time: 10 a\.m\./i)).toBeInTheDocument();
    expect(within(answerBlock).queryByText(/Same answer in both failures/i)).not.toBeInTheDocument();
    expect(within(answerBlock).getByText(/Different answers on this repeat/i)).toBeInTheDocument();

    // Behind it: "Show me the proof" opens the full report view (grid, tests, compare)
    const showProofButtons = screen.getAllByRole('button', { name: 'Show me the proof' });
    await user.click(showProofButtons[showProofButtons.length - 1]);
    expect(document.getElementById('section-grid')).toBeInTheDocument();
    expect(document.getElementById('section-tests')).toBeInTheDocument();
  });

  it('handles same_tests=false by showing both sides separately', () => {
    const base = resultsAdvice.mixups[0];
    const diffTestsAdvice: AdviceData = {
      ...resultsAdvice,
      mixups: [
        {
          ...base,
          example: {
            ...base.example!,
            a: { ...base.example!.a, failed: ['final_correct'] },
            b: { ...base.example!.b, failed: ['cites_source'] },
            same_tests: false,
          },
        },
      ],
    };
    render(
      <App
        initialBundle={{
          ...defaultBundle,
          advice: diffTestsAdvice,
        }}
      />
    );
    const testsSection = screen.getByRole('region', { name: 'Your tests say this' });
    expect(within(testsSection).getByText('The search found nothing')).toBeInTheDocument();
    expect(within(testsSection).getByText('The facts were found, then lost')).toBeInTheDocument();
    expect(within(testsSection).getByText('Answer has the expected facts')).toBeInTheDocument();
    expect(within(testsSection).getByText('Answer cites a source')).toBeInTheDocument();
  });

  it('handles unnoticed failures ("Your tests miss this completely.")', () => {
    const base = resultsAdvice.mixups[0];
    const unnoticedAdvice: AdviceData = {
      ...resultsAdvice,
      mixups: [
        {
          ...base,
          a: 'healthy',
          b: 'writer_forgets',
          kind: 'unnoticed',
          example: {
            phase: 'select',
            repeat: 0,
            a: { input: 'Q?', output: '- A', failed: [] },
            b: { input: 'Q?', output: 'A without bullets', failed: [] },
            same_tests: true,
            same_output: false,
          },
        },
      ],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: unnoticedAdvice }} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your tests miss this completely.'
    );
    expect(screen.getByText(/None of your tests failed/i)).toBeInTheDocument();
  });

  it('handles fix: null ("None of your checks can tell these apart yet.")', () => {
    const noFixAdvice: AdviceData = {
      ...resultsAdvice,
      mixups: [{ ...resultsAdvice.mixups[0], fix: null }],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: noFixAdvice }} />);

    expect(
      screen.getByText('None of your checks can tell these apart yet.')
    ).toBeInTheDocument();
  });

  it('handles no mix-ups at all cleanly', () => {
    const cleanAdvice: AdviceData = {
      ...resultsAdvice,
      add: [],
      told_apart: { now: 15, after: 15, of: 15 },
      noticed: { now: 6, after: 6, of: 6 },
      mixups: [],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: cleanAdvice }} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your tests already tell every failure apart.'
    );
    expect(screen.getByText(/15 of 15/i)).toBeInTheDocument();
  });

  it('shows the model name only when present and shows Simulated banner for simulated data', () => {
    const withModelAndSim: AdviceData = {
      ...resultsAdvice,
      source: 'simulated',
      model: 'gpt-4o-mini',
    };
    render(
      <App
        initialBundle={{
          ...defaultBundle,
          advice: withModelAndSim,
          report: { ...resultsReport, source: 'simulated', model: 'gpt-4o-mini' },
          runs: null,
        }}
      />
    );
    expect(screen.getByText('SIMULATED DATA')).toBeInTheDocument();
    expect(screen.getAllByText('gpt-4o-mini').length).toBeGreaterThan(0);
  });
});

describe('proof drawer details and focus trap', () => {
  it('shows passed copy for passed runs without evidence, keeps not recorded for failed runs without evidence, and traps focus', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={defaultBundle} />);

    // Open a passed check count on mixups[0] (Research covers the question under handoff_lost: 0/20 failed)
    const fixSection = screen.getByRole('region', {
      name: "Add this check, and you'll know",
    });
    await user.click(
      within(fixSection).getByRole('button', { name: /^passed 20 of 20 times/i })
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getAllByText('Passed, so there is no failure to explain.').length
    ).toBeGreaterThan(0);

    // Focus trap check
    const closeBtn = within(dialog).getByRole('button', { name: /Close proof panel/i });
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(closeBtn);
    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps "not recorded" for failed runs without evidence in report-only simulated datasets', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={sampleBundle} />);

    expect(screen.getByText('SIMULATED DATA')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', {
        name: /Plan has every step on Planner drops a step: failed 5 of 5/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getAllByText('Test evidence was not recorded for this run.').length
    ).toBeGreaterThan(0);
  });
});
