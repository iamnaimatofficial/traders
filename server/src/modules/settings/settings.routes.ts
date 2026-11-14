import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { asyncHandler } from '../../utils/http.js';
import * as controller from './settings.controller.js';

export const settingsRouter: Router = Router();

settingsRouter.use(authenticate);

// The same door as the Settings screen: anyone who manages at least one of its
// sections. What each caller is told is narrowed again, list by list, in the service.
settingsRouter.get(
  '/summary',
  requirePermission(
    PERMISSIONS.BUSINESS_MANAGE,
    PERMISSIONS.USERS_MANAGE,
    PERMISSIONS.ROLES_MANAGE,
    PERMISSIONS.REFERENCE_MANAGE,
  ),
  asyncHandler(controller.summary),
);
