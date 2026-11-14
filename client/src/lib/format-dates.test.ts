import { describe, expect, it } from 'vitest';
import { formatDayRange, formatLongDateKey, formatPercent, weekdayOfKey } from './format';

describe('dashboard date captions', () => {
  it('names the day in full', () => {
    expect(formatLongDateKey('2026-11-14')).toBe('Saturday 14 November 2026');
    expect(weekdayOfKey('2026-11-07')).toBe('Saturday');
  });

  it('reads a stretch of a month as "1 to 14 Nov"', () => {
    expect(formatDayRange('2026-11-01', '2026-11-14')).toBe('1 to 14 Nov');
    expect(formatDayRange('2026-02-01', '2026-02-28')).toBe('1 to 28 Feb');
    // The same abbreviation on every machine, whatever its ICU calls September.
    expect(formatDayRange('2026-09-01', '2026-09-14')).toBe('1 to 14 Sep');
  });
});

describe('formatPercent', () => {
  it('keeps the sign and drops a trailing .0', () => {
    expect(formatPercent('25.2')).toBe('25.2%');
    expect(formatPercent('25.0')).toBe('25%');
    expect(formatPercent('-3.4')).toBe('-3.4%');
  });
});
