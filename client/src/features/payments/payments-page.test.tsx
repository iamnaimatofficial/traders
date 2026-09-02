import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { PaymentsPage } from './payments-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = { id: 'u1', name: 'Owner', email: 'owner@naimat.test', role: 'ADMIN' as const };
const staff = { id: 'u2', name: 'Sara', email: 'sara@naimat.test', role: 'STAFF' as const };

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';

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
  balance: '10000',
  creditLimit: '50000',
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
};

const metro = {
  partyId: SUPPLIER_ID,
  name: 'Metro Wholesale',
  contact: 'Imran',
  balance: '40000',
  creditLimit: null,
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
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
    expect(within(row).getByText('03001234567')).toBeInTheDocument();

    const tile = screen.getByText('Total receivable').closest('div') as HTMLElement;
    await waitFor(() => expect(within(tile).getByText(/10,000\.00/)).toBeInTheDocument());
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
    // Reading the ledger stays available.
    expect(within(row).getByRole('button', { name: /ledger/i })).toBeInTheDocument();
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

describe('PaymentsPage — ledger', () => {
  const ledger = dataResponse({
    partyId: CUSTOMER_ID,
    name: 'Ali Traders',
    balance: '7500',
    creditLimit: '50000',
    storedOpeningBalance: '10000',
    ledgerOpeningBalance: '10000',
    reconciles: true,
    entryCount: 2,
    entries: [
      {
        id: 'e2',
        type: 'PAYMENT',
        amount: '-2500',
        runningBalance: '7500',
        referenceType: 'PAYMENT',
        referenceId: 'p1',
        invoiceNumber: null,
        notes: 'Payment · CHQ-4471',
        createdByName: 'Owner',
        createdAt: '2026-09-02T10:00:00.000Z',
      },
      {
        id: 'e1',
        type: 'OPENING_BALANCE',
        amount: '10000',
        runningBalance: '10000',
        referenceType: 'CUSTOMER',
        referenceId: CUSTOMER_ID,
        invoiceNumber: null,
        notes: 'Carried in from previous records',
        createdByName: 'Owner',
        createdAt: '2026-09-01T09:00:00.000Z',
      },
    ],
  });

  it('shows the running balance the server computed, newest first', async () => {
    stub = stubFetch({ ...BASE, [`GET /api/credits/customers/${CUSTOMER_ID}/ledger`]: ledger });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /ledger/i }));

    // Scoped to the table: "Opening balance" is also a label in the header panel.
    const table = (await screen.findByText('Payment')).closest('table') as HTMLElement;
    expect(within(table).getByText('Opening balance')).toBeInTheDocument();

    // Newest first, each row carrying the balance the server computed for it.
    const [paymentRow, openingRow] = within(table).getAllByRole('row').slice(1);
    expect(paymentRow).toHaveTextContent('2,500.00');
    expect(within(paymentRow as HTMLElement).getByText(/7,500\.00/)).toBeInTheDocument();
    expect(within(openingRow as HTMLElement).getAllByText(/10,000\.00/)).toHaveLength(2);

    expect(screen.getByText('Reconciled')).toBeInTheDocument();
  });

  it('warns when the stored opening balance disagrees with its history', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET /api/credits/customers/${CUSTOMER_ID}/ledger`]: dataResponse({
        ...(ledger.body as { data: Record<string, unknown> }).data,
        storedOpeningBalance: '999',
        reconciles: false,
      }),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /ledger/i }));

    expect(await screen.findByText(/does not match this history/i)).toBeInTheDocument();
    expect(screen.queryByText('Reconciled')).not.toBeInTheDocument();
  });

  it('explains an empty ledger rather than showing a blank panel', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET /api/credits/customers/${CUSTOMER_ID}/ledger`]: dataResponse({
        partyId: CUSTOMER_ID,
        name: 'Ali Traders',
        balance: '0',
        creditLimit: null,
        storedOpeningBalance: '0',
        ledgerOpeningBalance: '0',
        reconciles: true,
        entryCount: 0,
        entries: [],
      }),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /ledger/i }));

    expect(await screen.findByText('No ledger entries yet')).toBeInTheDocument();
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
});
