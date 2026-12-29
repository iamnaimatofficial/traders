/**
 * The address of a picture, or null when it may not be shown. The POS gives a path for a picture it keeps itself, and
 * a full address for one kept elsewhere. Next.js stops the whole page at an address it was not told about.
 */
export function shownPicture(image, places) {
  if (!image) return null;
  if (image.startsWith('/')) return `${places.pos}${image}`;
  return places.pictures && image.startsWith(`${places.pictures}/`) ? image : null;
}
