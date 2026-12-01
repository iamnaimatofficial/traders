import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import {
  bulkReminderSchema,
  listMessagesQuerySchema,
  previewPictureParamsSchema,
  previewPictureQuerySchema,
  previewQuerySchema,
  sendDocumentSchema,
  sendMessageSchema,
  sendStatementSchema,
  updateSettingsSchema,
} from './messages.schema.js';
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
// The way out of a connection that keeps failing, and the shortcut past its wait.
whatsappRouter.post('/relink', requirePermission(PERMISSIONS.WHATSAPP_MANAGE), asyncHandler(controller.relink));
whatsappRouter.post('/reconnect', requirePermission(PERMISSIONS.WHATSAPP_MANAGE), asyncHandler(controller.reconnect));

// What WhatsApp does on its own. The manager's alone: switching on automatic sending
// changes what customers receive, so it is the same decision as linking the number.
whatsappRouter.get('/settings', requirePermission(PERMISSIONS.WHATSAPP_MANAGE), asyncHandler(controller.settings));
whatsappRouter.put(
  '/settings',
  requirePermission(PERMISSIONS.WHATSAPP_MANAGE),
  validate({ body: updateSettingsSchema }),
  asyncHandler(controller.saveSettings),
);
// Every message a customer can receive, filled in with an example customer.
whatsappRouter.get(
  '/settings/preview',
  requirePermission(PERMISSIONS.WHATSAPP_MANAGE),
  validate({ query: previewQuerySchema }),
  asyncHandler(controller.previewSettings),
);
// And the pictures that thank-yous and reminders go as, drawn the same way.
whatsappRouter.get(
  '/settings/pictures/:picture',
  requirePermission(PERMISSIONS.WHATSAPP_MANAGE),
  validate({ params: previewPictureParamsSchema, query: previewPictureQuerySchema }),
  asyncHandler(controller.previewSettingsPicture),
);

// The outbox and its log. Sending is its own permission: a person may be trusted to
// message a customer without being trusted to link or unlink the shop's number.
const canSend = requirePermission(PERMISSIONS.WHATSAPP_SEND);
whatsappRouter.get('/messages/summary', canSend, asyncHandler(messages.summary));
whatsappRouter.get('/messages', canSend, validate({ query: listMessagesQuerySchema }), asyncHandler(messages.list));
whatsappRouter.post('/messages', canSend, validate({ body: sendMessageSchema }), asyncHandler(messages.send));
whatsappRouter.post('/messages/:id/retry', canSend, validate({ params: idParamSchema }), asyncHandler(messages.retry));
whatsappRouter.post('/messages/:id/cancel', canSend, validate({ params: idParamSchema }), asyncHandler(messages.cancel));

// Documents and reminders. Sending one needs the right to send *and* the right to see
// what is being sent: a person who cannot open invoices must not be able to have them
// delivered to a number of their choosing.
const mayViewInvoices = requirePermission(PERMISSIONS.INVOICES_VIEW);
const mayViewCredits = requirePermission(PERMISSIONS.CREDITS_VIEW);
whatsappRouter.post(
  '/invoices/:id/send',
  canSend,
  mayViewInvoices,
  validate({ params: idParamSchema, body: sendDocumentSchema }),
  asyncHandler(messages.sendInvoice),
);
whatsappRouter.post(
  '/customers/:id/statement',
  canSend,
  mayViewCredits,
  validate({ params: idParamSchema, body: sendStatementSchema }),
  asyncHandler(messages.sendStatement),
);
whatsappRouter.post(
  '/customers/:id/reminder',
  canSend,
  mayViewCredits,
  validate({ params: idParamSchema, body: sendDocumentSchema }),
  asyncHandler(messages.sendReminder),
);
whatsappRouter.post(
  '/reminders/bulk',
  canSend,
  mayViewCredits,
  validate({ body: bulkReminderSchema }),
  asyncHandler(messages.sendBulk),
);
