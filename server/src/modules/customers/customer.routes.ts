import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  createCustomerSchema,
  customerStatsQuerySchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
} from './customer.schema.js';
import * as controller from './customer.controller.js';

export const customersRouter: Router = Router();

// One capability covers the whole module: someone who may not keep the customer
// book has no reason to read it either. Order bookers hold it — they open new
// accounts on the round.
customersRouter.use(authenticate, requirePermission(PERMISSIONS.CUSTOMERS_MANAGE));

customersRouter.get('/', validate({ query: listCustomersQuerySchema }), asyncHandler(controller.list));
// Declared before `/:id` so the literal path is not captured by the parameter.
customersRouter.get('/stats', validate({ query: customerStatsQuerySchema }), asyncHandler(controller.stats));
customersRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));
customersRouter.post('/', validate({ body: createCustomerSchema }), asyncHandler(controller.create));
customersRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateCustomerSchema }),
  asyncHandler(controller.update),
);
customersRouter.post(
  '/:id/reminders/pause',
  validate({ params: idParamSchema }),
  asyncHandler(controller.pauseReminders),
);
customersRouter.post(
  '/:id/reminders/resume',
  validate({ params: idParamSchema }),
  asyncHandler(controller.resumeReminders),
);
