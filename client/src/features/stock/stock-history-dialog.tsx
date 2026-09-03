import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Dialog, DialogStatStrip } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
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
        <DialogStatStrip
          items={[
            {
              label: 'On hand',
              value: (
                <>
                  {formatQuantity(detail.data.currentStock)}{' '}
                  <span className="text-body-sm font-normal">{detail.data.unit}</span>
                </>
              ),
            },
            {
              label: 'Sum of movements',
              value: formatQuantity(detail.data.movementsTotal),
            },
            {
              label: 'Low-stock threshold',
              value: formatQuantity(detail.data.effectiveThreshold),
            },
          ]}
          /* Shown only when the cached quantity disagrees with its history — the
             movements are the record, so a mismatch is surfaced, not hidden. */
          extra={
            detail.data.reconciles ? (
              <Badge tone="success">Reconciled</Badge>
            ) : (
              <Callout tone="danger">
                The stored quantity does not match this history. Report this to your administrator.
              </Callout>
            )
          }
        />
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
