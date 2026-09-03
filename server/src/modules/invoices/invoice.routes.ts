import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  cancelInvoiceSchema,
  createInvoiceSchema,
  invoicePdfQuerySchema,
  listInvoicesQuerySchema,
  updateInvoiceSchema,
} from './invoice.schema.js';
import * as controller from './invoice.controller.js';

export const invoicesRouter: Router = Router();

invoicesRouter.use(authenticate);

// "Create invoices" is an explicit Staff capability, so creation and viewing
// need no extra role gate. Cancelling reverses money and stock, which is not in
// the Staff list, so it is administrator-only.
invoicesRouter.get('/', validate({ query: listInvoicesQuerySchema }), asyncHandler(controller.list));
invoicesRouter.post('/', validate({ body: createInvoiceSchema }), asyncHandler(controller.create));

// Declared before `/:id` so the literal path is not captured by the parameter.
invoicesRouter.get(
  '/customer-credit/:id',
  validate({ params: idParamSchema }),
  asyncHandler(controller.customerCredit),
);

invoicesRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

// Anyone who may view an invoice may print it: the PDF carries nothing the
// detail response does not already return.
invoicesRouter.get(
  '/:id/pdf',
  validate({ params: idParamSchema, query: invoicePdfQuerySchema }),
  asyncHandler(controller.pdf),
);

invoicesRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateInvoiceSchema }),
  asyncHandler(controller.update),
);

invoicesRouter.post(
  '/:id/cancel',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: cancelInvoiceSchema }),
  asyncHandler(controller.cancel),
);
