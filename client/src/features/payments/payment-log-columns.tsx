import type { Column } from '@/components/ui/data-table';
import { formatDate, formatMoney } from '@/lib/format';
import type { Payment } from './payments.api';

/**
 * The columns of a list of payments: the payment log, and the list of one bank
 * account's payments, which is the same rows seen through a different door. One
 * definition, so the two cannot come to disagree about what a payment looks like.
 */
export function paymentLogColumns(currency: string): Column<Payment>[] {
  return [
    {
      key: 'party',
      header: 'Party',
      render: (row) => (
        <>
          <span className="block font-medium">
            {row.partyName}
            {/* Which round the customer is on — what makes a route-filtered log
                legible rather than a list of payments with no sign why they are
                the ones shown. Same chip the credits list uses. */}
            {row.areaName && (
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                {row.areaName}
              </span>
            )}
          </span>
          <span className="block text-xs text-muted-foreground">
            {row.partyType === 'SUPPLIER'
              ? 'Paid to supplier'
              : row.receivedByName
                ? `Received by ${row.receivedByName}`
                : 'Received from customer'}
          </span>
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      // Money stays on one line: "Rs" on one row and the figure on the next is not
      // a number anyone can scan down a column. The table scrolls sideways instead.
      className: 'tabular whitespace-nowrap',
      render: (row) => <span className="font-semibold">{formatMoney(row.amount, currency)}</span>,
    },
    {
      key: 'paymentMethod',
      header: 'Method',
      render: (row) => row.paymentMethod,
    },
    {
      key: 'bankAccount',
      header: 'Account',
      render: (row) => row.bankAccountLabel ?? <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'reference',
      header: 'Reference',
      render: (row) => row.reference ?? <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'date',
      header: 'Date',
      className: 'whitespace-nowrap',
      render: (row) => (
        <>
          <span className="block">{formatDate(row.date)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
  ];
}
