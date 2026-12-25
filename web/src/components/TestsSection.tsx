import { useMemo } from 'react';
import {
  formatCost,
  getConditionMap,
  getSignalMap,
  type WhatIfResult,
} from '../data/analysis';
import type { ReportData, TestReport } from '../data/types';
import { DecisionBadge } from './StatusBadge';

interface TestsSectionProps {
  report: ReportData;
  whatIf: WhatIfResult;
  onToggleTest: (testId: string) => void;
  onResetTests: () => void;
  onComparePair: (a: string, b: string) => void;
}

export function TestsSection({
  report,
  whatIf,
  onToggleTest,
  onResetTests,
  onComparePair,
}: TestsSectionProps) {
  const signalMap = useMemo(() => getSignalMap(report), [report]);
  const conditionMap = useMemo(() => getConditionMap(report), [report]);

  const keptTests = useMemo(
    () => report.tests.filter((t) => t.decision === 'keep'),
    [report.tests]
  );
  const droppedTests = useMemo(
    () => report.tests.filter((t) => t.decision !== 'keep'),
    [report.tests]
  );

  const pairLabel = (a: string, b: string) =>
    `${conditionMap.get(a)?.label ?? a} or ${conditionMap.get(b)?.label ?? b}`;

  const renderTestRow = (test: TestReport) => {
    const sig = signalMap.get(test.id);
    const enabled = whatIf.enabledIds.has(test.id);

    return (
      <article key={test.id} className="test-row">
        <div className="test-row__top">
          <div className="test-row__identity">
            <h4 className="test-row__name">{sig?.label ?? test.id}</h4>
            <div className="test-row__meta">
              <DecisionBadge decision={test.decision} />
              <span className="proof-meta">· cost {sig ? formatCost(sig.cost) : '—'}</span>
              <span className="proof-meta">
                · separates {test.separates.length}{' '}
                {test.separates.length === 1 ? 'pair' : 'pairs'} on selection runs
              </span>
              {test.false_alarm && <span className="proof-meta">· False alarm on Healthy</span>}
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`${enabled ? 'Switch off' : 'Switch on'} ${sig?.label ?? test.id}`}
            className={`stepper-btn ${enabled ? 'stepper-btn--on' : ''}`}
            onClick={() => onToggleTest(test.id)}
          >
            {enabled ? 'On' : 'Off'}
          </button>
        </div>

        {sig?.checks && <p className="proof-meta">Checks: {sig.checks}</p>}
        <p className="test-row__why">{test.why}</p>
      </article>
    );
  };

  return (
    <section id="section-tests" className="proof-section" aria-labelledby="heading-tests">
      <h2 id="heading-tests" className="proof-heading">
        Kept and dropped tests
      </h2>
      <p className="proof-lead">
        Switch any test off to see which pairs become confused on selection runs.
      </p>

      <div
        className="whatif-strip"
        role="region"
        aria-live="polite"
        aria-label="Test toggle impact on selection runs"
      >
        <div className="whatif-strip__head">
          <p className="whatif-strip__summary">
            {whatIf.activeCount} {whatIf.activeCount === 1 ? 'test' : 'tests'} on (cost{' '}
            {formatCost(whatIf.activeCost)}) · separates {whatIf.separatedCount}/{whatIf.totalPairs}{' '}
            pairs on selection runs
          </p>
          {whatIf.isModified && (
            <button type="button" className="header-link" onClick={onResetTests}>
              Reset to kept tests
            </button>
          )}
        </div>

        {whatIf.isModified && (
          <div className="whatif-strip__body">
            {whatIf.newlyConfused.length > 0 ? (
              <div>
                <p className="proof-meta">
                  {whatIf.newlyConfused.length}{' '}
                  {whatIf.newlyConfused.length === 1 ? 'pair becomes' : 'pairs become'} confused on
                  selection runs:
                </p>
                <div className="whatif-links">
                  {whatIf.newlyConfused.map((p) => (
                    <button
                      key={`${p.a}-${p.b}`}
                      type="button"
                      className="inline-link"
                      onClick={() => onComparePair(p.a, p.b)}
                    >
                      {pairLabel(p.a, p.b)}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="proof-meta">0 pairs newly confused on selection runs.</p>
            )}
          </div>
        )}
      </div>

      <div className="tests-columns">
        <div>
          <h3 className="proof-subheading">Kept ({keptTests.length})</h3>
          {keptTests.length === 0 ? (
            <p className="proof-meta">No tests were kept.</p>
          ) : (
            keptTests.map(renderTestRow)
          )}
        </div>

        <div>
          <h3 className="proof-subheading">Dropped ({droppedTests.length})</h3>
          {droppedTests.length === 0 ? (
            <p className="proof-meta">Every test was kept.</p>
          ) : (
            droppedTests.map(renderTestRow)
          )}
        </div>
      </div>
    </section>
  );
}
