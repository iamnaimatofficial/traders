import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import {
  createExpenseCategorySchema,
  createExpenseSchema,
  expenseSummaryQuerySchema,
  listExpensesQuerySchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
} from './expense.schema.js';
import * as controller from './expense.controller.js';

/**
 * Expenses are money leaving the business, which puts them with paying a
 * supplier rather than with taking a customer's cash. Reading them and
 * recording them are separate capabilities.
 */
export const expensesRouter: Router = Router();

expensesRouter.use(authenticate);

expensesRouter.get(
  '/',
  requirePermission(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE),
  validate({ query: listExpensesQuerySchema }),
  asyncHandler(controller.list),
);

// Declared before `/:id` so the literal path is not captured by the parameter.
expensesRouter.get(
  '/summary',
  requirePermission(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE),
  validate({ query: expenseSummaryQuerySchema }),
  asyncHandler(controller.summary),
);

expensesRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);

expensesRouter.post(
  '/',
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  validate({ body: createExpenseSchema }),
  asyncHandler(controller.create),
);

expensesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  validate({ params: idParamSchema, body: updateExpenseSchema }),
  asyncHandler(controller.update),
);

// An expense refers to nothing and nothing refers to it, so a mistake is
// removed rather than reversed. See `deleteExpense` for why that is safe here
// and nowhere else in the system.
expensesRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.remove),
);

/** Expense categories, on the same footing as the other reference data. */
export const expenseCategoriesRouter: Router = Router();

expenseCategoriesRouter.use(authenticate);

expenseCategoriesRouter.get(
  '/',
  requirePermission(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE),
  validate({ query: listQuerySchema }),
  asyncHandler(controller.listCategories),
);
expenseCategoriesRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.categoryDetail),
);

expenseCategoriesRouter.post(
  '/',
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  validate({ body: createExpenseCategorySchema }),
  asyncHandler(controller.createCategory),
);

expenseCategoriesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  validate({ params: idParamSchema, body: updateExpenseCategorySchema }),
  asyncHandler(controller.updateCategory),
);
