import { Banknote, BarChart3, Boxes, HandCoins, TrendingUp, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReportCatalogueEntry, ReportFilter, ReportKey } from './reports.api';

/**
 * How the report catalogue is presented.
 *
 * The server decides which reports exist and which group each one belongs to.
 * This file decides only how a group is *shown* — its shop-floor name, its icon
 * and where it sits in the list. Keeping it that way means a report can never
 * be filed under a heading its own definition disagrees with.
 *
 * A group the server sends that is not listed here still appears, under its own
 * name and at the end. That is the whole safety net: adding a report on the
 * server can never make it invisible here, only unstyled.
 */

export interface CategoryPresentation {
  /** Shop-floor name. The server's group name is the key, not the label. */
  label: string;
  description: string;
  icon: LucideIcon;
}

const PRESENTATION: Record<string, CategoryPresentation> = {
  Sales: {
    label: 'Sales',
    description: 'What was sold, when, and to whom.',
    icon: BarChart3,
  },
  Cash: {
    label: 'Cash & payments',
    description: 'Money through the till — what came in, what went out, what is left.',
    icon: Banknote,
  },
  Credit: {
    label: 'Credit & outstanding',
    description: 'What customers still owe, and what is owed to suppliers.',
    icon: HandCoins,
  },
  Stock: {
    label: 'Inventory & stock',
    description: 'What is on the shelf, what it is worth, and what is running out.',
    icon: Boxes,
  },
  Profit: {
    label: 'Profit & expenses',
    description: 'What the shop earned after its costs.',
    icon: TrendingUp,
  },
  Team: {
    label: 'Employees & performance',
    description: 'How each order booker is selling and recovering.',
    icon: Users,
  },
};

/** The order categories are shown in, most-used first. Anything else follows. */
const ORDER = ['Sales', 'Cash', 'Credit', 'Stock', 'Profit', 'Team'];

const FALLBACK = (group: string): CategoryPresentation => ({
  label: group,
  description: 'Reports in this group.',
  icon: BarChart3,
});

export const presentationFor = (group: string): CategoryPresentation => PRESENTATION[group] ?? FALLBACK(group);

export interface ReportCategory extends CategoryPresentation {
  /** The server's own group name — the value reports are keyed by. */
  group: string;
  reports: ReportCatalogueEntry[];
}

/** Groups the catalogue for display, in the order above; unknown groups last. */
export function categorise(entries: ReportCatalogueEntry[]): ReportCategory[] {
  const byGroup = new Map<string, ReportCatalogueEntry[]>();
  for (const entry of entries) {
    const existing = byGroup.get(entry.group);
    if (existing) existing.push(entry);
    else byGroup.set(entry.group, [entry]);
  }

  return [...byGroup.entries()]
    .sort(([a], [b]) => {
      const left = ORDER.indexOf(a);
      const right = ORDER.indexOf(b);
      // An unlisted group sorts after every listed one, and alphabetically
      // among its own kind, so the order is stable rather than insertion-based.
      if (left === -1 && right === -1) return a.localeCompare(b);
      if (left === -1) return 1;
      if (right === -1) return -1;
      return left - right;
    })
    .map(([group, reports]) => ({ group, reports, ...presentationFor(group) }));
}

/**
 * Whether a report declares any narrowing beyond the shared date range.
 *
 * The period is offered by the screen and applies to every report that honours
 * it; these are the controls that belong to one report alone, and a report with
 * none of them gets no filter row at all rather than an empty one.
 */
export function hasNarrowingFilters(filters: ReportFilter[]): boolean {
  return filters.some((filter) => filter !== 'dateRange');
}

/**
 * Which cells lead somewhere, per report.
 *
 * Only one report has anywhere to go today: a day in the cash summary is a
 * summary *of* the cash book, so its date opens that day's movements. The pair
 * is what makes the summary usable — "we took 40,000 on Tuesday" is a fact you
 * immediately want to see behind.
 *
 * Returns undefined for every other cell, and for a day whose key is not a
 * plain calendar date. Nothing is invented: the cash book already takes a date
 * range, so this is the link a user would otherwise build by hand.
 */
