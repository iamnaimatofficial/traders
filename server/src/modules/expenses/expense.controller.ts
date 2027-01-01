import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, noContent, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import { omit, seesCosts } from '../roles/costs.js';
import * as service from './expense.service.js';
import * as categories from './expense-category.service.js';
import type {
  createExpenseCategorySchema,
  createExpenseSchema,
  expenseSummaryQuerySchema,
  listExpensesQuerySchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
} from './expense.schema.js';
import type { idParamSchema, listQuerySchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listExpensesQuerySchema }>(req);
  const { rows, total } = await service.listExpenses(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

/**
 * The profit-and-loss summary for a period.
 *
 * Declared before `/:id` in the router so the literal path is not captured by
 * the parameter.
 */
export async function summary(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof expenseSummaryQuerySchema }>(req);
  const summary = await service.getExpenseSummary(query);
  ok(res, seesCosts(req) ? summary : omit(summary, 'costOfGoodsSold', 'grossProfit', 'returnsLost', 'netProfit'));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getExpense(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createExpenseSchema }>(req);
  created(res, await service.createExpense(body, req.user.id));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateExpenseSchema }>(req);
  ok(res, await service.updateExpense(params.id, body));
}

export async function remove(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  await service.deleteExpense(params.id, req.user.id);
  noContent(res);
}

// --- Categories -------------------------------------------------------------

export async function listCategories(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listQuerySchema }>(req);
  const { rows, total } = await categories.listExpenseCategories(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function categoryDetail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await categories.getExpenseCategory(params.id));
}

export async function createCategory(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createExpenseCategorySchema }>(req);
  created(res, await categories.createExpenseCategory(body));
}

export async function updateCategory(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{
    params: typeof idParamSchema;
    body: typeof updateExpenseCategorySchema;
  }>(req);
  ok(res, await categories.updateExpenseCategory(params.id, body));
}
