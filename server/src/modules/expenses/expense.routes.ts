import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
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
 * supplier rather than with taking a customer's cash: readable by anyone
 * signed in — the figures appear on the profit summary Staff can already
 * see — and writable by administrators only.
 */
export const expensesRouter: Router = Router();

expensesRouter.use(authenticate);

expensesRouter.get('/', validate({ query: listExpensesQuerySchema }), asyncHandler(controller.list));

// Declared before `/:id` so the literal path is not captured by the parameter.
expensesRouter.get('/summary', validate({ query: expenseSummaryQuerySchema }), asyncHandler(controller.summary));

expensesRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));

expensesRouter.post(
  '/',
  authorize(UserRole.ADMIN),
  validate({ body: createExpenseSchema }),
  asyncHandler(controller.create),
);

expensesRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateExpenseSchema }),
  asyncHandler(controller.update),
);

// An expense refers to nothing and nothing refers to it, so a mistake is
// removed rather than reversed. See `deleteExpense` for why that is safe here
// and nowhere else in the system.
expensesRouter.delete(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema }),
  asyncHandler(controller.remove),
);

/** Expense categories, on the same footing as the other reference data. */
export const expenseCategoriesRouter: Router = Router();

expenseCategoriesRouter.use(authenticate);

expenseCategoriesRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(controller.listCategories));
expenseCategoriesRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.categoryDetail));

expenseCategoriesRouter.post(
  '/',
  authorize(UserRole.ADMIN),
  validate({ body: createExpenseCategorySchema }),
  asyncHandler(controller.createCategory),
);

expenseCategoriesRouter.patch(
  '/:id',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: updateExpenseCategorySchema }),
  asyncHandler(controller.updateCategory),
);