export function drillThroughFor(
  reportKey: ReportKey,
): ((row: Record<string, string | number | null>, column: { key: string }) => string | undefined) | undefined {
  if (reportKey !== 'cash-daily') return undefined;

  return (row, column) => {
    if (column.key !== 'date') return undefined;
    const day = row.date;
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
    return `/reports?report=cash-book&from=${day}&to=${day}`;
  };
}

export interface PeriodFigure {
  label: string;
  /** The server's own value, unformatted. */
  value: string;
  hint: string;
}

/**
 * The daily cash summary, as four figures for the whole period.
 *
 * A month of rows answers "which day", not "how did the period go", and the
 * totals row at the foot covers only the two flow columns — a position cannot
 * be summed down a column, so opening and closing are absent from it. This
 * reads them off the ends of the period instead.
 *
 * Every number here is one the server computed. The opening figure is the
 * oldest row's own opening and the closing is the newest row's own closing,
 * picked by date so the sheet's sort order cannot change them; the two flows
 * are the server's totals. Nothing is added up here.
 *
 * Returns null unless it can be honest: a truncated sheet is missing days at
 * one end, so its ends are not the period's ends.
 */
export function cashPeriodFigures(result: {
  key: ReportKey;
  rows: Record<string, string | number | null>[];
  totals: Record<string, string>;
  truncated: boolean;
}): PeriodFigure[] | null {
  if (result.key !== 'cash-daily' || result.truncated || result.rows.length === 0) return null;

  const days = result.rows.filter((row) => typeof row.date === 'string');
  if (days.length === 0) return null;

  const byDate = [...days].sort((left, right) => String(left.date).localeCompare(String(right.date)));
  const opening = byDate[0]?.opening;
  const closing = byDate[byDate.length - 1]?.closing;
  const received = result.totals.in;
  const paid = result.totals.out;
  if (opening == null || closing == null || received === undefined || paid === undefined) return null;

  return [
    { label: 'Opened with', value: String(opening), hint: 'In the drawer at the start of the first day' },
    { label: 'Cash received', value: received, hint: 'Everything that came into the drawer' },
    { label: 'Cash paid out', value: paid, hint: 'Suppliers and expenses settled in cash' },
    { label: 'Closed with', value: String(closing), hint: 'In the drawer at the end of the last day' },
  ];
}

/**
 * Plain-language notes for the reports whose figures are easy to misread.
 *
 * Deliberately not on every report — a note beside something self-explanatory
 * teaches the reader to skip notes. These four each answer a question the
 * numbers themselves cannot: what is counted, and what is deliberately not.
 *
 * Nothing here describes a calculation this screen performs. Every figure is
 * the server's; these sentences only say which question it answers.
 */
export const REPORT_NOTES: Partial<Record<ReportKey, string>> = {
  'cash-daily':
    'Cash only — a sale settled by bank transfer or on credit never appears here. Each day opens on the previous day’s closing balance, so the figures run continuously across the period.',
  'cash-book':
    'One line per movement through the till, in order, with the balance after each. Opening and closing balances bracket the list. Money settled by any method you have not marked as cash is left out.',
  'sales-daily':
    'Total is what was invoiced that day, paid or on credit. Recovered is old credit customers paid back that day — it was already counted as a sale when it was invoiced, so it sits beside the day’s sales rather than being added to them. For every rupee that reached the till, see the daily cash summary.',
  'sales-monthly':
    'Total is what was invoiced that month. Recovered is earlier credit customers paid back that month; it was counted as a sale when it was invoiced, so it is shown beside the sales and not added to them.',
  'sales-by-customer':
    'Total is what the customer bought in the period. Recovered is what they paid back of credit from before it; that money was already counted as a sale when it was invoiced, so it is not part of Total.',
  profit:
    'Gross profit only: sales less what the goods cost. Each sale keeps the product’s purchase rate from the day it was made, so changing a rate affects sales made afterwards and leaves earlier ones as they were. A discount given on a whole invoice cannot belong to one product, so it appears as its own line — which is what makes this total the same as the profit and loss report. Running costs are not deducted here; the profit and loss report does that.',
};
