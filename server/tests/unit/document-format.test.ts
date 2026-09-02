import { describe, expect, it } from 'vitest';
import {
  formatByType,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatQuantity,
  safeSlug,
} from '../../src/modules/documents/format.js';

describe('formatMoney', () => {
  it('always shows two places, whatever the stored string looks like', () => {
    expect(formatMoney('1234.5')).toBe('1,234.50');
    expect(formatMoney('1234')).toBe('1,234.00');
    expect(formatMoney('0')).toBe('0.00');
  });

  it('groups thousands', () => {
    expect(formatMoney('1000000.00')).toBe('1,000,000.00');
    expect(formatMoney('999.99')).toBe('999.99');
  });

  it('keeps a negative sign outside the grouping', () => {
    expect(formatMoney('-12345.60')).toBe('-12,345.60');
  });

  it('does not lose precision on a value a float would round', () => {
    // 99999999999.99 is the largest Decimal(14,2) with a fractional part; going
    // through Number() and back would be a coin toss on the last digit.
    expect(formatMoney('99999999999.99')).toBe('99,999,999,999.99');
    expect(formatMoney('123456789012.34')).toBe('123,456,789,012.34');
  });

  it('renders nothing for an absent value rather than "0.00"', () => {
    expect(formatMoney(null)).toBe('');
    expect(formatMoney(undefined)).toBe('');
    expect(formatMoney('')).toBe('');
  });
});

describe('formatQuantity', () => {
  it('drops trailing zeros so a stock list stays readable', () => {
    expect(formatQuantity('12.000')).toBe('12');
    expect(formatQuantity('12.500')).toBe('12.5');
    expect(formatQuantity('12.505')).toBe('12.505');
  });

  it('groups thousands and keeps the sign', () => {
    expect(formatQuantity('12000.250')).toBe('12,000.25');
    expect(formatQuantity('-4.000')).toBe('-4');
  });
});

describe('formatNumber', () => {
  it('groups a plain count', () => {
    expect(formatNumber(1234)).toBe('1,234');
    expect(formatNumber('7')).toBe('7');
    expect(formatNumber(null)).toBe('');
  });
});

describe('dates', () => {
  // 2026-01-01T19:30:00Z is already 2026-01-02 in Karachi (UTC+5). A document
  // must print the day the shop saw, not the day UTC saw.
  const instant = new Date('2026-01-01T19:30:00Z');

  it('renders the date in the business zone', () => {
    expect(formatDate(instant, 'Asia/Karachi')).toBe('02 Jan 2026');
    expect(formatDate(instant, 'UTC')).toBe('01 Jan 2026');
  });

  it('renders the time in the business zone on a 24-hour clock', () => {
    expect(formatDateTime(instant, 'Asia/Karachi')).toBe('02 Jan 2026, 00:30');
  });

  it('returns nothing for an absent or unparseable value', () => {
    expect(formatDate(null, 'UTC')).toBe('');
    expect(formatDateTime('not a date', 'UTC')).toBe('');
  });
});

describe('formatByType', () => {
  it('routes each column format to its own formatter', () => {
    expect(formatByType('1234.5', 'money', 'UTC')).toBe('1,234.50');
    expect(formatByType('12.500', 'quantity', 'UTC')).toBe('12.5');
    expect(formatByType(4200, 'number', 'UTC')).toBe('4,200');
    expect(formatByType('2026-01-01T19:30:00.000Z', 'date', 'Asia/Karachi')).toBe('02 Jan 2026');
    expect(formatByType('Ali Hassan', 'text', 'UTC')).toBe('Ali Hassan');
  });

  it('renders an empty cell for a null, in every format', () => {
    for (const format of ['text', 'money', 'quantity', 'number', 'date', 'datetime'] as const) {
      expect(formatByType(null, format, 'UTC'), format).toBe('');
    }
  });
});

describe('safeSlug', () => {
  it('produces a filename fragment with no separators', () => {
    expect(safeSlug('Sales by customer')).toBe('sales-by-customer');
    expect(safeSlug('stock/low')).toBe('stock-low');
    expect(safeSlug('../../etc/passwd')).toBe('etc-passwd');
  });

  it('falls back rather than returning an empty name', () => {
    expect(safeSlug('///', 'report')).toBe('report');
  });
});
