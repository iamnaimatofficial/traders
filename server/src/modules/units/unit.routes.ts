import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import { createUnitSchema, updateUnitSchema } from './unit.schema.js';
import * as controller from './unit.controller.js';

export const unitsRouter: Router = Router();

unitsRouter.use(authenticate);

// Readable by everyone — Staff need the list to set up a product and to pick a
// selling unit on a sale. Writable by administrators only: units are
// configuration, not day-to-day data.
unitsRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.list));
unitsRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

unitsRouter.post('/', authorize(UserRole.ADMIN), validate({ body: createUnitSchema }), asyncHandler(controller.create));

unitsRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateUnitSchema }),
  asyncHandler(controller.update),
);
