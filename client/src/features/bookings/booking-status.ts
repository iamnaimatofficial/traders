import type { BookingSummary } from './bookings.api';

/** A booking's state in the words both the booker and the office read. */
export function bookingStatusOf(booking: Pick<BookingSummary, 'state' | 'invoiceStatus'>): {
  label: string;
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
} {
  if (booking.state === 'PENDING') return { label: 'Waiting', tone: 'info' };
  if (booking.state === 'EXPIRED') return { label: 'Expired', tone: 'neutral' };
  if (booking.state === 'REJECTED') return { label: 'Rejected', tone: 'danger' };
  if (booking.invoiceStatus === 'DRAFT') return { label: 'Draft', tone: 'warning' };
  if (booking.invoiceStatus === 'CANCELLED') return { label: 'Cancelled', tone: 'danger' };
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
