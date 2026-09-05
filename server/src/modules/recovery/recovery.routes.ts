import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  createRecoveryAreaSchema,
  listRecoveryAreasQuerySchema,
  updateRecoveryAreaSchema,
} from './recovery-area.schema.js';
import { recoveryChallanPdfQuerySchema, recoveryChallanQuerySchema } from './recovery.schema.js';
import * as controller from './recovery.controller.js';

/**
 * Recovery areas are configuration: readable by anyone who has to pick one,
 * writable by administrators only — the same rule categories, units and
 * customer types follow.
 */
export const recoveryAreasRouter: Router = Router();

recoveryAreasRouter.use(authenticate);

recoveryAreasRouter.get('/', validate({ query: listRecoveryAreasQuerySchema }), asyncHandler(controller.listAreas));
recoveryAreasRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.areaDetail));

recoveryAreasRouter.post(
  '/',
  authorize(UserRole.ADMIN),
  validate({ body: createRecoveryAreaSchema }),
  asyncHandler(controller.createArea),
);

recoveryAreasRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateRecoveryAreaSchema }),
  asyncHandler(controller.updateArea),
);

/**
 * The challan itself.
 *
 * Open to Staff: walking a round and collecting from customers is field work,
 * and the sheet carries nothing the credits screen does not already show them.
 */
export const recoveryRouter: Router = Router();

recoveryRouter.use(authenticate);

recoveryRouter.get('/challan', validate({ query: recoveryChallanQuerySchema }), asyncHandler(controller.challan));

recoveryRouter.get(
  '/challan/pdf',
  validate({ query: recoveryChallanPdfQuerySchema }),
  asyncHandler(controller.challanPdf),
);
