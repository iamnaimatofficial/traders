import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createPaymentSchema, listPaymentsQuerySchema } from './payment.schema.js';
import * as controller from './payment.controller.js';

export const paymentsRouter: Router = Router();

paymentsRouter.use(authenticate);

paymentsRouter.get(
  '/',
  requirePermission(PERMISSIONS.PAYMENTS_VIEW),
  validate({ query: listPaymentsQuerySchema }),
  asyncHandler(controller.list),
);

// The gate is inside the controller: receiving from a customer and paying a
// supplier are different permissions, and which one this is depends on the
// request body — something no middleware can see before validation.
paymentsRouter.post('/', validate({ body: createPaymentSchema }), asyncHandler(controller.create));

paymentsRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.PAYMENTS_VIEW),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);
