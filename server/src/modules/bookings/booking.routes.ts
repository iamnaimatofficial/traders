import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as controller from './booking.controller.js';
import {
  approveBookingSchema,
  bookingSummaryQuerySchema,
  createBookingSchema,
  listBookingsQuerySchema,
  orderStepSchema,
  rejectBookingSchema,
  updateBookingSchema,
} from './booking.schema.js';

export const bookingsRouter: Router = Router();

bookingsRouter.use(authenticate);

const BOOK = PERMISSIONS.ORDERS_BOOK;
const REVIEW = PERMISSIONS.BOOKINGS_REVIEW;

bookingsRouter.get(
  '/',
  requirePermission(BOOK, REVIEW),
  validate({ query: listBookingsQuerySchema }),
  asyncHandler(controller.list),
);
bookingsRouter.post('/', requirePermission(BOOK), validate({ body: createBookingSchema }), asyncHandler(controller.create));
// Declared before `/:id` so the literal paths are not captured by the parameter.
bookingsRouter.get(
  '/summary',
  requirePermission(BOOK, REVIEW),
  validate({ query: bookingSummaryQuerySchema }),
  asyncHandler(controller.daySummary),
);
bookingsRouter.get('/pending-count', requirePermission(REVIEW), asyncHandler(controller.pendingCount));
bookingsRouter.get(
  '/:id',
  requirePermission(BOOK, REVIEW),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);
// A booker changes their own waiting order; the office changes any. The service tells them apart.
bookingsRouter.patch(
  '/:id',
  requirePermission(BOOK, REVIEW),
  validate({ params: idParamSchema, body: updateBookingSchema }),
  asyncHandler(controller.update),
);
bookingsRouter.delete(
  '/:id',
  requirePermission(BOOK, REVIEW),
  validate({ params: idParamSchema }),
  asyncHandler(controller.remove),
);
bookingsRouter.post(
  '/:id/approve',
  requirePermission(REVIEW),
  // Approving makes a sale, so it needs what making a sale needs as well.
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema, body: approveBookingSchema }),
  asyncHandler(controller.approve),
);
bookingsRouter.post(
  '/:id/reject',
  requirePermission(REVIEW),
  validate({ params: idParamSchema, body: rejectBookingSchema }),
  asyncHandler(controller.reject),
);
bookingsRouter.post(
  '/:id/step',
  requirePermission(REVIEW),
  validate({ params: idParamSchema, body: orderStepSchema }),
  asyncHandler(controller.setStep),
);
