import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { PERMISSIONS } from '@/features/auth/permissions';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { toIsoDate } from '@/lib/date-ranges';
import { BankAccountsPage } from '@/features/bank-accounts/bank-accounts-page';
import { activeBankAccountsQueryKey } from '@/features/bank-accounts/use-bank-accounts';
import { activePaymentMethodsQueryKey } from '@/features/payment-methods/use-payment-methods';
import { createQueryClient } from '@/app/query-client';
import { activeCustomerOptionsQueryKey } from '@/features/invoices/customer-options';
import { PaymentsPage } from './payments-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';
const AREA_ID = '44444444-4444-4444-8444-444444444444';

const outstanding = (rows: unknown[], summary: Record<string, unknown>): StubResponse => ({
  status: 200,
  body: {
    data: rows,
    meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1, summary },
  },
});

const ali = {
  partyId: CUSTOMER_ID,
  name: 'Ali Traders',
  contact: '03001234567',
  address: 'Shop 14, Iqbal Town Main Bazaar',
  areaName: 'Iqbal Town',
  balance: '10000',
  creditLimit: '50000',
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
};

const metro = {
  partyId: SUPPLIER_ID,
  name: 'Metro Wholesale',
  contact: 'Imran',
  address: 'Industrial Estate, Lahore',
  // Suppliers have no rounds; the API sends null and the chip must not show.
  areaName: null,
  balance: '40000',
  creditLimit: null,
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
};

const walkIn = {
  ...ali,
  partyId: '33333333-3333-4333-8333-333333333333',
  name: 'Walk-in Customer',
  address: 'House 22, Gulberg Colony',
  areaName: null,
};

const customerSummary = { totalOutstanding: '10000', totalAdvance: '0', partiesOwing: 1, partiesInAdvance: 0 };
const supplierSummary = { totalOutstanding: '40000', totalAdvance: '0', partiesOwing: 1, partiesInAdvance: 0 };

const business = dataResponse({
  id: 'b1',
  name: 'Naimat Traders',
  currency: 'PKR',
  defaultPaymentMethod: 'Cash',
});

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': business,
  'GET /api/credits/customers': outstanding([ali], customerSummary),
  'GET /api/credits/suppliers': outstanding([metro], supplierSummary),
  // The route filter loads the rounds; without this the select is empty and
  // the query below has nothing to select.
  'GET /api/recovery-areas': {
    status: 200,
    body: {
      data: [{ id: AREA_ID, name: 'Iqbal Town', routeDay: 'MONDAY', notes: null, active: true, customerCount: 1 }],
      meta: { total: 1, page: 1, pageSize: 100, pageCount: 1 },
    },
  },
  // Who a customer payment can be received by. No booker unless a test says so.
  'GET /api/payments/receivers': dataResponse({ bookers: [], suggestedId: null }),
};

function stubRandomUuid(value = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(value as `${string}-${string}-${string}-${string}-${string}`);
  return value;
}

