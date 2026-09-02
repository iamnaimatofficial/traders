import { Router } from 'express';
import multer from 'multer';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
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
  authorize(UserRole.ADMIN),
  validate({ body: updateBusinessSchema }),
  asyncHandler(controller.update),
);

businessRouter.post('/logo', authorize(UserRole.ADMIN), logoUpload.single('logo'), asyncHandler(controller.uploadLogo));
businessRouter.delete('/logo', authorize(UserRole.ADMIN), asyncHandler(controller.removeLogo));
