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
  const cell = (row: ReportRow, column: ReportColumn) => {
    const value = row[column.key] ?? null;
    if (column.format === 'text' && isGroupKey(value)) return renderGroupKey(String(value));
    return renderCell(value, column.format, result.currency);
  };

  const columns: Column<ReportRow>[] = result.columns.map((column) => ({
    key: column.key,
    header: column.header,
    align: column.format === 'text' ? 'left' : 'right',
    render: (row) => cell(row, column),
  }));

  const hasTotals = Object.keys(result.totals).length > 0;

  return (
    <DataTable
      columns={columns}
      rows={result.rows}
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
          <tr className="border-t-2 border-line font-semibold">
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
