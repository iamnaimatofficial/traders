import { BookingStatus } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { INVOICE_TRANSACTION_OPTIONS, writeInvoice } from '../invoices/invoice.service.js';
import { ORDER_BOOKER } from '../roles/order-booker.js';
import { assertUnchanged, assertWaiting, getBooking, lockBooking } from './booking.service.js';
import type { Actor, BookingView } from './booking.service.js';
import type { ApproveBookingInput } from './booking.schema.js';

export interface ApproveBookingResult {
  booking: BookingView;
  invoiceId: string;
  invoiceNumber: string;
}

/**
 * Turns a booking into a sale: posted when confirmed, or a draft.
 *
 * The sale is written by the same code a sale typed at the counter uses, inside
 * the transaction that closes the booking. So a refusal (short stock, a retired
 * product) leaves the booking waiting, and two people approving at once make one
 * invoice: the second waits on the booking's lock and finds it already approved.
 */
export async function approveBooking(
  id: string,
  input: ApproveBookingInput,
  actor: Actor,
): Promise<ApproveBookingResult> {
  const invoice = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, id);
    const booking = await tx.orderBooking.findUnique({
      where: { id },
      select: {
        number: true,
        source: true,
        status: true,
        expiresAt: true,
        updatedAt: true,
        bookerEditedAt: true,
        customerId: true,
        creditedBookerId: true,
        creditedBooker: { select: { name: true } },
        discount: true,
        notes: true,
        items: {
          orderBy: { position: 'asc' },
          select: {
            productId: true,
            unitId: true,
            quantity: true,
            unitPrice: true,
            discountType: true,
            discountValue: true,
          },
        },
      },
    });
    if (!booking) throw notFound('That order was not found.');
    assertWaiting(booking);
    assertUnchanged(booking, input.expectedUpdatedAt);

    if (!booking.customerId) {
      const message = 'Register the new customer, or choose an existing one, before approving this order.';
      throw unprocessable(message, { fieldErrors: { customerId: [message] } });
    }

    const bookerId = booking.creditedBookerId;
    if (bookerId && (await tx.user.count({ where: { id: bookerId, ...ORDER_BOOKER } })) === 0) {
      const message = `${booking.creditedBooker?.name ?? 'That user'} can no longer take orders. Choose another order booker, or none, and try again.`;
      throw unprocessable(message, { fieldErrors: { bookerId: [message] } });
    }

    const written = await writeInvoice(
      tx,
      {
        customerId: booking.customerId,
        draft: input.mode === 'draft',
        items: booking.items.map((item) => ({
          productId: item.productId,
          unitId: item.unitId,
          quantity: item.quantity.toString(),
          unitPrice: item.unitPrice.toString(),
          discountType: item.discountType,
          discountValue: item.discountValue.toString(),
        })),
        discount: booking.discount.toString(),
        paidAmount: input.paidAmount,
        paymentMethod: input.paymentMethod,
        bankAccountId: input.bankAccountId,
        notes: booking.notes,
        orderBookerId: bookerId ?? undefined,
      },
      actor.id,
      { noBooker: bookerId === null },
    );

    await tx.orderBooking.update({
      where: { id },
      data: { status: BookingStatus.APPROVED, invoiceId: written.id, closedAt: new Date(), closedById: actor.id },
    });
    logger.info(
      { bookingId: id, number: booking.number, invoiceId: written.id, mode: input.mode, by: actor.id },
      'Order booking approved',
    );
    return written;
  }, INVOICE_TRANSACTION_OPTIONS);

  return { booking: await getBooking(id, actor), invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber };
}
