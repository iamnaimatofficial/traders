import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { validate, validated } from '../../middleware/validate.js';
import { unauthenticated, unprocessable } from '../../utils/app-error.js';
import { asyncHandler, ok } from '../../utils/http.js';
import { idParamSchema, localDateField } from '../../utils/query.js';
import { PICTURE_MAX_BYTES, removeOwnPicture, setOwnPicture } from './picture.service.js';
import { profile } from './profile.service.js';

export const profileRouter: Router = Router();

const rangeSchema = z
  .object({ from: localDateField.optional(), to: localDateField.optional() })
  .refine(({ from, to }) => !from || !to || from <= to, { message: 'The first day is after the last.', path: ['from'] });

// Buffered in memory and handed to the storage service, as for every other picture.
const pictureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PICTURE_MAX_BYTES, files: 1, fields: 4 },
});

profileRouter.use(authenticate);

// The picture routes take no id: they are about whoever is signed in.
profileRouter.post(
  '/picture',
  pictureUpload.single('picture'),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw unauthenticated();
    if (!req.file) {
      throw unprocessable('Choose a picture to upload.', { fieldErrors: { picture: ['Choose an image file.'] } });
    }
    ok(res, await setOwnPicture(req.user.id, req.file));
  }),
);

profileRouter.delete(
  '/picture',
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw unauthenticated();
    ok(res, await removeOwnPicture(req.user.id));
  }),
);

// Who may open whose is decided by the service.
profileRouter.get(
  '/:id',
  validate({ params: idParamSchema, query: rangeSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw unauthenticated();
    const { params, query } = validated<{ params: typeof idParamSchema; query: typeof rangeSchema }>(req);
    ok(res, await profile(req.user, params.id, query));
  }),
);
