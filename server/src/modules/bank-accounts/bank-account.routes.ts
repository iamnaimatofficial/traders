import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  bankAccountPaymentsParamSchema,
  bankAccountPaymentsQuerySchema,
  bankAccountSummaryQuerySchema,
  createBankAccountSchema,
  listBankAccountsQuerySchema,
  updateBankAccountSchema,
} from './bank-account.schema.js';
import * as controller from './bank-account.controller.js';

export const bankAccountsRouter: Router = Router();

bankAccountsRouter.use(authenticate);

// Readable by everyone signed in, as payment methods are: anyone recording a
// payment needs the list to choose an account from.
//
// Writable by whoever manages the business settings. An account is shop
// configuration that customers are told to pay into, not a record anyone taking
// a payment should be able to change.
bankAccountsRouter.get('/', validate({ query: listBankAccountsQuerySchema }), asyncHandler(controller.list));

// What went through each account. Reading payments, so behind the same
// permission as the payment log rather than the account administration below.
// `/summary` is declared before any `/:id` route so the literal path is not
// captured by the parameter.
bankAccountsRouter.get(
  '/summary',
  requirePermission(PERMISSIONS.PAYMENTS_VIEW),
  validate({ query: bankAccountSummaryQuerySchema }),
  asyncHandler(controller.summary),
);

bankAccountsRouter.get(
  '/:id/payments',
  requirePermission(PERMISSIONS.PAYMENTS_VIEW),
  validate({ params: bankAccountPaymentsParamSchema, query: bankAccountPaymentsQuerySchema }),
  asyncHandler(controller.payments),
);

bankAccountsRouter.post(
  '/',
  requirePermission(PERMISSIONS.BUSINESS_MANAGE),
  validate({ body: createBankAccountSchema }),
  asyncHandler(controller.create),
);

bankAccountsRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.BUSINESS_MANAGE),
  validate({ params: idParamSchema, body: updateBankAccountSchema }),
  asyncHandler(controller.update),
);
