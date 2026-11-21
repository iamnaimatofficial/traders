import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CardSkeleton, StatBandSkeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { dashboardChartsQueryKey, dashboardSummaryQuery, fetchDashboardCharts } from './dashboard.api';
import type { ChartWindow } from './dashboard.api';
import { reportPath } from './dashboard-links';
import { MonthStrip, RecentInvoicesPanel } from './dashboard-parts';
import { ExpensesRing } from './expenses-ring';
import { MoneyPositionCard } from './money-position-card';
import { MoneyReceivedPanel } from './money-received-panel';
import { OrderBookerBoard } from './order-booker-board';
import { StockHealthPanel } from './stock-health-panel';
import { TodayPanel } from './today-panel';
import { TopCustomersPanel } from './top-customers-panel';

/**
 * The morning check: today and the month, then the period's money received and
 * who sold it, top customers, expenses and stock health, then where the money
 * stands and the latest invoices.
 *
 * Today, This month, stock health and the money position come from the summary;
 * the period panels from the charts. The two load side by side and fail apart:
 * a chart that fails leaves today's figures standing, and changing the period
 * refetches the charts alone, keeping the last period on screen until the new
 * one arrives.
 */
export function OverviewTab({ days }: { days: ChartWindow }) {
  const summary = useQuery(dashboardSummaryQuery);
  const charts = useQuery({
    queryKey: dashboardChartsQueryKey(days),
    queryFn: ({ signal }) => fetchDashboardCharts(days, signal),
    placeholderData: keepPreviousData,
  });

  // A skeleton rather than a centred spinner: this is the landing view, and
  // collapsing it to one line only to expand again is the most jarring load in
  // the app. The placeholders carry no labels, so no label shows before its figure.
  if (summary.isPending) {
    return (
      <>
        <div aria-hidden className="mb-6 h-60 animate-pulse rounded-hero bg-sidebar-surface" />
        <StatBandSkeleton titled label="Loading your dashboard…" />
        <div className="mb-6">
          <CardSkeleton bodyLines={6} />
        </div>
      </>
    );
  }
  if (summary.isError) {
    return <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />;
  }

  const data = summary.data;
  const { currency, today } = data;
  const monthStart = `${today.slice(0, 8)}01`;

  return (
    <>
      <TodayPanel
        data={data}
        links={{
          sales: reportPath('sales-daily', today, today),
          profit: reportPath('profit-summary', today, today),
        }}
      />
      <MonthStrip data={data} monthStart={monthStart} />

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] xl:items-start">
        <MoneyReceivedPanel query={charts} currency={currency} days={days} />
        <OrderBookerBoard query={charts} currency={currency} days={days} />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2 md:items-start xl:grid-cols-3">
        <TopCustomersPanel query={charts} currency={currency} days={days} />
        <ExpensesRing query={charts} currency={currency} days={days} />
        <StockHealthPanel summary={data} days={days} className="md:col-span-2 xl:col-span-1" />
      </div>

      {/* Invoices take the wider column: a row carries a name, a number, a date,
          a payment tag and an amount, where a position row carries two figures. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:items-start">
        <MoneyPositionCard summary={data} days={days} />
        <RecentInvoicesPanel invoices={data.recentInvoices} currency={currency} />
      </div>
    </>
  );
}
