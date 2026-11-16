import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { loadBusiness } from '../../documents/invoice-document.service.js';
import { PICTURE_MIMETYPE, pictureBrowser, PictureUnavailable } from './picture-browser.js';
import { fontCss } from './picture-fonts.js';
import { pictureHtml } from './picture-html.js';
import type { PictureBusiness, PictureSpec } from './picture.js';

/**
 * The WhatsApp pictures, as the rest of the app sees them.
 *
 * A thank-you or a reminder goes as a picture with its words as the caption, while the
 * shop has pictures switched on in Settings → WhatsApp. When no picture can be drawn —
 * no browser on the machine, anything failing on the way — the same message goes as
 * words alone, so a picture can delay a message by a second but never stop one.
 */

export { PICTURE_MIMETYPE, PictureUnavailable };

/** Turns a picture into image bytes, of the PICTURE_MIMETYPE kind. */
export type PictureDrawer = (picture: PictureSpec) => Promise<Buffer>;

/** The real one: the approved design, filled in and photographed by the installed browser. */
const drawWithBrowser: PictureDrawer = async (picture) =>
  pictureBrowser.draw(pictureHtml(picture, await fontCss(picture.language)));

// No test starts a browser: a test that wants pictures hands in a stand-in.
let drawer: PictureDrawer | null = env.isTest ? null : drawWithBrowser;

/** Replaces how pictures are drawn; null means none can be. Tests use it. */
export function setPictureDrawer(next: PictureDrawer | null): void {
  drawer = next;
}

/** A picture, or the reason there cannot be one, as a PictureUnavailable. */
export async function drawPicture(picture: PictureSpec): Promise<Buffer> {
  if (!drawer) throw new PictureUnavailable('Pictures cannot be drawn on this server.');
  return drawer(picture);
}

/** The last problem logged, so a missing browser is reported once and not with every message. */
let lastProblem: string | null = null;

/**
 * The picture for a message, or null to send its words alone.
 *
 * `build` gathers what the picture shows. It runs only when a picture can be drawn, so a
 * server that cannot draw one does no extra work for it.
 */
export async function pictureOrNull(build: () => Promise<PictureSpec>): Promise<Buffer | null> {
  if (!drawer) return null;
  try {
    const picture = await drawer(await build());
    lastProblem = null;
    return picture;
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    if (problem !== lastProblem) {
      lastProblem = problem;
      logger.warn({ err: error }, 'WhatsApp picture could not be drawn; sending the message as text');
    }
    return null;
  }
}

/** The shop as its pictures show it, with the logo set in Business settings (or the default one). */
export async function pictureBusiness(): Promise<PictureBusiness> {
  const business = await loadBusiness();
  return {
    name: business.name,
    currency: business.currency,
    timezone: business.timezone,
    logo: business.logo ? logoDataUrl(business.logo) : null,
  };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The logo as a data URL, its type read from its own first bytes. Null for anything that
 * is not a PNG, JPEG or WebP, which are the only kinds Business settings accepts: the
 * picture then prints the shop's name where the logo would be.
 */
export function logoDataUrl(bytes: Buffer): string | null {
  let type: string | null = null;
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) type = 'image/png';
  else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) type = 'image/jpeg';
  else if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') type = 'image/webp';
  return type ? `data:${type};base64,${bytes.toString('base64')}` : null;
}
