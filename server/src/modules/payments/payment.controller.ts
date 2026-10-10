import type { Request, Response } from 'express';
import { PaymentPartyType } from '@prisma/client';
import { validated } from '../../middleware/validate.js';
import { hasPermission } from '../../middleware/authenticate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { forbidden, unauthenticated } from '../../utils/app-error.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as service from './payment.service.js';
import type { createPaymentSchema, listPaymentsQuerySchema, paymentStatsQuerySchema } from './payment.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listPaymentsQuerySchema }>(req);
  const { rows, total } = await service.listPayments(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof paymentStatsQuerySchema }>(req);
  ok(res, await service.getPaymentStats(query));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getPayment(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createPaymentSchema }>(req);

  // Money coming in and money going out are separate capabilities. The check
  // lives here rather than in route middleware because which one applies is
  // decided by the request body, which middleware cannot see.
  const required =
    body.partyType === PaymentPartyType.SUPPLIER ? PERMISSIONS.PAYMENTS_PAY_SUPPLIER : PERMISSIONS.PAYMENTS_RECEIVE;
  if (!hasPermission(req, required)) {
    throw forbidden(
      body.partyType === PaymentPartyType.SUPPLIER
        ? 'You do not have permission to record a payment to a supplier.'
        : 'You do not have permission to record a customer payment.',
    );
  }

  const result = await service.recordPayment(body, req.user.id);

  // A replayed request created nothing new, so it answers 200 rather than 201.
  if (result.replayed) {
    ok(res, result);
    return;
  }
  created(res, result);
}
