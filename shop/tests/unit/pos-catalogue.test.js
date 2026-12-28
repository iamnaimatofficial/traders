import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { toShop } from '@/lib/pos-products';
import { BOX, CTN, JUICE, NIMKO, PCS, WATER, posAnswer } from './pos-answer';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const places = { pos: 'https://pos.example', pictures: 'https://pictures.example' };
const shop = (answer = posAnswer) => toShop(answer, places);
const find = (id, from = shop()) => from.products.find((product) => product.id === id);

describe('the POS answer becomes shop products', () => {
  test('units say in words what they are, and prices are numbers', () => {
    expect(find(NIMKO).units).toEqual([
      { id: CTN, word: 'carton', name: 'Carton of 60', size: 60, price: 600 },
      { id: BOX, word: 'box', name: 'Box of 12', size: 12, price: 125.5 },
      { id: PCS, word: 'piece', name: 'Single piece', size: 1, price: 12.5 },
    ]);
  });

  test('stock is a number only when it is low, and none when it is out', () => {
    expect(find(NIMKO).stock).toEqual({ state: 'low', left: 61 });
    expect(find(JUICE).stock).toEqual({ state: 'in', left: null });
    expect(find(WATER).stock).toEqual({ state: 'out', left: 0 });
  });

  test('a picture the POS keeps gets the address of the POS, and others stay', () => {
    expect(find(NIMKO).image).toBe('https://pos.example/uploads/products/nimko.webp');
    expect(find(JUICE).image).toBe('https://pictures.example/juice.webp');
  });

  test('no picture, or one from an address the shop may not show, gives the placeholder', () => {
    expect(find(WATER).image).toBe('/products/none.svg');
    expect(find(JUICE, toShop(posAnswer, { ...places, pictures: '' })).image).toBe('/products/none.svg');
  });

  test('categories have an address made from their name, and never the same one twice', () => {
    expect(shop().categories).toEqual([
      { slug: 'cold-drinks', name: 'Cold drinks' },
      { slug: 'snacks', name: 'Snacks' },
    ]);
    expect(find(NIMKO).category).toEqual({ slug: 'snacks', name: 'Snacks' });
    const names = (list) => shop({ ...posAnswer, products: [], categories: list.map((name, index) => ({ id: `id-${index}`, name })) }).categories.map(({ slug }) => slug);
    expect(names(['Tea', 'tea!', 'نمکو'])).toEqual(['tea', 'tea-id-1', 'id-2']);
  });

  test('products of one category share a colour, and two categories do not', () => {
    expect(find(JUICE).tint).toBe(find(WATER).tint);
    expect(find(JUICE).tint).not.toBe(find(NIMKO).tint);
  });

  test('the smallest order is a number', () => {
    expect(shop().minimumOrder).toBe(1000);
  });
});

