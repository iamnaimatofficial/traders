import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import type { ColumnFormat, ReportColumn, ReportResult, ReportRow } from './reports.api';

/**
 * The report table.
 *
 * Generic over whatever columns the server declared, which is what keeps the
 * screen from knowing anything about how a figure was derived. Every value is
 * rendered exactly as it arrived; the only client-side arithmetic in this file
 * is `Intl` deciding where to put a thousands separator.
 *
 * It builds `DataTable` columns rather than its own markup, so it inherits the
 * scroll region, the sticky header and the shared empty state instead of
 * carrying one-off versions of all three.
 */

function renderCell(value: string | number | null, format: ColumnFormat, currency: string): string {
  if (value === null || value === undefined || value === '') return '—';

  switch (format) {
    case 'money':
      return formatMoney(String(value), currency);
    case 'quantity':
      return formatQuantity(String(value));
    case 'number':
      return new Intl.NumberFormat('en-PK').format(Number(value));
    case 'date':
      return formatDate(String(value));
    case 'datetime':
      return formatDateTime(String(value));
    default:
      return String(value);
  }
}

/**
 * A bare calendar key — `sales-daily` returns `2026-06-11`, `sales-monthly`
 * returns `2026-06`, `cash-daily` returns one day per row.
 *
 * These are group keys the server has *already* resolved to the business time
 * zone, so they are rendered from their own digits and never parsed. Handing
 * `2026-06-11` to `new Date()` reads it as UTC midnight, which for a viewer in
 * any zone behind UTC is the previous day — the cash sheet would show a shop in
 * Karachi its takings under the wrong date if the browser happened to be in New
 * York. Checked by shape rather than by the declared format, because a column
 * can be typed `date` and still hold a key rather than an instant.
 */
function isGroupKey(value: string | number | null): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}(-\d{2})?$/.test(value);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function renderGroupKey(value: string): string {
  const [year, month, day] = value.split('-');
  const monthName = MONTHS[Number(month) - 1] ?? month;
  return day ? `${day} ${monthName} ${year}` : `${monthName} ${year}`;
}

/**
 * A cash column's value, marked with the way the money went.
 *
 * The glyph is the point. Two adjacent money columns headed "Cash received" and
 * "Cash paid out" are told apart by reading the header and counting across, and
 * colour alone does not help a monochrome print or a reader who cannot tell red
 * from green. An arrow at the figure says which column this is without either.
 *
 * An empty cell gets no marker: there is no direction to a movement that did not
 * happen, and an arrow on every blank row would be visual noise.
 */
function withDirection(rendered: string, direction: 'in' | 'out'): ReactNode {
  if (rendered === '—') return rendered;
  const Icon = direction === 'in' ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <span className={cn('inline-flex items-center justify-end gap-1.5', direction === 'in' ? 'text-success' : 'text-danger')}>
      <Icon aria-hidden className="h-3.5 w-3.5 shrink-0 opacity-70" />
      {rendered}
    </span>
  );
}

/**
 * Orders two cell values of a declared type.
 *
 * Compared as what they are, not as text: `900` must not sort above `1000`
 * because "9" is after "1". Money and quantities arrive as decimal strings and
 * go through `Number` only to be *ordered* — the value rendered in the cell is
 * still the string the server sent, so nothing is rounded by sorting a column.
 *
 * Blanks sink to the bottom whichever way the column is sorted. A page of
 * em-dashes at the top is not what anyone asked for when they sorted a column.
 */
const isBlank = (value: ReportRow[string]) => value === null || value === undefined || value === '';

function compareCells(left: ReportRow[string], right: ReportRow[string], format: ColumnFormat): number {
  if (isBlank(left) || isBlank(right)) return isBlank(left) && isBlank(right) ? 0 : isBlank(left) ? 1 : -1;

  switch (format) {
    case 'money':
    case 'quantity':
    case 'number':
      return Number(left) - Number(right);
    case 'date':
    case 'datetime':
      return Date.parse(String(left)) - Date.parse(String(right));
    default:
      // A group key sorts correctly as text — `2026-06-11` is already ordered
      // by its own digits — so text covers both cases.
      return String(left).localeCompare(String(right), 'en');
  }
}

