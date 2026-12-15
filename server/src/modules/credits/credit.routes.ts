import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  createAdjustmentSchema,
  ledgerExportQuerySchema,
  listLedgerQuerySchema,
  listOutstandingQuerySchema,
} from './credit.schema.js';
import { customers, suppliers } from './credit.controller.js';

export const creditsRouter: Router = Router();

creditsRouter.use(authenticate);

// Reading balances and ledgers is one capability; adjusting a balance by hand
// — moving money with no document behind it — is a different and much stronger
// one. A role may hold the first without the second.
creditsRouter.get(
  '/customers',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  validate({ query: listOutstandingQuerySchema }),
  asyncHandler(customers.listOutstanding),
);
creditsRouter.get(
  '/customers/:id/ledger',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  validate({ params: idParamSchema, query: listLedgerQuerySchema }),
  asyncHandler(customers.ledger),
);
creditsRouter.get(
  '/customers/:id/ledger/export',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  validate({ params: idParamSchema, query: ledgerExportQuerySchema }),
  asyncHandler(customers.exportStatement),
);
creditsRouter.post(
  '/customers/:id/adjustments',
  requirePermission(PERMISSIONS.CREDITS_ADJUST),
  validate({ params: idParamSchema, body: createAdjustmentSchema }),
  asyncHandler(customers.adjust),
);

creditsRouter.get(
  '/suppliers',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  validate({ query: listOutstandingQuerySchema }),
  asyncHandler(suppliers.listOutstanding),
);
// A supplier's statement lists every delivery with what it cost.
creditsRouter.get(
  '/suppliers/:id/ledger',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  requirePermission(PERMISSIONS.COSTS_VIEW),
  validate({ params: idParamSchema, query: listLedgerQuerySchema }),
  asyncHandler(suppliers.ledger),
);
creditsRouter.get(
  '/suppliers/:id/ledger/export',
  requirePermission(PERMISSIONS.CREDITS_VIEW),
  requirePermission(PERMISSIONS.COSTS_VIEW),
  validate({ params: idParamSchema, query: ledgerExportQuerySchema }),
  asyncHandler(suppliers.exportStatement),
);
creditsRouter.post(
  '/suppliers/:id/adjustments',
  requirePermission(PERMISSIONS.CREDITS_ADJUST),
  validate({ params: idParamSchema, body: createAdjustmentSchema }),
  asyncHandler(suppliers.adjust),
);
