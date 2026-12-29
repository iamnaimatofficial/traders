import { beforeEach, describe, expect, test, vi } from 'vitest';

const phone = (start = {}) => {
  const saved = new Map(Object.entries(start));
  return { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key), saved };
};

/** Opens the shop on a device that has `start` saved. */
async function open(start) {
  vi.resetModules();
  const storage = typeof start?.getItem === 'function' ? start : phone(start);
  vi.stubGlobal('localStorage', storage);
  const [{ useCart }, { useOrders }] = await Promise.all([import('@/stores/cart'), import('@/stores/orders')]);
  return { cart: useCart, orders: useOrders, storage };
}

const savedCart = (state) => ({ 'shop-cart': JSON.stringify({ state, version: 1 }) });

beforeEach(() => vi.unstubAllGlobals());

describe('cart', () => {
  test('sets a quantity, and zero removes the line', async () => {
    const { cart } = await open();
    cart.getState().setQuantity('nimko:carton', 3);
    cart.getState().setQuantity('straw:carton', 2);
    expect(cart.getState().items).toEqual({ 'nimko:carton': 3, 'straw:carton': 2 });
    cart.getState().setQuantity('nimko:carton', 0);
    expect(cart.getState().items).toEqual({ 'straw:carton': 2 });
  });

  test('ordering again keeps what is already in the cart', async () => {
    const { cart } = await open();
    cart.getState().setQuantity('nimko:carton', 5);
    cart.getState().setQuantity('degi:packet', 7);
    cart.getState().addOrder({ 'nimko:carton': 3, 'straw:carton': 2 });
    cart.getState().addOrder({ 'nimko:carton': 3, 'straw:carton': 2 });
    expect(cart.getState().items).toEqual({ 'nimko:carton': 5, 'degi:packet': 7, 'straw:carton': 2 });
  });

  test('a quick order list is added on top, as a new request', async () => {
    const { cart } = await open();
    cart.getState().setQuantity('nimko:carton', 5);
    const { requestId } = cart.getState();
    cart.getState().addList({ 'nimko:carton': 2, 'straw:packet': 4, 'degi:carton': 0 });
    expect(cart.getState().items).toEqual({ 'nimko:carton': 7, 'straw:packet': 4 });
    expect(cart.getState().requestId).not.toBe(requestId);
  });

  test('is still there after a reload', async () => {
    const { cart, storage } = await open();
    cart.getState().setQuantity('nimko:carton', 3);
    const { requestId } = cart.getState();
    const again = await open(storage);
    expect(again.cart.getState().items).toEqual({ 'nimko:carton': 3 });
    expect(again.cart.getState().requestId).toBe(requestId);
  });

  test('saves products and quantities, never prices', async () => {
    const { cart, storage } = await open();
    cart.getState().setQuantity('nimko:carton', 3);
    expect(Object.keys(JSON.parse(storage.saved.get('shop-cart')).state).toSorted()).toEqual(['items', 'requestId']);
  });

  test.each([
    ['broken text', { 'shop-cart': '{oops' }],
    ['the wrong kind of value', savedCart({ items: 'none' })],
    ['nothing useful', { 'shop-cart': 'null' }],
  ])('starts empty when %s was saved', async (_, start) => {
    const { cart } = await open(start);
    expect(cart.getState().items).toEqual({});
    cart.getState().setQuantity('nimko:carton', 1);
    expect(cart.getState().items).toEqual({ 'nimko:carton': 1 });
  });

  test('keeps the good lines of a damaged cart', async () => {
    const { cart } = await open(savedCart({ items: { 'nimko:carton': 3, 'straw:carton': -4, x: 'y' } }));
    expect(cart.getState().items).toEqual({ 'nimko:carton': 3 });
    expect(cart.getState().requestId).toBeTruthy();
  });

  test('a changed cart is a new request, the same cart is not', async () => {
    const { cart } = await open();
    cart.getState().setQuantity('nimko:carton', 3);
    const first = cart.getState().requestId;
    cart.getState().setQuantity('nimko:carton', 3);
    expect(cart.getState().requestId).toBe(first);
    cart.getState().setQuantity('nimko:carton', 4);
    expect(cart.getState().requestId).not.toBe(first);
  });

  test('works on a page without a secure address', async () => {
    vi.stubGlobal('crypto', { getRandomValues: (list) => list.fill(7) });
    const { cart } = await open();
    cart.getState().setQuantity('nimko:carton', 1);
    expect(cart.getState().requestId).toMatch(/^[0-9a-f]{32}$/);
  });

  test('works when the browser refuses to save', async () => {
    const { cart } = await open({ getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => {} });
    expect(() => cart.getState().setQuantity('nimko:carton', 1)).not.toThrow();
    expect(cart.getState().items).toEqual({ 'nimko:carton': 1 });
  });
});

describe('orders', () => {
  const order = (number, requestId, changes) => ({ number, requestId, status: 'pending', how: 'deliver', placedAt: '2026-12-27T05:00:00.000Z', history: [{ status: 'pending', at: '2026-12-27T05:00:00.000Z' }], lines: [], total: 0, ...changes });

  test('the newest order is first, and one request is one order', async () => {
    const { orders } = await open();
    orders.getState().add(order('TEST-1', 'a'));
    orders.getState().add(order('TEST-2', 'b', { placedAt: '2026-12-27T06:00:00.000Z' }));
    orders.getState().add(order('TEST-2', 'b', { total: 99 }));
    expect(orders.getState().orders.map((each) => [each.number, each.total])).toEqual([['TEST-2', 0], ['TEST-1', 0]]);
  });

  test('cancels only an order the shop has not confirmed', async () => {
    const { orders } = await open();
    orders.getState().add(order('TEST-1', 'a'));
    orders.getState().add(order('TEST-2', 'b', { status: 'confirmed' }));
    orders.getState().cancel('TEST-1');
    orders.getState().cancel('TEST-2');
    const by = Object.fromEntries(orders.getState().orders.map((each) => [each.number, each]));
    expect(by['TEST-1'].status).toBe('cancelled');
    expect(by['TEST-1'].history.at(-1).status).toBe('cancelled');
    expect(by['TEST-2'].status).toBe('confirmed');
  });

  test('an answer from the shop replaces what was saved, and keeps what only this device knows', async () => {
    const { orders } = await open();
    orders.getState().add(order('BK-1', 'a', { secret: 'open-me' }));
    orders.getState().save([order('BK-1', undefined, { status: 'confirmed', total: 5 }), order('BK-2', undefined, { secret: 'other', placedAt: '2026-12-26T05:00:00.000Z' })]);
    expect(orders.getState().orders).toMatchObject([
      { number: 'BK-1', requestId: 'a', secret: 'open-me', status: 'confirmed', total: 5 },
      { number: 'BK-2', requestId: 'found-BK-2', secret: 'other' },
    ]);
  });

  test('remembers the customer details', async () => {
    const { orders, storage } = await open();
    orders.getState().remember({ how: 'deliver', name: 'Bilal', phone: '03219876543', address: 'Iqbal Town' });
    expect((await open(storage)).orders.getState().details.name).toBe('Bilal');
  });

  test('leaves out saved orders it cannot read', async () => {
    const { orders } = await open({ 'shop-orders': JSON.stringify({ state: { orders: [null, 5, { number: 'TEST-9' }, order('TEST-1', 'a')], details: 'x' }, version: 1 }) });
    expect(orders.getState().orders.map((each) => each.number)).toEqual(['TEST-1']);
    expect(orders.getState().details).toBeNull();
  });
});
