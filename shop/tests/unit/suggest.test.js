import { describe, expect, test } from 'vitest';
import { homeLists } from '@/lib/home';
import { boughtWith, similarTo, suggestFor } from '@/lib/suggest';

const product = (id, more) => ({ id, name: id, category: { slug: 'snacks' }, units: [{ id: 'p', word: 'packet', size: 1, price: 10 }], stock: { state: 'in', left: null }, popular: null, featured: false, rising: null, isNew: false, goesWith: [], printed: 10, ...more });
const ids = (list) => list.map(({ id }) => id);
const sold = { stock: { state: 'out', left: 0 } };

describe('the lists of the homepage', () => {
  const shelf = [
    product('a', { popular: 1, rising: 2 }), product('b', { popular: 2, isNew: true }), product('c', { popular: 3 }), product('x', { popular: 4, ...sold }),
    product('d', { rising: 1 }), product('e', { rising: 3, isNew: true }), product('f', { isNew: true, featured: true }), ...Array.from('ghijklmnop', (id) => product(id)),
  ];

  test('a product is in one list only, and never when it is sold out', () => {
    const { best, rising, fresh } = homeLists(shelf);
    expect([best.ranked, ids(best.products), ids(rising), ids(fresh)]).toEqual([true, ['a', 'b', 'c'], ['d', 'e'], ['f']]);
  });

  test('without sales the featured products stand there, without a rank', () => {
    const { best } = homeLists([product('a'), product('b', { featured: true })]);
    expect([best.ranked, ids(best.products)]).toEqual([false, ['b']]);
  });

  test('a shop that was just filled has nothing "new"', () => {
    expect(homeLists([product('a', { isNew: true }), product('b', { isNew: true }), product('c')]).fresh).toEqual([]);
  });

  test('an empty shop has empty lists', () => {
    expect(homeLists([])).toEqual({ best: { ranked: false, products: [] }, rising: [], fresh: [] });
  });
});

describe('suggestions', () => {
  const list = [product('a', { goesWith: ['c', 'd', 'x'] }), product('b', { goesWith: ['d', 'a'] }), product('c'), product('d'), product('x', sold), product('p', { popular: 1 }), product('f', { featured: true })];

  test('what goes with most of the cart comes first, without what is in it or sold out', () => {
    expect(ids(boughtWith(['a', 'b'], list, 5))).toEqual(['d', 'c']);
    expect(ids(boughtWith(['a'], list, 5, ['c']))).toEqual(['d']);
    expect(boughtWith(['gone'], list, 5)).toEqual([]);
  });

  test('without such orders the cart shows best sellers, then featured, and says which', () => {
    expect(suggestFor(['a'], list, 5).why).toBe('together');
    expect(suggestFor(['c'], list, 5)).toMatchObject({ why: 'best', products: [{ id: 'p' }] });
    expect(suggestFor(['c', 'p'], list, 5)).toMatchObject({ why: 'featured', products: [{ id: 'f' }] });
    expect(suggestFor(['c', 'p', 'f'], list, 5).products).toEqual([]);
  });

  test('similar is the same category, the same pack price first', () => {
    const others = [product('dear', { printed: 20 }), product('same'), product('jam', { category: { slug: 'jams' } }), product('none', sold)];
    expect(ids(similarTo(product('a'), [product('a'), ...others], 5))).toEqual(['same', 'dear']);
  });
});
