// How a banner looks. The Shop banners page of the POS follows the same rules in
// client/src/features/shop-design/design-rules.ts. Change them together.

export const NAVY = '#10273A';
export const YELLOW = '#F5C542';
export const WHITE = '#FFFFFF';

/** Relative luminance, from WCAG 2. */
function luminance(colour) {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one, other) {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

export function inkOf({ bg, ink }) {
  if (ink === 'white') return WHITE;
  if (ink === 'dark') return NAVY;
  return contrast(WHITE, bg) >= contrast(NAVY, bg) ? WHITE : NAVY;
}

export const buttonColours = (item) => (inkOf(item) === WHITE ? { background: YELLOW, color: NAVY } : { background: NAVY, color: WHITE });

/** The edge the packs stand on. Yellow, unless it would vanish into the background. */
export const shelfOf = (bg) => (contrast(bg, YELLOW) < 1.6 ? NAVY : YELLOW);

const ALL = '/products';

/** Turns the ids of the POS into addresses and products. `known` finds a category, a product, and a picture that may be shown. */
export function toDesign(design, known) {
  const hrefOf = ({ to, id }) => {
    if (to === 'quick') return '/quick-order';
    const found = to === 'category' ? known.category(id) : to === 'product' ? known.product(id) : null;
    return found ? `/${to}/${found.slug}` : ALL;
  };
  const toItem = ({ opens, products, picture, phonePicture, ...item }) => ({
    ...item,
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
export const ownBanner = (products) => ({
  id: 'own',
  style: products.length ? 'products' : 'plain',
  heading: 'Order by the boora, the bundle or the packet',
  text: 'Today’s prices and live stock. Pay cash when your order arrives.',
  button: 'Shop all products',
  href: ALL,
  pos: 'left',
  bg: NAVY,
  ink: 'auto',
  products,
  picture: null,
  phonePicture: null,
  alt: '',
});
