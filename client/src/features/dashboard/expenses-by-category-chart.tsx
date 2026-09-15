import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardProfitSummary } from './dashboard.api';

/** Categories beyond this many are folded into one "Other" bar. */
const MAX_CATEGORIES = 6;

/**
 * Where the money went, over the selected window.
 *
 * Horizontal, like the top-products chart it sits beside — the two read as a
 * pair: what came in on the left, what went out on the right. Every bar is
 * the same hue, distinct from the revenue chart's, so "expense" reads as its
 * own kind of measurement rather than a second ranking of the same thing.
 * Shading bars by rank would encode the length twice.
 */
export function ExpensesByCategoryChart({
  data,
  currency,
  days,
}: {
  data: DashboardProfitSummary['byCategory'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();
  const AXIS_TICK = CHART.AXIS_TICK;

  const bars = foldIntoOther(data).map((category) => ({ ...category, value: Number(category.amount) }));
  const total = data.reduce((sum, category) => sum + Number(category.amount), 0);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Expenses by category over the last {days} days, totalling {formatMoney(String(total), currency)}.
      </figcaption>

      <table className="sr-only">
        <caption>Expenses by category, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Recorded</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((category) => (
            <tr key={category.categoryId}>
              <th scope="row">{category.categoryName}</th>
              <td>{category.count}</td>
              <td>{formatMoney(category.amount, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ height: Math.max(160, bars.length * 44) }} className="w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={bars} layout="vertical" margin={{ top: 4, right: 56, bottom: 0, left: 0 }}>
            {/* Vertical only: the grid should run along the measured axis. */}
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} horizontal={false} />

            <XAxis
              type="number"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              tickFormatter={(value: number) => compactNumber(value)}
            />
            <YAxis
              type="category"
              dataKey="categoryName"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={150}
              tickFormatter={(value: string) => (value.length > 22 ? `${value.slice(0, 21)}…` : value)}
            />

            <Tooltip
              cursor={{ fill: CHART.EXPENSE, fillOpacity: 0.06 }}
              content={({ active, payload }) => (
                <CategoryTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Bar
              dataKey="value"
              fill={CHART.EXPENSE}
              // Rounded on the data end only; the baseline end stays square so
              // the bar reads as anchored to zero.
              radius={[0, 4, 4, 0]}
              barSize={18}
              isAnimationActive={false}
            >
              {bars.map((category) => (
                <Cell key={category.categoryId} fill={CHART.EXPENSE} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Few enough bars that labelling each is readable rather than noise. */}
      <ol className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((category) => (
          <li key={category.categoryId} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="truncate text-muted-foreground">
              {category.categoryName} · {category.count} recorded
            </span>
            <span className="tabular shrink-0 font-medium text-foreground">
              {formatMoney(category.amount, currency)}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

/** Keeps the chart's height predictable when a business has many categories. */
function foldIntoOther(
  data: DashboardProfitSummary['byCategory'],
): DashboardProfitSummary['byCategory'] {
  if (data.length <= MAX_CATEGORIES) return data;

  const kept = data.slice(0, MAX_CATEGORIES - 1);
  const rest = data.slice(MAX_CATEGORIES - 1);
  const otherAmount = rest.reduce((sum, category) => sum + Number(category.amount), 0);
  const otherCount = rest.reduce((sum, category) => sum + category.count, 0);

  return [
    ...kept,
    { categoryId: 'other', categoryName: `Other (${rest.length})`, amount: otherAmount.toFixed(2), count: otherCount },
  ];
}

function CategoryTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const category = payload[0]?.payload as { categoryName: string; amount: string; count: number } | undefined;
  if (!category) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{category.categoryName}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(category.amount, currency)}</p>
      <p className="text-muted-foreground">
        {category.count} expense{category.count === 1 ? '' : 's'} recorded
      </p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
