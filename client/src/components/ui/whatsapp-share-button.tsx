import { useEffect, useRef, useState } from 'react';
import type { SVGProps } from 'react';
import { Button } from './button';
import { Callout } from './callout';
import type { CalloutTone } from './callout';
import { apiFile } from '@/lib/api';
import type { RequestOptions } from '@/lib/api';
import { canShareFile, downloadBlob, isMobileDevice, pdfFile, sharePdf, whatsAppTextUrl } from '@/lib/share-pdf';

/** The WhatsApp mark. lucide has no brand icons and the app takes no icon pack for one. */
export function WhatsAppIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  );
}

const DESKTOP =
  'WhatsApp has opened and the PDF has been downloaded. Attach the downloaded file in the chat (paperclip → Document).';

const NO_FILE_SHARING =
  'This browser cannot attach a file. WhatsApp was opened with a message only — download the PDF and attach it there.';

const FAILED = 'The PDF could not be shared. Download it and attach it in WhatsApp instead.';

const TRY_AGAIN = 'The PDF is ready. Press Share again to choose WhatsApp.';

/**
 * Shares a server-rendered PDF through the device's share sheet.
 *
 * Fetches the bytes in the page on click, exactly as `DownloadButton` does, so
 * the session cookie travels and nothing is uploaded anywhere.
 *
 * Browsers only let a share start shortly after a click, and some (Safari) are
 * stricter than the time a fetch takes. The fetched file is therefore kept, and
 * if the browser refuses, a second press shares it instantly with no wait.
 *
 * On a desktop, or any browser that cannot share files, it opens WhatsApp with a
 * text-only message and downloads the PDF to attach, and says so. It never
 * claims the PDF is attached, and never puts a `blob:` URL in the message.
 *
 * It reports its own outcome: this sits in page headers with no room for a
 * message beside it, and a button that does nothing visible reads as broken.
 */
export function WhatsAppShareButton({
  path,
  query,
  blob,
  filename,
  title,
  text,
  disabled,
}: {
  /** API path of the PDF, e.g. `/invoices/{id}/pdf`. Omit when `blob` is given. */
  path?: string;
  query?: RequestOptions['query'];
  /** Bytes already in hand, e.g. in a preview dialog. */
  blob?: Blob;
  /** Kept exactly, e.g. `invoice-INV-001.pdf`. */
  filename: string;
  title: string;
  /** Message that goes with the file. Must not promise an attachment on its own. */
  text: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: CalloutTone; text: string } | null>(null);
  const fetched = useRef<Blob | null>(null);

  // A message that never clears would still be there on the next visit's click.
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  const load = async (): Promise<Blob> => {
    if (blob) return blob;
    if (fetched.current) return fetched.current;
    if (!path) throw new Error('Nothing to share.');
    const bytes = (await apiFile(path, query ? { query } : {})).blob;
    fetched.current = bytes;
    return bytes;
  };

  const share = async () => {
    if (busy) return;
    setNotice(null);
    const direct = isMobileDevice() && canShareFile(pdfFile(new Blob([]), filename));

    // Opened before any await so it still counts as the click and is not blocked.
    // WhatsApp cannot take a file from a link, so desktops get the chat plus a
    // downloaded copy to attach; the message says so and never claims otherwise.
    if (!direct) {
      window.open(whatsAppTextUrl(`${text} (PDF: ${filename})`), '_blank', 'noopener,noreferrer');
      setBusy(true);
      try {
        downloadBlob(await load(), filename);
        setNotice({ tone: 'info', text: DESKTOP });
      } catch (caught) {
        const reason = caught instanceof Error ? `${caught.message} ` : '';
        setNotice({ tone: 'warning', text: `${reason}${NO_FILE_SHARING}` });
      } finally {
        setBusy(false);
      }
      return;
    }

    // The spinner covers only the fetch. The share sheet is the system's, and a
    // button spinning behind it with no message reads as hung.
    const fresh = !blob && !fetched.current;
    setBusy(true);
    let bytes: Blob;
    try {
      bytes = await load();
    } catch (caught) {
      setNotice({ tone: 'danger', text: caught instanceof Error ? caught.message : FAILED });
      return;
    } finally {
      setBusy(false);
    }

    const outcome = await sharePdf({ blob: bytes, filename, title, text });
    if (outcome === 'failed') {
      // Refused straight after a slow fetch: the file is kept for a second press.
      setNotice({ tone: 'warning', text: fresh ? TRY_AGAIN : FAILED });
    } else if (outcome === 'unsupported') {
      setNotice({ tone: 'warning', text: FAILED });
    }
    // 'cancelled' is the user closing the sheet: nothing to report.
  };

  return (
    <>
      <Button
        size="sm"
        disabled={disabled}
        loading={busy}
        onClick={() => void share()}
        className="bg-[#1a9e4f] text-white hover:bg-[#158541] active:bg-[#117038]"
      >
        <WhatsAppIcon className="h-4 w-4" />
        Share
      </Button>
      {notice && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm shadow-lg">
          <Callout tone={notice.tone} size="md" role="status">
            {notice.text}
          </Callout>
        </div>
      )}
    </>
  );
}
