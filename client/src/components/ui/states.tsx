import type { ReactNode } from 'react';
import { AlertCircle, Inbox, LoaderCircle, ShieldOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './button';

/**
 * The four states every data-backed screen must handle: loading, error, empty
 * and forbidden. Centralised so the app never renders a blank panel while a
 * query is in flight or silently swallows a failure.
 */

function Shell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid min-h-56 place-items-center p-8 text-center', className)}>{children}</div>;
}

export function LoadingState({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <Shell className={className}>
      <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" />
        {label}
      </div>
    </Shell>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
  className,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <Shell className={className}>
      <div role="alert">
        <AlertCircle aria-hidden className="mx-auto h-7 w-7 text-destructive" />
        <p className="mt-3 font-semibold text-foreground">{title}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{message}</p>
        {onRetry && (
          <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    </Shell>
  );
}

export function EmptyState({
  title = 'Nothing here yet',
  description,
  action,
  className,
  compact = false,
}: {
  title?: string;
  description: string;
  action?: ReactNode;
  className?: string;
  /**
   * One quiet block instead of a tall centred panel with an icon. For places
   * where several can be empty at once — a dashboard of charts with no data
   * would otherwise be a wall of identical boxes. It adds no padding of its
   * own: it sits in a card body, which already has some.
   */
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className={className}>
        <p className="text-body-sm font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-caption text-ink-muted">{description}</p>
        {action && <div className="mt-3">{action}</div>}
      </div>
    );
  }

  return (
    <Shell className={className}>
      <div>
        <Inbox aria-hidden className="mx-auto h-7 w-7 text-muted-foreground" />
        <p className="mt-3 font-semibold text-foreground">{title}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
        {action && <div className="mt-4">{action}</div>}
      </div>
    </Shell>
  );
}

export function ForbiddenState({
  message = 'You do not have permission to view this page. Ask an administrator if you need access.',
}: {
  message?: string;
}) {
  return (
    <Shell>
      <div role="alert">
        <ShieldOff aria-hidden className="mx-auto h-7 w-7 text-warning" />
        <p className="mt-3 font-semibold text-foreground">Access restricted</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{message}</p>
      </div>
    </Shell>
  );
}
