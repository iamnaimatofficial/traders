import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { Boxes, CircleDollarSign, Plus } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { CardSkeleton, StatBandSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { formatDate, formatDateKey, formatMoney, formatQuantity } from '@/lib/format';
import type { ReportKey } from '@/features/reports/reports.api';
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
import { TopProductsChart } from './top-products-chart';
import { TopCustomersChart } from './top-customers-chart';
import { OrderBookersChart } from './order-bookers-chart';
import { PaymentMethodsChart } from './payment-methods-chart';
import { ReceivablesAgeingChart } from './receivables-ageing-chart';
import { ExpensesByCategoryChart } from './expenses-by-category-chart';
import { StockHealthChart } from './stock-health-chart';

/**
 * The dashboard.
 *
 * Every number on this page is computed by the server from persisted rows and
 * rendered here unchanged — nothing is summed, estimated or reconstructed in the
 * browser. Amounts arrive as decimal strings and are only formatted.
 *
 * The page opens on three strips, read top to bottom as the owner asks the
 * questions: how is today going, how is the month going, and what is owed and
 * running short. Profit sits in the first two, beside the sales it came from.
 * Each figure links to the screen or report behind it, for the same days.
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
  // later is the most jarring load in the app. The placeholders carry no tile
  // labels, so a label can never appear a commit before its figure.
  if (summary.isPending) {
    return (
      <>
        <PageHeading title="Dashboard" />
        <StatBandSkeleton titled label="Loading your dashboard…" />
        <StatBandSkeleton titled />
        <StatBandSkeleton titled />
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

  return (
    <>
      <PageHeading
        title="Dashboard"
        description={`Figures for ${formatDateKey(data.today)}, in ${data.timezone.replaceAll('_', ' ')}.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink to="/sales-invoices/new" variant="primary">
              <Plus aria-hidden className="h-4 w-4" />
              New sale
            </ButtonLink>
            <ButtonLink to="/payments">
              <CircleDollarSign aria-hidden className="h-4 w-4" />
              Payments
            </ButtonLink>
            {/* No role gate: all three destinations are open to Staff. The
                actions *inside* them — paying a supplier, recording a movement
                by hand — are gated on the server and on those screens. */}
            <ButtonLink to="/stock">
              <Boxes aria-hidden className="h-4 w-4" />
              Stock
            </ButtonLink>
          </div>
        }
      />

      <TodayStrip data={data} />
      <MonthStrip data={data} />
      <BalancesStrip data={data} />

      {/* One filter row, above everything it scopes. The strips above do not
          move with it: they are today, this month and now. */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-4">
        <div>
          <h2 className="text-h3 font-semibold text-ink">Trends</h2>
          <p className="text-caption text-ink-muted">
            Every chart below covers the last {days} days. Cancelled sales are excluded throughout.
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

      <ChartCard
        className="mb-6"
        title="Revenue & profit"
        description="Daily takings and what they left after cost."
        charts={charts}
        loadingLabel="Loading sales…"
        // Every day in the window a real zero: a line flat on the baseline looks
        // like a rendering failure rather than a fact, so it is stated instead.
        isEmpty={(chartData) => chartData.salesOverview.every((point) => Number(point.total) === 0)}
        empty={{
          title: 'No sales in this period',
          description: `Nothing was invoiced in the last ${days} days. Record a sale and it will appear here.`,
        }}
      >
        {(chartData) => (
          <SalesOverviewChart data={chartData.salesOverview} currency={data.currency} days={chartData.days} />
        )}
      </ChartCard>

      {/* Money in, and how old the money still out is. The two belong side by
          side: one is what came back, the other is what has not. */}
      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <ChartCard
          title="Money received"
          description="What customers actually paid, day by day — counter takings and recoveries together."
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
          title="Top selling products"
          description={`By revenue over the last ${days} days.`}
          charts={charts}
          loadingLabel="Loading products…"
          isEmpty={(chartData) => chartData.topProducts.length === 0}
          empty={{
            title: 'No sales in this period',
            description: 'Record a sale and the best sellers will appear here.',
          }}
        >
          {(chartData) => <TopProductsChart data={chartData.topProducts} currency={data.currency} days={days} />}
        </ChartCard>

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
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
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
      </div>

      <ChartCard
        className="mb-6"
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <RecentInvoicesCard invoices={data.recentInvoices} currency={data.currency} />

        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardHeader title="Stock health" description="Every active product, by status." />
            <CardBody>
              <StockHealthChart data={data.stock} />
            </CardBody>
          </Card>
          <LowStockCard products={data.lowStockProducts} />
        </div>
      </div>
    </>
  );
}

