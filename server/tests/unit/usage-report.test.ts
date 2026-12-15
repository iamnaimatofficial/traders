import { describe, expect, it } from 'vitest';
import { describeUsage } from '../../src/modules/storage/usage-report.js';

const POLICY = { enabled: true, classA: 1_000_000, classB: 10_000_000 };

describe('the usage report', () => {
  it('shows each month with what was used and what share of the limit that is, newest first', () => {
    const lines = describeUsage(
      [
        { month: '2026-11', classA: 12, classB: 900 },
        { month: '2026-12', classA: 250_000, classB: 1_000_000 },
      ],
      POLICY,
      '2026-12',
    ).join('\n');

    expect(lines.indexOf('2026-12')).toBeLessThan(lines.indexOf('2026-11'));
    expect(lines).toContain('250,000 / 1,000,000');
    expect(lines).toContain('25.0%');
    expect(lines).toContain('1,000,000 / 10,000,000');
    expect(lines).toContain('10.0%');
  });

  it('says plainly what the limit is, and that R2 stops being used when either class reaches it', () => {
    const text = describeUsage([], POLICY, '2026-12').join('\n');

    expect(text).toMatch(/limit is on/i);
    expect(text).toContain('1,000,000');
    expect(text).toContain('10,000,000');
    expect(text).toMatch(/either/i);
  });

  it('marks a month that has reached it, but only the month it is now', () => {
    const lines = describeUsage(
      [
        { month: '2026-11', classA: 1_000_000, classB: 5 },
        { month: '2026-12', classA: 3, classB: 10_000_000 },
      ],
      POLICY,
      '2026-12',
    );

    const december = lines.find((line) => line.includes('2026-12'));
    const november = lines.find((line) => line.includes('2026-11'));
    expect(december).toMatch(/reached/i);
    expect(december).toMatch(/not used again until next month/i);
    expect(november).toMatch(/reached/i);
    expect(november).not.toMatch(/not used again/i);
  });

  it('shows the current month even before anything has been counted in it', () => {
    const lines = describeUsage([{ month: '2026-11', classA: 4, classB: 4 }], POLICY, '2026-12');

    expect(lines.some((line) => line.includes('2026-12') && line.includes('0 / 1,000,000'))).toBe(true);
  });

  it('says that nothing is counted or refused when the limit is switched off', () => {
    const text = describeUsage([{ month: '2026-12', classA: 7, classB: 7 }], { ...POLICY, enabled: false }, '2026-12').join('\n');

    expect(text).toMatch(/limit is off/i);
    expect(text).toMatch(/nothing is counted/i);
  });

  it('keeps only the last twelve months', () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({ month: `2025-${String(index + 1).padStart(2, '0')}`, classA: 1, classB: 1 }));
    const lines = describeUsage(rows, POLICY, '2026-12');

    expect(lines.filter((line) => /^\s*20\d\d-\d\d/.test(line))).toHaveLength(12);
  });
});
