import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { ReturnFormPage } from './return-form-page';
import type { ReturnableBill, SalesReturn } from './returns.api';

const admin = administrator();
const ALI = '11111111-1111-4111-8111-111111111111';
const WALK_IN = '22222222-2222-4222-8222-222222222222';
const BILL = '33333333-3333-4333-8333-333333333333';
const PKT = 'pkt-id';
const CTN = 'ctn-id';
const MILK = 'milk-id';
const TEA = 'tea-id';

const milk = {
  id: MILK, name: 'Milk Pack', sku: 'MILK', barcode: '111', baseUnitId: PKT, unit: 'pkt',
  units: [{ id: 'u1', unitId: CTN, unitName: 'ctn', conversion: '12', sellingPrice: '3480.00', wholesalePrice: null, barcode: '222' }],
  currentStock: '0', sellingPrice: '300.00', purchasePrice: '262.00', imagePath: null,
};
const tea = {
  id: TEA, name: 'Tapal Tea', sku: 'TEA', barcode: '333', baseUnitId: PKT, unit: 'pkt', units: [],
  currentStock: '10', sellingPrice: '130.00', purchasePrice: '100.00', imagePath: null,
};
const bought = {
  balance: '5000.00', cashInHand: '2000.00',
  products: [{ productId: MILK, bought: '24', returned: '0', invoiceNumber: 'NT-2', date: '2026-12-24T10:00:00Z', prices: { [PKT]: '250.00', [CTN]: '3000.00' }, cost: '200' }],
};
const bill: ReturnableBill = {
  id: BILL, invoiceNumber: 'NT-2', date: '2026-12-24T10:00:00Z', customerId: ALI, customerName: 'Ali Traders',
  items: [
    { invoiceItemId: 'i1', productId: MILK, productName: 'Milk Pack', sku: 'MILK', unitName: 'ctn', conversion: '12', sold: '24', left: '24', leftAmount: '5999.99',
      units: [{ unitId: PKT, name: 'pkt', conversion: '1', price: '250.00' }, { unitId: CTN, name: 'ctn', conversion: '12', price: '3000.00' }], cost: '200' },
  ],
};
const note: SalesReturn = {
  id: 'r1', returnNumber: 'RN-000012', date: '2026-12-31T10:00:00Z', status: 'POSTED', customerId: ALI, customerCode: 'C-1', customerName: 'Ali Traders',
  customerPhone: null, total: '3000.00', cashPaid: '1000.00', offBalance: '2000.00', previousBalance: '5000.00', newBalance: '3000.00', notes: null, cancelReason: null,
  createdByName: 'Owner', items: [],
};

let stub: FetchStub | undefined;
afterEach(() => stub?.restore());

async function open(extra: RouteMap = {}, route = '/sales-returns/new') {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:note', revokeObjectURL: () => undefined }));
  const customers = [
    { id: ALI, name: 'Ali Traders', phone: '0300', address: null, creditLimit: null },
    { id: WALK_IN, name: 'Walk-in customer', phone: null, address: null, creditLimit: null },
  ];
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(admin),
    'GET /api/business': dataResponse({ currency: 'PKR', slipPaper: 'MM80' }),
    'GET /api/customers': { body: { data: customers, meta: { total: 2, page: 1, pageSize: 2000, pageCount: 1 } } },
    'GET /api/products': { body: { data: [tea, milk], meta: { total: 2, page: 1, pageSize: 2000, pageCount: 1 } } },
    [`GET /api/sales-returns/customers/${ALI}/bought`]: dataResponse(bought),
    [`GET /api/sales-returns/customers/${WALK_IN}/bought`]: dataResponse({ ...bought, balance: '0' }),
    [`GET /api/sales-returns/bills/${BILL}`]: dataResponse(bill),
    'GET /api/sales-returns/r1': dataResponse(note),
    'GET /api/sales-returns/r1/slip': dataResponse({ filename: 'RN-000012.pdf', contentType: 'application/pdf', data: btoa('%PDF-1.7') }),
    'POST /api/sales-returns': dataResponse(note, 201),
    ...extra,
  });
  renderWithProviders(
    <Routes>
      <Route path="/sales-returns/new" element={<ReturnFormPage />} />
      <Route path="/sales-returns" element={<p>The returns list</p>} />
      <Route path="/sales-invoices/:id" element={<p>The bill</p>} />
    </Routes>,
    { user: admin, route },
  );
  await screen.findByRole('heading', { name: 'New return' });
}

