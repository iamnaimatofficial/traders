import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { listMessagesQuerySchema, sendMessageSchema } from './messages.schema.js';
import * as messages from './messages.controller.js';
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

// The outbox and its log. Sending is its own permission: a person may be trusted to
// message a customer without being trusted to link or unlink the shop's number.
const canSend = requirePermission(PERMISSIONS.WHATSAPP_SEND);
whatsappRouter.get('/messages/summary', canSend, asyncHandler(messages.summary));
whatsappRouter.get('/messages', canSend, validate({ query: listMessagesQuerySchema }), asyncHandler(messages.list));
whatsappRouter.post('/messages', canSend, validate({ body: sendMessageSchema }), asyncHandler(messages.send));
whatsappRouter.post('/messages/:id/retry', canSend, validate({ params: idParamSchema }), asyncHandler(messages.retry));
whatsappRouter.post('/messages/:id/cancel', canSend, validate({ params: idParamSchema }), asyncHandler(messages.cancel));
