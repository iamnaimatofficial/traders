import { beforeEach, describe, expect, test, vi } from 'vitest';

const at = '2026-12-27T10:00:00.000Z';
const line = { key: 'nimko:carton', name: 'Spicy Nimko', slug: 'spicy-nimko', image: '/products/nimko.svg', tint: '#fff', unitName: 'carton', price: 600, quantity: 1, sum: 600 };
const order = { number: 'TEST-000001', requestId: 'a'.repeat(32), status: 'pending', how: 'deliver', name: 'Test', phone: '03000000000', address: 'Here', notes: '', placedAt: at, history: [{ status: 'pending', at }], lines: [line], total: 600 };
const details = { how: 'collect', name: 'Test', phone: '03000000000', address: '' };

async function open({ orders = [], saved = null, cart = { items: {}, requestId: null } }) {
  vi.resetModules();
  const kept = new Map([
    ['shop-orders', JSON.stringify({ state: { orders, details: saved }, version: 1 })],
    ['shop-cart', JSON.stringify({ state: cart, version: 1 })],
  ]);
  vi.stubGlobal('localStorage', { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) });
  const [{ useOrders }, { useCart }, { dropSentCart }] = await Promise.all([import('@/stores/orders'), import('@/stores/cart'), import('@/stores/hydrated')]);
  return { orders: useOrders, cart: useCart, dropSentCart };
}

beforeEach(() => vi.unstubAllGlobals());

describe('orders saved on the device', () => {
  test('good ones are kept as they are', async () => {
    const { orders } = await open({ orders: [order], saved: details });
    expect(orders.getState()).toMatchObject({ orders: [order], details });
  });

  test.each([
    ['an empty line', { lines: [null] }],
    ['a line without a picture', { lines: [{ ...line, image: undefined }] }],
    ['a picture that cannot be opened', { lines: [{ ...line, image: 'nimko' }] }],
    ['a line without a price', { lines: [{ ...line, price: null }] }],
    ['an unknown status', { status: 'lost' }],
    ['no way to deliver', { how: 'x' }],
    ['no date', { placedAt: 'soon' }],
    ['a broken history', { history: [null] }],
  ])('one with %s is left out, and the others stay', async (_, broken) => {
    const { orders } = await open({ orders: [{ ...order, number: 'TEST-000002', ...broken }, order] });
    expect(orders.getState().orders).toEqual([order]);
  });

  test.each([[{ how: 'x' }], [[]], ['text'], [{ ...details, name: 5 }]])('details that make no sense are forgotten: %j', async (saved) => {
    const { orders } = await open({ saved });
    expect(orders.getState().details).toBeNull();
  });
});

describe('the cart saved on the device', () => {
  const items = { 'nimko:carton': 1 };

  test('gets a new id when the saved one could never be sent', async () => {
    const { cart } = await open({ cart: { items, requestId: 'old' } });
    expect(cart.getState().requestId).toMatch(/^[0-9a-f]{32}$/);
  });

  test('is emptied when its order was already placed', async () => {
    const { cart, dropSentCart } = await open({ orders: [order], cart: { items, requestId: order.requestId } });
    dropSentCart();
    expect(cart.getState().items).toEqual({});
  });

  test('stays when it is a new cart', async () => {
    const { cart, dropSentCart } = await open({ orders: [order], cart: { items, requestId: 'b'.repeat(32) } });
    dropSentCart();
    expect(cart.getState().items).toEqual(items);
  });
});
