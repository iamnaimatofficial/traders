import { Router } from 'express';
import multer from 'multer';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { updateBusinessSchema } from './business.schema.js';
import * as controller from './business.controller.js';

export const businessRouter: Router = Router();

// Uploads are buffered in memory and handed to the storage service, so no
// request ever writes to a path derived from client input.
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 4 },
});

businessRouter.use(authenticate);

// Every signed-in user may read settings — invoices and reports need currency,
// prefix and branding. Only administrators may change them.
businessRouter.get('/', asyncHandler(controller.detail));

businessRouter.put(
  '/',
  requirePermission(PERMISSIONS.BUSINESS_MANAGE),
  validate({ body: updateBusinessSchema }),
  asyncHandler(controller.update),
);

businessRouter.post('/logo', requirePermission(PERMISSIONS.BUSINESS_MANAGE), logoUpload.single('logo'), asyncHandler(controller.uploadLogo));
businessRouter.delete('/logo', requirePermission(PERMISSIONS.BUSINESS_MANAGE), asyncHandler(controller.removeLogo));
