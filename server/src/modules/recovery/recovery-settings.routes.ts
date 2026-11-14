import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate, validated } from '../../middleware/validate.js';
import { asyncHandler, ok } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { getRecoverySettings, updateRecoverySettings } from './recovery-settings.js';
import { updateRecoverySettingsSchema } from './recovery-settings.schema.js';

/**
 * Its own router, not part of `/recovery`: that one demands `recovery.view` of
 * everything under it, and these rules are read by anyone signed in (the status badge
 * on a customer is worded from them) and changed only by whoever manages the business.
 */
export const recoverySettingsRouter: Router = Router();

recoverySettingsRouter.use(authenticate);

recoverySettingsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    ok(res, await getRecoverySettings());
  }),
);

recoverySettingsRouter.put(
  '/',
  requirePermission(PERMISSIONS.BUSINESS_MANAGE),
  validate({ body: updateRecoverySettingsSchema }),
  asyncHandler(async (req, res) => {
    if (!req.user) throw unauthenticated();
    const { body } = validated<{ body: typeof updateRecoverySettingsSchema }>(req);
    ok(res, await updateRecoverySettings(body, { name: req.user.name }));
  }),
);
