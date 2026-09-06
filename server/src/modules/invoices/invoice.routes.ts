import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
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

// Reading, raising and cancelling a sale are three separate capabilities. A
// role may hold any combination: a stock clerk who can see what was sold but
// not sell, a booker who sells but cannot reverse.
invoicesRouter.get(
  '/',
  requirePermission(PERMISSIONS.INVOICES_VIEW),
  validate({ query: listInvoicesQuerySchema }),
  asyncHandler(controller.list),
);
invoicesRouter.post(
  '/',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ body: createInvoiceSchema }),
  asyncHandler(controller.create),
);

// Declared before `/:id` so the literal path is not captured by the parameter.
invoicesRouter.get(
  '/customer-credit/:id',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.customerCredit),
);

invoicesRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.INVOICES_VIEW),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);

// Anyone who may view an invoice may print it: the PDF carries nothing the
// detail response does not already return.
invoicesRouter.get(
  '/:id/pdf',
  requirePermission(PERMISSIONS.INVOICES_VIEW),
  validate({ params: idParamSchema, query: invoicePdfQuerySchema }),
  asyncHandler(controller.pdf),
);

invoicesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema, body: updateInvoiceSchema }),
  asyncHandler(controller.update),
);

invoicesRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.INVOICES_CANCEL),
  validate({ params: idParamSchema, body: cancelInvoiceSchema }),
  asyncHandler(controller.cancel),
);
