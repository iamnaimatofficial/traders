import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Calendar } from './calendar';
import { fromIsoDate, toIsoDate } from '@/lib/date-ranges';
import { isWithin } from '@/lib/date-input';
import { cn } from '@/lib/cn';

/**
 * What a date picker's popover holds: a month of days, and two quick ways to get
 * to another month or year.
 *
 * Paging one month at a time is fine for last week and useless for a joining date
 * eight years back. The heading is therefore a button: it opens the twelve months
 * of the year, and the year in that view opens a block of twelve years. A date
 * from 2019 is three presses, not ninety-odd.
 *
 * `react-day-picker` still draws the days and owns their keyboard model; only the
 * heading and the two jump views are ours, because its own dropdown heading is a
 * native `<select>` pair, which is the default control this replaces.
 */

type View = 'days' | 'months' | 'years';

const MONTH_NAMES = Array.from({ length: 12 }, (_, month) =>
  new Intl.DateTimeFormat('en-US', { month: 'long' }).format(new Date(2000, month, 1)),
);
const SHORT_MONTH = (month: number) => MONTH_NAMES[month]?.slice(0, 3) ?? '';

/** Twelve years to a page, so the grid is always three rows of four. */
const YEARS_PER_PAGE = 12;
const pageStart = (year: number) => Math.floor(year / YEARS_PER_PAGE) * YEARS_PER_PAGE;

const monthKey = (year: number, month: number) => `${year}-${`${month + 1}`.padStart(2, '0')}`;
const monthStart = (year: number, month: number) => `${monthKey(year, month)}-01`;
const monthEnd = (year: number, month: number) => toIsoDate(new Date(year, month + 1, 0));

/** Whether any day of the month falls inside the bounds. */
const monthAllowed = (year: number, month: number, min?: string, max?: string) =>
  (!min || monthEnd(year, month) >= min) && (!max || monthStart(year, month) <= max);

const yearAllowed = (year: number, min?: string, max?: string) =>
  (!min || `${year}-12-31` >= min) && (!max || `${year}-01-01` <= max);

const ARROW =
  'grid h-8 w-8 shrink-0 place-items-center rounded-md border border-line text-ink-muted transition-colors ' +
  'hover:bg-surface-sunken hover:text-ink disabled:pointer-events-none disabled:opacity-40';

const HEADING =
  'h-8 min-w-0 truncate rounded-md px-2 text-body-sm font-semibold text-ink transition-colors hover:bg-surface-sunken ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Header({
  label,
  onHeading,
  headingStatic,
  onPrevious,
  onNext,
  previousLabel,
  nextLabel,
  previousDisabled,
  nextDisabled,
}: {
  label: string;
  onHeading?: () => void;
  /** The heading is plain text where there is nothing further to open. */
  headingStatic?: boolean;
  onPrevious: () => void;
  onNext: () => void;
  previousLabel: string;
  nextLabel: string;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-1 px-3 pt-3">
      <button type="button" aria-label={previousLabel} disabled={previousDisabled} onClick={onPrevious} className={ARROW}>
        <ChevronLeft aria-hidden className="h-4 w-4" />
      </button>
      {headingStatic ? (
        <span className="px-2 text-body-sm font-semibold text-ink">{label}</span>
      ) : (
        <button type="button" onClick={onHeading} className={HEADING}>
          {label}
        </button>
      )}
      <button type="button" aria-label={nextLabel} disabled={nextDisabled} onClick={onNext} className={ARROW}>
        <ChevronRight aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}

function Cell({
  label,
  text,
  selected,
  current,
  disabled,
  onPick,
}: {
  label: string;
  text: string;
  selected: boolean;
  current: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      disabled={disabled}
      autoFocus={selected}
      onClick={onPick}
      className={cn(
        'h-10 rounded-md text-body-sm tabular transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'bg-brand text-brand-ink hover:bg-brand-hover' : 'text-ink hover:bg-surface-sunken',
        current && !selected && 'font-semibold underline decoration-2 underline-offset-4',
        'disabled:pointer-events-none disabled:text-ink-subtle disabled:no-underline',
      )}
    >
      {text}
    </button>
  );
}

/** The twelve months of one year, and the way up to the years. */
function MonthsView({
  year,
  selectedMonth,
  min,
  max,
  onYear,
  onOpenYears,
  onPick,
}: {
  year: number;
  /** The month on show, as 0–11, when it is in this year. */
  selectedMonth: number | null;
  min?: string;
  max?: string;
  onYear: (year: number) => void;
  onOpenYears: () => void;
  onPick: (month: number) => void;
}) {
  const now = new Date();
  return (
    <>
      <Header
        label={`${year}`}
        onHeading={onOpenYears}
        onPrevious={() => onYear(year - 1)}
        onNext={() => onYear(year + 1)}
        previousLabel="Previous year"
        nextLabel="Next year"
        previousDisabled={!yearAllowed(year - 1, min, max)}
        nextDisabled={!yearAllowed(year + 1, min, max)}
      />
      <div className="grid grid-cols-3 gap-1 p-3">
        {MONTH_NAMES.map((name, month) => (
          <Cell
            key={name}
            label={name}
            text={SHORT_MONTH(month)}
            selected={selectedMonth === month}
            current={now.getFullYear() === year && now.getMonth() === month}
            disabled={!monthAllowed(year, month, min, max)}
            onPick={() => onPick(month)}
          />
        ))}
      </div>
    </>
  );
}

