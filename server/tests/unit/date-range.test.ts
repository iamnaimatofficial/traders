import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/app-error.js';
import {
  assertValidTimeZone,
  dayRange,
  enumerateDateKeys,
  localDateBounds,
  localDateKey,
  localDayOffset,
  localTimeKey,
  monthRange,
  previousMonthToDate,
  startOfDayUtc,
  trailingDaysRange,
} from '../../src/utils/date-range.js';

const KARACHI = 'Asia/Karachi'; // UTC+5, no daylight saving
const LONDON = 'Europe/London'; // UTC+0 / UTC+1, changes twice a year
const CHATHAM = 'Pacific/Chatham'; // UTC+12:45 — a non-whole-hour offset

const iso = (date: Date) => date.toISOString();

describe('startOfDayUtc', () => {
  it('resolves midnight in a fixed-offset zone', () => {
    // Midnight in Karachi is 19:00 UTC the previous day.
    expect(iso(startOfDayUtc(2026, 9, 2, KARACHI))).toBe('2026-09-01T19:00:00.000Z');
  });

  it('resolves midnight in UTC itself', () => {
    expect(iso(startOfDayUtc(2026, 9, 2, 'UTC'))).toBe('2026-09-02T00:00:00.000Z');
  });

  it('handles a zone whose offset is not a whole number of hours', () => {
    // Chatham is UTC+12:45 in winter, so its midnight is 11:15 UTC the day before.
    expect(iso(startOfDayUtc(2026, 7, 15, CHATHAM))).toBe('2026-07-14T11:15:00.000Z');
  });

  it('accounts for daylight saving on both sides of a change', () => {
    // London is UTC+0 in January and UTC+1 in July.
    expect(iso(startOfDayUtc(2026, 1, 15, LONDON))).toBe('2026-01-15T00:00:00.000Z');
    expect(iso(startOfDayUtc(2026, 7, 15, LONDON))).toBe('2026-07-14T23:00:00.000Z');
  });

  it('normalises an out-of-range day into the next or previous month', () => {
    // Day 32 of January is 1 February; day 0 is 31 December.
    expect(iso(startOfDayUtc(2026, 1, 32, 'UTC'))).toBe('2026-02-01T00:00:00.000Z');
    expect(iso(startOfDayUtc(2026, 1, 0, 'UTC'))).toBe('2025-12-31T00:00:00.000Z');
  });
});

