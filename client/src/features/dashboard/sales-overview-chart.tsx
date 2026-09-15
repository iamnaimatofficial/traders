import { useId } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDate, formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Daily revenue and profit over the selected window.
 *
 * Two series, one axis: both are money, on the same scale, which is what
 * makes overlaying them honest — a second y-axis for "the same unit at a
 * different scale" would be a dual-axis chart wearing a disguise. Revenue
 * stays an area (it is the quantity being measured); profit is a line, so a
 * reader can tell which of the two is a share of the other rather than a
 * second, independent amount.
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
}: {
  data: DashboardCharts['salesOverview'];
  currency: string;
  days: number;
}) {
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
        Daily revenue and profit for the last {days} days, totalling {formatMoney(String(totalRevenue), currency)} in
        revenue and {formatMoney(String(totalProfit), currency)} in profit.
      </figcaption>

      {/* Recharts renders SVG that a screen reader cannot read as data, so the
          same numbers are available as a table. */}
      <table className="sr-only">
        <caption>Daily revenue and profit for the last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Revenue</th>
            <th scope="col">Cost</th>
            <th scope="col">Profit</th>
            <th scope="col">Invoices</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDate(point.date)}</th>
              <td>{formatMoney(point.total, currency)}</td>
              <td>{formatMoney(point.cost, currency)}</td>
              <td>{formatMoney(point.profit, currency)}</td>
              <td>{point.invoices}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Two series, so identity is named here rather than left to colour
          memory alone — the four-or-fewer case still gets a direct label. */}
      <div aria-hidden className="mb-3 flex flex-wrap items-center gap-4 text-caption">
        <LegendSwatch color={CHART.DATA} label="Revenue" />
        <LegendSwatch color={CHART.PROFIT} label="Profit" line />
      </div>

      <div className="h-64 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART.DATA_FILL} stopOpacity={0.18} />
                <stop offset="100%" stopColor={CHART.DATA_FILL} stopOpacity={0.01} />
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
              cursor={{
                stroke: CHART.DATA,
                strokeWidth: 1,
                strokeOpacity: 0.4,
              }}
              content={({ active, payload, label }) => (
                <SalesTooltip active={active} payload={payload} label={label} currency={currency} />
              )}
            />

            <Area
              type="monotone"
              dataKey="revenue"
              stroke={CHART.DATA}
              strokeWidth={2}
              fill={`url(#${gradientId})`}
              // No dot per point — the tooltip carries the values. The active dot
              // is 8px across so it is a comfortable target.
              dot={false}
              activeDot={{ r: 4, fill: CHART.DATA, stroke: CHART.SURFACE, strokeWidth: 2 }}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="profit"
              stroke={CHART.PROFIT}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: CHART.PROFIT, stroke: CHART.SURFACE, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Direct-labelled selectively: the peak, not every point. */}
      {hasSales && busiest && (
        <p className="mt-2 text-xs text-muted-foreground">
          Busiest day {formatDate(busiest.date)} · {formatMoney(busiest.total, currency)} across {busiest.invoices}{' '}
          invoice{busiest.invoices === 1 ? '' : 's'}
        </p>
      )}
    </figure>
  );
}

function LegendSwatch({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
      {line ? (
        <span className="inline-block h-0.5 w-3.5 rounded-full" style={{ backgroundColor: color }} />
      ) : (
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
      )}
      {label}
    </span>
  );
}

function SalesTooltip({ active, payload, label, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as { total: string; cost: string; profit: string; invoices: number } | undefined;
  if (!point) return null;

  const CHART_DATA_ROWS: { label: string; value: string; color?: string }[] = [
    { label: 'Revenue', value: formatMoney(point.total, currency) },
    { label: 'Cost', value: formatMoney(point.cost, currency) },
    { label: 'Profit', value: formatMoney(point.profit, currency) },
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
