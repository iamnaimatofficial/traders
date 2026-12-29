import { expect, test } from 'vitest';
import { applyFilters, countFilters, packWords, readFilters, writeFilters } from '@/lib/filters';
import { sampleProducts as products } from '@/data/samples';

const ids = (filters) => applyFilters(products, filters).map((product) => product.id);

test('finds by name, SKU and barcode', () => {
  expect(ids({ q: 'woow-cc-013' })).toEqual(['choco']);
  expect(ids({ q: '  croakers ' })).toEqual(['straw', 'choco', 'orange']);
  expect(ids({ q: products.find((product) => product.id === 'degi').barcode })).toEqual(['degi']);
  expect(ids({ q: 'spicy bugles' })).toEqual(['bugles']); // any order of words
  expect(ids({ q: 'rice' })).toEqual([]);
});

test('in stock only', () => {
  expect(applyFilters(products, { stock: 'in' })).toHaveLength(13);
});

test('the price on the pack', () => {
  expect(applyFilters(products, { price: [10] })).toHaveLength(9);
  expect(applyFilters(products, { price: [10, 20] })).toHaveLength(15);
  // However it is written on the pack.
  for (const q of ['rs 20 croakers', 'croakers Rs.20', 'rs20 croakers', 'croakers rs-20']) expect(ids({ q })).toEqual(['straw', 'choco', 'orange']);
});

test('what it is sold by', () => {
  expect(applyFilters(products, { pack: ['carton'] })).toHaveLength(15);
  expect(applyFilters(products, { pack: ['boora'] })).toHaveLength(0);
  const sold = (...words) => ({ units: words.map((word, index) => ({ word, size: words.length - index })) });
  expect(packWords([sold('carton', 'piece'), sold('boora', 'bundle', 'packet')])).toEqual(['boora', 'bundle', 'carton']);
  expect(packWords([sold('carton', 'piece')])).toEqual([]);
});

test('sorting', () => {
  expect(ids({}).slice(0, 5)).toEqual(['nimko', 'slanty', 'straw', 'bugles', 'mirchi']);
  const low = applyFilters(products, { sort: 'low' }).map((product) => product.units[0].price);
  expect(low).toEqual([...low].sort((a, b) => a - b));
  const high = applyFilters(products, { sort: 'high' }).map((product) => product.units[0].price);
  expect(high).toEqual([...high].sort((a, b) => b - a));
  expect(ids({ sort: 'name' })[0]).toBe('salad');
});

test('does not change the list it is given', () => {
  const before = products.map((product) => product.id);
  applyFilters(products, { sort: 'high' });
  expect(products.map((product) => product.id)).toEqual(before);
});

test('filters survive a trip through the address', () => {
  const filters = { q: 'slim', stock: 'in', price: [10, 20], pack: ['boora', 'carton'], sort: 'low' };
  expect(readFilters(new URLSearchParams(writeFilters(filters)))).toEqual(filters);
  expect(writeFilters({ q: '', stock: null, price: [], pack: [], sort: 'popular' })).toBe('');
});

test('ignores nonsense in the address', () => {
  expect(readFilters(new URLSearchParams('sort=evil&stock=maybe&price=abc,10,-4&pack=,Boora&q='))).toEqual({ q: '', stock: null, price: [10], pack: ['boora'], sort: 'popular' });
});

test('counts the filters that are on', () => {
  expect(countFilters({ q: 'slim', stock: 'in', price: [10, 20], pack: ['boora'], sort: 'low' })).toBe(4);
  expect(countFilters({ q: '', stock: null, price: [], pack: [], sort: 'popular' })).toBe(0);
});
