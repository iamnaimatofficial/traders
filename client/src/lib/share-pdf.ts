/**
 * Sharing a generated PDF through the device's own share sheet.
 *
 * The Web Share API hands the actual file to whichever app the user picks, so
 * nothing is uploaded and no WhatsApp account or API is involved. Whether
 * WhatsApp is offered is the device's decision, not ours.
 *
 * Support has to be decided *synchronously*, before anything is awaited: a
 * fallback that opens a new window after an `await` is no longer inside the
 * click and is blocked as a pop-up.
 */

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'failed';

export interface SharePdfInput {
  blob: Blob;
  /** Kept exactly, e.g. `Invoice-INV-001.pdf`. */
  filename: string;
  title: string;
  text: string;
}

/** The PDF as a `File`, whatever type the server labelled the bytes with. */
export function pdfFile(blob: Blob, filename: string): File {
  return new File([blob], filename, { type: 'application/pdf' });
}

/**
 * Phones and tablets, where the share sheet lists chat apps.
 *
 * Desktop browsers may report file sharing too, but hand off to an operating-
 * system panel that rarely lists WhatsApp and can leave the promise pending
 * with nothing on screen. Desktops take the download-and-attach route instead.
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const hinted = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  if (typeof hinted === 'boolean') return hinted;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** Saves the bytes under `filename`, as the app's other downloads do. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** True when this browser can share `file` as a file, not merely as text. */
export function canShareFile(file: File): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Opens the native share sheet with the PDF attached.
 *
 * Call straight from a click handler. A dismissed sheet is `cancelled`, which is
 * the user's choice rather than an error and should not be reported as one.
 */
export async function sharePdf({ blob, filename, title, text }: SharePdfInput): Promise<ShareOutcome> {
  const file = pdfFile(blob, filename);
  if (!canShareFile(file)) return 'unsupported';

  try {
    await navigator.share({ files: [file], title, text });
    return 'shared';
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError') return 'cancelled';
    return 'failed';
  }
}

/**
 * A WhatsApp chooser link carrying only text.
 *
 * Deliberately no number and no file: WhatsApp cannot attach a file from a link,
 * and a `blob:` URL means nothing to anyone but this tab. The caller's text must
 * not claim an attachment.
 */
export function whatsAppTextUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
