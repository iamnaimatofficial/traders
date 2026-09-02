import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createCustomerSchema, listCustomersQuerySchema, updateCustomerSchema } from './customer.schema.js';
import * as controller from './customer.controller.js';

export const customersRouter: Router = Router();

// "Manage customers" is an explicit Staff capability in the approved role rules,
// so no additional role gate applies beyond being signed in.
customersRouter.use(authenticate);

customersRouter.get('/', validate({ query: listCustomersQuerySchema }), asyncHandler(controller.list));
customersRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));
customersRouter.post('/', validate({ body: createCustomerSchema }), asyncHandler(controller.create));
customersRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateCustomerSchema }),
  asyncHandler(controller.update),
);
