import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { buildCart } from '@/lib/cart-lines';
import { orderProgress } from '@/lib/order-progress';
import { asGuid, fromPos, readProblems, toItems } from '@/lib/pos-orders';
import { toShop } from '@/lib/pos-products';
import { cleanOrders } from '@/lib/saved-orders';
import { CTN, JUICE, NIMKO, PCS, posAnswer } from './pos-answer';

vi.mock('server-only', () => ({}));
const updated = vi.fn();
const marked = vi.fn();
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {}, updateTag: (tag) => updated(tag), revalidateTag: (...all) => marked(...all) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.7' }) }));

const { products } = toShop(posAnswer, { pos: 'https://pos.example', pictures: '' });
const requestId = 'a'.repeat(32);
const posOrder = {
  number: 'BK-000001', status: 'pending', delivery: 'DELIVER', name: 'Madina Store', phone: '03211234567', address: 'Main bazaar', notes: null, placedAt: '2026-12-27T10:00:00.000Z',
  discount: '0', total: '1212.5', changedByShop: false, cancelledBy: null, reason: null, history: [{ status: 'pending', at: '2026-12-27T10:00:00.000Z' }],
  lines: [
    { productId: NIMKO, unitId: CTN, name: 'Spicy Nimko', unitName: 'ctn', size: '60', quantity: '2', price: '600', sum: '1200' },
    { productId: NIMKO, unitId: null, name: 'Spicy Nimko', unitName: 'pcs', size: '1', quantity: '1', price: '12.5', sum: '12.5' },
  ],
};

describe('between the shop and the POS', () => {
  test('an order from the POS is one this device can keep', () => {
    const order = { ...fromPos(posOrder), requestId, secret: 's' };
    expect(order).toMatchObject({ number: 'BK-000001', how: 'deliver', address: 'Main bazaar', notes: '', total: 1212.5, discount: 0 });
    expect(order.lines[0]).toEqual({ key: `${NIMKO}:${CTN}`, name: 'Spicy Nimko', unitName: 'carton', price: 600, quantity: 2, sum: 1200 });
    expect(order.lines[1].key).toBe(`${NIMKO}:gone`);
    expect(fromPos({ ...posOrder, lines: [{ ...posOrder.lines[0], name: 'Commando Snacks RS.20' }] }).lines[0].name).toBe('Commando Snacks, Rs 20');
    expect(cleanOrders([order])).toEqual([order]);
  });

  test('an id is written the way the POS wants it', () => {
    expect(asGuid('0123456789abcdef0123456789abcdef')).toBe('01234567-89ab-cdef-0123-456789abcdef');
  });

  test('a cart becomes the items of an order, without what is not from this POS', () => {
    expect(toItems({ [`${NIMKO}:${CTN}`]: 2, 'nimko:carton': 1 })).toEqual([{ productId: NIMKO, unitId: CTN, quantity: 2 }]);
  });

  test('problems are the ones the cart knows', () => {
    expect(
      readProblems([
        { kind: 'gone', productId: NIMKO, unitId: CTN },
        { kind: 'less', productId: JUICE, unitId: PCS, left: 3 },
        { kind: 'less', productId: NIMKO, unitId: PCS, left: null },
        { kind: 'price', total: '1212.5' },
        { kind: 'minimum', minimum: '1000', total: '650.5' },
      ]),
    ).toEqual([
      { kind: 'gone', key: `${NIMKO}:${CTN}` },
      { kind: 'less', key: `${JUICE}:${PCS}`, left: 3 },
      { kind: 'less', key: `${NIMKO}:${PCS}`, left: null },
      { kind: 'price', total: 1212.5 },
      { kind: 'minimum', minimum: 1000, missing: 349.5 },
    ]);
  });
});

