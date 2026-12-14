import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { createQueryClient } from '@/app/query-client';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { Toaster } from '@/components/ui/toaster';
import { clearToasts } from '@/lib/toast';
import { resetConnection } from '@/features/offline/connectivity';
import { configureOutbox, outboxSnapshot, queueSale } from '@/features/offline/outbox';
import { createMemorySnapshots, createMemoryStore } from '@/features/offline/outbox-store';
import { configureSnapshots, loadSnapshots } from '@/features/offline/snapshots';
import { activeProductOptionsQueryKey } from '@/features/stock/product-options';
import { activeBankAccountsQueryKey } from '@/features/bank-accounts/use-bank-accounts';
import { bankAccountActivityQueryKey } from '@/features/bank-accounts/bank-accounts.api';
import { activePaymentMethodsQueryKey } from '@/features/payment-methods/use-payment-methods';
import { businessQueryKey } from '@/features/business/business.api';
import { Route, Routes, useLocation } from 'react-router-dom';
import { activeCustomerOptionsQueryKey } from './customer-options';
import { InvoiceDetailPage } from './invoice-detail-page';
import { InvoiceFormPage } from './invoice-form-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  // The outbox is module state: start every test with an empty one.
  configureOutbox({ store: createMemoryStore() });
});

const staff = staffUser({ id: 'u1', name: 'Sara', email: 'sara@naimat.test' });

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const FLOUR_ID = '66666666-6666-4666-8666-666666666666';
const BAG = '77777777-7777-4777-8777-777777777777';
const CTN = '88888888-8888-4888-8888-888888888888';

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 100, pageCount: 1 } },
});

const customers = page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', creditLimit: '1000' }]);

const rice = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: '111',
  baseUnitId: BAG,
  unit: 'bag',
  // A carton of ten bags, with its own price and its own barcode.
  units: [{ id: 'pu1', unitId: CTN, unitName: 'ctn', conversion: '10', sellingPrice: '1200.00', wholesalePrice: null, barcode: '222' }],
  currentStock: '100',
  sellingPrice: '125.50',
  imagePath: null,
};

const flour = {
  id: FLOUR_ID,
  name: 'Wheat Flour 10kg',
  sku: 'FLOUR-10KG',
  barcode: null,
  baseUnitId: BAG,
  unit: 'bag',
  units: [],
  currentStock: '50',
  sellingPrice: '49.25',
  imagePath: null,
};

const products = page([rice, flour]);

// Active, but nothing on the shelf.
const sugar = {
  ...flour,
  id: '99999999-0000-4999-8999-999999999999',
  name: 'Brown Sugar 1kg',
  sku: 'SUGAR-1KG',
  currentStock: '0',
};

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
  itemDiscount: '0.00',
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

const posted = () => ({
  'POST /api/invoices': dataResponse({ invoice: createdInvoice, credit: credit.body, replayed: false }, 201),
});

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

/**
 * Picks the customer the way a person does now that the field is searchable:
 * click it, type part of what you remember, take the row that comes back.
 */
async function pickCustomer(term = 'ali') {
  await userEvent.click(screen.getByLabelText(/^customer$/i));
  await userEvent.type(screen.getByLabelText(/^customer$/i), term);
  await userEvent.click(await screen.findByRole('option', { name: /ali traders/i }));
}

const postedBody = () => stub?.calls.find((call) => call.key === 'POST /api/invoices')?.body as Record<string, unknown>;

