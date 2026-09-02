import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { getDashboardSummary } from './dashboard.service.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);
dashboardRouter.get('/summary', asyncRoute(async (_req, res) => res.json({ data: await getDashboardSummary() })));
