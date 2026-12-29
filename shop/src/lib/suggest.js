const canBuy = ({ stock }) => stock.state !== 'out';

/** What other customers ordered together with these. First what goes with most of them. */
export function boughtWith(ids, products, most, leaveOut = []) {
  const points = new Map();
  for (const { id, goesWith } of products) {
    if (ids.includes(id)) goesWith.forEach((other, place) => points.set(other, (points.get(other) ?? 0) + 1 / (place + 1)));
  }
  const not = new Set([...ids, ...leaveOut]);
  return products
    .filter((product) => points.has(product.id) && !not.has(product.id) && canBuy(product))
    .toSorted((a, b) => points.get(b.id) - points.get(a.id))
    .slice(0, most);
}

/** Something to add to a cart, and why it is shown, so the page never claims more than was counted. */
export function suggestFor(ids, products, most) {
  const together = boughtWith(ids, products, most);
  if (together.length) return { why: 'together', products: together };
  const others = products.filter((product) => !ids.includes(product.id) && canBuy(product));
  const best = others.filter(({ popular }) => popular).toSorted((a, b) => a.popular - b.popular);
  if (best.length) return { why: 'best', products: best.slice(0, most) };
  return { why: 'featured', products: others.filter(({ featured }) => featured).slice(0, most) };
}

/** From the same category: first with the same price on the pack, then sold in the same packs, then what sells best. */
export function similarTo(product, products, most) {
  const packs = new Set(product.units.map(({ word }) => word));
  const likeness = (other) => (other.printed === product.printed ? 2 : 0) + (other.units.every(({ word }) => packs.has(word)) ? 1 : 0);
  return products
    .filter((other) => other.id !== product.id && other.category.slug === product.category.slug && canBuy(other))
    .toSorted((a, b) => likeness(b) - likeness(a) || (a.popular ?? Infinity) - (b.popular ?? Infinity) || a.name.localeCompare(b.name))
    .slice(0, most);
}
