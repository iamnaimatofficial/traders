import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { chartsQuerySchema, insightQuerySchema } from './dashboard.schema.js';
import * as controller from './dashboard.controller.js';

export const dashboardRouter: Router = Router();

dashboardRouter.use(authenticate, requirePermission(PERMISSIONS.DASHBOARD_VIEW));

dashboardRouter.get('/summary', asyncHandler(controller.summary));
dashboardRouter.get('/charts', validate({ query: chartsQuerySchema }), asyncHandler(controller.charts));
dashboardRouter.get('/sales', validate({ query: insightQuerySchema }), asyncHandler(controller.sales));
dashboardRouter.get('/money', validate({ query: insightQuerySchema }), asyncHandler(controller.money));
dashboardRouter.get('/stock', validate({ query: insightQuerySchema }), asyncHandler(controller.stock));
dashboardRouter.get('/customers', validate({ query: insightQuerySchema }), asyncHandler(controller.customers));
