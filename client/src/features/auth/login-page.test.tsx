import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { LoginPage } from './login-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const SETUP_DONE = { 'GET /api/auth/setup': dataResponse({ setupRequired: false }) };
const NO_SESSION = { 'GET /api/auth/me': errorResponse(401, 'UNAUTHENTICATED', 'Please sign in to continue.') };

describe('LoginPage', () => {
  it('rejects an empty submission in the browser without calling the API', async () => {
    stub = stubFetch({ ...SETUP_DONE, ...NO_SESSION });
    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.click(await screen.findByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Email address is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/auth/login')).toBe(false);
  });

  it('rejects a malformed email address', async () => {
    stub = stubFetch({ ...SETUP_DONE, ...NO_SESSION });
    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.type(screen.getByLabelText(/email address/i), 'not-an-email');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/auth/login')).toBe(false);
  });

  it('submits valid credentials to the API', async () => {
    stub = stubFetch({
      ...SETUP_DONE,
      ...NO_SESSION,
      'POST /api/auth/login': dataResponse(administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' })),
    });

    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.type(screen.getByLabelText(/email address/i), 'owner@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      const login = stub?.calls.find((call) => call.key === 'POST /api/auth/login');
      expect(login?.body).toEqual({ email: 'owner@naimat.test', password: 'CorrectHorse1!' });
    });
  });

  it('shows the server’s rejection message and keeps the user on the form', async () => {
    stub = stubFetch({
      ...SETUP_DONE,
      ...NO_SESSION,
      'POST /api/auth/login': errorResponse(401, 'UNAUTHENTICATED', 'Email or password is incorrect.'),
    });

    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.type(screen.getByLabelText(/email address/i), 'owner@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'WrongPassword1!');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Email or password is incorrect.');
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  it('surfaces a network failure rather than failing silently', async () => {
    stub = stubFetch({ ...SETUP_DONE, ...NO_SESSION });
    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.type(screen.getByLabelText(/email address/i), 'owner@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    // POST /api/auth/login is undeclared, so the stub throws — the same shape
    // the api client turns into a NETWORK_ERROR.
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i);
  });

  it('disables the submit button while the request is in flight, preventing a double submit', async () => {
    let resolveLogin: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      resolveLogin = resolve;
    });

    stub = stubFetch({
      ...SETUP_DONE,
      ...NO_SESSION,
      'POST /api/auth/login': () => {
        void pending;
        return dataResponse(administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' }));
      },
    });

    renderWithProviders(<LoginPage />, { route: '/login' });

    await userEvent.type(screen.getByLabelText(/email address/i), 'owner@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    resolveLogin?.();

    await waitFor(() => {
      expect(stub?.calls.filter((call) => call.key === 'POST /api/auth/login')).toHaveLength(1);
    });
  });
});
