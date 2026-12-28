import { count } from './words';

/** The most of one thing a cart may hold. */
export const MAX_ITEMS = 9999;

const findUnit = (product, unitId) => product.units.find((unit) => unit.id === unitId);

// Stock may be parts of a kilo or a meter. Counted in thousandths, so three times 0.1 is 0.3.
const thousandths = (amount) => Math.round(amount * 1000);

/**
 * How many of a unit can be bought. `taken` is what the cart already holds in the product's other units,
 * counted in its smallest unit. The shop is told what is left only when that is little.
 */
export function maxQuantity(product, unitId, taken = 0) {
  const unit = findUnit(product, unitId);
  if (!unit) return 0;
  if (product.stock.left === null) return MAX_ITEMS;
  return Math.max(0, Math.floor((thousandths(product.stock.left) - thousandths(taken)) / thousandths(unit.size)));
}

/** The unit a product card sells: the first one we still have enough for. */
export const sellingUnit = (product) => product.units.find((unit) => maxQuantity(product, unit.id) > 0) ?? product.units[0];

export function describeStock(product) {
  const { state } = product.stock;
  if (state === 'out') return { state, label: 'Out of stock' };
  if (state === 'in') return { state, label: 'In stock' };
  const unit = sellingUnit(product);
  return { state, label: `Only ${count(maxQuantity(product, unit.id), unit.word)} left` };
}
