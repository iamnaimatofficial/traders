/**
 * Where a stored picture is asked for.
 *
 * A picture on the media domain is asked for with CORS, so the service worker can read
 * it and keep it for offline use, and that request has an address of its own. A browser
 * saves a picture by its address, not by how it was asked for: one saved before the
 * bucket had its CORS rule was saved without the CORS header, for a year, and would go
 * on being refused at the plain address after the rule was added. The bucket ignores
 * the extra query and answers with the same picture.
 */

/** A picture kept on another site (the media domain), rather than one of the API's own files. */
export function isRemotePicture(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

/** The address a picture is asked for with CORS. The API's own files keep theirs. */
export function corsAddress(src: string): string {
  if (!isRemotePicture(src)) return src;
  return `${src}${src.includes('?') ? '&' : '?'}cors=1`;
}
