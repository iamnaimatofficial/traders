import { maxQuantity } from './stock';

export const MAX_ITEMS = 9999;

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
    const packets = Math.min(quantity, maxQuantity(product, unit.id, used)) * unit.size;
    used += packets;
    if (unit.id !== unitId) elsewhere += packets;
  }
  return Math.min(MAX_ITEMS, maxQuantity(product, unitId, elsewhere));
}

/** What an earlier order would put in the cart today: { key: quantity } without the products that are gone. */
export const stillSold = (lines, products) =>
  Object.fromEntries(lines.filter(({ key }) => products.some((product) => product.units.some((unit) => key === lineKey(product.id, unit.id)))).map(({ key, quantity }) => [key, quantity]));

/** Puts today's prices and stock beside what the customer saved. A cart never holds a price of its own. */
export function buildCart(items, products) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const taken = new Map();
  const lines = [];
  const problems = [];

  for (const [key, quantity] of Object.entries(items)) {
    const [productId, unitId] = key.split(':');
    const product = byId.get(productId);
    const unit = product?.units.find((each) => each.id === unitId);
    if (!unit) {
      problems.push({ key, kind: 'gone' });
      continue;
    }
    const used = taken.get(productId) ?? 0;
    const left = maxQuantity(product, unitId, used);
    const problem = quantity > left ? { key, kind: 'less', left } : null;
    if (problem) problems.push(problem);
    taken.set(productId, used + Math.min(quantity, left) * unit.size);
    lines.push({ key, product, unit, quantity, sum: unit.price * quantity, room: roomFor(items, product, unitId), problem });
  }

  return { lines, total: lines.reduce((sum, line) => sum + line.sum, 0), count: Object.keys(items).length, problems };
}
