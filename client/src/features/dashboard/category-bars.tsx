import { cn } from '@/lib/cn';
import { countOf, formatMoney, formatPercent } from '@/lib/format';
import type { SalesInsight } from './dashboard.api';

type Category = SalesInsight['categories'][number];

/** Enough to see where the money comes from without the list outgrowing its neighbour. */
const SHOWN = 8;

/**
 * Sales by product category, biggest first, each bar drawn against the biggest.
 * Under each, what it left after the cost of the goods and its margin; a
 * category sold at a loss shows its margin in red, with the minus sign.
 */
export function CategoryBars({ categories, currency }: { categories: Category[]; currency: string }) {
  const shown = categories.slice(0, SHOWN);
  const more = categories.length - shown.length;
  const leader = Number(shown[0]?.sales ?? 0) || 1;

  return (
    <>
      <ol aria-label="Categories, biggest first">
        {shown.map((category) => {
          const loss = category.margin != null && Number(category.margin) < 0;
          return (
            <li key={category.categoryId} className="border-t border-line-subtle px-5 py-3 first:border-t-0">
              <span className="flex items-baseline justify-between gap-3 text-body-sm">
                <span className="min-w-0 truncate font-semibold text-ink">{category.name}</span>
                <span className="shrink-0 font-bold text-ink tabular">{formatMoney(category.sales, currency)}</span>
              </span>
              {category.grossProfit !== undefined && (
                <span className="mt-0.5 flex items-baseline justify-between gap-3 text-caption text-ink-muted">
                  <span className="truncate">{formatMoney(category.grossProfit, currency)} gross profit</span>
                  <span className={cn('shrink-0 tabular', loss && 'font-semibold text-danger')}>
                    {category.margin == null ? 'No margin' : `${formatPercent(category.margin)} margin`}
                  </span>
                </span>
              )}
              <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-line-subtle">
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-chart-bar-strong/70 to-chart-bar-strong"
                  style={{ width: `${Math.max(2, (Number(category.sales) / leader) * 100)}%` }}
                />
              </span>
            </li>
          );
        })}
      </ol>
      {more > 0 && (
        <p className="border-t border-line-subtle px-5 py-2.5 text-caption text-ink-muted">
          And {countOf(more, 'smaller category', 'smaller categories')}.
        </p>
      )}
    </>
  );
}
