import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as controller from './cash-count.controller.js';
import { finalizeSchema, listCashCountsQuerySchema, saveDraftSchema } from './cash-count.schema.js';

/** Counting the drawer. One permission throughout: whoever counts sees what the app expects. */
export const cashCountsRouter: Router = Router();

cashCountsRouter.use(authenticate, requirePermission(PERMISSIONS.CASH_COUNT));

cashCountsRouter.get('/', validate({ query: listCashCountsQuerySchema }), asyncHandler(controller.list));
cashCountsRouter.get('/now', asyncHandler(controller.now));
// The browser makes the id, so saving again is the same count rather than a second one.
cashCountsRouter.put('/:id', validate({ params: idParamSchema, body: saveDraftSchema }), asyncHandler(controller.saveDraft));
cashCountsRouter.post(
  '/:id/finalize',
  validate({ params: idParamSchema, body: finalizeSchema }),
  asyncHandler(controller.finalize),
);
cashCountsRouter.delete('/:id', validate({ params: idParamSchema }), asyncHandler(controller.remove));
