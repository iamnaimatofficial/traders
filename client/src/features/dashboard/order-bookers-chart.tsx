import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * How each order booker did over the window, best-selling first.
 *
 * Ranked on sales, because that is the one measure every booker can be put in
 * order by. What they collected is the figure that qualifies it — a booker who
 * sells well and brings nothing back is the case this chart exists to make
 * visible — so it rides the label row beneath each bar rather than becoming a
 * second series.
 *
 * That is deliberate, not a shortcut. Two series would need two hues that pass
 * the colour-blindness gate together, and the pair this app has to hand
 * (`--chart-1` amber against `--chart-profit` green) does not: they separate by
 * ΔE 4.6 under deuteranopia, which is the classic red-green collapse. One hue
 * and a labelled figure says the same thing and stays readable for everyone.
 *
 * Sales are credited to the booker named on the invoice — frozen when it was
 * posted, so reassigning a route never rewrites last month. Recovery is
 * credited to whoever recorded the receipt, which is all the data actually
 * knows about who collected it.
 */
export function OrderBookersChart({
  data,
  currency,
  days,
}: {
  data: DashboardCharts['orderBookers'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();

  const bars = data.map((booker) => ({ ...booker, value: Number(booker.sales) }));

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        The {bars.length} order booker{bars.length === 1 ? '' : 's'} who sold the most over the last {days} days, with
        what each collected.
      </figcaption>

      <table className="sr-only">
        <caption>Order booker performance, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Order booker</th>
            <th scope="col">Invoices</th>
            <th scope="col">Sales</th>
            <th scope="col">Credit given</th>
            <th scope="col">Recovered later</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((booker) => (
            <tr key={booker.userId}>
              <th scope="row">{booker.name}</th>
              <td>{booker.invoices}</td>
              <td>{formatMoney(booker.sales, currency)}</td>
              <td>{formatMoney(booker.credit, currency)}</td>
              <td>{formatMoney(booker.recovered, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ height: Math.max(140, bars.length * 44) }} className="w-full" aria-hidden>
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
              width={130}
              tickFormatter={(value: string) => (value.length > 18 ? `${value.slice(0, 17)}…` : value)}
            />

            <Tooltip
              cursor={{ fill: CHART.DATA, fillOpacity: 0.06 }}
              content={({ active, payload }) => (
                <BookerTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Bar dataKey="value" fill={CHART.DATA} radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* The qualifying figures, beside the bar rather than on it. Recovery is
          the one worth reading against the length: a long bar with nothing
          collected is what this is for. */}
      <ul className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((booker) => (
          <li key={booker.userId} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="truncate text-muted-foreground">
              {booker.name} · {booker.invoices} invoice{booker.invoices === 1 ? '' : 's'}
            </span>
            <span className="tabular shrink-0 text-muted-foreground">
              <span className="font-medium text-foreground">{formatMoney(booker.sales, currency)}</span>
              {' sold · '}
              <span className="font-medium text-foreground">{formatMoney(booker.recovered, currency)}</span>
              {' collected'}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function BookerTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const booker = payload[0]?.payload as
    | { name: string; invoices: number; sales: string; credit: string; recovered: string }
    | undefined;
  if (!booker) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{booker.name}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(booker.sales, currency)} sold</p>
      <p className="text-muted-foreground">
        {booker.invoices} invoice{booker.invoices === 1 ? '' : 's'} · {formatMoney(booker.credit, currency)} on credit
      </p>
      <p className="tabular text-muted-foreground">{formatMoney(booker.recovered, currency)} recovered later</p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