describe('InvoiceFormPage', () => {
  it('pre-fills the price from the catalogue when a product is chosen', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await userEvent.selectOptions(await screen.findByLabelText(/line 1 product/i), RICE_ID);

    expect(screen.getByLabelText(/^price$/i)).toHaveValue('125.50');
    expect(screen.getByLabelText(/line 1 unit/i)).toHaveValue(BAG);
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
    expect(screen.getByLabelText(/total amount/i)).toHaveTextContent('475.00');
  });

  it('submits quantities and prices as strings, with an idempotency key', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '3');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => {
      expect(postedBody()).toMatchObject({
        customerId: CUSTOMER_ID,
        items: [{ productId: RICE_ID, quantity: '3', unitPrice: '125.50' }],
        discount: '0',
        paidAmount: '0',
        clientRequestId: requestId,
      });
    });
    // The base unit is the default, so no unit and no discount travel with the line.
    const [item] = postedBody().items as Record<string, unknown>[];
    expect(item).not.toHaveProperty('unitId');
    expect(item).not.toHaveProperty('discountType');
  });

  it('sends draft:true from Save as draft, and draft:false from Create invoice', async () => {
    // The two buttons post the same payload to the same endpoint; the flag is
    // the entire difference, so it is the one thing worth pinning here.
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '3');
    await userEvent.click(screen.getByRole('button', { name: /save as draft/i }));

    await waitFor(() => {
      expect(postedBody()).toMatchObject({
        draft: true,
        customerId: CUSTOMER_ID,
        items: [{ productId: RICE_ID, quantity: '3' }],
      });
    });
  });

  it('posts a real sale when Create invoice is used', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '3');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => expect(postedBody()).toMatchObject({ draft: false }));
  });

  it('validates a draft exactly as it validates a sale', async () => {
    // A draft that skipped validation would simply fail later, at the counter,
    // with the customer waiting — the worst possible moment to find out.
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    // No customer chosen, so the draft must not reach the network either.
    await userEvent.click(screen.getByRole('button', { name: /save as draft/i }));

    await waitFor(() => expect(screen.getByRole('button', { name: /save as draft/i })).toBeEnabled());
    expect(stub?.calls.filter((call) => call.key === 'POST /api/invoices')).toHaveLength(0);
  });

  it('never sends a total — the server calculates it', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => {
      const body = postedBody();
      expect(body).not.toHaveProperty('total');
      expect(body).not.toHaveProperty('subtotal');
      expect(body).not.toHaveProperty('creditAmount');
    });
  });

  it('switching the unit loads that unit’s price, shows stock in that unit and sends the unit', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.selectOptions(screen.getByLabelText(/line 1 unit/i), CTN);

    // The carton has its own configured price — not the bag price × 10.
    expect(screen.getByLabelText(/^price$/i)).toHaveValue('1200.00');
    // 100 bags on hand is 10 cartons.
    expect(screen.getByText('10 ctn available')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/line 1 total/i)).toHaveTextContent('2,400.00'));

    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));
    await waitFor(() => {
      expect(postedBody().items).toEqual([{ productId: RICE_ID, unitId: CTN, quantity: '2', unitPrice: '1200.00' }]);
    });
  });

  it('warns when the quantity in the chosen unit exceeds stock', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await fillLine(0, RICE_ID, '11');
    await userEvent.selectOptions(screen.getByLabelText(/line 1 unit/i), CTN);

    // 11 cartons is 110 bags against 100 on hand.
    expect(await screen.findByText(/only 10 ctn available/i)).toBeInTheDocument();
  });

  it('applies a line discount before the invoice discount and sends it with the line', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BASE, ...posted() });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.type(screen.getByLabelText(/line 1 discount$/i), '10');
    await userEvent.selectOptions(screen.getByLabelText(/line 1 discount type/i), 'PERCENT');

    // 2 × 125.50 = 251.00; 10% off is 25.10.
    await waitFor(() => expect(screen.getByLabelText(/line 1 subtotal/i)).toHaveTextContent('251.00'));
    expect(screen.getByLabelText(/line 1 total/i)).toHaveTextContent('225.90');
    expect(screen.getByLabelText(/product discounts/i)).toHaveTextContent('25.10');
    expect(screen.getByLabelText(/total amount/i)).toHaveTextContent('225.90');

    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));
    await waitFor(() => {
      expect(postedBody().items).toEqual([
        { productId: RICE_ID, quantity: '2', unitPrice: '125.50', discountType: 'PERCENT', discountValue: '10' },
      ]);
    });
  });

  it('steps the quantity with the − and + buttons', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await fillLine(0, FLOUR_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /increase line 1 quantity/i }));
    await userEvent.click(screen.getByRole('button', { name: /increase line 1 quantity/i }));
    await userEvent.click(screen.getByRole('button', { name: /decrease line 1 quantity/i }));

    expect(screen.getByLabelText(/^quantity$/i)).toHaveValue('3');
  });

  it('Ctrl+P opens the product picker and Enter adds the highlighted product', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.keyboard('{Control>}p{/Control}');

    const search = await screen.findByRole('combobox', { name: /search products/i });
    await userEvent.type(search, 'flour{Enter}');

    // Enter chooses the product and asks how many; a second Enter takes the
    // default of one. The picker stays open for the next product.
    await userEvent.keyboard('{Enter}');
    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(FLOUR_ID);
    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveValue('');

    // Rice sells in two units; ↓ moves to the carton without leaving the
    // quantity box, and the quantity and discount go in on the same pass.
    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');
    await screen.findByRole('listbox', { name: /units for basmati rice/i });

    // Scoped to the dialog: the sale behind it has quantity and discount
    // fields of its own on every line.
    const picker = within(screen.getByRole('dialog'));
    expect(picker.getByLabelText('Quantity')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}3');
    await userEvent.type(picker.getByLabelText('Discount'), '50');
    await userEvent.keyboard('{Enter}');

    expect(screen.getAllByLabelText(/line \d+ product/i)[1]).toHaveValue(RICE_ID);
    expect(screen.getAllByLabelText(/line \d+ unit/i)[1]).toHaveValue(CTN);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /search products/i })).not.toBeInTheDocument());

    // Asserted once the dialog is gone: the sale's own line fields carry the
    // same labels, and the quantity and discount typed in the picker are what
    // the line ends up holding.
    expect(screen.getAllByLabelText('Quantity')[1]).toHaveValue('3');
    expect(screen.getAllByLabelText(/line \d+ discount$/i)[1]).toHaveValue('50');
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
    await pickCustomer();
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
      'POST /api/invoices': errorResponse(422, 'VALIDATION_ERROR', 'Line 1: discount cannot be greater than the line subtotal.', {
        'items.0.discountValue': ['Discount cannot be greater than the line subtotal.'],
      }),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '1');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText('Discount cannot be greater than the line subtotal.')).toBeInTheDocument();
  });

  it('shows a stock conflict from the server as a form-level message', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': errorResponse(409, 'CONFLICT', 'Only 100 bag of Basmati Rice 5kg is available.'),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '50');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/only 100 bag of basmati rice 5kg is available/i)).toBeInTheDocument();
  });

  it('warns when a sale takes the customer past their credit limit, without blocking it', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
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

  describe('products that are out of stock', () => {
    const lineOptions = () => within(screen.getByLabelText(/line 1 product/i)).getAllByRole('option').map((option) => option.textContent);

    it('are not offered in the product dropdown, only the ones that can be sold', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': page([rice, flour, sugar]) });
      renderWithProviders(<InvoiceFormPage />, { user: staff });

      await screen.findByLabelText(/line 1 product/i);

      expect(lineOptions()).toEqual(['Select a product', 'Basmati Rice 5kg (RICE-5KG)', 'Wheat Flour 10kg (FLOUR-10KG)']);
    });

    it('are not offered in the quick picker either', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': page([rice, flour, sugar]) });
      renderWithProviders(<InvoiceFormPage />, { user: staff });
      await screen.findByLabelText(/line 1 product/i);
      await userEvent.keyboard('{Control>}p{/Control}');
      const search = await screen.findByRole('combobox', { name: /search products/i });

      // Scoped to the picker: the sale behind it has a dropdown of its own.
      const picker = within(screen.getByRole('dialog'));
      await userEvent.type(search, 'sugar');
      expect(picker.queryByRole('option', { name: /brown sugar/i })).not.toBeInTheDocument();

      await userEvent.clear(search);
      await userEvent.type(search, 'flour');
      expect(await picker.findByRole('option', { name: /wheat flour/i })).toBeInTheDocument();
    });

    it('include a product whose last unit was sold on this device and has not synced yet', async () => {
      configureOutbox({ store: createMemoryStore() });
      await queueSale({
        payload: { customerId: CUSTOMER_ID, items: [{ productId: FLOUR_ID, quantity: '50', unitPrice: '49.25' }], discount: '0', paidAmount: '0', notes: null, clientRequestId: 'last-of-flour' },
        summary: { customerName: 'Ali Traders', total: '2462.50', lines: 1 },
        user: { id: staff.id, name: staff.name },
      });
      stub = stubFetch({ ...BASE, 'GET /api/products': page([rice, flour]) });
      renderWithProviders(<InvoiceFormPage />, { user: staff });

      await screen.findByLabelText(/line 1 product/i);

      // All 50 are spoken for by the queued sale, so there is none to sell.
      expect(lineOptions()).toEqual(['Select a product', 'Basmati Rice 5kg (RICE-5KG)']);
    });

    it('stay listed while they are on the invoice, so a line never goes blank when someone sells the last one', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': page([rice, flour]) });
      const { queryClient } = renderWithProviders(<InvoiceFormPage />, { user: staff });
      await screen.findByLabelText(/line 1 product/i);
      await fillLine(0, FLOUR_ID, '2');

      // Another counter sells the last flour while this sale is being typed.
      queryClient.setQueryData(activeProductOptionsQueryKey, [rice, { ...flour, currentStock: '0' }]);

      await waitFor(() => expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(FLOUR_ID));
      expect(lineOptions()).toContain('Wheat Flour 10kg (FLOUR-10KG)');

      // Take it off the invoice and it is no longer offered.
      await userEvent.selectOptions(screen.getByLabelText(/line 1 product/i), '');
      await waitFor(() => expect(lineOptions()).toEqual(['Select a product', 'Basmati Rice 5kg (RICE-5KG)']));
    });

    it('leave the form blocked, saying so, when every active product is out of stock', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': page([{ ...rice, currentStock: '0' }, sugar]) });
      renderWithProviders(<InvoiceFormPage />, { user: staff });

      expect(await screen.findByText(/there are currently no products in stock/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /create invoice/i })).toBeDisabled();
    });
  });

  it('blocks the form when there are no active customers or products', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'GET /api/products': page([]) });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    expect(await screen.findByText(/no active customers and no active products/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create invoice/i })).toBeDisabled();
  });

  it('offers the shop’s payment methods as a dropdown, starting on the business default', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Bank', invoicePrefix: 'NT-' }),
      'GET /api/payment-methods': page([{ name: 'Bank' }, { name: 'Cash' }, { name: 'JazzCash' }]),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    const method = await screen.findByLabelText(/payment method/i);
    expect(method.tagName).toBe('SELECT');
    await waitFor(() => expect(method).toHaveValue('Bank'));
    expect(within(method).getAllByRole('option').map((option) => option.textContent)).toEqual(['Bank', 'Cash', 'JazzCash']);
  });

  it('starts on Cash when the business has no default, and sends the chosen method', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: '', invoicePrefix: 'NT-' }),
      'GET /api/payment-methods': page([{ name: 'Bank' }, { name: 'Cash' }]),
      ...posted(),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await waitFor(() => expect(screen.getByLabelText(/payment method/i)).toHaveValue('Cash'));
    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => expect(postedBody()).toMatchObject({ paymentMethod: 'Bank' }));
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

    await screen.findByLabelText(/^customer$/i);
    await pickCustomer();

    expect(await screen.findByText(/250\.75/)).toBeInTheDocument();
  });

  it('works out the change from cash received and records only the settled amount', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await fillLine(0, FLOUR_ID, '2');
    await userEvent.type(screen.getByLabelText(/cash received/i), '500');

    // 2 × 49.25 = 98.50 settled; 401.50 back.
    expect(await screen.findByText(/change due/i)).toHaveTextContent('401.50');

    // The settled amount is asserted through what the screen actually shows.
    // There is no "Paid now" input any more: the amount recorded is driven by
    // the tender controls, and the server refuses an overpayment, so nothing
    // above the total can be entered. Owing nothing is the proof it took 98.50
    // of the 500 offered rather than the whole note.
    expect(screen.getByText(/on credit/i).closest('div')).toHaveTextContent(/0.00/);
  });
});

