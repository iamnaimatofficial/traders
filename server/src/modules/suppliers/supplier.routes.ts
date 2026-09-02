import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createSupplierSchema, listSuppliersQuerySchema, updateSupplierSchema } from './supplier.schema.js';
import * as controller from './supplier.controller.js';

export const suppliersRouter: Router = Router();

suppliersRouter.use(authenticate);

// Supplier records carry payables, and the approved Staff capabilities do not
// include managing them, so writes are restricted to administrators. Reading is
// open to any signed-in user: later phases surface suppliers in stock and
// reporting screens Staff can see.
suppliersRouter.get('/', validate({ query: listSuppliersQuerySchema }), asyncHandler(controller.list));
suppliersRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

suppliersRouter.post(
  '/',
  authorize(UserRole.ADMIN),
  validate({ body: createSupplierSchema }),
  asyncHandler(controller.create),
);

suppliersRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateSupplierSchema }),
  asyncHandler(controller.update),
);
