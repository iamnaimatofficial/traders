import { describe, expect, it } from 'vitest';
import { formatDateInput, isWithin, parseDateInput } from './date-input';

describe('formatDateInput', () => {
  it('writes a date day first, the way the shop does', () => {
    expect(formatDateInput('2026-12-15')).toBe('15-12-2026');
    expect(formatDateInput('2026-01-05')).toBe('05-01-2026');
  });

  it('is empty for nothing, and for something that is not a date', () => {
    expect(formatDateInput('')).toBe('');
    expect(formatDateInput('soon')).toBe('');
    expect(formatDateInput('2026-13-45')).toBe('');
  });
});

describe('parseDateInput', () => {
  it.each([
    ['15-12-2026', '2026-12-15'],
    ['15/12/2026', '2026-12-15'],
    ['15.12.2026', '2026-12-15'],
    ['15 12 2026', '2026-12-15'],
    ['5-1-2026', '2026-01-05'],
    ['15122026', '2026-12-15'],
    ['  15-12-2026  ', '2026-12-15'],
  ])('reads %s, day first', (text, iso) => {
    expect(parseDateInput(text)).toBe(iso);
  });

  it('reads a date written year first, as the old date boxes took it', () => {
    expect(parseDateInput('2026-12-15')).toBe('2026-12-15');
    expect(parseDateInput('2026-1-5')).toBe('2026-01-05');
    expect(parseDateInput('2026/12/15')).toBe('2026-12-15');
  });

  it('reads a two-digit year as this century, or the last one for the high ones', () => {
    expect(parseDateInput('15-12-26')).toBe('2026-12-15');
    expect(parseDateInput('15-12-49')).toBe('2049-12-15');
    expect(parseDateInput('15-12-99')).toBe('1999-12-15');
  });

  it('refuses a day that does not exist, rather than rolling it into the next month', () => {
    expect(parseDateInput('31-02-2026')).toBeNull();
    expect(parseDateInput('29-02-2026')).toBeNull();
    expect(parseDateInput('29-02-2028')).toBe('2028-02-29');
    expect(parseDateInput('32-01-2026')).toBeNull();
    expect(parseDateInput('15-13-2026')).toBeNull();
    expect(parseDateInput('00-12-2026')).toBeNull();
  });

  it('refuses what is not a date, or not all of one', () => {
    expect(parseDateInput('')).toBeNull();
    expect(parseDateInput('   ')).toBeNull();
    expect(parseDateInput('tomorrow')).toBeNull();
    expect(parseDateInput('15-12')).toBeNull();
    expect(parseDateInput('15-12-2')).toBeNull();
    expect(parseDateInput('1512')).toBeNull();
  });

  it('refuses a year nobody means', () => {
    expect(parseDateInput('15-12-1850')).toBeNull();
    expect(parseDateInput('15-12-2300')).toBeNull();
  });
});

describe('isWithin', () => {
  it('holds a date between two others, both ends included', () => {
    expect(isWithin('2026-12-15', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isWithin('2026-12-01', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isWithin('2026-12-31', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isWithin('2026-11-30', '2026-12-01', '2026-12-31')).toBe(false);
    expect(isWithin('2027-01-01', '2026-12-01', '2026-12-31')).toBe(false);
  });

  it('treats a missing bound as no bound', () => {
    expect(isWithin('1999-01-01')).toBe(true);
    expect(isWithin('2026-12-15', undefined, '2026-12-31')).toBe(true);
    expect(isWithin('2027-01-01', '', '2026-12-31')).toBe(false);
    expect(isWithin('2026-11-01', '2026-12-01', '')).toBe(false);
  });
});
