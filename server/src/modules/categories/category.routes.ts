import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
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
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ body: createCategorySchema }),
  asyncHandler(controller.create),
);

categoriesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.REFERENCE_MANAGE),
  validate({ params: idParamSchema, body: updateCategorySchema }),
  asyncHandler(controller.update),
);
