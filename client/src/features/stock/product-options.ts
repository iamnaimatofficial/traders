import { apiList } from '@/lib/api';
import type { ProductUnit } from '@/features/products/products.api';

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
  baseUnitId: string;
  /** The base unit's name — what `currentStock` is counted in. */
  unit: string;
  /** Additional selling units, each with its own conversion, price and barcode. */
  units: ProductUnit[];
  /** In the base unit. */
  currentStock: string;
  /** Catalogue price per base unit, used to pre-fill an invoice line. */
  sellingPrice: string;
  /** What a base unit last cost, used to pre-fill the cost of a stock entry. Absent in an older device copy. */
  purchasePrice?: string;
  /** Present on the product record; what a scanner types. */
  barcode: string | null;
  imagePath: string | null;
}

/**
 * One way a product can be sold: the base unit or one of its selling units,
 * flattened so a picker can list them together.
 */
export interface SellingUnit {
  unitId: string;
  unitName: string;
  /** Base units in one of this unit; `1` for the base unit itself. */
  conversion: string;
  sellingPrice: string;
  barcode: string | null;
  isBase: boolean;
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

/** Every unit a product can be sold in, base unit first. */
export function sellingUnitsOf(product: ProductOption): SellingUnit[] {
  return [
    {
      unitId: product.baseUnitId,
      unitName: product.unit,
      conversion: '1',
      sellingPrice: product.sellingPrice,
      barcode: product.barcode,
      isBase: true,
    },
    ...(product.units ?? []).map((unit) => ({
      unitId: unit.unitId,
      unitName: unit.unitName,
      conversion: unit.conversion,
      sellingPrice: unit.sellingPrice,
      barcode: unit.barcode,
      isBase: false,
    })),
  ];
}

/** The selling unit with the given id, falling back to the base unit. */
export function sellingUnitOf(product: ProductOption, unitId: string | undefined): SellingUnit {
  const units = sellingUnitsOf(product);
  return units.find((unit) => unit.unitId === unitId) ?? (units[0] as SellingUnit);
}

/**
 * How much of a product is on hand, expressed in one of its selling units.
 *
 * Display only: the server checks stock in the base unit when the sale is
 * posted. Whole units are what a cashier can actually sell, so the figure is
 * rounded down.
 */
export function availableIn(product: ProductOption, unit: SellingUnit): { quantity: number; label: string } {
  const stock = Number(product.currentStock);
  const conversion = Number(unit.conversion);
  const quantity = Number.isFinite(stock) && conversion > 0 ? (unit.isBase ? stock : Math.floor(stock / conversion)) : 0;
  return { quantity, label: `${quantity} ${unit.unitName} available` };
}

export interface ProductMatch {
  product: ProductOption;
  /** Set when the scanned code identifies a specific selling unit. */
  unitId: string | undefined;
}

/**
 * Finds the product — and, when the code says so, the unit — a scanned or
 * typed term refers to.
 *
 * A unit-level barcode comes first: it is the most specific thing a scanner
 * can say, and the cashier must not be asked to pick the unit again. Then the
 * product barcode, then SKU, then a unique name match — the order a counter
 * works in. An ambiguous name returns nothing rather than guessing, because
 * picking the wrong product silently is worse than asking again.
 */
export function matchProduct(options: readonly ProductOption[], term: string): ProductMatch | undefined {
  const needle = term.trim().toLowerCase();
  if (!needle) return undefined;

  for (const product of options) {
    const unit = (product.units ?? []).find((candidate) => candidate.barcode?.toLowerCase() === needle);
    if (unit) return { product, unitId: unit.unitId };
  }

  const byBarcode = options.find((option) => option.barcode?.toLowerCase() === needle);
  if (byBarcode) return { product: byBarcode, unitId: undefined };

  const bySku = options.find((option) => option.sku.toLowerCase() === needle);
  if (bySku) return { product: bySku, unitId: undefined };

  const byName = options.filter((option) => option.name.toLowerCase().includes(needle));
  return byName.length === 1 && byName[0] ? { product: byName[0], unitId: undefined } : undefined;
}

/** Products whose name, SKU or any barcode contains the term — for the picker list. */
export function searchProducts(options: readonly ProductOption[], term: string): ProductOption[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return [...options];
  return options.filter(
    (option) =>
      option.name.toLowerCase().includes(needle) ||
      option.sku.toLowerCase().includes(needle) ||
      option.barcode?.toLowerCase().includes(needle) ||
      (option.units ?? []).some((unit) => unit.barcode?.toLowerCase().includes(needle)),
  );
}
