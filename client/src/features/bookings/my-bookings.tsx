import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateTime, formatMoney } from '@/lib/format';
import { toast } from '@/lib/toast';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { discardSale, retrySale } from '@/features/offline/outbox';
import { requestSync, useOutbox } from '@/features/offline/outbox-ui-state';
import type { OutboxSale } from '@/features/offline/outbox-store';
import { bookingStatusOf, timeLeft } from './booking-status';
import { bookingsQueryKey, deleteBooking, fetchBookings } from './bookings.api';
import type { BookingSummary } from './bookings.api';

/**
 * What a booker has taken: first what is still on this phone, then what the
 * office has, with what became of each.
 */
export function MyBookings({ currency }: { currency: string }) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const query = { status: 'all' as const, whose: 'mine' as const, page, pageSize: 25 };
  const bookings = useQuery({
    queryKey: bookingsQueryKey(query),
    queryFn: ({ signal }) => fetchBookings(query, signal),
  });
  const saved = useOutbox().filter(
    (entry) => entry.kind === 'booking' && entry.userId === user?.id && entry.status !== 'synced',
  );

  const remove = useMutation({
    mutationFn: (booking: BookingSummary) => deleteBooking(booking.id),
    onSuccess: async (_result, booking) => {
      await queryClient.invalidateQueries({ queryKey: ['bookings'] });
      toast({ tone: 'success', title: `Order ${booking.number} deleted` });
    },
    onError: (error) => toast({ tone: 'danger', title: 'Could not delete the order', description: error.message }),
  });

  const rows = bookings.data?.data ?? [];
  const pageCount = bookings.data?.meta.pageCount ?? 1;

  return (
    <div className="grid grid-cols-1 gap-3">
      {saved.map((entry) => (
        <SavedCard key={entry.clientRequestId} entry={entry} currency={currency} />
      ))}

      {bookings.isPending && bookings.fetchStatus !== 'paused' && <LoadingState label="Loading your orders…" />}
      {(bookings.isError || bookings.fetchStatus === 'paused') && !bookings.data && (
        <ErrorState
          title="Cannot show sent orders"
          message="Connect to the internet to see what the office has. Orders saved on this phone are listed above."
          onRetry={() => void bookings.refetch()}
        />
      )}
      {bookings.data && rows.length === 0 && saved.length === 0 && (
        <EmptyState description="Orders you send appear here, with what the office did with them." />
      )}

      {rows.map((booking) => (
        <BookingCard
          key={booking.id}
          booking={booking}
          currency={currency}
          deleting={remove.isPending && remove.variables?.id === booking.id}
          onDelete={() => remove.mutate(booking)}
        />
      ))}

      {pageCount > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <span className="text-caption text-ink-muted">
            Page {page} of {pageCount}
          </span>
          <Button size="sm" variant="secondary" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
            Older
          </Button>
        </div>
      )}
    </div>
  );
}

/** An order still on this phone. */
function SavedCard({ entry, currency }: { entry: OutboxSale; currency: string }) {
  return (
    <Card className="grid grid-cols-1 gap-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{entry.summary.customerName}</span>
        <Badge tone={entry.status === 'attention' ? 'danger' : 'warning'}>
          {entry.status === 'attention' ? 'Needs attention' : 'Saved on this phone'}
        </Badge>
      </div>
      <span className="tabular text-body-sm text-ink-muted">
        {formatDateTime(entry.createdAt)} · {entry.summary.lines} {entry.summary.lines === 1 ? 'product' : 'products'} ·{' '}
        {formatMoney(entry.summary.total, currency)}
      </span>
      {/* Not offered while it is on its way: by then it may already be in the office. */}
      {entry.status === 'waiting' && <DeleteButton onDelete={() => void discardSale(entry.clientRequestId)} />}
      {entry.status === 'attention' && (
        <>
          <p className="text-body-sm text-danger">{entry.lastError}</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void retrySale(entry.clientRequestId).then(() => requestSync(true))}
            >
              Try again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void discardSale(entry.clientRequestId)}>
              Discard order
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

/** Delete, then a second tap to mean it. */
function DeleteButton({ label, deleting, onDelete }: { label?: string; deleting?: boolean; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex gap-2">
      {confirming ? (
        <>
          <Button size="sm" variant="destructive" loading={deleting} onClick={onDelete}>
            Yes, delete it
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" aria-label={label} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      )}
    </div>
  );
}

function BookingCard({
  booking,
  currency,
  deleting,
  onDelete,
}: {
  booking: BookingSummary;
  currency: string;
  deleting: boolean;
  onDelete: () => void;
}) {
  const { can } = useSession();
  const status = bookingStatusOf(booking);

  return (
    <Card className="grid grid-cols-1 gap-1.5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{booking.customerName}</span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <span className="tabular text-body-sm text-ink-muted">
        {booking.number} · {formatDateTime(booking.bookedAt)} · {booking.itemCount}{' '}
        {booking.itemCount === 1 ? 'product' : 'products'} · {formatMoney(booking.total, currency)}
      </span>
      {booking.state === 'PENDING' && (
        <span className="text-body-sm text-ink-muted">Waiting for the office. {timeLeft(booking.expiresAt)}.</span>
      )}
      {booking.rejectReason && <span className="text-body-sm text-danger">Reason: {booking.rejectReason}</span>}
      {booking.invoiceId &&
        (can(PERMISSIONS.INVOICES_VIEW) ? (
          <Link to={`/sales-invoices/${booking.invoiceId}`} className="text-body-sm font-semibold text-brand hover:underline">
            {booking.invoiceNumber}
          </Link>
        ) : (
          <span className="text-body-sm font-semibold">{booking.invoiceNumber}</span>
        ))}
      {/* Gone for good only once the office has made a sale of it. */}
      {booking.state !== 'APPROVED' && (
        <DeleteButton label={`Delete ${booking.number}`} deleting={deleting} onDelete={onDelete} />
      )}
    </Card>
  );
}
