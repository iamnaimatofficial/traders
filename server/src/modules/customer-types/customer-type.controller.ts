import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import * as service from './customer-type.service.js';
import type { createCustomerTypeSchema, updateCustomerTypeSchema } from './customer-type.schema.js';
import type { idParamSchema, listQuerySchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listQuerySchema }>(req);
  const { rows, total } = await service.listCustomerTypes(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getCustomerType(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createCustomerTypeSchema }>(req);
  created(res, await service.createCustomerType(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateCustomerTypeSchema }>(req);
  ok(res, await service.updateCustomerType(params.id, body));
}
