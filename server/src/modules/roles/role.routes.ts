import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema, listQuerySchema } from '../../utils/query.js';
import { PERMISSIONS } from './permissions.js';
import { createRoleSchema, updateRoleSchema } from './role.schema.js';
import * as controller from './role.controller.js';

export const rolesRouter: Router = Router();

rolesRouter.use(authenticate);

/*
 * Reading the roster is gated with users.manage as well as roles.manage: the
 * user editor has to render a role picker, and someone who may assign a role
 * necessarily needs to see which roles exist. Changing a role stays with
 * roles.manage alone.
 */
rolesRouter.get(
  '/',
  requirePermission(PERMISSIONS.ROLES_MANAGE, PERMISSIONS.USERS_MANAGE),
  validate({ query: listQuerySchema }),
  asyncHandler(controller.list),
);

rolesRouter.get('/permissions', requirePermission(PERMISSIONS.ROLES_MANAGE), asyncHandler(controller.permissions));

rolesRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.ROLES_MANAGE, PERMISSIONS.USERS_MANAGE),
  validate({ params: idParamSchema }),
  asyncHandler(controller.detail),
);

rolesRouter.post(
  '/',
  requirePermission(PERMISSIONS.ROLES_MANAGE),
  validate({ body: createRoleSchema }),
  asyncHandler(controller.create),
);

rolesRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.ROLES_MANAGE),
  validate({ params: idParamSchema, body: updateRoleSchema }),
  asyncHandler(controller.update),
);
