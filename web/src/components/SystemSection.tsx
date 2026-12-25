import { useMemo } from 'react';
import {
  findPair,
  formatCount,
  getConditionMap,
  groupBreaksBySystem,
  linkId,
} from '../data/analysis';
import type { ConditionSpec, PairReport, ProofTarget, ReportData } from '../data/types';
import { PairStatusBadge } from './StatusBadge';

interface SystemSectionProps {
  report: ReportData;
  selectedTarget: string | null;
  onSelectTarget: (target: string | null) => void;
  onComparePair: (a: string, b: string) => void;
  onOpenProof: (target: ProofTarget) => void;
}

function isSequentialChain(components: string[], links: [string, string][]): boolean {
  if (components.length < 2 || links.length === 0) return false;
  if (links.length !== components.length - 1) return false;
  for (let i = 0; i < links.length; i++) {
    if (links[i][0] !== components[i] || links[i][1] !== components[i + 1]) {
      return false;
    }
  }
  return true;
}

export function SystemSection({
  report,
  selectedTarget,
  onSelectTarget,
  onComparePair,
  onOpenProof,
}: SystemSectionProps) {
  const { system, pairs } = report;
  const groups = useMemo(() => groupBreaksBySystem(report), [report]);
  const conditionMap = useMemo(() => getConditionMap(report), [report]);
  const sequential = useMemo(
    () => isSequentialChain(system.components, system.links),
    [system.components, system.links]
  );

  const toggleTarget = (target: string) => {
    onSelectTarget(selectedTarget === target ? null : target);
  };

  const activeBreaks: ConditionSpec[] = useMemo(() => {
    if (!selectedTarget) return [];
    if (selectedTarget === '__all__') {
      return report.conditions.filter((c) => c.id !== 'healthy');
    }
    if (selectedTarget === '__unmapped__') {
      return groups.unmapped;
    }
    return groups.byComponent.get(selectedTarget) ?? groups.byLink.get(selectedTarget) ?? [];
  }, [selectedTarget, report.conditions, groups]);

  const activeTargetLabel = useMemo(() => {
    if (!selectedTarget) return '';
    if (selectedTarget === '__all__') return 'All breaks tested';
    if (selectedTarget === '__unmapped__') return 'System-wide breaks';
    if (selectedTarget.includes('->')) {
      const [from, to] = selectedTarget.split('->');
      return `Link: ${from} to ${to}`;
    }
    return `Step: ${selectedTarget}`;
  }, [selectedTarget]);

  const getAttentionPairsForBreak = (condId: string): PairReport[] =>
    pairs.filter(
      (p) => (p.a === condId || p.b === condId) && (p.status === 'confused' || p.status === 'shaky')
    );

  const renderComponentButton = (comp: string) => {
    const breaks = groups.byComponent.get(comp) ?? [];
    const active = selectedTarget === comp;
    return (
      <button
        key={comp}
        type="button"
        className={`sys-node ${active ? 'sys-node--selected' : ''}`}
        aria-pressed={active}
        onClick={() => toggleTarget(comp)}
      >
        <span className="sys-node__name">{comp}</span>
        <span className="sys-node__meta">
          {breaks.length} {breaks.length === 1 ? 'break' : 'breaks'}
        </span>
      </button>
    );
  };

  const renderLinkButton = (from: string, to: string, inline: boolean) => {
    const id = linkId(from, to);
    const breaks = groups.byLink.get(id) ?? [];
    const active = selectedTarget === id;
    return (
      <button
        key={id}
        type="button"
        className={`sys-link ${inline ? 'sys-link--inline' : ''} ${
          active ? 'sys-link--selected' : ''
        }`}
        aria-pressed={active}
        aria-label={`Link from ${from} to ${to}, ${breaks.length} ${breaks.length === 1 ? 'break' : 'breaks'}`}
        onClick={() => toggleTarget(id)}
      >
        <span className="sys-link__arrow" aria-hidden="true">
          {inline ? '→' : `${from} → ${to}`}
        </span>
        <span className="sys-link__count">
          {breaks.length} {breaks.length === 1 ? 'break' : 'breaks'}
        </span>
      </button>
    );
  };

  return (
    <section id="section-system" className="proof-section" aria-labelledby="heading-system">
      <div className="proof-section__header">
        <div>
          <h2 id="heading-system" className="proof-heading">
            System steps and handoffs
          </h2>
          <p className="proof-lead">
            Select a step or link to see its breaks and highlight its columns in the grid.
          </p>
        </div>

        <button
          type="button"
          className="header-link"
          aria-pressed={selectedTarget === '__all__'}
          onClick={() => toggleTarget('__all__')}
        >
          {selectedTarget === '__all__'
            ? 'Hide break list'
            : `Show all ${report.conditions.length - 1} breaks`}
        </button>
      </div>

      <div className="system-diagram" role="group" aria-label="System components and links">
        {sequential ? (
          <div className="system-chain">
            {system.components.map((comp, idx) => (
              <div key={comp} className="system-chain__step">
                {renderComponentButton(comp)}
                {idx < system.links.length &&
                  renderLinkButton(system.links[idx][0], system.links[idx][1], true)}
              </div>
            ))}
          </div>
        ) : (
          <div className="system-graph-fallback">
            <div className="system-nodes-grid">
              {system.components.map((comp) => renderComponentButton(comp))}
            </div>
            {system.links.length > 0 && (
              <div className="system-links-strip">
                {system.links.map(([from, to]) => renderLinkButton(from, to, false))}
              </div>
            )}
          </div>
        )}

        {groups.unmapped.length > 0 && (
          <div className="system-unmapped">
            <button
              type="button"
              className="header-link"
              aria-pressed={selectedTarget === '__unmapped__'}
              onClick={() => toggleTarget('__unmapped__')}
            >
              Other breaks ({groups.unmapped.length})
            </button>
          </div>
        )}
      </div>

      {selectedTarget && (
        <div className="system-detail" role="region" aria-label={activeTargetLabel}>
          <div className="system-detail__header">
            <h3 className="proof-subheading">
              {activeTargetLabel} ({activeBreaks.length})
            </h3>
            <button type="button" className="header-link" onClick={() => onSelectTarget(null)}>
              Clear
            </button>
          </div>

          {activeBreaks.length === 0 ? (
            <p className="proof-meta">No breaks were injected here.</p>
          ) : (
            <div className="break-list">
              {activeBreaks.map((brk) => {
                const noticePair = findPair(report, 'healthy', brk.id)?.pair;
                const attentionPairs = getAttentionPairsForBreak(brk.id);
                return (
                  <article key={brk.id} className="break-row">
                    <div className="break-row__head">
                      <h4 className="break-row__name">{brk.label}</h4>
                      {noticePair && (
                        <PairStatusBadge status={noticePair.status} kind="notice" compact />
                      )}
                    </div>
                    <p className="break-row__desc">{brk.what_we_did}</p>

                    <div className="break-row__meta">
                      {noticePair && (
                        <>
                          <button
                            type="button"
                            className="inline-link"
                            onClick={() =>
                              onOpenProof({
                                conditionId: brk.id,
                                signalId: noticePair.evidence.signal,
                                compareConditionId: 'healthy',
                                preferredPhase: 'select',
                              })
                            }
                          >
                            {formatCount(noticePair.evidence.select.b)} failed
                          </button>
                          {noticePair.evidence.fresh && (
                            <button
                              type="button"
                              className="inline-link"
                              onClick={() =>
                                onOpenProof({
                                  conditionId: brk.id,
                                  signalId: noticePair.evidence.signal,
                                  compareConditionId: 'healthy',
                                  preferredPhase: 'fresh',
                                })
                              }
                            >
                              fresh: {formatCount(noticePair.evidence.fresh.b)}
                            </button>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        className="inline-link"
                        onClick={() => onComparePair('healthy', brk.id)}
                      >
                        Compare with Healthy
                      </button>

                      {attentionPairs
                        .filter((p) => p.kind === 'tell_apart')
                        .map((p) => {
                          const otherId = p.a === brk.id ? p.b : p.a;
                          const otherLabel = conditionMap.get(otherId)?.label ?? otherId;
                          return (
                            <button
                              key={`${p.a}-${p.b}`}
                              type="button"
                              className="inline-link"
                              onClick={() => onComparePair(p.a, p.b)}
                            >
                              {p.status === 'shaky' ? 'Shaky' : "Can't tell apart"} vs {otherLabel}
                            </button>
                          );
                        })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
