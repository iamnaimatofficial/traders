import { describe, expect, it } from 'vitest';
import { formatDate } from './format';
import { describeRange, fromIsoDate, rangePresets, toIsoDate } from './date-ranges';

// A Wednesday, mid-month, so "this week" and "this month" start on different days.
const TODAY = new Date(2026, 8, 16);

// Expected text is built with the app's own formatter, not typed out, so the tests do not
// hard-code how this ICU version abbreviates September.
const day = (dayOfMonth: number) => formatDate(new Date(2026, 8, dayOfMonth));

describe('describeRange', () => {
  it('says "All time" when neither end is set', () => {
    expect(describeRange('', '', TODAY)).toBe('All time');
  });

  it('names the ranges a shop asks for by name', () => {
    const iso = (offset: number) => toIsoDate(new Date(2026, 8, 16 + offset));

    expect(describeRange(iso(0), iso(0), TODAY)).toBe('Today');
    expect(describeRange(iso(-1), iso(-1), TODAY)).toBe('Yesterday');
    expect(describeRange('2026-09-01', '2026-09-16', TODAY)).toBe('This month');
    expect(describeRange('2026-09-14', '2026-09-16', TODAY)).toBe('This week');
  });

  it('agrees with every preset in the calendar, so a range has one name everywhere', () => {
    for (const preset of rangePresets(TODAY)) {
      expect(describeRange(toIsoDate(preset.from), toIsoDate(preset.to), TODAY)).toBe(preset.label);
    }
  });

  it('falls back to the dates for a range with no name', () => {
    expect(describeRange('2026-09-02', '2026-09-05', TODAY)).toBe(`${day(2)} – ${day(5)}`);
  });

  it('shows a single unnamed day as one date', () => {
    expect(describeRange('2026-09-02', '2026-09-02', TODAY)).toBe(day(2));
  });

  it('describes an open-ended range from whichever end it has', () => {
    expect(describeRange('2026-09-02', '', TODAY)).toBe(`From ${day(2)}`);
    expect(describeRange('', '2026-09-02', TODAY)).toBe(`Up to ${day(2)}`);
  });

  it('keeps the local day a date picker chose', () => {
    // `new Date('2026-09-02')` is UTC midnight — the previous evening in any zone
    // behind UTC. The caption has to say the 2nd because the user picked the 2nd.
    expect(fromIsoDate('2026-09-02')?.getDate()).toBe(2);
    expect(describeRange('2026-09-02', '2026-09-02', TODAY)).toBe(day(2));
  });
});
