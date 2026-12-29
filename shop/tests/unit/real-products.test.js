import { describe, expect, test } from 'vitest';
import { buildCart } from '@/lib/cart-lines';
import { printedPrices } from '@/lib/filters';
import { add, formatRupees, multiply } from '@/lib/money';
import { checkOrder } from '@/lib/order-check';
import { toShop } from '@/lib/pos-products';
import { describeStock, maxQuantity, sellingUnit } from '@/lib/stock';
import { count, unitName, unitWord } from '@/lib/words';
import { BOX, CTN, JUICE, NIMKO, PCS, WATER, posAnswer } from './pos-answer';

const { products } = toShop(posAnswer, { pos: 'https://pos.example', pictures: '' });
const find = (id) => products.find((product) => product.id === id);

describe('money', () => {
  test('paisa show only when there are some', () => {
    expect(formatRupees(600)).toBe('Rs 600');
    expect(formatRupees(12.5)).toBe('Rs 12.50');
    expect(formatRupees(1234567.05)).toBe('Rs 1,234,567.05');
  });

  test('sums are exact', () => {
    expect(multiply(0.1, 3)).toBe(0.3);
    expect(multiply(1.15, 9999)).toBe(11498.85);
    expect(add([0.1, 0.2])).toBe(0.3);
  });

  test('a cart adds up exactly', () => {
    const cheap = [{ ...find(JUICE), units: [{ id: PCS, word: 'piece', name: 'Single piece', size: 1, price: 0.1 }] }];
    const cart = buildCart({ [`${JUICE}:${PCS}`]: 3 }, cheap);
    expect(cart.lines[0].sum).toBe(0.3);
    expect(cart.total).toBe(0.3);
  });
});

describe('unit names', () => {
  test.each([
    ['pcs', 'piece'],
    ['PCS.', 'piece'],
    ['ctn', 'carton'],
    ['pkt', 'packet'],
    ['btl', 'bottle'],
    ['Box', 'box'],
    ['kg', 'kg'],
    ['Bori (large)', 'bori (large)'],
  ])('%s is read as %s', (written, word) => expect(unitWord(written)).toBe(word));

  test('more than one is said properly', () => {
    expect(['piece', 'box', 'dozen', 'kg', 'battery'].map((word) => count(2, word))).toEqual(['2 pieces', '2 boxes', '2 dozen', '2 kg', '2 batteries']);
    expect(count(1, 'box')).toBe('1 box');
  });

  test('a unit says what is in it', () => {
    expect(unitName('carton', 60)).toBe('Carton of 60');
    expect(unitName('piece', 1)).toBe('Single piece');
    expect(unitName('kg', 1)).toBe('1 kg');
    expect(unitName('bag', 0.5)).toBe('Bag');
  });
});

describe('stock', () => {
  test('more than enough allows as much as a cart can hold', () => {
    expect(maxQuantity(find(JUICE), PCS)).toBe(9999);
    expect(describeStock(find(JUICE)).label).toBe('In stock');
  });

  test('out is out', () => {
    expect(maxQuantity(find(WATER), PCS)).toBe(0);
    expect(buildCart({ [`${WATER}:${PCS}`]: 1 }, products).problems).toEqual([{ key: `${WATER}:${PCS}`, kind: 'less', left: 0 }]);
  });

  test('three units share one stock', () => {
    expect([CTN, BOX, PCS].map((unit) => maxQuantity(find(NIMKO), unit))).toEqual([1, 5, 61]);
    expect(describeStock(find(NIMKO)).label).toBe('Only 1 carton left');
    expect(buildCart({ [`${NIMKO}:${CTN}`]: 1, [`${NIMKO}:${PCS}`]: 2 }, products).problems).toEqual([{ key: `${NIMKO}:${PCS}`, kind: 'less', left: 1 }]);
  });

  test('parts of a unit do not lose one to rounding', () => {
    const rope = { units: [{ id: 'm', word: 'meter', size: 0.1, price: 5 }], stock: { state: 'low', left: 0.3 } };
    expect(maxQuantity(rope, 'm')).toBe(3);
    expect(sellingUnit(rope).id).toBe('m');
  });
});

describe('the smallest order', () => {
  const items = { [`${JUICE}:${PCS}`]: 65 };

  test('a cart below it says how much is missing', () => {
    expect(buildCart(items, products, 1000).problems).toEqual([{ kind: 'minimum', minimum: 1000, missing: 350 }]);
    expect(buildCart({ [`${JUICE}:${PCS}`]: 100 }, products, 1000).problems).toEqual([]);
    expect(buildCart(items, products, 0).problems).toEqual([]);
  });

  test('an empty cart is not too small, and a changed item comes first', () => {
    expect(buildCart({}, products, 1000).problems).toEqual([]);
    expect(buildCart({ 'gone:x': 1, ...items }, products, 1000).problems).toEqual([{ key: 'gone:x', kind: 'gone' }]);
  });

  test('checkout refuses it too', () => {
    const form = { items, how: 'collect', name: 'Bilal', phone: '03219876543', address: '', notes: '' };
    expect(checkOrder(form, products, 1000).problems).toEqual([{ kind: 'minimum', minimum: 1000, missing: 350 }]);
  });
});

test('price filters are offered only for a few prices', () => {
  const priced = (prices) => prices.map((printed) => ({ printed }));
  expect(printedPrices(priced([20, 10, 20]))).toEqual([10, 20]);
  expect(printedPrices(priced([1, 2, 3, 4, 5, 6]))).toHaveLength(6);
  expect(printedPrices(priced([1, 2, 3, 4, 5, 6, 7]))).toEqual([]);
  expect(printedPrices(priced([10, null]))).toEqual([10]);
});
