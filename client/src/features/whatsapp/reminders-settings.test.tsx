import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { CustomersPage } from '@/features/customers/customers-page';
import { AutomaticSendingCard } from './automatic-sending-card';
import type { WhatsAppSettings } from './whatsapp.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const BASE = { 'GET /api/auth/me': dataResponse(admin) };

const settings = (overrides: Partial<WhatsAppSettings> = {}): WhatsAppSettings => ({
  autoSendInvoices: false,
  autoSendInvoicesSince: null,
  remindersEnabled: false,
  remindersSince: null,
  autoSendThankYou: false,
  autoSendThankYouSince: null,
  messageLanguage: 'ROMAN_URDU',
  senderName: null,
  sendPictures: true,
  ...overrides,
});

const put = () => stub?.calls.filter((call) => call.key === 'PUT /api/whatsapp/settings') ?? [];
const reminderSwitch = () => screen.findByRole('switch', { name: /remind customers of what they owe/i });

describe('Automatic sending — reminders', () => {
  it('starts off, and says the days come from the recovery ladder', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': dataResponse(settings()) });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await reminderSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(
      screen.getByText(
        'Late customers get a reminder on each day of the ladder set in Settings → Recovery, at most one a day.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/active since/i)).not.toBeInTheDocument();
  });

  it('no longer asks how often, on which weekday or on which day of the month', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': dataResponse(settings()) });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await reminderSwitch();
    expect(screen.queryByLabelText('How often')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('On')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('On day')).not.toBeInTheDocument();
    expect(screen.queryByText(/every saturday|each month|every week/i)).not.toBeInTheDocument();
  });

  it('switches on, and says since when', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(settings()),
      'PUT /api/whatsapp/settings': dataResponse(settings({ remindersEnabled: true, remindersSince: '2026-10-14T07:00:00.000Z' })),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await reminderSwitch());

    await waitFor(() => expect(screen.getByRole('switch', { name: /remind customers/i })).toHaveAttribute('aria-checked', 'true'));
    expect(put()[0]?.body).toEqual({ remindersEnabled: true });
    expect(screen.getByText(/active since/i)).toBeInTheDocument();
    expect(screen.getByText(/ladder days before then are never sent/i)).toBeInTheDocument();
  });

  it('keeps the invoice switch and the reminder switch independent', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(settings({ autoSendInvoices: true, autoSendInvoicesSince: '2026-10-14T07:00:00.000Z' })),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await screen.findByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: /remind customers/i })).toHaveAttribute('aria-checked', 'false');
  });
});

// --- "Don't message" on a customer -------------------------------------------------

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
});
const TYPE_ID = '11111111-1111-4111-8111-111111111111';
const customer = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'C-000001',
  name: 'Ali Traders',
  phone: '03001234567',
  address: null,
  typeId: TYPE_ID,
  type: { id: TYPE_ID, name: 'Regular', active: true },
  areaId: null,
  area: null,
  openingBalance: '0.00',
  creditLimit: null,
  notes: null,
  active: true,
  whatsappOptOut: false,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};
const CUSTOMER_BASE = {
  ...BASE,
  'GET /api/customer-types': page([{ id: TYPE_ID, name: 'Regular', active: true, customerCount: 1 }]),
  'GET /api/recovery-areas': page([]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
};
const status = (enabled: boolean) =>
  dataResponse({ enabled, state: enabled ? 'CONNECTED' : 'DISABLED', qr: null, phone: null, connectedAt: null, message: null, retryInSeconds: null, attempts: null });

describe('"Don’t message" on a customer', () => {
  it('is offered on the form only where WhatsApp is on', async () => {
    stub = stubFetch({ ...CUSTOMER_BASE, 'GET /api/whatsapp/status': status(false), 'GET /api/customers': page([customer]) });
    renderWithProviders(<CustomersPage />, { user: admin });
    await userEvent.click(await screen.findByRole('button', { name: /edit/i }));
    await screen.findByLabelText(/customer name/i);
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(true));

    expect(screen.queryByLabelText(/don’t message/i)).not.toBeInTheDocument();
  });

  it('is shown ticked for a customer who has asked not to be messaged, and is sent when changed', async () => {
    stub = stubFetch({
      ...CUSTOMER_BASE,
      'GET /api/whatsapp/status': status(true),
      'GET /api/customers': page([{ ...customer, whatsappOptOut: true }]),
      [`PATCH /api/customers/${customer.id}`]: dataResponse({ ...customer, whatsappOptOut: false }),
    });
    renderWithProviders(<CustomersPage />, { user: admin });
    await userEvent.click(await screen.findByRole('button', { name: /edit/i }));

    const box = await screen.findByLabelText(/don’t message/i);
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/customers/${customer.id}`);
      // Only what changed.
      expect(patch?.body).toEqual({ whatsappOptOut: false });
    });
  });

  it('is sent on a new customer only when it is ticked, so the usual request is unchanged', async () => {
    stub = stubFetch({
      ...CUSTOMER_BASE,
      'GET /api/whatsapp/status': status(true),
      'GET /api/customers': page([]),
      'POST /api/customers': dataResponse(customer, 201),
    });
    renderWithProviders(<CustomersPage />, { user: admin });
    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), TYPE_ID);
    await userEvent.click(await screen.findByLabelText(/don’t message/i));
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/customers');
      expect(post?.body).toMatchObject({ name: 'Ali Traders', whatsappOptOut: true });
    });
  });

  it('is marked in the list, but only where WhatsApp is on', async () => {
    stub = stubFetch({ ...CUSTOMER_BASE, 'GET /api/whatsapp/status': status(true), 'GET /api/customers': page([{ ...customer, whatsappOptOut: true }]) });
    renderWithProviders(<CustomersPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(await within(row).findByText('Don’t message')).toBeInTheDocument();
  });

  it('is not marked in the list when WhatsApp is off', async () => {
    stub = stubFetch({ ...CUSTOMER_BASE, 'GET /api/whatsapp/status': status(false), 'GET /api/customers': page([{ ...customer, whatsappOptOut: true }]) });
    renderWithProviders(<CustomersPage />, { user: admin });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(true));
    expect(within(row).queryByText('Don’t message')).not.toBeInTheDocument();
  });
});
