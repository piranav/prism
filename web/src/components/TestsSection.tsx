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
    `${conditionMap.get(a)?.label ?? a} vs ${conditionMap.get(b)?.label ?? b}`;

  const renderTestCard = (test: TestReport) => {
    const sig = signalMap.get(test.id);
    const enabled = whatIf.enabledIds.has(test.id);
    const isRecommendedKept = test.decision === 'keep';

    return (
      <article
        key={test.id}
        className={`test-card ${enabled ? 'test-card--enabled' : 'test-card--disabled'}`}
      >
        <div className="test-card__top">
          <div className="test-card__identity">
            <div className="test-card__title-row">
              <h4 className="test-card__name">{sig?.label ?? test.id}</h4>
              <span className="test-card__cost mono">
                cost {sig ? formatCost(sig.cost) : '—'}
              </span>
            </div>
            <div className="test-card__badges">
              <DecisionBadge decision={test.decision} />
              {test.false_alarm && (
                <span className="false-alarm-tag">
                  <span aria-hidden="true">⚠</span> False alarm on Healthy
                </span>
              )}
              <span className="test-card__sep-count mono">
                separates {test.separates.length} {test.separates.length === 1 ? 'pair' : 'pairs'} (selection)
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`${enabled ? 'Switch off' : 'Switch on'} ${sig?.label ?? test.id}`}
            className={`toggle-switch ${enabled ? 'toggle-switch--on' : ''}`}
            onClick={() => onToggleTest(test.id)}
          >
            <span className="toggle-switch__track" aria-hidden="true">
              <span className="toggle-switch__thumb" />
            </span>
            <span className="toggle-switch__label mono">{enabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        {sig?.checks && (
          <p className="test-card__checks">
            <span className="test-card__checks-label">Checks:</span> {sig.checks}
          </p>
        )}

        <p className="test-card__why">{test.why}</p>

        {isRecommendedKept && !enabled && (
          <div className="test-card__override-note">
            Switched off to test impact on selection runs.
          </div>
        )}
        {!isRecommendedKept && enabled && (
          <div className="test-card__override-note">
            Switched on to test impact on selection runs.
          </div>
        )}
      </article>
    );
  };

  return (
    <section id="section-tests" className="instrument-section" aria-labelledby="heading-tests">
      <div className="section-eyebrow">
        <span className="section-num">05</span>
        <span>THE TESTS</span>
      </div>
      <h2 id="heading-tests" className="section-title">
        Which tests we kept, which we dropped, and why
      </h2>
      <p className="section-lead">
        Switch any test off (or back on) to see which pairs become confused — computed from each
        test&apos;s separation list <strong>on selection runs</strong>.
      </p>

      <div
        className={`whatif-panel ${whatIf.newlyConfused.length > 0 ? 'whatif-panel--warning' : ''}`}
        role="region"
        aria-live="polite"
        aria-label="Test toggle impact on selection runs"
      >
        <div className="whatif-panel__header">
          <div>
            <div className="whatif-panel__eyebrow">ON SELECTION RUNS</div>
            <h3 className="whatif-panel__title">
              <span className="mono">{whatIf.activeCount}</span>{' '}
              {whatIf.activeCount === 1 ? 'test' : 'tests'} switched on (cost{' '}
              <span className="mono">{formatCost(whatIf.activeCost)}</span>) · separates{' '}
              <span className="mono">
                {whatIf.separatedCount}/{whatIf.totalPairs}
              </span>{' '}
              pairs on selection runs
            </h3>
          </div>

          {whatIf.isModified && (
            <button type="button" className="ghost-btn" onClick={onResetTests}>
              Reset to kept tests
            </button>
          )}
        </div>

        {!whatIf.isModified ? (
          <p className="whatif-panel__hint">
            Showing the recommended kept set ({report.summary.tests_kept} tests, cost{' '}
            {formatCost(report.summary.cost_kept)}). Switch a kept test off below to see which pairs
            lose separation on selection runs.
          </p>
        ) : (
          <div className="whatif-panel__results">
            {whatIf.newlyConfused.length > 0 ? (
              <div className="whatif-group">
                <div className="whatif-group__title whatif-group__title--danger">
                  <span aria-hidden="true">⊘</span> {whatIf.newlyConfused.length}{' '}
                  {whatIf.newlyConfused.length === 1 ? 'pair becomes' : 'pairs become'} confused on
                  selection runs:
                </div>
                <ul className="whatif-pair-list">
                  {whatIf.newlyConfused.map((p) => (
                    <li key={`${p.a}-${p.b}`}>
                      <button
                        type="button"
                        className="pair-pill pair-pill--confused"
                        onClick={() => onComparePair(p.a, p.b)}
                      >
                        <span aria-hidden="true">⊘</span>
                        <span>{pairLabel(p.a, p.b)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="whatif-group__title whatif-group__title--ok">
                <span aria-hidden="true">✓</span> 0 pairs newly confused on selection runs with this
                selection.
              </p>
            )}

            {whatIf.newlySeparated.length > 0 && (
              <div className="whatif-group">
                <div className="whatif-group__title whatif-group__title--ok">
                  <span aria-hidden="true">✓</span> {whatIf.newlySeparated.length}{' '}
                  {whatIf.newlySeparated.length === 1 ? 'pair becomes' : 'pairs become'} separated
                  on selection runs:
                </div>
                <ul className="whatif-pair-list">
                  {whatIf.newlySeparated.map((p) => (
                    <li key={`${p.a}-${p.b}`}>
                      <button
                        type="button"
                        className="pair-pill"
                        onClick={() => onComparePair(p.a, p.b)}
                      >
                        <span>{pairLabel(p.a, p.b)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {whatIf.alreadyConfused.length > 0 && (
              <p className="whatif-panel__footnote">
                Plus {whatIf.alreadyConfused.length}{' '}
                {whatIf.alreadyConfused.length === 1 ? 'pair that was' : 'pairs that were'} already
                confused on selection runs.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="tests-columns">
        <div className="tests-group">
          <h3 className="tests-group__heading">
            Kept <span className="mono tests-group__count">({keptTests.length})</span>
          </h3>
          {keptTests.length === 0 ? (
            <p className="empty-note">No tests were kept in this report.</p>
          ) : (
            <div className="test-card-list">{keptTests.map(renderTestCard)}</div>
          )}
        </div>

        <div className="tests-group">
          <h3 className="tests-group__heading">
            Dropped <span className="mono tests-group__count">({droppedTests.length})</span>
          </h3>
          {droppedTests.length === 0 ? (
            <p className="empty-note">Every test in this report was kept.</p>
          ) : (
            <div className="test-card-list">{droppedTests.map(renderTestCard)}</div>
          )}
        </div>
      </div>
    </section>
  );
}
