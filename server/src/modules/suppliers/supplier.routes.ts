import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  supplierStatsQuerySchema,
  updateSupplierSchema,
} from './supplier.schema.js';
import * as controller from './supplier.controller.js';

export const suppliersRouter: Router = Router();

suppliersRouter.use(authenticate);

// Supplier records carry payables, so reading them and editing them are
// separate capabilities — a counter role usually gets the first only.
suppliersRouter.get(
  '/',
  requirePermission(PERMISSIONS.SUPPLIERS_VIEW, PERMISSIONS.SUPPLIERS_MANAGE),
  validate({ query: listSuppliersQuerySchema }),
  asyncHandler(controller.list),
);
// Declared before `/:id` so the literal path is not captured by the parameter.
// Reading what the suppliers add up to is part of reading the list.
suppliersRouter.get(
  '/stats',
  requirePermission(PERMISSIONS.SUPPLIERS_VIEW, PERMISSIONS.SUPPLIERS_MANAGE),
  validate({ query: supplierStatsQuerySchema }),
  asyncHandler(controller.stats),
);
suppliersRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.SUPPLIERS_VIEW, PERMISSIONS.SUPPLIERS_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);

suppliersRouter.post(
  '/',
  requirePermission(PERMISSIONS.SUPPLIERS_MANAGE),
  validate({ body: createSupplierSchema }),
  asyncHandler(controller.create),
);

suppliersRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.SUPPLIERS_MANAGE),
  validate({ params: idParamSchema, body: updateSupplierSchema }),
  asyncHandler(controller.update),
);
