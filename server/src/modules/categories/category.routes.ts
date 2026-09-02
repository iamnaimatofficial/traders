import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import { createCategorySchema, updateCategorySchema } from './category.schema.js';
import * as controller from './category.controller.js';

export const categoriesRouter: Router = Router();

categoriesRouter.use(authenticate);

// Staff read categories to classify a product; only administrators define them.
categoriesRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.list));
categoriesRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

categoriesRouter.post(
  '/',
  authorize(UserRole.ADMIN),
  validate({ body: createCategorySchema }),
  asyncHandler(controller.create),
);

categoriesRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateCategorySchema }),
  asyncHandler(controller.update),
);