const MEEZAN = '51111111-1111-4111-8111-111111111111';
const HABIB = '52222222-2222-4222-8222-222222222222';

const bankAccount = (id: string, bankName: string, accountNumber: string, isDefault: boolean) => ({
  id,
  bankName,
  accountTitle: 'Naimat Traders',
  accountNumber,
  iban: null,
  isDefault,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

const meezan = bankAccount(MEEZAN, 'Meezan Bank', '0123456789', true);
const habib = bankAccount(HABIB, 'Habib Bank', '9876543210', false);

const methodList = (rows: { name: string; isCash: boolean }[]): StubResponse =>
  page(rows.map((row) => ({ id: `m-${row.name}`, ...row, active: true, usageCount: 0 })));

describe('InvoiceFormPage — the slip after a sale', () => {
  /** Where the sale screen went, and what it carried there. */
  function Arrived() {
    const location = useLocation();
    return <output data-testid="arrived">{`${location.pathname} ${JSON.stringify(location.state)}`}</output>;
  }

  const thermal = (slipAfterSale: boolean) =>
    dataResponse({
      id: 'b1',
      name: 'Naimat Traders',
      currency: 'PKR',
      defaultPaymentMethod: 'Cash',
      invoicePrefix: 'NT-',
      slipPaper: 'MM80',
      slipAfterSale,
    });

  async function sell(slipAfterSale: boolean) {
    stubRandomUuid();
    stub = stubFetch({ ...BASE, 'GET /api/business': thermal(slipAfterSale), ...posted() });
    renderWithProviders(
      <Routes>
        <Route path="/" element={<InvoiceFormPage />} />
        <Route path="/sales-invoices/:id" element={<Arrived />} />
      </Routes>,
      { user: staff },
    );
    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));
    return (await screen.findByTestId('arrived')).textContent;
  }

  it('opens the posted sale with its slip ready to print, when the shop asked for that', async () => {
    expect(await sell(true)).toBe(`/sales-invoices/${createdInvoice.id} {"printSlip":true}`);
  });

  it('just shows the sale when the shop did not', async () => {
    expect(await sell(false)).toBe(`/sales-invoices/${createdInvoice.id} null`);
  });
});

