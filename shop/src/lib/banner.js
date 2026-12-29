// How a banner looks. The Shop banners page of the POS follows the same rules in
// client/src/features/shop-design/design-rules.ts. Change them together.

import { OWN, WHITE, contrast, paletteOf } from './palette';

export { WHITE };
export const NAVY = OWN.main;
export const YELLOW = OWN.second;

export function inkOf({ bg, ink }, palette = OWN) {
  if (ink === 'white') return WHITE;
  if (ink === 'dark') return palette.ink;
  return contrast(WHITE, bg) >= contrast(palette.ink, bg) ? WHITE : palette.ink;
}

export const buttonColours = (item, palette = OWN) =>
  inkOf(item, palette) === WHITE ? { background: palette.second, color: palette.ink } : { background: palette.main, color: WHITE };

/** The edge the packs stand on: the second colour, unless it would vanish into the background. */
export const shelfOf = (bg, palette = OWN) => (contrast(bg, palette.second) < 1.6 ? palette.main : palette.second);

/** Worked out once, here, so the parts that draw a banner need to know nothing about colours. */
const withColours = (item, palette) => {
  const ink = inkOf(item, palette);
  return { ...item, colours: { ink, onDark: ink === WHITE, button: buttonColours(item, palette), shelf: shelfOf(item.bg, palette) } };
};

const ALL = '/products';

/** Turns the ids of the POS into addresses and products. `known` finds a category, a product, and a picture that may be shown. */
export function toDesign(design, known) {
  const palette = paletteOf(design?.look);
  const hrefOf = ({ to, id }) => {
    if (to === 'quick') return '/quick-order';
    const found = to === 'category' ? known.category(id) : to === 'product' ? known.product(id) : null;
    return found ? `/${to}/${found.slug}` : ALL;
  };
  const toItem = ({ opens, products, picture, phonePicture, ...item }) => ({
    ...withColours(item, palette),
    href: hrefOf(opens),
    products: products.map(known.product).filter((product) => product && product.stock.state !== 'out'),
    picture: known.picture(picture),
    phonePicture: known.picture(phonePicture),
  });
  const isWhole = ({ style, products, picture }) => (style === 'products' ? products.length > 0 : style === 'picture' ? Boolean(picture) : true);
  try {
    return { line: design.line, banners: design.banners.map(toItem).filter(isWhole), posters: design.posters.map(toItem).filter(isWhole) };
  } catch {
    // An older POS sends no design, and a banner must never stop the shop.
    return null;
  }
}

/** Shown while the owner has no banner on. */
export const ownBanner = (products, palette = OWN) => withColours({
  id: 'own',
  style: products.length ? 'products' : 'plain',
  heading: 'Order online, pay when it arrives',
  text: 'See today’s prices and what is in stock now.',
  button: 'Shop all products',
  href: ALL,
  pos: 'left',
  bg: palette.main,
  ink: 'auto',
  products,
  picture: null,
  phonePicture: null,
  alt: '',
}, palette);
