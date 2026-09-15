import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney, formatQuantity } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { DashboardCharts } from './dashboard.api';

/**
 * Best-selling products by revenue over the selected window.
 *
 * Horizontal because product names are long: rotated labels on a vertical bar
 * chart are the usual way this goes wrong.
 *
 * Every bar is the same colour. Shading them by rank would encode length twice
 * — the bar already shows which is biggest — and these categories have no
 * natural order for a ramp to represent.
 */
export function TopProductsChart({
  data,
  currency,
  days,
}: {
  data: DashboardCharts['topProducts'];
  currency: string;
  days: number;
}) {
  const CHART = useChartTheme();
  const AXIS_TICK = CHART.AXIS_TICK;

  const bars = data.map((product) => ({
    ...product,
    value: Number(product.revenue),
  }));

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        The {bars.length} best-selling products by revenue over the last {days} days.
      </figcaption>

      <table className="sr-only">
        <caption>Best-selling products, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Quantity sold</th>
            <th scope="col">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((product) => (
            <tr key={product.productId}>
              <th scope="row">{product.name}</th>
              <td>{formatQuantity(product.quantity)}</td>
              <td>{formatMoney(product.revenue, currency)}</td>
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
              dataKey="name"
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={150}
              tickFormatter={(value: string) => (value.length > 22 ? `${value.slice(0, 21)}…` : value)}
            />

            <Tooltip
              cursor={{ fill: CHART.DATA, fillOpacity: 0.06 }}
              content={({ active, payload }) => (
                <ProductTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Bar
              dataKey="value"
              fill={CHART.DATA}
              // Rounded on the data end only; the baseline end stays square so
              // the bar reads as anchored to zero.
              radius={[0, 4, 4, 0]}
              // A 2px gap of surface between bars rather than a border on each.
              barSize={18}
              isAnimationActive={false}
            >
              {bars.map((product) => (
                <Cell key={product.productId} fill={CHART.DATA} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Few enough bars that labelling each is readable rather than noise, and
          it puts the exact figure beside the mark without a hover. */}
      <ol className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((product) => (
          <li key={product.productId} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="truncate text-muted-foreground">
              <span className="font-mono">{product.sku}</span> · {formatQuantity(product.quantity)} sold
            </span>
            <span className="tabular shrink-0 font-medium text-foreground">
              {formatMoney(product.revenue, currency)}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function ProductTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const product = payload[0]?.payload as { name: string; sku: string; quantity: string; revenue: string } | undefined;
  if (!product) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{product.name}</p>
      <p className="font-mono text-muted-foreground">{product.sku}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(product.revenue, currency)}</p>
      <p className="text-muted-foreground">{formatQuantity(product.quantity)} sold</p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
