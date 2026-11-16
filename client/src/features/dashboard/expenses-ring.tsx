import type { UseQueryResult } from '@tanstack/react-query';
import { Receipt } from 'lucide-react';
import { MoneyText } from '@/components/ui/money-text';
import { countOf, formatMoney, formatShare, moneyParts } from '@/lib/format';
import { compactNumber } from './chart-theme';
import type { DashboardCharts, DashboardProfitSummary } from './dashboard.api';
import { ChartCard, PanelLink } from './dashboard-parts';

type Category = DashboardProfitSummary['byCategory'][number];

/** How many of the largest categories get a slice of their own; the rest share "Other". */
const NAMED_SLICES = 5;
/** Categorical chart tokens, so the slices follow the theme. "Other" is the quiet axis grey. */
const SLICE_COLOURS = ['--chart-3', '--chart-4', '--chart-1', '--chart-2', '--chart-5'] as const;
const OTHER_COLOUR = '--chart-axis';

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** The surface left showing between two slices, in the ring's own units. */
const SLICE_GAP = 2;

interface ExpenseSlice {
  id: string;
  name: string;
  amount: string;
  /** How many expenses were recorded under it. */
  count: number;
  /** How many categories it stands for: 1, except for "Other". */
  categories: number;
  colour: string;
}

/**
 * The categories as the ring draws them: the five largest by name, largest
 * first, and everything after them folded into one "Other". The folded amount
 * is added up in paisa, so it is exact rather than a float's idea of a sum.
 */
function expenseSlices(categories: Category[]): ExpenseSlice[] {
  const named = categories.slice(0, NAMED_SLICES).map((category, index) => ({
    id: category.categoryId,
    name: category.categoryName,
    amount: category.amount,
    count: category.count,
    categories: 1,
    colour: SLICE_COLOURS[index] ?? OTHER_COLOUR,
  }));
  const rest = categories.slice(NAMED_SLICES);
  if (rest.length === 0) return named;

  const paisa = rest.reduce((sum, category) => sum + Math.round(Number(category.amount) * 100), 0);
  return [
    ...named,
    {
      id: 'other',
      name: 'Other',
      amount: (paisa / 100).toFixed(2),
      count: rest.reduce((sum, category) => sum + category.count, 0),
      categories: rest.length,
      colour: OTHER_COLOUR,
    },
  ];
}

/**
 * Where each slice starts on the ring and how long it runs, in the ring's own
 * units. The ring closes on the sum of its own slices, so rounding in any one
 * figure can never leave a sliver open or overlap the start; a hairline of
 * surface is left between slices when there is more than one.
 */
function ringArcs(slices: ExpenseSlice[]): (ExpenseSlice & { start: number; length: number })[] {
  const drawn = slices.reduce((sum, slice) => sum + Number(slice.amount), 0) || 1;
  const gap = slices.length > 1 ? SLICE_GAP : 0;
  const spans = slices.map((slice) => (Number(slice.amount) / drawn) * CIRCUMFERENCE);
  return slices.map((slice, index) => ({
    ...slice,
    start: spans.slice(0, index).reduce((sum, span) => sum + span, 0),
    length: Math.max(0, (spans[index] ?? 0) - gap),
  }));
}

/**
 * Where the period's running costs went, as a ring with the total in the middle
 * and a legend of each category's amount and share beside its colour.
 */
export function ExpensesRing({
  query,
  currency,
  days,
}: {
  query: UseQueryResult<DashboardCharts>;
  currency: string;
  days: number;
}) {
  return (
    <ChartCard
      title="Expenses by category"
      description={`Last ${days} days, where the running costs went.`}
      icon={Receipt}
      tint="amber"
      actions={<PanelLink to="/expenses">Expenses</PanelLink>}
      query={query}
      loadingLabel="Loading expenses…"
      isEmpty={(data) => data.profitSummary.byCategory.length === 0}
      empty={{
        title: 'No expenses in this period',
        description: 'Record an expense and where it went will appear here.',
      }}
    >
      {(data) => <ExpensesBody summary={data.profitSummary} currency={currency} days={data.days} />}
    </ChartCard>
  );
}

function ExpensesBody({ summary, currency, days }: { summary: DashboardProfitSummary; currency: string; days: number }) {
  const slices = expenseSlices(summary.byCategory);
  const total = summary.expenses;

  const arcs = ringArcs(slices);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Expenses over the last {days} days, {formatMoney(total, currency)} in all, by category.
      </figcaption>
      <table className="sr-only">
        <caption>Expenses by category, last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Recorded</th>
            <th scope="col">Amount</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {slices.map((slice) => (
            <tr key={slice.id}>
              <th scope="row">
                {slice.categories > 1 ? `Other, ${countOf(slice.categories, 'category', 'categories')}` : slice.name}
              </th>
              <td>{slice.count}</td>
              <td>{formatMoney(slice.amount, currency)}</td>
              <td>{formatShare(slice.amount, total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div aria-hidden className="flex flex-col items-center gap-5">
        <div className="relative h-[8.5rem] w-[8.5rem] shrink-0">
          <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
            <circle cx="64" cy="64" r={RADIUS} fill="none" strokeWidth={18} style={{ stroke: 'hsl(var(--line-subtle))' }} />
            {arcs.map((arc) => (
              <circle
                key={arc.id}
                cx="64"
                cy="64"
                r={RADIUS}
                fill="none"
                strokeWidth={18}
                strokeDasharray={`${arc.length} ${CIRCUMFERENCE}`}
                strokeDashoffset={-arc.start}
                style={{ stroke: `hsl(var(${arc.colour}))` }}
              />
            ))}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <span>
              <span className="block text-[0.9375rem] font-extrabold tracking-[-0.02em] text-ink tabular">
                {moneyParts(total, currency)?.prefix} {compactNumber(Number(total))}
              </span>
              <span className="block text-[0.6875rem] text-ink-muted">in {days} days</span>
            </span>
          </div>
        </div>

        <ul className="grid w-full gap-2">
          {slices.map((slice) => (
            <li key={slice.id} className="flex items-center gap-2 text-caption">
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: `hsl(var(${slice.colour}))` }} />
              <span className="min-w-0 flex-1 truncate text-ink">{slice.name}</span>
              <span className="shrink-0 font-bold text-ink tabular">
                <MoneyText value={slice.amount} currency={currency} />
              </span>
              <span className="w-9 shrink-0 text-right text-ink-muted tabular">{formatShare(slice.amount, total)}</span>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}
