import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { DepositPage } from './deposit-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner' });

const ALI = '11111111-1111-4111-8111-111111111111';
const BILAL = '22222222-2222-4222-8222-222222222222';
const CHAUDHRY = '33333333-3333-4333-8333-333333333333';
const IMRAN = '55555555-5555-4555-8555-555555555555';
const MEEZAN = '61111111-1111-4111-8111-111111111111';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 } },
});

const customer = (id: string, name: string, address: string) => ({ id, name, phone: '03001234567', address, creditLimit: null });

const ledger = (id: string, name: string, balance: string) =>
  dataResponse({
    partyId: id,
    name,
    phone: null,
    balance,
    creditLimit: null,
    storedOpeningBalance: balance,
    ledgerOpeningBalance: balance,
    reconciles: true,
    recovery: null,
    entries: [],
    entryCount: 0,
  });

const methods = (rows: { name: string; isCash: boolean }[]): StubResponse => ({
  status: 200,
  body: {
    data: rows.map((row) => ({ id: `m-${row.name}`, ...row, active: true, usageCount: 0 })),
    meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 },
  },
});

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
  'GET /api/customers': page([
    customer(ALI, 'Ali Traders', 'Shop 14, Iqbal Town'),
    customer(BILAL, 'Bilal Store', 'Main Bazaar'),
    customer(CHAUDHRY, 'Chaudhry Mart', 'Gulberg'),
  ]),
  'GET /api/payments/receivers': dataResponse({ bookers: [{ id: IMRAN, name: 'Imran Yousaf', routes: [] }], suggestedId: null }),
  'GET /api/payment-methods': methods([
    { name: 'Cash', isCash: true },
    { name: 'Bank', isCash: false },
  ]),
  'GET /api/bank-accounts': dataResponse([
    {
      id: MEEZAN,
      bankName: 'Meezan Bank',
      accountTitle: 'Naimat Traders',
      accountNumber: '0123456789',
      iban: null,
      isDefault: true,
      active: true,
      createdAt: '2026-08-01T09:00:00.000Z',
      updatedAt: '2026-08-01T09:00:00.000Z',
    },
  ]),
  [`GET /api/credits/customers/${ALI}/ledger`]: ledger(ALI, 'Ali Traders', '10000'),
  [`GET /api/credits/customers/${BILAL}/ledger`]: ledger(BILAL, 'Bilal Store', '3200'),
  [`GET /api/credits/customers/${CHAUDHRY}/ledger`]: ledger(CHAUDHRY, 'Chaudhry Mart', '0'),
};

const row = (index: number, customerId: string, customerName: string, amount: string, balanceBefore: string, balanceAfter: string) => ({
  index,
  paymentId: `p${index}`,
  customerId,
  customerName,
  amount,
  reference: null,
  balanceBefore,
  balanceAfter,
  leavesAdvance: Number(balanceAfter) < 0,
});

const recorded = {
  batchId: 'b',
  replayed: false,
  count: 3,
  total: '6200',
  rows: [
    row(0, ALI, 'Ali Traders', '2500', '10000', '7500'),
    row(1, BILAL, 'Bilal Store', '3200', '3200', '0'),
    row(2, CHAUDHRY, 'Chaudhry Mart', '500', '0', '-500'),
  ],
};

const render = (routes: Record<string, StubResponse | (() => StubResponse)> = {}) => {
  stub = stubFetch({ ...BASE, ...routes });
  return renderWithProviders(<DepositPage />, { user: admin });
};

const posts = () => stub?.calls.filter((call) => call.key === 'POST /api/payments/deposit') ?? [];
const sent = (index = 0) => posts()[index]?.body as Record<string, unknown>;

/** Adds a customer the way a person does: type part of the name, take the row. */
async function add(term: string, name: RegExp) {
  const box = await screen.findByRole('combobox', { name: /add a customer/i });
  await userEvent.click(box);
  await userEvent.type(box, term);
  await userEvent.click(await screen.findByRole('option', { name }));
}

/** Types an amount into the row for the nth customer added. */
async function amount(n: number, value: string) {
  const box = await screen.findByLabelText(`Customer ${n} amount`);
  await userEvent.clear(box);
  await userEvent.type(box, value);
}

const record = () => userEvent.click(screen.getByRole('button', { name: /^record deposit/i }));

