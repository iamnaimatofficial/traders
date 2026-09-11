import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from './button';
import { apiFile } from '@/lib/api';
import type { RequestOptions } from '@/lib/api';

/**
 * Downloads a generated file without handing the URL to the browser.
 *
 * Two separate things break a plain `<a href>` to a document endpoint, and a
 * download-manager extension causes both. IDM's "advanced browser integration"
 * is the one this shop runs.
 *
 *  1. It hooks the *navigation*. The click never reaches the network as the page
 *     intended; IDM re-requests the URL from its own process, where the session
 *     cookie does not exist, and the API refuses it.
 *
 *  2. It hooks the *response*, at the network layer, for anything carrying
 *     `Content-Disposition: attachment` — a `fetch()` from inside the page
 *     included. The page is answered with `204 Intercepted by the IDM Advanced
 *     Integration` and an empty body, which saved blindly becomes a 0-byte file.
 *
 * So fetching here is necessary but not sufficient. Callers must also ask the
 * server for an **inline** disposition — omitting `download=true`, or passing
 * `inline=true`, depending on the endpoint — so no `attachment` header exists
 * for the extension to claim. The filename is then set from the anchor rather
 * than from the header, which is why every call site passes `filename`.
 *
 * `apiFile` rejects an empty body, so an interception that still gets through
 * surfaces as a message here instead of a blank file on disk.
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
  /**
   * Query for the request. It must NOT ask for an attachment disposition: that
   * is the header a download manager intercepts.
   */
  query?: RequestOptions['query'];
  /** The name to save under. The response is inline, so it carries no name. */
  filename: string;
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  const save = async () => {
    setPending(true);
    setError(null);
    try {
      const file = await apiFile(path, query ? { query } : {});
      const objectUrl = URL.createObjectURL(file.blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        // Ours, not the header's: the response is inline and may carry no name.
        anchor.download = filename;
        anchor.rel = 'noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        // Released on the next tick: revoking synchronously can beat the click
        // and the download then starts against a dead URL.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The file could not be downloaded.');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Button
        variant={variant}
        size={size}
        className={className}
        loading={pending}
        title={error ?? undefined}
        aria-describedby={error ? errorId : undefined}
        onClick={() => void save()}
      >
        {children}
      </Button>
      {/* Announced rather than only drawn: the button often sits in a segmented
          group with no room for a message beside it, and a download that failed
          silently is the whole defect being fixed here. Clicking again retries
          the fetch — there is no second URL worth falling back to, because the
          plain link is what was intercepted in the first place. */}
      {error && (
        <span role="alert" id={errorId} className="sr-only">
          {error}
        </span>
      )}
    </>
  );
}
