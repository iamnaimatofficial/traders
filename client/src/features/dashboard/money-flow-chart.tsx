import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateKey, formatDayMonthKey, formatMoney } from '@/lib/format';
import { compactNumber, useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { MoneyInsight } from './dashboard.api';
import { LegendKey } from './dashboard-parts';

type Week = MoneyInsight['flow'][number];

/**
 * Money in against money out for each week of the period, side by side: emerald
 * for what customers paid, rose for what went to suppliers and expenses. Weeks
 * start on Monday and include the empty ones, so a quiet week shows as one.
 */
export function MoneyFlowChart({ flow, currency, days }: { flow: Week[]; currency: string; days: number }) {
  const CHART = useChartTheme();
  const points = flow.map((week) => ({ ...week, inValue: Number(week.moneyIn), outValue: Number(week.moneyOut) }));

  return (
    <figure className="m-0">
      <figcaption className="sr-only">Money in and out each week of the last {days} days.</figcaption>
      <table className="sr-only">
        <caption>Money in and out by week, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Week starting</th>
            <th scope="col">Money in</th>
            <th scope="col">Money out</th>
          </tr>
        </thead>
        <tbody>
          {flow.map((week) => (
            <tr key={week.weekStart}>
              <th scope="row">{formatDateKey(week.weekStart)}</th>
              <td>{formatMoney(week.moneyIn, currency)}</td>
              <td>{formatMoney(week.moneyOut, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="h-60 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={3} barCategoryGap="24%">
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />
            <XAxis
              dataKey="weekStart"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              tickFormatter={(value: string) => formatDayMonthKey(value)}
              // Every week fits on 30 days; on 90, every other one does.
              interval={points.length > 8 ? 1 : 0}
            />
            <YAxis
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={(value: number) => compactNumber(value)}
            />
            <Tooltip
              cursor={{ fill: CHART.GRID, fillOpacity: 0.6 }}
              content={({ active, payload }) => <WeekTooltip active={active} payload={payload} currency={currency} />}
            />
            <Bar dataKey="inValue" fill={CHART.PROFIT} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar dataKey="outValue" fill={CHART.EXPENSE} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p aria-hidden className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-caption text-ink-muted">
        <LegendKey colour={CHART.PROFIT}>Money in, from customers</LegendKey>
        <LegendKey colour={CHART.EXPENSE}>Money out, to suppliers and expenses</LegendKey>
      </p>
    </figure>
  );
}

function WeekTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  const week = payload?.[0]?.payload as Week | undefined;
  if (!active || !week) return null;
  return (
    <div className="rounded-lg border border-line bg-surface-raised px-3 py-2 text-caption shadow-lg">
      <p className="font-semibold text-ink">Week of {formatDayMonthKey(week.weekStart)}</p>
      <p className="text-success tabular">In {formatMoney(week.moneyIn, currency)}</p>
      <p className="text-danger tabular">Out {formatMoney(week.moneyOut, currency)}</p>
    </div>
  );
}