describe('DepositPage — choosing customers', () => {
  it('starts empty, and cannot be recorded until a customer is added', async () => {
    render();

    expect(await screen.findByText(/nobody added yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^record deposit$/i })).toBeDisabled();
  });

  it('adds a customer as a row that shows what they owe, and stops offering them', async () => {
    render();

    await add('ali', /ali traders/i);

    const line = (await screen.findByLabelText('Customer 1 amount')).closest('tr') as HTMLElement;
    expect(within(line).getByText('Ali Traders')).toBeInTheDocument();
    expect(await within(line).findByText(/10,000\.00/)).toBeInTheDocument();

    // Added once: the box no longer finds them.
    const box = screen.getByRole('combobox', { name: /add a customer/i });
    await userEvent.click(box);
    await userEvent.type(box, 'ali');
    expect(await screen.findByText(/no customer matches/i)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /ali traders/i })).not.toBeInTheDocument();
  });

  it('removes a customer', async () => {
    render();
    await add('ali', /ali traders/i);
    await add('bilal', /bilal store/i);

    await userEvent.click(screen.getByRole('button', { name: /remove ali traders/i }));

    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Customer 1 amount').closest('tr')).toHaveTextContent('Bilal Store');
  });
});

describe('DepositPage — what is being received', () => {
  it('adds up the amounts, and says how far they are from the cash handed in', async () => {
    render();
    await add('ali', /ali traders/i);
    await add('bilal', /bilal store/i);
    await amount(1, '2500');
    await amount(2, '3200');

    const summary = screen.getByText(/total received/i).closest('div') as HTMLElement;
    expect(within(summary).getByText(/5,700\.00/)).toBeInTheDocument();

    const handedIn = screen.getByLabelText(/^handed in/i);
    await userEvent.type(handedIn, '6000');
    expect(screen.getByText(/300\.00 short of what was handed in/i)).toBeInTheDocument();

    await userEvent.clear(handedIn);
    await userEvent.type(handedIn, '5700');
    expect(screen.getByText(/matches what was handed in/i)).toBeInTheDocument();

    await userEvent.clear(handedIn);
    await userEvent.type(handedIn, '5000');
    expect(screen.getByText(/700\.00 more than was handed in/i)).toBeInTheDocument();
  });

  it('never stops the deposit over the handed-in figure', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await amount(1, '2500');
    await userEvent.type(screen.getByLabelText(/^handed in/i), '9999');

    await record();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sent()).not.toHaveProperty('handedIn');
  });

  it('warns on a row that is more than the customer owes, and says what it leaves', async () => {
    render();
    await add('bilal', /bilal store/i);
    const line = (await screen.findByLabelText('Customer 1 amount')).closest('tr') as HTMLElement;
    await within(line).findByText(/3,200\.00/);

    await amount(1, '5000');

    expect(within(line).getByText(/leaves an advance of .*1,800\.00/i)).toBeInTheDocument();
  });
});