/** Twelve years at a time, around the one on show. */
function YearsView({
  year,
  min,
  max,
  onPage,
  onPick,
}: {
  year: number;
  min?: string;
  max?: string;
  onPage: (year: number) => void;
  onPick: (year: number) => void;
}) {
  const first = pageStart(year);
  const thisYear = new Date().getFullYear();
  return (
    <>
      <Header
        headingStatic
        label={`${first} – ${first + YEARS_PER_PAGE - 1}`}
        onPrevious={() => onPage(first - YEARS_PER_PAGE)}
        onNext={() => onPage(first + YEARS_PER_PAGE)}
        previousLabel="Previous years"
        nextLabel="Next years"
        previousDisabled={!yearAllowed(first - 1, min, max)}
        nextDisabled={!yearAllowed(first + YEARS_PER_PAGE, min, max)}
      />
      <div className="grid grid-cols-3 gap-1 p-3">
        {Array.from({ length: YEARS_PER_PAGE }, (_, index) => first + index).map((candidate) => (
          <Cell
            key={candidate}
            label={`${candidate}`}
            text={`${candidate}`}
            selected={candidate === year}
            current={candidate === thisYear}
            disabled={!yearAllowed(candidate, min, max)}
            onPick={() => onPick(candidate)}
          />
        ))}
      </div>
    </>
  );
}

const PANEL = 'w-[19rem] max-w-full';

/** A month of days, with today and clear underneath. */
export function DayPanel({
  value,
  min,
  max,
  onPick,
  onClear,
}: {
  /** The date on show, `yyyy-mm-dd`, or empty. */
  value: string;
  min?: string;
  max?: string;
  onPick: (iso: string) => void;
  /** Present only where the date may be taken away. */
  onClear?: () => void;
}) {
  const selected = fromIsoDate(value);
  const [view, setView] = useState<View>('days');
  // The month on show: the date's, or this month's when there is none.
  const [cursor, setCursor] = useState(() => {
    const base = selected ?? new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const minDate = min ? fromIsoDate(min) : undefined;
  const maxDate = max ? fromIsoDate(max) : undefined;
  const today = toIsoDate(new Date());

  const goTo = (nextYear: number, nextMonth: number) => setCursor(new Date(nextYear, nextMonth, 1));

  let body: ReactNode;
  if (view === 'years') {
    body = (
      <YearsView
        year={year}
        min={min}
        max={max}
        onPage={(next) => goTo(next, month)}
        onPick={(next) => {
          goTo(next, month);
          setView('months');
        }}
      />
    );
  } else if (view === 'months') {
    body = (
      <MonthsView
        year={year}
        selectedMonth={month}
        min={min}
        max={max}
        onYear={(next) => goTo(next, month)}
        onOpenYears={() => setView('years')}
        onPick={(next) => {
          goTo(year, next);
          setView('days');
        }}
      />
    );
  } else {
    body = (
      <>
        <Header
          label={`${MONTH_NAMES[month]} ${year}`}
          onHeading={() => setView('months')}
          onPrevious={() => goTo(year, month - 1)}
          onNext={() => goTo(year, month + 1)}
          previousLabel="Previous month"
          nextLabel="Next month"
          previousDisabled={Boolean(min) && monthStart(year, month) <= (min as string)}
          nextDisabled={Boolean(max) && monthEnd(year, month) >= (max as string)}
        />
        <Calendar
          mode="single"
          required
          selected={selected}
          onSelect={(date) => date && onPick(toIsoDate(date))}
          month={cursor}
          onMonthChange={setCursor}
          hideNavigation
          weekStartsOn={1}
          // Always six rows, so the panel does not change height as months change.
          fixedWeeks
          disabled={[...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])]}
          startMonth={minDate && new Date(minDate.getFullYear(), minDate.getMonth(), 1)}
          endMonth={maxDate && new Date(maxDate.getFullYear(), maxDate.getMonth(), 1)}
          classNames={{ month_caption: 'sr-only', month: 'grid gap-0' }}
          className="px-3 pb-1 pt-2"
          autoFocus
        />
      </>
    );
  }

  return (
    <div className={PANEL}>
      {body}
      <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
        <button
          type="button"
          disabled={!isWithin(today, min, max)}
          onClick={() => onPick(today)}
          className="h-8 rounded-md px-2 text-body-sm font-medium text-brand transition-colors hover:bg-surface-sunken disabled:pointer-events-none disabled:text-ink-subtle"
        >
          Today
        </button>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="h-8 rounded-md px-2 text-body-sm font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

/** The twelve months of a year, to pick a whole month rather than a day. */
export function MonthPanel({
  value,
  min,
  max,
  onPick,
}: {
  /** The month on show, `yyyy-mm`, or empty. */
  value: string;
  /** `yyyy-mm`, like `value`. */
  min?: string;
  max?: string;
  onPick: (month: string) => void;
}) {
  const parsed = /^(\d{4})-(\d{2})$/.exec(value);
  const base = parsed ? { year: Number(parsed[1]), month: Number(parsed[2]) - 1 } : null;
  const now = new Date();
  const [year, setYear] = useState(base?.year ?? now.getFullYear());
  const [years, setYears] = useState(false);

  // The grid works in days, so a month bound is the day it begins or ends on.
  const minDay = min ? `${min}-01` : undefined;
  const maxDay = max ? monthEnd(Number(max.slice(0, 4)), Number(max.slice(5, 7)) - 1) : undefined;

  return (
    <div className={PANEL}>
      {years ? (
        <YearsView
          year={year}
          min={minDay}
          max={maxDay}
          onPage={setYear}
          onPick={(next) => {
            setYear(next);
            setYears(false);
          }}
        />
      ) : (
        <MonthsView
          year={year}
          selectedMonth={base && base.year === year ? base.month : null}
          min={minDay}
          max={maxDay}
          onYear={setYear}
          onOpenYears={() => setYears(true)}
          onPick={(month) => onPick(monthKey(year, month))}
        />
      )}
    </div>
  );
}
