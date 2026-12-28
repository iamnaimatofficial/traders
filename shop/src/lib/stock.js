import { count } from './words';

const findUnit = (product, unitId) => product.units.find((unit) => unit.id === unitId);

/** How many of a unit can be bought. `taken` is packets the cart already holds in the product's other units. */
export function maxQuantity(product, unitId, taken = 0) {
  const unit = findUnit(product, unitId);
  return unit ? Math.max(0, Math.floor((product.stock.left - taken) / unit.size)) : 0;
}

/** The unit a product card sells: the first one we still have enough packets for. */
export const sellingUnit = (product) => product.units.find((unit) => maxQuantity(product, unit.id) > 0) ?? product.units[0];

export function describeStock(product) {
  const { state } = product.stock;
  if (state === 'out') return { state, label: 'Out of stock' };
  if (state === 'in') return { state, label: 'In stock' };
  const unit = sellingUnit(product);
  return { state, label: `Only ${count(maxQuantity(product, unit.id), unit.id)} left` };
}
