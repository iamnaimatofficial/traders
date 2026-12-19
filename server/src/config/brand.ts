import { env } from './env.js';

/**
 * The shop this installation belongs to, set with `APP_NAME` in `server/.env`.
 *
 * Signed-in screens and every printed document use the Business name from
 * Settings → Business. This stands in where that cannot be read: the name a new
 * install starts with, the device name WhatsApp shows in "Linked devices", and
 * the "creator" stamped on exported files.
 *
 * The web app reads its own copy, `VITE_APP_NAME` in `client/.env`, because the
 * two are built and deployed separately.
 */
export const APP_NAME: string = env.APP_NAME;
