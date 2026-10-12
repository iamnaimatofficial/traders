import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Button } from './button';
import type { CalloutTone } from './callout';
import { canShareFile, pdfFile, sharePdf, whatsAppTextUrl } from '@/lib/share-pdf';

export interface ShareNotice {
  tone: CalloutTone;
  text: string;
}

const NO_FILE_SHARING =
  'This browser cannot attach a file from here. WhatsApp has been opened with a message only — download the PDF and attach it there.';

const FAILED = 'The PDF could not be shared. You can still download it and attach it in WhatsApp.';

/**
 * Shares an already-generated PDF through the device's share sheet.
 *
 * Where the browser cannot share files (most desktops), it opens WhatsApp with a
 * text-only message and says so. It never claims the PDF is attached, and never
 * puts a `blob:` URL in the message.
 */
export function WhatsAppShareButton({
  blob,
  filename,
  title,
  text,
  disabled,
  onNotice,
}: {
  /** The PDF's bytes; the button stays disabled until they exist. */
  blob: Blob | undefined;
  filename: string;
  title: string;
  /** Message that goes with the file. Must not promise an attachment on its own. */
  text: string;
  disabled?: boolean;
  onNotice: (notice: ShareNotice | null) => void;
}) {
  const [sharing, setSharing] = useState(false);

  const share = async () => {
    if (!blob || sharing) return;
    onNotice(null);

    // Decided before any await so the fallback window still counts as a click.
    if (!canShareFile(pdfFile(blob, filename))) {
      window.open(whatsAppTextUrl(`${text} (PDF: ${filename})`), '_blank', 'noopener,noreferrer');
      onNotice({ tone: 'warning', text: NO_FILE_SHARING });
      return;
    }

    setSharing(true);
    try {
      const outcome = await sharePdf({ blob, filename, title, text });
      if (outcome === 'failed') onNotice({ tone: 'warning', text: FAILED });
      // 'cancelled' is the user closing the sheet: nothing to report.
    } finally {
      setSharing(false);
    }
  };

  return (
    <Button variant="secondary" size="sm" disabled={disabled || !blob} loading={sharing} onClick={() => void share()}>
      <MessageCircle aria-hidden className="h-4 w-4" />
      Share on WhatsApp
    </Button>
  );
}
