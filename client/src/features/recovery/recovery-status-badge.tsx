import { Badge } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { RECOVERY_STATUS_LABELS } from '@/features/payments/payments.api';
import type { RecoveryState } from '@/features/payments/payments.api';

/**
 * The statuses worth a badge on a list row. A customer who is clear or not yet
 * due needs nothing said about them, so a list of mostly-fine customers stays quiet.
 */
const BADGES = {
  LATE: { tone: 'warning', label: RECOVERY_STATUS_LABELS.LATE },
  WARNING: { tone: 'danger', label: RECOVERY_STATUS_LABELS.WARNING },
  NEEDS_VISIT: { tone: 'danger', label: RECOVERY_STATUS_LABELS.NEEDS_VISIT },
} as const;

/**
 * A customer's recovery status as a badge, with a neutral "Paused" beside it
 * while reminders are on hold. Renders nothing at all when there is nothing to say.
 */
export function RecoveryStatusBadge({
  status,
  paused,
  className,
}: {
  status: RecoveryState;
  paused: boolean;
  className?: string;
}) {
  const badge = status === 'LATE' || status === 'WARNING' || status === 'NEEDS_VISIT' ? BADGES[status] : null;
  if (!badge && !paused) return null;

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1 align-middle', className)}>
      {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
      {paused && <Badge tone="neutral">Paused</Badge>}
    </span>
  );
}
