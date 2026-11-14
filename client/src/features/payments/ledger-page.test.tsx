import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { PERMISSIONS } from '@/features/auth/permissions';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { LedgerPage } from './ledger-page';

/**
 * The ledger used to be a modal opened from the payments screen, so its
 * behaviour was asserted through `payments-page.test.tsx`. It is a route of its
 * own now; these are the same guarantees, tested where the code lives.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';

const business = dataResponse({
  id: 'b1',
  name: 'Naimat Traders',
  currency: 'PKR',
  defaultPaymentMethod: 'Cash',
});

const ledgerBody = {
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
};

const base = (ledger: unknown, id = CUSTOMER_ID, party: 'customers' | 'suppliers' = 'customers'): RouteMap => ({
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': business,
  [`GET /api/credits/${party}/${id}/ledger`]: dataResponse(ledger),
});

function renderLedger(
  routes: RouteMap,
  {
    user = admin,
    partyType = 'customer',
    partyId = CUSTOMER_ID,
  }: { user?: typeof admin | typeof staff; partyType?: string; partyId?: string } = {},
) {
  stub = stubFetch(routes);
  return renderWithProviders(
    <Routes>
      <Route path="/ledger/:partyType/:partyId" element={<LedgerPage />} />
    </Routes>,
    { user, route: `/ledger/${partyType}/${partyId}` },
  );
}

describe('LedgerPage', () => {
  it('shows the running balance the server computed, newest first', async () => {
    renderLedger(base(ledgerBody));

    // Scoped to the table: "Opening balance" is also a headline tile label.
    const table = (await screen.findByText('Payment')).closest('table') as HTMLElement;
    expect(within(table).getByText('Opening balance')).toBeInTheDocument();

    const [paymentRow, openingRow] = within(table).getAllByRole('row').slice(1);
    expect(paymentRow).toHaveTextContent('2,500.00');
    expect(within(paymentRow as HTMLElement).getByText(/7,500\.00/)).toBeInTheDocument();
    expect(within(openingRow as HTMLElement).getAllByText(/10,000\.00/)).toHaveLength(2);

    expect(screen.getByText('Reconciled')).toBeInTheDocument();
  });

  it('calls a purchase a purchase on a supplier’s ledger, not an invoice', async () => {
    // Stored as an INVOICE entry — it is the supplier's invoice to the shop — but
    // "Invoice" on a supplier's page reads as one of the shop's own sales.
    const SUPPLIER_ID = '99999999-9999-4999-8999-999999999999';
    renderLedger(
      base(
        {
          ...ledgerBody,
          partyId: SUPPLIER_ID,
          name: 'Punjab Mills',
          balance: '115000',
          entryCount: 1,
          entries: [
            {
              id: 'e9',
              type: 'INVOICE',
              amount: '115000',
              runningBalance: '115000',
              referenceType: 'PURCHASE',
              referenceId: 'm1',
              invoiceNumber: null,
              notes: 'Purchase · Basmati Rice 5kg · 50 bag',
              createdByName: 'Owner',
              createdAt: '2026-09-03T10:00:00.000Z',
            },
          ],
        },
        SUPPLIER_ID,
        'suppliers',
      ),
      { partyType: 'supplier', partyId: SUPPLIER_ID },
    );

    const row = (await screen.findByText(/Purchase · Basmati Rice/)).closest('tr') as HTMLElement;
    expect(within(row).getByText('Purchase', { exact: true })).toBeInTheDocument();
    expect(within(row).queryByText('Invoice')).not.toBeInTheDocument();
  });

  it('names the party it belongs to', async () => {
    renderLedger(base(ledgerBody));
    expect(await screen.findByRole('heading', { name: 'Ali Traders' })).toBeInTheDocument();
  });

  it('warns when the stored opening balance disagrees with its history', async () => {
    renderLedger(base({ ...ledgerBody, storedOpeningBalance: '999', reconciles: false }));

    expect(await screen.findByText(/does not match this history/i)).toBeInTheDocument();
    expect(screen.queryByText('Reconciled')).not.toBeInTheDocument();
  });

  it('explains an empty ledger rather than showing a blank panel', async () => {
    renderLedger(
      base({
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
    );

    expect(await screen.findByText('No ledger entries yet')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    renderLedger({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      [`GET /api/credits/customers/${CUSTOMER_ID}/ledger`]: errorResponse(
        404,
        'NOT_FOUND',
        'That customer was not found.',
      ),
    });

    expect(await screen.findByText('That customer was not found.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('offers receiving and adjusting to an administrator', async () => {
    renderLedger(base(ledgerBody));

    expect(await screen.findByRole('button', { name: /receive/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /adjust/i })).toBeInTheDocument();
  });

  it('lets Staff receive a customer payment but not adjust a balance', async () => {
    renderLedger({ ...base(ledgerBody), 'GET /api/auth/me': dataResponse(staff) }, { user: staff });

    expect(await screen.findByRole('button', { name: /receive/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /adjust/i })).not.toBeInTheDocument();
  });

  it('hides supplier payment from Staff, which the server also refuses', async () => {
    renderLedger(
      {
        'GET /api/auth/me': dataResponse(staff),
        'GET /api/business': business,
        [`GET /api/credits/suppliers/${SUPPLIER_ID}/ledger`]: dataResponse({
          ...ledgerBody,
          partyId: SUPPLIER_ID,
          name: 'Metro Wholesale',
          creditLimit: null,
        }),
      },
      { user: staff, partyType: 'supplier', partyId: SUPPLIER_ID },
    );

    await screen.findByRole('heading', { name: 'Metro Wholesale' });
    expect(screen.queryByRole('button', { name: /^pay$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /adjust/i })).not.toBeInTheDocument();
  });
});

describe('LedgerPage — account statement', () => {
  const printLink = () => screen.getByRole('link', { name: /print/i }) as HTMLAnchorElement;

  it('offers to print or save the statement of a customer', async () => {
    renderLedger(base(ledgerBody));

    await screen.findByText('Account statement');
    // Print opens the inline PDF — the browser's own print preview.
    const href = printLink().getAttribute('href') ?? '';
    expect(href).toContain(`/credits/customers/${CUSTOMER_ID}/ledger/export`);
    expect(href).toContain('format=pdf');
    expect(href).toContain('inline=true');
    expect(screen.getByRole('button', { name: /pdf/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /excel/i })).toBeInTheDocument();
  });

  it('covers the whole history until dates are chosen, and says so', async () => {
    renderLedger(base(ledgerBody));

    await screen.findByText('Account statement');
    expect(screen.getByText(/whole history/i)).toBeInTheDocument();
    expect(printLink().getAttribute('href')).not.toContain('dateFrom');
  });

  it('carries the chosen period into the document', async () => {
    renderLedger(base(ledgerBody));

    await screen.findByText('Account statement');
    await userEvent.click(screen.getByRole('button', { name: 'This month' }));

    const href = printLink().getAttribute('href') ?? '';
    expect(href).toContain('dateFrom=');
    expect(href).toContain('dateTo=');
    expect(screen.getByText(/only the dates chosen/i)).toBeInTheDocument();
  });

  it('points a supplier’s statement at the supplier endpoint', async () => {
    renderLedger(
      base(
        { ...ledgerBody, partyId: SUPPLIER_ID, name: 'Metro Wholesale', creditLimit: null },
        SUPPLIER_ID,
        'suppliers',
      ),
      { partyType: 'supplier', partyId: SUPPLIER_ID },
    );

    await screen.findByText('Account statement');
    expect(printLink().getAttribute('href')).toContain(`/credits/suppliers/${SUPPLIER_ID}/ledger/export`);
    expect(screen.getByText(/this supplier’s account/i)).toBeInTheDocument();
  });
});

describe('LedgerPage — recovery', () => {
  const detail = {
    status: 'LATE',
    overdueAmount: '4000.00',
    dueDate: '2026-10-08',
    daysLate: 8,
    paused: false,
    clockDate: '2026-10-01',
    nextReminder: { step: 2, date: '2026-10-16' },
    maxReminders: 6,
  };
  const withRecovery = (recovery: unknown) => ({ ...ledgerBody, recovery });
  const pauseKey = `POST /api/customers/${CUSTOMER_ID}/reminders/pause`;
  const resumeKey = `POST /api/customers/${CUSTOMER_ID}/reminders/resume`;
  const reminderResult = (paused: boolean) => dataResponse({ remindersPaused: paused, remindersResumedAt: null });
  const viewer = staffUser({ permissions: [PERMISSIONS.CREDITS_VIEW, PERMISSIONS.PAYMENTS_RECEIVE] });

  it('shows the status, overdue amount, due date and next reminder on a customer ledger', async () => {
    renderLedger(base(withRecovery(detail)));

    expect(await screen.findByText(/^Next reminder: 2 of 6 on 16.Oct.2026$/)).toBeInTheDocument();
    const status = screen.getByText('Recovery').closest('div') as HTMLElement;
    expect(within(status).getByText('Late')).toBeInTheDocument();
    expect(within(screen.getByText('Overdue').closest('div') as HTMLElement).getByText(/4,000\.00/)).toBeInTheDocument();
    const due = screen.getByText('Due date').closest('div') as HTMLElement;
    expect(within(due).getByText(/^08.Oct.2026$/)).toBeInTheDocument();
    expect(within(due).getByText('8 days late')).toBeInTheDocument();
  });

  it('says why no reminder is coming when the customer is paused or needs a visit', async () => {
    const first = renderLedger(base(withRecovery({ ...detail, paused: true, nextReminder: null })));
    expect(await screen.findByText('Reminders are paused.')).toBeInTheDocument();
    first.unmount();
    stub?.restore();

    renderLedger(base(withRecovery({ ...detail, status: 'NEEDS_VISIT', nextReminder: null })));
    expect(await screen.findByText(/All 6 reminders have gone out/)).toBeInTheDocument();
  });

  it('shows no recovery block when recovery is null (a supplier) or the customer is clear', async () => {
    const first = renderLedger(base(withRecovery(null)));
    await screen.findByRole('heading', { name: 'Ali Traders' });
    expect(screen.queryByText('Recovery')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reminders/i })).not.toBeInTheDocument();
    first.unmount();
    stub?.restore();

    renderLedger(
      base(withRecovery({ ...detail, status: 'CLEAR', overdueAmount: '0.00', dueDate: null, daysLate: 0, nextReminder: null })),
    );
    await screen.findByRole('heading', { name: 'Ali Traders' });
    expect(screen.queryByText('Recovery')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reminders/i })).not.toBeInTheDocument();
  });

  it('pauses and resumes from the ledger page, only with customers.manage', async () => {
    let current: Record<string, unknown> = detail;
    renderLedger({
      ...base(detail),
      [`GET /api/credits/customers/${CUSTOMER_ID}/ledger`]: () => dataResponse(withRecovery(current)),
      [pauseKey]: () => {
        current = { ...detail, paused: true, nextReminder: null };
        return reminderResult(true);
      },
      [resumeKey]: () => {
        current = detail;
        return reminderResult(false);
      },
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Pause reminders' }));
    await waitFor(() => expect(stub?.calls.some((c) => c.key === pauseKey)).toBe(true));

    // The ledger is read again, so the page now offers the way back.
    await userEvent.click(await screen.findByRole('button', { name: 'Resume reminders' }));
    await waitFor(() => expect(stub?.calls.some((c) => c.key === resumeKey)).toBe(true));
    expect(await screen.findByRole('button', { name: 'Pause reminders' })).toBeInTheDocument();
  });

  it('offers Resume to a customer who needs a visit', async () => {
    renderLedger(base(withRecovery({ ...detail, status: 'NEEDS_VISIT', nextReminder: null })));
    expect(await screen.findByRole('button', { name: 'Resume reminders' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause reminders' })).not.toBeInTheDocument();
  });

  it('shows the status to someone without customers.manage, but not the buttons', async () => {
    renderLedger({ ...base(withRecovery(detail)), 'GET /api/auth/me': dataResponse(viewer) }, { user: viewer });

    expect(await screen.findByText(/^Next reminder: 2 of 6 on 16.Oct.2026$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reminders/i })).not.toBeInTheDocument();
  });
});
