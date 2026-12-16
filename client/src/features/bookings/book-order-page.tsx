import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tabs } from '@/components/ui/tabs';
import { ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { connectionState, markReachable, markUnreachable } from '@/features/offline/connectivity';
import { SEND_TIMEOUT_MS, isConnectionFailure, queueBooking } from '@/features/offline/outbox';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { createBooking } from './bookings.api';
import type { BookingDetail, CreateBookingPayload } from './bookings.api';
import { cartProblem, cartTotals, customerNameOf, emptyDraft, toBookingPayload } from './cart';
import type { OrderDraft } from './cart';
import { EditOrder } from './edit-order';
import { MyBookings } from './my-bookings';
import { OrderFooter } from './order-cart';
import { OrderWorkspace } from './order-workspace';
import { WORKS_OFFLINE, useOrderLookups } from './use-order-lookups';

/**
 * Where an order booker takes an order, standing in the shop.
 *
 * Nothing here is a sale. The order goes to the office, or waits on the phone
 * until it can, and becomes a sale only when somebody there approves it.
 */

type PageTab = 'new' | 'mine';

const draftKey = (userId: string) => `naimat.booking.draft.${userId}`;

interface SavedDraft {
  draft: OrderDraft;
  /** Sent with the order, so a retry of the same order is not booked twice. */
  requestId: string;
}

const fresh = (): SavedDraft => ({ draft: emptyDraft(), requestId: crypto.randomUUID() });

function readDraft(userId: string): SavedDraft {
  try {
    const stored = JSON.parse(localStorage.getItem(draftKey(userId)) ?? 'null') as SavedDraft | null;
    // A draft kept before cash received existed has no such field.
    if (stored && Array.isArray(stored.draft?.lines) && typeof stored.requestId === 'string') {
      return { ...stored, draft: { ...emptyDraft(), ...stored.draft } };
    }
  } catch {
    // Unreadable or blocked storage: start an empty order.
  }
  return fresh();
}

function writeDraft(userId: string, saved: SavedDraft): void {
  try {
    localStorage.setItem(draftKey(userId), JSON.stringify(saved));
  } catch {
    // The order still works; it just will not survive the app closing.
  }
}

/** How one order went out. */
type Outcome = { saved: 'server'; booking: BookingDetail } | { saved: 'device' };

export function BookOrderPage() {
  const [params, setParams] = useSearchParams();
  const tab: PageTab = params.get('tab') === 'mine' ? 'mine' : 'new';
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('business', () => fetchBusiness(signal)),
    ...WORKS_OFFLINE,
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  // Changing an order sent earlier is a till of its own, opened from My bookings.
  const editing = params.get('edit');
  if (editing) {
    return (
      <div data-fill-screen className="flex min-h-0 flex-1 flex-col">
        <h1 className="sr-only">Change order</h1>
        <EditOrder key={editing} id={editing} currency={currency} onClose={() => setParams({ tab: 'mine' }, { replace: true })} />
      </div>
    );
  }

  // Taking an order works like a till: the window holds still and the lists
  // scroll. The bookings already sent are an ordinary page.
  const till = tab === 'new';

  return (
    <div data-fill-screen={till || undefined} className={till ? 'flex min-h-0 flex-1 flex-col' : undefined}>
      {/* The tabs say where this is; a second title would cost a phone a row of products. */}
      <h1 className="sr-only">Book order</h1>
      <Tabs<PageTab>
        label="Book order sections"
        value={tab}
        onChange={(next) => setParams(next === 'mine' ? { tab: 'mine' } : {}, { replace: true })}
        tabs={[
          { id: 'new', label: 'New order' },
          { id: 'mine', label: 'My bookings' },
        ]}
        className={till ? 'flex min-h-0 flex-1 flex-col' : undefined}
        listClassName={till ? 'mb-2.5' : 'mb-4'}
        panelClassName={till ? 'flex min-h-0 flex-1 flex-col' : undefined}
      >
        {tab === 'mine' ? <MyBookings currency={currency} timeZone={business.data?.timezone} onEdit={(id) => setParams({ edit: id })} /> : <NewOrder currency={currency} />}
      </Tabs>
    </div>
  );
}

function NewOrder({ currency }: { currency: string }) {
  const { user } = useSession();
  const userId = user?.id ?? '';
  const userName = user?.name ?? '';
  const queryClient = useQueryClient();
  const [, setParams] = useSearchParams();

  const [saved, setSaved] = useState<SavedDraft>(() => readDraft(userId));
  const [cartOpen, setCartOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { draft } = saved;

  const update = (patch: Partial<OrderDraft>) => {
    setError(null);
    setSaved((current) => {
      // A changed order is a different order: it gets its own request id.
      const next = { draft: { ...current.draft, ...patch }, requestId: crypto.randomUUID() };
      writeDraft(userId, next);
      return next;
    });
  };

  const lookups = useOrderLookups(userId);
  const totals = cartTotals(draft);

  // Asked of the query client, not of this component: looking at My bookings
  // and back during a send gives a new component.
  const sendKey = ['bookings', 'send', userId];
  const sending = useIsMutating({ mutationKey: sendKey }) > 0;
  const sentRequestIds = useMutationState({
    filters: { mutationKey: sendKey, status: 'success' },
    select: (mutation) => (mutation.state.variables as CreateBookingPayload).clientRequestId,
  });
  // The order on screen has gone: the next one starts empty.
  if (sentRequestIds.includes(saved.requestId)) setSaved(fresh());

  const send = useMutation({
    mutationKey: sendKey,
    mutationFn: async (payload: CreateBookingPayload): Promise<Outcome> => {
      const keepOnDevice = async (): Promise<Outcome> => {
        await queueBooking({
          payload,
          summary: { customerName: customerNameOf(draft), total: totals.total, lines: draft.lines.length },
          user: { id: userId, name: userName },
        });
        return { saved: 'device' };
      };
      if (connectionState() === 'offline') return keepOnDevice();

      // A line that hangs rather than fails must not leave the booker waiting at the counter.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), SEND_TIMEOUT_MS);
      try {
        const booking = await createBooking(payload, controller.signal);
        markReachable();
        return { saved: 'server', booking };
      } catch (failure) {
        if (!isConnectionFailure(failure)) throw failure;
        if (failure instanceof ApiError && failure.status === 0) markUnreachable();
        return keepOnDevice();
      } finally {
        clearTimeout(timer);
      }
    },
    // The send decides for itself what offline means; do not let the query client hold it back.
    networkMode: 'always',
    onSuccess: (outcome) => {
      writeDraft(userId, fresh());
      setCartOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      toast({
        tone: 'success',
        title: outcome.saved === 'server' ? `Order ${outcome.booking.number} sent to the office` : 'Order saved on this phone',
        description: outcome.saved === 'server' ? undefined : 'It will be sent by itself when the internet is back.',
        action: { label: 'My bookings', onClick: () => setParams({ tab: 'mine' }) },
      });
    },
    onError: (failure) => {
      const details = failure instanceof ApiError ? Object.values(failure.fieldErrors).flat() : [];
      setError([...new Set([failure.message, ...details])].join(' '));
    },
  });

  const submit = () => {
    const problem = cartProblem(draft, lookups.needsArea);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    send.mutate(toBookingPayload(draft, saved.requestId, new Date().toISOString()));
  };

  if (lookups.blocked) return lookups.blocked;

  return (
    <OrderWorkspace
      currency={currency}
      draft={draft}
      onChange={update}
      lookups={lookups}
      sending={sending}
      cartOpen={cartOpen}
      onCartOpenChange={setCartOpen}
      footer={
        <OrderFooter
          draft={draft}
          currency={currency}
          onChange={update}
          error={error}
          sending={sending}
          onSend={submit}
          onClear={() => update(emptyDraft())}
        />
      }
    />
  );
}
