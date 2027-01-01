import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { invoicePdfQuerySchema, invoiceSlipQuerySchema } from '../invoices/invoice.schema.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as controller from './sales-return.controller.js';
import {
  cancelSalesReturnSchema,
  createSalesReturnSchema,
  listSalesReturnsQuerySchema,
  returnableBillsQuerySchema,
  salesReturnStatsQuerySchema,
} from './sales-return.schema.js';

/** Goods customers bring back: seeing them, making one and undoing one are three separate rights. */
export const salesReturnsRouter: Router = Router();

salesReturnsRouter.use(authenticate);

const view = requirePermission(PERMISSIONS.RETURNS_VIEW);
const make = requirePermission(PERMISSIONS.RETURNS_CREATE);
// One note, for whoever may list them or has just saved it and must print it.
const read = requirePermission(PERMISSIONS.RETURNS_VIEW, PERMISSIONS.RETURNS_CREATE);

salesReturnsRouter.get('/', view, validate({ query: listSalesReturnsQuerySchema }), asyncHandler(controller.list));
salesReturnsRouter.post('/', make, validate({ body: createSalesReturnSchema }), asyncHandler(controller.create));

// Before `/:id`, so these are not read as a return's id.
salesReturnsRouter.get('/stats', view, validate({ query: salesReturnStatsQuerySchema }), asyncHandler(controller.stats));
salesReturnsRouter.get('/bills', make, validate({ query: returnableBillsQuerySchema }), asyncHandler(controller.bills));
salesReturnsRouter.get('/bills/:id', make, validate({ params: idParamSchema }), asyncHandler(controller.bill));
salesReturnsRouter.get('/customers/:id/bought', make, validate({ params: idParamSchema }), asyncHandler(controller.bought));

salesReturnsRouter.get('/:id', read, validate({ params: idParamSchema }), asyncHandler(controller.detail));
// The same note, on A4 and on the thermal printer's roll.
salesReturnsRouter.get('/:id/pdf', read, validate({ params: idParamSchema, query: invoicePdfQuerySchema }), asyncHandler(controller.pdf));
salesReturnsRouter.get('/:id/slip', read, validate({ params: idParamSchema, query: invoiceSlipQuerySchema }), asyncHandler(controller.slip));
salesReturnsRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.RETURNS_CANCEL),
  validate({ params: idParamSchema, body: cancelSalesReturnSchema }),
  asyncHandler(controller.cancel),
);
