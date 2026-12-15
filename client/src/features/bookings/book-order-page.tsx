import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Tabs } from '@/components/ui/tabs';
import { ApiError } from '@/lib/api';
import { formatMoney, formatQuantity } from '@/lib/format';
import { toast } from '@/lib/toast';
import { useMediaQuery } from '@/lib/use-media-query';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from '@/features/invoices/customer-options';
import { connectionState, markReachable, markUnreachable } from '@/features/offline/connectivity';
import { SEND_TIMEOUT_MS, isConnectionFailure, queueBooking } from '@/features/offline/outbox';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { activeRecoveryAreasQueryKey, fetchActiveRecoveryAreas } from '@/features/recovery/recovery.api';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import { createBooking } from './bookings.api';
import type { BookingDetail, CreateBookingPayload } from './bookings.api';
import { addToCart, cartProblem, cartTotals, customerNameOf, emptyDraft, toBookingPayload } from './cart';
import type { CartLine, OrderDraft } from './cart';
import { MyBookings } from './my-bookings';
import { OrderCart, OrderFooter } from './order-cart';
import { OrderCustomer } from './order-customer';
import { ProductBrowser } from './product-browser';
import { UnitSheet } from './unit-sheet';

/**
 * Where an order booker takes an order, standing in the shop.
 *
 * Nothing here is a sale. The order goes to the office, or waits on the phone
 * until it can, and becomes a sale only when somebody there approves it.
 */

type PageTab = 'new' | 'mine';

/**
 * The page's lists come through the device copies, so they are asked for with no
 * connection too: held back until online, a copy would never be reached.
 */
const WORKS_OFFLINE = { networkMode: 'always', refetchOnReconnect: true } as const;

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
    if (stored && Array.isArray(stored.draft?.lines) && typeof stored.requestId === 'string') return stored;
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
        {tab === 'mine' ? <MyBookings currency={currency} /> : <NewOrder currency={currency} />}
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
  const wide = useMediaQuery('(min-width: 1024px)');

  const [saved, setSaved] = useState<SavedDraft>(() => readDraft(userId));
  const [picked, setPicked] = useState<ProductOption | null>(null);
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

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('products', () => fetchActiveProductOptions(signal)),
    ...WORKS_OFFLINE,
  });
  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('customers', () => fetchActiveCustomerOptions(signal)),
    ...WORKS_OFFLINE,
  });
  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('areas', () => fetchActiveRecoveryAreas(signal)),
    ...WORKS_OFFLINE,
    staleTime: 5 * 60_000,
  });

  // A booker with rounds opens shops only on them; one with none, anywhere.
  const ownAreas = useMemo(
    () => (areas.data ?? []).filter((area) => area.bookers.some((booker) => booker.id === userId)),
    [areas.data, userId],
  );
  const areaChoices = ownAreas.length > 0 ? ownAreas : (areas.data ?? []);
  const needsArea = ownAreas.length > 0;

  const customerOptions = useMemo<ComboboxOption[]>(
    () =>
      (customers.data ?? []).map((customer) => ({
        value: customer.id,
        label: customer.name,
        description: [customer.phone, customer.address].filter(Boolean).join(' · ') || undefined,
      })),
    [customers.data],
  );

  const inOrder = useMemo(() => {
    const byProduct = new Map<string, string>();
    for (const line of draft.lines) {
      const text = `${formatQuantity(line.quantity)} ${line.unitName}`;
      const before = byProduct.get(line.productId);
      byProduct.set(line.productId, before ? `${before}, ${text}` : text);
    }
    return byProduct;
  }, [draft.lines]);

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
    const problem = cartProblem(draft, needsArea);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    send.mutate(toBookingPayload(draft, saved.requestId, new Date().toISOString()));
  };

  const unreachable = (failure: unknown) => failure instanceof ApiError && failure.status === 0;
  if ((!products.data && unreachable(products.error)) || (!customers.data && unreachable(customers.error))) {
    return (
      <ErrorState
        title="Not available offline yet"
        message="This phone has no saved copy of the products and customers. Open Book order once while connected and it will keep one."
      />
    );
  }
  if (products.isPending || customers.isPending) return <LoadingState label="Loading products…" />;
  if ((products.isError && !products.data) || (customers.isError && !customers.data)) {
    return (
      <ErrorState
        message={(products.error ?? customers.error)?.message ?? 'The order page could not be loaded.'}
        onRetry={() => {
          void products.refetch();
          void customers.refetch();
        }}
      />
    );
  }

  // Nothing may change while the order is on its way: a line added then would be
  // in neither the order sent nor the one left behind.
  const held = (content: ReactNode) => (
    <fieldset disabled={sending} className="contents">
      {content}
    </fieldset>
  );

  const cart = held(<OrderCart draft={draft} currency={currency} onChange={update} />);
  const footer = (
    <OrderFooter
      draft={draft}
      currency={currency}
      onChange={update}
      error={error}
      sending={sending}
      onSend={submit}
      onClear={() => update(emptyDraft())}
    />
  );
  const count = `${draft.lines.length} ${draft.lines.length === 1 ? 'item' : 'items'}`;

  const customer = held(
    <OrderCustomer draft={draft} options={customerOptions} areas={areaChoices} needsArea={needsArea} onChange={update} />,
  );
  const browser = held(
    <ProductBrowser products={products.data ?? []} currency={currency} onPick={setPicked} inOrder={inOrder} />,
  );

  return (
    <>
      {wide ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,22rem)] grid-rows-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
          <div className="flex min-h-0 min-w-0 flex-col gap-2.5">
            {customer}
            {browser}
          </div>
          <Card className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex shrink-0 items-baseline justify-between gap-2 border-b border-line px-4 py-2.5">
              <h2 className="text-h3">Order</h2>
              <span className="text-caption text-ink-muted">{count}</span>
            </div>
            <div data-scroll className="slim-scroll relative min-h-0 flex-1 overflow-y-auto px-4">
              {cart}
            </div>
            <div className="shrink-0 border-t border-line bg-surface px-4 py-3">{footer}</div>
          </Card>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
          {customer}
          {browser}
          {/* Reaches the edges of the screen, and stays under the thumb. */}
          <div className="sticky bottom-0 z-20 -mx-4 -mb-3 shrink-0 border-t border-line bg-surface px-4 py-2.5 md:-mx-8 md:px-8">
            <Button className="w-full justify-between" disabled={draft.lines.length === 0} onClick={() => setCartOpen(true)}>
              <span>
                {count}, {formatMoney(totals.total, currency)}
              </span>
              <span>View order</span>
            </Button>
          </div>
          <Dialog open={cartOpen} onClose={() => setCartOpen(false)} title="Order" footer={footer}>
            <div data-scroll className="px-5 py-1">
              {cart}
            </div>
          </Dialog>
        </div>
      )}

      {picked && (
        <UnitSheet
          key={picked.id}
          product={picked}
          currency={currency}
          onClose={() => setPicked(null)}
          onAdd={(line: CartLine) => {
            update({ lines: addToCart(draft.lines, line) });
            setPicked(null);
          }}
        />
      )}
    </>
  );
}