async function chooseCustomer(name: RegExp) {
  const box = screen.getByRole('combobox', { name: /customer/i });
  await userEvent.click(box);
  await userEvent.click(await screen.findByRole('option', { name }));
}

const sent = () => stub?.calls.find((call) => call.key === 'POST /api/sales-returns')?.body as Record<string, unknown> | undefined;
const summary = () => screen.getByText('Return summary').closest('#return-summary') as HTMLElement;
const save = () => userEvent.click(screen.getByRole('button', { name: /save return/i }));

describe('ReturnFormPage', () => {
  it('adds a product by keyboard alone, at the price this customer paid, and saves it', async () => {
    await open();
    await chooseCustomer(/ali traders/i);
    await screen.findByText('Currently owes');

    await userEvent.keyboard('{Control>}p{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Add products' });
    // What they bought before is offered first.
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent(/Milk Pack.*bought 24 pkt/);
    await userEvent.keyboard('{Enter}');
    expect(within(dialog).getByRole('option', { name: /ctn \(12 pkt\)/ })).toHaveTextContent('3,000');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    // No reason yet, so it asks for one and takes a number for it.
    expect(within(dialog).getByText('Choose why it was returned.')).toBeInTheDocument();
    await userEvent.keyboard('2');
    await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Expired' })).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    expect(within(dialog).getByText(/Added 1 ctn Milk Pack/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /close/i }));

    expect(within(summary()).getByText(/Loss at cost/)).toHaveTextContent('2,400');
    await userEvent.click(screen.getByRole('radio', { name: /some of each/i }));
    await userEvent.type(screen.getByRole('textbox', { name: /cash given/i }), '1000');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');

    expect(await screen.findByText(/Return saved\. Rs 2,000\.00 came off the balance\. Give the customer Rs 1,000\.00 cash\./)).toBeInTheDocument();
    expect(sent()).toMatchObject({
      customerId: ALI, cashPaid: '1000.00', total: '3000.00', notes: null,
      items: [{ productId: MILK, unitId: CTN, quantity: '1', reason: 'EXPIRED', restock: false }],
    });
    expect((sent()?.items as object[])[0]).not.toHaveProperty('unitPrice');
  });

  it('adds a scanned unit straight away, and opens the search when a name fits several', async () => {
    await open();
    const scan = screen.getByRole('textbox', { name: /scan barcode/i });
    await userEvent.type(scan, '222{Enter}');
    expect(screen.getByText('Added 1 ctn Milk Pack.')).toBeInTheDocument();
    await userEvent.type(scan, '222{Enter}');
    expect(screen.getByRole('textbox', { name: 'Quantity of Milk Pack' })).toHaveValue('2');

    await userEvent.type(scan, 'pa{Enter}');
    expect(await screen.findByRole('combobox', { name: 'Search products' })).toHaveValue('pa');
  });

  it('says what is missing and sends nothing until it is there', async () => {
    await open();
    await save();
    expect(screen.getByText(/Choose the customer\. For a passer-by/)).toBeInTheDocument();
    expect(screen.getByText('Add a product and type how many came back.')).toBeInTheDocument();

    await chooseCustomer(/ali traders/i);
    await screen.findByText('Currently owes');
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '111{Enter}');
    await save();
    expect(screen.getByText('Choose why.')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason milk pack/i }), 'Other');
    await save();
    expect(screen.getByText('You chose Other, so write the reason here.')).toBeInTheDocument();
    expect(sent()).toBeUndefined();
  });

  it('will not add a product this customer was never sold', async () => {
    await open();
    await chooseCustomer(/ali traders/i);
    await screen.findByText('Currently owes');
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '333{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Tapal Tea was never sold to this customer, so it cannot be returned.');
    expect(screen.queryByRole('textbox', { name: 'Quantity of Tapal Tea' })).not.toBeInTheDocument();

    await userEvent.keyboard('{Control>}p{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Add products' });
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Search products' }), 'tapal{Enter}');
    const option = within(dialog).getByRole('option', { name: /tapal tea/i });
    expect(option).toHaveTextContent('Never sold to this customer');
    expect(option).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(option);
    expect(within(dialog).queryByRole('button', { name: /add to return/i })).not.toBeInTheDocument();
  });

  it('will not save a line once its customer turns out never to have bought it', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '333{Enter}');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason tapal tea/i }), 'Expired');
    await chooseCustomer(/ali traders/i);
    expect(await screen.findByText('Never sold to this customer, so it cannot be returned.')).toBeInTheDocument();
    await save();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Quantity of Tapal Tea' })).toHaveFocus());
    expect(sent()).toBeUndefined();
  });

  it('will not save or add more than they bought', async () => {
    await open();
    await chooseCustomer(/ali traders/i);
    await screen.findByText('Currently owes');
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '111{Enter}');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason milk pack/i }), 'Expired');
    const quantity = screen.getByRole('textbox', { name: 'Quantity of Milk Pack' });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '25');
    expect(screen.getByText('Only 24 pkt sold to this customer and not returned yet.')).toBeInTheDocument();
    await save();
    expect(sent()).toBeUndefined();

    await userEvent.clear(quantity);
    await userEvent.type(quantity, '20');
    await userEvent.keyboard('{Control>}p{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Add products' });
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Search products' }), 'milk{Enter}');
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Quantity' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Quantity' }), '5{Enter}');
    // The twenty already on the return count too.
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Only 24 pkt sold to this customer and not returned yet.');
    expect(within(dialog).getByRole('button', { name: /add to return/i })).toBeDisabled();
  });

  it('pays a passer-by in cash, at the list price, and no more than is in hand', async () => {
    await open();
    await chooseCustomer(/walk-in/i);
    expect(screen.queryByRole('radio', { name: /take off the balance/i })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '111{Enter}');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason milk pack/i }), 'Damaged');
    const quantity = screen.getByRole('textbox', { name: 'Quantity of Milk Pack' });
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '7');
    expect(await screen.findByText('There is only Rs 2,000.00 cash in hand.')).toBeInTheDocument();
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '2');
    await save();
    await waitFor(() => expect(sent()).toMatchObject({ cashPaid: '600.00', total: '600.00', items: [{ unitPrice: '300.00', quantity: '2' }] }));
  });

  it('opens filled in from a bill, holds to what is left, and gives all of it back to the paisa', async () => {
    await open({}, `/sales-returns/new?bill=${BILL}`);
    const quantity = await screen.findByRole('textbox', { name: 'Quantity of Milk Pack' });
    await waitFor(() => expect(quantity).toHaveFocus());
    await userEvent.type(quantity, '9');
    expect(quantity).toHaveValue('2');
    await userEvent.clear(quantity);
    await userEvent.click(screen.getByRole('button', { name: 'Return all of it' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason milk pack/i }), 'Did not sell');
    await save();
    await waitFor(() => expect(sent()).toMatchObject({ total: '5999.99', items: [{ invoiceItemId: 'i1', unitId: CTN, quantity: '2', restock: true }] }));
  });

  it('shows why the server refused and keeps what was entered', async () => {
    await open({ 'POST /api/sales-returns': errorResponse(409, 'CONFLICT', 'This return is now worth PKR 2,900.00.') });
    await chooseCustomer(/ali traders/i);
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '222{Enter}');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /reason milk pack/i }), 'Expired');
    await screen.findByText(/^Paid Rs 3,000\.00 a ctn/);
    await save();
    expect(await screen.findByText('This return is now worth PKR 2,900.00.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Quantity of Milk Pack' })).toHaveValue('1');
  });

  it('asks twice before leaving something unsaved', async () => {
    await open();
    await userEvent.type(screen.getByRole('textbox', { name: /scan barcode/i }), '333{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('The returns list')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('The returns list')).toBeInTheDocument();
  });
});