describe('what the POS found is shown on its line', () => {
  const key = `${JUICE}:${PCS}`;

  test('fewer than asked, though the page only knew there was enough', () => {
    const cart = buildCart({ [key]: 301 }, products, 0, [{ kind: 'less', key, left: 300 }]);
    expect(cart.problems).toEqual([{ kind: 'less', key, left: 300 }]);
    expect(cart.lines[0]).toMatchObject({ room: 300, problem: { left: 300 } });
  });

  test('fewer than asked, but how many is not said while there is plenty', () => {
    const cart = buildCart({ [key]: 301 }, products, 0, [{ kind: 'less', key, left: null }]);
    expect(cart.problems).toEqual([{ kind: 'less', key, left: null }]);
    expect(cart.lines[0]).toMatchObject({ room: 300, problem: { left: null } });
  });

  test('gone, though the page still has it', () => {
    expect(buildCart({ [key]: 1 }, products, 0, [{ kind: 'gone', key }])).toMatchObject({ lines: [], problems: [{ kind: 'gone', key }] });
  });
});

describe('how a cancelled order is told', () => {
  const say = (cancelledBy) => orderProgress({ status: 'cancelled', how: 'deliver', history: [], cancelledBy }).say;
  test('by whom', () => expect(['customer', 'shop', null, undefined].map(say)).toEqual(['You cancelled this order.', 'The shop cancelled this order.', 'This order was cancelled.', 'This order was cancelled.']));
});

