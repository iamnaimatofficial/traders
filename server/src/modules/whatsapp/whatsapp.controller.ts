import type { Request, Response } from 'express';
import { hasPermission } from '../../middleware/authenticate.js';
import { noContent, ok, sendDocument } from '../../utils/http.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { validated } from '../../middleware/validate.js';
import { conflict, unauthenticated } from '../../utils/app-error.js';
import { whatsapp } from './connection.js';
import type {
  previewPictureParamsSchema,
  previewPictureQuerySchema,
  previewQuerySchema,
  updateSettingsSchema,
} from './messages.schema.js';
import { PICTURE_MIMETYPE, PictureUnavailable } from './pictures/pictures.js';
import { getSettings, previewMessages, previewPicture, updateSettings } from './settings.js';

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

/** Forgets the saved login and starts a new link: the way out of a connection that keeps failing. */
export async function relink(_req: Request, res: Response): Promise<void> {
  await whatsapp.relink();
  ok(res, whatsapp.getStatus());
}

/** Tries to reconnect now instead of waiting out the delay. */
export async function reconnect(_req: Request, res: Response): Promise<void> {
  await whatsapp.retryNow();
  ok(res, whatsapp.getStatus());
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

/**
 * One of the pictures, drawn for the example customer. When pictures cannot be drawn on
 * this server, the reason comes back as a 409 for the settings page to show, since the
 * messages then go as text and the shop should know why.
 */
export async function previewSettingsPicture(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof previewPictureParamsSchema; query: typeof previewPictureQuerySchema }>(req);
  let picture: Buffer;
  try {
    picture = await previewPicture(params.picture, query.language);
  } catch (error) {
    if (error instanceof PictureUnavailable) throw conflict(error.message);
    throw error;
  }
  sendDocument(res, picture, {
    filename: `whatsapp-${params.picture}-${query.language.toLowerCase()}.jpg`,
    contentType: PICTURE_MIMETYPE,
    inline: true,
    base64: query.encoding === 'base64',
  });
}
