import { describe, expect, it } from 'vitest';
import { formatWhatsAppNumber, toWhatsAppNumber } from '../../src/modules/whatsapp/phone.js';
import {
  POLICY,
  hourInZone,
  isInsideSendingWindow,
  nextWindowOpen,
  randomGapMs,
  retryDelayMs,
} from '../../src/modules/whatsapp/policy.js';

const digits = (raw: string | null | undefined) => {
  const result = toWhatsAppNumber(raw);
  return result.ok ? result.digits : `INVALID: ${result.reason}`;
};

describe('turning a typed number into one WhatsApp understands', () => {
  it.each([
    ['0300-1234567', '923001234567'],
    ['03001234567', '923001234567'],
    ['0300 1234567', '923001234567'],
    ['(0300) 123 4567', '923001234567'],
    ['3001234567', '923001234567'],
    ['923001234567', '923001234567'],
    ['+92 300 1234567', '923001234567'],
    ['+92-300-1234567', '923001234567'],
    ['0092 300 1234567', '923001234567'],
    ['  0345 7654321 ', '923457654321'],
  ])('reads Pakistani mobile %j as %s', (raw, expected) => {
    expect(digits(raw)).toBe(expected);
  });

  it('accepts a foreign number only when it says it is one', () => {
    expect(digits('+1 415 555 2671')).toBe('14155552671');
    expect(digits('00971 50 123 4567')).toBe('971501234567');
    expect(digits('+44 7911 123456')).toBe('447911123456');
  });

  it('will not guess the country of a number that does not say', () => {
    expect(digits('14155552671')).toMatch(/^INVALID/);
    expect(digits('7911123456')).toMatch(/^INVALID/);
  });

  it('refuses Pakistani landlines, which are not on WhatsApp, and says why', () => {
    for (const landline of ['042 35123456', '021-34567890', '+92 51 2345678', '0512345678']) {
      expect(digits(landline)).toMatch(/landline/i);
    }
  });

  it('refuses numbers of the wrong length', () => {
    expect(digits('0300123456')).toMatch(/^INVALID/);
    expect(digits('030012345678')).toMatch(/too many digits/i);
    expect(digits('+92 300 12345678')).toMatch(/too many digits/i);
    expect(digits('1234')).toMatch(/^INVALID/);
    expect(digits('+1234567')).toMatch(/not the right length/i);
    expect(digits('+1234567890123456')).toMatch(/not the right length/i);
  });

  it('refuses a Pakistani mobile whose operator code is wrong', () => {
    expect(digits('02001234567')).toMatch(/^INVALID/);
    expect(digits('+92 200 1234567')).toMatch(/^INVALID/);
  });

  it('refuses nothing, blank and letters', () => {
    expect(digits(null)).toMatch(/no phone number/i);
    expect(digits(undefined)).toMatch(/no phone number/i);
    expect(digits('   ')).toMatch(/no phone number/i);
    expect(digits('call me')).toMatch(/^INVALID/);
  });

  it('shows a number back to a person in a readable spelling', () => {
    expect(formatWhatsAppNumber('923001234567')).toBe('+92 300 1234567');
    expect(formatWhatsAppNumber('14155552671')).toBe('+14155552671');
  });
});

describe('the sending window', () => {
  // Asia/Karachi is UTC+5 all year, so 04:00Z is 09:00 there.
  const at = (iso: string) => new Date(iso);

  it('reads the hour in the shop’s own zone, not the server’s', () => {
    expect(hourInZone(at('2026-10-14T04:00:00Z'), 'Asia/Karachi')).toBe(9);
    expect(hourInZone(at('2026-10-14T04:00:00Z'), 'UTC')).toBe(4);
    expect(hourInZone(at('2026-10-14T19:30:00Z'), 'Asia/Karachi')).toBe(0);
  });

  it('opens at 9 and closes at 8pm, start included and end excluded', () => {
    expect(isInsideSendingWindow(at('2026-10-14T03:59:59Z'), 'Asia/Karachi')).toBe(false);
    expect(isInsideSendingWindow(at('2026-10-14T04:00:00Z'), 'Asia/Karachi')).toBe(true);
    expect(isInsideSendingWindow(at('2026-10-14T14:59:59Z'), 'Asia/Karachi')).toBe(true);
    expect(isInsideSendingWindow(at('2026-10-14T15:00:00Z'), 'Asia/Karachi')).toBe(false);
  });

  it('is closed in the small hours', () => {
    expect(isInsideSendingWindow(at('2026-10-14T21:00:00Z'), 'Asia/Karachi')).toBe(false);
  });

  it('says it is open now when it is', () => {
    const now = at('2026-10-14T08:00:00Z');
    expect(nextWindowOpen(now, 'Asia/Karachi')).toEqual(now);
  });

  it('opens this morning when it is still before opening time', () => {
    // 02:00 in Karachi on the 14th → opens 09:00 the same day = 04:00Z.
    expect(nextWindowOpen(at('2026-10-13T21:00:00Z'), 'Asia/Karachi')).toEqual(at('2026-10-14T04:00:00Z'));
  });

  it('opens tomorrow morning once today’s window has closed', () => {
    // 21:00 in Karachi on the 14th → opens 09:00 on the 15th = 04:00Z.
    expect(nextWindowOpen(at('2026-10-14T16:00:00Z'), 'Asia/Karachi')).toEqual(at('2026-10-15T04:00:00Z'));
  });
});

describe('pacing and retries', () => {
  it('pauses a random 4 to 10 seconds, never outside that', () => {
    expect(randomGapMs(() => 0)).toBe(POLICY.gapMinMs);
    expect(randomGapMs(() => 0.999999)).toBe(POLICY.gapMaxMs);
    for (let i = 0; i < 200; i += 1) {
      const gap = randomGapMs();
      expect(gap).toBeGreaterThanOrEqual(4_000);
      expect(gap).toBeLessThanOrEqual(10_000);
    }
  });

  it('waits a minute before the second try, five before the third', () => {
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(2)).toBe(5 * 60_000);
  });

  it('holds at the longest wait rather than running off the end', () => {
    expect(retryDelayMs(3)).toBe(5 * 60_000);
    expect(retryDelayMs(10)).toBe(5 * 60_000);
    expect(retryDelayMs(0)).toBe(60_000);
  });
});
