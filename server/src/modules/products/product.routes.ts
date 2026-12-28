import { Router } from 'express';
import multer from 'multer';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { IMPORT_MAX_FILE_BYTES } from './product-import.columns.js';
import {
  createProductSchema,
  importProductsBodySchema,
  importTemplateQuerySchema,
  listProductsQuerySchema,
  productStatsQuerySchema,
  setProductsOnlineSchema,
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

// The import file, held in memory like the image above: it is parsed and discarded,
// never written to disk, so nothing here depends on the filesystem.
const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1, fields: 6 },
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

// The list is also what an order is taken from, so booking is enough to read it,
// and only it: not a product's own page or the totals.
productsRouter.get(
  '/',
  requirePermission(...READ_CATALOGUE, PERMISSIONS.ORDERS_BOOK),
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
// Import. All three are declared before `/:id` so "import" is not read as an id.
productsRouter.get(
  '/import/spec',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  asyncHandler(controller.importSpec),
);
productsRouter.get(
  '/import/template',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ query: importTemplateQuerySchema }),
  asyncHandler(controller.importTemplate),
);
productsRouter.post(
  '/import',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  importUpload.single('file'),
  validate({ body: importProductsBodySchema }),
  asyncHandler(controller.importFile),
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
// Before `/:id`, for the same reason as the import.
productsRouter.patch(
  '/online',
  requirePermission(PERMISSIONS.PRODUCTS_MANAGE),
  validate({ body: setProductsOnlineSchema }),
  asyncHandler(controller.setOnline),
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