/** `1 invoice`, `3 invoices`. */
function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** A loss is the one state a profit figure can be in, and it is shown in red. */
function lossTone(amount: string): 'danger' | 'default' {
  return Number(amount) < 0 ? 'danger' : 'default';
}

/**
 * A report opened on the same days a dashboard figure covers, so following a
 * figure lands on the statement that produced it rather than on a default range.
 */
function reportPath(report: ReportKey, from: string, to: string): string {
  return `/reports?${new URLSearchParams({ report, from, to }).toString()}`;
}

/**
 * Today, in the order the day is lived: what was sold, what came in, what is in
 * the drawer, and what the sales left after the cost of the goods.
 *
 * "Received" is not part of today's sales: it counts every receipt taken today,
 * whatever it was against, so a collector bringing in last month's credit
 * lands here. "Cash in hand" counts only methods flagged as cash, so it will
 * not tally with "Received" when part of the takings went to the bank — both
 * are right.
 */
function TodayStrip({ data }: { data: DashboardSummary }) {
  const { currency, today, sales, todayMoney, cash, profit } = data;
  const onCredit = Number(todayMoney.creditGiven) > 0;

  return (
    <StatGrid title="Today">
      <StatTile
        label="Sales"
        value={formatMoney(sales.todayTotal, currency)}
        detail={
          onCredit
            ? `${countOf(sales.todayCount, 'invoice')}, ${formatMoney(todayMoney.creditGiven, currency)} on credit`
            : countOf(sales.todayCount, 'invoice')
        }
        to={reportPath('sales-daily', today, today)}
      />
      <StatTile
        label="Received"
        value={formatMoney(todayMoney.received, currency)}
        detail={`${countOf(todayMoney.receiptCount, 'receipt')}, including recoveries`}
        to="/payments"
      />
      <StatTile
        label="Cash in hand"
        value={formatMoney(cash.inHand, currency)}
        detail={
          <>
            <span className="block">
              {formatMoney(cash.todayIn, currency)} in, {formatMoney(cash.todayOut, currency)} out today
            </span>
            {/* Without an opening figure the total cannot match a physical
                count, and saying so beats implying a balance the system cannot know. */}
            {!cash.openingDate && (
              <span className="block text-warning">No opening balance set, so this is movement only</span>
            )}
          </>
        }
      />
      <StatTile
        label="Gross profit"
        value={formatMoney(profit.today.grossProfit, currency)}
        tone={lossTone(profit.today.grossProfit)}
        detail={`Net ${formatMoney(profit.today.netProfit, currency)} after today's expenses`}
        to={reportPath('profit-summary', today, today)}
      />
    </StatGrid>
  );
}

/** The month so far, laid out as a profit and loss statement reads. */
function MonthStrip({ data }: { data: DashboardSummary }) {
  const { currency, today, sales, profit } = data;
  // The first of the month, from the local date the server reported — a date
  // key, not a figure, so building it here computes nothing the server owns.
  const monthStart = `${today.slice(0, 8)}01`;

  return (
    <StatGrid title="This month">
      <StatTile
        label="Sales"
        value={formatMoney(sales.monthTotal, currency)}
        detail={countOf(sales.monthCount, 'invoice')}
        to={reportPath('sales-daily', monthStart, today)}
      />
      <StatTile
        label="Gross profit"
        value={formatMoney(profit.month.grossProfit, currency)}
        tone={lossTone(profit.month.grossProfit)}
        detail={`Goods cost ${formatMoney(profit.month.costOfGoodsSold, currency)}`}
        to={reportPath('profit-summary', monthStart, today)}
      />
      <StatTile
        label="Expenses"
        value={formatMoney(profit.month.expenses, currency)}
        detail={`${profit.month.expenseCount} recorded`}
        to="/expenses"
      />
      <StatTile
        label="Net profit"
        value={formatMoney(profit.month.netProfit, currency)}
        tone={lossTone(profit.month.netProfit)}
        detail="Gross profit less expenses"
        to={reportPath('profit-summary', monthStart, today)}
      />
    </StatGrid>
  );
}

