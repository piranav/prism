import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnswerSection } from './components/AnswerSection';
import { ComparePairSection } from './components/ComparePairSection';
import { HeatmapGrid } from './components/HeatmapGrid';
import { IssuesScreen } from './components/IssuesScreen';
import { ProofDrawer } from './components/ProofDrawer';
import { SystemSection } from './components/SystemSection';
import { TestsSection } from './components/TestsSection';
import {
  computeWhatIfOnSelectionRuns,
  conditionCause,
  getConditionMap,
  groupBreaksBySystem,
  pickInitialPair,
} from './data/analysis';
import {
  LoadError,
  getModelName,
  loadDefaultBundle,
  loadFromDroppedFiles,
} from './data/loader';
import type { LoadedBundle, ProofTarget, ReportData } from './data/types';

function initialEnabledTests(report: ReportData | null): Set<string> {
  if (!report) return new Set();
  return new Set(report.tests.filter((t) => t.decision === 'keep').map((t) => t.id));
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

type ViewMode = 'issues' | 'proof';

interface AppProps {
  initialBundle?: LoadedBundle;
  initialView?: ViewMode;
}

export function App({ initialBundle, initialView }: AppProps) {
  const [bundle, setBundle] = useState<LoadedBundle | null>(initialBundle ?? null);
  const [loading, setLoading] = useState(!initialBundle);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (initialView) return initialView;
    if (initialBundle) return initialBundle.advice ? 'issues' : 'proof';
    return 'issues';
  });
  const [selectedSystemTarget, setSelectedSystemTarget] = useState<string | null>(null);
  const [selectedPair, setSelectedPair] = useState<[string, string]>(() =>
    initialBundle?.report ? pickInitialPair(initialBundle.report) : ['healthy', 'healthy']
  );
  const [enabledTestIds, setEnabledTestIds] = useState<Set<string>>(() =>
    initialEnabledTests(initialBundle?.report ?? null)
  );
  const [proofTarget, setProofTarget] = useState<ProofTarget | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const applyBundle = useCallback((next: LoadedBundle, primaryChanged: boolean) => {
    setBundle(next);
    setLoadError(null);
    if (primaryChanged) {
      setSelectedSystemTarget(null);
      setSelectedPair(
        next.report ? pickInitialPair(next.report) : ['healthy', 'healthy']
      );
      setEnabledTestIds(initialEnabledTests(next.report));
      setProofTarget(null);
      setViewMode(next.advice ? 'issues' : 'proof');
    } else if (!next.advice) {
      setViewMode((prev) => (prev === 'issues' ? 'proof' : prev));
    }
  }, []);

  useEffect(() => {
    if (initialBundle) return;
    let cancelled = false;
    setLoading(true);
    loadDefaultBundle()
      .then((loaded) => {
        if (cancelled) return;
        applyBundle(loaded, true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load default files.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialBundle, applyBundle]);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      try {
        const prevAdvice = bundle?.advice ?? null;
        const prevReport = bundle?.report ?? null;
        const next = await loadFromDroppedFiles(files, bundle);
        const primaryChanged = next.advice !== prevAdvice || next.report !== prevReport;
        applyBundle(next, primaryChanged);
      } catch (err: unknown) {
        if (err instanceof LoadError || err instanceof Error) {
          setLoadError(err.message);
        } else {
          setLoadError('Could not load the selected file.');
        }
      }
    },
    [bundle, applyBundle]
  );

  const triggerFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const advice = bundle?.advice ?? null;
  const report = bundle?.report ?? null;
  const runs = bundle?.runs ?? null;
  const source = advice?.source ?? report?.source ?? null;
  const systemName = advice?.system.name ?? report?.system.name ?? '';
  const modelName = bundle ? getModelName(bundle) : null;
  const conditions = advice?.conditions ?? report?.conditions ?? [];
  const signals = advice?.signals ?? report?.signals ?? [];

  const highlightedConditions = useMemo(() => {
    const out = new Set<string>();
    if (!report || !selectedSystemTarget) return out;
    const groups = groupBreaksBySystem(report);
    if (selectedSystemTarget === '__all__') {
      for (const c of report.conditions) {
        if (c.id !== 'healthy') out.add(c.id);
      }
      return out;
    }
    if (selectedSystemTarget === '__unmapped__') {
      for (const c of groups.unmapped) out.add(c.id);
      return out;
    }
    const list =
      groups.byComponent.get(selectedSystemTarget) ??
      groups.byLink.get(selectedSystemTarget) ??
      [];
    for (const c of list) out.add(c.id);
    return out;
  }, [report, selectedSystemTarget]);

  const whatIf = useMemo(() => {
    if (!report) return null;
    return computeWhatIfOnSelectionRuns(report, enabledTestIds);
  }, [report, enabledTestIds]);

  const handleToggleTest = useCallback((testId: string) => {
    setEnabledTestIds((prev) => {
      const next = new Set(prev);
      if (next.has(testId)) {
        next.delete(testId);
      } else {
        next.add(testId);
      }
      return next;
    });
  }, []);

  const handleResetTests = useCallback(() => {
    setEnabledTestIds(initialEnabledTests(report));
  }, [report]);

  const handleComparePair = useCallback((a: string, b: string) => {
    setSelectedPair([a, b]);
    scrollToSection('section-compare');
  }, []);

  const handleJumpToStatus = useCallback(
    (status: 'confused' | 'shaky') => {
      if (!report) return;
      const found = report.pairs.find((p) => p.status === status);
      if (found) {
        setSelectedPair([found.a, found.b]);
      }
      scrollToSection('section-compare');
    },
    [report]
  );

  const handlePickConditionForCompare = useCallback((conditionId: string) => {
    setSelectedPair(([prevA, prevB]) => {
      if (conditionId === prevA || conditionId === prevB) {
        return [prevA, prevB];
      }
      return [prevA, conditionId];
    });
    scrollToSection('section-compare');
  }, []);

  const showingIssues = viewMode === 'issues' && advice !== null;
  const showingProof = !showingIssues && report !== null;

  const headerMeta = useMemo(() => {
    const parts: string[] = [];
    if (systemName) parts.push(systemName);
    if (runs) parts.push(`${runs.runs.length} runs`);
    if (modelName) parts.push(modelName);
    return parts.join(', ');
  }, [systemName, runs, modelName]);

  const adviceConditionMap = useMemo(
    () => (advice ? getConditionMap(advice) : new Map()),
    [advice]
  );

  return (
    <div
      className="app-shell"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="sr-only"
        aria-label="Load advice.json, report.json, and runs.json files"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {isDragging && (
        <div className="drop-overlay" aria-live="polite">
          <div className="drop-overlay__inner">
            <p className="drop-overlay__title">Drop advice.json, report.json, or runs.json</p>
            <p className="drop-overlay__sub">Files stay in your browser.</p>
          </div>
        </div>
      )}

      {source === 'simulated' && (
        <div className="simulated-banner" role="status">
          <div className="page-wrap">
            Simulated data — model outputs in this file were simulated, not recorded from a live run.
          </div>
        </div>
      )}

      <div className="page-wrap">
        <header className="site-header">
          <span className="site-brand">Prism</span>

          <div className="site-header__right">
            {headerMeta && <span className="site-meta">{headerMeta}</span>}
            {advice && report && (
              <button
                type="button"
                className="header-link"
                onClick={() => setViewMode(showingIssues ? 'proof' : 'issues')}
              >
                {showingIssues ? 'Proof' : 'Issues'}
              </button>
            )}
            <button type="button" className="header-link" onClick={triggerFilePicker}>
              Load files
            </button>
          </div>
        </header>

        <main id="main-content" className="site-main">
          {loadError && (
            <div className="notice-line" role="alert">
              <span>Could not load file: {loadError}</span>
              <button
                type="button"
                className="header-link"
                onClick={() => setLoadError(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {bundle && bundle.warnings.length > 0 && (
            <div className="notice-line" role="alert">
              <div>
                {bundle.warnings.map((w, idx) => (
                  <p key={idx} className="notice-line__text">
                    {w}
                  </p>
                ))}
              </div>
            </div>
          )}

          {loading && <p className="empty-state">Loading results…</p>}

          {!loading && !advice && !report && (
            <div className="empty-state">
              <p>Drop Prism files (advice.json, report.json, runs.json) here to inspect them.</p>
              <button type="button" className="issue-action-btn issue-action-btn--add" onClick={triggerFilePicker}>
                Load files
              </button>
            </div>
          )}

          {showingIssues && advice && (
            <IssuesScreen
              advice={advice}
              report={report}
              runs={runs}
              onOpenProof={setProofTarget}
            />
          )}

          {showingProof && report && whatIf && (
            <div className="proof-pages">
              <div className="proof-toolbar">
                {advice ? (
                  <button
                    type="button"
                    className="header-link"
                    onClick={() => setViewMode('issues')}
                  >
                    Back to issues
                  </button>
                ) : (
                  <span className="site-meta">Proof view (no advice.json loaded)</span>
                )}
                <nav className="proof-jump-nav" aria-label="Proof sections">
                  <a href="#section-answer">Summary</a>
                  <a href="#section-system">System</a>
                  <a href="#section-grid">Grid</a>
                  <a href="#section-compare">Compare pairs</a>
                  <a href="#section-tests">Tests</a>
                </nav>
              </div>

              <AnswerSection report={report} onJumpToStatus={handleJumpToStatus} />

              {advice && advice.same_step.length > 0 && (
                <section className="proof-section" aria-labelledby="heading-same-step">
                  <details className="proof-disclosure">
                    <summary id="heading-same-step" className="proof-disclosure__summary">
                      Mix-ups inside the same step ({advice.same_step.length})
                    </summary>
                    <p className="proof-lead">
                      These pairs happen inside one component, so you already know where to look.
                    </p>
                    <ul className="same-step-list">
                      {advice.same_step.map((idx) => {
                        const m = advice.mixups[idx];
                        if (!m) return null;
                        return (
                          <li key={`${m.a}-${m.b}`} className="same-step-row">
                            <span className="cause-a">
                              {conditionCause(adviceConditionMap.get(m.a), m.a)}
                            </span>
                            <span className="issue-or"> or </span>
                            <span className="cause-b">
                              {conditionCause(adviceConditionMap.get(m.b), m.b)}
                            </span>
                            <button
                              type="button"
                              className="header-link"
                              onClick={() => handleComparePair(m.a, m.b)}
                            >
                              Compare
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                </section>
              )}

              <SystemSection
                report={report}
                selectedTarget={selectedSystemTarget}
                onSelectTarget={setSelectedSystemTarget}
                onComparePair={handleComparePair}
                onOpenProof={setProofTarget}
              />

              <HeatmapGrid
                report={report}
                highlightedConditions={highlightedConditions}
                selectedPair={selectedPair}
                enabledTestIds={enabledTestIds}
                isWhatIfModified={whatIf.isModified}
                onOpenProof={setProofTarget}
                onPickConditionForCompare={handlePickConditionForCompare}
              />

              <ComparePairSection
                report={report}
                selectedPair={selectedPair}
                onSelectPair={setSelectedPair}
                onOpenProof={setProofTarget}
              />

              <TestsSection
                report={report}
                whatIf={whatIf}
                onToggleTest={handleToggleTest}
                onResetTests={handleResetTests}
                onComparePair={handleComparePair}
              />
            </div>
          )}
        </main>
      </div>

      {(advice || report) && (
        <ProofDrawer
          target={proofTarget}
          conditions={conditions}
          signals={signals}
          report={report}
          runs={runs}
          warnings={bundle?.warnings ?? []}
          onClose={() => setProofTarget(null)}
          onChangeTarget={setProofTarget}
          onRequestLoadFiles={triggerFilePicker}
        />
      )}
    </div>
  );
}

export default App;
