const ENOUGH = 3;

/**
 * What the homepage shows. A product stands in one list only, and never when it is sold out.
 * The POS counts the orders and sends only their order; nothing here is made up when there is too little to count.
 */
export function homeLists(products) {
  const left = products.filter(({ stock }) => stock.state !== 'out');
  const taken = new Set();
  const take = (list, most) => {
    const free = list.filter(({ id }) => !taken.has(id)).slice(0, most);
    for (const { id } of free) taken.add(id);
    return free;
  };
  const inOrder = (rank) => left.filter((product) => product[rank]).toSorted((a, b) => a[rank] - b[rank]);

  const popular = inOrder('popular');
  const featured = left.filter((product) => product.featured);
  const ranked = popular.length >= ENOUGH || (popular.length > 0 && featured.length === 0);
  const best = { ranked, products: take(ranked ? popular : featured, 5) };
  const rising = take(inOrder('rising'), 4);
  // In a shop that was filled last week everything is new, so nothing is.
  const added = products.filter((product) => product.isNew);
  const fresh = added.length * 3 <= products.length ? take(left.filter((product) => product.isNew), 4) : [];
  return { best, rising, fresh };
}
