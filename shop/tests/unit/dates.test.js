import { expect, test } from 'vitest';
import { formatWhen } from '@/lib/dates';

const now = new Date('2026-12-27T12:00:00.000Z');
const when = (iso) => formatWhen(iso, now, 'Asia/Karachi');

test('says today, yesterday, or the date', () => {
  expect(when('2026-12-27T05:42:00.000Z')).toBe('Today, 10:42 am');
  expect(when('2026-12-26T04:12:00.000Z')).toBe('Yesterday, 9:12 am');
  expect(when('2026-12-24T09:30:00.000Z')).toBe('24 December, 2:30 pm');
  expect(when('2025-12-24T09:30:00.000Z')).toBe('24 December 2025, 2:30 pm');
});

test('the day follows the customer, not London', () => {
  expect(when('2026-12-26T19:30:00.000Z')).toBe('Today, 12:30 am');
});

test('an unreadable date is left out', () => {
  expect(when('soon')).toBe('');
});
