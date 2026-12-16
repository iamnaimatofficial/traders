import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useSession } from '@/features/auth/session';
import { timeLeft } from './booking-status';
import { bookingQueryKey, fetchBooking, updateBooking } from './bookings.api';
import type { BookingDetail } from './bookings.api';
import { cartProblem, changesOfBooking, draftOfBooking } from './cart';
import type { OrderDraft } from './cart';
import { OrderClosedDialog } from './order-closed-dialog';
import { OrderFooter } from './order-cart';
import { OrderWorkspace } from './order-workspace';
import { useOrderLookups } from './use-order-lookups';

const reasonOf = (failure: Error): string => {
  const details = failure instanceof ApiError ? Object.values(failure.fieldErrors).flat() : [];
  return [...new Set([failure.message, ...details])].join(' ');
};

/**
 * A booker changing an order they sent, while the office has not dealt with it.
 *
 * The order is read afresh on opening, so one the office has already made a sale
 * of is never shown for editing; the booker is told instead.
 */
export function EditOrder({ id, currency, onClose }: { id: string; currency: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const booking = useQuery({
    queryKey: bookingQueryKey(id),
    queryFn: ({ signal }) => fetchBooking(id, signal),
    // The order as it is now, never the copy the list was drawn from.
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });

  const leave = () => {
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    onClose();
  };

  if (booking.isPending) return <LoadingState label="Opening the order…" />;
  if (!booking.data) {
    return (
      <div className="grid grid-cols-1 gap-3">
        <ErrorState
          title="Cannot open the order"
          message={booking.error?.message ?? 'Connect to the internet to change an order.'}
          onRetry={() => void booking.refetch()}
        />
        <Button variant="secondary" onClick={onClose}>
          Back to My bookings
        </Button>
      </div>
    );
  }
  if (booking.data.state !== 'PENDING') return <OrderClosedDialog booking={booking.data} onClose={leave} />;

  return <EditForm booking={booking.data} currency={currency} onClose={leave} />;
}

function EditForm({ booking, currency, onClose }: { booking: BookingDetail; currency: string; onClose: () => void }) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const lookups = useOrderLookups(user?.id ?? '', booking.customerId ? { id: booking.customerId, name: booking.customerName } : null);

  // The order as it was when this form was filled from it, and the draft made from it.
  const [base, setBase] = useState(booking);
  const [draft, setDraft] = useState<OrderDraft>(() => draftOfBooking(booking));
  const [cartOpen, setCartOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The office saved something in between: what it saved, and what the server said about it.
  const [moved, setMoved] = useState<{ latest: BookingDetail; message: string } | null>(null);
  // The order, once the office has dealt with it and it can no longer be changed.
  const [closed, setClosed] = useState<BookingDetail | null>(null);

  const update = (patch: Partial<OrderDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };

  const changes = changesOfBooking(base, draft);
  const changed = Object.keys(changes).length > 0;

  const save = useMutation({
    mutationFn: () => updateBooking(base.id, { ...changes, expectedUpdatedAt: base.updatedAt }),
    onSuccess: (saved) => {
      toast({ tone: 'success', title: `Order ${saved.number} saved` });
      onClose();
    },
    onError: async (failure) => {
      if (failure instanceof ApiError && failure.status === 409) {
        // Read the order again: the office has either made it a sale or only changed it.
        try {
          const latest = await queryClient.fetchQuery({
            queryKey: bookingQueryKey(base.id),
            queryFn: ({ signal }) => fetchBooking(base.id, signal),
            staleTime: 0,
          });
          void queryClient.invalidateQueries({ queryKey: ['bookings', 'list'] });
          if (latest.state !== 'PENDING') setClosed(latest);
          else setMoved({ latest, message: failure.message });
          return;
        } catch {
          // Could not read it again: say what the server said.
        }
      }
      setError(reasonOf(failure));
    },
  });

  const submit = () => {
    const problem = cartProblem(draft, lookups.needsArea);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    save.mutate();
  };

  /** Starts again from what the office saved. */
  const loadLatest = () => {
    if (!moved) return;
    setBase(moved.latest);
    setDraft(draftOfBooking(moved.latest));
    setMoved(null);
    setError(null);
  };

  if (closed) return <OrderClosedDialog booking={closed} onClose={onClose} />;
  if (lookups.blocked) return lookups.blocked;

  return (
    <>
      <div className="mb-2.5 flex shrink-0 items-center gap-2">
        <Button variant="secondary" size="sm" aria-label="Back to My bookings" onClick={onClose}>
          <ArrowLeft aria-hidden className="h-4 w-4" />
          <span className="max-sm:sr-only">My bookings</span>
        </Button>
        <h2 className="min-w-0 truncate text-h3">Edit {booking.number}</h2>
        <span className="ml-auto whitespace-nowrap text-caption text-ink-muted">{timeLeft(booking.expiresAt)}</span>
      </div>

      <OrderWorkspace
        currency={currency}
        draft={draft}
        onChange={update}
        lookups={lookups}
        sending={save.isPending}
        cartOpen={cartOpen}
        onCartOpenChange={setCartOpen}
        footer={
          <OrderFooter
            draft={draft}
            currency={currency}
            onChange={update}
            error={error}
            notice={
              moved && (
                <Callout tone="warning" role="alert">
                  {moved.message}{' '}
                  <button type="button" className="font-semibold underline" onClick={loadLatest}>
                    Load the latest
                  </button>
                </Callout>
              )
            }
            sending={save.isPending}
            onSend={submit}
            sendLabel="Save changes"
            canSend={changed && !moved}
          />
        }
      />
    </>
  );
}
