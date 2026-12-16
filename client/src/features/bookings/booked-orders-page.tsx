import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useMediaQuery } from '@/lib/use-media-query';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { ConfirmSaleDialog, DeleteOrderDialog, RowActions } from './booked-order-actions';
import { bookingStatusOf, editedByBooker, timeLeft } from './booking-status';
import { bookingsQueryKey, fetchBookings } from './bookings.api';
import type { BookingSummary, BookingsQuery } from './bookings.api';

/** The orders the bookers have taken, for the office to check. */
export function BookedOrdersPage() {
  const { can } = useSession();
  const [status, setStatus] = useState<BookingsQuery['status']>('waiting');
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState<{ to: 'confirm' | 'delete'; row: BookingSummary } | null>(null);
  // A table needs the room for its buttons; anything narrower gets a card each.
  const asTable = useMediaQuery('(min-width: 1280px)');
  const query: BookingsQuery = { status, page, pageSize: 25 };
  const bookings = useQuery({
    queryKey: bookingsQueryKey(query),
    queryFn: ({ signal }) => fetchBookings(query, signal),
    placeholderData: keepPreviousData,
    // Orders arrive while the office is looking at the list.
    refetchInterval: 60_000,
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';
  const canConfirm = can(PERMISSIONS.INVOICES_CREATE);

  const empty = {
    title: status === 'waiting' ? 'Nothing waiting' : 'No orders yet',
    description:
      status === 'waiting'
        ? 'Orders the bookers send appear here until you confirm, save as draft or reject them.'
        : 'Orders are kept here for 30 days after you deal with them.',
  };

  const actions = (row: BookingSummary, className: string) => (
    <RowActions
      row={row}
      className={className}
      canConfirm={canConfirm}
      onConfirm={() => setAsking({ to: 'confirm', row })}
      onDelete={() => setAsking({ to: 'delete', row })}
    />
  );

  const columns: Column<BookingSummary>[] = [
    {
      key: 'order',
      header: 'Order',
      render: (row) => (
        <div className="grid grid-cols-1">
          <Link to={`/bookings/${row.id}`} className="whitespace-nowrap font-semibold text-brand hover:underline">
            {row.number}
          </Link>
          <span className="text-caption text-ink-muted">{formatDateTime(row.bookedAt)}</span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <span>{row.customerName}</span>
          {row.newCustomer && <Badge tone="warning">New</Badge>}
        </div>
      ),
    },
    { key: 'booker', header: 'Order booker', render: (row) => row.bookerName },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (row) => <span className="tabular whitespace-nowrap">{formatMoney(row.total, currency)}</span>,
    },
    {
      key: 'cash',
      header: 'Cash received',
      align: 'right',
      render: (row) =>
        Number(row.cashReceived) > 0 ? (
          <span className="tabular whitespace-nowrap">{formatMoney(row.cashReceived, currency)}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    { key: 'state', header: 'Status', render: (row) => <OrderState row={row} /> },
    { key: 'actions', header: 'Actions', align: 'right', render: (row) => actions(row, 'justify-end') },
  ];

  const rows = bookings.data?.data;
  const meta = bookings.data?.meta;
  // The order as the list now has it: one the booker changed while the office had the dialog open is shown as changed.
  const askedRow = asking ? (rows?.find((row) => row.id === asking.row.id) ?? asking.row) : null;

  return (
    <>
      <PageHeading
        title="Booked orders"
        description="Orders taken by the bookers. Nothing here is a sale until you confirm it."
        actions={
          <SegmentedControl<BookingsQuery['status']>
            label="Which orders"
            size="md"
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
            options={[
              { value: 'waiting', label: 'Waiting' },
              { value: 'all', label: 'All' },
            ]}
          />
        }
      />

      {asTable ? (
        <Card>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
            isPending={bookings.isPending}
            isError={bookings.isError && !bookings.data}
            error={bookings.error}
            onRetry={() => void bookings.refetch()}
            loadingLabel="Loading orders…"
            unit="orders"
            caption="Booked orders"
            meta={meta}
            onPageChange={setPage}
            empty={empty}
          />
        </Card>
      ) : bookings.isPending ? (
        <LoadingState label="Loading orders…" />
      ) : bookings.isError && !bookings.data ? (
        <ErrorState message={bookings.error.message} onRetry={() => void bookings.refetch()} />
      ) : !rows || rows.length === 0 ? (
        <EmptyState title={empty.title} description={empty.description} />
      ) : (
        <>
          <ul aria-label="Booked orders" className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {rows.map((row) => (
              <li key={row.id} className="grid grid-cols-1">
                <Card className="grid grid-cols-1 content-between gap-2.5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-semibold text-ink">
                        <span className="truncate">{row.customerName}</span>
                        {row.newCustomer && <Badge tone="warning">New</Badge>}
                      </p>
                      <p className="text-caption text-ink-muted">
                        {row.number} · {row.bookerName} · {formatDateTime(row.bookedAt)}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <Badge tone={bookingStatusOf(row).tone}>{bookingStatusOf(row).label}</Badge>
                    </div>
                  </div>
                  {editedByBooker(row) && (
                    <div className="flex">
                      <Badge tone="warning">Edited by booker</Badge>
                    </div>
                  )}
                  <p className="flex items-baseline justify-between gap-2">
                    <span className="tabular text-h2">{formatMoney(row.total, currency)}</span>
                    {row.state === 'PENDING' && <span className="text-caption text-ink-muted">{timeLeft(row.expiresAt)}</span>}
                  </p>
                  {Number(row.cashReceived) > 0 && (
                    <p className="tabular text-body-sm text-ink-muted">
                      Cash received <span className="font-semibold text-success">{formatMoney(row.cashReceived, currency)}</span>
                    </p>
                  )}
                  {actions(row, '[&>*]:flex-1')}
                </Card>
              </li>
            ))}
          </ul>
          {meta && meta.pageCount > 1 && (
            <div className="mt-3 flex items-center justify-center gap-3">
              <Button size="sm" variant="secondary" disabled={meta.page <= 1} onClick={() => setPage(meta.page - 1)}>
                Previous
              </Button>
              <span className="text-caption text-ink-muted">
                Page {meta.page} of {meta.pageCount}
              </span>
              <Button size="sm" variant="secondary" disabled={meta.page >= meta.pageCount} onClick={() => setPage(meta.page + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}

      {asking?.to === 'confirm' && askedRow && (
        <ConfirmSaleDialog
          row={askedRow}
          currency={currency}
          slipAfterSale={business.data?.slipAfterSale === true && business.data.slipPaper !== 'OFF'}
          onClose={() => setAsking(null)}
        />
      )}
      {asking?.to === 'delete' && askedRow && (
        <DeleteOrderDialog row={askedRow} currency={currency} onClose={() => setAsking(null)} />
      )}
    </>
  );
}

function OrderState({ row }: { row: BookingSummary }) {
  const state = bookingStatusOf(row);
  return (
    <div className="grid grid-cols-1 justify-items-start gap-1">
      <Badge tone={state.tone}>{state.label}</Badge>
      {editedByBooker(row) && <Badge tone="warning">Edited by booker</Badge>}
      {row.state === 'PENDING' && <span className="text-caption text-ink-muted">{timeLeft(row.expiresAt)}</span>}
    </div>
  );
}
