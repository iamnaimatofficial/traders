import { expect, test } from 'vitest';
import { formatRupees } from '@/lib/money';

test('shows whole rupees with commas', () => {
  expect(formatRupees(5760)).toBe('Rs 5,760');
  expect(formatRupees(10)).toBe('Rs 10');
  expect(formatRupees(1250000)).toBe('Rs 1,250,000');
});
