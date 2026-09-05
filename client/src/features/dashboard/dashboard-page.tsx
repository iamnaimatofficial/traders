import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CalendarRange,
  CircleDollarSign,
  Coins,
  HandCoins,
  Plus,
  PackageX,
  Receipt,
  ReceiptText,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { CardSkeleton, StatBandSkeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, formatQuantity } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import {
  CHART_WINDOWS,
  dashboardChartsQueryKey,
  dashboardSummaryQueryKey,
  fetchDashboardCharts,
  fetchDashboardSummary,
} from './dashboard.api';
import type { ChartWindow, DashboardCharts, DashboardSummary } from './dashboard.api';
import { SalesOverviewChart } from './sales-overview-chart';
import { TopProductsChart } from './top-products-chart';
import { ExpensesByCategoryChart } from './expenses-by-category-chart';
import { StockHealthChart } from './stock-health-chart';

/**
 * The dashboard.
 *
 * Every number on this page is computed by the server from persisted rows and
 * rendered here unchanged — nothing is summed, estimated or reconstructed in the
 * browser. Amounts arrive as decimal strings and are only formatted.
 *
 * Summary and charts are separate queries so changing the chart window refetches
 * the charts alone, leaving the headline figures steady rather than flashing.
 */
export function DashboardPage() {
  const { user } = useSession();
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

  const firstName = user?.name.split(' ')[0] ?? 'there';

  // A skeleton rather than a centred spinner: the dashboard is the landing
  // route, and collapsing it to a single line only to expand again a moment
  // later is the most jarring load in the app. The placeholders carry no tile
  // labels, so a label can never appear a commit before its figure.
  if (summary.isPending) {
    return (
      <>
        <PageHeading title={`Welcome, ${firstName}`} />
        <StatBandSkeleton label="Loading your dashboard…" />
        <StatBandSkeleton count={4} label="Loading counts…" />
        <div className="mb-6">
          <CardSkeleton bodyLines={6} />
        </div>
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <CardSkeleton bodyLines={5} />
          <CardSkeleton bodyLines={5} />
        </div>
      </>
    );
  }
  if (summary.isError) {
    return <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />;
  }

  const data = summary.data;
  const currency = data.currency;

  return (
    <>
      {/* The landing screen offered no action at all. These are the three
          things an operator opens the app to do; each is role-gated the same
          way the server gates it. */}
      <PageHeading
        title={`Welcome, ${firstName}`}
        description={`Figures for ${formatDate(data.today)}, in ${data.timezone.replace('_', ' ')}.`}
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

      {/* Four headline figures. Each is a number, so it is a stat tile rather
          than a chart. */}
      <StatGrid>
        <StatTile
          icon={ReceiptText}
          accent="blue"
          label="Today's sales"
          value={formatMoney(data.sales.todayTotal, currency)}
          detail={`${data.sales.todayCount} invoice${data.sales.todayCount === 1 ? '' : 's'}`}
        />
        <StatTile
          icon={CalendarRange}
          accent="violet"
          label="This month"
          value={formatMoney(data.sales.monthTotal, currency)}
          detail={`${data.sales.monthCount} invoice${data.sales.monthCount === 1 ? '' : 's'}`}
        />
        <StatTile
          icon={HandCoins}
          accent="teal"
          label="Receivable"
          value={formatMoney(data.receivables.total, currency)}
          detail={`${data.receivables.parties} customer${data.receivables.parties === 1 ? '' : 's'} owing`}
          to="/payments"
        />
        <StatTile
          icon={Wallet}
          accent="rose"
          label="Payable"
          value={formatMoney(data.payables.total, currency)}
          detail={`${data.payables.parties} supplier${data.payables.parties === 1 ? '' : 's'} owed`}
          to="/payments"
        />
      </StatGrid>

      {/* Counts rather than money, rendered at secondary emphasis so the band
          above stays the thing the eye lands on first. */}
      <StatGrid>
        <StatTile
          icon={Users}
          accent="blue"
          label="Customers"
          value={data.counts.customers}
          to="/customers"
          emphasis="secondary"
        />
        <StatTile
          icon={Boxes}
          accent="teal"
          label="Products"
          value={data.counts.products}
          to="/products"
          emphasis="secondary"
        />
        <StatTile
          icon={AlertTriangle}
          label="Low stock"
          value={data.stock.lowStock}
          to="/stock"
          emphasis="secondary"
          tone={data.stock.lowStock > 0 ? 'warning' : 'default'}
        />
        <StatTile
          icon={PackageX}
          label="Out of stock"
          value={data.stock.outOfStock}
          to="/stock"
          emphasis="secondary"
          tone={data.stock.outOfStock > 0 ? 'danger' : 'default'}
        />
      </StatGrid>

      <Card className="mb-6">
        <CardHeader
          title="Revenue & profit"
          description={`Daily takings and what they left after cost, over the last ${days} days. Cancelled sales are excluded.`}
          actions={
            // One segmented control with a shared edge, rather than three
            // separate outlines competing for attention.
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
          }
        />
        <CardBody className="grid gap-6">
          {charts.isPending ? (
            <LoadingState label="Loading sales…" />
          ) : charts.isError ? (
            <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />
          ) : (
            <>
              <ProfitStatRow profit={charts.data.profitSummary} currency={currency} days={days} />
              {charts.data.salesOverview.every((point) => Number(point.total) === 0) ? (
                // Every day in the window is a real zero. Drawing that as a line
                // flat on the baseline looks like a rendering failure rather than
                // a fact, so it is stated instead.
                <EmptyState
                  title="No sales in this period"
                  description={`Nothing was invoiced in the last ${days} days. Record a sale and it will appear here.`}
                />
              ) : (
                <SalesOverviewChart data={charts.data.salesOverview} currency={currency} days={charts.data.days} />
              )}
            </>
          )}
        </CardBody>
      </Card>

      <div className="mb-6 grid gap-6 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader title="Top selling products" description={`By revenue over the last ${days} days.`} />
          <CardBody>
            {charts.isPending ? (
              <LoadingState label="Loading products…" />
            ) : charts.isError ? (
              <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />
            ) : charts.data.topProducts.length === 0 ? (
              <EmptyState
                title="No sales in this period"
                description="Record a sale and the best sellers will appear here."
              />
            ) : (
              <TopProductsChart data={charts.data.topProducts} currency={currency} days={days} />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Expenses by category" description={`By amount over the last ${days} days.`} />
          <CardBody>
            {charts.isPending ? (
              <LoadingState label="Loading expenses…" />
            ) : charts.isError ? (
              <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />
            ) : charts.data.profitSummary.byCategory.length === 0 ? (
              <EmptyState
                title="No expenses in this period"
                description="Record an expense and where it went will appear here."
              />
            ) : (
              <ExpensesByCategoryChart data={charts.data.profitSummary.byCategory} currency={currency} days={days} />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <RecentInvoicesCard invoices={data.recentInvoices} currency={currency} />

        <div className="grid gap-6">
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

/**
 * Sales, gross profit, expenses and what is left — the same four figures and
 * wording the Expenses screen uses, so the vocabulary agrees wherever profit
 * is shown. Secondary emphasis: this row explains the chart beneath it, it is
 * not the page's headline.
 */
function ProfitStatRow({
  profit,
  currency,
  days,
}: {
  profit: DashboardCharts['profitSummary'];
  currency: string;
  days: number;
}) {
  const netProfit = Number(profit.netProfit);
  return (
    <StatGrid className="mb-0">
      <StatTile
        icon={Coins}
        accent="blue"
        label="Sales"
        value={formatMoney(profit.revenue, currency)}
        detail={`Last ${days} days`}
        emphasis="secondary"
      />
      <StatTile
        icon={TrendingUp}
        accent="teal"
        label="Gross profit"
        value={formatMoney(profit.grossProfit, currency)}
        detail={`Goods cost ${formatMoney(profit.costOfGoodsSold, currency)}`}
        emphasis="secondary"
      />
      <StatTile
        icon={Receipt}
        accent="amber"
        label="Expenses"
        value={formatMoney(profit.expenses, currency)}
        detail={`${profit.expenseCount} recorded`}
        emphasis="secondary"
        to="/expenses"
      />
      <StatTile
        icon={Wallet}
        label="Net profit"
        value={formatMoney(profit.netProfit, currency)}
        detail="Gross profit less expenses"
        emphasis="secondary"
        tone={netProfit < 0 ? 'danger' : 'success'}
      />
    </StatGrid>
  );
}
function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-caption font-semibold text-ink-muted transition hover:text-ink"
    >
      {children} <ArrowRight aria-hidden className="h-3 w-3" />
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
