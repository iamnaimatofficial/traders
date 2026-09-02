import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { reportExportQuerySchema, reportKeyParamSchema, reportQuerySchema } from './report.schema.js';
import * as controller from './report.controller.js';

export const reportsRouter: Router = Router();

// Readable by any signed-in user. Every report is a shaped view of a screen the
// user can already open — sales of invoices they can list, stock they can see,
// balances the credit screens show — so a role gate here would restrict the
// presentation without restricting the data.
reportsRouter.use(authenticate);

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
