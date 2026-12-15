import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { CircleX, Coins, Hourglass, PackageCheck, Snail, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { MoneyText } from '@/components/ui/money-text';
import { StatBandSkeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { cn } from '@/lib/cn';
import { countOf, formatDate, formatMoney, formatQuantity } from '@/lib/format';
import { dashboardInsightQueryKey, dashboardSummaryQuery, fetchStockInsight } from './dashboard.api';
import type { ChartWindow, DashboardSummary, StockInsight } from './dashboard.api';
import { Amount, ChartCard, PanelLink, PanelRow, StockStatusBadge } from './dashboard-parts';

type DaysLeftItem = StockInsight['daysLeft'][number];
type SlowItem = StockInsight['slowMoving']['items'][number];

/** Past this, stock is plenty and the exact count stops mattering. */
const PLENTY = 30;

/**
 * What the stock is worth and how long it will last: its value at cost, how
 * many days the best sellers have left at their recent pace, the stock that has
 * stopped selling and the money tied up in it, and what is running low.
 */
export function StockTab({ days }: { days: ChartWindow }) {
  const stock = useQuery({
    queryKey: dashboardInsightQueryKey('stock', days),
    queryFn: ({ signal }) => fetchStockInsight(days, signal),
    placeholderData: keepPreviousData,
  });
  // The low stock list and the shop's own date, already read for the page.
  const summary = useQuery(dashboardSummaryQuery);

  return (
    <>
      <StockFigures query={stock} />

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:items-start xl:grid-cols-3">
        <ChartCard
          title="Days of stock left"
          description={`Best sellers, at the pace they sold in the last ${days} days.`}
          icon={Hourglass}
          tint="rose"
          query={stock}
          loadingLabel="Loading best sellers…"
          isEmpty={(data) => data.daysLeft.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Once products sell, how long their stock will last shows here.',
          }}
          flush
        >
          {(data) => <DaysLeftList items={data.daysLeft} />}
        </ChartCard>

        <ChartCard
          title="Slow-moving stock"
          description="In stock, with no sale in the last 60 days."
          icon={Snail}
          tint="amber"
          query={stock}
          loadingLabel="Loading slow movers…"
          isEmpty={(data) => data.slowMoving.items.length === 0}
          empty={{
            title: 'Nothing is sitting on the shelf',
            description: 'Every product in stock has sold in the last 60 days.',
          }}
          flush
        >
          {(data) => <SlowMovers slow={data.slowMoving} currency={data.currency} summary={summary.data} />}
        </ChartCard>

        <ChartCard
          title="Running low"
          description="Below their minimum, emptiest first."
          icon={TriangleAlert}
          tint="amber"
          actions={<PanelLink to="/stock">Stock</PanelLink>}
          query={summary}
          loadingLabel="Loading low stock…"
          isEmpty={(data) => data.lowStockProducts.length === 0}
          empty={{ title: 'Everything is stocked', description: 'No product is below its low-stock threshold.' }}
          className="md:col-span-2 xl:col-span-1"
          flush
        >
          {(data) => <LowStockRows products={data.lowStockProducts} />}
        </ChartCard>
      </div>
    </>
  );
}

function StockFigures({ query }: { query: UseQueryResult<StockInsight> }) {
  if (query.isPending) return <StatBandSkeleton titled label="Loading stock figures…" />;
  if (query.isError) {
    return (
      <div className="mb-6">
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const data = query.data;
  return (
    <StatGrid title="Stock now" className={cn('transition-opacity duration-200', query.isPlaceholderData && 'opacity-60')}>
      {data.valueAtCost !== undefined && (
        <StatTile
          icon={Coins}
          tint="emerald"
          label="Stock value at cost"
          value={<MoneyText value={data.valueAtCost} currency={data.currency} />}
          detail="What the shelves cost to fill"
        />
      )}
      <StatTile
        icon={PackageCheck}
        label="Well stocked"
        value={data.inStock}
        detail={`of ${countOf(data.activeProducts, 'active product')}`}
      />
      <StatTile icon={TriangleAlert} tint="amber" label="Low stock" value={data.lowStock} detail="Below their minimum" />
      <StatTile
        icon={CircleX}
        tint="rose"
        label="Out of stock"
        value={data.outOfStock}
        tone={data.outOfStock > 0 ? 'danger' : 'default'}
        detail="Nothing left to sell"
      />
    </StatGrid>
  );
}

/** How long a best seller's stock will last, as a tag coloured by urgency. */
function daysLeftTag(daysLeft: number | null): { tone: 'danger' | 'warning' | 'success' | 'neutral'; label: string } {
  if (daysLeft === null) return { tone: 'neutral', label: 'No recent pace' };
  if (daysLeft === 0) return { tone: 'danger', label: 'None left' };
  if (daysLeft > PLENTY) return { tone: 'success', label: `${PLENTY}+ days left` };
  return {
    tone: daysLeft < 7 ? 'danger' : daysLeft < 14 ? 'warning' : 'success',
    label: `${countOf(daysLeft, 'day')} left`,
  };
}

const BAR_FILLS = {
  danger: 'bg-danger-solid',
  warning: 'bg-warning-solid',
  success: 'bg-success-solid',
  neutral: 'bg-line-strong',
} as const;

/** How fast something sells, in the unit a person would say it: "about 14 a day", "about 3 a week". */
function pace(perDay: string): string {
  const daily = Number(perDay);
  if (daily >= 1) return `about ${daily.toFixed(0)} a day`;
  const weekly = daily * 7;
  return weekly >= 1 ? `about ${weekly.toFixed(0)} a week` : 'less than 1 a week';
}

function DaysLeftList({ items }: { items: DaysLeftItem[] }) {
  // The server lists them by how much sold; the list reads by how soon each runs out.
  const sorted = [...items].sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));

  return (
    <ol aria-label="Best sellers, soonest to run out first">
      {sorted.map((item) => {
        const tag = daysLeftTag(item.daysLeft);
        const filled = item.daysLeft === null ? 0 : Math.min(item.daysLeft, PLENTY) / PLENTY;
        return (
          <li key={item.productId} className="border-t border-line-subtle px-5 py-3 first:border-t-0">
            <span className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-body-sm font-semibold text-ink">{item.name}</span>
              <Badge tone={tag.tone}>{tag.label}</Badge>
            </span>
            <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-line-subtle">
              <span
                className={cn('block h-full rounded-full', BAR_FILLS[tag.tone])}
                style={{ width: `${Math.max(2, filled * 100)}%` }}
              />
            </span>
            <span className="mt-1.5 block text-caption text-ink-muted">
              {formatQuantity(item.currentStock)} {item.unit} left, sells {pace(item.perDay)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Whole days from the local day an instant fell on to today, in the shop's own time zone. */
function daysSince(instant: string, todayKey: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
    new Date(instant),
  );
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((piece) => piece.type === type)?.value);
  const then = Date.UTC(part('year'), part('month') - 1, part('day'));
  const today = Date.UTC(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1, Number(todayKey.slice(8, 10)));
  return (today - then) / 86_400_000;
}

function lastSold(item: SlowItem, summary: DashboardSummary | undefined): string {
  if (item.lastSoldAt === null) return 'never sold';
  // Counted on the shop's calendar; before the shop's date is known, the date itself.
  if (!summary) return `last sold ${formatDate(item.lastSoldAt)}`;
  return `last sold ${countOf(daysSince(item.lastSoldAt, summary.today, summary.timezone), 'day')} ago`;
}

function SlowMovers({
  slow,
  currency,
  summary,
}: {
  slow: StockInsight['slowMoving'];
  currency: string;
  summary: DashboardSummary | undefined;
}) {
  return (
    <>
      <p className="flex items-baseline justify-between gap-3 border-b border-line-subtle bg-warning-surface/40 px-5 py-3 text-caption text-ink-muted">
        {slow.totalValue !== undefined && (
          <span>
            <span className="text-[0.9375rem] font-bold tracking-tight text-ink tabular">
              {formatMoney(slow.totalValue, currency)}
            </span>{' '}
            tied up at cost
          </span>
        )}
        <span>{countOf(slow.count, 'product')}</span>
      </p>
      <div>
        {slow.items.map((item) => (
          <PanelRow
            key={item.productId}
            label={item.name}
            note={`${formatQuantity(item.currentStock)} ${item.unit}, ${lastSold(item, summary)}`}
            value={item.value === undefined ? null : <Amount value={item.value} currency={currency} />}
          />
        ))}
      </div>
      {slow.count > slow.items.length && (
        <p className="border-t border-line-subtle px-5 py-2.5 text-caption text-ink-muted">
          {slow.totalValue === undefined
            ? `${countOf(slow.items.length, 'product')} shown; ${slow.count - slow.items.length} more sit on the shelf.`
            : `The ${countOf(slow.items.length, 'product')} with the most money in them; ${slow.count - slow.items.length} more sit on the shelf.`}
        </p>
      )}
    </>
  );
}

function LowStockRows({ products }: { products: DashboardSummary['lowStockProducts'] }) {
  return (
    <div>
      {products.map((product) => {
        const out = product.status === 'OUT_OF_STOCK';
        return (
          <PanelRow
            key={product.productId}
            icon={out ? CircleX : TriangleAlert}
            tint={out ? 'rose' : 'amber'}
            label={product.name}
            note={
              out
                ? `None left, minimum ${formatQuantity(product.threshold)}`
                : `${formatQuantity(product.currentStock)} ${product.unit} left, minimum ${formatQuantity(product.threshold)}`
            }
            value={<StockStatusBadge status={product.status} />}
            to="/stock"
          />
        );
      })}
    </div>
  );
}
