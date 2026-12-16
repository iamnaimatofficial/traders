import type { UseQueryResult } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { SummaryRow } from '@/components/ui/layout';
import { cn } from '@/lib/cn';
import { fromIsoDate } from '@/lib/date-ranges';
import { formatDate, formatMoney, formatQuantity } from '@/lib/format';
import type { BookingDaySummary } from './bookings.api';
import { ALL_DAYS, dayBefore } from './day-range';
import type { Day } from './day-range';

function Chip({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 items-center rounded-full border px-3 text-body-sm transition',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        pressed
          ? 'border-transparent bg-brand text-brand-ink'
          : 'border-line bg-surface text-ink-muted hover:border-ink-subtle hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

/** Which day of orders is showing: today, yesterday, any day, or all of them. */
export function DayBar({ day, today, onChange }: { day: Day; today: string; onChange: (day: Day) => void }) {
  const yesterday = dayBefore(today);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chip label="Today" pressed={day === today} onClick={() => onChange(today)} />
      <Chip label="Yesterday" pressed={day === yesterday} onClick={() => onChange(yesterday)} />
      <Chip label="All days" pressed={day === ALL_DAYS} onClick={() => onChange(ALL_DAYS)} />
      <DatePicker
        aria-label="Pick a day"
        // A floor on its width: beside the three chips a phone would squeeze the date
        // to "16-1…", so it takes a line of its own instead.
        wrapperClassName="min-w-[10.5rem] flex-1 sm:w-44 sm:flex-none"
        className="h-9"
        max={today}
        value={day === ALL_DAYS ? '' : day}
        onChange={(next) => {
          // Cleared: nothing to show a day for, so the choice stands as it was.
          if (next) onChange(next);
        }}
      />
    </div>
  );
}

export function Figure({ label, value, tone }: { label: string; value: string; tone?: 'success' }) {
  return (
    <span className="grid min-w-0 grid-cols-1 gap-0.5">
      <span className="text-caption text-ink-muted">{label}</span>
      <span className={cn('tabular truncate text-body-sm font-semibold', tone === 'success' ? 'text-success' : 'text-ink')}>
        {value}
      </span>
    </span>
  );
}

/** What was sold, one kind of unit to a line: bags and cartons are counted apart, never into one number. */
function UnitsFigure({ units }: { units: BookingDaySummary['units'] }) {
  return (
    <span className="grid min-w-0 grid-cols-1 gap-0.5">
      <span className="text-caption text-ink-muted">Units</span>
      {units.length === 0 ? (
        <span className="tabular text-body-sm font-semibold text-ink">0</span>
      ) : (
        units.map((unit) => (
          <span key={unit.unitName} className="tabular truncate text-body-sm font-semibold text-ink">
            {formatQuantity(unit.quantity)} {unit.unitName}
          </span>
        ))
      )}
    </span>
  );
}

/**
 * The few figures a booker wants at the end of a day: how many orders, the cash
 * they took, the units they sold and what it all comes to. The full breakdown
 * is behind Generate summary.
 */
export function DayFigures({
  summary,
  currency,
  onGenerate,
}: {
  summary: UseQueryResult<BookingDaySummary>;
  currency: string;
  onGenerate: () => void;
}) {
  const figures = summary.data;

  if (!figures) {
    if (summary.isPending && summary.fetchStatus !== 'paused') {
      return <p className="text-body-sm text-ink-muted">Loading the figures for the day…</p>;
    }
    return (
      <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
        <p className="text-body-sm text-ink-muted">
          Cannot show the figures for this day. Connect to the internet and try again.
        </p>
        <Button size="sm" variant="secondary" onClick={() => void summary.refetch()}>
          Try again
        </Button>
      </Card>
    );
  }

  const anything = figures.orders + figures.notCounted > 0;
  return (
    <Card className="grid grid-cols-1 gap-3 p-3">
      <div role="group" aria-label="Figures for the day" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Orders" value={`${figures.orders}`} />
        <Figure label="Cash received" value={formatMoney(figures.cashReceived, currency)} tone="success" />
        <UnitsFigure units={figures.units} />
        <Figure label="Total" value={formatMoney(figures.total, currency)} />
      </div>
      {anything && (
        <Button size="sm" variant="secondary" onClick={onGenerate}>
          <FileText aria-hidden className="h-4 w-4" />
          Generate summary
        </Button>
      )}
    </Card>
  );
}

const orders = (count: number) => `${count} ${count === 1 ? 'order' : 'orders'}`;

/** The whole day, laid out: the money, who it was with and what was sold. */
export function DaySummaryDialog({
  summary,
  today,
  currency,
  savedOnPhone,
  onClose,
}: {
  summary: BookingDaySummary;
  today: string;
  currency: string;
  /** Orders taken today that have not reached the office yet, so are in no figure. */
  savedOnPhone: number;
  onClose: () => void;
}) {
  const title =
    summary.date === today ? 'Today’s summary' : `Summary for ${formatDate(fromIsoDate(summary.date) ?? summary.date)}`;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description="Everything you took on the day, added up."
      size="md"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-4 p-4">
        <div className="grid grid-cols-1 gap-1">
          <p className="text-h3">{orders(summary.orders)}</p>
          <p className="text-body-sm text-ink-muted">
            {summary.waiting} waiting · {summary.confirmed} confirmed
          </p>
        </div>

        <div className="grid grid-cols-1 gap-1.5 rounded-lg bg-surface-sunken p-3 text-body-sm">
          <SummaryRow label="Total" value={formatMoney(summary.total, currency)} strong />
          <SummaryRow label="Cash received" value={formatMoney(summary.cashReceived, currency)} />
          <SummaryRow label="Left to pay" value={formatMoney(summary.leftToPay, currency)} />
        </div>

        {summary.units.length > 0 && (
          <section className="grid grid-cols-1 gap-2">
            <h3 id="day-units" className="text-body-sm font-semibold text-ink">
              Units sold
            </h3>
            <ul aria-labelledby="day-units" className="grid grid-cols-1 divide-y divide-line">
              {summary.units.map((unit) => (
                <li key={unit.unitName} className="flex items-start justify-between gap-3 py-2 text-body-sm">
                  <span className="min-w-0 truncate text-ink">{unit.unitName}</span>
                  <span className="tabular shrink-0 font-semibold">{formatQuantity(unit.quantity)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {summary.customers.length > 0 && (
          <section className="grid grid-cols-1 gap-2">
            <h3 id="day-by-customer" className="text-body-sm font-semibold text-ink">
              By customer
            </h3>
            <ul aria-labelledby="day-by-customer" className="grid grid-cols-1 divide-y divide-line">
              {summary.customers.map((customer) => (
                <li key={customer.name} className="flex items-start justify-between gap-3 py-2 text-body-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{customer.name}</span>
                    <span className="text-caption text-ink-muted">
                      {orders(customer.orders)}
                      {Number(customer.cashReceived) > 0 && ` · cash ${formatMoney(customer.cashReceived, currency)}`}
                    </span>
                  </span>
                  <span className="tabular shrink-0 font-semibold">{formatMoney(customer.total, currency)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {summary.products.length > 0 && (
          <section className="grid grid-cols-1 gap-2">
            <h3 id="day-by-product" className="text-body-sm font-semibold text-ink">
              By product
            </h3>
            <ul aria-labelledby="day-by-product" className="grid grid-cols-1 divide-y divide-line">
              {summary.products.map((product) => (
                <li
                  key={`${product.productName}:${product.unitName}`}
                  className="flex items-start justify-between gap-3 py-2 text-body-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{product.productName}</span>
                    <span className="tabular text-caption text-ink-muted">
                      {formatQuantity(product.quantity)} {product.unitName}
                    </span>
                  </span>
                  <span className="tabular shrink-0">{formatMoney(product.amount, currency)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {summary.notCounted > 0 && (
          <p className="text-caption text-ink-muted">
            {summary.notCounted === 1
              ? '1 order was turned down or ran out and is not counted.'
              : `${summary.notCounted} orders were turned down or ran out and are not counted.`}
          </p>
        )}
        {savedOnPhone > 0 && (
          <p className="text-caption text-ink-muted">
            {savedOnPhone === 1
              ? '1 order is still saved on this phone and is not counted yet.'
              : `${savedOnPhone} orders are still saved on this phone and are not counted yet.`}
          </p>
        )}
      </div>
    </Dialog>
  );
}
