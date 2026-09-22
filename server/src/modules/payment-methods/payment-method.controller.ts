import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import * as service from './payment-method.service.js';
import type { createPaymentMethodSchema, updatePaymentMethodSchema } from './payment-method.schema.js';
import type { idParamSchema, listQuerySchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listQuerySchema }>(req);
  const { rows, total } = await service.listPaymentMethods(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getPaymentMethod(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createPaymentMethodSchema }>(req);
  created(res, await service.createPaymentMethod(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{
    params: typeof idParamSchema;
    body: typeof updatePaymentMethodSchema;
  }>(req);
  ok(res, await service.updatePaymentMethod(params.id, body));
}