describe('PaymentsPage — customer credits', () => {
  it('lists balances with the book-wide summary from the server', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText(/10,000\.00/)).toBeInTheDocument();
    // Phone and address share one line: a balance list is read to decide who
    // to go and see, and the name alone does not say which shop is meant.
    expect(within(row).getByText('03001234567 · Shop 14, Iqbal Town Main Bazaar')).toBeInTheDocument();
    expect(within(row).getByText('Iqbal Town')).toBeInTheDocument();

    const tile = screen.getByText('Total receivable').closest('div') as HTMLElement;
    await waitFor(() => expect(within(tile).getByText(/10,000\.00/)).toBeInTheDocument());
  });

  it('falls back to a dash when a party has neither phone nor address', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': outstanding(
        [{ ...ali, contact: null, address: null, areaName: null }],
        customerSummary,
      ),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    // The first cell: the recovery columns have dashes of their own.
    expect(within(within(row).getAllByRole('cell')[0] as HTMLElement).getByText('—')).toBeInTheDocument();
    // No round, so no chip — an empty one would read as a round called nothing.
    expect(within(row).queryByText('Iqbal Town')).not.toBeInTheDocument();
  });

  it('narrows the list to one route, and asks the server rather than filtering in the page', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': outstanding([ali, walkIn], customerSummary),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await screen.findByText('Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    // The balance is a database aggregate over the whole book, so the filter
    // has to reach the query that computes it — a page that filtered its own
    // rows would leave the summary tiles describing a different set.
    await waitFor(() => {
      const call = stub?.calls.filter((c) => c.key === 'GET /api/credits/customers').at(-1);
      expect(call?.url).toContain('areaId=' + AREA_ID);
    });
  });

  it('offers the unassigned bucket, which is who is left once the rounds are done', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': outstanding([ali, walkIn], customerSummary),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await screen.findByText('Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), 'none');

    await waitFor(() => {
      const call = stub?.calls.filter((c) => c.key === 'GET /api/credits/customers').at(-1);
      expect(call?.url).toContain('areaId=none');
    });
  });

  it('shows a negative balance as an advance rather than a debt', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': outstanding([{ ...ali, balance: '-5000' }], {
        totalOutstanding: '0',
        totalAdvance: '5000',
        partiesOwing: 0,
        partiesInAdvance: 1,
      }),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    expect(await screen.findByText(/5,000\.00 in advance/)).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('records a customer payment with an idempotency key', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/payments': dataResponse(
        { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '7500', leavesAdvance: false, replayed: false },
        201,
      ),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));

    await userEvent.type(await screen.findByLabelText(/^amount$/i), '2500');
    await userEvent.type(screen.getByLabelText(/^reference$/i), 'CHQ-4471');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/payments');
      expect(post?.body).toEqual({
        partyType: 'CUSTOMER',
        customerId: CUSTOMER_ID,
        amount: '2500',
        paymentMethod: 'Cash',
        reference: 'CHQ-4471',
        notes: null,
        clientRequestId: requestId,
      });
    });
  });

  it('closes as soon as the payment is recorded, and refreshes the list behind it', async () => {
    stubRandomUuid();
    let recorded = false;
    // Once the payment is in, the list behind the dialog takes five seconds to answer:
    // a dialog that waited for the refresh would stay open all that time.
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': () =>
        recorded
          ? { ...outstanding([{ ...ali, balance: '7500' }], customerSummary), delay: 5_000 }
          : outstanding([ali], customerSummary),
      'POST /api/payments': () => {
        recorded = true;
        return dataResponse(
          { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '7500', leavesAdvance: false, replayed: false },
          201,
        );
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    await userEvent.type(await screen.findByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /receive payment from ali traders/i })).not.toBeInTheDocument(),
    );
    // The list on screen is read again, not merely marked out of date.
    expect(stub.calls.filter((call) => call.key === 'GET /api/credits/customers')).toHaveLength(2);
  });

  it('leaves the customer list the sale screen picks from as it is', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': outstanding([ali], customerSummary),
      'POST /api/payments': dataResponse(
        { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '7500', leavesAdvance: false, replayed: false },
        201,
      ),
    });
    const queryClient = createQueryClient();
    queryClient.setQueryData(activeCustomerOptionsQueryKey, []);
    renderWithProviders(<PaymentsPage />, { user: admin, queryClient });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    await userEvent.type(await screen.findByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /receive payment from ali traders/i })).not.toBeInTheDocument(),
    );

    // A payment changes balances, not anyone's name, phone, address or credit limit: the
    // next sale need not download every customer again.
    expect(queryClient.getQueryState(activeCustomerOptionsQueryKey)?.isInvalidated).toBe(false);
  });

  it('offers the shop’s payment methods as a dropdown that starts on the business default', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payment-methods': {
        status: 200,
        body: { data: [{ name: 'Bank' }, { name: 'Cash' }, { name: 'JazzCash' }], meta: { total: 3, page: 1, pageSize: 100, pageCount: 1 } },
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));

    const method = await screen.findByLabelText(/^payment method$/i);
    expect(method.tagName).toBe('SELECT');
    await waitFor(() => expect(method).toHaveValue('Cash'));
    expect(within(method).getAllByRole('option').map((option) => option.textContent)).toEqual(['Bank', 'Cash', 'JazzCash']);
  });

  it('shows what the payment will leave behind as the amount is typed', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));

    await userEvent.type(await screen.findByLabelText(/^amount$/i), '4000');

    const panel = screen.getByText('After this payment').closest('span') as HTMLElement;
    await waitFor(() => expect(panel.parentElement).toHaveTextContent(/6,000\.00/));
  });

  it('warns that an overpayment creates an advance, but still allows it', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/payments': dataResponse(
        { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '-5000', leavesAdvance: true, replayed: false },
        201,
      ),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    await userEvent.type(await screen.findByLabelText(/^amount$/i), '15000');

    // Stated policy: accepted, with the advance made visible.
    expect(await screen.findByText(/will leave an advance of/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /receive payment/i })).toBeEnabled();
  });

  it('rejects a zero or malformed amount before calling the API', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));

    await userEvent.type(await screen.findByLabelText(/^amount$/i), '1,000');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    expect(await screen.findByText(/at most 2 decimal places/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/payments')).toBe(false);
  });

  it('maps a server rejection onto the amount input', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BASE,
      'POST /api/payments': errorResponse(422, 'UNPROCESSABLE', 'That is more than the 10000 outstanding.', {
        amount: ['The amount is greater than the outstanding balance.'],
      }),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    await userEvent.type(await screen.findByLabelText(/^amount$/i), '99999');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    expect(await screen.findByText('The amount is greater than the outstanding balance.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^amount$/i)).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('PaymentsPage — who received the payment', () => {
  const IMRAN = '55555555-5555-4555-8555-555555555555';
  const ZUBAIR = '66666666-6666-4666-8666-666666666666';

  const RECEIVING = {
    ...BASE,
    'GET /api/payments/receivers': dataResponse({
      bookers: [
        { id: IMRAN, name: 'Imran Yousaf', routes: ['Iqbal Town'] },
        { id: ZUBAIR, name: 'Zubair Ahmed', routes: [] },
      ],
      suggestedId: IMRAN,
    }),
    'POST /api/payments': dataResponse(
      { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '7500', leavesAdvance: false, replayed: false },
      201,
    ),
  };

  const posted = () => stub?.calls.find((call) => call.key === 'POST /api/payments')?.body as Record<string, unknown> | undefined;

  /** Opens Receive payment for Ali Traders and waits for the booker of their round to be chosen. */
  async function openReceive() {
    renderWithProviders(<PaymentsPage />, { user: admin });
    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    const field = await screen.findByLabelText(/^received by$/i);
    await waitFor(() => expect(field).toHaveValue(IMRAN));
    return field;
  }

  async function receive(amount: string) {
    await userEvent.type(screen.getByLabelText(/^amount$/i), amount);
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));
    await waitFor(() => expect(posted()).toBeDefined());
  }

  it('starts on the booker of the customer’s round, lists every booker, and sends the one chosen', async () => {
    stub = stubFetch({ ...RECEIVING });
    const field = await openReceive();

    // Bookers by name alone: the shop took the round names off the list on 19 November 2026.
    expect(within(field).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Nobody, paid at the shop',
      'Imran Yousaf',
      'Zubair Ahmed',
    ]);
    expect(stub.calls.find((call) => call.key === 'GET /api/payments/receivers')?.url).toContain(`customerId=${CUSTOMER_ID}`);

    await receive('2500');
    expect(posted()).toMatchObject({ customerId: CUSTOMER_ID, amount: '2500', receivedById: IMRAN });
  });

  it('sends another booker when the person chooses one', async () => {
    stub = stubFetch({ ...RECEIVING });
    const field = await openReceive();

    await userEvent.selectOptions(field, 'Zubair Ahmed');
    await receive('2500');

    expect(posted()).toMatchObject({ receivedById: ZUBAIR });
  });

  it('names nobody for money paid at the shop', async () => {
    stub = stubFetch({ ...RECEIVING });
    const field = await openReceive();

    await userEvent.selectOptions(field, 'Nobody, paid at the shop');
    await receive('2500');

    expect(posted()).not.toHaveProperty('receivedById');
  });

  it('shows the server’s reason under the field when that booker cannot be named', async () => {
    stub = stubFetch({
      ...RECEIVING,
      'POST /api/payments': errorResponse(422, 'VALIDATION_ERROR', 'That user cannot be named as having received this payment.', {
        receivedById: ['Choose an active order booker.'],
      }),
    });
    const field = await openReceive();

    await receive('2500');

    expect(await screen.findByText('Choose an active order booker.')).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  it('asks nothing of a payment to a supplier', async () => {
    stub = stubFetch({ ...RECEIVING });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));
    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /^pay$/i }));
    await screen.findByLabelText(/^amount$/i);

    expect(screen.queryByLabelText(/^received by$/i)).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'GET /api/payments/receivers')).toBe(false);
  });
});

