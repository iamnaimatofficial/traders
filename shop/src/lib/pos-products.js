import { toDesign } from './banner';
import { unitName, unitWord } from './words';

export const NO_PICTURE = '/products/none.svg';

const AMOUNT = String.raw`Rs\s*[.-]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?:\s*/[-=])?`;
/** Only a price that stands by itself, or in brackets of its own. "Rs.10-20" and "Rs 1.5kg" are something else. */
const PRINTED = new RegExp(String.raw`\s*(?:\(\s*${AMOUNT}\s*\)|(?<!\S)${AMOUNT}(?=$|[\s,;]))`, 'i');

/** The POS writes the price printed on the pack into the name, in more than one way: "Rs.10", "Rs-10", "RS.10". */
export function readName(written) {
  const [found, bracketed, bare] = written.match(PRINTED) ?? [];
  if (!found) return { name: written, printed: null };
  return { name: written.replace(found, '').replace(/\s+/g, ' ').trim() || written, printed: Number((bracketed ?? bare).replaceAll(',', '')) };
}

/** Commando is sold at Rs 10 and at Rs 20. Where the pack price is not written beside it, the name must say which one. */
export const nameWithPrice = ({ name, printed }) => (printed && !/\bRs\b/i.test(name) ? `${name}, Rs ${printed}` : name);

const plain = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function withAddresses(categories) {
  const taken = new Set();
  return new Map(
    categories.map(({ id, name }) => {
      const wanted = plain(name);
      const slug = wanted && !taken.has(wanted) ? wanted : [wanted, id].filter(Boolean).join('-');
      taken.add(slug);
      return [id, { slug, name }];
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
export function toShop({ minimumOrder, categories, products, design }, places) {
  const categoryOf = withAddresses(categories);
  const shown = products.filter(({ categoryId }) => categoryOf.has(categoryId)).map((product) => ({ ...product, ...readName(product.name) }));
  const seen = new Set();
  const shared = new Set(shown.filter(({ name }) => seen.size === seen.add(name).size).map(({ name }) => name));

  const list = shown.map(({ categoryId, image, units, stock, ...product }) => ({
    // A POS from before these existed does not send them.
    rising: null,
    isNew: false,
    goesWith: [],
    ...product,
    name: shared.has(product.name) ? nameWithPrice(product) : product.name,
    category: categoryOf.get(categoryId),
    image: picture(image, places),
    units: units.map(({ id, name, size, price }) => {
      const word = unitWord(name);
      return { id, word, name: unitName(word, Number(size)), size: Number(size), price: Number(price) };
    }),
    stock: { state: stock.state, left: stock.state === 'out' ? 0 : stock.left === null ? null : Number(stock.left) },
  }));

  const byId = new Map(list.map((product) => [product.id, product]));
  const shownPicture = (address) => {
    const found = picture(address, places);
    return found === NO_PICTURE ? null : found;
  };
  return {
    minimumOrder: Number(minimumOrder),
    categories: [...categoryOf.values()],
    products: list,
    design: toDesign(design, { category: (id) => categoryOf.get(id), product: (id) => byId.get(id), picture: shownPicture }),
  };
}
