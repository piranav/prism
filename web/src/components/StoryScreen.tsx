import { useMemo, useState } from 'react';
import {
  conditionCause,
  conditionFix,
  formatPlainFailed,
  formatPlainPassed,
  getConditionMap,
  getSignalMap,
  resolveFixBranches,
} from '../data/analysis';
import type { AdviceData, ProofTarget } from '../data/types';

interface StoryScreenProps {
  advice: AdviceData;
  modelName: string | null;
  selectedMixupIndex: number;
  onSelectMixupIndex: (index: number) => void;
  onOpenProof: (target: ProofTarget) => void;
  onShowFullProof: (pair?: [string, string]) => void;
  hasReport: boolean;
}

export function StoryScreen({
  advice,
  modelName,
  selectedMixupIndex,
  onSelectMixupIndex,
  onOpenProof,
  onShowFullProof,
  hasReport,
}: StoryScreenProps) {
  const [listOpen, setListOpen] = useState(false);

  const conditionMap = useMemo(() => getConditionMap(advice), [advice]);
  const signalMap = useMemo(() => getSignalMap(advice), [advice]);

  const safeIndex =
    advice.mixups.length > 0
      ? Math.min(Math.max(selectedMixupIndex, 0), advice.mixups.length - 1)
      : 0;
  const mixup = advice.mixups[safeIndex] ?? null;

  const renderFailedList = (failedIds: string[]) => {
    if (failedIds.length === 0) {
      return (
        <p className="story-tests-none">
          None of your tests failed (all {advice.have.length} passed).
        </p>
      );
    }
    return (
      <ul className="story-failed-list">
        {failedIds.map((sigId) => (
          <li key={sigId} className="story-failed-item">
            <span aria-hidden="true">✕</span>
            <span>{signalMap.get(sigId)?.label ?? sigId}</span>
          </li>
        ))}
      </ul>
    );
  };

  // Case: No mix-ups at all
  if (!mixup) {
    return (
      <article className="story-screen" aria-labelledby="story-headline">
        <div className="story-meta">
          <span>{advice.system.name}</span>
          {modelName && (
            <>
              <span aria-hidden="true">·</span>
              <span className="mono">{modelName}</span>
            </>
          )}
        </div>

        <h1 id="story-headline" className="story-headline">
          Your tests already tell every failure apart.
        </h1>

        <p className="story-lead">
          No mix-ups were found. Your tests noticed{' '}
          <strong className="mono">
            {advice.noticed.now} of {advice.noticed.of}
          </strong>{' '}
          failures and told apart{' '}
          <strong className="mono">
            {advice.told_apart.now} of {advice.told_apart.of}
          </strong>{' '}
          failure pairs, confirmed on fresh runs.
        </p>

        {advice.no_help.length > 0 && (
          <section className="story-block" aria-label="Tests that did not help">
            <h2 className="story-step-title">Tests that did not separate anything we tried</h2>
            <ul className="story-plain-list">
              {advice.no_help.map((id) => (
                <li key={id}>{signalMap.get(id)?.label ?? id}</li>
              ))}
            </ul>
          </section>
        )}

        {hasReport && (
          <div className="story-footer-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => onShowFullProof()}
            >
              Show me the proof
            </button>
          </div>
        )}
      </article>
    );
  }

  const condA = conditionMap.get(mixup.a);
  const condB = conditionMap.get(mixup.b);
  const causeA = conditionCause(condA, mixup.a);
  const causeB = conditionCause(condB, mixup.b);
  const isUnnoticed = mixup.kind === 'unnoticed';
  const example = mixup.example;
  const fixSignal = mixup.fix ? signalMap.get(mixup.fix.check) : undefined;
  const fixBranches = resolveFixBranches(mixup);
  const otherCount = advice.mixups.length - 1;

  const sameInput =
    example !== null &&
    example.a.input !== undefined &&
    example.a.input === example.b.input;

  return (
    <article className="story-screen" aria-labelledby="story-headline">
      <div className="story-meta">
        <span>{advice.system.name}</span>
        {modelName && (
          <>
            <span aria-hidden="true">·</span>
            <span className="mono">{modelName}</span>
          </>
        )}
        {advice.mixups.length > 1 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="mono">
              Problem {safeIndex + 1} of {advice.mixups.length}
            </span>
          </>
        )}
      </div>

      {/* 1. Headline */}
      <h1 id="story-headline" className="story-headline">
        {isUnnoticed
          ? 'Your tests miss this completely.'
          : "When your agent fails like this, you won't know what to fix."}
      </h1>

      {/* 2. Your user gets this answer */}
      <section className="story-block" aria-labelledby="story-step-answer">
        <h2 id="story-step-answer" className="story-step-title">
          Your user gets this answer
        </h2>

        {!example ? (
          <p className="story-muted">No matching example run was recorded for this pair.</p>
        ) : example.same_output ? (
          <div className="example-box">
            <div className="example-field">
              <div className="example-label">User asked</div>
              <p className="example-text">{example.a.input || 'Not recorded'}</p>
            </div>
            <div className="example-field">
              <div className="example-label">User got</div>
              <pre className="example-output">{example.a.output || 'Not recorded'}</pre>
            </div>
            <p className="example-caption mono">
              Same answer in both failures ({example.phase} run, repeat #{example.repeat}).
            </p>
          </div>
        ) : (
          <div className="example-split-wrap">
            {sameInput && (
              <div className="example-box example-box--question">
                <div className="example-label">User asked</div>
                <p className="example-text">{example.a.input || 'Not recorded'}</p>
              </div>
            )}
            <div className="story-two-col">
              <div className="example-box">
                <div className="example-side-heading">{causeA}</div>
                {!sameInput && (
                  <div className="example-field">
                    <div className="example-label">User asked</div>
                    <p className="example-text">{example.a.input || 'Not recorded'}</p>
                  </div>
                )}
                <div className="example-field">
                  <div className="example-label">User got</div>
                  <pre className="example-output">{example.a.output || 'Not recorded'}</pre>
                </div>
              </div>

              <div className="example-box">
                <div className="example-side-heading">{causeB}</div>
                {!sameInput && (
                  <div className="example-field">
                    <div className="example-label">User asked</div>
                    <p className="example-text">{example.b.input || 'Not recorded'}</p>
                  </div>
                )}
                <div className="example-field">
                  <div className="example-label">User got</div>
                  <pre className="example-output">{example.b.output || 'Not recorded'}</pre>
                </div>
              </div>
            </div>
            <p className="example-caption mono">
              Different answers on this repeat ({example.phase} run, repeat #{example.repeat}).
            </p>
          </div>
        )}
      </section>

      {/* 3. Your tests say this */}
      <section className="story-block" aria-labelledby="story-step-tests">
        <h2 id="story-step-tests" className="story-step-title">
          Your tests say this
        </h2>

        {!example ? (
          <p className="story-muted">No matching example run was recorded.</p>
        ) : example.same_tests ? (
          <div className="story-card">
            {renderFailedList(example.a.failed)}
          </div>
        ) : (
          <div className="story-two-col">
            <div className="story-card">
              <div className="example-side-heading">{causeA}</div>
              {renderFailedList(example.a.failed)}
            </div>
            <div className="story-card">
              <div className="example-side-heading">{causeB}</div>
              {renderFailedList(example.b.failed)}
            </div>
          </div>
        )}
      </section>

      {/* 4. It could be either of these */}
      <section className="story-block" aria-labelledby="story-step-causes">
        <h2 id="story-step-causes" className="story-step-title">
          {isUnnoticed ? 'Healthy vs. what actually went wrong' : 'It could be either of these'}
        </h2>
        <p className="story-hint">Click any count to open the actual runs behind it.</p>

        <div className="story-two-col">
          {(
            [
              { id: mixup.a, otherId: mixup.b, cond: condA, side: 'a' as const },
              { id: mixup.b, otherId: mixup.a, cond: condB, side: 'b' as const },
            ] as const
          ).map(({ id, otherId, cond, side }) => {
            const isHealthy = id === 'healthy';
            const cause = conditionCause(cond, id);
            const fixText = cond?.fix;
            return (
              <div key={id} className="story-card cause-card">
                <h3 className="cause-card__title">{cause}</h3>
                {isHealthy ? (
                  <p className="cause-card__fix">Healthy run — nothing to fix.</p>
                ) : fixText ? (
                  <p className="cause-card__fix">
                    <span aria-hidden="true">→ </span>
                    <strong>{fixText}</strong>
                  </p>
                ) : null}

                <ul className="cause-counts-list">
                  {mixup.tests.map((t) => {
                    const sigLabel = signalMap.get(t.id)?.label ?? t.id;
                    const phaseCounts = side === 'a' ? t.a : t.b;
                    return (
                      <li key={t.id} className="cause-count-row">
                        <span className="cause-count-row__name">{sigLabel}</span>
                        <span className="cause-count-row__btns">
                          <button
                            type="button"
                            className="count-btn"
                            onClick={() =>
                              onOpenProof({
                                conditionId: id,
                                signalId: t.id,
                                compareConditionId: otherId,
                                preferredPhase: 'select',
                              })
                            }
                            aria-label={`${sigLabel} under ${cause}: ${formatPlainFailed(phaseCounts.select)} on selection runs. Open runs.`}
                          >
                            {formatPlainFailed(phaseCounts.select)}
                          </button>
                          <button
                            type="button"
                            className="count-btn count-btn--subtle"
                            onClick={() =>
                              onOpenProof({
                                conditionId: id,
                                signalId: t.id,
                                compareConditionId: otherId,
                                preferredPhase: 'fresh',
                              })
                            }
                            aria-label={`${sigLabel} under ${cause}: ${formatPlainFailed(phaseCounts.fresh)} on fresh runs. Open runs.`}
                          >
                            fresh: {formatPlainFailed(phaseCounts.fresh)}
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Add this check, and you'll know */}
      <section className="story-block" aria-labelledby="story-step-fix">
        <h2 id="story-step-fix" className="story-step-title">
          Add this check, and you&apos;ll know
        </h2>

        {!mixup.fix || !fixBranches ? (
          <div className="story-card story-card--warning" role="status">
            <p className="fix-none-title">
              <span aria-hidden="true">⊘</span> None of your checks can tell these apart yet.
            </p>
            <p className="story-muted">
              None of the checks in this file separated these two on both selection and fresh runs.
            </p>
          </div>
        ) : (
          <div className="story-card fix-card">
            <div className="fix-card__header">
              <h3 className="fix-card__check">{fixSignal?.label ?? mixup.fix.check}</h3>
              {fixSignal?.checks && (
                <p className="fix-card__looks-at">
                  <strong>Looks at:</strong> {fixSignal.checks}
                </p>
              )}
              <p className="fix-card__scope">
                Between <strong>{causeA}</strong> and <strong>{causeB}</strong>:
              </p>
            </div>

            <div className="story-two-col">
              {/* If it fails */}
              {(() => {
                const branch = fixBranches.onFail;
                const branchCond = conditionMap.get(branch.conditionId);
                const otherId = branch.conditionId === mixup.a ? mixup.b : mixup.a;
                const branchCause = conditionCause(branchCond, branch.conditionId);
                const branchFix =
                  branch.conditionId === 'healthy'
                    ? 'Nothing to fix (healthy)'
                    : conditionFix(branchCond, branch.conditionId);
                return (
                  <div className="fix-branch fix-branch--fails">
                    <div className="fix-branch__eyebrow">
                      <span aria-hidden="true">✕</span> If it fails
                    </div>
                    <div className="fix-branch__action">{branchFix}</div>
                    {branchCause !== branchFix && (
                      <div className="fix-branch__cause">{branchCause}</div>
                    )}
                    <div className="fix-branch__counts">
                      <button
                        type="button"
                        className="count-btn"
                        onClick={() =>
                          onOpenProof({
                            conditionId: branch.conditionId,
                            signalId: mixup.fix!.check,
                            compareConditionId: otherId,
                            preferredPhase: 'select',
                          })
                        }
                      >
                        {formatPlainFailed(branch.counts.select)}
                      </button>
                      <button
                        type="button"
                        className="count-btn count-btn--subtle"
                        onClick={() =>
                          onOpenProof({
                            conditionId: branch.conditionId,
                            signalId: mixup.fix!.check,
                            compareConditionId: otherId,
                            preferredPhase: 'fresh',
                          })
                        }
                      >
                        fresh: {formatPlainFailed(branch.counts.fresh)}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* If it passes */}
              {(() => {
                const branch = fixBranches.onPass;
                const branchCond = conditionMap.get(branch.conditionId);
                const otherId = branch.conditionId === mixup.a ? mixup.b : mixup.a;
                const branchCause = conditionCause(branchCond, branch.conditionId);
                const branchFix =
                  branch.conditionId === 'healthy'
                    ? 'Nothing to fix (healthy)'
                    : conditionFix(branchCond, branch.conditionId);
                return (
                  <div className="fix-branch fix-branch--passes">
                    <div className="fix-branch__eyebrow">
                      <span aria-hidden="true">✓</span> If it passes
                    </div>
                    <div className="fix-branch__action">{branchFix}</div>
                    {branchCause !== branchFix && (
                      <div className="fix-branch__cause">{branchCause}</div>
                    )}
                    <div className="fix-branch__counts">
                      <button
                        type="button"
                        className="count-btn"
                        onClick={() =>
                          onOpenProof({
                            conditionId: branch.conditionId,
                            signalId: mixup.fix!.check,
                            compareConditionId: otherId,
                            preferredPhase: 'select',
                          })
                        }
                      >
                        {formatPlainPassed(branch.counts.select)} (
                        {formatPlainFailed(branch.counts.select)})
                      </button>
                      <button
                        type="button"
                        className="count-btn count-btn--subtle"
                        onClick={() =>
                          onOpenProof({
                            conditionId: branch.conditionId,
                            signalId: mixup.fix!.check,
                            compareConditionId: otherId,
                            preferredPhase: 'fresh',
                          })
                        }
                      >
                        fresh: {formatPlainPassed(branch.counts.fresh)}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* 6. Your tests mix up N more problems like this */}
      <section className="story-block story-block--more" aria-label="More mix-ups and full proof">
        {otherCount > 0 && (
          <div className="more-mixups">
            <button
              type="button"
              className="btn btn--secondary more-mixups__toggle"
              aria-expanded={listOpen}
              onClick={() => setListOpen((prev) => !prev)}
            >
              <span>
                Your tests mix up {otherCount} more{' '}
                {otherCount === 1 ? 'problem' : 'problems'} like this
              </span>
              <span aria-hidden="true">{listOpen ? '▲' : '▼'}</span>
            </button>

            {listOpen && (
              <ul className="mixup-picker-list" aria-label="All mixed-up problems">
                {advice.mixups.map((item, idx) => {
                  const itemCauseA = conditionCause(conditionMap.get(item.a), item.a);
                  const itemCauseB = conditionCause(conditionMap.get(item.b), item.b);
                  const itemFixLabel = item.fix
                    ? signalMap.get(item.fix.check)?.label ?? item.fix.check
                    : null;
                  const isCurrent = idx === safeIndex;

                  return (
                    <li key={`${item.a}-${item.b}`}>
                      <button
                        type="button"
                        className={`mixup-picker-btn ${isCurrent ? 'mixup-picker-btn--active' : ''}`}
                        aria-current={isCurrent ? 'true' : undefined}
                        onClick={() => {
                          onSelectMixupIndex(idx);
                          const reduced = window.matchMedia?.(
                            '(prefers-reduced-motion: reduce)'
                          ).matches;
                          window.scrollTo({
                            top: 0,
                            behavior: reduced ? 'auto' : 'smooth',
                          });
                        }}
                      >
                        <span className="mixup-picker-btn__num mono">{idx + 1}</span>
                        <span className="mixup-picker-btn__body">
                          <span className="mixup-picker-btn__title">
                            {item.kind === 'unnoticed'
                              ? `Missed: ${itemCauseB}`
                              : `${itemCauseA} vs. ${itemCauseB}`}
                          </span>
                          <span className="mixup-picker-btn__sub">
                            {itemFixLabel
                              ? `Add check: ${itemFixLabel}`
                              : 'None of your checks can tell these apart yet'}
                          </span>
                        </span>
                        {isCurrent && <span className="mixup-picker-btn__now mono">Showing</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="story-summary-bar">
          <div className="story-summary-bar__stats">
            <span>
              Right now: notices{' '}
              <strong className="mono">
                {advice.noticed.now}/{advice.noticed.of}
              </strong>{' '}
              failures and tells apart{' '}
              <strong className="mono">
                {advice.told_apart.now}/{advice.told_apart.of}
              </strong>{' '}
              pairs.
            </span>
            {advice.add.length > 0 && (
              <span>
                {' '}
                Adding{' '}
                <strong>
                  {advice.add
                    .map((item) => signalMap.get(item.check)?.label ?? item.check)
                    .join(' and ')}
                </strong>{' '}
                brings you to{' '}
                <strong className="mono">
                  {advice.noticed.after}/{advice.noticed.of}
                </strong>{' '}
                noticed and{' '}
                <strong className="mono">
                  {advice.told_apart.after}/{advice.told_apart.of}
                </strong>{' '}
                pairs told apart (confirmed on fresh runs).
              </span>
            )}
          </div>

          {hasReport && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => onShowFullProof([mixup.a, mixup.b])}
            >
              Show me the proof
            </button>
          )}
        </div>
      </section>
    </article>
  );
}
