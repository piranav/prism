import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSolvesLookup,
  conditionCause,
  conditionFix,
  formatAnswerText,
  getActiveCheckForMixup,
  getCheckImpactText,
  getConditionMap,
  getIssueProgress,
  getSignalMap,
  getUnusedTestSummary,
  isMixupSolved,
  issueSideLabel,
  orientMixupForIssue,
} from '../data/analysis';
import type { AdviceData, IssueItem, ProofTarget, ReportData, RunsData } from '../data/types';

type IssueTabId = 'mixed' | 'missed' | 'unused';

interface IssuesScreenProps {
  advice: AdviceData;
  report: ReportData | null;
  runs: RunsData | null;
  onOpenProof: (target: ProofTarget) => void;
}

function initialTabForAdvice(advice: AdviceData): IssueTabId {
  if (advice.issues.some((i) => i.kind === 'mixed_up')) return 'mixed';
  if (advice.issues.some((i) => i.kind === 'unnoticed')) return 'missed';
  if (advice.no_help.length > 0) return 'unused';
  return 'mixed';
}

export function IssuesScreen({ advice, report, runs, onOpenProof }: IssuesScreenProps) {
  const [activeTab, setActiveTab] = useState<IssueTabId>(() => initialTabForAdvice(advice));
  const [openIndex, setOpenIndex] = useState<number>(0);
  const [addedChecks, setAddedChecks] = useState<Set<string>>(() => new Set());
  const [mixupSteps, setMixupSteps] = useState<Record<string, number>>({});
  const [copiedCheckId, setCopiedCheckId] = useState<string | null>(null);
  const [manualCopyCheckId, setManualCopyCheckId] = useState<string | null>(null);
  const manualCodeRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset UI state when a different advice.json is loaded.
  useEffect(() => {
    setActiveTab(initialTabForAdvice(advice));
    setOpenIndex(0);
    setAddedChecks(new Set());
    setMixupSteps({});
    setCopiedCheckId(null);
    setManualCopyCheckId(null);
  }, [advice]);

  // Select the fallback code block automatically when clipboard copy fails.
  useEffect(() => {
    if (manualCopyCheckId && manualCodeRef.current) {
      manualCodeRef.current.focus();
      manualCodeRef.current.select();
    }
  }, [manualCopyCheckId]);

  const conditionMap = useMemo(() => getConditionMap(advice), [advice]);
  const signalMap = useMemo(() => getSignalMap(advice), [advice]);
  const solvesLookup = useMemo(() => buildSolvesLookup(advice), [advice]);

  const mixedIssues = useMemo(
    () => advice.issues.filter((i) => i.kind === 'mixed_up'),
    [advice.issues]
  );
  const missedIssues = useMemo(
    () => advice.issues.filter((i) => i.kind === 'unnoticed'),
    [advice.issues]
  );

  const openMixedCount = useMemo(
    () =>
      mixedIssues.filter(
        (iss) => !getIssueProgress(iss, advice, addedChecks, solvesLookup).isFixed
      ).length,
    [mixedIssues, advice, addedChecks, solvesLookup]
  );

  const openMissedCount = useMemo(
    () =>
      missedIssues.filter(
        (iss) => !getIssueProgress(iss, advice, addedChecks, solvesLookup).isFixed
      ).length,
    [missedIssues, advice, addedChecks, solvesLookup]
  );

  const totalIssues = advice.issues.length;
  const openTotal = openMixedCount + openMissedCount;
  const headingText =
    totalIssues === 0
      ? 'No issues'
      : openTotal === 0
        ? 'All fixed'
        : `${openTotal} ${openTotal === 1 ? 'issue' : 'issues'}`;

  const toggleCheck = useCallback((checkId: string) => {
    setAddedChecks((prev) => {
      const next = new Set(prev);
      if (next.has(checkId)) {
        next.delete(checkId);
      } else {
        next.add(checkId);
      }
      return next;
    });
    setCopiedCheckId(null);
    setManualCopyCheckId((prev) => (prev === checkId ? null : prev));
  }, []);

  const handleCopyCode = useCallback(async (checkId: string, code: string) => {
    setCopiedCheckId(null);
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      setManualCopyCheckId(checkId);
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setManualCopyCheckId(null);
      setCopiedCheckId(checkId);
    } catch {
      setManualCopyCheckId(checkId);
    }
  }, []);

  const selectTab = (tab: IssueTabId) => {
    setActiveTab(tab);
    setOpenIndex(0);
    setManualCopyCheckId(null);
  };

  const renderIssueList = (items: IssueItem[], tabKey: string) => {
    if (items.length === 0) {
      if (tabKey === 'missed') {
        return (
          <p className="issues-empty">
            None. Your tests caught all {advice.noticed.of} failures we caused.
          </p>
        );
      }
      return (
        <p className="issues-empty">
          None. Your tests tell apart all {advice.told_apart.of} failure pairs.
        </p>
      );
    }

    return (
      <div>
        {items.map((issue, idx) => {
          const issueKey = `${tabKey}-${idx}-${issue.a.component}-${issue.b.component}`;
          const isOpen = openIndex === idx;
          const progress = getIssueProgress(issue, advice, addedChecks, solvesLookup);
          const sideALabel = issueSideLabel(issue.a, conditionMap);
          const sideBLabel = issueSideLabel(issue.b, conditionMap);

          const rawStep = mixupSteps[issueKey] ?? 0;
          const stepIndex = Math.min(Math.max(rawStep, 0), Math.max(issue.mixups.length - 1, 0));
          const mixupIdx = issue.mixups[stepIndex];
          const mixup = mixupIdx !== undefined ? advice.mixups[mixupIdx] : undefined;

          const oriented = mixup ? orientMixupForIssue(issue, mixup) : null;
          const currentSolved = mixup ? isMixupSolved(mixup, addedChecks, solvesLookup) : false;
          const sameOutput = Boolean(mixup?.example?.same_output);
          const apart = currentSolved || !sameOutput;
          const together = !apart;

          const answerA = formatAnswerText(oriented?.exampleA?.output);
          const answerB = formatAnswerText(oriented?.exampleB?.output);
          const answerLabel = !mixup?.example
            ? 'No example answer recorded'
            : sameOutput
              ? 'Same answer'
              : issue.kind === 'unnoticed'
                ? 'Two answers'
                : 'Two wrong answers';

          const relevantTests = mixup
            ? (() => {
                const failedSome = mixup.tests.filter(
                  (t) =>
                    t.a.select[0] > 0 ||
                    t.b.select[0] > 0 ||
                    t.a.fresh[0] > 0 ||
                    t.b.fresh[0] > 0
                );
                return failedSome.length > 0 ? failedSome : mixup.tests;
              })()
            : [];

          const activeCheck = mixup
            ? getActiveCheckForMixup(mixup, advice, addedChecks, solvesLookup, report)
            : null;
          const activeSignal = activeCheck ? signalMap.get(activeCheck.checkId) : undefined;
          const impactText = activeCheck
            ? getCheckImpactText(activeCheck.checkId, advice, solvesLookup)
            : '';

          const failIsRed =
            activeCheck && oriented ? activeCheck.failCondId === oriented.condA : true;
          const passIsRed =
            activeCheck && oriented ? activeCheck.passCondId === oriented.condA : false;

          const failFixText = activeCheck?.failCondId
            ? activeCheck.failCondId === 'healthy'
              ? 'Nothing to fix'
              : conditionFix(conditionMap.get(activeCheck.failCondId), activeCheck.failCondId)
            : null;
          const passFixText = activeCheck?.passCondId
            ? activeCheck.passCondId === 'healthy'
              ? 'Nothing to fix'
              : conditionFix(conditionMap.get(activeCheck.passCondId), activeCheck.passCondId)
            : null;

          return (
            <article key={issueKey} className="issue-item">
              <h2 className="issue-heading">
                <button
                  type="button"
                  className="issue-trigger"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? -1 : idx)}
                >
                  <span className="issue-cause issue-cause--a">{sideALabel}</span>
                  <span className="issue-cause issue-cause--b">
                    <span className="issue-or">or </span>
                    {sideBLabel}
                  </span>
                  <span
                    className={`issue-status ${
                      progress.isFixed ? 'issue-status--fixed' : 'issue-status--open'
                    }`}
                  >
                    {progress.isFixed ? 'Fixed' : 'Open'}
                  </span>
                </button>
              </h2>

              {isOpen && mixup && oriented && (
                <div className="issue-body">
                  {issue.mixups.length > 1 && (
                    <div className="issue-stepper" role="group" aria-label="Cases in this issue">
                      <span className="issue-stepper__count">
                        Case {stepIndex + 1} of {issue.mixups.length}
                        {progress.solvedCount > 0 && !progress.isFixed
                          ? ` (${progress.solvedCount} of ${progress.totalCount} fixed)`
                          : ''}
                      </span>
                      <span className="issue-stepper__pair">
                        <span className="cause-a">
                          {conditionCause(conditionMap.get(oriented.condA), oriented.condA)}
                        </span>
                        <span className="issue-or"> or </span>
                        <span className="cause-b">
                          {conditionCause(conditionMap.get(oriented.condB), oriented.condB)}
                        </span>
                      </span>
                      <span className="issue-stepper__controls">
                        <button
                          type="button"
                          className="stepper-btn"
                          disabled={stepIndex === 0}
                          onClick={() =>
                            setMixupSteps((prev) => ({
                              ...prev,
                              [issueKey]: Math.max(0, stepIndex - 1),
                            }))
                          }
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          className="stepper-btn"
                          disabled={stepIndex >= issue.mixups.length - 1}
                          onClick={() =>
                            setMixupSteps((prev) => ({
                              ...prev,
                              [issueKey]: Math.min(issue.mixups.length - 1, stepIndex + 1),
                            }))
                          }
                        >
                          Next
                        </button>
                      </span>
                    </div>
                  )}

                  <div className="issue-answer-block">
                    <p className="issue-answer-label">{answerLabel}</p>
                    <div
                      className={`split-answer ${
                        together ? 'split-answer--together' : 'split-answer--apart'
                      }`}
                    >
                      <p className="split-answer__line split-answer__line--a">{answerA}</p>
                      <p
                        aria-hidden={together}
                        className="split-answer__line split-answer__line--b"
                      >
                        {answerB}
                      </p>
                    </div>
                  </div>

                  <div className="issue-columns">
                    <div>
                      <h3 className="issue-col-heading">Your tests</h3>
                      {relevantTests.map((t) => {
                        const sigLabel = signalMap.get(t.id)?.label ?? t.id;
                        const countA = oriented.swapped ? t.b.select : t.a.select;
                        const countB = oriented.swapped ? t.a.select : t.b.select;
                        const causeALabel = conditionCause(
                          conditionMap.get(oriented.condA),
                          oriented.condA
                        );
                        const causeBLabel = conditionCause(
                          conditionMap.get(oriented.condB),
                          oriented.condB
                        );

                        return (
                          <div key={t.id} className="issue-row">
                            <span className="issue-row__label">{sigLabel}</span>
                            <button
                              type="button"
                              className="issue-count-btn cause-a"
                              aria-label={`${sigLabel} for ${causeALabel}: ${countA[0]} of ${countA[1]} failed. Open runs.`}
                              onClick={() =>
                                onOpenProof({
                                  conditionId: oriented.condA,
                                  signalId: t.id,
                                  compareConditionId: oriented.condB,
                                  preferredPhase: 'select',
                                })
                              }
                            >
                              {countA[0]}/{countA[1]} failed
                            </button>
                            <button
                              type="button"
                              className="issue-count-btn cause-b"
                              aria-label={`${sigLabel} for ${causeBLabel}: ${countB[0]} of ${countB[1]} failed. Open runs.`}
                              onClick={() =>
                                onOpenProof({
                                  conditionId: oriented.condB,
                                  signalId: t.id,
                                  compareConditionId: oriented.condA,
                                  preferredPhase: 'select',
                                })
                              }
                            >
                              {countB[0]}/{countB[1]} failed
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div>
                      {!activeCheck ? (
                        <h3 className="issue-col-heading">
                          No check here can tell these apart yet.
                        </h3>
                      ) : (
                        <>
                          <h3 className="issue-col-heading">
                            {activeCheck.isAdded ? 'Check added' : 'Missing check'}:{' '}
                            {activeSignal?.label ?? activeCheck.checkId}
                          </h3>

                          {failFixText && activeCheck.failCondId && (
                            <div className="issue-row">
                              <span className="issue-row__key">Fails</span>
                              <span
                                className={`issue-row__value ${
                                  failIsRed ? 'cause-a' : 'cause-b'
                                }`}
                              >
                                {failFixText}
                              </span>
                              {activeCheck.failCounts && (
                                <button
                                  type="button"
                                  className={`issue-count-btn ${
                                    failIsRed ? 'cause-a' : 'cause-b'
                                  }`}
                                  aria-label={`${activeSignal?.label ?? activeCheck.checkId} when failing (${failFixText}): ${activeCheck.failCounts.select[0]} of ${activeCheck.failCounts.select[1]} failed. Open runs.`}
                                  onClick={() =>
                                    onOpenProof({
                                      conditionId: activeCheck.failCondId!,
                                      signalId: activeCheck.checkId,
                                      compareConditionId: activeCheck.passCondId ?? undefined,
                                      preferredPhase: 'select',
                                    })
                                  }
                                >
                                  {activeCheck.failCounts.select[0]}/
                                  {activeCheck.failCounts.select[1]} failed
                                </button>
                              )}
                            </div>
                          )}

                          {passFixText && activeCheck.passCondId && (
                            <div className="issue-row">
                              <span className="issue-row__key">Passes</span>
                              <span
                                className={`issue-row__value ${
                                  passIsRed ? 'cause-a' : 'cause-b'
                                }`}
                              >
                                {passFixText}
                              </span>
                              {activeCheck.passCounts && (
                                <button
                                  type="button"
                                  className={`issue-count-btn ${
                                    passIsRed ? 'cause-a' : 'cause-b'
                                  }`}
                                  aria-label={`${activeSignal?.label ?? activeCheck.checkId} when passing (${passFixText}): ${activeCheck.passCounts.select[0]} of ${activeCheck.passCounts.select[1]} failed. Open runs.`}
                                  onClick={() =>
                                    onOpenProof({
                                      conditionId: activeCheck.passCondId!,
                                      signalId: activeCheck.checkId,
                                      compareConditionId: activeCheck.failCondId ?? undefined,
                                      preferredPhase: 'select',
                                    })
                                  }
                                >
                                  {activeCheck.passCounts.select[0]}/
                                  {activeCheck.passCounts.select[1]} failed
                                </button>
                              )}
                            </div>
                          )}

                          <div className="issue-actions">
                            <button
                              type="button"
                              className={`issue-action-btn ${
                                activeCheck.isAdded
                                  ? 'issue-action-btn--added'
                                  : 'issue-action-btn--add'
                              }`}
                              onClick={() => toggleCheck(activeCheck.checkId)}
                            >
                              {activeCheck.isAdded ? 'Remove check' : 'Add check'}
                            </button>

                            {activeCheck.isAdded &&
                              typeof activeSignal?.code === 'string' &&
                              activeSignal.code.trim().length > 0 && (
                                <button
                                  type="button"
                                  className="issue-action-btn issue-action-btn--secondary"
                                  onClick={() =>
                                    void handleCopyCode(activeCheck.checkId, activeSignal.code!)
                                  }
                                >
                                  {copiedCheckId === activeCheck.checkId ? 'Copied' : 'Copy code'}
                                </button>
                              )}

                            {impactText && (
                              <span className="issue-solves">{impactText}</span>
                            )}
                          </div>

                          {activeCheck.isAdded &&
                            manualCopyCheckId === activeCheck.checkId &&
                            typeof activeSignal?.code === 'string' &&
                            activeSignal.code.trim().length > 0 && (
                              <div className="manual-copy" role="region" aria-label="Check code">
                                <p className="manual-copy__hint">
                                  Could not copy automatically. Press Cmd+C or Ctrl+C to copy:
                                </p>
                                <textarea
                                  ref={manualCodeRef}
                                  readOnly
                                  aria-label={`Code for ${activeSignal.label}`}
                                  className="manual-copy__textarea"
                                  rows={Math.min(
                                    10,
                                    Math.max(2, activeSignal.code.split(/\r?\n/).length)
                                  )}
                                  value={activeSignal.code}
                                  onClick={(e) => e.currentTarget.select()}
                                />
                              </div>
                            )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  };

  const tabs: { id: IssueTabId; name: string; count: number }[] = [
    { id: 'mixed', name: "Can't tell apart", count: openMixedCount },
    { id: 'missed', name: 'Missed', count: openMissedCount },
    { id: 'unused', name: 'Unused tests', count: advice.no_help.length },
  ];

  return (
    <div className="issues-screen">
      <h1 aria-live="polite" className="issues-count">
        {headingText}
      </h1>

      <div role="group" aria-label="Issue type" className="issues-tabs">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={active}
              className={`issues-tab ${active ? 'issues-tab--active' : ''}`}
              onClick={() => selectTab(t.id)}
            >
              {t.name} {t.count}
            </button>
          );
        })}
      </div>

      {activeTab === 'mixed' && renderIssueList(mixedIssues, 'mixed')}
      {activeTab === 'missed' && renderIssueList(missedIssues, 'missed')}

      {activeTab === 'unused' &&
        (advice.no_help.length === 0 ? (
          <p className="issues-empty">
            None. Every test you run separated at least one failure.
          </p>
        ) : (
          <div>
            {advice.no_help.map((sigId) => {
              const sig = signalMap.get(sigId);
              return (
                <div key={sigId} className="unused-row">
                  <h2 className="unused-row__name">{sig?.label ?? sigId}</h2>
                  <p className="unused-row__summary">
                    {getUnusedTestSummary(sigId, runs, report)}
                  </p>
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}