/** Positions rather than flows: what is owed each way, and what is running short. */
function BalancesStrip({ data }: { data: DashboardSummary }) {
  const { currency, receivables, payables, stock } = data;

  return (
    <StatGrid title="Balances and stock">
      <StatTile
        label="Customers owe"
        value={formatMoney(receivables.total, currency)}
        detail={countOf(receivables.parties, 'customer')}
        to="/payments"
      />
      <StatTile
        label="Owed to suppliers"
        value={formatMoney(payables.total, currency)}
        detail={countOf(payables.parties, 'supplier')}
        to="/payments"
      />
      <StatTile
        label="Low stock"
        value={stock.lowStock}
        detail="At or below the minimum"
        tone={stock.lowStock > 0 ? 'warning' : 'default'}
        to="/stock"
      />
      <StatTile
        label="Out of stock"
        value={stock.outOfStock}
        detail="Nothing left to sell"
        tone={stock.outOfStock > 0 ? 'danger' : 'default'}
        to="/stock"
      />
    </StatGrid>
  );
}

/**
 * One chart on the dashboard: its card, and the loading, failure and empty
 * states every chart shares. All charts read one query, so they load and fail
 * together; each decides for itself what "nothing to show" means.
 */
function ChartCard({
  title,
  description,
  actions,
  charts,
  loadingLabel,
  isEmpty,
  empty,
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
  className?: string;
  children: (data: DashboardCharts) => ReactNode;
}) {
  let body: ReactNode;
  if (charts.isPending) body = <LoadingState label={loadingLabel} />;
  else if (charts.isError) body = <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />;
  else if (isEmpty(charts.data)) body = <EmptyState compact title={empty.title} description={empty.description} />;
  else body = children(charts.data);

  return (
    <Card className={className}>
      <CardHeader title={title} description={description} actions={actions} />
      <CardBody>{body}</CardBody>
    </Card>
  );
}

function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="text-caption font-semibold text-ink-muted underline-offset-2 transition-colors hover:text-ink hover:underline"
    >
      {children}
    </Link>
  );
}

type RecentInvoice = DashboardSummary['recentInvoices'][number];

function RecentInvoicesCard({ invoices, currency }: { invoices: RecentInvoice[]; currency: string }) {
  const columns: Column<RecentInvoice>[] = [
    {
      key: 'invoice',
      header: 'Invoice',
      render: (invoice) => (
        <>
          <Link
            to={`/sales-invoices/${invoice.id}`}
            className="font-mono text-caption font-medium underline-offset-2 hover:underline"
          >
            {invoice.invoiceNumber}
          </Link>
          <span className="block text-caption text-ink-muted">{formatDate(invoice.date)}</span>
        </>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (invoice) => (
        <>
          <span className="block">{invoice.customerName}</span>
          {invoice.status === 'CANCELLED' && <Badge tone="danger">Cancelled</Badge>}
        </>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (invoice) => (
        <>
          <span className="block font-medium">{formatMoney(invoice.total, currency)}</span>
          {Number(invoice.creditAmount) > 0 && (
            <span className="block text-caption text-warning">
              {formatMoney(invoice.creditAmount, currency)} on credit
            </span>
          )}
        </>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader title="Recent invoices" actions={<PanelLink to="/sales-invoices">View all</PanelLink>} />
      <DataTable
        columns={columns}
        rows={invoices}
        rowKey={(invoice) => invoice.id}
        density="compact"
        scrollLabel="Recent invoices, scrollable"
        empty={{
          title: 'No invoices yet',
          description: 'Your most recent sales will appear here.',
        }}
      />
    </Card>
  );
}

type LowStockProduct = DashboardSummary['lowStockProducts'][number];

function LowStockCard({ products }: { products: LowStockProduct[] }) {
  const columns: Column<LowStockProduct>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (product) => (
        <>
          <span className="block font-medium">{product.name}</span>
          <span className="block font-mono text-caption text-ink-muted">{product.sku}</span>
        </>
      ),
    },
    {
      key: 'onHand',
      header: 'On hand',
      align: 'right',
      render: (product) => (
        <>
          {formatQuantity(product.currentStock)} <span className="text-caption text-ink-muted">{product.unit}</span>
          <span className="block text-caption text-ink-muted">min {formatQuantity(product.threshold)}</span>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      // The badge carries a text label, so status is never conveyed by colour alone.
      render: (product) => (
        <Badge tone={product.status === 'OUT_OF_STOCK' ? 'danger' : 'warning'}>
          {product.status === 'OUT_OF_STOCK' ? 'Out of stock' : 'Low stock'}
        </Badge>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Needs restocking"
        description="Products at or below their threshold."
        actions={<PanelLink to="/stock">Stock</PanelLink>}
      />
      <DataTable
        columns={columns}
        rows={products}
        rowKey={(product) => product.productId}
        density="compact"
        scrollLabel="Products needing restock, scrollable"
        empty={{
          title: 'Everything is stocked',
          description: 'No product is below its low-stock threshold.',
        }}
      />
    </Card>
  );
}
