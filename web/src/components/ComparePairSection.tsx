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
    <section id="section-compare" className="proof-section" aria-labelledby="heading-compare">
      <h2 id="heading-compare" className="proof-heading">
        Compare any two conditions
      </h2>
      <p className="proof-lead">
        Confusion is pair-by-pair: A looking like B and B looking like C does not mean A looks like
        C.
      </p>

      {confusedPairs.length === 0 && (
        <p className="proof-status-line" role="status">
          No confused pairs in this report.{' '}
          {report.summary.checked_on_fresh_runs
            ? report.summary.shaky > 0
              ? `Kept tests separated every pair on selection runs, though ${report.summary.shaky} ${report.summary.shaky === 1 ? 'pair was' : 'pairs were'} shaky on fresh runs.`
              : 'Kept tests separated every pair tested, confirmed on fresh runs.'
            : 'Kept tests separated every pair on selection runs (not yet checked on fresh runs).'}
        </p>
      )}

      {(confusedPairs.length > 0 || shakyPairs.length > 0) &&
        (confusedPairs.length + shakyPairs.length > 4 ? (
          <details className="proof-disclosure attention-disclosure">
            <summary className="proof-disclosure__summary">
              Jump to a pair ({confusedPairs.length + shakyPairs.length})
            </summary>
            <div className="attention-list" aria-label="Pairs needing attention">
              {confusedPairs.map((p) => {
                const active = canonicalPairKey(p.a, p.b) === currentPairKey;
                return (
                  <button
                    key={`${p.a}-${p.b}`}
                    type="button"
                    className={`header-link ${active ? 'header-link--active' : ''}`}
                    aria-pressed={active}
                    onClick={() => onSelectPair([p.a, p.b])}
                  >
                    {conditionMap.get(p.a)?.label ?? p.a} or {conditionMap.get(p.b)?.label ?? p.b}{' '}
                    (can&apos;t tell apart)
                  </button>
                );
              })}
              {shakyPairs.map((p) => {
                const active = canonicalPairKey(p.a, p.b) === currentPairKey;
                return (
                  <button
                    key={`${p.a}-${p.b}`}
                    type="button"
                    className={`header-link ${active ? 'header-link--active' : ''}`}
                    aria-pressed={active}
                    onClick={() => onSelectPair([p.a, p.b])}
                  >
                    {conditionMap.get(p.a)?.label ?? p.a} or {conditionMap.get(p.b)?.label ?? p.b}{' '}
                    (shaky)
                  </button>
                );
              })}
            </div>
          </details>
        ) : (
          <div className="attention-strip" aria-label="Pairs needing attention">
            <span className="proof-meta">Jump to:</span>
            {confusedPairs.map((p) => {
              const active = canonicalPairKey(p.a, p.b) === currentPairKey;
              return (
                <button
                  key={`${p.a}-${p.b}`}
                  type="button"
                  className={`header-link ${active ? 'header-link--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectPair([p.a, p.b])}
                >
                  {conditionMap.get(p.a)?.label ?? p.a} or {conditionMap.get(p.b)?.label ?? p.b}{' '}
                  (can&apos;t tell apart)
                </button>
              );
            })}
            {shakyPairs.map((p) => {
              const active = canonicalPairKey(p.a, p.b) === currentPairKey;
              return (
                <button
                  key={`${p.a}-${p.b}`}
                  type="button"
                  className={`header-link ${active ? 'header-link--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onSelectPair([p.a, p.b])}
                >
                  {conditionMap.get(p.a)?.label ?? p.a} or {conditionMap.get(p.b)?.label ?? p.b}{' '}
                  (shaky)
                </button>
              );
            })}
          </div>
        ))}

      <div className="pair-picker">
        <div className="picker-field">
          <label htmlFor="select-condition-a" className="picker-field__label cause-a">
            First condition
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
          className="stepper-btn"
          onClick={handleSwap}
          aria-label="Swap conditions"
        >
          Swap
        </button>

        <div className="picker-field">
          <label htmlFor="select-condition-b" className="picker-field__label cause-b">
            Second condition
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
          <div className={`verdict-block verdict-block--${pair.status}`} role="region" aria-label="Pair verdict">
            <div className="verdict-block__header">
              <PairStatusBadge status={pair.status} kind={pair.kind} />
              <span className="proof-meta">
                {pair.kind === 'notice' ? 'Noticing a break vs Healthy' : 'Telling two breaks apart'}
              </span>
            </div>

            <p className="verdict-block__why">{pair.why}</p>

            <div className="verdict-evidence-row">
              <div>
                <p className="proof-meta">
                  {pair.status === 'confused' ? 'Closest test' : 'Deciding test'}:{' '}
                  <strong>{decidingSignal?.label ?? pair.evidence.signal}</strong> (selection gap{' '}
                  {pair.evidence.select.gap.toFixed(2)}, need {report.settings.min_gap.toFixed(2)})
                </p>
                {selectCountA && selectCountB && (
                  <div className="verdict-counts">
                    <button
                      type="button"
                      className="issue-count-btn cause-a"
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
                      className="issue-count-btn cause-b"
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

              <div>
                <p className="proof-meta">
                  Fresh runs:{' '}
                  {freshEv
                    ? `gap ${freshEv.gap.toFixed(2)} (need ${report.settings.min_gap.toFixed(2)})`
                    : 'no fresh runs recorded'}
                </p>
                {freshCountA && freshCountB && (
                  <div className="verdict-counts">
                    <button
                      type="button"
                      className="issue-count-btn cause-a"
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
                      className="issue-count-btn cause-b"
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
                )}
              </div>
            </div>
          </div>

          <div className="sbs-table-scroll" role="region" aria-label="Side by side test counts">
            <table className="sbs-table">
              <thead>
                <tr>
                  <th scope="col">Test (selection runs)</th>
                  <th scope="col" className="cause-a">
                    {condA.label}
                  </th>
                  <th scope="col" className="cause-b">
                    {condB.label}
                  </th>
                  <th scope="col" className="sbs-table__gap-col">
                    Gap
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedTests.map((test) => {
                  const sig = signalMap.get(test.id);
                  const countA = test.fired[condA.id] ?? [0, 0];
                  const countB = test.fired[condB.id] ?? [0, 0];
                  const gap = Math.abs(failureRate(countA) - failureRate(countB));
                  const isDeciding = test.id === pair.evidence.signal;
                  const separatesThisPair = test.separates.some(
                    ([x, y]) => canonicalPairKey(x, y) === currentPairKey
                  );

                  return (
                    <tr key={test.id} className="sbs-row">
                      <th scope="row" className="sbs-row__test">
                        <div className="sbs-row__test-name">
                          <span>{sig?.label ?? test.id}</span>
                          {isDeciding && (
                            <span className="proof-meta">
                              ({pair.status === 'confused' ? 'Closest test' : 'Deciding test'})
                            </span>
                          )}
                        </div>
                        <div className="sbs-row__test-meta">
                          <DecisionBadge decision={test.decision} />
                          <span className="proof-meta">
                            ·{' '}
                            {separatesThisPair
                              ? 'separates on selection runs'
                              : `gap below ${report.settings.min_gap.toFixed(2)}`}
                          </span>
                        </div>
                      </th>

                      <td>
                        <button
                          type="button"
                          className="issue-count-btn cause-a"
                          onClick={() =>
                            onOpenProof({
                              conditionId: condA.id,
                              signalId: test.id,
                              compareConditionId: condB.id,
                              preferredPhase: 'select',
                            })
                          }
                        >
                          {formatCount(countA)} failed
                        </button>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="issue-count-btn cause-b"
                          onClick={() =>
                            onOpenProof({
                              conditionId: condB.id,
                              signalId: test.id,
                              compareConditionId: condA.id,
                              preferredPhase: 'select',
                            })
                          }
                        >
                          {formatCount(countB)} failed
                        </button>
                      </td>

                      <td className="sbs-row__gap">{gap.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
