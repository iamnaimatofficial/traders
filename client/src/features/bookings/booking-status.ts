import type { BookingSummary, OrderStep } from './bookings.api';

/** A step in the words the customer reads too. */
export function stepLabel(step: OrderStep, delivery: 'DELIVER' | 'COLLECT' = 'DELIVER'): string {
  if (step === 'READY') return delivery === 'COLLECT' ? 'Ready to collect' : 'Ready for delivery';
  if (step === 'DELIVERED') return delivery === 'COLLECT' ? 'Collected' : 'Delivered';
  return step === 'PROCESSING' ? 'Processing' : 'Dispatched';
}

/** A booking's state in the words both the booker and the office read. */
export function bookingStatusOf(booking: Pick<BookingSummary, 'state' | 'invoiceStatus'> & Partial<Pick<BookingSummary, 'step' | 'online'>>): {
  label: string;
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
} {
  if (booking.state === 'PENDING') return { label: 'Waiting', tone: 'info' };
  if (booking.state === 'EXPIRED') return { label: 'Expired', tone: 'neutral' };
  if (booking.state === 'REJECTED' && booking.online?.cancelledByCustomer) return { label: 'Cancelled by customer', tone: 'danger' };
  if (booking.state === 'REJECTED') return { label: 'Rejected', tone: 'danger' };
  if (booking.invoiceStatus === 'DRAFT') return { label: 'Draft', tone: 'warning' };
  if (booking.invoiceStatus === 'CANCELLED') return { label: 'Cancelled', tone: 'danger' };
  if (booking.step) return { label: stepLabel(booking.step, booking.online?.delivery), tone: 'success' };
  return { label: 'Confirmed', tone: 'success' };
}

/** Still the office's to confirm: not dealt with, and not out of time. */
export function isWaiting(booking: Pick<BookingSummary, 'state' | 'expiresAt'>, now: number = Date.now()): boolean {
  return booking.state === 'PENDING' && Date.parse(booking.expiresAt) > now;
}

/** How long a waiting order has before it expires. */
export function timeLeft(expiresAt: string, now: number = Date.now()): string {
  const minutes = Math.floor((Date.parse(expiresAt) - now) / 60_000);
  if (minutes <= 0) return 'Expired';
  if (minutes < 60) return 'Less than an hour left';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  // Days alone would call a new three-day order "2 days".
  const spare = rest === 0 ? '' : ` ${rest} ${rest === 1 ? 'hour' : 'hours'}`;
  return `${days} ${days === 1 ? 'day' : 'days'}${spare} left`;
}

/**
 * What a booker is told about an order that can no longer be changed, or null
 * while it still can. The office decides first, so for an order that has become
 * a sale the booker is pointed to the admin rather than offered a way round it.
 */
export function closedNotice(booking: Pick<BookingSummary, 'state'>): { title: string; message: string } | null {
  switch (booking.state) {
    case 'APPROVED':
      return {
        title: 'This order is now a sale',
        message:
          'This order has been added to a sale, so it can no longer be changed or deleted. If there is any issue, contact the admin.',
      };
    case 'EXPIRED':
      return {
        title: 'This order has expired',
        message:
          'It was not confirmed in time, so it can no longer be changed. Take the order again if the customer still wants it.',
      };
    case 'REJECTED':
      return {
        title: 'This order was not accepted',
        message: 'The office did not accept this order, so it can no longer be changed. You can delete it from your list.',
      };
    default:
      return null;
  }
}

/** The booker changed this order after sending it, and the office has not saved it since. */
export function editedByBooker(booking: Pick<BookingSummary, 'state' | 'bookerEditedAt'>): boolean {
  return booking.state === 'PENDING' && booking.bookerEditedAt !== null;
}

/** The coloured edge each state gives a card, so a list of them can be told apart at a glance. */
export const STATUS_EDGE = {
  info: 'border-l-info-solid',
  success: 'border-l-success-solid',
  warning: 'border-l-warning-solid',
  danger: 'border-l-danger-solid',
  neutral: 'border-l-line',
} as const;
