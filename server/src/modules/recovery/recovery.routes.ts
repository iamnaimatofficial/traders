import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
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
  requirePermission(PERMISSIONS.RECOVERY_AREAS_MANAGE),
  validate({ body: createRecoveryAreaSchema }),
  asyncHandler(controller.createArea),
);

recoveryAreasRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.RECOVERY_AREAS_MANAGE),
  validate({ params: idParamSchema, body: updateRecoveryAreaSchema }),
  asyncHandler(controller.updateArea),
);

/**
 * The challan itself.
 *
 * Gated on `recovery.view`: walking a round is field work, and the sheet lists
 * every customer's outstanding balance — which is not something every role
 * should be handed as a printable document.
 */
export const recoveryRouter: Router = Router();

recoveryRouter.use(authenticate, requirePermission(PERMISSIONS.RECOVERY_VIEW));

recoveryRouter.get('/attention', asyncHandler(controller.attention));

recoveryRouter.get('/challan', validate({ query: recoveryChallanQuerySchema }), asyncHandler(controller.challan));

recoveryRouter.get(
  '/challan/pdf',
  validate({ query: recoveryChallanPdfQuerySchema }),
  asyncHandler(controller.challanPdf),
);
