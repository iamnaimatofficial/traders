import { expect, test } from 'vitest';
import { describeStock, maxQuantity, sellingUnit } from '@/lib/stock';
import { sampleProducts } from '@/data/samples';

const find = (id) => sampleProducts.find((product) => product.id === id);

test('counts how many whole cartons and packets are left', () => {
  expect(maxQuantity(find('slanty'), 'carton')).toBe(3); // 200 packets, 60 in a carton
  expect(maxQuantity(find('slanty'), 'packet')).toBe(200);
  expect(maxQuantity(find('kabab'), 'carton')).toBe(0);
});

test('packets already in the cart leave less room', () => {
  expect(maxQuantity(find('slanty'), 'carton', 21)).toBe(2);
  expect(maxQuantity(find('slanty'), 'packet', 180)).toBe(20);
  expect(maxQuantity(find('slanty'), 'packet', 500)).toBe(0);
});

test('an unknown unit cannot be bought', () => {
  expect(maxQuantity(find('slanty'), 'truck')).toBe(0);
});

test('says how much is left only when stock is low', () => {
  expect(describeStock(find('nimko'))).toEqual({ state: 'in', label: 'In stock' });
  expect(describeStock(find('slanty'))).toEqual({ state: 'low', label: 'Only 3 cartons left' });
  expect(describeStock(find('kabab'))).toEqual({ state: 'out', label: 'Out of stock' });
});

test('counts the last loose packets when there is no whole carton', () => {
  const loose = { ...find('slanty'), stock: { state: 'low', left: 1 } };
  expect(describeStock(loose).label).toBe('Only 1 packet left');
  expect(sellingUnit(loose).id).toBe('packet');
});

test('sells by the carton first', () => {
  expect(sellingUnit(find('nimko')).id).toBe('carton');
  expect(sellingUnit(find('kabab')).id).toBe('carton');
});
