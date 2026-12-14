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

// Keeping the customer book is `customers.manage`. An order booker may only read
// it (the service limits them to their routes) and hold back a reminder; a shop
// new to them is opened by the office when it checks their order.
customersRouter.use(authenticate);
const read = requirePermission(PERMISSIONS.CUSTOMERS_MANAGE, PERMISSIONS.ORDERS_BOOK);
const write = requirePermission(PERMISSIONS.CUSTOMERS_MANAGE);

customersRouter.get('/', read, validate({ query: listCustomersQuerySchema }), asyncHandler(controller.list));
// Declared before `/:id` so the literal path is not captured by the parameter.
customersRouter.get('/stats', read, validate({ query: customerStatsQuerySchema }), asyncHandler(controller.stats));
customersRouter.get('/:id', read, validate({ params: idParamSchema }), asyncHandler(controller.detail));
customersRouter.post('/', write, validate({ body: createCustomerSchema }), asyncHandler(controller.create));
customersRouter.patch(
  '/:id',
  write,
  validate({ params: idParamSchema, body: updateCustomerSchema }),
  asyncHandler(controller.update),
);
customersRouter.post(
  '/:id/reminders/pause',
  read,
  validate({ params: idParamSchema }),
  asyncHandler(controller.pauseReminders),
);
customersRouter.post(
  '/:id/reminders/resume',
  read,
  validate({ params: idParamSchema }),
  asyncHandler(controller.resumeReminders),
);
