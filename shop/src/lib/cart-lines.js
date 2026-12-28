import { add, multiply } from './money';
import { MAX_ITEMS, maxQuantity } from './stock';

export const lineKey = (productId, unitId) => `${productId}:${unitId}`;

const isQuantity = (value) => Number.isInteger(value) && value > 0 && value <= MAX_ITEMS;

/** Keeps the parts of a saved cart that make sense. The rest may be damaged, old or made up. */
export function cleanItems(saved) {
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([key, quantity]) => /^[^:]+:[^:]+$/.test(key) && isQuantity(quantity)));
}

/** The most of this unit the cart may hold, beside what the product's other units can really get. */
export function roomFor(items, product, unitId) {
  let used = 0;
  let elsewhere = 0;
  for (const [key, quantity] of Object.entries(items)) {
    const unit = product.units.find((each) => key === lineKey(product.id, each.id));
    if (!unit) continue;
    const amount = Math.min(quantity, maxQuantity(product, unit.id, used)) * unit.size;
    used += amount;
    if (unit.id !== unitId) elsewhere += amount;
  }
  return Math.min(MAX_ITEMS, maxQuantity(product, unitId, elsewhere));
}

/** What an earlier order would put in the cart today: { key: quantity } without the products that are gone. */
export const stillSold = (lines, products) =>
  Object.fromEntries(lines.filter(({ key }) => products.some((product) => product.units.some((unit) => key === lineKey(product.id, unit.id)))).map(({ key, quantity }) => [key, quantity]));

/**
 * Puts today's prices and stock beside what the customer saved. A cart never holds a price of its own.
 * `found` is what the POS said about this very cart: it knows of changes the page has not seen yet.
 */
export function buildCart(items, products, minimumOrder = 0, found = []) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const taken = new Map();
  const lines = [];
  const problems = [];

  for (const [key, quantity] of Object.entries(items)) {
    const [productId, unitId] = key.split(':');
    const product = byId.get(productId);
    const unit = product?.units.find((each) => each.id === unitId);
    const known = found.find((problem) => problem.key === key);
    if (!unit || known?.kind === 'gone') {
      problems.push({ key, kind: 'gone' });
      continue;
    }
    const used = taken.get(productId) ?? 0;
    // Without a number, all that is known is that it is fewer than this.
    const most = known ? (known.left ?? quantity - 1) : Infinity;
    const left = Math.min(most, maxQuantity(product, unitId, used));
    const problem = quantity > left ? { kind: 'less', key, left: known?.left === null ? null : left } : null;
    if (problem) problems.push(problem);
    taken.set(productId, used + Math.min(quantity, left) * unit.size);
    lines.push({ key, product, unit, quantity, sum: multiply(unit.price, quantity), room: Math.min(most, roomFor(items, product, unitId)), problem });
  }

  const total = add(lines.map((line) => line.sum));
  // Said last: what an item that changed does to the total comes first.
  if (lines.length > 0 && problems.length === 0 && total < minimumOrder) problems.push({ kind: 'minimum', minimum: minimumOrder, missing: add([minimumOrder, -total]) });
  return { lines, total, count: Object.keys(items).length, problems };
}
