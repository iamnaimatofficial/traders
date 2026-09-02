import type { ReactNode } from 'react';
import { Button } from './button';
import { EmptyState, ErrorState, LoadingState } from './states';
import { cn } from '@/lib/cn';
import type { PaginationMeta } from '@/lib/api';

/**
 * The list surface used by every master-data screen.
 *
 * It owns the four states a data-backed table must handle — loading, error,
 * empty and populated — plus pagination, so no screen can accidentally render a
 * blank panel while a query is in flight or swallow a failure.
 */
export interface Column<T> {
  /** Stable identity for the column; also used as the React key. */
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Right-aligns numeric columns and the row actions. */
  align?: 'left' | 'right';
  className?: string;
  /** Hides the header text visually while keeping it for screen readers. */
  srOnlyHeader?: boolean;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  isPending: boolean;
  isError: boolean;
  error?: Error | null;
  onRetry?: () => void;
  loadingLabel?: string;
  empty: { title: string; description: string; action?: ReactNode };
  meta?: PaginationMeta;
  onPageChange?: (page: number) => void;
  /** Noun used in the pagination summary, e.g. "customers". */
  unit?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  isPending,
  isError,
  error,
  onRetry,
  loadingLabel,
  empty,
  meta,
  onPageChange,
  unit = 'records',
}: DataTableProps<T>) {
  if (isPending) return <LoadingState label={loadingLabel} />;

  if (isError) {
    return <ErrorState message={error?.message ?? 'The list could not be loaded.'} onRetry={onRetry} />;
  }

  if (!rows || rows.length === 0) {
    return <EmptyState title={empty.title} description={empty.description} action={empty.action} />;
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cn(column.align === 'right' && 'text-right')}>
                  {column.srOnlyHeader ? <span className="sr-only">{column.header}</span> : column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((column) => (
                  <td key={column.key} className={cn(column.align === 'right' && 'text-right', column.className)}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {meta && meta.pageCount > 1 && onPageChange && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
          <p className="text-muted-foreground">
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
