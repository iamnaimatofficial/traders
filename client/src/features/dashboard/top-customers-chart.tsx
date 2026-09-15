import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { formatMoney } from '@/lib/format';
import { ledgerPath } from '@/features/payments/ledger-page';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Who spent the most over the selected window.
 *
 * Horizontal for the same reason the product chart is: names are long, and
 * rotated tick labels are the usual way this chart goes wrong.
 *
 * Every bar is the same hue. Shading them by rank would spend the identity
 * channel restating what the bar length already says, and customers have no
 * natural order for a ramp to represent.
 */
export function TopCustomersChart({
  data,
  currency,
  days,
}: {
  data: DashboardCharts['topCustomers'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();

  const bars = data.map((customer) => ({ ...customer, value: Number(customer.revenue) }));

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        The {bars.length} customers who bought the most over the last {days} days, by invoice value.
      </figcaption>

      <table className="sr-only">
        <caption>Top customers, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Customer</th>
            <th scope="col">Invoices</th>
            <th scope="col">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((customer) => (
            <tr key={customer.customerId}>
              <th scope="row">{customer.name}</th>
              <td>{customer.invoices}</td>
              <td>{formatMoney(customer.revenue, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ height: Math.max(160, bars.length * 44) }} className="w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={bars} layout="vertical" margin={{ top: 4, right: 56, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} horizontal={false} />

            <XAxis
              type="number"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              tickFormatter={compactNumber}
            />
            <YAxis
              type="category"
              dataKey="name"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={150}
              tickFormatter={(value: string) => (value.length > 22 ? `${value.slice(0, 21)}…` : value)}
            />

            <Tooltip
              cursor={{ fill: CHART.DATA, fillOpacity: 0.06 }}
              content={({ active, payload }) => (
                <CustomerTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Bar
              dataKey="value"
              fill={CHART.DATA}
              radius={[0, 4, 4, 0]}
              barSize={18}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* The figures beside the marks, and a way through to the ledger — which
          is the thing an operator wants next after seeing who owes the most. */}
      <ol className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((customer) => (
          <li key={customer.customerId} className="flex items-baseline justify-between gap-4 text-xs">
            <Link
              to={ledgerPath('CUSTOMER', customer.customerId)}
              className="truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {customer.name} · {customer.invoices} invoice{customer.invoices === 1 ? '' : 's'}
            </Link>
            <span className="tabular shrink-0 font-medium text-foreground">
              {formatMoney(customer.revenue, currency)}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function CustomerTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const customer = payload[0]?.payload as { name: string; revenue: string; invoices: number } | undefined;
  if (!customer) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{customer.name}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(customer.revenue, currency)}</p>
      <p className="text-muted-foreground">
        {customer.invoices} invoice{customer.invoices === 1 ? '' : 's'}
      </p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