export interface ReportTableProps {
  result: ReportResult;
  /**
   * Turns a cell into a way through to the records behind it.
   *
   * Given a row and a column, returns a link or nothing. The table knows no
   * report keys: the view that chose the report says which cells lead
   * somewhere, so a drill-through can never be offered on a report that has
   * nowhere to go.
   */
  cellLink?: (row: ReportRow, column: ReportColumn) => string | undefined;
}

export function ReportTable({ result, cellLink }: ReportTableProps) {
  /**
   * Which column the reader has sorted by, if any.
   *
   * Null means the server's order, which is the order the report is meant to be
   * read in. Held here rather than sent to the server: the rows are all here
   * already, and a round trip to reorder a table the reader is looking at is a
   * round trip for nothing.
   */
  const [sort, setSort] = useState<{ key: string; ascending: boolean } | null>(null);

  // A sheet whose rows carry a running balance, or a statement whose lines read
  // in sequence, says so — and then no column offers sorting at all.
  const sortable = !result.ordered;

  const cell = (row: ReportRow, column: ReportColumn): ReactNode => {
    const value = row[column.key] ?? null;
    const rendered = isGroupKey(value)
      ? renderGroupKey(String(value))
      : renderCell(value, column.format, result.currency);

    const href = cellLink?.(row, column);
    if (href) {
      return (
        <Link
          to={href}
          className="rounded-sm font-medium text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {rendered}
        </Link>
      );
    }

    return column.direction ? withDirection(rendered, column.direction) : rendered;
  };

  const toggle = (key: string) =>
    setSort((current) => {
      if (current?.key !== key) return { key, ascending: true };
      // Third press returns the report to the order the server sent it in,
      // which for most of these is the order that answers the question.
      return current.ascending ? { key, ascending: false } : null;
    });

  const columns: Column<ReportRow>[] = result.columns.map((column) => ({
    key: column.key,
    header: column.header,
    align: column.format === 'text' ? 'left' : 'right',
    render: (row) => cell(row, column),
    ...(sortable && {
      sort: {
        direction:
          sort?.key === column.key ? (sort.ascending ? ('ascending' as const) : ('descending' as const)) : ('none' as const),
        onToggle: () => toggle(column.key),
      },
    }),
  }));

  const format = result.columns.find((column) => column.key === sort?.key)?.format;
  const rows = useMemo(() => {
    if (!sort || !format) return result.rows;
    const direction = sort.ascending ? 1 : -1;
    // A copy, because the query cache holds `result.rows` and sorting in place
    // would reorder what every other reader of that cache entry sees.
    return [...result.rows].sort((left, right) => {
      const leftValue = left[sort.key] ?? null;
      const rightValue = right[sort.key] ?? null;
      const order = compareCells(leftValue, rightValue, format);
      // `compareCells` has already pushed blanks to the end; the direction is
      // not applied to those, so they stay there when it flips instead of
      // bringing a block of em-dashes to the top. The same blank test as the
      // comparator's, or an empty cell would sink one way and float the other.
      return isBlank(leftValue) || isBlank(rightValue) ? order : order * direction;
    });
  }, [result.rows, sort, format]);

  const hasTotals = Object.keys(result.totals).length > 0;

  return (
    <DataTable
      columns={columns}
      rows={rows}
      // Report rows are aggregates with no identity of their own — a group key,
      // not a record id — so position is the honest key.
      rowKey={(_row, index) => String(index)}
      density="compact"
      stickyHeader
      caption={`${result.title}. ${result.description} Period: ${result.rangeLabel}. Times shown in ${result.timezone}.`}
      scrollLabel={`${result.title}, scrollable`}
      empty={{
        title: 'No records for this selection',
        description: `Nothing matched ${
          result.rangeLabel.toLowerCase() === 'all time' ? 'the current filters' : result.rangeLabel
        }. Widen the dates or clear a filter.`,
      }}
      footerRow={
        hasTotals ? (
          // Set apart from the rows above by weight, a heavier rule and its own
          // surface: a total that merely sits at the bottom of a long column of
          // figures gets read as one more record.
          <tr className="border-t-2 border-line bg-surface-sunken/70 font-semibold text-ink">
            {result.columns.map((column, index) => {
              const total = result.totals[column.key];
              return (
                <td key={column.key} className={cn(column.format !== 'text' && 'text-right tabular')}>
                  {total === undefined
                    ? index === 0
                      ? 'Total'
                      : ''
                    : renderCell(total, column.format, result.currency)}
                </td>
              );
            })}
          </tr>
        ) : undefined
      }
    />
  );
}
