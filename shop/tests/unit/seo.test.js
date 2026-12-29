import { afterEach, describe, expect, it, vi } from 'vitest';
import { posAnswer } from './pos-answer';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }));

/** The shop as the pages get it, after `load`. */
const shopNow = async () => (await import('@/data/catalogue')).getShop();

const load = async (live, answer = posAnswer) => {
  vi.resetModules();
  vi.stubEnv('SHOP_LIVE', live);
  vi.stubEnv('SHOP_URL', 'https://shop.example/');
  vi.stubEnv('POS_URL', live === 'true' ? 'http://127.0.0.1:4000' : '');
  vi.stubEnv('POS_KEY', live === 'true' ? 'k'.repeat(32) : '');
  vi.stubGlobal('fetch', async () => Response.json({ data: answer }));
  const [robots, sitemap, seo] = await Promise.all([import('@/app/robots'), import('@/app/sitemap'), import('@/lib/seo')]);
  return { robots: robots.default(), sitemap: await sitemap.default(), seo };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('what search engines are told', () => {
  it('hides everything until the shop is live', async () => {
    const { robots, sitemap, seo } = await load('false');
    expect(robots.rules.disallow).toBe('/');
    expect(sitemap).toEqual([]);
    expect(seo.rootMetadata(await shopNow()).robots).toEqual({ index: false, follow: false });
  });

  it('lists the home, product and category pages once live, and no private page', async () => {
    const { robots, sitemap, seo } = await load('true');
    expect(robots).toEqual({ rules: { userAgent: '*', allow: '/' }, sitemap: 'https://shop.example/sitemap.xml' });
    const urls = sitemap.map(({ url }) => url);
    expect(urls).toContain('https://shop.example/product/spicy-nimko-sn-1');
    expect(urls).toContain('https://shop.example/category/snacks');
    expect(urls.some((url) => /cart|checkout|orders/.test(url))).toBe(false);
    expect(seo.rootMetadata(await shopNow()).robots).toBeUndefined();
    expect(seo.privateMetadata('Checkout').robots).toEqual({ index: false, follow: false });
  });

  it('leaves the shop\'s own title on a page that names none', async () => {
    const { seo } = await load('true');
    const shop = await shopNow();
    expect('title' in seo.pageMetadata(shop, { path: '/' })).toBe(false);
    expect(seo.pageMetadata(shop, { title: 'All products', path: '/products' }).title).toBe('All products');
  });

  it('names the business and what it sells, whatever that is', async () => {
    const { seo } = await load('true', { ...posAnswer, business: { name: 'Madina Cloth House', logo: null, address: null, phones: [] } });
    const shop = await shopNow();
    const root = seo.rootMetadata(shop);
    expect(root.title).toEqual({ default: 'Madina Cloth House: order online', template: '%s | Madina Cloth House' });
    expect(root.description).toBe('Order Cold drinks and Snacks online from Madina Cloth House. Live prices and stock, and cash on delivery.');
    expect(root.openGraph).toMatchObject({ siteName: 'Madina Cloth House', images: [{ alt: 'Madina Cloth House' }] });
    const { getProduct } = await import('@/data/catalogue');
    expect(seo.productJsonLd(shop, await getProduct('water-w-1')).offers[0].seller.name).toBe('Madina Cloth House');
  });

  it('says about the shop what the owner wrote', async () => {
    const design = { look: { main: '#176B42', second: '#FFD84D', about: 'Cloth by the metre.' }, line: null, banners: [], posters: [] };
    const { seo } = await load('true', { ...posAnswer, design });
    expect(seo.rootMetadata(await shopNow()).description).toBe('Cloth by the metre.');
  });

  it('gives a changed logo, name or colour an icon with another address', async () => {
    const { seo } = await load('true');
    const shop = await shopNow();
    const icon = (changed) => seo.rootMetadata({ ...shop, ...changed }).icons.icon[0].url;
    const addresses = [icon({}), icon({ business: { ...shop.business, logo: 'https://pos.example/uploads/a.webp' } }), icon({ business: { ...shop.business, name: 'Other' } }), icon({ palette: { ...shop.palette, main: '#176B42' } })];
    expect(new Set(addresses).size).toBe(4);
  });

  it('describes a product with its price in rupees and its stock', async () => {
    const { seo } = await load('true');
    const { getProduct } = await import('@/data/catalogue');
    const data = seo.productJsonLd(await shopNow(), await getProduct('water-w-1'));
    expect(data.offers[0]).toMatchObject({ price: 10, priceCurrency: 'PKR', availability: 'https://schema.org/OutOfStock' });
  });

  it('gives Google a picture address that opens, though the POS may have none that does', async () => {
    const { seo } = await load('true');
    const { getProduct } = await import('@/data/catalogue');
    const { image } = seo.productJsonLd(await shopNow(), await getProduct('spicy-nimko-sn-1'));
    expect(image).toBe('https://shop.example/_next/image?url=http%3A%2F%2F127.0.0.1%3A4000%2Fuploads%2Fproducts%2Fnimko.webp&w=1200&q=75');
  });
});

describe('going live', () => {
  it.each(['', 'http://localhost:3100', 'http://127.0.0.1'])('is refused without a real address: "%s"', async (url) => {
    vi.resetModules();
    vi.stubEnv('SHOP_LIVE', 'true');
    vi.stubEnv('SHOP_URL', url);
    await expect(import('@/lib/settings')).rejects.toThrow('SHOP_URL');
  });

  it('a shop on samples says so in the order number', async () => {
    const form = new FormData();
    const fields = { requestId: 'a'.repeat(32), items: '{"nimko:carton":1}', expectedTotal: '600', how: 'collect', name: 'Test', phone: '03000000000' };
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    await load('false');
    const testShop = await import('@/app/checkout/actions');
    expect((await testShop.placeOrder({}, form)).order.number).toMatch(/^TEST-/);
  });
});
