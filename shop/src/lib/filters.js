import { sellingUnit } from './stock';

const byName = (a, b) => a.name.localeCompare(b.name);
const price = (product) => sellingUnit(product).price;

const SORTS = {
  popular: (a, b) => (a.popular ?? Infinity) - (b.popular ?? Infinity) || byName(a, b),
  name: byName,
  low: (a, b) => price(a) - price(b) || byName(a, b),
  high: (a, b) => price(b) - price(a) || byName(a, b),
};

export const NO_FILTERS = { q: '', stock: null, price: [], sort: 'popular' };

export function readFilters(params) {
  const sort = params.get('sort');
  return {
    q: params.get('q') ?? '',
    stock: params.get('stock') === 'in' ? 'in' : null,
    price: (params.get('price') ?? '').split(',').map(Number).filter((value) => Number.isFinite(value) && value > 0),
    sort: Object.hasOwn(SORTS, sort ?? '') ? sort : 'popular',
  };
}

export function writeFilters({ q, stock, price, sort }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (stock) params.set('stock', stock);
  if (price.length) params.set('price', price.join(','));
  if (sort !== 'popular') params.set('sort', sort);
  return params.toString();
}

export const countFilters = ({ stock, price }) => (stock ? 1 : 0) + price.length;

// The price of one, whatever the product is counted in.
const packetPrice = (product) => product.units.find((unit) => unit.size === 1)?.price;
const words = (text) => text.toLowerCase().split(/\s+/).filter(Boolean);

export function applyFilters(products, filters) {
  const { q, stock, price: prices, sort } = { ...NO_FILTERS, ...filters };
  const wanted = words(q);
  return products
    .filter((product) => {
      const text = `${product.name} ${product.sku} ${product.barcode ?? ''}`.toLowerCase();
      return wanted.every((word) => text.includes(word)) && (stock !== 'in' || product.stock.state !== 'out') && (!prices.length || prices.includes(packetPrice(product)));
    })
    .toSorted(SORTS[sort] ?? SORTS.popular);
}

const MOST_PRICES = 6;

/** The prices to filter by. With many different ones a list of ticks is no help, so there are none. */
export function packetPrices(products) {
  const prices = [...new Set(products.map(packetPrice).filter(Boolean))];
  return prices.length <= MOST_PRICES ? prices.toSorted((a, b) => a - b) : [];
}

/** "packet" when every product is counted in packets, or null. */
export function commonWord(products) {
  const names = new Set(products.map((product) => product.units.find((unit) => unit.size === 1)?.word));
  return names.size === 1 ? ([...names][0] ?? null) : null;
}
