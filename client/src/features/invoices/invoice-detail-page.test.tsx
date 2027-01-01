import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { InvoiceDetailPage } from './invoice-detail-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

const INVOICE_ID = '99999999-9999-4999-8999-999999999999';

const invoice = {
  id: INVOICE_ID,
  invoiceNumber: 'NT-000001',
  date: '2026-09-02T10:00:00.000Z',
  customerId: '11111111-1111-4111-8111-111111111111',
  customerCode: 'C-000001',
  customerName: 'Ali Traders',
  customerPhone: '03001234567',
  customerAddress: '12 Market Road',
  customerTypeName: 'Regular',
  subtotal: '475.00',
  itemDiscount: '0.00',
  discount: '25.00',
  total: '450.00',
  paidAmount: '200.00',
  creditAmount: '250.00',
  status: 'POSTED' as const,
  itemCount: 2,
  notes: 'Delivered on Tuesday',
  items: [
    {
      id: 'i1',
      productId: '55555555-5555-4555-8555-555555555555',
      productName: 'Basmati Rice 5kg',
      sku: 'RICE-5KG',
      unit: 'bag',
      conversion: '1',
      quantity: '3',
      baseQuantity: '3',
      unitPrice: '125.50',
      lineSubtotal: '376.50',
      discountType: 'AMOUNT' as const,
      discountValue: '0',
      discount: '0',
      lineTotal: '376.50',
    },
    {
      id: 'i2',
      productId: '66666666-6666-4666-8666-666666666666',
      productName: 'Wheat Flour 10kg',
      sku: 'FLOUR-10KG',
      unit: 'bag',
      conversion: '1',
      quantity: '2',
      baseQuantity: '2',
      unitPrice: '49.25',
      lineSubtotal: '98.50',
      discountType: 'AMOUNT' as const,
      discountValue: '0',
      discount: '0',
      lineTotal: '98.50',
    },
  ],
  createdByName: 'Owner',
  createdAt: '2026-09-02T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};

const business = dataResponse({
  id: 'b1',
  name: 'Naimat Traders',
  currency: 'PKR',
  defaultPaymentMethod: 'Cash',
  invoicePrefix: 'NT-',
});

/** The page reads its id from the route, so it needs a real match. */
function renderDetail(user: typeof admin | typeof staff) {
  return renderWithProviders(
    <Routes>
      <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
    </Routes>,
    { user, route: `/sales-invoices/${INVOICE_ID}` },
  );
}

describe('InvoiceDetailPage', () => {
  it('shows what came back, and offers to return the rest', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse({
        ...invoice,
        items: invoice.items.map((item, index) => ({ ...item, returnedQuantity: index === 0 ? '1' : '0' })),
        returns: [{ id: 'r1', returnNumber: 'RN-000012', date: '2026-09-03T10:00:00.000Z', amount: '125.50', reasons: ['EXPIRED'] }],
      }),
    });
    renderDetail(admin);

    expect(await screen.findByText('Part returned')).toBeInTheDocument();
    expect(screen.getByText('RN-000012').closest('li')).toHaveTextContent(/Expired.*125\.50/);
    const row = screen.getByText('Basmati Rice 5kg').closest('tr') as HTMLElement;
    expect(within(row).getByText('1', { exact: false, selector: '.text-warning' })).toBeInTheDocument();
    expect(screen.getByText('Sale after returns')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Return items' })).toBeEnabled();
  });

  it('shows the items as they were recorded at sale time', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
    });
    renderDetail(admin);

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(within(row).getByText('RICE-5KG')).toBeInTheDocument();
    // Subtotal and total: the same figure when the line carries no discount.
    expect(within(row).getAllByText(/376\.50/)).toHaveLength(2);
    expect(within(row).getByText('bag')).toBeInTheDocument();
  });

  it('shows the customer code that the printed invoice carries', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
    });
    renderDetail(admin);

    // A customer ringing up quotes the code off the paper; it has to be
    // findable on the screen that answers them.
    const row = (await screen.findByText('Customer ID')).closest('div') as HTMLElement;
    expect(within(row).getByText('C-000001')).toBeInTheDocument();
  });

  it('shows the totals the server calculated, not a recomputation', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
    });
    renderDetail(admin);

    await screen.findByText('Totals');
    expect(screen.getByText(/475\.00/)).toBeInTheDocument();
    expect(screen.getByText(/450\.00/)).toBeInTheDocument();
    expect(screen.getByText(/250\.00/)).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: errorResponse(404, 'NOT_FOUND', 'That invoice was not found.'),
    });
    renderDetail(admin);

    expect(await screen.findByText('That invoice was not found.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('offers cancellation to an administrator', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
    });
    renderDetail(admin);

    expect(await screen.findByRole('button', { name: /cancel invoice/i })).toBeInTheDocument();
  });

  it('hides cancellation from Staff but lets Staff print and download', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(staff),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
    });
    renderDetail(staff);

    await screen.findByText('Items');
    expect(screen.queryByRole('button', { name: /cancel invoice/i })).not.toBeInTheDocument();
    // Staff raise the sales, so Staff may print them. Print opens the in-app
    // preview; Download saves the document for a till with no printer.
    expect(screen.getByRole('button', { name: /^print$/i })).toBeInTheDocument();
    // A button, not a link. A plain href to the API is what a download-manager
    // extension hooks: it answers the navigation itself and re-requests the URL
    // without the session cookie, so the download fails and the page never
    // learns of it. The bytes are fetched inside the page instead.
    expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download pdf/i })).not.toBeInTheDocument();
  });

