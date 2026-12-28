import { describe, expect, test } from 'vitest';
import { buildCart, cleanItems, roomFor, stillSold } from '@/lib/cart-lines';
import { sampleProducts as products } from '@/data/samples';

describe('buildCart', () => {
  test('adds up lines with the shop prices', () => {
    const cart = buildCart({ 'nimko:carton': 3, 'straw:carton': 2 }, products);
    expect(cart.total).toBe(3720);
    expect(cart.count).toBe(2);
    expect(cart.problems).toEqual([]);
    expect(cart.lines.map((line) => [line.key, line.quantity, line.sum])).toEqual([
      ['nimko:carton', 3, 1800],
      ['straw:carton', 2, 1920],
    ]);
  });

  test('an empty cart is empty', () => {
    expect(buildCart({}, products)).toEqual({ lines: [], total: 0, count: 0, problems: [] });
  });

  test('says when a product is gone', () => {
    expect(buildCart({ 'gone:carton': 1 }, products).problems).toEqual([{ key: 'gone:carton', kind: 'gone' }]);
    expect(buildCart({ 'nimko:truck': 1 }, products).problems).toEqual([{ key: 'nimko:truck', kind: 'gone' }]);
  });

  test('says how many are left when there are fewer than asked', () => {
    expect(buildCart({ 'slanty:carton': 5 }, products).problems).toEqual([{ key: 'slanty:carton', kind: 'less', left: 3 }]);
    expect(buildCart({ 'kabab:carton': 1 }, products).problems).toEqual([{ key: 'kabab:carton', kind: 'less', left: 0 }]);
  });

  test('cartons and packets of one product share its stock', () => {
    expect(buildCart({ 'slanty:carton': 3, 'slanty:packet': 20 }, products).problems).toEqual([]);
    expect(buildCart({ 'slanty:carton': 3, 'slanty:packet': 21 }, products).problems).toEqual([
      { key: 'slanty:packet', kind: 'less', left: 20 },
    ]);
  });

  test('puts the problem on its own line', () => {
    const [line] = buildCart({ 'slanty:carton': 5 }, products).lines;
    expect(line.problem).toEqual({ key: 'slanty:carton', kind: 'less', left: 3 });
  });
});

test('roomFor leaves out what the other unit already takes', () => {
  const slanty = products.find((product) => product.id === 'slanty');
  expect(roomFor({ 'slanty:packet': 30, 'nimko:carton': 9 }, slanty, 'carton')).toBe(2);
  expect(roomFor({ 'slanty:carton': 2 }, slanty, 'carton')).toBe(3);
});

test('cleanItems keeps only real quantities', () => {
  expect(cleanItems({ 'nimko:carton': 3, 'a:b': 0, 'c:d': -1, 'e:f': 1.5, 'g:h': '4', i: 2, 'j:k': 1e9, 'l:m': NaN })).toEqual({ 'nimko:carton': 3 });
  for (const broken of [null, undefined, 'text', 7, []]) expect(cleanItems(broken)).toEqual({});
});

describe('a line beside another that is over the stock', () => {
  const slanty = products.find((product) => product.id === 'slanty');
  const items = { 'slanty:carton': 5, 'slanty:packet': 20 };

  test('keeps its own room, so minus takes one and not all', () => {
    const [cartons, packets] = buildCart(items, products).lines;
    expect(cartons).toMatchObject({ room: 3, problem: { left: 3 } });
    expect(packets).toMatchObject({ room: 20, problem: null });
    expect(roomFor(items, slanty, 'packet')).toBe(20);
  });

  test('never offers more than a cart can hold', () => {
    const plenty = { ...slanty, stock: { state: 'in', left: 10_000_000 } };
    expect(roomFor({}, plenty, 'packet')).toBe(9999);
  });
});

describe('ordering again', () => {
  test('leaves out what is no longer sold', () => {
    const lines = [{ key: 'nimko:carton', quantity: 2 }, { key: 'gone:carton', quantity: 1 }, { key: 'nimko:crate', quantity: 1 }];
    expect(stillSold(lines, products)).toEqual({ 'nimko:carton': 2 });
  });
});
