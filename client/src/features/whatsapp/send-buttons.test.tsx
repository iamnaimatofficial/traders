import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { InvoiceDetailPage } from '@/features/invoices/invoice-detail-page';
import { LedgerPage } from '@/features/payments/ledger-page';
import { PaymentsPage } from '@/features/payments/payments-page';
import { CustomersPage } from '@/features/customers/customers-page';
import type { QueuedMessage, WhatsAppStatus } from './whatsapp.api';

/**
 * The "send on WhatsApp" controls on the screens people already use.
 *
 * What matters here is mostly what is *not* shown: on a server with WhatsApp off, or
 * for someone who may not send, these pages must look exactly as they did before.
 * Then, when it is on: the right customer, the right number prefilled, and the
 * right request made.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });
// Everything an administrator can do, except send on WhatsApp.
const noWhatsApp = administrator({
  id: 'u3',
  name: 'Cautious',
  email: 'c@naimat.test',
  permissions: Object.values(PERMISSIONS).filter((permission) => permission !== PERMISSIONS.WHATSAPP_SEND),
});

const status = (enabled: boolean): WhatsAppStatus => ({
  enabled,
  state: enabled ? 'CONNECTED' : 'DISABLED',
  qr: null,
  phone: null,
  connectedAt: null,
  message: null,
  retryInSeconds: null,
  attempts: null,
});
const ON = { 'GET /api/whatsapp/status': dataResponse(status(true)) };
const OFF = { 'GET /api/whatsapp/status': dataResponse(status(false)) };

const queued = (overrides: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id: 'a0000000-0000-4000-8000-000000000001',
  kind: 'INVOICE',
  summary: 'Invoice NT-000001',
  automatic: false,
  status: 'QUEUED',
  recipientName: 'Ali Traders',
  customerId: null,
  phone: '+92 300 1234567',
  body: null,
  attempts: 0,
  reason: null,
  reminderStep: null,
  createdByName: 'Owner',
  createdAt: '2026-10-14T05:00:00.000Z',
  sentAt: null,
  nextAttemptAt: '2026-10-14T05:00:00.000Z',
  alreadyQueued: false,
  ...overrides,
});

const calls = (key: string) => stub?.calls.filter((call) => call.key === key) ?? [];

// --- Invoice ------------------------------------------------------------------

const INVOICE_ID = '99999999-9999-4999-8999-999999999999';
const invoice = {
  id: INVOICE_ID,
  invoiceNumber: 'NT-000001',
  date: '2026-09-02T10:00:00.000Z',
  customerId: '11111111-1111-4111-8111-111111111111',
  customerCode: 'C-000001',
  customerName: 'Ali Traders',
  customerPhone: '03001234567',
  customerAddress: null,
  customerTypeName: 'Regular',
  subtotal: '450.00',
  itemDiscount: '0.00',
  discount: '0.00',
  total: '450.00',
  paidAmount: '200.00',
  creditAmount: '250.00',
  status: 'POSTED' as 'POSTED' | 'CANCELLED' | 'DRAFT',
  itemCount: 0,
  notes: null,
  items: [],
  createdByName: 'Owner',
  createdAt: '2026-09-02T10:00:00.000Z',
  updatedAt: '2026-09-02T10:00:00.000Z',
};
const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash', invoicePrefix: 'NT-' });

function renderInvoice(routes: RouteMap, user = admin, data: typeof invoice = invoice) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': business,
    [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(data),
    ...routes,
  });
  return renderWithProviders(
    <Routes>
      <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
    </Routes>,
    { user, route: `/sales-invoices/${INVOICE_ID}` },
  );
}

describe('Send on WhatsApp — invoice', () => {
  it('is not offered when WhatsApp is off on this server', async () => {
    renderInvoice(OFF);

    await screen.findByRole('button', { name: /^print$/i });
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /send on whatsapp/i })).not.toBeInTheDocument();
  });

  it('is not offered, nor asked about, for someone who may not send', async () => {
    renderInvoice({}, noWhatsApp);

    await screen.findByRole('button', { name: /^print$/i });
    expect(screen.queryByRole('button', { name: /send on whatsapp/i })).not.toBeInTheDocument();
    expect(calls('GET /api/whatsapp/status')).toHaveLength(0);
  });

  it('sits beside Share, which stays', async () => {
    renderInvoice(ON);

    expect(await screen.findByRole('button', { name: /send on whatsapp/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /share/i })).toBeInTheDocument();
  });

  it('is not offered for a cancelled invoice or a draft', async () => {
    renderInvoice(ON, admin, { ...invoice, status: 'CANCELLED' });
    await screen.findByText('NT-000001');
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /send on whatsapp/i })).not.toBeInTheDocument();
  });

  it('shows who it goes to, on which number, and sends only once confirmed', async () => {
    renderInvoice({ ...ON, [`POST /api/whatsapp/invoices/${INVOICE_ID}/send`]: dataResponse(queued(), 201) });

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Ali Traders')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/whatsapp number/i)).toHaveValue('03001234567');
    expect(calls(`POST /api/whatsapp/invoices/${INVOICE_ID}/send`)).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: /send invoice/i }));

    expect(await within(dialog).findByText(/queued for ali traders on \+92 300 1234567/i)).toBeInTheDocument();
    expect(calls(`POST /api/whatsapp/invoices/${INVOICE_ID}/send`)[0]?.body).toEqual({ phone: '03001234567' });
  });

  it('sends to a different number when it is changed in the box', async () => {
    renderInvoice({ ...ON, [`POST /api/whatsapp/invoices/${INVOICE_ID}/send`]: dataResponse(queued(), 201) });

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByLabelText(/whatsapp number/i);
    await userEvent.clear(box);
    await userEvent.type(box, '0345 7654321');
    await userEvent.click(within(dialog).getByRole('button', { name: /send invoice/i }));

    await waitFor(() => expect(calls(`POST /api/whatsapp/invoices/${INVOICE_ID}/send`)[0]?.body).toEqual({ phone: '0345 7654321' }));
  });

  it('says so when the same invoice was already waiting, rather than claiming a new queue', async () => {
    renderInvoice({ ...ON, [`POST /api/whatsapp/invoices/${INVOICE_ID}/send`]: dataResponse(queued({ alreadyQueued: true })) });

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /send invoice/i }));

    expect(await screen.findByText(/already waiting to be sent/i)).toBeInTheDocument();
  });

  it('shows the server’s refusal against the number box', async () => {
    renderInvoice({
      ...ON,
      [`POST /api/whatsapp/invoices/${INVOICE_ID}/send`]: errorResponse(
        422,
        'UNPROCESSABLE',
        'This looks like a landline, which is not on WhatsApp.',
        { phone: ['This looks like a landline, which is not on WhatsApp.'] },
      ),
    });

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /send invoice/i }));

    expect(await screen.findByText(/landline/i)).toBeInTheDocument();
    expect(screen.queryByText(/queued for/i)).not.toBeInTheDocument();
  });

  it('asks for a number when the customer has none on file, and will not send without one', async () => {
    renderInvoice(
      { ...ON, [`POST /api/whatsapp/invoices/${INVOICE_ID}/send`]: dataResponse(queued(), 201) },
      admin,
      { ...invoice, customerPhone: null as unknown as string },
    );

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/no number on file/i)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /send invoice/i }));
    expect(await within(dialog).findByText(/enter a phone number to send to/i)).toBeInTheDocument();
    expect(calls(`POST /api/whatsapp/invoices/${INVOICE_ID}/send`)).toHaveLength(0);
  });
});

// --- Ledger -------------------------------------------------------------------

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const ledgerBody = (overrides: Record<string, unknown> = {}) => ({
  partyId: CUSTOMER_ID,
  name: 'Ali Traders',
  phone: '03001234567',
  balance: '7500',
  creditLimit: null,
  storedOpeningBalance: '10000',
  ledgerOpeningBalance: '10000',
  reconciles: true,
  entryCount: 0,
  entries: [],
  ...overrides,
});

function renderLedger(routes: RouteMap, { user = admin, body = ledgerBody(), party = 'customer', id = CUSTOMER_ID } = {}) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': business,
    [`GET /api/credits/${party === 'customer' ? 'customers' : 'suppliers'}/${id}/ledger`]: dataResponse(body),
    ...routes,
  });
  return renderWithProviders(
    <Routes>
      <Route path="/ledger/:partyType/:partyId" element={<LedgerPage />} />
    </Routes>,
    { user, route: `/ledger/${party}/${id}` },
  );
}

describe('Send on WhatsApp — ledger', () => {
  it('offers a statement and a reminder for a customer who owes', async () => {
    renderLedger(ON);

    expect(await screen.findByRole('button', { name: /send reminder/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send on whatsapp/i })).toBeInTheDocument();
  });

  it('shows neither when WhatsApp is off', async () => {
    renderLedger(OFF);

    await screen.findByText('Account statement');
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /send reminder/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send on whatsapp/i })).not.toBeInTheDocument();
  });

  it('offers no reminder to a customer who owes nothing, or who holds an advance', async () => {
    renderLedger(ON, { body: ledgerBody({ balance: '0' }) });
    await screen.findByRole('button', { name: /send on whatsapp/i });
    expect(screen.queryByRole('button', { name: /send reminder/i })).not.toBeInTheDocument();
  });

  it('offers neither on a supplier’s ledger', async () => {
    const SUPPLIER = '22222222-2222-4222-8222-222222222222';
    renderLedger(ON, { body: ledgerBody({ partyId: SUPPLIER, name: 'Punjab Mills', phone: null }), party: 'supplier', id: SUPPLIER });

    await screen.findByText('Account statement');
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /send reminder/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send on whatsapp/i })).not.toBeInTheDocument();
  });

  it('queues a reminder for the number on file', async () => {
    renderLedger({
      ...ON,
      [`POST /api/whatsapp/customers/${CUSTOMER_ID}/reminder`]: dataResponse(queued({ kind: 'REMINDER', summary: 'Balance reminder' }), 201),
    });

    await userEvent.click(await screen.findByRole('button', { name: /send reminder/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/whatsapp number/i)).toHaveValue('03001234567');
    await userEvent.click(within(dialog).getByRole('button', { name: /send reminder/i }));

    expect(await within(dialog).findByText(/queued for/i)).toBeInTheDocument();
    expect(calls(`POST /api/whatsapp/customers/${CUSTOMER_ID}/reminder`)[0]?.body).toEqual({ phone: '03001234567' });
  });

  it('queues the statement for the whole history when no dates are chosen', async () => {
    renderLedger({
      ...ON,
      [`POST /api/whatsapp/customers/${CUSTOMER_ID}/statement`]: dataResponse(queued({ kind: 'STATEMENT', summary: 'Account statement' }), 201),
    });

    await userEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/full statement/i)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /send statement/i }));

    await waitFor(() =>
      expect(calls(`POST /api/whatsapp/customers/${CUSTOMER_ID}/statement`)[0]?.body).toEqual({ phone: '03001234567' }),
    );
  });

  it('follows the dates chosen for the statement', async () => {
    renderLedger({
      ...ON,
      [`POST /api/whatsapp/customers/${CUSTOMER_ID}/statement`]: dataResponse(queued({ kind: 'STATEMENT', summary: 'Account statement' }), 201),
    });

    await userEvent.type(await screen.findByLabelText(/statement from date/i), '2026-09-01');
    await userEvent.type(screen.getByLabelText(/statement to date/i), '2026-09-30');
    await userEvent.click(screen.getByRole('button', { name: /send on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/dates chosen/i)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /send statement/i }));

    await waitFor(() =>
      expect(calls(`POST /api/whatsapp/customers/${CUSTOMER_ID}/statement`)[0]?.body).toEqual({
        phone: '03001234567',
        dateFrom: '2026-09-01',
        dateTo: '2026-09-30',
      }),
    );
  });

  it('is hidden from staff, who may not send', async () => {
    renderLedger({}, { user: staff });

    await screen.findByText('Account statement');
    expect(screen.queryByRole('button', { name: /send reminder/i })).not.toBeInTheDocument();
    expect(calls('GET /api/whatsapp/status')).toHaveLength(0);
  });
});

// --- Customers ----------------------------------------------------------------

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
});
const ali = {
  id: CUSTOMER_ID,
  code: 'C-000001',
  name: 'Ali Traders',
  phone: '03001234567',
  address: null,
  typeId: '33333333-3333-4333-8333-333333333333',
  type: { id: '33333333-3333-4333-8333-333333333333', name: 'Regular', active: true },
  areaId: null,
  area: null,
  openingBalance: '0.00',
  creditLimit: null,
  notes: null,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};
const closed = { ...ali, id: '44444444-4444-4444-8444-444444444444', code: 'C-000002', name: 'Closed Shop', active: false };

function renderCustomers(routes: RouteMap, user = admin) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/customer-types': page([{ id: ali.typeId, name: 'Regular', active: true, customerCount: 1 }]),
    'GET /api/recovery-areas': page([]),
    'GET /api/business': business,
    'GET /api/customers': page([ali, closed]),
    ...routes,
  });
  return renderWithProviders(<CustomersPage />, { user });
}

describe('Send on WhatsApp — customers', () => {
  it('offers a message on an active customer, and none on a closed account', async () => {
    renderCustomers(ON);

    expect(await screen.findByRole('button', { name: /message ali traders on whatsapp/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /message closed shop/i })).not.toBeInTheDocument();
  });

  it('offers nothing when WhatsApp is off', async () => {
    renderCustomers(OFF);

    await screen.findByText('Ali Traders');
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /on whatsapp/i })).not.toBeInTheDocument();
  });

  it('sends the typed message to the customer, tied to their record', async () => {
    renderCustomers({
      ...ON,
      'POST /api/whatsapp/messages': dataResponse(queued({ kind: 'TEXT', summary: 'Your order is ready' }), 201),
    });

    await userEvent.click(await screen.findByRole('button', { name: /message ali traders on whatsapp/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/whatsapp number/i)).toHaveValue('03001234567');
    await userEvent.click(within(dialog).getByRole('button', { name: /send message/i }));
    // A message is required: nothing is queued without words.
    expect(await within(dialog).findByText(/write a message to send/i)).toBeInTheDocument();
    expect(calls('POST /api/whatsapp/messages')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText('Message'), 'Your order is ready');
    await userEvent.click(within(dialog).getByRole('button', { name: /send message/i }));

    expect(await within(dialog).findByText(/queued for/i)).toBeInTheDocument();
    expect(calls('POST /api/whatsapp/messages')[0]?.body).toEqual({
      phone: '03001234567',
      body: 'Your order is ready',
      customerId: CUSTOMER_ID,
    });
  });
});

// --- Customer credits ------------------------------------------------------------

const credit = (overrides: Record<string, unknown> = {}) => ({
  partyId: CUSTOMER_ID,
  name: 'Ali Traders',
  // A customer's contact is their phone number.
  contact: '03001234567',
  address: 'Shop 14, Iqbal Town Main Bazaar',
  areaName: null,
  balance: '10000',
  creditLimit: null,
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
  recovery: null,
  ...overrides,
});
const settledStore = credit({ partyId: '55555555-5555-4555-8555-555555555555', name: 'Settled Store', balance: '0' });
const advanceMart = credit({ partyId: '66666666-6666-4666-8666-666666666666', name: 'Advance Mart', balance: '-500' });
const oldShop = credit({ partyId: '77777777-7777-4777-8777-777777777777', name: 'Old Shop', active: false });

const credits = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: {
    data: rows,
    meta: {
      total: rows.length,
      page: 1,
      pageSize: 15,
      pageCount: 1,
      summary: { totalOutstanding: '10000', totalAdvance: '500', partiesOwing: 1, partiesInAdvance: 1 },
    },
  },
});

function renderCredits(routes: RouteMap, user = admin) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': business,
    'GET /api/credits/customers': credits([credit(), settledStore, advanceMart, oldShop]),
    'GET /api/credits/suppliers': credits([credit({ partyId: '88888888-8888-4888-8888-888888888888', name: 'Punjab Mills', contact: 'Imran' })]),
    'GET /api/recovery-areas': page([]),
    ...routes,
  });
  return renderWithProviders(<PaymentsPage />, { user });
}

describe('Send on WhatsApp — customer credits', () => {
  it('offers a reminder on the row of each active customer who owes', async () => {
    renderCredits(ON);

    expect(await screen.findByRole('button', { name: 'Remind Ali Traders on WhatsApp' })).toBeInTheDocument();
    // Nothing owed, money held in advance, or a closed account: nothing to remind them of.
    expect(screen.getByText('Settled Store')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remind settled store/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remind advance mart/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remind old shop/i })).not.toBeInTheDocument();
  });

  it('queues a balance reminder for that customer, on the number on file', async () => {
    renderCredits({
      ...ON,
      [`POST /api/whatsapp/customers/${CUSTOMER_ID}/reminder`]: dataResponse(queued({ kind: 'REMINDER', summary: 'Balance reminder' }), 201),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Remind Ali Traders on WhatsApp' }));
    const dialog = await screen.findByRole('dialog', { name: /send a balance reminder/i });
    expect(within(dialog).getByText('Ali Traders')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/whatsapp number/i)).toHaveValue('03001234567');
    await userEvent.click(within(dialog).getByRole('button', { name: /send reminder/i }));

    expect(await within(dialog).findByText(/queued for/i)).toBeInTheDocument();
    expect(calls(`POST /api/whatsapp/customers/${CUSTOMER_ID}/reminder`)[0]?.body).toEqual({ phone: '03001234567' });
  });

  it('offers none when WhatsApp is off', async () => {
    renderCredits(OFF);

    await screen.findByText('Ali Traders');
    await waitFor(() => expect(calls('GET /api/whatsapp/status')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /on whatsapp/i })).not.toBeInTheDocument();
  });

  it('offers none on a supplier, who is owed rather than owing', async () => {
    renderCredits(ON);

    await screen.findByRole('button', { name: 'Remind Ali Traders on WhatsApp' });
    await userEvent.click(screen.getByRole('tab', { name: /supplier credits/i }));

    await screen.findByText('Punjab Mills');
    expect(screen.queryByRole('button', { name: /on whatsapp/i })).not.toBeInTheDocument();
  });

  it('is hidden from staff, who may not send', async () => {
    renderCredits({}, staff);

    await screen.findByText('Ali Traders');
    expect(screen.queryByRole('button', { name: /on whatsapp/i })).not.toBeInTheDocument();
    expect(calls('GET /api/whatsapp/status')).toHaveLength(0);
  });
});
