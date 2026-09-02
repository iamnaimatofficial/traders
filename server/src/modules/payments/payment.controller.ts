import type { Request, Response } from 'express';
import { PaymentPartyType } from '@prisma/client';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { forbidden, unauthenticated } from '../../utils/app-error.js';
import * as service from './payment.service.js';
import type { createPaymentSchema, listPaymentsQuerySchema } from './payment.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listPaymentsQuerySchema }>(req);
  const { rows, total } = await service.listPayments(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getPayment(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createPaymentSchema }>(req);

  // "Receive customer payments" is a Staff capability; paying a supplier is not.
  // The check lives here because the permitted role depends on the request body,
  // which route-level middleware cannot see.
  if (body.partyType === PaymentPartyType.SUPPLIER && req.user.role !== 'ADMIN') {
    throw forbidden('Only an administrator can record a payment to a supplier.');
  }

  const result = await service.recordPayment(body, req.user.id);

  // A replayed request created nothing new, so it answers 200 rather than 201.
  if (result.replayed) {
    ok(res, result);
    return;
  }
  created(res, result);
}
