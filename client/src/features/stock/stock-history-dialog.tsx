import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, TriangleAlert } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatDateTime, formatQuantity } from '@/lib/format';
import {
  MOVEMENT_LABELS,
  fetchMovements,
  fetchProductStock,
  movementsQueryKey,
  productStockQueryKey,
} from './stock.api';
import type { MovementsQuery, StockMovement } from './stock.api';

const PAGE_SIZE = 10;

/**
 * Per-product movement history.
 *
 * The running balance is not recomputed in the browser: each movement carries
 * the `resultingStock` recorded when it was written, so what is shown is what
 * the database actually held at that moment.
 */
export function StockHistoryDialog({
  open,
  onClose,
  productId,
  productName,
}: {
  open: boolean;
  onClose: () => void;
  productId: string | null;
  productName: string;
}) {
  const [page, setPage] = useState(1);

  const detail = useQuery({
    queryKey: productStockQueryKey(productId ?? ''),
    queryFn: ({ signal }) => fetchProductStock(productId as string, signal),
    enabled: open && productId !== null,
  });

  const query: MovementsQuery = {
    productId: productId ?? 'all',
    movementType: 'all',
    page,
    pageSize: PAGE_SIZE,
  };

  const movements = useQuery({
    queryKey: movementsQueryKey(query),
    queryFn: ({ signal }) => fetchMovements(query, signal),
    enabled: open && productId !== null,
    placeholderData: keepPreviousData,
  });

  const columns: Column<StockMovement>[] = [
    {
      key: 'movement',
      header: 'Movement',
      render: (row) => (
        <>
          <span className="flex items-center gap-1.5 font-medium">
            {row.direction === 'IN' ? (
              <ArrowUpRight aria-hidden className="h-3.5 w-3.5 text-success" />
            ) : (
              <ArrowDownRight aria-hidden className="h-3.5 w-3.5 text-destructive" />
            )}
            {MOVEMENT_LABELS[row.movementType]}
          </span>
          {row.notes && <span className="block text-xs text-muted-foreground">{row.notes}</span>}
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'Change',
      align: 'right',
      className: 'tabular',
      render: (row) => (
        <span className={cn('font-medium', row.direction === 'IN' ? 'text-success' : 'text-destructive')}>
          {row.direction === 'IN' ? '+' : '−'}
          {formatQuantity(row.quantity)}
        </span>
      ),
    },
    {
      key: 'resultingStock',
      header: 'Balance',
      align: 'right',
      className: 'tabular',
      render: (row) => formatQuantity(row.resultingStock),
    },
    {
      key: 'createdAt',
      header: 'Recorded',
      render: (row) => (
        <>
          <span className="block whitespace-nowrap">{formatDateTime(row.createdAt)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Stock history — ${productName}`}
      description="Newest first. Every quantity change ever recorded for this product."
    >
      {detail.isPending ? (
        <LoadingState label="Loading stock…" />
      ) : detail.isError ? null : detail.data ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-border bg-muted/40 px-5 py-4 text-sm">
          <span>
            <span className="block text-xs text-muted-foreground">On hand</span>
            <span className="tabular text-lg font-semibold">
              {formatQuantity(detail.data.currentStock)} <span className="text-sm font-normal">{detail.data.unit}</span>
            </span>
          </span>
          <span>
            <span className="block text-xs text-muted-foreground">Sum of movements</span>
            <span className="tabular text-lg font-semibold">{formatQuantity(detail.data.movementsTotal)}</span>
          </span>
          <span>
            <span className="block text-xs text-muted-foreground">Low-stock threshold</span>
            <span className="tabular text-lg font-semibold">{formatQuantity(detail.data.effectiveThreshold)}</span>
          </span>

          {/* Shown only when the cached quantity disagrees with its history —
              the movements are the record, so a mismatch is surfaced, not hidden. */}
          {!detail.data.reconciles && (
            <span className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
              <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" />
              The stored quantity does not match this history. Report this to your administrator.
            </span>
          )}
          {detail.data.reconciles && <Badge tone="success">Reconciled</Badge>}
        </div>
      ) : null}

      <DataTable
        columns={columns}
        rows={movements.data?.data}
        rowKey={(row) => row.id}
        isPending={movements.isPending}
        isError={movements.isError}
        error={movements.error}
        onRetry={() => void movements.refetch()}
        loadingLabel="Loading movements…"
        unit="movements"
        meta={movements.data?.meta}
        onPageChange={setPage}
        empty={{
          title: 'No movements yet',
          description: 'This product has no recorded stock movements, so its quantity on hand is zero.',
        }}
      />
    </Dialog>
  );
}
