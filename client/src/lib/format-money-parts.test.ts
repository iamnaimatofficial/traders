import { describe, expect, it } from 'vitest';
import { formatChange, formatMoney, moneyParts } from './format';

describe('moneyParts', () => {
  it('splits an amount into the sign, the rupee prefix, the rupees and the paisa', () => {
    expect(moneyParts('4350', 'PKR')).toEqual({ sign: '', prefix: 'Rs', whole: '4,350', fraction: '.00' });
  });

  it('keeps the minus sign of a loss', () => {
    expect(moneyParts('-150', 'PKR')).toEqual({ sign: '-', prefix: 'Rs', whole: '150', fraction: '.00' });
  });

  it('agrees with formatMoney digit for digit', () => {
    const parts = moneyParts('1234567.5', 'PKR');
    expect(formatMoney('1234567.5', 'PKR')).toContain(`${parts?.whole}${parts?.fraction}`);
  });

  it('has nothing to split when there is no amount', () => {
    expect(moneyParts(undefined)).toBeNull();
    expect(moneyParts('')).toBeNull();
    expect(moneyParts('not a number')).toBeNull();
  });
});

describe('formatChange', () => {
  it('drops a trailing .0 and the sign, which the arrow shows', () => {
    expect(formatChange('12.0')).toBe('12%');
    expect(formatChange('8.2')).toBe('8.2%');
    expect(formatChange('-4.0')).toBe('4%');
    expect(formatChange('0.0')).toBe('0%');
  });
});
