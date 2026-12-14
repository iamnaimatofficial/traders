import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { formatDateTime, formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { bookingStatusOf, timeLeft } from './booking-status';
import { bookingsQueryKey, fetchBookings } from './bookings.api';
import type { BookingSummary, BookingsQuery } from './bookings.api';

/** The orders the bookers have taken, for the office to check. */
export function BookedOrdersPage() {
  const [status, setStatus] = useState<BookingsQuery['status']>('waiting');
  const [page, setPage] = useState(1);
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

  const columns: Column<BookingSummary>[] = [
    {
      key: 'order',
      header: 'Order',
      priority: 1,
      render: (row) => (
        <div className="grid grid-cols-1">
          <Link to={`/bookings/${row.id}`} className="font-semibold text-brand hover:underline">
            {row.number}
          </Link>
          <span className="text-caption text-ink-muted">{formatDateTime(row.bookedAt)}</span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      priority: 1,
      render: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <span>{row.customerName}</span>
          {row.newCustomer && <Badge tone="warning">New</Badge>}
          <span className="block w-full text-caption text-ink-muted md:hidden">{row.bookerName}</span>
        </div>
      ),
    },
    { key: 'booker', header: 'Order booker', priority: 2, render: (row) => row.bookerName },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      priority: 1,
      render: (row) => <span className="tabular whitespace-nowrap">{formatMoney(row.total, currency)}</span>,
    },
    {
      key: 'state',
      header: 'Status',
      priority: 1,
      render: (row) => {
        const state = bookingStatusOf(row);
        return (
          <div className="grid grid-cols-1 justify-items-start gap-1">
            <Badge tone={state.tone}>{state.label}</Badge>
            {row.state === 'PENDING' && <span className="text-caption text-ink-muted">{timeLeft(row.expiresAt)}</span>}
          </div>
        );
      },
    },
  ];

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
      <Card>
        <DataTable
          columns={columns}
          rows={bookings.data?.data}
          rowKey={(row) => row.id}
          isPending={bookings.isPending}
          isError={bookings.isError && !bookings.data}
          error={bookings.error}
          onRetry={() => void bookings.refetch()}
          loadingLabel="Loading orders…"
          unit="orders"
          caption="Booked orders"
          meta={bookings.data?.meta}
          onPageChange={setPage}
          empty={{
            title: status === 'waiting' ? 'Nothing waiting' : 'No orders yet',
            description:
              status === 'waiting'
                ? 'Orders the bookers send appear here until you confirm, save as draft or reject them.'
                : 'Orders are kept here for 30 days after you deal with them.',
          }}
        />
      </Card>
    </>
  );
}
