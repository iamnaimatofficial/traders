import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import { AppRoutes } from './routes';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });
// Everything a cashier has except the right to look at payments.
const noPayments = staffUser({
  id: 'u3',
  name: 'Omar',
  email: 'omar@naimat.test',
  permissions: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.INVOICES_VIEW],
});

const ROUTES = {
  'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
  'GET /api/bank-accounts/summary': dataResponse([]),
  'GET /api/recovery/attention': dataResponse({ count: 0 }),
};

describe('AppRoutes — /bank-accounts', () => {
  it('opens for someone who may view payments', async () => {
    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: staff });

    expect(await screen.findByRole('heading', { level: 1, name: 'Bank accounts' })).toBeInTheDocument();
    expect(await screen.findByText('No bank accounts yet')).toBeInTheDocument();
  });

  it('is closed to someone who may not, and never asks for the figures', async () => {
    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(noPayments) });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: noPayments });

    expect(await screen.findByText('Access restricted')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'GET /api/bank-accounts/summary')).toBe(false);
  });

  it('is in the sidebar for someone who may view payments, and only for them', async () => {
    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(admin) });
    const first = renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: admin });

    const link = await screen.findByRole('link', { name: 'Bank accounts' });
    expect(link).toHaveAttribute('href', '/bank-accounts');
    first.unmount();
    stub.restore();

    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(noPayments) });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: noPayments });

    await screen.findByText('Access restricted');
    expect(screen.queryByRole('link', { name: 'Bank accounts' })).not.toBeInTheDocument();
  });
});

describe('AppRoutes — the Recovery badge', () => {
  it('shows how many customers need a visit beside Recovery', async () => {
    stub = stubFetch({
      ...ROUTES,
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/recovery/attention': dataResponse({ count: 3 }),
    });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: admin });

    const link = await screen.findByRole('link', { name: /Recovery/ });
    expect(await within(link).findByText('3')).toBeInTheDocument();
    // The number is read out with what it counts.
    expect(link).toHaveAccessibleName(/3 customers need a visit/);
  });

  it('still shows Recovery, without a badge, when the count cannot be loaded', async () => {
    stub = stubFetch({
      ...ROUTES,
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/recovery/attention': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: admin });

    const link = await screen.findByRole('link', { name: /Recovery/ });
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/recovery/attention')).toBe(true));
    expect(within(link).queryByText(/^\d+$/)).toBeNull();
  });

  it('never asks for the count without access to Recovery', async () => {
    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(noPayments) });
    renderWithProviders(<AppRoutes />, { route: '/bank-accounts', user: noPayments });

    await screen.findByText('Access restricted');
    expect(stub.calls.some((call) => call.key === 'GET /api/recovery/attention')).toBe(false);
  });
});

describe('AppRoutes — where signing in lands without a dashboard', () => {
  const landing = async (permissions: Permission[], heading: string) => {
    const user = staffUser({ id: 'u4', name: 'Bilal', email: 'bilal@naimat.test', permissions });
    stub = stubFetch({ ...ROUTES, 'GET /api/auth/me': dataResponse(user) });
    renderWithProviders(<AppRoutes />, { route: '/', user });
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  };

  it('is the order, for someone who books orders and may also read sales', async () => {
    await landing([PERMISSIONS.INVOICES_VIEW, PERMISSIONS.ORDERS_BOOK], 'Book order');
  });

  // Reports heads the menu, but it is not where a day at the counter starts.
  it('is the work, not Reports', async () => {
    await landing([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.INVOICES_VIEW], 'Sales invoices');
  });
});
