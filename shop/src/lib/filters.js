import { sellingUnit } from './stock';

const byName = (a, b) => a.name.localeCompare(b.name);
const price = (product) => sellingUnit(product).price;

const SORTS = {
  popular: (a, b) => (a.popular ?? Infinity) - (b.popular ?? Infinity) || (a.stock.state === 'out') - (b.stock.state === 'out') || byName(a, b),
  name: byName,
  low: (a, b) => price(a) - price(b) || byName(a, b),
  high: (a, b) => price(b) - price(a) || byName(a, b),
};

export const NO_FILTERS = { q: '', stock: null, price: [], pack: [], sort: 'popular' };

export function readFilters(params) {
  const sort = params.get('sort');
  return {
    q: params.get('q') ?? '',
    stock: params.get('stock') === 'in' ? 'in' : null,
    price: (params.get('price') ?? '').split(',').map(Number).filter((value) => Number.isFinite(value) && value > 0),
    pack: (params.get('pack') ?? '').toLowerCase().split(',').filter(Boolean),
    sort: Object.hasOwn(SORTS, sort ?? '') ? sort : 'popular',
  };
}

export function writeFilters({ q, stock, price, pack, sort }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (stock) params.set('stock', stock);
  if (price.length) params.set('price', price.join(','));
  if (pack.length) params.set('pack', pack.join(','));
  if (sort !== 'popular') params.set('sort', sort);
  return params.toString();
}

export const countFilters = ({ stock, price, pack }) => (stock ? 1 : 0) + price.length + pack.length;

/** The price on the pack is written "Rs.10", "Rs-10" and "rs10". They all mean "rs 10". */
const words = (text) => text.toLowerCase().replace(/\brs[\s.-]*(?=\d)/g, 'rs ').split(/\s+/).filter(Boolean);

export function applyFilters(products, filters) {
  const { q, stock, price: prices, pack, sort } = { ...NO_FILTERS, ...filters };
  const wanted = words(q);
  return products
    .filter((product) => {
      const text = `${product.name} ${product.sku} ${product.barcode ?? ''} ${product.printed ? `rs ${product.printed} pack` : ''}`.toLowerCase();
      return wanted.every((word) => text.includes(word)) && (stock !== 'in' || product.stock.state !== 'out') && (!prices.length || prices.includes(product.printed)) && (!pack.length || product.units.some(({ word }) => pack.includes(word)));
    })
    .toSorted(SORTS[sort] ?? SORTS.popular);
}

const MOST_PRICES = 6;

/** The prices printed on the packs, to filter by. With many different ones a list of ticks is no help, so there are none. */
export function printedPrices(products) {
  const prices = [...new Set(products.map(({ printed }) => printed).filter(Boolean))];
  return prices.length <= MOST_PRICES ? prices.toSorted((a, b) => a - b) : [];
}

/** The large packs to choose between, such as "boora" and "carton". None when everything comes in the same one. */
export function packWords(products) {
  const packs = new Set(products.flatMap(({ units }) => units.filter(({ size }) => size > 1).map(({ word }) => word)));
  return packs.size > 1 ? [...packs].sort() : [];
}
