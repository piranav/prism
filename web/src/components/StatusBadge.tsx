import type { PairKind, PairStatus, TestDecision } from '../data/types';

interface PairStatusBadgeProps {
  status: PairStatus;
  kind?: PairKind;
  compact?: boolean;
}

export function PairStatusBadge({ status, kind, compact = false }: PairStatusBadgeProps) {
  let label: string;

  switch (status) {
    case 'confirmed':
      label = compact ? 'Confirmed' : 'Separated, confirmed on fresh runs';
      break;
    case 'shaky':
      label = compact ? 'Shaky' : 'Shaky — did not hold up on fresh runs';
      break;
    case 'unchecked':
      label = compact ? 'Unchecked' : 'Separated, not checked on fresh runs';
      break;
    case 'confused':
      if (compact) {
        label = kind === 'notice' ? 'Missed' : "Can't tell apart";
      } else {
        label =
          kind === 'notice'
            ? "Missed — tests can't tell from Healthy"
            : "Can't tell apart";
      }
      break;
  }

  return <span className={`status-word status-word--${status}`}>{label}</span>;
}

interface DecisionBadgeProps {
  decision: TestDecision;
}

export function DecisionBadge({ decision }: DecisionBadgeProps) {
  let label: string;

  switch (decision) {
    case 'keep':
      label = 'Kept';
      break;
    case 'duplicate':
      label = 'Dropped (duplicate)';
      break;
    case 'no_help':
      label = 'Dropped (no help)';
      break;
    case 'over_budget':
      label = 'Dropped (over budget)';
      break;
  }

  return <span className={`decision-word decision-word--${decision}`}>{label}</span>;
}
