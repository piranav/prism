import { useMemo } from 'react';
import {
  canonicalPairKey,
  failureRate,
  findPair,
  formatCount,
  getConditionMap,
  getSignalMap,
} from '../data/analysis';
import type { ProofTarget, ReportData } from '../data/types';
import { DecisionBadge, PairStatusBadge } from './StatusBadge';

interface ComparePairSectionProps {
  report: ReportData;
  selectedPair: [string, string];
  onSelectPair: (pair: [string, string]) => void;
  onOpenProof: (target: ProofTarget) => void;
}

export function ComparePairSection({
  report,
  selectedPair,
  onSelectPair,
  onOpenProof,
}: ComparePairSectionProps) {
  const [condAId, condBId] = selectedPair;
  const conditionMap = useMemo(() => getConditionMap(report), [report]);
  const signalMap = useMemo(() => getSignalMap(report), [report]);

  const condA = conditionMap.get(condAId);
  const condB = conditionMap.get(condBId);
  const resolved = useMemo(
    () => findPair(report, condAId, condBId),
    [report, condAId, condBId]
  );

  const confusedPairs = useMemo(
    () => report.pairs.filter((p) => p.status === 'confused'),
    [report.pairs]
  );
  const shakyPairs = useMemo(
    () => report.pairs.filter((p) => p.status === 'shaky'),
    [report.pairs]
  );

  const sortedTests = useMemo(() => {
    const decidingId = resolved?.pair.evidence.signal;
    return [...report.tests].sort((t1, t2) => {
      if (t1.id === decidingId) return -1;
      if (t2.id === decidingId) return 1;
      if (t1.decision === 'keep' && t2.decision !== 'keep') return -1;
      if (t1.decision !== 'keep' && t2.decision === 'keep') return 1;
      return 0;
    });
  }, [report.tests, resolved]);

  const handleChangeA = (nextA: string) => {
    if (nextA === condBId) {
      onSelectPair([nextA, condAId]);
    } else {
      onSelectPair([nextA, condBId]);
    }
  };

  const handleChangeB = (nextB: string) => {
    if (nextB === condAId) {
      onSelectPair([condBId, nextB]);
    } else {
      onSelectPair([condAId, nextB]);
    }
  };

  const handleSwap = () => {
    onSelectPair([condBId, condAId]);
  };

  const pair = resolved?.pair;
  const swapped = resolved?.swapped ?? false;
  const selectEv = pair?.evidence.select;
  const freshEv = pair?.evidence.fresh;
  const selectCountA = selectEv ? (swapped ? selectEv.b : selectEv.a) : null;
  const selectCountB = selectEv ? (swapped ? selectEv.a : selectEv.b) : null;
  const freshCountA = freshEv ? (swapped ? freshEv.b : freshEv.a) : null;
  const freshCountB = freshEv ? (swapped ? freshEv.a : freshEv.b) : null;
  const decidingSignal = pair ? signalMap.get(pair.evidence.signal) : undefined;
  const currentPairKey = canonicalPairKey(condAId, condBId);

  return (
    <section id="section-compare" className="instrument-section compare-section" aria-labelledby="heading-compare">
      <div className="section-eyebrow">
        <span className="section-num">04</span>
        <span>PICK TWO BREAKS</span>
      </div>
      <h2 id="heading-compare" className="section-title">
        Can the tests tell these two apart?
      </h2>
      <p className="section-lead">
        Compare any two conditions side by side. Confusion is pair-by-pair: A looking like B and B
        looking like C does not mean A looks like C.
      </p>

      {confusedPairs.length === 0 && (
        <div className="callout callout--clear" role="status">
          <span className="callout__icon" aria-hidden="true">✓</span>
          <div>
            <strong>No confused pairs in this report.</strong>{' '}
            {report.summary.checked_on_fresh_runs
              ? report.summary.shaky > 0
                ? `The kept tests separated every pair on selection runs, though ${report.summary.shaky} ${report.summary.shaky === 1 ? 'pair was' : 'pairs were'} shaky on fresh runs.`
                : 'The kept tests separated every pair tested, confirmed on fresh runs.'
              : 'The kept tests separated every pair on selection runs (not yet checked on fresh runs).'}
          </div>
        </div>
      )}

      {(confusedPairs.length > 0 || shakyPairs.length > 0) && (
        <div className="attention-strip" aria-label="Pairs needing attention">
          <span className="attention-strip__label">Jump to:</span>
          <div className="attention-strip__pills">
            {confusedPairs.map((p) => {
              const active = canonicalPairKey(p.a, p.b) === currentPairKey;
              return (
                <button
                  key={`${p.a}-${p.b}`}
                  type="button"
                  className={`pair-pill pair-pill--confused ${active ? 'pair-pill--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectPair([p.a, p.b])}
                >
                  <span aria-hidden="true">⊘</span>
                  <span>
                    {conditionMap.get(p.a)?.label ?? p.a} vs {conditionMap.get(p.b)?.label ?? p.b}
                  </span>
                </button>
              );
            })}
            {shakyPairs.map((p) => {
              const active = canonicalPairKey(p.a, p.b) === currentPairKey;
              return (
                <button
                  key={`${p.a}-${p.b}`}
                  type="button"
                  className={`pair-pill pair-pill--shaky ${active ? 'pair-pill--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectPair([p.a, p.b])}
                >
                  <span aria-hidden="true">⚠</span>
                  <span>
                    {conditionMap.get(p.a)?.label ?? p.a} vs {conditionMap.get(p.b)?.label ?? p.b}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="pair-picker">
        <div className="picker-field">
          <label htmlFor="select-condition-a" className="picker-field__label">
            <span className="pair-tag">A</span> Condition A
          </label>
          <select
            id="select-condition-a"
            className="picker-select"
            value={condAId}
            onChange={(e) => handleChangeA(e.target.value)}
          >
            {report.conditions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="swap-btn"
          onClick={handleSwap}
          aria-label="Swap Condition A and Condition B"
          title="Swap A and B"
        >
          ⇄
        </button>

        <div className="picker-field">
          <label htmlFor="select-condition-b" className="picker-field__label">
            <span className="pair-tag">B</span> Condition B
          </label>
          <select
            id="select-condition-b"
            className="picker-select"
            value={condBId}
            onChange={(e) => handleChangeB(e.target.value)}
          >
            {report.conditions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {pair && condA && condB && (
        <>
          <div className={`verdict-card verdict-card--${pair.status}`} role="region" aria-label="Pair verdict">
            <div className="verdict-card__header">
              <PairStatusBadge status={pair.status} kind={pair.kind} />
              <span className="verdict-card__kind">
                {pair.kind === 'notice' ? 'Noticing a break vs Healthy' : 'Telling two breaks apart'}
              </span>
            </div>

            <p className="verdict-card__why">{pair.why}</p>

            <div className="verdict-evidence-grid">
              <div className="verdict-evidence-box">
                <div className="verdict-evidence-box__title">
                  <span>
                    {pair.status === 'confused' ? 'Closest test' : 'Deciding test'}:{' '}
                    <strong>{decidingSignal?.label ?? pair.evidence.signal}</strong>
                  </span>
                  <span className="mono verdict-evidence-box__gap">
                    selection gap {pair.evidence.select.gap.toFixed(2)} (need{' '}
                    {report.settings.min_gap.toFixed(2)})
                  </span>
                </div>
                {selectCountA && selectCountB && (
                  <div className="verdict-evidence-box__counts">
                    <button
                      type="button"
                      className="count-chip mono"
                      onClick={() =>
                        onOpenProof({
                          conditionId: condA.id,
                          signalId: pair.evidence.signal,
                          compareConditionId: condB.id,
                          preferredPhase: 'select',
                        })
                      }
                    >
                      {condA.label}: {formatCount(selectCountA)} failed
                    </button>
                    <button
                      type="button"
                      className="count-chip mono"
                      onClick={() =>
                        onOpenProof({
                          conditionId: condB.id,
                          signalId: pair.evidence.signal,
                          compareConditionId: condA.id,
                          preferredPhase: 'select',
                        })
                      }
                    >
                      {condB.label}: {formatCount(selectCountB)} failed
                    </button>
                  </div>
                )}
              </div>

              <div className="verdict-evidence-box">
                <div className="verdict-evidence-box__title">
                  <span>Fresh runs check</span>
                  {freshEv ? (
                    <span className="mono verdict-evidence-box__gap">
                      fresh gap {freshEv.gap.toFixed(2)} (need {report.settings.min_gap.toFixed(2)})
                    </span>
                  ) : (
                    <span className="mono verdict-evidence-box__gap">not run</span>
                  )}
                </div>

                {freshCountA && freshCountB ? (
                  <div className="verdict-evidence-box__counts">
                    <button
                      type="button"
                      className="count-chip mono"
                      onClick={() =>
                        onOpenProof({
                          conditionId: condA.id,
                          signalId: pair.evidence.signal,
                          compareConditionId: condB.id,
                          preferredPhase: 'fresh',
                        })
                      }
                    >
                      {condA.label}: {formatCount(freshCountA)} failed
                    </button>
                    <button
                      type="button"
                      className="count-chip mono"
                      onClick={() =>
                        onOpenProof({
                          conditionId: condB.id,
                          signalId: pair.evidence.signal,
                          compareConditionId: condA.id,
                          preferredPhase: 'fresh',
                        })
                      }
                    >
                      {condB.label}: {formatCount(freshCountB)} failed
                    </button>
                  </div>
                ) : (
                  <p className="verdict-evidence-box__empty">
                    No fresh runs were recorded in this report.
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="side-by-side-wrap">
            <div className="side-by-side-context">
              <div className="condition-card">
                <div className="condition-card__head">
                  <span className="pair-tag">A</span>
                  <strong>{condA.label}</strong>
                  <span className="condition-card__comp mono">{condA.component ?? 'baseline'}</span>
                </div>
                <p className="condition-card__what">{condA.what_we_did}</p>
              </div>
              <div className="condition-card">
                <div className="condition-card__head">
                  <span className="pair-tag">B</span>
                  <strong>{condB.label}</strong>
                  <span className="condition-card__comp mono">{condB.component ?? 'baseline'}</span>
                </div>
                <p className="condition-card__what">{condB.what_we_did}</p>
              </div>
            </div>

            <div className="sbs-table-scroll" role="region" aria-label="Side by side test counts">
              <table className="sbs-table">
                <thead>
                  <tr>
                    <th scope="col">Test (selection runs)</th>
                    <th scope="col">
                      <span className="pair-tag">A</span> {condA.label}
                    </th>
                    <th scope="col">
                      <span className="pair-tag">B</span> {condB.label}
                    </th>
                    <th scope="col" className="sbs-table__gap-col">Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTests.map((test) => {
                    const sig = signalMap.get(test.id);
                    const countA = test.fired[condA.id] ?? [0, 0];
                    const countB = test.fired[condB.id] ?? [0, 0];
                    const rateA = failureRate(countA);
                    const rateB = failureRate(countB);
                    const gap = Math.abs(rateA - rateB);
                    const isDeciding = test.id === pair.evidence.signal;
                    const separatesThisPair = test.separates.some(
                      ([x, y]) => canonicalPairKey(x, y) === currentPairKey
                    );

                    return (
                      <tr
                        key={test.id}
                        className={`sbs-row ${isDeciding ? 'sbs-row--deciding' : ''} ${
                          test.decision !== 'keep' ? 'sbs-row--dropped' : ''
                        }`}
                      >
                        <th scope="row" className="sbs-row__test">
                          <div className="sbs-row__test-name">
                            <span>{sig?.label ?? test.id}</span>
                            {isDeciding && (
                              <span className="deciding-tag">
                                {pair.status === 'confused' ? 'Closest test' : 'Deciding test'}
                              </span>
                            )}
                          </div>
                          <div className="sbs-row__test-meta">
                            <DecisionBadge decision={test.decision} />
                            {separatesThisPair ? (
                              <span className="sep-note sep-note--yes">
                                <span aria-hidden="true">✓</span> separates on selection runs
                              </span>
                            ) : (
                              <span className="sep-note sep-note--no">
                                <span aria-hidden="true">–</span> gap below {report.settings.min_gap.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </th>

                        <td className="sbs-row__bar-cell">
                          <button
                            type="button"
                            className="bar-count-btn"
                            onClick={() =>
                              onOpenProof({
                                conditionId: condA.id,
                                signalId: test.id,
                                compareConditionId: condB.id,
                                preferredPhase: 'select',
                              })
                            }
                            aria-label={`${sig?.label ?? test.id} on ${condA.label}: ${countA[0]} of ${countA[1]} failed. Open proof.`}
                          >
                            <span className="bar-track" aria-hidden="true">
                              <span
                                className="bar-fill"
                                style={{ width: `${Math.round(rateA * 100)}%` }}
                              />
                            </span>
                            <span className="bar-count-btn__num mono">{formatCount(countA)}</span>
                          </button>
                        </td>

                        <td className="sbs-row__bar-cell">
                          <button
                            type="button"
                            className="bar-count-btn"
                            onClick={() =>
                              onOpenProof({
                                conditionId: condB.id,
                                signalId: test.id,
                                compareConditionId: condA.id,
                                preferredPhase: 'select',
                              })
                            }
                            aria-label={`${sig?.label ?? test.id} on ${condB.label}: ${countB[0]} of ${countB[1]} failed. Open proof.`}
                          >
                            <span className="bar-track" aria-hidden="true">
                              <span
                                className="bar-fill"
                                style={{ width: `${Math.round(rateB * 100)}%` }}
                              />
                            </span>
                            <span className="bar-count-btn__num mono">{formatCount(countB)}</span>
                          </button>
                        </td>

                        <td className="sbs-row__gap mono">
                          <span className={separatesThisPair ? 'gap-val--pass' : 'gap-val--low'}>
                            {gap.toFixed(2)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
