import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Dialog, DialogStatStrip } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { Badge } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  MOVEMENT_LABELS,
  fetchMovements,
  fetchProductStock,
  movementsQueryKey,
  productStockQueryKey,
} from './stock.api';
import type { MovementsQuery, StockMovement, StockUnitBreakdown } from './stock.api';

const PAGE_SIZE = 10;

/**
 * The holding, counted in each of the product's units.
 *
 * One quantity, said as many ways as the shop handles the goods — so somebody
 * who buys by the carton and sells by the piece can read either without doing
 * the arithmetic. Every figure comes from the server, converted there with
 * decimal arithmetic; the conversion is printed beside each one so the number
 * can be checked rather than taken on trust.
 *
 * The base unit is marked, because it is the one the threshold, the movements
 * below and the reorder status are all counted in.
 */
function UnitBreakdown({ units, baseUnit }: { units: StockUnitBreakdown[]; baseUnit: string }) {
  const headingId = useId();

  // Nothing to show for a product sold only in its base unit: a one-row table
  // headed "in each unit" says less than the figure already above it does.
  if (!units || units.length < 2) return null;

  return (
    <section aria-labelledby={headingId} className="border-b border-border px-5 py-4">
      <h3 id={headingId} className="overline">
        On hand, in each unit
      </h3>
      <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {units.map((unit) => (
          <li
            key={unit.unitId}
            className={cn(
              'rounded-md border px-3 py-2',
              unit.isBase ? 'border-accent/40 bg-accent/5' : 'border-line bg-surface-sunken/40',
            )}
          >
            <p className="flex items-baseline justify-between gap-2">
              <span className="tabular text-body font-semibold text-ink">{formatQuantity(unit.quantity)}</span>
              <span className="text-caption text-ink-muted">{unit.name}</span>
            </p>
            <p className="mt-0.5 text-caption text-ink-subtle">
              {unit.isBase ? 'Counted in this unit' : `1 ${unit.name} = ${formatQuantity(unit.conversion)} ${baseUnit}`}
            </p>
          </li>
        ))}
      </ul>
      {/* Said once, here, rather than repeated on every card: a converted
          figure is a view of the base holding and can round at the third
          decimal, and the base figure is the one that is true. */}
      <p className="mt-2 text-caption text-ink-subtle">
        Converted from {baseUnit} and rounded to three decimal places.
      </p>
    </section>
  );
}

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

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });
  const currency = business.data?.currency ?? 'PKR';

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
        <>
          <span className={cn('font-medium', row.direction === 'IN' ? 'text-success' : 'text-destructive')}>
            {row.direction === 'IN' ? '+' : '−'}
            {formatQuantity(row.quantity)}
          </span>
          {/* What a purchase cost and who from, under the quantity it brought in. An
              estimate says so: a price the migration filled in is not a price paid. */}
          {/* `typeof`, not `!== null`: a server build from before purchases existed
              sends no cost field at all, and `undefined` is not a price. */}
          {typeof row.unitCost === 'string' && (
            <span className="block text-xs font-normal text-muted-foreground">
              {formatMoney(row.unitCost, currency)} / {row.enteredUnit}
              {row.supplierName ? ` · ${row.supplierName}` : ''}
              {row.costEstimated ? ' · estimated' : ''}
            </span>
          )}
        </>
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
      title={`Stock details — ${productName}`}
      description="What is on hand, in every unit this product is handled in, and every change ever recorded."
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

      {detail.data && <UnitBreakdown units={detail.data.units} baseUnit={detail.data.unit} />}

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