describe('InvoiceFormPage — after the sale is saved', () => {
  it('opens the sale straight from the answer, without waiting on the lists it is leaving', async () => {
    stubRandomUuid();
    let sold = false;
    // From the moment the sale is posted, every list this form reads answers only
    // after a minute: a save that waited for them to refresh would get nowhere.
    const slowOnceSold = (response: StubResponse) => () => (sold ? { ...response, delay: 60_000 } : response);
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': slowOnceSold(customers),
      'GET /api/products': slowOnceSold(products),
      [`GET /api/invoices/customer-credit/${CUSTOMER_ID}`]: slowOnceSold(credit),
      'POST /api/invoices': () => {
        sold = true;
        return dataResponse({ invoice: createdInvoice, credit: credit.body, replayed: false }, 201);
      },
    });
    renderWithProviders(
      <Routes>
        <Route path="/" element={<InvoiceFormPage />} />
        <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
      </Routes>,
      // The app's own cache rather than the test one, which forgets everything at
      // once: whether the page has to ask again is decided by these settings.
      { user: staff, queryClient: createQueryClient() },
    );

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    // Drawn from the answer: `GET /api/invoices/:id` is not a declared route, so a
    // page that asked for the invoice again would show an error instead.
    expect(await screen.findByRole('heading', { name: createdInvoice.invoiceNumber })).toBeInTheDocument();
  });

  it('keeps the customer list for the next sale, and marks the product list out of date for its stock', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': dataResponse({ invoice: createdInvoice, credit: credit.body, replayed: false }, 201),
    });
    const queryClient = createQueryClient();
    renderWithProviders(
      <Routes>
        <Route path="/" element={<InvoiceFormPage />} />
        <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
      </Routes>,
      { user: staff, queryClient },
    );

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));
    await screen.findByRole('heading', { name: createdInvoice.invoiceNumber });

    // A sale changes no customer's name, phone, address or credit limit, so the next sale
    // picks from the list it has rather than downloading every customer again. It did
    // change stock, which the product list shows.
    expect(queryClient.getQueryState(activeCustomerOptionsQueryKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(activeProductOptionsQueryKey)?.isInvalidated).toBe(true);
  });
});