it('fetches the PDF in the page rather than navigating to it', async () => {
    // The IDM regression. A download-manager extension intercepts a navigation
    // to an API URL, answers it with 204, and re-requests the file from its own
    // process — where the session cookie does not exist. Fetching the bytes here
    // keeps the request cookied, and what reaches the browser is a blob with no
    // remote URL left to intercept.
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:saved' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });

    stub = stubFetch({
      'GET /api/auth/me': dataResponse(staff),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
      [`GET /api/invoices/${INVOICE_ID}/pdf`]: dataResponse({
        filename: 'invoice-NT-000010.pdf',
        contentType: 'application/pdf',
        data: btoa('%PDF-1.7'),
      }),
    });
    renderDetail(staff);

    await screen.findByText('Items');
    await userEvent.click(screen.getByRole('button', { name: /download pdf/i }));

    await waitFor(() => {
      const asked = stub?.calls.find((call) => call.key === `GET /api/invoices/${INVOICE_ID}/pdf`);
      expect(asked).toBeDefined();
    });
  });

  it('opens the print preview, which asks the server for the document', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
      // The document arrives as base64 in a JSON envelope, not as a file: a
      // download manager claims anything typed application/pdf, print preview
      // included.
      [`GET /api/invoices/${INVOICE_ID}/pdf`]: dataResponse({
        filename: 'invoice-NT-000010.pdf',
        contentType: 'application/pdf',
        data: btoa('%PDF-1.7'),
      }),
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:preview' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    renderDetail(admin);

    await userEvent.click(await screen.findByRole('button', { name: /^print$/i }));

    expect(await screen.findByTitle('NT-000001 preview')).toHaveAttribute('src', 'blob:preview');
    expect(stub.calls.map((call) => call.key)).toContain(`GET /api/invoices/${INVOICE_ID}/pdf`);
  });

  describe('with a thermal printer set', () => {
    const document = (filename: string) => dataResponse({ filename, contentType: 'application/pdf', data: btoa('%PDF-1.7') });
    const routes = (slipAfterSale = false) => ({
      'GET /api/auth/me': dataResponse(staff),
      'GET /api/business': dataResponse({
        id: 'b1',
        name: 'Naimat Traders',
        currency: 'PKR',
        defaultPaymentMethod: 'Cash',
        invoicePrefix: 'NT-',
        slipPaper: 'MM80',
        slipAfterSale,
      }),
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
      [`GET /api/invoices/${INVOICE_ID}/slip`]: document('invoice-NT-000001-slip.pdf'),
      [`GET /api/invoices/${INVOICE_ID}/pdf`]: document('invoice-NT-000001.pdf'),
    });

    const stubFrames = () => {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:preview' });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    };

    it('prints the slip, or the A4 invoice as the other choice', async () => {
      stubFrames();
      stub = stubFetch(routes());
      renderDetail(staff);

      const printSlip = await screen.findByRole('button', { name: /^print slip$/i });
      // The slip and the A4 invoice, each by name, rather than one plain Print.
      expect(screen.getByRole('button', { name: /^print a4$/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^print$/i })).not.toBeInTheDocument();

      await userEvent.click(printSlip);
      expect(await screen.findByTitle('NT-000001 slip preview')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Print slip NT-000001' })).toBeInTheDocument();
      expect(stub.calls.map((call) => call.key)).toContain(`GET /api/invoices/${INVOICE_ID}/slip`);
      await userEvent.click(screen.getByRole('button', { name: /close dialog/i }));

      await userEvent.click(screen.getByRole('button', { name: /^print a4$/i }));
      expect(await screen.findByTitle('NT-000001 preview')).toBeInTheDocument();
      expect(stub.calls.map((call) => call.key)).toContain(`GET /api/invoices/${INVOICE_ID}/pdf`);
    });

    it('opens the slip by itself when the sale was just saved to print', async () => {
      stubFrames();
      stub = stubFetch(routes(true));
      renderWithProviders(
        <Routes>
          <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
        </Routes>,
        { user: staff, route: { pathname: `/sales-invoices/${INVOICE_ID}`, state: { printSlip: true } } },
      );

      expect(await screen.findByTitle('NT-000001 slip preview')).toBeInTheDocument();
    });

    it('opens nothing by itself on an ordinary visit', async () => {
      stub = stubFetch(routes(true));
      renderDetail(staff);

      await screen.findByText('Items');
      expect(screen.queryByTitle(/preview/)).not.toBeInTheDocument();
      expect(stub.calls.some((call) => call.key === `GET /api/invoices/${INVOICE_ID}/slip`)).toBe(false);
    });
  });

  it('sends the cancellation reason and refreshes the invoice', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
      [`POST /api/invoices/${INVOICE_ID}/cancel`]: dataResponse({ ...invoice, status: 'CANCELLED' }),
    });
    renderDetail(admin);

    await userEvent.click(await screen.findByRole('button', { name: /cancel invoice/i }));
    await userEvent.type(await screen.findByLabelText(/reason/i), 'Customer changed their mind');

    const confirm = screen.getAllByRole('button', { name: /cancel invoice/i }).at(-1) as HTMLElement;
    await userEvent.click(confirm);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === `POST /api/invoices/${INVOICE_ID}/cancel`);
      expect(post?.body).toEqual({ reason: 'Customer changed their mind' });
    });
  });

  it('explains a cancelled invoice rather than hiding it', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse({ ...invoice, status: 'CANCELLED' }),
    });
    renderDetail(admin);

    expect(await screen.findByText(/reversed by opposing records; nothing was deleted/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel invoice/i })).not.toBeInTheDocument();
    // Its items are still listed — the sale is history, not erased.
    expect(screen.getByText('Basmati Rice 5kg')).toBeInTheDocument();
  });

  it('saves a note, the only field an invoice allows to be edited', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice),
      [`PATCH /api/invoices/${INVOICE_ID}`]: dataResponse({ ...invoice, notes: 'Collected in person' }),
    });
    renderDetail(admin);

    const notes = await screen.findByLabelText(/^notes$/i);
    expect(screen.getByRole('button', { name: /save notes/i })).toBeDisabled();

    await userEvent.clear(notes);
    await userEvent.type(notes, 'Collected in person');
    await userEvent.click(screen.getByRole('button', { name: /save notes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/invoices/${INVOICE_ID}`);
      expect(patch?.body).toEqual({ notes: 'Collected in person' });
    });
  });

  it('locks the note on a cancelled invoice', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse({ ...invoice, status: 'CANCELLED' }),
    });
    renderDetail(admin);

    expect(await screen.findByLabelText(/^notes$/i)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /save notes/i })).not.toBeInTheDocument();
  });
});
