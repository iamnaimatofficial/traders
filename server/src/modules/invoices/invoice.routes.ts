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
  invoiceSlipQuerySchema,
  invoiceStatsQuerySchema,
  listInvoicesQuerySchema,
  replaceDraftSchema,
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
// The totals band is part of reading the list, so it sits behind the same
// permission: anyone who may see the rows may see what they add up to.
invoicesRouter.get(
  '/stats',
  requirePermission(PERMISSIONS.INVOICES_VIEW),
  validate({ query: invoiceStatsQuerySchema }),
  asyncHandler(controller.stats),
);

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

// The same invoice on a thermal printer's roll, behind the same permission as the A4.
invoicesRouter.get(
  '/:id/slip',
  requirePermission(PERMISSIONS.INVOICES_VIEW),
  validate({ params: idParamSchema, query: invoiceSlipQuerySchema }),
  asyncHandler(controller.slip),
);

invoicesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema, body: updateInvoiceSchema }),
  asyncHandler(controller.update),
);

/**
 * Draft operations.
 *
 * All three sit under INVOICES_CREATE rather than under a permission of their
 * own. A draft is an unfinished sale, so the capability that governs it is the
 * capability to make a sale: posting one takes stock off the shelf and writes
 * the ledger — exactly what INVOICES_CREATE grants — and editing or discarding
 * one destroys nothing a report or a balance has ever counted.
 *
 * Discarding is deliberately NOT under INVOICES_CANCEL. Cancelling reverses a
 * sale that really happened and must stay a restricted act; throwing away a
 * scratch document is part of writing one, and putting it behind the cancel
 * permission would mean the person who can raise a bill cannot tidy up after a
 * mistyped one.
 */
invoicesRouter.put(
  '/:id/draft',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema, body: replaceDraftSchema }),
  asyncHandler(controller.replaceDraft),
);

invoicesRouter.post(
  '/:id/post',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.postDraft),
);

invoicesRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.INVOICES_CREATE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.discardDraft),
);

invoicesRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.INVOICES_CANCEL),
  validate({ params: idParamSchema, body: cancelInvoiceSchema }),
  asyncHandler(controller.cancel),
);
