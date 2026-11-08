import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { SettingsPage } from './settings-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const business = {
  id: 'b1',
  name: 'Naimat Traders',
  logoPath: null,
  uploadsEnabled: true,
  address: null,
  phones: [],
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultCustomerTypeId: null,
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: '5',
  openingCashBalance: '0.00',
  openingCashDate: null,
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const customerTypes = {
  status: 200,
  body: { data: [], meta: { total: 0, page: 1, pageSize: 100, pageCount: 1 } },
};

const off = { enabled: false, state: 'DISABLED', qr: null, phone: null, connectedAt: null, message: null, retryInSeconds: null };

describe('Settings: the WhatsApp tab', () => {
  it('is not there when the server has WhatsApp switched off', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': dataResponse(business),
      'GET /api/customer-types': customerTypes,
      'GET /api/whatsapp/status': dataResponse(off),
    });
    renderWithProviders(<SettingsPage />, { user: admin });

    expect(await screen.findByRole('tab', { name: /business/i })).toBeInTheDocument();
    // Judge its absence only after the server has actually been asked and answered.
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('tab', { name: /whatsapp/i })).not.toBeInTheDocument();
  });

  it('appears for a manager once the server says it is on', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': dataResponse(business),
      'GET /api/customer-types': customerTypes,
      'GET /api/whatsapp/status': dataResponse({ ...off, enabled: true, state: 'NOT_LINKED' }),
    });
    renderWithProviders(<SettingsPage />, { user: admin });

    expect(await screen.findByRole('tab', { name: /whatsapp/i })).toBeInTheDocument();
  });

  it('is never offered to, or even asked about for, someone without the permission', async () => {
    const staff = staffUser({ id: 'u2', name: 'Counter', email: 'counter@naimat.test' });
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<SettingsPage />, { user: staff });

    expect(await screen.findByRole('tab', { name: /your account/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /whatsapp/i })).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'GET /api/whatsapp/status')).toBe(false);
  });
});

describe('Settings: the Recovery tab', () => {
  it('is there for someone who manages the business, and opens the recovery numbers', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': dataResponse(business),
      'GET /api/customer-types': customerTypes,
      'GET /api/whatsapp/status': dataResponse(off),
      'GET /api/recovery-settings': dataResponse({
        agreedDays: 7,
        reminder2Day: 15,
        repeatEveryDays: 4,
        maxReminders: 6,
        warningDay: 21,
        updatedAt: null,
        updatedByName: null,
      }),
    });
    renderWithProviders(<SettingsPage />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: /^recovery$/i }));

    expect(await screen.findByLabelText('Agreed payment days')).toHaveValue(7);
  });

  it('is not offered without business.manage', async () => {
    const staff = staffUser({ id: 'u2', name: 'Counter', email: 'counter@naimat.test' });
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<SettingsPage />, { user: staff });

    expect(await screen.findByRole('tab', { name: /your account/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^recovery$/i })).not.toBeInTheDocument();
  });
});
