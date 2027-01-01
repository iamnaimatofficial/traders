import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { QueryKey } from '@tanstack/react-query';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import type { CalloutTone } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, LoadingState } from '@/components/ui/states';
import type { FileResponse } from '@/lib/api';

export interface PdfPreviewDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** What the document is called in the messages: "payslip", "statement". */
  noun: string;
  queryKey: QueryKey;
  load: (signal?: AbortSignal) => Promise<FileResponse>;
  /** The name to save under if the server sends none. */
  fallbackFilename: string;
  description?: string;
  /** Beside the title, such as a choice of paper. */
  headerActions?: ReactNode;
  /** Above the preview. */
  banner?: ReactNode;
  /** In the footer, before Download. */
  actions?: ReactNode;
}

/**
 * Print preview for a server-rendered PDF.
 *
 * The server renders the document; this dialog fetches those bytes, shows them in a
 * frame, and prints *the frame* — so what comes out of the printer is the document,
 * never a screenshot of the page. The same bytes back the Download button, so saving
 * costs no second request.
 *
 * A browser cannot say whether a printer is attached. What it can do is fail to
 * print — no PDF viewer in the frame, a mobile browser that refuses — and that is
 * treated as "no printer here": the file is downloaded instead and the user is told.
 */
export function PdfPreviewDialog({
  open,
  onClose,
  title,
  noun,
  queryKey,
  load,
  fallbackFilename,
  description = 'The document exactly as it will print. Check it, then print or download.',
  headerActions,
  banner,
  actions,
}: PdfPreviewDialogProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [notice, setNotice] = useState<{ tone: CalloutTone; text: string } | null>(null);

  const pdf = useQuery({
    queryKey,
    queryFn: ({ signal }) => load(signal),
    enabled: open,
    // Rendered afresh on every opening: a payslip's status can change between prints.
    staleTime: 0,
    gcTime: 0,
  });

  const blob = pdf.data?.blob;
  const objectUrl = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => {
    if (!objectUrl) return undefined;
    return () => URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  const close = () => {
    setNotice(null);
    onClose();
  };

  const filename = pdf.data?.filename ?? fallbackFilename;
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
      setNotice({
        tone: 'info',
        text: `The print dialog has opened. If no printer is listed there, none is connected — download the ${noun} and print it later.`,
      });
    } catch {
      download();
      setNotice({
        tone: 'warning',
        text: `Printing is not available here: no printer is connected or this browser cannot print the preview. The ${noun} has been downloaded instead, so it can be printed from any device with a printer.`,
      });
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      description={description}
      headerActions={headerActions}
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption text-ink-muted">No printer connected? Download the PDF and print it later.</p>
          <div className="flex flex-wrap gap-2">
            {actions}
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
        {banner}
        {notice && (
          <Callout tone={notice.tone} size="md" role="status">
            {notice.text}
          </Callout>
        )}

        {pdf.isPending && <LoadingState label={`Preparing the ${noun}…`} />}
        {pdf.isError && <ErrorState message={pdf.error.message} onRetry={() => void pdf.refetch()} />}

        {objectUrl && (
          <iframe
            ref={frameRef}
            title={`${title} preview`}
            src={objectUrl}
            className="h-[65vh] w-full rounded-md border border-line bg-surface-sunken"
          />
        )}
      </div>
    </Dialog>
  );
}
