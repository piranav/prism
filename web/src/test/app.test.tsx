import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import resultsAdviceJson from '../../../results/advice.json';
import resultsReportJson from '../../../results/report.json';
import resultsRunsJson from '../../../results/runs.json';
import sampleReportJson from '../../../examples/sample_report.json';
import sampleRunsJson from '../../../examples/sample_runs.json';
import { App } from '../App';
import {
  computeWhatIfOnSelectionRuns,
  findPair,
  formatAnswerText,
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

function makeGroupedPartlySolvedAdvice(): AdviceData {
  const baseMixup0 = resultsAdvice.mixups[0];
  const baseMixup1 = resultsAdvice.mixups[1];
  return {
    ...resultsAdvice,
    conditions: [
      ...resultsAdvice.conditions,
      {
        id: 'planner_extra_step',
        label: 'Planner repeats a step',
        component: 'planner',
        what_we_did: 'Duplicated a step.',
        cause: 'The planner repeated a step',
        fix: 'Deduplicate plan steps',
      },
    ],
    signals: [
      ...resultsAdvice.signals,
      {
        id: 'check_one',
        label: 'Check one',
        checks: 'Checks first planner issue.',
        cost: 1,
        code: 'def check_one(trace):\n    return True',
      },
      {
        id: 'check_two',
        label: 'Check two',
        checks: 'Checks second planner issue.',
        cost: 1,
      },
    ],
    add: [
      { check: 'check_one', solves: [['planner_drops_step', 'writer_ignores_sources']] },
      { check: 'check_two', solves: [['planner_extra_step', 'writer_ignores_sources']] },
    ],
    mixups: [
      {
        ...baseMixup0,
        a: 'planner_drops_step',
        b: 'writer_ignores_sources',
        fix: {
          check: 'check_one',
          if_fails: 'planner_drops_step',
          if_passes: 'writer_ignores_sources',
          a: { select: [20, 20], fresh: [20, 20] },
          b: { select: [0, 20], fresh: [0, 20] },
        },
      },
      {
        ...baseMixup1,
        a: 'planner_extra_step',
        b: 'writer_ignores_sources',
        fix: {
          check: 'check_two',
          if_fails: 'planner_extra_step',
          if_passes: 'writer_ignores_sources',
          a: { select: [20, 20], fresh: [20, 20] },
          b: { select: [0, 20], fresh: [0, 20] },
        },
      },
    ],
    issues: [
      {
        kind: 'mixed_up',
        a: {
          component: 'planner',
          conditions: ['planner_drops_step', 'planner_extra_step'],
        },
        b: {
          component: 'writer',
          conditions: ['writer_ignores_sources'],
        },
        mixups: [0, 1],
        checks: ['check_one', 'check_two'],
        unsolved: 0,
      },
    ],
    same_step: [],
  };
}

describe('results data, formatting, and strict matching', () => {
  it('validates that real results/{advice,report,runs}.json match strictly', () => {
    expect(checkRunsCompatibility(resultsReport, resultsRuns)).toBeNull();
    expect(checkAdviceRunsCompatibility(resultsAdvice, resultsRuns)).toBeNull();
    expect(checkAdviceReportCompatibility(resultsAdvice, resultsReport)).toBeNull();
  });

  it('trims leading "- " only when an answer is a single line', () => {
    expect(formatAnswerText('- The information is unavailable.')).toBe(
      'The information is unavailable.'
    );
    expect(formatAnswerText('- Line one\n- Line two')).toBe('- Line one\n- Line two');
  });

  it('drops old 20-repeat runs when a 5-repeat report with identical IDs is loaded alone', async () => {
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

  it('preserves analysis helper behavior', () => {
    expect(pickInitialPair(sampleReport)).toEqual(['healthy', 'writer_forgets']);
    expect(findPair(sampleReport, 'writer_ignores_sources', 'handoff_lost')?.swapped).toBe(true);
    const kept = new Set(
      sampleReport.tests.filter((t) => t.decision === 'keep').map((t) => t.id)
    );
    kept.delete('plan_complete');
    expect(computeWhatIfOnSelectionRuns(sampleReport, kept).newlyConfused).toHaveLength(1);
  });
});

describe('Issues screen (advice.json)', () => {
  it('matches results/advice.json counts, splits answer on Add check, reaches All fixed, shows Unused tests and Proof', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={defaultBundle} />);

    // Recorded default: no simulated banner, header shows system & run count
    expect(screen.queryByText(/Simulated data/i)).not.toBeInTheDocument();
    expect(screen.getByText('Research swarm, 280 runs')).toBeInTheDocument();

    // 1. Count starts at 4 issues
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('4 issues');

    // 2. Tabs show Can't tell apart 4, Missed 0, Unused tests 1
    expect(screen.getByRole('button', { name: "Can't tell apart 4" })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Missed 0' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unused tests 1' })).toBeInTheDocument();

    // 3. Issue 0 is open and trims "- " from single-line answer
    const answerLines = screen.getAllByText('The information is unavailable.');
    expect(answerLines).toHaveLength(2);
    expect(answerLines[1]).toHaveAttribute('aria-hidden', 'true');

    // 4. Add check on issue 0 -> drops to 1 issue, splits answer, no Copy code when signal has no `code`
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 issue');
    expect(answerLines[1]).toHaveAttribute('aria-hidden', 'false');
    expect(screen.getByRole('button', { name: 'Remove check' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument();

    // Open the remaining Open issue (handoff_lost or writer_ignores_sources) and add its check -> All fixed
    await user.click(
      screen.getByRole('button', {
        name: /The facts were found, then lost or The writer couldn't see the sources/i,
      })
    );
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('All fixed');

    // Click a test count -> opens ProofDrawer with real runs + focus trap
    await user.click(
      screen.getByRole('button', {
        name: /Answer has the expected facts for The facts were found, then lost: 20 of 20 failed/i,
      })
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(/Failed 20\/20 selection runs/i);

    const closeBtn = within(dialog).getByRole('button', { name: /Close proof panel/i });
    expect(document.activeElement).toBe(closeBtn);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Missed tab empty state
    await user.click(screen.getByRole('button', { name: 'Missed 0' }));
    expect(
      screen.getByText('None. Your tests caught all 6 failures we caused.')
    ).toBeInTheDocument();

    // Unused tests tab
    await user.click(screen.getByRole('button', { name: 'Unused tests 1' }));
    expect(screen.getByText('Answer is nonempty')).toBeInTheDocument();
    expect(screen.getByText('Never failed in any of our 280 runs.')).toBeInTheDocument();

    // Header Proof link opens full proof pages
    await user.click(screen.getByRole('button', { name: 'Proof' }));
    expect(document.getElementById('section-grid')).toBeInTheDocument();
  });

  it('handles grouped issues, partly solved issues, stepper, and Copy code when signal has code vs no code', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const groupedAdvice = makeGroupedPartlySolvedAdvice();
    render(
      <App
        initialBundle={{
          ...defaultBundle,
          advice: groupedAdvice,
          report: null,
          runs: null,
        }}
      />
    );

    // Side A has 2 conditions in planner -> displays "Problem in the planner"
    expect(
      screen.getByRole('button', {
        name: /Problem in the planner or The writer couldn't see the sources/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByText('Case 1 of 2')).toBeInTheDocument();

    // Add check_one (has `code`): issue is only PARTLY solved -> stays Open ("1 issue")!
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 issue');
    expect(screen.getByText(/Case 1 of 2 \(1 of 2 fixed\)/i)).toBeInTheDocument();

    // check_one has `code`, so Copy code appears and copies it
    const copyBtn = screen.getByRole('button', { name: 'Copy code' });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('def check_one(trace):\n    return True');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    // Step to Case 2 of 2 (check_two has NO `code`) and add it -> NOW issue becomes Fixed ("All fixed")
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Case 2 of 2/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('All fixed');
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument();
  });

  it('never says Copied when clipboard copy fails, and instead shows the code selected for manual copy', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const groupedAdvice = makeGroupedPartlySolvedAdvice();
    render(
      <App
        initialBundle={{
          ...defaultBundle,
          advice: groupedAdvice,
          report: null,
          runs: null,
        }}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Add check' }));
    await user.click(screen.getByRole('button', { name: 'Copy code' }));

    // Must NOT lie and say "Copied"
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();

    // Shows the code in a focused, fully selected read-only textarea
    const textarea = screen.getByRole('textbox', {
      name: /Code for Check one/i,
    }) as HTMLTextAreaElement;
    expect(textarea).toHaveValue('def check_one(trace):\n    return True');
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe('def check_one(trace):\n    return True'.length);
  });

  it('opens on Missed tab when there are only unnoticed issues', () => {
    const missedAdvice: AdviceData = {
      ...resultsAdvice,
      mixups: [
        {
          ...resultsAdvice.mixups[0],
          a: 'healthy',
          b: 'writer_forgets',
          kind: 'unnoticed',
        },
      ],
      issues: [
        {
          kind: 'unnoticed',
          a: { component: 'healthy', conditions: ['healthy'] },
          b: { component: 'writer', conditions: ['writer_forgets'] },
          mixups: [0],
          checks: ['follows_format'],
          unsolved: 0,
        },
      ],
      same_step: [],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: missedAdvice }} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 issue');
    expect(screen.getByRole('button', { name: 'Missed 1' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByRole('button', {
        name: /Healthy or The writer lost its instructions/i,
      })
    ).toBeInTheDocument();
  });

  it('handles fix: null with plain message and no Add check button', () => {
    const noFixAdvice: AdviceData = {
      ...resultsAdvice,
      add: [],
      mixups: [{ ...resultsAdvice.mixups[0], fix: null }],
      issues: [{ ...resultsAdvice.issues[0], mixups: [0], checks: [], unsolved: 1 }],
      same_step: [],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: noFixAdvice }} />);

    expect(screen.getByText('No check here can tell these apart yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add check' })).not.toBeInTheDocument();
  });

  it('handles no issues at all cleanly with empty states', async () => {
    const user = userEvent.setup();
    const cleanAdvice: AdviceData = {
      ...resultsAdvice,
      add: [],
      no_help: [],
      mixups: [],
      issues: [],
      same_step: [],
    };
    render(<App initialBundle={{ ...defaultBundle, advice: cleanAdvice }} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('No issues');
    expect(
      screen.getByText('None. Your tests tell apart all 15 failure pairs.')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Unused tests 0' }));
    expect(
      screen.getByText('None. Every test you run separated at least one failure.')
    ).toBeInTheDocument();
  });

  it('shows Simulated banner for simulated files and passed vs failed evidence copy in proof drawer', async () => {
    const user = userEvent.setup();
    render(<App initialBundle={sampleBundle} />);

    expect(screen.getByText(/Simulated data/i)).toBeInTheDocument();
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
