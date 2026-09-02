import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { ok } from '../../utils/http.js';
import { unprocessable } from '../../utils/app-error.js';
import * as businessService from './business.service.js';
import type { updateBusinessSchema } from './business.schema.js';

export async function detail(_req: Request, res: Response): Promise<void> {
  ok(res, await businessService.getBusiness());
}

export async function update(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof updateBusinessSchema }>(req);
  ok(res, await businessService.updateBusiness(body));
}

export async function uploadLogo(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    throw unprocessable('Choose a logo image to upload.', { fieldErrors: { logo: ['Choose an image file.'] } });
  }
  ok(res, await businessService.updateBusinessLogo(req.file));
}

export async function removeLogo(_req: Request, res: Response): Promise<void> {
  ok(res, await businessService.removeBusinessLogo());
}
