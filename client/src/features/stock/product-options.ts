import { apiList } from '@/lib/api';

/**
 * Active products as picker options.
 *
 * Read from the product endpoint rather than duplicated here, so the option list
 * and the catalogue can never disagree about what exists.
 */
export interface ProductOption {
  id: string;
  name: string;
  sku: string;
  unit: string;
  currentStock: string;
  /** Catalogue price, used to pre-fill an invoice line. */
  sellingPrice: string;
  /** Present on the product record; what a scanner types. */
  barcode: string | null;
}

export const activeProductOptionsQueryKey = ['products', 'options'] as const;

/**
 * The server caps `pageSize` at 100, and this used to request exactly one page.
 * That was not a display limit: a shop with more than 100 active products simply
 * could not sell the ones past the first page, because they never appeared in
 * the invoice picker. The pages are walked instead.
 *
 * The ceiling exists so a runaway catalogue cannot pull an unbounded list into
 * the browser; 20 pages is 2,000 products, well past anything this MVP targets,
 * and the sale screen's scan box searches the server directly so nothing is
 * unreachable even beyond it.
 */
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export async function fetchActiveProductOptions(signal?: AbortSignal): Promise<ProductOption[]> {
  const first = await apiList<ProductOption>('/products', {
    signal,
    query: { status: 'active', pageSize: PAGE_SIZE, page: 1 },
  });

  const options = [...first.data];
  const pages = Math.min(first.meta.pageCount, MAX_PAGES);

  for (let page = 2; page <= pages; page += 1) {
    const next = await apiList<ProductOption>('/products', {
      signal,
      query: { status: 'active', pageSize: PAGE_SIZE, page },
    });
    options.push(...next.data);
  }

  return options;
}

/**
 * Finds the product a scanned or typed term refers to.
 *
 * Barcode first, then SKU, then a unique name match — the order a counter works
 * in. An ambiguous name returns nothing rather than guessing, because picking
 * the wrong product silently is worse than asking again.
 */
export function matchProduct(options: readonly ProductOption[], term: string): ProductOption | undefined {
  const needle = term.trim().toLowerCase();
  if (!needle) return undefined;

  const byBarcode = options.find((option) => option.barcode?.toLowerCase() === needle);
  if (byBarcode) return byBarcode;

  const bySku = options.find((option) => option.sku.toLowerCase() === needle);
  if (bySku) return bySku;

  const byName = options.filter((option) => option.name.toLowerCase().includes(needle));
  return byName.length === 1 ? byName[0] : undefined;
}
