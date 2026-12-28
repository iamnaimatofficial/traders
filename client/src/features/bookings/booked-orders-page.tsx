import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Badge, Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useMediaQuery } from '@/lib/use-media-query';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { ConfirmSaleDialog, DeleteOrderDialog, RowActions } from './booked-order-actions';
import { STATUS_EDGE, bookingStatusOf, editedByBooker, timeLeft } from './booking-status';
import { bookingsQueryKey, fetchBookings } from './bookings.api';
import type { BookingSummary, BookingsQuery } from './bookings.api';
import { ALL_DAYS, shopToday, useDaySummary } from './day-range';
import type { Day } from './day-range';
import { DayBar, Figure } from './day-summary';
import { OfficeDayFigures } from './office-day-figures';
import { usePendingBookings } from './use-pending-bookings';

/** Who an order came from: the booker's name, or the online shop. */
function TakenBy({ row }: { row: BookingSummary }) {
  return row.source === 'ONLINE' ? <Badge tone="accent">Online</Badge> : <>{row.bookerName}</>;
}

/** The orders the bookers have taken and customers have placed online, for the office to check. */
export function BookedOrdersPage() {
  const { can } = useSession();
  const [status, setStatus] = useState<BookingsQuery['status']>('waiting');
  const [source, setSource] = useState<NonNullable<BookingsQuery['source']>>('all');
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState<{ to: 'confirm' | 'delete'; row: BookingSummary } | null>(null);
  // A table needs the room for its buttons; anything narrower gets a card each.
  const asTable = useMediaQuery('(min-width: 1280px)');
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  // The screen opens on the shop's today; null until another day is chosen, so it follows midnight.
  const [picked, setPicked] = useState<Day | null>(null);
  const today = shopToday(business.data?.timezone);
  const day = picked ?? today;
  const query: BookingsQuery = { status, source, page, pageSize: 25, ...(day === ALL_DAYS ? {} : { date: day }) };
  const bookings = useQuery({
    queryKey: bookingsQueryKey(query),
    queryFn: ({ signal }) => fetchBookings(query, signal),
    placeholderData: keepPreviousData,
    // Orders arrive while the office is looking at the list.
    refetchInterval: 60_000,
  });
  const summary = useDaySummary(day, { whose: 'everyone', refetchInterval: 60_000 });
  const waitingInAll = usePendingBookings(true);
  const currency = business.data?.currency ?? 'PKR';
  const canConfirm = can(PERMISSIONS.INVOICES_CREATE);

  const empty =
    day === ALL_DAYS
      ? {
          title: status === 'waiting' ? 'Nothing waiting' : 'No orders yet',
          description:
            status === 'waiting'
              ? 'Orders from your bookers and from the online shop appear here until you confirm, save as draft or reject them.'
              : 'Orders are kept here for 30 days after you deal with them, online ones for a year.',
        }
      : {
          title: status === 'waiting' ? 'Nothing waiting' : 'No orders',
          description:
            status === 'waiting' ? 'No order taken on this day is waiting.' : 'No order was taken on this day.',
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
    { key: 'booker', header: 'Taken by', render: (row) => <TakenBy row={row} /> },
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
  // A day filter must not hide work: an order nobody confirms runs out. Counted from the
  // day's figures, or from the list itself when it is showing only what waits.
  // A list still on screen from the day before says nothing about the day just picked.
  const listed = status === 'waiting' && source === 'all' && !bookings.isPlaceholderData ? meta?.total : undefined;
  const waitingShown = summary.data?.waiting ?? listed;
  const waitingElsewhere =
    day !== ALL_DAYS && waitingInAll !== undefined && waitingShown !== undefined ? Math.max(waitingInAll - waitingShown, 0) : 0;
  // The order as the list now has it: one the booker changed while the office had the dialog open is shown as changed.
  const askedRow = asking ? (rows?.find((row) => row.id === asking.row.id) ?? asking.row) : null;

  return (
    <>
      <PageHeading
        title="Booked orders"
        description="From your order bookers and from customers online. Nothing here is a sale until you confirm it."
        actions={
          <div className="flex flex-wrap gap-2">
            <SegmentedControl<typeof source>
              label="Who took them"
              size="md"
              value={source}
              onChange={(next) => {
                setSource(next);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Everyone' },
                { value: 'booker', label: 'Bookers' },
                { value: 'online', label: 'Online' },
              ]}
            />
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
          </div>
        }
      />

      <div className="mb-4">
        <DayBar
          day={day}
          today={today}
          onChange={(next) => {
            setPicked(next === today ? null : next);
            setPage(1);
          }}
        />
      </div>

      {day !== ALL_DAYS && <OfficeDayFigures summary={summary} day={day} today={today} currency={currency} />}

      {waitingElsewhere > 0 && (
        <Callout tone="warning" role="status" className="mb-4">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>
              {waitingElsewhere === 1
                ? '1 more order is waiting from another day.'
                : `${waitingElsewhere} more orders are waiting from other days.`}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setStatus('waiting');
                setSource('all');
                setPicked(ALL_DAYS);
                setPage(1);
              }}
            >
              Show all waiting
            </Button>
          </span>
        </Callout>
      )}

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
            {rows.map((row) => {
              const state = bookingStatusOf(row);
              const cash = Number(row.cashReceived);
              return (
                <li key={row.id} className="grid grid-cols-1">
                  <Card className={cn('grid grid-cols-1 content-between gap-3 border-l-4 p-4', STATUS_EDGE[state.tone])}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-semibold text-ink">
                          <span className="truncate">{row.customerName}</span>
                          {row.newCustomer && <Badge tone="warning">New</Badge>}
                          {row.source === 'ONLINE' && <Badge tone="accent">Online</Badge>}
                        </p>
                        <p className="tabular text-caption text-ink-muted">
                          {[row.number, row.bookerName, formatDateTime(row.bookedAt)].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="grid shrink-0 justify-items-end gap-1">
                        <Badge tone={state.tone}>{state.label}</Badge>
                        {editedByBooker(row) && <Badge tone="warning">Edited by booker</Badge>}
                      </div>
                    </div>
                    <div
                      className={cn('grid gap-2 rounded-lg bg-surface-sunken px-3 py-2', cash > 0 ? 'grid-cols-3' : 'grid-cols-1')}
                    >
                      <Figure label="Total" value={formatMoney(row.total, currency)} />
                      {cash > 0 && (
                        <>
                          <Figure label="Cash received" value={formatMoney(cash, currency)} tone="success" />
                          <Figure label="Left to pay" value={formatMoney(Math.max(Number(row.total) - cash, 0), currency)} />
                        </>
                      )}
                    </div>
                    {row.state === 'PENDING' && <p className="text-caption text-ink-muted">{timeLeft(row.expiresAt)}</p>}
                    {actions(row, '[&>*]:flex-1')}
                  </Card>
                </li>
              );
            })}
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
