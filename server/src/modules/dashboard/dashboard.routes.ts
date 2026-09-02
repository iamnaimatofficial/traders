import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { chartsQuerySchema } from './dashboard.schema.js';
import * as controller from './dashboard.controller.js';

export const dashboardRouter: Router = Router();

// Readable by any signed-in user. Every figure shown here is already reachable
// through a screen Staff can open — the invoice list, stock levels, the credit
// balances — so restricting the summary would hide nothing it does not already
// have access to.
dashboardRouter.use(authenticate);

dashboardRouter.get('/summary', asyncHandler(controller.summary));
dashboardRouter.get('/charts', validate({ query: chartsQuerySchema }), asyncHandler(controller.charts));
