import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { UsersPanel } from './users-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const currentUser = { id: 'u1', name: 'Owner', email: 'owner@naimat.test', role: 'ADMIN' as const };

const usersPage = (rows: unknown[], total = rows.length) => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 10, pageCount: Math.max(1, Math.ceil(total / 10)) } },
});

const owner = {
  id: 'u1',
  name: 'Owner',
  email: 'owner@naimat.test',
  role: 'ADMIN',
  active: true,
  lastLoginAt: '2026-09-01T09:00:00.000Z',
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-09-01T09:00:00.000Z',
};

const sara = {
  id: 'u2',
  name: 'Sara Iqbal',
  email: 'sara@naimat.test',
  role: 'STAFF',
  active: false,
  lastLoginAt: null,
  createdAt: '2026-08-10T09:00:00.000Z',
  updatedAt: '2026-08-10T09:00:00.000Z',
};

const SESSION = { 'GET /api/auth/me': dataResponse(currentUser) };

describe('UsersPanel', () => {
  it('lists users with their role and status', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, sara]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    expect(await screen.findByText('Sara Iqbal')).toBeInTheDocument();

    const saraRow = screen.getByText('Sara Iqbal').closest('tr');
    expect(saraRow).not.toBeNull();
    expect(within(saraRow as HTMLElement).getByText('Inactive')).toBeInTheDocument();
    expect(within(saraRow as HTMLElement).getByText('Staff')).toBeInTheDocument();
    // A user who has never signed in shows a placeholder, not a fabricated date.
    expect(within(saraRow as HTMLElement).getByText('—')).toBeInTheDocument();
  });

  it('marks the signed-in user so an administrator can see which row is theirs', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, sara]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    expect(await screen.findByText('(you)')).toBeInTheDocument();
  });

  it('shows an empty state offering to add the first user', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    expect(await screen.findByText('No users yet')).toBeInTheDocument();
  });

  it('distinguishes "no matches" from "no users" when a filter is active', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    await screen.findByText('No users yet');
    await userEvent.type(screen.getByLabelText(/search users/i), 'zzz');

    expect(await screen.findByText('No matching users')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.') });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('creates a user and refreshes the list', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner]),
      'POST /api/users': dataResponse({ ...sara, id: 'u3', name: 'New Person', active: true }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add user/i }));

    await userEvent.type(screen.getByLabelText(/full name/i), 'New Person');
    await userEvent.type(screen.getByLabelText(/email address/i), 'new@naimat.test');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /create user/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/users');
      expect(post?.body).toEqual({
        name: 'New Person',
        email: 'new@naimat.test',
        password: 'CorrectHorse1!',
        role: 'STAFF',
        active: true,
      });
    });
  });

  it('requires a password when creating, but not when editing', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, sara]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add user/i }));
    await userEvent.type(screen.getByLabelText(/full name/i), 'New Person');
    await userEvent.type(screen.getByLabelText(/email address/i), 'new@naimat.test');
    await userEvent.click(screen.getByRole('button', { name: /create user/i }));

    expect(await screen.findByText('Password must be at least 8 characters.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/users')).toBe(false);
  });

  it('sends only the fields an edit actually changed', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, sara]),
      'PATCH /api/users/u2': dataResponse({ ...sara, name: 'Sara Khan' }),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const saraRow = (await screen.findByText('Sara Iqbal')).closest('tr') as HTMLElement;
    await userEvent.click(within(saraRow).getByRole('button', { name: /edit/i }));

    const nameInput = await screen.findByLabelText(/full name/i);
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Sara Khan');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/users/u2');
      // No password and no role: an untouched field must not be rewritten.
      expect(patch?.body).toEqual({ name: 'Sara Khan' });
    });
  });

  it('prevents an administrator from editing their own role or status', async () => {
    stub = stubFetch({ ...SESSION, 'GET /api/users': usersPage([owner, sara]) });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const ownerRow = (await screen.findByText('(you)')).closest('tr') as HTMLElement;
    await userEvent.click(within(ownerRow).getByRole('button', { name: /edit/i }));

    expect(await screen.findByLabelText(/^role$/i)).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /active/i })).toBeDisabled();
  });

  it('shows the server’s rejection when an edit is refused', async () => {
    stub = stubFetch({
      ...SESSION,
      'GET /api/users': usersPage([owner, sara]),
      'PATCH /api/users/u2': errorResponse(422, 'UNPROCESSABLE', 'At least one active administrator must remain.'),
    });
    renderWithProviders(<UsersPanel />, { user: currentUser });

    const saraRow = (await screen.findByText('Sara Iqbal')).closest('tr') as HTMLElement;
    await userEvent.click(within(saraRow).getByRole('button', { name: /edit/i }));

    const nameInput = await screen.findByLabelText(/full name/i);
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Sara Khan');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one active administrator must remain.')).toBeInTheDocument();
  });
});
