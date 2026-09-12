import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { InvoiceFormPage } from './invoice-form-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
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

  it('a scanned unit barcode adds the product in that unit; scanning it again bumps the quantity', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    const scan = await screen.findByLabelText(/scan barcode or sku/i);
    await userEvent.type(scan, '222{Enter}');

    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(RICE_ID);
    expect(screen.getByLabelText(/line 1 unit/i)).toHaveValue(CTN);
    expect(screen.getByLabelText(/^price$/i)).toHaveValue('1200.00');

    await userEvent.type(scan, '222{Enter}');
    expect(screen.getByLabelText(/^quantity$/i)).toHaveValue('2');
    expect(screen.getAllByLabelText(/line \d+ product/i)).toHaveLength(1);

    // The same product in its base unit is a different line, not a bump.
    await userEvent.type(scan, '111{Enter}');
    expect(screen.getAllByLabelText(/line \d+ product/i)).toHaveLength(2);
    expect(screen.getAllByLabelText(/line \d+ unit/i)[1]).toHaveValue(BAG);
  });

  it('Ctrl+P opens the product picker and Enter adds the highlighted product', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<InvoiceFormPage />, { user: staff });

    await screen.findByLabelText(/line 1 product/i);
    await userEvent.keyboard('{Control>}p{/Control}');

    const search = await screen.findByRole('combobox', { name: /search products/i });
    await userEvent.type(search, 'flour{Enter}');

    // Flour has one unit, so Enter adds it straight away and the picker stays
    // open for the next product.
    expect(screen.getByLabelText(/line 1 product/i)).toHaveValue(FLOUR_ID);
    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveValue('');

    // Rice sells in two units, so Enter asks which; ↓ then Enter takes the carton.
    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');
    const units = await screen.findByRole('listbox', { name: /units for basmati rice/i });
    expect(units).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{Enter}');

    expect(screen.getAllByLabelText(/line \d+ product/i)[1]).toHaveValue(RICE_ID);
    expect(screen.getAllByLabelText(/line \d+ unit/i)[1]).toHaveValue(CTN);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /search products/i })).not.toBeInTheDocument());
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
