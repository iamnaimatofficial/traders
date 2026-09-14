import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateNumeric, formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Money actually received from customers, day by day.
 *
 * Deliberately a separate chart from revenue rather than a second line on it.
 * They are different quantities that happen to share a unit: revenue is what was
 * billed, this is what arrived — and for a shop that sells on credit the gap
 * between them is the whole story. Yesterday's credit settled this morning is
 * cash here and revenue there, so overlaying them would invite the reader to
 * subtract one from the other, which means nothing.
 *
 * One series, so one hue and no legend: the card's title says what is plotted.
 */
export function CashCollectedChart({
  data,
  currency,
  days,
}: {
  data: DashboardCharts['cashCollected'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();

  const points = data.map((point) => ({ ...point, value: Number(point.amount) }));
  const total = points.reduce((sum, point) => sum + point.value, 0);
  const best = points.reduce<(typeof points)[number] | null>(
    (top, point) => (top === null || point.value > top.value ? point : top),
    null,
  );

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Money received from customers on each of the last {days} days, totalling{' '}
        {formatMoney(total.toFixed(2), currency)}.
      </figcaption>

      {/* The table-view twin. Every value the chart draws is reachable without
          colour, hover or a pointer. */}
      <table className="sr-only">
        <caption>Money received, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Received</th>
            <th scope="col">Receipts</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDateNumeric(point.date)}</th>
              <td>{formatMoney(point.amount, currency)}</td>
              <td>{point.receipts}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="h-56 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <defs>
              {/* A wash under the line, not a block: the fill fades out so the
                  line stays the thing being read. */}
              <linearGradient id="cash-collected-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART.DATA} stopOpacity={0.18} />
                <stop offset="100%" stopColor={CHART.DATA} stopOpacity={0.01} />
              </linearGradient>
            </defs>

            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />

            <XAxis
              dataKey="date"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              minTickGap={24}
              tickFormatter={(value: string) => formatDateNumeric(value).slice(0, 5)}
            />
            <YAxis
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={compactNumber}
            />

            <Tooltip
              cursor={{ stroke: CHART.GRID, strokeWidth: 1 }}
              content={({ active, payload }) => (
                <CashTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Area
              type="monotone"
              dataKey="value"
              stroke={CHART.DATA}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="url(#cash-collected-fill)"
              // A dot per day would be a number on every point in mark form.
              // The hover layer carries the individual days.
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: CHART.SURFACE }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Two direct labels rather than one per point: the total, and the single
          best day. Selective labelling is what keeps labels worth reading. */}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">Collected</dt>
          <dd className="tabular font-semibold text-foreground">{formatMoney(total.toFixed(2), currency)}</dd>
        </div>
        {best && best.value > 0 && (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Best day</dt>
            <dd className="tabular font-medium text-foreground">
              {formatDateNumeric(best.date)} · {formatMoney(best.amount, currency)}
            </dd>
          </div>
        )}
      </dl>
    </figure>
  );
}

function CashTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as { date: string; amount: string; receipts: number } | undefined;
  if (!point) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{formatDateNumeric(point.date)}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(point.amount, currency)}</p>
      <p className="text-muted-foreground">
        {point.receipts} receipt{point.receipts === 1 ? '' : 's'}
      </p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
