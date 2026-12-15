import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import { omit, seesCosts } from '../roles/costs.js';
import * as service from './stock.service.js';
import { recordBulkEntry } from './stock-bulk.service.js';
import type {
  createBulkEntrySchema,
  createMovementSchema,
  listMovementsQuerySchema,
  listStockQuerySchema,
} from './stock.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function listLevels(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listStockQuerySchema }>(req);
  const { rows, total } = await service.listStockLevels(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function summary(_req: Request, res: Response): Promise<void> {
  ok(res, await service.getStockSummary());
}

export async function createMovement(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createMovementSchema }>(req);
  const recorded = await service.recordManualMovement(body, req.user.id);
  if (seesCosts(req) || !recorded.purchase) {
    created(res, recorded);
    return;
  }
  // What they typed comes back to them; the cost price it averaged into does not.
  created(res, { ...recorded, purchase: omit(recorded.purchase, 'costPrice', 'previousCostPrice') });
}

/** 201 for a delivery recorded now, 200 for one that had already been recorded under the same batch id. */
export async function createBulkEntry(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createBulkEntrySchema }>(req);
  const result = await recordBulkEntry(body, req.user.id);
  if (result.replayed) ok(res, result);
  else created(res, result);
}

export async function listMovements(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listMovementsQuerySchema }>(req);
  const { rows, total } = await service.listMovements(query);
  const shown = seesCosts(req) ? rows : rows.map((row) => omit(row, 'unitCost', 'totalCost'));
  ok(res, shown, paginationMeta(total, query.page, query.pageSize));
}

export async function productDetail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getProductStock(params.id));
}
