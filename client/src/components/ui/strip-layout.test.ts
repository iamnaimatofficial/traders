import { describe, expect, it } from 'vitest';
import { stripColumns } from './strip-layout';

describe('stripColumns', () => {
  it('fits up to four figures on one wide row', () => {
    expect(stripColumns(1)).toBe('grid-cols-1');
    expect(stripColumns(2)).toBe('grid-cols-2');
    expect(stripColumns(3)).toBe('grid-cols-1 sm:grid-cols-3');
    expect(stripColumns(4)).toBe('grid-cols-2 lg:grid-cols-4');
  });

  it('keeps rows even beyond four where the count allows', () => {
    expect(stripColumns(6)).toBe('grid-cols-2 lg:grid-cols-3');
    expect(stripColumns(8)).toBe('grid-cols-2 lg:grid-cols-4');
    expect(stripColumns(12)).toBe('grid-cols-2 lg:grid-cols-4');
  });

  it('falls back to rows of four when no split is even', () => {
    expect(stripColumns(7)).toBe('grid-cols-2 lg:grid-cols-4');
  });
});
