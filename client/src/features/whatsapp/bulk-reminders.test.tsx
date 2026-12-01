import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { PaymentsPage } from '@/features/payments/payments-page';
import type { BulkReminderResult } from './whatsapp.api';

/**
 * Reminding the whole Customer credits list.
 *
 * One press reaches many people, so what is checked is the care around it: nothing
 * is queued until the person has seen who is included and who is not, the button
 * names the count, and the request carries exactly the filters the list is showing.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });
const noWhatsApp = administrator({
  id: 'u3',
  name: 'Cautious',
  email: 'c@naimat.test',
  permissions: Object.values(PERMISSIONS).filter((permission) => permission !== PERMISSIONS.WHATSAPP_SEND),
});

const AREA_ID = '44444444-4444-4444-8444-444444444444';

const ali = {
  partyId: '11111111-1111-4111-8111-111111111111',
  name: 'Ali Traders',
  contact: '03001234567',
  address: 'Shop 14, Iqbal Town',
  areaName: 'Iqbal Town',
  balance: '10000',
  creditLimit: null,
  active: true,
  lastMovementAt: '2026-09-01T09:00:00.000Z',
};
const metro = { ...ali, partyId: '22222222-2222-4222-8222-222222222222', name: 'Metro Wholesale', contact: 'Imran', areaName: null };

const outstanding = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: {
    data: rows,
    meta: {
      total: rows.length,
      page: 1,
      pageSize: 15,
      pageCount: 1,
      summary: { totalOutstanding: '10000', totalAdvance: '0', partiesOwing: rows.length, partiesInAdvance: 0 },
    },
  },
});

const status = (enabled: boolean) =>
  dataResponse({ enabled, state: enabled ? 'CONNECTED' : 'DISABLED', qr: null, phone: null, connectedAt: null, message: null, retryInSeconds: null, attempts: null });

const BASE = (user = admin, enabled = true): RouteMap => ({
  'GET /api/auth/me': dataResponse(user),
  'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
  'GET /api/credits/customers': outstanding([ali]),
  'GET /api/credits/suppliers': outstanding([metro]),
  'GET /api/recovery-areas': {
    status: 200,
    body: {
      data: [{ id: AREA_ID, name: 'Iqbal Town', routeDay: 'MONDAY', notes: null, active: true, customerCount: 1 }],
      meta: { total: 1, page: 1, pageSize: 100, pageCount: 1 },
    },
  },
  'GET /api/whatsapp/status': status(enabled),
});

const result = (overrides: Partial<BulkReminderResult> = {}): BulkReminderResult => ({
  dryRun: true,
  matched: 12,
  queued: 9,
  alreadyWaiting: 1,
  skipped: [
    { customerId: 'c1', name: 'No Number Store', reason: 'No phone number on file.' },
    { customerId: 'c2', name: 'Quiet Co', reason: 'Marked “Don’t message”.' },
  ],
  truncated: false,
  ...overrides,
});

const bulkCalls = () => stub?.calls.filter((call) => call.key === 'POST /api/whatsapp/reminders/bulk') ?? [];
const openDialog = async () => {
  // The button waits on the status check; allow for a slow machine.
  await userEvent.click(await screen.findByRole('button', { name: /send reminders/i }, { timeout: 8000 }));
  return screen.findByRole('dialog');
};

describe('Send reminders on the Customer credits list', () => {
  it('is offered where WhatsApp is on', async () => {
    stub = stubFetch(BASE());
    renderWithProviders(<PaymentsPage />, { user: admin });

    expect(await screen.findByRole('button', { name: /send reminders/i }, { timeout: 8000 })).toBeInTheDocument();
  });

  it('is not offered when WhatsApp is off, or to someone who may not send', async () => {
    stub = stubFetch(BASE(admin, false));
    const off = renderWithProviders(<PaymentsPage />, { user: admin });
    await screen.findByText('Ali Traders');
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(true));
    expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
    off.unmount();
    stub.restore();

    stub = stubFetch(BASE(noWhatsApp));
    renderWithProviders(<PaymentsPage />, { user: noWhatsApp });
    await screen.findByText('Ali Traders');
    expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(false);
  });

  it('is not offered to staff, who have no permission to send', async () => {
    stub = stubFetch(BASE(staff));
    renderWithProviders(<PaymentsPage />, { user: staff });

    await screen.findByText('Ali Traders');
    expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
  });

  it('is not offered on the supplier list — a supplier is owed money, not owing it', async () => {
    stub = stubFetch(BASE());
    renderWithProviders(<PaymentsPage />, { user: admin });
    await screen.findByRole('button', { name: /send reminders/i }, { timeout: 8000 });

    await userEvent.click(await screen.findByRole('tab', { name: /supplier credits/i }));

    await screen.findByText('Metro Wholesale');
    expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
  });
});

describe('the reminder dialog', () => {
  it('looks first: asks who would be reminded with dryRun, and queues nothing', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const dialog = await openDialog();

    expect(await within(dialog).findByText(/9 customers/i)).toBeInTheDocument();
    expect(bulkCalls()).toHaveLength(1);
    expect(bulkCalls()[0]?.body).toMatchObject({ dryRun: true, withStatement: false });
  });

  it('sends the filters the list is showing, so "everyone on this list" is literal', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });
    await screen.findByText('Ali Traders');
    await userEvent.selectOptions(await screen.findByLabelText(/filter by route/i), AREA_ID);

    await openDialog();

    await waitFor(() =>
      expect(bulkCalls()[0]?.body).toMatchObject({ filter: { search: '', status: 'active', areaId: AREA_ID } }),
    );
  });

  it('describes the scope in words', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const dialog = await openDialog();

    expect(within(dialog).getByText(/customers who owe money/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/active only/i, { exact: false })).toBeInTheDocument();
  });

  it('shows who will be skipped, and why', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    await userEvent.click(await within(dialog).findByText(/2 customers will be skipped/i));

    expect(within(dialog).getByText('No Number Store')).toBeInTheDocument();
    expect(within(dialog).getByText('No phone number on file.')).toBeInTheDocument();
    expect(within(dialog).getByText('Quiet Co')).toBeInTheDocument();
    expect(within(dialog).getByText(/don’t message/i)).toBeInTheDocument();
  });

  it('mentions customers who already have a reminder waiting', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });

    const dialog = await openDialog();

    expect(await within(dialog).findByText(/1 customer already has a reminder waiting/i)).toBeInTheDocument();
  });

  it('names the count on the button, and sends for real only when it is pressed', async () => {
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': dataResponse(result()),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    const confirm = await within(dialog).findByRole('button', { name: /send 9 reminders/i });
    expect(bulkCalls().every((call) => (call.body as { dryRun: boolean }).dryRun)).toBe(true);

    stub.restore();
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': dataResponse(result({ dryRun: false, matched: 12, queued: 9, alreadyWaiting: 1 })),
    });
    await userEvent.click(confirm);

    expect(await within(dialog).findByText(/queued 9 reminders/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/1 already had one waiting/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/2 skipped/i)).toBeInTheDocument();
    expect(bulkCalls().some((call) => (call.body as { dryRun: boolean }).dryRun === false)).toBe(true);
  });

  it('asks again, and sends the statement, when that is chosen', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();
    await within(dialog).findByText(/9 customers/i);

    await userEvent.click(within(dialog).getByRole('radio', { name: /with a statement/i }));

    await waitFor(() => expect(bulkCalls().some((call) => (call.body as { withStatement: boolean }).withStatement)).toBe(true));
  });

  it('offers nothing to send when nobody on the list owes anything', async () => {
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': dataResponse(result({ matched: 0, queued: 0, alreadyWaiting: 0, skipped: [] })),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    expect(await within(dialog).findByText(/nobody on this list owes anything/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /send reminders/i })).toBeDisabled();
  });

  it('will not send when everyone is skipped or already waiting', async () => {
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': dataResponse(result({ queued: 0, alreadyWaiting: 3, matched: 3, skipped: [] })),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    await within(dialog).findByText(/0 customers/i);
    expect(within(dialog).getByRole('button', { name: /send reminders/i })).toBeDisabled();
  });

  it('warns when the list is longer than one go allows, and says what to do', async () => {
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': dataResponse(result({ matched: 500, queued: 480, truncated: true })),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    expect(await within(dialog).findByText(/longer than one go allows/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/narrow the list/i)).toBeInTheDocument();
  });

  it('shows the server’s reason if the preview fails, and offers no send', async () => {
    stub = stubFetch({
      ...BASE(),
      'POST /api/whatsapp/reminders/bulk': errorResponse(409, 'CONFLICT', 'WhatsApp is switched off on this server.'),
    });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();

    expect(await within(dialog).findByText(/switched off on this server/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /send reminders/i })).toBeDisabled();
  });

  it('closes without sending anything when cancelled', async () => {
    stub = stubFetch({ ...BASE(), 'POST /api/whatsapp/reminders/bulk': dataResponse(result()) });
    renderWithProviders(<PaymentsPage />, { user: admin });
    const dialog = await openDialog();
    await within(dialog).findByText(/9 customers/i);

    await userEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bulkCalls().every((call) => (call.body as { dryRun: boolean }).dryRun)).toBe(true);
  });
});
