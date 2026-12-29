import { describe, expect, test } from 'vitest';
import { NAVY, WHITE, YELLOW, buttonColours, inkOf, ownBanner, shelfOf, toDesign } from '@/lib/banner';
import { paletteOf } from '@/lib/palette';

describe('colours, as on the Shop banners page of the POS', () => {
  test('automatic text is white or navy, whichever is easier to read', () => {
    expect(inkOf({ bg: NAVY, ink: 'auto' })).toBe(WHITE);
    expect(inkOf({ bg: YELLOW, ink: 'auto' })).toBe(NAVY);
    expect(inkOf({ bg: YELLOW, ink: 'white' })).toBe(WHITE);
    expect(inkOf({ bg: NAVY, ink: 'dark' })).toBe(NAVY);
  });

  test('the button and the shelf stand out from the background', () => {
    expect(buttonColours({ bg: NAVY, ink: 'auto' })).toEqual({ background: YELLOW, color: NAVY });
    expect(buttonColours({ bg: WHITE, ink: 'auto' })).toEqual({ background: NAVY, color: WHITE });
    expect(shelfOf(NAVY)).toBe(YELLOW);
    expect(shelfOf('#FFD84D')).toBe(NAVY);
  });

  test('banners follow the colours the owner chose for the shop', () => {
    const palette = paletteOf({ main: '#176B42', second: '#FFD84D' });
    const sent = { look: { main: '#176B42', second: '#FFD84D', about: '' }, line: null, banners: [item({ bg: '#FFFFFF' }), item({ bg: '#111111' })], posters: [] };
    const [onWhite, onBlack] = toDesign(sent, known).banners;
    expect(onWhite.colours).toMatchObject({ ink: palette.ink, onDark: false, button: { background: '#176B42', color: WHITE } });
    expect(onBlack.colours).toEqual({ ink: WHITE, onDark: true, button: { background: '#FFD84D', color: palette.ink }, shelf: '#FFD84D' });
    expect(ownBanner([], palette)).toMatchObject({ bg: '#176B42', colours: { ink: WHITE } });
  });
});

const item = (more) => ({ id: 'one', style: 'plain', heading: 'Eid offer', text: '', button: 'See', opens: { to: 'products', id: null }, pos: 'left', bg: NAVY, ink: 'auto', products: [], picture: null, phonePicture: null, alt: '', ...more });
const known = {
  category: (id) => ({ snacks: { slug: 'snacks' } })[id],
  product: (id) => ({ nimko: { id: 'nimko', slug: 'spicy-nimko', stock: { state: 'in' } }, cola: { id: 'cola', slug: 'cola', stock: { state: 'out' } } })[id],
  picture: (address) => (address?.startsWith('/uploads/') ? `https://pos.example${address}` : null),
};
const read = (more) => toDesign({ line: null, banners: [item(more)], posters: [] }, known).banners;

describe('the design the POS sends', () => {
  test('each item gets the address it opens', () => {
    const opens = (to, id = null) => read({ opens: { to, id } })[0].href;
    expect([opens('products'), opens('quick'), opens('category', 'snacks'), opens('product', 'nimko')]).toEqual(['/products', '/quick-order', '/category/snacks', '/product/spicy-nimko']);
    expect([opens('category', 'gone'), opens('product', 'gone')]).toEqual(['/products', '/products']);
  });

  test('products that are gone or sold out leave, and so does a banner with none left', () => {
    expect(read({ style: 'products', products: ['nimko', 'cola', 'gone'] })[0].products.map(({ id }) => id)).toEqual(['nimko']);
    expect(read({ style: 'products', products: ['cola'] })).toEqual([]);
  });

  test('a picture banner whose picture may not be shown leaves', () => {
    expect(read({ style: 'picture', picture: '/uploads/banners/a.webp', phonePicture: 'https://elsewhere.example/b.webp' })[0]).toMatchObject({ picture: 'https://pos.example/uploads/banners/a.webp', phonePicture: null });
    expect(read({ style: 'picture', picture: 'https://elsewhere.example/a.webp' })).toEqual([]);
  });

  test('an older POS sends none, and nonsense is none', () => {
    for (const none of [undefined, null, {}, { banners: 'x', posters: [] }, { line: null, banners: [null], posters: [] }]) expect(toDesign(none, known)).toBeNull();
  });
});
