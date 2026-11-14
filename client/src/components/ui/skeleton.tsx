import { cn } from '@/lib/cn';
import { FigureStrip } from './figure-strip';
import { stripColumns } from './strip-layout';

/**
 * Loading placeholders.
 *
 * A skeleton keeps the shape of what is arriving, so the page does not collapse
 * to a centred spinner and then jump back to full height. Every placeholder is
 * `aria-hidden`: the announcement belongs to one `role="status"` region, not to
 * a dozen decorative bars.
 *
 * Two rules here are not stylistic, they are test contracts:
 *
 *  - `TableSkeleton` must never render a `<table>` or expose `role="table"`.
 *    The reports screen resolves its table with `findByRole('table')` and then
 *    reads column headers from it; a skeleton table would win that race.
 *  - `StatBandSkeleton` must never render tile labels. The dashboard finds a
 *    label and then synchronously reads its value, so a label that appears one
 *    commit before its value would make that assertion flake.
 */

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn('block animate-pulse rounded-md bg-surface-sunken', className)} />;
}

/** A visually-hidden announcement, so a skeleton region is not silent. */
function LoadingAnnouncement({ label }: { label: string }) {
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {label}
    </span>
  );
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <span aria-hidden className={cn('block space-y-2', className)}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={cn('h-3.5', index === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </span>
  );
}

/**
 * Stands in for a table while its first page loads.
 *
 * Deliberately built from plain elements rather than table markup — see the
 * class comment above.
 */
export function TableSkeleton({
  columns,
  rows = 5,
  label = 'Loading…',
}: {
  columns: number;
  rows?: number;
  label?: string;
}) {
  return (
    <div className="px-5 py-4">
      <LoadingAnnouncement label={label} />
      <div aria-hidden className="space-y-3">
        <div className="flex gap-4 border-b border-line pb-3">
          {Array.from({ length: columns }, (_, index) => (
            <Skeleton key={index} className="h-3 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex gap-4 py-1">
            {Array.from({ length: columns }, (_, column) => (
              <Skeleton key={column} className={cn('h-4 flex-1', column === 0 && 'max-w-[30%]')} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton({ header = true, bodyLines = 4 }: { header?: boolean; bodyLines?: number }) {
  return (
    <div className="rounded-lg border border-line bg-surface shadow-sm">
      {header && (
        <div aria-hidden className="border-b border-line px-5 py-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-2 h-3 w-64" />
        </div>
      )}
      <div className="p-5">
        <SkeletonText lines={bodyLines} />
      </div>
    </div>
  );
}

/** One cell of a figure strip while its figure loads: a label bar and a figure bar. */
export function FigureCellSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('border-l border-t border-line px-4 py-3 sm:px-5 sm:py-4', className)}>
      <Skeleton className="h-3 w-20" />
      <Skeleton className="mt-2.5 h-6 w-28" />
    </div>
  );
}

/**
 * A strip of figures, in the shape `StatGrid` draws. Bars only — never the
 * labels. `titled` reserves the strip's heading line with a bar, so a titled
 * strip does not jump down when its figures arrive.
 *
 * `label` is announced to screen readers. Give it to the first of several
 * strips only: one page loading is one announcement, not three.
 */
export function StatBandSkeleton({
  count = 4,
  label,
  titled = false,
}: {
  count?: number;
  label?: string;
  titled?: boolean;
}) {
  return (
    <div className="mb-6">
      {label && <LoadingAnnouncement label={label} />}
      {titled && <Skeleton className="mb-3 h-4 w-24" />}
      <FigureStrip aria-hidden columns={stripColumns(count)}>
        {Array.from({ length: count }, (_, index) => (
          <FigureCellSkeleton key={index} />
        ))}
      </FigureStrip>
    </div>
  );
}
