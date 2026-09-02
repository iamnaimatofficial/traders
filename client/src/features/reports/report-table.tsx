import { formatDate, formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { ColumnFormat, ReportResult, ReportRow } from './reports.api';

/**
 * The report table.
 *
 * Generic over whatever columns the server declared, which is what keeps the
 * screen from knowing anything about how a figure was derived. Every value is
 * rendered exactly as it arrived; the only client-side arithmetic in this file
 * is `Intl` deciding where to put a thousands separator.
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
 * A date-shaped text column — `sales-daily` returns `2026-06-11` and
 * `sales-monthly` returns `2026-06`. They are text because they are group keys
 * already resolved to the business time zone on the server: re-parsing them as
 * instants in the browser would shift them back by the viewer's offset.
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

export function ReportTable({ result }: { result: ReportResult }) {
  const hasTotals = Object.keys(result.totals).length > 0;

  if (result.rows.length === 0) {
    return (
      <div className="px-5 py-14 text-center">
        <p className="text-sm font-medium">No records for this selection</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Nothing matched {result.rangeLabel.toLowerCase() === 'all time' ? 'the current filters' : result.rangeLabel}.
          Widen the dates or clear a filter.
        </p>
      </div>
    );
  }

  const cell = (row: ReportRow, key: string, format: ColumnFormat) => {
    const value = row[key] ?? null;
    if (format === 'text' && isGroupKey(value)) return renderGroupKey(String(value));
    return renderCell(value, format, result.currency);
  };

  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <caption className="sr-only">
          {`${result.title}. ${result.description} Period: ${result.rangeLabel}. Times shown in ${result.timezone}.`}
        </caption>
        <thead>
          <tr>
            {result.columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(column.format !== 'text' && 'text-right')}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => (
            // Report rows are aggregates without identities of their own — a
            // group key, not a record id — so position is the honest key.
            <tr key={index}>
              {result.columns.map((column) => (
                <td key={column.key} className={cn(column.format !== 'text' && 'text-right tabular-nums')}>
                  {cell(row, column.key, column.format)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {hasTotals && (
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              {result.columns.map((column, index) => {
                const total = result.totals[column.key];
                return (
                  <td key={column.key} className={cn(column.format !== 'text' && 'text-right tabular-nums')}>
                    {total === undefined
                      ? index === 0
                        ? 'Total'
                        : ''
                      : renderCell(total, column.format, result.currency)}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
