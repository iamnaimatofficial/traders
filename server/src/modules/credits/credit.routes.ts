import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorize } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { createAdjustmentSchema, listLedgerQuerySchema, listOutstandingQuerySchema } from './credit.schema.js';
import { customers, suppliers } from './credit.controller.js';

export const creditsRouter: Router = Router();

creditsRouter.use(authenticate);

// Reading balances and ledgers is open to any signed-in user: Staff need to see
// what a customer owes before taking a payment. Adjusting a balance by hand
// moves money without a document behind it, so it is administrator-only.
creditsRouter.get(
  '/customers',
  validate({ query: listOutstandingQuerySchema }),
  asyncHandler(customers.listOutstanding),
);
creditsRouter.get(
  '/customers/:id/ledger',
  validate({ params: idParamSchema, query: listLedgerQuerySchema }),
  asyncHandler(customers.ledger),
);
creditsRouter.post(
  '/customers/:id/adjustments',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: createAdjustmentSchema }),
  asyncHandler(customers.adjust),
);

creditsRouter.get(
  '/suppliers',
  validate({ query: listOutstandingQuerySchema }),
  asyncHandler(suppliers.listOutstanding),
);
creditsRouter.get(
  '/suppliers/:id/ledger',
  validate({ params: idParamSchema, query: listLedgerQuerySchema }),
  asyncHandler(suppliers.ledger),
);
creditsRouter.post(
  '/suppliers/:id/adjustments',
  authorize(UserRole.ADMIN),
  validate({ params: idParamSchema, body: createAdjustmentSchema }),
  asyncHandler(suppliers.adjust),
);