describe('PaymentsPage — choosing the bank account', () => {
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

  const methodList = (rows: { name: string; isCash: boolean }[]): StubResponse => ({
    status: 200,
    body: {
      data: rows.map((row) => ({ id: `m-${row.name}`, ...row, active: true, usageCount: 0 })),
      meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 },
    },
  });

  const BANKING = {
    ...BASE,
    'GET /api/payment-methods': methodList([
      { name: 'Cash', isCash: true },
      { name: 'Bank', isCash: false },
    ]),
    // Server order: the default first.
    'GET /api/bank-accounts': dataResponse([
      bankAccount(MEEZAN, 'Meezan Bank', '0123456789', true),
      bankAccount(HABIB, 'Habib Bank', '9876543210', false),
    ]),
    'POST /api/payments': dataResponse(
      { payment: { id: 'p1' }, balanceBefore: '10000', balanceAfter: '7500', leavesAdvance: false, replayed: false },
      201,
    ),
  };

  const bankAccountField = () => screen.queryByLabelText(/^bank account$/i);
  const postedPayment = () => stub?.calls.find((call) => call.key === 'POST /api/payments')?.body as Record<string, unknown>;

  /** The client of the page the last `openReceive` rendered, so a test can make a query refetch. */
  let pageClient: QueryClient;

  /** Opens the receive-payment dialog on the customer tab and waits for the method to settle on Cash. */
  async function openReceive() {
    pageClient = renderWithProviders(<PaymentsPage />, { user: admin }).queryClient;
    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    const method = await screen.findByLabelText(/^payment method$/i);
    await waitFor(() => expect(method).toHaveValue('Cash'));
    return method;
  }

  it('receive payment: picking Bank shows the account picker with the default, and it is sent', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    const method = await openReceive();

    // Cash never goes into an account, so nothing is asked while the method is Cash.
    expect(bankAccountField()).not.toBeInTheDocument();

    await userEvent.selectOptions(method, 'Bank');

    const account = await screen.findByLabelText(/^bank account$/i);
    expect(account.tagName).toBe('SELECT');
    await waitFor(() => expect(account).toHaveValue(MEEZAN));
    expect(within(account).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Meezan Bank · 0123456789 (default)',
      'Habib Bank · 9876543210',
    ]);

    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => {
      expect(postedPayment()).toEqual({
        partyType: 'CUSTOMER',
        customerId: CUSTOMER_ID,
        amount: '2500',
        paymentMethod: 'Bank',
        bankAccountId: MEEZAN,
        reference: null,
        notes: null,
        clientRequestId: requestId,
      });
    });
  });

  it('receive payment: sends the account chosen instead of the default', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    const account = await screen.findByLabelText(/^bank account$/i);
    await waitFor(() => expect(account).toHaveValue(MEEZAN));
    await userEvent.selectOptions(account, HABIB);

    await userEvent.type(screen.getByLabelText(/^amount$/i), '100');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => expect(postedPayment()).toMatchObject({ paymentMethod: 'Bank', bankAccountId: HABIB }));
  });

  it('receive payment: switching back to Cash hides the picker and sends no account', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));

    await userEvent.selectOptions(method, 'Cash');
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => expect(postedPayment()).toMatchObject({ paymentMethod: 'Cash' }));
    expect(postedPayment()).not.toHaveProperty('bankAccountId');
  });

  it('receive payment: drops the account when the method list arrives late and turns out to flag the method as cash', async () => {
    stubRandomUuid();
    // This shop counts "Bank" as cash. Until the method list lands the form only has
    // its fallback (Cash, Bank, Other), in which Bank is not cash — so the picker
    // appears and chooses an account, and then the list arrives and says otherwise.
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

    const method = await openReceive();
    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));

    releaseMethods();
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    // Hiding the picker is not enough: the account it chose must not travel with a cash payment.
    await waitFor(() => expect(postedPayment()).toMatchObject({ paymentMethod: 'Bank' }));
    expect(postedPayment()).not.toHaveProperty('bankAccountId');
  });

  it('receive payment: shows no picker when the shop has no bank accounts', async () => {
    stubRandomUuid();
    stub = stubFetch({ ...BANKING, 'GET /api/bank-accounts': dataResponse([]) });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    await userEvent.type(screen.getByLabelText(/^amount$/i), '100');

    expect(bankAccountField()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));
    await waitFor(() => expect(postedPayment()).toMatchObject({ paymentMethod: 'Bank' }));
    expect(postedPayment()).not.toHaveProperty('bankAccountId');
  });

  it('receive payment: shows the server’s refusal of the account beside the picker', async () => {
    stubRandomUuid();
    stub = stubFetch({
      ...BANKING,
      'POST /api/payments': errorResponse(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
        bankAccountId: ['Choose an active bank account.'],
      }),
    });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.type(screen.getByLabelText(/^amount$/i), '100');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    expect(await screen.findByText('Choose an active bank account.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^bank account$/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('receive payment: sends no account once the picker has gone because the last account was closed', async () => {
    stubRandomUuid();
    let rows: unknown[] = [bankAccount(MEEZAN, 'Meezan Bank', '0123456789', true)];
    stub = stubFetch({ ...BANKING, 'GET /api/bank-accounts': () => dataResponse(rows) });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');

    // Someone closes the shop's only account while the dialog is open, and the list is read again.
    rows = [];
    await act(() => pageClient.invalidateQueries({ queryKey: activeBankAccountsQueryKey }));
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    // The field is no longer on screen, so a refusal of it could not be shown or fixed.
    await waitFor(() => expect(postedPayment()).toMatchObject({ paymentMethod: 'Bank', amount: '2500' }));
    expect(postedPayment()).not.toHaveProperty('bankAccountId');
  });

  it('receive payment: sends no account once the method has stopped being one the shop offers', async () => {
    stubRandomUuid();
    let methods = methodList([
      { name: 'Cash', isCash: true },
      { name: 'Bank', isCash: false },
    ]);
    stub = stubFetch({ ...BANKING, 'GET /api/payment-methods': () => methods });
    const method = await openReceive();

    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');

    // "Bank" is retired from the shop's methods while the dialog is open.
    methods = methodList([{ name: 'Cash', isCash: true }]);
    await act(() => pageClient.invalidateQueries({ queryKey: activePaymentMethodsQueryKey }));
    await waitFor(() => expect(bankAccountField()).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => expect(postedPayment()).toMatchObject({ amount: '2500' }));
    expect(postedPayment()).not.toHaveProperty('bankAccountId');
  });

  it('receive payment: a refusal of the account refreshes the list, so a closed account stops being offered', async () => {
    stubRandomUuid();
    let rows: unknown[] = [
      bankAccount(MEEZAN, 'Meezan Bank', '0123456789', true),
      bankAccount(HABIB, 'Habib Bank', '9876543210', false),
    ];
    stub = stubFetch({
      ...BANKING,
      'GET /api/bank-accounts': () => dataResponse(rows),
      // Meezan was closed by someone else after the list was read, so the server refuses it.
      'POST /api/payments': () => {
        rows = [bankAccount(HABIB, 'Habib Bank', '9876543210', true)];
        return errorResponse(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
          bankAccountId: ['Choose an active bank account.'],
        });
      },
    });
    const method = await openReceive();
    const accountReads = () => stub?.calls.filter((call) => call.key === 'GET /api/bank-accounts').length;

    await userEvent.selectOptions(method, 'Bank');
    const account = await screen.findByLabelText(/^bank account$/i);
    await waitFor(() => expect(account).toHaveValue(MEEZAN));
    expect(accountReads()).toBe(1);
    await userEvent.type(screen.getByLabelText(/^amount$/i), '100');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    // The list is read again, and the picker now offers only what is open — starting on it.
    await waitFor(() => expect(accountReads()).toBe(2));
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(HABIB));
    expect(screen.queryByRole('option', { name: /meezan/i })).not.toBeInTheDocument();
  });

  it('receive payment: a payment taken refreshes the bank accounts page’s totals', async () => {
    stubRandomUuid();
    let summaryReads = 0;
    stub = stubFetch({
      ...BANKING,
      'GET /api/bank-accounts/summary': () => {
        summaryReads += 1;
        return dataResponse([]);
      },
    });
    // The page is mounted beside the dialog only so a refetch can be seen: in the app it
    // is the cached copy that goes stale, and is read again the next time it is opened.
    renderWithProviders(
      <>
        <PaymentsPage />
        <BankAccountsPage />
      </>,
      { user: admin },
    );
    await waitFor(() => expect(summaryReads).toBe(1));

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /receive/i }));
    const method = await screen.findByLabelText(/^payment method$/i);
    await waitFor(() => expect(method).toHaveValue('Cash'));
    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.type(screen.getByLabelText(/^amount$/i), '2500');
    await userEvent.click(screen.getByRole('button', { name: /receive payment/i }));

    await waitFor(() => expect(summaryReads).toBe(2));
  });

  it('pay supplier: the same picker is in the supplier payment dialog, and the account is sent', async () => {
    const requestId = stubRandomUuid();
    stub = stubFetch({ ...BANKING });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));
    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /^pay$/i }));
    const method = await screen.findByLabelText(/^payment method$/i);
    await waitFor(() => expect(method).toHaveValue('Cash'));
    expect(bankAccountField()).not.toBeInTheDocument();

    await userEvent.selectOptions(method, 'Bank');
    await waitFor(() => expect(screen.getByLabelText(/^bank account$/i)).toHaveValue(MEEZAN));
    await userEvent.type(screen.getByLabelText(/^amount$/i), '15000');
    await userEvent.click(screen.getByRole('button', { name: /record payment/i }));

    await waitFor(() => {
      expect(postedPayment()).toEqual({
        partyType: 'SUPPLIER',
        supplierId: SUPPLIER_ID,
        amount: '15000',
        paymentMethod: 'Bank',
        bankAccountId: MEEZAN,
        reference: null,
        notes: null,
        clientRequestId: requestId,
      });
    });
  });
});

