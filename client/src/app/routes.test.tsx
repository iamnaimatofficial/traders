import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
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
