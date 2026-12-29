import { describe, expect, test } from 'vitest';
import { addTo, columnsOf, lastOrderList, mostOf, packsOf, summary } from '@/lib/quick-order';

const unit = (id, word, size, price) => ({ id, word, size, price });
const nimko = { id: 'nimko', name: 'Nimko', units: [unit('b', 'boora', 60, 5700), unit('d', 'bundle', 6, 570), unit('p', 'packet', 1, 95)], stock: { state: 'low', left: 130 } };
const jam = { id: 'jam', name: 'Jam', units: [unit('c', 'carton', 12, 4200), unit('p', 'piece', 1, 400)], stock: { state: 'in', left: null } };
const cola = { id: 'cola', name: 'Cola', units: [unit('p', 'piece', 1, 80)], stock: { state: 'out', left: 0 } };

test('each product puts its packs under large, middle and single', () => {
  expect(packsOf(nimko).map((packs) => packs.map(({ id }) => id))).toEqual([['b'], ['d'], ['p']]);
  expect(packsOf(jam).map((packs) => packs.map(({ id }) => id))).toEqual([['c'], [], ['p']]);
  const four = { units: [unit('x', 'box', 100, 1), ...nimko.units] };
  expect(packsOf(four).map((packs) => packs.map(({ id }) => id))).toEqual([['x'], ['b', 'd'], ['p']]);
});

test('the columns are named after what the shop sells', () => {
  expect(columnsOf([nimko, jam, cola])).toEqual(['Boora or carton', 'Bundle', 'Single']);
  expect(columnsOf([cola])).toEqual([null, null, 'Single']);
  expect(columnsOf([nimko, jam, { units: [unit('x', 'box', 10, 1)] }])[0]).toBe('Large pack');
});

describe('how many can be typed', () => {
  test('the packs of one product share its stock, with what is in the cart', () => {
    expect(mostOf(nimko, 'b', {}, {})).toBe(2);
    expect(mostOf(nimko, 'd', { 'nimko:b': 2 }, {})).toBe(1);
    expect(mostOf(nimko, 'b', {}, { 'nimko:b': 1 })).toBe(2);
    expect(mostOf(nimko, 'b', { 'nimko:b': 1 }, { 'nimko:b': 1 })).toBe(1);
    expect(mostOf(nimko, 'p', { 'nimko:b': 1 }, { 'nimko:b': 1 })).toBe(10);
  });

  test('nothing of what is sold out', () => expect(mostOf(cola, 'p', {}, {})).toBe(0));
});

test('the list adds to the cart', () => {
  expect(addTo({ 'nimko:b': 1 }, { 'nimko:b': 1, 'jam:p': 3 })).toEqual({ 'nimko:b': 2, 'jam:p': 3 });
  expect(addTo({ 'jam:p': 9998 }, { 'jam:p': 5 })).toEqual({ 'jam:p': 9999 });
});

test('the total counts the list, and the smallest order counts the cart with it', () => {
  const { lines, total, missing } = summary({ 'nimko:d': 1, 'gone:p': 2 }, { 'jam:p': 1 }, [nimko, jam], 1000);
  expect(lines).toHaveLength(1);
  expect([total, missing]).toEqual([570, 30]);
  expect(summary({ 'nimko:b': 1 }, {}, [nimko], 1000).missing).toBe(0);
});

test('the last order fills in as far as there is stock, and keeps what was typed', () => {
  const lines = [{ key: 'nimko:b', quantity: 5 }, { key: 'jam:p', quantity: 2 }, { key: 'gone:p', quantity: 1 }, { key: 'cola:p', quantity: 4 }];
  expect(lastOrderList(lines, [nimko, jam, cola], { 'nimko:d': 1, 'jam:p': 6 }, {})).toEqual({ 'nimko:d': 1, 'nimko:b': 2, 'jam:p': 6 });
});

test('a product that sold out after it was typed leaves the list', () => {
  const { lines, total } = summary({ 'cola:p': 3, 'jam:c': 1 }, {}, [jam, cola], 0);
  expect(lines.map(({ key }) => key)).toEqual(['jam:c']);
  expect(total).toBe(4200);
});