describe('DepositPage — recording', () => {
  it('sends one request with the batch id, what the rows share, and every row', async () => {
    const batchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(batchId);
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await add('bilal', /bilal store/i);
    await amount(1, '2500');
    await userEvent.type(screen.getByLabelText('Customer 1 reference'), 'CHQ-1');
    await amount(2, '3200');
    const receivedBy = await screen.findByLabelText(/^received by$/i);
    await waitFor(() => expect(within(receivedBy).getAllByRole('option')).toHaveLength(2));
    await userEvent.selectOptions(receivedBy, 'Imran Yousaf');

    await record();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sent()).toEqual({
      batchId,
      paymentMethod: 'Cash',
      receivedById: IMRAN,
      rows: [
        { customerId: ALI, amount: '2500', reference: 'CHQ-1' },
        { customerId: BILAL, amount: '3200', reference: null },
      ],
    });
  });

  it('names nobody when no booker is chosen: money paid at the shop', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await amount(1, '100');

    await record();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sent()).not.toHaveProperty('receivedById');
  });

  it('asks for the bank account when the method is not cash, and sends it', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await amount(1, '100');
    const method = await screen.findByLabelText(/^payment method$/i);
    await waitFor(() => expect(method).toHaveValue('Cash'));
    expect(screen.queryByLabelText(/^bank account$/i)).not.toBeInTheDocument();

    await userEvent.selectOptions(method, 'Bank');
    const account = await screen.findByLabelText(/^bank account$/i);
    await waitFor(() => expect(account).toHaveValue(MEEZAN));
    await record();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(sent()).toMatchObject({ paymentMethod: 'Bank', bankAccountId: MEEZAN });
  });

  it('shows what was recorded, with each customer’s new balance', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await amount(1, '2500');

    await record();

    expect(await screen.findByRole('heading', { name: /deposit recorded for 3 customers/i })).toBeInTheDocument();
    const ali = screen.getByRole('rowheader', { name: 'Ali Traders' }).closest('tr') as HTMLElement;
    expect(within(ali).getByText(/7,500\.00/)).toBeInTheDocument();
    const bilal = screen.getByRole('rowheader', { name: 'Bilal Store' }).closest('tr') as HTMLElement;
    expect(within(bilal).getByText(/settled/i)).toBeInTheDocument();
    const chaudhry = screen.getByRole('rowheader', { name: 'Chaudhry Mart' }).closest('tr') as HTMLElement;
    expect(within(chaudhry).getByText(/advance of .*500\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/6,200\.00/)).toBeInTheDocument();
  });

  it('says so when the deposit had already been recorded', async () => {
    render({ 'POST /api/payments/deposit': dataResponse({ ...recorded, replayed: true }, 200) });
    await add('ali', /ali traders/i);
    await amount(1, '2500');

    await record();

    expect(await screen.findByRole('heading', { name: /already recorded/i })).toBeInTheDocument();
    expect(screen.getByText(/nothing was added again/i)).toBeInTheDocument();
  });

  it('does not record the deposit when Enter is pressed in an amount box', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    const box = await screen.findByLabelText('Customer 1 amount');

    await userEvent.type(box, '2500{Enter}');

    expect(posts()).toHaveLength(0);
    expect(box).toHaveValue('2500');
  });

  it('starts another deposit with a new batch id, so it is not mistaken for the last one', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await amount(1, '100');
    await record();
    await userEvent.click(await screen.findByRole('button', { name: /record another deposit/i }));

    await add('bilal', /bilal store/i);
    await amount(1, '200');
    await record();

    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(sent(0).batchId).not.toBe(sent(1).batchId);
  });
});

describe('DepositPage — when the server says no, or does not answer', () => {
  it('puts a refusal on the row it is about, and records nothing', async () => {
    render({
      'POST /api/payments/deposit': errorResponse(422, 'VALIDATION_ERROR', 'One row needs attention. Nothing was recorded — fix it and send the deposit again.', {
        'rows.1.customerId': ['That customer is inactive, so a payment cannot be recorded against them.'],
      }),
    });
    await add('ali', /ali traders/i);
    await add('bilal', /bilal store/i);
    await amount(1, '100');
    await amount(2, '100');

    await record();

    expect(await screen.findByText(/one row needs attention\. nothing was recorded/i)).toBeInTheDocument();
    const second = screen.getByLabelText('Customer 2 amount').closest('tr') as HTMLElement;
    expect(within(second).getByText(/customer is inactive/i)).toBeInTheDocument();
    const first = screen.getByLabelText('Customer 1 amount').closest('tr') as HTMLElement;
    expect(within(first).queryByText(/customer is inactive/i)).not.toBeInTheDocument();
  });

  it('presses once: a second press while it is being recorded sends nothing more', async () => {
    render({ 'POST /api/payments/deposit': { status: 201, body: { data: recorded }, delay: 200 } });
    await add('ali', /ali traders/i);
    await amount(1, '100');
    const button = screen.getByRole('button', { name: /^record deposit/i });

    await userEvent.click(button);
    await userEvent.click(button);
    await userEvent.dblClick(button);

    await screen.findByRole('heading', { name: /deposit recorded for/i });
    expect(posts()).toHaveLength(1);
  });

  it('sends the same batch id again when a failed attempt is retried, so it cannot be received twice', async () => {
    let attempt = 0;
    render({
      'POST /api/payments/deposit': () => (attempt++ === 0 ? errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.') : dataResponse(recorded, 201)),
    });
    await add('ali', /ali traders/i);
    await amount(1, '100');

    await record();
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
    await record();

    await screen.findByRole('heading', { name: /deposit recorded for/i });
    expect(posts()).toHaveLength(2);
    expect(sent(0).batchId).toBe(sent(1).batchId);
  });

  it('wants an amount on every row before anything is sent', async () => {
    render({ 'POST /api/payments/deposit': dataResponse(recorded, 201) });
    await add('ali', /ali traders/i);
    await add('bilal', /bilal store/i);
    await amount(1, '100');

    await record();

    expect(await screen.findByText(/amount is required/i)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });
});
