import { useId } from 'react';
import { Area, Bar, CartesianGrid, Cell, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDate, formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Daily revenue and profit over the selected window.
 *
 * Two series, one axis: both are money, on the same scale, which is what
 * makes overlaying them honest — a second y-axis for "the same unit at a
 * different scale" would be a dual-axis chart wearing a disguise. Sales are
 * bars in a navy tint, today's in solid navy so the day in progress stands
 * out; profit is an emerald line over a soft fill, so a reader can tell which
 * of the two is a share of the other rather than a second, independent amount.
 *
 * With two series a legend is mandatory rather than decorative — colour is
 * the only thing that tells the lines apart, so identity cannot be colour
 * alone without it.
 *
 * Days with no trade arrive from the server as explicit zeroes, so the lines
 * sit on the baseline rather than jumping across a gap and implying sales
 * that never happened.
 */
export function SalesOverviewChart({
  data,
  currency,
  days,
  totals,
}: {
  data: DashboardCharts['salesOverview'];
  currency: string;
  days: number;
  /** The window's sales and gross profit, as the server summed them. */
  totals: { revenue: string; profit?: string };
}) {
  // Without costs there is one series: what was sold.
  const withProfit = totals.profit !== undefined;
  const heading = withProfit ? 'Daily revenue and profit' : 'Daily revenue';
  const CHART = useChartTheme();
  const AXIS_TICK = CHART.AXIS_TICK;
  // A document-unique id: a hard-coded one would collide if this chart were
  // ever rendered twice on a page, and one gradient would win for both.
  const gradientId = useId();

  const points = data.map((point) => ({
    ...point,
    revenue: Number(point.total),
    profit: Number(point.profit),
  }));
  // `reduce` over a possibly-empty array needs a guard rather than a non-null
  // assertion: a window with no data is a normal state, not an impossible one.
  const busiest =
    points.length > 0 ? points.reduce((best, point) => (point.revenue > best.revenue ? point : best)) : undefined;
  const totalRevenue = points.reduce((sum, point) => sum + point.revenue, 0);
  const totalProfit = points.reduce((sum, point) => sum + point.profit, 0);
  const hasSales = totalRevenue > 0;

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        {heading} for the last {days} days, totalling {formatMoney(String(totalRevenue), currency)} in revenue
        {withProfit && ` and ${formatMoney(String(totalProfit), currency)} in profit`}.
      </figcaption>

      {/* Recharts renders SVG that a screen reader cannot read as data, so the
          same numbers are available as a table. */}
      <table className="sr-only">
        <caption>
          {heading} for the last {days} days
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Revenue</th>
            {withProfit && <th scope="col">Cost</th>}
            {withProfit && <th scope="col">Profit</th>}
            <th scope="col">Invoices</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDate(point.date)}</th>
              <td>{formatMoney(point.total, currency)}</td>
              {withProfit && <td>{formatMoney(point.cost ?? '0', currency)}</td>}
              {withProfit && <td>{formatMoney(point.profit, currency)}</td>}
              <td>{point.invoices}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Two series, so identity is named here rather than left to colour
          memory alone, with each series' total for the window beside it. */}
      <div aria-hidden className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-2">
        <LegendTotal color={CHART.BAR} label="Sales" value={formatMoney(totals.revenue, currency)} />
        {totals.profit !== undefined && (
          <LegendTotal color={CHART.PROFIT} label="Profit" value={formatMoney(totals.profit, currency)} />
        )}
      </div>

      <div className="h-64 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART.PROFIT} stopOpacity={0.28} />
                <stop offset="100%" stopColor={CHART.PROFIT} stopOpacity={0} />
              </linearGradient>
            </defs>

            {/* Horizontal only, solid hairline: a grid is scaffolding, not data. */}
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />

            <XAxis
              dataKey="date"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              // A tick per day is unreadable at 30 and 90 days, so they thin out
              // as the window grows.
              interval={days <= 7 ? 0 : days <= 30 ? 4 : 14}
              tickFormatter={(value: string) => value.slice(5).replace('-', '/')}
              minTickGap={8}
            />
            <YAxis
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={64}
              tickFormatter={(value: number) => compactNumber(value)}
            />

            <Tooltip
              cursor={{ fill: CHART.GRID, fillOpacity: 0.7 }}
              content={({ active, payload, label }) => (
                <SalesTooltip active={active} payload={payload} label={label} currency={currency} withProfit={withProfit} />
              )}
            />

            <Bar dataKey="revenue" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false}>
              {points.map((point, index) => (
                <Cell key={point.date} fill={index === points.length - 1 ? CHART.BAR_STRONG : CHART.BAR} />
              ))}
            </Bar>
            <Area
              type="monotone"
              dataKey="profit"
              stroke={CHART.PROFIT}
              strokeWidth={2.5}
              fill={`url(#${gradientId})`}
              // No dot per point — the tooltip carries the values. The active dot
              // is 9px across so it is a comfortable target.
              dot={false}
              activeDot={{ r: 4.5, fill: CHART.SURFACE, stroke: CHART.PROFIT, strokeWidth: 2.5 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Direct-labelled selectively: the peak, not every point. */}
      {hasSales && busiest && (
        <p className="mt-2 text-xs text-ink-muted">
          Busiest day {formatDate(busiest.date)}: {formatMoney(busiest.total, currency)} across {busiest.invoices}{' '}
          invoice{busiest.invoices === 1 ? '' : 's'}
        </p>
      )}
    </figure>
  );
}

function LegendTotal({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <span className="block">
      <span className="flex items-center gap-1.5 text-caption font-medium text-ink-muted">
        <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: color }} />
        {label}
      </span>
      <span className="mt-0.5 block text-[0.9375rem] font-bold tracking-tight text-ink tabular">{value}</span>
    </span>
  );
}

function SalesTooltip({
  active,
  payload,
  label,
  currency,
  withProfit,
}: ChartTooltipProps & { currency: string; withProfit: boolean }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as { total: string; cost: string; profit: string; invoices: number } | undefined;
  if (!point) return null;

  const CHART_DATA_ROWS: { label: string; value: string; color?: string }[] = [
    { label: 'Revenue', value: formatMoney(point.total, currency) },
    ...(withProfit
      ? [
          { label: 'Cost', value: formatMoney(point.cost, currency) },
          { label: 'Profit', value: formatMoney(point.profit, currency) },
        ]
      : []),
  ];

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{formatDate(String(label))}</p>
      <dl className="mt-1.5 grid grid-cols-1 gap-0.5">
        {CHART_DATA_ROWS.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular font-semibold text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-muted-foreground">
        {point.invoices} invoice{point.invoices === 1 ? '' : 's'}
      </p>
    </div>
  );
}

/** Keeps the y-axis narrow without dropping precision from the tooltip. */
function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
