import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { reportExportQuerySchema, reportKeyParamSchema, reportQuerySchema } from './report.schema.js';
import * as controller from './report.controller.js';

export const reportsRouter: Router = Router();

// One gate for the whole module: a report is a shaped view of the business's
// figures, and someone who may not read the numbers may not read them in a
// different arrangement either.
reportsRouter.use(authenticate, requirePermission(PERMISSIONS.REPORTS_VIEW));

reportsRouter.get('/', asyncHandler(controller.catalogue));

// The export path is declared before `/:report` so `report` cannot swallow it,
// and both routes validate the same query schema so the exported file is
// generated from exactly the filters the table used.
reportsRouter.get(
  '/:report/export',
  validate({ params: reportKeyParamSchema, query: reportExportQuerySchema }),
  asyncHandler(controller.exportReport),
);

reportsRouter.get(
  '/:report',
  validate({ params: reportKeyParamSchema, query: reportQuerySchema }),
  asyncHandler(controller.run),
);
