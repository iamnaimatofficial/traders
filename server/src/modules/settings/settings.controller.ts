import type { Request, Response } from 'express';
import { ok } from '../../utils/http.js';
import { getSettingsSummary } from './settings.service.js';

/** The counts beside each list in the settings menu, narrowed to what the caller may manage. */
export async function summary(req: Request, res: Response): Promise<void> {
  ok(res, await getSettingsSummary(new Set(req.user?.permissions ?? [])));
}
