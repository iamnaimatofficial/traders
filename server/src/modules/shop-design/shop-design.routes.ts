import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate, validated } from '../../middleware/validate.js';
import { unauthenticated, unprocessable } from '../../utils/app-error.js';
import { asyncHandler, ok } from '../../utils/http.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { publishSchema } from './shop-design.schema.js';
import { PICTURE_MAX_BYTES, addPicture, getDesign, publishDesign } from './shop-design.service.js';

/** The banners and offers of the online shop, as the owner changes them in the POS. */
export const shopDesignRouter: Router = Router();

// Buffered in memory and handed to the storage service, as for every other picture.
const pictureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PICTURE_MAX_BYTES, files: 1, fields: 4 },
});

shopDesignRouter.use(authenticate, requirePermission(PERMISSIONS.BUSINESS_MANAGE));

shopDesignRouter.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    ok(res, await getDesign());
  }),
);

shopDesignRouter.put(
  '/',
  validate({ body: publishSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw unauthenticated();
    const { version, content } = validated<{ body: typeof publishSchema }>(req).body;
    ok(res, await publishDesign(req.user.id, version, content));
  }),
);

shopDesignRouter.post(
  '/pictures',
  pictureUpload.single('picture'),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) {
      throw unprocessable('Choose a picture to upload.', { fieldErrors: { picture: ['Choose an image file.'] } });
    }
    ok(res, await addPicture(req.file));
  }),
);
