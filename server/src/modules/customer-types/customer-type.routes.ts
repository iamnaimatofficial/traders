import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import { createCustomerTypeSchema, updateCustomerTypeSchema } from './customer-type.schema.js';
import * as controller from './customer-type.controller.js';

export const customerTypesRouter: Router = Router();

customerTypesRouter.use(authenticate);

// Readable by everyone — Staff need the list to classify a customer. Writable by
// administrators only: customer types are configuration, not day-to-day data.
customerTypesRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.list));
customerTypesRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

customerTypesRouter.post(
  '/',
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ body: createCustomerTypeSchema }),
  asyncHandler(controller.create),
);

customerTypesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ params: idParamSchema, body: updateCustomerTypeSchema }),
  asyncHandler(controller.update),
);
