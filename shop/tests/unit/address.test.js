import { beforeEach, expect, test, vi } from 'vitest';
import { changeFilters } from '@/lib/address';

beforeEach(() => {
  const location = { pathname: '/products', search: '?q=nimko' };
  const replaceState = (_state, _title, url) => {
    location.search = url.startsWith('?') ? url : '';
  };
  vi.stubGlobal('window', { location, history: { replaceState } });
});

test('two quick changes both count, even before the page has shown the first', () => {
  changeFilters({ q: '' });
  changeFilters({ sort: 'high' });
  expect(window.location.search).toBe('?sort=high');
});

test('a change can build on what the address holds now', () => {
  const add = (price) => changeFilters((now) => ({ price: [...now.price, price] }));
  add(10);
  add(20);
  expect(new URLSearchParams(window.location.search).get('price')).toBe('10,20');
});
