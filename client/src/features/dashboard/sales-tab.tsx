import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { CalendarRange, ChartColumn, Clock, Coins, FileText, Hourglass, Package, Receipt, Tags } from 'lucide-react';
import { MoneyText } from '@/components/ui/money-text';
import { StatBandSkeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { cn } from '@/lib/cn';
import { countOf, formatMoney, formatPercent } from '@/lib/format';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import {
  dashboardChartsQueryKey,
  dashboardInsightQueryKey,
  fetchDashboardCharts,
  fetchSalesInsight,
} from './dashboard.api';
import type { ChartWindow, SalesInsight } from './dashboard.api';
import { ChartCard, TopProductsList } from './dashboard-parts';
import { BusyHoursHeatmap } from './busy-hours-heatmap';
import { CategoryBars } from './category-bars';
import { SalesOverviewChart } from './sales-overview-chart';
import { TwelveMonthChart } from './twelve-month-chart';

/**
 * The longer sales picture: the period's figures, day by day, the last twelve
 * months, which categories sell and what they leave, when the shop is busiest,
 * and the best sellers. Cancelled sales are left out of all of it.
 */
export function SalesTab({ days }: { days: ChartWindow }) {
  const { can } = useSession();
  const seesCosts = can(PERMISSIONS.COSTS_VIEW);
  const sales = useQuery({
    queryKey: dashboardInsightQueryKey('sales', days),
    queryFn: ({ signal }) => fetchSalesInsight(days, signal),
    placeholderData: keepPreviousData,
  });
  const charts = useQuery({
    queryKey: dashboardChartsQueryKey(days),
    queryFn: ({ signal }) => fetchDashboardCharts(days, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <SalesFigures query={sales} />

      <ChartCard
        title={seesCosts ? 'Revenue & profit' : 'Revenue'}
        description={
          seesCosts
            ? `Last ${days} days: daily sales, and what they left after the cost of the goods.`
            : `Last ${days} days: daily sales.`
        }
        icon={ChartColumn}
        query={charts}
        loadingLabel="Loading sales…"
        // A chart flat on its baseline looks like a rendering failure rather
        // than a fact, so a period with no sales says so instead.
        isEmpty={(data) => data.salesOverview.every((point) => Number(point.total) === 0)}
        empty={{
          title: 'No sales in this period',
          description: `Nothing was invoiced in the last ${days} days. Record a sale and it will appear here.`,
        }}
        className="mb-6"
      >
        {(data) => (
          <SalesOverviewChart
            data={data.salesOverview}
            currency={data.currency}
            days={data.days}
            totals={{ revenue: data.profitSummary.revenue, profit: data.profitSummary.grossProfit }}
          />
        )}
      </ChartCard>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <ChartCard
          title={seesCosts ? 'Sales and profit, last 12 months' : 'Sales, last 12 months'}
          description={
            seesCosts ? 'This month so far in solid navy; the line is gross profit.' : 'This month so far in solid navy.'
          }
          icon={CalendarRange}
          query={sales}
          loadingLabel="Loading the months…"
          isEmpty={(data) => data.months.every((month) => Number(month.sales) === 0)}
          empty={{
            title: 'No sales in the last 12 months',
            description: 'Record a sale and the months will fill in here.',
          }}
        >
          {(data) => <TwelveMonthChart months={data.months} currency={data.currency} />}
        </ChartCard>

        <ChartCard
          title="Sales by category"
          description={seesCosts ? `Last ${days} days, with what each one left.` : `Last ${days} days.`}
          icon={Tags}
          tint="violet"
          query={sales}
          loadingLabel="Loading categories…"
          isEmpty={(data) => data.categories.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and its categories will appear here.',
          }}
          flush
        >
          {(data) => <CategoryBars categories={data.categories} currency={data.currency} />}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
        <ChartCard
          title="Busiest days and hours"
          description={`Sales by the hour they were made, last ${days} days. The stronger the green, the busier.`}
          icon={Clock}
          tint="emerald"
          query={sales}
          loadingLabel="Loading busy hours…"
          isEmpty={(data) => data.hours.cells.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and the busy hours will show here.',
          }}
        >
          {(data) => <BusyHoursHeatmap hours={data.hours} currency={data.currency} days={data.days} />}
        </ChartCard>

        <ChartCard
          title="Top products"
          description={`By sales over the last ${days} days.`}
          icon={Package}
          query={charts}
          loadingLabel="Loading products…"
          isEmpty={(data) => data.topProducts.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and the best sellers will appear here.',
          }}
          flush
        >
          {(data) => <TopProductsList products={data.topProducts} currency={data.currency} />}
        </ChartCard>
      </div>
    </>
  );
}

/** The period's figures: sales, invoices, the average invoice against the period before, and the share on credit. */
function SalesFigures({ query }: { query: UseQueryResult<SalesInsight> }) {
  if (query.isPending) return <StatBandSkeleton titled label="Loading sales figures…" />;
  if (query.isError) {
    return (
      <div className="mb-6">
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const { kpis, currency } = query.data;
  const perDay = Number((kpis.invoices / query.data.days).toFixed(1));

  // Titled by the figures' own period: while a new one loads, the last stays
  // on screen, dimmed, and is never labelled as the one just asked for.
  return (
    <StatGrid
      title={`Last ${query.data.days} days`}
      meta="Cancelled sales left out"
      className={cn('transition-opacity duration-200', query.isPlaceholderData && 'opacity-60')}
    >
      <StatTile
        icon={FileText}
        label="Sales"
        value={<MoneyText value={kpis.sales} currency={currency} />}
        detail={kpis.invoices === 0 ? 'Nothing sold yet' : `Across ${countOf(kpis.invoices, 'invoice')}`}
      />
      <StatTile
        icon={Receipt}
        label="Invoices"
        value={kpis.invoices}
        detail={kpis.invoices === 0 ? 'No invoices in this period' : `${perDay} a day on average`}
      />
      <StatTile
        icon={Coins}
        tint="emerald"
        label="Average invoice"
        value={kpis.averageInvoice === null ? undefined : <MoneyText value={kpis.averageInvoice} currency={currency} />}
        change={
          kpis.averageInvoice === null
            ? undefined
            : { percent: kpis.averageChange, caption: `vs the ${query.data.days} days before` }
        }
        detail={kpis.averageInvoice === null ? 'No sales to average' : undefined}
      />
      <StatTile
        icon={Hourglass}
        tint="amber"
        label="Went on credit"
        value={kpis.creditShare === null ? undefined : formatPercent(kpis.creditShare)}
        meter={{
          percent: kpis.creditShare,
          tint: 'amber',
          caption:
            kpis.creditShare === null
              ? 'No sales in this period'
              : `${formatMoney(kpis.creditAmount, currency)} of sales left on credit`,
        }}
      />
    </StatGrid>
  );
}
