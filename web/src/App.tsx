import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnswerSection } from './components/AnswerSection';
import { ComparePairSection } from './components/ComparePairSection';
import { HeatmapGrid } from './components/HeatmapGrid';
import { ProofDrawer } from './components/ProofDrawer';
import { SystemSection } from './components/SystemSection';
import { TestsSection } from './components/TestsSection';
import {
  computeWhatIfOnSelectionRuns,
  groupBreaksBySystem,
  pickInitialPair,
} from './data/analysis';
import {
  DATASET_PRESETS,
  LoadError,
  loadDefaultBundle,
  loadFromDroppedFiles,
  loadPresetBundle,
  type DatasetPresetId,
} from './data/loader';
import type { LoadedBundle, ProofTarget, ReportData } from './data/types';

function initialEnabledTests(report: ReportData): Set<string> {
  return new Set(report.tests.filter((t) => t.decision === 'keep').map((t) => t.id));
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

interface AppProps {
  initialBundle?: LoadedBundle;
  initialPreset?: DatasetPresetId | null;
}

export function App({ initialBundle, initialPreset = null }: AppProps) {
  const [bundle, setBundle] = useState<LoadedBundle | null>(initialBundle ?? null);
  const [activePreset, setActivePreset] = useState<DatasetPresetId | null>(
    initialBundle ? initialPreset : 'answer'
  );
  const [loading, setLoading] = useState(!initialBundle);
  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [selectedSystemTarget, setSelectedSystemTarget] = useState<string | null>(null);
  const [selectedPair, setSelectedPair] = useState<[string, string]>(() =>
    initialBundle ? pickInitialPair(initialBundle.report) : ['healthy', 'healthy']
  );
  const [enabledTestIds, setEnabledTestIds] = useState<Set<string>>(() =>
    initialBundle ? initialEnabledTests(initialBundle.report) : new Set()
  );
  const [proofTarget, setProofTarget] = useState<ProofTarget | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const loadSeqRef = useRef(0);

  const applyBundle = useCallback((next: LoadedBundle, reportChanged: boolean) => {
    setBundle(next);
    setLoadError(null);
    if (reportChanged) {
      setSelectedSystemTarget(null);
      setSelectedPair(pickInitialPair(next.report));
      setEnabledTestIds(initialEnabledTests(next.report));
      setProofTarget(null);
    }
  }, []);

  useEffect(() => {
    if (initialBundle) return;
    let cancelled = false;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    loadDefaultBundle()
      .then(({ bundle: loaded, presetId }) => {
        if (cancelled || seq !== loadSeqRef.current) return;
        setActivePreset(presetId);
        applyBundle(loaded, true);
      })
      .catch((err: unknown) => {
        if (cancelled || seq !== loadSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load default report.');
      })
      .finally(() => {
        if (!cancelled && seq === loadSeqRef.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialBundle, applyBundle]);

  const handleSelectPreset = useCallback(
    async (presetId: DatasetPresetId) => {
      if (presetId === activePreset && bundle) return;
      const seq = ++loadSeqRef.current;
      setSwitchingPreset(true);
      setLoadError(null);
      try {
        const loaded = await loadPresetBundle(presetId);
        if (seq !== loadSeqRef.current) return;
        setActivePreset(presetId);
        applyBundle(loaded, true);
      } catch (err: unknown) {
        if (seq !== loadSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Could not load the selected dataset.');
      } finally {
        if (seq === loadSeqRef.current) setSwitchingPreset(false);
      }
    },
    [activePreset, bundle, applyBundle]
  );

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      try {
        const prevReport = bundle?.report ?? null;
        const next = await loadFromDroppedFiles(files, bundle);
        const reportChanged = next.report !== prevReport;
        setActivePreset(null);
        applyBundle(next, reportChanged);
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

  const report = bundle?.report ?? null;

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
    if (!report) return;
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

  return (
    <div
      className="app-shell"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <a className="skip-link" href="#main-content">
        Skip to report
      </a>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="sr-only"
        aria-label="Load report.json and runs.json files"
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
            <div className="drop-overlay__title">Drop report.json and/or runs.json</div>
            <p className="drop-overlay__sub">
              Files stay in your browser — nothing is uploaded.
            </p>
          </div>
        </div>
      )}

      {report?.source === 'simulated' && (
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
            {report && (
              <span
                className={`source-chip ${
                  report.source === 'simulated' ? 'source-chip--sim' : 'source-chip--rec'
                }`}
              >
                {report.source === 'simulated' ? 'Simulated' : 'Recorded'}
              </span>
            )}
          </div>

          {report && (
            <nav className="topbar__nav" aria-label="Report sections">
              <a href="#section-answer">01 Answer</a>
              <a href="#section-system">02 System</a>
              <a href="#section-grid">03 Grid</a>
              <a href="#section-compare">04 Compare</a>
              <a href="#section-tests">05 Tests</a>
            </nav>
          )}

          <div className="topbar__actions">
            {bundle && (
              <span className="loaded-files mono" title="Currently loaded files">
                {bundle.reportFileName}
                {bundle.runsFileName ? ` + ${bundle.runsFileName}` : ' (no runs.json)'}
              </span>
            )}
            <button type="button" className="ghost-btn" onClick={triggerFilePicker}>
              Load files…
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="container main-content">
        <div className="dataset-bar" role="region" aria-label="Test suite switcher">
          <span className="dataset-bar__label mono">TEST SUITE</span>
          <div className="segmented-control" role="group" aria-label="Choose built-in dataset">
            {DATASET_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`segmented-btn ${isSelected ? 'segmented-btn--active' : ''}`}
                  aria-pressed={isSelected}
                  disabled={switchingPreset}
                  onClick={() => void handleSelectPreset(preset.id)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          {switchingPreset && <span className="dataset-bar__status mono">Loading…</span>}
          {activePreset === null && bundle && (
            <span className="dataset-bar__status mono">
              Custom file: {bundle.reportFileName}
            </span>
          )}
        </div>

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

        {bundle?.runsMismatchWarning && (
          <div className="callout callout--shaky" role="alert">
            <span className="callout__icon" aria-hidden="true">⚠</span>
            <div className="callout__grow">{bundle.runsMismatchWarning}</div>
          </div>
        )}

        {loading && (
          <div className="loading-state">
            <p className="mono">Loading report…</p>
          </div>
        )}

        {!loading && !report && (
          <div className="empty-load-state">
            <h1>No report loaded</h1>
            <p>Drop a Prism <code>report.json</code> (and optional <code>runs.json</code>) here, or pick files from disk.</p>
            <button type="button" className="primary-btn" onClick={triggerFilePicker}>
              Load report.json…
            </button>
          </div>
        )}

        {report && whatIf && (
          <>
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

            <footer className="instrument-footer">
              <div className="instrument-footer__proof-hint">
                <span className="section-num">06</span>
                <span>
                  THE PROOF — Click any failure count anywhere on this page to inspect the
                  individual runs, test evidence, and agent steps behind it.
                </span>
              </div>
              <div className="instrument-footer__drop-hint">
                Drop another <code>report.json</code> or <code>runs.json</code> anywhere on this
                window to switch datasets.
              </div>
            </footer>
          </>
        )}
      </main>

      {report && (
        <ProofDrawer
          target={proofTarget}
          report={report}
          runs={bundle?.runs ?? null}
          runsMismatchWarning={bundle?.runsMismatchWarning ?? null}
          onClose={() => setProofTarget(null)}
          onChangeTarget={setProofTarget}
          onRequestLoadFiles={triggerFilePicker}
        />
      )}
    </div>
  );
}

export default App;
