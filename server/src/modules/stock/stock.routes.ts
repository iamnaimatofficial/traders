import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createBulkEntrySchema, createMovementSchema, listMovementsQuerySchema, listStockQuerySchema } from './stock.schema.js';
import * as controller from './stock.controller.js';

export const stockRouter: Router = Router();

stockRouter.use(authenticate);

// Seeing what is on the shelf and adjusting it by hand are different
// capabilities. A role without `stock.record` still moves stock through the
// sales flow, because posting an invoice is authorised separately.
stockRouter.get(
  '/',
  requirePermission(PERMISSIONS.STOCK_VIEW),
  validate({ query: listStockQuerySchema }),
  asyncHandler(controller.listLevels),
);
stockRouter.get('/summary', requirePermission(PERMISSIONS.STOCK_VIEW), asyncHandler(controller.summary));
stockRouter.get(
  '/movements',
  requirePermission(PERMISSIONS.STOCK_VIEW),
  validate({ query: listMovementsQuerySchema }),
  asyncHandler(controller.listMovements),
);

stockRouter.post(
  '/movements',
  requirePermission(PERMISSIONS.STOCK_RECORD),
  validate({ body: createMovementSchema }),
  asyncHandler(controller.createMovement),
);

// A delivery of many products at once. The same permission as recording one.
stockRouter.post(
  '/movements/bulk',
  requirePermission(PERMISSIONS.STOCK_RECORD),
  validate({ body: createBulkEntrySchema }),
  asyncHandler(controller.createBulkEntry),
);

// Declared last so `/summary` and `/movements` are not swallowed by `/:id`.
stockRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.STOCK_VIEW),
  validate({ params: idParamSchema }),
  asyncHandler(controller.productDetail),
);
