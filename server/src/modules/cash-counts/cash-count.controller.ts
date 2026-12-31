import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { noContent, ok, paginationMeta } from '../../utils/http.js';
import type { idParamSchema } from '../../utils/query.js';
import * as service from './cash-count.service.js';
import type { finalizeSchema, listCashCountsQuerySchema, saveDraftSchema } from './cash-count.schema.js';

export async function now(_req: Request, res: Response): Promise<void> {
  ok(res, await service.cashNow());
}

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listCashCountsQuerySchema }>(req);
  const { rows, total } = await service.listCounts(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function saveDraft(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof saveDraftSchema }>(req);
  ok(res, await service.saveDraft(params.id, body, req.user.id));
}

export async function finalize(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof finalizeSchema }>(req);
  ok(res, await service.finalizeCount(params.id, body, req.user.id));
}

export async function remove(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  await service.deleteDraft(params.id);
  noContent(res);
}
