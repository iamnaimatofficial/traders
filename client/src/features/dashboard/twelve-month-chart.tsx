import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney, formatMonthKey, formatShare } from '@/lib/format';
import { compactNumber, useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { SalesInsight } from './dashboard.api';
import { LegendKey, PanelFigure } from './dashboard-parts';

type Month = SalesInsight['months'][number];

/**
 * Sales and gross profit for each of the last twelve months, oldest first.
 *
 * Sales are bars in a navy tint, this month (still running) in solid navy so it
 * is never read as a weak month; gross profit is the emerald line, on the same
 * money axis because it is a share of the same money.
 */
export function TwelveMonthChart({ months, currency }: { months: Month[]; currency: string }) {
  const CHART = useChartTheme();
  // Without costs the server sends no profit, and the chart is sales alone.
  const withProfit = months.some((month) => month.grossProfit !== undefined);
  const heading = withProfit ? 'Sales and gross profit' : 'Sales';
  const points = months.map((month) => ({ ...month, salesValue: Number(month.sales), profitValue: Number(month.grossProfit) }));
  const current = points.at(-1);
  const best = points.reduce<(typeof points)[number] | undefined>(
    (top, point) => (top === undefined || point.salesValue > top.salesValue ? point : top),
    undefined,
  );

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        {heading} for each of the last twelve months
        {current ? `, ${formatMonthKey(current.month, 'long')} to date` : ''}.
      </figcaption>
      <table className="sr-only">
        <caption>
          {heading} by month, last twelve months
        </caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Sales</th>
            {withProfit && <th scope="col">Gross profit</th>}
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.month}>
              <th scope="row">{formatMonthKey(point.month, 'long')}</th>
              <td>{formatMoney(point.sales, currency)}</td>
              {withProfit && <td>{formatMoney(point.grossProfit ?? '0', currency)}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-3">
        {current && (
          <PanelFigure label={`${formatMonthKey(current.month, 'long')} so far`}>
            {formatMoney(current.sales, currency)}
          </PanelFigure>
        )}
        {best && best.salesValue > 0 && (
          <PanelFigure label="Best month">
            {formatMonthKey(best.month, 'long')}, {formatMoney(best.sales, currency)}
          </PanelFigure>
        )}
      </dl>

      <div className="h-60 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />
            <XAxis
              dataKey="month"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              interval={0}
              tickFormatter={(value: string) => formatMonthKey(value)}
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
              content={({ active, payload }) => <MonthTooltip active={active} payload={payload} currency={currency} />}
            />
            <Bar dataKey="salesValue" radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={false}>
              {points.map((point, index) => (
                <Cell key={point.month} fill={index === points.length - 1 ? CHART.BAR_STRONG : CHART.BAR} />
              ))}
            </Bar>
            {withProfit && (
              <Line
                type="monotone"
                dataKey="profitValue"
                stroke={CHART.PROFIT}
                strokeWidth={2.4}
                dot={{ r: 2.5, fill: CHART.PROFIT, strokeWidth: 0 }}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p aria-hidden className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-caption text-ink-muted">
        <LegendKey colour={CHART.BAR}>Sales</LegendKey>
        <LegendKey colour={CHART.BAR_STRONG}>This month so far</LegendKey>
        {withProfit && (
          <LegendKey colour={CHART.PROFIT} line>
            Gross profit
          </LegendKey>
        )}
      </p>
    </figure>
  );
}

function MonthTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  const point = payload?.[0]?.payload as Month | undefined;
  if (!active || !point) return null;
  const margin = point.grossProfit === undefined ? null : formatShare(point.grossProfit, point.sales);
  return (
    <div className="rounded-lg border border-line bg-surface-raised px-3 py-2 text-caption shadow-lg">
      <p className="font-semibold text-ink">{formatMonthKey(point.month, 'long')}</p>
      <p className="text-ink tabular">Sales {formatMoney(point.sales, currency)}</p>
      {point.grossProfit !== undefined && (
        <p className="text-ink-muted tabular">
          Gross profit {formatMoney(point.grossProfit, currency)}
          {margin && Number(point.grossProfit) > 0 ? `, ${margin} margin` : ''}
        </p>
      )}
    </div>
  );
}
