import type { UseQueryResult } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { countOf, formatMoney, formatShare } from '@/lib/format';
import { ledgerPath } from '@/features/payments/ledger-page';
import type { DashboardCharts } from './dashboard.api';
import { ChartCard, PanelLink } from './dashboard-parts';

type Customer = DashboardCharts['topCustomers'][number];

/**
 * The customers who bought the most in the period, ranked.
 *
 * Each row says what that customer is worth to the business as a share of all
 * sales in the period, and draws it as a bar against the biggest buyer. A name
 * opens that customer's ledger, the next thing an owner wants after seeing who
 * buys the most.
 */
export function TopCustomersPanel({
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
      title="Top customers"
      description={`Last ${days} days, by sales.`}
      icon={Users}
      tint="indigo"
      actions={<PanelLink to="/customers">Customers</PanelLink>}
      query={query}
      loadingLabel="Loading customers…"
      isEmpty={(data) => data.topCustomers.length === 0}
      empty={{
        title: 'No sales in this period',
        description: 'Record a sale and your biggest customers will appear here.',
      }}
      flush
    >
      {(data) => (
        <CustomerList customers={data.topCustomers} allSales={data.profitSummary.revenue} currency={currency} />
      )}
    </ChartCard>
  );
}

function CustomerList({ customers, allSales, currency }: { customers: Customer[]; allSales: string; currency: string }) {
  const leader = Number(customers[0]?.revenue ?? 0) || 1;

  return (
    <ol aria-label="Customers, biggest buyer first">
      {customers.map((customer) => {
        const share = formatShare(customer.revenue, allSales);
        return (
          <li key={customer.customerId} className="border-t border-line-subtle px-5 py-3 first:border-t-0">
            <div className="flex items-center gap-3">
              <InitialsAvatar name={customer.name} size="sm" />
              <span className="min-w-0 flex-1">
                <Link
                  to={ledgerPath('CUSTOMER', customer.customerId)}
                  className="block truncate rounded-sm text-body-sm font-semibold text-ink hover:underline"
                >
                  {customer.name}
                </Link>
                <span className="block text-caption text-ink-muted">{countOf(customer.invoices, 'invoice')}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[0.9375rem] font-bold tracking-tight text-ink tabular">
                  {formatMoney(customer.revenue, currency)}
                </span>
                {share && <span className="block text-caption text-ink-muted">{share} of sales</span>}
              </span>
            </div>
            <span aria-hidden className="ml-10 mt-2 block h-1.5 overflow-hidden rounded-full bg-line-subtle">
              <span
                className="block h-full rounded-full bg-gradient-to-r from-chart-profit/60 to-chart-profit"
                style={{ width: `${Math.max(2, (Number(customer.revenue) / leader) * 100)}%` }}
              />
            </span>
          </li>
        );
      })}
    </ol>
  );
}