describe('PaymentsPage — credit totals', () => {
  it('says what the receivable covers, and follows the route chosen', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await screen.findByText('Total receivable');
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    // The list opens on active customers, so that is what the figures cover.
    expect(within(caption).getByText('Active only')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);
    await waitFor(() => expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument());
  });

  it('does not let the balance filter blank the cards that are the balance', async () => {
    // Owing and in-advance are cards of their own, so the filter that picks
    // between them must not narrow what they add up.
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await screen.findByText('Total receivable');
    await userEvent.selectOptions(screen.getByLabelText(/filter by balance/i), 'advance');

    await waitFor(() => {
      const calls = stub?.calls.filter((call) => call.key === 'GET /api/credits/customers') ?? [];
      expect(calls.at(-1)?.url).toContain('balance=advance');
    });
    // The caption names no balance: the band is not scoped by it. (Matched on the
    // option's own wording, not "owing" — which is inside the word "Showing".)
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(caption).not.toHaveTextContent(/in advance|outstanding|settled/i);
  });
});

describe('PaymentsPage — roles', () => {
  it('lets Staff receive from a customer', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<PaymentsPage />, { user: staff });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: /receive/i })).toBeInTheDocument();
    // Adjusting a balance moves money with no document behind it.
    expect(within(row).queryByRole('button', { name: /adjust/i })).not.toBeInTheDocument();
  });

  it('hides supplier payment and adjustment from Staff', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<PaymentsPage />, { user: staff });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));

    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    expect(within(row).queryByRole('button', { name: /^pay$/i })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /adjust/i })).not.toBeInTheDocument();
    // Reading a ledger stays available to Staff, and is now a navigation
    // rather than a modal, so the action is a link.
    expect(within(row).getByRole('link', { name: /ledger/i })).toBeInTheDocument();
  });

  it('offers supplier payment and adjustment to an administrator', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));

    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: /^pay$/i })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /adjust/i })).toBeInTheDocument();
  });
});

