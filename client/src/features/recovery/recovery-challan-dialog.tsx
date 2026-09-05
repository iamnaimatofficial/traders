import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import type { CalloutTone } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { fetchRecoveryChallanPdf, recoveryChallanPdfQueryKey } from './recovery.api';

/**
 * Print preview for a recovery challan.
 *
 * The server renders the PDF; this dialog fetches those bytes, shows them in a
 * frame, and prints *the frame* — so what comes out of the printer is the
 * sheet, never a screenshot of the web page. The same bytes back the Download
 * button, so saving costs no second request.
 *
 * A browser cannot say whether a printer is attached. What it can do is fail to
 * print, and that is treated as "no printer here": the sheet is downloaded
 * instead and the user is told so, so it can be printed from a machine that
 * has one.
 */

export interface RecoveryChallanDialogProps {
  open: boolean;
  onClose: () => void;
  areaId: string;
  areaName: string;
}

const PRINT_OPENED =
  'The print dialog has opened. If no printer is listed there, none is connected — download the challan and print it later.';

const PRINT_UNAVAILABLE =
  'Printing is not available here: no printer is connected or this browser cannot print the preview. The challan has been downloaded instead, so it can be printed from any device with a printer.';

export function RecoveryChallanDialog({ open, onClose, areaId, areaName }: RecoveryChallanDialogProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [notice, setNotice] = useState<{ tone: CalloutTone; text: string } | null>(null);

  const pdf = useQuery({
    queryKey: recoveryChallanPdfQueryKey(areaId),
    queryFn: ({ signal }) => fetchRecoveryChallanPdf(areaId, signal),
    enabled: open && areaId !== '',
    // Rendered afresh on every opening: the balances on the sheet come from the
    // ledger, which may have moved since the last print.
    staleTime: 0,
    gcTime: 0,
  });

  // The frame needs a URL for the bytes. Derived from the data rather than
  // stored, and revoked once those bytes are replaced or unmounted.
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

  const filename = pdf.data?.filename ?? `recovery-challan-${areaName}.pdf`;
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
      title={`Recovery challan — ${areaName}`}
      description="The sheet exactly as it will print, with a blank column for what is collected."
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption text-ink-muted">No printer connected? Download the PDF and print it later.</p>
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
      <div className="grid gap-3 p-4">
        {notice && (
          <Callout tone={notice.tone} size="md" role="status">
            {notice.text}
          </Callout>
        )}

        {pdf.isPending && <LoadingState label="Preparing the challan…" />}
        {pdf.isError && <ErrorState message={pdf.error.message} onRetry={() => void pdf.refetch()} />}

        {objectUrl && (
          <iframe
            ref={frameRef}
            title={`${areaName} challan preview`}
            src={objectUrl}
            className="h-[65vh] w-full rounded-md border border-line bg-surface-sunken"
          />
        )}
      </div>
    </Dialog>
  );
}
