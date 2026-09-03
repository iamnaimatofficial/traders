import { useId } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDate, formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Daily sales over the selected window.
 *
 * One measure, one hue, one axis. Invoice count is deliberately *not* plotted
 * alongside revenue: two scales on one plot would invent a relationship the data
 * does not contain. The count is available on hover instead.
 *
 * Days with no trade arrive from the server as explicit zeroes, so the line sits
 * on the baseline rather than jumping across a gap and implying sales that never
 * happened.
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
    value: Number(point.total),
  }));
  // `reduce` over a possibly-empty array needs a guard rather than a non-null
  // assertion: a window with no data is a normal state, not an impossible one.
  const busiest =
    points.length > 0 ? points.reduce((best, point) => (point.value > best.value ? point : best)) : undefined;
  const total = points.reduce((sum, point) => sum + point.value, 0);
  const hasSales = total > 0;

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Daily sales for the last {days} days, totalling {formatMoney(String(total), currency)}.
      </figcaption>

      {/* Recharts renders SVG that a screen reader cannot read as data, so the
          same numbers are available as a table. */}
      <table className="sr-only">
        <caption>Daily sales for the last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Sales</th>
            <th scope="col">Invoices</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDate(point.date)}</th>
              <td>{formatMoney(point.total, currency)}</td>
              <td>{point.invoices}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="h-64 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
              dataKey="value"
              stroke={CHART.DATA}
              strokeWidth={2}
              fill={`url(#${gradientId})`}
              // No dot per point — the tooltip carries the values. The active dot
              // is 8px across so it is a comfortable target.
              dot={false}
              activeDot={{
                r: 4,
                fill: CHART.DATA,
                stroke: CHART.SURFACE,
                strokeWidth: 2,
              }}
              isAnimationActive={false}
            />
          </AreaChart>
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

function SalesTooltip({ active, payload, label, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as { total: string; invoices: number } | undefined;
  if (!point) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{formatDate(String(label))}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(point.total, currency)}</p>
      <p className="text-muted-foreground">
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
