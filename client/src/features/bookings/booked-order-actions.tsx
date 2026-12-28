import { Check, Eye, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { toast } from '@/lib/toast';
import { customerCreditQueryKey, fetchCustomerCredit } from '@/features/invoices/invoices.api';
import { isWaiting } from './booking-status';
import { approveBooking, deleteBooking } from './bookings.api';
import type { BookingSummary } from './bookings.api';

/**
 * What the office can do to an order straight from the list: look at it, make it
 * a sale, or throw it away. Each has its own colour as well as its own word, and
 * the two that change something ask first.
 */
export function RowActions({
  row,
  canConfirm,
  onConfirm,
  onDelete,
  className,
}: {
  row: BookingSummary;
  canConfirm: boolean;
  onConfirm: () => void;
  onDelete: () => void;
  className?: string;
}) {
  return (
    <div className={cn('flex gap-2', className)}>
      <Link
        to={`/bookings/${row.id}`}
        aria-label={`View ${row.number}`}
        className={buttonVariants({ variant: 'info', size: 'sm' })}
      >
        <Eye aria-hidden className="h-4 w-4" />
        View
      </Link>
      {canConfirm && isWaiting(row) && (
        <Button size="sm" variant="success" aria-label={`Confirm ${row.number}`} onClick={onConfirm}>
          <Check aria-hidden className="h-4 w-4" />
          Confirm
        </Button>
      )}
      {/* An online order is rejected, so that its customer can see what happened to it. */}
      {row.state !== 'APPROVED' && row.source !== 'ONLINE' && (
        <Button size="sm" variant="danger-soft" aria-label={`Delete ${row.number}`} onClick={onDelete}>
          <Trash2 aria-hidden className="h-4 w-4" />
          Delete
        </Button>
      )}
    </div>
  );
}

/** Everything the server said about why not, in one line. */
const reasonFor = (failure: Error): string => {
  const details = failure instanceof ApiError ? Object.values(failure.fieldErrors).flat() : [];
  return [...new Set([failure.message, ...details])].join(' ');
};

const FOOTER = 'flex justify-end gap-2 max-sm:[&>*]:flex-1';

/**
 * Confirming from the list: the order as booked, the whole amount on credit.
 * Taking money now, changing a line or opening a new customer is done on the
 * order itself, which this links to.
 */
export function ConfirmSaleDialog({
  row,
  currency,
  slipAfterSale,
  onClose,
}: {
  row: BookingSummary;
  currency: string;
  slipAfterSale: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const customerId = row.customerId;
  const open = `/bookings/${row.id}`;

  const credit = useQuery({
    queryKey: customerCreditQueryKey(customerId ?? ''),
    queryFn: ({ signal }) => fetchCustomerCredit(customerId ?? '', signal),
    enabled: customerId !== null,
  });
  const cash = Number(row.cashReceived);
  const cashTooMuch = cash > Number(row.total);
  const overLimit =
    credit.data?.creditLimit != null &&
    Number(credit.data.currentBalance) + Math.max(Number(row.total) - cash, 0) > Number(credit.data.creditLimit);

  const approve = useMutation({
    // What the order booker took is recorded as paid; the rest goes on the customer's balance.
    mutationFn: () =>
      approveBooking(row.id, { mode: 'confirm', paidAmount: cash > 0 ? row.cashReceived : '0', expectedUpdatedAt: row.updatedAt }),
    onSuccess: (result) => {
      const sale = `/sales-invoices/${result.invoiceId}`;
      toast({
        tone: 'success',
        title: `Sale ${result.invoiceNumber} confirmed`,
        action: { label: 'View sale', onClick: () => navigate(sale) },
      });
      // Stock, balances, money and the lists all moved.
      void queryClient.invalidateQueries();
      onClose();
      if (slipAfterSale) navigate(sale, { state: { printSlip: true } });
    },
    // The order may have moved on: show the list as it now is.
    onError: () => void queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={`Confirm ${row.number}`}
      footer={
        <div className={FOOTER}>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {customerId === null ? (
            <Link to={open} className={buttonVariants()}>
              Open order
            </Link>
          ) : (
            <Button variant="success" loading={approve.isPending} disabled={cashTooMuch} onClick={() => approve.mutate()}>
              Confirm sale
            </Button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 px-5 py-4">
        <p className="flex justify-between gap-4 font-semibold text-ink">
          <span>{row.customerName}</span>
          <span className="tabular whitespace-nowrap">{formatMoney(row.total, currency)}</span>
        </p>
        {customerId === null ? (
          <p className="text-body-sm text-ink-muted">
            {row.customerName} is a new customer. Open the order to register them, then confirm it.
          </p>
        ) : (
          <p className="text-body-sm text-ink-muted">
            {cashTooMuch
              ? `The order booker took ${formatMoney(row.cashReceived, currency)}, which is more than the order total. To settle it, `
              : cash > 0
                ? `The order booker took ${formatMoney(row.cashReceived, currency)} in cash. That is recorded as paid, and the other ${formatMoney(Number(row.total) - cash, currency)} goes on their balance. To change this or anything else, `
                : 'The whole amount goes on their balance. To take money now or change something, '}
            <Link to={open} className="font-semibold text-brand underline">
              open the order
            </Link>{' '}
            instead.
          </p>
        )}
        {overLimit && (
          <Callout tone="warning">
            This takes them over their credit limit of {formatMoney(credit.data?.creditLimit ?? '0', currency)}.
          </Callout>
        )}
        {approve.error && <Callout tone="danger">{reasonFor(approve.error)}</Callout>}
      </div>
    </Dialog>
  );
}

export function DeleteOrderDialog({
  row,
  currency,
  onClose,
}: {
  row: BookingSummary;
  currency: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => deleteBooking(row.id),
    onSuccess: () => {
      toast({ tone: 'success', title: `Order ${row.number} deleted` });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      onClose();
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={`Delete ${row.number}`}
      footer={
        <div className={FOOTER}>
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete order
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 px-5 py-4">
        <p className="text-body text-ink">
          {row.bookerName}’s order for {row.customerName}, {formatMoney(row.total, currency)}, will be gone for good.
        </p>
        {remove.error && <Callout tone="danger">{reasonFor(remove.error)}</Callout>}
      </div>
    </Dialog>
  );
}
