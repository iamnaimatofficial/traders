import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../../modules/roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { createUserSchema, idParamSchema, listUsersQuerySchema, updateUserSchema } from './users.schema.js';
import * as controller from './users.controller.js';

export const usersRouter: Router = Router();

// User administration is Admin-only in full: Staff cannot read the roster either,
// because it exposes who holds elevated access.
usersRouter.use(authenticate, requirePermission(PERMISSIONS.USERS_MANAGE));

usersRouter.get('/', validate({ query: listUsersQuerySchema }), asyncHandler(controller.list));
usersRouter.get('/:id', validate({ params: idParamSchema }), asyncHandler(controller.detail));
usersRouter.post('/', validate({ body: createUserSchema }), asyncHandler(controller.create));
usersRouter.patch('/:id', validate({ params: idParamSchema, body: updateUserSchema }), asyncHandler(controller.update));
