import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { InvoicePrintDialog } from './invoice-print-dialog';

const INVOICE_ID = '99999999-9999-4999-8999-999999999999';
const PDF_ROUTE = `GET /api/invoices/${INVOICE_ID}/pdf`;

// A base64 envelope, not the file itself. The API is asked for the document as
// JSON so that a download-manager extension has no file content type to claim;
// `apiFile` rebuilds the blob from this. See `lib/api.ts`.
const pdfRoute = {
  [PDF_ROUTE]: dataResponse({
    filename: 'invoice-NT-000001.pdf',
    contentType: 'application/pdf',
    data: btoa('%PDF-1.7 test'),
  }),
};

let stub: FetchStub | undefined;

beforeEach(() => {
  // jsdom has no object URLs. The dialog only needs a string it can hand to
  // the frame and later revoke.
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:preview' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
});

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

function renderDialog() {
  return renderWithProviders(
    <InvoicePrintDialog open onClose={() => undefined} invoiceId={INVOICE_ID} invoiceNumber="NT-000001" />,
    { withSession: false },
  );
}

describe('InvoicePrintDialog', () => {
  it('asks the server for the document and previews it', async () => {
    stub = stubFetch(pdfRoute);
    renderDialog();

    expect(await screen.findByTitle('NT-000001 preview')).toHaveAttribute('src', 'blob:preview');
    expect(stub.calls.map((call) => call.key)).toContain(PDF_ROUTE);
  });

  it('prints the previewed document, not the web page', async () => {
    stub = stubFetch(pdfRoute);
    renderDialog();

    const frame = (await screen.findByTitle('NT-000001 preview')) as HTMLIFrameElement;
    const target = frame.contentWindow as Window;
    const print = vi.fn();
    Object.defineProperty(target, 'print', { configurable: true, writable: true, value: print });

    await userEvent.click(screen.getByRole('button', { name: /^print$/i }));

    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(/print dialog has opened/i);
  });

  it('downloads the invoice and says so when printing is not available', async () => {
    stub = stubFetch(pdfRoute);
    // A frame with no window is what a browser without a PDF viewer gives back.
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(null);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderDialog();

    await screen.findByTitle('NT-000001 preview');
    await userEvent.click(screen.getByRole('button', { name: /^print$/i }));

    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent(/downloaded instead/i);
  });

  it('downloads under the filename the server suggested', async () => {
    stub = stubFetch(pdfRoute);
    let downloadedAs: string | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
      downloadedAs = this.download;
    });
    renderDialog();

    await screen.findByTitle('NT-000001 preview');
    await userEvent.click(screen.getByRole('button', { name: /download pdf/i }));

    expect(downloadedAs).toBe('invoice-NT-000001.pdf');
  });

  it('surfaces a failure to render with a retry', async () => {
    stub = stubFetch({ [PDF_ROUTE]: errorResponse(500, 'RENDER_FAILED', 'The invoice could not be rendered.') });
    renderDialog();

    expect(await screen.findByText('The invoice could not be rendered.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^print$/i })).toBeDisabled();
  });
});
