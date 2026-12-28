import { unitName, unitWord } from './words';

export const NO_PICTURE = '/products/none.svg';

// Behind the pictures. Each category has its own, by its place in the list.
const TINTS = ['#ffedd0', '#ffe8f0', '#e3f2ea', '#fff3c7', '#e4ecfb', '#f5eeff'];

const plain = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function withAddresses(categories) {
  const taken = new Set();
  return new Map(
    categories.map(({ id, name }, index) => {
      const wanted = plain(name);
      const slug = wanted && !taken.has(wanted) ? wanted : [wanted, id].filter(Boolean).join('-');
      taken.add(slug);
      return [id, { category: { slug, name }, tint: TINTS[index % TINTS.length] }];
    }),
  );
}

/**
 * The POS gives a path for a picture it keeps itself, and a full address for one kept elsewhere.
 * Next.js stops the whole page at an address it was not told about, so one of those shows the placeholder.
 */
function picture(image, places) {
  if (!image) return NO_PICTURE;
  if (image.startsWith('/')) return `${places.pos}${image}`;
  return places.pictures && image.startsWith(`${places.pictures}/`) ? image : NO_PICTURE;
}

/** Turns the answer of the POS into what the shop's pages use. Amounts arrive as text, so none is lost on the way. */
export function toShop({ minimumOrder, categories, products }, places) {
  const byId = withAddresses(categories);
  return {
    minimumOrder: Number(minimumOrder),
    categories: [...byId.values()].map(({ category }) => category),
    products: products
      .filter(({ categoryId }) => byId.has(categoryId))
      .map(({ categoryId, image, units, stock, ...product }) => ({
        ...product,
        ...byId.get(categoryId),
        image: picture(image, places),
        units: units.map(({ id, name, size, price }) => {
          const word = unitWord(name);
          return { id, word, name: unitName(word, Number(size)), size: Number(size), price: Number(price) };
        }),
        stock: { state: stock.state, left: stock.state === 'out' ? 0 : stock.left === null ? null : Number(stock.left) },
      })),
  };
}
