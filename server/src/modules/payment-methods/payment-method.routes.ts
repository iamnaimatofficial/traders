import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import { createPaymentMethodSchema, updatePaymentMethodSchema } from './payment-method.schema.js';
import * as controller from './payment-method.controller.js';

export const paymentMethodsRouter: Router = Router();

paymentMethodsRouter.use(authenticate);

// Readable by everyone, exactly as units are: anyone taking a payment or
// recording an expense needs the list to pick from, and a role that could
// receive money but not read the methods could not record what it received.
//
// Writable by administrators only. A method is configuration, and `isCash` in
// particular changes a reported figure retrospectively.
paymentMethodsRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.list));
paymentMethodsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

paymentMethodsRouter.post(
  '/',
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ body: createPaymentMethodSchema }),
  asyncHandler(controller.create),
);

paymentMethodsRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ params: idParamSchema, body: updatePaymentMethodSchema }),
  asyncHandler(controller.update),
);
