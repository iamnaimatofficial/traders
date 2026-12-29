import { lineKey, roomFor } from './cart-lines';
import { add, multiply } from './money';
import { MAX_ITEMS } from './stock';
import { capital } from './words';

// The list a customer fills in on the Quick order page: { 'nimko:carton': 3 }, like a cart, but not in the cart yet.

/** The packs of a product under the three columns: large, between, and single. */
export function packsOf({ units }) {
  const single = units.filter(({ size }) => size === 1);
  const [large, ...between] = units.filter(({ size }) => size !== 1).toSorted((a, b) => b.size - a.size);
  return [large ? [large] : [], between, single];
}

/** "Boora or carton", after what is really sold. Null for a column nobody needs. */
export function columnsOf(products) {
  const words = [new Set(), new Set()];
  for (const product of products) packsOf(product).slice(0, 2).forEach((packs, column) => packs.forEach(({ word }) => words[column].add(word)));
  const name = (found, many) => (found.size === 0 ? null : found.size > 2 ? many : capital([...found].sort().join(' or ')));
  return [name(words[0], 'Large pack'), name(words[1], 'Smaller pack'), 'Single'];
}

export function addTo(items, wanted) {
  const next = { ...items };
  for (const [key, quantity] of Object.entries(wanted)) next[key] = Math.min(MAX_ITEMS, (next[key] ?? 0) + quantity);
  return next;
}

/** How many of this pack the list may hold. All packs of a product come out of one stock, and so does what is in the cart. */
export const mostOf = (product, unitId, items, wanted) => Math.max(0, roomFor(addTo(items, wanted), product, unitId) - (items[lineKey(product.id, unitId)] ?? 0));

/** Fills the list with an earlier order, as far as there is stock. What was typed already is not made less. */
export function lastOrderList(lines, products, wanted, items) {
  const next = { ...wanted };
  for (const product of products) {
    for (const { id } of product.units) {
      const key = lineKey(product.id, id);
      const ordered = lines.find((line) => line.key === key)?.quantity ?? 0;
      const quantity = Math.max(next[key] ?? 0, Math.min(ordered, mostOf(product, id, items, next)));
      if (quantity > 0) next[key] = quantity;
    }
  }
  return next;
}

const linesOf = (items, products) =>
  products.flatMap((product) =>
    product.units.flatMap((unit) => {
      const key = lineKey(product.id, unit.id);
      return items[key] ? [{ key, product, unit, quantity: items[key], sum: multiply(unit.price, items[key]) }] : [];
    }),
  );

export function summary(wanted, items, products, minimumOrder) {
  // What sold out since it was typed can no longer be ordered, or taken off the list by hand.
  const lines = linesOf(wanted, products.filter(({ stock }) => stock.state !== 'out'));
  const total = add(lines.map(({ sum }) => sum));
  const inCart = add(linesOf(items, products).map(({ sum }) => sum));
  return { lines, total, missing: Math.max(0, add([minimumOrder, -total, -inCart])) };
}