describe('PaymentsPage — adjustments', () => {
  it('records a supplier charge with a mandatory reason', async () => {
    stub = stubFetch({
      ...BASE,
      [`POST /api/credits/suppliers/${SUPPLIER_ID}/adjustments`]: dataResponse({ id: 'a1' }, 201),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));
    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /adjust/i }));

    await userEvent.type(await screen.findByLabelText(/^amount$/i), '25000');
    await userEvent.click(screen.getByRole('button', { name: /record adjustment/i }));

    // The reason is required: an unexplained balance change is worse than none.
    expect(await screen.findByText(/reason must be at least 3 characters/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key.includes('/adjustments'))).toBe(false);

    await userEvent.type(screen.getByLabelText(/^reason$/i), 'Goods received on credit');
    await userEvent.click(screen.getByRole('button', { name: /record adjustment/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key.includes('/adjustments'));
      expect(post?.body).toEqual({
        direction: 'increase',
        amount: '25000',
        reason: 'Goods received on credit',
        notes: null,
      });
    });
  });
});

describe('PaymentsPage — payment log', () => {
  it('lists both sides of the book together', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payments': {
        status: 200,
        body: {
          data: [
            {
              id: 'p1',
              partyType: 'CUSTOMER',
              partyId: CUSTOMER_ID,
              partyName: 'Ali Traders',
              amount: '2500',
              date: '2026-09-02T10:00:00.000Z',
              paymentMethod: 'Cash',
              reference: 'CHQ-4471',
              notes: null,
              createdByName: 'Owner',
              createdAt: '2026-09-02T10:00:00.000Z',
            },
            {
              id: 'p2',
              partyType: 'SUPPLIER',
              partyId: SUPPLIER_ID,
              partyName: 'Metro Wholesale',
              amount: '15000',
              date: '2026-09-02T11:00:00.000Z',
              paymentMethod: 'Bank',
              reference: null,
              notes: null,
              createdByName: 'Owner',
              createdAt: '2026-09-02T11:00:00.000Z',
            },
          ],
          meta: { total: 2, page: 1, pageSize: 15, pageCount: 1 },
        },
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));

    const customerRow = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(customerRow).getByText('Received from customer')).toBeInTheDocument();
    expect(within(customerRow).getByText('CHQ-4471')).toBeInTheDocument();

    const supplierRow = screen.getByText('Metro Wholesale').closest('tr') as HTMLElement;
    expect(within(supplierRow).getByText('Paid to supplier')).toBeInTheDocument();
  });

  it('names the booker who collected a customer’s payment', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payments': {
        status: 200,
        body: {
          data: [
            {
              id: 'p1',
              partyType: 'CUSTOMER',
              partyId: CUSTOMER_ID,
              partyName: 'Ali Traders',
              areaName: 'Iqbal Town',
              amount: '2500',
              date: '2026-09-02T10:00:00.000Z',
              paymentMethod: 'Cash',
              bankAccountId: null,
              bankAccountLabel: null,
              reference: null,
              notes: null,
              receivedById: '55555555-5555-4555-8555-555555555555',
              receivedByName: 'Imran Yousaf',
              createdByName: 'Owner',
              createdAt: '2026-09-02T10:00:00.000Z',
            },
          ],
          meta: { total: 1, page: 1, pageSize: 15, pageCount: 1 },
        },
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Received by Imran Yousaf')).toBeInTheDocument();
  });

  it('payment log shows the Account column, with — when empty', async () => {
    const logged = (id: string, partyName: string, paymentMethod: string, bankAccountLabel: string | null) => ({
      id,
      partyType: 'CUSTOMER',
      partyId: CUSTOMER_ID,
      partyName,
      areaName: null,
      amount: '2500',
      date: '2026-09-02T10:00:00.000Z',
      paymentMethod,
      reference: 'REF-1',
      notes: null,
      createdByName: 'Owner',
      createdAt: '2026-09-02T10:00:00.000Z',
      bankAccountId: bankAccountLabel === null ? null : 'acc-1',
      bankAccountLabel,
    });
    stub = stubFetch({
      ...BASE,
      'GET /api/payments': {
        status: 200,
        body: {
          data: [
            logged('p1', 'Ali Traders', 'Bank', 'Meezan Bank · 0123456789'),
            logged('p2', 'Walk-in Customer', 'Cash', null),
          ],
          meta: { total: 2, page: 1, pageSize: 15, pageCount: 1 },
        },
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));
    await screen.findByText('Ali Traders');

    // Right after Method, before Reference.
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers.slice(headers.indexOf('Method'), headers.indexOf('Method') + 3)).toEqual([
      'Method',
      'Account',
      'Reference',
    ]);

    const bankRow = screen.getByText('Ali Traders').closest('tr') as HTMLElement;
    const cashRow = screen.getByText('Walk-in Customer').closest('tr') as HTMLElement;
    const accountIndex = headers.indexOf('Account');
    expect(within(bankRow).getAllByRole('cell')[accountIndex]).toHaveTextContent('Meezan Bank · 0123456789');
    expect(within(cashRow).getAllByRole('cell')[accountIndex]).toHaveTextContent('—');
  });
});

