import { useState } from 'react';
import type { ImgHTMLAttributes } from 'react';

/** A picture kept on another site (the media domain), rather than one of the API's own files. */
function isRemotePicture(src: string): boolean {
  return typeof src === 'string' && /^https?:\/\//i.test(src);
}

/**
 * An `<img>` for a stored picture or logo.
 *
 * A picture on the media domain is asked for with CORS (`crossorigin`), because only
 * a CORS request can be read by the service worker and kept for offline use; a plain
 * one comes back opaque and cannot be. But a bucket that has not been given its CORS
 * rule refuses such a request — and then every picture in the shop would go blank. So
 * a refused request is tried once more the plain way: the picture shows, it is just not
 * kept offline. Only if that fails too is `onError` called, as for any broken picture.
 *
 * The API's own `/uploads/…` files are same-origin and are left exactly as they were.
 */
export function PictureImg({ src, onError, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  // The address that was refused with CORS, so a new address starts with CORS again.
  const [plain, setPlain] = useState<string | null>(null);
  const withCors = isRemotePicture(src) && plain !== src;

  return (
    <img
      // A fresh element when the mode changes: the browser does not reliably reload
      // a picture whose `crossorigin` attribute is changed in place.
      key={withCors ? 'cors' : 'plain'}
      {...rest}
      src={src}
      crossOrigin={withCors ? 'anonymous' : undefined}
      onError={(event) => {
        if (withCors) setPlain(src);
        else onError?.(event);
      }}
    />
  );
}
