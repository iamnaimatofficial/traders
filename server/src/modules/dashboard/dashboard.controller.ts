import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { ok } from '../../utils/http.js';
import * as service from './dashboard.service.js';
import type { chartsQuerySchema } from './dashboard.schema.js';

export async function summary(_req: Request, res: Response): Promise<void> {
  ok(res, await service.getSummary());
}

export async function charts(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof chartsQuerySchema }>(req);
  ok(res, await service.getCharts(query));
}