describe('PaymentsPage — payment log totals', () => {
  const page = (rows: unknown[]): StubResponse => ({
    status: 200,
    body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
  });

  const stats = {
    collected: '3500',
    receipts: 3,
    averageReceipt: '1166.67',
    largestReceipt: '2000',
    paidOut: '1000',
    payments: 2,
    net: '2500',
    topMethod: { method: 'Cash', total: '3000', count: 2 },
  };

  const customerRow = {
    id: 'p1',
    partyType: 'CUSTOMER',
    partyId: CUSTOMER_ID,
    partyName: 'Ali Traders',
    areaName: 'Iqbal Town',
    amount: '2500',
    date: '2026-09-02T10:00:00.000Z',
    paymentMethod: 'Cash',
    reference: null,
    notes: null,
    createdByName: 'Owner',
    createdAt: '2026-09-02T10:00:00.000Z',
  };

  const LOG = {
    ...BASE,
    'GET /api/payments': page([customerRow]),
    'GET /api/payments/stats': dataResponse(stats),
  };

  const openLog = async () => {
    renderWithProviders(<PaymentsPage />, { user: admin });
    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));
    return (await screen.findByText('Collected', { selector: 'p' })).closest('div') as HTMLElement;
  };

  /** The most recent request to a path, with its query string. */
  const lastRequest = (path: string) => stub?.calls.filter((call) => call.key === `GET ${path}`).at(-1)?.url ?? '';

  it('shows the collection as one figure, with the receipts behind it', async () => {
    stub = stubFetch({ ...LOG });
    const collected = await openLog();

    expect(within(collected).getByText('Rs 3,500.00')).toBeInTheDocument();
    expect(within(collected).getByText('3 receipts from customers')).toBeInTheDocument();
  });

  it('splits what came in from what went out, and nets them', async () => {
    stub = stubFetch({ ...LOG });
    await openLog();

    const paidOut = screen.getByText('Paid to suppliers', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(paidOut).getByText('Rs 1,000.00')).toBeInTheDocument();
    expect(within(paidOut).getByText('2 payments out')).toBeInTheDocument();

    const net = screen.getByText('Net cash flow', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(net).getByText('Rs 2,500.00')).toBeInTheDocument();

    const average = screen.getByText('Average receipt', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(average).getByText('Rs 1,166.67')).toBeInTheDocument();
    expect(within(average).getByText('Largest Rs 2,000.00')).toBeInTheDocument();

    const method = screen.getByText('Top method', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(method).getByText('Cash')).toBeInTheDocument();
    expect(within(method).getByText('Rs 3,000.00 (86% of collected)')).toBeInTheDocument();
  });

  it('shows a net outflow in a warning colour rather than as a plain figure', async () => {
    stub = stubFetch({
      ...LOG,
      'GET /api/payments/stats': dataResponse({ ...stats, collected: '0', paidOut: '800', net: '-800' }),
    });
    await openLog();

    const net = screen.getByText('Net cash flow', { selector: 'p' }).closest('div') as HTMLElement;
    // The colour sits on the figure; the amount inside it is set in pieces.
    expect(within(net).getByText(/800\.00/).closest('p')).toHaveClass('text-danger');
  });

  it('says there were no receipts instead of showing an average of nothing', async () => {
    stub = stubFetch({
      ...LOG,
      'GET /api/payments/stats': dataResponse({
        collected: '0',
        receipts: 0,
        averageReceipt: null,
        largestReceipt: null,
        paidOut: '0',
        payments: 0,
        net: '0',
        topMethod: null,
      }),
    });
    await openLog();

    const average = screen.getByText('Average receipt', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(average).getByText('—')).toBeInTheDocument();
    expect(within(average).getByText('No receipts')).toBeInTheDocument();
    expect(screen.getByText('Nothing collected')).toBeInTheDocument();
  });

  it('narrows to one route, and explains that suppliers are left out rather than showing a bare zero', async () => {
    stub = stubFetch({ ...LOG, 'GET /api/payments/stats': dataResponse({ ...stats, paidOut: '0', payments: 0 }) });
    await openLog();

    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    await waitFor(() => expect(lastRequest('/api/payments/stats')).toContain(`areaId=${AREA_ID}`));
    expect(lastRequest('/api/payments')).toContain(`areaId=${AREA_ID}`);

    // "Rs 0.00 paid to suppliers" would read as "nothing was paid" when the filter
    // is what ruled them out.
    const paidOut = screen.getByText('Paid to suppliers', { selector: 'p' }).closest('div') as HTMLElement;
    await waitFor(() => expect(within(paidOut).getByText('Suppliers are on no route')).toBeInTheDocument());
  });

  it('answers "today" for the band and the log together — the day collection', async () => {
    stub = stubFetch({ ...LOG });
    await openLog();

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = toIsoDate(new Date());
    await waitFor(() => expect(lastRequest('/api/payments/stats')).toContain(`dateFrom=${today}&dateTo=${today}`));
    expect(lastRequest('/api/payments')).toContain(`dateFrom=${today}&dateTo=${today}`);

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('Today')).toBeInTheDocument();
  });

  it('reads a day and a route together', async () => {
    stub = stubFetch({ ...LOG });
    await openLog();

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    await waitFor(() => {
      const url = lastRequest('/api/payments/stats');
      expect(url).toContain('dateFrom=');
      expect(url).toContain(`areaId=${AREA_ID}`);
    });

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => {
      expect(within(caption).getByText('Today')).toBeInTheDocument();
      expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument();
    });
  });

  it('keeps the direction filter out of the band, which shows both directions side by side', async () => {
    stub = stubFetch({ ...LOG });
    await openLog();

    await userEvent.selectOptions(screen.getByLabelText(/filter by party kind/i), 'SUPPLIER');

    await waitFor(() => expect(lastRequest('/api/payments')).toContain('partyType=SUPPLIER'));
    // Narrowed to supplier payments the band would read "Collected Rs 0" — correct,
    // and useless, since collected-versus-paid is what the filter chooses between.
    expect(lastRequest('/api/payments/stats')).not.toContain('partyType');
  });

  it('labels each customer payment with the route the customer is on', async () => {
    stub = stubFetch({ ...LOG });
    await openLog();

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Iqbal Town')).toBeInTheDocument();
  });

  it('does not put a route chip on a supplier, who has none', async () => {
    stub = stubFetch({
      ...LOG,
      'GET /api/payments': page([
        {
          ...customerRow,
          id: 'p2',
          partyType: 'SUPPLIER',
          partyId: SUPPLIER_ID,
          partyName: 'Metro Wholesale',
          areaName: null,
        },
      ]),
    });
    await openLog();

    const row = (await screen.findByText('Metro Wholesale')).closest('tr') as HTMLElement;
    expect(within(row).queryByText('Iqbal Town')).not.toBeInTheDocument();
  });

  it('keeps the log when only the band fails', async () => {
    stub = stubFetch({
      ...LOG,
      'GET /api/payments/stats': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));

    expect(await screen.findByText('Ali Traders')).toBeInTheDocument();
    expect(await screen.findByText('The figures could not be loaded.')).toBeInTheDocument();
  });
});

