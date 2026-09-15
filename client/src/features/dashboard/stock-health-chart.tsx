import { useMemo } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { CheckCircle2, AlertTriangle, PackageX } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { readToken } from '@/lib/theme-tokens';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/cn';
import type { ChartTooltipProps } from './chart-theme';

export interface StockHealthData {
  inStock: number;
  lowStock: number;
  outOfStock: number;
}

/**
 * The catalogue's stock health, as a status breakdown rather than an identity
 * one — "in stock", "low" and "out" are states a product is *in*, not
 * interchangeable categories, so this borrows the app's reserved status
 * colours (the same ones the badges elsewhere in the app use) instead of a
 * chart hue. Status colour never carries the fact alone: every segment is
 * repeated as an icon-and-label row below the ring.
 */
export function StockHealthChart({ data }: { data: StockHealthData }) {
  // Resolved in JS, so it must be recomputed when the theme flips; see the note
  // in `chart-theme.ts`.
  const { resolved } = useTheme();
  const COLOR = useMemo(
    () => ({
      good: readToken('--success', '152 56% 25%'),
      goodWash: readToken('--success', '152 56% 25%', 0.14),
      warning: readToken('--warning', '30 88% 30%'),
      warningWash: readToken('--warning', '30 88% 30%', 0.14),
      danger: readToken('--danger', '2 66% 40%'),
      dangerWash: readToken('--danger', '2 66% 40%', 0.14),
      grid: readToken('--chart-grid', '229 18% 92%'),
    }),
    // Depends on the document's computed style, which the rule cannot see;
    // `resolved` is the observable proxy for it changing. See `chart-theme.ts`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolved],
  );

  const total = data.inStock + data.lowStock + data.outOfStock;

  const segments = [
    { id: 'inStock', label: 'In stock', value: data.inStock, color: COLOR.good, wash: COLOR.goodWash, icon: CheckCircle2 },
    { id: 'lowStock', label: 'Low stock', value: data.lowStock, color: COLOR.warning, wash: COLOR.warningWash, icon: AlertTriangle },
    { id: 'outOfStock', label: 'Out of stock', value: data.outOfStock, color: COLOR.danger, wash: COLOR.dangerWash, icon: PackageX },
  ];
  // A slice with no products would draw as nothing anyway; dropping it up
  // front keeps the legend from listing a zero as if it were a fact worth a row.
  const present = segments.filter((segment) => segment.value > 0);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Stock health across {total} active product{total === 1 ? '' : 's'}: {data.inStock} in stock, {data.lowStock}{' '}
        low, {data.outOfStock} out of stock.
      </figcaption>

      <table className="sr-only">
        <caption>Stock health</caption>
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col">Products</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((segment) => (
            <tr key={segment.id}>
              <th scope="row">{segment.label}</th>
              <td>{segment.value}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {total === 0 ? (
        <p className="grid grid-cols-1 h-40 place-items-center text-center text-sm text-muted-foreground">
          No active products yet.
        </p>
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-6" aria-hidden>
          <div className="relative h-36 w-36 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip content={({ active, payload }) => <StockTooltip active={active} payload={payload} />} />
                <Pie
                  data={present}
                  dataKey="value"
                  nameKey="label"
                  innerRadius={44}
                  outerRadius={64}
                  // A thin ring of surface between segments, so adjoining
                  // colours never bleed into one another at the seam.
                  paddingAngle={present.length > 1 ? 3 : 0}
                  stroke={COLOR.grid}
                  strokeWidth={1}
                  isAnimationActive={false}
                >
                  {present.map((segment) => (
                    <Cell key={segment.id} fill={segment.color} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid grid-cols-1 place-items-center">
              <span className="tabular text-h2 font-semibold text-ink">{total}</span>
              <span className="sr-only">active products</span>
            </div>
          </div>

          <ul className="grid grid-cols-1 w-full gap-2">
            {segments.map((segment) => (
              <StockLegendRow key={segment.id} {...segment} total={total} />
            ))}
          </ul>
        </div>
      )}
    </figure>
  );
}

function StockLegendRow({
  label,
  value,
  color,
  wash,
  icon: Icon,
  total,
}: {
  label: string;
  value: number;
  color: string;
  wash: string;
  icon: LucideIcon;
  total: number;
}) {
  const share = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <li className={cn('flex items-center gap-2.5 text-sm', value === 0 && 'opacity-50')}>
      <span
        className="grid grid-cols-1 h-6 w-6 shrink-0 place-items-center rounded-full"
        style={{ backgroundColor: wash, color }}
      >
        <Icon aria-hidden className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
      <span className="tabular font-semibold text-foreground">{value}</span>
      <span className="tabular w-10 shrink-0 text-right text-xs text-muted-foreground">{share}%</span>
    </li>
  );
}

function StockTooltip({ active, payload }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  const segment = payload[0]?.payload as { label: string; value: number } | undefined;
  if (!segment) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{segment.label}</p>
      <p className="tabular font-semibold text-foreground">
        {segment.value} product{segment.value === 1 ? '' : 's'}
      </p>
    </div>
  );
}
