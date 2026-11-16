import { CircleX, Package, TriangleAlert } from 'lucide-react';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatQuantity, formatShare } from '@/lib/format';
import type { ChartWindow, DashboardSummary } from './dashboard.api';
import { dashboardSearch } from './dashboard-links';
import { PanelLink, PanelRow } from './dashboard-parts';

type LowStockProduct = DashboardSummary['lowStockProducts'][number];

/** How many of the products running short the panel names. */
const URGENT = 3;

/**
 * The products that need stock first: everything already out, then the rest by
 * how little is left against its own minimum, so 4 left of a minimum of 100
 * comes before 2 left of a minimum of 3.
 */
function mostUrgent(products: LowStockProduct[], count = URGENT): LowStockProduct[] {
  const pressure = (product: LowStockProduct) => {
    const threshold = Number(product.threshold);
    return threshold > 0 ? Number(product.currentStock) / threshold : Number(product.currentStock);
  };
  return [...products]
    .sort((a, b) => {
      const outA = a.status === 'OUT_OF_STOCK' ? 0 : 1;
      const outB = b.status === 'OUT_OF_STOCK' ? 0 : 1;
      return outA - outB || pressure(a) - pressure(b) || a.name.localeCompare(b.name);
    })
    .slice(0, count);
}

const STATUSES = [
  { key: 'inStock', label: 'Well stocked', fill: 'bg-success-solid' },
  { key: 'lowStock', label: 'Low', fill: 'bg-warning-solid' },
  { key: 'outOfStock', label: 'Out', fill: 'bg-danger-solid' },
] as const;

/**
 * Stock health: how much of the catalogue is well stocked, one bar split by
 * status, and the three products that need ordering first. Status colours are
 * never alone: every segment has a named count beside it, and every product a
 * written status.
 */
export function StockHealthPanel({
  summary,
  days,
  className,
}: {
  summary: DashboardSummary;
  days: ChartWindow;
  className?: string;
}) {
  const { stock, lowStockProducts } = summary;
  const total = stock.inStock + stock.lowStock + stock.outOfStock;
  const urgent = mostUrgent(lowStockProducts);

  return (
    <Card className={cn('overflow-hidden', className)}>
      <CardHeader
        title="Stock health"
        description="Every active product, by status."
        icon={Package}
        tint="emerald"
        actions={
          <PanelLink to={{ search: dashboardSearch('stock', days) }} replace>
            Stock tab
          </PanelLink>
        }
      />
      {total === 0 ? (
        <CardBody>
          <EmptyState
            compact
            title="No active products yet"
            description="Add a product and its stock health will appear here."
          />
        </CardBody>
      ) : (
        <>
          <figure className="m-0 px-5 pb-4 pt-4">
            <figcaption className="sr-only">
              Stock health across {total} active product{total === 1 ? '' : 's'}: {stock.inStock} well stocked,{' '}
              {stock.lowStock} low, {stock.outOfStock} out of stock.
            </figcaption>
            <p aria-hidden className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-[1.75rem] font-extrabold leading-none tracking-[-0.03em] text-ink tabular">
                {formatShare(stock.inStock, total)}
              </span>
              <span className="text-body-sm text-ink-muted">
                of {total} active product{total === 1 ? ' is' : 's are'} well stocked
              </span>
            </p>
            <div aria-hidden className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-line-subtle">
              {STATUSES.map(({ key, fill }) =>
                stock[key] > 0 ? (
                  <span key={key} className={cn('h-full', fill)} style={{ width: `${(stock[key] / total) * 100}%` }} />
                ) : null,
              )}
            </div>
            <ul aria-hidden className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-muted">
              {STATUSES.map(({ key, label, fill }) => (
                <li key={key} className="inline-flex items-center gap-1.5">
                  <span className={cn('h-2.5 w-2.5 rounded-[3px]', fill)} />
                  {label} <span className="font-bold text-ink tabular">{stock[key]}</span>
                </li>
              ))}
            </ul>
          </figure>

          <div className="border-t border-line-subtle px-5 pb-1.5 pt-3">
            <h3 className="text-xs font-semibold text-ink-muted">Most urgent</h3>
          </div>
          {urgent.length === 0 ? (
            <div className="px-5 pb-4">
              <EmptyState compact title="Everything is stocked" description="No product is below its low-stock threshold." />
            </div>
          ) : (
            <div data-slot="urgent">
              {urgent.map((product) => {
                const out = product.status === 'OUT_OF_STOCK';
                return (
                  <PanelRow
                    key={product.productId}
                    icon={out ? CircleX : TriangleAlert}
                    tint={out ? 'rose' : 'amber'}
                    label={product.name}
                    note={
                      out
                        ? `None left, minimum ${formatQuantity(product.threshold)}`
                        : `${formatQuantity(product.currentStock)} ${product.unit} left, minimum ${formatQuantity(product.threshold)}`
                    }
                    value={<Badge tone={out ? 'danger' : 'warning'}>{out ? 'Out of stock' : 'Low stock'}</Badge>}
                    to="/stock"
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