describe('PaymentsPage — payment log export', () => {
  const LOG = {
    ...BASE,
    'GET /api/payments': {
      status: 200,
      body: { data: [], meta: { total: 0, page: 1, pageSize: 15, pageCount: 1 } },
    },
    'GET /api/payments/stats': dataResponse({
      collected: '0',
      receipts: 0,
      averageReceipt: null,
      largestReceipt: null,
      paidOut: '0',
      payments: 0,
      net: '0',
      topMethod: null,
    }),
  };

  const open = async () => {
    stub = stubFetch({ ...LOG });
    renderWithProviders(<PaymentsPage />, { user: admin });
    await userEvent.click(await screen.findByRole('tab', { name: /payment log/i }));
    await screen.findByText('Collected', { selector: 'p' });
    return () => screen.getByRole('link', { name: /print/i }).getAttribute('href') ?? '';
  };

  it('offers Print, PDF and Excel on the log', async () => {
    const href = await open();

    expect(href()).toContain('/payments/export');
    expect(href()).toContain('format=pdf');
    expect(href()).toContain('inline=true');
    expect(screen.getByRole('button', { name: /^pdf$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^excel$/i })).toBeInTheDocument();
  });

  it('exports the list that is on the screen — the day and the route chosen', async () => {
    const href = await open();

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    await waitFor(() => {
      expect(href()).toContain(`areaId=${AREA_ID}`);
      expect(href()).toContain(`dateFrom=${toIsoDate(new Date())}`);
    });
  });

  it('carries the direction filter too, since the log shows it', async () => {
    const href = await open();

    await userEvent.selectOptions(screen.getByLabelText(/filter by party kind/i), 'SUPPLIER');

    await waitFor(() => expect(href()).toContain('partyType=SUPPLIER'));
  });
});

