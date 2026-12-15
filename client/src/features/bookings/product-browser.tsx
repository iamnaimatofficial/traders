import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { ProductImage } from '@/components/ui/product-image';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatMoney, formatQuantity } from '@/lib/format';
import { searchProducts } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';

/**
 * The catalogue as a booker shows it to a shopkeeper: large pictures to tap, or
 * a tighter table for somebody who knows the names.
 */

type View = 'grid' | 'table';

const VIEW_KEY = 'naimat.booking.view';
/** How many products are drawn before "Show more": a phone should not build two thousand tiles. */
const PAGE = 60;

const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'grid';
  } catch {
    return 'grid';
  }
};

const inStock = (product: ProductOption) => Number(product.currentStock) > 0;

const stockText = (product: ProductOption) => `${formatQuantity(product.currentStock)} ${product.unit}`;

export interface ProductBrowserProps {
  products: readonly ProductOption[];
  currency: string;
  onPick: (product: ProductOption) => void;
  /** What is already in the order, per product, in words: "2 carton, 3 pcs". */
  inOrder: ReadonlyMap<string, string>;
}

export function ProductBrowser({ products, currency, onPick, inOrder }: ProductBrowserProps) {
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('');
  const [view, setView] = useState<View>(readView);
  const [shown, setShown] = useState(PAGE);
  const list = useRef<HTMLDivElement>(null);

  /** A new search or category starts from its first product. */
  const restart = () => {
    setShown(PAGE);
    if (list.current) list.current.scrollTop = 0;
  };

  const chooseView = (next: View) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private browsing: the choice just lasts for this visit.
    }
  };

  // Only what can be sold today. The list arrives with the active products;
  // the ones with an empty shelf are left out here, saved copy and all.
  const sellable = useMemo(() => products.filter(inStock), [products]);

  const categories = useMemo(() => {
    const names = new Map<string, string>();
    for (const product of sellable) {
      if (product.category) names.set(product.category.id, product.category.name);
    }
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [sellable]);

  const matching = useMemo(
    () => searchProducts(sellable, term).filter((product) => !category || product.category?.id === category),
    [sellable, term, category],
  );
  const visible = matching.slice(0, shown);

  return (
    <section aria-label="Products" className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
          <Input
            type="search"
            aria-label="Search products"
            placeholder="Search products"
            className="pl-9"
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
              restart();
            }}
          />
        </div>
        <SegmentedControl<View>
          label="How to show products"
          size="md"
          value={view}
          onChange={chooseView}
          options={[
            { value: 'grid', label: 'Grid' },
            { value: 'table', label: 'Table' },
          ]}
        />
      </div>

      {categories.length > 1 && (
        <div role="group" aria-label="Category" className="flex shrink-0 gap-2 overflow-x-auto [scrollbar-width:none]">
          {[['', 'All'] as const, ...categories].map(([id, name]) => (
            <button
              key={id || 'all'}
              type="button"
              aria-pressed={category === id}
              onClick={() => {
                setCategory(id);
                restart();
              }}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-body-sm font-medium transition',
                category === id ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface text-ink-muted hover:text-ink',
              )}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* The only part of the catalogue that scrolls: search and categories stay put. */}
      <div ref={list} data-scroll className="slim-scroll relative min-h-0 flex-1 overflow-y-auto p-0.5">
      {sellable.length === 0 ? (
        <EmptyState compact description="Nothing is in stock at the moment." />
      ) : matching.length === 0 ? (
        <EmptyState compact description="No product matches. Try another word or category." />
      ) : view === 'grid' ? (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
          {visible.map((product) => (
            <li key={product.id} className="grid grid-cols-1">
              <button
                type="button"
                onClick={() => onPick(product)}
                className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-2 text-left shadow-xs transition hover:border-brand disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line"
              >
                <ProductImage src={product.imagePath} className="h-24 w-full sm:h-28" />
                <span className="line-clamp-2 text-body-sm font-semibold text-ink">{product.name}</span>
                <span className="tabular text-body-sm text-ink">
                  {formatMoney(product.sellingPrice, currency)} / {product.unit}
                </span>
                <span className="text-caption text-ink-muted">
                  {stockText(product)}
                  {(product.units?.length ?? 0) > 0 && ` · also ${product.units.map((unit) => unit.unitName).join(', ')}`}
                </span>
                {inOrder.has(product.id) && (
                  <span className="rounded-md bg-success-surface px-2 py-0.5 text-caption font-semibold text-success">
                    In order: {inOrder.get(product.id)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-body-sm">
            <thead>
              <tr className="border-b border-line text-left text-ink-muted">
                <th className="px-3 py-2 font-medium">Product</th>
                <th className="px-3 py-2 text-right font-medium">Price</th>
                <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Stock</th>
                <th className="px-3 py-2">
                  <span className="sr-only">Add</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visible.map((product) => (
                <tr key={product.id}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <ProductImage src={product.imagePath} size="md" />
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink">{product.name}</span>
                        {inOrder.has(product.id) && (
                          <span className="block text-caption text-success">In order: {inOrder.get(product.id)}</span>
                        )}
                      </span>
                    </div>
                  </td>
                  <td className="tabular whitespace-nowrap px-3 py-2 text-right">
                    {formatMoney(product.sellingPrice, currency)}
                  </td>
                  <td className="tabular hidden whitespace-nowrap px-3 py-2 text-right sm:table-cell">{stockText(product)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onPick(product)}
                      aria-label={`Add ${product.name}`}
                    >
                      Add
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {matching.length > visible.length && (
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setShown((count) => count + PAGE)}>
          Show more ({matching.length - visible.length} left)
        </Button>
      )}
      </div>
    </section>
  );
}
