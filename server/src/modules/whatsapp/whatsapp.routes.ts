import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { asyncHandler } from '../../utils/http.js';
import * as controller from './whatsapp.controller.js';

export const whatsappRouter: Router = Router();

whatsappRouter.use(authenticate);

// Reading the status is open to anyone who can send, because the buttons that send
// need to know whether they can. Linking and unlinking are the manager's alone.
whatsappRouter.get(
  '/status',
  requirePermission(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.WHATSAPP_SEND),
  controller.status,
);
whatsappRouter.post('/link', requirePermission(PERMISSIONS.WHATSAPP_MANAGE), asyncHandler(controller.link));
whatsappRouter.post('/disconnect', requirePermission(PERMISSIONS.WHATSAPP_MANAGE), asyncHandler(controller.disconnect));
