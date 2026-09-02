import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authRateLimiter } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { changePasswordSchema, loginSchema, setupSchema } from './auth.schema.js';
import * as controller from './auth.controller.js';

export const authRouter: Router = Router();

/** Public — tells the sign-in screen whether to offer first-run setup. */
authRouter.get('/setup', asyncHandler(controller.getSetupStatus));

/** Public, but only succeeds while no user exists. Rate limited regardless. */
authRouter.post('/setup', authRateLimiter, validate({ body: setupSchema }), asyncHandler(controller.setup));

authRouter.post('/login', authRateLimiter, validate({ body: loginSchema }), asyncHandler(controller.login));

/** Unauthenticated logout still clears the cookie, so an expired session can be cleaned up. */
authRouter.post('/logout', asyncHandler(controller.logout));

authRouter.get('/me', authenticate, asyncHandler(controller.me));

authRouter.post(
  '/change-password',
  authenticate,
  validate({ body: changePasswordSchema }),
  asyncHandler(controller.changePassword),
);
