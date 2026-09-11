import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './button';
import { apiFile, apiUrl } from '@/lib/api';
import type { RequestOptions } from '@/lib/api';

/**
 * Downloads a generated file without handing the URL to the browser.
 *
 * A plain `<a href>` to an API endpoint is the obvious way to offer a download
 * and it is the one that breaks. A download manager extension — IDM is the one
 * this shop runs — hooks the navigation, answers it with
 * `204 Intercepted by the IDM Advanced Integration`, and re-requests the URL
 * from its own process. That request carries none of the browser's cookies, so
 * the API sees an anonymous caller and refuses; the user is left with a failed
 * download and no explanation, because as far as the page is concerned nothing
 * went wrong.
 *
 * Fetching the bytes here instead keeps the request inside the page, where the
 * session cookie travels with it. What reaches the browser's download machinery
 * is a `blob:` URL holding bytes that have already arrived — there is no remote
 * URL left for an extension to take over. This is the same path the print
 * dialogs already use; it is only the plain links that were exposed.
 *
 * The direct URL remains as a genuine fallback. If the fetch itself fails —
 * blocked by an extension, offline, a proxy in the way — the button offers the
 * original link rather than leaving the user with a dead control.
 */
export function DownloadButton({
  path,
  query,
  filename,
  children,
  variant = 'secondary',
  size = 'sm',
  className,
}: {
  /** API path, e.g. `/invoices/{id}/pdf`. */
  path: string;
  query?: RequestOptions['query'];
  /** Used when the server sends no `Content-Disposition` filename. */
  filename: string;
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setPending(true);
    setFailed(false);
    try {
      const file = await apiFile(path, query ? { query } : {});
      const objectUrl = URL.createObjectURL(file.blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = file.filename ?? filename;
        anchor.rel = 'noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        // Released on the next tick: revoking synchronously can beat the click
        // in some browsers and the download starts against a dead URL.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      }
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  // Once the in-page fetch has failed there is nothing to retry differently, so
  // the control becomes the plain link it was replacing. It may well be
  // intercepted — but an intercepted download the user can see is better than a
  // button that quietly does nothing.
  if (failed) {
    return (
      <Button
        variant={variant}
        size={size}
        className={className}
        onClick={() => {
          window.location.href = apiUrl(path, query);
        }}
      >
        {children}
      </Button>
    );
  }

  return (
    <Button variant={variant} size={size} className={className} loading={pending} onClick={() => void save()}>
      {children}
    </Button>
  );
}
