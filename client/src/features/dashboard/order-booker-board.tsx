import type { UseQueryResult } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { cn } from '@/lib/cn';
import { countOf, formatMoney, formatShare } from '@/lib/format';
import type { DashboardCharts } from './dashboard.api';
import { ChartCard } from './dashboard-parts';

type Booker = DashboardCharts['orderBookers'][number];

/**
 * Order booker performance, as a ranked leaderboard.
 *
 * Each booker's sales are drawn against the best seller's. Under them, how much
 * of the credit they gave came back, with a tag: emerald from 85%, amber from
 * 65%, rose below. Above 100% is possible and good news: the booker's older
 * credit coming back in the period lifts it past the period's own. A booker who
 * gave no credit gets no tag rather than a meaningless share. Recovery is the
 * money the booker's own sales were owed, whoever recorded it; the server
 * matches each payment to the oldest open credit (`recovery/booker-recovery.ts`).
 */
export function OrderBookerBoard({
  query,
  currency,
  days,
}: {
  query: UseQueryResult<DashboardCharts>;
  currency: string;
  days: number;
}) {
  return (
    <ChartCard
      title="Order booker performance"
      description={`Last ${days} days: what each booker sold, and how much of their credit came back.`}
      icon={Trophy}
      tint="violet"
      actions={
        <ButtonLink to="/reports?report=order-booker-performance" variant="secondary">
          Full report
        </ButtonLink>
      }
      query={query}
      loadingLabel="Loading bookers…"
      isEmpty={(data) => data.orderBookers.length === 0}
      empty={{
        title: 'No sales credited to a booker',
        description:
          'Every sale in this period was a counter sale. Name an order booker on a sale and their figures will appear here.',
      }}
      flush
    >
      {(data) => {
        const leader = Number(data.orderBookers[0]?.sales ?? 0) || 1;
        return (
          <>
            <ol aria-label="Order bookers, best seller first">
              {data.orderBookers.map((booker, index) => (
                <BookerRow key={booker.userId} booker={booker} rank={index + 1} leader={leader} currency={currency} />
              ))}
            </ol>
            <p className="border-t border-line-subtle px-5 py-2.5 text-caption text-ink-muted">
              Sales and recovery follow the booker named on the invoice. A payment clears the oldest credit first and
              counts for that sale’s booker, whoever recorded it.
            </p>
          </>
        );
      }}
    </ChartCard>
  );
}

function BookerRow({ booker, rank, leader, currency }: { booker: Booker; rank: number; leader: number; currency: string }) {
  const credit = Number(booker.credit);
  const recovered = Number(booker.recovered);
  // Multiplied before dividing, so a booker exactly on a band's edge (17,000 of
  // 20,000) lands on 85 rather than a float's 84.99….
  const share = credit > 0 ? (recovered * 100) / credit : null;
  const tone = share === null ? null : share >= 85 ? 'success' : share >= 65 ? 'warning' : 'danger';
  const tag =
    share === null
      ? null
      : share > 100
        ? `${formatShare(booker.recovered, booker.credit)}, older credit too`
        : `${formatShare(booker.recovered, booker.credit)} recovered`;

  return (
    <li className="border-t border-line-subtle px-5 py-3.5 first:border-t-0">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.6875rem] font-extrabold',
            rank === 1
              ? 'bg-warning-surface text-warning ring-1 ring-inset ring-warning-solid'
              : 'border border-line bg-surface-sunken text-ink-muted',
          )}
        >
          <span className="sr-only">Rank </span>
          {rank}
        </span>
        <InitialsAvatar name={booker.name} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body-sm font-semibold text-ink">{booker.name}</span>
          <span className="block text-caption text-ink-muted">{countOf(booker.invoices, 'invoice')}</span>
        </span>
        <span className="shrink-0 text-[0.9375rem] font-bold tracking-tight text-ink tabular">
          {formatMoney(booker.sales, currency)}
        </span>
      </div>
      <div className="ml-9 mt-2 grid gap-1.5">
        <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-line-subtle">
          <span
            className="block h-full rounded-full bg-gradient-to-r from-chart-bar-strong/70 to-chart-bar-strong"
            style={{ width: `${Math.max(2, (Number(booker.sales) / leader) * 100)}%` }}
          />
        </span>
        <span className="flex flex-wrap items-center justify-between gap-2 text-caption text-ink-muted">
          <span>
            {credit > 0
              ? `Recovered ${formatMoney(booker.recovered, currency)} of the ${formatMoney(booker.credit, currency)} put on credit`
              : recovered > 0
                ? `Nothing put on credit; recovered ${formatMoney(booker.recovered, currency)} of older credit`
                : 'Nothing put on credit'}
          </span>
          {tone && tag && <Badge tone={tone}>{tag}</Badge>}
        </span>
      </div>
    </li>
  );
}
