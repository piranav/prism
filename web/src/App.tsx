import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnswerSection } from './components/AnswerSection';
import { ComparePairSection } from './components/ComparePairSection';
import { HeatmapGrid } from './components/HeatmapGrid';
import { ProofDrawer } from './components/ProofDrawer';
import { StoryScreen } from './components/StoryScreen';
import { SystemSection } from './components/SystemSection';
import { TestsSection } from './components/TestsSection';
import {
  computeWhatIfOnSelectionRuns,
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

type ViewMode = 'story' | 'proof';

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
    if (initialBundle) return initialBundle.advice ? 'story' : 'proof';
    return 'story';
  });
  const [selectedMixupIndex, setSelectedMixupIndex] = useState(0);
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
      setSelectedMixupIndex(0);
      setSelectedSystemTarget(null);
      setSelectedPair(
        next.report ? pickInitialPair(next.report) : ['healthy', 'healthy']
      );
      setEnabledTestIds(initialEnabledTests(next.report));
      setProofTarget(null);
      setViewMode(next.advice ? 'story' : 'proof');
    } else if (!next.advice) {
      setViewMode((prev) => (prev === 'story' ? 'proof' : prev));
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
  const source = advice?.source ?? report?.source ?? null;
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

  const handleShowFullProof = useCallback((pair?: [string, string]) => {
    if (pair) {
      setSelectedPair(pair);
    }
    setViewMode('proof');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const loadedFileSummary = useMemo(() => {
    if (!bundle) return '';
    const parts = [
      bundle.adviceFileName,
      bundle.reportFileName,
      bundle.runsFileName,
    ].filter(Boolean);
    return parts.join(' + ');
  }, [bundle]);

  const showingStory = viewMode === 'story' && advice !== null;
  const showingProof = !showingStory && report !== null;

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
          <div className="drop-overlay__card">
            <div className="drop-overlay__title">
              Drop advice.json, report.json, and/or runs.json
            </div>
            <p className="drop-overlay__sub">
              Files stay in your browser — nothing is uploaded.
            </p>
          </div>
        </div>
      )}

      {source === 'simulated' && (
        <div className="simulated-banner" role="status">
          <div className="container simulated-banner__inner">
            <span className="simulated-banner__tag">SIMULATED DATA</span>
            <span>
              The model outputs in this dataset are simulated, not recorded from a live run.
            </span>
          </div>
        </div>
      )}

      <header className="topbar">
        <div className="container topbar__inner">
          <div className="topbar__brand">
            <span className="wordmark">PRISM</span>
            {source && (
              <span
                className={`source-chip ${
                  source === 'simulated' ? 'source-chip--sim' : 'source-chip--rec'
                }`}
              >
                {source === 'simulated' ? 'Simulated' : 'Recorded'}
              </span>
            )}
            {modelName && <span className="source-chip mono">{modelName}</span>}
          </div>

          {(advice || report) && (
            <nav className="topbar__nav" aria-label="View navigation">
              {advice && (
                <button
                  type="button"
                  className={`nav-tab ${showingStory ? 'nav-tab--active' : ''}`}
                  aria-current={showingStory ? 'page' : undefined}
                  onClick={() => setViewMode('story')}
                >
                  The mix-up
                </button>
              )}
              {report && (
                <button
                  type="button"
                  className={`nav-tab ${showingProof ? 'nav-tab--active' : ''}`}
                  aria-current={showingProof ? 'page' : undefined}
                  onClick={() => setViewMode('proof')}
                >
                  Show me the proof
                </button>
              )}
            </nav>
          )}

          <div className="topbar__actions">
            {loadedFileSummary && (
              <span className="loaded-files mono" title={loadedFileSummary}>
                {loadedFileSummary}
              </span>
            )}
            <button type="button" className="ghost-btn" onClick={triggerFilePicker}>
              Load files…
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="container main-content">
        {loadError && (
          <div className="callout callout--danger" role="alert">
            <span className="callout__icon" aria-hidden="true">⊘</span>
            <div className="callout__grow">
              <strong>Could not load file:</strong> {loadError}
            </div>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setLoadError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {bundle && bundle.warnings.length > 0 && (
          <div className="callout callout--shaky" role="alert">
            <span className="callout__icon" aria-hidden="true">⚠</span>
            <div className="callout__grow">
              {bundle.warnings.map((w, idx) => (
                <p key={idx} className="callout__line">
                  {w}
                </p>
              ))}
            </div>
          </div>
        )}

        {loading && (
          <div className="loading-state">
            <p className="mono">Loading results…</p>
          </div>
        )}

        {!loading && !advice && !report && (
          <div className="empty-load-state">
            <h1>No results loaded</h1>
            <p>
              Drop a Prism <code>advice.json</code>, <code>report.json</code>, and/or{' '}
              <code>runs.json</code> here, or pick files from disk.
            </p>
            <button type="button" className="primary-btn" onClick={triggerFilePicker}>
              Load files…
            </button>
          </div>
        )}

        {showingStory && advice && (
          <StoryScreen
            advice={advice}
            modelName={modelName}
            selectedMixupIndex={selectedMixupIndex}
            onSelectMixupIndex={setSelectedMixupIndex}
            onOpenProof={setProofTarget}
            onShowFullProof={handleShowFullProof}
            hasReport={report !== null}
          />
        )}

        {showingProof && report && whatIf && (
          <>
            <div className="proof-toolbar">
              {advice ? (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setViewMode('story')}
                >
                  ← Back to the mix-up story
                </button>
              ) : (
                <span className="proof-toolbar__note">
                  Showing report details (no advice.json loaded).
                </span>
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
          </>
        )}

        {(advice || report) && (
          <footer className="instrument-footer">
            <div className="instrument-footer__proof-hint">
              Click any failure count to open the actual runs, test evidence, and agent steps behind
              it.
            </div>
            <div className="instrument-footer__drop-hint">
              Drop another <code>advice.json</code>, <code>report.json</code>, or{' '}
              <code>runs.json</code> anywhere on this window to inspect it.
            </div>
          </footer>
        )}
      </main>

      {(advice || report) && (
        <ProofDrawer
          target={proofTarget}
          conditions={conditions}
          signals={signals}
          report={report}
          runs={bundle?.runs ?? null}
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
