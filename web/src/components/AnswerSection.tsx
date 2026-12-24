import { formatCost, formatCount } from '../data/analysis';
import type { ReportData } from '../data/types';

interface AnswerSectionProps {
  report: ReportData;
  onJumpToStatus: (status: 'confused' | 'shaky') => void;
}

export function AnswerSection({ report, onJumpToStatus }: AnswerSectionProps) {
  const { summary, settings, system } = report;

  return (
    <section id="section-answer" className="instrument-section answer-section" aria-labelledby="heading-answer">
      <div className="section-eyebrow">
        <span className="section-num">01</span>
        <span>THE ANSWER</span>
        <span className="section-divider" aria-hidden="true">·</span>
        <span className="section-meta">{system.name}</span>
      </div>

      <p className="answer-intro">
        We broke an AI system on purpose to see whether its tests could tell what went wrong.
      </p>

      <h1 id="heading-answer" className="answer-headline">
        {summary.headline}
      </h1>

      {!summary.checked_on_fresh_runs && (
        <div className="callout callout--unchecked" role="status">
          <span className="callout__icon" aria-hidden="true">○</span>
          <div>
            <strong>Not checked on fresh runs.</strong> All counts in this report come from
            selection runs only. Run a fresh set of repeats to confirm whether these tests hold up.
          </div>
        </div>
      )}

      <div className="metric-strip" role="list" aria-label="Summary counts">
        <div className="metric-card" role="listitem">
          <div className="metric-card__label">Kept tests</div>
          <div className="metric-card__value mono">
            {summary.tests_kept}
            <span className="metric-card__denom">/{summary.tests_total}</span>
          </div>
          <div className="metric-card__sub mono">
            cost {formatCost(summary.cost_kept)} of {formatCost(summary.cost_total)}
          </div>
        </div>

        <div className="metric-card" role="listitem">
          <div className="metric-card__label">Breaks noticed</div>
          <div className="metric-card__value mono">
            {formatCount(summary.noticed)}
          </div>
          <div className="metric-card__sub">
            {summary.checked_on_fresh_runs ? 'confirmed on fresh runs' : 'on selection runs only'}
          </div>
        </div>

        <div className="metric-card" role="listitem">
          <div className="metric-card__label">Pairs told apart</div>
          <div className="metric-card__value mono">
            {formatCount(summary.told_apart)}
          </div>
          <div className="metric-card__sub">
            {summary.checked_on_fresh_runs ? 'confirmed on fresh runs' : 'on selection runs only'}
          </div>
        </div>

        <div className={`metric-card ${summary.confused > 0 ? 'metric-card--alert' : ''}`} role="listitem">
          <div className="metric-card__label">Tests can&apos;t tell apart</div>
          <div className="metric-card__value mono">{summary.confused}</div>
          <div className="metric-card__sub">
            {summary.confused > 0 ? (
              <button
                type="button"
                className="inline-link"
                onClick={() => onJumpToStatus('confused')}
              >
                Inspect confused pair →
              </button>
            ) : (
              'None — all pairs separated'
            )}
          </div>
        </div>

        {summary.checked_on_fresh_runs && (
          <div className={`metric-card ${summary.shaky > 0 ? 'metric-card--shaky' : ''}`} role="listitem">
            <div className="metric-card__label">Shaky on fresh runs</div>
            <div className="metric-card__value mono">{summary.shaky}</div>
            <div className="metric-card__sub">
              {summary.shaky > 0 ? (
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => onJumpToStatus('shaky')}
                >
                  Inspect shaky pair →
                </button>
              ) : (
                'All kept separations held up'
              )}
            </div>
          </div>
        )}
      </div>

      <div className="settings-footnote mono">
        <span>Minimum gap to separate: {settings.min_gap.toFixed(2)}</span>
        <span aria-hidden="true">·</span>
        <span>
          Budget: {settings.budget === null ? 'no cap' : formatCost(settings.budget)}
        </span>
        <span aria-hidden="true">·</span>
        <span>Missed-break weight: {settings.missed_weight}×</span>
      </div>
    </section>
  );
}
