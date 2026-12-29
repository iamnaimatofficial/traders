const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** What the shop sells, by its largest categories: "Snacks, Jams and Imli". Null for an empty shop. */
function sold({ products }) {
  const counts = new Map();
  for (const { category } of products) counts.set(category.name, (counts.get(category.name) ?? 0) + 1);
  const largest = [...counts].toSorted(([, a], [, b]) => b - a).slice(0, 3);
  return listed(largest.map(([name]) => name)) ?? null;
}

/** For the bottom of the page: the owner's own words, or what there is to buy. */
export const aboutShop = (shop) => shop.about || (sold(shop) ? `${sold(shop)}, with live prices and stock.` : '');

/** For Google and for link previews. */
export const describeShop = (shop) =>
  shop.about || `Order ${sold(shop) ?? ''} online from ${shop.business.name}. Live prices and stock, and cash on delivery.`.replace('  ', ' ');
