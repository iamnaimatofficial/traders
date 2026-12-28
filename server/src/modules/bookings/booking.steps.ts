import { BookingSource, BookingStatus, OrderStep } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { getBooking, lockBooking } from './booking.service.js';
import type { Actor, BookingView } from './booking.service.js';

/** The order they come in. */
const STEPS = [OrderStep.PROCESSING, OrderStep.READY, OrderStep.DISPATCHED, OrderStep.DELIVERED];

/**
 * Says how far a confirmed online order has got, which its customer sees at once.
 *
 * Steps may be skipped. Choosing an earlier one takes the later ones away, and `null`
 * goes back to Confirmed, so a wrong press can be put right.
 */
export async function setOrderStep(id: string, step: OrderStep | null, actor: Actor): Promise<BookingView> {
  await prisma.$transaction(async (tx) => {
    await lockBooking(tx, id);
    const order = await tx.orderBooking.findUnique({
      where: { id },
      select: { source: true, status: true, delivery: true, invoice: { select: { status: true } } },
    });
    if (!order) throw notFound('That order was not found.');
    if (order.source !== BookingSource.ONLINE) throw conflict('Only an online order has steps to show its customer.');
    if (order.status !== BookingStatus.APPROVED || order.invoice?.status === 'DRAFT') {
      throw conflict('Confirm the sale first. Then you can say how far the order has got.');
    }
    if (order.invoice?.status === 'CANCELLED') throw conflict('This sale was cancelled, so the order goes no further.');
    if (step === OrderStep.DISPATCHED && order.delivery === 'COLLECT') {
      throw unprocessable('The customer collects this order, so it is not dispatched.');
    }

    await tx.orderStepChange.deleteMany({ where: { bookingId: id, step: { in: STEPS.slice(step ? STEPS.indexOf(step) + 1 : 0) } } });
    // One already reached keeps its time and who pressed it.
    if (step) {
      await tx.orderStepChange.upsert({
        where: { bookingId_step: { bookingId: id, step } },
        create: { bookingId: id, step, byId: actor.id },
        update: {},
      });
    }
    logger.info({ bookingId: id, step, by: actor.id }, 'Online order step set');
  });
  return getBooking(id, actor);
}
