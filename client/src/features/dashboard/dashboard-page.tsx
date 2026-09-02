import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Boxes, PackageX, Users } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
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
import type { ChartWindow, DashboardSummary } from './dashboard.api';
import { SalesOverviewChart } from './sales-overview-chart';
import { TopProductsChart } from './top-products-chart';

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

  if (summary.isPending) return <LoadingState label="Loading your dashboard…" />;
  if (summary.isError) {
    return <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />;
  }

  const data = summary.data;
  const currency = data.currency;

  return (
    <>
      <PageHeading
        title={`Welcome, ${firstName}`}
        description={`Figures for ${formatDate(data.today)}, in ${data.timezone.replace('_', ' ')}.`}
      />

      {/* Four headline figures. Each is a number, so it is a stat tile rather
          than a chart. */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Today's sales"
          value={formatMoney(data.sales.todayTotal, currency)}
          detail={`${data.sales.todayCount} invoice${data.sales.todayCount === 1 ? '' : 's'}`}
        />
        <StatTile
          label="This month"
          value={formatMoney(data.sales.monthTotal, currency)}
          detail={`${data.sales.monthCount} invoice${data.sales.monthCount === 1 ? '' : 's'}`}
        />
        <StatTile
          label="Receivable"
          value={formatMoney(data.receivables.total, currency)}
          detail={`${data.receivables.parties} customer${data.receivables.parties === 1 ? '' : 's'} owing`}
          to="/payments"
        />
        <StatTile
          label="Payable"
          value={formatMoney(data.payables.total, currency)}
          detail={`${data.payables.parties} supplier${data.payables.parties === 1 ? '' : 's'} owed`}
          to="/payments"
        />
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CountTile icon={Users} label="Customers" value={data.counts.customers} to="/customers" />
        <CountTile icon={Boxes} label="Products" value={data.counts.products} to="/products" />
        <CountTile
          icon={AlertTriangle}
          label="Low stock"
          value={data.stock.lowStock}
          to="/stock"
          tone={data.stock.lowStock > 0 ? 'warning' : undefined}
        />
        <CountTile
          icon={PackageX}
          label="Out of stock"
          value={data.stock.outOfStock}
          to="/stock"
          tone={data.stock.outOfStock > 0 ? 'danger' : undefined}
        />
      </div>

      <Card className="mb-6">
        <CardHeader
          title="Sales overview"
          description="Daily takings from posted invoices. Cancelled sales are excluded."
          actions={
            <div className="flex gap-1" role="group" aria-label="Chart period">
              {CHART_WINDOWS.map((window) => (
                <Button
                  key={window}
                  size="sm"
                  variant={days === window ? 'primary' : 'secondary'}
                  onClick={() => setDays(window)}
                  aria-pressed={days === window}
                >
                  {window} days
                </Button>
              ))}
            </div>
          }
        />
        <CardBody>
          {charts.isPending ? (
            <LoadingState label="Loading sales…" />
          ) : charts.isError ? (
            <ErrorState message={charts.error.message} onRetry={() => void charts.refetch()} />
          ) : (
            <SalesOverviewChart data={charts.data.salesOverview} currency={currency} days={charts.data.days} />
          )}
        </CardBody>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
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

        <div className="grid gap-6">
          <RecentInvoicesCard invoices={data.recentInvoices} currency={currency} />
          <LowStockCard products={data.lowStockProducts} />
        </div>
      </div>
    </>
  );
}

function StatTile({ label, value, detail, to }: { label: string; value: string; detail: string; to?: string }) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold">{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
    </>
  );

  return (
    <Card className={cn('px-5 py-4', to && 'transition hover:border-input')}>
      {to ? (
        <Link to={to} className="block">
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}

function CountTile({
  icon: Icon,
  label,
  value,
  to,
  tone,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  to: string;
  tone?: 'warning' | 'danger';
}) {
  return (
    <Card className="px-5 py-4 transition hover:border-input">
      <Link to={to} className="flex items-center gap-3">
        <span
          className={cn(
            'grid h-10 w-10 shrink-0 place-items-center rounded-md',
            tone === 'warning' && 'bg-warning/12 text-warning',
            tone === 'danger' && 'bg-destructive/12 text-destructive',
            !tone && 'bg-muted text-muted-foreground',
          )}
        >
          <Icon aria-hidden className="h-5 w-5" />
        </span>
        <span>
          <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
          <span className="tabular block text-xl font-semibold">{value}</span>
        </span>
      </Link>
    </Card>
  );
}

function RecentInvoicesCard({
  invoices,
  currency,
}: {
  invoices: DashboardSummary['recentInvoices'];
  currency: string;
}) {
  return (
    <Card>
      <CardHeader
        title="Recent invoices"
        actions={
          <Link
            to="/sales-invoices"
            className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            View all <ArrowRight aria-hidden className="h-3 w-3" />
          </Link>
        }
      />
      {invoices.length === 0 ? (
        <EmptyState title="No invoices yet" description="Your most recent sales will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Invoice</th>
                <th scope="col">Customer</th>
                <th scope="col" className="text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>
                    <Link
                      to={`/sales-invoices/${invoice.id}`}
                      className="font-mono text-xs font-medium underline-offset-2 hover:underline"
                    >
                      {invoice.invoiceNumber}
                    </Link>
                    <span className="block text-xs text-muted-foreground">{formatDate(invoice.date)}</span>
                  </td>
                  <td>
                    <span className="block">{invoice.customerName}</span>
                    {invoice.status === 'CANCELLED' && <Badge tone="danger">Cancelled</Badge>}
                  </td>
                  <td className="tabular text-right">
                    <span className="block font-medium">{formatMoney(invoice.total, currency)}</span>
                    {Number(invoice.creditAmount) > 0 && (
                      <span className="block text-xs text-warning">
                        {formatMoney(invoice.creditAmount, currency)} on credit
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function LowStockCard({ products }: { products: DashboardSummary['lowStockProducts'] }) {
  return (
    <Card>
      <CardHeader
        title="Needs restocking"
        description="Products at or below their threshold."
        actions={
          <Link
            to="/stock"
            className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            Stock <ArrowRight aria-hidden className="h-3 w-3" />
          </Link>
        }
      />
      {products.length === 0 ? (
        <EmptyState title="Everything is stocked" description="No product is below its low-stock threshold." />
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="text-right">On hand</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.productId}>
                  <td>
                    <span className="block font-medium">{product.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{product.sku}</span>
                  </td>
                  <td className="tabular text-right">
                    {formatQuantity(product.currentStock)}{' '}
                    <span className="text-xs text-muted-foreground">{product.unit}</span>
                    <span className="block text-xs text-muted-foreground">
                      min {formatQuantity(product.threshold)}
                    </span>
                  </td>
                  <td>
                    {/* The badge carries a text label, so status is never
                        conveyed by colour alone. */}
                    <Badge tone={product.status === 'OUT_OF_STOCK' ? 'danger' : 'warning'}>
                      {product.status === 'OUT_OF_STOCK' ? 'Out of stock' : 'Low stock'}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