describe('PaymentsPage — recovery', () => {
  const lateRecovery = { status: 'LATE', overdueAmount: '8000.00', dueDate: '2026-10-08', daysLate: 10, paused: false };
  const lateAli = { ...ali, recovery: lateRecovery };
  const customers = (rows: unknown[]) => outstanding(rows, customerSummary);
  const lastCustomerCall = () => stub?.calls.filter((c) => c.key === 'GET /api/credits/customers').at(-1);

  const pauseUrl = `POST /api/customers/${CUSTOMER_ID}/reminders/pause`;
  const resumeUrl = `POST /api/customers/${CUSTOMER_ID}/reminders/resume`;
  const reminderResult = (paused: boolean) => dataResponse({ remindersPaused: paused, remindersResumedAt: null });

  it('shows Overdue, Due date and Days late columns and the status badge on customer rows only', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': customers([lateAli]),
      'GET /api/credits/suppliers': outstanding([{ ...metro, recovery: null }], supplierSummary),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    for (const name of ['Overdue', 'Due date', 'Days late']) {
      expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
    }
    expect(within(row).getByText('Late')).toBeInTheDocument();
    expect(within(row).getByText(/8,000\.00/)).toBeInTheDocument();
    expect(within(row).getByText(/^08.Oct.2026$/)).toBeInTheDocument();
    expect(within(row).getByText('10')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /supplier credits/i }));
    await screen.findByText('Metro Wholesale');
    for (const name of ['Overdue', 'Due date', 'Days late']) {
      expect(screen.queryByRole('columnheader', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByLabelText('Recovery')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Sort')).not.toBeInTheDocument();
    expect(screen.queryByText('Late')).not.toBeInTheDocument();
  });

  it('shows no badge and no overdue figures for a customer with nothing overdue', async () => {
    const clear = { status: 'CLEAR', overdueAmount: '0.00', dueDate: null, daysLate: 0, paused: false };
    stub = stubFetch({ ...BASE, 'GET /api/credits/customers': customers([{ ...ali, recovery: clear }]) });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).queryByText('Late')).not.toBeInTheDocument();
    expect(within(row).queryByText('Paused')).not.toBeInTheDocument();
    expect(within(row).queryByText(/^Rs\s?0\.00$/)).not.toBeInTheDocument();
  });

  it('sends recovery and sort from the new filters and resets to page 1', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': {
        status: 200,
        body: {
          data: [lateAli],
          meta: { total: 30, page: 1, pageSize: 15, pageCount: 2, summary: customerSummary },
        },
      },
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    await screen.findByText('Ali Traders');

    const recovery = screen.getByLabelText('Recovery');
    const sort = screen.getByLabelText('Sort');
    expect(within(recovery).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All owing',
      'Late',
      'Warning',
      'Needs a visit',
      'Paused',
    ]);
    expect(within(sort).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Biggest balance',
      'Most days late',
    ]);
    expect(lastCustomerCall()?.url).toContain('recovery=all');
    expect(lastCustomerCall()?.url).toContain('sort=balance');

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastCustomerCall()?.url).toContain('page=2'));

    await userEvent.selectOptions(recovery, 'needs_visit');
    await waitFor(() => {
      expect(lastCustomerCall()?.url).toContain('recovery=needs_visit');
      expect(lastCustomerCall()?.url).toContain('page=1');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastCustomerCall()?.url).toContain('page=2'));

    await userEvent.selectOptions(sort, 'daysLate');
    await waitFor(() => {
      expect(lastCustomerCall()?.url).toContain('sort=daysLate');
      expect(lastCustomerCall()?.url).toContain('recovery=needs_visit');
      expect(lastCustomerCall()?.url).toContain('page=1');
    });
  });

  it('offers Pause/Resume in the credits row actions with customers.manage', async () => {
    const pausedAli = { ...lateAli, recovery: { ...lateRecovery, paused: true } };
    const visitAli = { ...lateAli, recovery: { ...lateRecovery, status: 'NEEDS_VISIT' } };
    const clearAli = { ...ali, recovery: { ...lateRecovery, status: 'CLEAR', overdueAmount: '0.00', dueDate: null } };
    const notDueAli = { ...ali, recovery: { ...lateRecovery, status: 'NOT_DUE', overdueAmount: '0.00' } };
    const rows = [
      lateAli,
      { ...pausedAli, partyId: 'p-paused', name: 'Paused Pervez' },
      { ...visitAli, partyId: 'p-visit', name: 'Visit Vaseem' },
      { ...clearAli, partyId: 'p-clear', name: 'Clear Chand' },
      { ...notDueAli, partyId: 'p-notdue', name: 'Fresh Farid' },
    ];
    stub = stubFetch({ ...BASE, 'GET /api/credits/customers': customers(rows) });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement;
    const late = await rowOf('Ali Traders');
    expect(within(late).getByRole('button', { name: 'Pause reminders for Ali Traders' })).toBeInTheDocument();
    expect(within(late).queryByRole('button', { name: /^resume/i })).not.toBeInTheDocument();

    const paused = await rowOf('Paused Pervez');
    expect(within(paused).getByText('Paused')).toBeInTheDocument();
    expect(within(paused).getByRole('button', { name: 'Resume reminders for Paused Pervez' })).toBeInTheDocument();
    expect(within(paused).queryByRole('button', { name: /^pause/i })).not.toBeInTheDocument();

    const visit = await rowOf('Visit Vaseem');
    expect(within(visit).getByText('Needs a visit')).toBeInTheDocument();
    expect(within(visit).getByRole('button', { name: 'Resume reminders for Visit Vaseem' })).toBeInTheDocument();

    // Nothing is overdue, so there is nothing to pause or resume.
    const clear = await rowOf('Clear Chand');
    expect(within(clear).queryByRole('button', { name: /reminders/i })).not.toBeInTheDocument();
    // Not due yet can still be paused, ahead of the first reminder.
    const notDue = await rowOf('Fresh Farid');
    expect(within(notDue).getByRole('button', { name: 'Pause reminders for Fresh Farid' })).toBeInTheDocument();
  });

  it('hides Pause/Resume without customers.manage', async () => {
    const viewer = staffUser({ permissions: [PERMISSIONS.CREDITS_VIEW, PERMISSIONS.PAYMENTS_VIEW] });
    stub = stubFetch({
      ...BASE,
      'GET /api/auth/me': dataResponse(viewer),
      'GET /api/credits/customers': customers([lateAli]),
    });
    renderWithProviders(<PaymentsPage />, { user: viewer });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Late')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /reminders/i })).not.toBeInTheDocument();
  });

  it('pauses from the row, then reloads the list', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': customers([lateAli]),
      [pauseUrl]: reminderResult(true),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Pause reminders for Ali Traders' }));

    await waitFor(() => expect(stub?.calls.some((c) => c.key === pauseUrl)).toBe(true));
    // ['credits'] is invalidated, so the open list is asked for again.
    await waitFor(() =>
      expect(stub?.calls.filter((c) => c.key === 'GET /api/credits/customers').length).toBeGreaterThan(1),
    );
  });

  it('resumes from the row', async () => {
    const pausedAli = { ...lateAli, recovery: { ...lateRecovery, paused: true } };
    stub = stubFetch({
      ...BASE,
      'GET /api/credits/customers': customers([pausedAli]),
      [resumeUrl]: reminderResult(false),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: 'Resume reminders for Ali Traders' }));

    await waitFor(() => expect(stub?.calls.some((c) => c.key === resumeUrl)).toBe(true));
  });
});

describe('PaymentsPage — Deposit', () => {
  it('offers Deposit beside the customer reminders, and it leads to the Deposit page', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const link = await screen.findByRole('link', { name: /^deposit$/i });
    expect(link).toHaveAttribute('href', '/payments/deposit');
  });

  it('leaves it out for someone who may not receive customer payments', async () => {
    const viewer = staffUser({ permissions: [PERMISSIONS.CREDITS_VIEW, PERMISSIONS.PAYMENTS_VIEW] });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(viewer) });
    renderWithProviders(<PaymentsPage />, { user: viewer });

    await screen.findByText('Ali Traders');
    expect(screen.queryByRole('link', { name: /deposit/i })).not.toBeInTheDocument();
  });

  it('is for customers: a supplier is paid, not deposited', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<PaymentsPage />, { user: admin });
    await screen.findByRole('link', { name: /^deposit$/i });

    await userEvent.click(screen.getByRole('tab', { name: /supplier credits/i }));
    await screen.findByText('Metro Wholesale');

    expect(screen.queryByRole('link', { name: /deposit/i })).not.toBeInTheDocument();
  });
});
