import { describe, expect, test } from 'vitest';
import { checkOrder, orderNumber } from '@/lib/order-check';
import { sampleProducts as products } from '@/data/samples';

const items = { 'nimko:carton': 3, 'slanty:carton': 3, 'straw:carton': 2, 'bugles:packet': 24 };
const good = { items, how: 'deliver', name: ' Bilal General Store ', phone: '0321 9876543', address: 'Near the clock tower', notes: '' };
const check = (changes) => checkOrder({ ...good, ...changes }, products);

describe('checkOrder', () => {
  test('makes an order with the shop prices', () => {
    const { order } = check();
    expect(order.total).toBe(5760);
    expect(order.name).toBe('Bilal General Store');
    expect(order.phone).toBe('03219876543');
    expect(order.lines[0]).toMatchObject({ key: 'nimko:carton', name: 'Spicy Nimko', unitName: 'carton', price: 600, quantity: 3, sum: 1800 });
  });

  test('takes no price from the browser', () => {
    expect(check({ total: 1, price: 1, lines: [{ price: 1 }] }).order.total).toBe(5760);
  });

  test('stops when the total is not the one the customer saw', () => {
    expect(check({ expectedTotal: 5000 }).problems).toEqual([{ kind: 'price', total: 5760 }]);
    expect(check({ expectedTotal: 5760 }).order.total).toBe(5760);
  });

  test('refuses more than we have, and products that are gone', () => {
    expect(check({ items: { 'slanty:carton': 5 } }).problems).toEqual([{ key: 'slanty:carton', kind: 'less', left: 3 }]);
    expect(check({ items: { 'gone:carton': 1 } }).problems).toEqual([{ key: 'gone:carton', kind: 'gone' }]);
  });

  test('refuses an empty cart', () => {
    expect(check({ items: {} }).errors).toHaveProperty('items');
    expect(check({ items: null }).errors).toHaveProperty('items');
  });

  test('needs a name', () => {
    expect(check({ name: '   ' }).errors).toEqual({ name: 'Enter your name or shop name.' });
  });

  test.each([
    ['03219876543', '03219876543'],
    ['0321-987 6543', '03219876543'],
    ['+92 321 9876543', '03219876543'],
    ['0092 321 9876543', '03219876543'],
    ['923219876543', '03219876543'],
  ])('accepts the phone number %s', (typed, saved) => {
    expect(check({ phone: typed }).order.phone).toBe(saved);
  });

  test.each(['', '12345', '0421 1234567', '0321 987654', '0321 98765433', 'abc', '3219876543x'])('refuses the phone number "%s"', (typed) => {
    expect(check({ phone: typed }).errors).toEqual({ phone: 'Enter a mobile number like 0321 1234567.' });
  });

  test('needs an address only for delivery', () => {
    expect(check({ address: ' ' }).errors).toEqual({ address: 'Enter the address for delivery.' });
    const { order } = check({ how: 'collect', address: 'Left over from before' });
    expect(order.address).toBe('');
  });

  test('takes nothing else as a way of getting the order', () => {
    expect(check({ how: 'drone' }).errors).toHaveProperty('how');
  });

  test('limits the length of what is written', () => {
    expect(check({ notes: 'a'.repeat(300) }).order.notes).toHaveLength(300);
    expect(check({ notes: 'a'.repeat(301) }).errors).toHaveProperty('notes');
    expect(check({ name: 'a'.repeat(101) }).errors).toHaveProperty('name');
    expect(check({ address: 'a'.repeat(301) }).errors).toHaveProperty('address');
  });

  test('says everything that is wrong at once', () => {
    expect(Object.keys(check({ name: '', phone: '', address: '' }).errors)).toEqual(['name', 'phone', 'address']);
  });
});

test('one request always gets the same order number', async () => {
  const id = '3f0c2c0e-6d0b-4a53-9a55-0f7a1f0f1b11';
  expect(await orderNumber(id)).toMatch(/^TEST-\d{6}$/);
  expect(await orderNumber(id)).toBe(await orderNumber(id));
  expect(await orderNumber(id)).not.toBe(await orderNumber('other'));
});