describe('placing an order', () => {
  const load = async (answer) => {
    vi.resetModules();
    vi.stubEnv('POS_URL', 'https://pos.example');
    vi.stubEnv('POS_KEY', 'k'.repeat(32));
    const asked = vi.fn(answer);
    vi.stubGlobal('fetch', asked);
    return { asked, ...(await import('@/app/checkout/actions')), ...(await import('@/app/orders/actions')) };
  };
  const form = (changes = {}) => {
    const data = new FormData();
    const fields = { requestId, items: JSON.stringify({ [`${NIMKO}:${CTN}`]: 2 }), expectedTotal: '1200', how: 'deliver', name: 'Madina Store', phone: '0321 1234567', address: 'Main bazaar', notes: '', ...changes };
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  const refuse = (status, details) => async () => Response.json({ error: { message: 'No.', details } }, { status });
  beforeEach(() => {
    updated.mockClear();
    marked.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('sends what the POS needs, and no price but the total that was shown', async () => {
    const { asked, placeOrder } = await load(async () => Response.json({ data: { order: posOrder, secret: 'open-me' } }, { status: 201 }));
    const { order } = await placeOrder(null, form());
    expect(order).toMatchObject({ number: 'BK-000001', requestId, secret: 'open-me' });
    const [url, options] = asked.mock.calls[0];
    expect(url).toBe('https://pos.example/api/shop/orders');
    expect(options.headers['x-shop-client']).toBe('203.0.113.7');
    expect(JSON.parse(options.body)).toEqual({
      requestId: asGuid(requestId), items: [{ productId: NIMKO, unitId: CTN, quantity: 2 }], expectedTotal: '1200.00', delivery: 'DELIVER',
      name: 'Madina Store', phone: '03211234567', address: 'Main bazaar', notes: '',
    });
    // Asked again behind the scenes: thrown away, the other pages could not open if the POS stopped now.
    expect(marked).toHaveBeenCalledWith('products', 'max');
    expect(updated).not.toHaveBeenCalled();
  });

  test('mistakes in the form are found before the POS is asked', async () => {
    const { asked, placeOrder } = await load(refuse(500));
    expect((await placeOrder(null, form({ phone: '1', address: ' ' }))).errors).toEqual({ phone: 'Enter a mobile number like 0321 1234567.', address: 'Enter the address for delivery.' });
    expect((await placeOrder(null, form({ items: '{}' }))).errors).toHaveProperty('items');
    expect(asked).not.toHaveBeenCalled();
  });

  test('problems come back, and the page gets today’s products', async () => {
    const { placeOrder } = await load(refuse(409, { problems: [{ kind: 'price', total: '1300' }] }));
    expect(await placeOrder(null, form())).toEqual({ problems: [{ kind: 'price', total: 1300 }] });
    expect(updated).toHaveBeenCalledWith('products');
  });

  test('a detail only the POS refuses is named too', async () => {
    const { placeOrder } = await load(refuse(422, { fieldErrors: { name: ['Too short.'], 'items.0.quantity': ['Too many.'] } }));
    expect((await placeOrder(null, form())).errors).toEqual({ name: 'Too short.', items: 'Too many.' });
  });

  test('too many orders, and no answer', async () => {
    expect(await (await load(refuse(429))).placeOrder(null, form())).toEqual({ wait: true });
    for (const answer of [refuse(401), refuse(500), async () => { throw new TypeError('fetch failed'); }]) {
      expect(await (await load(answer)).placeOrder(null, form())).toEqual({ failed: true });
    }
    const written = JSON.stringify(vi.mocked(console.error).mock.calls);
    for (const personal of ['Madina', '0321', 'bazaar']) expect(written).not.toContain(personal);
  });

  test('checking a cart asks for new products only when the page is behind', async () => {
    const cartOf = (quantity) => ({ [`${JUICE}:${PCS}`]: quantity });
    const pos = (check) => async (url) => Response.json({ data: url.endsWith('catalogue') ? posAnswer : check });
    let shop = await load(pos({ problems: [], total: '1000' }));
    expect(await shop.checkCart(cartOf(100))).toEqual([]);
    expect(updated).not.toHaveBeenCalled();
    shop = await load(pos({ problems: [{ kind: 'minimum', minimum: '1000', total: '650' }], total: '650' }));
    expect(await shop.checkCart(cartOf(65))).toEqual([{ kind: 'minimum', minimum: 1000, missing: 350 }]);
    expect(updated).not.toHaveBeenCalled();
    shop = await load(pos({ problems: [], total: '1100' }));
    await shop.checkCart(cartOf(100));
    expect(updated).toHaveBeenCalledTimes(1);
    shop = await load(pos({ problems: [], total: '650' })); // The smallest order was taken away.
    await shop.checkCart(cartOf(65));
    expect(updated).toHaveBeenCalledTimes(2);
  });

  test('a cart that stays wrong does not ask for new products each time', async () => {
    const nowhere = `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`;
    for (const [cart, check] of [
      [{ [`${nowhere}:${PCS}`]: 1 }, { problems: [{ kind: 'gone', productId: nowhere, unitId: PCS }], total: '0' }],
      [{ [`${JUICE}:${PCS}`]: 9999 }, { problems: [{ kind: 'less', productId: JUICE, unitId: PCS, left: null }], total: '99990' }],
    ]) {
      const shop = await load(async (url) => Response.json({ data: url.endsWith('catalogue') ? posAnswer : check }));
      expect(await shop.checkCart(cart)).toHaveLength(1);
      expect(updated).not.toHaveBeenCalled();
    }
  });

  test('a cart that cannot be checked is left as it is', async () => {
    expect(await (await load(refuse(500))).checkCart({ [`${JUICE}:${PCS}`]: 1 })).toEqual([]);
    expect(await (await load(refuse(500))).checkCart('nonsense')).toEqual([]);
  });

  test('finding and cancelling say what happened', async () => {
    const found = await load(async () => Response.json({ data: { order: posOrder, secret: 'open-me' } }));
    expect(await found.findOrder({ number: 'bk-000001', phone: '0321 1234567' })).toMatchObject({ order: { number: 'BK-000001', secret: 'open-me' } });
    expect(await (await load(refuse(404))).findOrder({ number: 'x', phone: '1' })).toEqual({ missing: true });
    expect(await (await load(refuse(422))).findOrder({ number: 'x', phone: '1' })).toEqual({ missing: true });
    expect(await (await load(refuse(429))).findOrder({ number: 'x', phone: '1' })).toEqual({ wait: true });
    expect(await (await load(refuse(502))).findOrder({ number: 'x', phone: '1' })).toEqual({ failed: true });
    expect(await (await load(refuse(409))).cancelOrder({ number: 'x', secret: 's' })).toEqual({ late: true });
    expect(await (await load(refuse(502))).cancelOrder({ number: 'x', secret: 's' })).toEqual({ failed: true });
    expect(await (await load(refuse(502))).readOrders([{ number: 'x', secret: 's' }])).toEqual({ failed: true });
    expect((await (await load(async () => Response.json({ data: [posOrder] }))).readOrders([{ number: 'BK-000001', secret: 's' }])).orders[0].number).toBe('BK-000001');
  });
});
