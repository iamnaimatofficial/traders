import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { toIsoDate } from '@/lib/date-ranges';
import { formatDateTime, formatMoney } from '@/lib/format';
import { toast } from '@/lib/toast';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { discardSale, retrySale } from '@/features/offline/outbox';
import { requestSync, useOutbox } from '@/features/offline/outbox-ui-state';
import type { OutboxSale } from '@/features/offline/outbox-store';
import { BookingViewDialog } from './booking-view-dialog';
import { ALL_DAYS, shopToday, useDaySummary } from './day-range';
import type { Day } from './day-range';
import { DayBar, DayFigures, DaySummaryDialog, Figure } from './day-summary';
import { bookingStatusOf, closedNotice, isWaiting, timeLeft } from './booking-status';
import { bookingQueryKey, bookingsQueryKey, deleteBooking, fetchBooking, fetchBookings } from './bookings.api';
import type { BookingSummary } from './bookings.api';
import { OrderClosedDialog } from './order-closed-dialog';

/**
 * What a booker has taken: first what is still on this phone, then what the
 * office has, with what became of each.
 *
 * An order can be looked at whatever became of it, changed while the office has
 * not dealt with it, and deleted unless it has become a sale.
 */
export function MyBookings({
  currency,
  timeZone,
  onEdit,
}: {
  currency: string;
  /** The shop's, which decides where a day begins and ends. */
  timeZone?: string;
  onEdit: (id: string) => void;
}) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  // The day of orders on show. It opens on today, and stays on "today" as the shop's
  // settings arrive or midnight passes, until a booker picks some other day.
  const today = shopToday(timeZone);
  const [picked, setPicked] = useState<Day | null>(null);
  const day = picked ?? today;
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [viewing, setViewing] = useState<BookingSummary | null>(null);
  // An order the office dealt with while the booker was about to delete it.
  const [closed, setClosed] = useState<BookingSummary | null>(null);
  const query = {
    status: 'all' as const,
    whose: 'mine' as const,
    ...(day === ALL_DAYS ? {} : { date: day }),
    page,
    pageSize: 25,
  };
  const bookings = useQuery({
    queryKey: bookingsQueryKey(query),
    queryFn: ({ signal }) => fetchBookings(query, signal),
  });
  const summary = useDaySummary(day);
  // Orders still on this phone belong to the day they were taken, like the rest.
  const saved = useOutbox().filter(
    (entry) =>
      entry.kind === 'booking' &&
      entry.userId === user?.id &&
      entry.status !== 'synced' &&
      (day === ALL_DAYS || toIsoDate(new Date(entry.createdAt)) === day),
  );
  const chooseDay = (next: Day) => {
    setPicked(next === today ? null : next);
    setPage(1);
    setSummaryOpen(false);
  };

  const remove = useMutation({
    mutationFn: (booking: BookingSummary) => deleteBooking(booking.id),
    onSuccess: async (_result, booking) => {
      await queryClient.invalidateQueries({ queryKey: ['bookings'] });
      toast({ tone: 'success', title: `Order ${booking.number} deleted` });
    },
    onError: async (failure, booking) => {
      void queryClient.invalidateQueries({ queryKey: ['bookings', 'list'] });
      if (failure instanceof ApiError && failure.status === 409) {
        // The office got there first: read the order again to say what became of it.
        try {
          const latest = await queryClient.fetchQuery({
            queryKey: bookingQueryKey(booking.id),
            queryFn: ({ signal }) => fetchBooking(booking.id, signal),
            staleTime: 0,
          });
          if (closedNotice(latest)) {
            setClosed(latest);
            return;
          }
        } catch {
          // Could not read it again: the server's words are the next best thing.
        }
      }
      toast({ tone: 'danger', title: 'Could not delete the order', description: failure.message });
    },
  });

  const rows = bookings.data?.data ?? [];
  const pageCount = bookings.data?.meta.pageCount ?? 1;

  return (
    <div className="grid grid-cols-1 gap-3">
      <DayBar day={day} today={today} onChange={chooseDay} />
      {day !== ALL_DAYS && (
        <DayFigures
          summary={summary}
          currency={currency}
          onGenerate={() => {
            // Read again, so the summary is the day as it stands now.
            void summary.refetch();
            setSummaryOpen(true);
          }}
        />
      )}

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
        <EmptyState
          description={
            day === ALL_DAYS ? 'Orders you send appear here, with what the office did with them.' : 'No orders on this day.'
          }
        />
      )}

      {rows.length > 0 && (
        <ul aria-label="Your orders" className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              currency={currency}
              deleting={remove.isPending && remove.variables?.id === booking.id}
              onView={() => setViewing(booking)}
              onEdit={() => onEdit(booking.id)}
              onDelete={() => remove.mutate(booking)}
            />
          ))}
        </ul>
      )}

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

      {viewing && (
        <BookingViewDialog
          row={viewing}
          currency={currency}
          onClose={() => setViewing(null)}
          onEdit={() => {
            setViewing(null);
            onEdit(viewing.id);
          }}
        />
      )}
      {closed && <OrderClosedDialog booking={closed} onClose={() => setClosed(null)} />}
      {summaryOpen && summary.data && (
        <DaySummaryDialog
          summary={summary.data}
          today={today}
          currency={currency}
          savedOnPhone={summary.data.date === today ? saved.length : 0}
          onClose={() => setSummaryOpen(false)}
        />
      )}
    </div>
  );
}

