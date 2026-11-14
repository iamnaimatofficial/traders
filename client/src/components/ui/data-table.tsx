import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Button } from './button';
import { EmptyState, ErrorState, LoadingState } from './states';
import { TableSkeleton } from './skeleton';
import { cn } from '@/lib/cn';
import type { PaginationMeta } from '@/lib/api';

/**
 * The list surface used by every data screen.
 *
 * It owns the four states a data-backed table must handle — loading, error,
 * empty and populated — plus pagination, so no screen can accidentally render a
 * blank panel while a query is in flight or swallow a failure.
 *
 * `isPending` and `isError` are optional, which gives a second mode: a caller
 * that already holds its rows (a dashboard panel, an invoice's line items) can
 * use the same component instead of hand-writing `<thead>`/`<tbody>`. Three
 * places in the app were doing exactly that.
 */

export interface Column<T> {
  /** Stable identity for the column; also used as the React key. */
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /**
   * Column alignment. The header always follows the cells — a heading over a
   * column of figures belongs on the same edge as the figures.
   *
   * `right` is for anything measured; `center` suits a fixed-width token such as
   * a status badge, which otherwise floats against the left edge of a wide
   * column; `left` is text.
   */
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** Hides the header text visually while keeping it for screen readers. */
  srOnlyHeader?: boolean;
  /**
   * Narrow-screen priority. 1 is always visible, 2 appears from `md`, 3 from
   * `xl`. Hidden columns stay in the DOM — only `display` changes — so nothing
   * is removed from the accessibility tree or from the document order.
   *
   * Whatever a priority-2 or 3 column shows should also appear as a sub-line
   * inside a priority-1 cell, so narrowing the viewport never loses a fact.
   */
  priority?: 1 | 2 | 3;
  /**
   * Makes the header a sort control.
   *
   * The table does not sort: it renders what it is given, and the caller that
   * owns the rows owns their order. All this adds is the affordance and the
   * `aria-sort` state, so a sorted column is announced as sorted rather than
   * only looking it.
   */
  sort?: { direction: 'ascending' | 'descending' | 'none'; onToggle: () => void };
}

const PRIORITY: Record<NonNullable<Column<unknown>['priority']>, string> = {
  1: '',
  2: 'hidden md:table-cell',
  3: 'hidden xl:table-cell',
};

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  /** `index` is for rows with no identity of their own, such as report aggregates. */
  rowKey: (row: T, index: number) => string;
  isPending?: boolean;
  isError?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  loadingLabel?: string;
  /** Uses a shape-preserving skeleton for the first load instead of a spinner. */
  skeletonRows?: number;
  empty: { title: string; description: string; action?: ReactNode };
  meta?: PaginationMeta;
  onPageChange?: (page: number) => void;
  /** Noun used in the pagination summary, e.g. "customers". */
  unit?: string;
  density?: 'comfortable' | 'compact';
  stickyHeader?: boolean;
  /** Visually hidden caption naming the table for screen readers. */
  caption?: string;
  /** Rendered in a `<tfoot>`, always after every body row. */
  footerRow?: ReactNode;
  /** Accessible name for the horizontal scroll region. */
  scrollLabel?: string;
  maxHeight?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  isPending = false,
  isError = false,
  error,
  onRetry,
  loadingLabel,
  skeletonRows,
  empty,
  meta,
  onPageChange,
  unit = 'records',
  density = 'comfortable',
  stickyHeader = false,
  caption,
  footerRow,
  scrollLabel,
  maxHeight,
}: DataTableProps<T>) {
  if (isPending) {
    return skeletonRows ? (
      <TableSkeleton columns={columns.length} rows={skeletonRows} label={loadingLabel ?? 'Loading…'} />
    ) : (
      <LoadingState label={loadingLabel} />
    );
  }

  if (isError) {
    return <ErrorState message={error?.message ?? 'The list could not be loaded.'} onRetry={onRetry} />;
  }

  if (!rows || rows.length === 0) {
    return <EmptyState title={empty.title} description={empty.description} action={empty.action} />;
  }

  const cellClass = (column: Column<T>) =>
    cn(
      // `is-numeric` carries the right alignment and tabular figures together,
      // so the two can never be applied to a cell but not its header.
      column.align === 'right' && 'is-numeric',
      column.align === 'center' && 'text-center',
      PRIORITY[column.priority ?? 1],
      column.className,
    );

  return (
    <>
      {/*
        `tabIndex` and `role="region"` make a horizontally scrolling table
        reachable from the keyboard. Without them a keyboard-only user simply
        cannot see the columns that overflow — the scroll container was
        previously not focusable anywhere in the app.
      */}
      <div
        className={cn('scroll-x-shadow overflow-x-auto', maxHeight && 'overflow-y-auto')}
        style={maxHeight ? { maxHeight } : undefined}
        tabIndex={0}
        role="region"
        aria-label={scrollLabel}
      >
        <table className={cn('data-table', density === 'compact' && 'data-table--compact')}>
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className={cn(stickyHeader && 'sticky top-0 z-sticky bg-surface')}>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  data-priority={column.priority ?? 1}
                  className={cellClass(column)}
                  aria-sort={column.sort?.direction}
                >
                  {column.srOnlyHeader ? (
                    <span className="sr-only">{column.header}</span>
                  ) : column.sort ? (
                    <SortButton column={column} />
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={rowKey(row, index)}>
                {columns.map((column) => (
                  <td key={column.key} data-priority={column.priority ?? 1} className={cellClass(column)}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {/* A `<tfoot>` is always rendered last in the accessibility tree, which
              is what lets a totals row be found as the final row of the table. */}
          {footerRow && <tfoot>{footerRow}</tfoot>}
        </table>
      </div>

      {meta && meta.pageCount > 1 && onPageChange && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-body-sm">
          <p className="text-ink-muted">
            Page {meta.page} of {meta.pageCount} · {meta.total} {unit}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={meta.page <= 1} onClick={() => onPageChange(meta.page - 1)}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={meta.page >= meta.pageCount}
              onClick={() => onPageChange(meta.page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * A sortable column's header.
 *
 * The whole header is the control, because that is where a reader already
 * points to sort a table. The glyph states the column's part in the order: a
 * faint pair of arrows on a column that *could* be sorted, a single arrow on
 * the one that is — and `aria-sort` on the cell says the same thing without
 * relying on the glyph at all.
 */
function SortButton<T>({ column }: { column: Column<T> }) {
  const direction = column.sort?.direction ?? 'none';
  const Icon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown;

  return (
    <button
      type="button"
      onClick={column.sort?.onToggle}
      className={cn(
        'inline-flex items-center gap-1 rounded-sm transition-colors',
        'hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
        direction !== 'none' && 'text-ink',
      )}
    >
      {column.header}
      <Icon aria-hidden className={cn('h-3 w-3 shrink-0', direction === 'none' && 'opacity-40')} />
    </button>
  );
}
