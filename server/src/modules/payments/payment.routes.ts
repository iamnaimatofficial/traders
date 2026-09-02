import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createPaymentSchema, listPaymentsQuerySchema } from './payment.schema.js';
import * as controller from './payment.controller.js';

export const paymentsRouter: Router = Router();

paymentsRouter.use(authenticate);

paymentsRouter.get('/', validate({ query: listPaymentsQuerySchema }), asyncHandler(controller.list));

// The role gate is inside the controller: Staff may receive from a customer but
// not pay a supplier, and which one this is depends on the request body.
paymentsRouter.post('/', validate({ body: createPaymentSchema }), asyncHandler(controller.create));

paymentsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));
