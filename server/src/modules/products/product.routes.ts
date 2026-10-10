import { Router } from 'express';
import multer from 'multer';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  createProductSchema,
  listProductsQuerySchema,
  productStatsQuerySchema,
  updateProductSchema,
} from './product.schema.js';
import * as controller from './product.controller.js';

export const productsRouter: Router = Router();

// Buffered in memory and handed to the storage service, so no request writes to
// a path derived from client input.
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 4 },
});

productsRouter.use(authenticate);

// Editing the catalogue is `products.manage`. Reading it is not: anyone who can
// raise a sale or look at stock has to be able to find out what a product is
// called and what it costs, and a role that could sell but not read the
// catalogue could not sell anything. Stock levels are not writable here at all —
// that belongs to the stock service, behind its own permission.
const READ_CATALOGUE = [
  PERMISSIONS.PRODUCTS_MANAGE,
  PERMISSIONS.INVOICES_CREATE,
  PERMISSIONS.STOCK_VIEW,
] as const;

productsRouter.get(
  '/',
  requirePermission(...READ_CATALOGUE),
  validate({ query: listProductsQuerySchema }),
  asyncHandler(controller.list),
);
// Declared before `/:id` so the literal path is not captured by the parameter.
// Same readers as the list: the cost it values stock at is already in every row.
productsRouter.get(
  '/stats',
  requirePermission(...READ_CATALOGUE),
  validate({ query: productStatsQuerySchema }),
  asyncHandler(controller.stats),
);
productsRouter.get(
  '/:id',
  requirePermission(...READ_CATALOGUE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);

productsRouter.post(
  '/',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ body: createProductSchema }),
  asyncHandler(controller.create),
);
productsRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ params: idParamSchema, body: updateProductSchema }),
  asyncHandler(controller.update),
);

productsRouter.post(
  '/:id/image',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ params: idParamSchema }),
  imageUpload.single('image'),
  asyncHandler(controller.uploadImage),
);
productsRouter.delete(
  '/:id/image',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.removeImage),
);
