import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatCount,
  getConditionMap,
  getRunsForConditionAndSignal,
  getSignalMap,
  getTestMap,
} from '../data/analysis';
import type {
  ConditionSpec,
  ProofTarget,
  ReportData,
  RunPhase,
  RunRecord,
  RunsData,
  SignalSpec,
} from '../data/types';

interface ProofDrawerProps {
  target: ProofTarget | null;
  conditions: ConditionSpec[];
  signals: SignalSpec[];
  report: ReportData | null;
  runs: RunsData | null;
  warnings: string[];
  onClose: () => void;
  onChangeTarget: (next: ProofTarget) => void;
  onRequestLoadFiles: () => void;
}

function formatUnknownValue(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === null || val === undefined) return '';
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'summary',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    const closedDetails = el.closest('details:not([open])');
    if (closedDetails) {
      const summary = el.closest('summary');
      if (!summary || summary.parentElement !== closedDetails) {
        return false;
      }
    }
    return el.getAttribute('aria-hidden') !== 'true';
  });
}

export function ProofDrawer({
  target,
  conditions,
  signals,
  report,
  runs,
  warnings,
  onClose,
  onChangeTarget,
  onRequestLoadFiles,
}: ProofDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [phaseOverride, setPhaseOverride] = useState<{
    target: ProofTarget;
    phase: RunPhase;
  } | null>(null);

  const phaseTab: RunPhase =
    phaseOverride && phaseOverride.target === target
      ? phaseOverride.phase
      : target?.preferredPhase === 'fresh'
        ? 'fresh'
        : 'select';

  const setPhaseTab = (phase: RunPhase) => {
    if (target) {
      setPhaseOverride({ target, phase });
    }
  };

  const isOpen = target !== null;

  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = getFocusableElements(drawerRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          drawerRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !drawerRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !drawerRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const drawer = drawerRef.current;
      if (!drawer) return;
      if (e.target instanceof Node && !drawer.contains(e.target)) {
        const focusables = getFocusableElements(drawer);
        (focusables[0] ?? drawer).focus();
      }
    };

    window.addEventListener('keydown', handleKey);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('focusin', handleFocusIn);
      prevFocus?.focus?.();
    };
  }, [isOpen, onClose]);

  const conditionMap = useMemo(() => getConditionMap({ conditions }), [conditions]);
  const signalMap = useMemo(() => getSignalMap({ signals }), [signals]);
  const testMap = useMemo(() => (report ? getTestMap(report) : new Map()), [report]);

  const cellRuns = useMemo(() => {
    if (!target) return null;
    return getRunsForConditionAndSignal(runs, target.conditionId, target.signalId);
  }, [runs, target]);

  if (!target) return null;

  const condition = conditionMap.get(target.conditionId);
  const compareCondition = target.compareConditionId
    ? conditionMap.get(target.compareConditionId)
    : undefined;
  const signal = signalMap.get(target.signalId);
  const test = testMap.get(target.signalId);
  const reportSelectCount = test?.fired[target.conditionId];

  const hasFreshRuns = (cellRuns?.freshRuns.length ?? 0) > 0;
  const activePhase: RunPhase = phaseTab === 'fresh' && hasFreshRuns ? 'fresh' : 'select';
  const visibleRuns: RunRecord[] =
    activePhase === 'fresh' ? cellRuns?.freshRuns ?? [] : cellRuns?.selectRuns ?? [];
  const visibleFired =
    activePhase === 'fresh' ? cellRuns?.freshFired ?? 0 : cellRuns?.selectFired ?? 0;

  return (
    <div className="drawer-backdrop" role="presentation" onClick={onClose}>
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="proof-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="proof-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="proof-drawer__header">
          <div>
            <h2 id="proof-drawer-title" className="proof-drawer__title">
              {signal?.label ?? target.signalId}
            </h2>
            <p className="proof-drawer__subtitle">
              {condition?.label ?? target.conditionId}
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="header-link"
            onClick={onClose}
            aria-label="Close proof panel"
          >
            Close
          </button>
        </div>

        <div className="proof-drawer__body">
          {((signal?.checks && signal.checks !== signal.label) ||
            (condition?.what_we_did && condition.what_we_did !== condition.label)) && (
            <div className="proof-context">
              {signal?.checks && signal.checks !== signal.label && (
                <p>Checks: {signal.checks}</p>
              )}
              {condition?.what_we_did && condition.what_we_did !== condition.label && (
                <p>Condition: {condition.what_we_did}</p>
              )}
            </div>
          )}

          {compareCondition && (
            <div className="proof-switch-row">
              <span className="proof-meta">Showing {condition?.label ?? target.conditionId}</span>
              <button
                type="button"
                className="header-link"
                onClick={() =>
                  onChangeTarget({
                    conditionId: compareCondition.id,
                    signalId: target.signalId,
                    compareConditionId: target.conditionId,
                    preferredPhase: activePhase,
                  })
                }
              >
                Switch to {compareCondition.label}
              </button>
            </div>
          )}

          {warnings.length > 0 && (
            <p className="proof-warning" role="alert">
              {warnings.join(' ')}
            </p>
          )}

          {!runs ? (
            <div className="proof-empty">
              <p>Raw runs (runs.json) are not loaded.</p>
              {reportSelectCount && (
                <p className="proof-meta">
                  Selection runs: {formatCount(reportSelectCount)} failed.
                </p>
              )}
              <button
                type="button"
                className="issue-action-btn issue-action-btn--add"
                onClick={onRequestLoadFiles}
              >
                Load runs.json
              </button>
            </div>
          ) : (
            <>
              <div className="proof-phase-bar">
                <div className="proof-phase-tabs" role="tablist" aria-label="Run phase">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activePhase === 'select'}
                    className={`issues-tab ${activePhase === 'select' ? 'issues-tab--active' : ''}`}
                    onClick={() => setPhaseTab('select')}
                  >
                    Selection ({cellRuns?.selectRuns.length ?? 0})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activePhase === 'fresh'}
                    disabled={!hasFreshRuns}
                    className={`issues-tab ${activePhase === 'fresh' ? 'issues-tab--active' : ''}`}
                    onClick={() => setPhaseTab('fresh')}
                  >
                    Fresh ({cellRuns?.freshRuns.length ?? 0})
                  </button>
                </div>

                <div className="proof-meta">
                  Failed {visibleFired}/{visibleRuns.length}{' '}
                  {activePhase === 'fresh' ? 'fresh' : 'selection'} runs
                </div>
              </div>

              {!hasFreshRuns && (
                <p className="proof-meta">
                  No fresh runs exist in the loaded runs.json for this condition.
                </p>
              )}

              {visibleRuns.length === 0 ? (
                <p className="proof-meta">No runs found for this condition.</p>
              ) : (
                <div className="run-list">
                  {visibleRuns.map((run) => {
                    const fired = run.fired[target.signalId] === true;
                    const rawEvidence =
                      run.evidence &&
                      Object.prototype.hasOwnProperty.call(run.evidence, target.signalId)
                        ? run.evidence[target.signalId]
                        : undefined;
                    const hasEvidence =
                      rawEvidence !== undefined && rawEvidence !== null && rawEvidence !== '';
                    const hasTrace = Array.isArray(run.trace) && run.trace.length > 0;
                    const otherFiredSignals = signals.filter(
                      (s) => s.id !== target.signalId && run.fired[s.id] === true
                    );

                    return (
                      <article key={`${run.phase}-${run.repeat}`} className="run-row">
                        <div className="run-row__head">
                          <span className="proof-meta">
                            {run.phase === 'fresh' ? 'Fresh' : 'Selection'} run #{run.repeat}
                          </span>
                          <span className="run-row__status">
                            {fired ? 'Failed' : 'Passed'}
                          </span>
                        </div>

                        <div className="run-block">
                          <div className="run-block__label">Evidence</div>
                          {hasEvidence ? (
                            <pre className="run-code">{formatUnknownValue(rawEvidence)}</pre>
                          ) : fired ? (
                            <p className="proof-meta">
                              Test evidence was not recorded for this run.
                            </p>
                          ) : (
                            <p className="proof-meta">
                              Passed, so there is no failure to explain.
                            </p>
                          )}
                        </div>

                        <div className="run-block">
                          <div className="run-block__label">Agent steps</div>
                          {hasTrace ? (
                            <ol className="trace-list">
                              {run.trace!.map((step, idx) => (
                                <li key={idx} className="trace-step">
                                  <div className="trace-step__head">
                                    <span>
                                      Step {idx + 1}
                                      {step.component ? ` · ${step.component}` : ''}
                                    </span>
                                  </div>
                                  {step.input !== undefined && (
                                    <div className="trace-step__io">
                                      <span className="proof-meta">Input</span>
                                      <pre className="run-code">
                                        {formatUnknownValue(step.input)}
                                      </pre>
                                    </div>
                                  )}
                                  {step.output !== undefined && (
                                    <div className="trace-step__io">
                                      <span className="proof-meta">Output</span>
                                      <pre className="run-code">
                                        {formatUnknownValue(step.output)}
                                      </pre>
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <p className="proof-meta">
                              Agent steps were not recorded for this run.
                            </p>
                          )}
                        </div>

                        <details className="run-other-signals">
                          <summary>
                            Other tests in this run ({otherFiredSignals.length} also failed)
                          </summary>
                          <ul className="run-other-signals__list">
                            {signals
                              .filter((s) => s.id !== target.signalId)
                              .map((s) => {
                                const didFire = run.fired[s.id] === true;
                                return (
                                  <li key={s.id} className="run-other-signals__item">
                                    <button
                                      type="button"
                                      className="inline-link"
                                      onClick={() =>
                                        onChangeTarget({
                                          ...target,
                                          signalId: s.id,
                                          preferredPhase: activePhase,
                                        })
                                      }
                                    >
                                      {s.label}
                                    </button>
                                    <span className="proof-meta">
                                      {didFire ? 'Failed' : 'Passed'}
                                    </span>
                                  </li>
                                );
                              })}
                          </ul>
                        </details>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
