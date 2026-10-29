import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { RedirectIfAuthenticated, RequireAuth, RequirePermission } from './route-guards';
import { PERMISSIONS } from './permissions';
import { recallUser, rememberUser } from '@/features/offline/offline-session';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

/** Mirrors the real route tree closely enough to exercise the guards. */
function GuardedApp() {
  return (
    <Routes>
      <Route element={<RedirectIfAuthenticated />}>
        <Route path="/login" element={<p>Sign-in screen</p>} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="/" element={<p>Dashboard</p>} />
        <Route element={<RequirePermission anyOf={[PERMISSIONS.USERS_MANAGE]} />}>
          <Route path="/settings" element={<p>Settings screen</p>} />
        </Route>
      </Route>
    </Routes>
  );
}

describe('route guards', () => {
  it('sends an anonymous visitor to the sign-in screen', async () => {
    stub = stubFetch({ 'GET /api/auth/me': errorResponse(401, 'UNAUTHENTICATED', 'Please sign in to continue.') });
    renderWithProviders(<GuardedApp />, { route: '/' });

    expect(await screen.findByText('Sign-in screen')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('renders the protected page for a signed-in user', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<GuardedApp />, { route: '/' });

    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('keeps a signed-in user away from the sign-in screen', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin) });
    renderWithProviders(<GuardedApp />, { route: '/login' });

    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('shows a loading state while the session is being established', () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin) });
    renderWithProviders(<GuardedApp />, { route: '/' });

    expect(screen.getByRole('status')).toHaveTextContent(/opening your workspace/i);
  });

  it('lets a user holding the permission into a restricted route', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin) });
    renderWithProviders(<GuardedApp />, { route: '/settings' });

    expect(await screen.findByText('Settings screen')).toBeInTheDocument();
  });

  it('blocks a user without the permission, without leaking the content', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<GuardedApp />, { route: '/settings' });

    expect(await screen.findByText('Access restricted')).toBeInTheDocument();
    expect(screen.queryByText('Settings screen')).not.toBeInTheDocument();
  });

  it('offers a retry instead of signing the user out when the server is unreachable', async () => {
    stub = stubFetch({ 'GET /api/auth/me': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.') });
    renderWithProviders(<GuardedApp />, { route: '/' });

    // A 5xx is treated as possibly transient, so the session query retries with
    // back-off before giving up. The generous timeout covers that window; the
    // point of the test is that the user is never bounced to the login screen.
    expect(await screen.findByText('Cannot reach the server', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText('Sign-in screen')).not.toBeInTheDocument();
  }, 15_000);
});

describe('opening the app when the server cannot be reached', () => {
  afterEach(() => window.localStorage.clear());

  const noAnswer = () => {
    throw new TypeError('Failed to fetch');
  };

  it('remembers who signed in on this device once the server confirms them', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<GuardedApp />, { route: '/' });

    await screen.findByText('Dashboard');
    expect(recallUser()).toMatchObject({ id: staff.id, name: 'Sara' });
  });

  it('opens as the last person signed in here, so the sale screen can work offline', async () => {
    rememberUser(staff);
    stub = stubFetch({ 'GET /api/auth/me': noAnswer });
    renderWithProviders(<GuardedApp />, { route: '/' });

    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('lets the server overrule the device: a 401 signs out and forgets the remembered user', async () => {
    rememberUser(staff);
    stub = stubFetch({ 'GET /api/auth/me': errorResponse(401, 'UNAUTHENTICATED', 'Please sign in to continue.') });
    renderWithProviders(<GuardedApp />, { route: '/' });

    expect(await screen.findByText('Sign-in screen')).toBeInTheDocument();
    expect(recallUser()).toBeNull();
  });

  it('with nobody remembered, still says the server cannot be reached', async () => {
    stub = stubFetch({ 'GET /api/auth/me': noAnswer });
    renderWithProviders(<GuardedApp />, { route: '/' });

        // After the session request's own retries have run out.
    expect((await screen.findAllByText(/cannot reach the server/i, undefined, { timeout: 8_000 })).length).toBeGreaterThan(0);
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });
});
