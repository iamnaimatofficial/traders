import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import {
  Boxes,
  ChevronRight,
  CircleDollarSign,
  CircleX,
  FileText,
  Plus,
  Receipt,
  TrendingUp,
  TriangleAlert,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { MoneyText } from '@/components/ui/money-text';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import type { FigureTint } from '@/components/ui/stat-tile';
import { CardSkeleton, StatBandSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import {
  countOf,
  formatDate,
  formatDayRange,
  formatLongDateKey,
  formatMoney,
  formatPercent,
  formatQuantity,
} from '@/lib/format';
import type { ReportKey } from '@/features/reports/reports.api';
import { paymentTag } from '@/features/invoices/payment-tag';
import {
  CHART_WINDOWS,
  dashboardChartsQueryKey,
  dashboardSummaryQueryKey,
  fetchDashboardCharts,
  fetchDashboardSummary,
} from './dashboard.api';
import type { ChartWindow, DashboardCharts, DashboardSummary } from './dashboard.api';
import { SalesOverviewChart } from './sales-overview-chart';
import { CashCollectedChart } from './cash-collected-chart';
import { TopCustomersChart } from './top-customers-chart';
import { OrderBookersChart } from './order-bookers-chart';
import { PaymentMethodsChart } from './payment-methods-chart';
import { ReceivablesAgeingChart } from './receivables-ageing-chart';
import { ExpensesByCategoryChart } from './expenses-by-category-chart';
import { StockHealthChart } from './stock-health-chart';
import { TodayPanel } from './today-panel';

/**
 * The dashboard.
 *
 * Every number on this page is computed by the server from persisted rows and
 * rendered here unchanged — nothing is summed, estimated or reconstructed in the
 * browser. Amounts arrive as decimal strings and are only formatted.
 *
 * It opens on the questions an owner asks, in order: how is today going (the
 * navy Today panel), how is the month going (sales, margins, net profit), and
 * what is owed and running short (Balances). Each figure links to the screen or
 * report behind it, for the same days. The charts below share one period
 * control.
 *
 * Summary and charts are separate queries so changing the chart window refetches
 * the charts alone, leaving the headline figures steady rather than flashing.
 */
export function DashboardPage() {
  const [days, setDays] = useState<ChartWindow>(30);

  const summary = useQuery({
    queryKey: dashboardSummaryQueryKey,
    queryFn: ({ signal }) => fetchDashboardSummary(signal),
  });

  const charts = useQuery({
    queryKey: dashboardChartsQueryKey(days),
    queryFn: ({ signal }) => fetchDashboardCharts(days, signal),
    placeholderData: keepPreviousData,
  });

  // A skeleton rather than a centred spinner: the dashboard is the landing
  // route, and collapsing it to a single line only to expand again a moment
  // later is the most jarring load in the app. The placeholders carry no
  // labels, so a label can never appear a commit before its figure.
  if (summary.isPending) {
    return (
      <>
        <PageHeading title="Dashboard" />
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
  const monthStart = `${data.today.slice(0, 8)}01`;

  return (
    <>
      <PageHeading
        title="Dashboard"
        description={`${formatLongDateKey(data.today)}, ${data.timezone.replaceAll('_', ' ')}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {/* No role gate: all three destinations are open to Staff. The
                actions *inside* them — paying a supplier, recording a movement
                by hand — are gated on the server and on those screens. */}
            <ButtonLink to="/payments">
              <Wallet aria-hidden className="h-4 w-4 text-ink-muted" />
              Payments
            </ButtonLink>
            <ButtonLink to="/stock">
              <Boxes aria-hidden className="h-4 w-4 text-ink-muted" />
              Stock
            </ButtonLink>
            <ButtonLink to="/sales-invoices/new" variant="primary">
              <Plus aria-hidden className="h-4 w-4" />
              New sale
            </ButtonLink>
          </div>
        }
      />

      <TodayPanel
        data={data}
        links={{
          sales: reportPath('sales-daily', data.today, data.today),
          profit: reportPath('profit-summary', data.today, data.today),
        }}
      />
      <MonthStrip data={data} monthStart={monthStart} />

      {/* One period control, above everything it scopes. Today, the month and
          the balances do not move with it: they are today, this month and now. */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-4">
        <div>
          <h2 className="text-h3 font-semibold text-ink">Trends</h2>
          <p className="text-caption text-ink-muted">
            The charts cover the last {days} days. Cancelled sales are excluded throughout.
          </p>
        </div>
        {/* One segmented control with a shared edge, rather than three separate
            outlines competing for attention. */}
        <div className="flex -space-x-px" role="group" aria-label="Chart period">
          {CHART_WINDOWS.map((window, index) => (
            <Button
              key={window}
              size="sm"
              variant={days === window ? 'primary' : 'secondary'}
              onClick={() => setDays(window)}
              aria-pressed={days === window}
              className={cn(
                'relative',
                days === window && 'z-sticky',
                index > 0 && 'rounded-l-none',
                index < CHART_WINDOWS.length - 1 && 'rounded-r-none',
              )}
            >
              {window} days
            </Button>
          ))}
        </div>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <ChartCard
          title="Revenue & profit"
          description="Daily sales and what they left after the cost of the goods."
          charts={charts}
          loadingLabel="Loading sales…"
          // Every day in the window a real zero: a chart flat on its baseline
          // looks like a rendering failure rather than a fact, so it is stated.
          isEmpty={(chartData) => chartData.salesOverview.every((point) => Number(point.total) === 0)}
          empty={{
            title: 'No sales in this period',
            description: `Nothing was invoiced in the last ${days} days. Record a sale and it will appear here.`,
          }}
        >
          {(chartData) => (
            <SalesOverviewChart
              data={chartData.salesOverview}
              currency={data.currency}
              days={chartData.days}
              totals={{ revenue: chartData.profitSummary.revenue, profit: chartData.profitSummary.grossProfit }}
            />
          )}
        </ChartCard>

        <BalancesPanel data={data} />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
        <RecentInvoicesPanel invoices={data.recentInvoices} currency={data.currency} />

        <ChartCard
          title="Top products"
          description={`By sales over the last ${days} days.`}
          charts={charts}
          loadingLabel="Loading products…"
          isEmpty={(chartData) => chartData.topProducts.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and the best sellers will appear here.',
          }}
          flush
        >
          {(chartData) => <TopProductsList products={chartData.topProducts} currency={data.currency} />}
        </ChartCard>
      </div>

      {/* Money in, and how old the money still out is. The two belong side by
          side: one is what came back, the other is what has not. */}
      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <ChartCard
          title="Money received"
          description="What customers actually paid, day by day, counter takings and recoveries together."
          charts={charts}
          loadingLabel="Loading receipts…"
          isEmpty={(chartData) => chartData.cashCollected.every((point) => Number(point.amount) === 0)}
          empty={{
            title: 'Nothing received in this period',
            description: `No customer payment was recorded in the last ${days} days.`,
          }}
        >
          {(chartData) => <CashCollectedChart data={chartData.cashCollected} currency={data.currency} days={days} />}
        </ChartCard>

        <ChartCard
          title="Outstanding by age"
          description="What is owed, grouped by how long since that customer last paid anything. A snapshot of now, not of the period."
          charts={charts}
          loadingLabel="Loading balances…"
          isEmpty={(chartData) => chartData.receivablesAgeing.every((band) => Number(band.total) === 0)}
          empty={{ title: 'Nothing outstanding', description: 'No active customer is carrying a balance.' }}
        >
          {(chartData) => <ReceivablesAgeingChart data={chartData.receivablesAgeing} currency={data.currency} />}
        </ChartCard>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <ChartCard
          title="Expenses by category"
          description={`By amount over the last ${days} days.`}
          charts={charts}
          loadingLabel="Loading expenses…"
          isEmpty={(chartData) => chartData.profitSummary.byCategory.length === 0}
          empty={{
            title: 'No expenses in this period',
            description: 'Record an expense and where it went will appear here.',
          }}
        >
          {(chartData) => (
            <ExpensesByCategoryChart data={chartData.profitSummary.byCategory} currency={data.currency} days={days} />
          )}
        </ChartCard>

        <ChartCard
          title="Top customers"
          description={`By invoice value over the last ${days} days.`}
          charts={charts}
          loadingLabel="Loading customers…"
          isEmpty={(chartData) => chartData.topCustomers.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and your biggest customers will appear here.',
          }}
        >
          {(chartData) => <TopCustomersChart data={chartData.topCustomers} currency={data.currency} days={days} />}
        </ChartCard>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <ChartCard
          title="How money arrived"
          description={`Receipts by method over the last ${days} days.`}
          charts={charts}
          loadingLabel="Loading receipts…"
          isEmpty={(chartData) => chartData.paymentMethods.length === 0}
          empty={{
            title: 'Nothing received in this period',
            description: 'Record a payment and the methods used will appear here.',
          }}
        >
          {(chartData) => <PaymentMethodsChart data={chartData.paymentMethods} currency={data.currency} days={days} />}
        </ChartCard>

        <Card>
          <CardHeader title="Stock health" description="Every active product, by status." />
          <CardBody>
            <StockHealthChart data={data.stock} />
          </CardBody>
        </Card>
      </div>

      <ChartCard
        title="Order booker performance"
        description={`Who sold the most over the last ${days} days, and what they brought back. Sales follow the booker named on the invoice; recovery follows whoever recorded the receipt.`}
        actions={
          <ButtonLink to="/reports?report=order-booker-performance" variant="secondary">
            Full report
          </ButtonLink>
        }
        charts={charts}
        loadingLabel="Loading bookers…"
        isEmpty={(chartData) => chartData.orderBookers.length === 0}
        empty={{
          title: 'No sales credited to a booker',
          description:
            'Every sale in this period was a counter sale. Name an order booker on a sale and their figures will appear here.',
        }}
      >
        {(chartData) => <OrderBookersChart data={chartData.orderBookers} currency={data.currency} days={days} />}
      </ChartCard>
    </>
  );
}

/** A loss is the one state a profit figure can be in other than a profit. */
function profitTone(amount: string): 'danger' | 'success' {
  return Number(amount) < 0 ? 'danger' : 'success';
}

/**
 * A report opened on the same days a dashboard figure covers, so following a
 * figure lands on the statement that produced it rather than on a default range.
 */
function reportPath(report: ReportKey, from: string, to: string): string {
  return `/reports?${new URLSearchParams({ report, from, to }).toString()}`;
}

/** The month so far, laid out as a profit and loss statement reads. */
function MonthStrip({ data, monthStart }: { data: DashboardSummary; monthStart: string }) {
  const { currency, today, sales, profit, comparison } = data;
  const month = profit.month;
  const pnl = reportPath('profit-summary', monthStart, today);

  return (
    <StatGrid
      title="This month"
      meta={formatDayRange(monthStart, today)}
      action={
        <Link
          to={pnl}
          className="inline-flex items-center gap-0.5 rounded-sm text-body-sm font-semibold text-accent hover:underline"
        >
          Profit and loss report
          <ChevronRight aria-hidden className="h-4 w-4" />
        </Link>
      }
    >
      <StatTile
        icon={FileText}
        label="Sales"
        value={<MoneyText value={sales.monthTotal} currency={currency} />}
        change={{
          percent: comparison.month.salesChange,
          caption: `vs ${formatDayRange(comparison.month.from, comparison.month.to)}`,
        }}
        detail={countOf(sales.monthCount, 'invoice')}
        to={reportPath('sales-daily', monthStart, today)}
      />
      <StatTile
        icon={TrendingUp}
        tint="emerald"
        label="Gross profit"
        value={<MoneyText value={month.grossProfit} currency={currency} />}
        tone={Number(month.grossProfit) < 0 ? 'danger' : 'default'}
        meter={{
          percent: month.grossMargin,
          tint: 'emerald',
          caption:
            month.grossMargin === null
              ? `Goods cost ${formatMoney(month.costOfGoodsSold, currency)}`
              : `${formatPercent(month.grossMargin)} margin, goods cost ${formatMoney(month.costOfGoodsSold, currency)}`,
        }}
        to={pnl}
      />
      <StatTile
        icon={Receipt}
        tint="amber"
        label="Expenses"
        value={<MoneyText value={month.expenses} currency={currency} />}
        meter={{
          percent: month.expenseShare,
          tint: 'amber',
          caption:
            month.expenseShare === null
              ? `${month.expenseCount} recorded`
              : `${formatPercent(month.expenseShare)} of sales, ${month.expenseCount} recorded`,
        }}
        to="/expenses"
      />
      <StatTile
        icon={CircleDollarSign}
        tint={Number(month.netProfit) < 0 ? 'rose' : 'emerald'}
        label="Net profit"
        value={<MoneyText value={month.netProfit} currency={currency} />}
        tone={profitTone(month.netProfit)}
        meter={{
          percent: month.netMargin,
          tint: 'emerald',
          caption:
            month.netMargin === null
              ? 'Gross profit less expenses'
              : `${formatPercent(month.netMargin)} margin after all costs`,
        }}
        to={pnl}
      />
    </StatGrid>
  );
}

const ROW_TINTS: Record<FigureTint, string> = {
  indigo: 'bg-info-surface text-info',
  emerald: 'bg-success-surface text-success',
  amber: 'bg-warning-surface text-warning',
  rose: 'bg-danger-surface text-danger',
};

/**
 * One line of a panel list: an icon or avatar, a label over a note, and a value
 * at the right. When it leads somewhere, its label is a link stretched over the
 * whole row. `data-slot="row"` names the row for the tests that read one.
 */
function PanelRow({
  icon: Icon,
  tint = 'indigo',
  avatar,
  label,
  note,
  value,
  to,
}: {
  icon?: LucideIcon;
  tint?: FigureTint;
  avatar?: ReactNode;
  label: string;
  note: ReactNode;
  value: ReactNode;
  to?: string;
}) {
  return (
    <div
      data-slot="row"
      className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-line-subtle px-5 py-3 transition-colors first:border-t-0 hover:bg-surface-sunken"
    >
      {avatar ??
        (Icon && (
          <span aria-hidden className={cn('grid h-9 w-9 place-items-center rounded-control', ROW_TINTS[tint])}>
            <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.9} />
          </span>
        ))}
      <span className="min-w-0">
        <span className="block truncate text-body-sm font-semibold text-ink">
          {to ? (
            <Link to={to} className="focus-inset rounded-sm after:absolute after:inset-0">
              {label}
            </Link>
          ) : (
            label
          )}
        </span>
        <span className="block truncate text-caption text-ink-muted">{note}</span>
      </span>
      <span className="flex items-center gap-2 text-right">{value}</span>
    </div>
  );
}

/** Positions rather than flows: what is owed each way, and what is running short. */
function BalancesPanel({ data }: { data: DashboardSummary }) {
  const headingId = useId();
  const { currency, receivables, payables, lowStockProducts } = data;

  return (
    <Card role="region" aria-labelledby={headingId} className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line-subtle px-5 py-3.5">
        <h2 id={headingId} className="text-[0.9375rem] font-bold tracking-tight">
          Balances
        </h2>
        <PanelLink to="/payments">Payments</PanelLink>
      </div>
      <PanelRow
        icon={Users}
        label="Customers owe"
        note={
          receivables.over90 > 0
            ? `${countOf(receivables.parties, 'customer')}, ${receivables.over90} over 90 days`
            : countOf(receivables.parties, 'customer')
        }
        value={<Amount value={receivables.total} currency={currency} />}
        to="/payments"
      />
      <PanelRow
        icon={Truck}
        label="Owed to suppliers"
        note={countOf(payables.parties, 'supplier')}
        value={<Amount value={payables.total} currency={currency} />}
        to="/payments"
      />

      <div className="flex items-center justify-between border-t border-line-subtle px-5 pb-1.5 pt-3">
        <h3 className="text-xs font-semibold text-ink-muted">Stock alerts</h3>
        {lowStockProducts.length > 0 && (
          <span className="rounded-full bg-warning-surface px-2 text-xs font-bold text-warning">
            {lowStockProducts.length}
          </span>
        )}
      </div>
      {lowStockProducts.length === 0 ? (
        <div className="px-5 pb-4">
          <EmptyState compact title="Everything is stocked" description="No product is below its low-stock threshold." />
        </div>
      ) : (
        lowStockProducts.map((product) => {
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
              value={<Badge tone={out ? 'danger' : 'warning'}>{out ? 'Out of stock' : 'Low stock'}</Badge>}
              to="/stock"
            />
          );
        })
      )}
    </Card>
  );
}

/** A list amount: the rupees leading, at list size. */
function Amount({ value, currency }: { value: string; currency: string }) {
  return (
    <span className="text-[0.9375rem] font-bold tracking-tight text-ink tabular">
      <MoneyText value={value} currency={currency} />
    </span>
  );
}

type RecentInvoice = DashboardSummary['recentInvoices'][number];

function RecentInvoicesPanel({ invoices, currency }: { invoices: RecentInvoice[]; currency: string }) {
  const headingId = useId();

  return (
    <Card role="region" aria-labelledby={headingId} className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line-subtle px-5 py-3.5">
        <h2 id={headingId} className="text-[0.9375rem] font-bold tracking-tight">
          Recent invoices
        </h2>
        <PanelLink to="/sales-invoices">View all</PanelLink>
      </div>
      {invoices.length === 0 ? (
        <div className="px-5 py-4">
          <EmptyState compact title="No invoices yet" description="Your most recent sales will appear here." />
        </div>
      ) : (
        invoices.map((invoice) => {
          const tag = paymentTag(invoice);
          return (
            <PanelRow
              key={invoice.id}
              avatar={<InitialsAvatar name={invoice.customerName} />}
              label={invoice.customerName}
              note={`${invoice.invoiceNumber}, ${formatDate(invoice.date)}`}
              value={
                <>
                  <Badge tone={tag.tone}>{tag.label}</Badge>
                  <span className="min-w-[7.5rem]">
                    <Amount value={invoice.total} currency={currency} />
                  </span>
                </>
              }
              to={`/sales-invoices/${invoice.id}`}
            />
          );
        })
      )}
    </Card>
  );
}

type TopProduct = DashboardCharts['topProducts'][number];

/** The best sellers as a ranked list, each bar drawn against the first. */
function TopProductsList({ products, currency }: { products: TopProduct[]; currency: string }) {
  const leader = Number(products[0]?.revenue ?? 0) || 1;

  return (
    <ol>
      {products.map((product) => (
        <li key={product.productId} className="border-t border-line-subtle px-5 py-3 first:border-t-0">
          <span className="flex items-baseline justify-between gap-3 text-body-sm">
            <span className="min-w-0 truncate font-semibold text-ink">{product.name}</span>
            <span className="shrink-0 font-bold text-ink tabular">{formatMoney(product.revenue, currency)}</span>
          </span>
          <span className="block text-caption text-ink-muted">{formatQuantity(product.quantity)} sold</span>
          <span aria-hidden className="mt-2 block h-2 overflow-hidden rounded-full bg-line-subtle">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-chart-bar-strong/70 to-chart-bar-strong"
              style={{ width: `${Math.max(2, (Number(product.revenue) / leader) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * One chart on the dashboard: its card, and the loading, failure and empty
 * states every chart shares. All charts read one query, so they load and fail
 * together; each decides for itself what "nothing to show" means. `flush` drops
 * the body padding for content that draws its own rows.
 */
function ChartCard({
  title,
  description,
  actions,
  charts,
  loadingLabel,
  isEmpty,
  empty,
  flush = false,
  className,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  charts: UseQueryResult<DashboardCharts>;
  loadingLabel: string;
  isEmpty: (data: DashboardCharts) => boolean;
  empty: { title: string; description: string };
  flush?: boolean;
  className?: string;
  children: (data: DashboardCharts) => ReactNode;
}) {
  let body: ReactNode;
  let padded = true;
  if (charts.isPending) body = <LoadingState label={loadingLabel} />;
  else if (charts.isError) body = <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />;
  else if (isEmpty(charts.data)) body = <EmptyState compact title={empty.title} description={empty.description} />;
  else {
    body = children(charts.data);
    padded = !flush;
  }

  return (
    <Card className={cn('overflow-hidden', className)}>
      <CardHeader title={title} description={description} actions={actions} />
      <CardBody className={cn(!padded && 'p-0')}>{body}</CardBody>
    </Card>
  );
}

function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-0.5 rounded-sm text-body-sm font-semibold text-accent hover:underline"
    >
      {children}
      <ChevronRight aria-hidden className="h-4 w-4" />
    </Link>
  );
}
