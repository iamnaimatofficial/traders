import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createMovementSchema, listMovementsQuerySchema, listStockQuerySchema } from './stock.schema.js';
import * as controller from './stock.controller.js';

export const stockRouter: Router = Router();

stockRouter.use(authenticate);

// "View stock" is a Staff capability in the approved role rules; changing stock
// by hand is not. Staff still cause stock movements through the sales flow they
// are authorised for, which posts them via the invoice service in Phase 4.
stockRouter.get('/', validate({ query: listStockQuerySchema }), asyncHandler(controller.listLevels));
stockRouter.get('/summary', asyncHandler(controller.summary));
stockRouter.get('/movements', validate({ query: listMovementsQuerySchema }), asyncHandler(controller.listMovements));

stockRouter.post(
  '/movements',
  authorize(UserRole.ADMIN),
  validate({ body: createMovementSchema }),
  asyncHandler(controller.createMovement),
);

// Declared last so `/summary` and `/movements` are not swallowed by `/:id`.
stockRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.productDetail));