describe('InvoiceFormPage — choosing the bank account', () => {
  const BANKING = {
    ...BASE,
    'GET /api/payment-methods': methodList([
      { name: 'Cash', isCash: true },
      { name: 'Bank', isCash: false },
    ]),
    // Server order: the default first.
    'GET /api/bank-accounts': dataResponse([meezan, habib]),
    ...posted(),
  };

  const bankAccountField = () => screen.queryByLabelText(/^bank account$/i);

  /** A sale of two bags of rice for Ali Traders (251.00), method on Cash, nothing paid yet. */
  async function startSale() {
    const { queryClient } = renderWithProviders(<InvoiceFormPage />, { user: staff });
    await screen.findByLabelText(/line 1 product/i);
    await waitFor(() => expect(screen.getByLabelText(/payment method/i)).toHaveValue('Cash'));
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    return queryClient;
  }

  const payInFull = () => userEvent.click(screen.getByRole('button', { name: /pay in full/i }));

  it('sale form: the picker appears only when money is taken by a non-cash method', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    await startSale();

    // Money taken in cash goes in the drawer, not an account.
    await payInFull();
    expect(bankAccountField()).not.toBeInTheDocument();

    // Paid by Bank: the account is asked for, starting on the default.
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    const account = await screen.findByLabelText(/^bank account$/i);
    await waitFor(() => expect(account).toHaveValue(MEEZAN));
    expect(within(account).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Meezan Bank · 0123456789 (default)',
      'Habib Bank · 9876543210',
    ]);

    // Nothing taken, so there is no payment for an account to hold.
    await userEvent.clear(screen.getByLabelText(/cash received/i));
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await payInFull();
    expect(await screen.findByLabelText(/^bank account$/i)).toHaveValue(MEEZAN);

    // And back to Cash.
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Cash');
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());
  });

  it('sale form: sends the account chosen with a bank payment', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    await startSale();

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.selectOptions(screen.getByLabelText(/^bank account$/i), HABIB);
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() =>
      expect(postedBody()).toMatchObject({ paidAmount: '251.00', paymentMethod: 'Bank', bankAccountId: HABIB }),
    );
  });

  it('sale form: a sale made refreshes the bank accounts page’s totals', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    const queryClient = await startSale();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    // Left alone, the page would show the totals from before this sale for up to the cache's lifetime.
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: bankAccountActivityQueryKey })));
  });

  it('sale form: sends no account for a cash sale', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    await startSale();

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Cash');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => expect(postedBody()).toMatchObject({ paidAmount: '251.00', paymentMethod: 'Cash' }));
    expect(postedBody()).not.toHaveProperty('bankAccountId');
  });

  it('sale form: sends no account for a credit sale, whatever the method says', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    await startSale();

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.clear(screen.getByLabelText(/cash received/i));
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    await waitFor(() => expect(postedBody()).toMatchObject({ paidAmount: '0', paymentMethod: 'Bank' }));
    expect(postedBody()).not.toHaveProperty('bankAccountId');
  });

  it('sale form: drops the account when the method list arrives late and turns out to flag the method as cash', async () => {
    stubRandomUuid();
    // This shop counts "Bank" as cash. Until the method list lands the form only has its
    // fallback (Cash, Bank, Other), in which Bank is not cash: the picker appears and chooses
    // an account, and then the list arrives and says otherwise.
    stub = stubFetch({
      ...BANKING,
      'GET /api/payment-methods': methodList([
        { name: 'Cash', isCash: true },
        { name: 'Bank', isCash: true },
      ]),
    });
    const answerFetch = globalThis.fetch;
    let releaseMethods!: () => void;
    const methodsHeld = new Promise<void>((resolve) => {
      releaseMethods = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/payment-methods')) await methodsHeld;
      return answerFetch(input, init);
    });

    await startSale();
    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));

    releaseMethods();
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    // Hiding the picker is not enough: the account it chose must not travel with a cash payment.
    await waitFor(() => expect(postedBody()).toMatchObject({ paidAmount: '251.00', paymentMethod: 'Bank' }));
    expect(postedBody()).not.toHaveProperty('bankAccountId');
  });

  it('sale form: sends no account once the picker has gone because the last account was closed', async () => {
    stubRandomUuid();
    let rows: unknown[] = [meezan];
    stub = stubFetch({ ...BANKING, 'GET /api/bank-accounts': () => dataResponse(rows) });
    const queryClient = await startSale();

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));

    // Someone closes the shop's only account while the sale is open, and the list is read again.
    rows = [];
    await act(() => queryClient.invalidateQueries({ queryKey: activeBankAccountsQueryKey }));
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    // The field is no longer on screen, so a refusal of it could not be shown or fixed.
    await waitFor(() => expect(postedBody()).toMatchObject({ paidAmount: '251.00', paymentMethod: 'Bank' }));
    expect(postedBody()).not.toHaveProperty('bankAccountId');
  });

  it('sale form: a refusal of the account refreshes the list, so a closed account stops being offered', async () => {
    stubRandomUuid();
    let rows: unknown[] = [meezan, habib];
    stub = stubFetch({
      ...BANKING,
      'GET /api/bank-accounts': () => dataResponse(rows),
      // Meezan was closed by someone else after the list was read, so the server refuses it.
      'POST /api/invoices': () => {
        rows = [bankAccount(HABIB, 'Habib Bank', '9876543210', true)];
        return errorResponse(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
          bankAccountId: ['Choose an active bank account.'],
        });
      },
    });
    await startSale();
    const accountReads = () => stub?.calls.filter((call) => call.key === 'GET /api/bank-accounts').length;

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    expect(accountReads()).toBe(1);
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    // The list is read again, and the picker now offers only what is open — starting on it.
    await waitFor(() => expect(accountReads()).toBe(2));
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(HABIB));
    expect(screen.queryByRole('option', { name: /meezan/i })).not.toBeInTheDocument();
  });

  it('sale form: shows the server’s refusal of the account beside the picker', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BANKING,
      'POST /api/invoices': errorResponse(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
        bankAccountId: ['Choose an active bank account.'],
      }),
    });
    await startSale();

    await payInFull();
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText('Choose an active bank account.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^bank account$/i)).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('finding and adding people without leaving the sale', () => {
  it('searches customers by phone and address, not only by name', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': page([
        { id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', address: 'Iqbal Town', creditLimit: '1000' },
        { id: 'c2', name: 'Bilal General Store', phone: '03219876543', address: 'Cantt Bazaar', creditLimit: null },
      ]),
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.click(screen.getByLabelText(/^customer$/i));

    // By phone.
    await userEvent.type(screen.getByLabelText(/^customer$/i), '9876543');
    expect(screen.getAllByRole('option', { name: /bilal/i })).toHaveLength(1);
    expect(screen.queryByRole('option', { name: /ali traders/i })).not.toBeInTheDocument();

    // By address.
    await userEvent.clear(screen.getByLabelText(/^customer$/i));
    await userEvent.type(screen.getByLabelText(/^customer$/i), 'iqbal');
    expect(screen.getByRole('option', { name: /ali traders/i })).toBeInTheDocument();
  });

  it('creates a walk-in customer from the sale and selects them, without losing the lines already entered', async () => {
    // The whole point: a customer who is not on file yet used to mean
    // abandoning a half-entered invoice and starting again on another screen.
    const NEW_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    // A real UUID: the form's own schema requires one, exactly as the API does.
    const TYPE_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
    const created = { id: NEW_ID, name: 'Naimat Store', phone: null, address: null, typeId: TYPE_ID, creditLimit: null };
    stubRandomUuid();

    // The customer list answers like the real one: once the record exists, it
    // is in the list. A static stub would leave the picker unable to name the
    // customer it had just been given, which is the server's behaviour nowhere.
    let saved = false;
    stub = stubFetch({
      ...BASE,
      ...posted(),
      'GET /api/customers': () =>
        page(saved ? [{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', creditLimit: '1000' }, created] : [
          { id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', creditLimit: '1000' },
        ]),
      'GET /api/customer-types': page([{ id: TYPE_ID, name: 'Regular', active: true }]),
      'GET /api/recovery-areas': page([]),
      'POST /api/customers': () => {
        saved = true;
        return dataResponse(created, 201);
      },
      [`GET /api/invoices/customer-credit/${NEW_ID}`]: credit,
    });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    // A line is entered first, so the test proves it survives the detour.
    await fillLine(0, RICE_ID, '3');

    await userEvent.click(screen.getByLabelText(/^customer$/i));
    await userEvent.type(screen.getByLabelText(/^customer$/i), 'Naimat Store');
    await userEvent.click(screen.getByRole('option', { name: /add a new customer/i }));

    // The dialog opens with the name already filled in from the search.
    const nameField = await screen.findByLabelText(/customer name/i);
    expect(nameField).toHaveValue('Naimat Store');

    await userEvent.selectOptions(await screen.findByLabelText(/customer type/i), TYPE_ID);
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    // Selected on the sale, and the line is still there.
    await waitFor(() => expect(screen.getByLabelText(/^customer$/i)).toHaveValue('Naimat Store'));
    expect(screen.getByLabelText(/^quantity$/i)).toHaveValue('3');

    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));
    await waitFor(() => expect(postedBody()).toMatchObject({ customerId: NEW_ID }));
  });

  it('offers no order booker field to someone who cannot look users up', async () => {
    // Staff cannot list users, so a picker would only ever be empty and a
    // quick-add would be refused by the API.
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    expect(screen.queryByLabelText(/order booker/i)).not.toBeInTheDocument();
  });
});