describe('asking the POS', () => {
  const connect = async (answer) => {
    vi.resetModules();
    vi.stubEnv('POS_URL', 'https://pos.example/');
    vi.stubEnv('POS_KEY', 'k'.repeat(32));
    const asked = vi.fn(answer);
    vi.stubGlobal('fetch', asked);
    return { asked, ...(await import('@/data/pos')) };
  };
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllEnvs());

  test('sends the key and the customer’s address, and gives back the data', async () => {
    const { asked, askPos } = await connect(async () => Response.json({ data: { ok: true } }));
    expect(await askPos('orders/read', { body: { orders: [] }, client: '203.0.113.7' })).toEqual({ ok: true });
    const [url, options] = asked.mock.calls[0];
    expect(url).toBe('https://pos.example/api/shop/orders/read');
    expect(options).toMatchObject({ method: 'POST', body: '{"orders":[]}', cache: 'no-store' });
    expect(options.headers).toMatchObject({ 'x-shop-key': 'k'.repeat(32), 'x-shop-client': '203.0.113.7' });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  test('a refusal says why', async () => {
    const problems = [{ kind: 'price', total: '5' }];
    const { askPos, PosError } = await connect(async () => Response.json({ error: { code: 'CONFLICT', message: 'Look again.', details: { problems } } }, { status: 409 }));
    const error = await askPos('orders', { body: {} }).catch((caught) => caught);
    expect(error).toBeInstanceOf(PosError);
    expect(error).toMatchObject({ status: 409, message: 'Look again.', details: { problems } });
  });

  test.each([
    ['is not reachable', async () => { throw new TypeError('fetch failed'); }],
    ['answers with something else', async () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
    ['says yes without data', async () => new Response('<h1>Welcome</h1>', { status: 200 })],
  ])('a POS that %s is an error without a reason, never an answer', async (_, answer) => {
    const { askPos, PosError } = await connect(answer);
    const error = await askPos('catalogue').catch((caught) => caught);
    expect(error).toBeInstanceOf(PosError);
    expect(error.details).toBeNull();
  });

  test('the shop shows what the POS has', async () => {
    await connect(async () => Response.json({ data: posAnswer }));
    const { getCategories, getProduct, getShop } = await import('@/data/catalogue');
    expect((await getShop()).minimumOrder).toBe(1000);
    expect((await getProduct('spicy-nimko-sn-1')).id).toBe(NIMKO);
    expect(await getProduct('nothing')).toBeNull();
    expect((await getCategories()).map(({ name, count, images }) => [name, count, images.length])).toEqual([['Cold drinks', 2, 1], ['Snacks', 1, 1]]);
  });
});

describe('while the POS is away', () => {
  const pos = async (answer) => {
    vi.resetModules();
    vi.stubEnv('POS_URL', 'https://pos.example');
    vi.stubEnv('POS_KEY', 'k'.repeat(32));
    vi.stubGlobal('fetch', vi.fn(answer));
    return import('@/data/catalogue');
  };
  const away = async () => { throw new TypeError('fetch failed'); };
  afterEach(() => vi.unstubAllEnvs());

  test('the shop goes on showing what it last knew', async () => {
    const { getShop } = await pos(async () => Response.json({ data: posAnswer }));
    const known = await getShop();
    vi.stubGlobal('fetch', vi.fn(away));
    expect(await getShop()).toEqual(known);
  });

  test('a shop that never knew anything is not shown empty', async () => {
    const { getShop } = await pos(away);
    await expect(getShop()).rejects.toThrow('The POS did not answer.');
  });

  describe('while the shop is being built', () => {
    const building = () => {
      vi.stubEnv('NEXT_PHASE', 'phase-production-build');
      return vi.spyOn(console, 'warn').mockImplementation(() => {});
    };
    afterEach(() => vi.restoreAllMocks());
    const refuse = (status, message) => async () => Response.json({ error: { message } }, { status });

    test('the build goes on, with a shop that says it is away', async () => {
      building();
      const { getCategories, getProducts, getShop } = await pos(away);
      expect(await getShop()).toEqual({ products: [], categories: [], minimumOrder: 0, away: true });
      expect(await getProducts()).toEqual([]);
      expect(await getCategories()).toEqual([]);
    });

    test.each([
      [404, 'The requested endpoint does not exist.', 'SHOP_API_KEY'],
      [401, 'The online shop’s key is not right.', 'POS_KEY'],
    ])('a %i in the build log says what to put right', async (status, message, setting) => {
      const warned = building();
      const { getShop } = await pos(refuse(status, message));
      expect((await getShop()).away).toBe(true);
      const said = warned.mock.calls.flat().join(' ');
      expect(said).toContain(message);
      expect(said).toContain(setting);
      expect(said).not.toContain('k'.repeat(32));
    });

    test('a POS that answers is shown as always', async () => {
      building();
      const { getShop } = await pos(async () => Response.json({ data: posAnswer }));
      expect((await getShop()).away).toBeUndefined();
      expect((await getShop()).products).toHaveLength(3);
    });
  });
});

describe('settings', () => {
  const load = async (values) => {
    vi.resetModules();
    for (const [name, value] of Object.entries({ SHOP_LIVE: 'false', SHOP_URL: 'https://shop.example', POS_URL: '', POS_KEY: '', ...values })) vi.stubEnv(name, value);
    return (await import('@/lib/settings')).settings;
  };
  afterEach(() => vi.unstubAllEnvs());

  test('without a POS the shop shows samples', async () => {
    expect((await load({})).pos).toBeNull();
  });

  test('half a connection stops the build', async () => {
    await expect(load({ POS_URL: 'https://pos.example' })).rejects.toThrow('POS_KEY');
    await expect(load({ POS_KEY: 'k'.repeat(32) })).rejects.toThrow('POS_URL');
  });

  test('a live shop must have a POS', async () => {
    await expect(load({ SHOP_LIVE: 'true' })).rejects.toThrow('POS_URL');
    expect((await load({ SHOP_LIVE: 'true', POS_URL: 'https://pos.example', POS_KEY: 'k'.repeat(32) })).live).toBe(true);
  });
});
