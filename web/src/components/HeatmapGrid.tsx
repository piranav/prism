import { useMemo } from 'react';
import {
  failureRate,
  formatCost,
  formatCount,
  getSignalMap,
} from '../data/analysis';
import type { ProofTarget, ReportData } from '../data/types';
import { DecisionBadge } from './StatusBadge';

interface HeatmapGridProps {
  report: ReportData;
  highlightedConditions: Set<string>;
  selectedPair: [string, string];
  enabledTestIds: Set<string>;
  isWhatIfModified: boolean;
  onOpenProof: (target: ProofTarget) => void;
  onPickConditionForCompare: (conditionId: string) => void;
}

function heatLevel(rate: number): number {
  if (rate <= 0) return 0;
  if (rate <= 0.25) return 1;
  if (rate <= 0.5) return 2;
  if (rate <= 0.75) return 3;
  if (rate < 1) return 4;
  return 5;
}

export function HeatmapGrid({
  report,
  highlightedConditions,
  selectedPair,
  enabledTestIds,
  isWhatIfModified,
  onOpenProof,
  onPickConditionForCompare,
}: HeatmapGridProps) {
  const signalMap = useMemo(() => getSignalMap(report), [report]);
  const [pairA, pairB] = selectedPair;

  return (
    <section id="section-grid" className="instrument-section" aria-labelledby="heading-grid">
      <div className="section-header-row">
        <div>
          <div className="section-eyebrow">
            <span className="section-num">03</span>
            <span>THE GRID</span>
          </div>
          <h2 id="heading-grid" className="section-title">
            Which tests failed under each break
          </h2>
          <p className="section-lead">
            Failure counts on selection runs (times failed / runs). Darker means the test failed
            more often. Click any count to open the raw runs behind it.
          </p>
        </div>

        <div className="heat-legend" aria-label="Failure rate shading legend">
          <span className="heat-legend__label">Failed less</span>
          <div className="heat-legend__swatches">
            {[0, 1, 2, 3, 4, 5].map((lvl) => (
              <span key={lvl} className={`heat-swatch heat-cell--lvl-${lvl}`} aria-hidden="true" />
            ))}
          </div>
          <span className="heat-legend__label">Failed always</span>
        </div>
      </div>

      <div className="grid-scroll" tabIndex={0} role="region" aria-label="Test failure grid">
        <table className="heat-table">
          <thead>
            <tr>
              <th scope="col" className="heat-table__corner">
                Test (signal)
              </th>
              {report.conditions.map((cond) => {
                const isSystemMatch = highlightedConditions.has(cond.id);
                const isComparedA = cond.id === pairA;
                const isComparedB = cond.id === pairB;
                return (
                  <th
                    key={cond.id}
                    scope="col"
                    className={`heat-table__col-head ${
                      isSystemMatch ? 'heat-table__col-head--system' : ''
                    } ${isComparedA || isComparedB ? 'heat-table__col-head--pair' : ''}`}
                  >
                    <button
                      type="button"
                      className="col-head-btn"
                      onClick={() => onPickConditionForCompare(cond.id)}
                      title={`Select ${cond.label} in Compare Two Breaks`}
                    >
                      <span className="col-head-btn__badges">
                        {isComparedA && <span className="pair-tag">A</span>}
                        {isComparedB && <span className="pair-tag">B</span>}
                      </span>
                      <span className="col-head-btn__label">{cond.label}</span>
                      <span className="col-head-btn__comp mono">
                        {cond.component ?? 'baseline'}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {report.tests.map((test) => {
              const sig = signalMap.get(test.id);
              const isEnabled = enabledTestIds.has(test.id);
              return (
                <tr
                  key={test.id}
                  className={`heat-table__row ${
                    test.decision === 'keep' ? 'heat-table__row--kept' : 'heat-table__row--dropped'
                  } ${isWhatIfModified && !isEnabled ? 'heat-table__row--muted' : ''}`}
                >
                  <th scope="row" className="heat-table__row-head">
                    <div className="row-head__top">
                      <span className="row-head__name">{sig?.label ?? test.id}</span>
                      <span className="row-head__cost mono">
                        cost {sig ? formatCost(sig.cost) : '—'}
                      </span>
                    </div>
                    <div className="row-head__meta">
                      <DecisionBadge decision={test.decision} />
                      {test.false_alarm && (
                        <span className="false-alarm-tag">
                          <span aria-hidden="true">⚠</span> False alarm on Healthy
                        </span>
                      )}
                    </div>
                  </th>

                  {report.conditions.map((cond) => {
                    const count = test.fired[cond.id] ?? [0, 0];
                    const rate = failureRate(count);
                    const lvl = heatLevel(rate);
                    const isSystemMatch = highlightedConditions.has(cond.id);
                    const isCompared = cond.id === pairA || cond.id === pairB;

                    return (
                      <td
                        key={cond.id}
                        className={`heat-table__cell-wrap ${
                          isSystemMatch ? 'heat-table__cell-wrap--system' : ''
                        } ${isCompared ? 'heat-table__cell-wrap--pair' : ''}`}
                      >
                        <button
                          type="button"
                          className={`heat-cell heat-cell--lvl-${lvl} mono`}
                          aria-label={`${sig?.label ?? test.id} on ${cond.label}: failed ${count[0]} of ${count[1]} selection runs. Open proof.`}
                          onClick={() =>
                            onOpenProof({
                              conditionId: cond.id,
                              signalId: test.id,
                              preferredPhase: 'select',
                            })
                          }
                        >
                          {formatCount(count)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
