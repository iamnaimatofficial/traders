import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from './product.schema.js';
import * as controller from './product.controller.js';

export const productsRouter: Router = Router();

// Buffered in memory and handed to the storage service, so no request writes to
// a path derived from client input.
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 4 },
});

// "Manage products" is an explicit Staff capability, so writes need no extra
// role gate. Stock is not writable here at all — that belongs to the stock
// service in Phase 3.
productsRouter.use(authenticate);

productsRouter.get('/', validate({ query: listProductsQuerySchema }), asyncHandler(controller.list));
productsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));
productsRouter.post('/', validate({ body: createProductSchema }), asyncHandler(controller.create));
productsRouter.patch(
  '/:id',
  validate({ params: idParamSchema, body: updateProductSchema }),
  asyncHandler(controller.update),
);

productsRouter.post(
  '/:id/image',
  validate({ params: idParamSchema }),
  imageUpload.single('image'),
  asyncHandler(controller.uploadImage),
);
productsRouter.delete('/:id/image', validate({ params: idParamSchema }), asyncHandler(controller.removeImage));