describe('InvoiceFormPage without a connection', () => {
  afterEach(() => {
    resetConnection(true);
    clearToasts();
  });

  const setUp = () => {
    configureOutbox({ store: createMemoryStore() });
    renderWithProviders(
      <>
        <InvoiceFormPage />
        <Toaster />
      </>,
      { user: staff },
    );
  };

  it('saves the sale on the device when offline, says so, and clears the form for the next customer', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({ ...BASE });
    setUp();

    await screen.findByLabelText(/line 1 product/i);
    resetConnection(false);
    expect(await screen.findByText(/this sale will be saved on this device/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save as draft/i })).toBeDisabled();

    await pickCustomer();
    await fillLine(0, RICE_ID, '3');
    await userEvent.click(screen.getByRole('button', { name: /save sale offline/i }));

    expect(await screen.findByText(/sale saved on this device \(OFF-0001\)/i)).toBeInTheDocument();
    // Nothing was sent: it waits in the outbox under the form's own request id.
    expect(stub.calls.some((call) => call.key === 'POST /api/invoices')).toBe(false);
    const [saved] = outboxSnapshot();
    expect(saved).toMatchObject({
      clientRequestId: requestId,
      status: 'waiting',
      userId: staff.id,
      summary: { customerName: 'Ali Traders', total: '376.50', lines: 1 },
      payload: { customerId: CUSTOMER_ID, items: [{ productId: RICE_ID, quantity: '3', unitPrice: '125.50' }] },
    });
    expect(saved?.payload).toHaveProperty('date', expect.any(String));
    await waitFor(() => expect(screen.getByLabelText(/^customer$/i)).toHaveValue(''));
  });

  it('keeps the sale on the device when the request gets no answer', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    setUp();

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/sale saved on this device/i)).toBeInTheDocument();
    expect(outboxSnapshot()).toEqual([expect.objectContaining({ clientRequestId: requestId, status: 'waiting' })]);
    // The attempt went out first, with the same id the outbox will send again.
    expect(postedBody()).toMatchObject({ clientRequestId: requestId });
    // And the screen now knows the server is not answering.
    expect(await screen.findByText(/the server cannot be reached/i)).toBeInTheDocument();
  });

  it('shows a refusal from the server on the form, and does not save that sale offline', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/invoices': errorResponse(409, 'INSUFFICIENT_STOCK', 'Not enough stock for Basmati Rice 5kg.'),
    });
    setUp();

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /create invoice/i }));

    expect(await screen.findByText(/not enough stock for basmati rice/i)).toBeInTheDocument();
    expect(outboxSnapshot()).toEqual([]);
  });
});

