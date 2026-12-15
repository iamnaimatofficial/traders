import type { UsageLimitConfig } from '../../config/env.js';

/**
 * The text of `npm run storage:usage`: the requests this application has made to R2,
 * month by month, against the limits it holds itself to.
 */

export interface UsageRow {
  month: string;
  classA: number;
  classB: number;
}

const MONTHS_SHOWN = 12;
const number = (value: number) => value.toLocaleString('en-US');
const share = (used: number, limit: number) => `${((used / limit) * 100).toFixed(1)}%`;

export function describeUsage(rows: UsageRow[], policy: UsageLimitConfig, currentMonth: string): string[] {
  const shown = new Map(rows.map((row) => [row.month, row]));
  // This month is always there, even before the first request of it.
  if (!shown.has(currentMonth)) shown.set(currentMonth, { month: currentMonth, classA: 0, classB: 0 });
  const months = [...shown.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, MONTHS_SHOWN);

  const lines = ['R2 requests this application has made, by calendar month (UTC).', ''];
  lines.push(
    policy.enabled
      ? `The limit is on: once either class reaches its limit in a month (Class A ${number(policy.classA)} writes, ` +
          `Class B ${number(policy.classB)} reads), R2 is not used again until the next month, and pictures kept ` +
          'there show as the default image.'
      : 'The limit is off: nothing is counted and nothing is refused. What is listed was counted while it was on.',
  );
  lines.push(
    'Only the requests this server makes are counted. The ones a browser makes to the public address are not, so ' +
      "Cloudflare's own figures are higher.",
    '',
    `  ${'month'.padEnd(8)}  ${'Class A (writes)'.padEnd(30)}  Class B (reads)`,
  );

  for (const row of months) {
    const a = `${number(row.classA)} / ${number(policy.classA)}  ${share(row.classA, policy.classA)}`;
    const b = `${number(row.classB)} / ${number(policy.classB)}  ${share(row.classB, policy.classB)}`;
    const reached = policy.enabled && (row.classA >= policy.classA || row.classB >= policy.classB);
    const note = !reached ? '' : row.month === currentMonth ? '   REACHED: R2 is not used again until next month' : '   reached';
    lines.push(`  ${row.month.padEnd(8)}  ${a.padEnd(30)}  ${b}${note}`);
  }
  return lines;
}
