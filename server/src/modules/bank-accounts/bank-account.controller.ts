import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import * as service from './bank-account.service.js';
import * as report from './bank-account-report.service.js';
import type {
  bankAccountPaymentsParamSchema,
  bankAccountPaymentsQuerySchema,
  bankAccountSummaryQuerySchema,
  createBankAccountSchema,
  listBankAccountsQuerySchema,
  updateBankAccountSchema,
} from './bank-account.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listBankAccountsQuerySchema }>(req);
  ok(res, await service.listBankAccounts(query));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createBankAccountSchema }>(req);
  created(res, await service.createBankAccount(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{
    params: typeof idParamSchema;
    body: typeof updateBankAccountSchema;
  }>(req);
  ok(res, await service.updateBankAccount(params.id, body));
}

export async function summary(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof bankAccountSummaryQuerySchema }>(req);
  ok(res, await report.getBankAccountSummary(query));
}

export async function payments(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{
    params: typeof bankAccountPaymentsParamSchema;
    query: typeof bankAccountPaymentsQuerySchema;
  }>(req);
  const { rows, total } = await report.listBankAccountPayments(params.id, query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}
