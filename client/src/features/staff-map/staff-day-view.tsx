import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { bookingStatusOf } from '@/features/bookings/booking-status';
import { cn } from '@/lib/cn';
import { fromIsoDate } from '@/lib/date-ranges';
import { formatDateKey, formatMoney } from '@/lib/format';
import type { StaffDay } from './staff-map.api';
import { clockIn, dateIn, distanceText, lengthOf, visitText } from './staff-words';

interface Entry {
  key: string;
  at: string;
  /** The number or letter on its pin, when it has one. */
  mark: string | null;
  markClass: string;
  title: React.ReactNode;
  detail: string | null;
  right?: React.ReactNode;
}

const PLAIN = 'bg-surface-sunken text-ink-muted';

/** The POS clears a closed order after 30 days and a route after 90. */
const ORDERS_KEPT_DAYS = 30;
function ordersMayBeGone(date: string, today: string): boolean {
  const [from, to] = [fromIsoDate(date), fromIsoDate(today)];
  return Boolean(from && to && Math.round((to.getTime() - from.getTime()) / 86_400_000) >= ORDERS_KEPT_DAYS);
}

/** Newest first: what happened in the day, and the times nothing was recorded. */
function entriesOf(day: StaffDay, currency: string, timeZone: string | undefined): Entry[] {
  const entries: Entry[] = day.sessions.flatMap(({ id, startedAt, endedAt, gaps }) => [
    { key: `${id}-start`, at: startedAt, mark: null, markClass: PLAIN, title: dateIn(timeZone, startedAt) < day.date ? 'Day started the day before' : 'Day started', detail: null },
    ...(endedAt ? [{ key: `${id}-end`, at: endedAt, mark: null, markClass: PLAIN, title: 'Day ended', detail: null }] : []),
    ...gaps.map(({ from, to }) => ({
      key: `${id}-${to}`,
      at: to,
      mark: null,
      markClass: PLAIN,
      title: `Nothing recorded for ${lengthOf(from, to)}`,
      detail: null,
    })),
  ]);
  day.visits.forEach((visit, index) =>
    entries.push({
      key: visit.id,
      at: visit.checkInAt,
      mark: String(index + 1),
      markClass: 'bg-avatar-violet text-white',
      title: visit.customer.name,
      detail: visitText(visit),
    }),
  );
  for (const order of day.orders) {
    const { label, tone } = bookingStatusOf({ state: order.state, invoiceStatus: null });
    entries.push({
      key: order.id,
      at: order.bookedAt,
      mark: 'O',
      markClass: 'bg-info-solid text-white',
      title: (
        <Link to={`/bookings/${order.id}`} className="text-info hover:underline">
          {order.number}
        </Link>
      ),
      detail: order.position ? order.customerName : `${order.customerName}, no position`,
      right: (
        <>
          <span className="tabular text-body-sm font-semibold text-ink">{formatMoney(order.total, currency)}</span>
          <Badge tone={tone}>{label}</Badge>
        </>
      ),
    });
  }
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function Total({ label, value, className }: { label: string; value: string; className: string }) {
  return (
    <div className={cn('grid rounded-lg px-3 py-2', className)}>
      <span className="text-caption font-medium">{label}</span>
      <span className="tabular text-h3 font-bold">{value}</span>
    </div>
  );
}

const STEP =
  'grid h-10 w-10 shrink-0 place-items-center rounded-md border border-line text-ink-muted transition hover:bg-surface-sunken hover:text-ink disabled:opacity-40';

/** One person's day beside the map: how far they went, whom they called on and what they booked. */
export function StaffDayView({
  name,
  query,
  date,
  today,
  currency,
  timeZone,
  onBack,
  onStep,
}: {
  name: string | undefined;
  query: UseQueryResult<StaffDay>;
  date: string;
  /** The shop's date now. */
  today: string;
  currency: string;
  timeZone: string | undefined;
  /** Left out where there is no list of people to go back to. */
  onBack?: () => void;
  onStep: (days: 1 | -1) => void;
}) {
  const day = query.data;
  const isToday = date === today;
  return (
    <>
      <div className="sticky top-0 z-base flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        {onBack && (
          <button type="button" aria-label="All staff" onClick={onBack} className={STEP}>
            <ArrowLeft aria-hidden className="h-4 w-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-body font-semibold">{day?.name ?? name ?? 'Staff'}</h2>
          <p className="text-body-sm text-ink-muted">{isToday ? 'Today' : formatDateKey(date)}</p>
        </div>
        <button type="button" aria-label="Previous day" onClick={() => onStep(-1)} className={STEP}>
          <ChevronLeft aria-hidden className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Next day" disabled={isToday} onClick={() => onStep(1)} className={STEP}>
          <ChevronRight aria-hidden className="h-4 w-4" />
        </button>
      </div>
      {day ? (
        <Day day={day} incomplete={ordersMayBeGone(date, today)} currency={currency} timeZone={timeZone} />
      ) : query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : (
        <LoadingState label="Loading the day…" />
      )}
    </>
  );
}

function Day({ day, incomplete, currency, timeZone }: { day: StaffDay; incomplete: boolean; currency: string; timeZone: string | undefined }) {
  const entries = entriesOf(day, currency, timeZone);
  const kept = incomplete && <p className="px-4 py-3 text-body-sm text-ink-muted">Orders are listed here for 30 days, and routes for 90.</p>;
  if (entries.length === 0) {
    return (
      <>
        <p className="px-4 pb-2 pt-8 text-center text-body text-ink-muted">Nothing is recorded for this day.</p>
        {kept}
      </>
    );
  }
  // As in the list: a rejected or expired order stays in the timeline, but is not counted.
  const orders = day.orders.filter(({ state }) => state === 'PENDING' || state === 'APPROVED').length;
  return (
    <>
      <div className="grid grid-cols-3 gap-2 px-4 py-3">
        <Total label="Distance" value={distanceText(day.distanceMetres)} className="bg-success-surface text-success" />
        <Total label="Visits" value={String(day.visits.length)} className="bg-avatar-violet-surface text-avatar-violet" />
        <Total label="Orders" value={incomplete ? '—' : String(orders)} className="bg-info-surface text-info" />
      </div>
      {kept}
      <ol aria-label="The day, newest first" className="divide-y divide-line-subtle border-t border-line-subtle">
        {entries.map(({ key, at, mark, markClass, title, detail, right }) => (
          <li key={key} className="flex items-start gap-3 px-4 py-2.5">
            <span aria-hidden className={cn('mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.6875rem] font-bold', markClass)}>
              {mark}
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="text-body font-semibold text-ink">{title}</span>
              {detail && <span className="text-body-sm text-ink-muted">{detail}</span>}
              <span className="text-caption text-ink-muted">{clockIn(timeZone, at)}</span>
            </span>
            {right && <span className="grid shrink-0 justify-items-end gap-1">{right}</span>}
          </li>
        ))}
      </ol>
    </>
  );
}
