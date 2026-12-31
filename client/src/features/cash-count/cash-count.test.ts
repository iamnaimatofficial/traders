import { describe, expect, it } from 'vitest';
import {
  cashOf,
  checkEntry,
  differenceFrom,
  differenceText,
  digitsOf,
  emptyCount,
  loadCount,
  quantityOf,
  rupees,
  storeCount,
  withEntry,
  withQuantity,
} from './cash-count';

describe('a count', () => {
  it('adds separate entries of one note together', () => {
    const count = withEntry(withEntry(emptyCount(), 500, 10), 500, 4);
    expect(count.parts[500]).toEqual([10, 4]);
    expect(quantityOf(count, 500)).toBe(14);
    expect(cashOf(count)).toBe(7000);
  });

  it('never goes below zero', () => {
    expect(quantityOf(withQuantity(emptyCount(), 100, -1), 100)).toBe(0);
  });

  it('survives a reload for the person who made it, and for nobody else', () => {
    localStorage.clear();
    const count = withQuantity(emptyCount(), 1000, 3);
    storeCount('u1', count);
    expect(loadCount('u1')).toEqual(count);
    expect(cashOf(loadCount('u2'))).toBe(0);
  });

  it('starts afresh when what was stored cannot be read', () => {
    localStorage.setItem('nt.cash-count.u1', '{broken');
    expect(cashOf(loadCount('u1'))).toBe(0);
  });
});

describe('an entry by amount', () => {
  it('works out the quantity', () => {
    expect(checkEntry(1000, 'amount', 10000)).toEqual({ state: 'ready', quantity: 10, amount: 10000 });
  });

  it('offers the nearest amounts instead of rounding', () => {
    expect(checkEntry(1000, 'amount', 10500)).toEqual({ state: 'uneven', amount: 10500, options: [10000, 11000] });
    expect(checkEntry(1000, 'amount', 400)).toEqual({ state: 'uneven', amount: 400, options: [1000] });
  });
});

describe('figures', () => {
  it('drops everything typed that is not a digit', () => {
    expect(digitsOf('-1,2a5')).toBe(125);
    expect(digitsOf('')).toBe(0);
  });

  it('says how far the drawer is from the app, to the paisa', () => {
    expect(differenceFrom(84000, '84350')).toBe(-350);
    expect(differenceFrom(100, '99.9')).toBe(0.1);
    expect(differenceText(-350)).toBe('Rs 350 short');
    expect(differenceText(25)).toBe('Rs 25 over');
    expect(differenceText(0)).toBe('Matches');
    expect(rupees(-200)).toBe('-Rs 200');
  });
});