describe('InvoiceFormPage from the copies kept on this device', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    resetConnection(true);
    clearToasts();
  });

  /** What a previous online visit would have left on the device. */
  async function savedCopies(queryClient: QueryClient, { withBanking = false } = {}) {
    const snapshots = createMemorySnapshots();
    configureSnapshots(snapshots);
    const savedAt = Date.parse('2026-10-29T08:30:00Z');
    await snapshots.save(`${staff.id}:customers`, { savedAt, data: (customers.body as { data: unknown[] }).data });
    await snapshots.save(`${staff.id}:products`, { savedAt, data: (products.body as { data: unknown[] }).data });
    await snapshots.save(`${staff.id}:business`, { savedAt, data: (business.body as { data: unknown }).data });
    if (withBanking) {
      await snapshots.save(`${staff.id}:paymentMethods`, {
        savedAt,
        data: [
          { name: 'Cash', isCash: true },
          { name: 'Bank', isCash: false },
        ],
      });
      await snapshots.save(`${staff.id}:bankAccounts`, { savedAt, data: [meezan, habib] });
    }
    await loadSnapshots(staff.id, queryClient, {
      customers: activeCustomerOptionsQueryKey,
      products: activeProductOptionsQueryKey,
      business: businessQueryKey,
      ...(withBanking
        ? { paymentMethods: activePaymentMethodsQueryKey, bankAccounts: activeBankAccountsQueryKey }
        : {}),
    });
  }

  it('opens with no network at all, from the saved customers and products', async () => {
    configureOutbox({ store: createMemoryStore() });
    stub = stubFetch({});
    const queryClient = createTestQueryClient();
    await savedCopies(queryClient);
    onlineManager.setOnline(false);
    resetConnection(false);

    renderWithProviders(<InvoiceFormPage />, { user: staff, queryClient });

    await userEvent.selectOptions(await screen.findByLabelText(/line 1 product/i), RICE_ID);
    expect(screen.getByLabelText(/^price$/i)).toHaveValue('125.50');
    expect(screen.getByText(/prices and stock are as of/i)).toBeInTheDocument();
    await pickCustomer();
    // Nothing was asked of the network.
    expect(stub.calls).toEqual([]);
  });

  it('sale form offline: the queued sale keeps bankAccountId', async () => {
    const requestId = stubRandomUuid();
    configureOutbox({ store: createMemoryStore() });
    stub = stubFetch({});
    const queryClient = createTestQueryClient();
    await savedCopies(queryClient, { withBanking: true });
    onlineManager.setOnline(false);
    resetConnection(false);

    renderWithProviders(<InvoiceFormPage />, { user: staff, queryClient });

    // The picker works from the copies on the device: nothing is asked of the network.
    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();
    await fillLine(0, RICE_ID, '2');
    await userEvent.click(screen.getByRole('button', { name: /pay in full/i }));
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.selectOptions(screen.getByLabelText(/^bank account$/i), HABIB);

    await userEvent.click(screen.getByRole('button', { name: /save sale offline/i }));

    await waitFor(() => expect(outboxSnapshot()).toHaveLength(1));
    expect(outboxSnapshot()[0]).toMatchObject({
      clientRequestId: requestId,
      status: 'waiting',
      payload: { paidAmount: '251.00', paymentMethod: 'Bank', bankAccountId: HABIB },
    });
    expect(stub.calls).toEqual([]);
  });

  it('says plainly when this device has nothing saved to sell from', async () => {
    configureSnapshots(createMemorySnapshots());
    stub = stubFetch({});
    onlineManager.setOnline(false);
    resetConnection(false);

    renderWithProviders(<InvoiceFormPage />, { user: staff });

    expect(await screen.findByText(/not available offline yet/i)).toBeInTheDocument();
  });

  it('counts down the stock hint by sales saved here and not yet sent', async () => {
    configureSnapshots(createMemorySnapshots());
    configureOutbox({ store: createMemoryStore() });
    await queueSale({
      payload: { customerId: CUSTOMER_ID, items: [{ productId: RICE_ID, unitId: CTN, quantity: '3', unitPrice: '1200.00' }], discount: '0', paidAmount: '0', notes: null, clientRequestId: 'q1' },
      summary: { customerName: 'Ali Traders', total: '3600', lines: 1 },
      user: { id: staff.id, name: staff.name },
    });
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await userEvent.selectOptions(await screen.findByLabelText(/line 1 product/i), RICE_ID);
    await userEvent.selectOptions(screen.getByLabelText(/line 1 unit/i), CTN);

    // 100 bags on the server, 30 of them sold here as 3 cartons: 7 cartons left.
    expect(await screen.findByText('7 ctn available')).toBeInTheDocument();
  });
});

