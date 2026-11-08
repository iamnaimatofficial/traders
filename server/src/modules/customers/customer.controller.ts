import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import * as service from './customer.service.js';
import type {
  createCustomerSchema,
  customerStatsQuerySchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
} from './customer.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listCustomersQuerySchema }>(req);
  if (!req.user) throw unauthenticated();
  const { rows, total } = await service.listCustomers(query, req.user);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof customerStatsQuerySchema }>(req);
  if (!req.user) throw unauthenticated();
  ok(res, await service.getCustomerStats(query, req.user));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  if (!req.user) throw unauthenticated();
  ok(res, await service.getCustomer(params.id, req.user));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createCustomerSchema }>(req);
  created(res, await service.createCustomer(body, req.user));
}

export async function update(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateCustomerSchema }>(req);
  ok(res, await service.updateCustomer(params.id, body, req.user));
}

/** Pauses or resumes a customer's payment reminders. */
function reminders(paused: boolean) {
  return async (req: Request, res: Response): Promise<void> => {
    if (!req.user) throw unauthenticated();
    const { params } = validated<{ params: typeof idParamSchema }>(req);
    ok(res, await service.setRemindersPaused(params.id, paused, req.user));
  };
}

export const pauseReminders = reminders(true);
export const resumeReminders = reminders(false);
