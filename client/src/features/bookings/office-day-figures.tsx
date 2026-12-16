import type { UseQueryResult } from '@tanstack/react-query';
import { Banknote, ClipboardList, HandCoins, Package } from 'lucide-react';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { fromIsoDate } from '@/lib/date-ranges';
import { formatDate, formatMoney, formatQuantity } from '@/lib/format';
import type { BookingDaySummary } from './bookings.api';
import { dayBefore } from './day-range';

/** "Today", "Yesterday", or the date written out. */
function dayName(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === dayBefore(today)) return 'Yesterday';
  return formatDate(fromIsoDate(day) ?? day);
}

function ordersDetail(figures: BookingDaySummary): string {
  const parts = [`${figures.waiting} waiting`, `${figures.confirmed} confirmed`];
  // Turned down or run out: in no other figure, so said here rather than left to puzzle over.
  if (figures.notCounted > 0) parts.push(`${figures.notCounted} not counted`);
  return parts.join(', ');
}

/** One chip to a kind of unit: bags and cartons are counted apart, never into one number. */
function UnitChips({ units }: { units: BookingDaySummary['units'] }) {
  if (units.length === 0) return <>0</>;
  return (
    <span className="flex flex-wrap gap-1.5 pt-0.5">
      {units.map((unit) => (
        <span
          key={unit.unitName}
          className="tabular whitespace-nowrap rounded-md bg-surface-sunken px-2 py-0.5 text-body-sm font-semibold text-ink"
        >
          {formatQuantity(unit.quantity)} {unit.unitName}
        </span>
      ))}
    </span>
  );
}

/** The office's day at a glance: every booker's orders, what they come to and what was sold. */
export function OfficeDayFigures({
  summary,
  day,
  today,
  currency,
}: {
  summary: UseQueryResult<BookingDaySummary>;
  day: string;
  today: string;
  currency: string;
}) {
  const figures = summary.data;
  const products = figures ? new Set(figures.products.map((product) => product.productName)).size : 0;

  return (
    <KpiBand
      label="Booked order totals"
      scope={[dayName(day, today)]}
      isPending={!figures && summary.isPending && summary.fetchStatus !== 'paused'}
      isError={!figures && (summary.isError || summary.fetchStatus === 'paused')}
      onRetry={() => void summary.refetch()}
      className="mb-4"
    >
      <KpiCard
        icon={ClipboardList}
        label="Orders"
        value={figures?.orders}
        detail={figures ? ordersDetail(figures) : undefined}
      />
      <KpiCard
        icon={Banknote}
        label="Order value"
        value={figures ? <MoneyText value={figures.total} currency={currency} /> : undefined}
        detail={figures ? `${formatMoney(figures.leftToPay, currency)} left to pay` : undefined}
      />
      <KpiCard
        icon={HandCoins}
        tint="emerald"
        label="Cash received"
        value={figures ? <MoneyText value={figures.cashReceived} currency={currency} /> : undefined}
        detail={figures ? 'taken by the bookers' : undefined}
      />
      <KpiCard
        icon={Package}
        label="Units sold"
        value={figures ? <UnitChips units={figures.units} /> : undefined}
        detail={figures ? `${products} ${products === 1 ? 'product' : 'products'}` : undefined}
      />
    </KpiBand>
  );
}
