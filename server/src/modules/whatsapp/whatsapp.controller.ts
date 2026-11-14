import type { Request, Response } from 'express';
import { hasPermission } from '../../middleware/authenticate.js';
import { noContent, ok } from '../../utils/http.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { whatsapp } from './connection.js';
import type { previewQuerySchema, updateSettingsSchema } from './messages.schema.js';
import { getSettings, previewMessages, updateSettings } from './settings.js';

/**
 * The connection's state, for the settings page and for anything that wants to
 * know whether sending is possible.
 *
 * The QR code is withheld from anyone who may only *send*. It is a login for as
 * long as it is on screen — scanning it links an account to this shop — so it
 * goes to the people allowed to link one and nobody else.
 */
export function status(req: Request, res: Response): void {
  const current = whatsapp.getStatus();
  ok(res, hasPermission(req, PERMISSIONS.WHATSAPP_MANAGE) ? current : { ...current, qr: null });
}

export async function link(_req: Request, res: Response): Promise<void> {
  await whatsapp.startLinking();
  ok(res, whatsapp.getStatus());
}

export async function disconnect(_req: Request, res: Response): Promise<void> {
  await whatsapp.unlink();
  noContent(res);
}

export async function settings(_req: Request, res: Response): Promise<void> {
  ok(res, await getSettings());
}

export async function saveSettings(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof updateSettingsSchema }>(req);
  ok(res, await updateSettings(body, { name: req.user.name }));
}

export async function previewSettings(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof previewQuerySchema }>(req);
  ok(res, await previewMessages(query.language));
}
