import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import type { CalloutTone } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { fetchInvoicePdf, fetchInvoiceSlip, invoicePdfQueryKey, invoiceSlipQueryKey } from './invoices.api';

/**
 * Print preview for an invoice.
 *
 * The server renders the PDF; this dialog fetches those bytes, shows them in a
 * frame, and prints *the frame* — so what comes out of the printer is the
 * document, never a screenshot of the web page. The same bytes back the
 * Download button, so saving costs no second request.
 *
 * A browser cannot say whether a printer is attached. What it can do is fail
 * to print — no PDF viewer in the frame, a mobile browser that refuses to
 * print a plugin, a sandbox that blocks it — and that is treated as "no
 * printer here": the invoice is downloaded instead and the user is told so,
 * so it can be printed later from a machine that has one.
 */

export interface InvoicePrintDialogProps {
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  invoiceNumber: string;
  /** The A4 invoice, or the thermal printer's slip. */
  format?: 'a4' | 'slip';
}

const PRINT_OPENED =
  'The print dialog has opened. If no printer is listed there, none is connected — download the invoice and print it later.';

const PRINT_UNAVAILABLE =
  'Printing is not available here: no printer is connected or this browser cannot print the preview. The invoice has been downloaded instead, so it can be printed from any device with a printer.';

export function InvoicePrintDialog({ open, onClose, invoiceId, invoiceNumber, format = 'a4' }: InvoicePrintDialogProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [notice, setNotice] = useState<{ tone: CalloutTone; text: string } | null>(null);
  const slip = format === 'slip';

  const pdf = useQuery({
    queryKey: slip ? invoiceSlipQueryKey(invoiceId) : invoicePdfQueryKey(invoiceId),
    queryFn: ({ signal }) => (slip ? fetchInvoiceSlip(invoiceId, signal) : fetchInvoicePdf(invoiceId, signal)),
    enabled: open,
    // Rendered afresh on every opening: the balance box on the document
    // reflects the ledger, which may have moved since the last print.
    staleTime: 0,
    gcTime: 0,
  });

  // The frame needs a URL for the bytes. It is derived from the data rather
  // than stored, and revoked once those bytes are replaced or unmounted.
  const blob = pdf.data?.blob;
  const objectUrl = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => {
    if (!objectUrl) return undefined;
    return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  // Each opening starts without last time's message.
  const close = () => {
    setNotice(null);
    onClose();
  };

  const filename = pdf.data?.filename ?? `invoice-${invoiceNumber}${slip ? '-slip' : ''}.pdf`;
  const ready = objectUrl !== null && pdf.isSuccess;

  const download = () => {
    if (!objectUrl) return;
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const print = () => {
    const target = frameRef.current?.contentWindow;
    try {
      if (!target || typeof target.print !== 'function') throw new Error('Printing is not available.');
      target.focus();
      target.print();
      setNotice({ tone: 'info', text: PRINT_OPENED });
    } catch {
      download();
      setNotice({ tone: 'warning', text: PRINT_UNAVAILABLE });
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={slip ? `Print slip ${invoiceNumber}` : `Print ${invoiceNumber}`}
      description={
        slip
          ? 'The slip exactly as the thermal printer will print it. Check it, then print.'
          : 'The document exactly as it will print. Check it, then print or download.'
      }
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption text-ink-muted">
            {slip
              ? 'In the print window, choose the thermal printer and set margins to None.'
              : 'No printer connected? Download the PDF and print it later.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled={!ready} onClick={download}>
              <Download aria-hidden className="h-4 w-4" />
              Download PDF
            </Button>
            {objectUrl && (
              <ButtonLink href={objectUrl} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden className="h-4 w-4" />
                Open in new tab
              </ButtonLink>
            )}
            <Button size="sm" disabled={!ready} onClick={print}>
              <Printer aria-hidden className="h-4 w-4" />
              Print
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 p-4">
        {notice && (
          <Callout tone={notice.tone} size="md" role="status">
            {notice.text}
          </Callout>
        )}

        {pdf.isPending && <LoadingState label={slip ? 'Preparing the slip…' : 'Preparing the invoice…'} />}
        {pdf.isError && <ErrorState message={pdf.error.message} onRetry={() => void pdf.refetch()} />}

        {objectUrl && (
          <iframe
            ref={frameRef}
            title={`${invoiceNumber} ${slip ? 'slip ' : ''}preview`}
            src={objectUrl}
            className="h-[65vh] w-full rounded-md border border-line bg-surface-sunken"
          />
        )}
      </div>
    </Dialog>
  );
}
