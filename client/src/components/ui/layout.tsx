import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { ErrorState, LoadingState } from './states';

/**
 * Layout and async-state helpers shared by the feature screens.
 */

/**
 * A main column with a supporting panel beside it.
 *
 * The invoice form and the invoice detail page both duplicated this grid, and
 * both engaged it only at `xl` (1280px). That meant a 1024px tablet — the
 * likeliest counter device — pushed the totals and checkout panel below the
 * fold, under the notes. It now defaults to `lg`.
 */
export function SidePanelLayout({
  side,
  children,
  from = 'lg',
  className,
}: {
  side: ReactNode;
  children: ReactNode;
  from?: 'lg' | 'xl';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid gap-6',
        from === 'lg'
          ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start'
          : 'xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:items-start',
        className,
      )}
    >
      <div className="grid grid-cols-1 min-w-0 gap-6">{children}</div>
      <div className="grid grid-cols-1 gap-6">{side}</div>
    </div>
  );
}

/**
 * Renders the loading, error and success states of a query in one place.
 *
 * The same three-branch ladder was written out by hand on the dashboard (three
 * times), the reports screen and both ledger dialogs. Centralising it means a
 * screen cannot accidentally render a blank panel on failure.
 */
export interface AsyncPanelProps<T> {
  query: {
    isPending: boolean;
    isError: boolean;
    error?: Error | null;
    data?: T;
    refetch: () => unknown;
  };
  loadingLabel?: string;
  /** A shape-preserving placeholder; falls back to the spinner when absent. */
  skeleton?: ReactNode;
  errorMessage?: string;
  children: (data: T) => ReactNode;
}

export function AsyncPanel<T>({ query, loadingLabel, skeleton, errorMessage, children }: AsyncPanelProps<T>) {
  if (query.isPending) return <>{skeleton ?? <LoadingState label={loadingLabel} />}</>;

  if (query.isError) {
    return (
      <ErrorState
        message={errorMessage ?? query.error?.message ?? 'This could not be loaded.'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}

/**
 * A label/value row.
 *
 * Deliberately built from `<span>` rather than `<dl>/<dt>/<dd>`: the payment
 * dialog's "After this payment" row is located in a test by walking
 * `closest('span').parentElement`, and a definition list would break that walk.
 * The pairing is conveyed by layout and proximity instead.
 */
export function SummaryRow({
  label,
  value,
  strong,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  strong?: boolean;
  className?: string;
}) {
  return (
    <span className={cn('flex justify-between gap-4', strong && 'font-semibold', className)}>
      <span className={cn(!strong && 'text-ink-muted')}>{label}</span>
      <span className="tabular">{value}</span>
    </span>
  );
}
