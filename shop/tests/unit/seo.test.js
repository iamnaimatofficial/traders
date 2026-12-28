import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const load = async (live) => {
  vi.resetModules();
  vi.stubEnv('SHOP_LIVE', live);
  vi.stubEnv('SHOP_URL', 'https://shop.example/');
  const [robots, sitemap, seo] = await Promise.all([import('@/app/robots'), import('@/app/sitemap'), import('@/lib/seo')]);
  return { robots: robots.default(), sitemap: await sitemap.default(), seo };
};

afterEach(() => vi.unstubAllEnvs());

describe('what search engines are told', () => {
  it('hides everything until the shop is live', async () => {
    const { robots, sitemap, seo } = await load('false');
    expect(robots.rules.disallow).toBe('/');
    expect(sitemap).toEqual([]);
    expect(seo.rootMetadata.robots).toEqual({ index: false, follow: false });
  });

  it('lists the home, product and category pages once live, and no private page', async () => {
    const { robots, sitemap, seo } = await load('true');
    expect(robots).toEqual({ rules: { userAgent: '*', allow: '/' }, sitemap: 'https://shop.example/sitemap.xml' });
    const urls = sitemap.map(({ url }) => url);
    expect(urls).toContain('https://shop.example/product/spicy-nimko');
    expect(urls).toContain('https://shop.example/category/croakers');
    expect(urls.some((url) => /cart|checkout|orders/.test(url))).toBe(false);
    expect(seo.rootMetadata.robots).toBeUndefined();
    expect(seo.privateMetadata('Checkout').robots).toEqual({ index: false, follow: false });
  });

  it('leaves the shop\'s own title on a page that names none', async () => {
    const { seo } = await load('true');
    expect('title' in seo.pageMetadata({ path: '/' })).toBe(false);
    expect(seo.pageMetadata({ title: 'All products', path: '/products' }).title).toBe('All products');
  });

  it('describes a product with its price in rupees and its stock', async () => {
    const { seo } = await load('true');
    const { getProduct } = await import('@/data/catalogue');
    const data = seo.productJsonLd(await getProduct('tandoori-kabab'));
    expect(data.offers[0]).toMatchObject({ price: 600, priceCurrency: 'PKR', availability: 'https://schema.org/OutOfStock' });
  });
});

describe('going live', () => {
  it.each(['', 'http://localhost:3100', 'http://127.0.0.1'])('is refused without a real address: "%s"', async (url) => {
    vi.resetModules();
    vi.stubEnv('SHOP_LIVE', 'true');
    vi.stubEnv('SHOP_URL', url);
    await expect(import('@/lib/settings')).rejects.toThrow('SHOP_URL');
  });

  it('takes no order until orders really reach the shop', async () => {
    await load('true');
    const { placeOrder } = await import('@/app/checkout/actions');
    const form = new FormData();
    const fields = { requestId: 'a'.repeat(32), items: '{"nimko:carton":1}', expectedTotal: '600', how: 'collect', name: 'Test', phone: '03000000000' };
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    expect(await placeOrder({}, form)).toEqual({ closed: true });
    await load('false');
    const testShop = await import('@/app/checkout/actions');
    expect((await testShop.placeOrder({}, form)).order.number).toMatch(/^TEST-/);
  });
});
