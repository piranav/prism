import { formatCost, formatCount } from '../data/analysis';
import type { ReportData } from '../data/types';

interface AnswerSectionProps {
  report: ReportData;
  onJumpToStatus: (status: 'confused' | 'shaky') => void;
}

export function AnswerSection({ report, onJumpToStatus }: AnswerSectionProps) {
  const { summary, settings, system } = report;

  return (
    <section id="section-answer" className="proof-section" aria-labelledby="heading-answer">
      <p className="proof-meta">{system.name}</p>
      <h1 id="heading-answer" className="proof-title">
        {summary.headline}
      </h1>

      {!summary.checked_on_fresh_runs && (
        <p className="proof-warning" role="status">
          Not checked on fresh runs. All counts in this report come from selection runs only.
        </p>
      )}

      <div className="metric-strip" role="list" aria-label="Summary counts">
        <div className="metric-item" role="listitem">
          <div className="metric-item__label">Kept tests</div>
          <div className="metric-item__value">
            {summary.tests_kept}/{summary.tests_total}
          </div>
          <div className="metric-item__sub">
            cost {formatCost(summary.cost_kept)} of {formatCost(summary.cost_total)}
          </div>
        </div>

        <div className="metric-item" role="listitem">
          <div className="metric-item__label">Breaks noticed</div>
          <div className="metric-item__value">{formatCount(summary.noticed)}</div>
          <div className="metric-item__sub">
            {summary.checked_on_fresh_runs ? 'confirmed on fresh runs' : 'selection runs only'}
          </div>
        </div>

        <div className="metric-item" role="listitem">
          <div className="metric-item__label">Pairs told apart</div>
          <div className="metric-item__value">{formatCount(summary.told_apart)}</div>
          <div className="metric-item__sub">
            {summary.checked_on_fresh_runs ? 'confirmed on fresh runs' : 'selection runs only'}
          </div>
        </div>

        <div className="metric-item" role="listitem">
          <div className="metric-item__label">Tests can&apos;t tell apart</div>
          <div className="metric-item__value">{summary.confused}</div>
          <div className="metric-item__sub">
            {summary.confused > 0 ? (
              <button
                type="button"
                className="inline-link"
                onClick={() => onJumpToStatus('confused')}
              >
                Inspect pair
              </button>
            ) : (
              'None'
            )}
          </div>
        </div>

        {summary.checked_on_fresh_runs && (
          <div className="metric-item" role="listitem">
            <div className="metric-item__label">Shaky on fresh runs</div>
            <div className="metric-item__value">{summary.shaky}</div>
            <div className="metric-item__sub">
              {summary.shaky > 0 ? (
                <button
                  type="button"
                  className="inline-link"
                  onClick={() => onJumpToStatus('shaky')}
                >
                  Inspect shaky pair
                </button>
              ) : (
                'All kept separations held up'
              )}
            </div>
          </div>
        )}
      </div>

      <p className="proof-footnote">
        Minimum gap: {settings.min_gap.toFixed(2)} · Budget:{' '}
        {settings.budget === null ? 'no cap' : formatCost(settings.budget)} · Missed-break weight:{' '}
        {settings.missed_weight}×
      </p>
    </section>
  );
}