describe('dayRange', () => {
  it('bounds the local day, not the UTC day', () => {
    // 02:00 in Karachi on 2 September is 21:00 UTC on 1 September. A UTC-based
    // "today" would file this sale under the previous day.
    const earlyMorning = new Date('2026-09-01T21:00:00.000Z');
    const range = dayRange(earlyMorning, KARACHI);

    expect(iso(range.start)).toBe('2026-09-01T19:00:00.000Z');
    expect(iso(range.end)).toBe('2026-09-02T19:00:00.000Z');
    expect(earlyMorning >= range.start && earlyMorning < range.end).toBe(true);
  });

  it('places an instant one second before local midnight in the earlier day', () => {
    const justBefore = new Date('2026-09-01T18:59:59.999Z'); // 23:59:59.999 in Karachi
    const range = dayRange(justBefore, KARACHI);
    expect(iso(range.end)).toBe('2026-09-01T19:00:00.000Z');
  });

  it('places an instant exactly at local midnight in the later day', () => {
    const atMidnight = new Date('2026-09-01T19:00:00.000Z');
    const range = dayRange(atMidnight, KARACHI);
    // The range is half-open, so midnight belongs to the day it opens.
    expect(iso(range.start)).toBe('2026-09-01T19:00:00.000Z');
  });

  it('spans exactly 24 hours in a zone with no daylight saving', () => {
    const range = dayRange(new Date('2026-09-02T10:00:00.000Z'), KARACHI);
    expect(range.end.getTime() - range.start.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('spans 23 hours on the day a zone springs forward', () => {
    // London moves to BST at 01:00 UTC on 29 March 2026.
    const range = dayRange(new Date('2026-03-29T12:00:00.000Z'), LONDON);
    expect(range.end.getTime() - range.start.getTime()).toBe(23 * 60 * 60 * 1000);
  });

  it('spans 25 hours on the day a zone falls back', () => {
    // London returns to GMT at 02:00 local on 25 October 2026.
    const range = dayRange(new Date('2026-10-25T12:00:00.000Z'), LONDON);
    expect(range.end.getTime() - range.start.getTime()).toBe(25 * 60 * 60 * 1000);
  });
});

describe('monthRange', () => {
  it('bounds the local calendar month', () => {
    const range = monthRange(new Date('2026-09-15T10:00:00.000Z'), KARACHI);
    expect(iso(range.start)).toBe('2026-08-31T19:00:00.000Z');
    expect(iso(range.end)).toBe('2026-09-30T19:00:00.000Z');
  });

  it('rolls the year over in December', () => {
    const range = monthRange(new Date('2026-12-20T10:00:00.000Z'), 'UTC');
    expect(iso(range.start)).toBe('2026-12-01T00:00:00.000Z');
    expect(iso(range.end)).toBe('2027-01-01T00:00:00.000Z');
  });

  it('covers the whole of a February in a leap year', () => {
    const range = monthRange(new Date('2028-02-10T10:00:00.000Z'), 'UTC');
    expect(iso(range.end)).toBe('2028-03-01T00:00:00.000Z');
    expect((range.end.getTime() - range.start.getTime()) / 86_400_000).toBe(29);
  });

  it('includes an instant that falls in the previous UTC month but the current local one', () => {
    // 01:00 on 1 September in Karachi is 20:00 on 31 August UTC.
    const instant = new Date('2026-08-31T20:00:00.000Z');
    const range = monthRange(instant, KARACHI);
    expect(instant >= range.start && instant < range.end).toBe(true);
    expect(iso(range.end)).toBe('2026-09-30T19:00:00.000Z');
  });
});

describe('trailingDaysRange', () => {
  it('treats one day as today alone', () => {
    const now = new Date('2026-09-02T10:00:00.000Z');
    expect(trailingDaysRange(now, 1, KARACHI)).toEqual(dayRange(now, KARACHI));
  });

  it('counts back inclusive of today, so 7 days is today plus six', () => {
    const range = trailingDaysRange(new Date('2026-09-02T10:00:00.000Z'), 7, KARACHI);
    expect(iso(range.start)).toBe('2026-08-26T19:00:00.000Z');
    expect(iso(range.end)).toBe('2026-09-02T19:00:00.000Z');
    expect((range.end.getTime() - range.start.getTime()) / 86_400_000).toBe(7);
  });

  it('crosses a month boundary correctly', () => {
    const range = trailingDaysRange(new Date('2026-03-02T10:00:00.000Z'), 5, 'UTC');
    expect(iso(range.start)).toBe('2026-02-26T00:00:00.000Z');
  });
});

describe('localDateKey', () => {
  it('labels an instant with the local date, not the UTC one', () => {
    // 21:00 UTC on 1 September is already 2 September in Karachi.
    expect(localDateKey(new Date('2026-09-01T21:00:00.000Z'), KARACHI)).toBe('2026-09-02');
    expect(localDateKey(new Date('2026-09-01T21:00:00.000Z'), 'UTC')).toBe('2026-09-01');
  });

  it('zero-pads month and day', () => {
    expect(localDateKey(new Date('2026-01-05T12:00:00.000Z'), 'UTC')).toBe('2026-01-05');
  });
});

describe('localTimeKey', () => {
  it('gives the local wall-clock time on the 24-hour clock', () => {
    expect(localTimeKey(new Date('2026-11-16T10:45:30.000Z'), KARACHI)).toBe('15:45');
    // Midnight is 00, never 24.
    expect(localTimeKey(new Date('2026-11-16T19:00:00.000Z'), KARACHI)).toBe('00:00');
    expect(localTimeKey(new Date('2026-11-16T03:05:00.000Z'), 'UTC')).toBe('03:05');
    expect(localTimeKey(new Date('2026-11-16T00:00:00.000Z'), CHATHAM)).toBe('13:45');
  });
});

describe('enumerateDateKeys', () => {
  it('lists every local day in a range, in order', () => {
    const range = trailingDaysRange(new Date('2026-09-02T10:00:00.000Z'), 4, KARACHI);
    expect(enumerateDateKeys(range, KARACHI)).toEqual(['2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02']);
  });

  it('returns a single key for a one-day range', () => {
    const range = dayRange(new Date('2026-09-02T10:00:00.000Z'), KARACHI);
    expect(enumerateDateKeys(range, KARACHI)).toEqual(['2026-09-02']);
  });

  it('produces one key per day across a daylight-saving change', () => {
    // Spanning the spring-forward day: still one bucket per local day.
    const range = { start: new Date('2026-03-27T00:00:00.000Z'), end: new Date('2026-03-31T23:00:00.000Z') };
    const keys = enumerateDateKeys(range, LONDON);
    expect(keys).toEqual(['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31']);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('assertValidTimeZone', () => {
  it('accepts real zones', () => {
    for (const zone of [KARACHI, LONDON, CHATHAM, 'UTC', 'America/New_York']) {
      expect(() => assertValidTimeZone(zone)).not.toThrow();
    }
  });

  it('rejects anything the runtime does not recognise, as a 422', () => {
    try {
      assertValidTimeZone('Mars/Olympus_Mons');
      expect.unreachable('an unknown zone should be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(422);
      expect((error as AppError).details).toMatchObject({ fieldErrors: { timezone: expect.anything() } });
    }
  });
});

describe('localDateBounds', () => {
  it('turns one local day into the UTC instants that bound it', () => {
    const { start, end } = localDateBounds('2026-09-02', '2026-09-02', KARACHI);

    // Midnight in Karachi is 19:00 UTC the previous day, so "2 September" in the
    // shop is 1 September 19:00 to 2 September 19:00 in UTC.
    expect(start && iso(start)).toBe('2026-09-01T19:00:00.000Z');
    expect(end && iso(end)).toBe('2026-09-02T19:00:00.000Z');
  });

  it('is half-open, so the last minute of the closing day is inside and the next midnight is not', () => {
    const { start, end } = localDateBounds('2026-09-02', '2026-09-02', KARACHI);
    const inRange = (instant: string) => {
      const at = new Date(instant);
      return at >= start! && at < end!;
    };

    // 23:59 Karachi on the 2nd.
    expect(inRange('2026-09-02T18:59:00.000Z')).toBe(true);
    // 00:00 Karachi on the 3rd — the next day, and the exact instant `end` names.
    expect(inRange('2026-09-02T19:00:00.000Z')).toBe(false);
    // 00:00 Karachi on the 2nd — the first instant of the day.
    expect(inRange('2026-09-01T19:00:00.000Z')).toBe(true);
    expect(inRange('2026-09-01T18:59:59.999Z')).toBe(false);
  });

  it('spans several days from the start of the first to the end of the last', () => {
    const { start, end } = localDateBounds('2026-09-01', '2026-09-03', KARACHI);

    expect(start && iso(start)).toBe('2026-08-31T19:00:00.000Z');
    expect(end && iso(end)).toBe('2026-09-03T19:00:00.000Z');
  });

  it('leaves an omitted end open', () => {
    expect(localDateBounds('2026-09-02', undefined, KARACHI)).toEqual({
      start: new Date('2026-09-01T19:00:00.000Z'),
    });
    expect(localDateBounds(undefined, '2026-09-02', KARACHI)).toEqual({
      end: new Date('2026-09-02T19:00:00.000Z'),
    });
    expect(localDateBounds(undefined, undefined, KARACHI)).toEqual({});
  });

  it('ignores a value that is not a calendar date', () => {
    expect(localDateBounds('yesterday', '2026-09-02T10:00:00Z', KARACHI)).toEqual({});
  });

  it('measures a short day on the day a zone springs forward', () => {
    // 29 March 2026 is 23 hours long in London: 01:00 GMT becomes 02:00 BST.
    const { start, end } = localDateBounds('2026-03-29', '2026-03-29', LONDON);

    expect(start && iso(start)).toBe('2026-03-29T00:00:00.000Z');
    expect(end && iso(end)).toBe('2026-03-29T23:00:00.000Z');
  });

  it('agrees with dayRange, which the dashboard uses for the same question', () => {
    // The whole point of sharing the arithmetic: a list filtered to "today" and
    // the dashboard's "today" tile must be asking about the same hours.
    const instant = new Date('2026-09-02T10:00:00.000Z');
    const key = localDateKey(instant, KARACHI);
    const bounds = localDateBounds(key, key, KARACHI);
    const day = dayRange(instant, KARACHI);

    expect(bounds.start).toEqual(day.start);
    expect(bounds.end).toEqual(day.end);
  });
});

describe('localDayOffset', () => {
  it('finds the same weekday last week as a local day', () => {
    // 11:00 on Saturday 14 November in Karachi; a week earlier is Saturday 7 November.
    expect(localDayOffset(new Date('2026-11-14T06:00:00.000Z'), -7, 'Asia/Karachi')).toEqual({
      start: new Date('2026-11-06T19:00:00.000Z'),
      end: new Date('2026-11-07T19:00:00.000Z'),
    });
  });
});

describe('previousMonthToDate', () => {
  it('covers the same days of last month as the month so far', () => {
    expect(previousMonthToDate(new Date('2026-11-14T06:00:00.000Z'), 'Asia/Karachi')).toEqual({
      start: new Date('2026-09-30T19:00:00.000Z'),
      end: new Date('2026-10-14T19:00:00.000Z'),
    });
  });

  it('takes all of a shorter last month rather than a day it does not have', () => {
    expect(previousMonthToDate(new Date('2026-03-31T06:00:00.000Z'), 'UTC')).toEqual({
      start: new Date('2026-02-01T00:00:00.000Z'),
      end: new Date('2026-03-01T00:00:00.000Z'),
    });
  });

  it('steps back across the year in January', () => {
    expect(previousMonthToDate(new Date('2027-01-10T06:00:00.000Z'), 'UTC')).toEqual({
      start: new Date('2026-12-01T00:00:00.000Z'),
      end: new Date('2026-12-11T00:00:00.000Z'),
    });
  });
});
