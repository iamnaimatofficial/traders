import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { InvoiceFormPage } from './invoice-form-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const staff = { id: 'u1', name: 'Sara', email: 'sara@naimat.test', role: 'STAFF' as const };

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const FLOUR_ID = '66666666-6666-4666-8666-666666666666';

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 100, pageCount: 1 } },
});

const customers = page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', creditLimit: '1000' }]);

const products = page([
  { id: RICE_ID, name: 'Basmati Rice 5kg', sku: 'RICE-5KG', unit: 'bag', currentStock: '100', sellingPrice: '125.50' },
  { id: FLOUR_ID, name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG', unit: 'bag', currentStock: '50', sellingPrice: '49.25' },
]);

const business = dataResponse({
  id: 'b1',
  name: 'Naimat Traders',
  currency: 'PKR',
  defaultPaymentMethod: 'Cash',
  invoicePrefix: 'NT-',
});

const credit = dataResponse({
  creditLimit: '1000',
  currentBalance: '0',
  projectedBalance: '0',
  exceedsLimit: false,
});

const createdInvoice = {
  id: '99999999-9999-4999-8999-999999999999',
  invoiceNumber: 'NT-000001',
  date: '2026-09-02T10:00:00.000Z',
  customerId: CUSTOMER_ID,
  customerName: 'Ali Traders',
  customerPhone: '03001234567',
  customerAddress: null,
  customerTypeName: 'Regular',
  subtotal: '475.00',
  discount: '0.00',
  total: '475.00',
  paidAmount: '0.00',
  creditAmount: '475.00',
  status: 'POSTED',
  itemCount: 2,
  notes: null,
  items: [],
  createdByName: 'Sara',
  createdAt: '2026-09-02T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};

const BASE = {
  'GET /api/auth/me': dataResponse(staff),
  'GET /api/customers': customers,
  'GET /api/products': products,
  'GET /api/business': business,
  [`GET /api/invoices/customer-credit/${CUSTOMER_ID}`]: credit,
};

/** The form generates one idempotency key per visit via crypto.randomUUID. */
function stubRandomUuid(value = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(value as `${string}-${string}-${string}-${string}-${string}`);
  return value;
}

async function fillLine(index: number, productId: string, quantity: string) {
  const productSelects = screen.getAllByLabelText(/line \d+ product/i);
  await userEvent.selectOptions(productSelects[index] as HTMLElement, productId);
  const quantities = screen.getAllByLabelText(/^quantity$/i);
  await userEvent.clear(quantities[index] as HTMLElement);
  await userEvent.type(quantities[index] as HTMLElement, quantity);
}

describe('InvoiceFormPage', () => {
  it('pre-fills the price from the catalogue when a product is chosen', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await userEvent.selectOptions(await screen.findByLabelText(/line 1 product/i), RICE_ID);

    expect(screen.getByLabelText(/^price$/i)).toHaveValue('125.50');
  });

  it('shows live totals that match what the server will calculate', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await fillLine(0, RICE_ID, '3');

    await userEvent.click(screen.getByRole('button', { name: /add line/i }));
    await fillLine(1, FLOUR_ID, '2');

    // 3 × 125.50 = 376.50, 2 × 49.25 = 98.50 → 475.00
    await waitFor(() => expect(screen.getByLabelText(/line 1 total/i)).toHaveTextContent('376.50'));
    expect(screen.getByLabelText(/line 2 total/i)).toHaveTextContent('98.50');
  });

  it('submits quantities and prices as strings, with an idempotency key', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': dataResponse({ invoice: createdInvoice, credit: credit.body, replayed: false }, 201),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.selectOptions(screen.getByLabelText(/^customer$/i), CUSTOMER_ID);
    await fillLine(0, RICE_ID, '3');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/invoices');
      expect(post?.body).toMatchObject({
        customerId: CUSTOMER_ID,
        items: [{ productId: RICE_ID, quantity: '3', unitPrice: '125.50' }],
        discount: '0',
        paidAmount: '0',
        clientRequestId: requestId,
      });
    });
  });

  it('never sends a total — the server calculates it', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': dataResponse({ invoice: createdInvoice, credit: credit.body, replayed: false }, 201),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.selectOptions(screen.getByLabelText(/^customer$/i), CUSTOMER_ID);
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/invoices');
      expect(post?.body).not.toHaveProperty('total');
      expect(post?.body).not.toHaveProperty('subtotal');
      expect(post?.body).not.toHaveProperty('creditAmount');
    });
  });

  it('requires a customer and a product before calling the API', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/choose a customer/i)).toBeInTheDocument();
    expect(screen.getByText(/choose a product/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/invoices')).toBe(false);
  });

  it('rejects a malformed price in the browser', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.selectOptions(screen.getByLabelText(/^customer$/i), CUSTOMER_ID);
    await fillLine(0, RICE_ID, '1');

    const price = screen.getByLabelText(/^price$/i);
    await userEvent.clear(price);
    await userEvent.type(price, '10.005');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/at most 2 decimal places/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/invoices')).toBe(false);
  });

  it('maps a server rejection back onto the line that caused it', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': errorResponse(409, 'CONFLICT', 'Only 100 bag of Basmati Rice 5kg is available.'),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.selectOptions(screen.getByLabelText(/^customer$/i), CUSTOMER_ID);
    await fillLine(0, RICE_ID, '500');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/only 100 bag of basmati rice 5kg is available/i)).toBeInTheDocument();
  });

  it('warns when a sale takes the customer past their credit limit, without blocking it', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.selectOptions(screen.getByLabelText(/^customer$/i), CUSTOMER_ID);
    await fillLine(0, RICE_ID, '20');

    // 20 × 125.50 = 2,510 against a limit of 1,000.
    expect(await screen.findByText(/past their credit limit/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create invoice/i })).toBeEnabled();
  });

  it('lets a line be removed but keeps at least one', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    expect(screen.getByRole('button', { name: /remove line 1/i })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /add line/i }));
    expect(screen.getAllByLabelText(/line \d+ product/i)).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: /remove line 2/i }));
    expect(screen.getAllByLabelText(/line \d+ product/i)).toHaveLength(1);
  });

  it('blocks the form when there are no active customers or products', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'GET /api/products': page([]) });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    expect(await screen.findByText(/no active customers and no active products/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create invoice/i })).toBeDisabled();
  });

  it('defaults the payment method to the business setting', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await waitFor(() => expect(screen.getByLabelText(/payment method/i)).toHaveValue('Cash'));
  });

  it('shows what the customer already owes', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET /api/invoices/customer-credit/${CUSTOMER_ID}`]: dataResponse({
        creditLimit: '1000',
        currentBalance: '250.75',
        projectedBalance: '250.75',
        exceedsLimit: false,
      }),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await userEvent.selectOptions(await screen.findByLabelText(/^customer$/i), CUSTOMER_ID);

    expect(await screen.findByText(/250\.75/)).toBeInTheDocument();
  });
});
