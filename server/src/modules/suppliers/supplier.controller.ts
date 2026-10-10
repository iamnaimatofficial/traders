import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import * as service from './supplier.service.js';
import type {
  createSupplierSchema,
  listSuppliersQuerySchema,
  supplierStatsQuerySchema,
  updateSupplierSchema,
} from './supplier.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listSuppliersQuerySchema }>(req);
  const { rows, total } = await service.listSuppliers(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof supplierStatsQuerySchema }>(req);
  ok(res, await service.getSupplierStats(query));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getSupplier(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createSupplierSchema }>(req);
  created(res, await service.createSupplier(body, req.user.id));
}

export async function update(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateSupplierSchema }>(req);
  ok(res, await service.updateSupplier(params.id, body, req.user.id));
}