/**
 * The scan box, for a counter with a barcode scanner: the scanner types a code and
 * presses Enter. Shown only when the shop turns it on in Settings, Invoicing.
 */
describe('InvoiceFormPage — barcode scanner', () => {
  const scannerSetting = (barcodeScanner: boolean) =>
    dataResponse({
      id: 'b1',
      name: 'Naimat Traders',
      currency: 'PKR',
      defaultPaymentMethod: 'Cash',
      invoicePrefix: 'NT-',
      barcodeScanner,
    });

  function renderSale({ scanner = true, catalogue = [rice, flour] as unknown[] } = {}) {
    stub = stubFetch({ ...BASE, 'GET /api/business': scannerSetting(scanner), 'GET /api/products': page(catalogue) });
    renderWithProviders(<InvoiceFormPage />, { user: staff });
  }

  const scanBox = () => screen.findByLabelText(/scan barcode or sku/i);

  async function scan(code: string) {
    await userEvent.type(await scanBox(), `${code}{Enter}`);
  }

  const lineQuantity = (index: number) => (screen.getAllByLabelText(/^quantity$/i)[index] as HTMLInputElement).value;

  it('shows no scan box until the shop turns the scanner on', async () => {
    renderSale({ scanner: false });

    await screen.findByLabelText(/line 1 product/i);
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/business')).toBe(true));
    expect(screen.queryByLabelText(/scan barcode or sku/i)).not.toBeInTheDocument();
  });

  it('has the cursor in the scan box when the sale opens, ready for the first item', async () => {
    renderSale();

    await waitFor(async () => expect(await scanBox()).toHaveFocus());
  });

  it('adds a scanned product as a line of one, and a second scan of it makes that line two', async () => {
    renderSale();

    await scan('111');
    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(RICE_ID);
    expect(screen.getByLabelText(/line 1 unit/i)).toHaveValue(BAG);
    expect(screen.getByLabelText(/^price$/i)).toHaveValue('125.50');
    expect(lineQuantity(0)).toBe('1');

    await scan('111');
    expect(screen.getAllByLabelText(/line \d+ product/i)).toHaveLength(1);
    expect(lineQuantity(0)).toBe('2');

    // Cleared and still focused, for the next item.
    expect(await scanBox()).toHaveValue('');
    expect(await scanBox()).toHaveFocus();
    // The scanner's Enter adds an item; it never submits the sale.
    expect(stub?.calls.some((call) => call.key === 'POST /api/invoices')).toBe(false);
  });

  it('adds the unit a unit barcode belongs to, at that unit’s price', async () => {
    renderSale();

    await scan('222');

    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(RICE_ID);
    expect(screen.getByLabelText(/line 1 unit/i)).toHaveValue(CTN);
    expect(screen.getByLabelText(/^price$/i)).toHaveValue('1200.00');
  });

  it('takes a typed SKU as well, for a label the scanner cannot read', async () => {
    renderSale();

    await scan('flour-10kg');

    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(FLOUR_ID);
  });

  it('says so when nothing matches, and adds nothing', async () => {
    renderSale();

    await scan('999');

    expect(await screen.findByText(/nothing matched “999”/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue('');
  });

  it('says a product is out of stock rather than that it does not exist', async () => {
    renderSale({ catalogue: [rice, flour, { ...sugar, barcode: '333' }] });

    await scan('333');

    expect(await screen.findByText(/brown sugar 1kg is out of stock/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue('');
  });

  it('moves the cursor back to the scan box once a customer is chosen', async () => {
    renderSale();

    await screen.findByLabelText(/line 1 product/i);
    await pickCustomer();

    await waitFor(async () => expect(await scanBox()).toHaveFocus());
  });
});
