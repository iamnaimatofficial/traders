import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card } from '@/components/ui/card';
import { telHref } from '@/features/dashboard/contact-links';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';
import { stepLabel } from './booking-status';
import { bookingQueryKey, setOrderStep } from './bookings.api';
import type { BookingDetail, OrderStep } from './bookings.api';

/** What the customer typed in the online shop, whoever they are matched to. */
export function OnlineOrderDetails({ booking }: { booking: BookingDetail }) {
  const { online, notes } = booking;
  if (!online) return null;
  const call = online.phone ? telHref(online.phone) : null;
  return (
    <Card role="region" aria-labelledby="online-order" className="grid grid-cols-1 gap-3 p-4">
      <h2 id="online-order" className="text-h3">
        Online order
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm">
        <dt className="text-ink-muted">Name</dt>
        <dd className="font-semibold">{online.name}</dd>
        <dt className="text-ink-muted">Phone</dt>
        <dd>
          {call ? (
            <a href={call} className="font-semibold text-brand hover:underline">
              {online.phone}
            </a>
          ) : (
            (online.phone ?? '—')
          )}
        </dd>
        <dt className="text-ink-muted">How</dt>
        <dd>{online.delivery === 'COLLECT' ? 'Customer collects' : 'Deliver'}</dd>
        {online.address && (
          <>
            <dt className="text-ink-muted">Address</dt>
            <dd className="break-words">{online.address}</dd>
          </>
        )}
        {notes && (
          <>
            <dt className="text-ink-muted">Notes</dt>
            <dd className="whitespace-pre-line break-words">{notes}</dd>
          </>
        )}
      </dl>
    </Card>
  );
}

const STEPS: OrderStep[] = ['PROCESSING', 'READY', 'DISPATCHED', 'DELIVERED'];

/** How far a confirmed online order has got: the office presses, the customer reads. */
export function OnlineOrderSteps({ booking }: { booking: BookingDetail }) {
  const queryClient = useQueryClient();
  const move = useMutation({
    mutationFn: (step: OrderStep | null) => setOrderStep(booking.id, step),
    onSuccess: (saved) => {
      queryClient.setQueryData(bookingQueryKey(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: ['bookings', 'list'] });
    },
    // It may have moved on: read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: bookingQueryKey(booking.id) }),
  });

  const delivery = booking.online?.delivery ?? 'DELIVER';
  const possible = STEPS.filter((step) => step !== 'DISPATCHED' || delivery === 'DELIVER');
  const { steps } = booking;
  const last = steps.at(-1);
  const next = possible[last ? possible.indexOf(last.step) + 1 : 0];

  const rows = [
    { key: 'PENDING', label: 'Pending', at: booking.receivedAt, by: booking.online?.name ?? null },
    { key: 'CONFIRMED', label: 'Confirmed', at: booking.closedAt, by: booking.closedByName },
    ...possible.map((step) => {
      const reached = steps.find((each) => each.step === step);
      return { key: step, label: stepLabel(step, delivery), at: reached?.at ?? null, by: reached?.byName ?? null };
    }),
  ];
  const current = last?.step ?? 'CONFIRMED';

  return (
    <Card role="region" aria-labelledby="order-steps" className="grid grid-cols-1 gap-3 p-4">
      <div>
        <h2 id="order-steps" className="text-h3">
          Where the order is
        </h2>
        <p className="text-body-sm text-ink-muted">The customer sees this on their phone as soon as you change it.</p>
      </div>
      <ol className="grid grid-cols-1 gap-1">
        {rows.map((row, index) => {
          const step = STEPS.find((each) => each === row.key);
          // Passed over: a later one has been reached.
          const passed = !row.at && index < rows.findIndex(({ key }) => key === current);
          return (
            <li
              key={row.key}
              aria-current={row.key === current ? 'step' : undefined}
              className={cn('flex min-h-12 items-center gap-3 rounded-control px-3 py-2', row.key === current && 'bg-success-surface')}
            >
              <span
                aria-hidden
                className={cn('h-3.5 w-3.5 shrink-0 rounded-full border-2', row.at ? 'border-success-solid bg-success-solid' : 'border-line')}
              />
              <span className="min-w-0 flex-1">
                <span data-step className={cn('block text-body-sm', row.key === current ? 'font-semibold' : !row.at && 'text-ink-muted')}>
                  {row.label}
                </span>
                {row.at && (
                  <span data-by={row.key} className="block text-caption text-ink-muted">
                    {[formatDateTime(row.at), row.by].filter(Boolean).join(', ')}
                  </span>
                )}
              </span>
              {step && row.at && row.key === current && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Undo ${row.label}`}
                  disabled={move.isPending}
                  onClick={() => move.mutate(steps.at(-2)?.step ?? null)}
                >
                  Undo
                </Button>
              )}
              {step && !row.at && !passed && (
                <Button
                  size="sm"
                  variant={step === next ? 'success' : 'secondary'}
                  aria-label={`Mark as ${row.label}`}
                  loading={move.isPending && move.variables === step}
                  disabled={move.isPending}
                  onClick={() => move.mutate(step)}
                >
                  Mark
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      {move.error && (
        <Callout tone="danger" role="alert">
          {move.error.message}
        </Callout>
      )}
    </Card>
  );
}
