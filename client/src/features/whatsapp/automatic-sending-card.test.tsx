import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { AutomaticSendingCard } from './automatic-sending-card';
import type { WhatsAppSettings } from './whatsapp.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const NO_REMINDERS = {
  remindersEnabled: false,
  reminderFrequency: 'WEEKLY' as const,
  reminderWeekday: 6,
  reminderMonthDay: 1,
  remindersSince: null,
};
const OFF: WhatsAppSettings = { autoSendInvoices: false, autoSendInvoicesSince: null, ...NO_REMINDERS };
const ON: WhatsAppSettings = { autoSendInvoices: true, autoSendInvoicesSince: '2026-10-14T07:00:00.000Z', ...NO_REMINDERS };

const BASE = { 'GET /api/auth/me': dataResponse(admin) };
const toggle = () => screen.findByRole('switch', { name: /send each new invoice to the customer/i });

describe('AutomaticSendingCard', () => {
  it('starts off, and says what it would do', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': dataResponse(OFF) });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/a couple of minutes after the sale/i)).toBeInTheDocument();
    expect(screen.getByText(/48 hours/i)).toBeInTheDocument();
    expect(screen.queryByText(/on since/i)).not.toBeInTheDocument();
  });

  it('switches on when pressed, and says since when', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': dataResponse(ON),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await toggle());

    await waitFor(() => expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'true'));
    expect(stub.calls.find((call) => call.key === 'PUT /api/whatsapp/settings')?.body).toEqual({ autoSendInvoices: true });
    expect(screen.getByText(/on since/i)).toBeInTheDocument();
    // The promise that matters: switching on does not reach back into the past.
    expect(screen.getByText(/older ones never are/i)).toBeInTheDocument();
  });

  it('switches off again', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(ON),
      'PUT /api/whatsapp/settings': dataResponse(OFF),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    const control = await toggle();
    expect(control).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(control);

    await waitFor(() => expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'false'));
    expect(stub.calls.find((call) => call.key === 'PUT /api/whatsapp/settings')?.body).toEqual({ autoSendInvoices: false });
    expect(screen.queryByText(/on since/i)).not.toBeInTheDocument();
  });

  it('stays as it was, and says why, when the change is refused', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/settings': dataResponse(OFF),
      'PUT /api/whatsapp/settings': errorResponse(403, 'FORBIDDEN', 'You do not have permission to perform this action.'),
    });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    await userEvent.click(await toggle());

    expect(await screen.findByText(/do not have permission/i)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /send each new invoice/i })).toHaveAttribute('aria-checked', 'false');
  });

  it('offers a retry when the settings cannot be loaded', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/settings': errorResponse(500, 'INTERNAL', 'Something broke.') });
    renderWithProviders(<AutomaticSendingCard />, { user: admin });

    expect(await screen.findByText(/could not load these settings/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
