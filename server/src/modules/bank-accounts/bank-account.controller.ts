import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok } from '../../utils/http.js';
import * as service from './bank-account.service.js';
import type {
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
