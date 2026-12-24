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

  const getBreakIssueCounts = (breaks: ConditionSpec[]) => {
    const ids = new Set(breaks.map((b) => b.id));
    let confused = 0;
    let shaky = 0;
    for (const p of pairs) {
      if (ids.has(p.a) || ids.has(p.b)) {
        if (p.status === 'confused') confused += 1;
        if (p.status === 'shaky') shaky += 1;
      }
    }
    return { confused, shaky };
  };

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
      return `Link: ${from} → ${to}`;
    }
    return `Agent: ${selectedTarget}`;
  }, [selectedTarget]);

  const getAttentionPairsForBreak = (condId: string): PairReport[] =>
    pairs.filter(
      (p) => (p.a === condId || p.b === condId) && (p.status === 'confused' || p.status === 'shaky')
    );

  const renderComponentButton = (comp: string) => {
    const breaks = groups.byComponent.get(comp) ?? [];
    const issues = getBreakIssueCounts(breaks);
    const active = selectedTarget === comp;
    return (
      <button
        key={comp}
        type="button"
        className={`sys-node ${active ? 'sys-node--selected' : ''} ${
          issues.confused > 0 ? 'sys-node--has-confused' : issues.shaky > 0 ? 'sys-node--has-shaky' : ''
        }`}
        aria-pressed={active}
        onClick={() => toggleTarget(comp)}
      >
        <span className="sys-node__kind">AGENT</span>
        <span className="sys-node__name">{comp}</span>
        <span className="sys-node__meta mono">
          {breaks.length} {breaks.length === 1 ? 'break' : 'breaks'}
        </span>
        {(issues.confused > 0 || issues.shaky > 0) && (
          <span className="sys-node__flags">
            {issues.confused > 0 && (
              <span className="mini-flag mini-flag--confused" title="Has confused pair">
                ⊘ {issues.confused}
              </span>
            )}
            {issues.shaky > 0 && (
              <span className="mini-flag mini-flag--shaky" title="Has shaky pair">
                ⚠ {issues.shaky}
              </span>
            )}
          </span>
        )}
      </button>
    );
  };

  const renderLinkButton = (from: string, to: string, inline: boolean) => {
    const id = linkId(from, to);
    const breaks = groups.byLink.get(id) ?? [];
    const issues = getBreakIssueCounts(breaks);
    const active = selectedTarget === id;
    return (
      <button
        key={id}
        type="button"
        className={`sys-link ${inline ? 'sys-link--inline' : ''} ${
          active ? 'sys-link--selected' : ''
        } ${
          issues.confused > 0
            ? 'sys-link--has-confused'
            : issues.shaky > 0
              ? 'sys-link--has-shaky'
              : ''
        }`}
        aria-pressed={active}
        aria-label={`Link from ${from} to ${to}, ${breaks.length} ${breaks.length === 1 ? 'break' : 'breaks'}`}
        onClick={() => toggleTarget(id)}
      >
        <span className="sys-link__arrow" aria-hidden="true">
          {inline ? '──▶' : `${from} → ${to}`}
        </span>
        <span className="sys-link__count mono">
          {breaks.length} {breaks.length === 1 ? 'break' : 'breaks'}
        </span>
        {(issues.confused > 0 || issues.shaky > 0) && (
          <span className="sys-node__flags">
            {issues.confused > 0 && (
              <span className="mini-flag mini-flag--confused">⊘ {issues.confused}</span>
            )}
            {issues.shaky > 0 && (
              <span className="mini-flag mini-flag--shaky">⚠ {issues.shaky}</span>
            )}
          </span>
        )}
      </button>
    );
  };

  return (
    <section id="section-system" className="instrument-section" aria-labelledby="heading-system">
      <div className="section-header-row">
        <div>
          <div className="section-eyebrow">
            <span className="section-num">02</span>
            <span>THE SYSTEM</span>
          </div>
          <h2 id="heading-system" className="section-title">
            Agents and handoffs we broke on purpose
          </h2>
          <p className="section-lead">
            Select any agent or link to inspect the breaks attached to it and highlight its columns in the grid below.
          </p>
        </div>

        <button
          type="button"
          className={`ghost-btn ${selectedTarget === '__all__' ? 'ghost-btn--active' : ''}`}
          aria-pressed={selectedTarget === '__all__'}
          onClick={() => toggleTarget('__all__')}
        >
          {selectedTarget === '__all__' ? 'Hide break list' : `Show all ${report.conditions.length - 1} breaks`}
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
                <span className="system-links-strip__label">Links</span>
                <div className="system-links-strip__items">
                  {system.links.map(([from, to]) => renderLinkButton(from, to, false))}
                </div>
              </div>
            )}
          </div>
        )}

        {groups.unmapped.length > 0 && (
          <div className="system-unmapped">
            <button
              type="button"
              className={`ghost-btn ${selectedTarget === '__unmapped__' ? 'ghost-btn--active' : ''}`}
              aria-pressed={selectedTarget === '__unmapped__'}
              onClick={() => toggleTarget('__unmapped__')}
            >
              System-wide / other breaks ({groups.unmapped.length})
            </button>
          </div>
        )}
      </div>

      {selectedTarget ? (
        <div className="system-detail" role="region" aria-label={activeTargetLabel}>
          <div className="system-detail__header">
            <div>
              <h3 className="system-detail__title">{activeTargetLabel}</h3>
              <p className="system-detail__count mono">
                {activeBreaks.length} {activeBreaks.length === 1 ? 'break' : 'breaks'} tested here
              </p>
            </div>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => onSelectTarget(null)}
            >
              Clear selection
            </button>
          </div>

          {activeBreaks.length === 0 ? (
            <p className="empty-note">No breaks were injected on this part of the system.</p>
          ) : (
            <div className="break-card-grid">
              {activeBreaks.map((brk) => {
                const noticeResolved = findPair(report, 'healthy', brk.id);
                const noticePair = noticeResolved?.pair;
                const attentionPairs = getAttentionPairsForBreak(brk.id);
                return (
                  <article key={brk.id} className="break-card">
                    <div className="break-card__top">
                      <h4 className="break-card__name">{brk.label}</h4>
                      {noticePair && (
                        <PairStatusBadge status={noticePair.status} kind="notice" compact />
                      )}
                    </div>
                    <p className="break-card__desc">{brk.what_we_did}</p>

                    {noticePair && (
                      <div className="break-card__evidence">
                        <span className="break-card__evidence-label">vs Healthy:</span>
                        <button
                          type="button"
                          className="count-chip mono"
                          onClick={() =>
                            onOpenProof({
                              conditionId: brk.id,
                              signalId: noticePair.evidence.signal,
                              compareConditionId: 'healthy',
                              preferredPhase: 'select',
                            })
                          }
                          title="Inspect the runs behind this count"
                        >
                          {formatCount(noticePair.evidence.select.b)} failed
                        </button>
                        {noticePair.evidence.fresh && (
                          <button
                            type="button"
                            className="count-chip count-chip--subtle mono"
                            onClick={() =>
                              onOpenProof({
                                conditionId: brk.id,
                                signalId: noticePair.evidence.signal,
                                compareConditionId: 'healthy',
                                preferredPhase: 'fresh',
                              })
                            }
                            title="Inspect the fresh runs behind this count"
                          >
                            fresh: {formatCount(noticePair.evidence.fresh.b)}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="break-card__actions">
                      <button
                        type="button"
                        className="inline-link"
                        onClick={() => onComparePair('healthy', brk.id)}
                      >
                        Compare with Healthy →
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
                              className="inline-link inline-link--attention"
                              onClick={() => onComparePair(p.a, p.b)}
                            >
                              {p.status === 'shaky' ? '⚠ Shaky' : '⊘ Confused'} vs {otherLabel} →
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
      ) : (
        <p className="system-hint">
          Click any agent or link above to see its breaks.
        </p>
      )}
    </section>
  );
}
