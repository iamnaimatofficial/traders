import { describe, expect, it } from 'vitest';
import { formatIban, isValidIban, normaliseIban } from './iban';

describe('IBAN helpers', () => {
  it('groups a stored IBAN in fours, with a shorter last group left as it is', () => {
    expect(formatIban('PK36SCBL0000001123456702')).toBe('PK36 SCBL 0000 0011 2345 6702');
    expect(formatIban('GB82WEST12345698765432')).toBe('GB82 WEST 1234 5698 7654 32');
  });

  it('groups one typed in lower case or already spaced the same way', () => {
    expect(formatIban('pk36 scbl 0000 0011 2345 6702')).toBe('PK36 SCBL 0000 0011 2345 6702');
    expect(formatIban('')).toBe('');
  });

  it('normalises to the form the server stores', () => {
    expect(normaliseIban(' pk36 scbl 0000 0011 2345 6702 ')).toBe('PK36SCBL0000001123456702');
  });

  it('accepts a blank IBAN and a well-formed one, and refuses anything else', () => {
    expect(isValidIban('')).toBe(true);
    expect(isValidIban('   ')).toBe(true);
    expect(isValidIban('pk36 scbl 0000 0011 2345 6702')).toBe(true);
    expect(isValidIban('PK36')).toBe(false);
    expect(isValidIban('1234 5678 9012 3456')).toBe(false);
    expect(isValidIban('not an iban')).toBe(false);
  });
});
