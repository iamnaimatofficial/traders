import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { SummaryRow } from '@/components/ui/layout';
import { ProductImage } from '@/components/ui/product-image';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { bookingStatusOf, isWaiting, timeLeft } from './booking-status';
import { bookingQueryKey, fetchBooking } from './bookings.api';
import type { BookingDetail, BookingSummary } from './bookings.api';

/**
 * One order, read from top to bottom: who it is for, what is in it, what it comes
 * to and what the booker took. Nothing here can be changed; Edit opens the order
 * for that while the office has not dealt with it.
 */
export function BookingViewDialog({
  row,
  currency,
  onClose,
  onEdit,
}: {
  row: BookingSummary;
  currency: string;
  onClose: () => void;
  onEdit: () => void;
}) {
  const booking = useQuery({
    queryKey: bookingQueryKey(row.id),
    queryFn: ({ signal }) => fetchBooking(row.id, signal),
    refetchOnMount: 'always',
  });
  // What the list said is shown at once; what the order says now replaces it.
  const order: BookingSummary = booking.data ?? row;
  const status = bookingStatusOf(order);

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={row.number}
      footer={
        <div className="flex justify-end gap-2 max-sm:[&>*]:flex-1">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {isWaiting(order) && <Button onClick={onEdit}>Edit</Button>}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold text-ink">{order.customerName}</p>
            <p className="text-caption text-ink-muted">Taken {formatDateTime(order.bookedAt)}</p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        {order.newCustomer && (
          <p className="text-body-sm text-ink-muted">
            New customer
            {[order.newCustomer.phone, order.newCustomer.areaName, order.newCustomer.address]
              .filter(Boolean)
              .map((part) => ` · ${part}`)
              .join('')}
          </p>
        )}
        {order.state === 'PENDING' && (
          <p className="text-body-sm text-ink-muted">Waiting for the office. {timeLeft(order.expiresAt)}.</p>
        )}
        {order.invoiceNumber && <p className="text-body-sm font-semibold text-ink">Sale {order.invoiceNumber}</p>}

        {booking.isPending && !booking.data && <LoadingState label="Loading the order…" />}
        {booking.isError && !booking.data && (
          <ErrorState
            title="Cannot show the products"
            message="Connect to the internet to see what is in this order."
            onRetry={() => void booking.refetch()}
          />
        )}
        {booking.data && <Lines booking={booking.data} currency={currency} />}

        <div className="grid grid-cols-1 gap-1 border-t border-line pt-3 text-body-sm">
          <SummaryRow label="Subtotal" value={formatMoney(order.subtotal, currency)} />
          {Number(order.itemDiscount) + Number(order.discount) > 0 && (
            <SummaryRow
              label="Discount"
              value={`- ${formatMoney(Number(order.itemDiscount) + Number(order.discount), currency)}`}
            />
          )}
          <SummaryRow strong className="text-body" label="Total" value={formatMoney(order.total, currency)} />
          <SummaryRow label="Cash received" value={formatMoney(order.cashReceived, currency)} />
          {Number(order.cashReceived) > 0 && (
            <SummaryRow
              label="Left to pay"
              value={formatMoney(Math.max(Number(order.total) - Number(order.cashReceived), 0), currency)}
            />
          )}
        </div>

        {order.notes && (
          <div className="grid grid-cols-1 gap-0.5">
            <p className="text-caption text-ink-muted">Note for the office</p>
            <p dir="auto" className="whitespace-pre-line text-body-sm text-ink">{order.notes}</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Lines({ booking, currency }: { booking: BookingDetail; currency: string }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line">
      {booking.items.map((item) => (
        <li key={`${item.productId}:${item.unitId}`} className="flex gap-3 p-3">
          <ProductImage src={item.imagePath} size="md" />
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
            <span className="text-body-sm font-semibold text-ink">{item.productName}</span>
            <span className="tabular text-caption text-ink-muted">
              {formatQuantity(item.quantity)} {item.unitName} × {formatMoney(item.unitPrice, currency)}
              {Number(item.discount) > 0 && ` · discount ${formatMoney(item.discount, currency)}`}
            </span>
          </div>
          <span className="tabular whitespace-nowrap text-body-sm font-semibold">{formatMoney(item.lineTotal, currency)}</span>
        </li>
      ))}
    </ul>
  );
}
