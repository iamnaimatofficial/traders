import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * How the money came in, biggest first.
 *
 * A ranked bar rather than a pie. The question this answers is "how much by
 * each method", which is a magnitude comparison, and two or three slices of a
 * circle are a poor way to compare two or three numbers. The share each method
 * represents is stated in words beneath, where it can be read exactly.
 *
 * Payment methods are free text the shop configures, so there is no fixed set
 * to assign hues to — and one hue for one series is right regardless: colouring
 * each bar differently would claim an identity the bars do not need.
 */
export function PaymentMethodsChart({
  data,
  currency,
  days,
}: {
  data: DashboardCharts['paymentMethods'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();

  const bars = data.map((method) => ({ ...method, value: Number(method.total) }));
  const total = bars.reduce((sum, method) => sum + method.value, 0);
  const share = (value: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Money received over the last {days} days by payment method, totalling{' '}
        {formatMoney(total.toFixed(2), currency)}.
      </figcaption>

      <table className="sr-only">
        <caption>Receipts by payment method, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Method</th>
            <th scope="col">Received</th>
            <th scope="col">Receipts</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((method) => (
            <tr key={method.method}>
              <th scope="row">{method.method}</th>
              <td>{formatMoney(method.total, currency)}</td>
              <td>{method.count}</td>
              <td>{share(method.value)}%</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ height: Math.max(120, bars.length * 40) }} className="w-full" aria-hidden>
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
              dataKey="method"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={110}
              tickFormatter={(value: string) => (value.length > 16 ? `${value.slice(0, 15)}…` : value)}
            />

            <Tooltip
              cursor={{ fill: CHART.DATA, fillOpacity: 0.06 }}
              content={({ active, payload }) => (
                <MethodTooltip active={active} payload={payload} currency={currency} share={share} />
              )}
            />

            <Bar dataKey="value" fill={CHART.DATA} radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <ol className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((method) => (
          <li key={method.method} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="truncate text-muted-foreground">
              {method.method} · {method.count} receipt{method.count === 1 ? '' : 's'}
            </span>
            <span className="tabular shrink-0 font-medium text-foreground">
              {formatMoney(method.total, currency)}
              <span className="ml-2 font-normal text-muted-foreground">{share(method.value)}%</span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function MethodTooltip({
  active,
  payload,
  currency,
  share,
}: ChartTooltipProps & { currency: string; share: (value: number) => number }) {
  if (!active || !payload?.length) return null;
  const method = payload[0]?.payload as
    | { method: string; total: string; count: number; value: number }
    | undefined;
  if (!method) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{method.method}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(method.total, currency)}</p>
      <p className="text-muted-foreground">
        {method.count} receipt{method.count === 1 ? '' : 's'} · {share(method.value)}% of receipts
      </p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