/** An order still on this phone. */
function SavedCard({ entry, currency }: { entry: OutboxSale; currency: string }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <Card className={cn('grid grid-cols-1 gap-2 border-l-4 p-4', entry.status === 'attention' ? 'border-l-danger-solid' : 'border-l-warning-solid')}>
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
      {entry.status === 'waiting' && (
        <DeleteRow
          confirming={confirming}
          onConfirming={setConfirming}
          onDelete={() => void discardSale(entry.clientRequestId)}
        />
      )}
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
function DeleteRow({
  label,
  confirming,
  onConfirming,
  deleting,
  onDelete,
}: {
  label?: string;
  confirming: boolean;
  onConfirming: (confirming: boolean) => void;
  deleting?: boolean;
  onDelete: () => void;
}) {
  if (!confirming) {
    return (
      <div className="flex">
        <Button size="sm" variant="danger-soft" aria-label={label} onClick={() => onConfirming(true)}>
          <Trash2 aria-hidden className="h-4 w-4" />
          Delete
        </Button>
      </div>
    );
  }
  return (
    <div className="flex gap-2 [&>*]:flex-1">
      <Button size="sm" variant="secondary" onClick={() => onConfirming(false)}>
        Keep
      </Button>
      <Button size="sm" variant="destructive" loading={deleting} onClick={onDelete}>
        Yes, delete it
      </Button>
    </div>
  );
}

/** The coloured edge each state gives a card, so a list of them can be told apart at a glance. */
const EDGE = {
  info: 'border-l-info-solid',
  success: 'border-l-success-solid',
  warning: 'border-l-warning-solid',
  danger: 'border-l-danger-solid',
  neutral: 'border-l-line',
} as const;

function BookingCard({
  booking,
  currency,
  deleting,
  onView,
  onEdit,
  onDelete,
}: {
  booking: BookingSummary;
  currency: string;
  deleting: boolean;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { can } = useSession();
  const [confirming, setConfirming] = useState(false);
  const status = bookingStatusOf(booking);
  const cash = Number(booking.cashReceived);
  const left = Math.max(Number(booking.total) - cash, 0);

  return (
    <li className="grid grid-cols-1">
      <Card className={cn('grid grid-cols-1 content-between gap-3 border-l-4 p-4', EDGE[status.tone])}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink">{booking.customerName}</p>
            <p className="tabular text-caption text-ink-muted">
              {booking.number} · {formatDateTime(booking.bookedAt)} · {booking.itemCount}{' '}
              {booking.itemCount === 1 ? 'product' : 'products'}
            </p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-lg bg-surface-sunken px-3 py-2">
          <Figure label="Total" value={formatMoney(booking.total, currency)} />
          <Figure label="Cash received" value={cash > 0 ? formatMoney(cash, currency) : '—'} tone={cash > 0 ? 'success' : undefined} />
          <Figure label="Left to pay" value={cash > 0 ? formatMoney(left, currency) : '—'} />
        </div>

        {booking.state === 'PENDING' && (
          <p className="text-body-sm text-ink-muted">Waiting for the office. {timeLeft(booking.expiresAt)}.</p>
        )}
        {booking.state === 'REJECTED' && <p className="text-body-sm text-ink-muted">The office did not accept this order.</p>}
        {booking.state === 'EXPIRED' && <p className="text-body-sm text-ink-muted">Not confirmed in time.</p>}
        {booking.invoiceId &&
          (can(PERMISSIONS.INVOICES_VIEW) ? (
            <Link to={`/sales-invoices/${booking.invoiceId}`} className="text-body-sm font-semibold text-brand hover:underline">
              {booking.invoiceNumber}
            </Link>
          ) : (
            <span className="text-body-sm font-semibold">{booking.invoiceNumber}</span>
          ))}

        {/* Gone for good only once the office has made a sale of it. */}
        {booking.state === 'APPROVED' ? (
          <div className="flex">
            <Button size="sm" variant="info" aria-label={`View ${booking.number}`} onClick={onView}>
              <Eye aria-hidden className="h-4 w-4" />
              View
            </Button>
          </div>
        ) : confirming ? (
          <DeleteRow confirming deleting={deleting} onConfirming={setConfirming} onDelete={onDelete} />
        ) : (
          <div className="flex gap-2 [&>*]:flex-1">
            <Button size="sm" variant="info" aria-label={`View ${booking.number}`} onClick={onView}>
              <Eye aria-hidden className="h-4 w-4" />
              View
            </Button>
            {isWaiting(booking) && (
              <Button size="sm" aria-label={`Edit ${booking.number}`} onClick={onEdit}>
                <Pencil aria-hidden className="h-4 w-4" />
                Edit
              </Button>
            )}
            <Button size="sm" variant="danger-soft" aria-label={`Delete ${booking.number}`} onClick={() => setConfirming(true)}>
              <Trash2 aria-hidden className="h-4 w-4" />
              Delete
            </Button>
          </div>
        )}
      </Card>
    </li>
  );
}
