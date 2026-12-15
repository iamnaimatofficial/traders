import { BookingStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';

/**
 * How long a booking lives.
 *
 * Kept apart from the booking service so the invoice service can hand a booking
 * back when its draft is discarded without the two services importing each
 * other.
 */

/** A waiting order expires this long after the server received it. */
export const BOOKING_LIFE_MS = 3 * 86_400_000;

/** An approved, rejected or expired order is deleted this long afterwards. The invoice stays. */
export const CLOSED_BOOKING_KEEP_MS = 30 * 86_400_000;

export type BookingState = BookingStatus | 'EXPIRED';

/**
 * Expiry is worked out when read rather than written by a job, so an order
 * cannot be approved late just because nothing has swept it yet.
 */
export function bookingState(
  booking: { status: BookingStatus; expiresAt: Date },
  now: Date = new Date(),
): BookingState {
  return booking.status === BookingStatus.PENDING && booking.expiresAt <= now ? 'EXPIRED' : booking.status;
}

/**
 * Puts the booking behind a discarded draft back in the office's list, with a
 * fresh three days: throwing away the draft must not throw away the order.
 */
export async function returnBookingToWaiting(tx: Prisma.TransactionClient, invoiceId: string): Promise<void> {
  await tx.orderBooking.updateMany({
    where: { invoiceId },
    data: {
      status: BookingStatus.PENDING,
      invoiceId: null,
      closedAt: null,
      closedById: null,
      expiresAt: new Date(Date.now() + BOOKING_LIFE_MS),
    },
  });
}
