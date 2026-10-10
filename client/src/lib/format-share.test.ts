import { describe, expect, it } from 'vitest';
import { formatShare } from './format';

describe('formatShare', () => {
  it('reads a part as a whole-number percentage of the whole', () => {
    expect(formatShare('600', '1000')).toBe('60%');
    expect(formatShare(1, 3)).toBe('33%');
    expect(formatShare('2500.50', '5000')).toBe('50%');
  });

  it('says nothing when there is no whole to be a share of', () => {
    expect(formatShare('0', '0')).toBeNull();
    expect(formatShare('100', '0')).toBeNull();
    expect(formatShare('100', 'not a number')).toBeNull();
  });

  it('shows none as 0%, and a sliver as "<1%" rather than a 0% that looks like none', () => {
    expect(formatShare('0', '1000')).toBe('0%');
    expect(formatShare('3', '1000')).toBe('<1%');
  });

  it('shows the whole as 100%, but never rounds a shortfall up to it', () => {
    expect(formatShare('1000', '1000')).toBe('100%');
    // 99.6% rounds to 100, which would read as fully settled when it is not.
    expect(formatShare('996', '1000')).toBe('99%');
  });
});
