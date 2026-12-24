import type { PairKind, PairStatus, TestDecision } from '../data/types';

interface PairStatusBadgeProps {
  status: PairStatus;
  kind?: PairKind;
  compact?: boolean;
}

export function PairStatusBadge({ status, kind, compact = false }: PairStatusBadgeProps) {
  let icon: string;
  let label: string;

  switch (status) {
    case 'confirmed':
      icon = '✓';
      label = compact ? 'Confirmed' : 'Separated · confirmed on fresh runs';
      break;
    case 'shaky':
      icon = '⚠';
      label = compact ? 'Shaky' : 'Shaky · did not hold up on fresh runs';
      break;
    case 'unchecked':
      icon = '○';
      label = compact ? 'Unchecked' : 'Separated · not checked on fresh runs';
      break;
    case 'confused':
      icon = '⊘';
      if (compact) {
        label = kind === 'notice' ? 'Missed' : "Can't tell apart";
      } else {
        label =
          kind === 'notice'
            ? "Missed · tests can't tell from Healthy"
            : "Confused · tests can't tell these apart";
      }
      break;
  }

  return (
    <span className={`status-badge status-badge--${status}`}>
      <span className="status-badge__icon" aria-hidden="true">
        {icon}
      </span>
      <span>{label}</span>
    </span>
  );
}

interface DecisionBadgeProps {
  decision: TestDecision;
}

export function DecisionBadge({ decision }: DecisionBadgeProps) {
  let icon: string;
  let label: string;

  switch (decision) {
    case 'keep':
      icon = '●';
      label = 'Kept';
      break;
    case 'duplicate':
      icon = '◐';
      label = 'Dropped · duplicate';
      break;
    case 'no_help':
      icon = '○';
      label = 'Dropped · no help';
      break;
    case 'over_budget':
      icon = '◇';
      label = 'Dropped · over budget';
      break;
  }

  return (
    <span className={`decision-badge decision-badge--${decision}`}>
      <span aria-hidden="true">{icon}</span>
      <span>{label}</span>
    </span>
  );
}
